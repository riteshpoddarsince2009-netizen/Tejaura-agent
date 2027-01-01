# TEJAURA — Remaining External & Infrastructure Blockers

1. **Missing `.git` Directory (`BLOCKED` — Environment Constraint):**  
   - `/app/applet` contains no `.git` metadata or remote credentials. Branch creation (`feature/tejaura-complete-remediation`), commit SHAs, git diffs, and `git push` must be executed from the owner's local clone.
2. **Docker Daemon Unavailable (`BLOCKED` — Container Runtime Constraint):**  
   - `docker` binary and daemon are not installed in this container (`13` container isolation tests skipped cleanly with `# SKIP`, zero silent pass masking).
3. **Playwright Browser Revision Mismatch (`BLOCKED` — Container Cache Constraint):**  
   - `@playwright/test@1.66.1` expects `chromium_headless_shell-1260`, whereas `/ms-playwright/` in the container provides `chromium_headless_shell-1247` / `ffmpeg-1011`. Running E2E tests fails with `Executable doesn't exist at /ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-linux64/chrome-headless-shell`. Wired in `.github/workflows/phase-2-3-qa.yml` (`browser-e2e` job).
4. **No Local GPU or Running LLM Runtime (`BLOCKED` — Hardware Constraint):**  
   - Host has `2` CPU cores, `4 GB` RAM, no NVIDIA GPU (`nvidia-smi` absent), and no Ollama/vLLM/SGLang/AirLLM model server running (`PROVIDER_FALLBACK_EXHAUSTED` verified fail-closed without triggering paid external APIs).
5. **Prettier Repository-Wide Legacy Drift (`INFO` — Non-Blocking):**  
   - All 9 files edited/added in the organisation, tool, and UI layers pass `npx prettier --check`; 308 pre-existing files across legacy docs/tests report formatting warnings if run repo-wide.
6. **Live External Payment Provider / Third-Party Human Security Audit (`OUT OF SCOPE IN CONTAINER`):**  
   - Live Stripe/Razorpay test keys and external third-party human pentest remain owner-managed pre-production steps.
