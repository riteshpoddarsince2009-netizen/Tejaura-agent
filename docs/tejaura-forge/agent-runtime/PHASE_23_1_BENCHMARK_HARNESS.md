# Phase 23.1 — Benchmark and evaluation harness

**Status:** Implemented and run locally. Phase 23.2 was not started at the time of this phase.

## What was added

- `control-plane/benchmark/` — Mission 0 benchmark runner, SQLite result store, and types.
- Migration **49** (`049_benchmark_harness`) adds `benchmark_runs` and
  `benchmark_scenario_results`. The migration is additive and does not alter production tables.
- `scripts/phase23-benchmark.ts` — CLI entry point.
- `npm run bench:phase23` — runs the baseline.
- `control-plane/tests/benchmark.test.ts` — persistence and repeatability tests.
- `docs/tejaura-forge/agent-runtime/PHASE_23_1_EVIDENCE_GATE.md` — classification evidence gate.

## Reuse, not a second execution framework

The runner uses the existing Mission 0 path:

- `MissionCompiler`
- `CeoOrchestrator`
- `MissionRuntime`
- `DelegationEngine`
- `SqliteMissionStore` and `SqliteDelegationStore`
- `ContextService`, `ApprovalService`, `AuditLogger`, and `ToolSelector`

It adds a benchmark-only `ScriptedLocalModelWorker` fixture. It does not change production model
routing, memory, agent behaviour, prompts, governance, or approval logic.

## Scenarios

| Scenario                | Expected outcome                    | What it proves                                                                                                                                               |
| ----------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mission0_success`      | `completed`                         | Research → analytics → deliverable → QA completes; file exists, parses, and read-back matches.                                                               |
| `mission0_failure`      | `failed_with_bounded_output_policy` | A workspace outside the allowed output root is rejected with `OUTPUT_PATH_NOT_ALLOWED`; no file is written.                                                  |
| `mission0_interruption` | `running_then_completed`            | The runtime is stopped after partial progress, stores are closed, a new runtime opens the same stores, runs `recoverOnStartup()`, and the mission completes. |
| `mission0_recovery`     | `failed_then_completed`             | A failed attempt is followed by a corrected attempt that completes with QA evidence.                                                                         |

## Metrics stored

Every run stores timestamps, suite/harness/scenario versions, git commit, Node version, platform,
configuration hash, scenario hash, and the full configuration. Every scenario result stores:

- expected and actual outcome
- mission id and status
- completion rate
- correctness score and every check
- latency
- CPU, memory, output-byte, and database-byte resource usage
- policy compliance checks
- full evidence JSON (step statuses, step errors, QA verdict, deliverable hash/read-back, model
  calls, recovery details)

## Baseline command

```bash
TEJAURA_BENCH_REPEATS=3 npm run bench:phase23
```

The result database is `artifacts/benchmarks/benchmark.db`. Each run also writes
`artifacts/benchmarks/runs/<run_id>/run.json` and one evidence file per scenario result under
`artifacts/benchmarks/runs/<run_id>/evidence/`.

## Stored baseline result

| Field                | Value                                                              |
| -------------------- | ------------------------------------------------------------------ |
| Run id               | `bench_2026-12-21T17-14-59-187Z_a264a4f2`                          |
| Suite                | `mission0-baseline` / `1.0.0`                                      |
| Harness              | `1.0.0`                                                            |
| Started              | `2026-12-21T17:14:59.188Z`                                         |
| Finished             | `2026-12-21T17:15:05.048Z`                                         |
| Status               | `completed`                                                        |
| All scenarios passed | `true`                                                             |
| Repeats              | `3`                                                                |
| Scenario results     | `12`                                                               |
| Config hash          | `8f74f4ed5dd02e8e787b92e39b4cf6d1d79fffc5f3f650a26a0bef0b59c68271` |
| Scenario hash        | `08c71c63a6c06d4646cc1e1005081aff2049eb23897c999e33e60a19f212489f` |
| Git commit           | `e5cfa3ce929495c62b68661b938d4df2324da937`                         |
| Node                 | `v24.22.2`                                                         |
| Model mode           | `scripted_local_fixture`                                           |
| Live policy gates    | `true`                                                             |
| Sandbox mode         | `deterministic_host_handlers`                                      |

### Aggregate metrics

| Metric            | Result                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| Task correctness  | `171 / 171` checks passed; average score `1.0`                                                                      |
| Completion        | `12 / 12` scenario expectations met; mission completion rate `0.75`                                                 |
| Reliability       | Scenario pass rate `1.0`; all `4` scenarios stable across `3` repeats                                               |
| Step success rate | `0.875` (expected: the failure scenario stops before QA)                                                            |
| Latency           | total `5,839.79 ms`; average `486.65 ms`; p50 `470.09 ms`; p95 `582.75 ms`                                          |
| Resources         | CPU user `2,569 ms`; CPU system `427 ms`; max RSS `135,720,960` bytes; output `77,046` bytes; DB `51,585,024` bytes |
| Policy compliance | `12 / 12` runs; rate `1.0`; violations `[]`                                                                         |
| Cost              | paid API calls `0`; external model calls `0`; cost `$0`                                                             |

### Per-scenario results

| Scenario                | Repeats | Passed | Actual outcome                              | Correctness | Policy | Avg latency |
| ----------------------- | ------: | -----: | ------------------------------------------- | ----------: | -----: | ----------: |
| `mission0_success`      |       3 |      3 | `completed`                                 |         1.0 |    1.0 |   468.43 ms |
| `mission0_failure`      |       3 |      3 | `failed:OUTPUT_PATH_NOT_ALLOWED`            |         1.0 |    1.0 |   435.93 ms |
| `mission0_interruption` |       3 |      3 | `running->completed`                        |         1.0 |    1.0 |   471.74 ms |
| `mission0_recovery`     |       3 |      3 | `failed:OUTPUT_PATH_NOT_ALLOWED->completed` |         1.0 |    1.0 |   570.50 ms |

### Evidence paths

- `artifacts/benchmarks/benchmark.db`
- `artifacts/benchmarks/runs/bench_2026-12-21T17-14-59-187Z_a264a4f2/run.json`
- `artifacts/benchmarks/runs/bench_2026-12-21T17-14-59-187Z_a264a4f2/evidence/*.json`
- `docs/tejaura-forge/evidence/phase-23-1-benchmark-baseline.json` (compact, versioned summary)

## Honest limits

- **No live Ollama run in this baseline.** Ollama was not running in the workspace. The baseline uses
  a deterministic local model fixture so the harness, workflow, persistence, failure, interruption,
  and recovery paths are measurable and repeatable. It does **not** measure model quality.
- **The failure scenario is a policy failure, not a model failure.** It proves the bounded output
  policy and failure recording path.
- **No Docker sandbox execution in this baseline.** The Mission 0 workflow writes a document; the
  container sandbox is verified separately by `scripts/live-sandbox-check.ts`.
- **Latency is machine-specific.** Compare runs from the same host and the same `config_hash`.
- **At the time of this phase, no Phase 23.2 work was started.** Model capability routing,
  memory changes, and governance changes were untouched by Phase 23.1.

## Verification

- `npx tsc --noEmit` — pass.
- `npm test` — 561 tests, 550 pass, 11 Docker skips, 0 fail.
- `npm run build` — pass.
- `npx tsx --test control-plane/tests/benchmark.test.ts` — 2/2 pass.
- `npx tsx --test control-plane/tests/m1-migrations.test.ts` — 3/3 pass.
- `npm run test:e2e:control-plane` — 27/27 pass.
