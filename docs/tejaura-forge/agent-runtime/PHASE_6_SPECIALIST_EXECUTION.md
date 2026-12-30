# Phase 6 — Specialist Executor Selection

**Status:** `REAL PARTIAL PASS`. A dispatched department can now execute on a ready specialist
adapter instead of always falling back to the chief. Six deterministic specialists are selectable
today. Model-backed specialists remain blocked, and the selector is deterministic keyword matching,
not a capability planner.

## What changed

| Item                                    | Status                   | Evidence                                                                                                                                    |
| --------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Ready-specialist executor selection     | `REAL PASS`              | `OrganisationExecutionService.selectExecutor()` chooses a ready specialist when the objective matches its department preference             |
| Chief fallback                          | `REAL PASS`              | No matching or ready specialist falls back to the chief; finance and intelligence plans still dispatch on chiefs                            |
| Plan readiness exposes the executor     | `REAL PASS`              | `checkPlan()` returns `executor` with `kind`, canonical agent, execution adapter, and action                                                |
| Dispatch records the executor           | `REAL PASS`              | `organisation_dispatches.assignments` stores `canonical_executor_agent_id` and `executor_kind`                                              |
| Owner UI shows the selected executor    | `REAL PASS`              | Plan cards show `specialist: full_stack_developer → engineering · agent:write_code`; queue cards show the canonical executor                |
| Specialist task execution               | `REAL PASS`              | Browser smoke completed 4/4 project tasks for an engineering + marketing plan                                                               |
| `ops:monitor` action mapping            | `REAL PASS`              | `agents/role-catalogue.ts` now maps `ops:monitor` → `agent:monitor`, which makes `workflow_manager` genuinely ready under the app catalogue |
| All 61 agents execute                   | `REAL FAIL`              | most specialists still have no model policy, no execution adapter, or no matching capability                                                |
| Local model execution                   | `BLOCKED BY ENVIRONMENT` | `intelligence/model-registry/local-models.json` remains empty and no Ollama daemon is available                                             |
| Memory ACL and communication allowlists | `NOT TESTED`             | still later work                                                                                                                            |

## Selection rules

The selector is intentionally small and auditable. It matches the assignment objective against a
department preference list, then verifies the candidate with the same canonical readiness gate used
for chiefs.

| Department                      | Preferred specialist      | Execution adapter    | Action                  | Match examples                               |
| ------------------------------- | ------------------------- | -------------------- | ----------------------- | -------------------------------------------- |
| `engineering_development`       | `full_stack_developer`    | `engineering`        | `agent:write_code`      | build, code, website, API, frontend, backend |
| `design_experience`             | `ux_designer`             | `design`             | `agent:design`          | design, UI, UX, prototype, accessibility     |
| `marketing_growth`              | `social_media_strategist` | `content_social`     | `agent:draft_content`   | marketing, content, social, campaign         |
| `business_operations`           | `workflow_manager`        | `operations_manager` | `agent:monitor`         | operations, workflow, automation, process    |
| `security_governance`           | `application_security`    | `security`           | `agent:security_review` | security, vulnerability, audit, risk         |
| `customer_intelligence_support` | `customer_support`        | `customer_support`   | `agent:support_draft`   | customer, support, ticket, refund            |

Departments without a ready matching specialist (`intelligence_strategy`,
`product_innovation`, `finance_administration`) continue to execute on their chief.

The chief remains the accountable canonical owner. The dispatch assignment records both the chief
and the selected executor. A specialist is never selected outside its own permission ceiling.

## Runtime flow

1. The owner routes an objective.
2. `checkPlan()` verifies every chief and computes a selected executor for each ready assignment.
3. `dispatchPlan()` re-runs the selection, then creates the delegation project with the selected
   executor as the task target.
4. `MissionRuntime` reconciles the dispatch as before.
5. The owner UI shows the canonical executor and execution adapter before and after dispatch.

Example live run:

```text
Objective: Build a marketing website campaign
Plan: orgplan_f6356cc6-5b2a-4960-80f6-4c9d31be4804
engineering_development → full_stack_developer (engineering) · agent:write_code
marketing_growth        → social_media_strategist (content_social) · agent:draft_content
Dispatch: orgdispatch_74caef5f-06cb-4cc5-a201-692ff69b0581
Result: COMPLETED, 4/4 project tasks
```

The four tasks are the CEO root task, two department tasks, and the consolidation task.

## Verification

Executed on 2026-11-22:

| Check                                                               | Result                                                                                       |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `npx tsc --noEmit`                                                  | `REAL PASS` (exit 0)                                                                         |
| `npx tsx --test control-plane/tests/organisation-execution.test.ts` | `REAL PASS` (12/12)                                                                          |
| `npm test`                                                          | `REAL PASS` for available suite: 589 tests, 578 pass, 0 fail, 11 Docker skips                |
| `npm run build`                                                     | `REAL PASS`                                                                                  |
| `npm run test:backup`                                               | `REAL PASS`                                                                                  |
| Browser smoke                                                       | `REAL PASS` (9/9 chiefs ready, specialist labels visible, dispatch auto-completed 4/4 tasks) |
| Automated Playwright/accessibility for Organisation screen          | `NOT TESTED`                                                                                 |
| Dedicated dispatch worker process                                   | `NOT TESTED` / not built; reconciliation still runs inside `MissionRuntime`                  |

Machine-readable evidence: `docs/tejaura-forge/evidence/phase-6-specialist-execution.json`.

## Honest limits

- Selection is keyword matching over one preferred specialist per department. It is not a
  capability planner and it does not compare multiple candidates.
- Only six deterministic specialists are selectable. Most of the 52 departmental specialists still
  fail closed with `NO_MODEL_POLICY`, `NO_EXECUTION_ADAPTER`, or `CANONICAL_ACTION_NOT_PERMITTED`.
- The specialist executes the department assignment directly. There is no chief-to-specialist task
  decomposition, no specialist-to-specialist handoff, and no independent reviewer hop yet.
- The chief is recorded as accountable, but the current delegation task runs on the specialist
  adapter. Chief consolidation is the CEO consolidation task, not a separate chief review.
- `workflow_manager` uses the existing deterministic monitor handler. It does not yet maintain
  workflow states, SLAs, or escalation triggers.
- Memory ACL enforcement and inter-agent communication allowlists remain unimplemented.
- The UI passed a manual browser smoke test, but no automated Playwright or accessibility run was
  performed.
- No new approval bypass was added. Owner authentication, approvals, policy, audit, and sandbox
  gates remain in force.
