# M2 C1/C2 Cancellation Remediation

**Status:** Implemented and verified locally. Not merged or deployed.
**Date:** 2026-11-22
**Branch:** `control-panel-prototype`
**Base audit commit:** `ccf64a8`
**Remediation code commit:** `08336a8`
**Scope:** C1 and C2 only. H1–H4, M1–M7, and L1–L4 remain open.

---

## 1. Findings addressed

### C1 — Mission cancellation did not cancel child tasks

The mission cancellation path found only the root delegation task. Once the root
planning task was `COMPLETED`, `cancelTask` returned `TASK_ALREADY_TERMINAL`
before traversing children. The mission and its steps were still marked
`cancelled`, while child work continued.

**Fix:** added `DelegationEngine.cancelProjectTasks()`. Mission cancellation now
cancels every non-terminal task in the mission's delegation project and fails the
mission-cancel operation if delegation cancellation cannot be performed.

### C2 — Task cancellation did not stop the sandbox execution job

`AgentSandboxExecutor.runEngineeringTask()` accepted an `AbortSignal` but did not
pass it into `AgentExecutionEngine.runJob()`. The execution engine created a
second controller for the execution job, so aborting the delegation controller
left the container running.

**Fix:** `runJob` and `runNextQueuedJob` now accept an optional caller signal. The
execution engine links that signal to its own job controller and removes the
listener on completion. The sandbox executor passes the delegation signal into
`runJob`. An externally aborted execution job is persisted as `cancelled` with
`EXECUTION_CANCELLED`, and the container adapter's existing abort path kills the
Docker CLI and runs `docker rm -f` in `finally`.

---

## 2. Files changed

| File                                                          | Change                                                                                                                                                                |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agents/delegation-engine.ts`                                 | Added owner-authorized `cancelProjectTasks(projectId, ctx, reason)`; cancels all non-terminal tasks and emits one project-cancellation audit event.                   |
| `control-plane/missions/ceo-orchestrator.ts`                  | `cancelMission` now calls `cancelProjectTasks` instead of cancelling only the root task; returns `MISSION_CANCEL_FAILED` (HTTP 409) if delegation cancellation fails. |
| `agents/sandbox-executor.ts`                                  | Passes the delegation `AbortSignal` into `executionEngine.runJob`.                                                                                                    |
| `execution/agent-execution-engine.ts`                         | Added optional caller signal to `runJob`/`runNextQueuedJob`; linked it to the execution controller; persists externally aborted jobs as `cancelled`.                  |
| `control-plane/tests/audit/mission-reliability-audit.test.ts` | Renamed the two cancellation tests and changed them to assert task cancellation, container cleanup, no completed execution job, and a cancelled execution job.        |

No schema migration, authentication, policy, approval, or owner-authority change
was made.

---

## 3. Verification

All commands were run in this workspace after the changes.

| Check                                  | Command                                                                      | Result                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------- |
| Typecheck                              | `npx tsc --noEmit`                                                           | Pass                                                    |
| Full unit/integration/API/Docker suite | `npm test`                                                                   | **166 tests, 166 pass, 0 fail, 0 skipped**              |
| Dedicated reliability audit            | `npx tsx --test control-plane/tests/audit/mission-reliability-audit.test.ts` | **10 tests, 10 pass, 0 fail, 0 skipped**                |
| Production build                       | `npm run build`                                                              | Pass; 1,722 modules transformed                         |
| Browser suite                          | `PLAYWRIGHT_PREVIEW=1 npx playwright test --reporter=line`                   | **107 passed**                                          |
| M2 benchmark                           | `npm run bench:m2`                                                           | 30 missions, 30 completed, 0 failed; ~9.87 missions/sec |

The two previously failing audit tests now pass:

- mission cancellation stops the underlying sandbox job;
- direct task cancellation stops the underlying sandbox job.

The browser suite initially failed because Playwright Chromium was not installed.
After `npx playwright install chromium`, the suite passed. This was an environment
setup issue, not a product regression.

---

## 4. Verified cancellation behavior

After the fix:

1. Mission cancellation enumerates all non-terminal tasks in the mission project.
2. Each task is marked `CANCELLED` and its active delegation controller is aborted.
3. The delegation signal reaches the execution job controller.
4. The container adapter kills the Docker CLI process and removes the container.
5. The execution job is persisted as `cancelled` with `EXECUTION_CANCELLED`.
6. The task remains `CANCELLED`; it does not become `COMPLETED`.
7. The audit test waits for the container to disappear and asserts no completed
   execution job remains.

---

## 5. Remaining limitations

1. **Cancellation response is not a cleanup barrier.** The mission-cancel API
   returns after tasks are marked `CANCELLED` and controllers are aborted. The
   container cleanup completes asynchronously in the execution worker. The audit
   tests wait for cleanup, but the HTTP response does not wait for it.
2. **No durable `cancelling` state.** Mission status is still `running` until the
   final `cancelled` write. A concurrent child completion or consolidation race is
   not fully fenced. H1/H3 recovery work should add a durable cancellation state
   and reconciliation.
3. **Pending approvals are not revoked.** A task cancelled while waiting for
   approval is `CANCELLED`, so a later approval decision cannot requeue it, but the
   approval record remains in the owner inbox until it is decided or expires.
4. **H1/H2 remain open.** Restart recovery can still duplicate interrupted work,
   and shutdown still lacks an async drain/abort barrier.
5. **H3/H4 remain open.** Mission start is not atomic across the two SQLite
   stores, and delegation tasks still lack durable leases/fencing.
6. **M1–M7 and L1–L4 remain open** as documented in the original audit.
7. **Docker coverage is limited** to the tested `node:22-alpine` path with
   `--network=none`; allowlisted egress and long-running workloads were not tested.
8. **Preview is a development server** using `/tmp/tejaura-m1-preview`, not a
   production deployment.

---

## 6. Preview

Verified after restart with the remediated code:

`https://work-1-yoachsjkrbjaizdj.prod-runtime.all-hands.dev/`

HTTP 200 for `/` and for the audit report path.

No PR merge, production deployment, or external publishing was performed.
