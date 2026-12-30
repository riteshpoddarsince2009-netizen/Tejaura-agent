# TEJAURA Ecosystem Verification — 2026-12-25

Branch: `integration/tejaura-ecosystem`
Base commit: `df44032`; verification commit: `8c81bd7`; second pass: working tree on
`integration/tejaura-ecosystem`.
Environment: Node `v24.22.3`, Linux x64, Docker daemon available through `sudo -n docker`,
Ollama `0.40.26` with `qwen2.5:7b`, no GPU.

This report records what was inspected, executed, fixed, and what remains blocked.
Status labels: **VERIFIED**, **PARTIALLY VERIFIED**, **IMPLEMENTED, NOT VERIFIED**,
**NOT IMPLEMENTED**, **BLOCKED**, **FAILED**.

## 1. Inventory

| Area                              | Count                                            |
| --------------------------------- | ------------------------------------------------ |
| Departments                       | 9                                                |
| Departmental roles                | 61                                               |
| Organisation agent records        | 62 (61 roles + separate CEO)                     |
| SQLite migrations                 | 57 (head `057_instinct_engine`)                  |
| Distinct `/api/...` path literals | 454                                              |
| TypeScript/TSX source files       | 601                                              |
| Test files                        | 119                                              |
| Voice worker tests                | 7                                                |
| Android Kotlin files              | 9                                                |
| Desktop Electron files            | `main.cjs`, `preload.cjs`, `tools.cjs`, renderer |

## 2. Executed verification

| Check                           | Command                                                      | Result                                                                                           |
| ------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Typecheck                       | `npx tsc --noEmit`                                           | exit 0                                                                                           |
| Lint (typecheck)                | `npm run lint`                                               | exit 0                                                                                           |
| Production build                | `npm run build`                                              | exit 0                                                                                           |
| Full unit/integration           | `npm test`                                                   | **730 tests, 730 pass, 0 fail, 0 skipped**                                                       |
| Targeted ECC/security/workbench | `npx tsx --test ...`                                         | 60 pass, 0 fail                                                                                  |
| Error reporting                 | `npx tsx --test control-plane/tests/error-reporting.test.ts` | 7 pass                                                                                           |
| Control-plane browser E2E       | `npx playwright test -c playwright.control-plane.config.ts`  | **30/30 pass**                                                                                   |
| Prototype preview E2E           | `npm run test:e2e:preview`                                   | **110/110 pass**                                                                                 |
| Voice worker                    | `npm run test:voice`                                         | 7/7 pass                                                                                         |
| Backup/restore drill            | `npm run test:backup`                                        | pass (checksums + integrity)                                                                     |
| Dependency audit                | `npm audit --omit=dev`                                       | 0 vulnerabilities                                                                                |
| Local model inference           | `npm run verify:local-inference`                             | **6/6 capabilities**, local provider, no external transmission                                   |
| Model capability probe          | `npm run verify:model-capabilities`                          | 4/4 new task categories pass                                                                     |
| Forge boundary                  | `phase-2-5a-ui-boundary.test.ts`                             | 2/2 pass                                                                                         |
| Migration assertions            | `m1-migrations.test.ts`                                      | migrations 1–57 applied                                                                          |
| Ecosystem readiness             | `npm run verify:ecosystem`                                   | 60/62 agents operational (57 delegation-ready + 3 division-backed); 2 blocked with exact reasons |
| Live workbench                  | `npm run verify:workbench`                                   | real `node --test` inside `isolated_container_v1`                                                |
| Container sandbox               | `evolution-sandbox.test.ts`                                  | pass in the real Docker sandbox                                                                  |

The full suite now runs with Docker and records **0 skips**. The previous 11 skips
were caused by tests probing only `docker` without the documented
`sudo -n docker` fallback.

## 3. Agent and department verification

Evidence: `docs/tejaura-forge/evidence/ecosystem-verification.json` and
`docs/tejaura-forge/evidence/model-inference-evidence.json`.

| Status                                    | Count                                          |
| ----------------------------------------- | ---------------------------------------------- |
| Operational                               | **60**                                         |
| Ready for delegation                      | 57 (CEO + 9 chiefs + 47 specialists)           |
| Operational through the security division | 3 (`RUNTIME_BINDING_SECURITY_DIVISION`)        |
| Blocked on advanced security reasoning    | 2 (`MODEL_CAPABILITY_MISMATCH:local_security`) |

Every department except security has all roles delegation-ready. The security
department has two delegation-ready roles plus the five-role Red/Blue/Auditor
division: three division roles execute through the Phase 21 workflow rather than
the delegation readiness path, and two agent-loop roles (`compliance`,
`risk_management`) require an advanced-reasoning model. The verified
`qwen2.5:7b` profile is `standard`, so those two stay blocked instead of being
silently downgraded. Evidence records `readiness_paths` as 57 `delegation`,
3 `security_division`, and 2 `blocked`; the separate
`delegation_blocker_histogram` keeps the division routing note visible without
counting it as an operational blocker.

| Department                    | Agents | Delegation-ready | Operational | Blocked |
| ----------------------------- | ------ | ---------------- | ----------- | ------- |
| business_operations           | 7      | 7                | 7           | 0       |
| customer_intelligence_support | 7      | 7                | 7           | 0       |
| design_experience             | 6      | 6                | 6           | 0       |
| engineering_development       | 8      | 8                | 8           | 0       |
| finance_administration        | 6      | 6                | 6           | 0       |
| intelligence_strategy         | 7      | 7                | 7           | 0       |
| marketing_growth              | 7      | 7                | 7           | 0       |
| product_innovation            | 6      | 6                | 6           | 0       |
| security_governance           | 7      | 2                | 5           | 2       |

Readiness is honest, not cosmetic: a role without an adapter, a
ceiling-compatible action, a model policy, or a capability-verified model is
reported blocked with the exact reason. `resolveModelPolicyReadiness` resolves
named policies against verified model capabilities, task categories, and
reasoning/coding levels rather than requiring a literal model id.

**Partially verified:** the 61 roles have definitions, permissions, tools,
contracts, and department routing. 60 are operational in this environment (57
delegation-ready, 3 through the security division); the two advanced-security
exceptions are listed above and are not hidden.

## 4. ECC verification

| Control                                         | Status   | Evidence                                                                                   |
| ----------------------------------------------- | -------- | ------------------------------------------------------------------------------------------ |
| `session_start` / `session_end`                 | VERIFIED | `ecc-integration.test.ts`; live workbench recorded 4 ECC evaluations                       |
| `pre_tool_use` / `post_tool_use`                | VERIFIED | Workbench writes/commands pass through `EccService.evaluate`; denial returns `ECC_BLOCKED` |
| `pre_mission_compile`                           | VERIFIED | Secret-bearing mission instruction blocked in test                                         |
| `post_mission_verify`                           | VERIFIED | Mission cannot complete when the hook denies                                               |
| Secret leak prevention                          | VERIFIED | Live write returned 400 `SECRET_PATTERN_DETECTED`; ECC scan tests pass                     |
| Permission enforcement                          | VERIFIED | Tool gateway and organisation ceiling tests pass; unsafe action fallback removed           |
| Fail-closed critical checks                     | VERIFIED | Webhook without secret returns 503; unauth owner routes 401                                |
| TDD / evidence loop                             | VERIFIED | `evaluateTddVerificationLoop` requires executed evidence; tests pass                       |
| Independent review                              | VERIFIED | QA gate rejects missing/self review; organisation QA tests pass                            |
| Instinct evidence, secrets, decay, owner review | VERIFIED | `instinct-engine.test.ts` covers rejection, decay, and owner decision                      |
| Audit logging                                   | VERIFIED | ECC and workbench write audit entries; tests assert them                                   |
| Security scanner                                | VERIFIED | `core/tests/ecc-security-scanner.test.ts` passes                                           |

Negative tests executed: secret in mission input, secret in workbench file,
post-verify denial, agent session denial, unauthenticated owner routes,
missing webhook secret, cross-project interop message, sender spoofing, billing
without owner confirmation.

## 5. Live workbench verification

Evidence: `docs/tejaura-forge/evidence/workbench-live-verification.json`.

| Step                                      | Result                                                                                                                                  |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Owner setup + login                       | 201, then 200 with session cookie                                                                                                       |
| Create starter project                    | 200, `live-verify-site`                                                                                                                 |
| Create session                            | 200                                                                                                                                     |
| Write `test.js`                           | 200                                                                                                                                     |
| Write a file containing a synthetic token | **400 `SECRET_PATTERN_DETECTED`**                                                                                                       |
| Run `node --test`                         | succeeded, exit 0, `pass 1`, `fail 0`, **`isolation: isolated_container`**                                                              |
| Container policy                          | non-root UID, read-only rootfs, all caps dropped, `no-new-privileges`, `--network=none`, 1 CPU / 1 GB / 128 PIDs                        |
| Preview `index.html`                      | 200, real HTML, CSP `sandbox …; frame-ancestors 'self'`                                                                                 |
| Preview without a session                 | **401**                                                                                                                                 |
| Rollback to snapshot                      | 200; the created file is gone (404)                                                                                                     |
| ECC status                                | 200, 4 evaluations                                                                                                                      |
| Element selection                         | preview inspector posts `tejaura:selection`; `POST /sessions/:id/selection` returns ranked source candidates; UI opens the matched file |

The preview is served from the real session root; the UI is not a simulation.
Production defaults the workbench to the container path and fails closed when
isolation is required but unavailable. `TEJAURA_WORKBENCH_ISOLATION=host` is the
explicit development escape hatch.

## 6. Benchmarks (reproducible, internal)

| Benchmark                   | Result                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Phase 23.1 mission workflow | 4/4 scenarios, 57/57 checks, 100% policy compliance, p50 631.6 ms, p95 717.62 ms, 0 paid/external calls                       |
| Capability routing          | 8/8 cases with decision traces                                                                                                |
| Hybrid memory               | 7/7 cases, accuracy 1.0, precision 0.5595, recall 0.9286, p50 0.779 ms, p95 1.473 ms, cross-project leakage 0, provenance 1.0 |
| Agent interop               | 8/8 cases, correctness 1.0, completion 1.0, duplicate executions 0, recovered 1, p50 52.9 ms, p95 73.0 ms                     |
| Operational intelligence    | trace write p50 7.582 ms/p95 9.331 ms; detection 8.801/10.06 ms; backup+verify 47.462/48.192 ms                               |

These measure TEJAURA's own deterministic workflow, policy, memory, interop, and
operations paths. They do **not** measure model quality: the workflow benchmark
used `scripted_local_fixture` because Ollama is unavailable.

**Competitor comparison: BLOCKED.** Claude Code, OpenAI Codex, Google
Antigravity, and OpenHands are not installed in this environment and require
accounts/credentials or a controlled harness that is not available. No
superiority claim is made.

## 7. Defects found and fixed in this pass

1. **False `CANONICAL_ACTION_NOT_PERMITTED` for aliased specialists.**
   Root cause: a direct execution definition won even when none of its actions
   were inside the canonical ceiling, and `selectAction` fell back to
   `allowed_actions[0]` outside the ceiling. Fix: prefer the direct adapter only
   when it yields a ceiling-compatible action, otherwise use the explicit
   `EXECUTION_ALIASES` bridge; never select an action outside the ceiling.
2. **`preferred_model_ids` was always empty.** Root cause: the organisation
   catalogue hardcoded `[]`. Fix: bind each agent's preferred id to its declared
   model policy, matching the role catalogue.
3. **Named model policies could never resolve.** Root cause: readiness required a
   literal model id. Fix: `resolveModelPolicyReadiness` matches verified
   capabilities, task categories, and reasoning/coding levels. Regression:
   `model-policy-resolver.test.ts` (6 tests).
4. **Workbench commands ran as the service user.** Fix: optional container
   execution with read-only rootfs, no network, dropped caps, resource limits,
   `TEJAURA_CONTAINER_COMMAND`, and production-by-default isolation. Regression:
   isolation tests plus a real `node --test` run inside `isolated_container_v1`.
5. **Preview element selection was missing.** Fix: inspector script, selection
   query/matches, owner route, source-candidate ranking, and UI open-file flow.
   Regression: workbench unit test and Playwright selection flow.
6. **Errors were truncated or stale (`3 h…`).** Fix: structured API error
   envelopes with `code`, `component`, `timestamp`, `diagnostic_id`, and
   `recovery`; client redaction of tokens; `ErrorNotice` and generation-error
   guidance. Root cause of the clipped label was sidebar `truncate`; replaced
   with wrapping.
7. **Registry tests assumed an empty `local-models.json`.** Fix: the baseline
   test validates the checked-in document, and mutation tests use an explicit
   empty fixture. No production behavior changed.
8. **Evolution sandbox test skipped despite available Docker.** Fix: probe
   `docker` and then `sudo -n docker`; the real container test now passes.
9. **Ecosystem verification reported Docker unavailable when only `sudo`
   worked.** Fix: the probe uses both access paths.
10. **Invalid HTML in the diff panel.** `<pre>` contained `<div>` lines. Fix:
    use a `role="group"` container with `whitespace-pre`.
11. **Stale migration-head documentation.** Corrected to 57
    (`057_instinct_engine`).
12. **No owner-route authentication regression probe.** Added
    `control-plane/tests/route-auth.test.ts`.

## 8. Remaining findings

| Severity           | Finding                                                                                                                       | Status                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| High (operational) | 2 security agent-loop roles (`compliance`, `risk_management`) require advanced reasoning; the verified 7B profile is standard | BLOCKED on a stronger verified local model |
| Medium             | 3 security-division roles execute through the division workflow, not delegation readiness                                     | BY DESIGN; documented                      |
| Medium             | No trained semantic embedding model; hybrid memory uses local hash n-gram vectors                                             | PARTIALLY VERIFIED                         |
| Medium             | No image-generation/design model is registered; design roles produce specs and UI code, not generated images                  | BLOCKED                                    |
| Medium             | No competitor benchmark run                                                                                                   | BLOCKED                                    |
| Medium             | Live payment, Telegram/Discord, Android, and Electron QA need credentials/devices                                             | BLOCKED                                    |
| Low                | Diff panel trims common prefix/suffix; it is not a minimal LCS diff                                                           | PARTIALLY VERIFIED                         |
| Low                | `TEJAURA_LATEST_AVAILABLE_PACKAGE.zip` (12 MB) is tracked                                                                     | Open; owner decision                       |
| Low                | Four Phase 7 screenshots are test-regenerated and uncommitted                                                                 | Open                                       |

No critical authentication bypass, secret exposure, SQL injection, or
cross-owner read was found in the executed probes.

## 9. Production readiness

**NO-GO.**

Reasons: two security roles need an advanced-reasoning model, no independent
security audit, no live payment/publishing provider test, no competitor
benchmark, and no production deployment. The deterministic gate
(`control-plane/assurance/`) still requires owner approval and executed evidence
for a release; this report does not substitute for that gate.

## 10. Reproduce

```bash
npx tsc --noEmit
npm run lint
npm test
npm run build
npx playwright test -c playwright.control-plane.config.ts
npm run test:e2e:preview
npm run test:voice
npm run test:backup
npm run verify:model-capabilities
npm run verify:local-inference
npm run verify:ecosystem
npm run verify:workbench
TEJAURA_WORKBENCH_ISOLATION=container \
  TEJAURA_CONTAINER_COMMAND="sudo -n docker" npm run verify:workbench
npm audit --omit=dev
```

Docker-dependent tests use `sudo -n docker` when the service user is not in the
`docker` group. Live model tests require Ollama and a registered, verified model.
The verified evidence in this report used `qwen2.5:7b` on `127.0.0.1:11434`.
