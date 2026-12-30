# First real end-to-end mission — execution evidence

> Historical record. The current Mission 0 run for this workspace is
> `docs/tejaura-forge/evidence/mission-0-live-validation.md` with its own
> `mission-0-*.json` evidence files.

Status: **REAL PASS** for the live mission, and **REAL SANDBOX PASS** for the separate container test.

This document records the first run that used a real local model, real execution components, and a real file deliverable. It is not a mocked unit test result.

## Environment

| Item            | Value                                         |
| --------------- | --------------------------------------------- |
| OS              | Debian GNU/Linux 13 (trixie)                  |
| Kernel          | Linux 6.8.0-1055-gke x86_64                   |
| CPU             | AMD EPYC 9B14, 4 vCPU, x86_64                 |
| RAM             | 15 GiB total, 11 GiB available at check time  |
| Disk            | 25 GiB volume, 23 GiB free                    |
| Node.js         | v24.22.2                                      |
| Python          | 3.13.15                                       |
| Ollama          | 0.40.25                                       |
| Installed model | `qwen2.5:1.5b` (986 MB)                       |
| Model execution | 100% CPU, 4096 context, llama.cpp runner      |
| Docker          | 29.10.0, daemon started for the sandbox check |
| Sandbox image   | `node:22-alpine`                              |

## Live mission command

```bash
TEJAURA_LIVE_OUTPUT_DIR=/workspace/tejaura-live-mission \
TEJAURA_LIVE_STATE_DIR=/workspace/tejaura-live-mission/state \
TEJAURA_LIVE_EVIDENCE=/workspace/tejaura-live-mission/evidence.json \
node --import tsx scripts/live-mission.ts
```

Result: `status: "REAL PASS"`.

## Mission lifecycle result

| Step        | Agent         | Status    | Real execution evidence                                              |
| ----------- | ------------- | --------- | -------------------------------------------------------------------- |
| Research    | `research`    | succeeded | `real_local_model`, `qwen2.5:1.5b`, 11,670 ms                        |
| Analytics   | `analytics`   | succeeded | `real_local_model`, `qwen2.5:1.5b`, 26,138 ms                        |
| Deliverable | `engineering` | succeeded | `real_local_tool`, `bounded_file_writer`, SHA-256 read-back verified |
| QA          | `qa_reviewer` | succeeded | Deterministic host review, verdict `pass`                            |

The CEO/orchestrator completed the mission at `2026-12-20T09:26:22.300Z` with `qa_verdict: "pass"` and `4/4` steps succeeded.

## Deliverable

| Item               | Value                                                              |
| ------------------ | ------------------------------------------------------------------ |
| Path               | `/workspace/tejaura-live-mission/project-plan.json`                |
| Size               | 10,970 bytes                                                       |
| SHA-256            | `3fb5c4fb4e648f050e734315162a02410973d606f59ecbd5e69c2626e44b9d58` |
| Read-back verified | yes                                                                |
| Parsed as JSON     | yes                                                                |

The file contains the research brief, the analytics comparison, the project plan, limitations, and provenance for research, analysis, deliverable, and plan generation.

## Real sandbox test

Separate command:

```bash
TEJAURA_LIVE_OUTPUT_DIR=/workspace/tejaura-live-mission \
node --import tsx scripts/live-sandbox-check.ts
```

Result: `status: "REAL SANDBOX PASS"`.

| Item                | Value                                           |
| ------------------- | ----------------------------------------------- |
| Provider            | `isolated_container_v1`                         |
| Isolation           | `isolated_container`, `os_isolated: true`       |
| Image               | `node:22-alpine`                                |
| Network             | `none` (`kernel_network_none`)                  |
| User                | non-root UID 10001                              |
| Root filesystem     | read-only                                       |
| Capabilities        | dropped                                         |
| `no-new-privileges` | enabled                                         |
| Limits              | 256 MB memory, 0.5 CPU, 64 PIDs                 |
| Test                | `node --test` on `test.mjs`                     |
| Result              | exit code 0, 1 pass, 0 fail, `simulated: false` |

This proves the real container sandbox path works. It is a small arithmetic test, not the repository's full test suite.

## What was real and what was not

Real:

- Local Ollama inference with `qwen2.5:1.5b`.
- Real mission compilation, delegation, queue processing, dependency ordering, QA gate, and CEO consolidation.
- Real file write and SHA-256 read-back.
- Real Docker container execution with network disabled and non-root isolation.
- Audit events for mission and delegation lifecycle.

Not real, or deliberately degraded:

- No external web research or paid AI API was used. The research step synthesized three fictional candidates from the synthetic owner instruction only. `external_collection_executed: false`.
- The analytics step compared synthetic candidates; it did not use market data, customer data, or external evidence.
- The QA step is deterministic host logic, not model-assisted.
- The sandbox test is separate from the mission. The mission deliverable is a document, so the mission did not run a code test.
- The model is a 1.5B CPU model. The generated plan is structurally valid but has quality limits. One phase mentions VR and education even though the selected candidate was a smart-home system. This is a model-quality issue, not a harness failure.
- The runtime classified the synthetic prompt as data class C because of a keyword heuristic. The call stayed local; `provider_scope: "local"` and `external_transmission: false`.
- No mock providers or simulated tools were enabled. The live script fails if `liveTest` is combined with `allowSimulatedSandbox`.

## Failures found and fixed during the attempt

1. The engineering role did not have `fs:write:output`, so the deliverable action was denied.
   - Added the scope to the engineering role, added the `fs:write:output -> agent:write_file` mapping, and allowed the deliverable action.
2. Research and analytics ran in parallel and competed for one CPU-bound Ollama worker, causing timeouts.
   - Made analytics depend on research. The mission now runs research, then analytics, then deliverable, then QA.
3. The analytics model output was truncated or wrapped in prose, so JSON parsing failed.
   - Moved plan generation into the deliverable step, shortened the analytics schema, passed a curated model input, raised the output budget, and extracted the outermost JSON object before parsing.
4. Mission steps stayed `queued` even after delegation tasks completed.
   - The runtime reconciles with the identity-store owner (`owner_primary`), but the driver used `owner_live_mission`. The driver now uses `owner_primary`, so reconciliation updates the steps and completes the mission.
5. QA rejected a document-only engineering task because it had no test evidence.
   - QA now accepts a deliverable-only task when the file write has real read-back evidence and a real model plan provenance.
6. Adding the output writer to the engineering tool list made sandbox test requests fail with `TOOL_SCOPE_NOT_DECLARED`.
   - The sandbox executor now filters to sandbox-safe tools (`repo_inspector`, `sandbox_file_writer`, `sandbox_test_runner`). The mission compiler can still select `bounded_file_writer` for `agent:write_file`.

## Test suite

```bash
npm test
```

Result: 530 tests, 530 passed, 0 failed, 0 skipped, about 115 seconds.

## Remaining gaps before calling this production-ready

- Research still needs an owner-approved local source or search connector if external evidence is required. The current run proves the lifecycle, not market research quality.
- A larger local model is needed for reliable planning quality. The 1.5B model produced a usable structure but weak cross-candidate consistency.
- The sandbox test should be attached to a code-delivery mission type, not run only as a separate check.
- Docker must be running and the sandbox image must be present before the sandbox check can pass.
- Evidence is stored in `docs/tejaura-forge/evidence/` as JSON. Re-running the scripts overwrites the runtime evidence paths outside the repository; copy or archive it if a permanent record is required.

## Evidence files

- `docs/tejaura-forge/evidence/live-mission-first-real-run.json`
- `docs/tejaura-forge/evidence/live-sandbox-check.json`
