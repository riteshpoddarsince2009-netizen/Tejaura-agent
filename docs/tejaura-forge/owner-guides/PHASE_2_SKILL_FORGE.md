# TEJAURA Skill Forge — Owner Workspace

The Skill Forge is the owner-facing workspace for the existing governed skill service. Open **Workspaces → Skill Forge** (`#/workspaces/skills`).

## Owner workflow

1. Register a skill. Registration creates a draft only; it does not assign the skill to any agent.
2. Set its category, supported task types, risk level, minimum autonomy, required tool/model/permission IDs, and compatible agents/departments.
3. Publish an immutable version with an input schema, registered tool steps, assertions, and a replay input.
4. Run validation and replay. A version that fails either check must not be approved.
5. For high- or critical-risk skills, run benchmark cases and inspect the saved evidence. Passing benchmarks are required for approval.
6. Approve the exact version as the owner, then enable the skill.
7. Request assignment to an agent and approve or deny that request. Existing assignments can be revoked.

## Governance

The workspace calls the existing owner-authenticated `/api/skills` routes. It does not loosen backend policy. At execution time TEJAURA continues to check assignment status, agent compatibility, allowed tools, required permissions, model availability, autonomy ceiling, project scope, input schema, timeout and cancellation. Imported/non-owner skills remain subject to quarantine rules.

## Important boundaries

- A skill is not an arbitrary prompt. A version must reference registered tool IDs and provide valid JSON schemas and replay inputs.
- Model IDs and tool IDs must exist in the current TEJAURA registries. Entering an unknown identifier will fail validation or compatibility checks.
- Publishing a version does not make it active. The owner must validate/replay and approve the intended version.
- This phase exposes lifecycle management in the UI. It does not yet make the planner automatically choose `agent:skill` tasks; planner-side skill selection is a later integration phase.
- The workspace is a management interface, not proof that all workforce agents have working model adapters or execution paths.
