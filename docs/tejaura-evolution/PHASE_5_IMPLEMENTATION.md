# TEJAURA Evolution Engine — Phase 5 Implementation

**Status:** Phase 5 implemented, tested, and documented.
**Scope:** post-application monitoring, regression detection, owner-only rollback, pre-approved guardrail rollback, and the `evolution_monitor` trigger.
**Out of scope:** capability/model/agent version promotion (implemented in Phase 6).

---

## 1. What was built

| Capability                                   | Implementation                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| Post-application monitor check               | `EvolutionIntegrationService.monitorApplication`                       |
| Real observation source                      | `evolution_signals` after `evolution_applications.applied_at`          |
| Weighted observation across samples          | `sum(observed_value * sample_size) / sum(sample_size)`                 |
| Passed, regressed, and inconclusive outcomes | `evolution_monitor_checks.status`                                      |
| Application and proposal state transitions   | `verified`, `regressed`, `monitoring`, `monitor_failed`                |
| Owner-only rollback                          | `POST /api/evolution/applications/:id/rollback`                        |
| Pre-approved guardrail rollback              | `auto_rollback_on_regression` in the immutable apply artifact          |
| Scheduled monitoring                         | `evolution_monitor` trigger handler                                    |
| Monitor ledger and UI                        | `GET /api/evolution/applications/:id/monitor-checks`, Applications tab |

The loop is:

```
owner-approved application (applied)
  -> real post-application signals
  -> monitor check
  -> passed: proposal verified
  -> inconclusive: proposal monitoring, keep sampling
  -> regressed: proposal monitor_failed
       -> auto-rollback if the owner approved that policy
       -> otherwise owner may roll back
```

Monitoring never changes production data. It compares recorded observations with the approved
baseline and records a decision. Rollback records the stored rollback artifact; it does not deploy
code.

---

## 2. Monitor check

`POST /api/evolution/applications/:id/monitor` requires an owner or the system monitor actor.
The application must be `applied`, not already `rolled_back`.

The check reads the proposal's `expected_benefit`:

- `metric_key` identifies the signal metric;
- `baseline_observed` (or `baseline_value`) is the approved baseline;
- `direction` is `decrease` (default) or `increase`.

It then reads real `evolution_signals` for the owner where:

- `metric_key` matches the proposal;
- `detected_at >= evolution_applications.applied_at`;
- `observed_value` is present and `sample_size > 0`.

The observed value is weighted by sample size across all matching signals.

### Outcome rules

| Condition                              | Check status   |
| -------------------------------------- | -------------- |
| No post-application samples            | `inconclusive` |
| No baseline or metric key              | `inconclusive` |
| Fewer than 3 samples                   | `inconclusive` |
| Any matching `critical` signal         | `regressed`    |
| `decrease`: observed > baseline × 1.05 | `regressed`    |
| `increase`: observed < baseline × 0.95 | `regressed`    |
| `decrease`: observed <= baseline       | `passed`       |
| `increase`: observed >= baseline       | `passed`       |
| Within the 5% tolerance but not better | `inconclusive` |

A `critical` signal is treated as a guardrail breach even when the aggregate metric looks better.

### State transitions

| Check status   | Application `monitor_status` | Proposal status  |
| -------------- | ---------------------------- | ---------------- |
| `passed`       | `verified`                   | `verified`       |
| `regressed`    | `regressed`                  | `monitor_failed` |
| `inconclusive` | `monitoring`                 | `monitoring`     |

A clear outcome (`passed` or `regressed`) writes a Context `lesson` with the metric, baseline,
observed value, sample size, and application id. An inconclusive check does not write a lesson.

---

## 3. Rollback

### Owner rollback

`POST /api/evolution/applications/:id/rollback` is owner-only at both the route and service
boundary. It:

1. verifies the application belongs to the owner;
2. returns the existing record when the application is already rolled back;
3. sets `evolution_applications.status = rolled_back`;
4. sets `evolution_proposals.status = rolled_back`;
5. writes an `evolution.change.rolled_back` audit event with the reason, artifact hash, and
   rollback artifact.

The rollback reason is optional and limited to 2,000 characters.

### Pre-approved guardrail rollback

Apply accepts `auto_rollback_on_regression: true`. The owner's choice is stored inside the
immutable artifact:

```json
{
  "rollback_policy": {
    "auto_rollback_on_regression": true
  }
}
```

When a later monitor check returns `regressed` and that policy is true, the service rolls back
automatically. It writes `evolution.change.auto_rolled_back` and sets both the application and
proposal to `rolled_back`. The owner approved the policy when applying; agents cannot set it.

---

## 4. `evolution_monitor` trigger

The trigger handler is `createEvolutionMonitorTriggerHandler`. Register it through the existing
trigger API:

```json
{
  "name": "hourly evolution monitor",
  "kind": "cron",
  "cron_expression": "0 * * * *",
  "action": { "handler": "evolution_monitor" }
}
```

The handler:

- lists the trigger owner's applications;
- selects `applied` applications with `monitor_status` `pending` or `monitoring`;
- skips applications whose `monitor_window_hours` window has elapsed;
- runs one monitor check per application with a system actor;
- reports verified, regressed, inconclusive, auto-rolled-back, and failed counts.

The existing `TriggerService` kill switch still prevents execution while the owner pauses triggers.
The handler is registered by default; the trigger itself remains disabled until the owner creates
and enables it.

---

## 5. API

| Method | Route                                            | Purpose                                                          |
| ------ | ------------------------------------------------ | ---------------------------------------------------------------- |
| GET    | `/api/evolution/applications/:id`                | Application detail with proposal, experiment, and monitor checks |
| GET    | `/api/evolution/applications/:id/monitor-checks` | Monitor check history                                            |
| POST   | `/api/evolution/applications/:id/monitor`        | Run a post-application check                                     |
| POST   | `/api/evolution/applications/:id/rollback`       | Owner-only rollback                                              |

All routes use the existing owner session, RBAC, and `{ ok, data }` / `{ ok: false, code, error }`
envelope.

---

## 6. Security invariants

- Monitoring requires an owner or the system monitor actor; agents are rejected.
- Rollback requires an authenticated owner at the service boundary, not only at the route.
- A rolled-back application cannot be monitored again.
- Auto-rollback is only possible when the owner stored `auto_rollback_on_regression: true` in the
  approved apply artifact.
- Monitor checks read real signals only; no synthetic scores or placeholder samples are created.
- Rollback records the stored artifact and audit event; it does not deploy code.
- No paid API fallback is introduced.

---

## 7. Verification

- `npx tsc --noEmit` passes.
- `npm test`: 341 tests, 330 pass, 0 fail, 11 skipped (Docker unavailable).
- Control-plane Playwright: 22 passed, including the monitor and rollback flow.
- Phase 5 service tests cover verified, regressed, inconclusive, owner-only rollback, auto-rollback,
  agent denial, rolled-back monitoring rejection, and the trigger handler.

---

## 8. Known limitations

- Monitor checks compare existing signals; they do not run a new benchmark or deploy code.
- The 5% tolerance and 3-sample minimum are fixed in `evolution-integration-service.ts` and should
  become owner-configurable only with a separate policy decision.
- Phase 6 implements capability, model, and agent version promotion; see `PHASE_6_IMPLEMENTATION.md`.
