# TEJAURA Self-Evolution Engine — Phase 1 Implementation

**Status:** Complete.
**Scope:** Read-only sensing and the Evolution workspace foundation.
**Not included:** Analysis, findings, proposals, experiments, approval, integration, monitoring, capability registry writes, model routing feedback, and agent versioning.

---

## 1. What was built

Phase 1 turns real execution records into measured evolution signals and exposes them in a dedicated owner workspace. It does not invent scores, diagnose causes, or change production.

### 1.1 Additive persistence

Migration `030_evolution_engine` adds:

- `evolution_signals`
- `evolution_findings`
- `evolution_proposals`
- `evolution_benchmark_cases`
- `evolution_experiments`
- `evolution_experiment_results`
- `evolution_capabilities`
- `evolution_capability_versions`
- `evolution_model_performance`
- `evolution_agent_versions`
- `evolution_applications`
- `evolution_monitor_checks`

Only `evolution_signals` is written in Phase 1. The other tables are the additive foundation for later phases. No legacy migration-026 table is altered or dropped.

### 1.2 Sensing service

`control-plane/evolution/evolution-sense-service.ts` reads:

- `agent_runs` and parsed `error_json`
- `tool_invocations` joined to the owning agent run
- `mission_steps` joined to the owning mission

It creates signals for:

| Rule                           | Metric                       | Threshold                                          |
| ------------------------------ | ---------------------------- | -------------------------------------------------- |
| Repeated agent failures        | `agent_failure_rate`         | at least 3 runs, 2 failures, 25% failure rate      |
| Repeated tool denials          | `tool_denial_rate`           | at least 3 calls, 2 denials, 20% denial rate       |
| Repeated mission step failures | `mission_step_failure_count` | at least 2 failed steps for one agent              |
| Repeated model errors          | `model_error_count`          | at least 2 runs with the same `MODEL_*` error code |

Each signal records:

- the source record ID;
- the measured value and sample size;
- severity;
- the evidence JSON, including source record IDs and the evaluation window;
- a per-owner, per-rule, per-entity, per-day dedupe key.

Repeated sensing on the same day updates the existing signal instead of creating duplicates. The service never writes to agent, mission, tool, model, or production tables.

### 1.3 APIs

| Method | Route                        | Auth                     | Purpose                                                |
| ------ | ---------------------------- | ------------------------ | ------------------------------------------------------ |
| GET    | `/api/evolution/overview`    | owner `governance:read`  | Counts, source types, last sense, recent signals       |
| GET    | `/api/evolution/signals`     | owner `governance:read`  | List signals with optional status, severity, and limit |
| GET    | `/api/evolution/signals/:id` | owner `governance:read`  | Signal detail with evidence                            |
| POST   | `/api/evolution/sense`       | owner `governance:write` | Run a bounded read-only sensing pass                   |

The sensing endpoint accepts `window_hours` from 1 to 720 and defaults to 168 hours.

### 1.4 Evolution workspace

New primary destination: **Evolution** (`#/evolution`).

The workspace shows:

- open, high, and critical signal counts;
- measured source types;
- the sensing window and last sense time;
- a selectable signal ledger with filters;
- a sticky detail pane with metric, observed value, sample size, detection time, and raw evidence.

The empty state says there are no measured weaknesses and explicitly avoids placeholder scores. The workspace states that it does not experiment, apply changes, or alter production.

### 1.5 Audit

Each sensing pass writes `evolution.sense.completed` with the window, created/updated counts, and signal IDs.

---

## 2. Verification

### Automated tests

- `control-plane/tests/evolution.test.ts` — 5 tests:
  - empty database produces no signals;
  - real agent failures, tool denials, and mission step failures produce signals;
  - repeated sensing updates the daily signal instead of duplicating it;
  - evidence below threshold produces no signal;
  - owner isolation and model-error detection.
- `control-plane/tests/evolution-routes.test.ts` — 2 tests:
  - overview, sensing, list, and detail routes;
  - invalid filters, unknown signal, and invalid window.
- `control-plane/tests/m1-migrations.test.ts` — migration 030 applied and all evolution tables exist.
- `tests/control-plane-e2e/dashboard.spec.ts` — 2 new Evolution tests plus desktop and mobile axe sweeps at `#/evolution`.

### Commands

- `npm run lint` — pass
- `npm test` — 306 tests, 296 pass, 10 skipped, 0 fail
- `npx playwright test -c playwright.control-plane.config.ts` — 18 passed
- `npm run build` — pass

### Screenshot

`docs/tejaura-evolution/screenshots/phase-1-evolution.png` — Evolution workspace with two measured signals and a selected detail pane.

---

## 3. Governance boundaries

Phase 1 can:

- observe real execution records;
- measure failure and denial rates;
- surface evidence-backed signals;
- write only to `evolution_signals`;
- write an audit event.

Phase 1 cannot:

- modify agent, mission, tool, model, or production records;
- diagnose a root cause;
- create proposals;
- run experiments;
- request or grant approval;
- apply or roll back a change;
- change permissions, policy, or configuration.

---

## 4. Next phase

Phase 2 adds the analyzer and proposal planner:

- deterministic findings with cited signal IDs;
- root-cause hypotheses with confidence;
- improvement proposals with expected benefit, risk, cost, experiment plan, and rollback plan;
- selective Context lessons with relevance and confidence gates.

Phase 2 still does not run experiments or apply changes.
