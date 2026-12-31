# TEJAURA — Next Task

1. **Push & Run GitHub Actions CI (Human Owner / Local Git):**
   - Create and push `feature/tejaura-complete-remediation` with the commands in `CI_TESTING_GUIDE.md`.
   - Confirm all 3 jobs pass in `.github/workflows/phase-2-3-qa.yml` (`typecheck-unit-build`, `browser-tests`, `control-plane-browser-tests`).
2. **Resolve Backend Strict Typecheck (`tsconfig.server.json`):**
   - Add a small `paramString(value)` helper across the 12 route files with the 173 Express 5 `TS2345` `string | string[]` errors, then add `tsconfig.server.json` to `npm run typecheck`.
3. **Run Docker Container Sandbox Tests:**
   - Execute `npm test` on a host/CI runner with Docker available to close the 13 skipped container isolation tests.
4. **Local Model Runtime Smoke Test:**
   - Configure and verify a local `AirLLM` / `Ollama` runtime on GPU hardware and run `scripts/verify-local-inference.ts`.
5. **Independent Security & Production Gate Sign-Off:**
   - Perform an independent human security review before any public production launch (`L4` owner approval required).
