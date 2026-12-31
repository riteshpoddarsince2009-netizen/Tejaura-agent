# TEJAURA — Known Limitations

1. **No `.git` Metadata in Container:** `/app/applet` has no `.git` directory, so branch creation (`feature/tejaura-complete-remediation`), commit SHAs, and GitHub push cannot execute inside this environment.
2. **Docker Unavailable:** 13 container sandbox isolation tests are skipped in this container and must run on a Docker-enabled runner/host.
3. **Playwright Revision Mismatch:** Container cache holds Chromium revision `1247` / `ffmpeg-1011`, while `@playwright/test@1.66.1` expects `1260` / `1013`. Both prototype and control-plane E2E suites are wired into `.github/workflows/phase-2-3-qa.yml`.
4. **Backend Strict TypeScript Coverage:** `tsconfig.json` only covers `src/`, `vite.config.ts`, and `eslint.config.js`. Strict `tsc` on `server.ts` reports 173 Express 5 `req.params` (`string | string[]`) `TS2345` errors across 12 route files. The 2 non-param errors in `control-plane/studio/studio-routes.ts` have been fixed.
5. **No Live Local GPU Inference Test:** AirLLM/Ollama/vLLM GPU execution cannot be benchmarked inside this container (no GPU hardware / local daemon).
6. **External Security Review & Live Payments:** No independent human security audit and no live Stripe/Razorpay test-mode end-to-end checkout run have been performed.
7. **Node Peer Graph:** `npm ci --legacy-peer-deps` remains required due to the Vite / esbuild peer dependency graph.
