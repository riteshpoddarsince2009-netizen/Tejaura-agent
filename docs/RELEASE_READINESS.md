# Release Readiness and Owner Acceptance

**Package date:** 2026-11-22
**Version:** `0.0.0` (pre-alpha)
**Branch:** `control-panel-prototype`
**Certification commit:** `02806ff`
**Decision:** **NO-GO for production. CONDITIONAL PASS for staging and owner review.**

**Phase 7-10 update:** Evolution Phases 1-7 are implemented and evidenced in
`docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md`. Phase 8 adds memory consolidation,
lesson capture, and one-way `MEMORY.md`/`USER.md` projection, documented in
`docs/tejaura-evolution/PHASE_8_MEMORY_AND_LESSONS.md`. Phase 9 adds trace-learned,
versioned skills with stored replay evidence and unhealthy gating, documented in
`docs/tejaura-forge/PHASE_9_SKILL_LIBRARY.md`. Phase 10 adds event-driven triggers, owner
pause/resume, and a missed-slot watchdog that records gaps without backfilling them, documented
in `docs/tejaura-forge/PHASE_10_TRIGGERS_DAEMON.md`. The production decision is unchanged
pending owner review and the open conditions below.

No production deployment, PR merge, external publishing, credential change, or paid
infrastructure was performed.

---

## 1. Certified scope

- Prompts 1–9 are complete and evidenced in `docs/audits/`.
- M3 canonical project identity, evidence, decisions, activity, and managed/delegation
  links are implemented and tested.
- Owner L4 authority, L3 agent ceiling, approval separation, and paid-provider exclusion
  are enforced by policy and regression tests.
- Memory and lesson lifecycle covers failure lessons, rejected-approval lessons, corrected-retry
  lessons, scope TTLs, duplicate consolidation, and one-way owner workspace projection.
- The skill library learns parameterised skills from successful traces, stores replay input,
  refuses secret-like traces, and offers only healthy skills with passing replays.
- Trigger daemon supports cron and event triggers, owner pause/resume, dedupe, and missed-slot
  evidence. Background work stops with the host; production requires a persistent volume,
  process supervisor, and external uptime watchdog.
- Local production build and browser preview pass.

## 2. Verification matrix

| Check | Evidence | Result |
|---|---|---|
| Typecheck | `npx tsc --noEmit` | Pass |
| Node tests | `npm test` | 361 tests: 350 pass, 0 fail, 11 skipped |
| Browser E2E | `PLAYWRIGHT_PREVIEW=1 npx playwright test` | 107 pass, 0 fail |
| Control-plane E2E | `npx playwright test -c playwright.control-plane.config.ts` | 23 pass, 0 fail |
| Full QA | `npm run test:qa` | Exit 0 |
| Production build | `npm run build` | Pass |
| Dependency audit | `npm audit` | 0 vulnerabilities |
| Security audit | `PROMPT_7_SECURITY_GOVERNANCE_AUDIT.md` | No open Critical/High |
| Mission reliability | `control-plane/tests/audit/mission-reliability-audit.test.ts` | Included in full suite |

The 11 skipped tests require Docker with `node:22-alpine`. They are not passes.

## 3. Open release conditions

These are blocking for production:

1. **Independent audit sign-off.** The Prompt 7 audit was performed by the implementing
   agent and cannot self-certify. A separate reviewer must sign off, or the owner must
   record a written waiver.
2. **Docker container tests.** Run the skipped isolation tests on a Docker-capable host.
3. **Physical GPU/AirLLM verification.** Record model load, throughput, memory, and
   unload behavior on the target hardware.
4. **Production edge policy.** Configure TLS, HSTS, and CSP at the reverse proxy.
5. **Sample provider data.** Remove or relabel commercial provider samples in the visual
   prototype.
6. **Stage 5 connectors.** Remain inactive until owner credentials, per-project grants,
   and explicit approval are recorded.

## 4. Staging entry criteria

- [x] Typecheck, tests, build, and E2E pass locally.
- [x] Dependency audit clean.
- [x] No open Critical/High security finding.
- [x] Handover runbook available.
- [x] Rollback path documented.
- [ ] Independent audit or owner waiver.
- [ ] Docker-capable container test run.
- [ ] Target GPU/AirLLM verification.
- [ ] Staging master key and worker token provisioned outside the repository.

## 5. Rollback plan

1. Stop the control-plane process with the supported shutdown path and confirm cleanup.
2. Restore the previous release artifact and configuration.
3. Restore the last verified database and vault backup through the owner management API.
4. Verify audit-log continuity and checksum integrity.
5. Record the rollback reason, timestamp, actor, and restored backup ID in the audit log.

Migrations are additive and idempotent. Do not delete the database to roll back.

## 6. Owner acceptance

The owner must explicitly accept each item below. Agents cannot sign for the owner.

- [ ] I have reviewed the Prompt 6–10 audit reports.
- [ ] I have reviewed `docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md` and the evidence bundle.
- [ ] I accept that the Prompt 7 audit is internal until an independent reviewer signs off
      or I record a waiver.
- [ ] I understand that 11 Docker tests are skipped in this environment.
- [ ] I understand that physical GPU/AirLLM verification is pending.
- [ ] I understand that Stage 5 external connectors remain inactive.
- [ ] I authorize staging use only, with no production deployment, PR merge, external
      publishing, credential change, or paid infrastructure.
- [ ] I authorize the next action explicitly: staging deployment / independent review /
      Docker validation / GPU validation / hold.

**Owner name:** ____________________
**Owner signature:** ____________________
**Date:** ____________________
**Authorized next action:** ____________________

Until this form is completed, the release state remains **NO-GO for production**.
