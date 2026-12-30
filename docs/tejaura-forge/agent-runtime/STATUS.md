# TEJAURA Agent Runtime — Status

Verified against the working tree on **2026-12-20**. This file records what was actually
executed. It does not treat file presence as proof of completion.

`00_CURRENT_STATE.md` was refreshed on 2026-12-20 and now records migrations 1–47 and 551 tests.
`00_PLAN.md` is a byte-for-byte copy of `.agents_tmp/PLAN.md` and is preserved as the planning
record, including its older migration assumptions.

## Baseline verification

| Command                          | Exit code | Result                                                     |
| -------------------------------- | --------: | ---------------------------------------------------------- |
| `npx tsc --noEmit`               |         0 | No TypeScript errors.                                      |
| `npm test`                       |         0 | 551 tests, 551 passed, 0 skipped, 0 failed, 106 suites.    |
| `npm run build`                  |         0 | Vite build succeeded. One warning: a chunk exceeds 500 kB. |
| `npm run test:e2e:preview`       |         0 | 109 Playwright tests passed.                               |
| `npm run test:e2e:control-plane` |         0 | 25 Playwright tests passed.                                |
| Focused critical tests           |         0 | 14 tests passed, 0 failed.                                 |
| Data-class and backup drills     |         0 | 5 data-class tests and the backup/restore drill passed.    |
| New key-bootstrap tests          |         0 | 3 tests passed, 0 failed.                                  |

Docker is now available in this workspace: daemon `29.10.0` is running and
`node:22-alpine` is present. The previously skipped Docker-dependent sandbox and
executor tests ran and passed. The full suite was run through `sg docker -c
'npm test'` so the process could reach `/var/run/docker.sock`. A fresh login
session is still required for direct `docker` access.

Raw command logs are in `.agents_tmp/phase0-verification/` and `.agents_tmp/runtime/` (ignored by
git, not committed).

## Runtime recovery and fixes

The first startup after Phase 0 failed before the HTTP server bound:

```text
Error: Unsupported state or unable to authenticate data
at EncryptedFileIdentityStoreBackend.load
```

The state directory contained an identity store from 2026-11-24 encrypted with a different
development master key. The key file had been regenerated later, so decryption failed closed. The
identity file and current key were backed up to `.agents_tmp/runtime-backup/`; the identity store was
removed so the app could enter owner setup. The database and audit log were retained.

The app now starts, completes owner setup, signs in, and renders every primary destination with no
browser console errors, page errors, or failed API requests.

Code fixes committed in `155c95f`:

- Development key bootstrap refuses to overwrite an invalid `dev-master.key`.
- Development key bootstrap refuses to generate a new key when `identity.enc.json` already exists.
- Identity decryption failures now explain how to restore the matching key or reset owner setup.
- Vite uses `import.meta.dirname` instead of deprecated `__dirname`.
- Vite derives its HMR port from `PORT`, so a running dev server and control-plane e2e do not
  collide on port 24678.

A local development owner was created for runtime verification. Its password and rotated recovery
codes are stored only in ignored, mode-0600 files under `.agents_tmp/runtime/`. The first recovery
codes were printed into an agent tool log before rotation; those codes were invalidated by
regenerating the set. No credential values are committed.

## P0 remediation — 2026-12-20

- **Uncommitted work:** all Phase 1–22 source, tests, docs, Android, desktop, and PWA files are committed together after a secret scan. `Ultron-main.zip` is ignored, not committed.
- **Data-class guard:** `core/privacy/data-class.ts` defines A/B/C/D. `ProviderIntelligence.route()` refuses external providers for C/D or a missing class. `invoke()` classifies message content when the caller omits the class, and `invokeExternalDecision()` re-checks immediately before the HTTP call. Allowed external calls write `model.external_call.allowed` with provider, model, and class.
- **Backup and restore:** `scripts/backup-state.sh`, `scripts/restore-state.sh`, and `scripts/test-backup-restore.sh`. The drill covers SQLite online backup, checksum verification, forced-overwrite protection, quarantine of old files, `PRAGMA integrity_check`, and retention.
- **Master key recovery:** `docs/tejaura-forge/operations/MASTER_KEY_RECOVERY.md` covers prevention, matching-key restore, lost-key quarantine, owner re-setup, and credential rotation.
- **Real local model test:** Ollama `0.5.0` (client `0.40.25`) served `qwen2.5:0.5b` on CPU at `127.0.0.1:11434`. `scripts/local-model-smoke.ts` ran a three-step chain through `ProviderIntelligence`; every response reported `provider_type: local`. Evidence: `docs/tejaura-forge/evidence/local-model-smoke.json`.

## Mission 0 — Live validation (2026-12-20)

**Status: `REAL PARTIAL PASS` overall; `execution_status: REAL PASS`.** This is the first current-workspace run that used a real
local model, the real mission compiler, the real CEO orchestrator, the real
delegation engine, a real file write with read-back, and a real Docker sandbox
test. It was run after the Stage A hardening work.

| Check          | Actual result                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------- |
| Environment    | Debian 13; 4 vCPU AMD EPYC 9B14; 15 GiB RAM; no GPU                                                |
| Ollama         | `0.40.25` at `127.0.0.1:11434`                                                                     |
| Model          | `qwen2.5:1.5b` (986 MB), CPU-only                                                                  |
| Mission mode   | `LIVE_TEST`                                                                                        |
| Mission status | `completed`, `4/4` steps succeeded, QA verdict `pass_with_findings` (`RESEARCH_SYNTHETIC_ONLY`)    |
| Research       | `real_local_model`, `qwen2.5:1.5b`; synthetic instruction only                                     |
| Analytics      | `real_local_model`, `qwen2.5:1.5b`                                                                 |
| Deliverable    | `real_local_tool` `bounded_file_writer`, read-back verified                                        |
| Output         | `/workspace/tejaura-live-mission-run5/project-plan.json`, 10,860 bytes                             |
| SHA-256        | `4ecee27d864dd0d4515dec62a31006cf45e9fb5980b5da1ed366afa723119887`                                 |
| Data class     | `C`; `provider_scope: local`; `external_transmission: false`                                       |
| Sandbox        | `REAL SANDBOX PASS`; `isolated_container_v1`; network `none`; non-root UID 10001; read-only rootfs |
| Full tests     | 551 tests, 551 passed, 0 skipped, 0 failed                                                         |
| Build          | exit 0                                                                                             |

The data-class gate was exercised, not bypassed: the synthetic research prompt
was classified C and stayed on the local endpoint. Class D is blocked even
locally; class C is blocked from external endpoints.

Research quality is `REAL PARTIAL PASS`, not a full external-research pass: the
model ran for real, but it only synthesized the synthetic owner instruction.
No external source was collected or cited.

Honest limits:

- Research used the synthetic owner instruction only. `external_collection_executed: false`.
- Analytics compared synthetic candidates; no market or customer data was used.
- QA is deterministic host logic, not a model call.
- The sandbox test is separate from the mission; the mission deliverable is a document.
- The 1.5B CPU model produces structurally valid but quality-limited plans.

Evidence: `docs/tejaura-forge/evidence/mission-0-live-validation.md`,
`mission-0-live-validation.json`, `mission-0-project-plan.json`, and
`mission-0-sandbox.json`.

## Phase inventory and verification status

| Phase                                       | Status                                                                   | Evidence and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 — Baseline recovery                       | Documentation complete; baseline and Mission 0 verified                  | PLAN copied verbatim; this status file records the real command results. Mission 0 ran end-to-end on `qwen2.5:1.5b` with a real file and a real Docker sandbox.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 1 — Agent loop                              | Implemented and unit/integration tested; live local inference proven     | Full suite passes. `scripts/local-model-smoke.ts` ran three chained prompts through `qwen2.5:0.5b` on Ollama/CPU with `provider_type: local`. Mission 0 then ran research and analytics through the real agent loop with `qwen2.5:1.5b`. The small model produces quality-limited plans.                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2 — Tool gateway and self-healing execution | Implemented and tested                                                   | Gateway, schema/policy/approval/audit path, and MCP client tests pass. No production MCP server is configured.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 3 — Business Brief                          | Implemented and tested                                                   | Versioned brief, validation, routes, and context slice pass tests. No real owner brief was seeded or reviewed in this environment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 4 — Research                                | Implemented and tested                                                   | Research service, egress guard, evidence storage, and citation tests pass. No live external research run was verified.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 5 — Publishing                              | Implemented and tested                                                   | Draft/approval/publish/quota tests pass. No real X, YouTube, or Instagram OAuth connection exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 6 — Support                                 | Implemented and tested                                                   | Threads, drafts, intents, SLA, and escalation tests pass. No real inbox is connected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 7 — Operations monitoring and daily brief   | Implemented and tested; organisation health is a partial extension       | Health checks, incidents, daily briefs, and metrics tests pass. The organisation runtime now reports chief readiness, dispatch counts, stale dispatches, and executor mix to the daily brief and owner console. External uptime, queue depth, support SLA, publishing, and token-expiry checks remain unverified.                                                                                                                                                                                                                                                                                                                                                                                  |
| 8 — Memory and lessons                      | Implemented and tested                                                   | Context entries, semantic retrieval, and lesson scope tests pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 9 — Skill library                           | Implemented and tested                                                   | Versioned skills, trace learning, replay, and health gating tests pass.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 10 — Triggers                               | Implemented and tested                                                   | Cron/event triggers, pause/resume, missed-slot watchdog, and idempotent fires pass tests. The daemon only runs while the host process runs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 11 — Improvement loop                       | Implemented and tested                                                   | Proposal, review, standing policy, apply, monitor, and rollback tests pass. No real long-running experiment was run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 12 — Owner control anywhere                 | Implemented and tested                                                   | Telegram, Discord, and voice webhook tests pass. No real bot credentials or physical device QA.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 13 — GUI computer-use                       | Implemented fail-closed and tested                                       | Session/action recording, destructive-click approval, and default adapter refusal pass tests. No real GUI adapter was exercised.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 14 — Authorized security testing            | Implemented fail-closed and tested                                       | Scope manifests, ownership proof, signed authorization, rate limits, and default scanner refusal pass tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 15 — Self-build delegation                  | Implemented and tested                                                   | Brief, limits, evidence, review, and no-self-merge gates pass tests. Real container builds are blocked by missing Docker.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 16 — Connection registry, devices, settings | Implemented and tested                                                   | Vault-only secrets, scope diffing, health, pairing, signatures, replay rejection, and settings tests pass. Provider routing now also enforces data classes C/D on the host, including content auto-classification. No real OAuth provider was connected.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 17 — Private phone PWA and offline          | Implemented and tested                                                   | Manifest, service worker, install prompt, outbox, and read cache are present. The API client queues failed mutations, serves cached approvals/briefs/conversations snapshots, and the offline banner exposes pending replay. `pwa-offline.test.ts` covers queue accounting and crash recovery; `offline.spec.ts` exercises real IndexedDB cache and replay in Chromium. Limitation: service-worker HTTP cache behavior is not separately asserted.                                                                                                                                                                                                                                                 |
| 18 — Domain packs, modes, decisions         | Tools, policies, and modes enforced; playbooks/KPIs/views still metadata | Pack validation, install/enable/uninstall, modes, and decision records pass tests. Built-in packs load from `packs/`. The tool gateway now registers catalog pack tools as `pack_<pack>_<tool>` records, resolves each tool against the owner's install status, and fails closed with `PACK_NOT_ENABLED` or `PACK_NOT_INSTALLED`. Pack scopes and approval requirements are registered in the policy catalog. Built-in tool names cannot be shadowed. `OperatingModeService.canAct()` now gates tool listing/execution, the publish/support-send routes, and the publishing/support service calls themselves. Playbooks, KPIs, and views remain catalog metadata and are not rendered or executed. |
| 19 — Phone device agent                     | Backend implemented and tested; Android unverified                       | Control-plane phone tests pass. Android source exists, but there is no JDK/Android SDK here; the APK was not built, signed, installed, or physically tested.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 20 — Workforce registry                     | Implemented and tested                                                   | 61-role catalogue, employee lifecycle, assignments, reviews, and department cycles pass tests. The catalogue is not 61 running models.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 21 — Security division                      | Implemented and tested                                                   | Asset proof, engagement scope, Red/Blue/Auditor separation, evidence gates, and emergency stop pass tests. No production scanner or independent human audit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 22 — Desktop companion                      | Backend/UI implemented and tested; Electron unverified                   | Service, routes, migrations, and UI tests pass. Electron is not installed here; shell files are syntax-checked only. No OS-level tool QA or signed installer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Critical test investigation

### `m1-migrations.test.ts`

- Uses a real temporary SQLite database through `SqliteOrchestrationStore`.
- Applies migrations and asserts exactly versions 1 through 46.
- Asserts representative tables from every migration family, including the three desktop tables.
- Asserts version columns, approval columns, trigger watchdog columns, skill replay columns, mission
  idempotency, and delegation lease/retry columns.
- Verifies record version bumps and reopening an existing database without reapplying migrations.
- Asserts every desktop table column, the three foreign keys with `ON DELETE CASCADE`, the status and
  boolean CHECK clauses, and that an invalid session status is rejected by SQLite.
- Limitation: the test does not insert a full device/session/action/event graph to prove cascade
  behavior with rows.

### `domain-packs.test.ts`

- Uses a real temporary SQLite domain store and an audit logger.
- Rejects route injection, approval bypass, vault access, scope widening, destructive migrations,
  duplicate tool ids, and manifest id mismatch.
- Verifies owner-only install/enable, install listing, checksum prefix, enable, uninstall, and
  retained pack data.
- A separate smoke check loaded the four built-in packs from `packs/` and installed/enabled
  `marketing` successfully.
- Limitation: the test does not prove that playbooks, KPIs, or UI views are applied. Those remain
  catalog metadata. Tool and policy application is covered by `domain-pack-runtime.test.ts`.

### `pwa-offline.test.ts`

- Uses in-memory storage for fast queue tests.
- Rejects approval/decision paths in the offline outbox.
- Verifies idempotency-key replay, network-down retention, terminal 4xx handling, read-cache
  timestamps, read-only snapshots, seven-day staleness, and recovery of an entry stuck in
  `sending`.
- Terminal 4xx responses are deleted and counted as `failed`, not `sent`.
- `offline.spec.ts` uses Chromium and real IndexedDB: it saves an approvals snapshot, forces the
  approvals request to fail, reads the cached snapshot through the API client, queues a task
  mutation while the task endpoint fails, verifies the stored outbox entry, then replays it.
- Limitation: the service-worker HTTP cache itself is not asserted; the test covers IndexedDB
  snapshots and outbox replay.

## Missing or incomplete functionality

1. **Pack playbooks, KPIs, and views remain metadata-only.** Pack tools and policies now execute
   through the gateway, but playbooks are not run and KPI/view definitions are not rendered.
2. **Service-worker HTTP caching is not separately tested.** IndexedDB read snapshots and outbox
   replay are covered.
3. **Docker-dependent isolation is verified in this environment.** The daemon is running,
   `node:22-alpine` is present, all 551 tests pass with 0 skipped, and the separate
   `isolated_container_v1` sandbox check passed. Re-running requires a Docker daemon.
4. **External integrations are unverified.** No real OAuth, publishing, support inbox, Telegram,
   Discord, scanner, GPU model, Android APK, or Electron installer was exercised.

## Security and reliability concerns

- Audit storage is append-only by convention, not tamper-proof.
- Offline read snapshots can contain private business data in IndexedDB for seven days; there is no
  encryption or device-bound key.
- The service worker excludes `/api/` from HTTP caching, which is correct, but static same-origin
  GET responses are cached broadly.
- Domain-pack installation accepts an owner-supplied manifest through the API. It is validated and
  cannot add routes, approval logic, vault access, or destructive migrations. Pack tools now execute
  through the tool gateway with policy, approval, and mode checks; a pack cannot shadow a built-in
  tool name. Pack playbooks, KPIs, and views remain inert metadata.
- Build output includes a chunk over 500 kB; this is a performance concern, not a correctness
  failure.
- No secret values are committed. One initial recovery-code set appeared in an agent tool log
  during setup; it was rotated, and the replacement is stored only in an ignored mode-0600 file.

## Pending tasks

- Apply pack playbooks, KPIs, and views to the runtime, or explicitly keep them catalog-only.
- Add a browser assertion for service-worker HTTP cache behavior.
- Owner-dependent: GPU/AirLLM inference, OAuth connections, platform publishing, support inbox,
  Android build/signing/device QA, Electron build/OS QA, off-host backup replication, and an independent security audit.

## Files changed in this recovery work

Documentation commit `419f97b`:

- `docs/tejaura-forge/agent-runtime/00_PLAN.md` — copied byte-for-byte from `.agents_tmp/PLAN.md`.
- `docs/tejaura-forge/agent-runtime/STATUS.md` — initial evidence-based status.

Runtime fix commit `155c95f`:

- `control-plane/server/create-control-plane-app.ts` — safer development key bootstrap.
- `core/auth/auth-service.ts` — actionable identity decryption failure.
- `vite.config.ts` — `import.meta.dirname` and collision-free HMR port.
- `control-plane/tests/master-key-bootstrap.test.ts` — three regression tests.

Gap-closure work in the current working tree:

- `control-plane/tools/tool-gateway.ts` and `control-plane/tools/tool-types.ts` — mode guard,
  per-owner pack access, and mode filtering for tool listings.
- `control-plane/agent-loop/agent-loop-types.ts` and `control-plane/agent-loop/react-loop.ts` —
  pass owner/actor context when listing tools.
- `control-plane/domains/domain-pack-runtime.ts` — register pack tools, schemas, policy actions,
  and approval requirements; reject built-in tool shadowing.
- `control-plane/domains/domain-pack-executors.ts` — real executors for marketing, analytics,
  strategy, research, and support pack tools.
- `control-plane/domains/domain-pack-service.ts` and `control-plane/domains/index.ts` — index pack
  tools and resolve an owner's install status.
- `control-plane/server/create-control-plane-app.ts` — wire the pack runtime, executors, and mode
  guard into the app.
- `control-plane/server/business-ops-routes.ts` — gate publish and support-send routes by mode.
- `control-plane/publishing/publishing-service.ts` and `control-plane/support/support-service.ts` —
  reject direct publish/send calls when the operating mode denies them.
- `core/policy/policy-evaluator.ts` — add pack policy actions.
- `src/pwa/offline-outbox.ts` — fix `failed` accounting, terminal 4xx handling, and stuck `sending`
  recovery.
- `src/pwa/offline-client.ts` — cache/queue/replay helpers for the API client.
- `src/pwa/OfflineBanner.tsx`, `src/pwa/index.ts`, `src/main.tsx`, and `src/App.tsx` — wire the
  offline banner and reconnect replay.
- `src/api/client.ts` — serve cached snapshots and queue failed mutations.
- Tests: `control-plane/tests/tool-gateway.test.ts`, `control-plane/tests/domain-pack-runtime.test.ts`,
  `control-plane/tests/pwa-offline.test.ts`, `control-plane/tests/business-ops-routes.test.ts`,
  `control-plane/tests/publishing.test.ts`, `control-plane/tests/support.test.ts`,
  `control-plane/tests/m1-migrations.test.ts`, and `tests/control-plane-e2e/offline.spec.ts`.

Verification for this work: `npx tsc --noEmit` passed; `npm test` now reports 551 tests, 551 pass,
0 skipped, 0 fail with Docker running; `npm run build` passed with the existing >500 kB chunk
warning; preview e2e reported 109 passed; control-plane e2e reported 25 passed.

Mission 0 evidence added in the current working tree:

- `docs/tejaura-forge/evidence/mission-0-live-validation.md` — measured environment, mission
  lifecycle, data-class result, file read-back, sandbox result, and limits.
- `docs/tejaura-forge/evidence/mission-0-live-validation.json` — raw mission evidence from
  `scripts/live-mission.ts`.
- `docs/tejaura-forge/evidence/mission-0-project-plan.json` — the real deliverable with SHA-256
  read-back.
- `docs/tejaura-forge/evidence/mission-0-sandbox.json` — raw `isolated_container_v1` evidence.

The working tree still contains many uncommitted changes from earlier phases; they were not staged
or committed by this work. Local runtime credentials, recovery codes, logs, and state backups remain
ignored.

## Phase 23.5 verification — 2026-12-22

- Migration head is **54** (`054_agent_interoperability`).
- Focused interop suite: 16/16 pass. Owner route suite: 2/2 pass. Migration suite: 3/3 pass.
- Full Node suite: 635 tests, 624 pass, 0 fail, 11 Docker skips. The skips are not passes.
- `npm run lint` exit 0. `npm run build` exit 0 with one chunk-size warning.
- Control-plane Playwright: 29/29 pass after installing Chromium in this workspace.
- Interop benchmark: 6/6 cases pass; correctness 1.0; completion 1.0; duplicate executions 0; policy compliance 1.0; p50 79.36 ms; p95 90.37 ms; zero paid/external model calls.
- Classification: **REAL PASS** for the deterministic in-process scope; **REAL PARTIAL PASS** for ecosystem-wide interoperability. Live-model agents, multi-process transport, and a dedicated UI are **NOT TESTED**.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_23_5_AGENT_INTEROPERABILITY.md`.

## Phase 23.6 verification — 2026-11-22

- Migration head is **55** (`055_operational_intelligence`).
- Focused operational intelligence suite: 15/15 pass.
- Full Node suite: 650 tests, 639 pass, 0 fail, 11 Docker skips. The skips are not passes.
- `npm run lint` exit 0. `npm run build` exit 0 with the existing chunk-size warning.
- Preview Playwright: 109/109 pass. Control-plane Playwright: 29/29 pass.
- Backup/restore script drill: pass. Operations benchmark: trace write p50 7.778 ms / p95 8.901 ms; detection p50 8.476 ms / p95 9.885 ms; backup+verify p50 54.932 ms.
- Classification: **REAL PARTIAL PASS** for operational intelligence, tracing, backup, recovery, and readiness. Live restore under a running server, GPU, external cost, live models, public deployment, multi-process contention, and external brief delivery are **REAL BLOCKED (not tested)**.
- Production decision remains **NO-GO**.
- Detailed status: `docs/tejaura-forge/agent-runtime/PHASE_23_6_OPERATIONAL_INTELLIGENCE.md`.
