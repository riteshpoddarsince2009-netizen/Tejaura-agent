import path from "node:path";

import { SqliteBenchmarkStore } from "../control-plane/benchmark/sqlite-benchmark-store.ts";
import { runMission0Benchmark } from "../control-plane/benchmark/mission0-benchmark-runner.ts";

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function main(): Promise<void> {
  const artifactsDir = path.resolve(process.env.TEJAURA_BENCH_ARTIFACTS ?? "artifacts/benchmarks");
  const benchmarkDbPath = path.resolve(
    process.env.TEJAURA_BENCH_DB ?? path.join(artifactsDir, "benchmark.db"),
  );
  const result = await runMission0Benchmark({
    artifactsDir,
    benchmarkDbPath,
    repeats: positiveInt(process.env.TEJAURA_BENCH_REPEATS, 1),
    maxTicks: positiveInt(process.env.TEJAURA_BENCH_MAX_TICKS, 40),
  });

  const verificationStore = new SqliteBenchmarkStore({ dbPath: benchmarkDbPath });
  let storedRun = null;
  let storedResults = [];
  try {
    storedRun = verificationStore.getRun(result.run.run_id);
    storedResults = verificationStore.listScenarioResults(result.run.run_id);
  } finally {
    verificationStore.close();
  }

  const output = {
    status: "BENCHMARK COMPLETE",
    run_id: result.run.run_id,
    stored: {
      run_found: storedRun !== null,
      scenario_result_count: storedResults.length,
      database_path: benchmarkDbPath,
    },
    evidence_path: result.evidencePath,
    run_dir: result.runDir,
    metrics: storedRun?.metrics ?? result.run.metrics,
    scenarios: storedResults.map((scenario) => ({
      scenario_id: scenario.scenario_id,
      repeat_index: scenario.repeat_index,
      expected_outcome: scenario.expected_outcome,
      actual_outcome: scenario.actual_outcome,
      passed: scenario.passed,
      mission_id: scenario.mission_id,
      mission_status: scenario.mission_status,
      correctness_score: scenario.correctness_score,
      completion_rate: scenario.completion_rate,
      latency_ms: scenario.latency_ms,
      policy_compliant: scenario.policy.compliant,
      checks_passed: scenario.checks.filter((check) => check.passed).length,
      checks_total: scenario.checks.length,
      error: scenario.error,
    })),
  };
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  const allPassed =
    storedRun !== null &&
    storedResults.length > 0 &&
    storedResults.every((scenario) => scenario.passed);
  process.exitCode = allPassed ? 0 : 1;
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(
    `${JSON.stringify({ status: "BENCHMARK FAILED", error: message }, null, 2)}\n`,
  );
  process.exitCode = 1;
});
