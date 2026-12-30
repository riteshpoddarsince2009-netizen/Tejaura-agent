# TEJAURA Operational Handover

**Status:** Pre-Alpha, Stage 4.6, the M3 canonical project read model, Evolution Phases 1-8, and Forge Phases 9-10 (skill library, triggers, and missed-run watchdog).
**Owner authority:** L4. **Agents:** capped at L3. **Paid AI APIs:** forbidden.

This handover is for the owner and the next operator. It does not authorize a production
deployment, PR merge, external publishing, credential change, or paid infrastructure.

---

## 1. What runs today

- Private owner auth, sessions, RBAC, CSRF, secrets, and encrypted vault.
- Deterministic policy and approval gatekeeper.
- SQLite task orchestrator and mission engine.
- Sandboxed execution with mock and Docker adapters.
- Ten department agents with bounded delegation.
- AirLLM-primary local model infrastructure.
- Express control-plane API and mobile-first React control plane.
- M3 canonical project identity with evidence, decisions, activity, and links to managed
  and delegation projects.

Not active: Stage 5 live external connectors, paid providers, physical GPU verification,
and production deployment.

## 2. Local setup

```bash
npm ci --legacy-peer-deps
npx playwright install chromium
```

Required for production only:

```bash
export TEJAURA_SECRETS_MASTER_KEY='<at-least-16-random-characters>'
export NODE_ENV=production
```

Never commit the master key, worker token, or vault file.

## 3. Commands

| Purpose                       | Command                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------- |
| Development server            | `npm run dev`                                                                |
| Production build              | `npm run build`                                                              |
| Production start              | `npm start`                                                                  |
| Typecheck                     | `npx tsc --noEmit`                                                           |
| Node tests                    | `npm test`                                                                   |
| One test file                 | `npx tsx --test path/to/file.test.ts`                                        |
| Browser tests                 | `npm run test:e2e`                                                           |
| Control-plane browser tests   | `npx playwright test -c playwright.control-plane.config.ts`                  |
| Evolution acceptance workflow | `npx tsx --test control-plane/tests/evolution-routes.test.ts`                |
| Full local QA                 | `npm run test:qa`                                                            |
| Launch readiness E2E          | `npm run verify:launch-readiness`                                            |
| Local model inference         | `npm run verify:local-inference`                                             |
| Backup/restore drill          | `npm run test:backup`                                                        |
| Mission audit                 | `npx tsx --test control-plane/tests/audit/mission-reliability-audit.test.ts` |

Expected on a Docker-capable host: all Node tests pass. On a host without Docker, the
real-container tests are skipped and must not be reported as passes.

Production start requires HTTPS for owner authentication. Use `NODE_ENV=staging` only on a
loopback or private network. For local model assist, configure `TEJAURA_OLLAMA_URL` and
`TEJAURA_LOCAL_MODEL`; see `.env.example` and `docs/LAUNCH_READINESS.md`.

## 4. State and data

Default state directory: `.tejaura-state` (mode `0700`).

| Artifact                   | Purpose                                              |
| -------------------------- | ---------------------------------------------------- |
| `identity.enc.json`        | Encrypted owner identity and sessions                |
| `secrets.vault.json`       | Encrypted vault                                      |
| `audit.jsonl`              | Append-only audit log                                |
| `tejaura-control-plane.db` | SQLite control-plane state                           |
| `dev-master.key`           | Development-only master key; never use in production |

Backups are created through the owner management API. Restore verifies the SHA-256
checksum and refuses missing or corrupt artifacts.

## 5. Database migrations

Migrations are additive and idempotent. Current head: `033_skill_replay_evidence`.

Important recent migrations:

- `015_canonical_projects` — canonical projects, evidence, decisions, activity.
- `029_revenue_events` — revenue event ledger.
- `030_evolution_engine` — evolution signals, findings, proposals, benchmark cases, experiments, applications, monitor checks, and capability registries.
- `031_evolution_finding_uniqueness` — finding deduplication constraint.
- `032_evolution_benchmark_evidence` — capability and agent benchmark sample size and measurement time.
- `033_skill_replay_evidence` — stored skill replay input and source agent run.

Do not edit an applied migration. Add a new migration and test it.

## 6. Owner workflow

1. Start the app and open the control plane.
2. Complete owner setup once; store recovery codes offline.
3. Log in with the owner account.
4. Create or inspect a managed project. `POST /api/projects` creates the canonical
   identity automatically.
5. Read the canonical view at `GET /api/v1/read/projects` or
   `GET /api/v1/read/projects/:id`.
6. Add evidence, decisions, activity, or links through `/api/projects/:id/*`.
7. Compile and start a mission. Starting a mission creates a delegation project and links
   it to the canonical identity.
8. Approve sensitive actions in the Approval Inbox. Agents cannot approve their own work.
9. Cancel a mission or shut down through the supported paths so cleanup is confirmed.
10. Open `#/evolution` for sensing, findings, proposals, experiments, applications, capabilities,
    model performance, and agent versions.
11. Run the acceptance workflow before owner review: `npx tsx --test control-plane/tests/evolution-routes.test.ts`.
12. Review `docs/tejaura-evolution/PHASE_7_ACCEPTANCE_EVIDENCE.md` and the machine-readable
    evidence bundle before authorizing any next action.

All state-changing owner requests need the session cookie, `X-TEJAURA-CSRF: 1`, and the
appropriate RBAC permission.

## 7. Canonical project rules

- One canonical `proj_` identity per owner project.
- `managed_project_id` and `delegation_project_id` are unique links.
- Reads are owner-scoped.
- Writes require an authenticated owner; the service rejects agents even if a caller
  bypasses route middleware.
- Evidence and decision supersession must stay inside the same project.
- Stale updates return `PROJECT_VERSION_CONFLICT`.
- Mission link failures are audited as `project.canonical_link.failed`; they do not roll
  back a started mission.

## 8. Safety and incident response

- Stop new work first: use graceful shutdown or mission cancellation.
- Do not delete the database or audit log to resolve an error.
- Inspect `audit.jsonl` and the unified logs through the owner API.
- If a secret may have leaked, rotate it in the vault and audit the access.
- If a container test is skipped, report it as skipped, not passed.
- If a shutdown reports unconfirmed cleanup, treat it as a failure and inspect the report.

## 9. Known open items

1. Independent Prompt 7 audit sign-off is still required.
2. Real Docker container tests must run on a Docker-capable host.
3. Physical GPU/AirLLM throughput verification remains pending.
4. Stage 5 external connectors require owner credentials, per-project grants, and explicit
   owner approval for every external write, publish, deploy, or payment.
5. Production CSP and transport policy should be set at the reverse proxy.
6. Sample provider data in the visual prototype must be removed or relabelled before
   production.
7. Evolution Phase 7-8 and Forge Phases 9-10 are complete pending owner review; production remains unauthorized.

## 10. Release checklist

- [ ] Typecheck, Node tests, build, and Playwright pass.
- [ ] Docker/container tests pass on a Docker-capable host.
- [ ] Independent security/governance audit signed off or owner waiver recorded.
- [ ] Physical GPU/AirLLM verification recorded.
- [ ] Production master key and worker token set outside the repository.
- [ ] Reverse proxy TLS, HSTS, and CSP configured.
- [ ] Backup and restore rehearsal completed.
- [ ] Owner acceptance recorded.
- [ ] Separate explicit approval obtained before deployment, PR merge, or publishing.
