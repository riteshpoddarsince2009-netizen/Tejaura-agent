# Phase 23.2 — Evidence gate

**Overall evidence verdict:** **REAL PARTIAL PASS**

The deterministic routing, profile-validation, health, fallback, API, and benchmark paths pass.
Live model capability verification is **NOT TESTED** because the owner registry is still empty and
no live Ollama capability run was performed.

## Requirement evidence

| #   | Requirement                                                                                     | Evidence                                                                                                                                                                                                                                                                                                                                                                                                       | Verdict        |
| --- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | Verified capability profile exists and is separate from declared capabilities                   | `intelligence/model-registry/model-capability-types.ts` defines `ModelCapabilityProfile` with `declared` and nullable `verified`; `intelligence/model-registry/local-model-registry.ts:203-326` validates consistency; `intelligence/tests/capability-routing.test.ts` proves declared reasoning is rejected when the verified block omits it.                                                                 | **REAL PASS**  |
| 2   | Unsupported capabilities, task categories, context, modalities, levels, and limits are rejected | `intelligence/router/model-router.ts` hard filters return specific codes such as `CAPABILITY_MISMATCH`, `TASK_CATEGORY_MISMATCH`, `CONTEXT_LENGTH_INSUFFICIENT`, `INPUT_MODALITY_MISMATCH`, `REASONING_LEVEL_INSUFFICIENT`, `CODING_LEVEL_INSUFFICIENT`, `OUTPUT_LIMIT_INSUFFICIENT`, `LATENCY_BUDGET_EXCEEDED`, `MEMORY_BUDGET_EXCEEDED`, and `CIRCUIT_OPEN`. The new test file asserts representative cases. | **REAL PASS**  |
| 3   | Selection is capability-based, not largest-model default                                        | `intelligence/router/model-router.ts` scores preferred model/runtime, capacity, local node, verified context, task fit, levels, reliability, latency, cost, size, and bounded measured performance. Tests select `small-classifier` for classification and `coder-7b` for coding, not the largest model.                                                                                                       | **REAL PASS**  |
| 4   | Routing decision is explainable and traceable                                                   | `RoutingDecision.decision_trace` records the request, every considered model, rejection codes/reasons, profile source, score, every factor, selected model, selected factors, and fallback candidates. `routeAndInfer()` writes `model.routing.decided` to the audit log. Post-change routing benchmark has trace coverage `8 / 8` versus `0 / 8` before.                                                      | **REAL PASS**  |
| 5   | Fallback uses only verified-capability models and does not downgrade quality                    | `intelligence/providers/m2/provider-intelligence.ts` re-runs full profile filters for each candidate and excludes failed models. `intelligence/tests/capability-routing.test.ts` proves a basic coding model is skipped when the task requires advanced coding, and a strong advanced model is selected after the preferred model fails.                                                                       | **REAL PASS**  |
| 6   | Retry limits and fallback failure are explicit                                                  | `ProviderIntelligence.maxFallbacks` is bounded (1–5). The test proves two failures stop at the limit, return `PROVIDER_FALLBACK_EXHAUSTED`, include `fallback_details`, and set `owner_intervention_required: true`.                                                                                                                                                                                           | **REAL PASS**  |
| 7   | Runtime availability, health, and recovery are integrated                                       | `intelligence/lifecycle/model-lifecycle-manager.ts` records attempts, successes, failures, timeouts, errors, cancellations, latency, rates, tokens, fallback count, consecutive failures, circuit state, and timestamps. The test records real HTTP timeouts and proves circuit opening and `recoverModel()` recovery.                                                                                         | **REAL PASS**  |
| 8   | No paid third-party AI API is used as a fallback                                                | `ModelRouter` always returns `paid_api_fallback_used: false`; fallback is local only. External provider invocation remains owner-approval gated in `ProviderIntelligence`. Phase 23.1 benchmark reports `paid_api_calls: 0` and `external_model_calls: 0`.                                                                                                                                                     | **REAL PASS**  |
| 9   | Credentials are not exposed                                                                     | Provider views expose `auth_secret_name`, never the secret value. The credential test injects `sk-super-secret-value` and asserts it is absent from serialized provider and health output. Raw secret-like `auth_secret_name` values are rejected with `INVALID_PROVIDER_SECRET_NAME`.                                                                                                                         | **REAL PASS**  |
| 10  | Phase 23.1 baseline still reproduces                                                            | Fresh run `bench_2026-12-22T04-03-22-066Z_095a437d`: status `completed`, `4 / 4` scenarios, `57 / 57` checks, policy `4 / 4`, `paid_api_calls: 0`, `external_model_calls: 0`; run is persisted in `benchmark_runs` and `benchmark_scenario_results`.                                                                                                                                                           | **REAL PASS**  |
| 11  | Live model capability profiles exist and are verified                                           | `intelligence/model-registry/local-models.json` still has `models: []`. No live Ollama capability benchmark was run.                                                                                                                                                                                                                                                                                           | **NOT TESTED** |
| 12  | Live fallback quality is proven                                                                 | The fallback tests use a deterministic local HTTP fixture. They prove control flow and quality-floor enforcement, not live model answer quality.                                                                                                                                                                                                                                                               | **NOT TESTED** |

## Commands and results

| Command                                                        | Result                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------ |
| `npx tsc --noEmit`                                             | pass                                                   |
| `npx tsx --test intelligence/tests/capability-routing.test.ts` | `7 / 7` pass                                           |
| `npm test`                                                     | `568` tests, `557` pass, `11` skipped, `0` fail        |
| `npm run build`                                                | pass                                                   |
| `npm run test:e2e:control-plane`                               | `27 / 27` pass after `npx playwright install chromium` |
| `npm run bench:phase23`                                        | `4 / 4` scenarios, `57 / 57` checks, policy `4 / 4`    |
| `npm run bench:phase23:routing`                                | `6` routed, `2` unavailable, `8 / 8` traces            |

## Routing benchmark evidence

| Case                         | Pre-change      | Post-change     | Trace   |
| ---------------------------- | --------------- | --------------- | ------- |
| `coding`                     | `coder-7b`      | `coder-7b`      | present |
| `reasoning`                  | `reasoner-14b`  | `reasoner-14b`  | present |
| `long_context`               | `longctx-32k`   | `longctx-32k`   | present |
| `lightweight_classification` | `small-chat-4k` | `small-chat-4k` | present |
| `context_mismatch`           | unavailable     | unavailable     | present |
| `resource_constraint`        | unavailable     | unavailable     | present |
| `unavailable_preferred`      | `longctx-32k`   | `longctx-32k`   | present |
| `fallback_selection`         | `coder-13b`     | `coder-13b`     | present |

Routing p50: `0.0056 ms` pre-change, `0.0141 ms` post-change on this host. The extra work builds the
explainability trace. These values do not measure model quality.

## Evidence paths

- `artifacts/benchmarks/routing/pre-change.json`
- `artifacts/benchmarks/routing/post-change.json`
- `artifacts/benchmarks/benchmark.db`
- `artifacts/benchmarks/runs/bench_2026-12-22T04-03-22-066Z_095a437d/run.json`
- `docs/tejaura-forge/evidence/phase-23-2-capability-routing.json`

## Honest limits

- No live capability profile was recorded. The profile schema and validation are tested with
  synthetic fixtures.
- No live Ollama quality benchmark was run. The fallback tests use a deterministic local HTTP
  fixture.
- External providers remain approval-gated and are never a silent paid fallback.
- Health counters are in-memory; durable observations come from the provider usage store.
- Latency is machine-specific.
