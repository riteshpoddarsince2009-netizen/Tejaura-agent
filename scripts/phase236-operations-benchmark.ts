import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../control-plane/db/migrations.ts";
import {
  ExecutionTraceService,
  OperationalBackupService,
  OperationalIntelligenceService,
  SqliteExecutionTraceStore,
  SqliteOperationalBackupStore,
  SqliteOperationalFindingStore,
} from "../control-plane/operations/index.ts";
import type { OperationalSignalSnapshot } from "../control-plane/operations/operational-intelligence-types.ts";

const OWNER = "owner_benchmark";
const NOW = "2026-11-22T20:00:00.000Z";

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number((sorted[Math.max(0, index)] ?? 0).toFixed(3));
}

function stats(values: number[]): {
  count: number;
  p50_ms: number;
  p95_ms: number;
  max_ms: number;
} {
  return {
    count: values.length,
    p50_ms: percentile(values, 50),
    p95_ms: percentile(values, 95),
    max_ms: values.length === 0 ? 0 : Number(Math.max(...values).toFixed(3)),
  };
}

function snapshot(): OperationalSignalSnapshot {
  return {
    owner_id: OWNER,
    captured_at: NOW,
    health: [],
    incidents: [],
    tasks: Array.from({ length: 3 }, (_, index) => ({
      task_id: `task_${index}`,
      project_id: "project_bench",
      agent_id: "agent_ops",
      department: "operations",
      action: "status_report",
      status: "FAILED",
      title: "Status report",
      error_code: "TOOL_FAILED",
      error_message: "Synthetic benchmark failure.",
      retry_count: 1,
      max_retries: 2,
      correlation_id: "corr_bench",
      created_at: NOW,
      updated_at: NOW,
      started_at: NOW,
      finished_at: NOW,
      model_ids: ["local-model"],
    })),
    missions: [
      {
        mission_id: "mission_bench",
        status: "running",
        objective: "Benchmark mission",
        created_at: "2026-11-22T18:00:00.000Z",
        updated_at: "2026-11-22T18:30:00.000Z",
        finished_at: null,
      },
    ],
    agents: [],
    models: [
      {
        model_id: "local-model",
        provider_id: "local",
        health: "offline",
        circuit_state: null,
        consecutive_failures: 3,
        latency_ms: null,
        last_error: "synthetic offline",
        available: false,
      },
    ],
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
    storage: { db_bytes: 1024, integrity: "ok", free_bytes: null, total_bytes: null },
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
  };
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-phase236-bench-"));
  const stateDir = path.join(dir, "state");
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const dbPath = path.join(stateDir, "tejaura-control-plane.db");
  const db = new DatabaseSync(dbPath);
  applyStage3Migrations(db);
  db.close();

  const traceStore = new SqliteExecutionTraceStore({ dbPath });
  const traces = new ExecutionTraceService({ store: traceStore, clock: () => new Date(NOW) });
  const findingStore = new SqliteOperationalFindingStore({ dbPath });
  const intelligence = new OperationalIntelligenceService({
    store: findingStore,
    clock: () => new Date(NOW),
  });
  const backupStore = new SqliteOperationalBackupStore({ dbPath });
  const backups = new OperationalBackupService({
    store: backupStore,
    stateDir,
    backupRoot: path.join(dir, "backups"),
    clock: () => new Date(NOW),
  });

  const traceWrites: number[] = [];
  const traceQueries: number[] = [];
  for (let index = 0; index < 200; index += 1) {
    const started = performance.now();
    const trace = traces.startTrace({
      owner_id: OWNER,
      correlation_id: `corr_bench_${index}`,
      root_kind: "benchmark",
      root_id: "operations",
      input_summary: `benchmark trace ${index}`,
    });
    traces.recordSpan(trace.trace_id, {
      name: "benchmark.span",
      component: "benchmark",
      status: "completed",
      detail: "synthetic span",
    });
    traces.finishTrace(trace.trace_id, {
      owner_id: OWNER,
      status: "completed",
      verification_status: "not_required",
    });
    traceWrites.push(performance.now() - started);
  }
  for (let index = 0; index < 50; index += 1) {
    const started = performance.now();
    traces.listTraces(OWNER, { limit: 25 });
    traceQueries.push(performance.now() - started);
  }

  const detection: number[] = [];
  for (let index = 0; index < 100; index += 1) {
    const started = performance.now();
    intelligence.evaluate(snapshot());
    detection.push(performance.now() - started);
  }

  const backupDurations: number[] = [];
  for (let index = 0; index < 3; index += 1) {
    const started = performance.now();
    const created = await backups.create(OWNER, `benchmark ${index}`);
    backups.verify(OWNER, created.backup_id);
    backupDurations.push(performance.now() - started);
  }

  const findings = intelligence.listFindings(OWNER);
  const dbBytes = fs.statSync(dbPath).size;
  const baselinePath = path.resolve(
    "docs/tejaura-forge/evidence/phase-23-1-benchmark-baseline.json",
  );
  const baseline = fs.existsSync(baselinePath)
    ? (JSON.parse(fs.readFileSync(baselinePath, "utf8")) as {
        metrics?: { latency?: { p50_ms?: number; p95_ms?: number } };
      })
    : null;

  const report = {
    phase: "23.6",
    generated_at: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      database: "sqlite",
    },
    workload: {
      trace_writes: 200,
      trace_queries: 50,
      evaluations: 100,
      backups: 3,
      synthetic_findings_per_evaluation: 3,
    },
    metrics: {
      trace_write: stats(traceWrites),
      trace_query: stats(traceQueries),
      detection: stats(detection),
      backup_create_and_verify: stats(backupDurations),
      deduplicated_findings: findings.length,
      db_size_bytes: dbBytes,
    },
    baseline_reference: baseline
      ? {
          path: baselinePath,
          mission_baseline_p50_ms: baseline.metrics?.latency?.p50_ms ?? null,
          mission_baseline_p95_ms: baseline.metrics?.latency?.p95_ms ?? null,
          comparable: false,
          note: "The Phase 23.1 baseline measures full mission execution. Phase 23.6 measures observability writes and detection; the values are reference context only, not a regression comparison.",
        }
      : null,
    honesty: {
      status: "REAL PARTIAL PASS",
      not_measured: [
        "GPU utilisation when nvidia-smi is unavailable",
        "external spend because no verified billing source is connected",
        "long-run production load and multi-process contention",
      ],
    },
  };

  const outDir = path.resolve("artifacts/benchmarks/operations");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "phase-23-6.json");
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

  traceStore.close();
  findingStore.close();
  backupStore.close();
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(
    JSON.stringify(
      { ok: true, artifact: outPath, metrics: report.metrics, honesty: report.honesty },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
