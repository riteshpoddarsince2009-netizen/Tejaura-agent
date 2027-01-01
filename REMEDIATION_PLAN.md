# TEJAURA — Remediation Plan

**Target Repository:** `riteshpoddarsince2009-netizen/Tejaura-agent` (`main`, post-commit `98e8cfbc3819268b83e4e7612ab6827b4a8a42d1`)  
**Scope:** End-to-end remediation of specialist execution, `ToolGateway` runtime bindings, readiness checks, workforce truthfulness, and verification coverage.

---

## Executed Phases

### Phase A — Specialist Executors (Departments 02–09 & CEO)
1. Author `/agents/specialist-executors.ts` defining canonical domain profiles for all 62 roles (`ceo`, `INT-001`..`INT-007`, and 54 roles across Depts 02–09 including `security_division`).
2. Integrate `applySpecialistExecution()` into `agents/delegation-engine.ts` (`runAgentHandler()`) preserving error/block paths, `use_model`/`live_test` provenance, `REVIEW_OUTPUT_SCHEMA` compliance, and `WatchdogResult` `alerts`.
3. Enforce non-CEO `planObjective()` routing to `runPlanningSpecialist()`.
- **Status:** `PASS`

### Phase B — Runtime Tool Registration & Execution
1. Build `/control-plane/tools/department-tool-executors.ts` implementing 29 bounded tool records + executors (`ceo_planner`..`research_gap_analyzer`) and fail-closed `support_send`.
2. Add missing CIO/Dept 01 tool records & executors and fail-closed `research_fetch` fallback in `/control-plane/intelligence-department/tools.ts`, and grant `plan_workspace` access to authorized planning roles (`product_manager`, `product_strategy`, `product_roadmap`, `project_manager`).
3. Add `ToolGateway.hasTool()`, `ToolGateway.hasExecutor()`, and `ToolGateway.listRegisteredExecutorNames()`.
4. Seed and register all executors in `/control-plane/server/create-control-plane-app.ts` and inject `toolGateway` into `OrganisationWorkforceService`.
5. Update `OrganisationWorkforceService` lifecycle stage verification so `implemented` and `tool_connected` validate real runtime executors and specialist profiles rather than static config existence.
- **Status:** `PASS`

### Phase C — DB Migration Readiness & Governance Checks
1. Export `LATEST_MIGRATION_VERSION` dynamically from `/control-plane/db/migrations.ts` (`version: 66`).
2. Replace hardcoded stale `expectedMigration: 55` in `/control-plane/server/create-control-plane-app.ts` with `LATEST_MIGRATION_VERSION`.
- **Status:** `PASS`

### Phase D — Verification & Honest Documentation
1. Expand `/control-plane/tests/all-departments-agents.test.ts` with full 46/46 `ToolGateway` registration checks, live `ToolGateway.execute()` policy/schema/approval verification, `hasSpecialistImplementation()` coverage for all 62 roles, and `DeploymentReadinessService` DB migration verification.
2. Execute `typecheck:all`, `lint`, `build`, all Node test suites (`TEJAURA_DISABLE_REMOTE_GEMINI=1`), backup/restore drill, role readiness audit, Prettier checks, and local inference probe.
3. Update all audit matrices with strict `PASS` / `FAIL` / `SKIPPED` / `BLOCKED` / `NOT TESTED` terminology.
- **Status:** `PASS` (code/unit/build checks) / `BLOCKED` (live GPU inference, Docker daemon, Chromium binary)

---

## Remaining Owner Actions Outside Container
1. Run `npm ci --legacy-peer-deps && npx playwright install chromium && npm run test:qa` on host with Docker & Ollama running.
2. Verify final completion of CI Run `53088441514` (`Control-plane E2E tests` job was `in_progress` when anonymous GitHub API quota was reached).
3. Run `npx tsx scripts/verify-local-inference.ts` against an active local GPU/Ollama endpoint (`qwen2.5:7b` / AirLLM worker).
