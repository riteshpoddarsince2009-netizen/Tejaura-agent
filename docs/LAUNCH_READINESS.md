# TEJAURA App Launch Readiness

**Date:** 2026-12-26
**Branch:** `integration/tejaura-ecosystem`
**Scope:** first controlled launch of the existing TEJAURA application
**Decision:** **GO for a controlled local/staging launch. NO-GO for public production.**

This work stabilizes the existing application. It does not add a Creative Studio, unrelated
departments, or a second mission engine.

## 1. What was broken

1. `npm start` ran `node server.ts`. Node strip-only TypeScript rejected the parameter-property
   constructor in `control-plane/computer-use/computer-use-adapters.ts`, so a production start
   failed before the API listened.
2. Owner missions could not use the verified local model. The model worker was created only
   when `TEJAURA_LIVE_TEST=1`, and the mission compile API had no owner-facing model-assist
   option.
3. A newly created canonical project is `draft`. Owner HQ had no way to activate it, so a
   mission start failed with `PROJECT_NOT_ACTIVE` after the owner approved the plan.
4. `.env.example` still described a paid Gemini integration and omitted the local runtime,
   state directory, and production port variables.

## 2. What changed

| Area                      | Change                                                                                                                              | File                                                                                                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Production start          | `npm start` now uses `tsx`; `tsx` is a runtime dependency                                                                           | `package.json`                                                                                                               |
| Local model worker        | Created whenever a trusted Ollama endpoint is configured, not only in live-test mode                                                | `control-plane/server/create-control-plane-app.ts`                                                                           |
| Owner model assist        | `use_local_model` compile flag; compiler enables model calls only when a worker exists                                              | `control-plane/missions/mission-compiler.ts`, `control-plane/missions/mission-types.ts`, `control-plane/server/m2-routes.ts` |
| Clarification inheritance | A clarified mission keeps the parent model-assist and execution options                                                             | `control-plane/missions/mission-compiler.ts`                                                                                 |
| Owner HQ                  | Local model checkbox and a project activation control                                                                               | `src/components/OwnerHQView.tsx`, `src/api/client.ts`                                                                        |
| Runtime configuration     | Production port, state directory, Ollama URL, local model name, and workbench roots documented; stale paid-provider example removed | `.env.example`                                                                                                               |
| Verification harness      | Real HTTP owner mission: auth, project activation, clarification, plan approval, execution, report, pause/resume                    | `scripts/launch-readiness-e2e.ts`                                                                                            |

Model assistance is fail-safe. If the host has no local model worker, the compiler does not
request a model call; the mission plan remains deterministic instead of failing at execution.
If a worker exists, the owner can turn model assistance off from Owner HQ.

## 3. Real end-to-end evidence

The harness starts the real application with:

- `liveTest: true`
- `isolated_container_v1` sandbox
- the real Ollama endpoint `http://127.0.0.1:11434`
- `qwen2.5:7b`
- real owner setup, login, session cookie, and CSRF protection
- real SQLite state in a temporary directory

Command:

```bash
TEJAURA_LOCAL_MODEL=qwen2.5:7b \
TEJAURA_OLLAMA_URL=http://127.0.0.1:11434 \
npx tsx scripts/launch-readiness-e2e.ts
```

Result: `REAL PASS`.

| Check                       | Observed                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Owner setup and login       | `201`, `200`                                                                                                              |
| Project create and activate | `201`, canonical status `active`                                                                                          |
| Vague mission compile       | `201`, `needs_clarification`                                                                                              |
| Owner clarification answer  | `201`, corrected mission compiled                                                                                         |
| Start before plan approval  | `409`, `MISSION_PLAN_APPROVAL_REQUIRED`                                                                                   |
| Owner plan approval         | `200`                                                                                                                     |
| Mission start               | `202`                                                                                                                     |
| Runtime steps               | research, analytics, deliverable, QA all `succeeded`                                                                      |
| Model-assisted steps        | research, analytics, deliverable                                                                                          |
| Research provenance         | `real_local_model`, `qwen2.5:7b`, `provider_scope: local`, `external_transmission: false`                                 |
| Deliverable                 | `project-plan.json`, 10,760 bytes, SHA-256 `83bbd2649477bf0153879ecdcbf19779228cdc3f43329614facc087417d0078d`, valid JSON |
| Mission report              | `200`, markdown present, one test result, QA `pass_with_findings`                                                         |
| QA finding                  | `RESEARCH_SYNTHETIC_ONLY` (expected: no external collection)                                                              |
| Pause and resume controls   | `200`, `200`                                                                                                              |

The model calls took 75 s, 130 s, and 75 s on this CPU-only host. That is real inference, not a
mock. The mission did not call any paid or external model API. Model output is untrusted and
was structurally validated by the host before it was written.

A second run on the committed code also returned `REAL PASS` in 4 min 21 s. It produced a
different 10,682-byte deliverable with SHA-256
`f58e8a22c0bd8890f1f54ed5243143aea81ee5d9f5f6d936b8844a9fcc697b0c`. Different model-authored
content between runs is expected. Both runs completed all four steps with no failure and no
external model call.

Evidence files:

- `docs/tejaura-forge/evidence/launch-readiness-e2e.json`
- `artifacts/launch-readiness-e2e/evidence.json` (local run artifact)
- `artifacts/launch-readiness-e2e/project-plan.json` (local run artifact)

## 4. Verification matrix

| Check                       | Command                                                                                                                                                  | Result                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Typecheck                   | `npx tsc --noEmit`                                                                                                                                       | Pass                                               |
| Full Node suite             | `npm test` with Docker                                                                                                                                   | 768 tests, 768 pass, 0 fail, 0 skipped             |
| Docker isolation            | `TEJAURA_CONTAINER_COMMAND='sudo -n docker' npx tsx --test execution/tests/stage46-sandbox.test.ts execution/tests/stage46-executor-integration.test.ts` | 8 pass, 0 skipped                                  |
| Production start            | `npm start` with production env                                                                                                                          | Health `200`, root `200`, security headers present |
| Production auth transport   | `GET /api/auth/status`                                                                                                                                   | HTTPS required, as designed                        |
| Staging start               | `npm start` with `NODE_ENV=staging`                                                                                                                      | Auth status `200` over loopback                    |
| Local model                 | `npm run verify:local-inference`                                                                                                                         | 6 task categories routed to `qwen2.5:7b`           |
| Preview browser suite       | `npm run test:e2e:preview`                                                                                                                               | 110 pass, 0 fail                                   |
| Control-plane browser suite | `npm run test:e2e:control-plane`                                                                                                                         | 31 pass, 0 fail                                    |
| Voice worker                | `npm run test:voice`                                                                                                                                     | 7 pass                                             |
| Backup and restore          | `npm run test:backup`                                                                                                                                    | Pass                                               |
| Production build            | `npm run build`                                                                                                                                          | Pass                                               |
| Dependency audit            | `npm audit`                                                                                                                                              | 0 vulnerabilities                                  |

Production responses include `X-Frame-Options: DENY`, `Content-Security-Policy:
frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.

## 5. Launch posture

**GO for a controlled local or staging launch:**

- one owner
- loopback or a private network
- `NODE_ENV=staging`
- real local model, or model assistance disabled
- isolated Docker sandbox for engineering work
- no public exposure
- no external publishing, payments, or credential changes without owner approval
- kill switch and owner approvals enabled

**NO-GO for public production until:**

1. TLS, HSTS, and CSP are configured at the reverse proxy. Production owner auth rejects plain
   HTTP by design.
2. An independent reviewer signs the security audit, or the owner records a written waiver.
3. A live backup and restore drill runs on the launch host.
4. A physical device test covers the owner browser, microphone, and (if used) phone or desktop
   companion.
5. The launch host has a process supervisor, persistent volume, and external uptime watchdog.
6. A real payment-provider test-mode binding is recorded before any billing path is enabled.

## 6. Honest limits

- Research is model synthesis of a synthetic instruction. It does not perform external
  collection. QA reports this as `RESEARCH_SYNTHETIC_ONLY`.
- The 7B model runs on CPU at roughly 5.7 tokens/second on this host. Long missions are slow.
- The real end-to-end run used a local temporary state directory and a temporary project. It did
  not deploy, publish, spend money, or call a paid API.
- `.env.example` is a template. The owner must provision real secrets outside the repository.
- The launch harness runs the runtime tick loop directly. The normal server runs the same loop
  on its interval. The harness does not prove a 24-hour unattended run.

## 7. Owner actions

1. Provision the launch host and a private `.env` from `.env.example`.
2. Put the control plane behind an HTTPS reverse proxy for any non-loopback access.
3. Run the harness once on the launch host and keep the evidence JSON.
4. Run the backup/restore drill.
5. Complete the owner acceptance form in `docs/RELEASE_READINESS.md`.
6. Choose the next action: local pilot, staging pilot, independent review, or hold.
