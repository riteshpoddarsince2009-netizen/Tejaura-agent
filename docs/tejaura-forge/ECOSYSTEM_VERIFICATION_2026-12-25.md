# TEJAURA Ecosystem Verification — 2026-12-25

Branch: `integration/tejaura-ecosystem`
Base commit: `df44032`; verification commit: `8c81bd7`.
Environment: Node `v24.22.3`, Linux x64, no Docker daemon, no Ollama, no GPU.

This report records what was inspected, executed, fixed, and what remains blocked.
Status labels: **VERIFIED**, **PARTIALLY VERIFIED**, **IMPLEMENTED, NOT VERIFIED**,
**NOT IMPLEMENTED**, **BLOCKED**, **FAILED**.

## 1. Inventory

| Area | Count |
| --- | --- |
| Departments | 9 |
| Departmental roles | 61 |
| Organisation agent records | 62 (61 roles + separate CEO) |
| SQLite migrations | 57 (head `057_instinct_engine`) |
| Distinct `/api/...` path literals | 454 |
| TypeScript/TSX source files | 590 (`core` 50, `contracts` 14, `intelligence` 42, `execution` 10, `agents` 26, `control-plane` 326, `src` 96, `tests` 16, `scripts` 10) |
| Test files | 117 |
| Voice worker tests | 7 |
| Android Kotlin files | 9 |
| Desktop Electron files | `main.cjs`, `preload.cjs`, `tools.cjs`, renderer |

## 2. Executed verification

| Check | Command | Result |
| --- | --- | --- |
| Typecheck | `npx tsc --noEmit` | exit 0 |
| Lint (typecheck) | `npm run lint` | exit 0 |
| Production build | `npm run build` | exit 0 |
| Full unit/integration | `npm test` | **713 tests, 702 pass, 0 fail, 11 skipped** |
| Targeted ECC/security/workbench | `npx tsx --test ...` | 53 pass, 0 fail |
| Owner route auth probe | `npx tsx --test control-plane/tests/route-auth.test.ts` | 1 pass |
| Control-plane browser E2E | `npx playwright test -c playwright.control-plane.config.ts` | **30/30 pass** |
| Prototype preview E2E | `npm run test:e2e:preview` | **109/109 pass** |
| Voice worker | `npm run test:voice` | 7/7 pass |
| Backup/restore drill | `npm run test:backup` | pass (checksums + integrity) |
| Dependency audit | `npm audit` / `npm audit --omit=dev` | 0 vulnerabilities |
| Forge boundary | `phase-2-5a-ui-boundary.test.ts` | 2/2 pass |
| Migration assertions | `m1-migrations.test.ts` | migrations 1–57 applied |
| Ecosystem readiness | `npm run verify:ecosystem` | evidence JSON written |
| Live workbench | `npm run verify:workbench` | evidence JSON written |

The 11 skips are the Docker isolation suites (6 sandbox + 5 integration); each
records `Docker with node:22-alpine is unavailable`.

## 3. Agent and department verification

Evidence: `docs/tejaura-forge/evidence/ecosystem-verification.json`.

| Status | Count |
| --- | --- |
| Ready for delegation | 22 (CEO + 9 chiefs + 12 specialists) |
| Blocked on model configuration | 37 (`MODEL_NOT_VERIFIED:<policy>`) |
| Security-division roles routed through the division workflow | 3 |
| No mutually allowed action | 1 (`blue_team_defence`) |

Every one of the 9 departments has at least one ready executor (its chief), so a
department can accept work today without a local model. The 37 blocked roles are
`agent_loop` roles that require a verified model; `local-models.json` has
`models: []`.

| Department | Agents | Ready | Blocked |
| --- | --- | --- | --- |
| business_operations | 7 | 4 | 3 |
| customer_intelligence_support | 7 | 2 | 5 |
| design_experience | 6 | 2 | 4 |
| engineering_development | 8 | 2 | 6 |
| finance_administration | 6 | 1 | 5 |
| intelligence_strategy | 7 | 2 | 5 |
| marketing_growth | 7 | 3 | 4 |
| product_innovation | 6 | 3 | 3 |
| security_governance | 7 | 2 | 5 |

Readiness is honest, not cosmetic: a role without an adapter, a ceiling-compatible
action, a model policy, or a verified model is reported blocked with the exact
reason. Delegation, multi-department routing, specialist execution, the QA gate,
and dispatch reconciliation are covered by 23 passing organisation tests.

**Partially verified:** the 61 roles have definitions, permissions, tools,
contracts, and department routing, but only 22 can execute a delegation task in
this environment. The remaining 37 need a verified local model; the 3
security-division roles execute through the Phase 21 division workflow rather
than the delegation readiness path.

## 4. ECC verification

| Control | Status | Evidence |
| --- | --- | --- |
| `session_start` / `session_end` | VERIFIED | `ecc-integration.test.ts`; live workbench recorded 4 ECC evaluations |
| `pre_tool_use` / `post_tool_use` | VERIFIED | Workbench writes/commands pass through `EccService.evaluate`; denial returns `ECC_BLOCKED` |
| `pre_mission_compile` | VERIFIED | Secret-bearing mission instruction blocked in test |
| `post_mission_verify` | VERIFIED | Mission cannot complete when the hook denies |
| Secret leak prevention | VERIFIED | Live write returned 400 `SECRET_PATTERN_DETECTED`; ECC scan tests pass |
| Permission enforcement | VERIFIED | Tool gateway and organisation ceiling tests pass; unsafe action fallback removed |
| Fail-closed critical checks | VERIFIED | Webhook without secret returns 503; unauth owner routes 401 |
| TDD / evidence loop | VERIFIED | `evaluateTddVerificationLoop` requires executed evidence; tests pass |
| Independent review | VERIFIED | QA gate rejects missing/self review; organisation QA tests pass |
| Instinct evidence, secrets, decay, owner review | VERIFIED | `instinct-engine.test.ts` covers rejection, decay, and owner decision |
| Audit logging | VERIFIED | ECC and workbench write audit entries; tests assert them |
| Security scanner | VERIFIED | `core/tests/ecc-security-scanner.test.ts` passes |

Negative tests executed: secret in mission input, secret in workbench file,
post-verify denial, agent session denial, unauthenticated owner routes,
missing webhook secret, cross-project interop message, sender spoofing, billing
without owner confirmation.

## 5. Live workbench verification

Evidence: `docs/tejaura-forge/evidence/workbench-live-verification.json`.

| Step | Result |
| --- | --- |
| Owner setup + login | 201, then 200 with session cookie |
| Create starter project | 200, `live-verify-site` |
| Create session | 200 |
| Write `test.js` | 200 |
| Write a file containing a synthetic token | **400 `SECRET_PATTERN_DETECTED`** |
| Run `node --test` | succeeded, exit 0, `pass 1`, `fail 0` |
| Preview `index.html` | 200, real HTML, CSP `sandbox …; frame-ancestors 'self'` |
| Preview without a session | **401** |
| Rollback to snapshot | 200; the created file is gone (404) |
| ECC status | 200, 4 evaluations |

The preview is served from the real session root; the UI is not a simulation.

## 6. Benchmarks (reproducible, internal)

| Benchmark | Result |
| --- | --- |
| Phase 23.1 mission workflow | 4/4 scenarios, 57/57 checks, 100% policy compliance, p50 631.6 ms, p95 717.62 ms, 0 paid/external calls |
| Capability routing | 8/8 cases with decision traces |
| Hybrid memory | 7/7 cases, accuracy 1.0, precision 0.5595, recall 0.9286, p50 0.779 ms, p95 1.473 ms, cross-project leakage 0, provenance 1.0 |
| Agent interop | 8/8 cases, correctness 1.0, completion 1.0, duplicate executions 0, recovered 1, p50 52.9 ms, p95 73.0 ms |
| Operational intelligence | trace write p50 7.582 ms/p95 9.331 ms; detection 8.801/10.06 ms; backup+verify 47.462/48.192 ms |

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
   Regression: verified specialists become ready with a stub model verifier;
   `blue_team_defence` stays blocked by its division binding.
2. **`preferred_model_ids` was always empty.** Root cause: the organisation
   catalogue hardcoded `[]`, so `NO_MODEL_POLICY` fired even when a model existed.
   Fix: bind each agent's preferred id to its declared model policy, matching the
   role catalogue. Regression: every agent must prefer its policy.
3. **Invalid HTML in the diff panel.** `<pre>` contained `<div>` lines. Fix:
   use a `role="group"` container with `whitespace-pre`; empty lines render a
   space.
4. **Stale migration-head documentation.** AGENTS claimed head 56; actual head is
   57 (`057_instinct_engine`). Corrected and a current-head line added.
5. **No owner-route authentication regression probe.** Added
   `control-plane/tests/route-auth.test.ts` covering 16 GET and 8 POST owner
   surfaces plus health, auth status, and the webhook.
6. **No reproducible live workbench check.** Added `npm run verify:workbench`
   and `npm run verify:ecosystem`.

## 8. Remaining findings

| Severity | Finding | Status |
| --- | --- | --- |
| High (operational) | 37 agent-loop roles cannot execute without a verified local model | BLOCKED on model configuration |
| Medium | Workbench commands run as the service user, not in the Docker sandbox | PARTIALLY VERIFIED; documented |
| Medium | 11 Docker isolation tests skipped (no Docker daemon) | BLOCKED |
| Medium | No live model inference (Ollama absent, registry empty, no GPU) | BLOCKED |
| Medium | No competitor benchmark run | BLOCKED |
| Low | Preview element selection is not implemented | NOT IMPLEMENTED |
| Low | Diff panel trims common prefix/suffix; it is not a minimal LCS diff | PARTIALLY VERIFIED |
| Low | 3 security-division roles are not delegation-ready by design | PARTIALLY VERIFIED |
| Low | No image-generation/design model is registered; design roles produce specs and UI code, not generated images | BLOCKED |
| Low | `TEJAURA_LATEST_AVAILABLE_PACKAGE.zip` (12 MB) is tracked | Open; owner decision |
| Low | Four Phase 7 screenshots are test-regenerated and uncommitted | Open |
| Low | Live payment, Telegram/Discord, Android, and Electron QA need credentials/devices | BLOCKED |

No critical authentication bypass, secret exposure, SQL injection, or
cross-owner read was found in the executed probes.

## 9. Production readiness

**NO-GO.**

Reasons: no verified local model, 37 blocked roles, 11 unexecuted Docker
isolation tests, no independent security audit, no live payment/publishing
provider test, and no production deployment. The deterministic gate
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
npm run verify:ecosystem
npm run verify:workbench
npm audit
```

Docker-dependent tests will skip until a Docker daemon and `node:22-alpine` are
available. Live model tests require Ollama and a registered, verified model.
