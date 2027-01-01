# TEJAURA — Security Audit Report

**Audit Date:** 2026-12-31  
**Audit Method:** Direct code inspection, `npm audit --omit=dev --audit-level=high`, static strict TypeScript checks, and `67/67` security/RBAC/kill-switch automated tests.

## 1. Security Control Verification Matrix

| Control Area | Enforcement Point | Verification Command / Suite | Result |
|---|---|---|---|
| Owner Authentication & Session Security | `core/auth/`, `control-plane/server/` | `core/tests/auth-security.test.ts` (`17/17 PASS`) | **PASS** |
| CSRF & Origin Validation on Mutations | `X-TEJAURA-CSRF: 1` + `Origin` check across owner routes & Studio API | `control-plane/tests/route-auth.test.ts`, `studio-security-negative.test.ts` | **PASS** |
| Fail-Closed RBAC & Autonomy Ceiling | Human Owner (`L4`), Agents (`<= L3`), zero agent self-approval | `core/tests/policy-evaluator.test.ts` (`6/6`), `core/tests/secrets-rbac.test.ts` | **PASS** |
| Production Deploy Assurance Gate | `ManagementService.deployProject()` + `/api/projects/:id/deploy` (`assurance_release_id` + exact `artifact_hash`) | `stage45-auth-and-management.test.ts`, `production-assurance.test.ts` | **PASS** |
| Encrypted Secrets Vault & Token Isolation | `AES-256-GCM` vault, worker token isolation, zero frontend secret exposure | `core/tests/secrets-rbac.test.ts` | **PASS** |
| Privacy & Sensitive Data Class Guard | Class `C`/`D` blocked from external transmission; streaming PII/card/UPI redaction | `core/tests/privacy-guard.test.ts` (`17/17`), `core/tests/data-class.test.ts` (`5/5`) | **PASS** |
| Emergency Stop / Kill Switch | `core/kill-switch/`, `OperationalKillSwitch`, Security Division emergency stop | `core/tests/kill-switch.test.ts` (`3/3`), `shutdown-policy.test.ts`, `security-division-routes.test.ts` | **PASS** |
| Security Division Engagement Scope | Signed owner auth, scope manifest, `<= 10 req/s` cap, no destructive prod activity | `control-plane/tests/security-division.test.ts` (`6/6`) | **PASS** |
| NPM Production Dependencies | `npm audit --omit=dev --audit-level=high` | Live audit output (`0` vulnerabilities) | **PASS** |

## 2. Residual Security Conditions

- **Real OS Container Sandbox (`BLOCKED` in container):** Docker daemon is absent here, so runtime container execution could not be verified dynamically in `/app/applet`; `.github/workflows/phase-2-3-qa.yml` includes `docker-sandbox-tests`.
- **Independent Human Pentest:** No third-party human penetration test has been performed.
