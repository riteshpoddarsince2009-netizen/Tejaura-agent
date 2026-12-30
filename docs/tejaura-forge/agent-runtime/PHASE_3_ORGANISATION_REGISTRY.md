# Phase 3 — Organisation Registry, Department Routing and CEO Plan

**Status:** registry and routing-plan layer implemented. Execution is deliberately blocked where the runtime binding is not connected. This is **not** a claim that the 61 agents can already execute missions.

> **Phase 4 update (2026-11-22):** the nine department chiefs and the CEO are now connected to
> `DelegationEngine`. See `PHASE_4_ORGANISATION_EXECUTION.md`. The rest of this Phase 3 document
> records the original blocked state and remains accurate for the departmental specialists that
> still have no execution adapter.

## Scope delivered

| Item                                  | Status                   | Evidence                                                                                             |
| ------------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------- |
| 9 department definitions              | `REAL PASS`              | `agents/organisation-catalogue.ts`; migration 50; 7 targeted tests                                   |
| 61 departmental agents + separate CEO | `REAL PASS`              | 62 unique records; validation rejects missing/duplicate/unknown records                              |
| Canonical agent contract              | `REAL PASS`              | `agents/organisation-types.ts`; `organisation_agents`                                                |
| Legacy alias bridge                   | `REAL PASS`              | `organisation_agent_aliases`; `engineering` -> `full_stack_developer`, `ceo_strategy` -> `ceo`, etc. |
| Owner-only lifecycle status           | `REAL PASS`              | `PATCH /api/v1/organisation/agents/:agentId/status`; audited; agents denied                          |
| CEO routing plan                      | `REAL PASS`              | deterministic department classification, DAG order, blockers, persisted plan                         |
| CEO routing execution                 | `REAL FAIL` / blocked    | chiefs are `workforce_only`; no canonical chief is wired to `DelegationEngine` yet                   |
| Local model execution                 | `BLOCKED BY ENVIRONMENT` | `local-models.json` is still empty                                                                   |
| Memory ACL enforcement                | `NOT TESTED`             | contract field exists; ContextService enforcement is a later phase                                   |
| Communication allowlists              | `NOT TESTED`             | contract/design only; no message transport in this phase                                             |
| Signed capability passport            | `NOT TESTED`             | structured contract exists; cryptographic signing is a later phase                                   |

## Catalogue

- 9 departments:
  `intelligence_strategy`, `engineering_development`, `design_experience`,
  `product_innovation`, `marketing_growth`, `business_operations`,
  `finance_administration`, `security_governance`,
  `customer_intelligence_support`.
- 61 departmental agents.
- 1 separate `ceo` record in `office_of_the_ceo`, reporting to `owner`.
- Every agent has a versioned contract: mission, system instructions, capabilities,
  limitations, model policy, preferred/fallback model IDs, tool IDs, permission
  ceiling, autonomy ceiling (maximum L3), memory access, reporting line, runtime
  binding, execution adapter ID, lifecycle status, schemas and acceptance rules.
- No agent has L4. The owner remains the only L4 actor.

Department counts:

| Department                                  | Agents |
| ------------------------------------------- | -----: |
| Intelligence & Strategy                     |      7 |
| Engineering & Development                   |      8 |
| Design & Experience                         |      6 |
| Product & Innovation                        |      6 |
| Marketing & Growth                          |      7 |
| Business & Operations                       |      7 |
| Finance & Administration                    |      6 |
| Cybersecurity, Ethical Hacking & Governance |      7 |
| Customer Intelligence & Support             |      7 |
| **Total**                                   | **61** |

## Runtime bindings

The registry records the intended binding, not a false claim of execution:

- `mission_handler` — intended to use an existing deterministic handler.
- `agent_loop` — intended to use `ReactAgentLoop`.
- `security_division` — intended to use the security division workflow.
- `workforce_only` — registered workforce role; no execution adapter yet.
- `unimplemented` — no runtime.

`execution_agent_id` is the bridge to a legacy role ID where one exists. For example,
`chief_technology_officer` bridges to the legacy `chief_technology_officer`, and
`full_stack_developer` bridges to `engineering`. A bridge ID does not make the
canonical role executable until the delegation or mission layer resolves it.

## Routing semantics

`CeoRoutingService.route()`:

1. Requires an authenticated owner.
2. Classifies the objective into one or more departments by keyword and mission type.
3. Accepts explicit `requested_department_ids`.
4. Caps the plan at three departments.
5. Creates ordered department assignments with dependencies.
6. Adds owner-approval checkpoints for publish, deploy, payment, spend, credential,
   delete or destructive language.
7. Marks an assignment `blocked` when the chief is retired, `workforce_only`,
   `unimplemented`, has no execution adapter, or needs a model with no verified
   local model.
8. Persists the plan and writes an audit event.

The plan is intentionally `execution_ready: false` in the current phase because all
department chiefs are `workforce_only`. That is honest blocked-prerequisite behavior,
not a silent fake success.

## Migration 50

`050_organisation_registry` is additive:

- `organisation_departments`
- `organisation_agents`
- `organisation_agent_aliases`
- `organisation_routing_plans`

The migration test now expects versions 1–50.

## API

Owner-authenticated routes:

- `GET /api/v1/organisation/org`
- `GET /api/v1/organisation/departments`
- `GET /api/v1/organisation/departments/:departmentId`
- `GET /api/v1/organisation/agents`
- `GET /api/v1/organisation/agents/:agentId`
- `GET /api/v1/organisation/aliases/:aliasId`
- `POST /api/v1/organisation/route`
- `GET /api/v1/organisation/plans`
- `GET /api/v1/organisation/plans/:planId`
- `PATCH /api/v1/organisation/agents/:agentId/status`

## Verification

Executed on 2026-11-22:

| Check                                                              | Result                                                                        |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `npx tsc --noEmit`                                                 | `REAL PASS` (exit 0)                                                          |
| `npx tsx --test control-plane/tests/organisation-registry.test.ts` | `REAL PASS` (7/7)                                                             |
| `npx tsx --test control-plane/tests/m1-migrations.test.ts`         | `REAL PASS` (3/3)                                                             |
| `npm test`                                                         | `REAL PASS` for available suite: 575 tests, 564 pass, 0 fail, 11 Docker skips |
| `npm run build`                                                    | `REAL PASS`                                                                   |
| `npm run test:backup`                                              | `REAL PASS`                                                                   |
| Live 61-agent execution                                            | `REAL FAIL` / blocked: no chief execution binding and no local model          |
| Memory ACL runtime enforcement                                     | `NOT TESTED`                                                                  |
| Inter-agent message allowlists                                     | `NOT TESTED`                                                                  |

Machine-readable evidence: `docs/tejaura-forge/evidence/phase-3-organisation-registry.json`.

## Next phase

Phase 4 should connect the registry to execution without weakening the current gates:

1. Bind each department chief to a real `DelegationEngine` or mission handler.
2. Resolve canonical IDs through `execution_agent_id` or aliases.
3. Require verified local models for `agent_loop` roles.
4. Enforce memory ACLs in `ContextService`.
5. Add the communication allowlist and message audit table.
6. Replace the remaining hardcoded mission-compiler role IDs with registry lookups.
