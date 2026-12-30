import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { applyStage3Migrations } from "../db/migrations.ts";
import {
  ExecutionTraceService,
  HealthService,
  OperationalBackupService,
  OperationalIntelligenceService,
  OperationalSnapshotBuilder,
  RecoveryService,
  ResourceMonitor,
  SqliteExecutionTraceStore,
  SqliteHealthStore,
  SqliteOperationalBackupStore,
  SqliteOperationalFindingStore,
  SqliteRecoveryStore,
} from "../operations/index.ts";
import type {
  OperationalSignalSnapshot,
  OperationalTaskSignal,
} from "../operations/operational-intelligence-types.ts";

const OWNER = "owner_phase236";
const NOW = "2026-11-22T20:00:00.000Z";
const cleanups: Array<() => void> = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function task(overrides: Partial<OperationalTaskSignal> = {}): OperationalTaskSignal {
  return {
    task_id: `task_${Math.random().toString(36).slice(2)}`,
    project_id: "project_1",
    agent_id: "agent_ops",
    department: "operations",
    action: "status_report",
    status: "FAILED",
    title: "Status report",
    error_code: "TOOL_FAILED",
    error_message: "Tool failed.",
    retry_count: 1,
    max_retries: 2,
    correlation_id: "corr_1",
    created_at: NOW,
    updated_at: NOW,
    started_at: NOW,
    finished_at: NOW,
    model_ids: ["local-model"],
    ...overrides,
  };
}

function snapshot(overrides: Partial<OperationalSignalSnapshot> = {}): OperationalSignalSnapshot {
  return {
    owner_id: OWNER,
    captured_at: NOW,
    health: [],
    incidents: [],
    tasks: [],
    missions: [],
    agents: [],
    models: [],
    skills: [],
    memory: {
      entry_count: 0,
      retrieval_samples: 0,
      latency_p50_ms: null,
      latency_p95_ms: null,
      last_retrieval_at: null,
      degraded: false,
    },
    interop: {
      failed_messages: 0,
      blocked_messages: 0,
      pending_acknowledgements: 0,
      conflicts: 0,
      last_failure_at: null,
    },
    approvals: { pending_count: 0, oldest_pending_at: null },
    recovery: { recent_actions: 0, failed_actions: 0, last_failure_at: null },
    security: { failed_events: 0, redaction_failures: 0, last_event_at: null },
    scheduler: { expected: false, last_tick_at: null, last_error: null, enabled_schedules: 0 },
    storage: { db_bytes: 1024, integrity: "ok", free_bytes: 1_000_000, total_bytes: 2_000_000 },
    resources: {
      cpu_percent: 10,
      memory_percent: 20,
      memory_rss_bytes: 1024,
      heap_used_bytes: 512,
      load_average_1m: 0.1,
      disk_percent: 10,
      gpu: {
        available: false,
        utilisation_percent: null,
        memory_percent: null,
        source: "not-connected",
      },
      external_cost: { measured: false, cost_usd: null, source: "not-connected" },
    },
    ...overrides,
  };
}

function harness() {
  const dir = tempDir("tejaura-phase236-");
  const dbPath = path.join(dir, "ops.db");
  const clock = () => new Date(NOW);
  const healthStore = new SqliteHealthStore({ dbPath });
  const health = new HealthService({ store: healthStore, clock });
  const findingStore = new SqliteOperationalFindingStore({ dbPath });
  const intelligence = new OperationalIntelligenceService({ store: findingStore, clock });
  const traceStore = new SqliteExecutionTraceStore({ dbPath });
  const traces = new ExecutionTraceService({ store: traceStore, clock });
  cleanups.push(
    () => healthStore.close(),
    () => findingStore.close(),
    () => traceStore.close(),
  );
  return { dir, dbPath, health, intelligence, traces, findingStore };
}

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe("Phase 23.6 — operational intelligence and observability", () => {
  it("1. monitors service health from real health records and reports a confirmed incident", () => {
    const h = harness();
    h.health.record(OWNER, "database", "unhealthy", "PRAGMA integrity_check failed.");
    const healthSnapshot = h.health.snapshot(OWNER);
    const result = h.intelligence.evaluate(
      snapshot({
        health: healthSnapshot.checks,
        incidents: healthSnapshot.open_incidents,
      }),
    );
    const finding = result.findings.find((item) => item.dedup_key === "health:database:unhealthy");
    assert.ok(finding);
    assert.equal(finding?.classification, "confirmed");
    assert.equal(finding?.severity, "high");
    assert.match(finding?.evidence.join(" "), /integrity_check failed/);
  });

  it("2. records an agent execution trace with spans, duration, verification, and redacted metadata", () => {
    const h = harness();
    const trace = h.traces.startTrace({
      owner_id: OWNER,
      correlation_id: "corr_trace_1",
      root_kind: "owner_request",
      root_id: "POST /api/tasks",
      input_summary: "api_key=sk-super-secret-value-1234567890",
      metadata: { password: "do-not-store", objective: "summarize" },
    });
    h.traces.recordSpan(trace.trace_id, {
      name: "agent.execute",
      component: "delegation_engine",
      actor_type: "agent",
      actor_id: "agent_ops",
      status: "completed",
      detail: "Bearer abcdefghijklmnopqrstuvwxyz",
      metadata: { authorization: "Bearer abcdefghijklmnopqrstuvwxyz" },
    });
    h.traces.finishTrace(trace.trace_id, {
      owner_id: OWNER,
      status: "completed",
      output_summary: "Task completed.",
      verification_status: "verified",
      task_id: "task_1",
      agent_id: "agent_ops",
      model_id: "local-model",
    });
    const detail = h.traces.getTrace(OWNER, trace.trace_id);
    assert.ok(detail);
    assert.equal(detail?.trace.verification_status, "verified");
    assert.equal(detail?.spans.length, 1);
    assert.equal(detail?.trace.metadata.password, "[REDACTED_SECRET]");
    assert.doesNotMatch(JSON.stringify(detail), /sk-super-secret|abcdefghijklmnopqrstuvwxyz/);
    assert.match(JSON.stringify(detail), /REDACTED_SECRET/);
  });

  it("3. detects repeated mission task failures with evidence and confidence", () => {
    const h = harness();
    const result = h.intelligence.evaluate(
      snapshot({
        tasks: [
          task({ task_id: "task_1" }),
          task({ task_id: "task_2" }),
          task({ task_id: "task_3" }),
        ],
      }),
    );
    const finding = result.findings.find((item) => item.category === "task_failures");
    assert.ok(finding);
    assert.equal(finding?.classification, "confirmed");
    assert.equal(finding?.occurrences, 1);
    assert.match(finding?.detail ?? "", /3 time/);
  });

  it("4. reports unavailable models and recommends verified local routing only", () => {
    const h = harness();
    const result = h.intelligence.evaluate(
      snapshot({
        models: [
          {
            model_id: "local-coder",
            provider_id: "ollama",
            health: "offline",
            circuit_state: "open",
            consecutive_failures: 4,
            latency_ms: null,
            last_error: "connection refused",
            available: false,
          },
        ],
      }),
    );
    const finding = result.findings.find((item) => item.category === "model_availability");
    assert.ok(finding);
    assert.equal(finding?.classification, "confirmed");
    assert.match(finding?.recommendation ?? "", /verified capability routing/);
    assert.match(finding?.recommendation ?? "", /paid API/);
  });

  it("5. reports skill reliability problems from run history", () => {
    const h = harness();
    const result = h.intelligence.evaluate(
      snapshot({
        skills: [
          {
            skill_id: "skill_publish",
            name: "Publish",
            status: "healthy",
            run_count: 4,
            failure_count: 3,
            denied_count: 0,
            last_run_at: NOW,
          },
        ],
      }),
    );
    const finding = result.findings.find((item) => item.category === "skill_failures");
    assert.ok(finding);
    assert.equal(finding?.classification, "confirmed");
    assert.match(finding?.detail ?? "", /3 of 4/);
  });

  it("6. detects a stuck mission after the configured threshold", () => {
    const h = harness();
    const result = h.intelligence.evaluate(
      snapshot({
        captured_at: "2026-11-22T22:00:00.000Z",
        missions: [
          {
            mission_id: "mission_stuck",
            status: "running",
            objective: "Prepare the weekly operating review",
            created_at: "2026-11-22T18:00:00.000Z",
            updated_at: "2026-11-22T18:30:00.000Z",
            finished_at: null,
          },
        ],
      }),
    );
    const finding = result.findings.find((item) => item.category === "stuck_missions");
    assert.ok(finding);
    assert.equal(finding?.classification, "confirmed");
    assert.match(finding?.evidence.join(" "), /mission_stuck/);
  });

  it("7. makes recovery idempotent and bounded", async () => {
    const h = harness();
    const recoveryStore = new SqliteRecoveryStore({ dbPath: h.dbPath });
    cleanups.push(() => recoveryStore.close());
    let calls = 0;
    const recovery = new RecoveryService({
      store: recoveryStore,
      clock: () => new Date(NOW),
      reconcileTasks: () => {
        calls += 1;
        return { requeued: 2, failed: 0 };
      },
    });
    const first = await recovery.run(OWNER, "task_reconciliation", "recovery_key_0001");
    const second = await recovery.run(OWNER, "task_reconciliation", "recovery_key_0001");
    assert.equal(first.action_id, second.action_id);
    assert.equal(calls, 1);
    assert.equal(first.status, "completed");
    assert.equal(recovery.list(OWNER).length, 1);
  });

  it("8. creates, verifies, and restores a database backup without plaintext secrets", async () => {
    const dir = tempDir("tejaura-phase236-backup-");
    const stateDir = path.join(dir, "state");
    const backupRoot = path.join(dir, "backups");
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const dbPath = path.join(stateDir, "tejaura-control-plane.db");
    const db = new DatabaseSync(dbPath);
    applyStage3Migrations(db);
    db.exec("CREATE TABLE backup_probe (id INTEGER PRIMARY KEY, note TEXT NOT NULL)");
    db.prepare("INSERT INTO backup_probe (note) VALUES (?)").run("backup drill");
    db.close();
    fs.writeFileSync(path.join(stateDir, "kill-switch.json"), '{"paused":false}\n');
    fs.writeFileSync(path.join(stateDir, "secrets.vault.json"), '{"ciphertext":"synthetic"}\n');
    fs.writeFileSync(path.join(stateDir, "identity.enc.json"), '{"ciphertext":"synthetic"}\n');
    const store = new SqliteOperationalBackupStore({ dbPath });
    const backups = new OperationalBackupService({
      store,
      stateDir,
      backupRoot,
      dbFileName: "tejaura-control-plane.db",
      clock: () => new Date(NOW),
    });
    cleanups.push(() => store.close());
    const created = await backups.create(OWNER, "phase 23.6 drill");
    assert.equal(created.status, "created");
    assert.equal(created.manifest.included_secrets, false);
    const backupFiles = fs.readdirSync(created.archive_path, { recursive: true }).map(String);
    assert.ok(backupFiles.includes("database.db"));
    assert.ok(backupFiles.some((file) => file.includes("kill-switch.json")));
    assert.ok(!backupFiles.some((file) => file.includes("secrets.vault.json")));
    assert.ok(!backupFiles.some((file) => file.includes("identity.enc.json")));
    const verified = backups.verify(OWNER, created.backup_id);
    assert.equal(verified?.status, "verified");
    const restored = backups.restore(OWNER, created.backup_id, { confirm: "RESTORE", force: true });
    assert.equal(restored?.restore_status, "passed");
    const restoredDb = new DatabaseSync(dbPath);
    try {
      const row = restoredDb.prepare("SELECT note FROM backup_probe").get() as { note: string };
      assert.equal(row.note, "backup drill");
    } finally {
      restoredDb.close();
    }
  });

  it("9. deduplicates repeated alerts and counts occurrences without creating duplicate rows", () => {
    const h = harness();
    const first = h.intelligence.evaluate(snapshot({ tasks: [task(), task(), task()] }));
    const second = h.intelligence.evaluate(snapshot({ tasks: [task(), task(), task()] }));
    const firstFinding = first.findings.find((item) => item.category === "task_failures");
    const secondFinding = second.findings.find((item) => item.category === "task_failures");
    assert.ok(firstFinding && secondFinding);
    assert.equal(firstFinding?.finding_id, secondFinding?.finding_id);
    assert.equal(secondFinding?.occurrences, 2);
    assert.equal(h.intelligence.listFindings(OWNER).length, 1);
  });

  it("10. redacts secrets from trace summaries, metadata, and error messages", () => {
    const h = harness();
    const trace = h.traces.startTrace({
      owner_id: OWNER,
      correlation_id: "corr_redaction",
      root_kind: "tool",
      input_summary: "token=ghp_abcdefghijklmnopqrstuvwxyz012345",
      metadata: { secret: "hidden", nested: { api_key: "hidden" } },
    });
    h.traces.finishTrace(trace.trace_id, {
      owner_id: OWNER,
      status: "failed",
      error_code: "TOOL_ERROR",
      error_message: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
      verification_status: "failed",
    });
    const detail = h.traces.getTrace(OWNER, trace.trace_id);
    const serialized = JSON.stringify(detail);
    assert.doesNotMatch(
      serialized,
      /ghp_abcdefghijklmnopqrstuvwxyz012345|abcdefghijklmnopqrstuvwxyz/,
    );
    assert.match(serialized, /REDACTED_SECRET/);
    const findingResult = h.intelligence.evaluate(
      snapshot({
        tasks: [
          task({ error_message: "token=ghp_abcdefghijklmnopqrstuvwxyz012345" }),
          task({ error_message: "token=ghp_abcdefghijklmnopqrstuvwxyz012345" }),
          task({ error_message: "token=ghp_abcdefghijklmnopqrstuvwxyz012345" }),
        ],
      }),
    );
    assert.doesNotMatch(
      JSON.stringify(findingResult.findings),
      /ghp_abcdefghijklmnopqrstuvwxyz012345/,
    );
  });

  it("11. enforces owner-only recovery and restore confirmation at the service boundary", async () => {
    const h = harness();
    const recoveryStore = new SqliteRecoveryStore({ dbPath: h.dbPath });
    cleanups.push(() => recoveryStore.close());
    const recovery = new RecoveryService({ store: recoveryStore, clock: () => new Date(NOW) });
    const failed = await recovery.run(OWNER, "health_recheck", "recovery_key_0002");
    assert.equal(failed.status, "failed");
    assert.match(failed.detail, /not configured/);
    assert.throws(
      () =>
        new OperationalBackupService({
          store: new SqliteOperationalBackupStore({ dbPath: h.dbPath }),
          stateDir: h.dir,
        }).restore(OWNER, "backup_missing", { confirm: "YES" }),
      /confirmation/,
    );
  });

  it("12. measures real process and host resources without inventing GPU or cost data", () => {
    const dir = tempDir("tejaura-phase236-resources-");
    const monitor = new ResourceMonitor({ stateDir: dir });
    const resources = monitor.snapshot();
    assert.equal(typeof resources.memory_rss_bytes, "number");
    assert.ok(resources.memory_rss_bytes > 0);
    assert.equal(typeof resources.cpu_percent, "number");
    assert.equal(resources.external_cost.measured, false);
    assert.equal(resources.external_cost.cost_usd, null);
    assert.equal(resources.gpu.available, resources.gpu.source === "nvidia-smi");
  });

  it("13. detects scheduler staleness, interop failures, approval backlog, recovery failures, storage failure, and security events", () => {
    const h = harness();
    const result = h.intelligence.evaluate(
      snapshot({
        captured_at: "2026-11-22T23:00:00.000Z",
        scheduler: {
          expected: true,
          last_tick_at: "2026-11-22T20:00:00.000Z",
          last_error: null,
          enabled_schedules: 1,
        },
        interop: {
          failed_messages: 4,
          blocked_messages: 2,
          pending_acknowledgements: 1,
          conflicts: 1,
          last_failure_at: NOW,
        },
        approvals: { pending_count: 6, oldest_pending_at: "2026-11-20T00:00:00.000Z" },
        recovery: { recent_actions: 3, failed_actions: 2, last_failure_at: NOW },
        storage: { db_bytes: 2048, integrity: "failed", free_bytes: 1, total_bytes: 2 },
        security: { failed_events: 1, redaction_failures: 0, last_event_at: NOW },
      }),
    );
    for (const category of [
      "scheduler",
      "interop",
      "approvals",
      "recovery",
      "storage",
      "security",
    ]) {
      assert.ok(
        result.findings.some((item) => item.category === category),
        category,
      );
    }
    assert.equal(result.summary.status, "critical");
  });

  it("14. builds a snapshot from real SQLite tables and detects a stuck mission end to end", () => {
    const h = harness();
    const db = new DatabaseSync(h.dbPath);
    try {
      applyStage3Migrations(db);
      db.prepare(
        `INSERT INTO missions (
          mission_id, owner_id, objective, instruction, mission_type, status, confidence,
          environment, autonomy_level, plan_json, clarification_questions_json,
          assumptions_json, required_capabilities_json, required_permissions_json,
          approval_checkpoints_json, acceptance_criteria_json, expected_outputs_json,
          context_snapshot_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        "mission_snapshot",
        OWNER,
        "Snapshot mission",
        "Do the work",
        "operations",
        "running",
        0.5,
        "sandbox",
        "L3",
        "{}",
        "[]",
        "[]",
        "[]",
        "[]",
        "[]",
        "[]",
        "[]",
        "{}",
        "2026-11-22T18:00:00.000Z",
        "2026-11-22T18:30:00.000Z",
      );
    } finally {
      db.close();
    }
    const builder = new OperationalSnapshotBuilder({
      dbPath: h.dbPath,
      stateDir: h.dir,
      auditLogPath: path.join(h.dir, "audit.jsonl"),
      clock: () => new Date("2026-11-22T22:00:00.000Z"),
    });
    cleanups.push(() => builder.close());
    const built = builder.build(OWNER);
    assert.ok(built.missions.some((mission) => mission.mission_id === "mission_snapshot"));
    assert.equal(built.storage.integrity, "ok");
    const result = h.intelligence.evaluate(built);
    assert.ok(result.findings.some((item) => item.dedup_key === "stuck_mission:mission_snapshot"));
  });

  it("15. exposes alert-rule configuration and keeps detection evidence-based", () => {
    const h = harness();
    const rules = h.intelligence.rules(OWNER);
    assert.ok(rules.some((rule) => rule.rule_id === "task_failures"));
    const updated = h.intelligence.updateRule(OWNER, "task_failures", {
      thresholds: { confirmed_count: 1, suspected_count: 1, window_ms: 3_600_000 },
    });
    assert.equal(updated?.thresholds.confirmed_count, 1);
    const result = h.intelligence.evaluate(snapshot({ tasks: [task()] }));
    assert.ok(result.findings.some((item) => item.category === "task_failures"));
  });
});
