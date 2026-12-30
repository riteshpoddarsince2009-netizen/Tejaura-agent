# Owner HQ — Supervised Autonomous Mission Loop

Status: **REAL PASS** for the owner-gated mission loop, UI, report evidence, and
regression suites described below.

## What this adds

Owner HQ is a single owner command surface at `#/intelligence/hq`. It connects
the existing mission compiler, CEO orchestrator, mission store, context memory,
approval inbox, workforce registry, evolution engine, reports, runtime controls,
kill switch, and emergency stop. It does not add a parallel execution system.

### Owner plan approval

Missions compiled from Owner HQ set `require_plan_approval: true`. The compiler
persists a `plan_approval` checkpoint with status `pending`. `CeoOrchestrator`
refuses `startMission` with `MISSION_PLAN_APPROVAL_REQUIRED` until the owner
approves the exact plan hash. A changed plan returns `MISSION_PLAN_CHANGED`.

- `POST /api/missions/:id/plan/approve`
- `POST /api/missions/:id/plan/reject`
- Approval and rejection are owner-only, version-checked, audited, and recorded
  as `mission.plan_approved` / `mission.plan_rejected` events.
- A rejected plan remains `compiled` with a rejected checkpoint so the owner can
  revise and compile a correction; execution stays blocked.

### Project activation

Canonical projects start in `draft`. Owner HQ shows the selected project status and
offers an owner-only **Activate** action when the project is not `active`. The control calls
the existing managed-project update route with `canonical_status: 'active'`. A mission cannot
start while the project is `draft`, `paused`, or `completed`; the API returns
`PROJECT_NOT_ACTIVE`, `PROJECT_PAUSED`, or `PROJECT_COMPLETED`.

### Local model assist

A mission compile request may set `use_local_model: true`. The compiler enables model
assistance only when the control plane has a local model worker. It marks the research,
analytics, and deliverable steps with `use_model`; QA remains deterministic host logic.

- The worker is created whenever a trusted Ollama endpoint is configured, not only when
  `TEJAURA_LIVE_TEST=1`.
- `TEJAURA_LOCAL_MODEL` selects the model and falls back to `TEJAURA_LIVE_MODEL`, then
  `qwen2.5:1.5b`.
- The Owner HQ composer exposes a **Use the verified local model** checkbox.
- Clarification answers inherit the parent execution options, including local model assist.
- If no local worker exists, the flag does not request a model call. The plan stays
  deterministic and no paid fallback is used.
- Model output remains untrusted and is structurally validated before it can become a
  deliverable.

### Clarification answers become owner-confirmed memory

`POST /api/missions/:id/clarify` accepts 1–12 question/answer pairs before
execution. Answers are privacy-screened, compiled into a linked corrected
mission, and written to mission-scoped context with:

- `authority: owner_confirmed`
- `verification_status: confirmed`
- `source_reference: mission:<parent>`
- an evidence event `mission.clarified`

The corrected mission inherits the parent plan-approval requirement.

### Evidence report

`GET /api/missions/:id/report` builds a report only from persisted mission
state and step results. It extracts changed files, test evidence, failed tests,
security findings, architecture decisions, blockers, remaining work, next tasks,
evidence references, and a git commit when one was recorded.

Missing evidence is reported as missing. The builder never invents a passing
test, a commit, or a changed file. All report strings pass through the privacy
guard before rendering or returning Markdown.

### Owner HQ surface

The UI has eight sections:

1. **Overview** — command composer, active missions, owner attention, and status.
2. **Missions** — plan, clarification questions, approval/rejection, start,
   cancel, progress, execution steps, and the event ledger.
3. **Approvals** — the existing owner approval inbox.
4. **Workforce** — the existing workforce registry panel.
5. **Memory** — the existing memory surface.
6. **Evolution** — the existing evolution surface.
7. **Reports** — generated mission evidence reports with copy/download.
8. **Controls** — runtime pause/resume, one tick, kill switch, and emergency stop.

Emergency stop engages the kill switch and cancels every active mission. It
does not delete evidence or memory.

### Session continuity

The owner app now refreshes `/api/auth/status` every four minutes and when the
tab becomes visible. A valid open dashboard no longer silently expires after
the one-hour idle window; a revoked or expired session is detected and returns
the owner to sign-in. Transient network errors do not sign the owner out.

## Verification

| Check                                                       | Result                                 |
| ----------------------------------------------------------- | -------------------------------------- |
| `npx tsc --noEmit`                                          | pass                                   |
| `npm run lint`                                              | pass                                   |
| `npm test`                                                  | 768 tests, 768 pass, 0 fail, 0 skipped |
| `npx tsx --test control-plane/tests/owner-hq.test.ts`       | 5 pass                                 |
| `npx tsx --test control-plane/tests/ui-render.test.ts`      | 8 pass                                 |
| `npx playwright test -c playwright.control-plane.config.ts` | 31 pass                                |
| `npm run test:e2e:preview`                                  | 110 pass                               |
| `npm run test:voice`                                        | 7 pass                                 |
| `npm run build`                                             | pass                                   |
| `npm run test:qa`                                           | pass                                   |

The browser suite now includes desktop and mobile axe scans of
`#/intelligence/hq` and an interaction test for the command surface and
controls.

## Honest limits

- Plan approval is opt-in for API callers and always on for Owner HQ compiles.
  Existing API clients that omit the flag keep their prior behavior.
- Clarification answers become owner-confirmed mission memory; they do not
  rewrite the original mission instruction.
- The report extracts evidence from known result keys. A step that stores
  evidence under an unknown key is not inferred.
- No live GPU/model mission was executed for this change. The deterministic
  tests prove the gate, memory, report, and UI paths, not model quality.
- Emergency stop cancels active missions and engages the kill switch; it is not
  a process supervisor and cannot stop a host that is already down.
- No independent external security audit was performed.
