# TEJAURA — Next Execution Handoff

**Prepared:** 2026-12-23  
**Target branch reviewed:** `control-panel-prototype`  
**Reviewed head:** `3c21781bd37825ffe1ff61492b4eb8f68f1c226b`  
**Purpose:** Turn the repository's remaining gaps into a dependency-ordered execution plan. This is a handoff/specification, not a claim that the work has been implemented.

## 1. Current verified baseline

- The working implementation is on `control-panel-prototype`; do not treat `main` as the current baseline.
- PR #5 is open and unmerged: https://github.com/riteshpoddarsince2009-netizen/Tejaura-ecosystem-/pull/5
- The latest checked branch CI had two successful jobs: typecheck/unit/build and browser interaction/accessibility.
- Agent runtime status records Phases 0–22 as implemented to varying degrees. This does **not** mean every external integration or physical deployment has been verified.
- Workforce registry contains 61 role definitions across 9 departments. It is not 61 concurrently running agents. Ten leadership roles are seeded; specialist agents are activated on demand.
- `models.json` and `local-models.json` were empty in the checked branch snapshot. Do not claim the chosen Qwen/DeepSeek/FLUX models are registered or compatible until tested.
- Production status remains **NO-GO**. Staging is conditional.

## 2. Non-negotiable execution rules

1. Preserve the existing owner authentication, RBAC, approval, audit, vault, budget and emergency-stop boundaries.
2. Agents may propose permissions and actions; they may not grant themselves authority.
3. Never place API keys, tokens, passwords, recovery codes, private keys or provider credentials in source, logs, test fixtures, screenshots or committed evidence.
4. Every external integration must use the existing Secret Vault / connection registry and the Tool Gateway. No direct provider calls from UI components or agents.
5. Every feature needs tests and an evidence record. A skipped, mocked, simulated or unexecuted test is not a pass.
6. Do not register a model as `verified` based only on its name, model card or successful download. Record hardware, runtime, quantization, context, memory, latency and actual inference evidence.
7. Do not merge PRs, deploy production, publish externally, connect real payment flows or spend money without explicit owner approval.
8. Keep the phone as the owner control device. Heavy model inference and sandbox execution belong on approved remote/GPU compute, not the 6 GB phone.

## 3. Execution order

### Workstream A — Close the Phase 2.4 contract blockers

**Priority: P0; do this before extending chat/conversation APIs.**

The independent Phase 2.4 review found six high-severity contract gaps. Resolve them before Phase 2.5:

- **H1 — SSE side effects:** A `GET` stream must not start model inference or mutate state. Start inference through an authenticated, CSRF-protected `POST` command; the stream only observes an already-created run.
- **H2 — Assistant-message lifecycle:** Define and implement one consistent transaction model for pending, streaming, terminal, failed and cancelled assistant messages. API responses, persistence and event order must agree.
- **H3 — Schema/concurrency:** Wire `version`, `subject_type` and `subject_id` into actual record types and SQL read/write paths. Enforce optimistic concurrency at the storage boundary.
- **H4 — Approval reason:** Persist `decision_reason` separately from the original request reason. Do not overwrite the requester's reason when an owner decides.
- **H5 — Client concurrency headers:** Extend the frontend API client to send `If-Match` and `Idempotency-Key`, and read `ETag`. Add conflict and replay tests.
- **H6 — Migration ownership:** Assign the idempotency/artifact migration to a named rollout step, with forward migration, rollback/restore strategy and tests.

**Acceptance:** contract tests cover every state transition; stale writes return a defined conflict; idempotent retries return the original operation; approval reasons remain separately queryable; GET stream is read-only; migrations pass on both a fresh and an existing database.

### Workstream B — Complete API/Conversation integration

**Priority: P1; depends on A.**

Implement in small slices:

1. Conversation and message routes with owner-scoped access.
2. Create-run command with explicit mission scope and approval state.
3. Read-only event stream with reconnect cursor, heartbeat, terminal event and bounded retention.
4. Message persistence and cancellation.
5. Project/work-item read models and agent detail surfaces.
6. Vault metadata routes only; never return secret values to the browser.

**Acceptance:** unauthenticated, cross-owner, stale-version, duplicate-idempotency and invalid-state requests all fail closed. Browser tests cover refresh, reconnect, cancellation, error and offline behavior.

### Workstream C — Model registry and router truthfulness

**Priority: P1; can proceed in parallel with B only as isolated registry work.**

- Define a strict model record: provider/runtime, model ID, source, license, weights format, quantization, required RAM/VRAM/disk, context limit, supported tasks, capabilities, checksum, status and test evidence.
- Keep `planned`, `downloaded`, `loadable`, `smoke-tested`, `benchmarked` and `verified` as distinct statuses.
- Populate the registry only with models actually available to the project and accurate metadata. Do not infer hardware compatibility.
- Add capability-based routing for reasoning, coding, research, evaluation and lightweight tasks.
- If no compatible model is available, return `unavailable` or `queued`; never silently use a paid provider.
- Enforce data classification before external routing. C/D data or missing classification must remain local/blocked according to policy.

**Acceptance:** tests prove that unverified, disabled, incompatible and paid models cannot be selected; offline workers produce explicit unavailable states; every routing decision is audited. Physical GPU/AirLLM remains blocked until a real target worker is available and measured.

### Workstream D — Tool Gateway and connector lifecycle

**Priority: P1; depends on A and existing policy contracts.**

- Make the gateway the only route for browser, GitHub, database, cloud, design and external API tools.
- Require a typed manifest, schema validation, scoped grant, environment, owner approval where required, budget check and audit envelope.
- Add egress allowlists outside the agent process; deny private IPs, redirects outside allowlists and unapproved downloads.
- Keep connector credentials vault-only; inject them just-in-time and redact all errors/logs.
- Separate read scopes from write scopes. Publishing, billing, production deploy and permission changes remain owner-only.
- Add connector health, revoke, rotate and disconnect flows.

**Acceptance:** no grant/expired grant/wrong project/invalid arguments/blocked egress all deny; no credential appears in logs or responses; revocation prevents subsequent calls; all calls produce evidence and audit events.

### Workstream E — Workforce registry and real agent activation

**Priority: P2; depends on B–D.**

- Keep the 61-role catalogue as a role catalogue; do not mislabel it as 61 live agents.
- Each employee instance must have a passport, department, supervisor, model capability, tool grants, memory scope, autonomy ceiling, assignment, health and review record.
- Start with one real specialist workflow (for example, research → evidence bundle → independent review). Prove the full path before activating more roles.
- Enforce the default active-specialist cap and show active/idle/blocked/retired states in owner UI.
- CEO and department directors can plan and delegate, but cannot grant permissions, approve their own work, merge or deploy.

**Acceptance:** one specialist completes a bounded real task with evidence; no self-grant; no cross-project memory; owner can pause/revoke; reviewer is independent of implementer.

### Workstream F — Runtime completeness

**Priority: P2.**

- Domain pack playbooks/KPIs/views: either implement their runtime behavior with tests, or explicitly freeze them as metadata-only and hide misleading “active” affordances.
- Add service-worker HTTP cache assertions; ensure private `/api/` responses are never cached.
- Run all Docker-dependent tests on a Docker-capable isolated runner.
- Verify trigger daemon supervision, restart recovery, persistent storage and external uptime monitoring before calling it always-on.
- Complete Android APK build/sign/install/device QA and Electron packaging/OS QA only on suitable build hosts.

### Workstream G — Release security and operations

**Priority: P0 for production; staging remains restricted until evidence is complete.**

- Independent security review by a reviewer who did not implement the controls.
- Docker isolation tests: non-root, read-only filesystem, dropped capabilities, no-new-privileges, network denial, resource limits, image digest verification and cleanup.
- Production edge: TLS, HSTS, CSP, secure cookie settings, origin/CSRF checks and rate limits.
- Backup/restore drill with off-host copy, checksum/integrity verification, retention and documented key recovery.
- Audit tamper-evidence or external anchoring; append-only local files alone are not tamper-proof.
- Decide and document encryption at rest for SQLite, artifacts, backups and offline device snapshots.
- Verify secret rotation, worker token rotation and incident response.
- Production deployment remains blocked until every release condition is evidenced and owner-approved.

## 4. CI changes required

The current checked CI proves typecheck/unit/build and browser interaction/accessibility. It does not by itself prove the complete release matrix.

Add separate jobs where runner capabilities permit:

- dependency/SCA and secret scanning;
- complete `test:qa` suite;
- control-plane Playwright suite;
- Python worker tests;
- Docker isolation suite on a dedicated Docker-capable runner;
- migration tests against fresh and upgrade databases;
- artifact/evidence validation (reject skipped tests labelled pass);
- build provenance and pinned image digest checks.

Keep hardware/GPU, Android physical device and independent human security review as explicitly external/manual gates. Never fabricate CI green for checks that did not run.

## 5. Definition of done

A work item is done only when:

- code is committed to a non-main working branch;
- typecheck, focused tests and relevant full tests pass;
- browser/API behavior is tested where applicable;
- security and permission regression tests pass;
- raw evidence is stored with commit SHA, environment and command;
- docs and status tables match the actual implementation;
- limitations and skipped tests are visible;
- an independent reviewer checks high-impact changes;
- owner approval is recorded for L4 changes.

## 6. Immediate next milestone

**M1: Phase 2.4 remediation + contract freeze.** Do not start additional UI features or activate more agents until H1–H6 are closed. This is the smallest dependency-correct step that prevents building chat, mission and agent surfaces on contradictory API/data contracts.

## 7. Execution access limitation observed

The GitHub integration returned HTTP 403 `Resource not accessible by integration` when attempting to create a branch from the verified working head. No source change, branch, commit or PR was created by this handoff. Continue implementation through an authorised repository writer (for example, the project's configured OpenHands/GitHub workflow) and verify the resulting commit and CI before marking any item complete.
