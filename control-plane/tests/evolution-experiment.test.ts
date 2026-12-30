import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { applyStage3Migrations } from "../db/migrations.ts";
import {
  EvolutionAnalysisService,
  EvolutionExperimentError,
  EvolutionExperimentService,
  EvolutionSenseService,
  SqliteEvolutionStore,
} from "../evolution/index.ts";
import { LocalProcessExperimentAdapter } from "./support/local-process-experiment-adapter.ts";

const OWNER = "owner_experiment";
const NOW = new Date("2026-11-22T22:00:00.000Z");
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: {
    id: OWNER,
    type: "owner" as const,
    trusted_autonomy_level: "L4" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_experiment",
};

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-evolution-experiment-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "experiment.db");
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
      return () => `evt_experiment_${++n}`;
    })(),
  });
  const sense = new EvolutionSenseService({ store, auditLogger, clock: () => NOW });
  const analysis = new EvolutionAnalysisService({ store, auditLogger, clock: () => NOW });
  const experiments = new EvolutionExperimentService({
    store,
    adapter: new LocalProcessExperimentAdapter(),
    auditLogger,
    clock: () => NOW,
    artifactDir: path.join(dir, "artifacts"),
  });
  return {
    db,
    store,
    auditStorage,
    sense,
    analysis,
    experiments,
    artifactDir: path.join(dir, "artifacts"),
  };
}

function seedProposal(h: ReturnType<typeof harness>) {
  h.db
    .prepare(
      `INSERT INTO agent_runs (
        run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
        version, error_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      "run_exp_1",
      OWNER,
      "research",
      "Experiment seed",
      "blocked",
      4,
      "{}",
      1,
      JSON.stringify({ code: "TOOL_UNAVAILABLE", message: "Tool unavailable" }),
      "2026-11-22T18:00:00.000Z",
      "2026-11-22T18:00:00.000Z",
    );
  h.db
    .prepare(
      `INSERT INTO agent_runs (
        run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
        version, error_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      "run_exp_2",
      OWNER,
      "research",
      "Experiment seed",
      "blocked",
      4,
      "{}",
      1,
      JSON.stringify({ code: "TOOL_UNAVAILABLE", message: "Tool unavailable" }),
      "2026-11-22T18:01:00.000Z",
      "2026-11-22T18:01:00.000Z",
    );
  h.db
    .prepare(
      `INSERT INTO agent_runs (
        run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
        version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      "run_exp_3",
      OWNER,
      "research",
      "Experiment seed",
      "done",
      4,
      "{}",
      1,
      "2026-11-22T18:02:00.000Z",
      "2026-11-22T18:02:00.000Z",
    );
  h.sense.sense(ownerCtx);
  const finding = h.analysis.analyze(ownerCtx).findings[0]!;
  return h.analysis.propose(ownerCtx, finding.finding_id);
}

const CASE_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { expected } from './config.mjs';
import { value } from './solution.mjs';
test('candidate matches expected value', () => {
  assert.equal(value, expected);
});
`;

function createCases(
  h: ReturnType<typeof harness>,
  count: number,
  guardrails: Record<string, unknown> = {},
): void {
  for (let i = 0; i < count; i += 1) {
    h.experiments.createBenchmarkCase(ownerCtx, {
      name: `Sandbox case ${i + 1}`,
      task_type: "sandbox_js",
      input: {
        files: [
          {
            path: "config.mjs",
            content: `export const expected = ${i + 1};\nexport const baselineMode = ${i % 2 === 0};\n`,
          },
          { path: "case.test.mjs", content: CASE_TEST },
        ],
        test_command: "node --test",
      },
      acceptance_criteria: ["node --test exits 0"],
      scoring_rubric: { metric: "pass_rate" },
      guardrails,
      source: "phase_3_test",
    });
  }
}

const PARTIAL_BASELINE = {
  files: [
    {
      path: "solution.mjs",
      content:
        "import { expected, baselineMode } from './config.mjs';\nexport const value = baselineMode ? expected : -1;\n",
    },
  ],
  test_command: "node --test" as const,
};

const CORRECT_CANDIDATE = {
  files: [
    {
      path: "solution.mjs",
      content: "import { expected } from './config.mjs';\nexport const value = expected;\n",
    },
  ],
  test_command: "node --test" as const,
};

const WRONG_CANDIDATE = {
  files: [{ path: "solution.mjs", content: "export const value = -1;\n" }],
  test_command: "node --test" as const,
};

describe("Evolution Phase 3 — isolated benchmark experiments", () => {
  it("runs 30 real baseline and candidate benchmarks, passes a real improvement, and records an artifact", async () => {
    const h = harness();
    const proposal = seedProposal(h);
    createCases(h, 30);

    const run = await h.experiments.run(ownerCtx, proposal.proposal_id, {
      task_type: "sandbox_js",
      baseline: PARTIAL_BASELINE,
      candidate: CORRECT_CANDIDATE,
      min_sample_size: 30,
      min_confidence: 0.95,
      timeout_ms: 20_000,
    });

    assert.equal(run.experiment.result, "passed");
    assert.equal(run.experiment.sample_size, 30);
    assert.equal(run.results.length, 30);
    assert.equal(run.proposal.status, "evaluated");
    const metrics = run.experiment.metrics as Record<string, number>;
    assert.equal(metrics.baseline_pass_rate, 0.5);
    assert.equal(metrics.candidate_pass_rate, 1);
    assert.equal(metrics.wins, 15);
    assert.equal(metrics.losses, 0);
    assert.equal(metrics.ties, 15);
    assert.ok((run.experiment.confidence ?? 0) >= 0.95);
    assert.ok(run.experiment.artifact_hash);
    assert.ok(run.experiment.artifact_path);
    const artifactPath = path.join(h.artifactDir, path.basename(run.experiment.artifact_path!));
    assert.ok(fs.existsSync(artifactPath));
    const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8")) as Record<string, unknown>;
    assert.equal(artifact.result, "passed");
    assert.equal((artifact.results as unknown[]).length, 30);
    assert.equal(run.results.filter((result) => result.baseline_score === 0).length, 15);
    assert.ok(run.results.every((result) => result.candidate_score === 1));

    const events = h.auditStorage.getEvents().map((event) => event.event_type);
    assert.ok(events.includes("evolution.benchmark.created"));
    assert.ok(events.includes("evolution.experiment.started"));
    assert.ok(events.includes("evolution.experiment.completed"));
  });

  it("rejects a candidate that performs worse than the baseline", async () => {
    const h = harness();
    const proposal = seedProposal(h);
    createCases(h, 30);

    const run = await h.experiments.run(ownerCtx, proposal.proposal_id, {
      task_type: "sandbox_js",
      baseline: CORRECT_CANDIDATE,
      candidate: WRONG_CANDIDATE,
      min_sample_size: 30,
      min_confidence: 0.95,
      timeout_ms: 20_000,
    });

    assert.equal(run.experiment.result, "failed");
    assert.equal(run.proposal.status, "rejected");
    const metrics = run.experiment.metrics as Record<string, number>;
    assert.equal(metrics.baseline_pass_rate, 1);
    assert.equal(metrics.candidate_pass_rate, 0);
    assert.equal(metrics.losses, 30);
    assert.ok((run.experiment.guardrails as { regression: boolean }).regression);
    assert.equal(h.store.getFinding(proposal.finding_id!, OWNER)?.status, "open");
  });

  it("rejects a candidate that trips a guardrail even when it passes the tests", async () => {
    const h = harness();
    const proposal = seedProposal(h);
    createCases(h, 30, { max_duration_ms: 1 });

    const run = await h.experiments.run(ownerCtx, proposal.proposal_id, {
      task_type: "sandbox_js",
      baseline: CORRECT_CANDIDATE,
      candidate: CORRECT_CANDIDATE,
      min_sample_size: 30,
      min_confidence: 0.95,
      timeout_ms: 20_000,
    });

    assert.equal(run.experiment.result, "failed");
    assert.equal(run.proposal.status, "rejected");
    const guardrails = run.experiment.guardrails as { regression: boolean; reasons: string[] };
    assert.equal(guardrails.regression, true);
    assert.ok(guardrails.reasons.some((reason) => reason.startsWith("duration_exceeded:")));
  });

  it("rejects an experiment when a case requires a passing baseline", async () => {
    const h = harness();
    const proposal = seedProposal(h);
    createCases(h, 30, { require_baseline_pass: true });

    const run = await h.experiments.run(ownerCtx, proposal.proposal_id, {
      task_type: "sandbox_js",
      baseline: PARTIAL_BASELINE,
      candidate: CORRECT_CANDIDATE,
      min_sample_size: 30,
      min_confidence: 0.95,
      timeout_ms: 20_000,
    });

    assert.equal(run.experiment.result, "rejected");
    assert.equal(run.proposal.status, "rejected");
    assert.match(run.experiment.detail, /require a passing baseline/);
  });

  it("requires at least 30 benchmark cases", async () => {
    const h = harness();
    const proposal = seedProposal(h);
    createCases(h, 10);

    await assert.rejects(
      () =>
        h.experiments.run(ownerCtx, proposal.proposal_id, {
          task_type: "sandbox_js",
          baseline: WRONG_CANDIDATE,
          candidate: CORRECT_CANDIDATE,
          min_sample_size: 30,
          min_confidence: 0.95,
          timeout_ms: 20_000,
        }),
      (err: unknown) =>
        err instanceof EvolutionExperimentError && err.code === "INSUFFICIENT_SAMPLE",
    );
    assert.equal(h.store.listExperiments(OWNER).length, 0);
  });

  it("does not rerun a rejected or evaluated proposal", async () => {
    const h = harness();
    const proposal = seedProposal(h);
    createCases(h, 30);
    const run = await h.experiments.run(ownerCtx, proposal.proposal_id, {
      task_type: "sandbox_js",
      baseline: CORRECT_CANDIDATE,
      candidate: WRONG_CANDIDATE,
      min_sample_size: 30,
      min_confidence: 0.95,
      timeout_ms: 20_000,
    });
    assert.equal(run.proposal.status, "rejected");

    await assert.rejects(
      () =>
        h.experiments.run(ownerCtx, proposal.proposal_id, {
          task_type: "sandbox_js",
          baseline: CORRECT_CANDIDATE,
          candidate: CORRECT_CANDIDATE,
          min_sample_size: 30,
          min_confidence: 0.95,
          timeout_ms: 20_000,
        }),
      (err: unknown) =>
        err instanceof EvolutionExperimentError && err.code === "PROPOSAL_NOT_EXPERIMENTABLE",
    );
  });

  it("rejects benchmark files that escape the sandbox workspace", () => {
    const h = harness();
    assert.throws(
      () =>
        h.experiments.createBenchmarkCase(ownerCtx, {
          name: "Unsafe case",
          task_type: "sandbox_js",
          input: {
            files: [{ path: "../escape.mjs", content: "export const value = 1;" }],
            test_command: "node --test",
          },
        }),
      (err: unknown) =>
        err instanceof EvolutionExperimentError && err.code === "BENCHMARK_PATH_TRAVERSAL",
    );
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
