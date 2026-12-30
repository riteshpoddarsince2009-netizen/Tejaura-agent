# TEJAURA Evolution Engine — Phase 2-3 Implementation

**Status:** Phase 2 and Phase 3 implemented, tested, and documented.
**Scope:** deterministic analysis, cited findings, gated Context lessons, proposals, benchmark registry, and isolated baseline/candidate experiments.
**Out of scope at the time:** approval requests, production apply, monitoring, rollback, capability/model/agent version promotion. Phase 4 is now implemented; see `PHASE_4_IMPLEMENTATION.md`.

---

## 1. What was built

| Phase | Capability                                                         | Implementation                                                            |
| ----- | ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 2     | Deterministic signal analysis                                      | `control-plane/evolution/evolution-analysis-service.ts`                   |
| 2     | Cited findings with confidence and affected capability             | `evolution_findings` records                                              |
| 2     | Gated Context lessons                                              | `ContextService.remember` only at confidence >= 0.8 and sample size >= 3  |
| 2     | Proposals with benefit, risk, cost, experiment, and rollback plans | `evolution_proposals` records                                             |
| 3     | Versioned benchmark case registry                                  | `evolution_benchmark_cases` records                                       |
| 3     | Baseline/candidate runner                                          | `control-plane/evolution/evolution-experiment-service.ts`                 |
| 3     | Real isolation adapter                                             | `control-plane/evolution/container-experiment-adapter.ts`                 |
| 3     | Per-case results, metrics, guardrails, and artifact hashes         | `evolution_experiment_results`, `evolution_experiments`, SHA-256 artifact |
| 3     | Rejection of failed or regressing candidates                       | deterministic evaluation in the experiment service                        |

The flow is:

```
open signal -> finding -> proposal -> benchmark cases -> baseline + candidate
            -> per-case results -> metrics + confidence + guardrails
            -> passed | failed | rejected
```

A passing experiment leaves the proposal at `evaluated`. It never becomes `approved` and never
applies a production change.

---

## 2. Deterministic analysis

`EvolutionAnalysisService.analyze` reads open signals for the owner and applies fixed rules:

| Signal metric                | Finding rule                        | Affected capability     |
| ---------------------------- | ----------------------------------- | ----------------------- |
| `agent_failure_rate`         | `Agent execution failures: <agent>` | `agent:<agent>`         |
| `tool_denial_rate`           | `Tool denial pattern: <tool>`       | `tool:<tool>`           |
| `mission_step_failure_count` | `Mission step failures: <agent>`    | `mission_agent:<agent>` |
| `model_error_count`          | `Model errors: <code>`              | `model:<code>`          |

Confidence is derived from severity and sample size:

```
low 0.55, medium 0.70, high 0.82, critical 0.92
+ min(0.07, sample_size / 1000)
capped at 0.99
```

Each finding stores `signal_id`, `root_cause`, `confidence`, `affected_capability`, the full
signal evidence, the cited signal ID, and a recommended investigation. Findings are unique per
owner and signal. Migration `031_evolution_finding_uniqueness` adds the unique index.

A Context lesson is written only when:

- a Context service is wired;
- confidence is at least 0.8;
- sample size is at least 3.

The lesson uses scope `lesson`, sensitivity `internal`, source `evolution:<finding_id>`, and the
finding confidence. Re-running analysis updates the finding set without duplicating lessons.

`EvolutionAnalysisService.propose` creates a proposal with:

- evidence containing the finding and its cited signal;
- `expected_benefit` with metric, direction, baseline observed value, sample size, and target;
- `experiment_plan` requiring `pass_rate`, at least 30 cases, and at least 0.95 confidence;
- `rollback_plan` with `strategy: no_production_change` and no production artifact;
- `risk_level` from finding confidence;
- `cost_basis` stating local sandbox only and zero paid API calls.

Creating a proposal moves the finding from `open` to `planned`.

---

## 3. Benchmark registry

`EvolutionExperimentService.createBenchmarkCase` validates and stores:

- name (3-200 characters) and task type (2-100 characters);
- safe relative files (no absolute paths, no `..`, no duplicates);
- an allowlisted test command: `node --test`, `python -m unittest`, or `pytest`;
- acceptance criteria and a scoring rubric;
- guardrails: `max_duration_ms` (1-120000), `forbidden_output_patterns` (up to 200 characters each),
  and `require_baseline_pass`;
- source, version, and active flag.

Limits: at most 50 files, 200 KB per file, 400 KB total. The total stays below the container
runner's job-input limit.

---

## 4. Experiment runner

`EvolutionExperimentService.run` requires:

- an existing proposal in `proposed` or `experimenting`;
- `benchmark_case_ids` or a `task_type` with active cases;
- at least 30 resolved cases (maximum 200);
- `min_confidence` between 0.95 and 0.999;
- `timeout_ms` between 1,000 and 120,000.

For every case it merges the case files with the baseline overlay, runs the baseline, merges the
case files with the candidate overlay, runs the candidate, and records both outputs.

Scoring and rejection:

- a case passes only when the process ran and exited `0`;
- wins are baseline fail -> candidate pass;
- losses are baseline pass -> candidate fail;
- ties are equal outcomes;
- confidence uses a two-sided sign test over wins and losses;
- a candidate fails if it regresses a baseline pass, exceeds `max_duration_ms`, or emits a
  forbidden output pattern;
- a candidate fails if its pass rate does not improve;
- a candidate fails if confidence is below the requested threshold;
- an experiment is rejected if the baseline passes zero cases;
- an experiment is rejected if a case with `require_baseline_pass: true` has a failing baseline;
- otherwise the candidate passes.

The experiment records baseline and candidate pass rates, wins/losses/ties, baseline failures,
average durations, sample size, confidence, guardrails, and per-case results. A SHA-256 artifact
is written under `<stateDir>/evolution/experiments/<experiment_id>.json` with mode `0600`.

Proposal status after the run:

| Experiment result              | Proposal status              |
| ------------------------------ | ---------------------------- |
| `passed`                       | `evaluated`                  |
| `failed`                       | `rejected`                   |
| `rejected`                     | `rejected`                   |
| sandbox infrastructure failure | back to `proposed` for retry |

No path sets `approved`, `applied`, or `monitoring`.

---

## 5. Isolation

Production experiments use `ContainerSandboxExperimentAdapter`, which wraps the existing
`ContainerSandboxAdapter`:

- fresh container per run;
- non-root user, read-only root filesystem, all capabilities dropped, `no-new-privileges`;
- `--network=none`;
- CPU, memory, PID, and wall-clock limits;
- allowlisted test commands only;
- fail-closed when Docker or the container runtime is unavailable.

The experiment adapter builds a synthetic L2 agent/job envelope and passes only owner-supplied
benchmark files. It does not expose production secrets or the production workspace.

`control-plane/tests/support/local-process-experiment-adapter.ts` is test-only. It runs real Node
or Python test commands in a temporary directory so the full experiment pipeline can be tested
without Docker. It is not an isolation boundary and must never be wired into production.

---

## 6. API

All routes require an authenticated owner session. Reads use `governance:read`; writes use
`governance:write`.

| Method | Path                                      | Purpose                                       |
| ------ | ----------------------------------------- | --------------------------------------------- |
| `POST` | `/api/evolution/analyze`                  | Analyze open signals into findings            |
| `GET`  | `/api/evolution/findings`                 | List findings, optional `status` and `limit`  |
| `GET`  | `/api/evolution/findings/:id`             | Read one finding                              |
| `GET`  | `/api/evolution/proposals`                | List proposals, optional `status` and `limit` |
| `GET`  | `/api/evolution/proposals/:id`            | Read one proposal                             |
| `POST` | `/api/evolution/proposals`                | Create a proposal from `finding_id`           |
| `GET`  | `/api/evolution/benchmark-cases`          | List active cases, optional `task_type`       |
| `POST` | `/api/evolution/benchmark-cases`          | Register a benchmark case                     |
| `GET`  | `/api/evolution/experiments`              | List experiments                              |
| `GET`  | `/api/evolution/experiments/:id`          | Read an experiment and its per-case results   |
| `POST` | `/api/evolution/proposals/:id/experiment` | Run a sandbox experiment                      |

Error mapping:

- `404` for unknown finding, proposal, benchmark case, or experiment;
- `409` when a proposal is not experimentable;
- `400` for invalid input, insufficient sample, or invalid benchmark files;
- `502` for sandbox infrastructure failures.

---

## 7. UI

`src/components/EvolutionView.tsx` now has four tabs:

- **Signals** — Phase 1 ledger and evidence detail;
- **Findings** — cited root cause, confidence, affected capability, and a Create proposal action;
- **Proposals** — benefit, risk, cost, experiment plan, rollback plan, and a sandbox experiment form;
- **Experiments** — experiment list, baseline/candidate metrics, confidence, guardrails, per-case
  results, artifact hash, and a benchmark case form.

The UI states explicitly that nothing is applied to production. It does not request approval or
offer an apply button.

---

## 8. Verification

Commands run in this workspace:

```bash
npx tsc --noEmit
npm test
npm run test:e2e:control-plane
npm run build
```

Results:

- TypeScript: clean.
- Backend: 319 tests, 308 pass, 0 fail, 11 skipped (Docker-dependent container tests).
- Control-plane browser: 20 tests, 20 pass, including desktop and mobile axe scans.
- Production build: passes.

Phase 2 tests:

- `control-plane/tests/evolution-analysis.test.ts` — finding citation, gated lesson, proposal plan,
  owner isolation, unknown finding rejection.
- `control-plane/tests/evolution-routes.test.ts` — analyze, findings, proposals, benchmark creation,
  and insufficient-sample error through the HTTP API.

Phase 3 tests:

- `control-plane/tests/evolution-experiment.test.ts` — 30 real baseline/candidate cases, pass,
  fail, guardrail regression, required baseline, insufficient sample, no rerun after evaluation, and path traversal.
- `control-plane/tests/evolution-sandbox.test.ts` — real container baseline/candidate test; skipped
  in this workspace because Docker is unavailable.
- `tests/control-plane-e2e/dashboard.spec.ts` — proposal flow, experiment detail, and axe scans.

Known environment limitation: Docker is unavailable in this workspace, so the real container
integration test is skipped. The production adapter remains the only wired experiment adapter; the
local process adapter is test-only.

---

## 9. Deliberate limits

- No local-model summarizer was added. Analysis is deterministic so it cannot invent evidence.
- No approval request is created. Phase 4 owns the approval gate.
- No production apply, monitoring, or rollback is implemented. Phase 5 owns monitoring and rollback.
- No capability, model, or agent version promotion is implemented. Phase 6 owns those.
- A passing experiment is evidence for owner review, not permission to change production.
