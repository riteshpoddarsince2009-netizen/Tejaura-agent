import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { applyStage3Migrations } from "../db/migrations.ts";
import {
  EvolutionCapabilityError,
  EvolutionCapabilityService,
  SqliteEvolutionStore,
} from "../evolution/index.ts";

const OWNER = "owner_capability";
const NOW = new Date("2026-11-23T10:00:00.000Z");
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: {
    id: OWNER,
    type: "owner" as const,
    trusted_autonomy_level: "L4" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_capability",
};

const agentCtx = {
  actor: {
    id: "agent_research",
    type: "agent" as const,
    trusted_autonomy_level: "L3" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_capability_agent",
};

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-evolution-capability-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "capability.db");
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
      return () => `evt_capability_${++n}`;
    })(),
  });
  const capabilities = new EvolutionCapabilityService({
    store,
    auditLogger,
    clock: () => NOW,
  });
  return { db, store, auditStorage, capabilities };
}

describe("Evolution Phase 6 — capability, model, and agent evolution", () => {
  after(() => {
    for (const cleanup of cleanups.reverse()) cleanup();
  });

  it("registers a capability, benchmarks a version, and promotes it with measured health", () => {
    const h = harness();
    const registered = h.capabilities.registerCapability(ownerCtx, {
      key: "release_notes",
      name: "Release notes",
      category: "workflow",
      permissions: ["project:read", "project:read"],
      cost_basis: "local",
      definition: { prompt: "Draft release notes from merged changes." },
    });
    assert.equal(registered.capability.status, "proposed");
    assert.equal(registered.capability.health, "unknown");
    assert.deepEqual(registered.capability.permissions, ["project:read"]);
    assert.equal(registered.versions.length, 1);
    assert.equal(registered.versions[0].status, "draft");

    const second = h.capabilities.addCapabilityVersion(
      ownerCtx,
      registered.capability.capability_id,
      {
        definition: { prompt: "Draft release notes with evidence links." },
        benchmark_score: 0.9,
        benchmark_sample_size: 5,
        benchmark_measured_at: "2026-11-23T09:00:00.000Z",
      },
    );
    const versionTwo = second.versions.find((version) => version.version === 2);
    assert.ok(versionTwo);
    assert.equal(versionTwo.status, "benchmarked");
    assert.equal(versionTwo.benchmark_score, 0.9);
    assert.equal(versionTwo.benchmark_sample_size, 5);

    const promoted = h.capabilities.promoteCapabilityVersion(
      ownerCtx,
      registered.capability.capability_id,
      versionTwo.version_id,
    );
    assert.equal(promoted.version.status, "active");
    assert.equal(promoted.version.approved_by, OWNER);
    assert.equal(promoted.capability.status, "active");
    assert.equal(promoted.capability.version, 2);
    assert.equal(promoted.capability.health, "healthy");
    assert.equal(promoted.capability.reliability, 0.9);
    assert.equal(promoted.capability.last_verified_at, "2026-11-23T09:00:00.000Z");
    assert.deepEqual(promoted.retired_version_ids, []);

    const third = h.capabilities.addCapabilityVersion(
      ownerCtx,
      registered.capability.capability_id,
      {
        definition: { prompt: "Draft release notes with evidence links and owners." },
        benchmark_score: 0.85,
        benchmark_sample_size: 4,
      },
    );
    const versionThree = third.versions.find((version) => version.version === 3);
    assert.ok(versionThree);
    const promotedAgain = h.capabilities.promoteCapabilityVersion(
      ownerCtx,
      registered.capability.capability_id,
      versionThree.version_id,
    );
    assert.equal(promotedAgain.capability.version, 3);
    assert.deepEqual(promotedAgain.retired_version_ids, [versionTwo.version_id]);
    const detail = h.capabilities.getCapabilityDetail(registered.capability.capability_id, OWNER);
    assert.ok(detail);
    assert.equal(detail.versions.find((version) => version.version === 2)?.status, "retired");
    assert.equal(detail.versions.find((version) => version.version === 3)?.status, "active");
  });

  it("denies agents and rejects capability versions below the benchmark gate", () => {
    const h = harness();
    assert.throws(
      () =>
        h.capabilities.registerCapability(agentCtx, {
          key: "agent_capability",
          name: "Agent capability",
          category: "tool",
        }),
      (err: unknown) =>
        err instanceof EvolutionCapabilityError && err.code === "OWNER_EXCLUSIVE_ACTION_DENIED",
    );

    const registered = h.capabilities.registerCapability(ownerCtx, {
      key: "safe_capability",
      name: "Safe capability",
      category: "tool",
      definition: { tool: "read_project" },
    });
    const belowGate = h.capabilities.addCapabilityVersion(
      ownerCtx,
      registered.capability.capability_id,
      {
        definition: { tool: "read_project", limit: 100 },
        benchmark_score: 0.7,
        benchmark_sample_size: 5,
      },
    );
    const version = belowGate.versions.find((candidate) => candidate.version === 2);
    assert.ok(version);
    assert.throws(
      () =>
        h.capabilities.promoteCapabilityVersion(
          ownerCtx,
          registered.capability.capability_id,
          version.version_id,
        ),
      (err: unknown) =>
        err instanceof EvolutionCapabilityError && err.code === "CAPABILITY_BENCHMARK_GATE_FAILED",
    );
  });

  it("records measured model performance by task type and exposes routing signal after three samples", () => {
    const h = harness();
    const first = h.capabilities.recordModelPerformance(ownerCtx, {
      model_id: "local-coder-7b",
      task_type: "code_generation",
      sample_size: 2,
      success_count: 1,
      failure_count: 1,
      quality_score: 0.9,
      avg_latency_ms: 120,
    });
    assert.equal(first.sample_size, 2);
    assert.equal(first.success_rate, 0.5);
    assert.equal(
      h.capabilities.getRoutingPerformance(OWNER, "local-coder-7b", "code_generation"),
      null,
    );

    const updated = h.capabilities.recordModelPerformance(ownerCtx, {
      model_id: "local-coder-7b",
      task_type: "code_generation",
      sample_size: 4,
      success_count: 4,
      failure_count: 0,
      quality_score: 0.75,
      avg_latency_ms: 90,
      measured_at: "2026-11-23T09:30:00.000Z",
    });
    assert.equal(updated.performance_id, first.performance_id);
    assert.equal(updated.success_rate, 1);
    assert.equal(updated.last_evaluated_at, "2026-11-23T09:30:00.000Z");
    const routing = h.capabilities.getRoutingPerformance(
      OWNER,
      "local-coder-7b",
      "code_generation",
    );
    assert.ok(routing);
    assert.equal(routing.score, 0.75);
    assert.equal(routing.sample_size, 4);
    assert.equal(
      h.capabilities.listModelPerformance(OWNER, { taskType: "code_generation" }).length,
      1,
    );
    assert.equal(h.capabilities.listModelPerformance(OWNER, { taskType: "chat" }).length, 0);

    assert.throws(
      () =>
        h.capabilities.recordModelPerformance(ownerCtx, {
          model_id: "local-coder-7b",
          task_type: "code_generation",
          sample_size: 5,
          success_count: 2,
          failure_count: 2,
        }),
      (err: unknown) =>
        err instanceof EvolutionCapabilityError && err.code === "INVALID_PERFORMANCE_COUNTS",
    );
    assert.throws(
      () =>
        h.capabilities.recordModelPerformance(agentCtx, {
          model_id: "local-coder-7b",
          task_type: "code_generation",
          sample_size: 3,
          success_count: 3,
          failure_count: 0,
        }),
      (err: unknown) =>
        err instanceof EvolutionCapabilityError && err.code === "OWNER_EXCLUSIVE_ACTION_DENIED",
    );
  });

  it("gates agent version promotion on benchmark evidence and retires the prior active version", () => {
    const h = harness();
    const first = h.capabilities.registerAgentVersion(ownerCtx, {
      agent_id: "agent_research",
      definition: { system_prompt: "Research carefully." },
    });
    assert.equal(first.version, 1);
    assert.equal(first.status, "draft");
    const benchmarkedFirst = h.capabilities.benchmarkAgentVersion(
      ownerCtx,
      first.agent_version_id,
      {
        benchmark_score: 0.9,
        sample_size: 4,
        measured_at: "2026-11-23T09:00:00.000Z",
      },
    );
    assert.equal(benchmarkedFirst.status, "benchmarked");
    assert.equal(benchmarkedFirst.benchmark_sample_size, 4);
    const promotedFirst = h.capabilities.promoteAgentVersion(ownerCtx, first.agent_version_id);
    assert.equal(promotedFirst.agent_version.status, "active");
    assert.equal(promotedFirst.agent_version.approved_by, OWNER);
    assert.deepEqual(promotedFirst.retired_version_ids, []);

    const second = h.capabilities.registerAgentVersion(ownerCtx, {
      agent_id: "agent_research",
      definition: { system_prompt: "Research carefully and cite evidence." },
    });
    assert.equal(second.version, 2);
    h.capabilities.benchmarkAgentVersion(ownerCtx, second.agent_version_id, {
      benchmark_score: 0.7,
      sample_size: 4,
    });
    assert.throws(
      () => h.capabilities.promoteAgentVersion(ownerCtx, second.agent_version_id),
      (err: unknown) =>
        err instanceof EvolutionCapabilityError && err.code === "AGENT_BENCHMARK_GATE_FAILED",
    );

    h.capabilities.benchmarkAgentVersion(ownerCtx, second.agent_version_id, {
      benchmark_score: 0.85,
      sample_size: 5,
    });
    const promotedSecond = h.capabilities.promoteAgentVersion(ownerCtx, second.agent_version_id);
    assert.equal(promotedSecond.agent_version.status, "active");
    assert.deepEqual(promotedSecond.retired_version_ids, [first.agent_version_id]);
    assert.equal(h.capabilities.getAgentVersion(first.agent_version_id, OWNER)?.status, "retired");
  });
});
