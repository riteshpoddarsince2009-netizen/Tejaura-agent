# TEJAURA — Remediation Changelog (2026-12-31)

## Security & Governance
- Enforced authentication, session/cookie validation, revocation, `X-TEJAURA-CSRF: 1`, `Origin` verification, rate limits, and Zod input bounds across `control-plane/routes/studio-routes.ts`, verified by `control-plane/tests/studio-security-negative.test.ts`.
- Enforced `ProductionAssuranceGate` (`assurance_release_id` + exact `artifact_hash`) directly inside `ManagementService.deployProject()` so direct service callers cannot bypass HTTP deployment controls.

## Type Safety, Tooling & Dependencies
- Enabled strict TypeScript checks in `tsconfig.backend.json` and remediated 177 strict errors across 16 Express route files (`routeParam()` helper) and `management-service.ts` (eliminated `as any` casts).
- Synchronized `package-lock.json`, aligned `.nvmrc` (`22`) and `package.json` `engines.node` (`>=22.13.0`), and confirmed `npm audit --omit=dev --audit-level=high` = `0` vulnerabilities.

## Organisation, 9 Departments & 62 Roles
- Registered missing builtin workspace/support tool definitions (`fs_read`, `fs_write`, `shell`, `code_exec`, `support_send`) in `agents/department-tools.ts` (`TOOL_SPECS`) and connected registered tools to all previously unbound Product & Security roles in `agents/organisation-catalogue.ts`.
- Fixed array-spread bug inside `agents/delegation-engine.ts` (`tryModelJson()`), ensuring clean newline-joined system prompts and `role_contract` headers.
- Expanded `SPECIALIST_PREFERENCES` in `control-plane/organisation/organisation-execution-service.ts` across all 9 departments with readiness-filtered specialist selection and full `system_instructions` propagation in `roleContract`.
- Added explicit 5-stage operational readiness flags (`lifecycle_stages: { defined, implemented, tool_connected, tested, operational }`), per-department stage counters, and `by_stage` aggregation in `agents/organisation-types.ts`, `control-plane/organisation/organisation-workforce-service.ts`, `src/types/controlPlane.ts`, and `src/components/OrganisationView.tsx`.
- Added comprehensive 9-department / 62-role integration test suite `control-plane/tests/all-departments-agents.test.ts`.

## Frontend & CI Pipeline
- Resolved React Hook errors and dependency issues in `src/components/studio/StudioSidebar.tsx`, `BusinessOpsView.tsx`, and `WorkbenchView.tsx`.
- Added Stage 12 `artifact-verification` job to `.github/workflows/phase-2-3-qa.yml`.
- Generated 10 ecosystem audit, matrix, runtime, security, test, readiness, blocker, and changelog deliverables.
