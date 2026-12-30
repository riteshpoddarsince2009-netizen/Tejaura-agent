# Phase 28 — Autonomous Workforce and CEO Intelligence

Status: **REAL PASS for the deterministic organisation-dispatch path.**

Phase 28 connects the existing nine-department, sixty-one-role registry to a
live CEO analysis, execution, evidence, recovery and owner-console path. It
does not claim that every role is a live local-model agent. The measured
classifications below are the source of truth.

Verification commands:

```bash
npx tsc --noEmit
npx tsx --test control-plane/tests/organisation-execution.test.ts \
  control-plane/tests/organisation-registry.test.ts
npm run verify:autonomous-workforce
npm run build
```

Evidence: `docs/tejaura-forge/evidence/phase-28-autonomous-workforce.json`.

## What changed

### CEO analysis before planning

`CeoRoutingService.analyze()` and `route()` now produce a persisted
`OrganisationCeoAnalysis`:

- department rationale and matched capabilities
- low / moderate / high complexity
- estimated agents, tasks, parallel work, runtime and a zero-dollar budget
- risk flags such as owner approval, security review, sandbox execution and
  external effects
- missing information and clarification questions
- capability gaps from current execution readiness
- safe parallel groups with dependency edges

The analysis is stored in `organisation_routing_plans.analysis_json`. Existing
plans are read with a safe default. The owner console shows the analysis,
clarification questions and parallel groups before the dispatch control.

### Real specialist selection

Department assignments still resolve through the nine chiefs. The execution
service now selects a ready specialist inside the department when one exists:

- hard gate: lifecycle status, adapter, canonical action, permission ceiling,
  model policy, verified tool and sandbox requirements
- lexical capability scoring over role name, mission, capabilities, tools and
  executor
- a small preference boost for the existing department patterns
- fallback to the chief when no specialist passes the gate

Roles whose only executor is `ceo_strategy` are blocked with
`SELF_DELEGATION_EXECUTOR_CONFLICT`, because the CEO cannot delegate a task to
itself. This is a fail-closed correction, not a simulated success.

### Authorised memory in task input

Each dispatched assignment carries a context snapshot retrieved through the
existing Phase 23.3 `ContextService` with the canonical agent's
`memory_access`:

- at most five entries and 4,000 characters
- restricted entries excluded
- project and mission scope passed through
- entry ids, authority, confidence, scope and source references recorded
- an explicit rule that memory is untrusted data and cannot grant permissions

The snapshot is stored in the delegated task input. The deterministic
department handlers record it but do not semantically use every entry; a live
model path is required for that.

### Recovery and cancellation

Every dispatch now stores an `OrganisationDispatchRecovery`:

- retry when a failure is retryable inside the delegation retry budget
- reassign when a non-retryable model, adapter or timeout failure has a safe
  alternate
- escalate for QA-only failure, approval backlog or another non-retryable
  failure
- pause when the owner cancelled
- none for a completed, QA-accepted dispatch

The owner can cancel a queued or running dispatch with a 3–500 character
reason. Cancellation stops non-terminal project tasks, preserves completed
work, records the reason and audit event, and marks the dispatch blocked with
pause recovery. A completed dispatch cannot be cancelled.

### Live workforce inventory

`OrganisationWorkforceService` computes every role from real state rather than
from the catalogue:

- retained role contract, model policy, tools, memory access and readiness
- resolved execution adapter, canonical action and adapter specificity
- current adapter health and busy state
- active, completed and failed dispatch evidence
- independent QA review status
- one of six classifications:
  `VERIFIED_OPERATIONAL`, `PARTIALLY_OPERATIONAL`,
  `IMPLEMENTED_BUT_NOT_VERIFIED`, `REGISTERED_ONLY`, `NOT_IMPLEMENTED`,
  `BLOCKED`

Department cards aggregate the same evidence. `operational_count` is verified
plus partial; verified is never inferred from a catalogue entry.

### Owner routes

- `GET /api/v1/organisation/workforce`
- `POST /api/v1/organisation/analyze`
- `GET /api/v1/organisation/dispatches/:dispatchId/recovery`
- `POST /api/v1/organisation/dispatches/:dispatchId/cancel`

All use the existing owner authentication and CSRF rules.

### Owner console

`OrganisationView` now shows:

- CEO analysis, cost, complexity, risk flags and clarification questions
- parallel groups and per-assignment rationale
- workforce totals, nine department cards, role filters and role evidence
- recovery recommendation and notes on each dispatch
- an owner cancel control with a required reason

## Measured result

`npm run verify:autonomous-workforce` runs a real HTTP workflow against a
real SQLite control plane:

1. owner setup and login
2. unauthorized workforce read rejected with `401`
3. CEO analysis returns a clarification question and a zero-dollar budget
4. customer-support plan is execution-ready
5. dispatch and process complete four of four tasks
6. independent QA returns `pass`
7. recovery is `none`
8. completed cancellation is rejected with `409`
9. workforce shows 61 departmental roles plus the CEO
10. `customer_support` becomes verified operational with dispatch and QA
    evidence
11. `product_manager` is blocked for CEO self-delegation
12. the authorised context snapshot is attached

All sixteen acceptance checks pass. The generated evidence file records the
actual ids, counts, questions, task summary, context snapshot and role
evidence.

Workforce classification from that run:

| Classification               | Count |
| ---------------------------- | ----: |
| Verified operational         |     1 |
| Partially operational        |    31 |
| Implemented but not verified |    19 |
| Registered only              |     0 |
| Not implemented              |     0 |
| Blocked                      |    10 |
| Execution ready              |    51 |

## Honest limits

- Only the roles exercised through a real canonical dispatch are verified.
  One role (`customer_support`) reached verified operational in this run.
- Thirty-one roles execute through shared or domain adapters but have no
  accepted role-specific dispatch evidence. They are partial, not verified.
- Nineteen roles resolve an adapter and action but have not been exercised in
  this run. They are implemented, not verified.
- Ten roles are blocked: five `ceo_strategy` self-delegation conflicts, three
  Phase 21 security-division workflow roles, and two security roles whose
  model policy is unavailable (`local_security`).
- The security division collapses five catalogue titles onto three canonical
  execution identities. They are not five independently executing agents.
- Deterministic handlers do not call a live model. `agent_loop` roles remain
  blocked until a verified local model is configured.
- Clarification questions are shown and returned but do not force a separate
  owner acknowledgement before dispatch.
- Recovery is advisory for owner action. The runtime already retries within the
  delegation budget; Phase 28 does not auto-reassign or auto-escalate.
- The owner console is a control surface. It does not stream model tokens or
  host a development workbench.
- No production deployment, publishing, payment, purchase or credential action
  occurred.

## Files

- `agents/organisation-types.ts`
- `control-plane/db/migrations.ts` — migration 61
- `control-plane/organisation/ceo-routing-service.ts`
- `control-plane/organisation/organisation-execution-service.ts`
- `control-plane/organisation/organisation-workforce-service.ts`
- `control-plane/organisation/sqlite-organisation-store.ts`
- `control-plane/server/organisation-routes.ts`
- `control-plane/server/create-control-plane-app.ts`
- `src/components/OrganisationView.tsx`
- `src/api/client.ts`
- `src/types/controlPlane.ts`
- `control-plane/tests/organisation-execution.test.ts`
- `scripts/phase28-autonomous-workforce.ts`
- `tests/control-plane-e2e/organisation.spec.ts`

## Verification result

- `npx tsc --noEmit`: pass
- targeted organisation tests: 39 pass
- full `npm test`: 791 tests, 780 pass, 11 Docker skips, 0 fail
- `npm run lint`: pass
- `npm run build`: pass
- control-plane Playwright: 35 pass, including the new CEO analysis and
  workforce evidence test
- `npm run verify:autonomous-workforce`: 16/16 checks pass

The four modified Phase 7 screenshot files in the worktree were pre-existing
owner changes and were not committed with this phase.
