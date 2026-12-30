# TEJAURA FORGE — Engineering & Production Assurance

Status: audit complete; minimum gate implemented on 2026-11-22.

This document records what already exists, what is missing, and the smallest
integration that makes production readiness an evidence-based gate instead of a
document claim. It preserves the existing policy, approval, audit, sandbox,
mission, workforce, security, improvement, and deployment systems.

## 1. Audit method

Inspected:

- `docs/MASTER_ARCHITECTURE.md`, `docs/PRODUCT_FACTORY_ARCHITECTURE.md`,
  `docs/QUALITY_AND_BENCHMARK_FRAMEWORK.md`, `docs/STAGE4_5_OWNER_MANAGEMENT.md`,
  `docs/STAGE4_6_MULTI_AGENT.md`, and `docs/STAGE4_6_1_INDEPENDENT_AUDIT.md`.
- `control-plane/missions/`, `control-plane/self-build/`,
  `control-plane/improvement/`, `control-plane/evolution/`,
  `control-plane/workforce/`, `control-plane/security-division/`,
  `control-plane/management/`, `control-plane/billing/`,
  `control-plane/revenue/`, `control-plane/operations/`, and
  `control-plane/connectors/`.
- `agents/role-catalogue.json`, `agents/agent-definitions.ts`,
  `agents/department-tools.ts`, `agents/delegation-engine.ts`.
- `execution/`, `core/policy/`, `core/approvals/`, `core/audit/`, and
  `core/privacy/`.
- Migrations 1–47 and the existing test suites.

Commands used for verification:

```bash
npx tsc --noEmit
npm test
npm run build
npm run test:e2e:preview
npm run test:e2e:control-plane
```

Result after this integration: 530 tests, 519 passed, 11 skipped,
0 failed; typecheck, build, 109 preview E2E, and 25 control-plane E2E passed.
The 11 skips are Docker-dependent sandbox tests.

## 2. Existing capability map

| Capability             | Existing implementation                                                                             | Status                          | Evidence                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------- |
| Owner authority        | `core/policy` L0–L4, `core/approvals`, owner-bound single-use approvals                             | Working                         | policy and approval tests                                |
| Audit                  | append-only JSONL with redaction                                                                    | Working, local only             | audit tests                                              |
| Sandbox                | Docker container, non-root, read-only, caps dropped, no network                                     | Working when Docker exists      | execution tests, 11 skips here                           |
| Mission compiler       | requirements, steps, dependencies, acceptance criteria, QA step, approval checkpoints               | Working                         | `m2-mission-engine.test.ts`                              |
| Mission runtime        | queue, leases, retries, cancellation, recovery                                                      | Working                         | mission engine tests                                     |
| Department agents      | 10 deterministic agents with scoped tools and delegation DAG                                        | Working                         | Stage 4.6 tests                                          |
| Workforce registry     | 61 roles, 9 departments, employee lifecycle, assignments, reviews                                   | Working                         | Phase 20 tests                                           |
| Independent QA         | mission `qa` step, improvement `qa` review, self-build review evidence                              | Partial                         | QA step exists; self-build only checks non-empty strings |
| Security review        | security mission step, security division findings/retests, independent auditor                      | Working                         | Phase 14/21 tests                                        |
| Security testing       | scoped engagements, ownership proof, production approval, emergency stop                            | Working, scanner not configured | Phase 21 tests                                           |
| Improvement governance | proposal, experiment, independent QA/security/owner review, artifact hash, apply, monitor, rollback | Working                         | Phase 11 tests                                           |
| Evolution lab          | experiment, proposal, approval, apply, monitor, rollback                                            | Working                         | evolution tests                                          |
| Self-build             | brief, acceptance tests, rollback plan, sandbox tests, independent review, owner merge required     | Partial                         | no exact test-result validation, no artifact hash gate   |
| Project deploy         | staging/production owner approval, production L4                                                    | Working                         | Stage 4.5 tests                                          |
| Billing                | outbound owner-authorized intents, L4, sensitive-data block, idempotent client request ID           | Working                         | billing tests                                            |
| Revenue                | inbound provider/manual events, dedupe by external ID, sensitive-data block                         | Partial                         | no product payment state machine or reconciliation gate  |
| Webhooks               | Telegram/Discord signature verification, replay guard                                               | Working for connectors          | connector tests                                          |
| Operations             | health checks, metrics, incidents, daily brief                                                      | Working                         | operations tests                                         |
| Privacy                | data classes A–D, C/D blocked from external providers                                               | Working                         | data-class tests                                         |
| Backup/recovery        | state backup, checksum, restore drill, key runbook                                                  | Working                         | backup drill                                             |

## 3. Eight assurance responsibilities

| Responsibility | Existing owners                                                                          | Existing implementation                                        | Gap                                                                        |
| -------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Architecture   | CTO, Engineering Director, Platform Engineer, Data Engineer                              | mission design/engineering steps, evolution ADR-like artifacts | no required architecture evidence for a product release                    |
| Frontend       | Frontend Engineer, UI Designer, Design Systems Engineer, Accessibility Specialist        | design step, frontend code, UI tests                           | no per-release frontend/accessibility evidence gate                        |
| Backend        | Backend Engineer, Software Engineer, Data Engineer                                       | engineering step, sandbox execution                            | website mission does not require a backend step when the request needs one |
| Security       | Security Director, Security Review Engineer, Ethical Hacker, Blue-Team, Security Auditor | security step, security division, threat model docs            | no release-level security evidence bundle                                  |
| Payments       | CFO, Billing Operations Analyst, Pricing Analyst, Backend Engineer                       | billing/revenue services, webhook verification                 | no payment state machine, reconciliation gate, or mandatory payment checks |
| Reliability    | Platform/DevOps Engineer, Operations Director, Incident Reviewer                         | timeouts, retries, circuit breaker, health, backup             | no per-release reliability evidence gate                                   |
| Quality        | Quality Director, QA Reviewer, Test Engineer, Release Manager, Evidence Auditor          | QA step, improvement reviews, E2E tests                        | self-build accepts any non-empty review string                             |
| Production     | Release Manager, DevOps Engineer, Operations Director                                    | deploy approval, rollback plans                                | no independent production readiness gate bound to an artifact hash         |

## 4. Workforce mapping

No new permanent agent is required for the first integration. The existing 61
roles cover all eight responsibilities:

| Responsibility | Director                                            | Independent reviewer            | Builders                                                      |
| -------------- | --------------------------------------------------- | ------------------------------- | ------------------------------------------------------------- |
| Architecture   | `chief_technology_officer` / `engineering_director` | `evidence_auditor`              | `platform_engineer`, `data_engineer`                          |
| Frontend       | `design_director`                                   | `accessibility_specialist`      | `frontend_engineer`, `ui_designer`, `design_systems_engineer` |
| Backend        | `engineering_director`                              | `qa_reviewer`                   | `backend_engineer`, `software_engineer`, `data_engineer`      |
| Security       | `security_director`                                 | `security_auditor`              | `security`, `ethical_hacker`, `blue_team_defender`            |
| Payments       | `chief_financial_officer`                           | `billing_operations_analyst`    | `backend_engineer`, `pricing_analyst`                         |
| Reliability    | `operations_director`                               | `incident_reviewer`             | `platform_engineer`, `devops_engineer`                        |
| Quality        | `quality_director`                                  | `qa_reviewer` / `test_engineer` | `test_engineer`                                               |
| Production     | `operations_director`                               | `release_manager`               | `devops_engineer`, `platform_engineer`                        |

The smallest addition is not a new agent. It is a deterministic gate that
requires the existing roles to produce evidence and prevents one agent from
producing and approving the same responsibility.

## 5. Gaps found

### P0 — blocks honest production delivery

1. A website mission can complete with design, frontend, and QA only. It does
   not require a backend, database, authentication, or payment step when the
   instruction asks for them.
2. Self-build completion accepts any non-empty test and review strings. It does
   not require executed test results, reviewer identity, or an artifact hash.
3. Production deploy requires owner approval but not a readiness evidence
   bundle. The owner can approve a deployment with no proof that the product
   works.
4. No payment state machine or reconciliation gate exists for a product that
   handles payments. Revenue events are recorded, but a frontend success message
   is not tied to a verified provider confirmation.

### P1 — important but not blocking the first gate

5. No per-release architecture, reliability, accessibility, or performance
   evidence bundle.
6. No UI for the production readiness gate.
7. No CI workflow; tests are local scripts.
8. No independent human security audit.

### P2 — operational maturity

9. Single-process SQLite deployment; no multi-instance lease.
10. Audit is append-only local JSONL, not WORM.
11. Docker-dependent tests skip when Docker is unavailable.

## 6. Minimum integration

Added a deterministic `ProductionAssuranceService` and a release gate:

- `assurance_releases` stores the release candidate, artifact hash, scope,
  acceptance criteria, target environment, and gate decision.
- `assurance_evidence` stores one record per responsibility with status,
  producer, independent reviewer, evidence references, exact test result, and
  responsibility-specific checks.
- The gate requires evidence for the responsibilities that apply to the
  product. Production always requires architecture, security, reliability,
  quality, and production; frontend, backend, and payments are required when
  the release scope says they apply.
- `tested_passed` requires an executed test result: command, exit code 0,
  passed > 0, failed = 0, and evidence references. A file existing is not
  evidence.
- Quality, security, and payments evidence require an independent reviewer who
  is not the producer.
- Payment evidence requires provider confirmation, webhook signature,
  idempotency, duplicate-event, refund, reconciliation, and sensitive-storage
  checks.
- Production approval is owner-only and bound to the artifact hash.
- Evidence titles, references, commands, and details are screened for credentials, payment data, and personal identifiers.
- Production deploy through `/api/projects/:id/deploy` requires an approved
  assurance release for the project and matching artifact hash.

Mission compiler changes:

- Website/product missions detect backend requirements (`API`, `database`,
  `auth`, `login`, `checkout`, `order`, `subscription`, `admin`, `CRUD`) and add
  a backend step.
- Missions that detect payment requirements add a payment step with mandatory
  safeguards in its acceptance criteria.
- QA remains independent and depends on the build steps.

No existing policy, approval, audit, sandbox, mission, workforce, security, or
deployment component was removed or rewritten.

## 7. Five non-negotiable rules — enforcement

| Rule                      | Enforcement                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| No Fake Completion        | `tested_passed` needs an executed test result; missing or empty evidence blocks the gate                          |
| No Frontend-Only Delivery | backend is required when the release scope or mission instruction requires it                                     |
| No Self-Approval          | quality/security/payments evidence needs a reviewer different from the producer; gate approval is owner-only      |
| No Unverified Payments    | payment checks must all pass before the gate can be ready                                                         |
| No Silent Failure         | every gate decision records blockers, warnings, and an audit event; failed or blocked evidence cannot be approved |

## 8. Owner approval checkpoints

- Create or change a release candidate: owner-only API.
- Record evidence: owner-only API in this phase; internal agent submission is a
  later step and must still satisfy independent review.
- Evaluate the gate: owner-only API; the evaluator is deterministic.
- Approve production: owner-only, bound to the artifact hash.
- Deploy production: requires an approved release.
- Payment changes: still require `billing:transact` L4 and owner approval.
- Security testing: still requires an authorized asset and engagement.

## 9. Evidence status vocabulary

The API and UI must use exactly these values:

- `implemented` — code or design exists, not tested.
- `tested_passed` — a test or review actually executed and passed.
- `tested_failed` — a test or review executed and failed.
- `not_tested` — no test was run.
- `blocked` — a dependency or finding prevents progress.
- `awaiting_approval` — evidence is complete but owner approval is pending.

`implemented` is never enough for a production gate.

## 10. Residual risks

- The gate is only as honest as the evidence submitted. It validates shape and
  independence, not the truth of a human or agent assertion.
- The payment checks are policy checks, not a live payment-provider integration.
  A real Stripe/Razorpay test-mode integration remains owner-dependent.
- The UI for the gate is not part of this minimum integration.
- Production deploy enforcement is wired at the HTTP route. Direct internal
  calls to `ManagementService.deployProject` bypass it; future work should move
  the check into the service itself.
- No independent human security audit has been performed.

## 11. Related documents

- [PRODUCT_FACTORY_ARCHITECTURE.md](PRODUCT_FACTORY_ARCHITECTURE.md)
- [QUALITY_AND_BENCHMARK_FRAMEWORK.md](QUALITY_AND_BENCHMARK_FRAMEWORK.md)
- [SECURITY_AND_GOVERNANCE_MODEL.md](SECURITY_AND_GOVERNANCE_MODEL.md)
- [operations/BACKUP_AND_RESTORE.md](operations/BACKUP_AND_RESTORE.md)
