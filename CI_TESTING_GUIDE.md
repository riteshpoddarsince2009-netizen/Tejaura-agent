# TEJAURA — CI & Testing Guide

## Required Runtime

- **Node.js:** `22` (`.nvmrc` = `22`, `package.json` `engines.node` = `>=22.13.0` to satisfy `pdfjs-dist@6.5.438` and `node:sqlite`).
- **Install command:** `npm ci --legacy-peer-deps` (required because of the Vite/esbuild peer graph).
- **Important:** Do **not** delete `package-lock.json` and do **not** bypass `npm ci`. Whenever adding or updating packages in `package.json`, sync `package-lock.json` with:
  ```bash
  npm install --package-lock-only --legacy-peer-deps
  ```

## GitHub Actions Workflow (`.github/workflows/phase-2-3-qa.yml`)

Triggers:
- `pull_request` (all target branches)
- `push` to `main` and `feature/**`
- `workflow_dispatch`

Jobs:
1. **`typecheck-unit-build`**: `npm ci --legacy-peer-deps` -> `npm audit --omit=dev --audit-level=high` -> `npm run typecheck` -> `npm run lint` -> `TEJAURA_DISABLE_REMOTE_GEMINI=1 npm test` -> `npm run build` -> upload `dist`.
2. **`browser-tests`**: `npm ci --legacy-peer-deps` -> `npx playwright install --with-deps chromium` -> `npm run build` -> `TEJAURA_DISABLE_REMOTE_GEMINI=1 npm run test:e2e:preview`.
3. **`control-plane-browser-tests`**: `npm ci --legacy-peer-deps` -> `npx playwright install --with-deps chromium` -> `npm run build` -> `TEJAURA_DISABLE_REMOTE_GEMINI=1 npx playwright test -c playwright.control-plane.config.ts`.

Permissions: `contents: read` (least privilege), `persist-credentials: false`.

## Local Commands

```bash
npm ci --legacy-peer-deps
npm audit --omit=dev --audit-level=high
npm run typecheck
npm run lint
TEJAURA_DISABLE_REMOTE_GEMINI=1 npm test
npm run build
npx tsx scripts/role-readiness-audit.ts
```

## Optional Backend Strict Typecheck Diagnostic

`npm run typecheck` currently checks `src/`, `vite.config.ts`, and `eslint.config.js`. To inspect backend files directly:
```bash
npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --allowImportingTsExtensions --skipLibCheck --strict --types node server.ts
```
*(Currently reports 173 Express 5 `req.params` `TS2345` errors across 12 route files; the 2 non-param errors in `studio-routes.ts` have been fixed.)*

## Git Branch / Push Commands (Run Locally Where `.git` Exists)

This container workspace has no `.git` directory. On a cloned repository:
```bash
git status
git checkout -b feature/tejaura-complete-remediation
git add -A
git commit -m "fix: sync lockfile, harden CI & studio security, enforce service deploy gate"
git push -u origin feature/tejaura-complete-remediation
```
