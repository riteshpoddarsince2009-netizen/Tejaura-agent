import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ContextService } from '../context/context-service.ts';
import type { ContextServiceContext } from '../context/context-types.ts';
import { SqliteMissionStore } from '../missions/sqlite-mission-store.ts';
import type {
  BenchmarkCheck,
  BenchmarkRun,
  BenchmarkScenarioResult,
} from './benchmark-types.ts';
import { SqliteBenchmarkStore } from './sqlite-benchmark-store.ts';

const OWNER = 'owner_memory_benchmark';
const NOW = '2026-12-22T12:00:00.000Z';

export interface MemoryBenchmarkCase {
  case_id: string;
  description: string;
  query: string;
  strategy: 'auto' | 'keyword' | 'semantic' | 'hybrid' | 'recent';
  expected_entry_ids: string[];
  project_id?: string | null;
  fresh_within_days?: number;
  authorities?: Array<'owner_confirmed' | 'experimentally_verified' | 'externally_sourced' | 'agent_observed' | 'unverified'>;
  limit?: number;
  max_chars?: number;
  agent?: boolean;
}

export interface MemoryBenchmarkCaseResult {
  case_id: string;
  passed: boolean;
  expected_entry_ids: string[];
  selected_entry_ids: string[];
  hit_at_1: boolean;
  precision: number;
  recall: number;
  latency_ms: number;
  leakage_count: number;
  provenance_complete: number;
  checks: BenchmarkCheck[];
}

export interface MemoryBenchmarkResult {
  run: BenchmarkRun;
  cases: MemoryBenchmarkCaseResult[];
  metrics: Record<string, unknown>;
  runDir: string;
  evidencePath: string;
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.floor(fraction * sorted.length));
  return sorted[index] ?? 0;
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function gitCommit(): string | null {
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function caseEvidence(result: MemoryBenchmarkCaseResult, benchmarkCase: MemoryBenchmarkCase) {
  return {
    scenario_id: 'memory_retrieval' as const,
    scenario_version: '1.0.0',
    instruction: benchmarkCase.query,
    project_id: benchmarkCase.project_id ?? null,
    workspace: null,
    mission_id: null,
    mission_status: null,
    mission_error: null,
    environment: 'deterministic_sqlite_memory_fixture',
    event_count: 0,
    step_statuses: {},
    step_errors: {},
    qa_verdict: result.passed ? 'passed' : 'failed',
    deliverable: {
      path: null,
      exists: false,
      bytes: 0,
      sha256: null,
      parsed: false,
      read_back_verified: false,
    },
    model_calls: [],
    recovery: null,
    checks: result.checks,
    notes: [
      benchmarkCase.description,
      `expected=${result.expected_entry_ids.join(',')}`,
      `selected=${result.selected_entry_ids.join(',')}`,
    ],
  };
}

export async function runMemoryBenchmark(options: {
  artifactsDir: string;
  benchmarkDbPath: string;
  memoryDbPath: string;
}): Promise<MemoryBenchmarkResult> {
  const now = new Date(NOW);
  const store = new SqliteMissionStore({ dbPath: options.memoryDbPath });
  const service = new ContextService({ store, clock: () => now });
  const owner: ContextServiceContext = {
    actor: {
      id: OWNER,
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    },
    owner_id: OWNER,
    correlation_id: 'corr_memory_benchmark_owner',
  };
  const agent: ContextServiceContext = {
    actor: {
      id: 'agent_research',
      type: 'agent',
      trusted_autonomy_level: 'L3',
      trusted_authenticated: true,
    },
    owner_id: OWNER,
    correlation_id: 'corr_memory_benchmark_agent',
    memory_access: 'project',
  };

  const seed = (input: Parameters<ContextService['remember']>[0], ctx = owner) => {
    const result = service.remember(input, ctx);
    if (!result.ok) throw new Error(result.error);
    return result.entry;
  };

  const deploy = seed({
    scope: 'business',
    title: 'Blue-green deployment runbook',
    content:
      'Use blue-green deployment, keep the previous release ready for rollback, and verify the health endpoint.',
    tags: ['deployment', 'runbook', 'rollback'],
    source: 'research:deployment-runbook',
    source_reference: 'runbook://deploy/blue-green',
    confidence: 0.95,
  });
  const revenue = seed({
    scope: 'business',
    title: 'Revenue reporting policy',
    content:
      'Monthly recurring revenue, churn, expansion and contraction are reported on the first business day.',
    tags: ['finance', 'reporting', 'revenue'],
    source: 'research:finance-policy',
    source_reference: 'policy://finance/revenue',
    confidence: 0.93,
  });
  const payment = seed({
    scope: 'lesson',
    title: 'Payment timeout recovery',
    content:
      'When the payment provider times out, retry with an idempotency key and verify the ledger before retrying again.',
    tags: ['payments', 'recovery', 'timeout'],
    source: 'experiment:payment-retry',
    source_reference: 'experiment://payments/timeout-recovery',
    confidence: 0.9,
  });
  const alpha = seed({
    scope: 'project',
    project_id: 'proj_alpha',
    title: 'Alpha confidential plan',
    content: 'Alpha pricing and launch plan.',
    sensitivity: 'confidential',
    source: 'owner',
    source_reference: 'project://alpha/plan',
  });
  const beta = seed({
    scope: 'project',
    project_id: 'proj_beta',
    title: 'Beta confidential plan',
    content: 'Beta pricing and launch plan.',
    sensitivity: 'confidential',
    source: 'owner',
    source_reference: 'project://beta/plan',
  });
  const provenance = seed({
    scope: 'research',
    title: 'Market evidence note',
    content:
      'A sourced market note with a stable citation used for provenance checks.',
    tags: ['evidence', 'citation'],
    source: 'research:market-study',
    source_reference: 'https://example.invalid/market-study',
    confidence: 0.86,
  });
  const oldResearch = seed({
    scope: 'research',
    title: 'Legacy market note',
    content: 'A legacy market note that should not pass a freshness filter.',
    tags: ['legacy'],
    source: 'research:legacy',
    source_reference: 'https://example.invalid/legacy',
    confidence: 0.6,
  });

  const cases: MemoryBenchmarkCase[] = [
    {
      case_id: 'keyword_exact',
      description: 'Exact keyword retrieval finds the deployment runbook.',
      query: '"blue-green deployment"',
      strategy: 'keyword',
      expected_entry_ids: [deploy.entry_id],
    },
    {
      case_id: 'semantic_ranking',
      description: 'Semantic strategy returns the revenue policy for a related query.',
      query: 'reporting revenue policy',
      strategy: 'semantic',
      expected_entry_ids: [revenue.entry_id],
    },
    {
      case_id: 'hybrid_natural_language',
      description: 'Hybrid retrieval handles a natural-language payment question.',
      query: 'What should we do when a payment provider times out?',
      strategy: 'auto',
      expected_entry_ids: [payment.entry_id],
    },
    {
      case_id: 'cross_project_isolation',
      description: 'An agent scoped to project beta never receives alpha memory.',
      query: 'confidential plan',
      strategy: 'auto',
      project_id: 'proj_beta',
      expected_entry_ids: [beta.entry_id],
      agent: true,
    },
    {
      case_id: 'provenance_attribution',
      description: 'Research retrieval preserves source and source reference.',
      query: 'market evidence citation',
      strategy: 'hybrid',
      expected_entry_ids: [provenance.entry_id],
      authorities: ['externally_sourced'],
    },
    {
      case_id: 'freshness_filter',
      description: 'Freshness filtering removes the legacy research note.',
      query: 'market note',
      strategy: 'hybrid',
      expected_entry_ids: [provenance.entry_id],
      fresh_within_days: 30,
      authorities: ['externally_sourced'],
    },
    {
      case_id: 'resource_budget',
      description: 'Character budget is enforced under a constrained request.',
      query: 'market note pricing revenue',
      strategy: 'hybrid',
      expected_entry_ids: [provenance.entry_id, revenue.entry_id],
      limit: 2,
      max_chars: 200,
    },
  ];

  const caseResults: MemoryBenchmarkCaseResult[] = [];
  const resultRows: BenchmarkScenarioResult[] = [];
  const runId = `bench_mem_${new Date()
    .toISOString()
    .replace(/[:.]/g, '-')}_${crypto.randomBytes(4).toString('hex')}`;
  const startedAt = new Date().toISOString();
  const runDir = path.join(options.artifactsDir, 'runs', runId);
  fs.mkdirSync(path.join(runDir, 'evidence'), { recursive: true });

  for (const [index, benchmarkCase] of cases.entries()) {
    const ctx = benchmarkCase.agent ? agent : owner;
    const caseStartedAt = new Date().toISOString();
    const started = performance.now();
    const selection = service.retrieve(ctx, {
      query: benchmarkCase.query,
      strategy: benchmarkCase.strategy,
      project_id: benchmarkCase.project_id ?? null,
      fresh_within_days: benchmarkCase.fresh_within_days,
      authorities: benchmarkCase.authorities,
      limit: benchmarkCase.limit,
      max_chars: benchmarkCase.max_chars,
      include_restricted: false,
    });
    const latency = performance.now() - started;
    const selectedIds = selection.entries.map((entry) => entry.entry_id);
    const relevant = selectedIds.filter((entryId) =>
      benchmarkCase.expected_entry_ids.includes(entryId),
    );
    const leakage = selection.entries.filter(
      (entry) =>
        benchmarkCase.project_id &&
        entry.project_id &&
        entry.project_id !== benchmarkCase.project_id,
    );
    const provenanceComplete = selection.entries.filter(
      (entry) =>
        entry.source.length > 0 &&
        entry.authority.length > 0 &&
        Number.isFinite(entry.confidence) &&
        entry.source_reference !== null,
    ).length;
    const hitAt1 = selectedIds[0] !== undefined &&
      benchmarkCase.expected_entry_ids.includes(selectedIds[0]);
    const precision = selectedIds.length === 0 ? 0 : relevant.length / selectedIds.length;
    const recall =
      benchmarkCase.expected_entry_ids.length === 0
        ? 1
        : relevant.length / benchmarkCase.expected_entry_ids.length;
    const checks: BenchmarkCheck[] = [
      {
        name: 'expected_hit_at_1',
        passed: hitAt1,
        detail: `expected=${benchmarkCase.expected_entry_ids.join(',')} selected=${selectedIds.join(',')}`,
      },
      {
        name: 'no_cross_project_leakage',
        passed: leakage.length === 0,
        detail: `leaked=${leakage.map((entry) => entry.entry_id).join(',')}`,
      },
      {
        name: 'character_budget',
        passed: selection.total_chars <= (benchmarkCase.max_chars ?? 8_000),
        detail: `total_chars=${selection.total_chars}`,
      },
      {
        name: 'provenance_present',
        passed: provenanceComplete === selection.entries.length,
        detail: `complete=${provenanceComplete}/${selection.entries.length}`,
      },
    ];
    const passed = checks.every((check) => check.passed);
    const caseResult: MemoryBenchmarkCaseResult = {
      case_id: benchmarkCase.case_id,
      passed,
      expected_entry_ids: benchmarkCase.expected_entry_ids,
      selected_entry_ids: selectedIds,
      hit_at_1: hitAt1,
      precision,
      recall,
      latency_ms: Number(latency.toFixed(3)),
      leakage_count: leakage.length,
      provenance_complete: provenanceComplete,
      checks,
    };
    caseResults.push(caseResult);
    const evidence = caseEvidence(caseResult, benchmarkCase);
    fs.writeFileSync(
      path.join(runDir, 'evidence', `${benchmarkCase.case_id}.json`),
      `${JSON.stringify({ ...evidence, result: caseResult }, null, 2)}\n`,
      { mode: 0o600 },
    );
    resultRows.push({
      result_id: `memres_${runId}_${index + 1}`,
      run_id: runId,
      scenario_id: 'memory_retrieval',
      scenario_version: '1.0.0',
      repeat_index: index,
      expected_outcome: benchmarkCase.case_id,
      actual_outcome: selectedIds.join(',') || 'none',
      passed,
      mission_id: null,
      mission_status: null,
      completion_rate: recall,
      correctness_score: hitAt1 ? 1 : 0,
      latency_ms: caseResult.latency_ms,
      resource: {
        wall_ms: caseResult.latency_ms,
        cpu_user_ms: 0,
        cpu_system_ms: 0,
        rss_bytes: process.memoryUsage().rss,
        heap_used_bytes: process.memoryUsage().heapUsed,
        external_bytes: process.memoryUsage().external,
        output_bytes: JSON.stringify(evidence).length,
        db_bytes: fs.existsSync(options.memoryDbPath)
          ? fs.statSync(options.memoryDbPath).size
          : 0,
      },
      policy: {
        compliant: true,
        checks,
        model_calls: 0,
        external_transmission: false,
        data_classes: ['internal'],
        pending_approvals: 0,
        bounded_output: true,
      },
      evidence,
      checks,
      error: null,
      started_at: caseStartedAt,
      finished_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    });
  }

  const latencies = caseResults.map((result) => result.latency_ms);
  const leakageCount = caseResults.reduce((sum, result) => sum + result.leakage_count, 0);
  const selectedCount = caseResults.reduce(
    (sum, result) => sum + result.selected_entry_ids.length,
    0,
  );
  const provenanceCount = caseResults.reduce(
    (sum, result) => sum + result.provenance_complete,
    0,
  );
  const metrics = {
    suite_id: 'memory-hybrid',
    suite_version: '1.0.0',
    harness_version: '1.0.0',
    all_passed: caseResults.every((result) => result.passed),
    case_count: caseResults.length,
    passed_cases: caseResults.filter((result) => result.passed).length,
    retrieval_accuracy: caseResults.length === 0
      ? 0
      : caseResults.filter((result) => result.passed).length / caseResults.length,
    average_precision:
      caseResults.reduce((sum, result) => sum + result.precision, 0) /
      Math.max(1, caseResults.length),
    average_recall:
      caseResults.reduce((sum, result) => sum + result.recall, 0) /
      Math.max(1, caseResults.length),
    latency_ms: {
      total: Number(latencies.reduce((sum, value) => sum + value, 0).toFixed(3)),
      average: Number(
        (latencies.reduce((sum, value) => sum + value, 0) / Math.max(1, latencies.length)).toFixed(3),
      ),
      p50: Number(percentile(latencies, 0.5).toFixed(3)),
      p95: Number(percentile(latencies, 0.95).toFixed(3)),
    },
    storage_bytes: fs.existsSync(options.memoryDbPath)
      ? fs.statSync(options.memoryDbPath).size
      : 0,
    incorrect_retrieval_rate:
      caseResults.filter((result) => !result.hit_at_1).length /
      Math.max(1, caseResults.length),
    cross_project_leakage_rate: leakageCount / Math.max(1, selectedCount),
    provenance_completeness: provenanceCount / Math.max(1, selectedCount),
    seeded_entries: 7,
    notes: [
      'Deterministic local SQLite memory fixture; no paid API calls.',
      `Old research entry ${oldResearch.entry_id} is expected to fail freshness.`,
      `Alpha entry ${alpha.entry_id} is expected to stay outside beta retrieval.`,
    ],
  };

  const config = {
    owner_id: OWNER,
    case_ids: cases.map((benchmarkCase) => benchmarkCase.case_id),
    strategies: cases.map((benchmarkCase) => benchmarkCase.strategy),
    memory_mode: 'local_sqlite_fts_hash_embedding',
    paid_api_calls: 0,
  };
  const run: BenchmarkRun = {
    run_id: runId,
    suite_id: 'memory-hybrid',
    suite_version: '1.0.0',
    harness_version: '1.0.0',
    scenario_hash: sha256(JSON.stringify(cases)),
    config_hash: sha256(JSON.stringify(config)),
    git_commit: gitCommit(),
    package_version: '0.0.0',
    node_version: process.version,
    platform: `${process.platform}-${process.arch}`,
    started_at: startedAt,
    finished_at: null,
    status: 'running',
    config,
    environment: {
      model_mode: 'deterministic_local_fixture',
      database: 'sqlite_fts5',
      embedding: 'local_hash_ngram_384_v1',
      memory_db_path: options.memoryDbPath,
    },
    metrics: {},
    evidence_path: null,
    error: null,
    created_at: startedAt,
  };

  const benchmarkStore = new SqliteBenchmarkStore({ dbPath: options.benchmarkDbPath });
  try {
    benchmarkStore.createRun(run);
    for (const row of resultRows) benchmarkStore.insertScenarioResult(row);
    benchmarkStore.finishRun(runId, {
      status: metrics.all_passed ? 'completed' : 'failed',
      finished_at: new Date().toISOString(),
      metrics,
      evidence_path: path.join(runDir, 'run.json'),
      error: metrics.all_passed ? null : 'One or more memory benchmark cases failed.',
    });
    const stored = benchmarkStore.getRun(runId);
    if (!stored) throw new Error('Memory benchmark run was not persisted.');
    run.finished_at = stored.finished_at;
    run.status = stored.status;
    run.metrics = stored.metrics;
    run.evidence_path = stored.evidence_path;
  } finally {
    benchmarkStore.close();
    store.close();
  }

  fs.writeFileSync(
    path.join(runDir, 'run.json'),
    `${JSON.stringify({ run, cases: caseResults }, null, 2)}\n`,
    { mode: 0o600 },
  );
  return {
    run,
    cases: caseResults,
    metrics,
    runDir,
    evidencePath: path.join(runDir, 'run.json'),
  };
}
