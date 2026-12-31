# TEJAURA — Security Remediation Report

**Disclaimer:** This report documents engineering remediations and automated tests performed inside the repository. It does **not** constitute an independent third-party security certification.

## Verified Security Controls

1. **Deny-by-Default Owner Auth & RBAC:** Scanned 585 route handlers across `control-plane/server/*.ts` and `control-plane/studio/*.ts`; zero unintended unauthenticated private endpoints. All Studio endpoints (except non-sensitive `GET /api/studio/status`) require `requireOwnerAuth('governance:read' | 'governance:write')`.
2. **Session Revocation, CSRF & Origin Enforcement:** Verified in `control-plane/tests/studio-security-negative.test.ts` — unauthenticated (`401`), forged cookie (`401`), revoked cookie after logout (`401`), missing `X-TEJAURA-CSRF: 1` (`403`), and foreign `Origin` (`403`).
3. **Express 5 Parameter Smuggling Guard:** Added `routeParam(value)` in `control-plane/server/route-params.ts` across all 11 route files with Express 5 `string | string[]` params; duplicate/array params fail closed to `""` rather than coercing silently or throwing.
4. **Input Validation & Rate Limiting:** Zod schema validation, resource ID regex (`/^[A-Za-z0-9_-]{1,128}$/`), malformed payload rejection (`400`), and sliding-window rate limits (`120/min` general, `30/min` AI) returning `429` with numeric `Retry-After`.
5. **Service-Layer Production Deploy Gate:** Enforced `ProductionAssuranceGate` inside `ManagementService.deployProject()` so neither HTTP routes nor direct internal callers can deploy to production without an approved assurance release and matching `artifact_hash` (`403 ASSURANCE_GATE_REQUIRED`).
6. **Emergency Stop & Kill Switch Enforcement:** Verified across `triggers.test.ts`, `publishing.test.ts`, `self-build.test.ts`, `desktop-companion.test.ts`, and `security-division-routes.test.ts` — active kill switch / emergency stop blocks triggers, publishing, self-build submission, active desktop sessions, and security engagements.
7. **Dependency & CI Security:** `npm audit --omit=dev --audit-level=high` reports **0 vulnerabilities** (`317` prod, `216` dev, `119` optional, `600` total). GitHub Actions workflow uses `permissions: contents: read`, `persist-credentials: false`, and `TEJAURA_DISABLE_REMOTE_GEMINI: '1'`.
8. **No Hidden Paid Fallback:** `ModelRouter` fails closed with `NO_MODELS_REGISTERED` when local registry is empty; class C/D data is blocked from external providers; `GeminiDepartmentModelWorker` is strictly opt-in and disabled during automated tests.

## Open Security Items
- Independent external penetration test / human security audit (`REQUIRES OWNER APPROVAL`).
- 13 Docker container sandbox isolation tests must run on a Docker-enabled host/CI runner (`docker-sandbox-tests` job added to `.github/workflows/phase-2-3-qa.yml`).
