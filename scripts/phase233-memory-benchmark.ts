import fs from 'node:fs';
import path from 'node:path';

import { runMemoryBenchmark } from '../control-plane/benchmark/memory-benchmark-runner.ts';
import { SqliteBenchmarkStore } from '../control-plane/benchmark/sqlite-benchmark-store.ts';

async function main(): Promise<void> {
  const artifactsDir = path.resolve(
    process.env.TEJAURA_BENCH_ARTIFACTS ?? 'artifacts/benchmarks',
  );
  const benchmarkDbPath = path.resolve(
    process.env.TEJAURA_BENCH_DB ?? path.join(artifactsDir, 'benchmark.db'),
  );
  const memoryDbPath = path.resolve(
    process.env.TEJAURA_MEMORY_BENCH_DB ??
      path.join(artifactsDir, 'memory', 'phase-23-3.db'),
  );
  fs.mkdirSync(path.dirname(memoryDbPath), { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });
  if (fs.existsSync(memoryDbPath)) fs.rmSync(memoryDbPath, { force: true });

  const result = await runMemoryBenchmark({
    artifactsDir,
    benchmarkDbPath,
    memoryDbPath,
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

  const evidencePath = path.join(artifactsDir, 'memory', 'phase-23-3.json');
  fs.writeFileSync(
    evidencePath,
    `${JSON.stringify(
      {
        status: result.metrics.all_passed ? 'REAL PASS' : 'REAL FAIL',
        run_id: result.run.run_id,
        metrics: result.metrics,
        cases: result.cases,
        stored: {
          run_found: storedRun !== null,
          scenario_result_count: storedResults.length,
          database_path: benchmarkDbPath,
        },
        run_evidence: result.evidencePath,
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );

  process.stdout.write(
    `${JSON.stringify(
      {
        status: result.metrics.all_passed ? 'MEMORY BENCHMARK PASS' : 'MEMORY BENCHMARK FAIL',
        run_id: result.run.run_id,
        evidence_path: evidencePath,
        run_dir: result.runDir,
        metrics: result.metrics,
        cases: result.cases.map((entry) => ({
          case_id: entry.case_id,
          passed: entry.passed,
          hit_at_1: entry.hit_at_1,
          precision: entry.precision,
          recall: entry.recall,
          latency_ms: entry.latency_ms,
          leakage_count: entry.leakage_count,
        })),
      },
      null,
      2,
    )}\n`,
  );
  process.exitCode = result.metrics.all_passed ? 0 : 1;
}

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(
    `${JSON.stringify({ status: 'MEMORY BENCHMARK FAILED', error: message }, null, 2)}\n`,
  );
  process.exitCode = 1;
});
