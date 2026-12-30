# AGENTS.md — Repository Knowledge

## Project

TEJAURA is a human-governed, modular AI operating system. The owner retains `L4`
authority; agents are capped at `L3`; sensitive actions require explicit owner
approval. No paid third-party AI APIs are allowed.

## Commands

- Install: `npm ci --legacy-peer-deps` (the existing Vite 8 / esbuild 0.25 peer graph requires the flag)
- Typecheck: `npx tsc --noEmit`
- Full tests: `npm test` (Node test runner via `tsx --test`; includes `agents/tests/*.test.ts`, `control-plane/tests/*.test.ts`, `execution/tests/*.test.ts`)
- Single test: `npx tsx --test path/to/file.test.ts`
- Build: `npm run build`
- Lint: `npm run lint`
- Browser tests (dev server): `npm run test:e2e`
- Browser tests (production build): `npm run build && npm run test:e2e:preview`
- All local checks: `npm run test:qa`
- Control-plane browser tests: `npx playwright test -c playwright.control-plane.config.ts` (25 tests)
- Browser report: `npm run test:e2e:report`

Full tests take ~88s with Docker unavailable (530 tests, 519 pass, 11 container tests skipped). Container tests add ~6–22s each when Docker is available.
Browser tests use Playwright and Chromium on `127.0.0.1:4173`; install the browser once with
`npx playwright install chromium`.

## Layout

- `core/` — policy, approvals, audit, RBAC, identity, secrets
- `contracts/` — JSON Schemas and TypeScript contracts
- `intelligence/` — local model registry, runtime adapters, AirLLM worker protocol
- `execution/` — agent execution engine, sandbox policy, mock and container sandbox adapters
- `agents/` — Stage 4.6 department agents, delegation engine/store, sandbox executor, model worker
- `control-plane/` — SQLite store, orchestrator, Express API, management services
- `control-plane/assurance/` — production readiness evidence, deterministic release gate, artifact-hash approval, and production deploy enforcement
- `control-plane/evolution/` — Phase 1-8 sensing, analysis, proposals, sandbox experiments, owner approval, application ledger, monitoring, rollback, capability registry, model performance, agent version services, and acceptance evidence
- `src/` — mobile-first React control plane UI
- `tests/e2e/` — Playwright interaction, responsive, and accessibility tests
- `workers/airllm/` — Python AirLLM worker

## Conventions

- TypeScript ESM with explicit `.ts` import extensions.
- Fail closed: unknown providers, missing approvals, invalid input, or audit failures must deny.
- Never add a paid API fallback. AirLLM is the primary local runtime.
- All owner-facing mutations require authenticated owner session plus `X-TEJAURA-CSRF: 1`.
- Use prepared SQL statements; migrations are additive and idempotent.
- Migrations `013_delegation_retry_backoff` and `014_mission_idempotency_hash`
  add retry backoff, separate recovery accounting, and mission payload hashes.
- Migration `015_canonical_projects` adds `projects`, `project_evidence`,
  `project_decisions`, and `project_activity`.
- Canonical project reads use `/api/v1/read/projects`. Do not add a second
  project write path; `POST /api/projects` and `PATCH /api/projects/:id`
  materialize the canonical identity, and evidence/decision/activity writes
  live under `/api/projects/:id/*`.
- Delegation retry semantics: `retry_count` is business retries, `recovery_count`
  is restart recoveries, and `next_attempt_at` gates when a retry is claimable.
- Mission status, event and checkpoint writes for reconciliation/cancellation run
  in `MissionStore.runInTransaction()`.
- Tests use real code paths. Avoid mocks except for external model workers/protocol fixtures.
- UI uses Tailwind classes and the dark slate/indigo palette in `src/components/`.

## Engineering & Production Assurance Notes

- Module: `control-plane/assurance/`; migration `047_production_assurance`;
  routes under `/api/v1/assurance/*` with `/api/assurance/*` aliases.
- The gate is owner-only and deterministic. It requires executed evidence for
  the responsibilities that apply to the release: architecture, frontend,
  backend, security, payments, reliability, quality, and production.
- `tested_passed` needs an executed result with `exit_code: 0`, `passed > 0`,
  `failed: 0`, a command, an environment, and evidence references. A file
  existing is not evidence.
- Quality, security, payments, and production evidence need a reviewer different
  from the producer.
- Payment evidence requires provider confirmation, webhook signature,
  idempotency, duplicate-event, failure, cancel, refund, reconciliation, and
  sensitive-storage checks.
- Production deploy through `POST /api/projects/:id/deploy` requires
  `assurance_release_id` plus the exact `artifact_hash`. Direct internal calls to
  `ManagementService.deployProject` still bypass the HTTP gate; move the check
  into the service before claiming complete enforcement.
- Mission compiler adds backend and payment steps for website missions that ask
  for APIs, databases, auth, checkout, orders, or subscriptions.
- Report: `docs/tejaura-forge/ENGINEERING_PRODUCTION_ASSURANCE.md`.
- Evidence: `docs/tejaura-forge/evidence/phase-23-production-assurance.json`.
- Known limits: no assurance UI, no live Stripe/Razorpay test-mode integration,
  no independent human security audit, and Docker sandbox tests remain skipped
  when Docker is unavailable.

## Self-Evolution Engine Notes

- Phase 0 architecture: `docs/tejaura-evolution/PHASE_0_ARCHITECTURE.md`.
- Phase 1 implementation: `docs/tejaura-evolution/PHASE_1_IMPLEMENTATION.md`.
- Phase 2-3 implementation: `docs/tejaura-evolution/PHASE_2_3_IMPLEMENTATION.md`.
- Phase 4 implementation: `docs/tejaura-evolution/PHASE_4_IMPLEMENTATION.md`.
- Phase 5 implementation: `docs/tejaura-evolution/PHASE_5_IMPLEMENTATION.md`.
- Phase 6 implementation: `docs/tejaura-evolution/PHASE_6_IMPLEMENTATION.md`.
- Phase 7 acceptance evidence: `docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md`, `docs/tejaura-evolution/evidence/phase-7-evidence.json`, and `docs/tejaura-evolution/screenshots/phase-7-*.png`.
- Phase 1 is read-only sensing. It writes only `evolution_signals` and audit events.
- Phase 2 deterministically converts open signals into cited findings and proposals. Findings are
  unique per owner and signal via migration `031_evolution_finding_uniqueness`; proposals include
  benefit, risk, cost, experiment, and rollback plans. A Context `lesson` is written only when
  confidence is at least 0.8 and sample size is at least 3.
- Phase 3 registers versioned benchmark cases and runs baseline/candidate pairs through the
  fail-closed container sandbox. It records per-case results, pass rates, wins/losses/ties, a sign-test
  confidence, guardrail regressions, and a SHA-256 artifact. Experiments require at least 30 cases
  and 0.95 confidence. Failed or regressing candidates are rejected.
- Migration `030_evolution_engine` is additive and creates the `evolution_*` tables. Do not widen
  the legacy migration-026 `CHECK` constraints in place.
- Sensing reads real `agent_runs`, `tool_invocations`, and failed `mission_steps`. Rules and
  thresholds live in `control-plane/evolution/evolution-sense-service.ts`; do not add synthetic
  scores or placeholder signals.
- Routes: `GET /api/evolution/overview`, `GET /api/evolution/signals`,
  `GET /api/evolution/signals/:id`, `POST /api/evolution/sense`, `POST /api/evolution/analyze`,
  `GET/POST /api/evolution/findings`, `GET/POST /api/evolution/proposals`,
  `GET/POST /api/evolution/benchmark-cases`, `GET /api/evolution/experiments`,
  `GET /api/evolution/experiments/:id`, `POST /api/evolution/proposals/:id/experiment`,
  `POST /api/evolution/proposals/:id/request-approval`, `GET /api/evolution/proposals/:id/approval`,
  `POST /api/evolution/proposals/:id/apply`, `GET /api/evolution/applications`,
  `GET /api/evolution/applications/:id`, `GET /api/evolution/applications/:id/monitor-checks`,
  `POST /api/evolution/applications/:id/monitor`, `POST /api/evolution/applications/:id/rollback`,
  `GET/POST /api/evolution/capabilities`, `GET /api/evolution/capabilities/:id`,
  `POST /api/evolution/capabilities/:id/versions`,
  `POST /api/evolution/capabilities/:id/versions/:versionId/promote`,
  `GET /api/evolution/models`, `POST /api/evolution/models/performance`,
  `GET/POST /api/evolution/agents`, `GET /api/evolution/agents/:id`,
  `POST /api/evolution/agents/:id/benchmark`, `POST /api/evolution/agents/:id/promote`.
  The UI route is `#/evolution`.
- Signals dedupe per owner, rule, entity, and UTC day. Re-running sensing updates the daily signal.
- Reuse the existing agent loop, mission engine, container sandbox, model router, Context memory,
  policy engine, ApprovalService, and audit logger. Do not build parallel execution or memory systems.
- `ImprovementService` still accepts caller-supplied experiment scores, so Phase 11 adds independent
  QA/security/owner review gates, artifact-hash binding, bounded standing policies, and post-apply
  monitoring on top of it. The evolution engine keeps `awaiting_approval` separate and requires an
  owner decision.
- Evolution experiments run in the fail-closed container sandbox with no production secrets and
  no paid API fallback. A passing experiment never authorizes a production change by itself.
- Phase 4 requests owner approval, records owner-approved applications with immutable artifact hashes
  and rollback artifacts, and keeps `awaiting_approval` separate from `approved`. Apply is owner-only;
  agents cannot approve or apply.
- Phase 5 compares real post-application signals with the approved baseline, records
  `evolution_monitor_checks`, and marks the proposal `verified`, `monitoring`, or `monitor_failed`.
  Rollback is owner-only; `auto_rollback_on_regression` is an owner-approved apply policy. The
  `evolution_monitor` trigger runs checks only inside the application monitor window and respects the
  kill switch. Monitoring and rollback record artifacts and audit events; they do not deploy code.
- Phase 6 adds owner-only capability and agent version promotion with a 0.8 benchmark gate and a
  3-sample minimum. Promotion retires the previous active version. Measured model performance is
  recorded by owner, model, and task type; the local router uses it only as a bounded tie-breaker
  (maximum +250 score) after eligibility and hardware checks. Migration
  `032_evolution_benchmark_evidence` adds benchmark sample size and measurement time columns.
- Phase 7 adds the real acceptance workflow test in `control-plane/tests/evolution-routes.test.ts`
  (sensing -> analysis -> proposal -> 30-case real experiment -> approval -> apply -> monitor ->
  rollback -> audit assertion). It also adds desktop/mobile axe scans for the new evolution tabs,
  deterministic screenshots, and the evidence bundle. Full QA passes: 361 Node tests (350 pass,
  11 Docker skips), 107 prototype E2E, 23 control-plane E2E.
- Phase 8 adds memory and lesson lifecycle in `control-plane/context/context-service.ts`:
  `consolidate()` applies scope TTLs and merges duplicate facts, `projectMemory()` writes
  `MEMORY.md` and `USER.md` one-way into the owner workspace, and
  `ContextConsolidationScheduler` runs the bounded daily consolidation job. Routes:
  `POST /api/context/consolidate` and `POST /api/context/project`.
- Phase 8 lesson capture covers step failures, owner approval rejections, and corrected retries
  that succeed. Approval rejection lessons are written by `TaskOrchestrator` through the optional
  `ApprovalService` decision hook; retry lessons are written by `ReactAgentLoop`. Every lesson
  carries an `Evidence:` line with run/step/agent or approval/task identifiers.
- Phase 8 planning retrieval is explicit: `MissionCompiler` performs a lesson-scoped retrieval
  before building the plan, merges lessons into `context_snapshot`, and attaches them to every
  delegated step so unrelated project memory cannot crowd them out.
- Phase 8 is documented in `docs/tejaura-evolution/PHASE_8_MEMORY_AND_LESSONS.md` and
  `docs/tejaura-evolution/evidence/phase-8-evidence.json`.
- Phase 9 adds the skill library in `control-plane/skills/`: successful agent traces are
  generalised into parameterised, versioned skills with stored replay input, assertions, and
  duplicate-learning guards. `GET /api/skills/runnable` offers only healthy skills;
  `POST /api/skills/learn` learns from a completed run. Failing replays mark a skill unhealthy
  and block `run()`. Migration head: `033_skill_replay_evidence`.
- Phase 9 is documented in `docs/tejaura-forge/PHASE_9_SKILL_LIBRARY.md` and
  `docs/tejaura-forge/evidence/phase-9-skill-library.json`.
- Phase 10 completes the trigger daemon. Migration `034_trigger_watchdog` adds
  `last_evaluated_at`, `last_missed_at`, and `missed_count`. `TriggerService.tick()` records
  matching gaps as `missed` fires without backfilling their actions, caps detection at 1,440
  slots per tick (`TEJAURA_TRIGGER_MAX_MISSED_SLOTS`), and advances the baseline during an owner
  pause. Event sources now emit
  `support.message.received`, `research.evidence.recorded`, `mission.failed`,
  `approval.decided`, and `publishing.content.failed`. The owner can pause/resume a trigger
  through `POST /api/triggers/:id/enabled`; `GET /api/triggers/events` lists the built-in event
  types. The dashboard create form offers `generate_daily_brief` and `run_agent`. Migration
  head: `034_trigger_watchdog`.
- Phase 10 is documented in `docs/tejaura-forge/PHASE_10_TRIGGERS_DAEMON.md` and
  `docs/tejaura-forge/evidence/phase-10-triggers-daemon.json`.
- Phase 11 upgrades the improvement loop. Migration `035_improvement_governance` adds
  `change_class`, review/experiment/standing-policy metadata, artifact hashes, and monitor checks.
  Proposals now require a measured failure signal (or explicit owner evidence), a passing experiment,
  an independent QA approval, and a security approval when a security review exists. Sensitive
  change classes and high-risk changes also require an owner review. Agents can apply only low-risk
  `prompt`/`skill`/`cadence`/`config` changes under an active, bounded owner standing policy.
  Artifact hashes bind the applied candidate to the reviewed one. Post-apply monitoring records
  `improvement_monitor_checks` and auto-rolls back when the owner enabled that policy.
  `ImprovementDetectorService` turns real mission/task/approval/support/content signals into
  deduplicated proposals; `POST /api/improvements/detect` and the `detect_improvements` trigger
  run it. Migration head: `035_improvement_governance`.
- Phase 11 is documented in `docs/tejaura-forge/PHASE_11_IMPROVEMENT_GOVERNANCE.md` and
  `docs/tejaura-forge/evidence/phase-11-improvement-governance.json`.
- Phase 13 adds optional GUI computer-use. Migration `036_computer_use_sessions` adds
  `computer_use_sessions` and `computer_use_actions`. A session requires a reachable display; the
  default adapter fails closed. Destructive clicks require an approved single-use owner approval and
  are denied without one. Every action writes an audit entry and appends to a JSONL recording with a
  screenshot. Owner routes live under `/api/computer-use/*`. Host display control is development-only
  behind `TEJAURA_COMPUTER_USE_PROVIDER=local_display` and
  `TEJAURA_COMPUTER_USE_ALLOW_HOST_DISPLAY=1`. Migration head: `036_computer_use_sessions`.
- Phase 13 is documented in `docs/tejaura-forge/PHASE_13_GUI_COMPUTER_USE.md` and
  `docs/tejaura-forge/evidence/phase-13-gui-computer-use.json`.
- Phase 14 adds authorized security testing. Migration `037_security_engagements` adds
  `security_engagements`, `security_scans`, and `security_findings`. No engagement is created and
  no scan runs without a scope manifest, a verified ownership proof per target, a signed owner
  authorization, a current time window, and a rate limit of at most 10 requests per second.
  Out-of-scope hosts and excluded paths are rejected before the scanner is called. Lab mode requires
  an isolated network with no public egress and private-only targets. The default scanner fails
  closed. Owner routes live under `/api/security/*` with `/api/security-testing/*` aliases.
  Migration head: `037_security_engagements`.
- Phase 14 is documented in `docs/tejaura-forge/PHASE_14_AUTHORIZED_SECURITY_TESTING.md` and
  `docs/tejaura-forge/evidence/phase-14-authorized-security-testing.json`.
- Phase 15 adds self-build delegation. Migration `038_self_build_delegation` adds
  `self_build_briefs` and `self_build_jobs`. The default builder mode is `human_triggered` and
  makes no external call. External builder use is blocked unless
  `TEJAURA_SELF_BUILD_ALLOW_EXTERNAL_BUILDER=1` or `allowExternalBuilder: true` is passed. A brief
  requires acceptance tests, evidence references, likely files, and a rollback plan. Daily and
  in-flight limits, the kill switch, token isolation, and test/review completion gates are
  enforced. `approveJob`, `approveBrief`, and `mergeJob` always return `OWNER_MERGE_REQUIRED`.
  Owner routes live under `/api/self-build/*`. Migration head: `038_self_build_delegation`.
- Phase 15 is documented in `docs/tejaura-forge/PHASE_15_SELF_BUILD_DELEGATION.md` and
  `docs/tejaura-forge/evidence/phase-15-self-build-delegation.json`.
- Phase 16 adds `control-plane/connections/`, `control-plane/devices/`, and
  `control-plane/settings/`. Migrations 39–41 add `provider_connections` (mirrored to `connections`),
  `connection_health_runs`, `device_pairing_codes`, `devices`, and `settings`. Credentials go to the
  existing vault; only `secret_ref` is stored. `resolveForCall` fails closed with
  `missing_credential`, `missing_api_access`, or `data_class_blocked`; class C/D data never goes to
  an external model provider. Device requests sign `METHOD\nPATH\nTIMESTAMP\nNONCE` and reject
  replayed nonces. Settings are typed, audited, owner-only, and reject secret-looking keys.
  Owner routes live under `/api/connections`, `/api/devices`, and `/api/settings`. The Forge screen
  remains sample-only because the Phase 2.5A UI boundary test forbids network calls in `src/forge`.
  Migration head: `041_operator_settings`.
- Phase 17 adds the private phone PWA and Study mode. `public/manifest.webmanifest`,
  `public/sw.js`, `public/icons/`, and `src/pwa/` provide the installable shell, service worker,
  install prompt, IndexedDB outbox, and read-only offline snapshots. The outbox sends an
  `Idempotency-Key` so `api_idempotency_keys` deduplicates replays; approval paths are rejected
  because approvals require connectivity. Study mode is `control-plane/study-mode/` with settings
  `study.mode` and `study.budget_cap_usd`. It blocks publishing, external sends, spending,
  destructive tools, and scheduled triggers, and queues approvals. Publishing and trigger routes
  enforce it. Telegram stays the primary push channel; scheduled work stays on the host.
- Phase 18 adds `packs/`, `control-plane/domains/`, `control-plane/modes/`, and
  `control-plane/decisions/`. Migration 42 adds `domain_packs`, `domain_pack_installs`,
  `operating_modes`, `decisions`, `decision_options`, and `decision_outcomes`. Packs are data-only:
  they cannot add routes, widen tool scopes, define approval logic, read the vault, or ship
  destructive migrations. Operating modes are owner-selected (`business_ops`, `content`, `research`,
  `study`, `security_audit`, `chill`); Study is read-only and every write/external send is blocked.
  Decisions require two options (or a written single-option reason) and evidence refs per option;
  only the owner decides; irreversible or above-cap decisions cannot be auto-decided; corrections
  are new records that reference the original. Owner routes live under `/api/v1/domains`,
  `/api/v1/modes`, and `/api/v1/decisions`. The Forge module screen reads local pack metadata but
  remains sample-only because the Phase 2.5A boundary test forbids network calls in `src/forge`.
  Migration head: `042_domain_packs_modes_decisions`.
- Role readiness audit: `npm run verify:role-readiness` creates a temporary real
  control plane and checks every registered organisation agent. Latest evidence
  (`docs/tejaura-forge/evidence/role-readiness.json`): 62 records (CEO + 61 roles),
  59 mission-handler routes ready, 3 dedicated Security Division routes, 0 blocked.
  See `docs/tejaura-forge/agent-runtime/ROLE_READINESS_AUDIT.md`.

- `control-plane/tests/support/local-process-experiment-adapter.ts` is test-only. It runs real test
  commands in a temporary directory but is not an isolation boundary; never wire it into production.

## Stage 4.6 Notes

- Real isolation: `execution/container-sandbox-adapter.ts` + `execution/container-runner.mjs`.
  Container runs non-root (host UID, or `10001` if the service is root), read-only rootfs,
  all caps dropped, `no-new-privileges`, `--network=none`, PID/memory/CPU limits.
- Docker access: `docker` if the service user is in the `docker` group, otherwise
  `TEJAURA_CONTAINER_COMMAND="sudo -n docker"` in controlled dev hosts. In the
  current workspace the service user is not in the `docker` group, so container
  tests use the `sudo -n docker` fallback.
- Engineering tasks accept owner-supplied `context.files` (max 50 files, within the
  64KB JSON body limit) and `context.test_command` from the allowlist. Empty test
  runs (`# tests 0`, `# pass 0`, `Ran 0 tests`) are rejected as insufficient evidence.
- Production rejects `mock_sandbox_v1` at app startup. Development defaults to mock.
- Delegation tasks persist in `delegation_*` SQLite tables. Approval records use
  `task_id = dtask_...`; `/api/approvals/:id/decide` routes them back to the engine.
- Agents cannot delegate to themselves, outside their allowlist, outside the target's
  action list, or inject privilege fields. Delegation dependency cycles are rejected.
- Content approval only marks a package `approved_for_manual_publish`; it never
  auto-publishes. Agent-generated approval requests are checked against the policy
  catalog, environment, required scope, and a per-agent approval action allowlist.

## Stage 4.6.1 Audit Notes

- Full audit report: `docs/STAGE4_6_1_INDEPENDENT_AUDIT.md`.
- Regression suites: `agents/tests/stage461-audit.test.ts` and
  `control-plane/tests/stage461-audit.test.ts`.
- Engineering completion now requires real `test_evidence` with `executed: true`
  and numeric `exit_code: 0`; non-mock adapters must report OS isolation.
- QA/security `verdict: 'fail'` is carried into consolidation as
  `completed_with_failures`, not a clean project.
- Cancellation re-evaluates dependents and consolidation; recovery does the same
  after restart.
- Approval-smuggling fields (`__approval_granted`, `approval_granted`,
  `allow_partial_dependencies`) are forbidden in agent/owner context.
- The deterministic CEO planner is authoritative. The AirLLM model worker is not
  on the delegation decision path.
- Known blockers: no real GPU inference test; Bun is not installed; the existing
  Vite 8 / esbuild peer graph requires `--legacy-peer-deps`; sandbox image tag is
  not digest-pinned; and there is no workspace disk quota.
- The ten department agents include a bounded `research` agent that uses only
  supplied sources and reports evidence gaps; it performs no external collection.
- UI entry point: `src/components/AIWorkforceView.tsx` under the `workforce` tab.

## Phase 2.3 QA Notes

- Report: `docs/tejaura-forge/PHASE_2_3_AUTOMATED_QA.md`.
- Browser tests live in `tests/e2e/`; `playwright.config.ts` starts Vite on port 4173.
- Use accessible roles, labels, and names in new tests. Avoid CSS-class selectors except for
  layout measurements.
- `@axe-core/playwright` scans run with WCAG 2.0/2.1/2.2 A and AA tags. They supplement, but do
  not replace, manual accessibility review.
- CI workflow: `.github/workflows/phase-2-3-qa.yml`. It runs typecheck, unit tests, production
  build, and the browser suite against the production preview.
- Browser tests are Chromium-only. Do not describe a green run as full WCAG conformance or
  cross-browser certification.

## Core-First Planning Notes

- The Phase 2.5 core-first document set lives in `docs/tejaura-forge/core/`.
- It is planning only. The six Phase 2.4 HIGH findings remain open until code and tests
  prove them.
- M1 is Phase 2.4 remediation and contract freeze. M2 is the intelligence and
  autonomous execution engine. The owner explicitly authorized M2 work; M1 still
  awaits formal owner approval.
- Current verified baseline (Phase 2.5A): `npx tsc --noEmit` passes; `npm test` = 130 tests,
  122 pass, 0 fail, 8 skipped when Docker is unavailable.
- Preserve the existing `/api` owner API. New core domains use `/api/v1`; do not create
  duplicate write paths for existing resources.

## Design Authority Notes

- The mandatory UI/UX direction lives in `docs/tejaura-forge/design/`. It is a core product
  requirement, not final styling.
- The design language is **Atelier Instrument**: warm paper, graphite ink, one ember signal,
  verdigris for verified evidence, editorial hierarchy, and instrument-like readouts.
- Review artifact: `docs/tejaura-forge/design/preview.html`. It is standalone and covers six
  screens, light/dark themes, and a mobile frame.
- Do not build department UI before the owner approves the direction, system, screens, and
  mobile composition.
- Do not replace the direction with a generic chat template, a metric-card grid, gradients,
  glassmorphism, or an imitation of another product’s interface.
- Automated accessibility evidence is in
  `docs/tejaura-forge/design/03_ACCESSIBILITY_AND_RESPONSIVE_REVIEW.md`; it is not a manual
  certification. Keep the 390px no-overflow check and axe pass when the artifact changes.

## Phase 2.5A Visual Construction Notes

- Two new entries are served by Vite: `/forge.html` is the construction workbench and
  `/forge-app.html` is the running six-primary-screen prototype plus the AI Connections sample workspace. Sources live in `src/forge/`.
- The workbench shows Stage A–D, current activity, relevant files, design decisions, quality
  checks, all six open H1–H6 findings, and a live iframe of the app.
- The app uses local sample data only. `contracts/tests/phase-2-5a-ui-boundary.test.ts` rejects
  backend and streaming API usage in `src/forge`.
- `tests/e2e/forge.spec.ts` covers route headings, one `h1`, no overflow, command palette,
  evidence and approvals sheets, theme switching, mobile context, and axe WCAG 2.2 AA.
- Full browser suite: 91 Playwright tests pass. `npm run build` emits both forge entries.
- Do not rewrite the Stage 4.6 application, change auth or production paths, deploy, merge,
  use paid APIs, or download model weights for this phase.
- Report: `docs/tejaura-forge/PHASE_2_5A_VISUAL_CONSTRUCTION.md`.

## AI Connections Prototype Notes

- `#connections` is a secondary workspace in `src/forge/`: provider-independent connections,
  model registry, Secret Vault references, and a routing preview. It is reachable from the
  rail, Settings, the command palette, and the hash route.
- Styles live in `src/forge/connections.css` and are imported by `ConnectionsScreen.tsx`.
  Keep them out of `forge.css`; the Vite entry resolves the screen-level import.
- The UI is sample data only. It makes no provider request, stores no credential, and does
  not read browser storage.
- `contracts/tests/phase-2-5a-ui-boundary.test.ts` scans `src/forge` for `/api/`, `fetch`,
  and streaming patterns. Documentation URLs in sample data must avoid a literal `/api/`
  path segment.
- Four tabs: Connections, Model registry, Secret Vault, Routing preview. The add-connection
  sheet is a sample flow with a focus trap, Escape close, and focus restore.
- Playwright coverage is in `tests/e2e/forge.spec.ts`; the full browser suite is 91 tests.

## M2 Reliability and Lease Notes

- Migration `011_delegation_task_leases` adds `lease_owner`, `lease_expires_at`,
  `lease_heartbeat_at`, and `attempt_count` to `delegation_tasks`.
- Migration `012_delegation_task_fencing` adds `lease_token` and `lease_generation`.
  Every mutation accepts an expected owner/token; stale workers fail closed and write
  no event. Claim, renew, release, completion, retry, failure, and worker cancellation
  are fenced.
- `claimNextQueuedTask` and `claimTask` accept an optional worker id and lease duration.
  The delegation engine renews leases through a heartbeat and aborts a task when renewal
  fails. Recovery and watchdog scans only touch tasks whose lease is null or expired.
- Tests that use a fixed clock must advance past the lease expiry before calling
  `recoverOnStartup`, or pass a short explicit lease to `claimTask`.
- Mission starts persist checkpoint phase `starting` with deterministic project/root-task
  ids before creating delegation work. `finalizeMissionStart` commits the running status,
  queued steps, `mission.started` event, and `started` checkpoint atomically under the
  mission version. `recoverIncompleteMissionStarts` replays crashed starts idempotently;
  the mission runtime invokes it on its reconciliation cadence.
- Interrupted delegation execution is an unknown outcome. The execution recovery marks it
  non-retryable (`INTERRUPTED_DELEGATION_UNKNOWN_OUTCOME`) and delegation recovery quarantines
  the task as `FAILED`; it is never requeued automatically.
- Graceful shutdown reports `cleanup_failures` and the server exits non-zero when cleanup,
  draining, or persistence cannot be confirmed.
- Current verified baseline: `npx tsc --noEmit`, `npm test` (176 pass, 0 skipped with
  Docker and `node:22-alpine`), `npm run lint`, and `npm run build` all pass.
- Remote PR refs 1-5 are fetched under `origin/pr/*`; all are ancestors of
  `control-panel-prototype`.
- Roadmap Prompt 1-10 dependency validation and execution boundaries:
  `docs/audits/ROADMAP_EXECUTION_VALIDATION.md`.

## Verification Checklist

Current migration head: **57** (`057_instinct_engine`).

1. `npx tsc --noEmit`
2. `npm test`
3. `npm run build`
4. `npm run test:e2e:preview` for the prototype UI
5. If Docker is available, confirm `execution/tests/stage46-sandbox.test.ts` and
   `execution/tests/stage46-executor-integration.test.ts` actually ran (not skipped).


## Product Operations Prototype Notes

- `#operations` is a primary workspace in `src/forge/` with three tabs: Central Operations,
  Product Operations, and Team Workspace. It is reachable from the rail, the mobile bar, and
  the hash route.
- Sample data lives in `src/forge/operations-data.ts`; styles in
  `src/forge/operations.css`, imported by `OperationsScreen.tsx`.
- The UI is sample data only. It makes no monitoring, scheduling, deployment, provider, or
  credential request. Every product, team, task, schedule, incident, and report is labelled
  as sample.
- Health states include `unknown` and `not-connected`. Do not collapse them into `healthy`.
- Product/team isolation, owner gates, and the no-self-approval rule are described in
  `docs/tejaura-forge/product-operations/04_PERMISSIONS_AND_OWNER_AUTHORITY.md`.
- The package does not implement the registry, scheduler, incident routes, or migrations.
  Phase PO-1 may start only after the owner review in
  `docs/tejaura-forge/product-operations/09_REVIEW_CHECKLIST.md`.
- Forge Playwright coverage is in `tests/e2e/forge.spec.ts`; the forge suite now includes
  `#operations` route, tab switching, mobile overflow, and axe checks.
- Product Operations package commit: `6ece9a2` on `control-panel-prototype`. PR #5 is open
  and unmerged; pushing the branch updated it. Full browser suite: 91/91 pass.

## M2 — Intelligence and Autonomous Execution Engine Notes

- Report: `docs/M2_INTELLIGENCE_ENGINE_REPORT.md`.
- API contracts: `docs/M2_API_CONTRACTS.md`.
- Core files: `control-plane/missions/*`, `control-plane/context/*`,
  `intelligence/providers/m2/*`, `control-plane/server/m2-routes.ts`.
- The Mission Compiler is deterministic and host-controlled. It emits steps,
  tools, permissions, dependencies, parallel groups, acceptance criteria,
  approval checkpoints, priority, deadline, and a zero-cost budget.
- Owner-supplied `workspace_files` (max 20, 200KB each) and an allowlisted
  `test_command` are carried into the engineering delegation envelope. Paths must
  be safe relative paths.
- Mission plan budget is fixed: `max_cost_usd: 0`, `paid_api_allowed: false`.
  Paid third-party AI APIs remain rejected at provider registration.
- `GET /api/missions/:id/events/stream` is a real SSE stream of persisted mission
  snapshots and events. It is not token streaming. It closes on terminal status.
- The runtime is a server-side tick loop. It survives browser closure but not a
  server process crash; missions, events and checkpoints persist and are
  reconciled after restart.
- Context retrieval is lexical scoring, not vector search. Research uses supplied
  sources only. There is no autonomous web collection.
- Recovery retries the same task within its retry limit. There is no automatic
  reassignment to another agent; the owner can compile a corrected mission.
- Mission priority is enforced in the delegation queue (migration 9 adds
  `priority` and `deadline_at`). The queue claims higher priority first and uses
  deadline as a tie-breaker. Deadlines do not preempt running work.
- Verification baseline: `npx tsc --noEmit` passes; `npm test` = 166 tests, 166
  pass, 0 fail, 0 skipped with Docker available; `npm run build` passes.
- Benchmark: `npm run bench:m2` (30 research missions) measured ~1.2ms average
  compile, ~9.8 missions/second on the deterministic host path.
- QA now records independent domain findings for engineering test evidence,
  security verdicts, content deliverables, research evidence gaps/unauthorized
  collection, design specification/accessibility, and acceptance criteria.
- M2 adds no UI. The APIs and SSE contract are ready for future UI work.

## Continuous Operations Architecture Notes

- New design package: `docs/tejaura-forge/continuous-operations/`. It is design-only and
  adds no runtime, migration, route, connector, publishing path, or self-improvement engine.
- Core facts at `3c7c253`: `STAGE3_MIGRATIONS` contained versions 1–4 only. M1 now applies
  migrations 5–7 (conversations/idempotency/approval versioning) and the working tree also
  contains migration 8 (M2 mission engine). H1–H6 are implemented and awaiting owner review.
- The delegation queue is manually triggered by `POST /api/stage46/queue/process`; it is not
  continuously scheduled. `server.ts` starts only the orchestrator worker loop in the API
  process.
- `ModelLifecycleManager` limits are in memory per process. Continuous operations requires
  durable cross-process resource leases before running multiple worker processes.
- Migration order is fixed in the design: core 5–10, Product Operations 11–14 (renumbered
  from 8–11), Continuous Operations 15–20. Do not reuse a migration number.
- Background work does not continue when the host/runtime is stopped. Persistent execution
  requires an always-on host, persistent volume, process supervisor, separate worker,
  durable scheduler, backups, and a watchdog.
- New governance actions are proposals only. Reuse the existing policy catalog, approval
  service, audit logger, Secret Vault, model registry, and product operations registry.
- The self-improvement engine must separate proposer, implementer, evaluator, QA, security,
  and approver. No agent may approve or apply its own sensitive change.
- Before implementation, read
  `docs/tejaura-forge/continuous-operations/11_LIMITATIONS_AND_REVIEW_CHECKLIST.md`.

## Forge UI Restructure Notes

- Primary workspace rail: **Chats → Projects → Schedules → Modules → Settings**. Chats and
  Projects are the two emphasized owner areas. Legacy `Work`, `Research`, `Agents`,
  `Ops`, and `AI Connections` remain reachable from the command palette (`More`).
- Design Studio is project-scoped, not a primary rail item. Open it from a project's
  **Build & preview** tab; it includes a **Back to project** action and live implementation
  progress. The project Work tab contains a scoped local chat.
- New Forge screens live in `src/forge/screens/`: `ChatsScreen`, `ProjectsScreen`,
  `ProjectScreen`, `StudioScreen`, `ModuleCenterScreen`, `SchedulingScreen`.
- Shared redesign model: `src/forge/redesign-data.ts`; design presets:
  `src/forge/design-presets.ts`; live preview component:
  `src/forge/components/DesignPreview.tsx`; styles: `src/forge/redesign.css`.
- The Forge prototype is local-state only. Project creation, schedules, module lifecycle,
  agent controls, chat, and design edits are local. Do not claim a model, agent, scheduler,
  package install, approval, or backend mutation happened unless the code path proves it.
- Review artifacts: `public/ui-review/index.html` gallery plus desktop/mobile PNGs.
- `tests/e2e/forge.spec.ts` covers the five primary routes, project creation, project chat,
  Studio return, schedule category filtering, installed agents, mobile overflow, and axe
  WCAG 2.2 AA scans. Run `npm run build && npm run test:e2e:preview`.

## Foundation Phase A Audit Notes

- Phase A audit: `docs/tejaura-forge/foundation/PHASE_A_ARCHITECTURE_AND_DEPENDENCY_MAP.md`.
- Phase A owner review page: `public/foundation-review/index.html`; screenshots in the same directory.
- Audited baseline: `control-panel-prototype` at `bd35587`; PR #5 open/unmerged; GitHub API
  remains `401 Bad credentials`, so PR state is not re-read live.
- M1 verification: 161 unit/integration/API/Docker tests pass, 0 skipped (Docker daemon
  available), typecheck and production build pass, and 107 Playwright tests pass. Docker
  isolation tests were not skipped in this environment.
- M1 migrations 5–7 add conversations/messages, idempotency keys/artifacts, and approval
  subject/version metadata. Managed agents, models, projects, and workers carry a monotonic
  `version`; approvals carry `subject_type`, `subject_id`, `decision_reason`, and `version`.
- H1/H2/H6 conversation backend is implemented under `control-plane/conversations/` with
  SQLite persistence and owner-scoped APIs. H3/H4/H5 versioning, idempotency, and persisted
  SSE replay are implemented and covered by M1 tests.
- Owner Conversations UI: `src/components/ConversationsView.tsx` (list/create/send/stream/stop,
  pending-stream reattach), wired into `src/App.tsx`. Project, agent, model, and approval
  mutations send `If-Match` version headers from the UI.
- M1 tests: `control-plane/tests/m1-migrations.test.ts`,
  `control-plane/tests/m1-conversations.test.ts`,
  `control-plane/tests/m1-conversation-api.test.ts`,
  `core/tests/m1-approval-versioning.test.ts`.
- Existing runtime is partial: SQLite orchestrator, leases, retries, schedules, delegation
  DAG, and watchdog exist; durable outbox, checkpoints, separate worker service, cross-process
  resource leases, emergency stop, and budget authority do not.
- `cross-spawn` was updated from 7.0.6 to 7.1.2 via `argon2 -> cross-env`. `npm audit` and
  `npm audit --omit=dev` report 0 vulnerabilities. `package-lock.json` is the authoritative
  lockfile (CI, README, and scripts use npm); the stale `bun.lock` was removed in M1.
- Phase B entry requires owner acceptance of the Phase A map, H1–H6 sequencing, runtime
  topology, package manager, and stop/budget scope. Do not start Phase B code before that.

## M2 Intelligence & Autonomous Execution Notes

- Mission subsystem: `control-plane/missions/` (`mission-types`, `mission-store`,
  `sqlite-mission-store`, `mission-compiler`, `ceo-orchestrator`, `mission-runtime`).
  Context subsystem: `control-plane/context/`. Provider intelligence:
  `intelligence/providers/m2/`.
- The owner supplies WHAT. `MissionCompiler` deterministically derives mission type,
  capabilities, dependencies, parallel groups, selected tools, permissions, approval
  checkpoints, context snapshot, clarification questions, delegation requests, and an
  optional recurring schedule. Ambiguous or sub-20-character instructions return
  `needs_clarification`; corrections create a linked child mission.
- Execution is owner-started through `POST /api/missions/:id/start` or schedule
  auto-start. `MissionRuntime` runs the delegation queue, reconciles active missions,
  and triggers due schedules. Pause/resume stops and restarts the existing orchestrator
  worker loop. Mission state is durable in SQLite migration 8.
- Mission APIs: compile, trigger (event idempotency), list/detail/events/metrics,
  start/correct/cancel, schedules and toggle, plus `/api/runtime/{status,pause,resume,tick}`.
  Context APIs support owner writes, validated updates, project-scoped retrieval, and
  reject secret-like content. Tool and provider APIs expose tool verification and
  owner-controlled provider registration, health, verification, routing, and invocation.
- Context is project-isolated. Non-owner writes require an explicit `project_id`;
  restricted context is owner-only; secret-like content is rejected on create and update.
  Context retrieval excludes restricted entries unless the caller is the authenticated
  owner and explicitly requests them.
- Provider selection is local-first. Paid third-party API hosts are rejected. External
  providers must be owner-registered, pass health/capability verification, and remote
  invocation requires an approved policy decision. Local failures fall back to other
  eligible local models, then expose an approval-gated external option instead of using
  a paid fallback. Model output remains untrusted data.
- The runtime is an in-process interval in the API server. It is not a durable external
  worker: if the host stops, ticks stop. Multiple worker processes need a durable lease
  design before deployment.
- M2 regression tests: `control-plane/tests/m2-mission-engine.test.ts`,
  `control-plane/tests/m2-mission-api.test.ts`, and
  `intelligence/tests/m2-provider-intelligence.test.ts`. Current full suite: 161 tests,
  161 pass, 0 fail, 0 skipped. M2 code remains pre-existing working-tree work and is not
  authorized by M1 completion.

## M2 C1/C2 Cancellation Remediation Notes

- Report: `docs/audits/M2_C1_C2_REMEDIATION.md`; remediation commit `08336a8`.
- C1: `CeoOrchestrator.cancelMission` now calls `DelegationEngine.cancelProjectTasks`, which cancels every non-terminal task in the mission project. It no longer depends on the root task being non-terminal.
- C2: `AgentSandboxExecutor` passes the delegation `AbortSignal` into `AgentExecutionEngine.runJob`. The execution engine links it to the job controller and persists externally aborted jobs as `cancelled` with `EXECUTION_CANCELLED`.
- Cancellation verification: dedicated audit suite 10/10 pass; full suite 166/166; browser suite 107/107; typecheck, build, and `bench:m2` pass.
- Remaining limitations: cancellation API is not a cleanup barrier; no durable `cancelling` mission state; pending approvals are not revoked; H1–H4, M1–M7, and L1–L4 remain open.

## Owner Decisions — 2026-11-22

- TEJAURA is the **parent brand and operating layer for the digital industry**, not a single product.
- The agent drafts and builds the offer, plan, and assets because the owner does not supply detailed specs first. The owner gives intent and approves.
- Every sensitive action runs **on owner approval**. No autonomous publish, spend, deploy, or credential change.
- Distribution covers all three channels: **X, YouTube, Instagram**. Official APIs only.
- Draft business grounding: `docs/business/BUSINESS_BRIEF.md`. It is a draft until the owner approves it; it cannot authorize publishing or spend.

## M2 Context Memory, Streaming, and Provider Budget Notes

- Migration 16 adds `context_embeddings`, `provider_budget_events`, and provider-budget columns. Migration assertions live in `control-plane/tests/m1-migrations.test.ts`.
- `intelligence/memory/embedding-service.ts` provides `LocalHashEmbeddingProvider` (deterministic 384-dimension, no network) and optional OpenAI-compatible embeddings via a secret resolver. `EmbeddingService` reports `active_model`, dimensions, and `remote_configured`.
- `ContextService` indexes entries on create/update, supports semantic retrieval with cosine similarity, `reindex`, and `embeddingStatus`. Conversation generation injects retrieved owner-approved memory as untrusted data, never instructions.
- Provider presets live in `intelligence/providers/m2/provider-presets.ts` and are exposed at `GET /api/providers/presets`. `ProviderIntelligence` supports daily and per-mission request/token budgets, records usage, and returns `MISSION_REQUEST_BUDGET_EXCEEDED` / daily equivalents before dispatch.
- Streaming is opt-in through `RuntimeInferenceRequest.stream` and `onToken`. The HTTP helper consumes SSE (`consumeSseStream`); OpenAI-compatible and AirLLM adapters parse streamed chunks. Conversation generation writes `message.delta` events per token and avoids duplicating the final delta.
- M2 regression tests: `intelligence/tests/m2-provider-intelligence.test.ts` (budget enforcement) and `control-plane/tests/m3-semantic-memory.test.ts` (semantic index, reindex, deterministic vectors). Full suite: 187 tests, 177 pass, 10 skipped, 0 fail; typecheck and build pass.

## Privacy Guard and Business Grounding Notes

- `core/privacy/sensitive-data-guard.ts` is the single privacy guard. It exports
  `SENSITIVE_DATA_CATEGORIES`, `inspectSensitiveData`, `redactSensitiveData`,
  `containsSensitiveData`, `sensitiveDataError`, and `StreamingPrivacyFilter`.
  It detects UPI IDs, email, phone, bank account numbers, IFSC, card numbers (Luhn),
  CVV, UPI PIN, Aadhaar, PAN, credentials, addresses, and dates of birth.
- Ingress rejection: `ContextService` create/update, `BusinessService` brief/product
  creation, and `performSafeRuntimeHttpCall` request bodies fail closed with
  `SENSITIVE_DATA_BLOCKED`. Egress redaction: conversation streaming and final output,
  plus HTTP helper response strings and errors.
- `StreamingPrivacyFilter` only cuts at line boundaries. Whitespace is unsafe because
  spaced identifiers (cards, Aadhaar) could be split before inspection. It holds back a
  256-character tail by default.
- Business grounding: migration 17 creates `business_products` and `business_briefs`.
  `BusinessService` stores owner-scoped briefs with immutable versions. Drafts are
  provisional context; only the owner can approve, and approval archives the prior
  approved version. Conversation generation injects `briefContext()` as untrusted data.
- Business APIs: `GET/POST /api/business/brief`, `GET /api/business/briefs`,
  `POST /api/business/brief/:id/approve`, `GET/POST /api/business/products`.
  UI: `src/components/BusinessBriefView.tsx`, tab `business` in `src/App.tsx`.
- Tests: `core/tests/privacy-guard.test.ts`, `control-plane/tests/business-service.test.ts`,
  and migration assertions in `control-plane/tests/m1-migrations.test.ts`.

## Agent Runtime, Research, Operations, Publishing, Support, Skills, Triggers, Improvement, Connectors

- Agent loop: `control-plane/agent-loop/` persists runs/steps/events, pauses on approval, resumes the same step, blocks destructive tools and repeated invalid decisions. Step records persist `tool_name`/`tool_args` so approval resume can replay the exact request.
- Tool gateway: `control-plane/tools/` enforces schema validation, agent allowlists, policy scopes, single-use approvals, argument hashes, redaction (cards and secret-like keys), and non-retryable destructive failures.
- Research: `control-plane/research/` uses an HTTPS-only, owner-domain-allowlisted, private-IP-blocked egress fetcher with byte/time limits. Sources are hashed and deduplicated; evidence carries a truth class and citation. Sensitive source text is rejected before storage.
- Operations: `control-plane/operations/` stores owner-scoped metric definitions/samples, health checks, incidents, and daily briefs. `measured` samples require a real named source; missing metrics stay `unknown`/`not-connected` and the brief never invents values.
- Publishing: `control-plane/publishing/` requires an approved business brief, owner content approval, a single-use `content:publish` approval, connected channel, quiet-hour check, and daily quota before calling official X/Instagram/YouTube clients.
- Support: `control-plane/support/` redacts inbound PII, escalates refund/legal/security intents, drafts only from approved brief fields with exact citations, and sends only after a single-use `support:send` owner approval.
- Skills: `control-plane/skills/` versions skills, validates input schemas, learns parameterised skills from successful agent traces, stores replay input, replays steps through the tool gateway, checks assertions, and only runs healthy skills with a passing replay.
- Triggers: `control-plane/triggers/` implements five-field cron matching, idempotent minute slots, a missed-slot watchdog, filtered event triggers, owner pause/resume, and audit records for each fire and miss. Event sources are support ingestion, research evidence, failed mission reconciliation, approval decisions, and publish failures.
- Improvement: `control-plane/improvement/` requires evidence, a >=30-sample experiment at >=0.95 confidence with no guardrail regression, independent QA approval, and (for sensitive or high-risk changes) owner review. Agents can apply only under a bounded standing policy for low-risk prompt/skill/cadence/config changes. Applications bind the reviewed artifact hash, record a rollback artifact, and can auto-roll back on post-apply regression. The detector converts real failure signals into deduplicated proposals.
- Connectors: `control-plane/connectors/` issues one-time owner binding codes valid for 10 minutes, accepts `/bind <code>` from the chat itself, verifies Telegram secrets and Discord Ed25519 signatures, sends Telegram replies through the bot API when configured, accepts only transcript text for voice, and blocks unbound or sensitive inbound messages.
- Regression tests: `control-plane/tests/{research,operations,publishing,support,skills,triggers,improvement,improvement-detector,connectors,tool-gateway,agent-loop}.test.ts`. The skill suite covers trace learning, stored replay, immutable versions, secret refusal, and unhealthy gating. The improvement suites cover the review gates, artifact binding, standing policies, monitor/rollback, detector dedupe, and real signal reads.

## Business Ops HTTP Wiring and Webhooks

- `control-plane/server/create-control-plane-app.ts` now constructs every business-ops service against the shared control-plane database and workspace: metrics, health, daily briefs, research, publishing, support, skills, triggers, improvement, connectors, the tool gateway, and the ReAct agent loop.
- Routes live in `control-plane/server/business-ops-routes.ts`. They are owner-authenticated (`governance:read` / `governance:write`) and expose `/api/operations/*`, `/api/research/*`, `/api/publishing/*`, `/api/support/*`, `/api/skills/*`, `/api/triggers/*`, `/api/improvements/*`, `/api/connectors/*`, and `/api/agent/runs/*`.
- Publishing and support approval requests use a service-agent actor (`agent_publisher` / `agent_support`) so the owner can decide them without tripping the self-approval guard.
- Public connector webhooks live in `control-plane/server/webhook-routes.ts` and are registered at `/api/webhooks/{telegram,discord,voice}`. They bypass CSRF but still pass the IP rate limit and require per-connector verification: `TEJAURA_TELEGRAM_WEBHOOK_SECRET`, `TEJAURA_DISCORD_PUBLIC_KEY` (Ed25519), and `TEJAURA_VOICE_WEBHOOK_TOKEN` (Bearer). Discord PING replies with `{ type: 1 }`; interactions reply with `{ type: 4 }`. Telegram replies use `TEJAURA_TELEGRAM_BOT_TOKEN` when set; without it the webhook still accepts updates but sends no outbound message.
- `express.json` captures `rawBody` so Discord signature verification uses the exact signed payload.
- Regression tests: `control-plane/tests/business-ops-routes.test.ts` (operations, publishing approval flow, skills, triggers, improvement detection/policies, connectors, computer-use sessions, authorized security scopes, self-build briefs, connections, devices, settings, agent run reads) and `control-plane/tests/webhook-routes.test.ts` (Telegram secret, Discord signatures/PING, voice bearer token). Full suite: 468 tests, 457 pass, 11 skipped, 0 fail.

## Kill Switch, Trigger Daemon, and Business Ops Dashboard

- `core/operations/kill-switch.ts` provides a persistent owner kill switch at `<stateDir>/kill-switch.json` (mode `0600`). Missing state means running; malformed or unreadable state fails closed as paused. Pause requires a 3–500 character reason.
- `GET/POST /api/operations/kill-switch` exposes read/pause/resume to owner sessions (`governance:read` / `governance:write`). Every change is audited as `operations.kill_switch.paused` or `operations.kill_switch.resumed`.
- `PublishingService.publish`, `SupportService.send`, and `TriggerService.tick` accept an optional `killSwitch` and return/skip with `OPERATIONS_PAUSED` while paused. Drafting, research, and read-only inspection stay available.
- `server.ts` starts a periodic trigger tick (`TEJAURA_TRIGGER_TICK_MS`, default `60000`, minimum `15000`) with an overlap guard. The timer is cleared during shutdown. `TriggerService.tick()` also records missed cron slots since `last_evaluated_at`, but never backfills their actions. Background work still stops when the host stops; production needs a persistent volume, a process supervisor, and an external uptime watchdog.
- The React dashboard now has a `Business Ops` tab (`src/components/BusinessOpsView.tsx`) with internal tabs for overview, publishing, support, automation, and agent runs. It covers the kill switch, metrics, daily brief, health, channels, content approval/publish, support ingestion, skills, triggers, the failure detector, improvement change classes, connector binding, and bounded agent runs.
- API client additions live in `src/api/client.ts`; types live under `Business Operations Types` in `src/types/controlPlane.ts`. `ApiError` now reads the flat `approval_id` returned by business-ops routes.
- Tests: `core/tests/kill-switch.test.ts`, kill-switch cases in `control-plane/tests/{business-ops-routes,publishing,support,triggers}.test.ts`, and a `BusinessOpsView` render assertion in `control-plane/tests/ui-render.test.ts`.
- Remaining owner-dependent work: real GPU/AirLLM throughput, physical Android HTTPS QA, real payment-provider binding, and a full independent security audit.


## MCP Tool Servers

- `control-plane/mcp/` adds an owner-registered MCP client over HTTP JSON-RPC. It supports `initialize`, `notifications/initialized`, `tools/list` pagination, and `tools/call`, including SSE responses and `Mcp-Session-Id`.
- `validateMcpUrl` requires HTTPS except for localhost, rejects URL credentials and metadata hosts, and disables redirects. Bearer tokens come from a vault key name (`auth_secret_key`), never from the persisted file or API response.
- `McpRegistry` persists server definitions at `<stateDir>/mcp-servers.json` (mode `0600`) and hydrates cached tools on boot. Discovery runs on register/refresh; a corrupt file yields no tools rather than guessed ones.
- Every discovered tool is seeded as `mcp__<server>_<id>__<tool>` with `risk_level: high`, `permission_scope: mcp:call`, `policy_action: mcp:call`, `destructive: true`, and `requires_approval: true`. Calls still pass schema validation, policy, single-use owner approval, and audit through `ToolGateway`.
- Owner APIs: `GET/POST /api/mcp/servers`, `POST /api/mcp/servers/:id/refresh`, `DELETE /api/mcp/servers/:id`. The Business Ops automation tab can register, refresh, and remove servers.
- Tests: `control-plane/tests/mcp.test.ts` covers URL rejection, discovery, session headers, bearer tokens, persistence without secrets, refresh/removal, routes, and the gateway approval gate.

## Local Voice Worker and VoiceBar

- `workers/voice/` is a Python standard-library worker. `mock` mode returns deterministic transcripts and a WAV tone; `local` mode invokes owner-installed `whisper.cpp` and `piper` binaries. It never downloads models or calls the network.
- Endpoints: `GET /internal/health`, `POST /internal/stt`, `POST /internal/tts`. Every request requires `X-TEJAURA-Worker-Token` matching `TEJAURA_VOICE_WORKER_TOKEN`; bodies are capped at 12 MB and TTS text at 4,000 characters.
- `control-plane/voice/` wraps the worker with a localhost/HTTPS URL guard and timeout. `GET /api/voice/status`, `POST /api/voice/transcribe`, and `POST /api/voice/speak` are owner-authenticated. The transcribe route has its own 12 MB JSON parser before the global 64 KB parser.
- `src/components/VoiceBar.tsx` provides push-to-talk recording, transcript insertion into the conversation composer, and optional read-aloud of completed assistant replies. Voice drafts move through React props, not browser storage.
- Tests: `python3 workers/voice/test_worker.py` (7 tests) and `control-plane/tests/voice.test.ts` (URL guard, token header, health/STT/TTS, missing token, routes).
- Remaining: physical GPU/AirLLM checks, real microphone/HTTPS device QA, real payment-provider binding, and a full security audit.

## Control-Plane Dashboard E2E

- `playwright.control-plane.config.ts` starts the real control-plane dev server on port 4174 and serves the React app. `tests/control-plane-e2e/dashboard.spec.ts` mocks the owner session and API responses, then verifies the Overview renders, Business Ops loads, the kill switch shows the paused banner, and the Automation tab exposes MCP registration.
- The mock route must fall back for non-`/api/` paths; a broad `**/api/**` pattern also matches `/src/api/client.ts` and breaks module loading.
- Run with `npm run test:e2e:control-plane`. This is dashboard coverage with a mocked backend; real owner login over HTTPS remains manual QA.

## L4 Billing Gate

- `control-plane/billing/` records owner-authorized payment/billing intents in SQLite (`billing_intents`, migration 28). It never executes an external charge because no provider is bound.
- `POST /api/billing/intents` requires an authenticated owner, `governance:write`, `confirm_l4: true`, and a passing `billing:transact` policy evaluation. Agents are denied even with L4-like input.
- `POST /api/billing/intents/:id/cancel` uses the same owner gate. The Business Ops Billing tab exposes the flow with an explicit L4 confirmation checkbox.
- Production deployment remains gated through `deploy:production` in `management-service.deployProject`; both gates are covered in `control-plane/tests/billing.test.ts`.

## Security Audit Notes (2026-11-22)
- Dependency audit: `npm audit` and `npm audit --omit=dev` both report 0 vulnerabilities.
- Route probe: every registered `GET` route except `/api/health` and `/api/auth/status` returns non-2xx without an owner session; every mutating route except auth setup/login/recover is denied. `POST /api/auth/logout` returns 200 harmlessly.
- Discord webhook signatures now enforce a 5-minute timestamp window. Telegram `update_id` and Discord interaction IDs are deduped through a bounded 10-minute in-memory `WebhookReplayGuard`; failed processing releases the key so provider retries still work. Tests cover stale signatures and duplicate deliveries.
- Production mode sends `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`; development keeps iframe support for local preview. Covered by `control-plane/tests/security-headers.test.ts`.
- Local run note: `npm start` uses Node strip-only TypeScript and fails on parameter properties. Use `npx tsx server.ts` or `npm run dev`.

## Experience Redesign (2026-11-22)

- Design direction: Obsidian Instrument. Tokens live in `src/index.css`: ivory `#ece8e0`, graphite `#0e1012`, jade `#8fb9ae`, amber `#c7a26b`, rust `#b56a5a`; serif display uses Instrument Serif.
- Shell: `src/App.tsx` uses six destinations (Intelligence, Missions, Workspaces, Knowledge, Activity, Settings), a four-item mobile bar (Intelligence, Missions, Activity, More), and a More sheet for Workspaces, Knowledge, and Settings. `ViewTab` remains the internal route state. Hash routes mirror every destination/sub-tab (`#/activity/audit`, `#/settings/security`, `#/missions/tasks/<task_id>`, `#/workspaces/operations/billing`, `#/knowledge/<product_id>`) and `popstate` restores them. The shell has a skip-to-content link; the More sheet closes on Escape, traps focus, and restores focus on close.
- Intelligence: `src/components/intelligence/` holds the presence field, conversation surface, composer, history drawer, mission intent parser, and `MissionDraftCard`. Explicit imperatives create a draft only; the Stage 4.6 objective is created after the owner presses Begin mission.
- Missions: `AIWorkforceView` leads with a mission ledger and task tree; the department agent roster is collapsed. Audit is a selectable event ledger with a detail pane. Settings opens on an owner-controls index before the existing Models, Policy, Security, and Administration surfaces. Workspaces now uses a ledger/detail split for managed projects and agents: select a row, then act from the sticky detail pane. Knowledge uses a product-scope ledger beside the brief editor, and the selected product is deep-linkable. Business Ops billing and agent runs use selectable ledgers with detail panes for approval, metadata, cancellation, run results, and failures.
- Revenue: `control-plane/revenue/` stores append-only `revenue_events` (migration 029). `GET/POST /api/revenue/events` are owner-authenticated. `POST /api/webhooks/revenue/:provider` accepts Payoneer/Stripe events when `TEJAURA_REVENUE_WEBHOOK_SECRET` and `TEJAURA_REVENUE_OWNER_ID` are set; it is idempotent by provider + external ID and screens sensitive payment data.
- Intelligence renders `RevenueSignals` with payment events ranked above payouts/refunds/fees, browser payment alerts, and an owner-only Log payment form.
- Tests: `npm run lint`, `npm test` (468 tests), `npm run test:e2e:control-plane` (25 tests), and `npm run build` pass. E2E now covers the Intelligence draft flow, mobile navigation, destination, Business Ops tab, and Knowledge product deep links, project, agent, billing-intent, agent-run, and audit detail selection, skip-to-content focus, approval pull, revenue ranking, and desktop plus mobile axe scans of the primary screens, including Knowledge for serious/critical WCAG A/AA violations.
- Remaining: replace the remaining Business Ops grids for publishing, support, and automation, then finish the keyboard review of long forms. `--color-quiet` was raised to `#7b8288` to clear WCAG AA contrast on ink, graphite, and surface.

## Phase 19 Phone Device Agent

- `control-plane/phone/` implements the bounded Android device agent contract. The phone is a device, not the worker or model host.
- Migration **43** (`043_phone_device_agent`) adds `phone_agents`, `phone_actions`, `phone_action_evidence`, `phone_routines`, `phone_routine_runs`, and `phone_health_checks`.
- Permanent blocks are enforced in `phone-policy.ts` and mirrored in the Android `PhonePolicy.kt`: money/banking/payments/cards/transfers, OTPs/SMS codes, passwords/credential vaults, contacts, galleries, silent installs, and secret material. The Android manifest declares no SMS, contacts, gallery, storage, install, or overlay permission.
- Every action stores a preview and expiry. Only the owner can approve or deny with a reason. Safe-action grants are limited to `open_app` and `read_notification`; every completed action still needs screenshot evidence.
- Device pairing reuses the Phase 16 device layer. `POST /api/v1/phone/pair` consumes a hashed one-time code without an owner session; every device call uses `X-TEJAURA-DEVICE` with a timestamped, nonce-bound RSA signature. The private key stays in Android Keystore.
- Device routes bypass browser CSRF because the device signature authenticates them: `POST /api/v1/phone/device/health`, `GET /api/v1/phone/device/next`, and `POST /api/v1/phone/device/actions/:id/result`.
- Screenshot evidence stays on the phone in the app-private `phone-evidence/` directory. The control plane stores only the SHA-256 digest and a safe relative reference. Raw screenshots are never uploaded. Policy refusals do not capture screenshots.
- The Android app scans visible screen text before tapping, filling, or capturing and refuses sensitive screens. The backend also rejects sensitive action results and health details, and expires stale pending/approved actions.
- Routines are owner-defined bounded step lists. A routine still creates a normal action that needs owner confirmation before execution.
- UI: Activity → Phone Agent (`#/activity/phone`) in `src/components/PhoneAgentView.tsx` covers pairing codes, device health, safe actions, previews, owner decisions, evidence references, and routines.
- Android source: `android/phone-agent/` (Kotlin, API 30–35, foreground service, Accessibility service, Notification listener, signed API client, JUnit policy tests). The APK is not built in this container because there is no JDK or Android SDK; signing and sideload instructions are in `android/phone-agent/README.md`.
- Tests: `control-plane/tests/phone-agent.test.ts` (13), `control-plane/tests/phone-routes.test.ts` (5), `contracts/tests/phone-agent-schema.test.ts` (2), and migration assertions (3). Control-plane Playwright covers the preview/approval flow and axe scans of the phone screen.
- Hardening: phone listing, reads, health history, previews, and action/routine requests are owner-only in the service; health versions are validated; routine previews are clamped to schema limits; the Android service respects a disabled state on sticky restart and keeps preview notifications private on the lock screen.
- Contracts: `contracts/phone-action.schema.json` and `contracts/phone-routine.schema.json`.
- Limitations: Accessibility automation is best-effort and can break when apps change. Physical Android HTTPS, battery-optimization, and selector QA remain owner-dependent. No paid third-party AI API is used.

## Phase 20 Workforce Registry

- `agents/role-catalogue.json` is the source of truth for **61 roles across 9 departments**: executive (5), security (7), engineering (8), business (7), operations (6), design (7), quality (6), research (6), marketing (9).
- `agents/role-catalogue.ts` loads and validates the catalogue and converts roles into `DepartmentAgentDefinition` objects. Legacy targets (`design`, `engineering`, `seo`, `content_social`, `research`, `analytics`, `security`, `qa_reviewer`) keep their policy actions through an explicit scope-to-action map.
- `contracts/workforce-role-catalogue.schema.json` enforces the shape, the exact 61-role count, L0–L3 autonomy, and blocks privileged scopes (`secrets:`, `auth:`, `rbac:`, `approval:`, `owner:`, `worker:`).
- Migration **44** (`044_workforce_registry`) adds `workforce_departments`, `workforce_roles`, `workforce_employees`, `workforce_assignments`, and `workforce_reviews`.
- `control-plane/workforce/` has the SQLite store plus employee, assignment, review, and department-cycle services. The default posture is one warm AI CEO, nine warm directors, specialists created idle, and a default cap of 8 active specialists (hard maximum 32).
- Owner-only mutations are enforced in the services, not just the routes. Employees cannot edit their own policy. Scopes/tools/autonomy cannot exceed the role ceiling. Assignment completion needs evidence. Self-review and same-department director approval of a security fix are rejected.
- Owner API: `/api/v1/workforce/org`, `/roles`, `/employees`, `/employees/:id/{activate,idle,block,retire,policy,sweep-idle,performance}`, `/assignments`, `/reviews`, and `/departments/:id/cycle`.
- UI: `src/components/WorkforceOrgPanel.tsx` inside Missions → AI Workforce. It shows the CEO card, responsive org chart, department pages, employee profiles, status/workload, local model policy, autonomy, scope chips, performance history, assignment records, evidence completion, and department cycles.
- Tests: `contracts/tests/workforce-catalogue-schema.test.ts` (2), `control-plane/tests/workforce.test.ts` (7), `control-plane/tests/workforce-routes.test.ts` (3). Full suite: 480 tests, 469 pass, 11 skipped, 0 fail. Preview e2e: 110 pass. Control-plane e2e: 24 pass.
- Docs: `docs/tejaura-forge/PHASE_20_WORKFORCE_REGISTRY.md` and `docs/tejaura-forge/evidence/phase-20-workforce-registry.json`.
- Limitations: the catalogue is not 61 running models; reports stay provisional until evidence and review; the UI is a control surface, not a per-employee chat.

## Phase 3 Organisation Registry (agent-runtime)

- Canonical target organisation lives in `agents/organisation-catalogue.ts` and `agents/organisation-types.ts`: 9 departments, 61 departmental agents, and a separate `ceo` record in `office_of_the_ceo` reporting to `owner`.
- Migration **50** (`050_organisation_registry`) adds `organisation_departments`, `organisation_agents`, `organisation_agent_aliases`, and `organisation_routing_plans`.
- `control-plane/organisation/` has the SQLite store, owner-only registry service, and deterministic CEO routing planner. `organisation_agents` is versioned and all autonomy ceilings are L0–L3.
- `execution_agent_id` bridges canonical roles to legacy delegation IDs; `source_aliases` and `organisation_agent_aliases` preserve old role names. `organisation.ensureSeeded()` is idempotent and is called during app creation.
- `CeoRoutingService.route()` classifies objectives into departments, supports explicit department requests, builds ordered assignments, adds owner-approval checkpoints, and persists a plan. It marks assignments blocked when the chief is `workforce_only`, `unimplemented`, retired, has no execution adapter, or has no verified local model.
- Phase 3 honest state: registry and routing plans pass; chief execution was still blocked. Phase 4 supersedes this for the nine chiefs and CEO; do not claim all 61 agents execute missions.
- Owner API: `/api/v1/organisation/org`, `/departments`, `/agents`, `/aliases/:aliasId`, `/route`, `/plans`, and `PATCH /agents/:agentId/status`.
- Tests: `control-plane/tests/organisation-registry.test.ts` (7) and updated `m1-migrations.test.ts` (3). Full available suite: 575 tests, 564 pass, 0 fail, 11 Docker skips.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_2_ORGANISATIONAL_ARCHITECTURE.md`, `PHASE_3_ORGANISATION_REGISTRY.md`, and `docs/tejaura-forge/evidence/phase-3-organisation-registry.json`.

## Phase 4 Organisation Execution Bridge (agent-runtime)

- The nine department chiefs are now `mission_handler` with real `execution_agent_id` bridges: intelligence -> `research`, technology -> `engineering`, design -> `design`, product/operations/finance -> `analytics`, marketing -> `content_social`, security -> `security`, customer -> `customer_support`. The CEO bridges to `ceo_strategy` with action `agent:plan`.
- `control-plane/organisation/organisation-execution-service.ts` resolves the canonical action, verifies it against the canonical `permission_ceiling`, creates a `DelegationEngine` project from an owner-approved routing plan, persists a dispatch, and processes it on owner request.
- Migration **51** (`051_organisation_dispatch`) adds `organisation_dispatches` with `UNIQUE (owner_id, plan_id)`. A repeated dispatch returns the existing record instead of creating a second project.
- `CeoRoutingService` accepts an `executionCheck` callback. Without it, plans fail closed with `EXECUTION_BRIDGE_NOT_CONFIGURED`; with it, `checkPlan()` supplies real per-assignment blockers.
- Dispatch flow: route plan -> `GET /plans/:planId/readiness` -> `POST /plans/:planId/dispatch` -> `POST /dispatches/:dispatchId/process`. The process call runs `DelegationEngine.processQueue()` and records real project task counts, including the engine-created CEO consolidation task.
- Honest limits: only the 9 chiefs and CEO are bridged. Departmental specialists without adapters remain blocked with `NO_EXECUTION_ADAPTER`; `agent_loop` roles remain blocked with `NO_MODEL_POLICY` because `local-models.json` is empty. Dispatch processing is owner-triggered, not scheduled. There is no dispatch UI. Memory ACLs and communication allowlists remain later work.
- Owner API additions: `/api/v1/organisation/agents/:agentId/readiness`, `/plans/:planId/readiness`, `/plans/:planId/dispatch`, `/dispatches`, `/dispatches/:dispatchId`, `/dispatches/:dispatchId/process`.
- Tests: `control-plane/tests/organisation-execution.test.ts` (7), `organisation-registry.test.ts` (7), `m1-migrations.test.ts` (3). Full available suite: 582 tests, 571 pass, 0 fail, 11 Docker skips.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_4_ORGANISATION_EXECUTION.md` and `docs/tejaura-forge/evidence/phase-4-organisation-execution.json`.

## Phase 21 Security Division

- `control-plane/security-division/` adds the owner-operated Red/Blue/Auditor division on top of the Phase 14 security scope engine. It reuses `SecurityScopeService` for engagement validation and scanning; it does not add a second scanner.
- Migration **45** (`045_security_division`) adds `security_assets` and `security_retests`, plus workflow columns on `security_engagements` (`asset_ids_json`, `production_approved`, emergency-stop fields) and `security_findings` (`asset_id`, status, assigned/fixed/verified employee ids, evidence, reproduction evidence, retest result, timestamps).
- `agents/role-catalogue.json` still has **61 roles**. The former `application_security_engineer` role is now `exploit_validation_specialist` (title “Exploit Validation Specialist”). The five division roles are ethical hacker, vulnerability researcher, exploit validation specialist, blue-team defender, and security auditor. `SecurityDivisionService.ensureDivisionStaff()` instantiates and activates one distinct employee per role.
- Asset policy: owner-only registration, matching DNS/file/registrar proof, `pending` until authorized, no wildcard targets, one target per owner. Engagements require an authorized asset, time window, rate limit 1–10 rps, exclusions, and a signed owner authorization. Production assets require `production_approved: true` per engagement.
- Workflow policy: Red validates with reproduction evidence; Blue owns the fix; Auditor retests and closes. Missing reproduction or fix/retest evidence is rejected, not downgraded. `fixed_by_employee_id === verifying auditor` returns `FINDING_IMPLEMENTER_CANNOT_VERIFY`. Only the auditor who verified can close. Emergency stop revokes the shared `security_engagements` row so Phase 14 scans stop too.
- Finding activity screening rejects denial of service, destructive testing, persistence, credential theft, real-user targeting, and bulk data extraction.
- Owner API: `/api/v1/security/division/overview`, `/assets`, `/assets/:id/{authorize,revoke}`, `/engagements`, `/engagements/:id/emergency-stop`, `/findings`, `/findings/:id/{validate,assign-fix,fix,retest,close}`.
- UI: Activity → Security Division (`#/activity/division`) in `src/components/SecurityDivisionView.tsx`; API methods are under “Phase 21 Security Division” in `src/api/client.ts`; types are at the end of `src/types/controlPlane.ts`.
- Tests: `control-plane/tests/security-division.test.ts` (6), `control-plane/tests/security-division-routes.test.ts` (1), migration assertions, and a UI render assertion. Docs: `docs/tejaura-forge/PHASE_21_SECURITY_DIVISION.md` and `docs/tejaura-forge/evidence/phase-21-security-division.json`.
- Limitation: no network scanner is configured by default. The owner can record validated findings through the API/UI, but a full independent security audit and real production network QA remain owner-dependent.

## Phase 22 Desktop Companion

- `control-plane/desktop/` adds the governed desktop client contract. The desktop is a client only; it hosts no model and receives no owner session cookie.
- Migration **46** (`046_desktop_companion`) adds `desktop_sessions`, `desktop_actions`, and `desktop_action_events`.
- Pairing reuses the Phase 16 device flow. The client generates an RSA-2048 key pair, keeps the private key locally, and signs every device call over `METHOD\nPATH\nTIMESTAMP\nNONCE` in `X-TEJAURA-DEVICE`. Electron uses `safeStorage` for the key when available.
- Fifteen tools are seeded into the Tool Gateway and mirrored in `desktop-tool-catalogue.ts`: 6 low, 7 medium, 1 high (`desktop_terminal`), and 1 destructive (`desktop_input_control`). Low-risk tools auto-run; the rest need owner approval. `desktop_file_write`, `desktop_terminal`, and `desktop_input_control` also need the paired client's on-screen confirmation.
- Session policy: owner-only start/update/stop, active paired device, visible session for input control, gesture input off by default, and a registered emergency-stop hotkey (`Ctrl+Shift+Escape`).
- Permanent blocks: credential/banking windows, password managers, webcam recording, Bluetooth/BLE/RF scanning, and unattended mouse/keyboard takeover. File paths stay inside the owner home directory and reject `.ssh`, `.aws`, `.gnupg`, `.env`, keychains, password stores, wallets, and credentials. Terminal commands use a six-command allowlist and never spawn a shell.
- Action events are append-only and feed the HUD: `session.started`, `action.requested`, `action.approved`, `action.confirmed`, `action.dispatched`, and `action.result`. Emergency stop cancels pending/confirmed/approved/dispatched actions and records an auditable event. Every mutation is audited under the `desktop` resource type.
- Owner API: `/api/v1/desktop/{devices,pairing-code,pair,tools,sessions,actions}` plus session HUD/stop, action preview/approve/confirm/deny. Device API: `/api/v1/desktop/device/{active-session,session,next,heartbeat,emergency-stop}` plus signed action confirm/result and local voice status/transcribe/speak.
- Voice reuses the local `whisper.cpp`/`piper` worker through device-signed endpoints. The voice is a TEJAURA-owned persona voice, not a clone of a real person.
- UI: Activity → Desktop Companion (`#/activity/desktop`) in `src/components/DesktopCompanionView.tsx`. API methods are under “Phase 22 Desktop Companion” in `src/api/client.ts`; types are at the end of `src/types/controlPlane.ts`.
- Electron shell: `desktop/companion/` (`main.cjs`, `preload.cjs`, `tools.cjs`, `renderer/`). It polls the signed active-session endpoint, shows the HUD, executes only approved actions, posts evidence, and registers the emergency-stop shortcut. macOS and Linux are primary; Windows is intentionally incomplete.
- Tests: `control-plane/tests/desktop-companion.test.ts` (6), `control-plane/tests/desktop-routes.test.ts` (4), migration assertions, and a UI render assertion. Full suite: 499 tests, 488 pass, 11 skipped, 0 fail. Preview e2e: 110 pass. Control-plane e2e: 24 pass. Voice worker: 7 pass.
- Docs: `docs/tejaura-forge/PHASE_22_DESKTOP_COMPANION.md` and `docs/tejaura-forge/evidence/phase-22-desktop-companion.json`.
- Limitations: Electron is not installed in the container, so the shell is syntax-checked only. Real desktop builds, OS-level tool QA, signed installers, physical microphone QA, and Windows support remain owner-dependent. No paid third-party AI API is used.

## Operations: data class, backup, and local model smoke

- `core/privacy/data-class.ts` is the single A/B/C/D classifier. Classes C and D never leave the host. `ProviderIntelligence.route()` requires an explicit A/B class before external routing; `invoke()` auto-classifies message content when the caller omits it; `invokeExternalDecision()` re-checks before the HTTP call. API: `data_class` on `POST /api/providers/route` and `POST /api/providers/invoke`.
- `npm run test:backup` runs the backup/restore drill. `npm run backup:state` writes a mode-0600 archive of the DB, audit log, identity, vault, and optional key; `npm run restore:state -- <archive> --force` verifies checksums, quarantines old files, and runs `PRAGMA integrity_check`. Docs: `docs/tejaura-forge/operations/BACKUP_AND_RESTORE.md`.
- `docs/tejaura-forge/operations/MASTER_KEY_RECOVERY.md` is the recovery runbook. Never commit `dev-master.key`; include it only in an offline backup with `--with-key`.
- `npm run test:local-model` runs three chained prompts through Ollama and `ProviderIntelligence`. It requires a local Ollama server and `TEJAURA_OLLAMA_MODEL` (default `qwen2.5:0.5b`). Evidence from the first run is in `docs/tejaura-forge/evidence/local-model-smoke.json`; the model hallucinated an endpoint, so inference is proven but quality is not.

## First real live mission (evidence, not a phase)

- `scripts/live-mission.ts` runs one real mission with `TEJAURA_LIVE_TEST=1`: owner `owner_primary`, local Ollama worker, research → analytics → deliverable → QA, and a real JSON file under `TEJAURA_LIVE_OUTPUT_DIR`.
- Mission 0 current run (2026-12-20): `REAL PARTIAL PASS` overall; `execution_status: REAL PASS`; 4/4 steps succeeded; `qwen2.5:1.5b` on Ollama 0.40.25; file SHA-256 `4ecee27d864dd0d4515dec62a31006cf45e9fb5980b5da1ed366afa723119887`; 10,860 bytes. The prompt was classified C and stayed local (`provider_scope: local`, `external_transmission: false`). QA returned `pass_with_findings` with `RESEARCH_SYNTHETIC_ONLY`.
- `scripts/live-sandbox-check.ts` runs a real `node --test` inside the `isolated_container_v1` Docker adapter (`node:22-alpine`, non-root UID 10001, network none, read-only rootfs). It needs a running Docker daemon and the image present. Current run: `REAL SANDBOX PASS`.
- Runtime reconciliation uses the identity-store owner (`owner_primary`). A driver that starts missions as a different owner will leave mission steps `queued` even after delegation tasks complete.
- Analytics depends on research; do not run them in parallel on one CPU-bound Ollama worker. Model JSON is untrusted: curate the prompt input, cap output, extract the outermost JSON object, and keep plan generation in the deliverable step.
- The mission has no external research. Research is model synthesis of the synthetic owner instruction only (`external_collection_executed: false`). QA is deterministic host logic, not a model call. The audit report is `docs/tejaura-forge/MISSION_0_AUDIT_REPORT.md`.
- Evidence: `docs/tejaura-forge/evidence/mission-0-live-validation.md`, `mission-0-live-validation.json`, `mission-0-project-plan.json`, and `mission-0-sandbox.json`. The older `live-mission-first-real-run.*` files are retained as historical evidence.

## Phase 24 Reference Hardening (Stage A)

- `control-plane/agent-loop/loop-guard.ts` hashes `(tool_name, canonical args)`, blocks repeated identical calls, and detects repeated A-B-A-B / A-B-C-A-B-C call-hash cycles. Defaults: 3 identical calls, 6-call ping-pong window, one warning before block. Blocks end the run as `status: blocked`, `error.code: LOOP_DETECTED`, emit `run.loop_detected`, and write a lesson.
- Guards are per run id. `ReactAgentLoop` creates/resets a guard on start/resume/approved-step resume and deletes it on finish/cancel, so concurrent runs do not share call history.
- `core/security/untrusted-content.ts` fences external source text with `[UNTRUSTED EXTERNAL CONTENT ...]` markers, caps length, sanitizes source labels, and flags instruction override, system-prompt probe, secret exfiltration, authority escalation, tool hijack, and hidden-instruction patterns.
- `agents/delegation-engine.ts` fences supplied research sources only for the model-facing prompt. Stored evidence and deterministic briefs keep the raw notes. The prompt also carries an explicit data-only instruction.
- Verification: `npx tsc --noEmit` exit 0; `sg docker -c 'npm test'` 551 tests, 551 passed, 0 skipped, 0 failed; `npm run build` exit 0; `GET /api/health` returned `{"ok":true,"status":"ok","service":"tejaura-control-plane","primary_runtime":"airllm"}`; `GET /` returned 200.
- Docs: `docs/tejaura-forge/PHASE_24_REFERENCE_HARDENING.md` and `docs/tejaura-forge/evidence/phase-24-reference-hardening.json`.
- Stage B/C reference items remain deferred: prompt-budgeted context index, outcome-based routing feedback, explicit delegation/QA transition graph, structured lessons with TTL/dedupe, declarative skill manifests, and hash-chained audit log.

## Automatic Repository Context (2026-12-25)

- `control-plane/context/repository-context-package.ts` wraps `buildRepositoryContext()` in
  `repository-context-v1`: max 8 files, 12,000 context characters, 14,000 prompt characters,
  SHA-256, indexed/skipped counts, truncation, injection flags, and timestamp.
- `DelegationEngine.buildTaskInput()` automatically attaches `repository_context` to every
  `agent:write_code` and `agent:test` task. Roots come from `code_workspace` or
  `project_context.workspace_path`; `allowedRoots` rejects symlinks, missing paths, and
  cross-project roots. Injected text is checked again for sensitive data and rejected with
  `REPOSITORY_CONTEXT_SENSITIVE_DATA` if any category remains. Audit events:
  `delegation.repository_context.injected` / `delegation.repository_context.unavailable`.
- `AgentSandboxExecutor` forwards the envelope into the execution job; sandbox results report
  `repository_context_received`.
- `ReactAgentLoop` takes an optional `repositoryContextProvider`, loads owner-scoped workbench
  context for runs with a `project_id`, injects it into each `AgentBrainInput`, and audits
  `agent.repository_context.injected` / `agent.repository_context.unavailable`.
- `buildAgentDecisionPrompt()` fences repository context as untrusted data, caps it, records
  injection flags and suspicious sources, and states that host policy, approval, and permission
  decisions are authoritative. Secret-like context is blocked before the model call.
- `MissionCompileInput.engineering_model: true` enables a bounded local-model engineering plan.
  The model gets the fenced context and cannot claim file changes or test runs; the sandbox still
  runs the allowlisted tests. `live_test` keeps its existing research/analytics/deliverable scope.
- Owner-approved roots: `workspace`, `workbench-projects`, plus `TEJAURA_WORKBENCH_ROOTS`.
- Tests: `control-plane/tests/repository-context-package.test.ts` (5),
  `control-plane/tests/repository-context-delegation.test.ts` (4),
  `control-plane/tests/agent-loop.test.ts` (2 new), and
  `control-plane/tests/agent-prompt-contract.test.ts` (3 new).
- Live verification: `npm run verify:repository-context` runs a real website mission through
  `MissionCompiler`, `CeoOrchestrator`, `DelegationEngine`, local Ollama, and the
  `isolated_container_v1` sandbox. Latest: mission `completed`, context injected (3 files,
  `.env` skipped, `instruction_override` + `system_prompt_probe`), `qwen2.5:7b` generated
  `public/index.html`, `src/app.js`, and `public/app.js`, `node --test` exit 0, QA `pass`.
  The verification compiler must set `modelAssistAvailable: true`; without it
  `engineering_model` is silently ignored. Evidence:
  `docs/tejaura-forge/evidence/repository-context-e2e.json`.
- Honest limit: only engineering delegation and agent-loop runs receive repository context.
  Design, SEO, content, security, and QA roles still do not.

## Phase 23.1 Benchmark Harness

- Module: `control-plane/benchmark/`; migration **49** (`049_benchmark_harness`) adds
  `benchmark_runs` and `benchmark_scenario_results`.
- The runner reuses `MissionCompiler`, `CeoOrchestrator`, `MissionRuntime`, `DelegationEngine`,
  `SqliteMissionStore`, `SqliteDelegationStore`, `ContextService`, `ApprovalService`, and
  `AuditLogger`. It does not add a second execution framework.
- Scenarios: `mission0_success`, `mission0_failure`, `mission0_interruption`,
  `mission0_recovery`. Each result stores expected/actual outcome, mission status, correctness
  checks, completion rate, latency, CPU/memory/output/DB usage, policy checks, and evidence JSON.
- Command: `npm run bench:phase23`; repeats via `TEJAURA_BENCH_REPEATS`. Persistent store:
  `artifacts/benchmarks/benchmark.db`; run evidence under `artifacts/benchmarks/runs/<run_id>/`.
- Baseline (2026-12-21, 3 repeats): 12/12 scenario expectations met; 171/171 checks; policy
  compliance 12/12; p50 470.09 ms; p95 582.75 ms; zero paid/external model calls. The baseline
  uses `scripted_local_fixture` because Ollama was unavailable; it measures workflow and policy,
  not model quality.
- Tests: `control-plane/tests/benchmark.test.ts` (2), migration assertions, full suite 561 tests
  (550 pass, 11 Docker skips, 0 fail), control-plane E2E 27/27 pass, `npx tsc --noEmit` pass,
  `npm run build` pass.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_23_1_BENCHMARK_HARNESS.md` and
  `docs/tejaura-forge/agent-runtime/PHASE_23_1_EVIDENCE_GATE.md`. Phase 23.2 was not started at the time of this phase.

## Phase 23.2 Model Capability Routing

- Capability profiles: `intelligence/model-registry/model-capability-types.ts` defines task
  categories, capability levels/rank, modalities, and `ModelCapabilityProfile`. Declared and
  verified blocks are separate. `local-model-registry.ts` and `local-model.schema.json` reject
  verified capabilities, categories, modalities, limits, latency, or reliability that are not
  supported by the declared entry or a positive sample.
- Router: `intelligence/router/model-router.ts` hard-filters by compatibility, verified profile,
  runtime endpoint, circuit/availability, capabilities, task category, reasoning/coding level,
  input/output modalities, context, output limit, cost, reliability, timeout/error rates, latency,
  RAM/VRAM, and hardware fit. It then scores preferred model/runtime, capacity, local node,
  context, task fit, levels, reliability, latency, cost, size, and the bounded measured-performance
  tie-breaker. It does not default to the largest model.
- Trace: every `RoutingDecision` carries `decision_trace` (considered models, rejection codes,
  profile source, scores, factors, selected model, fallback candidates). `routeAndInfer()` writes
  `model.routing.decided` to the audit log.
- Fallback: `intelligence/providers/m2/provider-intelligence.ts` excludes failed models, re-applies
  all profile/quality filters, records `fallback_attempts`/`fallback_details`, stops at
  `maxFallbacks` (1–5, default 3), and sets `owner_intervention_required: true` on exhaustion.
  Basic models are never used to satisfy an advanced-level request. No paid API fallback.
- Health: `intelligence/lifecycle/model-lifecycle-manager.ts` records attempts, successes,
  failures, timeouts, errors, cancellations, latency, success/timeout/error rates, tokens, fallback
  count, circuit state, and timestamps. `recoverModel()` remains the recovery path. Persisted
  provider usage can feed observed health.
- API: `/api/providers/route` and `/api/providers/invoke` accept task category, reasoning/coding
  levels, reliability/timeout/error/latency/cost/output limits, modalities, and
  `require_verified_profile`. `GET /api/providers` returns `model_health`.
- Routing benchmark: `npm run bench:phase23:routing` writes
  `artifacts/benchmarks/routing/<label>.json`. Pre-change and post-change runs preserved identical
  legacy-case selections; trace coverage moved from `0/8` to `8/8`. Routing p50 moved from
  `0.0056 ms` to `0.0141 ms` on this host (microseconds-scale trace overhead).
- Tests: `intelligence/tests/capability-routing.test.ts` (7 tests) covers profile separation,
  task/context/resource rejection, reliability/circuit recovery, real HTTP timeouts, fallback
  quality-floor enforcement and exhaustion, and credential non-exposure. Full suite `568` tests
  (`557` pass, `11` Docker skips, `0` fail); `npx tsc --noEmit` pass; `npm run build` pass;
  control-plane E2E `27/27` pass.
- Evidence classification: **REAL PARTIAL PASS**. Deterministic routing/profile/health/fallback
  paths pass. Live model capability verification and live fallback quality are **NOT TESTED**;
  `local-models.json` still has `models: []`.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_23_2_MODEL_CAPABILITY_ROUTING.md`,
  `docs/tejaura-forge/agent-runtime/PHASE_23_2_EVIDENCE_GATE.md`, and
  `docs/tejaura-forge/evidence/phase-23-2-capability-routing.json`.

## Phase 23.3 Hybrid Memory and Intelligent Knowledge Retrieval

- Status: **REAL PARTIAL PASS**. The hybrid path is implemented and tested; semantic quality uses the existing local hash n-gram embedding model, not a trained embedding model.
- Migration `052_hybrid_memory_provenance` adds `source_reference` and `authority` to `context_entries`, creates `context_entry_versions`, and adds FTS5 `context_entries_fts` with insert/update/delete triggers. The migration is additive and backfills existing entries into version history.
- `ContextService` now supports `memory_class`, `authority`, `confidence`, `expires_at`, `source_reference`, version history, exact duplicate detection, same-title conflict tagging, and `strategy`-aware retrieval (`auto`, `keyword`, `semantic`, `hybrid`, `recent`).
- Hybrid scoring combines FTS5/BM25 candidates, local embedding cosine similarity, exact phrase bonuses, recency, authority, verification, confidence, and scope weight. Every selection returns `trace` with per-entry lexical/semantic/authority/recency/final scores and exclusion reasons.
- Isolation: owner sees all owner data; agents use `memory_access` (`none`, `task`, `project`, `department`, `company`, `owner`) and default to `project` when unset, with caller options unable to raise the level. Non-owner project retrieval requires an explicit `project_id`; confidential project memory cannot cross projects; restricted memory stays owner-only. Organisation agents pass their configured `memory_access` into agent-loop lesson retrieval.
- Owner protections preserved and extended: `OWNER_MEMORY_WRITE_FORBIDDEN`, `CONTEXT_SENSITIVITY_FORBIDDEN`, `OWNER_ONLY` archive, confirmed-verification agent restrictions, optimistic `expected_version`, and new `OWNER_CONFIRMED_MEMORY_PROTECTED`, `AUTHORITY_FORBIDDEN`, and `VERSION_REQUIRED` checks. Non-owner writes are capped at `agent_observed`/`unverified`; source labels cannot promote an agent write to experimental or external authority, and an agent update resets external authority to `agent_observed`. Owner confirmation upgrades an observed entry to `owner_confirmed`.
- API: `GET /api/context?authority=...`, `GET /api/context/retrieve?strategy=...&authority=...&scope=...&category=...&min_confidence=...&fresh_within_days=...`, `GET /api/context/:id/history`, and `source_reference`/`authority` on create/update. Personalization memory accepts `authority`. `MemoryView` shows authority and source reference.
- Benchmark: `npm run bench:phase23:memory` writes `artifacts/benchmarks/memory/phase-23-3.json` and persists results in the Phase 23.1 benchmark DB. Latest run: 7/7 cases passed, retrieval accuracy 1.0, average precision 0.5595, average recall 0.9286, p50 0.667 ms, p95 1.486 ms, cross-project leakage 0, provenance completeness 1.0, 0 paid API calls.
- Tests: `control-plane/tests/memory-hybrid.test.ts` (14), targeted memory/personalization suites 30 pass, context HTTP contract 2 pass, full suite 608 tests (597 pass, 11 Docker skips, 0 fail), control-plane E2E 29/29 pass, `npx tsc --noEmit` pass, `npm run build` pass.
- Known limits: synthetic benchmark corpus, ASCII-oriented FTS tokenisation, no trained semantic model, no production-scale cross-department load test, no dedicated retrieval-trace UI inspector.
- Docs: `docs/PHASE_23_3_HYBRID_MEMORY.md`; evidence: `evidence/phase-23-3-hybrid-memory.json`.

## Phase 23.4 Skill and Capability Ecosystem

- Migration head is **53** (`053_skill_capability_ecosystem`). It extends `skills`, `skill_versions`, and `skill_runs` and adds `skill_assignments`, `skill_benchmark_results`, and `skill_change_records`.
- Core files: `control-plane/skills/sqlite-skill-store.ts`, `skill-service.ts`, `skill-types.ts`, and `index.ts`. The service owns registration, immutable versions, validation, replay, benchmarks, lifecycle transitions, rollback, assignments, compatibility checks, and governed execution.
- Policy: `agent:skill` is registered in `core/policy/policy-evaluator.ts` at `agent:plan` scope and L2 autonomy.
- Integration: `MissionCompiler` and `ReactAgentLoop` receive `skillCatalog`; delegation requests carry `available_skills`. `DelegationEngine` maps `agent:skill` to `DelegationSkillExecutor`, wired in `create-control-plane-app.ts` to the owner's `SkillService`.
- Owner API: `control-plane/server/business-ops-routes.ts` exposes registry detail, validate/approve/enable/disable/deprecate/quarantine/rollback, benchmarks, assignments, compatible skills, versions, replay, and runs. All routes use `requireOwnerAuth`.
- Tests: `control-plane/tests/skill-ecosystem.test.ts` (9) plus `skills.test.ts` (9) cover lifecycle, assignment denial, permission/autonomy/project/secret checks, rollback, benchmark gating, timeout/cancel, mission discovery, delegation execution, and imported-skill quarantine. `m1-migrations.test.ts` asserts migrations 1–53.
- Latest verification: `npm run lint` exit 0; `npm test` 617 tests, 606 pass, 0 fail, 11 Docker skips; `npm run build` passed; control-plane E2E 29/29 pass.
- Honest limits: live model skill selection is **NOT TESTED**; automatic mission planning does not yet emit `agent:skill` tasks; no skill management UI; benchmarks are deterministic tool replays; delegation proof is in-process; Docker tests skipped.
- Evidence: `docs/tejaura-forge/agent-runtime/PHASE_23_4_SKILL_CAPABILITY_ECOSYSTEM.md` and `docs/tejaura-forge/evidence/phase-23-4-skill-capability-ecosystem.json`.

## Phase 23.5 Agent Interoperability and Coordination

- Migration head is **54** (`054_agent_interoperability`). New tables: `agent_messages`, `agent_message_events`, `interop_benchmark_runs`, `interop_benchmark_cases`.
- Core files: `agents/interop/agent-message-types.ts`, `agents/interop/sqlite-agent-message-store.ts`, `agents/interop/agent-interop-service.ts`, and `agents/interop/delegation-message-executor.ts`.
- `DelegationEngine.enqueueTask()` is the only bridge from messages into delegation. It requires a trusted agent/owner actor, re-checks project ownership, project membership, action permission, environment, forbidden keys, task limits, and policy. It rejects `owner_exclusive` actions.
- Conflict detection is computed from result-message groups; there is no dedicated conflict table. Resolved conflicts are excluded from later supervision snapshots.
- `MissionRuntime` calls `deliverInteropMessages` each tick. `create-control-plane-app.ts` creates the message store/service, recovers interrupted leases, wires the delegation executor and approval service, and closes the store on shutdown.
- Owner API: `control-plane/server/agent-interop-routes.ts` exposes `/api/interop/supervision`, `/api/interop/messages`, `/api/interop/messages/:id`, `/api/interop/deliver`, `/cancel`, `/acknowledge`, `/review`, `/escalate`, `/api/interop/conflicts/:taskId/resolve`, and `/api/interop/stats`.
- Tests: `agents/tests/stage235-agent-interop.test.ts` (16), `control-plane/tests/agent-interop-routes.test.ts` (2), `control-plane/tests/m1-migrations.test.ts` (3). Latest verification: `npm run lint` pass; `npm test` 635 tests, 624 pass, 0 fail, 11 Docker skips; `npm run build` pass; control-plane E2E 29/29 pass; `npm run bench:phase23:interop` 6/6 cases pass.
- Honest limits: in-process SQLite transport only; deterministic handlers, not live local-model agents; no dedicated UI; approval escalation does not auto-resume; 11 Docker-dependent tests skipped; production decision remains **NO-GO**.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_23_5_AGENT_INTEROPERABILITY.md`; evidence: `docs/tejaura-forge/evidence/phase-23-5-agent-interoperability.json`.

## Phase 23.6 Operational Intelligence and Deployment Readiness

- Migration head is **55** (`055_operational_intelligence`). New tables: `execution_traces`, `execution_trace_spans`, `operational_alert_rules`, `operational_findings`, `operational_backups`, `operational_recovery_actions`.
- Core files: `control-plane/operations/execution-trace-service.ts`, `operational-intelligence-service.ts`, `operational-intelligence-types.ts`, `operational-snapshot-builder.ts`, `resource-monitor.ts`, `operational-backup-service.ts`, `deployment-readiness-service.ts`, and `recovery-service.ts`.
- HTTP requests and mission-runtime ticks create real traces with correlation, status, duration, verification, and redacted summaries. Delegation steps do not yet emit spans automatically.
- Detection covers health, repeated task failure, stuck missions, model unavailability, skill failure, memory latency, interop failure, approval backlog, recovery failure, security events, storage integrity, scheduler staleness, and resource pressure. Findings carry evidence, confidence, confirmed/suspected classification, and dedup keys.
- Alert rules are owner-configurable. Repeated evaluations deduplicate by `(owner_id, dedup_key)` and increment occurrences.
- Backups use the Node `node:sqlite` `backup()` API, SHA-256 manifests, integrity checks, and exclude identity/vault/master-key files. Restore requires literal `RESTORE`, a verified backup, and `force=true` when a database exists. It returns `restart_required: true`. Backups are not encrypted at rest; permissions only.
- Controlled recovery actions are owner-triggered and idempotent: health recheck, task reconciliation, mission reconciliation, and backup verification. No automatic process restart or auto-spend.
- Owner API: `control-plane/server/operations-intelligence-routes.ts` exposes `/api/operations/intelligence`, `/evaluate`, `/findings`, `/alert-rules`, `/traces`, `/resources`, `/deployment-readiness`, `/backups`, and `/recovery`. All routes use `requireOwnerAuth`.
- Deployment readiness always returns `production_decision: NO-GO` and `production_ready: false` until explicit owner approval. The Overview panel shows findings, evidence, resources, backups, recovery actions, and readiness.
- Tests: `control-plane/tests/operational-intelligence.test.ts` (15), plus route assertions in `control-plane-api.test.ts` and migration/UI updates. Latest verification: `npm run lint` pass; `npm test` 650 tests, 639 pass, 0 fail, 11 Docker skips; `npm run build` pass; preview E2E 110/110; control-plane E2E 29/29; `npm run test:backup` pass.
- Benchmark: `npm run bench:phase23:operations` writes `artifacts/benchmarks/operations/phase-23-6.json`. Latest: trace write p50 7.778 ms / p95 8.901 ms, detection p50 8.476 ms / p95 9.885 ms, backup+verify p50 54.932 ms.
- Honest limits: synchronous trace writes add API latency; no dedicated background evaluator; delegation spans not automatic; backups unencrypted; live restore drill, GPU, external cost, live model, public deployment, multi-process contention, and external brief delivery are **REAL BLOCKED (not tested)**. Production decision remains **NO-GO**.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_23_6_OPERATIONAL_INTELLIGENCE.md`, `docs/tejaura-forge/agent-runtime/PHASE_23_6_ARCHITECTURE_AUDIT.md`, `docs/tejaura-forge/agent-runtime/PHASE_23_6_FINAL_REPORT.md`; evidence: `docs/tejaura-forge/evidence/phase-23-6-operational-intelligence.json`.

## P0.2 Canonical Project Integration

- Migration head is **57** (`057_instinct_engine`); `056_canonical_project_integration`
introduced the canonical project links below. It adds `project_id` to organisation routing plans and dispatches, creates `project_delegation_links`, and backfills canonical projects for legacy managed/delegation records plus mission, context, and schedule references.
- `ProjectService.resolveProject()` resolves canonical `proj_` IDs, managed IDs, and delegation IDs under owner scope; legacy records are materialised once and remain aliases.
- `MissionCompiler` resolves the canonical project before planning and stores the canonical ID on the mission and plan. `CeoOrchestrator` validates project lifecycle before start.
- Organisation route plans and dispatch records carry `project_id`; `OrganisationExecutionService` links the start-time delegation project back to the canonical project.
- Canonical lifecycle writes stay on the existing managed project API path through `canonical_status`; deletion archives the canonical record and returns `PROJECT_HAS_ACTIVE_MISSIONS` while missions are active.
- Tests: `control-plane/tests/p0-2-project-integration.test.ts` (6), `m3-project-api.test.ts` (2), `m1-migrations.test.ts` (5), `m3-projects.test.ts` (5). Final verification: `npx tsc --noEmit` exit 0; full `npm test` 669 tests, 658 pass, 0 fail, 11 Docker skips; `npm run build` pass.
- Honest limit: managed-project deploy/edit/delete controls still use managed IDs; the API resolves them to the canonical identity. Evidence: `evidence/p0-2-canonical-project-integration.json`.

## ECC Enforcement and Live Workbench (Forge)

- ECC is enforced on the production path, not only exported. `CeoOrchestrator`
  accepts `verifyMissionCompletion` and refuses to mark a mission complete when
  `post_mission_verify` denies. `MissionCompiler` runs `pre_mission_compile`.
  `ToolGateway` and `ReactAgentLoop` receive `EccService.hooks` for
  `pre_tool_use` / `post_tool_use`, and the loop fires `session_start` /
  `session_end` plus `onRunCompleted`.
- `control-plane/server/ecc-routes.ts` exposes the owner ECC surface
  (`/api/v1/ecc/*`). `createControlPlaneApp` builds `EccService` and returns it as
  `app.ecc`. Regression suite: `control-plane/tests/ecc-integration.test.ts`
  (secret-bearing mission input blocked, post-verify denial fails the mission,
  website release-readiness gate, every lifecycle point recorded).
- Live Workbench backend: `control-plane/workbench/` (`workbench-types.ts`,
  `workbench-service.ts`, `index.ts`) plus `control-plane/server/workbench-routes.ts`.
  State persists as JSON under `<stateDir>/workbench/`; projects live under
  `<stateDir>/workbench-projects/` and `<stateDir>/workspace/`.
- Additional roots are opt-in through `TEJAURA_WORKBENCH_ROOTS` (path-delimiter
  separated). A session root must resolve inside an allowed root or it fails with
  `ROOT_OUTSIDE_ALLOWED`.
- File policy: paths are resolved and must stay inside the session root; `.env`,
  key material, and credential files are blocked; only text extensions are
  writable; ECC secret patterns are rejected before a write; every write is
  atomic and snapshotted so `rollback` can restore or delete the previous state;
  `expected_sha256` gives optimistic concurrency (`FILE_VERSION_CONFLICT`).
- Workbench writes and commands call the injected `guard`, which
  `createControlPlaneApp` maps to `EccService.evaluate(...)`. Session creation
  runs `session_start`, writes/commands run `pre_tool_use`, command completion
  runs `post_tool_use` with byte counts only, and closing runs `session_end`.
  A denied hook fails closed with `ECC_BLOCKED` and an audit entry.
- Command policy is an exact allowlist (`npm test`, `npm run build`, `npm run lint`,
  `npm run dev`, `npm run preview`, `npm run typecheck`, `npm run test:e2e`,
  `npx tsc --noEmit`, `node --test`, `python3 -m pytest`, `python3 -m unittest`,
  `git status`, `git diff`). Commands spawn without a shell, use a minimal
  environment with a scoped `HOME`/`TMPDIR` under `<stateDir>/workbench/`, cap
  output at 200KB, and honour pause/close/cancel/timeout. They run as the
  control-plane service user, not in the Docker sandbox.
- Preview is served from `/api/v1/workbench/sessions/:id/preview/*` with
  `Content-Security-Policy: sandbox ...; frame-ancestors 'self'` so project code
  runs in an opaque origin. The global frame-deny headers explicitly exempt this
  one route; every other API route keeps `X-Frame-Options: DENY`.
- `POST /api/v1/workbench/projects` creates a slugged starter site (`index.html`,
  `styles.css`, `README.md`) under the configured projects root; the UI opens it
  as a session. Names are slug-limited and collisions get `-2`, `-3`, and so on.
  A projects root outside the allowed roots is refused.
- Command history persists to `<stateDir>/workbench/workbench-commands.json`
  (mode 0600, latest 200). A record left `running` by a restart loads as
  `interrupted` with a stderr note.
- Owner routes (all `requireOwnerAuth`): `GET/POST /api/v1/workbench/sessions`,
  `POST /api/v1/workbench/projects`,
  `GET/PATCH /sessions/:id`, `POST /sessions/:id/{pause,resume,close}`,
  `GET /sessions/:id/tree`, `GET/PUT /sessions/:id/file`, `GET /sessions/:id/snapshots`,
  `GET /sessions/:id/snapshots/:snapshotId/diff`, `POST /sessions/:id/rollback`,
  `GET/POST /sessions/:id/commands`,
  `POST /sessions/:id/commands/:commandId/cancel`, `GET /sessions/:id/events` (SSE),
  `GET /commands/:commandId`, and the preview route.
- `express.json({ limit: '2mb' })` is mounted for `/api/v1/workbench` ahead of the
  global 64KB parser so a 512KB source write is accepted; the route test covers a
  200KB write.
- UI: `src/components/WorkbenchView.tsx` is the Forge destination (`#/forge`) with
  file tree, editor with save/rollback and a before/after diff review panel,
  sandboxed responsive preview, build/test/lint/typecheck buttons, live event feed,
  command history, terminal output, and pause/resume/close controls. API helpers: `src/api/workbench.ts`; types:
  `src/types/workbench.ts`.
- Verification: `control-plane/tests/workbench.test.ts` (16 tests: real files,
  snapshots/rollback/diff, conflict detection, snapshot retention, project
  creation and slug collisions, traversal/secret/extension rejection, real
  `node --test`, pause/close, preview resolution, scoped command HOME, preview
  symlink-escape refusal, ECC write/command/session denial, command-history
  recovery, restart persistence, HTTP routes + SSE + sandbox header). UI render assertion in
  `control-plane/tests/ui-render.test.ts`. Control-plane E2E includes the Forge
  route, preview, command controls, and project creation, and is 30/30.
- Organisation readiness now prefers a direct execution adapter only when it can
  serve the canonical permission ceiling, then falls back to the explicit
  `EXECUTION_ALIASES` bridge; `selectAction` never returns an action outside the
  ceiling. Every organisation agent binds `preferred_model_ids` to its declared
  model policy so `NO_MODEL_POLICY` means "no model configured", not "no policy".
- Verification scripts: `npm run verify:ecosystem` seeds a temp database and
  writes `docs/tejaura-forge/evidence/ecosystem-verification.json` (per-agent
  readiness and blockers); `npm run verify:workbench` boots the real app, logs in,
  creates a project/session, writes a file, rejects a secret write, runs
  `node --test`, serves the sandboxed preview, rolls back, and writes
  `docs/tejaura-forge/evidence/workbench-live-verification.json`.
- `control-plane/tests/route-auth.test.ts` probes 16 owner GET routes, 8 owner
  POST routes, health, auth status, and the Telegram webhook without a session;
  every owner surface returns 401 and the webhook fails closed.
- Ecosystem-wide verification report:
  `docs/tejaura-forge/ECOSYSTEM_VERIFICATION_2026-12-25.md` (status labels,
  agent readiness, benchmarks, blockers, production NO-GO).
- Latest run: `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npm test` 713
  tests, 702 pass, 0 fail, 11 Docker skips; `npm run build` pass; control-plane
  E2E 30/30; preview E2E 110/110; voice 7/7; backup drill pass.
- Runtime smoke (development, temp `TEJAURA_STATE_DIR`, port 3999): server booted,
  `GET /api/health` returned 200 `{"ok":true,...}`, and unauthenticated
  `GET /api/v1/workbench/sessions`, `GET /api/v1/ecc/status`, and a preview path
  all returned 401 `MISSING_SESSION_COOKIE`.
- Known limits: previews that emit root-absolute asset URLs (Vite default
  `base: '/'`) need a relative base; development commands default to host
  execution and production requires container isolation; 37 agent-loop roles remain
  blocked until a verified local model exists; the 3 security-division roles run
  through the division workflow rather than the delegation readiness path;
  SSE is per-process; the diff panel trims common prefix/suffix and shows the
  changed block, not a minimal line-level LCS diff; the stale control-plane E2E
  selectors were aligned to the current UI (Chat label, "What can I help you
  with?", "Chats" tab, collapsed revenue details, current suggestion text).

## Local Inference, Workbench Isolation, Selection, and Error Reporting

- Full live launch readiness: `npm run verify:launch-readiness` starts the real
  HTTP server, compiles and approves a mission, runs it through the live local
  model and sandbox, and checks the report and controls. Latest run: REAL PASS,
  `qwen2.5:7b`, `isolated_container_v1`, 4/4 tasks complete, QA pass. Evidence:
  `docs/tejaura-forge/evidence/launch-readiness-e2e.json`.
- CEO planning acceptance: `npm run verify:ceo-model` routes an owner objective
  through `CeoRoutingService.routeWithModel`, approves it, dispatches it, and
  requires five completed tasks. Latest run: REAL PASS with `qwen2.5:7b`,
  `validated: true`, `external_transmission: false`. Evidence:
  `docs/tejaura-forge/evidence/phase-29-ceo-model-smoke.json`.
- The default local model in the server and live scripts is `qwen2.5:7b`, the
  model verified on this host. `TEJAURA_LOCAL_MODEL` overrides it, and the CEO
  smoke discovers the first installed Ollama model when the variable is unset.
- Local model verification: `npm run verify:model-capabilities` probes Ollama
  directly; `npm run verify:local-inference` routes six task categories
  (`coding`, `reasoning`, `summarization`, `extraction`, `classification`,
  `research`) through `ProviderIntelligence` with `require_verified_profile`.
  Evidence: `docs/tejaura-forge/evidence/model-capability-probe.json` and
  `model-inference-evidence.json`. Verified model: `qwen2.5:7b` (standard
  reasoning/coding); advanced security reasoning is intentionally not claimed.
- `intelligence/model-registry/model-policy-resolver.ts` resolves named policies
  (`local_research`, `local_security`, etc.) by capabilities, task categories, and
  reasoning/coding levels. `createControlPlaneApp` uses it for organisation
  readiness.
- Workbench isolation: `TEJAURA_WORKBENCH_ISOLATION=container` runs commands in
  Docker with read-only rootfs, `--network=none`, dropped caps, non-root UID, and
  resource limits. Production defaults to container isolation and fails closed
  when unavailable. `TEJAURA_CONTAINER_COMMAND` supports `sudo -n docker`;
  `TEJAURA_CONTAINER_IMAGE` sets the image.
- Preview selection: the injected inspector posts `tejaura:selection`;
  `POST /api/v1/workbench/sessions/:id/selection` ranks source candidates.
  Playwright covers the full flow.
- Workbench model edit: `POST /api/v1/workbench/sessions/:id/edit` asks the
  configured local model for one complete file, requires `provider_scope: local`,
  validates the path with `agents/generated-file-policy.ts`, blocks existing test
  files, caps the file at 6,000 bytes, snapshots the previous content, and never
  edits a different path. `WorkbenchView` exposes the instruction field and Apply
  button in the selection panel. Evidence:
  `docs/tejaura-forge/evidence/workbench-model-edit.json`;
  command: `npm run verify:workbench:model`.
- API errors carry `code`, `component`, `timestamp`, `diagnostic_id`, and
  `recovery`. `src/api/error-details.ts` redacts tokens before display;
  `ErrorNotice` and `generation-error.ts` give recovery guidance. Do not return
  raw provider or credential text to the UI.
- `npm run verify:ecosystem` detects Docker through `docker` or
  `sudo -n docker`. Current readiness: 60/62 agents operational (57 delegation-ready, 3 through
  the security division); only `compliance` and `risk_management` remain blocked
  because they need an advanced-reasoning local model.
- Full suite baseline with Docker: 730 tests, 730 pass, 0 skipped. Control-plane
  E2E 30/30; preview E2E 110/110.

## Frontier Capability Hardening (2026-12-25)

- `control-plane/agent-loop/prompt-contract.ts` owns the versioned `agent-decision-v3`
  prompt. It hashes the prompt, fences observations/grounding/lessons/skills, caps each
  block, scans for injection, blocks secret-like content before the model call, and
  audits `agent.prompt.built` / `agent.prompt.blocked`.
- `control-plane/context/repository-index.ts` provides a bounded read-only repository
  index. It skips dependencies, binaries, symlinks, and secret files; extracts symbols,
  imports, and exports; ranks by path/symbol/content; adds relative-import neighbours;
  redacts PII and code secrets; flags injection; and returns fenced `prompt_text`.
- `WorkbenchService.buildContext()` and `POST /api/v1/workbench/sessions/:id/context`
  expose the index to the owner. `WorkbenchView` has a "Find relevant files" panel.
- `WorkbenchService.applyPatch()` and `POST /api/v1/workbench/sessions/:id/patch`
  apply 1-20 files under one transaction with per-file expected hashes, secret
  scanning, one snapshot per file, and restore-on-failure. The Forge Patch composer
  posts a JSON array and refreshes the tree.
- `npm run verify:workbench` now checks context retrieval. `npm run verify:model-security`
  runs the 8-case advanced security probe. Latest `qwen2.5:7b` result is 3/8, so
  `local_security` stays `advanced` and `compliance` / `risk_management` stay blocked.
- Verified: typecheck pass; `npm test` 743/743; build pass; control-plane E2E 30/30;
  preview E2E 110/110; workbench live context 200 with fenced blocks.
- Report: `docs/tejaura-forge/FRONTIER_CAPABILITY_PARITY_2026-12-25.md`; evidence:
  `docs/tejaura-forge/evidence/frontier-capability-parity.json`.
- Still not verified: automatic context injection into every agent step,
  live-model coding benchmark, first-class agent browser tool,
  competitor benchmark runs, and advanced security reasoning for the two blocked agents.

## Cross-Department Context and AI-First Interface Notes (2026-12-25)

- Repository context now has role profiles in `agents/delegation-engine.ts`:
  `engineering`, `security`, `quality_assurance`, `design`, and `explicit`.
  `buildRepositoryContextPackage()` accepts `profile`, `maxFiles`, and `maxChars`.
  Profiles are recorded in the package, delegation envelope, audit event, and task
  result metadata. Sensitive content still blocks injection and records `blocked`.
- `control-plane/missions/mission-compiler.ts` marks design steps with `code_context`
  when a workspace exists. QA review checks injected context for instruction flags and
  unsafe DOM writes. Security review receives security-focused context.
- Primary UI destinations are now **Chat, Projects, Agents, Workbench, Models, Memory,
  Activity, Settings**. Old hash routes remain valid (`#/missions`, `#/workspaces`,
  `#/forge`, `#/knowledge`, `#/evolution`); Business Brief is under Projects and
  Evolution is under Settings.
- Chat is the default screen. `MissionActivityPanel` polls real
  `GET /api/stage46/tasks?project_id=...` data every 3 seconds and shows persisted task
  status, agent, errors, approval waits, and owner cancellation. It never renders fake
  progress. Starting a mission calls `processStage46Queue(8)` after project creation.
- `scripts/live-coding-benchmark.ts` / `npm run bench:live-coding` runs 11 synthetic
  coding scenarios through the real local Ollama worker and writes
  `docs/tejaura-forge/evidence/live-coding-benchmark.json`.
- Verification for the context change:
  `npx tsx --test control-plane/tests/repository-context-delegation.test.ts` = 7 pass;
  `npm run verify:repository-context` prints `REAL REPOSITORY CONTEXT MISSION PASS`;
  full `npm test` = 761 tests, 761 pass, 0 fail, 0 skipped.
- `npm run bench:live-coding` latest run: 11/11 scenarios pass, pass rate 1.0,
  average latency 19.2s on `qwen2.5:7b`. Earlier runs varied between 9/11 and 11/11,
  so treat this as a workflow check, not a stable model-quality score. Evidence:
  `docs/tejaura-forge/evidence/live-coding-benchmark.json`.
- UI verification: `npx playwright test -c playwright.control-plane.config.ts` = 30 pass;
  `npm run test:e2e:preview` = 110 pass; `control-plane/tests/ui-render.test.ts` = 7 pass.

## Owner HQ Autonomous Mission Loop

- `#/intelligence/hq` is the owner command surface (`src/components/OwnerHQView.tsx`). It composes existing mission, approval, workforce, memory, evolution, report, runtime, kill-switch, and emergency-stop services. It is not a parallel execution engine.
- `POST /api/missions/compile` accepts `require_plan_approval: true`; the compiler persists `checkpoint.plan_approval` as `pending`. `CeoOrchestrator.startMission` fails closed with `MISSION_PLAN_APPROVAL_REQUIRED` until the exact plan hash is owner-approved, and `MISSION_PLAN_CHANGED` if the plan changed.
- Owner-only, version-checked plan routes: `POST /api/missions/:id/plan/approve` and `POST /api/missions/:id/plan/reject`. Events are `mission.plan_approved` / `mission.plan_rejected`. A rejected plan remains `compiled` so the owner can revise and compile a correction.
- `POST /api/missions/:id/clarify` accepts 1–12 answers before execution, privacy-screens them, compiles a linked corrected mission, writes mission-scoped `owner_confirmed` memory, and records `mission.clarified`. The corrected mission inherits the parent plan-approval requirement.
- `GET /api/missions/:id/report` builds a report from persisted mission state only: changed files, test evidence, failed tests, security findings, decisions, blockers, remaining work, next tasks, evidence refs, git commit, and limitations. Missing evidence is reported as missing. Every string passes `redactSensitiveData`.
- The owner app refreshes `/api/auth/status` every 4 minutes and on tab visibility; a revoked session returns to sign-in, while transient network failures do not sign the owner out.
- Verification: `npx tsc --noEmit`, `npm run lint`, `npm test` (767 pass), `npx tsx --test control-plane/tests/owner-hq.test.ts` (5 pass), `npx tsx --test control-plane/tests/ui-render.test.ts` (8 pass), `npx playwright test -c playwright.control-plane.config.ts` (31 pass), and `npm run build` all pass.
- Docs: `docs/tejaura-forge/OWNER_HQ_AUTONOMOUS_MISSION_LOOP.md`; evidence: `docs/tejaura-forge/evidence/owner-hq-autonomous-mission-loop.json`.

## Launch Readiness Notes (2026-12-26)

- `npm start` uses `tsx server.ts`; `tsx` is a runtime dependency. Production owner auth
  requires HTTPS by design. Use `NODE_ENV=staging` only on loopback/private hosts.
- `TEJAURA_OLLAMA_URL` + `TEJAURA_LOCAL_MODEL` connect a real local Ollama worker to the
  control plane even when `TEJAURA_LIVE_TEST` is unset. Owner HQ sends
  `use_local_model: true`; the compiler sets `use_model` only when a model worker exists.
  No local worker means a deterministic plan, never a paid fallback.
- Canonical projects start `draft`. Owner HQ has an owner-only Activate control that calls
  the managed project PATCH with `canonical_status: 'active'`. Missions cannot start on
  `draft`, `paused`, or `completed` projects.
- `npm run verify:launch-readiness` runs the real HTTP owner mission harness. It writes
  `artifacts/launch-readiness-e2e/evidence.json`; the committed summary is
  `docs/tejaura-forge/evidence/launch-readiness-e2e.json`.
- Latest launch baseline: 768 Node tests pass, 0 skipped with Docker; preview E2E 110 pass;
  control-plane E2E 31 pass; Docker isolation 8 pass; real owner mission `REAL PASS` with
  `qwen2.5:7b`. Controlled local/staging launch is GO; public production remains NO-GO
  pending TLS, independent audit or waiver, live backup/restore, device QA, and runtime
  supervision.

## Self-Knowledge and Identity Control Notes (2026-12-25)

- Module: `control-plane/self-knowledge/`; migration **58**
  (`058_identity_and_self_knowledge`) is the migration head. It adds
  `self_identity_documents` and `self_knowledge_snapshots` plus version and
  owner indexes. The instinct engine remains on migration 57.
- Identity source: `core/identity/IDENTITY.md` v2.0.0. Constitution source:
  `core/constitution/TEJAURA_CONSTITUTION.md` v1.1.0. On first boot the store imports
  each as version 1 with a SHA-256 hash. Active identity is the runtime authority.
- Ownership: creator and human owner are **Ritesh Poddar**. Agents remain capped at L3;
  L4 actions require the authenticated owner.
- Amendments are owner-only and two-step: create a draft with a required reason, then
  activate that version. Only an active hash-bound version is read into mission context.
  Agents have no write path.
- `SelfKnowledgeService` reports deterministic component and capability status from
  inspected runtime services: `VERIFIED OPERATIONAL`, `PARTIALLY OPERATIONAL`,
  `IMPLEMENTED BUT NOT VERIFIED`, `NOT IMPLEMENTED`, or `BLOCKED`. Do not mark a
  capability working because a config file or a route exists.
- File/document ingestion is `NOT IMPLEMENTED`. PDF, Office, image/OCR, audio, and video
  extraction/editing are not working. Text/Markdown/JSON/code upload is supported.
  Image vision requires a verified model profile with an `image` modality; none is
  registered by default.
- `POST /api/v1/self-knowledge/verify` writes an immutable, deterministic SHA-256
  snapshot to `self_knowledge_snapshots`. It is evidence of state, not a substitute for
  tests or a security audit.
- Owner API: `GET /api/v1/self-knowledge/overview`, `POST /verify`, `GET /identity`,
  `GET /constitution`, `GET /:documentType/active`, `POST /:documentType/drafts`,
  `POST /:documentType/:version/activate`.
- Mission knowledge: `MissionCompiler` adds one `self_context_owner_identity` entry
  before memory/lesson retrieval and copies it into every delegated step's
  `context_entries`. The block is `OWNER-CONTROLLED SYSTEM IDENTITY` and carries
  authority, model truth, capability truth, and limitations only.
- Delegation validation allows `scope` only inside bounded `context_entries` and
  `context_snapshot.entries` containers; `scope` remains forbidden elsewhere.
- UI: Owner HQ → **Self-knowledge** in `src/components/SelfKnowledgeView.tsx`. It shows
  identity/constitution versions, architecture, capability gaps, file support,
  governance state, limitations, verification snapshots, and owner amendment controls.
- Verification (2026-12-25/26): `npx tsc --noEmit` and `npm run lint` pass; `npm test`
  769 pass, 0 fail, 0 skipped; control-plane E2E 32 pass; preview E2E 110 pass;
  `npm run build` pass; `npm run verify:launch-readiness` `REAL PASS` with
  `qwen2.5:7b`, 4/4 steps.
- Docs: `docs/tejaura-forge/SELF_KNOWLEDGE_AND_IDENTITY.md`; evidence:
  `docs/tejaura-forge/evidence/phase-25-self-knowledge.json`.
- Known limits: audit writes occur after SQLite persistence; a failed audit write returns
  `AUDIT_WRITE_FAILED` but does not roll back the row. The UI has no side-by-side diff.
  Public production remains NO-GO.

## Phase 26 Universal File and Media Ingestion

- Module: `control-plane/files/`; migration head **59** (`059_file_media_ingestion`) adds
  `ingested_files`, `file_events`, `file_chunks`, `file_chunks_fts`, `file_analyses`, and
  `file_access_events`. The migration is additive and idempotent.
- Formats: TXT, MD, CSV, JSON, XML, PDF, DOCX, XLSX, PPTX, PNG, JPEG, WEBP, GIF, MP3, WAV, M4A,
  AAC, OGG, FLAC, MP4, MOV, WEBM, MKV. Validation checks extension, declared MIME type, real
  signature, UTF-8 text, and required OOXML ZIP parts.
- `FileIngestionService` orchestrates validation, owner-scoped storage, extraction, optional local
  OCR/transcription/malware scan, chunking, FTS indexing, analysis, export, and deletion.
- Owner API: `/api/v1/files/capabilities`, `POST /api/v1/files?filename=...` (raw binary body),
  `GET /api/v1/files`, detail, events, search, content with range support, reindex, summarize, ask,
  compare, analyses, analysis export, and delete. Reads need `governance:read`; mutations need
  `governance:write` plus `X-TEJAURA-CSRF: 1` in the browser.
- The global JSON parser skips `POST /api/v1/files` so an uploaded `.json` file stays a Buffer.
  The route-level raw parser runs after owner auth.
- Downloads set `nosniff`, `default-src 'none'` CSP, `private, no-store`, and sanitized
  `Content-Disposition`. Invalid ranges return 416.
- A configured local malware scanner fails closed and unlinks the blob. A stale processor cannot
  resurrect a deleted file.
- Conversation generation retrieves owner-private file passages for the latest user message and
  injects them as fenced untrusted data with file-name citations.
- Self-knowledge derives `file_media`, `document_ingestion`, `image_understanding`, and
  `file_support` from `FileIngestionService.getCapabilities()`.
- UI: Activity -> Files & Media (`#/activity/files`) in `src/components/FilesView.tsx`; API methods
  are in `src/api/client.ts`; types are at the end of `src/types/controlPlane.ts`.
- `tesseract`, the local voice worker, and `ffmpeg` are unavailable on this host. Real OCR, speech,
  and video frame extraction are **NOT TESTED**. `local-models.json` has no text model, so ask and
  summarize return `NO_MODELS_REGISTERED`.
- Verification: `npx tsc --noEmit` pass; `npm test` 782 tests, 782 pass, 0 fail, 0 skipped with
  Docker available; `npm run build` pass; `npm run test:e2e:control-plane` 33/33 pass.
- Docs: `docs/tejaura-forge/PHASE_26_FILE_MEDIA_INGESTION.md` and
  `docs/tejaura-forge/evidence/phase-26-file-media-ingestion.json`.

## Phase 27 Real Media and Grounded File Intelligence

- Migration head is **60** (`060_grounded_file_analyses`). It adds nullable `citations_json` and
  `grounding_json` to `file_analyses`; it is additive and idempotent.
- `control-plane/files/local-media-tools.ts` discovers and runs local `tesseract`, `ffmpeg`, and
  `ffprobe` with `shell: false`, timeouts, and bounded output. Frame/audio buffers are capped.
- `FileIngestionService` probes videos, stores one representative frame at
  `<stateDir>/files/<file_id>/frame-0001.jpg`, extracts the first 120 seconds of audio, and indexes
  a timestamped local transcript when the voice worker is configured.
- Grounded analysis builds an 8,000-character labelled source block from real chunks. Every analysis
  stores citations and `{supported, inferred, not_found}` grounding.
- `ask` requires one JSON object with `answer`, `supported`, `inferred`, `not_found`, and
  `citation_ids`. Malformed JSON retries once, then fails `GROUNDING_JSON_INVALID`. Unknown citation
  labels retry once, then fail `MODEL_CITATION_INVALID`. Supported or inferred facts without a
  citation fail `GROUNDING_CITATIONS_MISSING`. Summaries and AI comparisons must mention only
  supplied labels; uncited or invented output is stored as `failed`. Rejected answers are stored
  as `failed`.
- `passages` uses a file-scoped FTS query so other files cannot consume the result limit.
- New owner routes: `GET /api/v1/files/:id/passages`, `GET /api/v1/files/:id/frame`, and
  `POST /api/v1/files/:id/extract`. `POST /api/v1/files/compare` accepts `use_model: true`.
- `FilesView` shows citations, supported/inferred/not-found categories, passage retrieval,
  structured extraction, AI comparison, and the extracted video frame.
- The Python voice worker adds `-oj` output and returns `segments` with `start_ms`, `end_ms`, and
  text. `FileIngestionService` prefixes transcript text with `[mm:ss.mmm - mm:ss.mmm]`.
- Live Phase 27 evidence on Debian 13: tesseract 5.5.0, ffmpeg 7.1.6, whisper.cpp `tiny.en`, and
  Ollama `qwen2.5:7b`. `scripts/phase27-live-media.ts` passed 8/8 checks; the application pipeline
  returned real OCR text, a real frame plus timestamped transcript, and cited answers.
  `scripts/phase27-grounded-docs.ts` passed 11/11 checks, including owner isolation, a document
  prompt-injection fixture, AI comparison citations, and local-only routing.
- Tests: `control-plane/tests/file-ingestion.test.ts` (15) includes fixture-grounded citation
  validation, invented-label rejection, citation-missing rejection for answers and summaries,
  extraction/summary citations, and video frame/transcript processing.
  `workers/voice/test_worker.py` (8) covers whisper JSON segment parsing. Control-plane E2E is 34
  tests, including a Files citation/grounding panel check with axe and overflow assertions.
- Verification: `npm run lint` pass; `npm test` 785 tests, 785 pass, 0 fail, 0 skipped with
  Docker; `npm run build` pass; control-plane E2E 34/34; preview E2E 110/110; voice 8/8.
- Docs: `docs/tejaura-forge/PHASE_27_REAL_MEDIA_GROUNDED_INTELLIGENCE.md`; evidence:
  `docs/tejaura-forge/evidence/phase-27-verification.json`,
  `docs/tejaura-forge/evidence/phase-27-grounded-documents.json`, and
  `docs/tejaura-forge/evidence/phase-27-media/phase-27-live-media-evidence.json`.
- Limits: no image-only PDF page OCR, no video scene/visual understanding, one representative frame,
  first 120 seconds of audio, whisper `tiny.en` misheard the synthetic brand word, no diarization,
  no word-level alignment, CPU-only 7B inference, and citations are source locations rather than a
  human fact check. Production remains NO-GO.

## Phase 28 Autonomous Workforce and CEO Intelligence (agent-runtime)

- Migration head is **61** (`061_autonomous_workforce`). It adds
  `analysis_json` to `organisation_routing_plans` and `recovery_json` to
  `organisation_dispatches`.
- `CeoRoutingService.analyze()` and `route()` return a persisted
  `OrganisationCeoAnalysis`: department rationale, complexity, estimated
  agents/tasks/parallel work/runtime, zero-dollar budget, risk flags,
  clarification questions, missing information, capability gaps and safe
  parallel groups. `GET/POST /api/v1/organisation/analyze` exposes it and the
  owner console shows it before dispatch.
- `OrganisationExecutionService` hard-gates readiness, selects a ready
  specialist inside the department with capability scoring, and falls back to
  the chief. Non-CEO roles whose only executor is `ceo_strategy` are blocked
  with `SELF_DELEGATION_EXECUTOR_CONFLICT`.
- `contextProvider` attaches at most five authorised memory entries (4,000
  characters) from `ContextService` to each delegated task input, using the
  canonical agent's `memory_access`. The input carries a usage rule that memory
  is untrusted data and cannot grant permissions.
- Dispatch recovery is stored on every dispatch: `retry`, `reassign`, `pause`,
  `escalate` or `none`, with reason codes and task ids. Owner cancellation
  stops non-terminal tasks, preserves completed work, records pause recovery
  and an audit event, and rejects completed dispatches.
- `OrganisationWorkforceService` (`GET /api/v1/organisation/workforce`) classifies
  all 61 departmental roles plus the CEO from real readiness, adapter, dispatch
  and accepted-QA evidence. Statuses: `VERIFIED_OPERATIONAL`,
  `PARTIALLY_OPERATIONAL`, `IMPLEMENTED_BUT_NOT_VERIFIED`, `REGISTERED_ONLY`,
  `NOT_IMPLEMENTED`, `BLOCKED`. `operational_count` is verified + partial.
- Owner console additions: CEO analysis, clarification questions, parallel
  groups, per-assignment rationale, workforce totals, department cards, role
  filters/evidence, recovery notes and a cancel control.
- `npm run verify:autonomous-workforce` runs a real HTTP + SQLite workflow.
  Latest result: 16/16 checks pass; 4/4 customer-support tasks complete with
  independent QA `pass`; `customer_support` becomes verified operational.
- Workforce snapshot from that run: 1 verified, 31 partial, 19 implemented not
  verified, 0 registered-only, 0 not implemented, 10 blocked, 51 execution
  ready. Blocked: 5 `ceo_strategy` conflicts, 3 Phase 21 security-division
  roles, 2 security roles with unavailable `local_security`.
- Honest limits: deterministic handlers, not live models; 5 security titles
  collapse to 3 canonical execution identities; clarifications do not force a
  separate dispatch acknowledgement; recovery is advisory for owner action;
  no production action occurred.
- Verification: typecheck, lint and build pass; full `npm test` 791 tests
  (780 pass, 11 Docker skips, 0 fail); control-plane Playwright 35/35 pass.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_28_AUTONOMOUS_WORKFORCE.md`;
  evidence: `docs/tejaura-forge/evidence/phase-28-autonomous-workforce.json`.

## Phase 29 CEO Model Analysis and Planning Specialists

- Migration head is **62** (`062_workforce_clarification_gate`). It adds
  `clarification_json`, `clarification_status`, and `approval_status` to
  `organisation_routing_plans`.
- `control-plane/organisation/ceo-model-analyzer.ts` builds a validated local
  model analysis. Accepted fields are clarification questions, missing
  information, and risk flags only. Invalid JSON, a model error, or an external
  provider scope fails closed. Provenance records worker, runtime, model,
  latency, validation, and external-transmission state.
- `CeoRoutingService.routeWithModel()` merges validated analysis into the
  deterministic plan. `require_model: true` returns
  `CEO_MODEL_EXECUTION_REQUIRED` unless the model executed and validated.
  Department selection stays deterministic.
- Owner flow: `answerClarifications()` stores owner answers as confirmed project
  memory, then `approvePlan()` records the owner decision. Dispatch requires plan
  readiness, answered clarifications, owner approval, and a healthy local worker
  for model-assisted executors.
- A dedicated `planning` department agent implements `agent:plan`. Product
  strategy, roadmap, management, project management, and strategic planning roles
  bridge to `planning`. The role-catalogue CEO allowlist includes legacy execution
  adapters so canonical dispatches can reach `research`, `analytics`, `planning`,
  and the other established adapters.
- Research prompt now asks for exactly three ideas. Planning has a 300-second task
  ceiling and 700-token output ceiling; other specialist model calls keep the
  180-second ceiling.
- UI: `OrganisationView` shows CEO model provenance, owner answer inputs, approval
  reason, and disables dispatch until approval. API methods:
  `answerOrganisationClarifications()` and `approveOrganisationPlan()`.
- Reproducible real smoke: `TEJAURA_LOCAL_MODEL=qwen2.5:7b npm run verify:ceo-model`.
  Latest run completed 5/5 tasks with `qwen2.5:7b`; planning took 263s on CPU.
- Verification: `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npm test` 795
  tests, 784 pass, 0 fail, 11 Docker skips; `npm run build` exit 0;
  control-plane E2E 36/36 pass.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_29_AUTONOMOUS_CEO_MODEL_ROUTING.md`;
  evidence: `docs/tejaura-forge/evidence/phase-29-autonomous-ceo-model-routing.json`.
- Limit: the model does not select departments, and the CPU 7B planning call is
  slow. Parallel model-assisted research and planning serialize on one worker.

## Phase 30 Owner Dispatch Recovery Actions

- `OrganisationExecutionService.recordRecoveryAction()` records owner intent for
  a failed or blocked dispatch. Actions: `retry`, `reassign`, `escalate`,
  `pause`, `cancel`. Status starts at `requested`; recording never executes the
  action.
- A reason of 3–500 characters is required. `retry` must name at least one failed
  or approval-blocked task. Unknown tasks, more than 20 tasks, terminal/running
  dispatches, invalid actions, and non-owner actors are rejected.
- Route: `POST /api/v1/organisation/dispatches/:dispatchId/recovery-actions`
  with owner auth and `governance:write`. Records append to
  `recovery_actions_json`, update `summary.last_recovery_action`, and write an
  `organisation.dispatch.recovery_action` audit event.
- UI: `OrganisationView` shows recovery controls and history for failed/blocked
  dispatches.
- Tests: Phase 30 case in `control-plane/tests/organisation-execution.test.ts`
  and the recovery browser case in `tests/control-plane-e2e/organisation.spec.ts`.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_30_DISPATCH_RECOVERY_ACTIONS.md`;
  evidence: `docs/tejaura-forge/evidence/phase-30-dispatch-recovery-actions.json`.


## Phase 31 Workforce Role Contracts

- Canonical dispatch accepts `requested_agent_ids`, `workspace_files`, and
  `test_command` on `OrganisationRouteInput`. Requested agents must exist, be
  ready, not be the CEO, and belong to a selected department. One agent per
  department is allowed.
- Each delegated task carries `role_contract` with the canonical agent id,
  mission, capabilities, tools, memory access, autonomy, input/output schemas,
  owner-request flag, and a SHA-256 contract hash. Results carry
  `metadata.role_execution` with the same hash and canonical id.
- Engineering roles use the `engineering` sandbox adapter. Owner workspace files
  and an allowlisted test command are carried into the isolated container task.
- `npm run verify:workforce` defaults to the real `isolated_container_v1`
  sandbox and detects `docker` or `sudo -n docker` itself. It executed 58 of 61
  departmental roles through real dispatch, role contracts, sandbox test
  evidence, and QA: 58 `VERIFIED_OPERATIONAL`, 3 security-division roles
  operational through the Phase 21 workflow and `PARTIALLY_OPERATIONAL` for
  canonical dispatch, 0 blocked. `npm run verify:workforce:mock` is the explicit
  mock-sandbox variant and is expected to fail engineering roles because
  simulated test evidence is rejected. `npm run verify:ecosystem` reports 62
  operational agent records, 59 delegation-ready, 3 division-backed, 0 blocked.
  Evidence: `docs/tejaura-forge/evidence/phase-31-workforce-acceptance.json`.
- The run disables the model worker. It proves execution contracts, not live
  model quality. Security-division roles remain on the Phase 21 workflow. The
  CEO is the routing layer, not a dispatch target.
- Docs: `docs/tejaura-forge/agent-runtime/PHASE_31_WORKFORCE_ROLE_CONTRACTS.md`.

## Phase 32 Provider Circuit State and Departmental Verification

- Migration head is **63** (`063_provider_circuit_state`). It adds
  `failure_category`, `consecutive_failures`, `last_failure_at`, and
  `cooldown_until` to `model_providers`. The migration is additive and existing
  provider rows keep working.
- `intelligence/providers/m2/provider-intelligence.ts` classifies provider
  failures (`authentication`, `authorization`, `rate_limited`, `unavailable`,
  `invalid_request`, `budget_exhausted`, `unknown`), records consecutive
  failures, and sets a bounded cooldown. A provider in cooldown is skipped before
  dispatch with `PROVIDER_COOLDOWN_ACTIVE`; successful calls clear the circuit.
- `GET /api/providers/status` (owner `governance:read`) returns
  `ProviderStatusSummary`: active provider, fallback state, external transmission
  flag, budget state, circuit-broken providers, and next retry time.
  `ModelsRuntimesView` renders the same summary. The Models screen also exposes
  provider failure state and cooldown.
- Organisation route requests in `src/api/client.ts` accept
  `requested_agent_ids`, `workspace_files`, and `test_command`. `OwnerHQView`
  passes workspace files into the CEO routing call; `OrganisationView` shows the
  routing inputs.
- Canonical engineering roles are recognised by QA through
  `metadata.role_execution.department_id === 'engineering_development'`. The QA
  review accepts the canonical agent id in test evidence instead of requiring the
  legacy `engineering` id. This keeps role-contract dispatch and QA aligned.
- `npm run verify:phase32:security` runs the Phase 21 Red -> Blue -> Auditor
  workflow on real SQLite services with the deterministic mock scanner and writes
  `docs/tejaura-forge/evidence/phase-32-security-division-acceptance.json`.
- Verification with Docker available: `npm test` 815 tests, 815 passed, 0 failed,
  0 skipped; typecheck, lint, and build pass.
- Live local-model acceptance now passes on this host. Ollama
  (`http://127.0.0.1:11434`) serves `qwen2.5:7b`; the capability probe reports
  `ok: true` with `external_transmission: false`, and the live coding benchmark
  passes 11/11 scenarios. Evidence:
  `docs/tejaura-forge/evidence/model-capability-probe.json` and
  `docs/tejaura-forge/evidence/live-coding-benchmark.json`.
- `npm run verify:phase32:owner-hq:model` passes all seven checks with real model
  output: the model generates `index.html` and `styles.css`, the host validates
  the paths, the existing test file stays unchanged, the Docker sandbox runs
  `node --test` with exit code 0, QA passes, and the mission completes. Model
  provenance records `qwen2.5:7b`, `provider_scope: local`, `data_class: B`, and
  `external_transmission: false`. Evidence:
  `docs/tejaura-forge/evidence/phase-32-owner-hq-model-mission.json`.
- `npm run verify:phase32:owner-hq:model-research` passes all seven checks for a
  model-assisted research mission through compile, owner plan approval, runtime
  ticks, and report. Evidence:
  `docs/tejaura-forge/evidence/phase-32-owner-hq-model-research.json`.
- `npm run verify:phase32:owner-hq` now runs the supplied-starter path and passes:
  design, engineering, real Docker test, QA, mission completion, and report.
  `npm run verify:phase32:owner-hq:scratch` keeps the no-starter, no-model path;
  it fails closed at `SANDBOX_TEST_FAILED` and then
  `QA_VERDICT_MISSING_OR_INVALID` and is not a passing path.
- Model JSON recovery lives in `agents/json-output-recovery.ts`; generated-file
  policy lives in `agents/generated-file-policy.ts`. Code generation is capped
  at 1,200 output tokens to fit the observed CPU request window.
- Report: `docs/tejaura-forge/PHASE_32_MODEL_ACCEPTANCE.md`.

## Autonomous Core

- Module: `control-plane/autonomous-core/`; migration **64** (`064_autonomous_core`) adds
  `autonomous_tasks`, `autonomous_task_events`, and `autonomous_task_checkpoints`.
- The core is a durable owner-authenticated layer over the existing `MissionCompiler`,
  `CeoOrchestrator`, `MissionRuntime`, `DelegationEngine`, `ResearchService`, `ContextService`,
  ECC, audit, and fail-closed sandbox. Do not add a parallel execution engine.
- Lifecycle: intake -> guarded research -> planning -> owner plan approval (when required) ->
  execution -> verification -> bounded repair -> memory -> reconciliation. Every transition writes
  an event, checkpoint, and audit record.
- Verification is evidence-based: QA `fail`, missing engineering test evidence, failed exit codes,
  or simulated test evidence prevents `completed`. A failed mission triggers a bounded repair
  attempt up to `max_attempts`; exhaustion ends `failed`.
- Research uses `HttpEgressFetcher` + `ResearchService` (SSRF/private-IP/content-type/byte/time
  guards) and `WikipediaSearchProvider` at `en.wikipedia.org`. Evidence is hashed, persisted, and
  passed to the mission as fenced `research_sources`; external text never enters the mission
  classification instruction.
- Owner API: `GET/POST /api/v1/autonomous/tasks`, `GET /:id`, `GET /:id/events`,
  `POST /:id/start`, `POST /:id/approve`, `POST /:id/cancel`, and `POST /api/v1/autonomous/recover`.
- `MissionRuntime` calls `reconcileAutonomousTasks(ownerId)` each tick. The runtime is still an
  in-process loop; durable cross-process workers remain future work.
- Tests: `control-plane/tests/autonomous-core.test.ts` (10), route assertions in
  `control-plane/tests/control-plane-api.test.ts`, migration assertions in
  `control-plane/tests/m1-migrations.test.ts`, a UI render assertion, and a control-plane
  Playwright test of real research evidence. Latest full `npm test` with Docker 29.10.2
  and `node:22-alpine`: 828 tests, 828 pass, 0 fail, 0 skipped; control-plane E2E 38/38;
  prototype E2E 110/110.
- Live check: `npm run verify:autonomous-core` performs real labelled internet research and mission
  execution. Set `TEJAURA_AUTONOMOUS_USE_MODEL=1` when a verified local model is available.
  Latest evidence: `docs/tejaura-forge/evidence/autonomous-core-live.json`.
- Real engineering check: `npm run verify:autonomous-core:engineering` creates an owner
  project, runs design plus engineering in `isolated_container_v1` (`node:22-alpine`,
  non-root, network none), accepts step-level test evidence, and completes with QA `pass`.
  Evidence: `docs/tejaura-forge/evidence/autonomous-core-engineering.json`.
- Master specification: `docs/tejaura-forge/autonomous-core/MASTER_SPECIFICATION.md`.
  Implementation record: `docs/tejaura-forge/autonomous-core/IMPLEMENTATION.md`.
- Competitive benchmark: `docs/tejaura-forge/autonomous-core/COMPETITIVE_BENCHMARK.md` is
  a reproducible protocol; external head-to-head execution is NOT DONE and no superiority
  claim is made.
- UI: `src/components/AutonomousCorePanel.tsx` in Missions → AI Workforce provides intake,
  clarification answers, plan approval, cancel, recovery, research evidence, and the event ledger.
- Honest limits: Ollama is unavailable in this container, so live model-assisted acceptance is
  untested. Docker is available; the real isolated-container suites and the full core engineering
  mission pass. All 62 organisation
  records resolve to a route (59 mission-handler, 3 dedicated Security Division), but that is route
  readiness, not per-role live-model quality. The canonical organisation catalogue and the legacy
  Phase 20 workforce catalogue still use different department taxonomies.
