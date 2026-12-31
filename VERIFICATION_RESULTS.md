# TEJAURA Verification Results

**Date:** 2026-12-31  
**Environment:** Linux container (`/app/applet`), Node.js with `tsx`, Docker unavailable, `.git` absent.

## Executed Checks & Exact Outputs

| Check | Command | Result | Verdict |
|---|---|---|---|
| TypeScript Typecheck | `npx tsc --noEmit` | Exit code `0`, 0 errors | **PASSED** |
| Dependency Audit | `npm audit --json` | `info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0` | **PASSED** |
| PDF File Ingestion | `npx tsx --test control-plane/tests/file-ingestion.test.ts` | `15/15` pass (`0` fail, `11.47s`) after installing `pdfjs-dist` | **PASSED** |
| Route Auth & CSRF Probe | `npx tsx --test control-plane/tests/route-auth.test.ts` | `1/1` pass (all `/api/studio/*` private GET/POST return `401` unauth, `403` without CSRF, `/api/studio/status` exposes `TEJAURA` / `Ritesh Poddar`) | **PASSED** |
| M1 Conversation SSE API | `npx tsx --test control-plane/tests/m1-conversation-api.test.ts` | `2/2` pass (`3.3s`; isolated from ambient `GEMINI_API_KEY`) | **PASSED** |
| Department 01 Full Suite | `npx tsx --test control-plane/tests/intelligence-department.test.ts` | `13/13` pass (`7.6s`; covers identity, `INT-001`..`INT-007`, parallel waves, adaptive Wave 3, fallback discovery selection, `AbortSignal` cancellation) | **PASSED** |
| Frontend UI & Secret Guard | `npx tsx --test control-plane/tests/ui-render.test.ts` | `10/10` pass (`216ms`; verifies zero secrets in `localStorage`) | **PASSED** |
| Production Build & Lint | `compile_applet` + `lint_applet` | Executed at end of turn | See final summary |
| Playwright E2E (revisions `1260`/`1013`) | Container has `1247`/`1011` only | Missing matching browser revision binaries | **BLOCKED** |
| Docker Sandbox Isolation Tests | Docker unavailable in container | 11 container tests skipped in baseline | **BLOCKED** |
| Git Branch / Commit SHA | `git status` | `fatal: not a git repository` | **BLOCKED** |
