# Prompt 6 — M3 Canonical Project Read Model

**Validation date:** 2026-11-22
**Branch:** `control-panel-prototype`
**Scope:** M3 canonical project identity, evidence, decisions, activity, and the
read model used by the autonomous operations surface.

---

## 1. What changed

Migration `015_canonical_projects` adds:

- `projects` — one canonical identity per owner project, with versioning and links to
  `managed_projects` and `delegation_projects`;
- `project_evidence` — verified, missing, and stale evidence with source provenance and
  supersession;
- `project_decisions` — owner decisions with supersession links;
- `project_activity` — project, task, approval, deployment, audit, memory, and evidence
  activity entries.

The new `control-plane/projects` module provides:

- `ProjectService` — create, read, versioned update, linking, evidence, decisions, and
  activity;
- `SqliteProjectStore` — prepared SQL, owner-scoped queries, unique links, transactions;
- `project-types.ts` — typed records and outcomes.

## 2. API surface

Read model (no duplicate write path):

- `GET /api/v1/read/projects`
- `GET /api/v1/read/projects/:id`

The `:id` may be a canonical `proj_` identifier, a managed project identifier, or a
delegation project identifier. The read route resolves or materializes the canonical
identity before returning it. Project detail includes evidence, decisions, activity,
missions, tasks, and `linked_delegation_project_id`.

Canonical writes stay on the existing project path:

- `POST /api/projects` and `PATCH /api/projects/:id` now create or refresh the canonical
  identity automatically and return `canonical_project`.
- `POST /api/projects/:id/evidence`
- `POST /api/projects/:id/decisions`
- `POST /api/projects/:id/activity`
- `POST /api/projects/:id/canonical-link`

Mission start now links the created delegation project to the canonical project through
`CeoOrchestrator.onDelegationProjectLinked`. A link failure is audited as
`project.canonical_link.failed` and does not roll back a successfully started mission.

## 3. Security and governance

- Every store query is owner-scoped; cross-owner reads and writes return
  `PROJECT_NOT_FOUND`.
- Owner authentication and CSRF protection are enforced by the existing control-plane
  middleware.
- Versioned updates use optimistic concurrency; stale writes return
  `PROJECT_VERSION_CONFLICT`.
- Evidence and decision supersession is restricted to the same project.
- Unique managed/delegation links prevent two canonical identities from claiming the same
  legacy record.
- No paid AI API, network connector, credential, or external side effect was added.
  Stage 5 connector execution remains owner-gated and requires separate credentials and
  approval.

## 4. Validation

- `npx tsc --noEmit` — pass.
- `control-plane/tests/m3-projects.test.ts` — 5 pass.
- `control-plane/tests/m3-project-api.test.ts` — 1 pass.
- `control-plane/tests/m1-migrations.test.ts` — 3 pass; migrations 1–15.
- Full `npm test` — 174 pass, 0 fail, 10 skipped (Docker unavailable in this workspace).
- Mission reliability audit — 16 pass, 0 fail, 2 skipped (Docker unavailable).
- `npm run build` — pass.
- The skipped tests are the existing real-container tests. They are not counted as
  passes.

## 5. Deferred

Stage 5 live external connectors are not activated in this prompt. Activation requires
owner-provided credentials, an explicit connector grant, and owner approval for every
external write, publish, deploy, or payment action. The canonical project read model is
the identity and evidence layer those connectors must use.
