# Phase 30 — Owner Dispatch Recovery Actions

Status: **REAL PASS** for the owner-action ledger; execution of the requested action remains manual.

## What changed

- `OrganisationExecutionService.recordRecoveryAction()` records an explicit
  owner decision for a failed or blocked organisation dispatch.
- Allowed actions: `retry`, `reassign`, `escalate`, `pause`, `cancel`.
- The owner must give a 3–500 character reason. `retry` must name at least one
  failed or approval-blocked task. Unknown tasks, more than 20 tasks, invalid
  actions, completed/running dispatches, and non-owner actors are rejected.
- Records are append-only in `organisation_dispatches.recovery_actions_json`
  with `status: requested`. They do not execute automatically. The separate
  `recovery` recommendation remains advisory.
- The dispatch summary records `last_recovery_action`, and every request writes
  an `organisation.dispatch.recovery_action` audit event.
- Route: `POST /api/v1/organisation/dispatches/:dispatchId/recovery-actions`
  behind owner authentication and `governance:write`.
- UI: blocked/failed dispatches expose action and reason controls plus the
  recovery action history.

## Verification

- `npx tsc --noEmit` exit 0.
- `control-plane/tests/organisation-execution.test.ts` Phase 30 test passes:
  cancellation produces a blocked dispatch, an owner `escalate` action is
  recorded, retry without task ids is rejected, and an agent actor is denied.
- `tests/control-plane-e2e/organisation.spec.ts` records a recovery action in
  the browser and asserts the visible history.
- Full suite and browser-suite counts are recorded in
  `docs/tejaura-forge/evidence/phase-30-dispatch-recovery-actions.json`.

## Honest limits

- Recording an action does not run it. A retry still needs an explicit process
  call; reassignment and escalation are owner decisions, not automatic work.
- The ledger is per dispatch and owner-scoped; there is no separate recovery
  worker or automatic retry scheduler.
