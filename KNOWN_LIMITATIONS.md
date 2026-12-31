# TEJAURA Known Limitations

1. **No Git Metadata in Container:** `/app/applet` contains no `.git` directory (`fatal: not a git repository`). Target branch `feature/tejaura-final-remediation` and commit SHAs must be created from a git-backed checkout outside this container.
2. **Docker Unavailable:** Container sandbox isolation tests cannot run in this environment; production mode correctly rejects `mock_sandbox_v1`.
3. **Playwright Revision Mismatch:** Container caches `chromium_headless_shell-1247` / `ffmpeg-1011` rather than `1260` / `1013`. Both `playwright.config.ts` and `playwright.control-plane.config.ts` support `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.
4. **No Local GPU AirLLM/Ollama Worker:** Local GPU inference is not attached in this container. Department 01 falls back cleanly to deterministic analytical logic or the explicit `GeminiDepartmentModelWorker` external adapter (when `GEMINI_API_KEY` is configured and `TEJAURA_DISABLE_REMOTE_GEMINI !== "1"`).
5. **Gemini Search Quota (`429`):** On the current ambient key, `tools: [{ type: "google_search" }]` hits HTTP `429` quota exhaustion after hanging ~32s; `studio-routes.ts` cleanly falls back to non-search responses with an explicit honesty notice.
6. **External Rate Limiter Scope:** `/api/studio` rate limiting is in-memory per process; multi-replica production deployments should back it with a shared store (e.g., Redis).
7. **Other 8 Departments:** Departments 02–09 are registered and routed via `OrganisationExecutionService` / `SecurityDivision`, but have not yet received the same dedicated end-to-end remediation pass completed for Department 01.
8. **Deploy Service Gate:** Direct internal calls to `ManagementService.deployProject` outside HTTP routes should enforce the assurance release gate directly inside the service before claiming 100% deploy enforcement.
