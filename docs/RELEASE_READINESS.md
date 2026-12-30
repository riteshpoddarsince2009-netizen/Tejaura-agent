# Release Readiness and Owner Acceptance

**Package date:** 2026-12-26
**Version:** `0.0.0` (pre-alpha)
**Branch:** `integration/tejaura-ecosystem`
**Decision:** **GO for a controlled local/staging launch. NO-GO for public production.**

The detailed launch evidence is in `docs/LAUNCH_READINESS.md` and
`docs/tejaura-forge/evidence/launch-readiness-e2e.json`. That work fixed the production start,
connected the verified local Ollama model to owner missions, added project activation to
Owner HQ, and ran a real owner mission end to end.

No production deployment, public publishing, credential change, or paid infrastructure was
performed.

---

## 1. Certified scope

- Owner setup, login, session, CSRF, project creation, project activation, mission compile,
  clarification, plan approval, execution, report, pause, and resume work over real HTTP.
- A real owner mission completed four steps: research, analytics, deliverable, and QA. The
  research, analytics, and deliverable steps used `qwen2.5:7b` through Ollama. QA used
  deterministic host logic.
- The deliverable was a real JSON file, read back and hashed. The mission did not call an
  external or paid model API.
- Docker isolation tests ran with `node:22-alpine`; they were not skipped.
- Existing Stage 4.6, M1-M3, ECC, workforce, memory, evolution, assurance, phone, desktop,
  security, and business-ops suites remain in the regression baseline.
- Production responses carry `X-Frame-Options: DENY`, `Content-Security-Policy:
frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and
  `Referrer-Policy: no-referrer`.

## 2. Verification matrix

| Check              | Evidence                          | Result                                 |
| ------------------ | --------------------------------- | -------------------------------------- |
| Typecheck          | `npx tsc --noEmit`                | Pass                                   |
| Node tests         | `npm test` with Docker            | 768 tests, 768 pass, 0 fail, 0 skipped |
| Docker isolation   | Stage 4.6 container suites        | 8 pass, 0 skipped                      |
| Browser E2E        | `npm run test:e2e:preview`        | 110 pass, 0 fail                       |
| Control-plane E2E  | `npm run test:e2e:control-plane`  | 31 pass, 0 fail                        |
| Production build   | `npm run build`                   | Pass                                   |
| Dependency audit   | `npm audit`                       | 0 vulnerabilities                      |
| Production start   | `npm start` with production env   | Health `200`, root `200`               |
| Real owner mission | `scripts/launch-readiness-e2e.ts` | `REAL PASS`                            |
| Local inference    | `npm run verify:local-inference`  | 6/6 task categories on `qwen2.5:7b`    |
| Voice worker       | `npm run test:voice`              | 7 pass                                 |

The real owner mission evidence includes model latency, data class, local-only provider scope,
`external_transmission: false`, per-step provenance, deliverable SHA-256, and the QA finding
`RESEARCH_SYNTHETIC_ONLY`.

## 3. Open release conditions

These are blocking for public production, not for a loopback/private staging pilot:

1. **Independent audit sign-off.** The security audit was performed by the implementing agent
   and cannot self-certify. A separate reviewer must sign off, or the owner must record a
   written waiver.
2. **TLS reverse proxy.** Production owner auth rejects plain HTTP by design. Terminate TLS,
   enable HSTS, and serve the CSP from the proxy.
3. **Live backup and restore drill.** Run `npm run backup:state` and
   `npm run restore:state -- <archive> --force` on the launch host and keep the evidence.
4. **Physical device QA.** Owner browser, microphone, and any phone or desktop companion must
   be tested on real hardware over HTTPS.
5. **Unattended runtime.** Production needs a process supervisor, persistent volume, external
   uptime watchdog, and an owner-approved retention policy.
6. **Payment-provider test mode.** Do not enable billing until a real provider sandbox confirms
   webhook signatures, idempotency, duplicate events, failure, cancel, refund, and
   reconciliation.
7. **Stage 5 connectors.** Remain inactive until owner credentials, per-project grants, and
   explicit approval are recorded.

## 4. Staging entry criteria

- [x] Typecheck, tests, build, and browser suites pass locally.
- [x] Dependency audit clean.
- [x] No open Critical/High security finding.
- [x] Real owner mission passes over HTTP with the local model.
- [x] Docker-capable container tests ran and passed.
- [x] `.env.example` documents the production port, state directory, local model, and sandbox.
- [ ] Independent audit or owner waiver.
- [ ] TLS reverse proxy and private staging host.
- [ ] Staging master key, worker token, and owner password provisioned outside the repository.
- [ ] Live backup and restore drill on the staging host.

## 5. Rollback plan

1. Stop the control-plane process with the supported shutdown path and confirm cleanup.
2. Restore the previous release artifact and configuration.
3. Restore the last verified database and vault backup through the owner management API.
4. Verify audit-log continuity and checksum integrity.
5. Record the rollback reason, timestamp, actor, and restored backup ID in the audit log.

Migrations are additive and idempotent. Do not delete the database to roll back.

## 6. Owner acceptance

The owner must explicitly accept each item below. Agents cannot sign for the owner.

- [ ] I have reviewed the Prompt 6–10 audit reports.
- [ ] I have reviewed `docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md` and the evidence bundle.
- [ ] I accept that the Prompt 7 audit is internal until an independent reviewer signs off
      or I record a waiver.
- [ ] I understand that the launch evidence used Ollama on CPU, not a physical GPU/AirLLM worker.
- [ ] I understand that public production still requires TLS, an independent audit or waiver, and a live backup/restore drill.
- [ ] I understand that Stage 5 external connectors remain inactive.
- [ ] I authorize staging use only, with no production deployment, PR merge, external
      publishing, credential change, or paid infrastructure.
- [ ] I authorize the next action explicitly: staging deployment / independent review /
      Docker validation / GPU validation / hold.

**Owner name:** ____________________
**Owner signature:** ____________________
**Date:** ____________________
**Authorized next action:** ____________________

Until this form is completed, the release state remains **NO-GO for production**.
