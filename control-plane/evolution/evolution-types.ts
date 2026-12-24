import type { ApprovalRecord } from '../../core/approvals/index.ts';
import type { AuditLogger } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';

export type EvolutionSignalSourceType =
  | 'agent_run'
  | 'mission_step'
  | 'tool_invocation'
  | 'model';

export type EvolutionSignalSeverity = 'low' | 'medium' | 'high' | 'critical';
export type EvolutionSignalStatus = 'open' | 'acknowledged' | 'resolved' | 'dismissed';

export interface EvolutionSignalRecord {
  signal_id: string;
  owner_id: string;
  source_type: EvolutionSignalSourceType;
  source_id: string;
  metric_key: string;
  title: string;
  detail: string;
  severity: EvolutionSignalSeverity;
  observed_value: number | null;
  baseline_value: number | null;
  sample_size: number;
  evidence: Record<string, unknown>;
  dedupe_key: string;
  detected_at: string;
  status: EvolutionSignalStatus;
  created_at: string;
  updated_at: string;
}

export interface EvolutionAgentRunSource {
  run_id: string;
  agent_id: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  finished_at: string | null;
}

export interface EvolutionToolInvocationSource {
  invocation_id: string;
  run_id: string | null;
  tool_name: string;
  status: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}

export interface EvolutionMissionStepSource {
  step_id: string;
  mission_id: string;
  agent_id: string;
  department: string;
  error_code: string | null;
  error_message: string | null;
  updated_at: string;
}

export interface EvolutionSourceReader {
  listAgentRuns(ownerId: string, since: string, limit?: number): EvolutionAgentRunSource[];
  listToolInvocations(
    ownerId: string,
    since: string,
    limit?: number,
  ): EvolutionToolInvocationSource[];
  listMissionStepFailures(
    ownerId: string,
    since: string,
    limit?: number,
  ): EvolutionMissionStepSource[];
}

export interface EvolutionSignalCounts {
  open: number;
  acknowledged: number;
  resolved: number;
  dismissed: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  total: number;
}

export interface EvolutionSourceCount {
  source_type: EvolutionSignalSourceType;
  count: number;
}

export interface EvolutionOverview {
  generated_at: string;
  phase: 'phase_1_sensing';
  read_only: true;
  window_hours: number;
  counts: EvolutionSignalCounts;
  sources: EvolutionSourceCount[];
  last_sense_at: string | null;
  recent_signals: EvolutionSignalRecord[];
}

export interface EvolutionSenseResult {
  window_hours: number;
  window_start: string;
  window_end: string;
  created: number;
  updated: number;
  signals: EvolutionSignalRecord[];
}

export type EvolutionFindingStatus = 'open' | 'planned' | 'dismissed';

export interface EvolutionFindingRecord {
  finding_id: string;
  signal_id: string;
  owner_id: string;
  title: string;
  root_cause: string;
  confidence: number;
  affected_capability: string | null;
  evidence: Record<string, unknown>;
  recommended_investigation: string;
  status: EvolutionFindingStatus;
  created_at: string;
  updated_at: string;
}

export type EvolutionProposalStatus =
  | 'proposed'
  | 'experimenting'
  | 'evaluated'
  | 'awaiting_approval'
  | 'approved'
  | 'applied'
  | 'monitoring'
  | 'verified'
  | 'rejected'
  | 'rolled_back'
  | 'monitor_failed';

export interface EvolutionProposalRecord {
  proposal_id: string;
  owner_id: string;
  finding_id: string | null;
  legacy_proposal_id: string | null;
  title: string;
  problem: string;
  evidence: Array<Record<string, unknown>>;
  proposed_change: string;
  expected_benefit: Record<string, unknown>;
  experiment_plan: Record<string, unknown>;
  rollback_plan: Record<string, unknown>;
  risk_level: 'low' | 'medium' | 'high';
  cost_basis: string | null;
  status: EvolutionProposalStatus;
  approval_id: string | null;
  created_at: string;
  updated_at: string;
}

export type EvolutionBenchmarkTestCommand = 'node --test' | 'python -m unittest' | 'pytest';

export interface EvolutionBenchmarkFile {
  path: string;
  content: string;
}

export interface EvolutionBenchmarkCaseInput {
  files: EvolutionBenchmarkFile[];
  test_command: EvolutionBenchmarkTestCommand;
}

export interface EvolutionBenchmarkGuardrails {
  max_duration_ms?: number;
  forbidden_output_patterns?: string[];
  require_baseline_pass?: boolean;
}

export interface EvolutionBenchmarkCaseRecord {
  case_id: string;
  owner_id: string;
  name: string;
  task_type: string;
  input: EvolutionBenchmarkCaseInput;
  acceptance_criteria: string[];
  scoring_rubric: Record<string, unknown>;
  guardrails: EvolutionBenchmarkGuardrails;
  source: string;
  version: number;
  active: boolean;
  created_at: string;
}

export interface EvolutionExperimentVariant {
  files: EvolutionBenchmarkFile[];
  test_command?: EvolutionBenchmarkTestCommand;
}

export interface EvolutionExperimentInput {
  benchmark_case_ids?: string[];
  task_type?: string;
  baseline: EvolutionExperimentVariant;
  candidate: EvolutionExperimentVariant;
  min_sample_size?: number;
  min_confidence?: number;
  timeout_ms?: number;
}

export type EvolutionExperimentResult = 'pending' | 'passed' | 'failed' | 'rejected';

export interface EvolutionExperimentMetrics {
  target_metric: 'pass_rate';
  baseline_pass_rate: number;
  candidate_pass_rate: number;
  wins: number;
  losses: number;
  ties: number;
  baseline_failures: number;
  baseline_avg_duration_ms: number;
  candidate_avg_duration_ms: number;
  min_sample_size: number;
  min_confidence: number;
}

export interface EvolutionExperimentGuardrailSummary {
  regression: boolean;
  reasons: string[];
}

export interface EvolutionExperimentRecord {
  experiment_id: string;
  proposal_id: string;
  owner_id: string;
  environment: 'sandbox';
  baseline_snapshot: Record<string, unknown>;
  candidate_snapshot: Record<string, unknown>;
  benchmark_case_ids: string[];
  metrics: EvolutionExperimentMetrics | Record<string, unknown>;
  guardrails: EvolutionExperimentGuardrailSummary | Record<string, unknown>;
  sample_size: number;
  confidence: number | null;
  result: EvolutionExperimentResult;
  artifact_path: string | null;
  artifact_hash: string | null;
  detail: string;
  started_at: string;
  finished_at: string | null;
}

export interface EvolutionExperimentResultRecord {
  result_id: string;
  experiment_id: string;
  case_id: string;
  baseline_output: Record<string, unknown> | null;
  candidate_output: Record<string, unknown> | null;
  baseline_score: number | null;
  candidate_score: number | null;
  guardrail_regression: boolean;
  detail: string;
  created_at: string;
}

export type EvolutionApplicationStatus = 'applied' | 'rolled_back';
export type EvolutionMonitorStatus = 'pending' | 'monitoring' | 'verified' | 'regressed';
export type EvolutionMonitorCheckStatus = 'pending' | 'passed' | 'regressed' | 'inconclusive';

export interface EvolutionApplicationRecord {
  application_id: string;
  proposal_id: string;
  experiment_id: string;
  owner_id: string;
  applied_by: string;
  approved_by: string;
  approval_id: string;
  artifact_type: string;
  artifact: Record<string, unknown>;
  artifact_hash: string;
  rollback_artifact: Record<string, unknown>;
  monitor_window_hours: number;
  monitor_status: EvolutionMonitorStatus;
  applied_at: string;
  status: EvolutionApplicationStatus;
}

export interface EvolutionMonitorCheckRecord {
  check_id: string;
  application_id: string;
  owner_id: string;
  metric_key: string;
  baseline_value: number | null;
  observed_value: number | null;
  sample_size: number;
  status: EvolutionMonitorCheckStatus;
  detail: string;
  checked_at: string;
}

export interface EvolutionApplicationDetail {
  application: EvolutionApplicationRecord;
  proposal: EvolutionProposalRecord | null;
  experiment: EvolutionExperimentRecord | null;
  monitor_checks: EvolutionMonitorCheckRecord[];
}

export type EvolutionCapabilityCategory =
  | 'reasoning'
  | 'tool'
  | 'integration'
  | 'agent'
  | 'workflow';

export type EvolutionCapabilityStatus =
  | 'proposed'
  | 'experimental'
  | 'active'
  | 'degraded'
  | 'retired';

export type EvolutionCapabilityHealth = 'unknown' | 'healthy' | 'degraded' | 'failing';

export type EvolutionCapabilityVersionStatus =
  | 'draft'
  | 'benchmarked'
  | 'approved'
  | 'active'
  | 'retired';

export interface EvolutionCapabilityRecord {
  capability_id: string;
  owner_id: string;
  key: string;
  name: string;
  category: EvolutionCapabilityCategory;
  status: EvolutionCapabilityStatus;
  version: number;
  health: EvolutionCapabilityHealth;
  reliability: number | null;
  cost_basis: string | null;
  permissions: string[];
  last_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvolutionCapabilityVersionRecord {
  version_id: string;
  capability_id: string;
  version: number;
  definition: Record<string, unknown>;
  benchmark_score: number | null;
  benchmark_sample_size: number | null;
  benchmark_measured_at: string | null;
  status: EvolutionCapabilityVersionStatus;
  approved_by: string | null;
  created_at: string;
}

export interface EvolutionCapabilityDetail {
  capability: EvolutionCapabilityRecord;
  versions: EvolutionCapabilityVersionRecord[];
}

export interface EvolutionCapabilityPromotionResult {
  capability: EvolutionCapabilityRecord;
  version: EvolutionCapabilityVersionRecord;
  retired_version_ids: string[];
}

export interface EvolutionModelPerformanceRecord {
  performance_id: string;
  owner_id: string;
  model_id: string;
  task_type: string;
  sample_size: number;
  success_count: number;
  failure_count: number;
  success_rate: number;
  avg_latency_ms: number | null;
  avg_cost_basis: string | null;
  quality_score: number | null;
  last_evaluated_at: string;
}

export type EvolutionAgentVersionStatus =
  | 'draft'
  | 'benchmarked'
  | 'approved'
  | 'active'
  | 'retired';

export interface EvolutionAgentVersionRecord {
  agent_version_id: string;
  owner_id: string;
  agent_id: string;
  version: number;
  definition: Record<string, unknown>;
  benchmark_score: number | null;
  benchmark_sample_size: number | null;
  benchmark_measured_at: string | null;
  status: EvolutionAgentVersionStatus;
  approved_by: string | null;
  created_at: string;
}

export interface EvolutionAgentVersionPromotionResult {
  agent_version: EvolutionAgentVersionRecord;
  retired_version_ids: string[];
}

export interface EvolutionRoutingPerformance {
  model_id: string;
  task_type: string;
  score: number;
  sample_size: number;
  success_rate: number;
  quality_score: number | null;
}

export interface EvolutionApprovalRequestResult {
  approval: ApprovalRecord;
  proposal: EvolutionProposalRecord;
}

export interface EvolutionApplyResult {
  application: EvolutionApplicationRecord;
  proposal: EvolutionProposalRecord;
}

export interface EvolutionMonitorResult {
  application: EvolutionApplicationRecord;
  proposal: EvolutionProposalRecord;
  check: EvolutionMonitorCheckRecord;
  rolled_back: boolean;
}

export interface EvolutionRollbackResult {
  application: EvolutionApplicationRecord;
  proposal: EvolutionProposalRecord;
  reason: string;
}

export interface EvolutionAnalysisResult {
  findings_created: number;
  findings_updated: number;
  findings: EvolutionFindingRecord[];
}

export interface EvolutionExperimentRunResult {
  experiment: EvolutionExperimentRecord;
  results: EvolutionExperimentResultRecord[];
  proposal: EvolutionProposalRecord;
}

export interface EvolutionStore extends EvolutionSourceReader {
  close(): void;
  getSignal(signalId: string, ownerId: string): EvolutionSignalRecord | null;
  getSignalByDedupe(ownerId: string, dedupeKey: string): EvolutionSignalRecord | null;
  listSignals(
    ownerId: string,
    options?: {
      status?: EvolutionSignalStatus;
      severity?: EvolutionSignalSeverity;
      metricKey?: string;
      since?: string;
      limit?: number;
    },
  ): EvolutionSignalRecord[];
  upsertSignal(signal: EvolutionSignalRecord): EvolutionSignalRecord;
  updateSignalStatus(
    signalId: string,
    ownerId: string,
    status: EvolutionSignalStatus,
    updatedAt: string,
  ): EvolutionSignalRecord | null;
  countSignals(ownerId: string): EvolutionSignalCounts;
  listSourceCounts(ownerId: string): EvolutionSourceCount[];
  lastSenseAt(ownerId: string): string | null;

  getFinding(findingId: string, ownerId: string): EvolutionFindingRecord | null;
  getFindingBySignal(ownerId: string, signalId: string): EvolutionFindingRecord | null;
  listFindings(
    ownerId: string,
    options?: { status?: EvolutionFindingStatus; limit?: number },
  ): EvolutionFindingRecord[];
  createFinding(finding: EvolutionFindingRecord): EvolutionFindingRecord;
  updateFindingStatus(
    findingId: string,
    ownerId: string,
    status: EvolutionFindingStatus,
    updatedAt: string,
  ): EvolutionFindingRecord | null;

  getProposal(proposalId: string, ownerId: string): EvolutionProposalRecord | null;
  listProposals(
    ownerId: string,
    options?: { status?: EvolutionProposalStatus; limit?: number },
  ): EvolutionProposalRecord[];
  createProposal(proposal: EvolutionProposalRecord): EvolutionProposalRecord;
  updateProposalStatus(
    proposalId: string,
    ownerId: string,
    status: EvolutionProposalStatus,
    updatedAt: string,
  ): EvolutionProposalRecord | null;
  updateProposalApproval(
    proposalId: string,
    ownerId: string,
    status: EvolutionProposalStatus,
    approvalId: string,
    updatedAt: string,
  ): EvolutionProposalRecord | null;

  getBenchmarkCase(caseId: string, ownerId: string): EvolutionBenchmarkCaseRecord | null;
  listBenchmarkCases(
    ownerId: string,
    options?: { taskType?: string; activeOnly?: boolean; limit?: number },
  ): EvolutionBenchmarkCaseRecord[];
  createBenchmarkCase(benchmarkCase: EvolutionBenchmarkCaseRecord): EvolutionBenchmarkCaseRecord;

  getExperiment(experimentId: string, ownerId: string): EvolutionExperimentRecord | null;
  getLatestExperimentForProposal(
    proposalId: string,
    ownerId: string,
  ): EvolutionExperimentRecord | null;
  listExperiments(ownerId: string, limit?: number): EvolutionExperimentRecord[];
  createExperiment(experiment: EvolutionExperimentRecord): EvolutionExperimentRecord;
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
  ): EvolutionExperimentRecord | null;
  createExperimentResult(
    result: EvolutionExperimentResultRecord,
  ): EvolutionExperimentResultRecord;
  listExperimentResults(experimentId: string, ownerId: string): EvolutionExperimentResultRecord[];

  getApplication(applicationId: string, ownerId: string): EvolutionApplicationRecord | null;
  listApplications(ownerId: string, limit?: number): EvolutionApplicationRecord[];
  createApplication(application: EvolutionApplicationRecord): EvolutionApplicationRecord;
  updateApplicationState(
    applicationId: string,
    ownerId: string,
    patch: {
      status?: EvolutionApplicationStatus;
      monitorStatus?: EvolutionMonitorStatus;
    },
  ): EvolutionApplicationRecord | null;
  createMonitorCheck(check: EvolutionMonitorCheckRecord): EvolutionMonitorCheckRecord;
  listMonitorChecks(
    applicationId: string,
    ownerId: string,
    limit?: number,
  ): EvolutionMonitorCheckRecord[];

  listCapabilities(ownerId: string, limit?: number): EvolutionCapabilityRecord[];
  getCapability(capabilityId: string, ownerId: string): EvolutionCapabilityRecord | null;
  getCapabilityByKey(ownerId: string, key: string): EvolutionCapabilityRecord | null;
  createCapability(capability: EvolutionCapabilityRecord): EvolutionCapabilityRecord;
  updateCapability(
    capabilityId: string,
    ownerId: string,
    patch: {
      status?: EvolutionCapabilityStatus;
      version?: number;
      health?: EvolutionCapabilityHealth;
      reliability?: number | null;
      lastVerifiedAt?: string | null;
      updatedAt: string;
    },
  ): EvolutionCapabilityRecord | null;
  listCapabilityVersions(
    capabilityId: string,
    ownerId: string,
  ): EvolutionCapabilityVersionRecord[];
  getCapabilityVersion(
    versionId: string,
    capabilityId: string,
    ownerId: string,
  ): EvolutionCapabilityVersionRecord | null;
  createCapabilityVersion(
    version: EvolutionCapabilityVersionRecord,
  ): EvolutionCapabilityVersionRecord;
  updateCapabilityVersion(
    versionId: string,
    capabilityId: string,
    ownerId: string,
    patch: {
      status?: EvolutionCapabilityVersionStatus;
      approvedBy?: string | null;
      benchmarkScore?: number | null;
      benchmarkSampleSize?: number | null;
      benchmarkMeasuredAt?: string | null;
    },
  ): EvolutionCapabilityVersionRecord | null;

  listModelPerformance(
    ownerId: string,
    options?: { modelId?: string; taskType?: string; limit?: number },
  ): EvolutionModelPerformanceRecord[];
  getModelPerformance(
    ownerId: string,
    modelId: string,
    taskType: string,
  ): EvolutionModelPerformanceRecord | null;
  upsertModelPerformance(
    performance: EvolutionModelPerformanceRecord,
  ): EvolutionModelPerformanceRecord;

  listAgentVersions(
    ownerId: string,
    options?: { agentId?: string; limit?: number },
  ): EvolutionAgentVersionRecord[];
  getAgentVersion(agentVersionId: string, ownerId: string): EvolutionAgentVersionRecord | null;
  createAgentVersion(version: EvolutionAgentVersionRecord): EvolutionAgentVersionRecord;
  updateAgentVersion(
    agentVersionId: string,
    ownerId: string,
    patch: {
      status?: EvolutionAgentVersionStatus;
      approvedBy?: string | null;
      benchmarkScore?: number | null;
      benchmarkSampleSize?: number | null;
      benchmarkMeasuredAt?: string | null;
    },
  ): EvolutionAgentVersionRecord | null;
}

export interface EvolutionContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export interface EvolutionServiceOptions {
  store: EvolutionStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  windowHours?: number;
  minSamples?: number;
  minFailures?: number;
}
