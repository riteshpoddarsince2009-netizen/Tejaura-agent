# Phase 14 — Authorized Security Testing

Status: implemented and verified.

## Goal

Give the operator real offensive-security capability without allowing it to be pointed at a
system the owner does not control.

## Fail-closed rule

No scope manifest, no scan. Every engagement requires all of the following before a scanner is
called:

- a non-empty target list;
- a verified ownership proof for every target (`dns_txt`, `file`, or `registrar`);
- a signed owner authorization whose signer matches the owner;
- a valid, current time window;
- a positive rate limit no higher than 10 requests per second;
- only allowlisted capabilities.

## Capabilities

`recon`, `dependency_cve`, `container_cve`, `secret_scan`, `sast`, `dast`, `api_fuzz`,
`tls_review`, and `header_review`.

## Lab mode

Lab mode requires an isolated network with no public egress. Every lab target must be localhost,
a private address, or a `.lab`, `.test`, or `.internal` host. A public host is rejected before the
scanner is called.

## Out-of-scope protection

Every request is normalized and checked against the manifest before the scanner receives it. A
request to an unlisted host returns `OUT_OF_SCOPE_TARGET` and never reaches the scanner. Excluded
paths return `EXCLUDED_PATH`. Findings returned for hosts outside the scope are discarded.

## Rate limiting

The service enforces the manifest rate limit per engagement. A burst above
`rate_limit.requests_per_second` returns `RATE_LIMIT_EXCEEDED`. An optional `max_requests` budget
is also enforced.

## Findings

Findings are stored with severity, target, path, capability, detail, and reproduction steps. A
finding sink can forward them to project evidence or improvement proposals. Fixes still require
owner approval before deployment.

## Persistence

Migration `037_security_engagements` adds:

- `security_engagements`
- `security_scans`
- `security_findings`

## Owner routes

- `GET /api/security/engagements`
- `POST /api/security/engagements`
- `GET /api/security/engagements/:id`
- `GET /api/security/engagements/:id/findings`
- `POST /api/security/engagements/:id/run`

`/api/security-testing/*` aliases the same routes.

## Tests

`control-plane/tests/security-scope.test.ts` covers:

- a scan without a manifest is denied;
- a target without an ownership proof is denied;
- an unverified ownership proof is denied;
- an out-of-scope host is never contacted;
- the rate limit is enforced;
- lab mode rejects a public target;
- excluded paths are denied and findings are stored.

## Permanent exclusions

Any target without an ownership proof, credential theft, persistence, malware, and evasion of a
target's controls remain out of scope.
