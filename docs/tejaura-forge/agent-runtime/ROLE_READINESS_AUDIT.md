# Workforce Role Readiness Audit

Date: 2026-12-30
Branch: `integration/tejaura-ecosystem`

## Purpose

This audit answers a narrow question with code, not with catalogue claims:

> Does every registered organisation agent resolve to a real execution route?

It does not claim that every role has a live local model or that every specialist
has been quality-benchmarked. It proves route resolution, which is the prerequisite
for assigning work.

## Command

```bash
npm run verify:role-readiness -- --write=docs/tejaura-forge/evidence/role-readiness.json
```

The script creates a real control plane in a temporary state directory, seeds the
organisation registry, and calls `OrganisationExecutionService.checkAgent()` for
every registered agent.

## Latest Result

| Measure                                     | Result |
| ------------------------------------------- | ------ |
| Registered agents                           | 62     |
| Departments including the Office of the CEO | 10     |
| Departmental roles                          | 61     |
| CEO records                                 | 1      |
| Mission-handler routes ready                | 59     |
| Dedicated Security Division routes          | 3      |
| Blocked roles                               | 0      |

The 59 mission-handler routes include the CEO and 58 departmental roles. The three
dedicated routes are:

- Red Team & Ethical Hacker Agent
- Blue Team & Defence Agent
- Security Auditor Agent

These roles are intentionally not dispatched through the generic delegation
executor. They operate through the Phase 21 Security Division workflow, which
requires an authorised asset, a scoped engagement, a signed owner authorisation,
reproduction evidence, a fix, an independent retest, and auditor-only closure.

## Evidence

`docs/tejaura-forge/evidence/role-readiness.json` records every agent with its
department, runtime binding, execution adapter, readiness result, execution route,
and blockers.

## Honest Limits

- Route readiness is not model quality. A role can resolve an executor and still
  produce weak output if its selected local model is unsuitable.
- The Security Division roles need Phase 21 scope records before they can do real
  security work. A missing engagement blocks execution by design.
- The audit runs in development mode against a temporary SQLite database. It does
  not exercise a production deployment or multiple worker processes.
- This audit covers the organisation registry. The separate Phase 20 workforce
  employee roster and the Phase 21 division staff remain the assignment records.
