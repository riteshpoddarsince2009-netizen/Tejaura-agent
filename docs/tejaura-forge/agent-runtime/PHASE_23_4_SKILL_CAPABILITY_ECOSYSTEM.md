# Phase 23.4 — Skill and capability ecosystem

**Date:** 2026-11-22
**Status:** `REAL PASS` for the tested implementation.
**Production decision:** `NO-GO` overall. This phase does not change that decision.

## What was built

- Migration `053_skill_capability_ecosystem` extends `skills`, `skill_versions`, and
  `skill_runs`, and adds `skill_assignments`, `skill_benchmark_results`, and
  `skill_change_records`.
- `control-plane/skills/sqlite-skill-store.ts` persists registry metadata, lifecycle
  state, assignments, benchmark cases, run evidence, and change records.
- `control-plane/skills/skill-service.ts` adds:
  - owner lifecycle controls: validate, approve, enable, disable, deprecate, quarantine,
    rollback, and archive-ready state transitions;
  - immutable version publication and verified rollback;
  - compatibility checks against agent, department, capability, tool, model, permission,
    autonomy, and project scope;
  - owner-approved agent assignments;
  - benchmark cases with per-case evidence and a high-risk approval gate;
  - governed execution with schema validation, secret rejection, timeout, cancellation,
    and persisted run evidence.
- `agent:skill` is a policy action with `agent:plan` scope and L2 autonomy. The delegation
  engine maps it to the skill executor and records completion, blocked, failed, or
  approval-required outcomes.
- The mission compiler and agent loop receive the owner's assigned and enabled skills as
  `available_skills` on delegation requests.
- Owner-only HTTP routes cover registry inspection, version publication, replay,
  validation, approval, lifecycle changes, rollback, benchmarks, assignments, and the
  compatible-skill list.

## Security boundaries

- Only the owner can create, publish, approve, enable, assign, benchmark, roll back,
  deprecate, or quarantine a skill. The owner actor is checked for L4 plus authenticated
  trust.
- Agents cannot create skills or approve their own assignments.
- Skill execution re-checks the approved assignment, the agent directory, the permission
  ceiling, the minimum autonomy, the project scope, and required tool/model dependencies.
- High-risk skills cannot be approved until a benchmark run passes.
- Secret-like input keys and values are rejected before any tool runs.
- Every lifecycle change, assignment decision, benchmark, and execution writes an audit
  event. Skill change records are append-only.
- No paid third-party AI API, credential, or external model call was added.

## Verification

| Check               | Command                                                                                         | Result                                           |
| ------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Typecheck           | `npm run lint`                                                                                  | exit 0                                           |
| Full Node suite     | `npm test`                                                                                      | 617 tests, 606 passed, 0 failed, 11 Docker skips |
| Focused skill suite | `npx tsx --test control-plane/tests/skills.test.ts control-plane/tests/skill-ecosystem.test.ts` | 18/18 passed                                     |
| Migration suite     | `npx tsx --test control-plane/tests/m1-migrations.test.ts`                                      | 3/3 passed                                       |
| Production build    | `npm run build`                                                                                 | exit 0                                           |
| Control-plane E2E   | `npm run test:e2e:control-plane`                                                                | 29/29 passed                                     |

The 11 skips are Docker-dependent tests. They are not passes.

Focused tests cover:

- full lifecycle from registration through assignment and agent execution;
- denial without an approved assignment;
- incompatible agents, permission ceilings, cross-project input, and secret input;
- immutable versions and verified rollback;
- high-risk benchmark gating and per-case evidence;
- timeout and pre-execution cancellation;
- mission compiler discovery of only assigned and enabled skills;
- real delegation task execution through `agent:skill` with the skill service;
- quarantine of imported skills until the owner tests them.

## Honest limits

- **Live model selection: `NOT TESTED`.** No local model was run. Model availability is a
  deterministic predicate in tests.
- **Automatic skill task planning: `NOT TESTED`.** The mission compiler attaches assigned
  skills to delegation requests, but the planner does not yet choose `agent:skill` as a task
  action. The delegation handler itself is proven by a directly queued task.
- **Skill management UI: `NOT TESTED`.** This phase adds owner-only APIs, not a new
  console screen.
- **Benchmarks: `REAL PARTIAL PASS`.** They replay deterministic tool calls and assertions.
  They do not measure real business outcomes or model quality.
- **Delegation execution: `REAL PASS` in-process.** The test uses a real SQLite delegation
  store and engine, but no external scheduler or distributed worker.
- **Docker isolation: `BLOCKED BY ENVIRONMENT`.** The 11 container tests were skipped in
  this run.
- The owner remains the final authority for high-risk approval. A passing benchmark is a
  gate, not automatic consent.
- The overall production decision remains **NO-GO** pending the existing release,
  payment-provider, and independent security-audit work.

## Evidence

- `docs/tejaura-forge/evidence/phase-23-4-skill-capability-ecosystem.json`
- `control-plane/tests/skills.test.ts`
- `control-plane/tests/skill-ecosystem.test.ts`
- `control-plane/tests/m1-migrations.test.ts`
