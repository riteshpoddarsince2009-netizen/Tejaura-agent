# Prompt 4 — L1–L4 Reliability and Edge-Case Corrections

**Date:** 2026-11-22
**Scope:** L1–L4 from the M2 mission-engine reliability audit.
**Result:** Implemented and verified locally.

## L1 — Idempotency key payload mismatch

Migration `014_mission_idempotency_hash` adds `idempotency_hash` to `missions`.
The compiler hashes the normalized request payload and stores it with every
mission. Reusing an explicit key with a different payload now fails with
`IDEMPOTENCY_KEY_REUSED` instead of silently returning the old mission. The same
check runs after the atomic insert race, so concurrent requests cannot bypass it.

## L2 — Cancellation disables recurring schedules

When an owner cancels a mission, every enabled schedule whose `last_mission_id`
matches that mission is disabled. Cancelling one run no longer leaves a recurring
schedule armed to start the same work again.

## L3 — Atomic checkpoint sequence allocation

`MissionStore.appendMissionCheckpoint()` allocates `MAX(sequence) + 1` and inserts
the checkpoint inside one `BEGIN IMMEDIATE` transaction. The orchestrator uses this
method for reconciliation and cancellation checkpoints, so concurrent writers
cannot allocate duplicate sequence numbers.

## L4 — Ambiguous reconciliation fallback

Reconciliation still prefers a task whose `mission_step_id` matches the step. The
legacy fallback by `agent_id` + `action` now applies only when exactly one unused
candidate exists. Multiple candidates are left unbound instead of being
misattributed to a step.

## Verification

- `npx tsc --noEmit` passes.
- `npm test` passes with Docker and `node:22-alpine` available.
- Focused coverage:
  - `control-plane/tests/m2-mission-engine.test.ts`
  - `control-plane/tests/m1-migrations.test.ts`
  - `control-plane/tests/audit/mission-reliability-audit.test.ts`

## Boundaries

- L4 intentionally prefers an unbound step over a guessed binding. A future
  reconciliation improvement should persist an explicit step-to-task mapping at
  task creation time.
