# Mission 0 — Post-execution audit and correction

**Audit date:** 2026-12-20
**Scope:** Mission 0 live validation, its evidence, the delegation engine, the
mission reconciliation path, the live scripts, and the documentation that
reports the result.
**Out of scope:** model upgrade, external provider integration, and new product
phases. Neither was started.

## 1. Verdict

The Mission 0 execution was real, but the original `REAL PASS` label was too
broad. The corrected result is:

| Layer               | Status              | Meaning                                                                                                      |
| ------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------ |
| Mission execution   | `REAL PASS`         | Real local model, real compiler, real orchestrator, real delegation, real file write and read-back.          |
| Research capability | `REAL PARTIAL PASS` | The model synthesized fictional candidates from the synthetic instruction. No external source was collected. |
| Overall Mission 0   | `REAL PARTIAL PASS` | Execution passed, but a required capability remains partial.                                                 |
| Sandbox             | `REAL SANDBOX PASS` | Real `isolated_container_v1` run with network disabled and non-root isolation.                               |

The overall status is now derived from the capability map, not only from the
mission lifecycle. The mission record carries both `status` and
`execution_status`, plus `status_scope:
mission_execution_with_partial_capabilities`.

## 2. Evidence used

| Check            | Command                                                                                                             | Result                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Typecheck        | `npx tsc --noEmit`                                                                                                  | exit 0                                                                              |
| Full suite       | `sg docker -c 'npm test'`                                                                                           | 551 tests, 551 passed, 0 skipped, 0 failed, 106 suites                              |
| Production build | `npm run build`                                                                                                     | exit 0; existing >500 kB chunk warning                                              |
| Backup/restore   | `npm run test:backup`                                                                                               | drill passed                                                                        |
| Data-class guard | `npx tsx --test core/tests/data-class.test.ts`                                                                      | 5/5 passed                                                                          |
| Mission 0        | `TEJAURA_LIVE_OUTPUT_DIR=/workspace/tejaura-live-mission-run5 npx tsx scripts/live-mission.ts`                      | `status: REAL PARTIAL PASS`; `execution_status: REAL PASS`; QA `pass_with_findings` |
| Sandbox          | `sg docker -c 'TEJAURA_LIVE_OUTPUT_DIR=/workspace/tejaura-live-sandbox-run5 npx tsx scripts/live-sandbox-check.ts'` | `REAL SANDBOX PASS`; `network.blocked: true`; exit 0                                |

Mission 0 deliverable:

- Path: `/workspace/tejaura-live-mission-run5/project-plan.json`
- Size: 10,860 bytes
- SHA-256: `4ecee27d864dd0d4515dec62a31006cf45e9fb5980b5da1ed366afa723119887`
- Read-back verified: true
- Parsed as JSON: true

Mission id: `mission_a3cda971-f294-46ed-b939-51dc0b854412`

## 3. Confirmed defects and corrections

### 3.1 Synthetic research was presented as evidence

**Confirmed.** The research step generated fictional candidates from the
synthetic owner instruction, but the result did not consistently distinguish
that from supplied or collected evidence.

**Correction.** `agents/delegation-engine.ts` now records:

- `evidence_mode`: `supplied_sources_only`,
  `model_synthesis_of_supplied_sources`, or
  `model_synthesis_of_supplied_synthetic_instruction`.
- `external_collection_status: not_attempted`.
- `external_collection_executed: false`.
- `fictional: true` only for synthetic-instruction ideas; supplied-source ideas
  are not marked fictional.
- `source_id` on every idea.
- Confidence capped at `low` for synthetic-only research.
- A QA finding, `RESEARCH_SYNTHETIC_ONLY`, when the research brief is synthetic.

### 3.2 Overall status ignored partial capability

**Confirmed.** The script could report `REAL PASS` when execution passed even
though research never collected external evidence.

**Correction.** `scripts/live-mission.ts` now separates execution status from
capability status. Overall status becomes `REAL PARTIAL PASS` when any
non-sandbox capability is not `REAL PASS`.

### 3.3 QA gate could fail a mission before QA ran

**Confirmed during the audit.** The new QA guard treated a pending QA step as
an invalid verdict. The mission engine test
`reports a failed engineering retry and completes a corrected recovery mission`
failed with `'queued' !== 'failed'` because the guard fired before QA returned.

**Correction.** `control-plane/missions/ceo-orchestrator.ts` now applies the
invalid-verdict rule only when the QA step is terminal. A regression test,
`does not fail a mission before QA has returned a verdict`, was added to
`control-plane/tests/m2-mission-engine.test.ts`.

### 3.4 Sandbox evidence could pass without proving network isolation

**Confirmed.** The sandbox script checked test success and OS isolation but did
not require the recorded network block.

**Correction.** `scripts/live-sandbox-check.ts` now requires
`network.blocked === true` before `REAL SANDBOX PASS`, writes evidence to an
owner-only path, and exits non-zero on failure or unavailable Docker.

### 3.5 Docker access was reported as available while direct access failed

**Confirmed.** The daemon was running, but the current login session did not
have the `docker` group applied. `docker` without `sudo` failed with
`permission denied`; the sandbox adapter uses `docker` directly.

**Correction.** `scripts/docker-daemon.sh` now reports direct access separately
and provides an `access` command. `npm run docker:access` returns non-zero and
prints the `sg docker -c '<command>'` workaround. The sandbox and full test runs
were executed through `sg docker`.

### 3.6 Documentation contradicted itself

**Confirmed.** Several current documents still reported 541 tests, 10 skipped
Docker tests, migrations 1–46, or Mission 0 as `REAL PASS`. `docs/status.md`
also contained an older test table that contradicted its own latest snapshot.

**Corrections:**

- `docs/status.md`: latest counts 551/551/0/0; Mission 0 corrected to partial;
  older test table marked historical; C4 changed from “Docker not verified” to
  “Docker access is session-dependent”.
- `docs/tejaura-forge/agent-runtime/STATUS.md`: counts and Mission 0 record
  corrected.
- `docs/tejaura-forge/agent-runtime/00_CURRENT_STATE.md`: 551 tests and
  migrations 1–47.
- `AGENTS.md`: current verification count corrected to 551.
- `docs/tejaura-forge/ENGINEERING_PRODUCTION_ASSURANCE.md`: migrations 1–47.
- `docs/tejaura-forge/REFERENCE_INTELLIGENCE_STUDY.md`: current test count
  corrected to 551.
- `docs/tejaura-forge/agent-runtime/00_PLAN.md`: restored the missing
  “Gap closure after phases 0–22” and Mission 0 planning section. The file is
  again byte-identical to `.agents_tmp/PLAN.md`.
- Mission 0 evidence JSON and Markdown now point to the final run and hash.

## 4. Additional issues found

- **`fictional: true` was applied to every model-generated idea.** This was
  wrong for ideas synthesized from supplied real sources. It is now limited to
  synthetic-instruction research, with tests for both paths.
- **`00_CURRENT_STATE.md` claimed migrations 1–46.** The tree contains
  migration `047_production_assurance`. Corrected to 1–47.
- **`00_PLAN.md` was missing 112 lines.** The missing section includes the
  gap-closure work and the Mission 0 definition. Restored.
- **`docs/status.md` had two mutually exclusive test stories.** The older
  section is now explicitly historical.
- **The sandbox evidence path was not protected and failure was not
  fail-closed.** The script now writes mode `0600` and exits non-zero.

## 5. Remaining gaps and unverified claims

These are not fixed and must not be described as production-ready:

1. **No external research collection.** Research remains a local-model
   synthesis of supplied or synthetic material. An owner-approved source
   connector is still required for real market evidence.
2. **QA is deterministic host logic.** It checks provenance and evidence, not
   content quality, factual truth, or independent human review.
3. **Sandbox test is separate from the mission.** It proves container
   isolation with a small arithmetic test, not a code-delivery mission.
4. **External integrations are unverified.** No real OAuth, publishing, support
   inbox, Telegram, Discord, scanner, GPU model, Android APK, or Electron
   installer was exercised in this audit.
5. **Browser E2E was not re-run in this audit.** The 109 preview and 25
   control-plane results are inherited from the prior run.
6. **Audit storage is append-only by convention, not tamper-proof.**
7. **PR #5 remote state remains unverified.** The local ref is contained in
   HEAD, but GitHub API authentication returns 401.
8. **Model quality is limited.** `qwen2.5:1.5b` is a CPU model; the plan is
   structurally valid, not a strong business plan.
9. **Docker direct access needs a new login session.** `sg docker` works now;
   unattended processes that call `docker` directly will still fail.
10. **Production decision remains NO-GO.** The owner review, real
    payment-provider test-mode integration, and independent security audit are
    still outstanding.

## 6. Files changed by this audit

- `agents/delegation-engine.ts`
- `agents/tests/stage46-delegation.test.ts`
- `agents/tests/stage461-audit.test.ts`
- `control-plane/missions/ceo-orchestrator.ts`
- `control-plane/server/create-control-plane-app.ts`
- `control-plane/tests/m2-mission-engine.test.ts`
- `scripts/live-mission.ts`
- `scripts/live-sandbox-check.ts`
- `scripts/docker-daemon.sh`
- `scripts/live-mission-status.ts`
- `control-plane/tests/live-mission-status.test.ts`
- `package.json`
- `docs/status.md`
- `docs/tejaura-forge/MISSION_0_AUDIT_REPORT.md`
- `docs/tejaura-forge/agent-runtime/00_CURRENT_STATE.md`
- `docs/tejaura-forge/agent-runtime/00_PLAN.md`
- `docs/tejaura-forge/agent-runtime/STATUS.md`
- `docs/tejaura-forge/evidence/mission-0-live-validation.md`
- `docs/tejaura-forge/evidence/mission-0-live-validation.json`
- `docs/tejaura-forge/evidence/mission-0-project-plan.json`
- `docs/tejaura-forge/evidence/mission-0-sandbox.json`
- `AGENTS.md`
- `docs/tejaura-forge/ENGINEERING_PRODUCTION_ASSURANCE.md`
- `docs/tejaura-forge/REFERENCE_INTELLIGENCE_STUDY.md`
