import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  EvolutionAgentRunSource,
  EvolutionAgentVersionRecord,
  EvolutionApplicationRecord,
  EvolutionBenchmarkCaseRecord,
  EvolutionCapabilityRecord,
  EvolutionCapabilityVersionRecord,
  EvolutionModelPerformanceRecord,
  EvolutionExperimentMetrics,
  EvolutionExperimentRecord,
  EvolutionExperimentResult,
  EvolutionExperimentResultRecord,
  EvolutionFindingRecord,
  EvolutionExperimentGuardrailSummary,
  EvolutionFindingStatus,
  EvolutionMissionStepSource,
  EvolutionMonitorCheckRecord,
  EvolutionProposalRecord,
  EvolutionProposalStatus,
  EvolutionSignalCounts,
  EvolutionSignalRecord,
  EvolutionSignalSeverity,
  EvolutionSignalStatus,
  EvolutionSourceCount,
  EvolutionSourceReader,
  EvolutionStore,
  EvolutionToolInvocationSource,
} from './evolution-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Evolution store requires a safe database path.');
  }
  return dbPath;
}

function parseError(value: unknown): { code: string | null; message: string | null } {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { code: null, message: null };
  }
  try {
    const parsed = JSON.parse(value) as { code?: unknown; message?: unknown };
    return {
      code: typeof parsed.code === 'string' ? parsed.code : null,
      message: typeof parsed.message === 'string' ? parsed.message : null,
    };
  } catch {
    return { code: null, message: null };
  }
}

function toSignal(row: Record<string, unknown>): EvolutionSignalRecord {
  return {
    signal_id: String(row.signal_id),
    owner_id: String(row.owner_id),
    source_type: row.source_type as EvolutionSignalRecord['source_type'],
    source_id: String(row.source_id),
    metric_key: String(row.metric_key),
    title: String(row.title),
    detail: String(row.detail),
    severity: row.severity as EvolutionSignalRecord['severity'],
    observed_value: row.observed_value === null ? null : Number(row.observed_value),
    baseline_value: row.baseline_value === null ? null : Number(row.baseline_value),
    sample_size: Number(row.sample_size),
    evidence: JSON.parse(String(row.evidence_json)) as Record<string, unknown>,
    dedupe_key: String(row.dedupe_key),
    detected_at: String(row.detected_at),
    status: row.status as EvolutionSignalRecord['status'],
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.trim().length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toFinding(row: Record<string, unknown>): EvolutionFindingRecord {
  return {
    finding_id: String(row.finding_id),
    signal_id: String(row.signal_id),
    owner_id: String(row.owner_id),
    title: String(row.title),
    root_cause: String(row.root_cause),
    confidence: Number(row.confidence),
    affected_capability:
      row.affected_capability === null ? null : String(row.affected_capability),
    evidence: parseJson<Record<string, unknown>>(row.evidence_json, {}),
    recommended_investigation: String(row.recommended_investigation),
    status: row.status as EvolutionFindingStatus,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toProposal(row: Record<string, unknown>): EvolutionProposalRecord {
  return {
    proposal_id: String(row.proposal_id),
    owner_id: String(row.owner_id),
    finding_id: row.finding_id === null ? null : String(row.finding_id),
    legacy_proposal_id:
      row.legacy_proposal_id === null ? null : String(row.legacy_proposal_id),
    title: String(row.title),
    problem: String(row.problem),
    evidence: parseJson<Array<Record<string, unknown>>>(row.evidence_json, []),
    proposed_change: String(row.proposed_change),
    expected_benefit: parseJson<Record<string, unknown>>(row.expected_benefit_json, {}),
    experiment_plan: parseJson<Record<string, unknown>>(row.experiment_plan_json, {}),
    rollback_plan: parseJson<Record<string, unknown>>(row.rollback_plan_json, {}),
    risk_level: row.risk_level as EvolutionProposalRecord['risk_level'],
    cost_basis: row.cost_basis === null ? null : String(row.cost_basis),
    status: row.status as EvolutionProposalStatus,
    approval_id: row.approval_id === null ? null : String(row.approval_id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toBenchmarkCase(row: Record<string, unknown>): EvolutionBenchmarkCaseRecord {
  return {
    case_id: String(row.case_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    task_type: String(row.task_type),
    input: parseJson<EvolutionBenchmarkCaseRecord['input']>(row.input_json, {
      files: [],
      test_command: 'node --test',
    }),
    acceptance_criteria: parseJson<string[]>(row.acceptance_criteria_json, []),
    scoring_rubric: parseJson<Record<string, unknown>>(row.scoring_rubric_json, {}),
    guardrails: parseJson<EvolutionBenchmarkCaseRecord['guardrails']>(row.guardrails_json, {}),
    source: String(row.source),
    version: Number(row.version),
    active: Number(row.active) === 1,
    created_at: String(row.created_at),
  };
}

function toExperiment(row: Record<string, unknown>): EvolutionExperimentRecord {
  return {
    experiment_id: String(row.experiment_id),
    proposal_id: String(row.proposal_id),
    owner_id: String(row.owner_id),
    environment: 'sandbox',
    baseline_snapshot: parseJson<Record<string, unknown>>(row.baseline_snapshot_json, {}),
    candidate_snapshot: parseJson<Record<string, unknown>>(row.candidate_snapshot_json, {}),
    benchmark_case_ids: parseJson<string[]>(row.benchmark_case_ids_json, []),
    metrics: parseJson<EvolutionExperimentMetrics | Record<string, unknown>>(row.metrics_json, {}),
    guardrails: parseJson<EvolutionExperimentGuardrailSummary | Record<string, unknown>>(
      row.guardrails_json,
      {},
    ),
    sample_size: Number(row.sample_size),
    confidence: row.confidence === null ? null : Number(row.confidence),
    result: row.result as EvolutionExperimentResult,
    artifact_path: row.artifact_path === null ? null : String(row.artifact_path),
    artifact_hash: row.artifact_hash === null ? null : String(row.artifact_hash),
    detail: String(row.detail),
    started_at: String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
  };
}

function toApplication(row: Record<string, unknown>): EvolutionApplicationRecord {
  return {
    application_id: String(row.application_id),
    proposal_id: String(row.proposal_id),
    experiment_id: String(row.experiment_id),
    owner_id: String(row.owner_id),
    applied_by: String(row.applied_by),
    approved_by: String(row.approved_by),
    approval_id: String(row.approval_id),
    artifact_type: String(row.artifact_type),
    artifact: parseJson<Record<string, unknown>>(row.artifact_json, {}),
    artifact_hash: String(row.artifact_hash),
    rollback_artifact: parseJson<Record<string, unknown>>(row.rollback_artifact_json, {}),
    monitor_window_hours: Number(row.monitor_window_hours),
    monitor_status: row.monitor_status as EvolutionApplicationRecord['monitor_status'],
    applied_at: String(row.applied_at),
    status: row.status as EvolutionApplicationRecord['status'],
  };
}

function toMonitorCheck(row: Record<string, unknown>): EvolutionMonitorCheckRecord {
  return {
    check_id: String(row.check_id),
    application_id: String(row.application_id),
    owner_id: String(row.owner_id),
    metric_key: String(row.metric_key),
    baseline_value: row.baseline_value === null ? null : Number(row.baseline_value),
    observed_value: row.observed_value === null ? null : Number(row.observed_value),
    sample_size: Number(row.sample_size),
    status: row.status as EvolutionMonitorCheckRecord['status'],
    detail: String(row.detail),
    checked_at: String(row.checked_at),
  };
}

function toCapability(row: Record<string, unknown>): EvolutionCapabilityRecord {
  return {
    capability_id: String(row.capability_id),
    owner_id: String(row.owner_id),
    key: String(row.key),
    name: String(row.name),
    category: row.category as EvolutionCapabilityRecord['category'],
    status: row.status as EvolutionCapabilityRecord['status'],
    version: Number(row.version),
    health: row.health as EvolutionCapabilityRecord['health'],
    reliability: row.reliability === null ? null : Number(row.reliability),
    cost_basis: row.cost_basis === null ? null : String(row.cost_basis),
    permissions: parseJson<string[]>(row.permissions_json, []),
    last_verified_at: row.last_verified_at === null ? null : String(row.last_verified_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toCapabilityVersion(row: Record<string, unknown>): EvolutionCapabilityVersionRecord {
  return {
    version_id: String(row.version_id),
    capability_id: String(row.capability_id),
    version: Number(row.version),
    definition: parseJson<Record<string, unknown>>(row.definition_json, {}),
    benchmark_score: row.benchmark_score === null ? null : Number(row.benchmark_score),
    benchmark_sample_size:
      row.benchmark_sample_size === null ? null : Number(row.benchmark_sample_size),
    benchmark_measured_at:
      row.benchmark_measured_at === null ? null : String(row.benchmark_measured_at),
    status: row.status as EvolutionCapabilityVersionRecord['status'],
    approved_by: row.approved_by === null ? null : String(row.approved_by),
    created_at: String(row.created_at),
  };
}

function toModelPerformance(row: Record<string, unknown>): EvolutionModelPerformanceRecord {
  return {
    performance_id: String(row.performance_id),
    owner_id: String(row.owner_id),
    model_id: String(row.model_id),
    task_type: String(row.task_type),
    sample_size: Number(row.sample_size),
    success_count: Number(row.success_count),
    failure_count: Number(row.failure_count),
    success_rate: Number(row.success_rate),
    avg_latency_ms: row.avg_latency_ms === null ? null : Number(row.avg_latency_ms),
    avg_cost_basis: row.avg_cost_basis === null ? null : String(row.avg_cost_basis),
    quality_score: row.quality_score === null ? null : Number(row.quality_score),
    last_evaluated_at: String(row.last_evaluated_at),
  };
}

function toAgentVersion(row: Record<string, unknown>): EvolutionAgentVersionRecord {
  return {
    agent_version_id: String(row.agent_version_id),
    owner_id: String(row.owner_id),
    agent_id: String(row.agent_id),
    version: Number(row.version),
    definition: parseJson<Record<string, unknown>>(row.definition_json, {}),
    benchmark_score: row.benchmark_score === null ? null : Number(row.benchmark_score),
    benchmark_sample_size:
      row.benchmark_sample_size === null ? null : Number(row.benchmark_sample_size),
    benchmark_measured_at:
      row.benchmark_measured_at === null ? null : String(row.benchmark_measured_at),
    status: row.status as EvolutionAgentVersionRecord['status'],
    approved_by: row.approved_by === null ? null : String(row.approved_by),
    created_at: String(row.created_at),
  };
}

function toExperimentResult(row: Record<string, unknown>): EvolutionExperimentResultRecord {
  return {
    result_id: String(row.result_id),
    experiment_id: String(row.experiment_id),
    case_id: String(row.case_id),
    baseline_output:
      row.baseline_output_json === null
        ? null
        : parseJson<Record<string, unknown>>(row.baseline_output_json, {}),
    candidate_output:
      row.candidate_output_json === null
        ? null
        : parseJson<Record<string, unknown>>(row.candidate_output_json, {}),
    baseline_score: row.baseline_score === null ? null : Number(row.baseline_score),
    candidate_score: row.candidate_score === null ? null : Number(row.candidate_score),
    guardrail_regression: Number(row.guardrail_regression) === 1,
    detail: String(row.detail),
    created_at: String(row.created_at),
  };
}

export class SqliteEvolutionStore implements EvolutionStore, EvolutionSourceReader {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  listAgentRuns(ownerId: string, since: string, limit = 1_000): EvolutionAgentRunSource[] {
    const rows = this.db
      .prepare(
        `SELECT run_id, agent_id, status, error_json, created_at, finished_at
         FROM agent_runs
         WHERE owner_id = ? AND created_at >= ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(ownerId, since, Math.min(Math.max(limit, 1), 5_000)) as Record<string, unknown>[];
    return rows.map((row) => {
      const error = parseError(row.error_json);
      return {
        run_id: String(row.run_id),
        agent_id: String(row.agent_id),
        status: String(row.status),
        error_code: error.code,
        error_message: error.message,
        created_at: String(row.created_at),
        finished_at: row.finished_at === null ? null : String(row.finished_at),
      };
    });
  }

  listToolInvocations(
    ownerId: string,
    since: string,
    limit = 1_000,
  ): EvolutionToolInvocationSource[] {
    const rows = this.db
      .prepare(
        `SELECT ti.invocation_id, ti.run_id, ti.tool_name, ti.status, ti.error_json, ti.created_at
         FROM tool_invocations ti
         JOIN agent_runs ar ON ar.run_id = ti.run_id
         WHERE ar.owner_id = ? AND ti.created_at >= ?
         ORDER BY ti.created_at DESC
         LIMIT ?`,
      )
      .all(ownerId, since, Math.min(Math.max(limit, 1), 5_000)) as Record<string, unknown>[];
    return rows.map((row) => {
      const error = parseError(row.error_json);
      return {
        invocation_id: String(row.invocation_id),
        run_id: row.run_id === null ? null : String(row.run_id),
        tool_name: String(row.tool_name),
        status: String(row.status),
        error_code: error.code,
        error_message: error.message,
        created_at: String(row.created_at),
      };
    });
  }

  listMissionStepFailures(
    ownerId: string,
    since: string,
    limit = 1_000,
  ): EvolutionMissionStepSource[] {
    const rows = this.db
      .prepare(
        `SELECT ms.step_id, ms.mission_id, ms.agent_id, ms.department, ms.error_json, ms.updated_at
         FROM mission_steps ms
         JOIN missions m ON m.mission_id = ms.mission_id
         WHERE m.owner_id = ? AND ms.status = 'failed' AND ms.updated_at >= ?
         ORDER BY ms.updated_at DESC
         LIMIT ?`,
      )
      .all(ownerId, since, Math.min(Math.max(limit, 1), 5_000)) as Record<string, unknown>[];
    return rows.map((row) => {
      const error = parseError(row.error_json);
      return {
        step_id: String(row.step_id),
        mission_id: String(row.mission_id),
        agent_id: String(row.agent_id),
        department: String(row.department),
        error_code: error.code,
        error_message: error.message,
        updated_at: String(row.updated_at),
      };
    });
  }

  getSignal(signalId: string, ownerId: string): EvolutionSignalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_signals WHERE signal_id = ? AND owner_id = ?')
      .get(signalId, ownerId) as Record<string, unknown> | undefined;
    return row ? toSignal(row) : null;
  }

  getSignalByDedupe(ownerId: string, dedupeKey: string): EvolutionSignalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_signals WHERE owner_id = ? AND dedupe_key = ?')
      .get(ownerId, dedupeKey) as Record<string, unknown> | undefined;
    return row ? toSignal(row) : null;
  }

  listSignals(
    ownerId: string,
    options: {
      status?: EvolutionSignalStatus;
      severity?: EvolutionSignalSeverity;
      metricKey?: string;
      since?: string;
      limit?: number;
    } = {},
  ): EvolutionSignalRecord[] {
    const clauses = ['owner_id = ?'];
    const values: Array<string | number> = [ownerId];
    if (options.status) {
      clauses.push('status = ?');
      values.push(options.status);
    }
    if (options.severity) {
      clauses.push('severity = ?');
      values.push(options.severity);
    }
    if (options.metricKey) {
      clauses.push('metric_key = ?');
      values.push(options.metricKey);
    }
    if (options.since) {
      clauses.push('detected_at >= ?');
      values.push(options.since);
    }
    values.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_signals
         WHERE ${clauses.join(' AND ')}
         ORDER BY detected_at DESC
         LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toSignal);
  }

  upsertSignal(signal: EvolutionSignalRecord): EvolutionSignalRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_signals (
          signal_id, owner_id, source_type, source_id, metric_key, title, detail,
          severity, observed_value, baseline_value, sample_size, evidence_json,
          dedupe_key, detected_at, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (owner_id, dedupe_key) DO UPDATE SET
          source_type = excluded.source_type,
          source_id = excluded.source_id,
          metric_key = excluded.metric_key,
          title = excluded.title,
          detail = excluded.detail,
          severity = excluded.severity,
          observed_value = excluded.observed_value,
          baseline_value = excluded.baseline_value,
          sample_size = excluded.sample_size,
          evidence_json = excluded.evidence_json,
          detected_at = excluded.detected_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        signal.signal_id,
        signal.owner_id,
        signal.source_type,
        signal.source_id,
        signal.metric_key,
        signal.title,
        signal.detail,
        signal.severity,
        signal.observed_value,
        signal.baseline_value,
        signal.sample_size,
        JSON.stringify(signal.evidence),
        signal.dedupe_key,
        signal.detected_at,
        signal.status,
        signal.created_at,
        signal.updated_at,
      );
    return this.getSignalByDedupe(signal.owner_id, signal.dedupe_key)!;
  }

  updateSignalStatus(
    signalId: string,
    ownerId: string,
    status: EvolutionSignalStatus,
    updatedAt: string,
  ): EvolutionSignalRecord | null {
    this.db
      .prepare(
        'UPDATE evolution_signals SET status = ?, updated_at = ? WHERE signal_id = ? AND owner_id = ?',
      )
      .run(status, updatedAt, signalId, ownerId);
    return this.getSignal(signalId, ownerId);
  }

  countSignals(ownerId: string): EvolutionSignalCounts {
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open,
          SUM(CASE WHEN status = 'acknowledged' THEN 1 ELSE 0 END) AS acknowledged,
          SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved,
          SUM(CASE WHEN status = 'dismissed' THEN 1 ELSE 0 END) AS dismissed,
          SUM(CASE WHEN status = 'open' AND severity = 'critical' THEN 1 ELSE 0 END) AS critical,
          SUM(CASE WHEN status = 'open' AND severity = 'high' THEN 1 ELSE 0 END) AS high,
          SUM(CASE WHEN status = 'open' AND severity = 'medium' THEN 1 ELSE 0 END) AS medium,
          SUM(CASE WHEN status = 'open' AND severity = 'low' THEN 1 ELSE 0 END) AS low
        FROM evolution_signals WHERE owner_id = ?`,
      )
      .get(ownerId) as Record<string, unknown>;
    return {
      total: Number(row.total ?? 0),
      open: Number(row.open ?? 0),
      acknowledged: Number(row.acknowledged ?? 0),
      resolved: Number(row.resolved ?? 0),
      dismissed: Number(row.dismissed ?? 0),
      critical: Number(row.critical ?? 0),
      high: Number(row.high ?? 0),
      medium: Number(row.medium ?? 0),
      low: Number(row.low ?? 0),
    };
  }

  listSourceCounts(ownerId: string): EvolutionSourceCount[] {
    const rows = this.db
      .prepare(
        `SELECT source_type, COUNT(*) AS count
         FROM evolution_signals
         WHERE owner_id = ? AND status = 'open'
         GROUP BY source_type
         ORDER BY count DESC`,
      )
      .all(ownerId) as Record<string, unknown>[];
    return rows.map((row) => ({
      source_type: row.source_type as EvolutionSourceCount['source_type'],
      count: Number(row.count),
    }));
  }

  lastSenseAt(ownerId: string): string | null {
    const row = this.db
      .prepare('SELECT MAX(detected_at) AS last FROM evolution_signals WHERE owner_id = ?')
      .get(ownerId) as Record<string, unknown>;
    return row.last === null || row.last === undefined ? null : String(row.last);
  }

  getFinding(findingId: string, ownerId: string): EvolutionFindingRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_findings WHERE finding_id = ? AND owner_id = ?')
      .get(findingId, ownerId) as Record<string, unknown> | undefined;
    return row ? toFinding(row) : null;
  }

  getFindingBySignal(ownerId: string, signalId: string): EvolutionFindingRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_findings WHERE owner_id = ? AND signal_id = ?')
      .get(ownerId, signalId) as Record<string, unknown> | undefined;
    return row ? toFinding(row) : null;
  }

  listFindings(
    ownerId: string,
    options: { status?: EvolutionFindingStatus; limit?: number } = {},
  ): EvolutionFindingRecord[] {
    const clauses = ['owner_id = ?'];
    const values: Array<string | number> = [ownerId];
    if (options.status) {
      clauses.push('status = ?');
      values.push(options.status);
    }
    values.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_findings
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toFinding);
  }

  createFinding(finding: EvolutionFindingRecord): EvolutionFindingRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_findings (
          finding_id, signal_id, owner_id, title, root_cause, confidence,
          affected_capability, evidence_json, recommended_investigation, status,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        finding.finding_id,
        finding.signal_id,
        finding.owner_id,
        finding.title,
        finding.root_cause,
        finding.confidence,
        finding.affected_capability,
        JSON.stringify(finding.evidence),
        finding.recommended_investigation,
        finding.status,
        finding.created_at,
        finding.updated_at,
      );
    return this.getFinding(finding.finding_id, finding.owner_id)!;
  }

  updateFindingStatus(
    findingId: string,
    ownerId: string,
    status: EvolutionFindingStatus,
    updatedAt: string,
  ): EvolutionFindingRecord | null {
    this.db
      .prepare(
        'UPDATE evolution_findings SET status = ?, updated_at = ? WHERE finding_id = ? AND owner_id = ?',
      )
      .run(status, updatedAt, findingId, ownerId);
    return this.getFinding(findingId, ownerId);
  }

  getProposal(proposalId: string, ownerId: string): EvolutionProposalRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_proposals WHERE proposal_id = ? AND owner_id = ?')
      .get(proposalId, ownerId) as Record<string, unknown> | undefined;
    return row ? toProposal(row) : null;
  }

  listProposals(
    ownerId: string,
    options: { status?: EvolutionProposalStatus; limit?: number } = {},
  ): EvolutionProposalRecord[] {
    const clauses = ['owner_id = ?'];
    const values: Array<string | number> = [ownerId];
    if (options.status) {
      clauses.push('status = ?');
      values.push(options.status);
    }
    values.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_proposals
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toProposal);
  }

  createProposal(proposal: EvolutionProposalRecord): EvolutionProposalRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_proposals (
          proposal_id, owner_id, finding_id, legacy_proposal_id, title, problem,
          evidence_json, proposed_change, expected_benefit_json, experiment_plan_json,
          rollback_plan_json, risk_level, cost_basis, status, approval_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        proposal.proposal_id,
        proposal.owner_id,
        proposal.finding_id,
        proposal.legacy_proposal_id,
        proposal.title,
        proposal.problem,
        JSON.stringify(proposal.evidence),
        proposal.proposed_change,
        JSON.stringify(proposal.expected_benefit),
        JSON.stringify(proposal.experiment_plan),
        JSON.stringify(proposal.rollback_plan),
        proposal.risk_level,
        proposal.cost_basis,
        proposal.status,
        proposal.approval_id,
        proposal.created_at,
        proposal.updated_at,
      );
    return this.getProposal(proposal.proposal_id, proposal.owner_id)!;
  }

  updateProposalStatus(
    proposalId: string,
    ownerId: string,
    status: EvolutionProposalStatus,
    updatedAt: string,
  ): EvolutionProposalRecord | null {
    this.db
      .prepare(
        'UPDATE evolution_proposals SET status = ?, updated_at = ? WHERE proposal_id = ? AND owner_id = ?',
      )
      .run(status, updatedAt, proposalId, ownerId);
    return this.getProposal(proposalId, ownerId);
  }

  updateProposalApproval(
    proposalId: string,
    ownerId: string,
    status: EvolutionProposalStatus,
    approvalId: string,
    updatedAt: string,
  ): EvolutionProposalRecord | null {
    this.db
      .prepare(
        'UPDATE evolution_proposals SET status = ?, approval_id = ?, updated_at = ? WHERE proposal_id = ? AND owner_id = ?',
      )
      .run(status, approvalId, updatedAt, proposalId, ownerId);
    return this.getProposal(proposalId, ownerId);
  }

  getBenchmarkCase(caseId: string, ownerId: string): EvolutionBenchmarkCaseRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_benchmark_cases WHERE case_id = ? AND owner_id = ?')
      .get(caseId, ownerId) as Record<string, unknown> | undefined;
    return row ? toBenchmarkCase(row) : null;
  }

  listBenchmarkCases(
    ownerId: string,
    options: { taskType?: string; activeOnly?: boolean; limit?: number } = {},
  ): EvolutionBenchmarkCaseRecord[] {
    const clauses = ['owner_id = ?'];
    const values: Array<string | number> = [ownerId];
    if (options.taskType) {
      clauses.push('task_type = ?');
      values.push(options.taskType);
    }
    if (options.activeOnly !== false) clauses.push('active = 1');
    values.push(Math.min(Math.max(options.limit ?? 200, 1), 1_000));
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_benchmark_cases
         WHERE ${clauses.join(' AND ')}
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toBenchmarkCase);
  }

  createBenchmarkCase(benchmarkCase: EvolutionBenchmarkCaseRecord): EvolutionBenchmarkCaseRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_benchmark_cases (
          case_id, owner_id, name, task_type, input_json, acceptance_criteria_json,
          scoring_rubric_json, guardrails_json, source, version, active, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        benchmarkCase.case_id,
        benchmarkCase.owner_id,
        benchmarkCase.name,
        benchmarkCase.task_type,
        JSON.stringify(benchmarkCase.input),
        JSON.stringify(benchmarkCase.acceptance_criteria),
        JSON.stringify(benchmarkCase.scoring_rubric),
        JSON.stringify(benchmarkCase.guardrails),
        benchmarkCase.source,
        benchmarkCase.version,
        benchmarkCase.active ? 1 : 0,
        benchmarkCase.created_at,
      );
    return this.getBenchmarkCase(benchmarkCase.case_id, benchmarkCase.owner_id)!;
  }

  getExperiment(experimentId: string, ownerId: string): EvolutionExperimentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_experiments WHERE experiment_id = ? AND owner_id = ?')
      .get(experimentId, ownerId) as Record<string, unknown> | undefined;
    return row ? toExperiment(row) : null;
  }

  getLatestExperimentForProposal(
    proposalId: string,
    ownerId: string,
  ): EvolutionExperimentRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM evolution_experiments
         WHERE proposal_id = ? AND owner_id = ?
         ORDER BY started_at DESC
         LIMIT 1`,
      )
      .get(proposalId, ownerId) as Record<string, unknown> | undefined;
    return row ? toExperiment(row) : null;
  }

  listExperiments(ownerId: string, limit = 100): EvolutionExperimentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_experiments
         WHERE owner_id = ?
         ORDER BY started_at DESC
         LIMIT ?`,
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toExperiment);
  }

  createExperiment(experiment: EvolutionExperimentRecord): EvolutionExperimentRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_experiments (
          experiment_id, proposal_id, owner_id, environment, baseline_snapshot_json,
          candidate_snapshot_json, benchmark_case_ids_json, metrics_json, guardrails_json,
          sample_size, confidence, result, artifact_path, artifact_hash, detail,
          started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        experiment.experiment_id,
        experiment.proposal_id,
        experiment.owner_id,
        experiment.environment,
        JSON.stringify(experiment.baseline_snapshot),
        JSON.stringify(experiment.candidate_snapshot),
        JSON.stringify(experiment.benchmark_case_ids),
        JSON.stringify(experiment.metrics),
        JSON.stringify(experiment.guardrails),
        experiment.sample_size,
        experiment.confidence,
        experiment.result,
        experiment.artifact_path,
        experiment.artifact_hash,
        experiment.detail,
        experiment.started_at,
        experiment.finished_at,
      );
    return this.getExperiment(experiment.experiment_id, experiment.owner_id)!;
  }

  updateExperiment(
    experimentId: string,
    ownerId: string,
    patch: {
      result: EvolutionExperimentResult;
      metrics: EvolutionExperimentMetrics | Record<string, unknown>;
      guardrails: EvolutionExperimentGuardrailSummary | Record<string, unknown>;
      confidence: number | null;
      artifactPath: string | null;
      artifactHash: string | null;
      detail: string;
      finishedAt: string | null;
    },
  ): EvolutionExperimentRecord | null {
    this.db
      .prepare(
        `UPDATE evolution_experiments SET
          metrics_json = ?, guardrails_json = ?, confidence = ?, result = ?,
          artifact_path = ?, artifact_hash = ?, detail = ?, finished_at = ?
         WHERE experiment_id = ? AND owner_id = ?`,
      )
      .run(
        JSON.stringify(patch.metrics),
        JSON.stringify(patch.guardrails),
        patch.confidence,
        patch.result,
        patch.artifactPath,
        patch.artifactHash,
        patch.detail,
        patch.finishedAt,
        experimentId,
        ownerId,
      );
    return this.getExperiment(experimentId, ownerId);
  }

  createExperimentResult(
    result: EvolutionExperimentResultRecord,
  ): EvolutionExperimentResultRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_experiment_results (
          result_id, experiment_id, case_id, baseline_output_json, candidate_output_json,
          baseline_score, candidate_score, guardrail_regression, detail, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        result.result_id,
        result.experiment_id,
        result.case_id,
        result.baseline_output === null ? null : JSON.stringify(result.baseline_output),
        result.candidate_output === null ? null : JSON.stringify(result.candidate_output),
        result.baseline_score,
        result.candidate_score,
        result.guardrail_regression ? 1 : 0,
        result.detail,
        result.created_at,
      );
    const row = this.db
      .prepare('SELECT * FROM evolution_experiment_results WHERE result_id = ?')
      .get(result.result_id) as Record<string, unknown> | undefined;
    return row ? toExperimentResult(row) : result;
  }

  listExperimentResults(
    experimentId: string,
    ownerId: string,
  ): EvolutionExperimentResultRecord[] {
    const rows = this.db
      .prepare(
        `SELECT r.* FROM evolution_experiment_results r
         JOIN evolution_experiments e ON e.experiment_id = r.experiment_id
         WHERE r.experiment_id = ? AND e.owner_id = ?
         ORDER BY r.created_at ASC`,
      )
      .all(experimentId, ownerId) as Record<string, unknown>[];
    return rows.map(toExperimentResult);
  }

  getApplication(applicationId: string, ownerId: string): EvolutionApplicationRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM evolution_applications WHERE application_id = ? AND owner_id = ?',
      )
      .get(applicationId, ownerId) as Record<string, unknown> | undefined;
    return row ? toApplication(row) : null;
  }

  listApplications(ownerId: string, limit = 100): EvolutionApplicationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_applications
         WHERE owner_id = ?
         ORDER BY applied_at DESC
         LIMIT ?`,
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toApplication);
  }

  createApplication(application: EvolutionApplicationRecord): EvolutionApplicationRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_applications (
          application_id, proposal_id, experiment_id, owner_id, applied_by, approved_by,
          approval_id, artifact_type, artifact_json, artifact_hash, rollback_artifact_json,
          monitor_window_hours, monitor_status, applied_at, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        application.application_id,
        application.proposal_id,
        application.experiment_id,
        application.owner_id,
        application.applied_by,
        application.approved_by,
        application.approval_id,
        application.artifact_type,
        JSON.stringify(application.artifact),
        application.artifact_hash,
        JSON.stringify(application.rollback_artifact),
        application.monitor_window_hours,
        application.monitor_status,
        application.applied_at,
        application.status,
      );
    return this.getApplication(application.application_id, application.owner_id)!;
  }

  updateApplicationState(
    applicationId: string,
    ownerId: string,
    patch: {
      status?: EvolutionApplicationRecord['status'];
      monitorStatus?: EvolutionApplicationRecord['monitor_status'];
    },
  ): EvolutionApplicationRecord | null {
    const clauses: string[] = [];
    const values: Array<string> = [];
    if (patch.status) {
      clauses.push('status = ?');
      values.push(patch.status);
    }
    if (patch.monitorStatus) {
      clauses.push('monitor_status = ?');
      values.push(patch.monitorStatus);
    }
    if (clauses.length > 0) {
      values.push(applicationId, ownerId);
      this.db
        .prepare(
          `UPDATE evolution_applications SET ${clauses.join(', ')}
           WHERE application_id = ? AND owner_id = ?`,
        )
        .run(...values);
    }
    return this.getApplication(applicationId, ownerId);
  }

  createMonitorCheck(check: EvolutionMonitorCheckRecord): EvolutionMonitorCheckRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_monitor_checks (
          check_id, application_id, owner_id, metric_key, baseline_value, observed_value,
          sample_size, status, detail, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        check.check_id,
        check.application_id,
        check.owner_id,
        check.metric_key,
        check.baseline_value,
        check.observed_value,
        check.sample_size,
        check.status,
        check.detail,
        check.checked_at,
      );
    const row = this.db
      .prepare(
        'SELECT * FROM evolution_monitor_checks WHERE check_id = ? AND owner_id = ?',
      )
      .get(check.check_id, check.owner_id) as Record<string, unknown> | undefined;
    return toMonitorCheck(row!);
  }

  listMonitorChecks(
    applicationId: string,
    ownerId: string,
    limit = 100,
  ): EvolutionMonitorCheckRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_monitor_checks
         WHERE application_id = ? AND owner_id = ?
         ORDER BY checked_at DESC
         LIMIT ?`,
      )
      .all(
        applicationId,
        ownerId,
        Math.min(Math.max(limit, 1), 500),
      ) as Record<string, unknown>[];
    return rows.map(toMonitorCheck);
  }

  listCapabilities(ownerId: string, limit = 100): EvolutionCapabilityRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_capabilities
         WHERE owner_id = ?
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toCapability);
  }

  getCapability(capabilityId: string, ownerId: string): EvolutionCapabilityRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM evolution_capabilities WHERE capability_id = ? AND owner_id = ?',
      )
      .get(capabilityId, ownerId) as Record<string, unknown> | undefined;
    return row ? toCapability(row) : null;
  }

  getCapabilityByKey(ownerId: string, key: string): EvolutionCapabilityRecord | null {
    const row = this.db
      .prepare('SELECT * FROM evolution_capabilities WHERE owner_id = ? AND key = ?')
      .get(ownerId, key) as Record<string, unknown> | undefined;
    return row ? toCapability(row) : null;
  }

  createCapability(capability: EvolutionCapabilityRecord): EvolutionCapabilityRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_capabilities (
          capability_id, owner_id, key, name, category, status, version, health,
          reliability, cost_basis, permissions_json, last_verified_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        capability.capability_id,
        capability.owner_id,
        capability.key,
        capability.name,
        capability.category,
        capability.status,
        capability.version,
        capability.health,
        capability.reliability,
        capability.cost_basis,
        JSON.stringify(capability.permissions),
        capability.last_verified_at,
        capability.created_at,
        capability.updated_at,
      );
    return this.getCapability(capability.capability_id, capability.owner_id)!;
  }

  updateCapability(
    capabilityId: string,
    ownerId: string,
    patch: {
      status?: EvolutionCapabilityRecord['status'];
      version?: number;
      health?: EvolutionCapabilityRecord['health'];
      reliability?: number | null;
      lastVerifiedAt?: string | null;
      updatedAt: string;
    },
  ): EvolutionCapabilityRecord | null {
    const clauses: string[] = [];
    const values: Array<string | number | null> = [];
    if (patch.status) {
      clauses.push('status = ?');
      values.push(patch.status);
    }
    if (patch.version !== undefined) {
      clauses.push('version = ?');
      values.push(patch.version);
    }
    if (patch.health) {
      clauses.push('health = ?');
      values.push(patch.health);
    }
    if (patch.reliability !== undefined) {
      clauses.push('reliability = ?');
      values.push(patch.reliability);
    }
    if (patch.lastVerifiedAt !== undefined) {
      clauses.push('last_verified_at = ?');
      values.push(patch.lastVerifiedAt);
    }
    clauses.push('updated_at = ?');
    values.push(patch.updatedAt);
    values.push(capabilityId, ownerId);
    this.db
      .prepare(
        `UPDATE evolution_capabilities SET ${clauses.join(', ')}
         WHERE capability_id = ? AND owner_id = ?`,
      )
      .run(...values);
    return this.getCapability(capabilityId, ownerId);
  }

  listCapabilityVersions(
    capabilityId: string,
    ownerId: string,
  ): EvolutionCapabilityVersionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT v.* FROM evolution_capability_versions v
         JOIN evolution_capabilities c ON c.capability_id = v.capability_id
         WHERE v.capability_id = ? AND c.owner_id = ?
         ORDER BY v.version DESC`,
      )
      .all(capabilityId, ownerId) as Record<string, unknown>[];
    return rows.map(toCapabilityVersion);
  }

  getCapabilityVersion(
    versionId: string,
    capabilityId: string,
    ownerId: string,
  ): EvolutionCapabilityVersionRecord | null {
    const row = this.db
      .prepare(
        `SELECT v.* FROM evolution_capability_versions v
         JOIN evolution_capabilities c ON c.capability_id = v.capability_id
         WHERE v.version_id = ? AND v.capability_id = ? AND c.owner_id = ?`,
      )
      .get(versionId, capabilityId, ownerId) as Record<string, unknown> | undefined;
    return row ? toCapabilityVersion(row) : null;
  }

  createCapabilityVersion(
    version: EvolutionCapabilityVersionRecord,
  ): EvolutionCapabilityVersionRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_capability_versions (
          version_id, capability_id, version, definition_json, benchmark_score,
          benchmark_sample_size, benchmark_measured_at, status, approved_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        version.version_id,
        version.capability_id,
        version.version,
        JSON.stringify(version.definition),
        version.benchmark_score,
        version.benchmark_sample_size,
        version.benchmark_measured_at,
        version.status,
        version.approved_by,
        version.created_at,
      );
    return this.getCapabilityVersion(
      version.version_id,
      version.capability_id,
      this.getCapabilityOwner(version.capability_id),
    )!;
  }

  updateCapabilityVersion(
    versionId: string,
    capabilityId: string,
    ownerId: string,
    patch: {
      status?: EvolutionCapabilityVersionRecord['status'];
      approvedBy?: string | null;
      benchmarkScore?: number | null;
      benchmarkSampleSize?: number | null;
      benchmarkMeasuredAt?: string | null;
    },
  ): EvolutionCapabilityVersionRecord | null {
    const clauses: string[] = [];
    const values: Array<string | number | null> = [];
    if (patch.status) {
      clauses.push('status = ?');
      values.push(patch.status);
    }
    if (patch.approvedBy !== undefined) {
      clauses.push('approved_by = ?');
      values.push(patch.approvedBy);
    }
    if (patch.benchmarkScore !== undefined) {
      clauses.push('benchmark_score = ?');
      values.push(patch.benchmarkScore);
    }
    if (patch.benchmarkSampleSize !== undefined) {
      clauses.push('benchmark_sample_size = ?');
      values.push(patch.benchmarkSampleSize);
    }
    if (patch.benchmarkMeasuredAt !== undefined) {
      clauses.push('benchmark_measured_at = ?');
      values.push(patch.benchmarkMeasuredAt);
    }
    if (clauses.length > 0) {
      values.push(versionId, capabilityId);
      this.db
        .prepare(
          `UPDATE evolution_capability_versions SET ${clauses.join(', ')}
           WHERE version_id = ? AND capability_id = ?`,
        )
        .run(...values);
    }
    return this.getCapabilityVersion(versionId, capabilityId, ownerId);
  }

  listModelPerformance(
    ownerId: string,
    options: { modelId?: string; taskType?: string; limit?: number } = {},
  ): EvolutionModelPerformanceRecord[] {
    const clauses = ['owner_id = ?'];
    const values: Array<string | number> = [ownerId];
    if (options.modelId) {
      clauses.push('model_id = ?');
      values.push(options.modelId);
    }
    if (options.taskType) {
      clauses.push('task_type = ?');
      values.push(options.taskType);
    }
    values.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_model_performance
         WHERE ${clauses.join(' AND ')}
         ORDER BY last_evaluated_at DESC
         LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toModelPerformance);
  }

  getModelPerformance(
    ownerId: string,
    modelId: string,
    taskType: string,
  ): EvolutionModelPerformanceRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM evolution_model_performance
         WHERE owner_id = ? AND model_id = ? AND task_type = ?`,
      )
      .get(ownerId, modelId, taskType) as Record<string, unknown> | undefined;
    return row ? toModelPerformance(row) : null;
  }

  upsertModelPerformance(
    performance: EvolutionModelPerformanceRecord,
  ): EvolutionModelPerformanceRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_model_performance (
          performance_id, owner_id, model_id, task_type, sample_size, success_count,
          failure_count, success_rate, avg_latency_ms, avg_cost_basis, quality_score,
          last_evaluated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, model_id, task_type) DO UPDATE SET
          sample_size = excluded.sample_size,
          success_count = excluded.success_count,
          failure_count = excluded.failure_count,
          success_rate = excluded.success_rate,
          avg_latency_ms = excluded.avg_latency_ms,
          avg_cost_basis = excluded.avg_cost_basis,
          quality_score = excluded.quality_score,
          last_evaluated_at = excluded.last_evaluated_at`,
      )
      .run(
        performance.performance_id,
        performance.owner_id,
        performance.model_id,
        performance.task_type,
        performance.sample_size,
        performance.success_count,
        performance.failure_count,
        performance.success_rate,
        performance.avg_latency_ms,
        performance.avg_cost_basis,
        performance.quality_score,
        performance.last_evaluated_at,
      );
    return this.getModelPerformance(
      performance.owner_id,
      performance.model_id,
      performance.task_type,
    )!;
  }

  listAgentVersions(
    ownerId: string,
    options: { agentId?: string; limit?: number } = {},
  ): EvolutionAgentVersionRecord[] {
    const clauses = ['owner_id = ?'];
    const values: Array<string | number> = [ownerId];
    if (options.agentId) {
      clauses.push('agent_id = ?');
      values.push(options.agentId);
    }
    values.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    const rows = this.db
      .prepare(
        `SELECT * FROM evolution_agent_versions
         WHERE ${clauses.join(' AND ')}
         ORDER BY version DESC
         LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toAgentVersion);
  }

  getAgentVersion(agentVersionId: string, ownerId: string): EvolutionAgentVersionRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM evolution_agent_versions WHERE agent_version_id = ? AND owner_id = ?',
      )
      .get(agentVersionId, ownerId) as Record<string, unknown> | undefined;
    return row ? toAgentVersion(row) : null;
  }

  createAgentVersion(version: EvolutionAgentVersionRecord): EvolutionAgentVersionRecord {
    this.db
      .prepare(
        `INSERT INTO evolution_agent_versions (
          agent_version_id, owner_id, agent_id, version, definition_json, benchmark_score,
          benchmark_sample_size, benchmark_measured_at, status, approved_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        version.agent_version_id,
        version.owner_id,
        version.agent_id,
        version.version,
        JSON.stringify(version.definition),
        version.benchmark_score,
        version.benchmark_sample_size,
        version.benchmark_measured_at,
        version.status,
        version.approved_by,
        version.created_at,
      );
    return this.getAgentVersion(version.agent_version_id, version.owner_id)!;
  }

  updateAgentVersion(
    agentVersionId: string,
    ownerId: string,
    patch: {
      status?: EvolutionAgentVersionRecord['status'];
      approvedBy?: string | null;
      benchmarkScore?: number | null;
      benchmarkSampleSize?: number | null;
      benchmarkMeasuredAt?: string | null;
    },
  ): EvolutionAgentVersionRecord | null {
    const clauses: string[] = [];
    const values: Array<string | number | null> = [];
    if (patch.status) {
      clauses.push('status = ?');
      values.push(patch.status);
    }
    if (patch.approvedBy !== undefined) {
      clauses.push('approved_by = ?');
      values.push(patch.approvedBy);
    }
    if (patch.benchmarkScore !== undefined) {
      clauses.push('benchmark_score = ?');
      values.push(patch.benchmarkScore);
    }
    if (patch.benchmarkSampleSize !== undefined) {
      clauses.push('benchmark_sample_size = ?');
      values.push(patch.benchmarkSampleSize);
    }
    if (patch.benchmarkMeasuredAt !== undefined) {
      clauses.push('benchmark_measured_at = ?');
      values.push(patch.benchmarkMeasuredAt);
    }
    if (clauses.length > 0) {
      values.push(agentVersionId, ownerId);
      this.db
        .prepare(
          `UPDATE evolution_agent_versions SET ${clauses.join(', ')}
           WHERE agent_version_id = ? AND owner_id = ?`,
        )
        .run(...values);
    }
    return this.getAgentVersion(agentVersionId, ownerId);
  }

  private getCapabilityOwner(capabilityId: string): string {
    const row = this.db
      .prepare('SELECT owner_id FROM evolution_capabilities WHERE capability_id = ?')
      .get(capabilityId) as { owner_id: string } | undefined;
    if (!row) throw new Error(`Evolution capability "${capabilityId}" was not found.`);
    return row.owner_id;
  }
}
