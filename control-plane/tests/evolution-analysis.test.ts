import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { ContextService } from "../context/index.ts";
import { applyStage3Migrations } from "../db/migrations.ts";
import {
  EvolutionAnalysisService,
  EvolutionSenseService,
  SqliteEvolutionStore,
} from "../evolution/index.ts";
import { SqliteMissionStore } from "../missions/index.ts";

const OWNER = "owner_analysis";
const NOW = new Date("2026-11-22T21:00:00.000Z");
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: {
    id: OWNER,
    type: "owner" as const,
    trusted_autonomy_level: "L4" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_analysis",
};

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-evolution-analysis-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "analysis.db");
  const db = new DatabaseSync(dbPath);
  applyStage3Migrations(db, NOW.toISOString());
  cleanups.push(() => db.close());

  const store = new SqliteEvolutionStore({ dbPath });
  cleanups.push(() => store.close());
  const missionStore = new SqliteMissionStore({ dbPath });
  cleanups.push(() => missionStore.close());
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock: () => NOW,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_analysis_${++n}`;
    })(),
  });
  const contextService = new ContextService({ store: missionStore, clock: () => NOW });
  const sense = new EvolutionSenseService({ store, auditLogger, clock: () => NOW });
  const analysis = new EvolutionAnalysisService({
    store,
    auditLogger,
    contextService,
    clock: () => NOW,
  });
  return { db, store, missionStore, auditStorage, sense, analysis };
}

function insertFailedRuns(db: DatabaseSync, count = 3): void {
  for (let i = 0; i < count; i += 1) {
    db.prepare(
      `INSERT INTO agent_runs (
        run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
        version, error_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      `run_fail_${i}`,
      OWNER,
      "research",
      "Analyze market evidence",
      "blocked",
      4,
      "{}",
      1,
      JSON.stringify({ code: "TOOL_UNAVAILABLE", message: "Evidence tool unavailable" }),
      "2026-11-22T18:00:00.000Z",
      "2026-11-22T18:00:00.000Z",
    );
  }
  db.prepare(
    `INSERT INTO agent_runs (
      run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
      version, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "run_ok_1",
    OWNER,
    "research",
    "Analyze market evidence",
    "done",
    4,
    "{}",
    1,
    "2026-11-22T18:05:00.000Z",
    "2026-11-22T18:05:00.000Z",
  );
}

describe("Evolution Phase 2 — deterministic analysis and proposals", () => {
  it("turns a measured signal into a cited finding and a gated Context lesson", () => {
    const h = harness();
    insertFailedRuns(h.db);
    const sensed = h.sense.sense(ownerCtx);
    assert.equal(sensed.signals.length, 1);
    const signal = sensed.signals[0]!;

    const result = h.analysis.analyze(ownerCtx);
    assert.equal(result.findings_created, 1);
    assert.equal(result.findings.length, 1);
    const finding = result.findings[0]!;
    assert.equal(finding.signal_id, signal.signal_id);
    assert.equal(finding.status, "open");
    assert.equal(finding.affected_capability, "agent:research");
    assert.ok(finding.confidence >= 0.8);
    assert.equal(finding.evidence.cited_signal_id, signal.signal_id);
    assert.deepEqual(finding.evidence.signal_evidence, signal.evidence);
    assert.match(finding.root_cause, /failed 3 of 4 runs/);

    const lessons = h.missionStore.listContextEntries({
      ownerId: OWNER,
      scopes: ["lesson"],
    });
    assert.equal(lessons.length, 1);
    assert.match(lessons[0]!.title, /Evolution finding/);
    assert.equal(lessons[0]!.source, `evolution:${finding.finding_id}`);
    assert.ok((lessons[0]!.confidence ?? 0) >= 0.8);

    const again = h.analysis.analyze(ownerCtx);
    assert.equal(again.findings_created, 0);
    assert.equal(again.findings_updated, 1);
    assert.equal(again.findings.length, 1);
    assert.equal(
      h.missionStore.listContextEntries({ ownerId: OWNER, scopes: ["lesson"] }).length,
      1,
    );
  });

  it("creates an experiment-ready proposal with benefit, risk, cost, and rollback plan", () => {
    const h = harness();
    insertFailedRuns(h.db);
    h.sense.sense(ownerCtx);
    const finding = h.analysis.analyze(ownerCtx).findings[0]!;

    const proposal = h.analysis.propose(ownerCtx, finding.finding_id);
    assert.equal(proposal.finding_id, finding.finding_id);
    assert.equal(proposal.status, "proposed");
    assert.equal(proposal.risk_level, "medium");
    assert.match(proposal.cost_basis ?? "", /zero paid API/i);
    assert.equal(proposal.expected_benefit.metric_key, "agent_failure_rate");
    assert.equal(proposal.expected_benefit.direction, "decrease");
    assert.equal(proposal.experiment_plan.target_metric, "pass_rate");
    assert.equal(proposal.experiment_plan.min_sample_size, 30);
    assert.equal(proposal.experiment_plan.min_confidence, 0.95);
    assert.equal(proposal.rollback_plan.strategy, "no_production_change");
    assert.equal(proposal.rollback_plan.production_artifact, null);
    assert.equal(proposal.evidence.length, 2);
    assert.equal(proposal.evidence[1]?.finding_id, finding.finding_id);

    const planned = h.analysis.getFinding(finding.finding_id, OWNER);
    assert.equal(planned?.status, "planned");
    assert.throws(
      () => h.analysis.propose(ownerCtx, finding.finding_id),
      (err: unknown) =>
        err instanceof Error &&
        "code" in err &&
        (err as { code: string }).code === "EVOLUTION_PROPOSAL_EXISTS",
    );
    const proposals = h.analysis.listProposals(OWNER);
    assert.equal(proposals.length, 1);

    const events = h.auditStorage.getEvents().map((event) => event.event_type);
    assert.ok(events.includes("evolution.analysis.completed"));
    assert.ok(events.includes("evolution.lesson.remembered"));
    assert.ok(events.includes("evolution.proposal.created"));
  });

  it("isolates findings and proposals by owner", () => {
    const h = harness();
    insertFailedRuns(h.db);
    h.sense.sense(ownerCtx);
    h.analysis.analyze(ownerCtx);
    const other = h.analysis.analyze({
      ...ownerCtx,
      owner_id: "owner_other",
      actor: { ...ownerCtx.actor, id: "owner_other" },
    });
    assert.equal(other.findings_created, 0);
    assert.equal(h.analysis.listFindings("owner_other").length, 0);
    assert.equal(h.analysis.listProposals("owner_other").length, 0);
  });

  it("rejects proposals for unknown findings", () => {
    const h = harness();
    assert.throws(
      () => h.analysis.propose(ownerCtx, "finding_missing"),
      (err: unknown) =>
        err instanceof Error &&
        "code" in err &&
        (err as { code: string }).code === "EVOLUTION_FINDING_NOT_FOUND",
    );
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
