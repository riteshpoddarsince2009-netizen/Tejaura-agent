# TEJAURA Self-Evolution Engine — Phase 0 Architecture

**Status:** Phase 0 complete — discovery, reuse analysis, architecture, data model, API contract, governance, risks, and phased plan.
**Phase 1:** Implemented in `docs/tejaura-evolution/PHASE_1_IMPLEMENTATION.md` (read-only sensing).
**Phase 2-3:** Implemented in `docs/tejaura-evolution/PHASE_2_3_IMPLEMENTATION.md` (deterministic analysis, proposals, benchmark registry, sandbox experiments).
**Phase 4:** Implemented in `docs/tejaura-evolution/PHASE_4_IMPLEMENTATION.md` (owner approval requests, owner-only apply, application ledger, rollback artifacts).
**Phase 5:** Implemented in `docs/tejaura-evolution/PHASE_5_IMPLEMENTATION.md` (post-application monitoring, regression detection, owner-only rollback, pre-approved guardrail rollback, monitor trigger).
**Phase 6:** Implemented in `docs/tejaura-evolution/PHASE_6_IMPLEMENTATION.md` (capability registry and versions, measured model performance by task type, agent version benchmark gates, bounded router feedback).
**Phase 7:** Implemented in `docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md` (real acceptance workflow, desktop/mobile axe scans, screenshots, evidence bundle, verified local preview, runbook updates).
**Phase 8:** Implemented in `docs/tejaura-evolution/PHASE_8_MEMORY_AND_LESSONS.md` (lesson capture with evidence for failures, rejected approvals, and corrected retries; lesson-scoped retrieval before planning; scope TTLs; duplicate consolidation; one-way `MEMORY.md` and `USER.md` projection; scheduled consolidation job).
**Runtime changes in Phase 0:** None. Phase 0 did not change production code, configuration, permissions, or data.

---

## 1. Executive summary

TEJAURA already has most of the primitives a self-evolution engine needs:

- a bounded ReAct agent loop with steps, events, tool calls, and failure records;
- a mission compiler and mission runtime with plans, steps, approvals, and progress;
- a fail-closed container sandbox with no network by default;
- a local-only model router and lifecycle manager;
- structured, versioned context memory with local embeddings;
- a policy engine, approval service, and audit logger;
- an existing improvement record set for proposals, experiments, applications, and rollbacks.

The missing capability is the **closed loop**. Today the improvement surface accepts manually supplied scores, marks a passing experiment as approved, and has no automatic sensing, real benchmark execution, post-integration monitoring, capability registry, or evolution workspace.

Phase 0 therefore recommends an **additive evolution layer** built on the existing execution, sandbox, memory, policy, approval, and audit systems. It does not rebuild them.

The engine must be able to demonstrate this real sequence before it is called complete:

```
SENSE -> ANALYSE -> IDENTIFY -> PLAN -> EXPERIMENT -> EVALUATE
      -> APPROVE -> INTEGRATE -> MONITOR
```

Every step must read and write real records. No invented scores, no decorative charts, no auto-approval of production changes.

---

## 2. Evidence from the existing architecture

### 2.1 Agent framework and execution

| Area                  | Evidence                                                                         | Reuse decision                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Department agents     | `agents/agent-definitions.ts`, `agents/agent-types.ts`                           | Reuse definitions and tool/scope envelopes. Add evolution-specific roles only when a real need is detected.             |
| Delegation            | `agents/delegation-engine.ts`, `agents/delegation-types.ts`                      | Reuse bounded delegation and depth limits. Evolution agents must not create unrestricted hierarchies.                   |
| ReAct loop            | `control-plane/agent-loop/react-loop.ts`, `agent-loop-types.ts`                  | Reuse run/step/event records and the tool gateway for experiments.                                                      |
| Agent run persistence | `agent_runs`, `agent_steps`, `agent_events`, `tool_invocations` in migration 018 | Use as the primary sensing source for success, failure, latency, step count, and tool errors.                           |
| Sandbox               | `execution/container-sandbox-adapter.ts`, `execution/sandbox-policy.ts`          | Reuse the isolated container, non-root execution, read-only root, no network by default, and allowlisted test commands. |
| Execution engine      | `execution/agent-execution-engine.ts`                                            | Reuse job submission, policy evaluation, approvals, retries, and audit.                                                 |

### 2.2 Mission and task engine

| Area                | Evidence                                                                              | Reuse decision                                                                              |
| ------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Mission compiler    | `control-plane/missions/mission-compiler.ts`                                          | Reuse compiled plans, acceptance criteria, required capabilities, and approval checkpoints. |
| Mission runtime     | `control-plane/missions/mission-runtime.ts`                                           | Reuse step execution and progress.                                                          |
| Mission persistence | `missions`, `mission_steps`, `mission_events`, `mission_checkpoints` in migration 008 | Use mission outcomes and step failures as evolution signals.                                |
| Task orchestrator   | `control-plane/orchestrator/task-orchestrator.ts`                                     | Reuse task queue, retries, and approvals.                                                   |
| Triggers            | `control-plane/triggers/*`, migration 025                                             | Reuse cron/event triggers for periodic sensing and monitoring.                              |

### 2.3 Intelligence, models, and routing

| Area                 | Evidence                              | Reuse decision                                                                                                          |
| -------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Local model registry | `intelligence/model-registry/*`       | Reuse registered model metadata, compatibility status, and hardware requirements.                                       |
| Model router         | `intelligence/router/model-router.ts` | Reuse deterministic local-only routing. Add measured performance as an input, not a replacement for eligibility checks. |
| Lifecycle            | `intelligence/lifecycle/*`            | Reuse circuit breakers, concurrency capacity, and load/unload control.                                                  |
| Runtime              | `intelligence/runtime/*`              | Reuse controlled runtime endpoints and the endpoint guard.                                                              |
| Provider policy      | `intelligence/providers/*`            | Preserve `paid fallback = false`. No paid API may be introduced by the evolution engine.                                |

### 2.4 Memory and knowledge

| Area                      | Evidence                                                      | Reuse decision                                                      |
| ------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------- |
| Context service           | `control-plane/context/context-service.ts`                    | Reuse scoped, versioned memory with sensitivity and privacy checks. |
| Context schema            | `context_entries`, `context_embeddings` in migrations 008/016 | Reuse for lessons, decisions, and successful strategies.            |
| Embeddings                | `intelligence/memory/embedding-service.ts`                    | Reuse local embeddings only.                                        |
| Mission context snapshots | `MissionContextSnapshot` in `mission-types.ts`                | Reuse to connect an experiment to the evidence it saw.              |

Memory writes must stay selective. The engine should store a lesson only when it has a source, confidence, scope, and a reason to be reusable.

### 2.5 Governance, approvals, and audit

| Area              | Evidence                                      | Reuse decision                                                                          |
| ----------------- | --------------------------------------------- | --------------------------------------------------------------------------------------- |
| Policy catalog    | `core/policy/policy-evaluator.ts`             | Reuse. Add evolution actions with explicit scopes and environments.                     |
| Permission policy | `core/permissions/PERMISSION_POLICY.md`       | Reuse L0–L4 model, default deny, zero self-escalation, no self-approval, fail closed.   |
| Approvals         | `core/approvals/approval-service.ts`          | Reuse for owner decisions and single-use approval records.                              |
| Audit             | `core/audit/audit-logger.ts`                  | Keep audit as the canonical history. The workspace queries audit plus evolution tables. |
| Auth              | `control-plane/server/*` owner session guards | Reuse `requireOwnerAuth`.                                                               |

### 2.6 Existing improvement loop

| Area                | Evidence                                                                                 | Current limitation                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Improvement service | `control-plane/improvement/improvement-service.ts`                                       | Proposal, experiment, apply, and rollback exist, but scores are supplied by the caller. |
| Improvement schema  | migration 026 `improvement_proposals`, `experiments`, `change_applications`, `rollbacks` | No signal, finding, benchmark case, environment, monitor, or capability tables.         |
| Improvement routes  | `control-plane/server/business-ops-routes.ts` lines ~688–800                             | No sense, analyze, benchmark, request-approval, or monitor endpoints.                   |
| Improvement UI      | `src/components/BusinessOpsView.tsx` “Improvements” section                              | Manual form and list only. No experiment runner, evidence view, or evolution workspace. |
| Improvement tests   | `control-plane/tests/improvement.test.ts`                                                | Confirms manual scoring and owner-only apply. Does not exercise real experiments.       |

**Important defect to correct:** `ImprovementService.experiment()` currently changes a passing proposal to `approved`. Approval must be a separate owner decision after evaluation. The evolution engine must never treat a passing experiment as owner approval.

### 2.7 Metrics and observability

| Area                           | Evidence                                                               | Reuse decision                                                 |
| ------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------- |
| Metric definitions and samples | `control-plane/operations/metric-service.ts`, migration 019            | Reuse for business metrics and sourced samples.                |
| Quality states                 | `measured`, `estimated`, `unknown`, `not-connected`                    | Preserve. The evolution workspace must show the quality state. |
| Health and daily brief         | `control-plane/operations/health-service.ts`, `daily-brief-service.ts` | Reuse for operational context.                                 |

The existing metrics are business-oriented. Agent and model performance need new derived measures from real run data.

### 2.8 UI shell

| Area                   | Evidence                                                | Reuse decision                                              |
| ---------------------- | ------------------------------------------------------- | ----------------------------------------------------------- |
| Navigation             | `src/App.tsx` `PRIMARY_NAV`                             | Add one primary destination, `Evolution`, with hash routes. |
| Ledger/detail patterns | Projects, Agents, Audit, Billing, Agent Runs, Knowledge | Reuse the existing visual and interaction language.         |
| API client             | `src/api/client.ts`                                     | Add typed evolution methods.                                |
| E2E                    | `tests/control-plane-e2e/dashboard.spec.ts`             | Add evolution routes, detail selection, and axe coverage.   |

---

## 3. Gap analysis against the mission

| Mission requirement             | Existing support                                       | Gap                                                                             | Phase |
| ------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------- | ----- |
| 1. Intelligence evolution       | Local router, model registry, lifecycle                | No measured model performance by task type; router does not learn from outcomes | 6     |
| 2. Capability expansion         | Tool registry, skills, agent definitions               | No capability registry with health, reliability, cost, permissions, version     | 6     |
| 3. Evolving memory              | Context service, embeddings, lessons scope             | No automatic lesson extraction or relevance gate                                | 2     |
| 4. Performance intelligence     | Agent runs, steps, missions, tool invocations, metrics | No derived mission/agent/model performance view                                 | 1     |
| 5. Autonomous loop              | Triggers, agent loop, sandbox, approvals               | No sense/analyze/identify/plan/experiment/evaluate/monitor orchestration        | 1–5   |
| 6. Self-developing agents       | Agent definitions, delegation, benchmark schemas       | No agent versioning, benchmark gate, or validated registration flow             | 6     |
| 7. Self-optimising architecture | Sandbox, orchestrator, model router                    | No measurable architecture experiment or rollback artifact                      | 3–4   |
| 8. Safe experimentation         | Container sandbox, policy, audit                       | No benchmark case set, baseline snapshot, or experiment artifact                | 3     |
| 9. Owner authority              | Policy engine, approvals, audit                        | Passing experiment auto-approves; no explicit approval state                    | 4     |
| 10. Evolution workspace         | Existing shell and ledger patterns                     | No evolution API, overview, or history                                          | 1, 5  |
| 11. Implementation              | Existing services                                      | No additive schema, routes, UI, background workflow, tests                      | 1–7   |

---

## 4. Proposed architecture

### 4.1 Component map

```
Owner / cron trigger
        |
        v
EvolutionSenseService  --->  evolution_signals
        |                         (source, metric, severity, evidence)
        v
EvolutionAnalyzer  --------->  evolution_findings
        |                         (root cause, confidence, affected capability)
        v
EvolutionPlanner  ---------->  evolution_proposals
        |                         (expected benefit, risk, cost, experiment plan,
        |                          rollback plan, approval state)
        v
EvolutionExperimentRunner  ->  evolution_experiments
        |                         (baseline snapshot, candidate snapshot,
        |                          benchmark cases, metrics, guardrails, result)
        v
Owner approval  ------------>  ApprovalService + audit
        |
        v
EvolutionIntegrator  ------>  evolution_applications
        |                         (artifact type, artifact hash, rollback artifact)
        v
EvolutionMonitor  ---------->  evolution_monitor_checks
        |                         (baseline vs observed, window, status)
        v
Audit + Context lessons
```

### 4.2 Service responsibilities

**`EvolutionSenseService`**

- Read-only over existing records.
- Detects real weaknesses: repeated agent failures, tool denial spikes, mission step failures, budget exhaustion, high latency, model circuit openings, low benchmark scores, repeated owner corrections, and missing capabilities.
- Writes `evolution_signals` with source IDs and evidence.
- Never changes production state.

**`EvolutionAnalyzer`**

- Correlates signals into findings.
- Uses deterministic rules first. A local model may summarize evidence, but the finding must cite record IDs.
- Produces a root-cause hypothesis, confidence, affected capability, and suggested investigation.
- Never invents a score.

**`EvolutionPlanner`**

- Turns a finding into a proposal with expected benefit, cost, risk, experiment plan, benchmark cases, and rollback plan.
- Requires at least one evidence item.
- Sets status `proposed`, not `approved`.

**`EvolutionExperimentRunner`**

- Creates an isolated sandbox workspace.
- Runs the baseline and candidate against the same immutable benchmark cases.
- Records metrics, guardrails, sample size, confidence, artifact hashes, and result.
- Rejects on guardrail regression, insufficient sample, or no improvement.
- Never touches production data or secrets.

**`EvolutionApprovalGate`**

- Creates an `ApprovalService` request for changes that require elevated authority.
- Records the owner decision.
- A passing experiment alone never sets `approved`.

**`EvolutionIntegrator`**

- Applies only a registered, reversible artifact type.
- Requires an owner approval and a rollback artifact.
- Records the application and artifact hash.
- Does not perform production deploys, credential changes, or destructive operations.

**`EvolutionMonitor`**

- Compares post-integration observations with the approved baseline.
- Records `monitoring`, `verified`, or `regressed`.
- Can trigger a pre-approved rollback when a guardrail is breached.
- Writes a lesson to Context memory when the outcome is clear.

### 4.3 Background workflow

Reuse the existing `TriggerService`:

- `evolution_sense` — periodic read-only scan, default every 6 hours.
- `evolution_monitor` — post-application checks, default every hour while a monitor window is active.
- `evolution_analyze` — bounded analysis after a sensing batch, default every 6 hours.

Triggers remain disabled until the owner enables them. The kill switch pauses them. No trigger may call an owner-exclusive action.

---

## 5. Data model

All changes are additive. No existing table is dropped or renamed.

### 5.1 New tables

**`evolution_signals`**

```
signal_id TEXT PRIMARY KEY
owner_id TEXT NOT NULL
source_type TEXT NOT NULL          -- agent_run | mission | tool_invocation | model | metric | approval | owner_correction
source_id TEXT NOT NULL
metric_key TEXT NOT NULL
title TEXT NOT NULL
detail TEXT NOT NULL
severity TEXT NOT NULL             -- low | medium | high | critical
observed_value REAL
baseline_value REAL
sample_size INTEGER NOT NULL DEFAULT 0
evidence_json TEXT NOT NULL
dedupe_key TEXT NOT NULL
detected_at TEXT NOT NULL
status TEXT NOT NULL               -- open | acknowledged | resolved | dismissed
created_at TEXT NOT NULL
updated_at TEXT NOT NULL
UNIQUE (owner_id, dedupe_key)
```

**`evolution_findings`**

```
finding_id TEXT PRIMARY KEY
signal_id TEXT NOT NULL
owner_id TEXT NOT NULL
title TEXT NOT NULL
root_cause TEXT NOT NULL
confidence REAL NOT NULL
affected_capability TEXT
evidence_json TEXT NOT NULL
recommended_investigation TEXT NOT NULL
status TEXT NOT NULL               -- open | planned | dismissed
created_at TEXT NOT NULL
updated_at TEXT NOT NULL
FOREIGN KEY (signal_id) REFERENCES evolution_signals(signal_id) ON DELETE CASCADE
```

**`evolution_proposals`**

```
proposal_id TEXT PRIMARY KEY
owner_id TEXT NOT NULL
finding_id TEXT
legacy_proposal_id TEXT
title TEXT NOT NULL
problem TEXT NOT NULL
evidence_json TEXT NOT NULL
proposed_change TEXT NOT NULL
expected_benefit_json TEXT NOT NULL
experiment_plan_json TEXT NOT NULL
rollback_plan_json TEXT NOT NULL
risk_level TEXT NOT NULL             -- low | medium | high
cost_basis TEXT
status TEXT NOT NULL                 -- proposed | experimenting | evaluated
                                      -- awaiting_approval | approved | applied
                                      -- monitoring | verified | rejected | rolled_back
approval_id TEXT
created_at TEXT NOT NULL
updated_at TEXT NOT NULL
FOREIGN KEY (finding_id) REFERENCES evolution_findings(finding_id) ON DELETE SET NULL
```

**`evolution_benchmark_cases`**

```
case_id TEXT PRIMARY KEY
owner_id TEXT NOT NULL
name TEXT NOT NULL
task_type TEXT NOT NULL
input_json TEXT NOT NULL
acceptance_criteria_json TEXT NOT NULL
scoring_rubric_json TEXT NOT NULL
guardrails_json TEXT NOT NULL
source TEXT NOT NULL
version INTEGER NOT NULL DEFAULT 1
active INTEGER NOT NULL DEFAULT 1
created_at TEXT NOT NULL
```

**`evolution_experiments`**

```
experiment_id TEXT PRIMARY KEY
proposal_id TEXT NOT NULL
owner_id TEXT NOT NULL
environment TEXT NOT NULL          -- sandbox only for candidate execution
baseline_snapshot_json TEXT NOT NULL
candidate_snapshot_json TEXT NOT NULL
benchmark_case_ids_json TEXT NOT NULL
metrics_json TEXT NOT NULL
guardrails_json TEXT NOT NULL
sample_size INTEGER NOT NULL
confidence REAL
result TEXT NOT NULL               -- pending | passed | failed | rejected
artifact_path TEXT
artifact_hash TEXT
detail TEXT NOT NULL
started_at TEXT NOT NULL
finished_at TEXT
FOREIGN KEY (proposal_id) REFERENCES evolution_proposals(proposal_id) ON DELETE CASCADE
```

**`evolution_experiment_results`**

```
result_id TEXT PRIMARY KEY
experiment_id TEXT NOT NULL
case_id TEXT NOT NULL
baseline_output_json TEXT
candidate_output_json TEXT
baseline_score REAL
candidate_score REAL
guardrail_regression INTEGER NOT NULL DEFAULT 0
detail TEXT NOT NULL
created_at TEXT NOT NULL
FOREIGN KEY (experiment_id) REFERENCES evolution_experiments(experiment_id) ON DELETE CASCADE
```

**`evolution_capabilities`**

```
capability_id TEXT PRIMARY KEY
owner_id TEXT NOT NULL
key TEXT NOT NULL
name TEXT NOT NULL
category TEXT NOT NULL             -- reasoning | tool | integration | agent | workflow
status TEXT NOT NULL               -- proposed | experimental | active | degraded | retired
version INTEGER NOT NULL DEFAULT 1
health TEXT NOT NULL               -- unknown | healthy | degraded | failing
reliability REAL
cost_basis TEXT
permissions_json TEXT NOT NULL
last_verified_at TEXT
created_at TEXT NOT NULL
updated_at TEXT NOT NULL
UNIQUE (owner_id, key)
```

**`evolution_capability_versions`**

```
version_id TEXT PRIMARY KEY
capability_id TEXT NOT NULL
version INTEGER NOT NULL
definition_json TEXT NOT NULL
benchmark_score REAL
status TEXT NOT NULL
approved_by TEXT
created_at TEXT NOT NULL
FOREIGN KEY (capability_id) REFERENCES evolution_capabilities(capability_id) ON DELETE CASCADE
```

**`evolution_model_performance`**

```
performance_id TEXT PRIMARY KEY
owner_id TEXT NOT NULL
model_id TEXT NOT NULL
task_type TEXT NOT NULL
sample_size INTEGER NOT NULL
success_count INTEGER NOT NULL
failure_count INTEGER NOT NULL
success_rate REAL NOT NULL
avg_latency_ms REAL
avg_cost_basis TEXT
quality_score REAL
last_evaluated_at TEXT NOT NULL
UNIQUE (owner_id, model_id, task_type)
```

**`evolution_agent_versions`**

```
agent_version_id TEXT PRIMARY KEY
owner_id TEXT NOT NULL
agent_id TEXT NOT NULL
version INTEGER NOT NULL
definition_json TEXT NOT NULL
benchmark_score REAL
status TEXT NOT NULL               -- draft | benchmarked | approved | active | retired
approved_by TEXT
created_at TEXT NOT NULL
```

**`evolution_applications`**

```
application_id TEXT PRIMARY KEY
proposal_id TEXT NOT NULL
experiment_id TEXT NOT NULL
owner_id TEXT NOT NULL
applied_by TEXT NOT NULL
approved_by TEXT NOT NULL
approval_id TEXT NOT NULL
artifact_type TEXT NOT NULL
artifact_json TEXT NOT NULL
artifact_hash TEXT NOT NULL
rollback_artifact_json TEXT NOT NULL
monitor_window_hours INTEGER NOT NULL
monitor_status TEXT NOT NULL         -- pending | monitoring | verified | regressed
applied_at TEXT NOT NULL
status TEXT NOT NULL                 -- applied | rolled_back
FOREIGN KEY (proposal_id) REFERENCES evolution_proposals(proposal_id) ON DELETE CASCADE
FOREIGN KEY (experiment_id) REFERENCES evolution_experiments(experiment_id) ON DELETE CASCADE
```

**`evolution_monitor_checks`**

```
check_id TEXT PRIMARY KEY
application_id TEXT NOT NULL
owner_id TEXT NOT NULL
metric_key TEXT NOT NULL
baseline_value REAL
observed_value REAL
sample_size INTEGER NOT NULL
status TEXT NOT NULL               -- pending | passed | regressed | inconclusive
detail TEXT NOT NULL
checked_at TEXT NOT NULL
FOREIGN KEY (application_id) REFERENCES evolution_applications(application_id) ON DELETE CASCADE
```

### 5.2 Legacy improvement tables

Migration 026 created `improvement_proposals`, `experiments`, `change_applications`, and `rollbacks` with restrictive `CHECK` constraints. SQLite cannot widen a `CHECK` constraint in place without rebuilding the table.

The evolution engine therefore uses its own `evolution_*` tables and does **not** mutate the legacy status checks. The legacy tables remain readable for history and can be linked through `evolution_proposals.legacy_proposal_id`. A later cleanup migration may backfill legacy rows after the owner approves the migration plan.

This keeps Phase 1 additive and reversible: dropping the new tables restores the current behavior exactly.

### 5.3 Status model

`evolution_proposals.status`:

```
proposed -> experimenting -> evaluated -> awaiting_approval
         -> approved -> applied -> monitoring -> verified
         -> rejected | rolled_back | monitor_failed
```

Rules:

- `evaluated` means the experiment finished.
- `awaiting_approval` means the owner has a real approval request.
- `approved` requires an authenticated owner decision.
- `applied` requires a rollback artifact and an approval record.
- `monitoring` starts after application or an inconclusive check.
- `verified` requires a post-integration check with real samples.
- `monitor_failed` means the monitor detected a regression.
- `rolled_back` requires an owner rollback or an owner-approved auto-rollback policy.

---

## 6. API contract

All routes use the existing owner session and `{ ok: true, data }` / `{ ok: false, code, error }` envelope.

| Method | Route                                                         | Scope                  | Purpose                                                                                         |
| ------ | ------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------- |
| GET    | `/api/evolution/overview`                                     | `governance:read`      | Capability summary, open weaknesses, active experiments, pending approvals, recent applications |
| GET    | `/api/evolution/signals`                                      | `governance:read`      | List signals with evidence                                                                      |
| POST   | `/api/evolution/sense`                                        | `governance:write`     | Run a bounded read-only sensing pass                                                            |
| GET    | `/api/evolution/signals/:id`                                  | `governance:read`      | Signal detail with evidence                                                                     |
| GET    | `/api/evolution/findings`                                     | `evolution:read`       | List findings                                                                                   |
| POST   | `/api/evolution/analyze`                                      | `evolution:propose`    | Analyze open signals into findings                                                              |
| GET    | `/api/evolution/proposals`                                    | `evolution:read`       | List evolution proposals with evidence and status                                               |
| POST   | `/api/evolution/proposals`                                    | `evolution:propose`    | Create a proposal from a finding                                                                |
| POST   | `/api/evolution/proposals/:id/experiment`                     | `evolution:experiment` | Run an isolated benchmark experiment                                                            |
| GET    | `/api/evolution/experiments/:id`                              | `evolution:read`       | Experiment detail and per-case results                                                          |
| POST   | `/api/evolution/proposals/:id/request-approval`               | `evolution:propose`    | Create an owner approval request                                                                |
| POST   | `/api/evolution/proposals/:id/apply`                          | `improvement:apply`    | Owner-only integration with rollback artifact                                                   |
| GET    | `/api/evolution/applications/:id`                             | `governance:read`      | Application detail with monitor checks                                                          |
| GET    | `/api/evolution/applications/:id/monitor-checks`              | `governance:read`      | Monitor check history                                                                           |
| POST   | `/api/evolution/applications/:id/monitor`                     | `governance:write`     | Run post-integration checks                                                                     |
| POST   | `/api/evolution/applications/:id/rollback`                    | `governance:write`     | Owner-only rollback, or pre-approved guardrail rollback                                         |
| GET    | `/api/evolution/capabilities`                                 | `governance:read`      | Capability registry                                                                             |
| GET    | `/api/evolution/capabilities/:id`                             | `governance:read`      | Capability detail with versions                                                                 |
| POST   | `/api/evolution/capabilities`                                 | `governance:write`     | Owner-only capability registration                                                              |
| POST   | `/api/evolution/capabilities/:id/versions`                    | `governance:write`     | Owner-only version creation                                                                     |
| POST   | `/api/evolution/capabilities/:id/versions/:versionId/promote` | `governance:write`     | Owner-only promotion                                                                            |
| GET    | `/api/evolution/models`                                       | `governance:read`      | Measured model performance                                                                      |
| POST   | `/api/evolution/models/performance`                           | `governance:write`     | Owner-only measurement ingestion                                                                |
| GET    | `/api/evolution/agents`                                       | `governance:read`      | Agent versions                                                                                  |
| GET    | `/api/evolution/agents/:id`                                   | `governance:read`      | Agent version detail                                                                            |
| POST   | `/api/evolution/agents`                                       | `governance:write`     | Owner-only draft registration                                                                   |
| POST   | `/api/evolution/agents/:id/benchmark`                         | `governance:write`     | Owner-only benchmark evidence                                                                   |
| POST   | `/api/evolution/agents/:id/promote`                           | `governance:write`     | Owner-only promotion                                                                            |

### 6.1 New policy actions

Phase 1 uses the existing owner RBAC permissions (`governance:read` and `governance:write`). The evolution-specific policy actions below are reserved for later phases.

| Action                 | Autonomy | Scope                  | Environment             | Owner exclusive |
| ---------------------- | -------- | ---------------------- | ----------------------- | --------------- |
| `evolution:read`       | L0       | `evolution:read`       | sandbox, local, staging | No              |
| `evolution:propose`    | L1       | `evolution:propose`    | sandbox, local, staging | No              |
| `evolution:experiment` | L2       | `evolution:experiment` | sandbox                 | No              |
| `evolution:monitor`    | L0       | `ops:monitor`          | sandbox, local, staging | No              |
| `evolution:apply`      | L4       | `improvement:apply`    | local, production       | Yes             |
| `evolution:rollback`   | L4       | `improvement:apply`    | local, production       | Yes             |

The existing `improvement:apply` action may be reused for apply and rollback. If so, the evolution service must still record the evolution-specific artifact and monitor state.

---

## 7. Experiment isolation design

1. **Case snapshot** — freeze benchmark cases, acceptance criteria, rubric, and guardrails at experiment start.
2. **Baseline** — run the current approved capability or configuration against the cases. Record outputs and scores.
3. **Candidate** — run the proposed change in a fresh container workspace with no production secrets and no network by default.
4. **Same cases** — baseline and candidate see identical inputs and time limits.
5. **Deterministic scoring first** — exact match, schema validation, test pass/fail, latency, and cost.
6. **Local judge only when necessary** — use a registered local model with a fixed rubric, multiple samples, and a recorded rationale. No paid API.
7. **Guardrails** — security, privacy, permission, and regression checks. Any guardrail regression fails the experiment.
8. **Minimum evidence** — at least 30 real cases and confidence at least 0.95, matching the existing service constraint.
9. **Artifacts** — store workspace path, artifact hash, command output, and a redacted diff.
10. **Cleanup** — remove the sandbox workspace after recording hashes and results.
11. **No auto-promotion** — a passing experiment moves to `awaiting_approval`, not `approved`.

If the experiment performs worse, the proposal is `rejected` or remains `experimenting` for a revised plan. No production change occurs.

---

## 8. Owner authority and governance

### 8.1 Allowed without owner approval

- Read performance records.
- Detect signals.
- Analyze weaknesses.
- Generate findings and proposals.
- Create sandbox prototypes inside authorized workspaces.
- Run approved benchmark tests.
- Compare results.
- Recommend changes.
- Run read-only monitoring.

### 8.2 Owner approval required

- Production code changes.
- Security policy changes.
- Permission escalation.
- New external integrations with credentials or sensitive data.
- Significant resource or budget increases.
- Production deployments.
- Destructive operations.
- Any apply or rollback of a production-affecting change.

### 8.3 Hard invariants

- No agent may modify its own permissions, policy, or governance records.
- No agent may approve its own proposal.
- No experiment may access production secrets.
- No experiment may use a paid AI API.
- No evolution trigger may call an owner-exclusive action.
- No workspace number may be shown without a source, sample size, and quality state.
- No “improvement” may be marked applied without a passing experiment, an owner approval, and a rollback artifact.

---

## 9. Evolution workspace

Add one primary destination, **Evolution**, with hash routes:

```
#/evolution
#/evolution/signals
#/evolution/proposals
#/evolution/proposals/<id>
#/evolution/experiments/<id>
#/evolution/capabilities
#/evolution/models
#/evolution/agents
#/evolution/history
```

### 9.1 Overview

- System capability health, with measured/unknown labels.
- Open weaknesses, ranked by evidence and impact.
- Active experiments and their sample sizes.
- Proposals awaiting owner approval.
- Recently applied changes and monitor status.
- Rejected experiments and rollback history.
- “No measured data yet” empty states instead of placeholder scores.

### 9.2 Interaction pattern

Reuse the existing ledger/detail pattern:

- left: selectable signals, proposals, experiments, capabilities, or agent versions;
- right: sticky detail pane with evidence, baseline/candidate comparison, guardrails, approval state, and audit links;
- actions only where the actor has authority;
- owner-only actions show an explicit confirmation step.

### 9.3 Visual constraints

- Same Obsidian Instrument tokens and typography as the rest of TEJAURA.
- No traditional admin dashboard clutter.
- No decorative charts without data.
- Every metric shows its source and sample size.
- Mobile: ledger stacks above detail; axe scan required.

---

## 10. Phased implementation plan

### Phase 0 — Discovery and architecture (complete)

Deliverables:

- this document;
- reuse and gap analysis;
- data model and API contract;
- governance and isolation design;
- phased plan and risks;
- baseline test evidence.

No runtime changes.

### Phase 1 — Evolution foundation and read-only sensing (implemented)

- Add migration 030 with signals, findings, evolution proposals, benchmark cases, evolution experiments, evolution applications, capabilities, model performance, and monitor checks.
- Implement `EvolutionSenseService` over real agent, mission, tool, and model records.
- Add `GET /api/evolution/overview`, `GET /api/evolution/signals`, `POST /api/evolution/sense`.
- Add Evolution workspace overview and signal ledger/detail.
- Add tests for signal detection from real run records.
- No experiments, no apply.

### Phase 2 — Analysis and proposal generation (implemented)

- Implement deterministic analyzer and optional local-model summarizer.
- Generate findings with cited evidence.
- Extend proposals with expected benefit, cost, experiment plan, and rollback plan.
- Add lessons to Context memory only when relevance and confidence pass a gate.
- Add tests for evidence citation and rejection of unsupported findings.

### Phase 3 — Real isolated experiments (implemented)

- Implement benchmark case registry and experiment runner.
- Run baseline and candidate in the container sandbox.
- Record per-case results, metrics, guardrails, sample size, and artifact hashes.
- Reject failed or guardrail-regressing candidates.
- Add tests that run a real sandbox benchmark and reject a worse candidate.

### Phase 4 — Approval and integration (implemented)

- Create an ApprovalService request for evaluated proposals.
- Keep `awaiting_approval` distinct from `approved`.
- Implement owner-only apply with a rollback artifact.
- Record application, artifact hash, and approval ID.
- Add tests that an agent cannot apply and an owner can.

### Phase 5 — Monitoring and rollback (implemented)

- Implement post-integration monitor checks against real post-apply signals.
- Add `evolution_monitor` trigger and kill-switch behavior.
- Mark `verified`, `regressed`, or `inconclusive`.
- Implement owner-only rollback and pre-approved guardrail rollback.
- Add tests for regression detection and rollback.

### Phase 6 — Capability, model, and agent evolution (implemented)

- Add capability registry and versions.
- Add measured model performance by task type.
- Add agent versioning and benchmark gates.
- Feed measured performance into routing as a bounded tie-breaker.
- Add tests for capability health and model selection from measured results.
- Add owner-only promotion, previous-active retirement, and benchmark evidence columns.

### Phase 7 — Hardening and evidence (implemented)

- End-to-end acceptance workflow test.
- Desktop and mobile axe scans.
- Screenshots and verified preview URL.
- Benchmark evidence bundle.
- Update `AGENTS.md`, API docs, and operator runbook.
- Owner review before any production change.

Evidence:

- `docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md`
- `docs/tejaura-evolution/evidence/phase-7-evidence.json`
- `docs/tejaura-evolution/screenshots/phase-7-*.png`
- `control-plane/tests/evolution-routes.test.ts` — acceptance workflow test
- `tests/control-plane-e2e/dashboard.spec.ts` — desktop/mobile axe and registry scans

---

## 11. Acceptance criteria mapping

| #   | Acceptance step                              | Planned implementation          | Planned test                                                                     |
| --- | -------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| 1   | Detect an actual performance weakness        | Phase 1 `EvolutionSenseService` | `evolution senses repeated agent failures from real runs`                        |
| 2   | Explain the weakness using evidence          | Phase 2 analyzer                | `evolution finding cites source run ids and sample size`                         |
| 3   | Generate an improvement proposal             | Phase 2 planner                 | `evolution proposal includes benefit, risk, cost, and rollback plan`             |
| 4   | Run an isolated experiment                   | Phase 3 experiment runner       | `evolution experiment runs baseline and candidate in sandbox`                    |
| 5   | Evaluate results against a baseline          | Phase 3 evaluator               | `evolution experiment records per-case baseline and candidate scores`            |
| 6   | Reject a failed improvement                  | Phase 3 guardrail logic         | `evolution rejects a candidate that regresses a guardrail`                       |
| 7   | Submit a successful improvement for approval | Phase 4 approval gate           | `evolution passing experiment enters awaiting_approval, not approved`            |
| 8   | Integrate an approved change                 | Phase 4 integrator              | `owner applies an approved change with a rollback artifact`                      |
| 9   | Verify the improvement after integration     | Phase 5 monitor                 | `evolution monitor verifies an applied change against baseline`                  |
| 10  | Maintain a complete audit history            | All phases                      | `evolution audit contains sense, experiment, approval, apply, monitor, rollback` |

Phase 7 executes steps 1-10 in one real workflow test:
`acceptance: real workflow from sensing to rollback leaves a complete audit trail` in
`control-plane/tests/evolution-routes.test.ts`. The test asserts the full audit event sequence,
including `evolution.change.rolled_back`.

---

## 12. Risks and mitigations

| Risk                               | Impact                                  | Mitigation                                                                                    |
| ---------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------- |
| Fake or decorative metrics         | Loss of trust, false improvement claims | Require source IDs, sample size, quality state, and measured timestamps.                      |
| Experiment escapes isolation       | Security incident                       | Reuse fail-closed container sandbox, no network, no production secrets, allowlisted commands. |
| Benchmark overfitting              | False confidence                        | Version cases, hold out cases, rotate cases, record case hashes.                              |
| LLM judge bias                     | Wrong accept/reject                     | Deterministic scoring first; local judge only with rubric and multiple samples.               |
| Auto-approval regression           | Owner authority bypass                  | Separate `awaiting_approval`; owner-only apply; tests for agent denial.                       |
| Migration failure                  | Data loss or startup failure            | Additive migration, migration test, backup before apply, rollback SQL.                        |
| Background job load                | Slow host                               | Bounded windows, sample limits, trigger enablement, kill switch.                              |
| Approval fatigue                   | Owner ignores proposals                 | Batch low-risk proposals, rank by impact, show concise evidence.                              |
| Router feedback loop               | Model monoculture                       | Cap performance weight; keep eligibility and hardware checks first.                           |
| Memory pollution                   | Bad lessons reused                      | Relevance/confidence gate, scope, expiry, owner review for sensitive lessons.                 |
| Paid API leakage                   | Violates hard constraint                | Local-only registry, endpoint guard, tests that reject paid hosts.                            |
| Production change without approval | Governance breach                       | `improvement:apply` L4, owner session, rollback artifact, audit.                              |

---

## 13. Phase 0 verification

Commands used for discovery were read-only (`find`, `grep`, `sed`, `ls`). No application code, migration, configuration, or production data was changed.

Baseline from the current working tree:

- `npm run lint` — pass
- `npm test` — 299 tests, 289 pass, 10 skipped, 0 fail
- `npm run test:e2e:control-plane` — 16 passed
- `npm run build` — pass

These are the pre-evolution baseline. Phase 1 must keep them green.

---

## 14. Decisions required before Phase 1

1. Approve the additive migration 030 scope.
2. Approve the new evolution policy actions and scopes.
3. Confirm the default sensing window and trigger cadence (proposed: 6 hours).
4. Confirm the benchmark case source and holdout policy.
5. Confirm which capability artifact types may be integrated in Phase 4.
6. Confirm that Phase 1 remains read-only and cannot apply changes.

Until these are approved, no evolution migration, route, trigger, or UI should be merged.
