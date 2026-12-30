# Phase 23.2 — Model capability routing and verified fallback

**Status:** Implemented and locally tested. Evidence classification: **REAL PARTIAL PASS**.

The routing, profile validation, health tracking, fallback, API, and benchmark changes pass their
deterministic tests. No live Ollama capability profile exists in `intelligence/model-registry/local-models.json`
(`models: []`), so live model quality and live capability claims are **NOT TESTED**.

## Step 0 — Phase 23.1 precondition

The Phase 23.1 harness was re-run before and after this phase:

| Check                       | Result                                                                                                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Benchmark database exists   | `artifacts/benchmarks/benchmark.db`                                                                                    |
| Historical baseline present | `bench_2026-12-21T17-14-59-187Z_a264a4f2`                                                                              |
| Fresh rerun                 | `bench_2026-12-22T04-03-22-066Z_095a437d`                                                                              |
| Fresh rerun status          | `completed`                                                                                                            |
| Scenarios                   | `4 / 4` passed                                                                                                         |
| Correctness checks          | `57 / 57` passed                                                                                                       |
| Policy compliance           | `4 / 4` runs, no violations                                                                                            |
| Paid / external model calls | `0 / 0`                                                                                                                |
| Persistence                 | The run is stored in `benchmark_runs` and `benchmark_scenario_results`; reopening the SQLite database still returns it |
| Reproducibility             | `npm run bench:phase23` reproduced the Mission 0 baseline                                                              |

## What changed

### 1. Capability profile model

New file: `intelligence/model-registry/model-capability-types.ts`.

- `MODEL_TASK_CATEGORIES`: `chat`, `classification`, `coding`, `reasoning`, `research`,
  `planning`, `summarization`, `extraction`, `embedding`, `vision`.
- `CAPABILITY_LEVELS`: `basic`, `standard`, `advanced`, `expert`.
- `CAPABILITY_LEVEL_RANK` and `meetsCapabilityLevel()`.
- `ModelCapabilityProfile` with a separate `declared` block and a nullable `verified` block.

`intelligence/model-registry/local-model-registry.ts` now:

- accepts an optional `capability_profile`;
- validates that verified capabilities, task categories, modalities, levels, and limits are
  consistent with the declared block;
- rejects verified capabilities or task categories that are not declared;
- rejects verified context/output limits that exceed declared limits;
- rejects verified reasoning/coding levels below the declared level;
- rejects verified latency or reliability values without a real sample size.

`intelligence/model-registry/local-model.schema.json` now defines the profile schema and keeps
`additionalProperties: false` at every level.

A declared capability is not a verified capability. Routing tasks that require a verified profile
use only the verified block.

Example shape:

```json
{
  "capability_profile": {
    "declared": {
      "capabilities": ["chat", "code", "text_generation"],
      "task_categories": ["chat", "coding"],
      "reasoning_level": "standard",
      "coding_level": "advanced",
      "input_modalities": ["text"],
      "output_modalities": ["text"],
      "context_length": 32768,
      "max_output_tokens": 8192,
      "cost_per_1k_tokens_usd": 0,
      "limitations": ["CPU-only fixture"],
      "model_version": "1.0.0"
    },
    "verified": {
      "capabilities": ["chat", "code", "text_generation"],
      "task_categories": ["chat", "coding"],
      "reasoning_level": "standard",
      "coding_level": "advanced",
      "input_modalities": ["text"],
      "output_modalities": ["text"],
      "context_length": 32768,
      "max_output_tokens": 8192,
      "cost_per_1k_tokens_usd": 0,
      "limitations": ["CPU-only fixture"],
      "model_version": "1.0.0",
      "verified_at": "2026-12-22T00:00:00.000Z",
      "verification_method": "benchmark",
      "verified_by": "owner:primary",
      "evidence": ["artifacts/benchmarks/routing/post-change.json"],
      "latency": { "p50_ms": 250, "p95_ms": 400, "sample_size": 20 },
      "reliability": {
        "success_rate": 0.98,
        "timeout_rate": 0.01,
        "error_rate": 0.01,
        "sample_size": 20
      }
    }
  }
}
```

The example is illustrative. `local-models.json` is still empty, so no model is advertised as
verified until the owner records real evidence.

### 2. Capability-aware Model Router

`intelligence/router/model-router.ts` now performs hard eligibility checks before scoring:

- excluded model ids;
- enabled state;
- compatibility status must be `verified`;
- verified profile required, when requested;
- controlled runtime endpoint and supported modality;
- open circuit breaker and model availability;
- required capabilities;
- task category;
- minimum reasoning level and coding level;
- required input/output modalities;
- context length;
- minimum output tokens;
- cost per 1k tokens;
- minimum reliability, maximum timeout rate, and maximum error rate;
- maximum observed/verified latency;
- RAM and VRAM budgets;
- hardware fit on a local node.

Eligible models are then scored deterministically. Factors include preferred model/runtime,
immediate execution capacity, local node, low-priority resource penalty, verified context capacity,
task-category fit, verified reasoning/coding level, observed reliability, observed latency, cost,
model size, and the existing bounded measured-performance tie-breaker.

The router does not default to the largest model. Classification work can select a small model;
coding work can select a mid-size coder; long-context work selects only a model that verifies the
required context. Every factor is recorded with its weight and explanation.

`RoutingDecision` now includes `decision_trace`:

- the normalized request;
- every considered model;
- eligible/rejected state;
- rejection code and reason;
- profile source (`verified_profile` or `legacy_registry`);
- score and every scoring factor;
- selected model, selected score, selected factors, and fallback candidates.

`routeAndInfer()` writes a `model.routing.decided` audit event containing the decision and trace.
Model outputs remain marked `untrusted_model_output`.

### 3. Verified fallback chain

`intelligence/providers/m2/provider-intelligence.ts` now:

- re-runs the full capability and quality filters for each fallback candidate;
- excludes a model after it fails;
- records `fallback_attempts` and `fallback_details`;
- stops after the configured retry limit;
- never downgrades below a requested reasoning level, coding level, reliability floor, context
  requirement, output limit, or latency/cost budget;
- returns `owner_intervention_required: true` when local fallback is exhausted;
- never falls back to a paid third-party AI API;
- still requires explicit owner approval before any configured external provider is invoked.

### 4. Runtime availability and health

`intelligence/lifecycle/lifecycle-types.ts` adds `ModelHealthStats` and failure kinds
(`timeout`, `error`, `unavailable`, `cancelled`).

`intelligence/lifecycle/model-lifecycle-manager.ts` now records:

- attempts, successes, failures;
- timeouts, errors, cancellations;
- total and average latency, last latency;
- success rate, timeout rate, error rate;
- token totals;
- fallback count;
- consecutive failures and circuit state;
- last success/failure time and last error.

`recordSuccess`, `recordFailure`, and `recordFallback` update these counters. The existing circuit
breaker and `recoverModel()` path remain in use. Persisted provider usage can also feed observed
health, so observations survive a process restart when the provider usage store is durable.

### 5. API surface

`POST /api/providers/route` and `POST /api/providers/invoke` now accept:

- `task_category`;
- `min_reasoning_level`;
- `min_coding_level`;
- `min_reliability`;
- `max_timeout_rate`;
- `max_error_rate`;
- `max_latency_ms`;
- `max_cost_per_1k_tokens_usd`;
- `min_output_tokens`;
- `required_input_modalities`;
- `required_output_modalities`;
- `require_verified_profile`.

`GET /api/providers` now returns `model_health` with observed and persisted health per local model.

## Routing benchmark

New script: `scripts/phase23-routing-benchmark.ts`; command: `npm run bench:phase23:routing`.

The same eight legacy-compatible routing cases were run against the pre-change `HEAD` and the
post-change worktree:

| Case                         | Pre-change selected | Post-change selected | Post-change trace |
| ---------------------------- | ------------------- | -------------------- | ----------------- |
| `coding`                     | `coder-7b`          | `coder-7b`           | present           |
| `reasoning`                  | `reasoner-14b`      | `reasoner-14b`       | present           |
| `long_context`               | `longctx-32k`       | `longctx-32k`        | present           |
| `lightweight_classification` | `small-chat-4k`     | `small-chat-4k`      | present           |
| `context_mismatch`           | unavailable         | unavailable          | present           |
| `resource_constraint`        | unavailable         | unavailable          | present           |
| `unavailable_preferred`      | `longctx-32k`       | `longctx-32k`        | present           |
| `fallback_selection`         | `coder-13b`         | `coder-13b`          | present           |

Outcomes are unchanged for the legacy cases. Trace coverage moved from `0 / 8` to `8 / 8`.
Average routing p50 was `0.0056 ms` before and `0.0141 ms` after on this host. Both values are
microseconds-scale; the increase is the cost of building the explainability trace. These numbers
measure routing overhead only, not model quality.

Evidence:

- `artifacts/benchmarks/routing/pre-change.json`
- `artifacts/benchmarks/routing/post-change.json`

## Tests

New file: `intelligence/tests/capability-routing.test.ts`.

The seven tests cover:

1. verified-profile routing for coding, reasoning, classification, long context, latency bounds,
   and output limits;
2. declared versus verified capability separation and registry rejection of inconsistent profiles;
3. unsupported task categories, context mismatch, memory budget, unavailable models, and
   unverified-profile rejection;
4. observed reliability, circuit opening, and controlled recovery;
5. real HTTP timeout observations and timeout-rate rejection;
6. fallback without quality downgrade, retry-limit exhaustion, fallback details, and owner
   intervention;
7. provider credential non-exposure and raw-key rejection.

Verification results:

| Command                                                        | Result                                              |
| -------------------------------------------------------------- | --------------------------------------------------- |
| `npx tsc --noEmit`                                             | pass                                                |
| `npm test`                                                     | `568` tests, `557` pass, `11` skipped, `0` fail     |
| `npx tsx --test intelligence/tests/capability-routing.test.ts` | `7 / 7` pass                                        |
| `npm run build`                                                | pass                                                |
| `npm run test:e2e:control-plane`                               | `27 / 27` pass                                      |
| `npm run bench:phase23`                                        | `4 / 4` scenarios, `57 / 57` checks, policy `4 / 4` |

## Honest limits

- **No live capability profiles.** `local-models.json` still has `models: []`. The test fixtures use
  synthetic profiles. No live Ollama model was benchmarked for task quality.
- **No live fallback quality claim.** The fallback tests use a deterministic local HTTP fixture.
  They prove selection, exclusion, retry limits, and no quality downgrade. They do not prove that a
  real model will produce good output.
- **External providers are approval-gated, not automatic fallbacks.** A paid external provider is
  never selected as a silent fallback. Existing data-class and owner-approval rules still apply.
- **Latency numbers are machine-specific.** Compare routing runs on the same host.
- **Health is process-local unless provider usage is persisted.** The SQLite provider usage store is
  the durable source; the in-memory lifecycle counters reset on restart.

## Files

- `intelligence/model-registry/model-capability-types.ts` (new)
- `intelligence/model-registry/local-model-registry.ts`
- `intelligence/model-registry/local-model.schema.json`
- `intelligence/router/model-router.ts`
- `intelligence/router/router-types.ts`
- `intelligence/router/index.ts`
- `intelligence/lifecycle/lifecycle-types.ts`
- `intelligence/lifecycle/model-lifecycle-manager.ts`
- `intelligence/lifecycle/index.ts`
- `intelligence/providers/m2/provider-types.ts`
- `intelligence/providers/m2/provider-intelligence.ts`
- `control-plane/server/m2-routes.ts`
- `scripts/phase23-routing-benchmark.ts` (new)
- `intelligence/tests/capability-routing.test.ts` (new)
- `docs/tejaura-forge/agent-runtime/PHASE_23_2_EVIDENCE_GATE.md` (new)
- `docs/tejaura-forge/evidence/phase-23-2-capability-routing.json` (new)
