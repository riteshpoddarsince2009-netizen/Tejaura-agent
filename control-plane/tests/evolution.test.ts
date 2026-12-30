import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { applyStage3Migrations } from "../db/migrations.ts";
import { EvolutionSenseService, SqliteEvolutionStore } from "../evolution/index.ts";

const OWNER = "owner_evolution";
const NOW = new Date("2026-11-22T17:00:00.000Z");
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: {
    id: OWNER,
    type: "owner" as const,
    trusted_autonomy_level: "L4" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_evolution_sense",
};

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-evolution-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "evolution.db");
  const db = new DatabaseSync(dbPath);
  applyStage3Migrations(db, NOW.toISOString());
  cleanups.push(() => db.close());

  const store = new SqliteEvolutionStore({ dbPath });
  cleanups.push(() => store.close());
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock: () => NOW,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_evolution_${++n}`;
    })(),
  });
  const service = new EvolutionSenseService({
    store,
    auditLogger,
    clock: () => NOW,
  });
  return { db, store, service, auditStorage };
}

function insertAgentRun(
  db: DatabaseSync,
  input: {
    runId: string;
    ownerId?: string;
    agentId?: string;
    status?: string;
    error?: { code: string; message: string } | null;
    createdAt?: string;
  },
): void {
  db.prepare(
    `INSERT INTO agent_runs (
      run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
      version, error_json, created_at, updated_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.runId,
    input.ownerId ?? OWNER,
    input.agentId ?? "research",
    "Benchmark objective",
    input.status ?? "done",
    6,
    "{}",
    1,
    input.error ? JSON.stringify(input.error) : null,
    input.createdAt ?? "2026-11-22T10:00:00.000Z",
    input.createdAt ?? "2026-11-22T10:00:00.000Z",
    input.status === "done" ? (input.createdAt ?? "2026-11-22T10:00:00.000Z") : null,
  );
}

function insertToolInvocation(
  db: DatabaseSync,
  input: {
    invocationId: string;
    runId: string;
    toolName: string;
    status: "success" | "error" | "denied" | "approval_required";
    createdAt?: string;
  },
): void {
  db.prepare(
    `INSERT INTO tool_invocations (
      invocation_id, run_id, tool_name, args_hash, args_json, status,
      duration_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.invocationId,
    input.runId,
    input.toolName,
    "hash",
    "{}",
    input.status,
    12,
    input.createdAt ?? "2026-11-22T10:05:00.000Z",
  );
}

function insertMissionWithFailedSteps(
  db: DatabaseSync,
  input: { missionId: string; agentId: string; stepIds: string[] },
): void {
  db.prepare(
    `INSERT INTO missions (
      mission_id, owner_id, objective, instruction, mission_type, status,
      confidence, environment, autonomy_level, plan_json, clarification_questions_json,
      assumptions_json, required_capabilities_json, required_permissions_json,
      approval_checkpoints_json, acceptance_criteria_json, expected_outputs_json,
      context_snapshot_json, version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    input.missionId,
    OWNER,
    "Benchmark mission",
    "Run the benchmark mission.",
    "research",
    "failed",
    0.8,
    "sandbox",
    "L2",
    "{}",
    "[]",
    "[]",
    "[]",
    "[]",
    "[]",
    "[]",
    "[]",
    "{}",
    1,
    "2026-11-22T09:00:00.000Z",
    "2026-11-22T10:00:00.000Z",
  );

  for (const [index, stepId] of input.stepIds.entries()) {
    db.prepare(
      `INSERT INTO mission_steps (
        step_id, mission_id, step_key, sequence, title, description, department,
        agent_id, action, status, depends_on_json, parallelizable, expected_output,
        acceptance_criteria_json, required_permissions_json, approval_checkpoint,
        selected_tools_json, context_entry_ids_json, error_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      stepId,
      input.missionId,
      `step_${index + 1}`,
      index + 1,
      `Step ${index + 1}`,
      "Benchmark step",
      "research",
      input.agentId,
      "agent:research",
      "failed",
      "[]",
      1,
      "evidence",
      "[]",
      "[]",
      0,
      "[]",
      "[]",
      JSON.stringify({ code: "STEP_FAILED", message: "Step failed." }),
      "2026-11-22T09:00:00.000Z",
      "2026-11-22T10:00:00.000Z",
    );
  }
}

describe("Evolution Phase 1 — read-only sensing", () => {
  it("returns an empty overview when no real execution records exist", () => {
    const h = harness();
    const overview = h.service.overview(OWNER);
    assert.equal(overview.phase, "phase_1_sensing");
    assert.equal(overview.read_only, true);
    assert.equal(overview.counts.total, 0);
    assert.equal(overview.last_sense_at, null);
    assert.deepEqual(overview.recent_signals, []);

    const result = h.service.sense(ownerCtx);
    assert.equal(result.created, 0);
    assert.equal(result.updated, 0);
    assert.deepEqual(result.signals, []);
  });

  it("detects agent failures, tool denials, and mission step failures from real records", () => {
    const h = harness();
    insertAgentRun(h.db, {
      runId: "run_1",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });
    insertAgentRun(h.db, {
      runId: "run_2",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });
    insertAgentRun(h.db, { runId: "run_3", status: "budget_exhausted" });
    insertAgentRun(h.db, { runId: "run_4", status: "done" });

    insertToolInvocation(h.db, {
      invocationId: "inv_1",
      runId: "run_1",
      toolName: "repo_inspector",
      status: "denied",
    });
    insertToolInvocation(h.db, {
      invocationId: "inv_2",
      runId: "run_2",
      toolName: "repo_inspector",
      status: "denied",
    });
    insertToolInvocation(h.db, {
      invocationId: "inv_3",
      runId: "run_3",
      toolName: "repo_inspector",
      status: "success",
    });
    insertToolInvocation(h.db, {
      invocationId: "inv_4",
      runId: "run_4",
      toolName: "repo_inspector",
      status: "success",
    });

    insertMissionWithFailedSteps(h.db, {
      missionId: "mission_1",
      agentId: "research",
      stepIds: ["step_1", "step_2"],
    });

    const result = h.service.sense(ownerCtx);
    assert.equal(result.created, 3);
    assert.equal(result.updated, 0);
    assert.equal(result.signals.length, 3);

    const agentSignal = result.signals.find((signal) => signal.metric_key === "agent_failure_rate");
    assert.ok(agentSignal);
    assert.equal(agentSignal.severity, "high");
    assert.equal(agentSignal.sample_size, 4);
    assert.equal(agentSignal.observed_value, 0.75);
    assert.equal(agentSignal.source_type, "agent_run");
    assert.equal(agentSignal.source_id, "run_1");
    assert.deepEqual(agentSignal.evidence.failed_run_ids, ["run_1", "run_2", "run_3"]);
    assert.equal(agentSignal.evidence.failed_count, 3);

    const toolSignal = result.signals.find((signal) => signal.metric_key === "tool_denial_rate");
    assert.ok(toolSignal);
    assert.equal(toolSignal.severity, "medium");
    assert.equal(toolSignal.sample_size, 4);
    assert.equal(toolSignal.observed_value, 0.5);
    assert.deepEqual(toolSignal.evidence.denied_invocation_ids, ["inv_1", "inv_2"]);

    const missionSignal = result.signals.find(
      (signal) => signal.metric_key === "mission_step_failure_count",
    );
    assert.ok(missionSignal);
    assert.equal(missionSignal.severity, "medium");
    assert.equal(missionSignal.observed_value, 2);
    assert.deepEqual(missionSignal.evidence.failed_step_ids, ["step_1", "step_2"]);

    const overview = h.service.overview(OWNER);
    assert.equal(overview.counts.open, 3);
    assert.equal(overview.counts.high, 1);
    assert.equal(overview.counts.medium, 2);
    assert.equal(overview.last_sense_at, NOW.toISOString());
    assert.equal(overview.sources.length, 3);

    const auditEvents = h.auditStorage.getEvents();
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0]?.event_type, "evolution.sense.completed");
    assert.equal(auditEvents[0]?.metadata?.signals_created, 3);
  });

  it("updates the same daily signal instead of duplicating it", () => {
    const h = harness();
    insertAgentRun(h.db, {
      runId: "run_1",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });
    insertAgentRun(h.db, {
      runId: "run_2",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });
    insertAgentRun(h.db, { runId: "run_3", status: "done" });

    const first = h.service.sense(ownerCtx);
    assert.equal(first.created, 1);
    assert.equal(first.updated, 0);

    insertAgentRun(h.db, {
      runId: "run_4",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });
    const second = h.service.sense(ownerCtx);
    assert.equal(second.created, 0);
    assert.equal(second.updated, 1);
    assert.equal(h.service.overview(OWNER).counts.total, 1);
    assert.equal(second.signals[0]?.sample_size, 4);
  });

  it("does not create a signal below the evidence threshold", () => {
    const h = harness();
    insertAgentRun(h.db, {
      runId: "run_1",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });
    insertAgentRun(h.db, { runId: "run_2", status: "done" });
    const result = h.service.sense(ownerCtx);
    assert.equal(result.created, 0);
    assert.equal(result.signals.length, 0);
  });

  it("isolates signals by owner and detects repeated model errors", () => {
    const h = harness();
    insertAgentRun(h.db, {
      runId: "run_a1",
      status: "blocked",
      error: { code: "MODEL_UNAVAILABLE", message: "no model" },
    });
    insertAgentRun(h.db, {
      runId: "run_a2",
      status: "blocked",
      error: { code: "MODEL_UNAVAILABLE", message: "no model" },
    });
    insertAgentRun(h.db, {
      runId: "run_b1",
      ownerId: "owner_other",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });
    insertAgentRun(h.db, {
      runId: "run_b2",
      ownerId: "owner_other",
      status: "blocked",
      error: { code: "RUN_FAILED", message: "blocked" },
    });

    const result = h.service.sense(ownerCtx);
    const modelSignal = result.signals.find((signal) => signal.source_type === "model");
    assert.ok(modelSignal);
    assert.equal(modelSignal.metric_key, "model_error_count");
    assert.equal(modelSignal.observed_value, 2);
    assert.equal(h.service.overview("owner_other").counts.total, 0);
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
