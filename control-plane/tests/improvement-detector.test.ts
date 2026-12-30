import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  ImprovementDetectorService,
  ImprovementService,
  SqliteImprovementSignalReader,
  SqliteImprovementStore,
  type ImprovementFailureSignal,
} from "../improvement/index.ts";

const OWNER = "owner_detector";
const cleanups: Array<() => void> = [];

function harness(signals: ImprovementFailureSignal[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-detector-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteImprovementStore({ dbPath: path.join(dir, "detector.db") });
  cleanups.push(() => store.close());
  const clock = () => new Date("2026-11-22T18:00:00.000Z");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_detector_${++n}`;
    })(),
  });
  const improvement = new ImprovementService({ store, auditLogger, clock });
  const detector = new ImprovementDetectorService({
    improvement,
    reader: { listFailureSignals: () => signals },
    auditLogger,
    clock,
  });
  return { detector, improvement };
}

const ctx = {
  actor: {
    id: "agent_detector",
    type: "system" as const,
    trusted_autonomy_level: "L3" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_detector",
};

const failedMission: ImprovementFailureSignal = {
  signal_id: "mission:mission_1",
  kind: "failed_mission",
  title: "Publish launch page",
  detail: 'Mission "Publish launch page" failed with TOOL_TIMEOUT.',
  severity: "high",
  evidence: [{ mission_id: "mission_1", error_code: "TOOL_TIMEOUT" }],
  occurred_at: "2026-11-22T17:30:00.000Z",
};

const weakContent: ImprovementFailureSignal = {
  signal_id: "content:content_1",
  kind: "underperforming_content",
  title: "Launch announcement",
  detail: "Content has 3 failed publish attempts.",
  severity: "medium",
  evidence: [{ content_id: "content_1", failed_attempts: 3 }],
  occurred_at: "2026-11-22T17:00:00.000Z",
};

describe("Improvement failure detector", () => {
  it("creates measured proposals and deduplicates repeated signals", () => {
    const h = harness([failedMission, weakContent]);
    const first = h.detector.scan(ctx);
    assert.equal(first.scanned, 2);
    assert.equal(first.created, 2);
    assert.equal(first.deduplicated, 0);
    assert.equal(first.proposals.length, 2);
    const failedProposal = first.proposals.find((proposal) =>
      proposal.title.includes("Publish launch page"),
    );
    assert.ok(failedProposal);
    assert.equal(failedProposal.change_class, "workflow");
    assert.equal(failedProposal.source, "failure_detector");
    assert.equal(failedProposal.created_by, "agent_detector");
    assert.equal(failedProposal.evidence[0]?.signal_id, "mission:mission_1");
    assert.equal(failedProposal.evidence[0]?.truth_class, "measured");
    const contentProposal = first.proposals.find((proposal) =>
      proposal.title.includes("Launch announcement"),
    );
    assert.ok(contentProposal);
    assert.equal(contentProposal.change_class, "prompt");
    assert.equal(contentProposal.risk_level, "low");

    const second = h.detector.scan(ctx);
    assert.equal(second.scanned, 2);
    assert.equal(second.created, 0);
    assert.equal(second.deduplicated, 2);
    assert.equal(h.improvement.list(OWNER).length, 2);
  });

  it("rejects invalid scan windows instead of silently widening them", () => {
    const h = harness([failedMission]);
    assert.throws(() => h.detector.scan(ctx, { window_hours: 0 }), /window_hours/);
    assert.throws(() => h.detector.scan(ctx, { limit: 500 }), /limit/);
  });

  it("reads real failure signals from the control-plane database", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-signal-reader-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const dbPath = path.join(dir, "signals.db");
    const clock = () => new Date("2026-11-22T18:00:00.000Z");
    const reader = new SqliteImprovementSignalReader({ dbPath, clock });
    cleanups.push(() => reader.close());

    const db = new DatabaseSync(dbPath);
    cleanups.push(() => db.close());
    const now = "2026-11-22T17:00:00.000Z";
    db.prepare(
      `INSERT INTO missions (
        mission_id, owner_id, objective, instruction, mission_type, status, confidence,
        environment, autonomy_level, plan_json, clarification_questions_json, assumptions_json,
        required_capabilities_json, required_permissions_json, approval_checkpoints_json,
        acceptance_criteria_json, expected_outputs_json, context_snapshot_json, error_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "mission_1",
      OWNER,
      "Publish launch page",
      "Publish it.",
      "content",
      "failed",
      0.5,
      "local",
      "L3",
      "[]",
      "[]",
      "[]",
      "[]",
      "[]",
      "[]",
      "[]",
      "[]",
      "{}",
      JSON.stringify({ code: "TOOL_TIMEOUT", message: "Tool timed out." }),
      now,
      now,
    );
    db.prepare(
      `INSERT INTO approvals (
        id, task_id, action, requested_by, requested_at, status, reviewed_by, reviewed_at,
        reason, scope_json, environment
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "approval_1",
      "task_1",
      "publish_post",
      "agent_publisher",
      now,
      "rejected",
      OWNER,
      now,
      "Missing source evidence.",
      "{}",
      "local",
    );
    db.prepare(
      `INSERT INTO support_threads (
        thread_id, owner_id, channel, customer_ref, subject, status, intent, sla_due_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "thread_1",
      OWNER,
      "email",
      "customer_1",
      "Refund request",
      "open",
      "refund",
      "2026-11-22T16:00:00.000Z",
      now,
      now,
    );
    db.prepare(
      `INSERT INTO content_items (
        content_id, owner_id, title, body, content_class, status, idea_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run("content_1", OWNER, "Launch announcement", "Body.", "post", "failed", "hash_1", now, now);
    db.prepare(
      `INSERT INTO publish_attempts (attempt_id, content_id, channel_id, status, attempted_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run("attempt_1", "content_1", "channel_x", "failed", now);
    db.prepare(
      `INSERT INTO publish_attempts (attempt_id, content_id, channel_id, status, attempted_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run("attempt_2", "content_1", "channel_x", "failed", now);

    const signals = reader.listFailureSignals(OWNER, "2026-11-15T00:00:00.000Z", 50);
    const kinds = new Set(signals.map((signal) => signal.kind));
    assert.ok(kinds.has("failed_mission"));
    assert.ok(kinds.has("rejected_approval"));
    assert.ok(kinds.has("sla_breach"));
    assert.ok(kinds.has("underperforming_content"));
    const missionSignal = signals.find((signal) => signal.kind === "failed_mission");
    assert.equal(missionSignal?.evidence[0]?.error_code, "TOOL_TIMEOUT");
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
