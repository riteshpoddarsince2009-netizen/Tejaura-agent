# TEJAURA — Remaining External & Infrastructure Blockers

1. **Docker Daemon Unavailable in Container (`BLOCKED`):**
   - `docker` binary and daemon are not present inside `/app/applet`; `13` container isolation tests cleanly skip (`# SKIP`) in local runs (these ran as `PASS` in CI Run `53088441514` `Docker sandbox isolation tests` job).
2. **Local GPU & Ollama / AirLLM Worker Runtime Unavailable (`BLOCKED`):**
   - `nvidia-smi` and `ollama` are absent and `127.0.0.1:11434` is unreachable. `scripts/verify-local-inference.ts` fails closed with `PROVIDER_FALLBACK_EXHAUSTED` and zero hidden cloud API calls. Live inference across `requires_model: true` `agent_loop` roles remains `BLOCKED` until executed on host GPU hardware.
3. **Playwright Browser Binary Missing in Container (`BLOCKED`):**
   - `/ms-playwright/chromium-1260/chrome-linux64/chrome` does not exist in `/app/applet`, blocking local execution of `tests/e2e/` and `playwright.control-plane.config.ts`.
4. **CI Run `53088441514` Control-Plane E2E Completion (`NOT TESTED` / Unconfirmed):**
   - `7/8` CI jobs succeeded, and Job 8 (`Browser E2E and accessibility tests`) finished Prototype E2E (`PASS`) with `Control-plane E2E tests` still `in_progress` at last live poll prior to anonymous GitHub REST API rate limiting.
5. **Missing `.git` Directory in `/app/applet` (`BLOCKED`):**
   - Local workspace container has no `.git` metadata; commit creation, branching, and pushing remediations to `riteshpoddarsince2009-netizen/Tejaura-agent` must run from a local Git checkout.
6. **External Paid Gateway & Independent Pentest (`NOT TESTED`):**
   - No live Stripe/Razorpay test keys or third-party human security audit have been run.
