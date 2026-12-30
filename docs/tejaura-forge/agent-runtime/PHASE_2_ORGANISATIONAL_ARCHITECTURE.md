# Phase 2 — Organisational architecture and agent contracts

**Status:** DESIGN ONLY. No runtime implementation, no migrations, no new agent executors, and no destructive changes.

This package defines the target organisation, contracts and boundaries required before Phase 3. It assumes the owner approved the requested taxonomy by issuing the instruction to proceed to the next phase. The design is additive and reversible.

## 0. Decision record

| Decision                | Value                                                                          |
| ----------------------- | ------------------------------------------------------------------------------ |
| Target organisation     | 9 departments, 61 departmental agents, plus a separate CEO                     |
| Current catalogue       | 61 roles including the CEO, across 9 different departments                     |
| Canonical source        | One new agent registry; existing catalogues become adapters/aliases            |
| CEO position            | Separate `ceo` record above the 61; not counted in the 61                      |
| Department chiefs       | The first role in each of the 9 departments                                    |
| Implementation approach | Additive registry + runtime bindings; no big-bang rename and no 61 empty files |
| Missing roles           | Visible as `unimplemented`; never presented as running                         |
| Owner authority         | L4 only; agents remain capped at L3                                            |
| Paid APIs               | Forbidden; local-first only                                                    |

### Why this is not a rename-only exercise

The current catalogue and the requested catalogue are not the same shape. The current 61 includes the CEO and nine directors. The requested 61 are departmental agents and the CEO is additional. Mapping current directors to requested chiefs therefore creates a 62nd record. That record must be explicit, not hidden.

The repository also contains a third taxonomy in `docs/tejaura-forge/AGENT_CAPABILITY_AND_PERMISSION_MODEL.md`, which proposes 12 departments. Phase 2 selects the owner-requested 9-department model as the target and records the older proposal as superseded for this workstream.

## 1. Target organisation

```text
TEJAURA OWNER (L4)
  └── CEO (`ceo`, separate from the 61)
        ├── Intelligence & Strategy (7)
        ├── Engineering & Development (8)
        ├── Design & Experience (6)
        ├── Product & Innovation (6)
        ├── Marketing & Growth (7)
        ├── Business & Operations (7)
        ├── Finance & Administration (6)
        ├── Cybersecurity, Ethical Hacking & Governance (7)
        └── Customer Intelligence & Support (7)
```

The CEO is the only agent that reports directly to the owner. Department chiefs report to the CEO. Specialists report to their chief. Reviewers report findings to the chief and to the CEO when independence or escalation requires it.

## 2. Department contracts

Each department is a logical boundary, not a permanently running process. A department may have zero active agents. Activation is on demand and capability-bound.

| Department ID                   | Name                                        | Chief                        | Agents | Mission                                                                                                                              |
| ------------------------------- | ------------------------------------------- | ---------------------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------ |
| `intelligence_strategy`         | Intelligence & Strategy                     | `chief_intelligence_officer` |      7 | Strategic intelligence, market research, opportunity discovery, competitive analysis, business intelligence and continuous learning. |
| `engineering_development`       | Engineering & Development                   | `chief_technology_officer`   |      8 | Software architecture, backend/frontend/full-stack engineering, AI/ML integration, DevOps and infrastructure.                        |
| `design_experience`             | Design & Experience                         | `chief_design_officer`       |      6 | UI/UX, visual systems, brand identity, design research and design quality.                                                           |
| `product_innovation`            | Product & Innovation                        | `chief_product_officer`      |      6 | Product planning, product research, innovation discovery, feature prioritisation and roadmap management.                             |
| `marketing_growth`              | Marketing & Growth                          | `chief_marketing_officer`    |      7 | SEO, content strategy, social strategy, growth, conversion optimisation and brand marketing.                                         |
| `business_operations`           | Business & Operations                       | `chief_operating_officer`    |      7 | Business development, automation, workflow management, project coordination, revenue strategy and partnerships.                      |
| `finance_administration`        | Finance & Administration                    | `chief_financial_officer`    |      6 | Financial analysis, budgeting, revenue tracking, accounting, reporting and administration.                                           |
| `security_governance`           | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer`     |      7 | Authorised security testing, application security, defence, audit, compliance and risk management.                                   |
| `customer_intelligence_support` | Customer Intelligence & Support             | `chief_customer_officer`     |      7 | Support, customer experience, customer research, feedback analysis, knowledge management and success.                                |

### 2.1 Department interface

```ts
interface DepartmentContract {
  department_id: DepartmentId;
  name: string;
  chief_agent_id: AgentId;
  specialist_agent_ids: AgentId[];
  mission_types: MissionType[];
  allowed_tool_ids: ToolId[];
  permission_ceiling: PermissionScope[];
  max_active_agents: number;
  monthly_budget_usd: number;
  review_agent_ids: AgentId[];
  escalation_agent_id: AgentId;
  status: DepartmentStatus;
}

interface DepartmentAssignment {
  assignment_id: string;
  mission_id: string;
  department_id: DepartmentId;
  chief_agent_id: AgentId;
  objective: string;
  acceptance_criteria: string[];
  constraints: string[];
  depends_on: string[];
  priority: number;
  deadline_at: string | null;
  budget: { max_cost_usd: 0; paid_api_allowed: false };
  approval_checkpoints: ApprovalCheckpoint[];
}

interface DepartmentReport {
  assignment_id: string;
  department_id: DepartmentId;
  chief_agent_id: AgentId;
  status: "finished" | "partial" | "blocked" | "failed";
  outputs: EvidenceRef[];
  child_task_ids: string[];
  unresolved_findings: FindingRef[];
  escalations: EscalationRef[];
  cost_usd: 0;
  finished_at: string | null;
}
```

A department chief may decompose an assignment into specialist tasks, but may not widen a specialist's permission, tool grant, model policy or memory access. Those are registry/owner decisions.

## 3. Canonical agent contract

Every one of the 61 departmental agents and the separate CEO uses one contract. No role is represented only by a prompt file.

```ts
interface AgentContract {
  agent_id: AgentId;
  name: string;
  department_id: DepartmentId | "office_of_the_ceo";
  role: string;
  mission: string;
  system_instructions: string;
  capabilities: CapabilityId[];
  limitations: string[];
  model_assignment: {
    policy: ModelPolicy;
    preferred_model_ids: string[];
    fallback_model_ids: string[];
    required: boolean;
    max_context_tokens: number;
    max_output_tokens: number;
    allow_paid_api: false;
  };
  tool_grants: Array<{
    tool_id: ToolId;
    scopes: PermissionScope[];
    environment: "sandbox" | "local" | "staging" | "production";
    max_calls_per_task: number;
    requires_approval: boolean;
  }>;
  permission_scope: {
    max_autonomy: "L0" | "L1" | "L2" | "L3";
    allowed_actions: ActionId[];
    forbidden_actions: ActionId[];
    environments: Environment[];
  };
  memory_access: MemoryAccessLevel;
  reports_to: AgentId | "owner";
  runtime_binding: RuntimeBinding;
  input_schema: string;
  output_schema: string;
  acceptance_requirements: string[];
  status: AgentLifecycleStatus;
  version: number;
  performance: AgentPerformance;
  error_history: AgentErrorRef[];
}

type MemoryAccessLevel = "none" | "task" | "project" | "department" | "company" | "owner";
type RuntimeBinding =
  "mission_handler" | "agent_loop" | "security_division" | "workforce_only" | "unimplemented";
type AgentLifecycleStatus =
  | "registered"
  | "configured"
  | "available"
  | "running"
  | "executing"
  | "finished"
  | "failed"
  | "blocked"
  | "retired";
```

### 3.1 System instruction template

Each agent receives a role-specific instruction generated from the contract, not the current generic prompt.

```text
You are {name}, the {role} in {department_name}.
Mission: {mission}.
You may use only these tools: {tool_ids}.
You may act only within these permissions: {allowed_actions}.
You may read memory at this level: {memory_access}.
You report to {reports_to}.
You must not grant permissions, approve your own work, publish externally, deploy to production, spend money, or access secrets.
If a required model, tool, runtime or approval is unavailable, return blocked with the exact reason.
Return a structured result matching {output_schema}.
```

The exact wording is part of the agent version. Changing it creates a new version and requires the normal review path.

### 3.2 Runtime bindings

| Binding             | Execution engine                                      | Use                                            |
| ------------------- | ----------------------------------------------------- | ---------------------------------------------- |
| `mission_handler`   | `DelegationEngine` deterministic handler              | Existing bounded mission roles                 |
| `agent_loop`        | `ReactAgentLoop` + `RouterAgentBrain` + `ToolGateway` | Model/tool-using knowledge and analysis roles  |
| `security_division` | `SecurityDivisionService`                             | Red, blue and auditor roles                    |
| `workforce_only`    | Workforce registry/assignments only                   | Chiefs until department routing is implemented |
| `unimplemented`     | None                                                  | Honest state for a role that is not built      |

An `unimplemented` role cannot receive execution tasks. It may appear in the registry and receive owner assignments only if the assignment is explicitly labelled as non-executing.

## 4. Agent lifecycle

The same vocabulary is used by the registry, API, UI and audit.

| Status       | Meaning                                                                      |
| ------------ | ---------------------------------------------------------------------------- |
| `registered` | Definition exists; nothing is configured or running.                         |
| `configured` | Model/tool/runtime bindings are declared and valid.                          |
| `available`  | Required model, tools and runtime are reachable and policy preflight passes. |
| `running`    | Agent process/loop is active but not executing a task.                       |
| `executing`  | Agent holds a task lease and is producing output.                            |
| `finished`   | Task or run ended with accepted output.                                      |
| `failed`     | Task or run ended with an error.                                             |
| `blocked`    | A required model, tool, runtime, approval or dependency is unavailable.      |
| `retired`    | Owner removed the agent from service; history remains.                       |

A definition alone is `registered`, never `active`. The current UI's honest “catalogue of 61 roles, not 61 running agents” statement must remain true.

## 5. 61 departmental agents and separate CEO

`Target binding` is the intended execution adapter. `Phase` is the implementation phase. Current implementation status is in the Phase 1 audit.

|   # | Agent ID                     | Name                                     | Department                                  | Reports to                   | Target binding      | Phase |
| --: | ---------------------------- | ---------------------------------------- | ------------------------------------------- | ---------------------------- | ------------------- | ----: |
|   1 | `chief_intelligence_officer` | Chief Intelligence Officer               | Intelligence & Strategy                     | `ceo`                        | `workforce_only`    |     3 |
|   2 | `strategic_planning`         | Strategic Planning Agent                 | Intelligence & Strategy                     | `chief_intelligence_officer` | `agent_loop`        |     5 |
|   3 | `business_intelligence`      | Business Intelligence Agent              | Intelligence & Strategy                     | `chief_intelligence_officer` | `mission_handler`   |     4 |
|   4 | `opportunity_research`       | Opportunity Research Agent               | Intelligence & Strategy                     | `chief_intelligence_officer` | `agent_loop`        |     5 |
|   5 | `market_research`            | Market Research Agent                    | Intelligence & Strategy                     | `chief_intelligence_officer` | `agent_loop`        |     5 |
|   6 | `competitive_analysis`       | Competitive Analysis Agent               | Intelligence & Strategy                     | `chief_intelligence_officer` | `agent_loop`        |     5 |
|   7 | `continuous_learning`        | Continuous Learning & Intelligence Agent | Intelligence & Strategy                     | `chief_intelligence_officer` | `agent_loop`        |     6 |
|   8 | `chief_technology_officer`   | Chief Technology Officer                 | Engineering & Development                   | `ceo`                        | `workforce_only`    |     3 |
|   9 | `software_architect`         | Software Architect Agent                 | Engineering & Development                   | `chief_technology_officer`   | `agent_loop`        |     5 |
|  10 | `backend_engineer`           | Backend Engineer Agent                   | Engineering & Development                   | `chief_technology_officer`   | `agent_loop`        |     4 |
|  11 | `frontend_engineer`          | Frontend Engineer Agent                  | Engineering & Development                   | `chief_technology_officer`   | `agent_loop`        |     4 |
|  12 | `full_stack_developer`       | Full-Stack Developer Agent               | Engineering & Development                   | `chief_technology_officer`   | `mission_handler`   |     4 |
|  13 | `ai_ml_engineer`             | AI/ML Engineer Agent                     | Engineering & Development                   | `chief_technology_officer`   | `agent_loop`        |     5 |
|  14 | `devops_engineer`            | DevOps Engineer Agent                    | Engineering & Development                   | `chief_technology_officer`   | `agent_loop`        |     4 |
|  15 | `infrastructure_engineer`    | Infrastructure Engineer Agent            | Engineering & Development                   | `chief_technology_officer`   | `agent_loop`        |     4 |
|  16 | `chief_design_officer`       | Chief Design Officer                     | Design & Experience                         | `ceo`                        | `workforce_only`    |     3 |
|  17 | `ui_designer`                | UI Designer Agent                        | Design & Experience                         | `chief_design_officer`       | `agent_loop`        |     4 |
|  18 | `ux_designer`                | UX Designer Agent                        | Design & Experience                         | `chief_design_officer`       | `mission_handler`   |     4 |
|  19 | `visual_designer`            | Visual Designer Agent                    | Design & Experience                         | `chief_design_officer`       | `agent_loop`        |     5 |
|  20 | `brand_identity`             | Brand Identity Agent                     | Design & Experience                         | `chief_design_officer`       | `agent_loop`        |     5 |
|  21 | `design_research`            | Design Research Agent                    | Design & Experience                         | `chief_design_officer`       | `agent_loop`        |     5 |
|  22 | `chief_product_officer`      | Chief Product Officer                    | Product & Innovation                        | `ceo`                        | `workforce_only`    |     3 |
|  23 | `product_manager`            | Product Manager Agent                    | Product & Innovation                        | `chief_product_officer`      | `mission_handler`   |     5 |
|  24 | `product_research`           | Product Research Agent                   | Product & Innovation                        | `chief_product_officer`      | `agent_loop`        |     5 |
|  25 | `product_strategy`           | Product Strategy Agent                   | Product & Innovation                        | `chief_product_officer`      | `agent_loop`        |     5 |
|  26 | `innovation`                 | Innovation Agent                         | Product & Innovation                        | `chief_product_officer`      | `agent_loop`        |     5 |
|  27 | `product_roadmap`            | Product Roadmap Agent                    | Product & Innovation                        | `chief_product_officer`      | `mission_handler`   |     5 |
|  28 | `chief_marketing_officer`    | Chief Marketing Officer                  | Marketing & Growth                          | `ceo`                        | `workforce_only`    |     3 |
|  29 | `seo_specialist`             | SEO Specialist Agent                     | Marketing & Growth                          | `chief_marketing_officer`    | `mission_handler`   |     4 |
|  30 | `content_strategist`         | Content Strategist Agent                 | Marketing & Growth                          | `chief_marketing_officer`    | `agent_loop`        |     4 |
|  31 | `social_media_strategist`    | Social Media Strategist Agent            | Marketing & Growth                          | `chief_marketing_officer`    | `mission_handler`   |     4 |
|  32 | `growth_marketing`           | Growth Marketing Agent                   | Marketing & Growth                          | `chief_marketing_officer`    | `agent_loop`        |     5 |
|  33 | `conversion_optimisation`    | Conversion Optimisation Agent            | Marketing & Growth                          | `chief_marketing_officer`    | `agent_loop`        |     5 |
|  34 | `brand_marketing`            | Brand Marketing Agent                    | Marketing & Growth                          | `chief_marketing_officer`    | `agent_loop`        |     5 |
|  35 | `chief_operating_officer`    | Chief Operating Officer                  | Business & Operations                       | `ceo`                        | `workforce_only`    |     3 |
|  36 | `business_development`       | Business Development Agent               | Business & Operations                       | `chief_operating_officer`    | `agent_loop`        |     4 |
|  37 | `business_automation`        | Business Automation Agent                | Business & Operations                       | `chief_operating_officer`    | `mission_handler`   |     5 |
|  38 | `workflow_manager`           | Workflow Manager Agent                   | Business & Operations                       | `chief_operating_officer`    | `mission_handler`   |     5 |
|  39 | `project_manager`            | Project Manager Agent                    | Business & Operations                       | `chief_operating_officer`    | `mission_handler`   |     5 |
|  40 | `revenue_strategy`           | Revenue Strategy Agent                   | Business & Operations                       | `chief_operating_officer`    | `agent_loop`        |     5 |
|  41 | `partnership_research`       | Partnership Research Agent               | Business & Operations                       | `chief_operating_officer`    | `agent_loop`        |     4 |
|  42 | `chief_financial_officer`    | Chief Financial Officer                  | Finance & Administration                    | `ceo`                        | `workforce_only`    |     3 |
|  43 | `financial_analyst`          | Financial Analyst Agent                  | Finance & Administration                    | `chief_financial_officer`    | `agent_loop`        |     5 |
|  44 | `budget_management`          | Budget Management Agent                  | Finance & Administration                    | `chief_financial_officer`    | `agent_loop`        |     5 |
|  45 | `revenue_analyst`            | Revenue Analyst Agent                    | Finance & Administration                    | `chief_financial_officer`    | `agent_loop`        |     5 |
|  46 | `accounting`                 | Accounting Agent                         | Finance & Administration                    | `chief_financial_officer`    | `agent_loop`        |     5 |
|  47 | `administration`             | Administration Agent                     | Finance & Administration                    | `chief_financial_officer`    | `agent_loop`        |     5 |
|  48 | `chief_security_officer`     | Chief Security Officer                   | Cybersecurity, Ethical Hacking & Governance | `ceo`                        | `workforce_only`    |     3 |
|  49 | `red_team_ethical_hacker`    | Red Team & Ethical Hacker Agent          | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer`     | `security_division` |     4 |
|  50 | `blue_team_defence`          | Blue Team & Defence Agent                | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer`     | `security_division` |     4 |
|  51 | `application_security`       | Application Security Agent               | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer`     | `mission_handler`   |     4 |
|  52 | `security_auditor`           | Security Auditor Agent                   | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer`     | `security_division` |     4 |
|  53 | `compliance`                 | Compliance Agent                         | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer`     | `agent_loop`        |     5 |
|  54 | `risk_management`            | Risk Management Agent                    | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer`     | `agent_loop`        |     5 |
|  55 | `chief_customer_officer`     | Chief Customer Officer                   | Customer Intelligence & Support             | `ceo`                        | `workforce_only`    |     3 |
|  56 | `customer_support`           | Customer Support Agent                   | Customer Intelligence & Support             | `chief_customer_officer`     | `mission_handler`   |     4 |
|  57 | `customer_experience`        | Customer Experience Agent                | Customer Intelligence & Support             | `chief_customer_officer`     | `agent_loop`        |     5 |
|  58 | `customer_research`          | Customer Research Agent                  | Customer Intelligence & Support             | `chief_customer_officer`     | `agent_loop`        |     5 |
|  59 | `feedback_analysis`          | Feedback Analysis Agent                  | Customer Intelligence & Support             | `chief_customer_officer`     | `agent_loop`        |     5 |
|  60 | `knowledge_management`       | Knowledge Management Agent               | Customer Intelligence & Support             | `chief_customer_officer`     | `agent_loop`        |     6 |
|  61 | `customer_success`           | Customer Success Agent                   | Customer Intelligence & Support             | `chief_customer_officer`     | `agent_loop`        |     5 |
|   — | `ceo`                        | Chief Executive Officer                  | Office of the CEO                           | `owner`                      | `mission_handler`   |     3 |

**Count check:** 61 departmental agents in the table, plus `ceo` as a separate record. The CEO is not counted in the 61.

## 6. CEO coordination

The CEO is a coordinator, not an unrestricted executor.

### 6.1 Mission flow

```text
Owner mission
  → CEO validates objective, constraints, acceptance criteria and budget
  → CEO selects one or more departments
  → CEO creates department-level DAG
  → Department chief creates specialist DAG
  → Specialists execute bounded tasks
  → QA / security / auditor verify independently
  → Department chief consolidates and reports
  → CEO consolidates cross-department result
  → Owner reviews and approves sensitive outcomes
```

### 6.2 CEO routing algorithm

1. Parse objective, constraints, acceptance criteria and requested outputs.
2. Determine mission type and required capabilities.
3. Select departments by declared `mission_types` and capability match.
4. Select chiefs, not individual specialists, for the first hop.
5. Create department assignments with dependencies and priorities.
6. Require at least one independent reviewer for material outputs.
7. If a required capability is missing, mark the branch `blocked` or ask the owner; do not invent an agent.
8. If departments disagree, escalate to the CEO; if still unresolved or sensitive, escalate to the owner.

The current deterministic regex planner is a fallback, not the target router. The target router must be capability-based and traceable.

## 7. Task orchestration

### 7.1 Task node

```ts
interface TaskNode {
  task_id: string;
  mission_id: string;
  department_id: DepartmentId;
  agent_id: AgentId;
  action: ActionId;
  title: string;
  description: string;
  input: Record<string, unknown>;
  depends_on: string[];
  priority: number;
  deadline_at: string | null;
  approval_required: boolean;
  approval_checkpoint: ApprovalCheckpoint | null;
  max_retries: number;
  timeout_ms: number;
  acceptance_criteria: string[];
  status: TaskStatus;
}
```

### 7.2 Reuse

The existing `delegation_tasks` table already supports dependencies, priority, deadlines, leases, retries, cancellation, quarantine and approvals. Phase 3 adds `department_id` and a canonical `agent_id` binding rather than creating a second queue.

### 7.3 Failure rules

- A failed dependency blocks dependants; it does not silently skip them.
- A retry uses the same agent unless the owner explicitly reassigns.
- Unknown execution outcome is quarantined; it is never automatically requeued.
- A missing model/tool/runtime is `blocked`, not `failed` with a fake result.
- Cross-department conflict escalates to the CEO; sensitive conflict escalates to the owner.

## 8. Agent communication

Add structured messages rather than free-form chat.

```ts
interface AgentMessage {
  message_id: string;
  mission_id: string;
  task_id: string | null;
  from_agent_id: AgentId;
  to_agent_id: AgentId;
  type: "request" | "result" | "review" | "escalation" | "decision" | "conflict";
  payload: Record<string, unknown>;
  correlation_id: string;
  created_at: string;
  payload_hash: string;
}
```

Rules:

- A message must follow the reporting hierarchy or an explicitly approved review edge.
- A message cannot grant permissions, approvals or new tool access.
- Review messages must come from an independent reviewer.
- Conflict messages are visible to the CEO and, when sensitive, the owner.
- Secrets and sensitive data are blocked or redacted before storage.

## 9. Memory architecture

### 9.1 Access levels

| Level        | Read                                                            | Write                            |
| ------------ | --------------------------------------------------------------- | -------------------------------- |
| `none`       | No memory retrieval                                             | No memory writes                 |
| `task`       | Current task context                                            | Task-scoped observations         |
| `project`    | Project and task context                                        | Project/task observations        |
| `department` | Department, project and task context                            | Department observations          |
| `company`    | Company, business and project context                           | Company-scoped observations      |
| `owner`      | All non-restricted memory; restricted only with owner authority | Owner/rules memory only by owner |

Existing `ContextService` scopes, sensitivity classes, verification states, TTLs, consolidation and projection are reused. The missing piece is an explicit per-agent access level and enforcement before retrieval.

### 9.2 Evidence and memory are separate

- Memory is recalled context, not proof.
- Evidence is source-backed and immutable; corrections create new versions.
- A model confidence is not evidence.
- Research evidence uses the existing `ResearchService` truth classes.
- Owner statements prove owner intent, not external facts.

### 9.3 Vector retrieval

Reuse `context_embeddings` and `EmbeddingService`. The current local provider is a deterministic hash n-gram vector, not a learned semantic model. Do not describe it as semantic-model quality. A local learned embedding provider can be added later behind the same interface.

## 10. Continuous learning architecture

Reuse `control-plane/evolution`, `control-plane/skills`, `control-plane/improvement` and Context lessons.

```text
real run / failure / review
  → signal
  → finding
  → knowledge candidate
  → proposal
  → experiment (container sandbox)
  → independent QA / security review
  → owner approval when sensitive
  → apply
  → monitor
  → rollback on regression
```

Agents may propose instruction, skill, cadence and capability changes. They may not change their own permissions, model policy, tool grants, security policy or production code. Those require review and owner approval.

### 10.1 Ethical-hacker learning

Add a security knowledge loop on top of the existing security division:

- Owner-approved source ingestion: CVE databases, vendor advisories, OWASP, responsible-disclosure reports.
- Knowledge records: vulnerability class, affected technology, root cause, detection method, remediation, source and retrieval time.
- Historical comparison: previous findings, false positives, missed detections and retest outcomes.
- Test-case proposals: new defensive checks and detection rules, reviewed before use.
- Controlled testing only: scope manifest, ownership proof, signed authorization, time window, rate limit, lab mode and emergency stop.
- No autonomous exploitation, persistence, data extraction or scope bypass.

The production scanner remains fail-closed until an authorized scanner is configured.

## 11. Security and permission boundaries

| Boundary            | Rule                                                                          |
| ------------------- | ----------------------------------------------------------------------------- |
| Owner authority     | L4 only; agents capped at L3.                                                 |
| Default policy      | Deny unknown actions, tools, providers and environments.                      |
| Self-permission     | Agents cannot grant or widen their own permissions.                           |
| Self-approval       | Agents cannot approve their own work or review their own output.              |
| Production deploy   | Owner approval plus assurance evidence and artifact hash.                     |
| Payments            | Explicit owner approval.                                                      |
| External publishing | Explicit owner approval; draft-only by default.                               |
| Security testing    | Explicit scope authorization, ownership proof, time window and rate limit.    |
| Secrets             | Never in prompts, messages, memory or logs; use the vault and redaction.      |
| Data classes        | Class C/D stay local; class D is blocked even locally where policy requires.  |
| Audit               | Every material action writes an audit event; audit failure denies the action. |

### 11.1 Permission resolution order

1. Owner session and L4 authority.
2. Agent registry permission ceiling.
3. Department contract ceiling.
4. Task action and environment.
5. Tool grant and tool policy.
6. Approval requirement and single-use consumption.
7. Data-class and secret checks.
8. Audit write.

Any failed step denies. There is no “continue with warning” path for a sensitive action.

## 12. Monitoring and status

The dashboard must aggregate from real stores, not definitions.

| Field                   | Source                                               |
| ----------------------- | ---------------------------------------------------- |
| Registered agents       | Canonical registry                                   |
| Configured agents       | Registry bindings + validation                       |
| Available agents        | Model/tool/runtime health probes                     |
| Running agents          | Active agent loop/run records                        |
| Executing agents        | Task leases in `executing` state                     |
| Finished/failed/blocked | Task/run terminal states                             |
| Department status       | Aggregated from member agents and active assignments |
| Current missions        | Mission store                                        |
| Agent performance       | Task/run metrics + independent reviews               |
| Model usage             | Router/provider usage records                        |
| Resource consumption    | Runtime/hardware metrics                             |
| Security alerts         | Security division and audit                          |
| Learning activity       | Evolution/skills/improvement                         |
| Approvals               | Approval service                                     |
| Execution logs          | Audit, task events, agent runs                       |

A role with only a definition is `registered`. It must never be counted as active.

## 13. Migration and rollout

Additive only. No destructive rename and no table replacement.

### 13.1 New migration family (Phase 3, after migration 49)

- `agent_registry` — canonical 61 + CEO records, versioned.
- `department_registry` — 9 departments and chiefs.
- `agent_aliases` — old role IDs to canonical IDs.
- `agent_messages` — structured communication.
- `agent_memory_grants` — per-agent memory access level.
- `agent_learning_events` / `knowledge_candidates` — learning history.
- Add `department_id` and `canonical_agent_id` to delegation tasks.

### 13.2 Backfill

- Import the 61 current roles as aliases or target records.
- Create `ceo` as a separate record.
- Map existing handlers to canonical IDs.
- Mark roles with no handler as `unimplemented` or `workforce_only`.
- Keep the old APIs working through aliases during the transition.

### 13.3 Feature flag

`TEJAURA_ORG_REGISTRY_V2=1` enables the new routing. With the flag off, the current path remains unchanged. This makes rollback a configuration change, not a data restore.

## 14. Test plan

| Test                  | Required proof                                                                                                |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| Registry contract     | 9 departments, 61 agents + CEO, unique IDs, valid reporting, no L4                                            |
| Agent contract        | Every agent has instructions, model policy, tool grants, permissions, memory access, runtime binding, version |
| Department routing    | CEO selects the correct chief for each mission type                                                           |
| DAG                   | Dependencies, priority, cancellation, failure propagation                                                     |
| Communication         | Allowlisted edges, independent review, conflict escalation, audit                                             |
| Memory ACL            | Agent cannot read/write outside its level or project                                                          |
| Missing prerequisites | Missing model/tool/runtime returns `blocked`, not fake success                                                |
| Tool gateway          | Agent allowlist, policy, approval, schema and audit                                                           |
| Model router          | Verified local models only; no paid fallback                                                                  |
| Learning              | Proposal, experiment, independent review, owner approval, monitor, rollback                                   |
| Security learning     | CVE/OWASP ingestion is approved; no unauthorized scan                                                         |
| Support               | Customer support mission runs end to end                                                                      |
| Dashboard             | Every lifecycle state is distinct and sourced from real records                                               |
| End-to-end            | Owner → CEO → chief → specialist → QA/security → CEO → owner                                                  |
| Regression            | Existing Stage 4.6, M2, workforce and security suites remain green                                            |

## 15. Phase 3 entry criteria

1. Owner approves this 9-department taxonomy and the separate CEO.
2. Owner approves the 61-role list and the alias/retirement mapping.
3. Owner approves runtime bindings and the `unimplemented`/`workforce_only` labels.
4. Owner approves memory access levels and retention.
5. Owner confirms the local model, Docker and scanner prerequisites for live proof.
6. Baseline remains green: typecheck and full test suite.
7. No existing API, approval path or security control is removed during migration.

## 16. Honest status

| Item                                 | Status                                              |
| ------------------------------------ | --------------------------------------------------- |
| Phase 2 architecture                 | `REAL PASS` as a design package; not runtime-proven |
| 9-department / 61-agent organisation | `REAL FAIL` in the current runtime                  |
| Separate CEO                         | `REAL FAIL` in the current runtime                  |
| Canonical agent contract             | Design only; `NOT TESTED`                           |
| Runtime bindings                     | Design only; `NOT TESTED`                           |
| Memory access levels                 | Design only; `NOT TESTED`                           |
| Learning and security learning       | Design only; `NOT TESTED`                           |
| Monitoring lifecycle                 | Design only; `NOT TESTED`                           |
| Live model / Docker / scanner        | `BLOCKED BY ENVIRONMENT` or `NOT TESTED`            |

No implementation has begun. Phase 3 must not start until the owner approves the decisions in section 15.
