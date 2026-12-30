# Phase 23.6 — Architecture Audit

Status: **REAL PARTIAL PASS**
Production decision: **NO-GO**

This audit checks whether the operational layer obeys the TEJAURA owner-level precepts. It records what is real, what is partial, and what was not tested. It does not certify production readiness.

## 1. Authority and governance

| Check                                              | Result | Evidence                                                                                                                             |
| -------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| Owner authority remains L4                         | Pass   | Operational routes use `requireOwnerAuth`. The readiness report requires explicit owner deployment approval and still returns NO-GO. |
| Agents cannot use operational controls to escalate | Pass   | No operational route is mounted for agents. Findings are advisory. Recovery and restore are owner-only.                              |
| Sensitive actions require explicit owner intent    | Pass   | Restore requires the literal `RESTORE` confirmation and `force=true` when a database exists. No auto-approval path was added.        |
| Monitoring cannot approve itself                   | Pass   | Findings have no approval action. Deployment readiness is fixed to NO-GO.                                                            |

## 2. Observability

| Check                                    | Result               | Evidence                                                                                                                                     |
| ---------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Real health state is read, not simulated | Pass                 | `OperationalSnapshotBuilder` reads `health_checks`, `incidents`, and live database integrity.                                                |
| Unknown is not promoted to healthy       | Pass                 | `unknown` and `not-connected` remain distinct. GPU and external cost are explicitly not-connected.                                           |
| Execution has correlation and timing     | Partial              | HTTP requests and runtime ticks create real traces with correlation IDs and duration. Delegation steps do not emit spans automatically.      |
| Traces explain agent/model/task context  | Partial              | Trace columns support mission, task, agent, and model IDs. Only HTTP and runtime roots populate them automatically today.                    |
| Traces cannot leak secrets               | Pass in tested scope | Summaries, details, errors, and metadata are redacted; a focused test proves API keys, bearer tokens, and secret-keyed metadata are removed. |

## 3. Failure detection

| Check                             | Result  | Evidence                                                                                                   |
| --------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| Detects service health failure    | Pass    | Health records produce confirmed findings.                                                                 |
| Detects repeated task failure     | Pass    | Grouped by agent and action in a bounded window with evidence.                                             |
| Detects stuck missions            | Pass    | Active missions past the threshold produce suspected or confirmed findings.                                |
| Detects model unavailability      | Pass    | Unavailable models produce findings with circuit/failure evidence.                                         |
| Detects skill reliability failure | Pass    | Run history produces failure-rate findings.                                                                |
| Detects memory degradation        | Partial | Uses real `context.retrieved` duration events. No trained embedding quality measurement.                   |
| Detects interop failure           | Pass    | Failed and blocked message counts produce findings.                                                        |
| Detects approval backlog          | Pass    | Pending count and oldest pending age.                                                                      |
| Detects recovery failure          | Pass    | Failed recovery actions produce findings.                                                                  |
| Detects security failure          | Pass    | Failed or denied security/authorization audit events produce findings.                                     |
| Detects storage integrity failure | Pass    | `PRAGMA quick_check` failure produces a critical finding.                                                  |
| Detects scheduler staleness       | Pass    | Runtime tick traces are compared with the stale threshold.                                                 |
| Detects resource pressure         | Partial | CPU, memory, and disk are real. GPU requires `nvidia-smi`; external cost is not-connected.                 |
| Avoids invented incidents         | Pass    | Missing data does not create a finding; resource pressure is marked suspected because it is point-in-time. |

## 4. Alert quality

| Check                                | Result  | Evidence                                                                                                |
| ------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------- |
| Deduplication                        | Pass    | Unique `(owner_id, dedup_key)` and a focused occurrence-count test.                                     |
| Severity and classification          | Pass    | Every finding carries severity and confirmed/suspected.                                                 |
| Evidence and confidence              | Pass    | Every finding carries evidence strings and a bounded confidence value.                                  |
| Owner acknowledgement and resolution | Pass    | Routes and store support both transitions.                                                              |
| Owner-controlled thresholds          | Pass    | Rules are stored per owner and can be updated through the API.                                          |
| Alert fatigue controls               | Partial | Deduplication and occurrence counts exist. There is no quiet-hours, grouping, or escalation policy yet. |

## 5. Backup, restore, and recovery

| Check                                       | Result          | Evidence                                                                                              |
| ------------------------------------------- | --------------- | ----------------------------------------------------------------------------------------------------- |
| Backup uses a consistent SQLite snapshot    | Pass            | Node `node:sqlite` `backup()` API.                                                                    |
| Backup integrity is verified                | Pass            | SHA-256 per file plus `PRAGMA integrity_check`.                                                       |
| Secrets are excluded                        | Pass            | Identity, vault, master key, and secret-like filenames are excluded.                                  |
| Backup is encrypted at rest                 | Not implemented | Files are mode 0600 but not encrypted. This is a known gap.                                           |
| Restore requires explicit confirmation      | Pass            | Literal `RESTORE` and force guard.                                                                    |
| Restore is reversible                       | Partial         | Existing files are moved to a quarantine directory. A live server restart drill was not run.          |
| Recovery actions are bounded and idempotent | Pass            | Idempotency key returns the original action; no unbounded retry loop.                                 |
| Automatic process restart                   | Not implemented | The service returns `restart_required` instead of pretending to restart safely.                       |
| Automatic model fallback                    | Not added       | Existing verified routing owns fallback. The operational layer recommends it but does not execute it. |

## 6. Deployment readiness

| Check                    | Result  | Evidence                                                                            |
| ------------------------ | ------- | ----------------------------------------------------------------------------------- |
| Environment separation   | Partial | `TEJAURA_ENV` is checked; separate state paths are a recommendation, not enforced.  |
| Configuration validation | Pass    | Wired to the app's configuration path.                                              |
| Secret permissions       | Partial | Directory and master-key modes are checked; no external secret manager is required. |
| Migration head           | Pass    | Compares the live database to migration 55.                                         |
| Graceful shutdown        | Pass    | The app has a drain path; readiness reports it as wired.                            |
| Startup recovery         | Pass    | Delegation and mission recovery are wired.                                          |
| Audit logging            | Pass    | Audit path is checked.                                                              |
| HTTPS                    | Partial | Checks the configured public base URL; TLS termination itself is outside this app.  |
| Dependency pinning       | Pass    | Checks the lockfile.                                                                |
| Build reproducibility    | Partial | Checks that a build exists; does not rebuild from a clean checkout in this phase.   |
| Rollback                 | Partial | Requires a verified backup; no automated rollback orchestrator.                     |
| Live test                | Partial | Reports live-test mode, but no live model was run.                                  |
| Owner approval           | Pass    | Explicitly not verified and required.                                               |
| Production GO            | Pass    | Cannot be returned. Decision is fixed to NO-GO.                                     |

## 7. Security

| Check                                                | Result          | Evidence                                                                   |
| ---------------------------------------------------- | --------------- | -------------------------------------------------------------------------- |
| Owner-only endpoints                                 | Pass            | Unauthenticated request returns 401; authenticated owner request succeeds. |
| Secret redaction in traces                           | Pass            | Focused test.                                                              |
| Secret exclusion in backups                          | Pass            | Manifest and file exclusion test.                                          |
| CSRF on state-changing routes                        | Pass            | Routes use the existing owner-auth middleware and CSRF protection.         |
| Audit of backup, restore, recovery, and rule changes | Pass            | Audit events are written for these actions.                                |
| No secrets in repository                             | Pass            | No secret value was added. State and backup paths remain ignored.          |
| Backup encryption                                    | Not implemented | Known gap; permissions only.                                               |

## 8. Resource and cost truth

| Check                             | Result     | Evidence                                                       |
| --------------------------------- | ---------- | -------------------------------------------------------------- |
| CPU and memory are real           | Pass       | Process CPU delta, RSS, heap, host load.                       |
| Disk is real                      | Pass       | `statfs` on the state directory.                               |
| GPU is not invented               | Pass       | Only reports available when `nvidia-smi` returns valid values. |
| External cost is not invented     | Pass       | Reports `measured: false` and `not-connected`.                 |
| Multi-process contention measured | Not tested | Single-process benchmark only.                                 |

## 9. Test and evidence audit

| Check                    | Result                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| Typecheck                | 0 errors                                                                                 |
| Focused Phase 23.6 tests | 15/15 pass                                                                               |
| Full Node suite          | 650 tests, 639 pass, 0 fail, 11 Docker skips                                             |
| Build                    | Pass, existing chunk-size warning                                                        |
| Preview E2E              | 109/109 pass                                                                             |
| Control-plane E2E        | 29/29 pass                                                                               |
| Backup script drill      | Pass                                                                                     |
| Operations benchmark     | Completed; trace write p50 7.778 ms, detection p50 8.476 ms, backup+verify p50 54.932 ms |

The 11 skipped tests are Docker-dependent container isolation tests. They are not passes.

## 10. Remaining risks

1. Trace writes are synchronous and add measurable latency to each API request.
2. Alert evaluation is not yet a dedicated background loop, so detection depends on an owner or API call.
3. Delegation steps are not automatically spanned.
4. Backups are not encrypted at rest.
5. Restore requires an external restart and was not drilled under a live multi-process server.
6. GPU and external cost remain not-connected.
7. No multi-process SQLite contention or long-run load test was run.
8. The UI is an Overview panel, not a full trace or incident console.
9. Production readiness remains NO-GO and requires explicit owner approval.

## Conclusion

The operational layer is real, bounded, and evidence-based. It improves owner visibility and recovery safety without weakening owner authority, inventing healthy states, or claiming production readiness. It is a **REAL PARTIAL PASS**, not a production certification.
