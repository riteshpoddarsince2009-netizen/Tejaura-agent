# TEJAURA Status

**Snapshot date:** 2026-12-26
**Branch:** `integration/tejaura-ecosystem`
**HEAD:** latest commit on the integration branch
**Authoritative for current status:** this file
**Production decision:** NO-GO for public production; GO for controlled local/staging

This is an evidence-based inspection, not a progress claim. A feature is marked
**verified** only when a command was run and its output is recorded here. Visual sample
data is never treated as working software.

---

## Latest launch snapshot (2026-12-26)

This section supersedes older snapshots in this file for launch status. Historical
sections remain for traceability.

- Branch: `integration/tejaura-ecosystem`.
- Decision: **GO for a controlled local/staging launch. NO-GO for public production.**
- Real owner mission: **REAL PASS**. Owner setup/login, project create and activate,
  vague compile, clarification, plan approval, mission start, four execution steps,
  report, pause, and resume all worked over HTTP.
- Model: `qwen2.5:7b` through Ollama. Research, analytics, and deliverable steps used real
  local inference. QA used deterministic host logic. No external or paid model call.
- Deliverable: `project-plan.json`, 10,760 bytes, SHA-256
  `83bbd2649477bf0153879ecdcbf19779228cdc3f43329614facc087417d0078d`.
- Typecheck: pass. Lint: pass. Build: pass.
- Node suite: 768 tests, 768 pass, 0 fail, 0 skipped with Docker.
- Preview browser suite: 110 pass. Control-plane browser suite: 31 pass.
- Docker isolation: 8 pass, 0 skipped on `node:22-alpine`.
- Local inference: 6/6 task categories on `qwen2.5:7b`.
- Voice worker: 7 pass. Backup/restore drill: pass. `npm audit`: 0 vulnerabilities.
- Production start: `/api/health` 200, `/` 200, production security headers present.
  Production owner auth requires HTTPS by design. Use `NODE_ENV=staging` only for a
  loopback/private pilot.
- Public production blockers: TLS reverse proxy, independent security sign-off or owner
  waiver, live backup/restore drill on the launch host, physical device QA, process
  supervisor/persistent volume/uptime watchdog, and payment-provider test mode.

Detailed evidence: `docs/LAUNCH_READINESS.md`,
`docs/tejaura-forge/evidence/launch-readiness-e2e.json`, and
`docs/RELEASE_READINESS.md`.

---

## Latest assurance snapshot (2026-12-20)

This section supersedes older test counts in this file.

- Typecheck: `npx tsc --noEmit` exit 0.
- Full Node suite at the Phase 23.5 snapshot: 635 tests, 624 passed, 0 failed,
  11 skipped. The skipped tests are Docker-dependent sandbox and executor tests;
  they are not passes. An earlier Docker-enabled run had 551/551 pass. Direct
  Docker access in this workspace requires `sg docker -c '<command>'` because the
  current login session predates the `docker` group membership.
- Phase 23.5 agent interoperability: **REAL PASS** for the tested in-process scope;
  **REAL PARTIAL PASS** for ecosystem-wide interoperability. Migration 54 adds the
  message, event, and benchmark tables. The focused suite passed 16/16,
  owner-route suite 2/2, migration suite 3/3, full suite 635/624 with 0 failures,
  control-plane E2E 29/29, and the interop benchmark 6/6 cases with zero duplicate
  executions and zero paid/external model calls. Live-model agents, multi-process
  transport, and a dedicated UI are **NOT TESTED**. See
  `docs/tejaura-forge/agent-runtime/PHASE_23_5_AGENT_INTEROPERABILITY.md`.
- Production build: `npm run build` exit 0.
- Browser E2E: 29 control-plane tests passed on the Phase 23.4 snapshot. The 109-test preview suite was not re-run.
- Mission 0 live validation: **REAL PARTIAL PASS** overall.
  `execution_status: REAL PASS`; a real `qwen2.5:1.5b` mission completed 4/4
  steps, wrote a real 10,860-byte JSON file with SHA-256
  `4ecee27d864dd0d4515dec62a31006cf45e9fb5980b5da1ed366afa723119887`,
  and kept the class-C prompt on the local endpoint. Research is
  **REAL PARTIAL PASS** because no external source was collected. QA returned
  `pass_with_findings` with a medium `RESEARCH_SYNTHETIC_ONLY` finding.
- Mission 0 sandbox: **REAL SANDBOX PASS** through `isolated_container_v1`.
- Data-class gate: `core/privacy/data-class.ts`; 5/5 focused tests pass.
- Backup/restore: `npm run test:backup` passes.
- Evidence: `docs/tejaura-forge/evidence/mission-0-live-validation.md` and
  `mission-0-*.json`.
- New production assurance gate: migration `047_production_assurance`,
  `control-plane/assurance/`, and `/api/v1/assurance/*`.
- Production deploy through `/api/projects/:id/deploy` now requires an approved
  assurance release bound to the exact artifact hash.
- Report: `docs/tejaura-forge/ENGINEERING_PRODUCTION_ASSURANCE.md`.
- Evidence: `docs/tejaura-forge/evidence/phase-23-production-assurance.json`.
- Phase 23.4 skill ecosystem: **REAL PASS** for the tested implementation.
  Migration 53, owner-only lifecycle and assignment controls, benchmark gating,
  governed execution, mission discovery, and delegation execution passed 18/18
  focused skill tests and the full 617-test suite with 0 failures. Live model
  skill selection and a skill management UI are **NOT TESTED**. See
  `docs/tejaura-forge/agent-runtime/PHASE_23_4_SKILL_CAPABILITY_ECOSYSTEM.md`.
- Production decision remains **NO-GO** until the owner reviews the evidence,
  a real payment-provider test-mode integration exists, and an independent human
  security audit is complete.

---

## 1. Executive summary

TEJAURA has a real governance and reliability foundation, a real local-model control
plane, a real mission/task runtime, and a real owner UI. It does **not** yet have the
product described in the master prompt: a goal-to-live-website construction engine with a
real sandboxed dev server, free-tier provider routing, semantic memory, external business
integrations, or an independent watchdog.

Current strongest areas:

- Owner authentication, MFA/recovery, RBAC, policy evaluation, approval separation, and
  audit logging.
- Durable SQLite missions, tasks, leases, fencing, retries, cancellation, and restart
  recovery.
- Canonical project identity with evidence, decisions, activity, and managed/delegation
  links.
- Local-first model routing with paid-API exclusion and controlled runtime endpoints.
- Container-isolated execution adapter and a mobile-first owner control panel.

Current critical gaps:

- No real live visual construction engine or authenticated project preview URL.
- No embeddings/vector store; context recall is lexical.
- No token streaming of model output to the UI.
- No external business integrations (Telegram, GitHub, deployment, Razorpay, OpenSea,
  Open Design, Postmill, Chatwoot).
- No independent watchdog, tamper-evident audit chain, or last-good-git rollback.
- No Docker Compose/Oracle ARM64 deployment package or scheduled backup job.
- No end-to-end proof of “one-line goal → questions → plan → approval → real site preview.”

---

## 2. Repository and PR inspection

| Item                    | Evidence                                        | Result                                            |
| ----------------------- | ----------------------------------------------- | ------------------------------------------------- |
| Current branch          | `git rev-parse --abbrev-ref HEAD`               | `control-panel-prototype`                         |
| Current commit          | `git rev-parse --short HEAD`                    | `cd1fa3b`                                         |
| Working tree            | `git status --short`                            | Clean before this inspection                      |
| PR #5 local ref         | `git log origin/pr/5`                           | Head `ccf64a8`                                    |
| PR #5 ancestry          | `git merge-base --is-ancestor origin/pr/5 HEAD` | Exit 0; local PR ref is contained in current HEAD |
| PR #5 live state        | GitHub API with available tokens                | **Not verified: HTTP 401 Bad credentials**        |
| Branch delta from PR #5 | `git diff --stat origin/pr/5..HEAD`             | 54 files, +6,893/−384                             |

PR #5 cannot be certified from the live GitHub API in this environment. The local
`origin/pr/5` ref is an ancestor of the current branch, but that does not prove the remote
PR is open, merged, or still points at `ccf64a8`. This remains an owner/reviewer action.

---

## 3. Verification evidence run for this snapshot

| Check                                        | Command                                    | Actual result                                                         |
| -------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------- |
| TypeScript typecheck                         | `npx tsc --noEmit`                         | Pass, no errors                                                       |
| Full Node suite (historical snapshot)        | `npm test`                                 | 174 pass, 0 fail, 10 skipped                                          |
| Browser E2E                                  | `PLAYWRIGHT_PREVIEW=1 npx playwright test` | 107 pass, 0 fail (after installing the missing headless shell)        |
| Full QA                                      | `npm run test:qa`                          | Exit 0 on the final run                                               |
| Production build                             | `npm run build`                            | Pass                                                                  |
| Dependency audit                             | `npm audit`                                | 0 vulnerabilities                                                     |
| Docker isolation tests (historical snapshot) | Included in `npm test`                     | **Skipped** in that older run; now run with `sg docker -c 'npm test'` |

This section is a historical snapshot. The latest Phase 23.4 run has 617 tests,
606 passes, 0 failures, and 11 Docker skips. The 10 skipped tests in this older
snapshot were not passes. An earlier Docker-enabled run executed the
container-dependent tests; the Phase 23.4 run did not.

The first QA run failed before any test executed because Playwright's Chromium headless
shell was missing. `npx playwright install chromium` installed it, and the final
`npm run test:qa` passed. That was an environment repair, not a product regression.

---

## 4. Milestone status

### M3 — Real intelligence layer

| Requirement                            | Status       | Evidence and limits                                                                                                                                                                                                                            |
| -------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider-independent model router      | **Partial**  | `intelligence/router/model-router.ts`, `intelligence/providers/m2/provider-intelligence.ts`; local registry plus registered compatible providers. Named commercial hosts are blocked by `intelligence/runtime/endpoint-guard.ts`.              |
| Real free-tier provider fallback       | **Partial**  | Fallback exists across local models and registered OpenAI-compatible/Gemini/Groq/custom providers, but `api.groq.com` and `generativelanguage.googleapis.com` are explicitly forbidden. A private LiteLLM/compatible proxy is the viable path. |
| Per-mission and daily budgets          | **Partial**  | Mission budget exists with `max_cost_usd: 0` and `paid_api_allowed: false`; provider usage is recorded. No enforced per-mission/daily token or request budget was found.                                                                       |
| Owner approval for external calls      | **Partial**  | Policy gates and provider registration are owner-only; external inference is still limited by endpoint policy.                                                                                                                                 |
| Vector-semantic memory                 | **Missing**  | No embedding model, vector store, cosine search, or semantic index. `control-plane/context/context-service.ts` uses token overlap and scope weights.                                                                                           |
| Automatic reassignment of failed tasks | **Partial**  | Bounded retries, lease recovery, fallback candidates, and QA failure propagation exist. No reassignment to a different department agent was found.                                                                                             |
| Missions survive server restart        | **Verified** | Durable SQLite missions/tasks, leases, fencing, retry backoff, checkpoint recovery. Tests: `m2-mission-engine.test.ts` “supports emergency pause, resume, cancellation and checkpoint recovery”; `stage461-audit.test.ts` lease/fencing tests. |
| Token streaming to UI                  | **Missing**  | `intelligence/gateway/model-adapter.ts` explicitly returns “streaming transport is not yet implemented”. Mission event streaming exists, but it is not model token streaming.                                                                  |

### M4 — Live visual construction engine

| Requirement                                     | Status      | Evidence and limits                                                                                                                                                 |
| ----------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real sandboxed workspace per project            | **Partial** | `execution/container-sandbox-adapter.ts` runs isolated jobs; projects store `workspace_path`. No per-project persistent workspace lifecycle or file tree was found. |
| Real dev server/build in sandbox                | **Missing** | No dev-server supervisor, port allocation, or build service.                                                                                                        |
| Authenticated preview URL usable on phone       | **Missing** | No preview proxy or authenticated preview route. `src/forge/` is a sample-only visual prototype.                                                                    |
| Live file/component/activity/build view         | **Missing** | Forge workbench renders sample data and a sample iframe.                                                                                                            |
| Natural-language follow-up changes real project | **Missing** | No project file mutation path from chat. Mission compilation is separate.                                                                                           |
| Design/QA review before owner approval          | **Partial** | Agent QA/design review exists for mission outputs, not for a live project preview.                                                                                  |
| No fake terminals/animations/screenshots        | **At risk** | Forge explicitly labels sample data, but calls its iframe “Live product preview”. The label must be corrected in M4.                                                |

### M5 — Business operating core and integrations

| Requirement                                                  | Status      | Evidence and limits                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Separate workspace per business/project                      | **Partial** | Canonical projects, project context isolation, and per-project missions exist. No distinct business entity or business-level budget/schedule was found.                                                                                                                      |
| Autonomous external web research                             | **Missing** | Research delegation uses supplied sources and deterministic synthesis. No fetch/crawl adapter was found.                                                                                                                                                                     |
| Departments with real tools                                  | **Partial** | Ten agent definitions and `department-tools.ts` exist; engineering has sandbox execution. Most department tools produce drafts, not external effects.                                                                                                                        |
| Telegram approval bot                                        | **Partial** | Telegram webhook, owner binding, and agent replies exist. Approval-gated replies report `approval_required`; inline approval buttons are not implemented.                                                                                                                    |
| Private phone PWA and Study mode                             | **Partial** | PWA shell, service worker, install prompt, IndexedDB outbox, read-only offline snapshots, and Study mode enforcement are implemented. Web push is optional; Telegram remains primary. The UI still needs to call the outbox and cache hooks from its data layer.             |
| Connection registry, devices, settings                       | **Partial** | Backend routes, vault-only credentials, scope diffing, health probes, signed device pairing, and typed settings are implemented. The Forge screen remains sample-only under the Phase 2.5A UI boundary. Live OAuth provider apps and model discovery are not configured yet. |
| Self-build delegation                                        | **Partial** | Human-triggered default, build briefs, daily/in-flight limits, token isolation, test/review completion gates, and no self-merge path exist. The owner still must choose the external builder exception, local builder, or keep the human-triggered default.                  |
| Authorized security testing                                  | **Partial** | Scope manifests, ownership proofs, signed authorization, time windows, rate limits, excluded paths, lab-network checks, and finding storage exist. The default scanner fails closed; a production scanner must be injected.                                                  |
| GUI computer-use                                             | **Partial** | Owner-scoped sessions, display checks, JSONL recordings, screenshots, and approval-gated destructive clicks exist. The shipped adapter drives a local X display; an isolated container worker is still required for production.                                              |
| GitHub branches/PRs only                                     | **Missing** | No GitHub adapter.                                                                                                                                                                                                                                                           |
| Website deploy through Git to free host                      | **Missing** | `deployProject` only changes database status; it does not deploy. See critical finding C1.                                                                                                                                                                                   |
| Razorpay test mode                                           | **Missing** | No Razorpay adapter.                                                                                                                                                                                                                                                         |
| OpenSea, Open Design, Postmill, Chatwoot                     | **Missing** | No adapters found.                                                                                                                                                                                                                                                           |
| Daily prompt-bundle → PDF → approved publish → social drafts | **Missing** | No bundle/PDF/publish pipeline found.                                                                                                                                                                                                                                        |

### M6 — Self-healing and safety

| Requirement                                    | Status      | Evidence and limits                                                                                                                     |
| ---------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Watchdog outside AI agents                     | **Partial** | `delegationEngine.watchdogScan()` and mission runtime watchdog exist, but run inside the same application process.                      |
| Health checks and rollback to last good git    | **Partial** | Health/backup/restore APIs exist. No git rollback or last-good-version promotion was found.                                             |
| Tamper detection with checksums                | **Missing** | `core/audit/audit-logger.ts` explicitly says JSONL is append-only by convention, **not cryptographically tamper-proof**. No hash chain. |
| Alerts to owner Telegram                       | **Missing** | No Telegram adapter.                                                                                                                    |
| Independent reviewer with separate permissions | **Partial** | Reviewer roles and approval separation exist; no independently deployed reviewer service.                                               |
| Test: break a file and prove recovery          | **Missing** | No such end-to-end test was found.                                                                                                      |
| Budget and rate guards on every agent          | **Partial** | Mission/task budgets and worker concurrency limits exist; not every agent/tool path enforces a token or request budget.                 |

### M7 — Premium mobile experience

| Requirement                                                            | Status                         | Evidence and limits                                                                                                                                  |
| ---------------------------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Original TEJAURA identity, no generic card grid                        | **Partial**                    | `src/forge/forge.css` and the Forge shell implement an original editorial identity. Subjective quality still needs owner review.                     |
| Chat as main command interface with clarifying questions and plan card | **Partial**                    | Mission compiler asks clarification questions and returns a plan. Forge chat is sample-only; it is not wired to the real mission API.                |
| Approval inbox, workspaces, mission view, progress                     | **Verified for control panel** | `src/components/ApprovalInboxView.tsx`, `ProjectsManagementView.tsx`, `TaskCenterView.tsx`, `AIWorkforceView.tsx`; E2E and static-render tests pass. |
| Graphs only from real data                                             | **Partial**                    | Control panel uses API data; Forge prototype uses sample data and labels it.                                                                         |
| Phone-sized viewport and real screenshots                              | **Partial**                    | Playwright runs 390×844 mobile tests and axe scans. No committed screenshot evidence was found.                                                      |

### M8 — Deployment

| Requirement                                               | Status      | Evidence and limits                                                             |
| --------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------- |
| Docker Compose for Oracle ARM64                           | **Missing** | No `Dockerfile`, `compose.yaml`, or ARM64 deployment package in the repository. |
| Environment config, HTTPS, restart policies, 12 GB limits | **Missing** | Not present.                                                                    |
| Daily backups of database/memory/config                   | **Partial** | Backup/restore APIs exist and verify SHA-256. No scheduled daily job was found. |
| One tested restore                                        | **Partial** | Restore API and tests exist; no recorded production-style restore drill.        |
| Step-by-step phone deploy guide                           | **Missing** | No deployment guide.                                                            |

### M9 — Final acceptance

| Scenario                                                                                | Status                                                               |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| One-line goal → questions → plan → approval → small website with live preview           | **Missing**                                                          |
| Follow-up changes the real project and preview                                          | **Missing**                                                          |
| Failing task detected, reassigned/recovered, visible in log                             | **Partial** (retry/recovery exists; reassignment does not)           |
| Corrupt a file; watchdog detects and restores                                           | **Missing**                                                          |
| Agent attempts forbidden spend/publish/permission change; blocked with approval request | **Partial** (policy/approval tests exist; no end-to-end UI scenario) |
| Mission interrupted by restart and resumes                                              | **Verified at runtime level**                                        |
| Daily bundle reaches approval with real generated content                               | **Missing**                                                          |
| All dashboards show real data only                                                      | **Partial** (control panel yes; Forge prototype is sample-labelled)  |

---

## 5. H1–H6 reconciliation

There were three conflicting records:

- `docs/tejaura-forge/PHASE_2_5A_H1_H6_RECONCILIATION.md` said **OPEN**.
- `docs/tejaura-forge/core/10_PHASE_2_4_AUDIT_REMEDIATION_PLAN.md` said **closed**.
- `docs/M1_REMEDIATION_REPORT.md` said **closed** with evidence.

The conflict is resolved as follows:

1. `docs/M1_REMEDIATION_REPORT.md` is the authoritative closure record.
2. The Phase 2.5A document is now marked historical and its table is **CLOSED (M1)**.
3. The Phase A foundation map now carries a historical-baseline banner.
4. The Forge UI and its contract test now show **Closed**, not **Open**.

| ID  | Status | Code evidence                                                                                                                     | Behavioural test evidence                                                                                                                                                                               |
| --- | ------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Closed | `ConversationService.getStreamSnapshot` only reads message/job/events and returns `409 MESSAGE_NOT_STREAMING` when no job exists. | `m1-conversations.test.ts` “attaching to a pending stream never starts generation”; “rejects stream attach when an assistant message has no generation job”; `m1-conversation-api.test.ts` stream test. |
| H2  | Closed | Conditional message/job status updates; recovery finalizes only queued/running jobs.                                              | `m1-conversations.test.ts` “allows exactly one terminal transition”; “recovers interrupted generation as failed”.                                                                                       |
| H3  | Closed | Approval version/subject/decision fields; managed-resource versions; ETag/If-Match.                                               | `m1-approval-versioning.test.ts`; `m1-conversation-api.test.ts` “rejects stale If-Match updates”.                                                                                                       |
| H4  | Closed | Request `reason` and `decision_reason` stored independently.                                                                      | `m1-approval-versioning.test.ts` “persists subject metadata and decision reason without losing the request reason”; SQLite reload test.                                                                 |
| H5  | Closed | `apiRequestWithMeta` sends CSRF, `Idempotency-Key`, `If-Match`; returns ETag/replay metadata.                                     | `m1-client-transport.test.ts` both tests.                                                                                                                                                               |
| H6  | Closed | Migrations 5 and 6 assigned and applied in order; current schema reaches migration 15.                                            | `m1-migrations.test.ts` “applies migrations 1 through 15…”.                                                                                                                                             |

---

## 6. Which tests validate behaviour, and which only check existence

**Behaviour-validating (examples):**

- `control-plane/tests/m1-conversations.test.ts`: stream attach, terminal transition,
  restart recovery, idempotency.
- `control-plane/tests/m2-mission-engine.test.ts`: compilation, clarification, context
  isolation, authorization, autonomous execution, schedules, pause/resume/cancel,
  checkpoint recovery, priority queue.
- `control-plane/tests/m3-projects.test.ts`: project identity, versioning, owner isolation,
  evidence supersession, decisions, activity, link integrity.
- `core/tests/auth-security.test.ts`, `policy-evaluator.test.ts`,
  `approval-audit.test.ts`, `secrets-rbac.test.ts`: auth, MFA, CSRF, policy, approval,
  secret redaction.
- `intelligence/tests/*.test.ts`: endpoint guard, paid-host rejection, routing, fallback,
  runtime lifecycle.
- `tests/e2e/*.spec.ts`: browser navigation, approvals, keyboard/focus, responsive layout,
  axe accessibility.

**Boundary/existence-only checks:**

- `contracts/tests/phase-2-5a-ui-boundary.test.ts`: scans source for forbidden network
  calls and asserts the audit list shape. It does not exercise the real control plane.
- `control-plane/tests/ui-render.test.ts`: static server rendering and secret
  non-exposure. Useful, but not a full interaction test.
- `contracts/tests/contracts.test.ts`: schema/contract validation, not runtime behaviour.

No test was found that proves a real deployment, a real preview URL, external provider
fallback, vector recall, or independent watchdog recovery.

---

## 7. Critical findings and technical debt

### C1 — “Deployed” is recorded without a deployment (HIGH, truthfulness)

`control-plane/management/management-service.ts` `deployProject()` sets
`deployment_status: 'deployed'` and `health_status: 'healthy'` after approval. It does not
call a deploy adapter, build a site, push a branch, or verify a URL. The owner UI can
therefore show a project as deployed when nothing was deployed.

This violates the master-prompt rule “never present simulated progress as real”. It must
be fixed before M8 by either:

- adding a real deployment adapter with post-deploy verification, or
- renaming the state to `deployment_approved` / `release_authorized` and removing the
  healthy/deployed claim.

### C2 — Forge preview wording (MEDIUM)

`src/forge/ForgeWorkbench.tsx` labelled a sample iframe “Live product preview”. That label
is now “Sample product preview”, and the E2E expectation was updated. `ProjectScreen.tsx`
and `StudioScreen.tsx` still use “live preview” / “live visual construction” copy for the
same sample-only surface. Rename those in M4 or when a real preview exists.

### C3 — Audit log is not tamper-evident (HIGH for M6)

`core/audit/audit-logger.ts` explicitly documents that JSONL is append-only by convention,
not cryptographically tamper-proof. M6 requires a hash chain or signed checkpoints.

### C4 — Docker access is session-dependent (LOW)

An earlier run on this host verified `isolated_container_v1` with a real
`node --test` execution, network disabled, and non-root isolation. The Phase
23.4 run skipped 11 Docker-dependent tests. A Docker-capable host is still
required before any production claim. Commands that call `docker` directly may
need `sg docker -c '<command>'` or a fresh login session.

### C5 — PR #5 state unverified (LOW)

GitHub API authentication returns `401 Bad credentials`. The local `origin/pr/5` ref is
contained in HEAD, but remote PR state is not proven.

### C6 — Free-tier provider policy conflicts with named providers (MEDIUM)

`intelligence/runtime/endpoint-guard.ts` blocks `api.groq.com` and
`generativelanguage.googleapis.com`. That is consistent with the earlier “no paid API”
policy, but it means the new master prompt’s free-tier provider plan cannot use those
hosts directly. A private LiteLLM/compatible proxy is the only supported path until the
owner changes the policy.

### C7 — Sample data in the visual prototype (MEDIUM)

`src/forge/*` is intentionally sample-only and labelled. It must not be presented as
connected to the real control plane. The boundary test protects against accidental
`fetch`/`EventSource` calls, but not against misleading copy.

---

## 8. What the owner must decide before M3 work

1. **Provider policy:** keep the strict paid-host block and use a private LiteLLM/compatible
   proxy, or allow named free-tier hosts with an explicit allowlist and owner approval.
2. **Embedding model:** choose a free/open embedding model and vector store that fits the
   Oracle ARM64 VM. No paid API.
3. **Memory scope:** confirm per-business and per-project isolation rules.
4. **Streaming:** confirm token streaming is required for M3, or whether mission-event
   streaming is enough for the first slice.
5. **C1 deployment semantics:** approve the rename to an approval-only state, or require a
   real deploy adapter in M8.
6. **M3 scope:** approve one small vertical slice first: provider route → fallback →
   persisted usage → streamed or non-streamed response → UI evidence.

No M3 code should start until the owner answers at least the provider-policy and embedding
questions. Everything else can proceed without new credentials.

---

## 9. Current next step

Step 0 is complete. The next milestone is **M3 — Real intelligence layer**, beginning with
the smallest verified slice:

- one provider-independent route with a registered free/compatible provider;
- deterministic fallback and bounded retries;
- persisted usage and budget guard;
- a behaviour test proving fallback and paid-host rejection;
- no production deploy, merge, external publish, or credential change.

Awaiting owner review and explicit approval to start M3.
