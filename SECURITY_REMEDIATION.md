# TEJAURA — Security Remediation Report

**Identity Rule:** Human Owner (`L4`) retains final authority. Agents are capped at `L3`. Deny-by-default. Zero hidden paid API fallbacks.

## Remediations Applied & Verified

| ID | Control | Evidence |
|---|---|---|
| SEC-001 | Removed unauthenticated pre-auth Express wrapper in `server.ts` | `route-auth.test.ts` PASS |
| SEC-002 | Protected all private `/api/studio/*` endpoints with `requireOwnerAuth('governance:read' \| 'governance:write')` | `studio-security-negative.test.ts` PASS (401 unauth, 401 bad cookie, 401 revoked cookie) |
| SEC-003 | Enforced `X-TEJAURA-CSRF: 1` and `Origin`/`Referer` checks on mutations | `studio-security-negative.test.ts` PASS (403 no CSRF, 403 bad Origin) |
| SEC-004 | Added resource ID regex validation (`/^[A-Za-z0-9_-]{1,128}$/`) and Zod body validation | `studio-security-negative.test.ts` PASS (400 bad ID, 400 bad payload) |
| SEC-005 | Added sliding-window rate limiters (`120/min` general, `30/min` AI) with `Retry-After` | `studio-security-negative.test.ts` PASS (429 + numeric `Retry-After`) |
| SEC-006 | Enforced TEJAURA identity compliance + audit logging on policy denial (`resource_type: 'conversation'`) | `studio-routes.ts` updated & strict TS errors fixed |
| SEC-007 | Moved production deploy assurance gate into `ManagementService.deployProject()` so internal callers cannot bypass HTTP checks | `studio-security-negative.test.ts` PASS (`ASSURANCE_GATE_REQUIRED`, 403) & `stage45-auth-and-management.test.ts` PASS |
| SEC-008 | Full route handler scan across `control-plane/server/*.ts` and `control-plane/studio/*.ts` | 585 handlers scanned; 0 unprotected private routes |
| SEC-009 | Dependency vulnerability audit | `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities** |
| SEC-010 | CI least privilege & deterministic isolation | `.github/workflows/phase-2-3-qa.yml`: `permissions: contents: read`, `persist-credentials: false`, `TEJAURA_DISABLE_REMOTE_GEMINI: '1'` |

## Remaining Security Limitations

- **No independent external human penetration test** has been completed.
- **No Docker daemon in this container**, so 13 container sandbox isolation tests remain skipped here.
- **Express 5 strict backend param typing**: 173 `TS2345` errors (`string | string[]`) exist in route handlers outside `tsconfig.json`; runtime validation strips/sanitizes IDs, but explicit narrowing should be added in a follow-up PR.
