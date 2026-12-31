# TEJAURA — Model Router Status

**Source Inspected:** `intelligence/router/model-router.ts`  
**Core Guarantee:** Deterministic, local-first routing. **No hidden paid third-party AI API fallback.**

## Verified Behaviors (Backed by Live Test Suite)

The `intelligence/tests/*.test.ts` suite passed **0 failures** covering:
1. **No-Model Fail Closed:** Returns `NO_MODELS_REGISTERED` when `LocalModelRegistry` is empty; never silently calls a paid API.
2. **Data-Class Isolation:** Class C and D data are blocked from external providers even when preferred; private content is auto-classified before dispatch.
3. **Capability & Hardware Verification:** Validates RAM, VRAM, storage, GPU, runtime, online status, reasoning level, and coding level before selecting a candidate.
4. **Cooldown & Error Classification:** Distinguishes authentication failures, rate limits, and workspace budget `403` errors; opens cooldown and avoids retrying exhausted external providers.
5. **Budget Enforcement:** Daily and per-mission provider budgets are enforced before dispatch.
6. **External Adapters:** `GeminiDepartmentModelWorker` is strictly opt-in, marks outputs `untrusted_model_output: true`, enforces TEJAURA identity, and respects `TEJAURA_DISABLE_REMOTE_GEMINI=1` (verified offline in unit/CI tests).
7. **Endpoint Guard:** Rejects untrusted endpoints, credentials in URLs, paid third-party URLs, plaintext remote HTTP, and redirects.
8. **Streaming & Cancellation:** Supports SSE streaming reconstruction, request timeouts, and caller `AbortSignal` cancellation.

## Honest Limitations

- No live GPU inference test (`AirLLM` / `Ollama` / `vLLM` / `llama.cpp`) could be run inside this container environment (no GPU / local daemon running).
- Local model registry starts empty by default until the human owner registers and verifies self-hosted models.
- External Gemini calls are configured via server-side environment secrets and disabled during automated tests with `TEJAURA_DISABLE_REMOTE_GEMINI=1`.
