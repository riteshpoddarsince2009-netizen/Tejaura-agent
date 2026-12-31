# TEJAURA — Complete Repository Audit

**Product Identity:** TEJAURA — Sentient Autonomous AI Operating Ecosystem  
**Creator / Founder:** Ritesh Poddar  
**Audit Date:** 2026-12-31  
**Workspace Environment:** Node `v22.24.0`, npm `10.9.9`  
**Git Metadata Status:** `BLOCKED` (`.git` directory is not present in `/app/applet`; branch switching and commit SHA inspection cannot run inside this container).

---

## 1. Executive Summary

This audit inspects the full TEJAURA repository across lockfiles, CI workflows, authentication/CSRF/RBAC, Studio APIs, control-plane routes, backend TypeScript coverage, production assurance enforcement, model routing, Department 01 (`INT-001`–`INT-007`), and all 9 operating departments + Office of the CEO (62 total agent records).

| Finding ID | Severity | Area | Status | Summary |
|---|---|---|---|---|
| AUD-001 | P0 | Studio API Security | **FIXED** | Unauthenticated pre-auth bypass in `server.ts` removed; `/api/studio/*` mounted inside `createControlPlaneApp` with `requireOwnerAuth`, CSRF, rate limiting, ID validation, and TEJAURA identity compliance. |
| AUD-002 | P0 | CI Lockfile Sync (`EUSAGE`) | **FIXED** | `package-lock.json` was missing `pdfjs-dist@6.5.438` and optional `@napi-rs/canvas@1.2.1` (updated in `bun.lock` only). Synced with `npm install --package-lock-only --legacy-peer-deps` and verified with `npm ci --legacy-peer-deps --dry-run`. |
| AUD-003 | P1 | Node Version Constraint Mismatch | **FIXED** | `.nvmrc` was `20.17.0` and `package.json` `engines.node` was `>=20.17.0`, conflicting with `pdfjs-dist@6.5.438` (`>=22.13.0 || >=24`) and `node:sqlite`. Updated to `.nvmrc: 22` and `engines.node: ">=22.13.0"`. |
| AUD-004 | P1 | Production Deploy Assurance Bypass | **FIXED** | `assurance.assertApprovedForDeploy(...)` ran only in the HTTP route handler (`create-control-plane-app.ts`), allowing direct internal calls to `ManagementService.deployProject()` to bypass the gate. Moved/wired enforcement inside `ManagementService.deployProject()`. |
| AUD-005 | P1 | GitHub Actions QA Coverage | **FIXED** | `.github/workflows/phase-2-3-qa.yml` previously ran only on `main`, did not isolate remote Gemini calls (`TEJAURA_DISABLE_REMOTE_GEMINI=1`), omitted `npm audit`, and omitted `control-plane-browser-tests`. Updated all four. |
| AUD-006 | P1 | Backend Strict Typecheck Gap | **PARTIALLY FIXED** | `tsconfig.json` only checks `src/`, `vite.config.ts`, and `eslint.config.js`. Running strict `tsc` on `server.ts` surfaced 175 errors across 12 files: 173 `TS2345` (Express 5 `@types/express` `req.params` typed as `string | string[]`), plus 2 real errors in `control-plane/studio/studio-routes.ts` (`TS2322` `AuditResourceType`, `TS2352` `AsyncIterable` cast). Both real errors in `studio-routes.ts` were fixed; the 173 Express 5 param-typing annotations remain documented as follow-up tech debt. |
| AUD-007 | P1 | Dept 01 Discovery & Cancellation | **FIXED** | Unreachable empty-selection fallback fixed, `AbortSignal` cancellation + retry + adaptive Wave 3 added, `GeminiDepartmentModelWorker` gated by `TEJAURA_DISABLE_REMOTE_GEMINI=1`, and CEO delegation wired via `setIntelligenceMissionRunner()`. |
| AUD-008 | P2 | Dept 01 UI Optimistic Defaults | **FIXED** | Replaced hardcoded `'healthy'` / `7 / 7 Available` fallbacks with truthful `loading` / `auth required` / `unavailable` / `healthy` / `degraded` / `halted` + model runtime state. |
| AUD-009 | P2 | Environment Blockers | **BLOCKED** | No `.git` metadata, no Docker daemon (13 container tests skipped), and Playwright browser revision mismatch in container cache (`chromium_headless_shell-1247` vs `1260`). |

---

## 2. Route Authentication Scan

Scanned **585** route handlers across `control-plane/server/*.ts` and `control-plane/studio/*.ts`.
Only **25** handlers do not invoke `requireOwnerAuth` inline in their opening 8 lines, and every single one is intentionally public, device-signed, or webhook-verified:
- Public liveness/auth status: `GET /api/health`, `GET /api/studio/status`
- Owner auth lifecycle: `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/recover`
- Device pairing/signed device routes: `POST /api/v1/desktop/pair`, `POST /api/v1/phone/pair`, and `desktop/device/*` + `phone/device/*` (`deviceAuth` signed `METHOD\nPATH\nTIMESTAMP\nNONCE`)
- Fail-closed webhooks: `/api/webhooks/revenue/:provider`, `/api/webhooks/telegram`, `/api/webhooks/voice`, `/api/webhooks/discord` (all fail closed when secrets/public keys are missing or invalid)

Zero unintended unauthenticated private routes were found.

---

## 3. Dependency & Security Audit

- `npm audit --omit=dev --audit-level=high --json`: **0 vulnerabilities** (`info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0`; 317 prod, 216 dev, 119 optional, 600 total).
- `package-lock.json` verified in sync with `package.json` via `npm ci --legacy-peer-deps --dry-run` in an isolated temp directory (`added 594 packages in 1s`, exit code `0`).
