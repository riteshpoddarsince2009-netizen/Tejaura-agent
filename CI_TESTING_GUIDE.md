# CI & Local Testing Guide

## Required Scripts
- **Typecheck:** `npx tsc --noEmit`
- **Lint:** `npm run lint`
- **Build:** `npm run build`
- **Unit & Integration Tests:** `npm test` (runs `tsx --test` across `agents/tests/*.test.ts`, `control-plane/tests/*.test.ts`, `execution/tests/*.test.ts`)
- **Targeted Security / Dept 01 Tests:**
  - `npx tsx --test control-plane/tests/route-auth.test.ts`
  - `npx tsx --test control-plane/tests/intelligence-department.test.ts`
  - `npx tsx --test control-plane/tests/file-ingestion.test.ts`
  - `npx tsx --test control-plane/tests/m1-conversation-api.test.ts`
  - `npx tsx --test control-plane/tests/ui-render.test.ts`
- **Playwright Browser Tests:**
  - Prototype E2E: `npm run test:e2e` / `npm run test:e2e:preview`
  - Control-plane E2E: `npx playwright test -c playwright.control-plane.config.ts`
  - Both configs honor `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when a custom browser binary is provided.

## Container Browser Binary Note
`/ms-playwright` currently contains:
- `chrome-headless-shell-linux64`
- `chromium_headless_shell-1247`
- `ffmpeg-1011`

If `@playwright/test` expects revision `1260` / `ffmpeg-1013`, install matching binaries in CI with:
```bash
npx playwright install chromium
```
Do **not** report Playwright suites as passed unless they actually execute and pass.

## Environment Isolation for Tests
- `m1-conversation-api.test.ts` clears `process.env.GEMINI_API_KEY` inside its harness so it deterministically verifies offline SSE `event: message.error` handling.
- Set `TEJAURA_DISABLE_REMOTE_GEMINI=1` in CI to guarantee zero external Gemini calls during automated tests.
