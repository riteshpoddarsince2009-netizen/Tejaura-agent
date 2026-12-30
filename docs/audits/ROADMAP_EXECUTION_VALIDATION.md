# Roadmap Prompts 1–10 — Execution Validation

**Validation date:** 2026-11-22
**Branch:** `control-panel-prototype`
**Authorization:** Owner instructed “ALL PROMPTS PROVIDED — BEGIN EXECUTION” and required C1/C2 to be fixed together first.
**Current authorization boundary:** Prompts 1–10 executed. Production release remains NO-GO pending independent audit sign-off, Docker container tests, physical GPU/AirLLM verification, and explicit owner acceptance.

---

## 1. Prompt sequence

| Prompt | Scope                                                               | Depends on                     | Execution state                                              |
| ------ | ------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------ |
| 1      | H1/H2 restart recovery and shutdown safety                          | C1/C2 cancellation remediation | Authorized; verified and hardened                            |
| 2      | H3/H4 atomic mission start, durable leases and fencing              | Prompt 1                       | Complete and verified                                        |
| 3      | M1–M7 mission consistency, retry intelligence and approval security | Prompts 1–2                    | Complete and verified                                        |
| 4      | L1–L4 remaining reliability and edge-case corrections               | Prompts 1–3                    | Complete and verified                                        |
| 5      | Full reliability, chaos and soak validation                         | Prompts 1–4                    | Complete: repeated runs passed                               |
| 6      | M3 / Stage 5 autonomous business operations engine                  | Prompt 5                       | Complete: M3 canonical project read model and links verified |
| 7      | Final independent security, governance and architecture audit       | Prompt 6                       | Internal audit complete; independent sign-off pending        |
| 8      | Final integration, UI/UX and end-to-end validation                  | Prompts 6–7                    | Complete: test:qa pass, 107 E2E pass                         |
| 9      | Documentation, knowledge transfer and operational handover          | Prompts 6–8                    | Complete: handover runbook and audit reports                 |
| 10     | Release readiness, staging certification and owner acceptance       | Prompts 6–9                    | Complete: conditional staging pass, production NO-GO         |

The required dependency order is:

```text
C1/C2 -> Prompt 1 -> Prompt 2 -> Prompt 3 -> Prompt 4 -> Prompt 5
      -> Prompt 6 -> Prompt 7 -> Prompt 8 -> Prompt 9 -> Prompt 10
```

Prompts 3 and 4 both depend on Prompt 2. Prompt 4 additionally depends on M1, M5 and M7
from Prompt 3, so Prompt 3 must complete first.

---

## 2. Conflicts and constraints

1. The original Prompt 1–10 text says “do not execute.” The owner’s later explicit
   authorization supersedes that instruction for the current milestone.
2. Prompt 6 permits hosted inference and multiple providers. The repository constraint
   remains no paid third-party AI API and no paid fallback. Any provider work must stay
   local-first or use owner-approved free infrastructure.
3. Prompt 7 requires independent verification. The implementing agent cannot self-certify
   an independent audit. Prompt 7 will need a separate audit pass or explicit owner waiver.
4. Prompt 10 forbids production deployment, PR merge and external publishing without
   separate owner approval. Those gates remain in force.
5. Docker is available in this workspace when the daemon is started and
   `node:22-alpine` is present. Real container tests run instead of being skipped.
6. The browser preview is a development/preview server, not a production deployment.

---

## 3. Current C1/C2 and Prompt 1 evidence

- C1 mission cancellation now traverses every non-terminal delegation task through
  `cancelProjectTasks`.
- C2 task cancellation propagates the delegation abort signal into the execution job and
  the container adapter.
- Interrupted execution jobs are never automatically re-executed.
- Interrupted delegation jobs whose external outcome is unknown are quarantined as
  `FAILED` with `INTERRUPTED_DELEGATION_UNKNOWN_OUTCOME` instead of being requeued.
- Graceful shutdown rejects new work, aborts or drains active jobs, waits for persistence,
  and reports `cleanup_failures`.
- The server exits non-zero when shutdown cleanup is unconfirmed.
- Regression coverage:
  - `control-plane/tests/audit/mission-reliability-audit.test.ts`
  - `agents/tests/stage461-audit.test.ts`
  - `execution/tests/stage4-execution.test.ts`

---

## 4. Approval checkpoints

Execution must stop for explicit owner approval before:

- merging any pull request;
- deploying to production or staging;
- publishing externally;
- spending money or provisioning paid infrastructure;
- changing production credentials or configuration;
- accepting an unresolved Critical or High finding at release.

---

## 5. Prompt 2 evidence

- Report: `docs/audits/PROMPT_2_RELIABILITY_HARDENING.md`.
- Migration `012_delegation_task_fencing` adds lease tokens and generations.
- Mission start finalization is atomic and version-guarded.
- Full suite: 176 tests, 176 pass, 0 fail, 0 skipped with Docker available.

## 6. Prompt 3 evidence

- Report: `docs/audits/PROMPT_3_MISSION_CONSISTENCY.md`.
- Migration `013_delegation_retry_backoff` adds `next_attempt_at` and
  `recovery_count` with a due-retry index.
- Retry backoff is bounded; recovery attempts have a separate budget.
- Mission status, event and checkpoint writes share a transaction.
- Approval verification is bound to the policy catalog and current task identity.
- Full suite: 178 tests, 178 pass, 0 fail, 0 skipped with Docker available.

## 8. Prompt 5 evidence

- Report: `docs/audits/PROMPT_5_RELIABILITY_SOAK_VALIDATION.md`.
- Three consecutive `npm test` runs: 178/178 pass each.
- Three consecutive mission reliability audit runs: 18/18 pass each.
- Typecheck and production build pass.
- Chaos scenarios cover concurrent starts, crash recovery, stale fencing, retry
  backoff, cancellation, shutdown, and restart recovery.

## 7. Prompt 4 evidence

- Report: `docs/audits/PROMPT_4_RELIABILITY_EDGE_CASES.md`.
- Migration `014_mission_idempotency_hash` stores a payload hash for idempotency.
- Reusing a key with a different payload returns `IDEMPOTENCY_KEY_REUSED`.
- Mission cancellation disables the matching recurring schedule.
- Checkpoint sequence allocation is atomic.
- Ambiguous reconciliation fallback no longer guesses between candidates.

## 9. Prompt 6 evidence

- Report: `docs/audits/PROMPT_6_CANONICAL_PROJECTS.md`.
- Migration `015_canonical_projects` adds canonical projects, evidence, decisions, and
  activity tables with owner-scoped uniqueness and indexes.
- `GET /api/v1/read/projects` and `GET /api/v1/read/projects/:id` provide the read model.
- `POST /api/projects` and `PATCH /api/projects/:id` now materialize and refresh the
  canonical identity.
- Mission start links the delegation project to the canonical identity; link failures are
  audited without rolling back a started mission.
- Evidence and decision supersession are same-project only; stale versions return
  `PROJECT_VERSION_CONFLICT`.
- No paid AI API, external network connector, credential, or side effect was added.

## 10. Prompt 7 evidence

- Report: `docs/audits/PROMPT_7_SECURITY_GOVERNANCE_AUDIT.md`.
- Internal audit only. The implementing agent cannot self-certify independence.
- No open Critical or High finding.
- Fixed: canonical project service owner checks and foreign managed-project rejection.
- Fixed: conditional HSTS and `Permissions-Policy` response headers.
- `npm audit` reports 0 vulnerabilities.
- Full suite: 174 pass, 0 fail, 10 skipped (Docker unavailable).
- Release remains conditional on independent sign-off, Docker-capable container tests,
  physical GPU verification, and owner approval for any Stage 5 connector activation.

## 11. Prompt 8 evidence

- Report: `docs/audits/PROMPT_8_INTEGRATION_UI_E2E.md`.
- `npm run test:qa` exit 0.
- Node tests: 174 pass, 0 fail, 10 skipped (Docker unavailable).
- Playwright: 107 pass, 0 fail.
- Production build and typecheck pass.
- Axe WCAG 2.2 AA route scans, accessible names, heading structure, themes, reduced
  motion, responsive overflow, and local-only prototype boundaries passed.
- No production deployment, PR merge, external publishing, credential change, or paid
  infrastructure was performed.

## 12. Prompt 9 evidence

- Handover: `docs/HANDOVER.md`.
- Report: `docs/audits/PROMPT_9_DOCUMENTATION_HANDOVER.md`.
- Commands, state layout, migration head, owner workflow, canonical project rules,
  incident response, open items, and release checklist are documented.
- Documentation contains no secrets and does not claim production readiness.

## 13. Prompt 10 evidence

- Package: `docs/RELEASE_READINESS.md`.
- Report: `docs/audits/PROMPT_10_RELEASE_READINESS.md`.
- Certification commit: `02806ff`.
- Decision: NO-GO for production; conditional pass for staging and owner review.
- Owner sign-off form is included and remains unsigned.
- Blockers: independent audit, Docker container tests, physical GPU/AirLLM verification,
  production edge policy, sample provider data, and Stage 5 connector approval.
- No production deployment, PR merge, external publishing, credential change, or paid
  infrastructure was performed.
