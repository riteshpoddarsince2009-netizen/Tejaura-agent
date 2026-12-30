# TEJAURA Agent Runtime — Current State

Verified 2026-12-22 against the working tree, not against older design notes.

## Baseline commands

| Command                                | Result                                                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `npm run lint` (`tsc --noEmit`)        | pass                                                                                                                |
| `npm test`                             | 592 tests, 581 pass, 11 skipped, 0 fail (Docker-dependent tests skipped in this run)                                |
| `npm run build`                        | pass                                                                                                                |
| `npm run test:backup`                  | pass                                                                                                                |
| `npx tsx scripts/local-model-smoke.ts` | 3/3 local steps pass                                                                                                |
| `scripts/live-mission.ts`              | `REAL PARTIAL PASS`; `execution_status: REAL PASS`; 4/4 mission steps, real `qwen2.5:1.5b`; research synthetic-only |
| `scripts/live-sandbox-check.ts`        | `REAL SANDBOX PASS`; `isolated_container_v1`; run via `sg docker`                                                   |

Docker-dependent sandbox and executor tests are skipped in the latest Phase 6 run because the
daemon was unavailable. The earlier Mission 0 evidence records a run with Docker `29.10.0` and
`node:22-alpine` present.
Mission 0 evidence is in `docs/tejaura-forge/evidence/mission-0-*`.

## What exists

- Persistence: migrations **1–51**. Migration 33 adds skill replay evidence. Migration 34 adds trigger watchdog state (`last_evaluated_at`, `last_missed_at`, `missed_count`). Migration 35 adds improvement governance (`change_class`, reviews, standing policies, artifact hashes, and monitor checks). Migration 36 adds computer-use sessions and actions. Migration 37 adds authorized security engagements, scans, and findings. Migration 38 adds self-build briefs and jobs. Migration 39 adds the connection registry. Migration 40 adds devices and pairing codes. Migration 41 adds typed settings. Migration 42 adds domain packs, pack installs, operating modes, decisions, decision options, and decision outcomes. Migration 43 adds phone agents, actions, screenshot evidence, routines, routine runs, and health checks. Migration 44 adds the workforce registry. Migration 45 adds security assets and retests. Migration 46 adds desktop companion sessions, actions, and action events. Migration 47 adds production assurance releases and evidence. Migration 48 adds owner personalisation. Migration 49 adds the benchmark harness. Migration 50 adds the organisation registry. Migration 51 adds organisation dispatches.
- Conversations: `control-plane/conversations/` with persisted messages, generation jobs, SSE deltas, and cancellation.
- Missions: `control-plane/missions/` with compiler, orchestrator, runtime, checkpoints, schedules, and event replay.
- Projects: `control-plane/projects/` with evidence, decisions, and activity.
- Business grounding: `control-plane/business/` with a versioned owner-approved brief and a conversation context slice.
- Memory: `control-plane/context/` with semantic retrieval and `lesson` scope.
- Models: local-only router, registry, lifecycle, runtime adapters, and provider budgets.
- Execution: sandboxed agent execution with Docker isolation when available.
- Governance: policy, approvals, audit, RBAC, secrets, privacy guard, and an A/B/C/D data-class guard that blocks classes C and D from external model providers.
- Backup/restore: state archive with SQLite online backup, checksum manifest, integrity check, quarantine, and retention; master-key recovery runbook in `docs/tejaura-forge/operations/`.
- UI: conversations, approvals, projects, schedules, models, agents, business brief, and the Business Ops dashboard.
- Triggers: cron and event triggers, owner pause/resume, event sources for support, research, missions, approvals, and publishing failures, plus a missed-slot watchdog that records gaps without backfilling them.
- Improvement: proposal → experiment → independent QA/security/owner review → bounded apply → monitor → rollback, plus a failure-signal detector and owner standing policies.
- Connectors: Telegram, Discord, and voice webhooks with owner binding, ten-minute single-use codes, `/bind <code>` from the chat, optional Telegram replies, and a local token-authenticated STT/TTS worker behind `VoiceBar`.
- Private phone PWA: manifest, service worker shell cache, install prompt, IndexedDB offline outbox with Idempotency-Key replay, read-only offline snapshots, an offline banner, and owner-only Study mode. The API client queues failed mutations and serves cached approvals, briefs, and conversations.
- Domain packs, operating modes, and decisions: `packs/` plus `control-plane/domains/`, `control-plane/modes/`, and `control-plane/decisions/`; data-only pack validation, owner-selected modes, and evidence-backed immutable decision records. Pack tools and policy actions are registered in the tool gateway and resolved per owner install status. Pack playbooks, KPIs, and views remain catalog metadata.
- Connection registry: owner-scoped provider connections, vault-only credentials, scope diffing, health probes, per-connection rate limits, and fail-closed resolution.
- Devices: hashed one-time pairing codes, public-key registration, signed `X-TEJAURA-Device` requests, replay rejection, and revocation.
- Phone device agent: `control-plane/phone/` plus `android/phone-agent/`; owner-previewed bounded actions, permanent money/OTP/credential/contacts/gallery blocks, safe-action allowlist, signed device claim/result, screenshot evidence digests, bounded routines, and honest degraded health. The Android APK is source-complete but not built in this container.
- Settings: typed settings with schema validation and audit.
- Self-build delegation: fail-closed human-triggered default, build briefs with mandatory acceptance tests, evidence, files, rollback plan, daily and in-flight limits, token isolation, test/review completion gates, and no self-merge path.
- Security testing: fail-closed scope manifests with ownership proofs, signed owner authorization, time windows, rate limits, excluded paths, lab-network checks, stored findings, and a default scanner that refuses to run.
- Computer-use: owner-scoped sessions with display checks, action and screenshot recording, explicit destructive-click approval, and a fail-closed default adapter.
- Phone control-plane UI: Activity → Phone Agent (`#/activity/phone`) for pairing codes, device health, safe actions, previews, owner decisions, evidence references, and routines.

## What this plan adds

Agent loop, tool gateway, research egress, publishing, support, operations metrics, lessons,
skills, triggers, improvement loop, and chat/voice connectors. Migration numbers start at **18**,
not 16 as the original design document assumed.

## Hard limits

- No GPU is available. Real local CPU inference is proven with Ollama `qwen2.5:0.5b` and `qwen2.5:1.5b`; GPU/AirLLM inference and model quality remain unproven.
- No JDK or Android SDK here; the Phase 19 APK must be built, signed, and physically tested by the owner.
- Accessibility automation is best-effort and can break when Android apps change.
- Docker-dependent tests require a running daemon. This workspace has Docker `29.10.0` and `node:22-alpine`, and all 551 tests pass when run through `sg docker`.
- Service-worker HTTP cache behavior is not separately tested; IndexedDB snapshots and outbox replay are covered.
- Audit is append-only by convention, not tamper-proof.
- Publishing and support connectors require owner-supplied OAuth credentials and platform review.

## Phase 3 update — organisation registry (2026-11-22)

- Migration head is **50** (`050_organisation_registry`). It adds `organisation_departments`, `organisation_agents`, `organisation_agent_aliases`, and `organisation_routing_plans`.
- `agents/organisation-catalogue.ts` defines 9 departments, 61 departmental agents, and a separate `ceo` in `office_of_the_ceo` reporting to `owner`.
- `control-plane/organisation/` adds the registry store, owner-only registry service, and deterministic CEO routing planner. `organisation.ensureSeeded()` is idempotent and app creation fails closed if validation fails.
- Phase 3 shipped with every department chief marked `workforce_only`, so routing plans were blocked. Phase 4 supersedes that for the nine chiefs; see the Phase 4 update below. `local-models.json` remains empty.
- Latest available checks: `npx tsc --noEmit` exit 0; `npm test` 575 tests, 564 pass, 0 fail, 11 Docker skips; `npm run build` pass; `npm run test:backup` pass.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_3_ORGANISATION_REGISTRY.md`.

## Phase 4 update — organisation execution bridge (2026-11-22)

- Migration head is **51** (`051_organisation_dispatch`). It adds `organisation_dispatches` with one dispatch per owner and plan.
- The nine department chiefs are now `mission_handler` with real `execution_agent_id` bridges. The CEO bridges to `ceo_strategy` with action `agent:plan`.
- `control-plane/organisation/organisation-execution-service.ts` checks canonical readiness, creates a `DelegationEngine` project from an owner-approved plan, persists the dispatch, and processes it on owner request.
- Owner routes: `GET /agents/:agentId/readiness`, `GET /plans/:planId/readiness`, `POST /plans/:planId/dispatch`, `GET /dispatches`, `GET /dispatches/:dispatchId`, and `POST /dispatches/:dispatchId/process`.
- Deterministic handlers execute the bridged work. The CEO mission compiler creates bounded department tasks and the delegation engine adds a consolidation task. No external publish, message, spend, or production change happens.
- Honest limits: only the 9 chiefs and CEO are bridged; `agent_loop` roles still block on `NO_MODEL_POLICY`; dispatch processing is owner-triggered, not scheduled; there is no dispatch UI; memory ACLs and communication allowlists remain later work.
- Latest available checks: `npx tsc --noEmit` exit 0; `npm test` 582 tests, 571 pass, 0 fail, 11 Docker skips; `npm run build` pass; `npm run test:backup` pass.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_4_ORGANISATION_EXECUTION.md`.

## Phase 5 update — organisation dispatch runtime and owner console (2026-11-22)

- `MissionRuntime` now calls `OrganisationExecutionService.reconcilePendingDispatches()` on each tick. Queued and running dispatches are refreshed from their real delegation project tasks without owner polling.
- Status changes write an `organisation.dispatch.reconciled` system audit event. The audit JSON schema now accepts `personalization`, `organisation_plan`, and `organisation_dispatch` resource types; Phase 4 had been writing two of those into a schema that rejected them.
- The owner has an Organisation screen under **Missions → Organisation** (`#/missions/organisation`) for chief readiness, objective routing, plan inspection, dispatch, queue status, task counts, and runtime state.
- Browser smoke passed: signed in as owner, saw 9/9 chiefs ready, routed one plan, dispatched it, and watched the runtime complete 3/3 project tasks without clicking **Process now**.
- Fixed a real app-only readiness bug found by that smoke test. The running app derives actions from role permission ceilings; `support:draft` had no action mapping and `content_social` also exposed `agent:research`, which blocked the customer and marketing chiefs. The mapping is fixed and action selection now prefers an action permitted by both the execution definition and the canonical ceiling.
- Nineteen specialist IDs now resolve to deterministic legacy adapters. Only `workflow_manager` becomes newly ready, using the existing `analytics` watchdog handler. The other aliases still fail closed with `NO_MODEL_POLICY`.
- No migration was added; migration head remains **51**.
- Honest limits: reconciliation is part of the shared mission runtime, not a dedicated dispatch worker; dispatch still targets department chiefs, not specialists directly; most specialists remain model-blocked; the Organisation screen passed a manual browser smoke test but has no automated Playwright or accessibility coverage.
- Latest available checks: `npx tsc --noEmit` exit 0; `npm test` 586 tests, 575 pass, 0 fail, 11 Docker skips; `npm run build` pass; `npm run test:backup` pass.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_5_ORGANISATION_DISPATCH_RUNTIME.md`.

## Phase 6 update — specialist executor selection (2026-11-22)

- A dispatched department can now execute on a ready specialist adapter instead of always falling
  back to the chief. `OrganisationExecutionService.selectExecutor()` matches the assignment
  objective against one preferred specialist per department, then reuses the canonical readiness
  gate before selecting it.
- Six deterministic specialists are selectable: `full_stack_developer` (engineering),
  `ux_designer` (design), `social_media_strategist` (content_social), `workflow_manager`
  (operations_manager), `application_security` (security), and `customer_support`
  (customer_support). Intelligence, product, and finance plans still execute on their chiefs.
- `checkPlan()` returns the selected executor, and `organisation_dispatches.assignments` stores
  `canonical_executor_agent_id` and `executor_kind`. The Organisation screen shows the selected
  specialist and adapter before and after dispatch.
- Fixed an app-catalogue gap: `ops:monitor` had no action mapping, so `workflow_manager` was not
  actually ready under the role catalogue used by the running app. It now maps to `agent:monitor`.
- Browser smoke: 9/9 chiefs ready, plan `orgplan_f6356cc6-5b2a-4960-80f6-4c9d31be4804` dispatched as
  `orgdispatch_74caef5f-06cb-4cc5-a201-692ff69b0581`, and the runtime completed 4/4 project tasks
  with `full_stack_developer` and `social_media_strategist` as the executors.
- No migration was added; migration head remains **51**.
- Honest limits: selection is keyword matching, not a capability planner; only six specialists are
  selectable; there is no chief-to-specialist decomposition or independent reviewer hop; memory ACLs
  and communication allowlists remain later work; the UI still has no automated Playwright or
  accessibility coverage.
- Latest available checks: `npx tsc --noEmit` exit 0; `npm test` 589 tests, 578 pass, 0 fail,
  11 Docker skips; `npm run build` pass; `npm run test:backup` pass.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_6_SPECIALIST_EXECUTION.md`.

## Phase 7 update — organisation runtime health and daily brief integration (2026-12-22)

- `OrganisationExecutionService.healthSnapshot()` reports chief readiness, open, failed, blocked, and
  stale dispatches, and the chief-versus-specialist assignment mix. It keeps `unknown` distinct from
  `healthy` and returns explicit blockers such as `CHIEF_BLOCKED`, `DISPATCH_FAILED`, and
  `DISPATCH_STALE`.
- `GET /api/v1/organisation/health` is owner-only. It accepts `stale_after_minutes` and defaults to 15.
- The daily brief now includes organisation health, dispatch counts, executor mix, and the first five
  blockers. Unhealthy, failed, stale, and blocked states become owner decisions in the brief.
- The Organisation screen shows the health state, chief readiness, open/failed/stale dispatches,
  executor mix, completed dispatches, stale threshold, and blockers.
- New Playwright coverage (`tests/control-plane-e2e/organisation.spec.ts`) checks the health panel,
  the selected specialist label, and WCAG A/AA serious/critical violations. It uses mocked API
  responses, so it is UI assurance, not a full-stack browser test.
- Browser smoke against the running app showed `healthy`, 9/9 chiefs ready, 0 open, 0 failed, 0 stale,
  2 specialist assignments, 1 chief assignment, 2 completed dispatches, and a 15-minute stale threshold.
- No migration was added; migration head remains **51**.
- Honest limits: this health check covers internal organisation readiness and dispatch state only. It
  does not check external uptime, queue depth, support SLA, publishing success, or token expiry. The
  snapshot is not persisted as a `health_checks` row and does not open incidents by itself. Daily brief
  delivery to Telegram was not exercised.
- Latest available checks: `npx tsc --noEmit` exit 0; `npm test` 592 tests, 581 pass, 0 fail,
  11 Docker skips; `npm run build` pass; `npm run test:backup` pass; control-plane Playwright 29/29 pass.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_7_ORGANISATION_HEALTH.md`.

## Phase 23.4 update — skill and capability ecosystem (2026-11-22)

- Migration head is **53** (`053_skill_capability_ecosystem`). It adds registry metadata to
  `skills`, version metadata to `skill_versions`, execution evidence to `skill_runs`, and the
  `skill_assignments`, `skill_benchmark_results`, and `skill_change_records` tables.
- The skill service now enforces owner-only lifecycle controls, immutable version publication,
  verified rollback, benchmark evidence, agent compatibility, permission ceilings, autonomy,
  project scope, secret rejection, timeout, and cancellation.
- Agents can execute only assigned, approved, enabled skills. Assignments are requested by the
  owner and decided by the owner. High-risk skills require a passing benchmark before approval.
- `agent:skill` is a policy action at `agent:plan` scope and L2 autonomy. The delegation engine
  executes it through the skill service and records blocked, failed, approval-required, or
  completed outcomes.
- The mission compiler and agent loop attach only assigned and enabled skills to delegation
  requests as `available_skills`.
- Owner-only HTTP routes cover registry detail, validation, approval, enable/disable,
  deprecate/quarantine, rollback, benchmarks, assignments, and compatible skills.
- Latest available checks: `npm run lint` exit 0; `npm test` 617 tests, 606 pass, 0 fail,
  11 Docker skips; focused skill suite 18/18 pass; migration suite 3/3 pass; `npm run build`
  pass; control-plane Playwright 29/29 pass.
- Honest limits: no live local model was run for skill selection; the mission planner does not
  yet emit `agent:skill` tasks; no skill management UI was added; benchmarks are deterministic
  tool replays, not business-outcome measurements; the delegation test is in-process, not a
  distributed worker; Docker-dependent tests were skipped. Overall production decision remains
  **NO-GO**.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_23_4_SKILL_CAPABILITY_ECOSYSTEM.md`.

## Phase 23.5 update — agent interoperability and coordination (2026-12-22)

- Migration head is **54** (`054_agent_interoperability`). It adds `agent_messages`,
  `agent_message_events`, `interop_benchmark_runs`, and
  `interop_benchmark_cases`.
- `agents/interop/` implements a versioned message contract, SQLite store with atomic
  claims and leases, owner/project isolation, sender and recipient identity checks,
  permission and autonomy checks, redaction, duplicate suppression, retries, timeouts,
  cancellation, restart recovery, acknowledgements, reviews, approval escalation,
  conflict resolution, and a supervision snapshot.
- `DelegationMessageExecutor` bridges task, delegation, and review messages into
  `DelegationEngine.enqueueTask()`. The engine re-checks policy and rejects
  owner-exclusive actions, out-of-project recipients, forbidden input keys, and task
  limit violations.
- `MissionRuntime` delivers due messages on each tick. `create-control-plane-app.ts`
  creates and recovers the service at startup.
- Owner-only routes under `/api/interop/*` cover supervision, messages, delivery,
  cancellation, acknowledgement, review, escalation, conflict resolution, and stats.
- Latest verification: `npm run lint` exit 0; focused interop suite 16/16 pass;
  owner-route suite 2/2 pass; migration suite 3/3 pass; `npm test` 635 tests, 624 pass,
  0 fail, 11 Docker skips; `npm run build` pass; control-plane E2E 29/29 pass;
  `TEJAURA_INTEROP_BENCH_REPEATS=3 npm run bench:phase23:interop` 6/6 cases pass with
  correctness 1.0, completion 1.0, zero duplicate executions, zero paid/external model
  calls, p50 79.36 ms, p95 90.37 ms.
- Honest limits: the transport is in-process and SQLite-backed; the agents are
  deterministic handlers, not live local-model agents; there is no dedicated
  interoperability UI; approval escalation does not auto-resume the message; the
  benchmark latency is not directly comparable to the Phase 23.1 baseline. Overall
  production decision remains **NO-GO**.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_23_5_AGENT_INTEROPERABILITY.md`.

## Phase 23.6 update — operational intelligence and deployment readiness (2026-11-22)

- Migration head is **55** (`055_operational_intelligence`). It adds execution traces and spans, alert rules, deduplicated findings, backup records, and recovery action history.
- HTTP requests and mission-runtime ticks create real traces. Findings cover health, task failure, stuck missions, model availability, skill failure, memory latency, interop failure, approval backlog, recovery failure, security events, storage integrity, scheduler staleness, and resource pressure.
- Alert rules are owner-configurable. Deduplication uses a unique `(owner_id, dedup_key)` key and occurrence counts.
- Backups use the Node SQLite backup API, SHA-256 manifests, and integrity checks. Identity, vault, and master-key files are excluded. Restore requires `RESTORE`, a verified backup, and `force=true`; the API returns `restart_required: true`.
- Controlled recovery is owner-triggered and idempotent: health recheck, task reconciliation, mission reconciliation, and backup verification. No automatic process restart or auto-spend.
- Owner routes under `/api/operations/*` cover intelligence, evaluation, findings, rules, traces, resources, readiness, backups, and recovery. The Overview screen shows the operational panel.
- Deployment readiness always returns **NO-GO** and requires explicit owner approval.
- Latest verification: `npm run lint` pass; `npm test` 650 tests, 639 pass, 0 fail, 11 Docker skips; `npm run build` pass; preview E2E 109/109; control-plane E2E 29/29; `npm run test:backup` pass; operations benchmark completed.
- Honest limits: synchronous trace writes add latency; no dedicated background evaluator; delegation spans are not automatic; backups are not encrypted at rest; live restore drill, GPU, external cost, live model, public deployment, multi-process contention, and external brief delivery are **REAL BLOCKED (not tested)**. Production decision remains **NO-GO**.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_23_6_OPERATIONAL_INTELLIGENCE.md`.

## Phase 31 update — canonical role contracts and current baseline (2026-12-27)

- Migration head is **62** (`062_workforce_clarification_gate`).
- `npm run lint` exit 0; `npm test` **798 tests, 798 pass, 0 fail, 0 skipped** with Docker
  available through `TEJAURA_CONTAINER_COMMAND="sudo -n docker"`; `npm run build` exit 0;
  control-plane Playwright **37/37** pass; `npm run verify:ecosystem` reports 9 departments,
  62 operational agent records, 59 delegation-ready, 3 division-backed, 0 blocked.
- Phase 31 adds `requested_agent_ids`, `workspace_files`, and `test_command` to organisation
  routing, carries a canonical `role_contract` with a SHA-256 hash into every delegated
  department task, and returns `metadata.role_execution` from the agent result.
- `npm run verify:workforce` with
  `TEJAURA_PHASE31_SANDBOX=isolated_container_v1` and
  `TEJAURA_CONTAINER_COMMAND="sudo -n docker"` executed **58 of 61** departmental roles through
  real dispatch, isolated container test evidence, and independent QA. The 3 security-division
  roles execute through the Phase 21 workflow. Evidence:
  `docs/tejaura-forge/evidence/phase-31-workforce-acceptance.json`.
- `npm run verify:workbench` passed with a real `node --test` in `isolated_container_v1`,
  a 200 preview with CSP, an unauthenticated preview 401, ECC evaluations, and rollback.
  Evidence: `docs/tejaura-forge/evidence/workbench-live-verification.json`.
- Honest limits: the workforce acceptance run disables the model worker, so it proves
  execution contracts and sandbox evidence, not live model quality. Compliance and risk use
  the deterministic security review adapter rather than advanced security model reasoning.
  The CEO is the routing and accountability layer, not a dispatch target. Production
  deployment remains **NO-GO** pending explicit owner approval.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_31_WORKFORCE_ROLE_CONTRACTS.md`.
