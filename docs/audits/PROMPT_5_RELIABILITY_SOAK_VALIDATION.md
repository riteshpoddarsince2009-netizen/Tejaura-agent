# Prompt 5 — Full Reliability, Chaos and Soak Validation

**Date:** 2026-11-22
**Scope:** Repeated reliability runs and chaos-scenario coverage after Prompts 1–4.
**Result:** Three consecutive full-suite runs and three dedicated audit runs passed
with zero failures.

## Repeated runs

| Run | Suite                     | Tests | Pass | Fail | Exit |
| --- | ------------------------- | ----- | ---- | ---- | ---- |
| 1   | `npm test`                | 178   | 178  | 0    | 0    |
| 2   | `npm test`                | 178   | 178  | 0    | 0    |
| 3   | `npm test`                | 178   | 178  | 0    | 0    |
| 1   | mission reliability audit | 18    | 18   | 0    | 0    |
| 2   | mission reliability audit | 18    | 18   | 0    | 0    |
| 3   | mission reliability audit | 18    | 18   | 0    | 0    |

- `npx tsc --noEmit` passes.
- `npm run build` passes.
- Docker and `node:22-alpine` were available, so container isolation, timeout,
  cancellation, and restart tests ran instead of being skipped.

## Chaos coverage exercised

| Scenario                                            | Evidence                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Concurrent starts with the same expected version    | `treats a concurrent start with the same expected version as idempotent`                          |
| Crash after delegation project creation             | `resumes a mission start that crashed after creating the delegation project`                      |
| Stale version start rejected without partial writes | `finalizes mission start atomically and rejects a stale version without partial writes`           |
| Two missions running at once                        | `runs two missions concurrently without crossing project tasks`                                   |
| Concurrent in-process queue workers                 | `keeps the configured concurrency limit for concurrent in-process queue workers`                  |
| Live worker not preempted, expired work recovered   | `uses durable leases so live workers are not preempted and expired work is recovered`             |
| Stale lease holder after reclaim                    | `rejects stale lease holders with fencing tokens after a task is reclaimed`                       |
| Restart recovery versus retry budget                | `tracks restart recoveries separately from the business retry budget`                             |
| Interrupted task watchdog recovery                  | `records watchdog alerts and recovers interrupted tasks without claiming success`                 |
| Retry backoff                                       | `schedules a bounded backoff before retrying a failing task`                                      |
| Duplicate idempotency keys                          | `deduplicates explicit keys and identical requests inside the automatic key window`               |
| Ambiguous reconciliation                            | `does not guess between ambiguous reconciliation task candidates`                                 |
| Owner cancellation while queued                     | `cancels a mission while the planning task is still queued`                                       |
| Cancellation of running sandbox work                | `mission cancellation stops the underlying sandbox job`                                           |
| Graceful shutdown rejects new work and drains jobs  | `rejects new work and drains active jobs during graceful shutdown`                                |
| Shutdown cleanup failure reporting                  | `reports cleanup failures instead of claiming a clean shutdown`                                   |
| Application restart recovery                        | `persists jobs and logs across application restarts and recovers interrupted running jobs safely` |
| Execution timeout and cancellation                  | `handles execution timeout and explicit owner cancellation safely`                                |
| Bounded retries and duplicate prevention            | `enforces bounded retry limits and idempotency duplicate prevention`                              |

## Findings

- No flaky failures appeared across the three repeated runs.
- No duplicate mission starts, duplicate task claims, or cross-project task leakage
  appeared under the concurrent scenarios.
- No stale lease holder mutated a task after fencing in the repeated audit runs.
- The bounded retry and separate recovery budgets behaved consistently.

## Boundaries

- This is repeated local validation, not a 24-hour or 72-hour soak.
- The control plane ran as a single process. Multi-process deployment still needs a
  shared durable scheduler and production-like load generation.
- No production deployment, external publishing, paid API, or paid fallback was used.
- A true long-duration soak belongs in staging after Prompt 10 approval.
