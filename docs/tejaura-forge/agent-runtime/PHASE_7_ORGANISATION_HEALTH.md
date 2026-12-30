# Phase 7 — Organisation Runtime Health and Daily Brief Integration

Status: **REAL PARTIAL PASS**

Date: 2026-12-22

## Goal

Give the owner one honest view of whether the organisation runtime is ready and moving, and put that
view into the daily brief. This is an internal readiness check. It is not a replacement for external
uptime, queue, support, or publishing checks.

## What was added

### Health snapshot

`OrganisationExecutionService.healthSnapshot(ownerId, staleAfterMinutes = 15)` returns:

- chief readiness for every department, with the same canonical readiness gate used by dispatch;
- dispatch counts for `queued`, `running`, `completed`, `failed`, `blocked`, `open`, and `stale`;
- chief-versus-specialist assignment counts;
- explicit blockers such as `CHIEF_MISSING`, `CHIEF_BLOCKED`, `DISPATCH_FAILED`,
  `DISPATCH_BLOCKED`, and `DISPATCH_STALE`;
- an honest status: `unknown`, `healthy`, `degraded`, or `unhealthy`.

Status rules:

| Status      | Rule                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| `unknown`   | No department records exist.                                                     |
| `unhealthy` | A chief is blocked, or a dispatch is failed or blocked.                          |
| `degraded`  | A queued or running dispatch has not been reconciled within the stale threshold. |
| `healthy`   | Every chief is ready and no failed, blocked, or stale dispatch exists.           |

An open dispatch is not treated as unhealthy. Work in progress is normal.

### API

`GET /api/v1/organisation/health?stale_after_minutes=15`

Owner-only, `governance:read`. Invalid thresholds fail with `ORGANISATION_HEALTH_INVALID`.

### Daily brief

`DailyBriefService` accepts an optional organisation health provider. When present, the brief adds:

- organisation health status;
- chief readiness;
- open, failed, and stale dispatch counts;
- specialist and chief assignment counts;
- the first five blockers.

Unhealthy, failed, stale, and blocked states add owner decisions to the brief. The provider is wired
in `create-control-plane-app.ts` after the organisation execution service is constructed.

### Organisation screen

The owner console now shows a runtime health panel with status, chief readiness, open, failed, and
stale dispatches, executor mix, completed dispatches, stale threshold, and blockers. The panel states
that external uptime, queue depth, and support SLA are separate checks.

## Verification

| Check                                                               | Result                                                                                                                                                                    |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npx tsc --noEmit`                                                  | `REAL PASS` — exit 0                                                                                                                                                      |
| `control-plane/tests/organisation-execution.test.ts`                | `REAL PASS` — 14/14                                                                                                                                                       |
| `control-plane/tests/operations.test.ts`                            | `REAL PASS` — 6/6                                                                                                                                                         |
| `npm test`                                                          | `REAL PASS` — 592 tests, 581 pass, 0 fail, 11 Docker skips                                                                                                                |
| `npm run build`                                                     | `REAL PASS`                                                                                                                                                               |
| `npm run test:backup`                                               | `REAL PASS`                                                                                                                                                               |
| `npm run test:e2e:control-plane`                                    | `REAL PASS` — 29/29                                                                                                                                                       |
| Organisation Playwright health and accessibility spec               | `REAL PASS` — 2/2                                                                                                                                                         |
| Browser smoke against the running app                               | `REAL PASS` — health panel rendered with `healthy`, 9/9 chiefs, 0 open, 0 failed, 0 stale, 2 specialist assignments, 1 chief assignment, 2 completed, 15-minute threshold |
| External uptime, queue depth, support SLA, publishing, token expiry | `NOT TESTED`                                                                                                                                                              |
| Health snapshot persisted as `health_checks` and opening incidents  | `NOT TESTED` — not implemented in this phase                                                                                                                              |
| Telegram daily-brief delivery                                       | `NOT TESTED`                                                                                                                                                              |

The Playwright spec uses mocked API responses. It proves the UI contract, the specialist label, and
the accessibility state. It is not a full-stack browser test against a real database.

## Evidence

- `docs/tejaura-forge/evidence/phase-7-organisation-health.json`
- `tests/control-plane-e2e/organisation.spec.ts`
- Browser smoke URL: `/?v=phase7#/missions/organisation`

## Honest limits

- The check covers internal organisation readiness and dispatch state only.
- It does not check external site availability, latency, error rate, deploy status, backup status,
  queue depth, support SLA, publishing success, or token expiry.
- The snapshot is computed on request. It is not persisted as a `health_checks` row and does not open
  an incident by itself.
- Stale detection depends on `updated_at` being refreshed by the mission runtime. If the runtime is
  stopped, open dispatches become stale after the threshold.
- Daily brief delivery to Telegram was not exercised.
- The owner console has Playwright and axe coverage with mocked APIs, not a real-stack E2E test.

## Next actions

1. Persist organisation health checks through `HealthService` and let incidents open and resolve from
   real transitions.
2. Add external checks for site availability, latency, error rate, queue depth, support SLA, and token
   expiry.
3. Send the daily brief to Telegram at an owner-set time and record delivery evidence.
4. Add a real-stack Playwright test with an authenticated owner and a temporary SQLite state.
5. Add a dedicated dispatch worker or scheduler so stale detection is not tied to the shared mission
   runtime tick.
