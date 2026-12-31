# TEJAURA — Verification Engine

TEJAURA verifies changes through layered, fail-closed checks:

1. **Static & Dependency Checks**
   - `npm run typecheck` (`tsc --noEmit` — frontend `src/`, `vite.config.ts`, `eslint.config.js`)
   - `npm run lint` (`eslint .`)
   - `npm audit --omit=dev --audit-level=high`
   - Optional backend strict diagnostic: `npx tsc --noEmit --target ES2022 --module ESNext --moduleResolution Bundler --allowImportingTsExtensions --skipLibCheck --strict --types node server.ts`
2. **Deterministic Unit & Integration Tests (`TEJAURA_DISABLE_REMOTE_GEMINI=1 npm test`)**
   - `agents/tests/*.test.ts` (delegation, sandbox evidence, AirLLM worker pool, Stage 4.6.1 audit)
   - `contracts/tests/*.test.ts`
   - `core/tests/*.test.ts` (policy, RBAC, approvals, audit, identity, secrets)
   - `execution/tests/*.test.ts` (sandbox policy; container tests run when Docker is available)
   - `intelligence/tests/*.test.ts` (ModelRouter, hardware/VRAM gates, endpoint guard, cooldown, streaming)
   - `control-plane/tests/*.test.ts` & `control-plane/tests/audit/*.test.ts` (auth, CSRF, route probe, Studio negative security matrix, production assurance gate, file ingestion with `pdfjs-dist`, Dept 01 parallel orchestration, hybrid memory, triggers, evolution, workforce, live workbench)
3. **Production Assurance Gate (`control-plane/assurance/`)**
   - Enforced deterministically inside `ManagementService.deployProject()` (both HTTP and direct internal calls).
   - Blocks production deploys missing `assurance_release_id`, matching `artifact_hash`, independent reviewers, or executed `tested_passed` evidence.
4. **Organisation Readiness Audit (`scripts/role-readiness-audit.ts`)**
   - Boots a temporary control plane and checks every registered department and role (62 records).
5. **Browser & Accessibility Verification (CI / Local with Playwright Chromium)**
   - `npm run test:e2e:preview` (`tests/e2e/`)
   - `npx playwright test -c playwright.control-plane.config.ts`
