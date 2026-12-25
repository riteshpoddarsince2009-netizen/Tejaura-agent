# Phase 15 — Self-Build Delegation

Status: implemented in the fail-closed default mode. External builder use still requires an owner
decision.

## Goal

Turn a capability gap into a reviewable build brief, without letting the agent bypass the owner's
review, tests, or merge control.

## Default mode

Until the owner decides which builder exception is acceptable, the service runs in
`human_triggered` mode. It prepares the brief and asks the owner to start the builder manually. It
does not call a third-party builder API.

The three supported modes are:

- `human_triggered` — default, no external call;
- `local` — local or self-hosted builder, no third-party AI API;
- `external` — blocked unless `TEJAURA_SELF_BUILD_ALLOW_EXTERNAL_BUILDER=1` or the owner passes
  `allowExternalBuilder: true`.

## Build brief

A brief must contain:

- the problem;
- the capability gap;
- at least one evidence reference;
- at least one acceptance test;
- at least one likely file to touch;
- a rollback plan;
- an optional project id and budget.

A brief without acceptance tests is rejected with `ACCEPTANCE_TESTS_REQUIRED`. A brief without
evidence, files, or a rollback plan is rejected before it is stored.

## Limits

- Maximum build briefs and jobs per UTC day (`dailyLimit`, default 3).
- One active build in flight.
- Explicit budget cap (`maxBudgetUsd`, default 25).
- The operational kill switch blocks submission.
- Only the owner can submit, cancel, or complete a job.

## Builder client

`ExternalBuilderClient` reads the builder token inside the client. The token is never returned to
the service, the API response, the stored job, or the audit metadata. `GitHubIssueBuilderClient`
opens a GitHub issue with the rendered brief. Both fail closed when the token or endpoint is
missing.

## Review and merge

Completion requires sandbox test evidence and independent review evidence. Missing evidence returns
`TESTS_REQUIRED` or `INDEPENDENT_REVIEW_REQUIRED`. `approveJob`, `approveBrief`, and `mergeJob`
always return `OWNER_MERGE_REQUIRED`; the service has no self-merge path.

## Persistence

Migration `038_self_build_delegation` adds:

- `self_build_briefs`
- `self_build_jobs`

## Owner routes

- `GET /api/self-build/status`
- `GET /api/self-build/briefs`
- `POST /api/self-build/briefs`
- `GET /api/self-build/briefs/:id`
- `GET /api/self-build/briefs/:id/render`
- `POST /api/self-build/briefs/:id/submit`
- `GET /api/self-build/jobs`
- `GET /api/self-build/jobs/:id`
- `POST /api/self-build/jobs/:id/complete`
- `POST /api/self-build/jobs/:id/cancel`

## Owner decision still needed

The owner must choose whether to allow an external builder exception, a local/self-hosted builder,
or keep the human-triggered default. No external builder call is possible without that decision.

## Tests

`control-plane/tests/self-build.test.ts` covers:

- a brief without acceptance tests is rejected;
- an external builder is not called without explicit authorization;
- the builder token never appears in the result;
- one build in flight is enforced;
- the daily brief limit is enforced;
- the kill switch blocks submission;
- completion requires tests and independent review;
- agents cannot submit, approve, or merge.
