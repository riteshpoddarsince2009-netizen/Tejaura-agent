# TEJAURA Evolution Engine — Phase 4 Implementation

**Status:** Phase 4 implemented, tested, and documented.
**Scope:** owner approval requests, owner-only apply, immutable application records, rollback artifacts, and the applications ledger.
**Out of scope:** post-apply monitoring and rollback execution (implemented in Phase 5) and capability/model/agent version promotion (Phase 6).

---

## 1. What was built

| Capability                                          | Implementation                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| Request an owner approval for an evaluated proposal | `EvolutionIntegrationService.requestApproval`                            |
| Keep `awaiting_approval` distinct from `approved`   | `evolution_proposals.status` transitions                                 |
| Reconcile owner decisions from the Approval Inbox   | `reconcileProposal` / `reconcileApprovals`                               |
| Owner-only apply with an approval check             | `EvolutionIntegrationService.apply`                                      |
| Immutable artifact and SHA-256 hash                 | `evolution_applications.artifact_json`, `artifact_hash`                  |
| Required rollback artifact                          | `evolution_applications.rollback_artifact_json`                          |
| Application ledger and detail                       | `GET /api/evolution/applications`, `GET /api/evolution/applications/:id` |
| Applications tab and owner gate in the dashboard    | `src/components/EvolutionView.tsx`                                       |

The flow is:

```
evaluated proposal
  -> request-approval
  -> approval pending + proposal awaiting_approval
  -> owner decision in the Approval Inbox
  -> reconcile: proposal approved (or rejected)
  -> owner apply with rollback artifact
  -> evolution_applications row + proposal applied
```

A passing experiment is still only evidence. It never auto-approves and never auto-applies.

---

## 2. Approval request

`POST /api/evolution/proposals/:id/request-approval` requires:

- the proposal belongs to the authenticated owner;
- the latest sandbox experiment is `passed`;
- the proposal status is `evaluated`, `awaiting_approval`, or `approved`;
- the requested environment is `local` or `production`;
- `expires_in_hours` is an integer from 1 to 720 (default 24).

The service creates a single-use `ApprovalService` request with:

```
action:        improvement:apply
requested_by:  evolution_engine
subject_type:  task
subject_id:    <proposal_id>
environment:   local | production
resources:     [<proposal_id>]
permissions:   [improvement:apply]
single_use:    true
```

The proposal moves to `awaiting_approval` and stores the approval ID. Re-requesting while an
approval is pending or approved returns the existing approval instead of creating a duplicate.

The owner decides through the existing `/api/approvals/:id/decide` route. Evolution never
self-approves, and an agent cannot decide the approval.

---

## 3. Decision reconciliation

The owner decision is stored in `ApprovalService`. Evolution synchronizes it when proposals are
listed or fetched:

- approval `approved` -> proposal `approved`;
- approval `rejected` or `expired` -> proposal `rejected`, and the source finding returns to `open`;
- approval `pending` -> proposal stays `awaiting_approval`.

Reconciliation emits audit events only when the proposal status changes.

---

## 4. Owner-only apply

`POST /api/evolution/proposals/:id/apply` requires:

- an authenticated owner context (the service also rejects agents directly);
- an approved, single-use approval linked to the proposal;
- a passing sandbox experiment;
- a non-empty `rollback_artifact` JSON object;
- optional `artifact` JSON object, `artifact_type`, and `monitor_window_hours` (1-720, default 24).

The service:

1. re-checks the approval status and experiment result;
2. builds the immutable artifact from the proposal, experiment, approval, and owner payload;
3. computes a stable SHA-256 hash over the artifact;
4. consumes the approval through `ApprovalService.verifyAndConsumeApproval`;
5. inserts an `evolution_applications` row with `status: applied`, `monitor_status: pending`;
6. moves the proposal to `applied`;
7. writes an `evolution.change.applied` audit event.

Apply is idempotent for an existing application: repeating the call returns the recorded
application instead of consuming the approval again.

The application is a ledger record. It does not deploy code or mutate production. Phase 5 adds
post-apply monitoring and rollback execution against this record; see `PHASE_5_IMPLEMENTATION.md`.

---

## 5. API

| Method | Route                                           | Purpose                                         |
| ------ | ----------------------------------------------- | ----------------------------------------------- |
| POST   | `/api/evolution/proposals/:id/request-approval` | Create the owner approval request               |
| GET    | `/api/evolution/proposals/:id/approval`         | Read the linked approval                        |
| POST   | `/api/evolution/proposals/:id/apply`            | Owner-only apply with rollback artifact         |
| GET    | `/api/evolution/applications`                   | List applied changes                            |
| GET    | `/api/evolution/applications/:id`               | Application detail with proposal and experiment |

All routes use the existing owner session, RBAC, and `{ ok, data }` / `{ ok: false, code, error }`
envelope.

---

## 6. Security invariants

- `awaiting_approval` is not `approved`; only the owner decision moves the proposal.
- The approval requester is `evolution_engine`, so the designated owner can review it.
- The approval is single-use and consumed exactly once.
- Apply requires an authenticated owner at the service boundary, not only at the route.
- A missing or empty rollback artifact is rejected.
- The artifact hash is deterministic and stored with the application.
- Agents cannot approve, apply, or consume the approval.
- No paid API fallback is introduced.

---

## 7. Verification

- `npx tsc --noEmit` passes.
- `npm test`: 341 tests, 330 pass, 0 fail, 11 skipped (Docker unavailable).
- Control-plane Playwright: 21 passed, including the Phase 4 approval/apply flow.

---

## 8. Known limitations

- Apply records an owner-approved ledger entry; it does not perform a production deployment.
- Phase 5 implements monitoring checks, regression detection, rollback execution, and pre-approved
  guardrail rollback. Capability/model/agent version promotion remains Phase 6.
- The UI shows approval state and application details but delegates the approval decision to the
  existing Approval Inbox.
