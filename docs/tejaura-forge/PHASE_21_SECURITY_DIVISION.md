# Phase 21 — Security division: Red, Blue, and Auditor

Status: implemented. The owner can register only owner-proven assets, scope a time-boxed and
rate-limited engagement, and drive a finding through independent Red, Blue, and Auditor roles.
The phase extends the Phase 14 security scope engine; it does not add a second scanner or a second
engagement store.

## Division roles

The catalogue now exposes five distinct security employees. Each is a separate workforce employee
with its own employee id, tool allowlist, permission ceiling, local model policy, and autonomy
ceiling.

| Role id                         | Responsibility                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `ethical_hacker`                | Authorized discovery and minimum proof under the engagement scope.               |
| `vulnerability_researcher`      | Research and reproduce suspected issues without contacting out-of-scope targets. |
| `exploit_validation_specialist` | Validate an exploit in the authorized scope and capture reproduction evidence.   |
| `blue_team_defender`            | Implement and evidence the fix.                                                  |
| `security_auditor`              | Independently retest the fix and close the finding.                              |

The old `application_security_engineer` role was renamed to `exploit_validation_specialist`; the
catalogue still has exactly **61 roles across 9 departments**.

## Data model

Migration **45** (`045_security_division`) adds:

- `security_assets` — owner-owned target, kind, environment, ownership proof, exclusions, status,
  and owner approval timestamp.
- `security_retests` — independent retest result, evidence, auditor employee, notes, and timestamps.
- `security_engagements` gains `asset_ids_json`, `production_approved`, `emergency_stopped_at`, and
  `emergency_stop_reason`.
- `security_findings` gains `asset_id`, workflow `status`, assigned/fixed/verified employee ids,
  fix evidence, reproduction evidence, retest result, update timestamp, and closed timestamp.

The existing `security_scans` and `security_engagements` tables remain the Phase 14 source of truth.
`SecurityDivisionService` calls `SecurityScopeService.createEngagement()` and persists the asset link
on the same engagement record.

## Policy invariants

- Every mutating method checks `ctx.actor.type === 'owner'`. Agent callers get
  `SECURITY_OWNER_ONLY`.
- An asset needs a matching DNS, file, or registrar ownership proof. It starts `pending` and cannot
  be used until the owner authorizes it.
- An engagement needs at least one authorized asset, a valid time window, an integer rate limit from
  1 to 10 requests per second, and a signed owner authorization. The division service creates the
  owner-session authorization when the owner starts the engagement.
- A production asset requires `production_approved: true` for each engagement.
- The owner can emergency-stop an engagement. The shared `security_engagements` row becomes
  `revoked`, so the Phase 14 `runScan()` path refuses further scans.
- A finding without reproduction steps and reproduction evidence is rejected with
  `FINDING_REPRODUCTION_REQUIRED`; it is never downgraded.
- Red roles validate a finding. Only `blue_team_defender` can be assigned a fix and mark it fixed.
  Only `security_auditor` can retest and close it.
- `fixed_by_employee_id` can never equal the auditor who verifies. The service returns
  `FINDING_IMPLEMENTER_CANNOT_VERIFY`.
- The auditor who verified the fix is the only employee who can close it.
- Fix and retest steps require evidence. Failed retests return the finding to `fix_in_progress`.
- Destructive testing, denial of service, persistence, credential theft, real-user targeting, and
  bulk data extraction are rejected by the finding activity screen.
- Every mutation is audited under the `security` resource type.

## Owner API

- `GET /api/v1/security/division/overview`
- `GET/POST /api/v1/security/assets`
- `POST /api/v1/security/assets/:id/authorize`
- `POST /api/v1/security/assets/:id/revoke`
- `GET/POST /api/v1/security/engagements`
- `POST /api/v1/security/engagements/:id/emergency-stop`
- `GET/POST /api/v1/security/findings`
- `POST /api/v1/security/findings/:id/validate`
- `POST /api/v1/security/findings/:id/assign-fix`
- `POST /api/v1/security/findings/:id/fix`
- `POST /api/v1/security/findings/:id/retest`
- `POST /api/v1/security/findings/:id/close`

## Dashboard

Activity → Security Division (`#/activity/division`) in
`src/components/SecurityDivisionView.tsx` shows:

- the five division employees and their model policy;
- the asset registry with authorize and revoke actions;
- engagement creation with time window, rate limit, exclusions, production approval, and lab mode;
- emergency stop with a reason;
- the finding ledger and a detail pane that drives validate, assign, fix, retest, and close.

The UI is a control surface. It does not execute scans itself.

## Tests

- `control-plane/tests/security-division.test.ts` covers five distinct staff, proof authorization,
  production approval, emergency stop, reproduction rejection, role separation, evidence gates, and
  owner-only access.
- `control-plane/tests/security-division-routes.test.ts` covers the complete owner HTTP flow.
- `control-plane/tests/m1-migrations.test.ts` asserts migration 45 and the new tables.
- `control-plane/tests/ui-render.test.ts` renders the division workspace.
- `contracts/tests/workforce-catalogue-schema.test.ts` still enforces 61 roles and the renamed
  exploit-validation role.

## Limitations

- The Phase 14 scanner remains unavailable unless an authorized scanner is configured. The owner can
  record validated findings through the API and UI, but this phase does not add a network scanner.
- The division proves workflow separation and evidence gating; it is not a substitute for an
  independent human security audit.
- Real Android, payment-provider, and production network QA remain owner-dependent.
- No paid third-party AI API is used.
