# Prompt 3 — M1–M7 Mission Consistency, Retry Intelligence and Approval Security

**Date:** 2026-11-22
**Scope:** M1–M7 from the M2 mission-engine reliability audit.
**Result:** Implemented and verified locally against the full automated suite.

## M1 — Atomic mission status, event and checkpoint writes

`MissionStore.runInTransaction()` now provides a re-entrant `BEGIN IMMEDIATE`
transaction boundary. Mission reconciliation and owner cancellation persist the
mission status, the `mission.<status>` event, and the matching checkpoint in one
transaction. A failed write rolls the whole transition back instead of leaving a
status without its event or checkpoint.

## M2 — Retry backoff

- Migration `013_delegation_retry_backoff` adds `next_attempt_at` and
  `recovery_count` to `delegation_tasks`, plus `idx_delegation_tasks_retry_due`.
- Failed tasks are requeued with `next_attempt_at = now + min(base * 2^(retry-1), max)`.
- `claimNextQueuedTask` only claims queued tasks whose `next_attempt_at` is due.
- The delegation engine accepts `retryBaseDelayMs` and `retryMaxDelayMs`; defaults
  keep the first retry short while preventing a single tick from exhausting the
  retry budget.

## M3 — Recovery budget separated from business retries

`retry_count` now counts business retries only. Restart recovery increments
`recovery_count` and clears `next_attempt_at`. Recovery has its own budget
(`MAX_RECOVERY_ATTEMPTS = 1`); a second interruption of the same task fails with
`RECOVERY_LIMIT_EXCEEDED` instead of consuming or extending the retry budget.

## M4 — Scheduled mission retry

When a due schedule fails to start, `tickMissionSchedules` now schedules the next
attempt on a bounded delay of `min(interval, 60s)` instead of advancing by the full
interval. Successful starts continue to advance by the configured interval.

## M5 — Automatic mission idempotency

When no explicit idempotency key is supplied, the compiler derives one from the
request payload and a five-minute bucket. Identical requests inside the bucket
return the existing mission; requests outside it compile a new mission.

## M6 — Approval verification no longer trusts approval values blindly

The engine validates the approval action and environment against
`POLICY_ACTION_CATALOG`, derives the required scope from the catalog, and verifies
the approval against the current task id and resource. Approval records can no
longer self-validate an arbitrary scope. Legitimate approvals for a sensitive
action in a different environment (for example `publish:public` in `production`
for a sandbox task) continue to work.

## M7 — Multi-process claim safety

`claimNextQueuedTask` performs the active-task limit check, queue selection, and
lease claim inside one `BEGIN IMMEDIATE` transaction. Two processes on separate
SQLite connections cannot both observe capacity and claim the same task.

## Verification

- `npx tsc --noEmit` passes.
- `npm test` passes with Docker and `node:22-alpine` available.
- Focused coverage:
  - `control-plane/tests/audit/mission-reliability-audit.test.ts`
  - `control-plane/tests/m2-mission-engine.test.ts`
  - `agents/tests/stage46-delegation.test.ts`
  - `agents/tests/stage461-audit.test.ts`
  - `control-plane/tests/m1-migrations.test.ts`

## Boundaries

- No paid third-party AI API or paid fallback was added.
- Multi-process deployment still requires a shared durable scheduler; SQLite
  `BEGIN IMMEDIATE` serializes claims but does not provide distributed scheduling.
