import type { PolicyActor } from '../../core/policy/index.ts';

export const ASSURANCE_RESPONSIBILITIES = [
  'architecture',
  'frontend',
  'backend',
  'security',
  'payments',
  'reliability',
  'quality',
  'production',
] as const;

export type AssuranceResponsibility = (typeof ASSURANCE_RESPONSIBILITIES)[number];

export const ASSURANCE_EVIDENCE_STATUSES = [
  'implemented',
  'tested_passed',
  'tested_failed',
  'not_tested',
  'blocked',
  'awaiting_approval',
] as const;

export type AssuranceEvidenceStatus = (typeof ASSURANCE_EVIDENCE_STATUSES)[number];

export const ASSURANCE_RELEASE_STATUSES = [
  'draft',
  'blocked',
  'ready',
  'awaiting_owner',
  'approved',
  'rejected',
] as const;

export type AssuranceReleaseStatus = (typeof ASSURANCE_RELEASE_STATUSES)[number];

export const ASSURANCE_TARGET_ENVIRONMENTS = ['staging', 'production'] as const;
export type AssuranceTargetEnvironment = (typeof ASSURANCE_TARGET_ENVIRONMENTS)[number];

export interface AssuranceScope {
  has_frontend: boolean;
  has_backend: boolean;
  handles_payments: boolean;
  handles_personal_data: boolean;
  public_facing: boolean;
}

export interface AssuranceTestResult {
  executed: boolean;
  command: string;
  exit_code: number;
  passed: number;
  failed: number;
  skipped: number;
  duration_ms: number;
  environment: string;
}

export interface AssuranceEvidenceInput {
  responsibility: AssuranceResponsibility;
  title: string;
  status: AssuranceEvidenceStatus;
  produced_by: string;
  reviewed_by?: string | null;
  evidence_refs: string[];
  test_result?: AssuranceTestResult | null;
  checks?: Record<string, boolean>;
  details?: Record<string, unknown>;
}

export interface AssuranceEvidenceRecord extends AssuranceEvidenceInput {
  evidence_id: string;
  release_id: string;
  owner_id: string;
  reviewed_by: string | null;
  test_result: AssuranceTestResult | null;
  checks: Record<string, boolean>;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AssuranceReleaseInput {
  product_id: string;
  project_id?: string | null;
  mission_id?: string | null;
  artifact_hash?: string | null;
  target_environment: AssuranceTargetEnvironment;
  scope: AssuranceScope;
  acceptance_criteria: string[];
}

export interface AssuranceReleaseRecord extends AssuranceReleaseInput {
  release_id: string;
  owner_id: string;
  artifact_hash: string | null;
  project_id: string | null;
  mission_id: string | null;
  status: AssuranceReleaseStatus;
  gate_decision: AssuranceGateDecision | null;
  approved_by: string | null;
  approved_at: string | null;
  approval_reason: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface AssuranceGateBlocker {
  code: string;
  responsibility: AssuranceResponsibility | null;
  message: string;
}

export interface AssuranceGateDecision {
  decision: 'ready' | 'blocked' | 'awaiting_owner';
  blockers: AssuranceGateBlocker[];
  warnings: string[];
  required_responsibilities: AssuranceResponsibility[];
  satisfied_responsibilities: AssuranceResponsibility[];
  missing_responsibilities: AssuranceResponsibility[];
  evaluated_at: string;
}

export interface AssuranceReleaseDetail {
  release: AssuranceReleaseRecord;
  evidence: AssuranceEvidenceRecord[];
}

export interface AssuranceStore {
  close(): void;
  createRelease(record: AssuranceReleaseRecord): AssuranceReleaseRecord;
  getRelease(ownerId: string, releaseId: string): AssuranceReleaseRecord | null;
  listReleases(ownerId: string, limit?: number): AssuranceReleaseRecord[];
  updateRelease(
    ownerId: string,
    releaseId: string,
    patch: Partial<
      Pick<
        AssuranceReleaseRecord,
        | 'status'
        | 'gate_decision'
        | 'approved_by'
        | 'approved_at'
        | 'approval_reason'
        | 'artifact_hash'
        | 'updated_at'
      >
    >,
  ): AssuranceReleaseRecord | null;
  createEvidence(record: AssuranceEvidenceRecord): AssuranceEvidenceRecord;
  listEvidence(ownerId: string, releaseId: string): AssuranceEvidenceRecord[];
}

export interface AssuranceContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type AssuranceOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; http_status?: number };

export const REQUIRED_CHECKS: Record<AssuranceResponsibility, readonly string[]> = {
  architecture: [
    'architecture_reviewed',
    'data_model_reviewed',
    'api_contract_reviewed',
    'security_boundaries_documented',
  ],
  frontend: [
    'responsive_verified',
    'accessibility_verified',
    'loading_empty_error_states_verified',
  ],
  backend: [
    'api_contract_verified',
    'authn_authz_verified',
    'input_validation_verified',
    'error_handling_verified',
  ],
  security: [
    'threat_model_completed',
    'secret_scan_passed',
    'dependency_scan_passed',
    'authn_authz_reviewed',
    'no_open_critical_high',
  ],
  payments: [
    'provider_confirmation_verified',
    'webhook_signature_verified',
    'idempotency_verified',
    'duplicate_event_verified',
    'failure_state_verified',
    'cancel_flow_verified',
    'refund_flow_verified',
    'reconciliation_verified',
    'sensitive_data_not_stored',
  ],
  reliability: [
    'timeouts_defined',
    'retries_bounded',
    'circuit_breaker_defined',
    'backup_restore_tested',
    'rollback_tested',
    'monitoring_configured',
  ],
  quality: [
    'acceptance_criteria_covered',
    'regression_suite_passed',
    'e2e_passed',
    'accessibility_passed',
  ],
  production: [
    'deployment_runbook',
    'rollback_plan',
    'health_checks',
    'logging_redaction',
    'incident_owner',
  ],
};

export const INDEPENDENT_REVIEW_REQUIRED: readonly AssuranceResponsibility[] = [
  'security',
  'payments',
  'quality',
  'production',
];
