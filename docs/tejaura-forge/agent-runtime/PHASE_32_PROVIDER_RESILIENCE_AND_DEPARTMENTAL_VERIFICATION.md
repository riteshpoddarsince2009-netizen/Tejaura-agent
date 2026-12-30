# Phase 32 — Provider Resilience and Departmental Verification

Status: **REAL PARTIAL PASS**

## Implemented

- Migration 63 adds provider circuit state: failure category, consecutive failures,
  last failure time, and cooldown time.
- Provider failures are classified as authentication, authorization, rate limit,
  unavailable, invalid request, budget exhaustion, or unknown. Cooldowns are
  enforced before dispatch and cleared after a successful call.
- Owner status endpoint: `GET /api/providers/status`.
- Validated fallback policy: `GET /api/providers/fallback-policy`. Every model
  group is local-first, forbids paid APIs, and requires owner approval before an
  external fallback.
- Owner HQ and organisation routing accept workspace files and a test command.
- QA recognises canonical engineering roles through `role_execution.department_id`
  instead of requiring the legacy `engineering` agent id.
- Security division acceptance runs the Red -> Blue -> Auditor workflow on real
  SQLite services.

## Evidence

- `docs/tejaura-forge/evidence/phase-32-provider-resilience.json`
- `docs/tejaura-forge/evidence/phase-32-security-division-acceptance.json`
- `docs/tejaura-forge/evidence/phase-31-workforce-acceptance.json`
- `docs/tejaura-forge/evidence/ecosystem-verification.json`

## Verified

- Provider, fallback-policy, and provider-route tests: 20 passed, 0 failed.
- Full suite with Docker: 807 tests, 807 passed, 0 failed, 0 skipped.
- Typecheck, lint, and production build pass.
- Targeted sandbox and organisation tests: 60 passed, 0 failed.
- Control-plane browser tests: 37 passed. Preview browser tests: 110 passed.
- Phase 31 acceptance with Docker: 58 of 58 attempted departmental roles verified,
  0 failures. Three security-division roles are operational through the Phase 21
  workflow. The ecosystem report records 62 operational agent records, 59
  delegation-ready, 0 blocked.
- Security division acceptance: all nine workflow checks passed.

## Blocked

- Live local-model coding benchmark and live Owner HQ mission execution are
  blocked because no Ollama-compatible endpoint is listening on this host.
  `npm run bench:live-coding` fails closed with `fetch failed`.
- `npm run verify:phase32:owner-hq` creates a project, compiles a three-step
  mission, starts it, and reaches a report. Design succeeds. Engineering fails
  closed at `SANDBOX_TEST_FAILED` because no local model generated `index.html`.
  QA is then blocked by its failed dependency and the mission reports
  `QA_VERDICT_MISSING_OR_INVALID`. This is a real blocker, not a successful build.
- `npm run verify:phase32:owner-hq:supplied` passes the full pipeline with
  owner-supplied `index.html`, `styles.css`, and a test file. Design, engineering,
  real Docker test execution, QA, mission completion, and report all pass. This
  proves the owner-facing pipeline, not model-driven code generation.
- Do not report live model quality or a model-generated website as verified.
