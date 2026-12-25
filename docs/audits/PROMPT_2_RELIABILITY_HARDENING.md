# Prompt 2 — H3/H4 Reliability Hardening

**Date:** 2026-11-22
**Scope:** Atomic mission start, mission reconciliation, durable delegation leases,
and stale-worker fencing.
**Result:** Implemented and verified against the full automated suite.

## H3 — Atomic mission start and reconciliation

- Mission start still persists a `starting` checkpoint with deterministic
  `dproj_mission_<id>` and `dtask_mission_<id>_root` identifiers before any delegation
  work exists.
- `MissionStore.finalizeMissionStart` now commits the mission status transition,
  queued step statuses, the `mission.started` event, and the `started` checkpoint in a
  single `BEGIN IMMEDIATE` transaction guarded by the mission version.
- A stale version returns `null` and leaves the mission, steps, events, and checkpoints
  unchanged. There is no partial "running mission without a start event" state.
- Replayed starts for an already running mission return the existing root task and do not
  append a second `mission.started` event or checkpoint.
- Crash recovery through `recoverIncompleteMissionStarts` remains idempotent. A second
  recovery pass resumes zero missions and does not duplicate events.

## H4 — Durable leases and stale-worker fencing

- Migration `012_delegation_task_fencing` adds `lease_token` and `lease_generation` to
  `delegation_tasks`, with a unique partial index on non-null lease tokens.
- Claims increment `lease_generation`, mint a fresh token, and set owner, expiry, and
  heartbeat atomically.
- Lease renewal, release, and every task mutation accept the expected owner and token.
  A stale worker update returns `null`, writes no event, and cannot change task status.
- Worker-initiated cancellation, completion, retry, and failure paths fail closed when
  the lease has been lost. Agent counters and health are not updated for a fenced write.
- Independent workers on separate SQLite connections cannot claim the same queued task.

## Verification

- `npx tsc --noEmit` passes.
- `npm test` passes: 176 tests, 176 pass, 0 fail, 0 skipped with Docker and
  `node:22-alpine` available.
- Focused regression coverage:
  - `control-plane/tests/audit/mission-reliability-audit.test.ts`
  - `agents/tests/stage461-audit.test.ts`
  - `control-plane/tests/m1-migrations.test.ts`
- The Docker daemon must be running and `node:22-alpine` must be present for the ten
  container isolation and executor tests to run instead of being skipped.

## Remaining boundaries

- The browser preview is a development preview, not a production deployment.
- No paid third-party AI API or paid fallback was added.
- Mission runtime remains an in-process interval; multi-process worker deployment still
  requires a durable external scheduler and cross-process resource leases.
