# TEJAURA — Model Runtime & Hardware Verification Report

**Verification Date:** 2026-12-31  
**Host Telemetry:** Linux container (`docker`: `NOT INSTALLED`, GPU `nvidia-smi`: `NOT INSTALLED`, Ollama CLI / `127.0.0.1:11434`: `UNREACHABLE`)

---

## 1. Automated Unit & Protocol Verification (`PASS`)

| Suite / Check | Result | Evidence |
|---|---|---|
| `intelligence/tests/*.test.ts` | `PASS` | Included in `233`-test core/intelligence/execution/agents/contracts batch (`0` failures) |
| `scripts/verify-local-inference.ts` (offline endpoint probe) | `BLOCKED` (Live Inference) / `PASS` (Fail-Closed Safety) | Exits `1` cleanly with `PROVIDER_FALLBACK_EXHAUSTED` for `qwen2.5-7b-instruct` |
| `TEJAURA_DISABLE_REMOTE_GEMINI=1` across all Node suites | `PASS` | `852` PASS, `0` FAIL (`13` Docker-skipped) with zero hidden paid API fallback |

---

## 2. Live Runtime Endpoint Probes (Container Environment)

| Runtime Type | Endpoint Probed | Probe Result | Verification Label |
|---|---|---|---|
| `ollama` | `http://127.0.0.1:11434/api/tags` | Unreachable (`curl` empty / connection refused) | `BLOCKED` |
| `airllm` | Local worker (`TEJAURA_AIRLLM_WORKER_URL` unset) | Fail-closed when unconfigured | `BLOCKED` |
| Paid External API Fallback | `TEJAURA_DISABLE_REMOTE_GEMINI=1` enforced | Zero external paid fallback calls | `PASS` |
