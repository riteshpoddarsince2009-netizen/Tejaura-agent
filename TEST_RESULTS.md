# TEJAURA — Executed Test Results Summary

**Execution Date:** 2026-12-31  
**Runtime:** Node `v22.24.0`, npm `10.9.9` (`TEJAURA_DISABLE_REMOTE_GEMINI=1` set for all automated test batches)  
**Allowed Result Labels:** `PASS` | `FAIL` | `SKIPPED` | `BLOCKED` | `NOT TESTED`

---

## 1. Automated Verification Summary (Exact Measured Counts)

| Check / Command | Status | Exact Counts & Details |
|---|---|---|
| `npm run typecheck:all` | `PASS` | Frontend (`tsconfig.json`) + Backend (`tsconfig.backend.json`, `strict: true`): `0` errors |
| `npm run lint` (`eslint .`) | `PASS` | `0` errors (`18` pre-existing React Hook / Fast Refresh warnings) |
| `npx prettier --check` (all 13 created/modified `.ts` files) | `PASS` | `All matched files use Prettier code style!` |
| `npm run build` (`vite build`) | `PASS` | `1,836` modules transformed, built `dist/` cleanly in `8.54s` |
| `agents/tests`, `contracts/tests`, `core/tests`, `execution/tests`, `intelligence/tests` | `PASS` | **`46` suites, `233` tests: `225` PASS, `0` FAIL, `8` SKIPPED** (`197,901 ms`) |
| `control-plane/tests/[a-g]*.test.ts` | `PASS` | **`32` suites, `191` tests: `190` PASS, `0` FAIL, `1` SKIPPED** (`196,782 ms`) |
| `control-plane/tests/[h-o]*.test.ts` | `PASS` | **`31` suites, `188` tests: `186` PASS, `0` FAIL, `2` SKIPPED** (`122,194 ms`) |
| `control-plane/tests/[p-z]*.test.ts` + `control-plane/tests/audit/*.test.ts` | `PASS` | **`49` suites, `253` tests: `251` PASS, `0` FAIL, `2` SKIPPED** (`150,318 ms`) |
| **Aggregated Node Suite Total (`npm test` tree)** | `PASS` | **`158` suites, `865` tests: `852` PASS, `0` FAIL, `13` SKIPPED** |
| `control-plane/tests/all-departments-agents.test.ts` + `intelligence-department.test.ts` | `PASS` | **`16/16` PASS** (`4` all-dept tests + `12` Dept-01 tests; `46/46` tools verified registered + executable) |
| `bash scripts/test-backup-restore.sh` | `PASS` | Exit `0`, tarball checksum + SQLite `PRAGMA integrity_check` + retention (`3`) verified |
| `npx tsx scripts/role-readiness-audit.ts` | `PASS` | Exit `0`: `62` total roles (`59` `mission_handler`, `3` `dedicated_security_division`, `0` blocked) |
| `npx tsx scripts/verify-local-inference.ts` | `BLOCKED` | Fail-closed safety verified (`PROVIDER_FALLBACK_EXHAUSTED` for `qwen2.5-7b-instruct`); no Ollama/GPU in container |
| Playwright Chromium E2E (`tests/e2e/`) | `BLOCKED` | `/ms-playwright/chromium-1260/chrome-linux64/chrome exists: false` inside container |
| GitHub Actions CI Run `53088441514` | `NOT TESTED` (Final Step) | `7/8` jobs `PASS` (incl. Security audit, Strict typecheck, Unit tests, Docker sandbox isolation, Frontend QA, Prod build, Stage 12 artifact verify); Job 8 (`Browser E2E`): Prototype E2E `PASS`, Control-plane E2E `in_progress` when anonymous GH REST API hit rate limit |

---

## 2. Skipped Test Inventory (`13` Skipped — Zero Silent Masking)

Note: Running monolithic `npm test` sequentially in one shell command exceeded the container's 360-second single-command timeout (`DEADLINE_EXCEEDED`), so the exact same file globs from `package.json` were executed cleanly in 4 deterministic file batches (`0` omitted files). All `13` skipped cases require a real `docker` daemon (`node:22-alpine`), which is absent inside `/app/applet`:
- `execution/tests/stage46-sandbox.test.ts` (`6` skipped)
- `execution/tests/stage46-executor-integration.test.ts` (`2` skipped)
- `agents/tests/stage46-delegation.test.ts` (`2` skipped)
- `control-plane/tests/workbench.test.ts` (`2` skipped)
- `control-plane/tests/evolution-sandbox.test.ts` (`1` skipped)
