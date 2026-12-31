# TEJAURA — Verification Results

**Date:** 2026-12-31  
**Runtime:** Node `v22.24.0`, npm `10.9.9`  
**Remote Gemini Isolation:** `TEJAURA_DISABLE_REMOTE_GEMINI=1`

## Executed Command Evidence

| Check | Result | Exact Evidence |
|---|---|---|
| `npm install --package-lock-only --legacy-peer-deps` | **PASS** | Synced `pdfjs-dist@6.5.438` and `@napi-rs/canvas@1.2.1` into `package-lock.json` (`0 vulnerabilities`). |
| `npm ci --legacy-peer-deps --dry-run` (isolated `/tmp/tejaura-ci-check`) | **PASS** | Exit code `0`, `added 594 packages in 1s`. |
| `npm audit --omit=dev --audit-level=high --json` | **PASS** | `info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0`. |
| `npm run typecheck` | **PASS** | Exit code `0`, 0 errors (`src/`, `vite.config.ts`, `eslint.config.js`). |
| Backend strict diagnostic (`tsc ... server.ts`) | **PARTIAL** | 175 errors across 12 files -> fixed 2 real errors in `studio-routes.ts` (`TS2322`, `TS2352`); 173 Express 5 `req.params` `TS2345` errors remain documented. |
| `intelligence/tests/*.test.ts core/tests/*.test.ts contracts/tests/*.test.ts execution/tests/*.test.ts` | **PASS** | **173 tests: 165 pass, 0 fail, 8 skipped** (Docker unavailable). |
| `agents/tests/*.test.ts control-plane/tests/studio-security-negative.test.ts` | **PASS** | **61 tests: 61 pass, 0 fail, 0 skipped**. |
| `control-plane/tests/[a-m]*.test.ts` | **PASS** | **291 tests: 288 pass, 0 fail, 3 skipped** (Docker unavailable). |
| `control-plane/tests/[n-z]*.test.ts control-plane/tests/audit/*.test.ts` | **PASS** | **337 tests: 335 pass, 0 fail, 2 skipped** (Docker unavailable). |
| **Unique Unit/Integration Total** | **PASS** | **861 unique tests: 848 pass, 0 fail, 13 skipped (Docker unavailable)**. |
| `scripts/role-readiness-audit.ts` | **PASS** | `62` total records (`59` `mission_handler`, `3` `dedicated_security_division`, `0` blocked). |
| `control-plane/tests/stage45-auth-and-management.test.ts` | **PASS** | `2/2` pass (verifies auth, CSRF, projects, and assurance-gated prod deploy). |
| Docker container sandbox tests | **BLOCKED** | Docker daemon not installed in container (`13` skipped). |
| Playwright browser E2E tests | **BLOCKED** | Container Playwright cache has `chromium_headless_shell-1247` / `ffmpeg-1011`, mismatching `@playwright/test@1.66.1` (`1260` / `1013`). Configured to run in GitHub Actions CI. |
| GitHub Actions live CI run | **BLOCKED** | No `.git` metadata / GitHub remote push access inside this container. |
