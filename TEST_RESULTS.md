# TEJAURA — Executed Test Results Summary

**Execution Date:** 2026-12-31  
**Runtime:** Node `v22.24.0`, npm `10.9.9`, Python `Python 3.11.2`

## 1. Executed Test & Build Ledger (Real Measured Outputs)

| Check / Command | Status | Exact Counts & Details |
|---|---|---|
| `npm run typecheck:all` (`tsconfig.json` + `tsconfig.backend.json` strict) | **PASS** | Exit code `0`, `0` TypeScript errors frontend & backend |
| `npm run lint` (`eslint .`) | **PASS** | Exit code `0`, `0` errors (`18` pre-existing warnings) |
| `npm run build` (`vite build`) | **PASS** | `1836` modules transformed, built `dist/index.html`, `dist/forge.html`, `dist/forge-app.html`, `dist/prototype.html`, JS/CSS assets cleanly in `25.21s` |
| `npm audit --omit=dev --audit-level=high` | **PASS** | `0` vulnerabilities |
| `npm test` (full Node `--test` suite across all 7 workspace test trees) | **PASS (with 13 Docker skips)** | **`172` suites (`158` inner), `864` total tests: `851` pass, `0` fail, `0` cancelled, `13` skipped (`Docker with node:22-alpine is unavailable`), duration `529,768 ms`** |
| `control-plane/tests/all-departments-agents.test.ts` + org/dept/role batch | **PASS** | **`63/63` pass** (`12` suites, `0` fail, `0` skip) |
| Security, kill-switch, privacy, RBAC, route-auth & Studio security batch | **PASS** | **`67/67` pass** (`11` suites, `0` fail, `0` skip) |
| Intelligence, billing, revenue & Stage 4.6.1 audit batch | **PASS** | **`75/75` pass** (`18` suites, `0` fail, `0` skip) |
| `python3 -m unittest workers/airllm/test_worker.py` | **PASS** | **`2/2` pass** (`1.081s`) |
| `bash scripts/test-backup-restore.sh` | **PASS** | Exit `0`, tarball created + SHA/content integrity verified (`audit.jsonl`, `dev-master.key`, `identity.enc.json`, `secrets.vault.json`) |
| `npx tsx scripts/role-readiness-audit.ts` | **PASS** | `62` total roles (`59` `mission_handler`, `3` `dedicated_security_division`, `0` blocked) |
| `npx prettier --check` (all 9 modified source/test files) | **PASS** | `All matched files use Prettier code style!` (repo-wide `npx prettier --check .` reports formatting drift in `308` legacy files) |
| `npx tsx scripts/verify-local-inference.ts` | **FAIL / UNAVAILABLE** | Exit `1`: `PROVIDER_FALLBACK_EXHAUSTED` (Ollama offline at `127.0.0.1:11434`, zero hidden cloud fallback triggered) |
| `npx playwright test tests/e2e/accessibility.spec.ts` | **BLOCKED** | `Error: browserType.launch: Executable doesn't exist at /ms-playwright/chromium_headless_shell-1260/...` (container has `1247`, Playwright `1.66.1` expects `1260`) |
| GitHub Actions live CI workflow run | **UNEXECUTED HERE** | `.git` directory absent inside cloud container |

## 2. Skipped Tests Inventory (Honest Disclosure — 13 Skipped)

All `13` skipped tests in `npm test` belong to OS/Docker container sandbox isolation (`node:22-alpine` unavailable / `spawn sudo ENOENT`):
- `agents/tests/stage46-delegation.test.ts` (2 skipped: mission & direct task cancellation in sandbox)
- `control-plane/tests/evolution-sandbox.test.ts` (1 skipped: isolated benchmark container run)
- `control-plane/tests/workbench.test.ts` (2 skipped: real sandbox engineering & recovery retry)
- `execution/tests/stage46-executor-integration.test.ts` (2 skipped: real container engineering delegation)
- `execution/tests/stage46-sandbox.test.ts` (6 skipped: container capabilities, non-root execution, `node --test`, timeout, cancellation, traversal fail-closed)
