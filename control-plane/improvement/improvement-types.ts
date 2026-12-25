export type ImprovementRiskLevel = 'low' | 'medium' | 'high';

export const IMPROVEMENT_CHANGE_CLASSES = [
  'prompt',
  'skill',
  'cadence',
  'config',
  'workflow',
  'code',
  'production',
  'publishing',
  'money',
  'credentials',
  'governance',
] as const;

export type ImprovementChangeClass = (typeof IMPROVEMENT_CHANGE_CLASSES)[number];

export const STANDING_POLICY_CHANGE_CLASSES = [
  'prompt',
  'skill',
  'cadence',
  'config',
] as const;

export const SENSITIVE_CHANGE_CLASSES: ReadonlySet<ImprovementChangeClass> = new Set([
  'production',
  'publishing',
  'money',
  'credentials',
  'governance',
]);

export type ImprovementReviewType = 'qa' | 'security' | 'owner';
export type ImprovementReviewDecision = 'approve' | 'reject' | 'request_changes';

export interface ImprovementProposalRecord {
  proposal_id: string;
  owner_id: string;
  title: string;
  problem: string;
  evidence: Array<Record<string, unknown>>;
  proposed_change: string;
  risk_level: ImprovementRiskLevel;
  change_class: ImprovementChangeClass;
  status: 'proposed' | 'experimenting' | 'approved' | 'rejected' | 'applied' | 'rolled_back';
  created_by: string;
  dedupe_key: string | null;
  likely_cause: string;
  test_plan: string;
  rollback_plan: string;
  source: string;
  created_at: string;
  updated_at: string;
}

export interface ImprovementExperimentCaseRecord {
  case_id: string;
  baseline_score: number;
  candidate_score: number;
  guardrail_regression: boolean;
}

export interface ExperimentRecord {
  experiment_id: string;
  proposal_id: string;
  baseline_score: number | null;
  candidate_score: number | null;
  sample_size: number;
  confidence: number | null;
  guardrail_regression: boolean;
  business_kpi_regression?: boolean;
  cases?: ImprovementExperimentCaseRecord[];
  result: 'pending' | 'passed' | 'failed';
  detail: string;
  created_at: string;
}

export interface ImprovementReviewRecord {
  review_id: string;
  proposal_id: string;
  owner_id: string;
  review_type: ImprovementReviewType;
  reviewer_id: string;
  reviewer_actor_type: string;
  decision: ImprovementReviewDecision;
  reason: string;
  artifact_hash: string | null;
  created_at: string;
}

export interface ImprovementStandingPolicyRecord {
  policy_id: string;
  owner_id: string;
  name: string;
  change_classes: ImprovementChangeClass[];
  max_risk: 'low';
  max_applications: number;
  applications_used: number;
  enabled: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

export interface ImprovementMonitorCheckRecord {
  check_id: string;
  application_id: string;
  owner_id: string;
  metric_key: string;
  baseline_value: number | null;
  observed_value: number | null;
  sample_size: number;
  status: 'pending' | 'passed' | 'regressed' | 'inconclusive';
  detail: string;
  checked_at: string;
}

export interface ChangeApplicationRecord {
  application_id: string;
  proposal_id: string;
  applied_by: string;
  approved_by: string;
  standing_policy_id: string | null;
  artifact_hash: string | null;
  candidate_artifact: Record<string, unknown> | null;
  rollback_artifact: Record<string, unknown>;
  monitor_window_hours: number;
  auto_rollback_on_regression: boolean;
  monitor_status: 'pending' | 'monitoring' | 'verified' | 'regressed';
  applied_at: string;
  status: 'applied' | 'rolled_back';
}

export interface RollbackRecord {
  rollback_id: string;
  application_id: string;
  reason: string;
  actor_id: string;
  created_at: string;
}

export type ImprovementFailureSignalKind =
  | 'failed_mission'
  | 'repeated_retries'
  | 'rejected_approval'
  | 'sla_breach'
  | 'underperforming_content';

export interface ImprovementFailureSignal {
  signal_id: string;
  kind: ImprovementFailureSignalKind;
  title: string;
  detail: string;
  severity: 'low' | 'medium' | 'high';
  evidence: Array<Record<string, unknown>>;
  occurred_at: string;
}

export interface ImprovementSignalReader {
  listFailureSignals(ownerId: string, since: string, limit: number): ImprovementFailureSignal[];
}

export interface ImprovementStore {
  close(): void;
  createProposal(proposal: ImprovementProposalRecord): ImprovementProposalRecord;
  getProposal(proposalId: string, ownerId: string): ImprovementProposalRecord | null;
  getProposalByDedupeKey(ownerId: string, dedupeKey: string): ImprovementProposalRecord | null;
  listProposals(ownerId: string, limit?: number): ImprovementProposalRecord[];
  updateProposalStatus(
    proposalId: string,
    ownerId: string,
    status: ImprovementProposalRecord['status'],
    updatedAt: string,
  ): ImprovementProposalRecord | null;
  createExperiment(experiment: ExperimentRecord): ExperimentRecord;
  latestExperiment(proposalId: string): ExperimentRecord | null;
  listExperiments(proposalId: string): ExperimentRecord[];
  createReview(review: ImprovementReviewRecord): ImprovementReviewRecord;
  listReviews(proposalId: string, ownerId: string, limit?: number): ImprovementReviewRecord[];
  createStandingPolicy(policy: ImprovementStandingPolicyRecord): ImprovementStandingPolicyRecord;
  getStandingPolicy(policyId: string, ownerId: string): ImprovementStandingPolicyRecord | null;
  listStandingPolicies(ownerId: string, limit?: number): ImprovementStandingPolicyRecord[];
  updateStandingPolicy(
    policyId: string,
    ownerId: string,
    patch: { enabled?: boolean; applicationsUsed?: number },
    updatedAt: string,
  ): ImprovementStandingPolicyRecord | null;
  createApplication(application: ChangeApplicationRecord): ChangeApplicationRecord;
  getApplication(applicationId: string, ownerId: string): ChangeApplicationRecord | null;
  updateApplicationStatus(
    applicationId: string,
    ownerId: string,
    status: ChangeApplicationRecord['status'],
  ): ChangeApplicationRecord | null;
  updateApplicationMonitor(
    applicationId: string,
    ownerId: string,
    monitorStatus: ChangeApplicationRecord['monitor_status'],
  ): ChangeApplicationRecord | null;
  createRollback(rollback: RollbackRecord): RollbackRecord;
  createMonitorCheck(check: ImprovementMonitorCheckRecord): ImprovementMonitorCheckRecord;
  listMonitorChecks(
    applicationId: string,
    ownerId: string,
    limit?: number,
  ): ImprovementMonitorCheckRecord[];
}
