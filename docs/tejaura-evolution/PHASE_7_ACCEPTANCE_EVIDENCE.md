# TEJAURA Evolution Engine — Phase 7 Acceptance Evidence

**Status:** Phase 7 complete, pending owner review.
**Branch:** `control-panel-prototype`
**Head commit at evidence generation:** `780ecce`
**Migration head:** `032_evolution_benchmark_evidence`
**Production change authorized:** No.

Phase 7 proves the full evolution loop with real records, a real sandbox experiment, owner
approval, application, monitoring, rollback, and a complete audit trail. It also records the
accessibility, screenshot, preview, and documentation evidence required for owner review.

No production deployment, PR merge, external publishing, credential change, or paid
infrastructure was performed.

---

## 1. Acceptance workflow

The acceptance test is:

```
acceptance: real workflow from sensing to rollback leaves a complete audit trail
```

File: `control-plane/tests/evolution-routes.test.ts`

It drives the real HTTP routes and real services with a temporary SQLite database and the local
process sandbox adapter.

| Step | Acceptance requirement                       | Evidence in the workflow                                                        |
| ---- | -------------------------------------------- | ------------------------------------------------------------------------------- |
| 1    | Detect an actual performance weakness        | Three real blocked agent runs produce an `agent_failure_rate` signal            |
| 2    | Explain the weakness using evidence          | Deterministic analysis creates a finding with a cited signal ID                 |
| 3    | Generate an improvement proposal             | Proposal is created from the finding                                            |
| 4    | Run an isolated experiment                   | 30 real benchmark cases run against baseline and candidate in the local sandbox |
| 5    | Evaluate against a baseline                  | Baseline pass rate `0.5`, candidate pass rate `1.0`, 15 wins, 0 losses, 15 ties |
| 6    | Reject a failed improvement                  | Separate Phase 3 tests cover guardrail and regression rejection                 |
| 7    | Submit a successful improvement for approval | Proposal enters `awaiting_approval`; it is not self-approved                    |
| 8    | Integrate an approved change                 | Owner approves, then applies with a rollback artifact                           |
| 9    | Verify the improvement after integration     | Post-application monitor check passes and marks the proposal `verified`         |
| 10   | Maintain a complete audit history            | The test asserts every expected audit event, including rollback                 |

The acceptance run also checks the experiment artifact hash is a 64-character SHA-256 value.

---

## 2. Verification matrix

| Check                     | Command                                                     | Result                                      |
| ------------------------- | ----------------------------------------------------------- | ------------------------------------------- |
| Typecheck                 | `npx tsc --noEmit`                                          | Pass                                        |
| Lint                      | `npm run lint`                                              | Pass                                        |
| Node tests                | `npm test`                                                  | **342 tests, 331 pass, 0 fail, 11 skipped** |
| Production build          | `npm run build`                                             | Pass                                        |
| Prototype browser E2E     | `npm run test:e2e:preview`                                  | **107 passed**                              |
| Control-plane browser E2E | `npx playwright test -c playwright.control-plane.config.ts` | **23 passed**                               |
| Full local QA             | `npm run test:qa`                                           | Exit 0                                      |

The 11 skipped tests require Docker with `node:22-alpine`. They are reported as skipped, not
passed. A Docker-capable host is still required before production.

---

## 3. Accessibility evidence

The control-plane E2E suite runs axe-core with the `wcag2a` and `wcag2aa` tags and fails on
serious or critical violations.

| Surface                                     | Test                                                                                   | Result                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------ |
| Desktop primary screens                     | `primary screens have no serious accessibility violations`                             | 0 serious/critical                         |
| Mobile primary screens                      | `mobile primary screens have no serious accessibility violations`                      | 0 serious/critical                         |
| Evolution Capabilities, Models, Agents tabs | `evolution capability, model, and agent tabs have no serious accessibility violations` | 0 serious/critical at 1440x900 and 390x844 |

A 320px overflow in the visual prototype's agent detail was fixed by allowing the
`Assigned tasks` and `Permitted capabilities` sections to shrink and wrap. The responsive suite
passes at 320px after the fix.

---

## 4. Screenshots

All screenshots are captured from the deterministic control-plane E2E fixture, so they show
measured data and never placeholder scores.

| Screenshot                                                           | What it shows                                                                                        |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `docs/tejaura-evolution/screenshots/phase-7-capabilities.png`        | Capability registry with a promoted `Release notes` capability, measured health, and version history |
| `docs/tejaura-evolution/screenshots/phase-7-models.png`              | Measured model performance for `local-coder-7b` on `code_generation`                                 |
| `docs/tejaura-evolution/screenshots/phase-7-agents.png`              | Active agent version with benchmark score, sample size, and owner approval                           |
| `docs/tejaura-evolution/screenshots/phase-7-capabilities-mobile.png` | Mobile capability registry and detail pane                                                           |

---

## 5. Verified preview

The verified local preview is:

```
http://127.0.0.1:4174/#/evolution
```

This is the ephemeral Playwright-managed control-plane preview used by
`npx playwright test -c playwright.control-plane.config.ts`. It is not a production deployment.
Outside the E2E harness, the control plane requires owner authentication.

Reproduce the preview and its tests with:

```bash
npx playwright install chromium
npx playwright test -c playwright.control-plane.config.ts
```

---

## 6. Benchmark evidence bundle

The machine-readable bundle is:

```
docs/tejaura-evolution/evidence/phase-7-evidence.json
```

It records the verification commands, counts, acceptance workflow, experiment metrics, audit
events, accessibility results, screenshots, preview URL, and owner-review state.

The acceptance experiment produced:

| Metric              | Value                |
| ------------------- | -------------------- |
| Sample size         | 30                   |
| Baseline pass rate  | 0.5                  |
| Candidate pass rate | 1.0                  |
| Wins                | 15                   |
| Losses              | 0                    |
| Ties                | 15                   |
| Minimum confidence  | 0.95                 |
| Result              | `passed`             |
| Artifact hash       | 64-character SHA-256 |

---

## 7. Documentation and runbook updates

| Document                                                | Update                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------- |
| `AGENTS.md`                                             | Phase 7 status, acceptance command, test counts, evidence paths           |
| `docs/tejaura-evolution/PHASE_0_ARCHITECTURE.md`        | Phase 7 status and API contract reference                                 |
| `docs/HANDOVER.md`                                      | Current migration head, evolution commands, acceptance and evidence paths |
| `docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md` | This evidence package                                                     |

---

## 8. Reproduction

```bash
npm ci --legacy-peer-deps
npx playwright install chromium

# Full local QA
npm run test:qa

# Acceptance workflow only
npx tsx --test control-plane/tests/evolution-routes.test.ts

# Control-plane browser tests and screenshots
npx playwright test -c playwright.control-plane.config.ts
```

On a host without Docker, the container isolation tests are skipped. Do not report them as
passes.

---

## 9. Open conditions before production

These remain blocking for production and are outside Phase 7's authority:

1. Independent security/governance review or an owner-recorded waiver.
2. Docker-capable run of the skipped container isolation tests.
3. Physical GPU/AirLLM load, throughput, memory, and unload verification.
4. Production reverse-proxy TLS, HSTS, and CSP configuration.
5. Staging master key and worker token provisioned outside the repository.
6. Stage 5 external connectors remain inactive until owner credentials, per-project grants, and
   explicit approval are recorded.
7. Owner acceptance below.

---

## 10. Owner review

The owner is the final authority. Agents cannot sign this section.

- [ ] I reviewed the Phase 1-7 implementation and evidence.
- [ ] I understand that 11 Docker tests are skipped in this environment.
- [ ] I understand that the verified preview is local and ephemeral.
- [ ] I understand that physical GPU/AirLLM verification is pending.
- [ ] I understand that external connectors remain inactive.
- [ ] I authorize the next action explicitly: staging deployment / independent review / Docker
      validation / GPU validation / hold.

**Owner name:** ____________________

**Owner signature:** ____________________

**Date:** ____________________

**Authorized next action:** ____________________

Until this section is completed, the release state remains **NO-GO for production**.
