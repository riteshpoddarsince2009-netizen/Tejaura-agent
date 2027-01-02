# DEPARTMENT 01 — REMAINING BLOCKERS

**Release Gate Verdict:** `PARTIALLY OPERATIONAL`  
Every blocker below is real, observed, and intentionally left unmasked (no fake fallbacks, no hidden paid APIs, no skipped security checks).

---

## 1. Active Blockers

| ID | Blocker | Severity | Status | Observed Evidence | Required Next Step |
|---|---|---|---|---|---|
| `BLK-01` | Local Ollama LLM runtime unavailable | High | `BLOCKED` | `http://127.0.0.1:11434/api/tags` returns `ECONNREFUSED`. `TEJAURA_LIVE_MODEL=1` is `NOT_TESTED`. `imission_c580336bd7` blocked with `BLOCKED_MODEL_UNAVAILABLE` (5 agents) and `BLOCKED_NO_OPPORTUNITY_EVIDENCE` (`INT-004`). | Deploy/start a free local Ollama server with an approved open-weight model (e.g., `llama3.2` / `qwen2.5`), then re-run `TEJAURA_LIVE_MODEL=1 npx tsx --test control-plane/tests/intelligence-dept-activation.test.ts` and a live mission probe. |
| `BLK-02` | Independent web search discovery provider not configured | Medium | `BLOCKED` | `health.research_search_configured: false` (`research_mode: "https_fetch_only"`). Requests requiring autonomous keyword search fail closed with `BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED`. | Configure a free-first/self-hosted search provider (e.g., SearXNG) or owner-supplied RSS/allowlisted URL feeds and verify live keyword-to-citation discovery. |
| `BLK-03` | Docker daemon unavailable in sandbox | Medium | `NOT_TESTED` | 8 tests in `execution/tests` (plus container-dependent tests in `control-plane/tests`, 13 skipped total across 105 files) skipped cleanly because Docker with `node:22-alpine` is absent. | Run full suite on a host with Docker available (or configured `TEJAURA_CONTAINER_COMMAND`) to verify OS-isolated container execution. |
| `BLK-04` | Missing `/ms-playwright/ffmpeg-1013/ffmpeg-linux` in sandbox | Low (Env) | `BLOCKED` (default video capture) | Default `npm run test:e2e:preview` errored on all 110 tests because `playwright.config.ts` sets `video: "retain-on-failure"` while sandbox provides `/ms-playwright/ffmpeg-1011`. All 110/110 preview E2E tests passed when run with `video: "off"` override. | Install matching Playwright ffmpeg revision (`npx playwright install ffmpeg`) in CI/host environment or align browser image revision. |
| `BLK-05` | No `.git` metadata or `gh` CLI credentials in `/app/applet` | Low (Env) | `NOT_TESTED` | Sandbox workspace has no `.git` repository or GitHub authentication; branch name, commit SHA, and remote GitHub Actions CI run status could not be verified here. | Run `git status`, `git log -n 1`, and inspect remote CI runs from the repository host before merging or deploying. |
| `BLK-06` | Real commercial/business telemetry empty in clean DB | Informational | `BLOCKED` (for real KPI insights) | Clean SQLite stores contain 0 verified expense records, 0 supplied candidate opportunities, and 0 real competitor URLs; specialists correctly report `null`/`0` instead of synthetic figures. | Populate owner-verified expense intents, allowlisted competitor URLs, and opportunity candidate inputs before using Department 01 outputs for business decisions. |

---

## 2. Non-Blocking Observations

- **Vite HMR WebSocket port warning (`24678` in use):** Appears during Playwright `webServer` runs because the host dev server already occupies port `24678`; HMR is disabled in this environment and tests pass cleanly.
- **Monolithic `npm test` timeout:** Running all 105 test files in a single exec stream exceeded the 360s container stream deadline after 75+ passing suites; running them in 3 batches completed cleanly with **708 tests, 695 pass, 0 fail, 13 skipped**.
- **Pre-existing ESLint warnings:** 18 `react-refresh` / `exhaustive-deps` warnings remain in unrelated legacy files; 0 ESLint errors across the codebase and 0 warnings in new Department 01 files.
