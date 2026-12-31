# TEJAURA — Test Results

**Date:** 2026-12-31  
**Runtime:** Node `v22.24.0`, npm `10.9.9`  
**Isolation:** `TEJAURA_DISABLE_REMOTE_GEMINI=1`

| Suite / Command | Result | Details |
|---|---|---|
| `npm run typecheck:frontend` | **PASS** | `tsc --noEmit -p tsconfig.json` -> exit 0 (0 errors) |
| `npm run typecheck:backend` | **PASS** | `tsc --noEmit -p tsconfig.backend.json` -> exit 0 (0 errors; down from 177) |
| `npm run typecheck:all` | **PASS** | Combined frontend + backend -> exit 0 (0 errors) |
| `npm audit --omit=dev --audit-level=high --json` | **PASS** | `info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0` |
| `npm ci --legacy-peer-deps --dry-run` (isolated temp dir) | **PASS** | Exit 0 (`added 594 packages in 1s`) |
| `intelligence/ core/ contracts/ execution/` tests | **PASS** | 173 tests: 165 pass, 0 fail, 8 skipped (Docker unavailable) |
| `agents/tests/*.test.ts` + `studio-security-negative.test.ts` | **PASS** | 61 tests: 61 pass, 0 fail, 0 skipped |
| `control-plane/tests/[a-m]*.test.ts` | **PASS** | 291 tests: 288 pass, 0 fail, 3 skipped (Docker unavailable) |
| `control-plane/tests/[n-z]*.test.ts` + `audit/*.test.ts` | **PASS** | 337 tests: 335 pass, 0 fail, 2 skipped (Docker unavailable) |
| **Post-Express-5-refactor route & kill-switch rerun** | **PASS** | 14 suites, **72 tests: 72 pass, 0 fail, 0 skipped** (`agent-interop`, `business-ops`, `desktop`, `domain`, `evolution`, `phone`, `security-division`, `workforce`, `studio-security-negative`, `route-auth`, `triggers`, `publishing`, `self-build`, `desktop-companion`) |
| **Unique Unit/Integration Total** | **PASS** | **861 unique tests: 848 pass, 0 fail, 13 skipped (Docker unavailable)** |
| `scripts/role-readiness-audit.ts` | **PASS** | 62/62 records ready (`59` `mission_handler`, `3` `dedicated_security_division`, `0` blocked) |
| Docker container sandbox tests | **BLOCKED** | Docker daemon not available inside container (configured in CI `docker-sandbox-tests` job) |
| Playwright browser E2E (`tests/e2e/` + control-plane) | **BLOCKED** | Container cache Chromium `1247` vs Playwright `1260` (configured in CI `browser-e2e` job) |
| GitHub Actions live run | **BLOCKED** | No `.git` directory / remote push access inside `/app/applet` |
