# Phase 5 — Organisation Dispatch Runtime and Owner Console

**Status:** `REAL PARTIAL PASS`. The local `MissionRuntime` now reconciles queued organisation
dispatches on every tick, the owner has a working Organisation screen that routed, dispatched and
auto-reconciled a live plan in a browser smoke test, and a bounded set of departmental specialists
resolve to real deterministic handlers. This is not a claim that all 61 agents execute, that a
dedicated dispatch worker exists, or that automated browser/accessibility coverage exists.

> **Phase 6 update (2026-11-22):** dispatch can now select a ready deterministic specialist as the
> department executor instead of always using the chief. `ops:monitor` now maps to
> `agent:monitor`, so `workflow_manager` is genuinely ready under the app role catalogue. The
> statement below that dispatch still targets chiefs is superseded for the six selectable
> specialists. See `docs/tejaura-forge/agent-runtime/PHASE_6_SPECIALIST_EXECUTION.md`.

## What changed

| Item                                             | Status                        | Evidence                                                                                                                                                      |
| ------------------------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background dispatch reconciliation               | `REAL PASS`                   | `MissionRuntime` calls `OrganisationExecutionService.reconcilePendingDispatches()` each tick; live smoke reached 3/3 completed without a manual process click |
| Queued/running dispatch status refresh           | `REAL PASS`                   | `reconcilePendingDispatches()` reads real delegation project tasks and updates `organisation_dispatches`                                                      |
| Dispatch reconciliation audit                    | `REAL PASS`                   | `organisation.dispatch.reconciled` system event on status change                                                                                              |
| Audit schema for Phase 4 resources               | `REAL PASS`                   | `personalization`, `organisation_plan`, `organisation_dispatch` added to the audit event schema                                                               |
| Owner Organisation UI                            | `REAL PASS` for browser smoke | `src/components/OrganisationView.tsx`, tab `#/missions/organisation`; loaded, routed, dispatched and auto-reconciled a live plan                              |
| Automated Playwright/accessibility coverage      | `NOT TESTED`                  | no spec or axe run was added for the Organisation screen                                                                                                      |
| Specialist execution aliases                     | `REAL PARTIAL PASS`           | 19 specialist IDs resolve to a legacy adapter; only `workflow_manager` becomes newly ready                                                                    |
| Chief action selection against the app catalogue | `REAL PASS`                   | regression test covers all nine chiefs with `toDepartmentAgentDefinitions()`                                                                                  |
| All 61 agents execute                            | `REAL FAIL`                   | most specialists remain blocked by `NO_MODEL_POLICY` or `NO_EXECUTION_ADAPTER`                                                                                |
| Local model execution                            | `BLOCKED BY ENVIRONMENT`      | `local-models.json` remains empty                                                                                                                             |

## Runtime flow

1. The owner routes an objective with `POST /api/v1/organisation/route`.
2. The owner dispatches the plan with `POST /api/v1/organisation/plans/:planId/dispatch`.
3. `MissionRuntime.tick()` calls `DelegationEngine.processQueue()`.
4. The same tick calls `reconcilePendingDispatches(ownerId)`.
5. Reconciliation lists `queued` and `running` dispatches for that owner, reads each dispatch's
   real delegation project tasks, and updates the dispatch status and task counts.
6. A status change writes an `organisation.dispatch.reconciled` system audit event.
7. The owner can still call `POST /api/v1/organisation/dispatches/:dispatchId/process` for a
   manual nudge; the runtime does not depend on that call.

The runtime uses the existing `MissionRuntime` interval (default 2 seconds). No new scheduler,
queue, table, or migration was added. Migration head remains **51**.

## Owner UI

`OrganisationView` is available under **Missions → Organisation** and at
`#/missions/organisation`.

It shows:

- department count, agent count, ready-chief count, and open-dispatch count;
- each department chief with a real readiness check and blocker codes;
- an objective form with priority and maximum-department controls;
- the latest plan, its assignments, execution agents, actions, and blockers;
- a dispatch button that is disabled unless the plan is execution-ready;
- the dispatch queue with real project task counts and a manual **Process now** action;
- an observed live run: 9/9 chiefs ready, one plan routed, one dispatch created, and 3/3 tasks
  completed without clicking **Process now**;
- the mission runtime state, last tick, dispatch reconciliation counts, and tick errors.

The screen uses existing owner-authenticated routes. It does not add a new privileged surface.

## Specialist aliases

`OrganisationExecutionService` resolves a specialist `execution_agent_id` to a real legacy agent
only when the canonical permission ceiling already contains the selected action. The mapping is
deterministic and local:

| Specialist ID                                                                   | Legacy adapter     | Action                  |
| ------------------------------------------------------------------------------- | ------------------ | ----------------------- |
| `backend_engineer`, `frontend_engineer`, `devops_engineer`, `platform_engineer` | `engineering`      | `agent:write_code`      |
| `ui_designer`, `brand_designer`, `ux_researcher`                                | `design`           | `agent:design`          |
| `content_strategist`, `growth_analyst`, `brand_manager`                         | `content_social`   | `agent:draft_content`   |
| `business_development_rep`, `partnerships_manager`, `operations_manager`        | `analytics`        | `agent:monitor`         |
| `pricing_analyst`, `billing_operations_analyst`                                 | `analytics`        | `agent:analyze`         |
| `compliance_analyst`, `incident_reviewer`                                       | `security`         | `agent:security_review` |
| `support_escalation_specialist`                                                 | `customer_support` | `agent:support_draft`   |
| `evidence_auditor`                                                              | `research`         | `agent:research`        |

`workflow_manager` is the only alias that becomes newly execution-ready, because it is a
`mission_handler` and now has `agent:monitor` in the business-operations permission ceiling. The
handler is the existing deterministic watchdog scan. It is a monitoring adapter, not a full
workflow engine.

Every other aliased specialist is still `agent_loop` and still fails closed with
`NO_MODEL_POLICY`. The alias removes `EXECUTION_AGENT_NOT_FOUND`; it does not invent a model.

Security Division roles keep `RUNTIME_BINDING_SECURITY_DIVISION` and are not routed through the
generic delegation bridge.

## Verification

Executed on 2026-11-22:

| Check                                                               | Result                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `npx tsc --noEmit`                                                  | `REAL PASS` (exit 0)                                                          |
| `npx tsx --test control-plane/tests/organisation-execution.test.ts` | `REAL PASS` (9/9)                                                             |
| `npx tsx --test control-plane/tests/m2-mission-engine.test.ts`      | `REAL PASS` (16 pass, 2 Docker skips)                                         |
| `npx tsx --test contracts/tests/contracts.test.ts`                  | `REAL PASS` (23/23)                                                           |
| `npm test`                                                          | `REAL PASS` for available suite: 586 tests, 575 pass, 0 fail, 11 Docker skips |
| `npm run build`                                                     | `REAL PASS`                                                                   |
| `npm run test:backup`                                               | `REAL PASS`                                                                   |
| Browser smoke for Organisation screen                               | `REAL PASS` (9/9 ready, route, dispatch, auto-reconcile to 3/3 completed)     |
| Automated Playwright/accessibility for Organisation screen          | `NOT TESTED`                                                                  |
| Dedicated dispatch worker process                                   | `NOT TESTED` / not built; reconciliation runs inside `MissionRuntime`         |
| All 61 agents execute                                               | `REAL FAIL`                                                                   |

Machine-readable evidence: `docs/tejaura-forge/evidence/phase-5-organisation-dispatch-runtime.json`.

## Honest limits

- Reconciliation is owner-scoped and runs inside the existing mission runtime. It is not a
  separate dispatch worker, and it shares the delegation queue with missions.
- The dispatch queue can contain missions and organisation work at the same time. Queue counts are
  queue-wide; project task counts are filtered by the dispatch project ID.
- Only `workflow_manager` becomes newly ready. The other aliased specialists remain blocked until a
  verified local model exists.
- The specialist aliases are readiness adapters only. Organisation dispatch still assigns work to
  department chiefs, not directly to specialists.
- `workflow_manager` maps to the watchdog monitor. It does not maintain workflow states, SLAs, or
  escalation triggers yet.
- The UI passed a manual browser smoke test, but no automated Playwright or accessibility run was
  performed.
- The app's role catalogue needed a `support:draft` action mapping and permission-aware action
  selection; without those, the customer and marketing chiefs were blocked even though the
  default delegation definitions passed the Phase 4 test.
- No new approval bypass was added. Existing owner, approval, policy, and sandbox gates remain in
  force.
- Memory ACL enforcement and inter-agent communication allowlists remain later work.
