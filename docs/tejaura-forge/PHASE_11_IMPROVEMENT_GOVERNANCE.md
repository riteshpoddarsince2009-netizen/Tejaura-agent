# Phase 11 — Improvement Governance

**Status:** Phase 11 complete, pending owner review. Verified 2026-11-22 against the working tree.

## Goal

Make the improvement loop usable in production without letting an agent approve or apply its own
change. The detector proposes; independent reviewers gate; the owner keeps the final authority for
sensitive changes; every application is reversible and monitored.

## Lifecycle

1. **Detect** — `ImprovementDetectorService` reads real failure signals and creates deduplicated
   proposals. Signals come from failed missions, retried-and-failed tasks, owner-rejected approvals,
   support SLA breaches, and content with repeated failed publish attempts.
2. **Propose** — `ImprovementService.propose` requires evidence and a change class. Manual proposals
   carry `source: manual`; detector proposals carry `source: failure_detector` and measured evidence.
3. **Experiment** — a candidate needs at least 30 samples at 0.95 confidence, a higher candidate
   score, and no guardrail regression.
4. **Review** — an independent QA reviewer must approve. A security review is optional, but if one
   exists it must approve. Sensitive change classes and high-risk proposals also require owner review.
   Self-review is rejected.
5. **Apply** — owner apply is allowed after review. Agent apply requires an active owner standing
   policy limited to low-risk `prompt`, `skill`, `cadence`, or `config` changes. The apply request must
   include a non-empty rollback artifact. If QA reviewed an artifact hash, apply must present the same
   hash.
6. **Monitor** — `monitor` compares the observed metric with the experiment baseline. Regressions
   mark the application `regressed`; when the owner enabled `auto_rollback_on_regression`, the
   application and proposal roll back automatically. Otherwise the owner is notified.
7. **Rollback** — owner-only. The rollback reason, actor, and timestamp are stored and audited.

## Change classes

`prompt`, `skill`, `cadence`, `config`, `workflow`, `code`, `production`, `publishing`, `money`,
`credentials`, `governance`.

Sensitive classes: `production`, `publishing`, `money`, `credentials`, `governance`. These always
need owner review.

## Data

Migration `035_improvement_governance` adds:

- `improvement_proposals.change_class`, `likely_cause`, `test_plan`, `rollback_plan`, `source`,
  `dedupe_key`.
- `experiments.cases_json` and `business_kpi_regression`.
- `change_applications.standing_policy_id`, `artifact_hash`, `candidate_artifact_json`,
  `monitor_window_hours`, `auto_rollback_on_regression`, `monitor_status`.
- `improvement_reviews`, `improvement_standing_policies`, and `improvement_monitor_checks`.

The migration is additive and defaults existing rows to `workflow` / `pending`.

## API

- `GET /api/improvements`
- `POST /api/improvements`
- `POST /api/improvements/detect`
- `POST /api/improvements/:id/experiments`
- `GET /api/improvements/:id/reviews`
- `POST /api/improvements/:id/reviews`
- `POST /api/improvements/:id/evaluate`
- `POST /api/improvements/:id/apply`
- `GET/POST /api/improvements/standing-policies`
- `POST /api/improvements/standing-policies/:id/revoke`
- `POST /api/improvements/applications/:id/monitor`
- `GET /api/improvements/applications/:id/monitor-checks`
- `POST /api/improvements/applications/:id/rollback`

All routes are owner-authenticated with `governance:read` or `governance:write`.

## Trigger

`detect_improvements` runs the detector on the trigger daemon. The dashboard can also run it directly.

## Tests

- `control-plane/tests/improvement.test.ts` — evidence and sample gates, guardrail regression,
  self-review refusal, QA/security/owner gates, standing-policy exhaustion, artifact-hash binding,
  auto-rollback, and alert-only regression.
- `control-plane/tests/improvement-detector.test.ts` — detector dedupe, measured evidence, invalid
  windows, and the real SQLite signal reader.
- `control-plane/tests/business-ops-routes.test.ts` — detect, proposal change class, standing-policy
  creation/listing, invalid policy rejection, and self-review rejection.
- `control-plane/tests/m1-migrations.test.ts` — migration head and new table assertions.

Full suite: 422 tests, 411 pass, 11 Docker-dependent skips, 0 fail.

## Limits

- Experiment scores are still supplied by the caller. The review gates reduce risk; they do not make
  the score itself trustworthy.
- Monitoring compares against the experiment baseline, not a continuously learned counterfactual.
- Auto-rollback restores the recorded rollback artifact; it does not deploy code.
- The detector proposes from stored operational signals only. It does not inspect production traffic
  or external platforms directly.
