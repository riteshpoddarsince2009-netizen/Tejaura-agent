# TEJAURA — Model Runtime & Hardware Verification Report

**Verification Date:** 2026-12-31  
**Host Telemetry:** Linux `x64`, `2` CPU cores, `4.00 GB` RAM (`2.91 GB` free), GPU (`nvidia-smi`): `NOT INSTALLED`, Ollama CLI: `NOT INSTALLED`, Docker CLI: `NOT INSTALLED`, Python: `Python 3.11.2`.

---

## 1. Automated Unit & Protocol Verification (`PASS`)

| Suite / Command | Result | Evidence |
|---|---|---|
| `npx tsx --test intelligence/tests/*.test.ts` | **PASS** | `75/75` (combined with billing/revenue/audit batch; 0 fail, 0 skip) |
| `python3 -m unittest workers/airllm/test_worker.py` | **PASS** | `2/2` tests passed in `1.081s` |
| Endpoint Guard (`isForbiddenThirdPartyHost`) | **PASS** | `api.openai.com` -> `true` (blocked), `api.anthropic.com` -> `true` (blocked) |

---

## 2. Live Runtime Endpoint Probes (Container Environment)

| Runtime Type | Endpoint Probed | Probe Result | Honest Classification |
|---|---|---|---|
| `ollama` | `http://127.0.0.1:11434/api/tags` | `fetch failed` (ECONNREFUSED) | **UNAVAILABLE** (`ollama` not installed) |
| `airllm` | `http://127.0.0.1:8788` | `MISSING_WORKER_AUTH_TOKEN` (fail-closed) | **UNAVAILABLE / FAIL-CLOSED** (no running worker/GPU) |
| `sglang` | `http://127.0.0.1:30000` | `fetch failed` (ECONNREFUSED) | **UNAVAILABLE** |
| `vllm` | `http://127.0.0.1:8000/v1/models` | Container supervisor `HTTP 401` (`models: []`) | **UNAVAILABLE** (port 8000 is host supervisor, NOT vLLM) |
| `llama_cpp` | `http://127.0.0.1:8080/health` | Container proxy HTML `200` (`models: []`) | **UNAVAILABLE** (port 8080 is preview nginx, NOT llama.cpp) |
| `scripts/verify-local-inference.ts` | `127.0.0.1:11434` (`qwen2.5-7b-instruct`) | Exit `1`: `PROVIDER_FALLBACK_EXHAUSTED` | **PASS (Fail-Closed Safety) / UNAVAILABLE (Live Inference)** |

## 3. Guarantee Verification: Zero Hidden Paid Fallback

When `TEJAURA_DISABLE_REMOTE_GEMINI=1` is active (or when all local runtimes are offline and no explicit owner-authorized external invocation is configured), invoking `bundle.providerIntelligence.invoke(...)` fails closed with `PROVIDER_FALLBACK_EXHAUSTED` and performs zero calls to paid third-party providers.
