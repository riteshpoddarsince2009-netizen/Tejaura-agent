# TEJAURA — Complete Remediation Plan

**Target Branch (for local/GitHub apply):** `feature/tejaura-complete-remediation`

| Phase | Action | Status |
|---|---|---|
| Phase 0 | Inspect workspace, architecture, AGENTS.md, git status, and existing reports | Completed (git metadata absent -> `BLOCKED`) |
| Phase 1 | Establish complete repository audit and defect taxonomy | Completed (`COMPLETE_REPOSITORY_AUDIT.md`) |
| Phase 2 | Sync `package-lock.json` with `package.json` (`pdfjs-dist@6.5.438`, `@napi-rs/canvas@1.2.1`), align `.nvmrc` (`22`) & `engines.node` (`>=22.13.0`), verify `npm ci --legacy-peer-deps --dry-run` | Completed |
| Phase 3 | Harden `.github/workflows/phase-2-3-qa.yml` (`feature/**` push trigger, `TEJAURA_DISABLE_REMOTE_GEMINI=1`, `npm audit --omit=dev --audit-level=high`, `control-plane-browser-tests`) | Completed |
| Phase 4 | Full route auth scan (585 handlers), add `control-plane/tests/studio-security-negative.test.ts` (all 9 negative/positive checks + direct deploy gate test) | Completed |
| Phase 5 | Move production deploy assurance gate into `ManagementService.deployProject()` and wire in `create-control-plane-app.ts` | Completed |
| Phase 6 | Fix 2 real backend strict TS errors in `control-plane/studio/studio-routes.ts` and record 173 Express 5 param typing issues | Completed |
| Phase 7 | Verify ModelRouter fail-closed behavior and provider policy enforcement via live tests | Completed |
| Phase 8 | Run `scripts/role-readiness-audit.ts` across all 9 operating departments + Office of the CEO (62 agent records) | Completed |
| Phase 9 | Execute full test suites across `intelligence/`, `core/`, `contracts/`, `execution/`, `agents/`, and `control-plane/` | Completed (848 pass, 0 fail, 13 Docker-skipped) |
| Phase 10 | Co-execute `compile_applet`, `lint_applet`, `npm run typecheck`, `npm audit`, and live HTTP probes | Final step |
| Phase 11 | Push branch `feature/tejaura-complete-remediation` and run GitHub Actions CI + Docker/Playwright verification | `REQUIRES OWNER APPROVAL` / `BLOCKED` in container |
