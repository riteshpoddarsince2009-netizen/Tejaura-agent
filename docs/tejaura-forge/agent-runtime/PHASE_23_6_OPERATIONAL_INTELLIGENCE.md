# Phase 23.6 — Operational Intelligence, System Observability & Deployment Readiness

Status: **REAL PARTIAL PASS**
Production decision: **NO-GO**
Owner approval required: **yes**

This phase adds an operational layer that observes real system state, explains execution, detects bounded failure conditions, stores evidence, supports controlled recovery, and reports deployment readiness. It does not claim production readiness. It does not call paid AI APIs. It does not put secrets in logs or backups.

## What was implemented

### 1. Migration 55 — operational intelligence tables

`control-plane/db/migrations.ts` adds `055_operational_intelligence`:

| Table                          | Purpose                                                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `execution_traces`             | Root execution records with owner, correlation, mission/task/agent/model, status, duration, verification, and redacted summaries. |
| `execution_trace_spans`        | Ordered spans with component, actor, status, detail, and metadata.                                                                |
| `operational_alert_rules`      | Per-owner rule enablement, severity, and thresholds.                                                                              |
| `operational_findings`         | Deduplicated findings with evidence, confidence, classification, status, and occurrence count.                                    |
| `operational_backups`          | Backup manifest record, checksums, verification, restore status.                                                                  |
| `operational_recovery_actions` | Idempotent recovery action history.                                                                                               |

Migration head is now **55**.

### 2. Execution tracing

`control-plane/operations/execution-trace-service.ts` records:

- owner HTTP requests as root traces with method, path, status code, duration, and correlation ID;
- mission-runtime ticks as root traces with processed, failed, and triggered counts;
- optional spans with component, actor type, actor ID, detail, metadata, and verification state.

Input summaries, output summaries, span details, error messages, and metadata are passed through the existing secret redactor. A focused test proves API keys, bearer tokens, and secret-keyed metadata do not survive in stored traces.

Honest limit: delegation steps do not yet emit spans automatically. The trace model supports them; the delegation engine does not call it per step.

### 3. Operational intelligence

`control-plane/operations/operational-intelligence-service.ts` detects:

- unhealthy and degraded health components;
- repeated task failures by agent and action within a bounded window;
- stuck active missions;
- unavailable models and models with repeated failures;
- skill failure and denial rates;
- memory retrieval p95 latency from real `context.retrieved` audit events;
- interop failed and blocked messages;
- approval backlog and oldest pending approval;
- failed recovery actions;
- security and authorization failures;
- database integrity and size pressure;
- stale mission-runtime ticks;
- CPU, memory, and disk pressure.

Each finding carries:

- `classification`: `confirmed` or `suspected`;
- `severity`: low, medium, high, critical;
- `confidence`;
- `evidence`;
- `recommendation`;
- `dedup_key`;
- first seen, last seen, and occurrence count.

Deduplication is enforced by a unique `(owner_id, dedup_key)` constraint. Repeated evaluations reuse the finding ID and increment occurrences. The service does not invent incidents from missing data; missing values remain missing.

Alert thresholds are owner-configurable through the API. Defaults are conservative and documented in `DEFAULT_OPERATIONAL_ALERT_RULES`.

### 4. Snapshot builder

`control-plane/operations/operational-snapshot-builder.ts` reads real SQLite tables:

- `health_checks`, `incidents`;
- `delegation_tasks`, `delegation_projects`, `missions`;
- `department_agent_state`, `model_providers`;
- `skills`, `skill_runs`;
- `context_entries` and audit `context.retrieved` events;
- `agent_messages`;
- `approvals`, `tasks`;
- `operational_recovery_actions`;
- audit security events;
- `mission_schedules` and mission-runtime traces;
- database size and `PRAGMA quick_check`;
- host and process resources.

It opens the database with `busy_timeout=5000` and `synchronous=NORMAL`. It does not silently promote unknown data to healthy.

### 5. Backups and restore

`control-plane/operations/operational-backup-service.ts` uses the Node `node:sqlite` `backup()` API.

Backup procedure:

1. create a backup directory with mode 0700;
2. copy the database through the SQLite backup API;
3. copy allowlisted config files with mode 0600;
4. exclude `identity.enc.json`, `secrets.vault.json`, `dev-master.key`, and any secret/token/key-like file;
5. hash every file with SHA-256;
6. write a manifest with `included_secrets: false`;
7. run `PRAGMA integrity_check` on the copy;
8. record the backup in `operational_backups`.

Verification re-hashes every file and checks database integrity.

Restore procedure:

1. require the literal confirmation `RESTORE`;
2. require a verified backup;
3. require `force=true` if a live database exists;
4. move the existing database and config files into a quarantine directory;
5. copy the verified files into the state directory;
6. run integrity checks;
7. return `restart_required: true`.

The API does not claim a live server can safely continue after restore. A restart is required. REAL BLOCKED (not tested): a live restore drill under a running multi-process server.

### 6. Controlled recovery

`control-plane/operations/recovery-service.ts` supports owner-triggered, idempotent actions:

- `health_recheck` records fresh database, API, and mission-runtime health;
- `task_reconciliation` calls delegation startup recovery, watchdog scan, and worker health refresh;
- `mission_reconciliation` recovers incomplete mission starts and reconciles active missions;
- `backup_verification` verifies the latest backup.

The service does not automatically restart processes, auto-approve actions, or auto-spend money. Repeated calls with the same idempotency key return the original action and do not run it twice.

### 7. Deployment readiness

`control-plane/operations/deployment-readiness-service.ts` evaluates:

- environment separation;
- configuration validation;
- secret file permissions and backup exclusion;
- migration head;
- graceful shutdown;
- startup recovery;
- audit logging;
- HTTPS;
- dependency pinning;
- build reproducibility;
- rollback capability;
- live test mode;
- explicit owner deployment approval.

`production_decision` is fixed to **NO-GO** and `production_ready` is `false`. This is deliberate. A dashboard must not be able to turn itself into a production approval.

### 8. API

All routes require owner authentication.

| Method | Route                                      | Purpose                                                                                       |
| ------ | ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| GET    | `/api/operations/intelligence`             | Summary, findings, resources, storage, scheduler, latest backup, recovery history, readiness. |
| POST   | `/api/operations/intelligence/evaluate`    | Run detection against a fresh snapshot.                                                       |
| GET    | `/api/operations/findings`                 | List findings, optionally filtered by status or classification.                               |
| POST   | `/api/operations/findings/:id/acknowledge` | Owner acknowledgement.                                                                        |
| POST   | `/api/operations/findings/:id/resolve`     | Owner resolution.                                                                             |
| GET    | `/api/operations/alert-rules`              | List rules.                                                                                   |
| PATCH  | `/api/operations/alert-rules/:id`          | Update enablement, severity, or thresholds.                                                   |
| GET    | `/api/operations/traces`                   | List traces.                                                                                  |
| GET    | `/api/operations/traces/:id`               | Trace detail with spans.                                                                      |
| GET    | `/api/operations/traces/correlation/:id`   | All traces for one correlation ID.                                                            |
| GET    | `/api/operations/resources`                | Resource and storage snapshot.                                                                |
| GET    | `/api/operations/deployment-readiness`     | Readiness report.                                                                             |
| GET    | `/api/operations/backups`                  | List backups.                                                                                 |
| POST   | `/api/operations/backups`                  | Create a backup.                                                                              |
| POST   | `/api/operations/backups/:id/verify`       | Verify checksums and integrity.                                                               |
| POST   | `/api/operations/backups/:id/restore`      | Restore with explicit confirmation and force guard.                                           |
| GET    | `/api/operations/recovery`                 | Recovery action history.                                                                      |
| POST   | `/api/operations/recovery/:kind`           | Run a controlled recovery action.                                                             |

The daily brief now includes confirmed and suspected operational findings and up to three recommendations.

The Overview screen now shows operational status, findings with evidence, resource pressure, database integrity, backup state, recovery actions, and deployment readiness. It does not hide the NO-GO decision.

## Owner-level precepts and how they are preserved

| Precept                                  | Implementation                                                                                                                    |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Owner holds L4, agents capped at L3      | All operational routes use owner authentication. Findings and recommendations never execute actions. Recovery is owner-triggered. |
| Sensitive actions require owner approval | Restore requires `RESTORE` plus force; deployment stays NO-GO; no auto-approval.                                                  |
| Local-first, no paid third-party AI      | No model call is added. Unavailable models recommend verified local routing only.                                                 |
| No secrets in repo                       | Backups exclude identity, vault, and master key files. Traces are redacted.                                                       |
| Honest failure states                    | Missing data is not promoted to healthy. GPU and external cost are explicitly not-connected.                                      |
| Evidence over confidence                 | Findings carry evidence, confidence, and confirmed/suspected classification.                                                      |
| Bounded retries                          | Recovery actions are idempotent; no unbounded retry loop is added.                                                                |
| Explainability                           | Traces carry correlation, task, mission, agent, model, status, duration, and verification.                                        |
| Owner-visible alerts                     | Findings, daily brief, and Overview panel. No silent suppression.                                                                 |
| Deployment honesty                       | Readiness report cannot return production GO.                                                                                     |

## Verification

Commands and results:

| Check                                                                 | Result                                                                                                                                                  |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`                                                        | exit 0 — **REAL PASS**                                                                                                                                  |
| `npx tsx --test control-plane/tests/operational-intelligence.test.ts` | 15/15 pass — **REAL PASS**                                                                                                                              |
| `npm test`                                                            | 650 tests, 639 pass, 0 fail, 11 Docker skips — **REAL PASS (deterministic scope)**                                                                      |
| `npm run build`                                                       | exit 0, existing chunk-size warning — **REAL PASS**                                                                                                     |
| `npm run test:e2e:preview`                                            | 109/109 pass — **REAL PASS**                                                                                                                            |
| `npm run test:e2e:control-plane`                                      | 29/29 pass — **REAL PASS**                                                                                                                              |
| `npm run test:backup`                                                 | pass — **REAL PASS**                                                                                                                                    |
| `npm run bench:phase23:operations`                                    | trace write p50 7.778 ms / p95 8.901 ms; query p50 0.186 ms; detection p50 8.476 ms / p95 9.885 ms; backup+verify p50 54.932 ms — **REAL PARTIAL PASS** |

The 11 skipped tests are Docker-dependent container isolation tests. A skip is not a pass.

## Honest limits

- HTTP tracing adds synchronous SQLite writes to each API request. Measured trace write p50 is 7.778 ms on this host. This is acceptable for a local owner console but is not a high-throughput production measurement.
- Alert evaluation is owner-triggered or API-triggered. There is no dedicated background evaluator loop yet.
- Delegation steps do not emit spans automatically.
- No live local model, GPU, public deployment, off-host replication, Telegram delivery, or external billing source was exercised.
- Restore is tested at service level. REAL BLOCKED (not tested): a live server restart after restore.
- The operational UI is an Overview panel, not a separate trace inspector.
- The readiness report is a checklist, not a production certification.

## Runbook

Create and verify a backup:

```bash
curl -X POST /api/operations/backups -H 'Content-Type: application/json' -d '{"notes":"pre-deploy"}'
curl -X POST /api/operations/backups/<backup_id>/verify
```

Restore only with owner intent:

```bash
curl -X POST /api/operations/backups/<backup_id>/restore \
  -H 'Content-Type: application/json' \
  -d '{"confirm":"RESTORE","force":true}'
```

Then stop the control plane and start it again. The API returns `restart_required: true`.

Run a controlled health recheck:

```bash
curl -X POST /api/operations/recovery/health_recheck \
  -H 'Content-Type: application/json' \
  -d '{"idempotency_key":"owner_health_recheck_2026_11_22"}'
```

## Related documents

- Final honesty report: `docs/tejaura-forge/agent-runtime/PHASE_23_6_FINAL_REPORT.md`
- Architecture audit: `docs/tejaura-forge/agent-runtime/PHASE_23_6_ARCHITECTURE_AUDIT.md`
- Evidence: `docs/tejaura-forge/evidence/phase-23-6-operational-intelligence.json`
- Benchmark: `artifacts/benchmarks/operations/phase-23-6.json` (ignored build artifact)
