# Phase 4 — Connect Organisation Agents to Real Execution

**Status:** `REAL PARTIAL PASS`. Department chiefs now resolve to real `DelegationEngine`
agents and an owner can dispatch an organisation plan into a real delegation project. This is
not a claim that all 61 canonical agents execute, that autonomous background execution exists,
or that local model inference is verified.

> **Phase 5 update (2026-11-22):** autonomous dispatch reconciliation now runs inside
> `MissionRuntime`, and an owner Organisation screen exists. Two rows below that said
> `NOT TESTED` at Phase 4 close are superseded:
> `docs/tejaura-forge/agent-runtime/PHASE_5_ORGANISATION_DISPATCH_RUNTIME.md`.

## What was connected

| Item                                                     | Status                   | Evidence                                                                                         |
| -------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------ |
| Nine department chiefs bound to a real execution adapter | `REAL PASS`              | `chief_*` records are `mission_handler` with `execution_agent_id`                                |
| CEO plan execution                                       | `REAL PASS`              | `ceo` -> `ceo_strategy`, action `agent:plan`                                                     |
| Canonical readiness check                                | `REAL PASS`              | `OrganisationExecutionService.checkAgent()`                                                      |
| Plan readiness check                                     | `REAL PASS`              | `checkPlan()`; routing uses it through `executionCheck`                                          |
| Dispatch persistence                                     | `REAL PASS`              | migration 51 `organisation_dispatches`; unique `(owner_id, plan_id)`                             |
| Dispatch idempotency                                     | `REAL PASS`              | one dispatch per plan; repeated dispatch returns the existing record                             |
| Owner-triggered execution                                | `REAL PASS`              | `processDispatch()` calls `DelegationEngine.processQueue()` and records real project task counts |
| Autonomous background execution                          | `NOT TESTED` / not built | no scheduler calls `processDispatch()`; the owner triggers it                                    |
| All 61 canonical agents executable                       | `REAL FAIL`              | only 9 chiefs + CEO are bridged; many departmental agents have no adapter                        |
| Local model execution for `agent_loop` roles             | `BLOCKED BY ENVIRONMENT` | `local-models.json` is still empty; `NO_MODEL_POLICY`                                            |
| Memory ACL runtime enforcement                           | `NOT TESTED`             | contract field exists; ContextService enforcement is later work                                  |
| Inter-agent communication allowlists                     | `NOT TESTED`             | no message transport in this phase                                                               |
| Organisation dispatch UI                                 | `NOT TESTED`             | API only                                                                                         |

## Chief execution map

Every chief uses a deterministic legacy handler; no paid or external model is called.

| Canonical chief              | Execution agent    | Action                  |
| ---------------------------- | ------------------ | ----------------------- |
| `chief_intelligence_officer` | `research`         | `agent:research`        |
| `chief_technology_officer`   | `engineering`      | `agent:write_code`      |
| `chief_design_officer`       | `design`           | `agent:design`          |
| `chief_product_officer`      | `analytics`        | `agent:analyze`         |
| `chief_marketing_officer`    | `content_social`   | `agent:draft_content`   |
| `chief_operating_officer`    | `analytics`        | `agent:analyze`         |
| `chief_financial_officer`    | `analytics`        | `agent:analyze`         |
| `chief_security_officer`     | `security`         | `agent:security_review` |
| `chief_customer_officer`     | `customer_support` | `agent:support_draft`   |
| `ceo`                        | `ceo_strategy`     | `agent:plan`            |

Each chief's canonical `permission_ceiling` now contains the selected action. The readiness
check fails with `CANONICAL_ACTION_NOT_PERMITTED` if the action is outside that ceiling.

## Readiness gates

`OrganisationExecutionService.checkAgent()` returns `ready: true` only when all of these hold:

1. The canonical agent exists.
2. Its status is not `failed`, `blocked`, or `retired`.
3. Its runtime binding is not `workforce_only` or `unimplemented`.
4. It has an `execution_agent_id`.
5. `DelegationEngine` knows that execution agent.
6. The execution agent has an allowed action.
7. The selected action is inside the canonical `permission_ceiling`.
8. If the canonical agent requires a model, it has a model policy and a verifier accepts it.
   The app wires the verifier to `LocalModelRegistry`; a model must exist, be enabled, and have
   `compatibility_status: verified`.

Honest blocker codes include `AGENT_STATUS_RETIRED`, `RUNTIME_BINDING_WORKFORCE_ONLY`,
`RUNTIME_BINDING_UNIMPLEMENTED`, `NO_EXECUTION_ADAPTER`, `EXECUTION_AGENT_NOT_FOUND`,
`NO_ALLOWED_ACTION`, `CANONICAL_ACTION_NOT_PERMITTED`, `NO_MODEL_POLICY`,
`MODEL_VERIFICATION_UNAVAILABLE`, and `MODEL_NOT_VERIFIED`.

The app passes a real readiness callback into `CeoRoutingService`. Without that callback, routing
plans fail closed with `EXECUTION_BRIDGE_NOT_CONFIGURED` instead of pretending to be executable.

## Dispatch flow

1. The owner creates a routing plan with `POST /api/v1/organisation/route`.
2. `GET /api/v1/organisation/plans/:planId/readiness` shows the current per-assignment readiness.
3. `POST /api/v1/organisation/plans/:planId/dispatch` verifies the plan again, then calls
   `DelegationEngine.createObjective()` with a compiled `mission_delegations` envelope.
4. The delegation engine creates a project and a CEO root task with action `agent:plan`.
5. The CEO mission compiler creates bounded department tasks from the envelope.
6. The owner calls `POST /api/v1/organisation/dispatches/:dispatchId/process`.
7. That call runs `DelegationEngine.processQueue()` and updates the dispatch from the real project
   task records, including the engine-created CEO consolidation task.
8. `GET /api/v1/organisation/dispatches` and `GET /api/v1/organisation/dispatches/:dispatchId`
   expose the persisted dispatch, project ID, root task ID, status, and task counts.

The dispatch record stores the canonical chief, execution agent, and action for each assignment.
The plan remains the owner-approved source of intent; the dispatch is the execution receipt.

## What the execution actually does

The bridged handlers are deterministic and local:

- `customer_support` drafts a response and never sends it externally.
- `research` synthesises supplied evidence and states gaps; it does not invent sources.
- `analytics` analyses supplied metrics and labels synthetic evidence.
- `design`, `content_social`, `security`, and `engineering` use their existing bounded handlers.
- `engineering` uses the configured sandbox executor; the Docker executor remains unavailable in
  this environment, so the Phase 4 test uses the existing fake executor.

The engine creates a consolidation task after department work reaches a terminal state. In the
Phase 4 customer-support test, the project therefore has three tasks: CEO plan, support draft, and
CEO consolidation.

## Migration 51

`051_organisation_dispatch` is additive:

- `organisation_dispatches`
  - `dispatch_id` primary key
  - `owner_id`, `plan_id`, `delegation_project_id`, `root_task_id`
  - `status` constrained to `queued`, `running`, `completed`, `failed`, `blocked`
  - `assignments_json`, `summary_json`
  - `UNIQUE (owner_id, plan_id)`
- Indexes on owner/created time and owner/project.

The migration test now expects versions 1–51.

## API

Owner-authenticated routes added or changed:

- `GET /api/v1/organisation/agents/:agentId/readiness`
- `GET /api/v1/organisation/plans/:planId/readiness`
- `POST /api/v1/organisation/plans/:planId/dispatch`
- `GET /api/v1/organisation/dispatches`
- `GET /api/v1/organisation/dispatches/:dispatchId`
- `POST /api/v1/organisation/dispatches/:dispatchId/process`

`ORGANISATION_PLAN_BLOCKED` and `ORGANISATION_DISPATCH_RUNNING` return HTTP 409.

## Verification

Executed on 2026-11-22:

| Check                                                               | Result                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `npx tsc --noEmit`                                                  | `REAL PASS` (exit 0)                                                          |
| `npx tsx --test control-plane/tests/organisation-execution.test.ts` | `REAL PASS` (7/7)                                                             |
| `npx tsx --test control-plane/tests/organisation-registry.test.ts`  | `REAL PASS` (7/7)                                                             |
| `npx tsx --test control-plane/tests/m1-migrations.test.ts`          | `REAL PASS` (3/3)                                                             |
| `npm test`                                                          | `REAL PASS` for available suite: 582 tests, 571 pass, 0 fail, 11 Docker skips |
| `npm run build`                                                     | `REAL PASS`                                                                   |
| `npm run test:backup`                                               | `REAL PASS`                                                                   |
| Live local-model chief execution                                    | `BLOCKED BY ENVIRONMENT`: `local-models.json` is empty                        |
| Autonomous dispatch processing                                      | `NOT TESTED`: no background worker calls `processDispatch()`                  |
| All 61 agents execute                                               | `REAL FAIL`: only the 9 chiefs and CEO are bridged                            |

Machine-readable evidence: `docs/tejaura-forge/evidence/phase-4-organisation-execution.json`.

## Honest limits

- Only the nine department chiefs and the CEO are connected. Departmental specialists remain
  registry records unless they have their own execution adapter.
- `agent_loop` roles still have no verified local model, so they remain blocked.
- `processDispatch()` runs the shared delegation queue. It reports queue-wide counts and filters
  project task counts by the dispatch's project ID. It is owner-triggered, not a scheduler.
- A dispatch is one-shot per plan. Re-dispatching returns the existing record instead of creating a
  second project.
- The deterministic handlers do not publish, send messages, spend money, or change production.
  Those effects still require the existing approval and policy gates.
- There is no organisation dispatch UI in this phase.
- Memory ACL enforcement and inter-agent communication allowlists are still later work.
