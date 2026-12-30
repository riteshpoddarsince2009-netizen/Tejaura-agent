# Autonomous Core — Implementation Record

Date: 2026-12-30  
Branch: `integration/tejaura-ecosystem`  
Status: REAL PASS for guarded internet research, lifecycle verification, the real
isolated-container suite, and a full Autonomous Core engineering mission inside
Docker. REAL BLOCKED only for live local-model quality, because no Ollama endpoint
is available here.

## What was built

- `control-plane/autonomous-core/autonomous-core-types.ts`
- `control-plane/autonomous-core/sqlite-autonomous-core-store.ts`
- `control-plane/autonomous-core/autonomous-core-service.ts`
- `control-plane/autonomous-core/web-search.ts`
- `control-plane/server/autonomous-core-routes.ts`
- Migration `064_autonomous_core`
- `MissionRuntime` autonomous-task reconciliation
- `MissionCompileInput.research_sources` so real research evidence reaches the
  research executor as fenced data instead of changing mission classification
- `scripts/autonomous-core-live-check.ts` and `npm run verify:autonomous-core`

## Lifecycle

The service owns:

1. **Intake** with sensitivity screening and HTTPS URL validation.
2. **Guarded research**:
   - Wikipedia search through `HttpEgressFetcher` restricted to
     `en.wikipedia.org`;
   - source fetch through `ResearchService`, which applies private-IP blocking,
     HTTPS-only policy, content-type allowlist, byte/time limits, hashing, and
     secret/sensitive-data rejection;
   - fenced untrusted content with injection flags;
   - research evidence persisted in Context memory.
3. **Planning** through `MissionCompiler`; external evidence is passed as
   `research_sources`, not concatenated into the mission-classification text.
4. **Owner approval** for model-assisted engineering and live execution. The
   core sets `require_plan_approval` in those cases. `auto_approve_plan` is
   owner-configured and defaults to false.
5. **Execution** through `CeoOrchestrator` and `DelegationEngine`.
6. **Verification**:
   - QA `fail` is rejected;
   - engineering steps require executed test evidence;
   - failed tests or no successful exit code are rejected;
   - simulated test evidence is rejected by the existing QA gate.
7. **Bounded repair**:
   - failure writes a cited lesson;
   - a new mission is compiled with the failure and blockers;
   - attempts are capped by `max_attempts` (1–5);
   - exhaustion ends in `failed`.
8. **Memory**:
   - verified outcomes become `experimentally_verified` mission memory;
   - failures become `agent_observed` lessons.
9. **Recovery**:
   - `MissionRuntime` calls `reconcileAutonomousTasks(ownerId)` each tick;
   - `POST /api/v1/autonomous/recover` exposes the same path to the owner;
   - all state is durable in SQLite.

## Workforce route audit

`npm run verify:role-readiness` checks every organisation agent against the real
dispatch readiness service. Latest result: 62 records (CEO + 61 roles), 59
mission-handler routes, 3 dedicated Security Division routes, 0 blocked. Evidence:
`docs/tejaura-forge/evidence/role-readiness.json`.

## Owner UI

`src/components/AutonomousCorePanel.tsx` is rendered inside Missions → AI
Workforce. It provides:

- objective, optional research query, project id, max attempts, and local-model
  toggle;
- create-and-start;
- clarification answers for `awaiting_owner_input`;
- plan approval, cancel, start, refresh, and recovery;
- task list, live phase/status, attempt count, source count, mission count;
- real research evidence links, refused-source count, and event ledger.

It is a control surface, not a second execution engine. It calls only the
owner-authenticated Autonomous Core routes.

## HTTP API

All routes require an owner session.

| Method | Route                                  | Purpose                                       |
| ------ | -------------------------------------- | --------------------------------------------- |
| `GET`  | `/api/v1/autonomous/tasks`             | List tasks                                    |
| `POST` | `/api/v1/autonomous/tasks`             | Create a draft task                           |
| `GET`  | `/api/v1/autonomous/tasks/:id`         | Task, events, checkpoints, mission summary    |
| `GET`  | `/api/v1/autonomous/tasks/:id/events`  | Append-only event list                        |
| `POST` | `/api/v1/autonomous/tasks/:id/start`   | Research, plan, and start or request approval |
| `POST` | `/api/v1/autonomous/tasks/:id/approve` | Owner plan approval and launch                |
| `POST` | `/api/v1/autonomous/tasks/:id/cancel`  | Cancel the task and mission                   |
| `POST` | `/api/v1/autonomous/recover`           | Reconcile active tasks                        |

Create body:

```json
{
  "objective": "Research local-first software and produce an evidence brief",
  "project_id": "optional managed project id",
  "research_query": "local-first software",
  "research_urls": ["https://example.com/source"],
  "constraints": ["Cite every claim"],
  "workspace_files": [{ "path": "src/app.ts", "content": "..." }],
  "test_command": "npm test",
  "use_local_model": false,
  "engineering_model": false,
  "live_test": false,
  "auto_approve_plan": false,
  "max_attempts": 2
}
```

## Data model

Migration `064_autonomous_core`:

- `autonomous_tasks`
- `autonomous_task_events`
- `autonomous_task_checkpoints`

All rows are owner-scoped. Events are append-only. Checkpoints capture phase and
mission state for restart recovery.

## Tests

`control-plane/tests/autonomous-core.test.ts` — 9 tests:

1. durable persistence, owner isolation, events, checkpoints;
2. real research lifecycle through real `ResearchService`, `MissionCompiler`,
   `CeoOrchestrator`, `MissionRuntime`, and `DelegationEngine`;
3. clarification instead of invention;
4. model-assisted plan approval gate;
5. engineering without test evidence is rejected;
6. bounded repair and simulated-evidence rejection;
7. Wikipedia result parsing and HTML stripping.
8. interrupted pre-mission recovery and clean restart.
9. SearXNG result parsing plus non-HTTPS endpoint rejection.

`control-plane/tests/control-plane-api.test.ts` adds:

- unauthenticated `/api/v1/autonomous/tasks` returns `401`;
- authenticated create/read persists and returns events.

`control-plane/tests/m1-migrations.test.ts` asserts migration 64 and the three
new tables.

## Verification results

| Check             | Command                                                      | Result                                                                                                                     |
| ----------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| TypeScript        | `npx tsc --noEmit`                                           | pass, exit 0                                                                                                               |
| Lint              | `npm run lint`                                               | pass, exit 0                                                                                                               |
| Full tests        | `npm test`                                                   | 828 tests, 828 pass, 0 fail, 0 skipped with Docker 29.10.2 and `node:22-alpine` (817 pass, 11 Docker skips without Docker) |
| Build             | `npm run build`                                              | pass, exit 0                                                                                                               |
| Core tests        | `npx tsx --test control-plane/tests/autonomous-core.test.ts` | 9/9 pass                                                                                                                   |
| Live research     | `npm run verify:autonomous-core`                             | completed, QA `pass`                                                                                                       |
| Live search       | Wikipedia through guarded fetcher                            | 2 real results                                                                                                             |
| Control-plane E2E | `npm run test:e2e:control-plane`                             | 38 passed, including Autonomous Core evidence rendering                                                                    |

## Live evidence

`docs/tejaura-forge/evidence/autonomous-core-live.json` records a real run:

- task status `completed`;
- one mission;
- two real Wikipedia sources with `secondary` truth class;
- one source rejected by the privacy guard for `card_number`;
- QA verdict `pass`;
- verification `verified: true`;
- three memory entries;
- seven events and five checkpoints.

This is real internet research and real multi-agent mission execution. It is not
a live local-model test because no Ollama endpoint is available here.

## Honest limits

- **No Ollama in this environment.** Model-assisted planning was code-reviewed
  and unit-tested for the approval gate, but not executed against a live model
  in this pass. The prior sprint's launch-readiness evidence used `qwen2.5:7b`.
- **Docker engineering is verified through the full core.** `npm run verify:autonomous-core:engineering`
  creates an owner project, runs design and engineering steps, executes
  `node --test` inside `node:22-alpine` as non-root with no network, accepts the
  step-level test evidence, and completes with QA `pass` and exit code 0. The
  failure/repair path is covered by deterministic tests, not yet by a live model
  repair inside Docker.
- **Search breadth is limited.** Automatic search uses Wikipedia by default. An owner can set
  `TEJAURA_SEARXNG_URL` to a SearXNG endpoint for broader search. Owner-supplied
  HTTPS URLs cover any other source. No paid search provider is configured.
- **Research quality.** The research step is source-grounded and deterministic
  when the model is disabled. With a model, output remains untrusted and passes
  the same validation.
- **UI is a control surface, not a full IDE.** `AutonomousCorePanel` supports
  intake, clarification, approval, cancel, recovery, evidence, and event review.
  Rich diff review and live preview belong to the Forge workbench, not this panel.
- **Role catalogue split.** The canonical organisation catalogue and the legacy
  Phase 20 workforce catalogue still use different department taxonomies. This
  must be unified before claiming 61 role-specific execution proofs.
- **Durable worker.** `MissionRuntime` remains an in-process tick loop. A host
  stop pauses execution until restart; SQLite state reconciles afterward.

## Exact next steps

1. Start Ollama with a verified local model and run
   `TEJAURA_AUTONOMOUS_USE_MODEL=1 npm run verify:autonomous-core`.
2. Run one live model-assisted failure and repair inside Docker.
3. Unify `agents/role-catalogue.json` and `agents/organisation-catalogue.ts`.
4. Add a durable worker process with cross-process leases.
