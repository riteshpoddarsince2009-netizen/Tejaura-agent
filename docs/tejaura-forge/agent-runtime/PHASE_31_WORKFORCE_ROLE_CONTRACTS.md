# Phase 31 — Canonical Workforce Role Contracts

## Objective

Make each departmental role a real execution contract instead of a name in a
catalogue, and prove the contract on the production dispatch path.

## Implementation

- `OrganisationRouteInput` now accepts `requested_agent_ids`, `workspace_files`,
  and `test_command`.
- The CEO routing service validates each requested agent: it must exist, it must
  not be the CEO or a retired/blocked agent, it must belong to a selected
  department, one requested agent is allowed per department, and it must pass the
  real execution readiness check.
- `OrganisationRouteAssignment` stores the requested agent plus optional owner
  workspace files and test command. The existing assignment JSON column carries
  this data; no migration is required.
- `OrganisationExecutionService.selectExecutor()` uses the requested agent when it
  is ready. Otherwise it fails closed before dispatch.
- Every delegated department task receives a canonical `role_contract` with the
  canonical agent id, role title, department, mission, capabilities, limitations,
  acceptance requirements, tools, memory access, autonomy ceiling, input/output
  schemas, owner-request flag, and a SHA-256 contract hash.
- The delegation engine injects the role mission and capabilities into every
  model-assisted prompt and attaches `metadata.role_execution` to every agent
  result. The result metadata repeats the contract hash and canonical agent id.
- Engineering roles now route to the real `engineering` sandbox adapter. Owner
  workspace files and an allowlisted test command can be carried into the
  isolated container task.
- The compliance and risk roles now use the deterministic security review
  adapter instead of waiting on an advanced local security model. They analyse
  supplied evidence deterministically and state assumptions and unknowns; this is
  not presented as advanced model reasoning. The three security-division roles
  remain on the Phase 21 workflow and are reported as partially operational for
  canonical dispatch while being operational through that workflow.

## Verification

Command:

```bash
TEJAURA_CONTAINER_COMMAND="sudo -n docker" \
TEJAURA_PHASE31_SANDBOX=isolated_container_v1 \
npm run verify:workforce
```

Result (2026-12-27):

- 61 departmental roles and the CEO were loaded.
- 58 ready roles were routed, clarified, owner-approved, dispatched, executed,
  and independently QA-accepted.
- 58 roles are `VERIFIED_OPERATIONAL` with a matching role-contract hash.
- 3 roles (`red_team_ethical_hacker`, `blue_team_defence`, `security_auditor`)
  execute through the Phase 21 security-division workflow and are
  `PARTIALLY_OPERATIONAL` for canonical dispatch.
- 0 roles remain `BLOCKED`, `REGISTERED_ONLY`, `NOT_IMPLEMENTED`, or
  `IMPLEMENTED_BUT_NOT_VERIFIED`.
- `npm run verify:ecosystem` reports 62 operational agent records (61 roles plus
  the CEO), 59 delegation-ready, 3 division-backed, and 0 blocked in this
  environment.
- Engineering roles ran real `node --test` commands inside the
  `isolated_container_v1` Docker sandbox.
- No model worker, external transmission, paid API, deployment, publish,
  purchase, or credential change was used.

Evidence: `docs/tejaura-forge/evidence/phase-31-workforce-acceptance.json`.

## Honest limits

- The run disables the model worker to test deterministic role contracts. It
  proves routing, delegation, role contracts, task execution, sandbox test
  evidence, and independent QA. It does not prove live local-model quality.
- Multiple roles share an execution adapter, but each task carries a distinct
  canonical contract and returns its own role identity and contract hash.
- The security-division roles are verified by the Phase 21 workflow, not by
  canonical dispatch. Their division evidence remains separate.
- The CEO is verified as the routing and accountability layer, not as a
  dispatch target.
- Production readiness remains `NO-GO` until the owner authorizes deployment.
