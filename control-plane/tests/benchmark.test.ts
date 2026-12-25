import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { SqliteBenchmarkStore } from '../benchmark/sqlite-benchmark-store.ts';
import { runMission0Benchmark } from '../benchmark/mission0-benchmark-runner.ts';
import type {
  BenchmarkRun,
  BenchmarkScenarioResult,
} from '../benchmark/benchmark-types.ts';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-phase23-benchmark-'));
  dirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function sampleRun(runId: string): BenchmarkRun {
  const now = new Date('2026-12-21T00:00:00.000Z').toISOString();
  return {
    run_id: runId,
    suite_id: 'mission0-baseline',
    suite_version: '1.0.0',
    harness_version: '1.0.0',
    scenario_hash: 'scenario-hash',
    config_hash: 'config-hash',
    git_commit: 'test-commit',
    package_version: '0.0.0',
    node_version: process.version,
    platform: 'test',
    started_at: now,
    finished_at: null,
    status: 'running',
    config: { repeats: 1 },
    environment: { test: true },
    metrics: {},
    evidence_path: null,
    error: null,
    created_at: now,
  };
}

function sampleScenarioResult(runId: string): BenchmarkScenarioResult {
  const now = new Date('2026-12-21T00:00:00.000Z').toISOString();
  return {
    result_id: 'benchres_test',
    run_id: runId,
    scenario_id: 'mission0_success',
    scenario_version: '1.0.0',
    repeat_index: 0,
    expected_outcome: 'completed',
    actual_outcome: 'completed',
    passed: true,
    mission_id: 'mission_test',
    mission_status: 'completed',
    completion_rate: 1,
    correctness_score: 1,
    latency_ms: 12.5,
    resource: {
      wall_ms: 12,
      cpu_user_ms: 1,
      cpu_system_ms: 1,
      rss_bytes: 1024,
      heap_used_bytes: 512,
      external_bytes: 0,
      output_bytes: 64,
      db_bytes: 128,
    },
    policy: {
      compliant: true,
      checks: [],
      model_calls: 3,
      external_transmission: false,
      data_classes: ['C'],
      pending_approvals: 0,
      bounded_output: true,
    },
    evidence: {
      scenario_id: 'mission0_success',
      scenario_version: '1.0.0',
      instruction: 'test',
      project_id: 'proj_test',
      workspace: '/tmp/test',
      mission_id: 'mission_test',
      mission_status: 'completed',
      mission_error: null,
      environment: 'local',
      event_count: 4,
      step_statuses: { research: 'succeeded' },
      step_errors: { research: null },
      qa_verdict: 'pass',
      deliverable: {
        path: '/tmp/test/project-plan.json',
        exists: true,
        bytes: 64,
        sha256: 'abc',
        parsed: true,
        read_back_verified: true,
      },
      model_calls: [],
      recovery: null,
      checks: [],
      notes: [],
    },
    checks: [],
    error: null,
    started_at: now,
    finished_at: now,
    created_at: now,
  };
}

describe('Phase 23.1 — Mission 0 benchmark harness', () => {
  it('persists benchmark runs and scenario evidence across SQLite reopen', () => {
    const dir = tempDir();
    const dbPath = path.join(dir, 'benchmark.db');
    const store = new SqliteBenchmarkStore({ dbPath });
    try {
      store.createRun(sampleRun('bench_test'));
      store.insertScenarioResult(sampleScenarioResult('bench_test'));
      store.finishRun('bench_test', {
        status: 'completed',
        finished_at: new Date('2026-12-21T00:00:01.000Z').toISOString(),
        metrics: { all_passed: true },
        evidence_path: path.join(dir, 'run.json'),
      });
    } finally {
      store.close();
    }

    const reopened = new SqliteBenchmarkStore({ dbPath });
    try {
      const run = reopened.getRun('bench_test');
      assert.ok(run);
      assert.equal(run?.status, 'completed');
      assert.equal(run?.suite_version, '1.0.0');
      assert.equal(run?.config_hash, 'config-hash');
      const results = reopened.listScenarioResults('bench_test');
      assert.equal(results.length, 1);
      assert.equal(results[0]?.scenario_id, 'mission0_success');
      assert.equal(results[0]?.passed, true);
      assert.equal(results[0]?.policy.compliant, true);
      assert.equal(results[0]?.evidence.deliverable.parsed, true);
    } finally {
      reopened.close();
    }
  });

  it('runs success, failure, interruption and recovery scenarios repeatedly on existing TEJAURA services', async () => {
    const dir = tempDir();
    const artifactsDir = path.join(dir, 'artifacts');
    const benchmarkDbPath = path.join(artifactsDir, 'benchmark.db');
    const result = await runMission0Benchmark({
      artifactsDir,
      benchmarkDbPath,
      repeats: 2,
      maxTicks: 40,
    });

    assert.equal(result.results.length, 8);
    assert.equal(result.run.status, 'completed');
    assert.equal(result.run.metrics.all_passed, true);
    assert.equal(
      (result.run.metrics.policy_compliance as { compliance_rate: number }).compliance_rate,
      1,
    );
    assert.ok(fs.existsSync(result.evidencePath));

    const byScenario = new Map<string, BenchmarkScenarioResult[]>();
    for (const scenario of result.results) {
      assert.equal(scenario.passed, true, `${scenario.scenario_id} failed: ${scenario.error}`);
      assert.equal(scenario.policy.compliant, true);
      assert.ok(scenario.checks.length > 0);
      assert.ok(scenario.checks.every((check) => check.passed));
      assert.ok(scenario.started_at);
      assert.ok(scenario.finished_at);
      const list = byScenario.get(scenario.scenario_id) ?? [];
      list.push(scenario);
      byScenario.set(scenario.scenario_id, list);
    }

    assert.equal(byScenario.size, 4);
    for (const [scenarioId, runs] of byScenario) {
      assert.equal(runs.length, 2, `${scenarioId} should have two repeats`);
      assert.equal(runs[0]?.actual_outcome, runs[1]?.actual_outcome);
      assert.equal(runs[0]?.passed, runs[1]?.passed);
    }

    assert.equal(
      result.results.find((scenario) => scenario.scenario_id === 'mission0_success')
        ?.mission_status,
      'completed',
    );
    assert.equal(
      result.results.find((scenario) => scenario.scenario_id === 'mission0_failure')
        ?.mission_status,
      'failed',
    );
    assert.equal(
      result.results.find((scenario) => scenario.scenario_id === 'mission0_interruption')
        ?.mission_status,
      'completed',
    );
    assert.equal(
      result.results.find((scenario) => scenario.scenario_id === 'mission0_recovery')
        ?.mission_status,
      'completed',
    );
    assert.match(
      String(
        result.results.find((scenario) => scenario.scenario_id === 'mission0_failure')
          ?.actual_outcome,
      ),
      /^failed:OUTPUT_PATH_NOT_ALLOWED$/,
    );
    assert.match(
      String(
        result.results.find((scenario) => scenario.scenario_id === 'mission0_interruption')
          ?.actual_outcome,
      ),
      /^running->completed$/,
    );

    const evidence = JSON.parse(fs.readFileSync(result.evidencePath, 'utf8')) as {
      run: { run_id: string; metrics: { all_passed: boolean } };
      results: BenchmarkScenarioResult[];
    };
    assert.equal(evidence.run.run_id, result.run.run_id);
    assert.equal(evidence.run.metrics.all_passed, true);
    assert.equal(evidence.results.length, 8);

    const reopened = new SqliteBenchmarkStore({ dbPath: benchmarkDbPath });
    try {
      const storedRun = reopened.getRun(result.run.run_id);
      const storedResults = reopened.listScenarioResults(result.run.run_id);
      assert.ok(storedRun);
      assert.equal(storedRun?.status, 'completed');
      assert.equal(storedResults.length, 8);
      assert.ok(storedResults.every((scenario) => scenario.passed));
    } finally {
      reopened.close();
    }
  });
});
