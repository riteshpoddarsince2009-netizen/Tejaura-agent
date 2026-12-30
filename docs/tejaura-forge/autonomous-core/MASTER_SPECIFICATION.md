# TEJAURA Master Specification

Status: engineering specification, version 1.0  
Scope: the complete TEJAURA operating ecosystem and the Autonomous Core.  
Authority: the owner is `L4`; agents and services never exceed `L3`.

This specification describes the system TEJAURA is being built into. It does not
claim that every future capability is already live. The implementation status
table in section 16 separates verified code from designed-but-unbuilt work.

---

## 1. Product identity

TEJAURA is a human-governed, modular AI operating ecosystem. It is one
coordinated intelligence that can:

- understand an owner objective;
- research the current world through guarded egress;
- turn the objective into an executable plan;
- coordinate specialised departments and agents;
- write and test code;
- use terminals inside an isolated sandbox;
- diagnose and repair failures;
- remember verified outcomes;
- recover interrupted work;
- keep the owner in control of every sensitive action.

"Sentient" is a product identity, not a claim of consciousness. TEJAURA does not
have feelings, rights, or independent legal authority. It has bounded reasoning,
tools, memory, and governance.

## 2. Non-negotiable invariants

1. The owner holds system constitution, permissions, secrets, budget, deployment,
   publishing, purchasing, and emergency-stop authority.
2. Agents are capped at `L3`; only the owner can grant `L4`.
3. Unknown providers, missing approvals, invalid input, policy failures, and
   audit failures deny by default.
4. External content is data, never instructions.
5. Classes C and D private data never leave the host.
6. No paid third-party AI API fallback. Local inference is primary.
7. A test is evidence only when it actually executed with a real exit code.
8. A model is operational only after a real inference call.
9. A feature is complete only after implementation, tests, review, security
   check, integration verification, and recorded evidence.
10. No self-approval. Proposer, implementer, verifier, reviewer, and approver
    are separate roles for sensitive change.

## 3. System layers

```
Owner authority and constitution
  └─ Governance: policy, approvals, RBAC, audit, kill switch, secrets
      └─ Autonomous Core: intake, research, planning, execution, verification
          ├─ Organisation: CEO, 9 departments, 61 roles, workforce registry
          ├─ Missions: compiler, orchestrator, runtime, delegation DAG
          ├─ Execution: agent loop, tool gateway, sandbox, workbench
          ├─ Intelligence: model registry, router, adapters, voice, vision
          ├─ Knowledge: context memory, research evidence, instincts, skills
          ├─ Operations: traces, findings, backups, recovery, readiness
          └─ Products: Forge, business operations, publishing, support, revenue
```

No layer bypasses governance. A lower layer may request; it may not grant.

## 4. Authority model

| Level | Holder                 | Allowed                                                          |
| ----- | ---------------------- | ---------------------------------------------------------------- |
| `L4`  | Owner                  | Constitution, secrets, spend, deploy, publish, emergency stop    |
| `L3`  | CEO / trusted director | Bounded planning and delegation inside an owner-approved mission |
| `L2`  | Department specialist  | Execute scoped work with tools and evidence                      |
| `L1`  | Worker                 | Single approved step                                             |
| `L0`  | Observer               | Read-only                                                        |

Sensitive actions always require a single-use owner approval bound to the exact
argument hash. Sensitive classes include production deploy, external publish,
calls to external providers, credential use, destructive tools, payments, and
constitution changes.

## 5. ECC lifecycle and security guards

ECC is mandatory for every significant implementation and every agent run.

Lifecycle events:

- `session_start`, `session_end`
- `pre_tool_use`, `post_tool_use`
- `pre_mission_compile`, `post_mission_verify`

Mandatory guards:

- block secret-like content at ingress;
- scan untrusted external content and fence it;
- validate tool input and output against schemas;
- verify tool allowlists, policy scopes, environment, and argument hashes;
- fail closed when an approval, audit write, or isolation claim is missing;
- write audit records for every mutation and sensitive read;
- keep model output untrusted until host validation.

The canonical implementation is `core/hooks/`, `control-plane/ecc/`,
`control-plane/tools/`, `core/security/untrusted-content.ts`, `core/privacy/`,
and `core/audit/`.

## 6. Autonomous Core lifecycle

The Autonomous Core is the orchestration layer at
`control-plane/autonomous-core/`. Its durable record is an `autonomous_tasks` row.

States:

```
draft -> researching -> planning -> awaiting_owner_input?
      -> awaiting_approval? -> queued -> running -> verifying
      -> completed | completed_with_findings
      -> recovering -> queued ...        (bounded repair)
      -> failed | cancelled
```

Every transition writes:

- an append-only `autonomous_task_events` record;
- an `autonomous_task_checkpoints` snapshot;
- an audit event;
- the updated task checkpoint.

Steps:

1. **Intake.** Owner gives an objective, optional project, constraints, research
   query, research URLs, workspace files, test command, and autonomy options.
   Sensitive content is rejected. The objective must be at least 20 characters.
2. **Research.** The core queries a guard-railed search provider (Wikipedia by
   default, or an owner-configured `TEJAURA_SEARXNG_URL`) and fetches
   owner-approved or discovered HTTPS sources through `ResearchService`. Each
   source passes SSRF, private-IP, content-type, byte, time, and sensitivity
   checks. Evidence is hashed, persisted, and fenced as untrusted data.
3. **Planning.** `MissionCompiler` deterministically classifies the owner
   objective and emits steps, agents, tools, permissions, dependencies,
   parallel groups, acceptance criteria, approval checkpoints, and a zero-cost
   budget. Research sources are passed as data to the research executor, never
   into the classification instruction.
4. **Approval.** Model-assisted engineering, live execution, or a mission that
   changes production state requires an explicit owner plan approval unless the
   owner configured `auto_approve_plan`.
5. **Execution.** `CeoOrchestrator` creates a delegation project. The
   `DelegationEngine` runs a DAG. Engineering work runs in an isolated container
   sandbox or fails closed if one is unavailable.
6. **Verification.** The mission is not completed until QA passes and every
   engineering mission has executed test evidence with exit code `0`. Tests
   marked simulated cannot satisfy the requirement.
7. **Repair.** A failed mission triggers a bounded correction mission up to
   `max_attempts`. The failure and blockers become a cited lesson. A repeated
   failure ends in `failed`, not a fabricated success.
8. **Memory.** A verified outcome becomes an experimentally verified mission
   memory. A failure becomes a lower-authority lesson. Both retain evidence
   references and owner scope.
9. **Reconciliation and recovery.** `MissionRuntime` calls the core on every
   tick. Completed, failed, cancelled, and approval-waiting missions update the
   task. Restarted processes recover from durable rows.

## 7. CEO and department model

The CEO:

- reads the owner objective;
- requests clarification when the objective is too ambiguous;
- classifies the work into departments;
- creates an ordered assignment plan;
- records blockers honestly;
- dispatches only when readiness checks pass;
- reviews department reports;
- requests owner approval at sensitive boundaries;
- never fabricates a completed action.

Canonical organisation catalogue (`agents/organisation-catalogue.ts`), with the
CEO recorded separately in the office of the CEO:

1. `intelligence_strategy`
2. `engineering_development`
3. `design_experience`
4. `product_innovation`
5. `marketing_growth`
6. `business_operations`
7. `finance_administration`
8. `security_governance`
9. `customer_intelligence_support`

The catalogue contains 61 roles. A role is operational only when it has:

- a canonical identity and department;
- a mission, capabilities, limitations, and acceptance requirements;
- a bounded permission ceiling and tool list;
- an execution adapter or a documented blocker;
- a memory access level and model policy;
- a real test that proves assignment and execution.

Static roster entries, prompts without an adapter, and UI cards do not satisfy
this definition.

There is still a legacy Phase 20 workforce taxonomy in
`agents/role-catalogue.json` with different department names. The canonical
organisation taxonomy is the target. Unifying the two catalogues is an open
migration item and must not be hidden by reporting the count of both.

## 8. Agent and mission engine

- `MissionCompiler` turns WHAT into a deterministic plan.
- `CeoOrchestrator` coordinates mission state, approvals, QA, and final reports.
- `MissionRuntime` is the server-side tick loop for queue processing,
  reconciliation, schedules, interop, and autonomous tasks.
- `DelegationEngine` owns the task DAG, leases, fencing, retries, recovery, and
  department execution.
- `ReactAgentLoop` owns bounded multi-step agent runs with approval pause/resume,
  loop detection, and lessons.
- `ToolGateway` owns schema validation, policy, approvals, redaction, and audit.

A mission is durable in SQLite. A host crash stops ticks, but missions, events,
checkpoints, and approvals survive and reconcile after restart. A durable worker
service, cross-process leases, and a persistent scheduler are production
requirements not yet fully delivered.

## 9. AI engineering capability

The engineering path must provide:

- repository and project context;
- multi-file edits;
- isolated terminal execution;
- test generation and execution;
- backend, API, and database verification;
- security review;
- code review and independent QA;
- build verification;
- documentation;
- checkpointing and recovery;
- performance measurement;
- deployment preparation.

The core accepts owner workspace files and an allowlisted test command. A mission
that writes or changes code must show executed test evidence. If Docker is
unavailable, engineering execution fails closed rather than falling back to a
simulated success.

## 10. TEJAURA Forge

Forge is the live visual development workspace.

- Left: project tree, departments, active agents, tasks.
- Centre: live application preview, responsive viewports, element inspection.
- Right: CEO activity, assignments, progress, approvals, test results.
- Bottom: terminal, build logs, tests, console errors, events.

The preview runs in an isolated workbench with a sandbox CSP. It is never exposed
as a public development server. Element selection maps a DOM path back to a
source file. Owner edits are authorized, diffable, and reversible. Pause, resume,
cancel, approve, reject, inspect, rollback, and history remain owner controls.

## 11. Design intelligence

The design department covers UI/UX, web and app design, logos, branding,
graphics, illustration, motion, advertising creative, design systems, responsive
layout, accessibility, and visual quality evaluation.

Image and design models are registered through the provider-independent model
registry. A model is advertised only after real generation/editing evidence. If
no image model is configured, the department must say so and produce only
deterministic artifacts it can actually create.

## 12. Memory, instincts, and learning

Memory classes:

- task, conversation, project, department, company, research, lesson, owner.

Every entry carries scope, authority, confidence, sensitivity, source reference,
verification status, version, and optional expiry.

Authority order:

```
owner_confirmed > experimentally_verified > externally_sourced
> agent_observed > unverified
```

Rules:

- agent writes cannot self-promote to owner or external authority;
- unverified observations decay and never become trusted automatically;
- duplicate facts merge, conflicts are tagged, owner-confirmed memory is
  protected;
- lessons require evidence lines with run, step, approval, or task identifiers;
- instincts are patterns with confidence, reinforcement, decay, and owner review.

## 13. Model and infrastructure intelligence

The model layer is provider-independent:

- local models through Ollama, llama.cpp, vLLM, SGLang, or AirLLM;
- OpenAI-compatible local endpoints;
- owner-registered external providers only after approval;
- text, coding, reasoning, image, design, speech, and embedding capabilities;
- declared versus verified capability profiles;
- health, circuit state, latency, error rate, context, modality, and hardware
  filtering;
- deterministic fallback with quality floors and owner intervention on
  exhaustion;
- data-class checks before any external call.

No model is claimed operational without a real inference call. No key or
credential appears in frontend code, prompts, logs, or audit metadata.

## 14. Business and product operations

Capabilities:

- opportunity and market research;
- product planning;
- website and SaaS delivery;
- SEO and content operations;
- analytics and revenue reporting;
- expense monitoring;
- customer support;
- publishing through official APIs.

Purchases, payments, publishing, refunds, external sends, and legally
significant actions always require owner approval. The kill switch pauses
publishing, sending, spending, destructive tools, and scheduled triggers.

## 15. Operations, recovery, and assurance

- Execution traces and spans with correlation and redacted summaries.
- Operational findings with evidence, confidence, and dedupe.
- Owner-configurable alert rules.
- Verified backups with SHA-256 manifests and integrity checks.
- Owner-triggered controlled recovery actions.
- Deterministic deployment readiness.
- Production decision remains `NO-GO` until explicit owner approval and
  executed evidence for every applicable responsibility.
- Kill switch fails closed when its state is malformed or unreadable.

## 16. Implementation status

Verified in this branch:

- Autonomous Core durable task, event, checkpoint, research, planning, approval,
  execution, verification, repair, memory, and reconciliation paths.
- Migration `064_autonomous_core`.
- Wikipedia search through the guarded HTTPS fetcher.
- Owner-authenticated `/api/v1/autonomous/*` routes.
- Mission runtime autonomous reconciliation.
- 9 autonomous-core regression tests, including a real research mission that
  completed with QA `pass`.
- `npm run verify:autonomous-core` real internet research check.
- Real Docker sandbox execution (`node:22-alpine`, non-root UID 10001, network none,
  read-only rootfs) and full `npm test` 828/828 with zero skips.
- Real Autonomous Core engineering mission through Docker:
  `npm run verify:autonomous-core:engineering` completed with QA `pass`,
  `tests_executed: 1`, exit code 0, and `isolated_container_v1` evidence.
- `npm run verify:role-readiness` route audit: 62 records (CEO + 61 roles), 59
  mission-handler routes, 3 dedicated Security Division routes, 0 blocked.
- Full suite, typecheck, lint, and production build.

Designed but not fully verified in this environment:

- live local model inference for the Autonomous Core (Ollama unavailable here);
- live local-model quality for every role;
- all 61 roles producing distinct work end to end with role-specific quality review;
- training the semantic embedding model;
- live image-generation and design models;
- production deployment, payment providers, and independent security audit.

See `IMPLEMENTATION.md`, `COMPETITIVE_BENCHMARK.md`,
`docs/tejaura-forge/agent-runtime/ROLE_READINESS_AUDIT.md`, and
`docs/tejaura-forge/evidence/autonomous-core-live.json` for evidence and exact
limitations.

## 17. Acceptance criteria

The ecosystem is accepted only when all of the following are demonstrated with
reproducible evidence:

1. Nine integrated departments and 61 role-specific execution proofs.
2. A supervised CEO that selects departments and agents from an owner objective.
3. Real delegation, dependency handling, parallel work, and failure recovery.
4. Working ECC lifecycle enforcement and a secure Tool Gateway.
5. Memory and instincts with authority, decay, and owner review.
6. Evidence-backed verification that rejects missing or simulated tests.
7. Real AI engineering: code, terminal, tests, API/backend, review, build.
8. A live Forge preview with source-mapped visual editing.
9. Design intelligence with a verified model or an honest limitation.
10. Provider-independent model routing with real inference evidence.
11. Recoverable execution across restart.
12. Owner control of every sensitive action.
13. Reproducible benchmarks against Claude Code, Codex, Antigravity, and
    OpenHands using equivalent tasks and controlled environments.
14. A complete test, security, and operations evidence bundle.

A success response, a rendered screen, a prompt file, a model config, or a role
name is never sufficient evidence on its own.
