import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  BenchmarkRun,
  BenchmarkRunStatus,
  BenchmarkScenarioResult,
} from "./benchmark-types.ts";

interface RawRunRow {
  run_id: string;
  suite_id: string;
  suite_version: string;
  harness_version: string;
  scenario_hash: string;
  config_hash: string;
  git_commit: string | null;
  package_version: string;
  node_version: string;
  platform: string;
  started_at: string;
  finished_at: string | null;
  status: BenchmarkRunStatus;
  config_json: string;
  environment_json: string;
  metrics_json: string;
  evidence_path: string | null;
  error: string | null;
  created_at: string;
}

interface RawScenarioResultRow {
  result_id: string;
  run_id: string;
  scenario_id: BenchmarkScenarioResult["scenario_id"];
  scenario_version: string;
  repeat_index: number;
  expected_outcome: string;
  actual_outcome: string;
  passed: number;
  mission_id: string | null;
  mission_status: string | null;
  completion_rate: number | null;
  correctness_score: number | null;
  latency_ms: number;
  resource_json: string;
  policy_json: string;
  evidence_json: string;
  error: string | null;
  started_at: string;
  finished_at: string;
  created_at: string;
}

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function safePath(dbPath: string): string {
  if (dbPath === ":memory:") return dbPath;
  const resolved = path.resolve(dbPath);
  const segments = path
    .dirname(resolved)
    .split(path.sep)
    .map((segment) => segment.toLowerCase())
    .filter(Boolean);
  if (
    segments.some((segment) =>
      ["public", "dist", "build", "src", "static", "www"].includes(segment),
    )
  ) {
    throw new Error("Refusing to place the benchmark database in a web-served directory.");
  }
  return resolved;
}

function hydrateRun(row: RawRunRow): BenchmarkRun {
  return {
    run_id: row.run_id,
    suite_id: row.suite_id,
    suite_version: row.suite_version,
    harness_version: row.harness_version,
    scenario_hash: row.scenario_hash,
    config_hash: row.config_hash,
    git_commit: row.git_commit,
    package_version: row.package_version,
    node_version: row.node_version,
    platform: row.platform,
    started_at: row.started_at,
    finished_at: row.finished_at,
    status: row.status,
    config: parseJson(row.config_json, {}),
    environment: parseJson(row.environment_json, {}),
    metrics: parseJson(row.metrics_json, {}),
    evidence_path: row.evidence_path,
    error: row.error,
    created_at: row.created_at,
  };
}

function hydrateScenarioResult(row: RawScenarioResultRow): BenchmarkScenarioResult {
  return {
    result_id: row.result_id,
    run_id: row.run_id,
    scenario_id: row.scenario_id,
    scenario_version: row.scenario_version,
    repeat_index: Number(row.repeat_index),
    expected_outcome: row.expected_outcome,
    actual_outcome: row.actual_outcome,
    passed: row.passed === 1,
    mission_id: row.mission_id,
    mission_status: row.mission_status,
    completion_rate: row.completion_rate === null ? null : Number(row.completion_rate),
    correctness_score: row.correctness_score === null ? null : Number(row.correctness_score),
    latency_ms: Number(row.latency_ms),
    resource: parseJson(row.resource_json, {} as BenchmarkScenarioResult["resource"]),
    policy: parseJson(row.policy_json, {} as BenchmarkScenarioResult["policy"]),
    evidence: parseJson(row.evidence_json, {} as BenchmarkScenarioResult["evidence"]),
    checks:
      parseJson<BenchmarkScenarioResult["evidence"]>(
        row.evidence_json,
        {} as BenchmarkScenarioResult["evidence"],
      ).checks ?? [],
    error: row.error,
    started_at: row.started_at,
    finished_at: row.finished_at,
    created_at: row.created_at,
  };
}

export class SqliteBenchmarkStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    const dbPath = safePath(options.dbPath);
    if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createRun(run: BenchmarkRun): BenchmarkRun {
    this.db
      .prepare(
        `INSERT INTO benchmark_runs (
          run_id, suite_id, suite_version, harness_version, scenario_hash, config_hash,
          git_commit, package_version, node_version, platform, started_at, finished_at,
          status, config_json, environment_json, metrics_json, evidence_path, error, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.run_id,
        run.suite_id,
        run.suite_version,
        run.harness_version,
        run.scenario_hash,
        run.config_hash,
        run.git_commit,
        run.package_version,
        run.node_version,
        run.platform,
        run.started_at,
        run.finished_at,
        run.status,
        JSON.stringify(run.config),
        JSON.stringify(run.environment),
        JSON.stringify(run.metrics),
        run.evidence_path,
        run.error,
        run.created_at,
      );
    return this.getRun(run.run_id)!;
  }

  finishRun(
    runId: string,
    input: {
      status: Exclude<BenchmarkRunStatus, "running">;
      finished_at: string;
      metrics: Record<string, unknown>;
      evidence_path?: string | null;
      error?: string | null;
    },
  ): BenchmarkRun | null {
    this.db
      .prepare(
        `UPDATE benchmark_runs
         SET status = ?, finished_at = ?, metrics_json = ?, evidence_path = ?, error = ?
         WHERE run_id = ?`,
      )
      .run(
        input.status,
        input.finished_at,
        JSON.stringify(input.metrics),
        input.evidence_path ?? null,
        input.error ?? null,
        runId,
      );
    return this.getRun(runId);
  }

  getRun(runId: string): BenchmarkRun | null {
    const row = this.db.prepare("SELECT * FROM benchmark_runs WHERE run_id = ?").get(runId) as
      RawRunRow | undefined;
    return row ? hydrateRun(row) : null;
  }

  getLatestRun(suiteId?: string): BenchmarkRun | null {
    const row = suiteId
      ? (this.db
          .prepare(
            "SELECT * FROM benchmark_runs WHERE suite_id = ? ORDER BY started_at DESC LIMIT 1",
          )
          .get(suiteId) as RawRunRow | undefined)
      : (this.db.prepare("SELECT * FROM benchmark_runs ORDER BY started_at DESC LIMIT 1").get() as
          RawRunRow | undefined);
    return row ? hydrateRun(row) : null;
  }

  listRuns(suiteId?: string, limit = 50): BenchmarkRun[] {
    const rows = suiteId
      ? (this.db
          .prepare(
            "SELECT * FROM benchmark_runs WHERE suite_id = ? ORDER BY started_at DESC LIMIT ?",
          )
          .all(suiteId, Math.min(Math.max(limit, 1), 500)) as unknown as RawRunRow[])
      : (this.db
          .prepare("SELECT * FROM benchmark_runs ORDER BY started_at DESC LIMIT ?")
          .all(Math.min(Math.max(limit, 1), 500)) as unknown as RawRunRow[]);
    return rows.map(hydrateRun);
  }

  insertScenarioResult(result: BenchmarkScenarioResult): BenchmarkScenarioResult {
    this.db
      .prepare(
        `INSERT INTO benchmark_scenario_results (
          result_id, run_id, scenario_id, scenario_version, repeat_index,
          expected_outcome, actual_outcome, passed, mission_id, mission_status,
          completion_rate, correctness_score, latency_ms, resource_json, policy_json,
          evidence_json, error, started_at, finished_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        result.result_id,
        result.run_id,
        result.scenario_id,
        result.scenario_version,
        result.repeat_index,
        result.expected_outcome,
        result.actual_outcome,
        result.passed ? 1 : 0,
        result.mission_id,
        result.mission_status,
        result.completion_rate,
        result.correctness_score,
        result.latency_ms,
        JSON.stringify(result.resource),
        JSON.stringify(result.policy),
        JSON.stringify({ ...result.evidence, checks: result.checks }),
        result.error,
        result.started_at,
        result.finished_at,
        result.created_at,
      );
    return this.getScenarioResult(result.result_id)!;
  }

  getScenarioResult(resultId: string): BenchmarkScenarioResult | null {
    const row = this.db
      .prepare("SELECT * FROM benchmark_scenario_results WHERE result_id = ?")
      .get(resultId) as RawScenarioResultRow | undefined;
    return row ? hydrateScenarioResult(row) : null;
  }

  listScenarioResults(runId: string): BenchmarkScenarioResult[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM benchmark_scenario_results
         WHERE run_id = ?
         ORDER BY scenario_id ASC, repeat_index ASC`,
      )
      .all(runId) as unknown as RawScenarioResultRow[];
    return rows.map(hydrateScenarioResult);
  }
}
