# Prompt 7 — Security, Governance, and Architecture Audit

**Audit date:** 2026-11-22
**Branch:** `control-panel-prototype`
**Auditor:** OpenHands implementing agent
**Independence:** **Not independent.** This is an internal audit performed by the agent
that implemented Prompt 6. Prompt 7 still requires a separate reviewer or an explicit
owner waiver before it can be certified.

---

## 1. Scope

- Owner authentication, session transport, CSRF, RBAC, and approval boundaries.
- L4 owner authority and L3 agent ceiling.
- Canonical project read/write paths added in Prompt 6.
- Secret handling, paid-provider exclusion, endpoint guards, and container boundaries.
- SQLite migrations, ownership isolation, and optimistic concurrency.
- Dependency and secret scanning.
- Architecture consistency with the core module and API contracts.

## 2. Method

1. Reviewed auth, policy, approval, project, mission, delegation, execution, and
   integration-adjacent code paths.
2. Searched for hardcoded credentials, paid AI endpoints, unsafe SQL interpolation,
   command execution, path traversal, and missing response headers.
3. Ran `npm audit` for production and development dependencies.
4. Ran the full test suite, the mission reliability audit, typecheck, and production build.
5. Added regression tests for the findings that were fixed.

## 3. Findings

### P7-M1 — Canonical project service lacked defense-in-depth owner checks (Medium, fixed)

`ProjectService` relied on route middleware for owner authentication, and
`ensureManagedProject` accepted a managed project without checking `created_by`. A caller
that reached the service with a different owner context could materialize a canonical
identity for another owner's managed project.

**Fix:** every project mutation now checks `actor.type === 'owner'` and
`trusted_authenticated === true`. `ensureManagedProject` rejects records whose
`created_by` does not match the current owner. Regression coverage:
`control-plane/tests/m3-projects.test.ts` — “denies agent writes and foreign
managed-project linking”.

### P7-L1 — Missing transport security headers (Low, fixed)

API responses set `X-Content-Type-Options`, `Referrer-Policy`, and `X-Frame-Options`,
but not HSTS or a permissions policy.

**Fix:** added `Permissions-Policy` for camera, microphone, and geolocation, and
conditional `Strict-Transport-Security` when the request is secure or forwarded as HTTPS.

### P7-L2 — Sample UI references commercial provider endpoints (Low, accepted)

`src/forge/connections-data.ts` contains prototype sample data for Groq, Gemini, and
OpenAI-compatible endpoints. It is display-only and does not call providers, but it can
look like an approved integration path.

**Decision:** accept for the prototype. Stage 5 activation remains owner-gated, and the
runtime endpoint guard and provider tests reject paid endpoints. Remove or relabel the
sample before production.

### P7-I1 — No Content-Security-Policy on the HTML shell (Informational)

The dev preview intentionally permits Vite and iframe preview behavior. CSP should be
applied at the production reverse proxy after the final asset and frame policy is chosen.

### P7-I2 — Internal link service trusts caller identifiers (Informational)

`ProjectService.linkProject` does not resolve managed or delegation ownership itself. The
public route validates delegation ownership, and managed links are not exposed as a write
route. Keep the service internal or add validators if another caller is introduced.

### P7-I3 — Real container tests were skipped in this run (Informational)

Docker with `node:22-alpine` was unavailable. The 10 skipped tests are existing container
and delegation tests. They are not counted as passes.

## 4. Governance review

- Owner remains the only actor allowed to approve L3/L4 sensitive actions.
- Agents remain capped at L3; the project service now also rejects agent writes.
- Requester self-approval and agent self-approval remain blocked by the approval service
  and its regression tests.
- No paid AI API, paid fallback, external connector, or outbound side effect was added.
- Project writes require owner session, CSRF header, and RBAC permission.
- Canonical project reads are owner-scoped and do not expose another owner's records.

## 5. Architecture review

- The project read model follows the contract: reads use `/api/v1/read/projects`; writes
  stay on `/api/projects` and its subroutes. There is no duplicate canonical write path.
- Migration `015_canonical_projects` is additive, idempotent, and indexed for owner and
  link lookups.
- Mission start links delegation projects to the canonical identity; a link failure is
  audited and does not roll back a started mission.
- Versioned updates use optimistic concurrency and return `PROJECT_VERSION_CONFLICT`.
- Evidence and decision supersession is restricted to the same project.

## 6. Verification evidence

| Check                     | Result                       |
| ------------------------- | ---------------------------- |
| `npx tsc --noEmit`        | Pass                         |
| `npm test`                | 174 pass, 0 fail, 10 skipped |
| Mission reliability audit | 16 pass, 0 fail, 2 skipped   |
| `npm run build`           | Pass                         |
| `npm audit` (prod + dev)  | 0 vulnerabilities            |

Skipped tests require Docker with `node:22-alpine`.

## 7. Release position

No Critical or High finding is open. The internal audit is a **conditional pass**:

1. a separate reviewer must repeat the audit or the owner must waive independence;
2. Docker container tests must run on a Docker-capable host;
3. physical GPU/AirLLM verification remains pending;
4. Stage 5 external connectors remain inactive until owner credentials, grants, and
   explicit approval are provided;
5. production CSP and transport policy must be set at the reverse proxy.
