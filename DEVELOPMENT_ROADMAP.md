# TEJAURA Development Roadmap

1. **Completed:** P0 Studio API auth/RBAC/CSRF/rate-limit hardening, TEJAURA identity compliance, Department 01 (`INT-001`..`INT-007`) parallel orchestration + adaptive Wave 3 + cancellation + retry + tool audit trail, CEO->CIO unification, honest health UI, PDF ingestion fix, M1 SSE test isolation, `npm audit` clean (`0` vulns).
2. **Next (Recommended):** Export changes into a git-backed checkout (`feature/tejaura-final-remediation`), run full Playwright E2E and Docker sandbox suites in CI with matching browser revisions.
3. **Upcoming:** Move assurance release gate enforcement directly inside `ManagementService.deployProject`, then run dedicated operational verification passes for Departments 02–09.
4. **Future:** Attach local GPU AirLLM/Ollama worker for zero-cost sovereign inference and back `/api/studio` rate limiting with shared storage for multi-replica deployments.
