# Phase 20 — AI workforce role catalogue and registry

Status: implemented. The owner can inspect 61 roles across 9 departments, keep a small warm
leadership layer, hire specialists on demand, assign bounded work, require evidence on completion,
record independent reviews, and run a department cycle that ends in a provisional report.

## Why the catalogue is not 61 running agents

The catalogue is a capability and permission map. It is not a promise to run 61 models at once.
The default posture is:

- 1 warm AI CEO (`ceo_strategy`);
- 9 warm department directors, one per department;
- specialists created in `idle` state and activated only when the owner assigns work;
- a hard default cap of 8 active specialists, configurable between 1 and 32.

A warm leader can plan, coordinate, and review. It cannot approve its own work or expand its own
permissions. Every employee is capped at L3; only the human owner is L4.

## Departments and role counts

| Department  | Roles | Director                  |
| ----------- | ----: | ------------------------- |
| Executive   |     5 | `chief_operating_officer` |
| Security    |     7 | `security_director`       |
| Engineering |     8 | `engineering_director`    |
| Business    |     7 | `business_director`       |
| Operations  |     6 | `operations_director`     |
| Design      |     7 | `design_director`         |
| Quality     |     6 | `quality_director`        |
| Research    |     6 | `research_director`       |
| Marketing   |     9 | `marketing_director`      |

Total: **61 roles**, **9 departments**.

## Contracts and data

- `agents/role-catalogue.json` is the source of truth. It records the schema version, department
  metadata, and each role's capabilities, limitations, default tools, permission ceiling, local
  model policy, autonomy ceiling, and reporting line.
- `agents/role-catalogue.ts` validates and loads the catalogue and converts roles into
  `DepartmentAgentDefinition` objects for the existing Stage 4.6 delegation engine.
- `contracts/workforce-role-catalogue.schema.json` enforces the shape, the exact role count, and
  blocks privileged scopes such as `secrets:`, `auth:`, `rbac:`, `approval:`, `owner:`, and
  `worker:` in a role ceiling.
- Migration **44** (`044_workforce_registry`) adds:
  - `workforce_departments`
  - `workforce_roles`
  - `workforce_employees`
  - `workforce_assignments`
  - `workforce_reviews`
- `control-plane/workforce/` contains the SQLite store and four services:
  - `WorkforceEmployeeService` — catalogue seeding, warm staff, hire, activate, idle, block,
    retire, policy checks, idle sweep, org view.
  - `WorkforceAssignmentService` — assign, start, complete with evidence, cancel, reassign,
    workload recalculation.
  - `WorkforceReviewService` — independent review, self-review rejection, same-department
    security-fix approval rejection, and per-employee performance summaries.
  - `WorkforceDepartmentService` — deterministic department cycle: decompose, assign, coordinate,
    review, escalate, provisional report.

## Policy invariants

- Every mutating service method checks `ctx.actor.type === 'owner'`. Agent callers receive
  `WORKFORCE_OWNER_ONLY`.
- An employee cannot edit its own model policy, tool allowlist, permission scopes, or autonomy.
  That returns `WORKFORCE_SELF_EDIT_FORBIDDEN`.
- An employee's scopes must be a subset of the role permission ceiling. Tools must be a subset of
  the role default tools. Autonomy must not exceed the role ceiling. Violations return
  `WORKFORCE_POLICY_WIDENING`.
- Only local model policies are accepted. No paid third-party AI API or remote provider is used.
- Completing an assignment requires at least one evidence reference. Empty evidence returns
  `WORKFORCE_EVIDENCE_REQUIRED`.
- A review cannot name the same employee as reviewer. A director cannot approve a security fix
  from its own department. Both paths return explicit error codes.
- Department cycles exclude warm leaders from specialist assignment. With no active specialist,
  the cycle escalates to the owner instead of pretending work started.
- Reports start as provisional (`verified: false`) until evidence and independent review exist.

## Owner API

All routes require an owner session. Reads use `governance:read`; mutations use
`governance:write`.

| Method | Route                                         | Purpose                                                                  |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------ |
| GET    | `/api/v1/workforce/org`                       | Seeded org chart, departments, employees, roles, active-specialist count |
| GET    | `/api/v1/workforce/roles`                     | Role catalogue, optional `department_id`                                 |
| GET    | `/api/v1/workforce/employees`                 | Employee list with optional department/status/role filters               |
| GET    | `/api/v1/workforce/employees/:id`             | Employee profile                                                         |
| POST   | `/api/v1/workforce/employees`                 | Instantiate a specialist in idle state                                   |
| POST   | `/api/v1/workforce/employees/:id/activate`    | Activate a specialist within the cap                                     |
| POST   | `/api/v1/workforce/employees/:id/idle`        | Return an employee to idle                                               |
| POST   | `/api/v1/workforce/employees/:id/block`       | Block an employee                                                        |
| POST   | `/api/v1/workforce/employees/:id/retire`      | Retire an employee; the AI CEO is protected                              |
| PATCH  | `/api/v1/workforce/employees/:id/policy`      | Narrow policy within the role ceiling                                    |
| POST   | `/api/v1/workforce/employees/:id/sweep-idle`  | Idle stale employees with zero workload                                  |
| GET    | `/api/v1/workforce/assignments`               | Delegation records with filters                                          |
| POST   | `/api/v1/workforce/assignments`               | Assign bounded work                                                      |
| POST   | `/api/v1/workforce/assignments/:id/start`     | Mark work in progress                                                    |
| POST   | `/api/v1/workforce/assignments/:id/complete`  | Complete with evidence references                                        |
| POST   | `/api/v1/workforce/assignments/:id/cancel`    | Cancel with a reason                                                     |
| POST   | `/api/v1/workforce/assignments/:id/reassign`  | Reassign open work to another active employee                            |
| GET    | `/api/v1/workforce/reviews`                   | Review history                                                           |
| POST   | `/api/v1/workforce/reviews`                   | Record an independent review                                             |
| GET    | `/api/v1/workforce/employees/:id/performance` | On-time, first-pass, rework, cost, evidence summary                      |
| POST   | `/api/v1/workforce/departments/:id/cycle`     | Run a department cycle and return a provisional report                   |

## UI

`src/components/WorkforceOrgPanel.tsx` is rendered inside the Missions → AI Workforce view. It
shows:

- the CEO card and a responsive nine-department org chart;
- department pages with the director, employees, role counts, open assignments, and monthly
  budget;
- employee profiles with live status, workload, local model policy, autonomy, tool and scope
  chips, and performance history;
- hire, activate, idle, and block controls;
- assignment creation, evidence-backed completion, and delegation records;
- a department cycle form with stage-by-stage results.

Controls use 44 px minimum targets and labelled form fields. The layout collapses to one column on
mobile.

## Tests

- `contracts/tests/workforce-catalogue-schema.test.ts` — schema accepts the catalogue, rejects
  unsafe scopes, wrong role counts, and L4 roles.
- `control-plane/tests/workforce.test.ts` (7) — catalogue counts, legacy action mapping, warm staff, activation cap,
  self-edit rejection, policy widening, self-review, same-department security-fix rejection,
  evidence-required completion, and department cycle.
- `control-plane/tests/workforce-routes.test.ts` — org/role reads, hire/activate/assign/complete
  flow, and department cycle over HTTP.
- Existing Stage 4.6 and M2 mission tests remain green. The Stage 4.6 API now exposes all 61 role
  definitions, and the deterministic CEO plan still resolves the legacy department targets.

## Limitations

- The registry coordinates role definitions and assignments; it does not run 61 concurrent
  models. The active-specialist cap is intentional.
- Department reports are provisional until a separate evidence and review step accepts them.
- The UI is a control surface, not a chat interface for each employee.
