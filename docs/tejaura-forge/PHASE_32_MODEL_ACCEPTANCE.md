# Phase 32 — Live Local-Model Acceptance

Status: **REAL PASS** for the local-model paths listed below. This document records only what the executed evidence proves.

## Environment

- Ollama on `http://127.0.0.1:11434`.
- Model: `qwen2.5:7b`.
- Provider scope: local. `external_transmission: false`; `paid_api_calls: 0`.
- Docker daemon available through `TEJAURA_CONTAINER_COMMAND="sudo -n docker"`.
- Sandbox image: `node:22-alpine` (pulled before the acceptance runs).

## Executed evidence

| Check | Command | Result | Evidence |
| --- | --- | --- | --- |
| Runtime capability probe | `npm run verify:model-capabilities` | `ok: true`, local only | `evidence/model-capability-probe.json` |
| Live coding benchmark | `npm run bench:live-coding` | 11/11 scenarios, pass rate 1.0 | `evidence/live-coding-benchmark.json` |
| Owner HQ website mission with model-generated files | `npm run verify:phase32:owner-hq:model` | REAL PASS, 7/7 checks | `evidence/phase-32-owner-hq-model-mission.json` |
| Owner HQ research mission with model synthesis | `npm run verify:phase32:owner-hq:model-research` | REAL PASS, 7/7 checks | `evidence/phase-32-owner-hq-model-research.json` |
| Owner HQ supplied-starter mission | `npm run verify:phase32:owner-hq` | REAL PASS | `evidence/phase-32-owner-hq-supplied-mission.json` |
| Full test suite with Docker | `TEJAURA_CONTAINER_COMMAND="sudo -n docker" npm test` | 815/815 pass, 0 skipped | `/tmp/full-test4.log` (run log) |

The model website mission proved:

- A real local model generated `index.html` and `styles.css`.
- The host validated every generated path before writing it.
- The existing `test/site.test.mjs` file was not changed.
- The real Docker sandbox ran `node --test` with exit code 0.
- QA completed, the mission reached `completed`, and every step succeeded.
- Model provenance recorded `qwen2.5:7b`, `provider_scope: local`,
  `data_class: B`, and `external_transmission: false`.

## Implementation

- `intelligence/runtime/adapters/ollama-adapter.ts` supports request JSON mode
  (`format: "json"`) and passes it through `RuntimeInferenceRequest`.
- `agents/model-worker/ollama-model-worker.ts` forwards `json_mode` to the runtime.
- `agents/json-output-recovery.ts` parses fenced JSON, raw newlines inside string
  values, and trailing commas in model output. It rejects prose, arrays, and
  non-object output.
- `agents/generated-file-policy.ts` rejects traversal, absolute paths, `.env`,
  `node_modules`, duplicates, oversized output, and changes to existing tests.
- `agents/delegation-engine.ts` requests complete files from the model, validates
  them, merges them with owner-supplied files, and records
  `model_generated_files`. Model prompts treat supplied repository text as
  untrusted data.
- `scripts/phase32-owner-hq-model-research.ts` checks model-assisted research
  through compile, owner plan approval, runtime ticks, provenance, and report.

## Commands

```bash
npm run verify:model-capabilities
npm run bench:live-coding
npm run verify:phase32:owner-hq
npm run verify:phase32:owner-hq:model
npm run verify:phase32:owner-hq:model-research
```

## Honest limits

- The code-generation request is capped at 1,200 output tokens and asks the model
  to stay under 900 tokens. This keeps generation inside the observed Ollama
  request window on CPU. Larger applications need chunked generation.
- `npm run verify:phase32:owner-hq:scratch` intentionally builds with no starter
  files and no model. It fails closed at `SANDBOX_TEST_FAILED` and then
  `QA_VERDICT_MISSING_OR_INVALID`; it is not a passing path.
- The live coding benchmark runs in a host temporary directory with no network.
  It is not the container isolation boundary used by the mission sandbox.
- The local hash embedding model is deterministic. Semantic quality is not
  benchmarked against a trained embedding model.
- This is not a production deployment approval.
