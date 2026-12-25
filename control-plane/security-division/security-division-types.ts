import type {
  SecurityFindingSeverity,
  SecurityOwnershipProof,
  SecurityRateLimit,
  SecurityScopeManifest,
  SecurityTestCapability,
  SecurityTimeWindow,
} from '../security-testing/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import type { WorkforceEmployeeRecord } from '../workforce/index.ts';

export const SECURITY_ASSET_KINDS = [
  'web_app',
  'api',
  'domain',
  'container',
  'repository',
  'lab',
] as const;
export type SecurityAssetKind = (typeof SECURITY_ASSET_KINDS)[number];

export const SECURITY_ASSET_ENVIRONMENTS = ['lab', 'staging', 'production'] as const;
export type SecurityAssetEnvironment = (typeof SECURITY_ASSET_ENVIRONMENTS)[number];

export type SecurityAssetStatus = 'pending' | 'authorized' | 'revoked';

export interface SecurityAssetRecord {
  asset_id: string;
  owner_id: string;
  name: string;
  kind: SecurityAssetKind;
  target: string;
  environment: SecurityAssetEnvironment;
  ownership_proof: SecurityOwnershipProof;
  excluded_paths: string[];
  status: SecurityAssetStatus;
  owner_approved: boolean;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export const SECURITY_DIVISION_ROLE_IDS = [
  'ethical_hacker',
  'vulnerability_researcher',
  'exploit_validation_specialist',
  'blue_team_defender',
  'security_auditor',
] as const;
export type SecurityDivisionRoleId = (typeof SECURITY_DIVISION_ROLE_IDS)[number];

export interface SecurityDivisionStaff {
  role_id: SecurityDivisionRoleId;
  employee: WorkforceEmployeeRecord;
}

export const SECURITY_FINDING_STATUSES = [
  'open',
  'validated',
  'fix_in_progress',
  'fixed',
  'verified',
  'closed',
  'rejected',
] as const;
export type SecurityFindingStatus = (typeof SECURITY_FINDING_STATUSES)[number];

export interface SecurityDivisionFinding {
  finding_id: string;
  scan_id: string;
  engagement_id: string;
  owner_id: string;
  asset_id: string | null;
  target: string;
  path: string;
  capability: SecurityTestCapability;
  severity: SecurityFindingSeverity;
  title: string;
  detail: string;
  reproduction: string[];
  reproduction_evidence: string[];
  evidence: string[];
  status: SecurityFindingStatus;
  assigned_to_employee_id: string | null;
  fixed_by_employee_id: string | null;
  verified_by_employee_id: string | null;
  retest_result: 'passed' | 'failed' | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface SecurityRetestRecord {
  retest_id: string;
  finding_id: string;
  engagement_id: string;
  owner_id: string;
  performed_by_employee_id: string;
  status: 'pending' | 'passed' | 'failed';
  evidence: string[];
  notes: string;
  created_at: string;
  completed_at: string | null;
}

export interface SecurityDivisionEngagement {
  engagement_id: string;
  owner_id: string;
  status: 'active' | 'expired' | 'revoked';
  asset_ids: string[];
  production_approved: boolean;
  manifest: SecurityScopeManifest;
  emergency_stopped_at: string | null;
  emergency_stop_reason: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

export interface SecurityAssetInput {
  name: string;
  kind: SecurityAssetKind;
  target: string;
  environment: SecurityAssetEnvironment;
  ownership_proof: SecurityOwnershipProof;
  excluded_paths?: string[];
}

export interface SecurityDivisionEngagementInput {
  asset_ids: string[];
  time_window: SecurityTimeWindow;
  rate_limit: SecurityRateLimit;
  excluded_paths?: string[];
  capabilities?: SecurityTestCapability[];
  lab_mode?: boolean;
  lab_network?: { isolated: boolean; public_egress: boolean };
  production_approved?: boolean;
  owner_authorization_signature?: string;
}

export interface SecurityDivisionOverview {
  staff: SecurityDivisionStaff[];
  assets: SecurityAssetRecord[];
  engagements: SecurityDivisionEngagement[];
  findings: SecurityDivisionFinding[];
  retests: SecurityRetestRecord[];
}

export interface SecurityDivisionStore {
  close(): void;
  createAsset(record: SecurityAssetRecord): SecurityAssetRecord;
  getAsset(ownerId: string, assetId: string): SecurityAssetRecord | null;
  getAssetByTarget(ownerId: string, target: string): SecurityAssetRecord | null;
  listAssets(ownerId: string, limit?: number): SecurityAssetRecord[];
  updateAsset(
    ownerId: string,
    assetId: string,
    patch: Partial<
      Pick<SecurityAssetRecord, 'status' | 'owner_approved' | 'approved_at' | 'updated_at'>
    >,
  ): SecurityAssetRecord | null;
  attachEngagementAssets(input: {
    engagementId: string;
    ownerId: string;
    assetIds: string[];
    productionApproved: boolean;
    updatedAt: string;
  }): void;
  getEngagement(ownerId: string, engagementId: string): SecurityDivisionEngagement | null;
  listEngagements(ownerId: string, limit?: number): SecurityDivisionEngagement[];
  emergencyStopEngagement(input: {
    ownerId: string;
    engagementId: string;
    reason: string;
    stoppedAt: string;
  }): SecurityDivisionEngagement | null;
  createFinding(record: SecurityDivisionFinding): SecurityDivisionFinding;
  getFinding(ownerId: string, findingId: string): SecurityDivisionFinding | null;
  listFindings(
    ownerId: string,
    filter?: { engagementId?: string; status?: SecurityFindingStatus; limit?: number },
  ): SecurityDivisionFinding[];
  updateFinding(
    ownerId: string,
    findingId: string,
    patch: Partial<
      Pick<
        SecurityDivisionFinding,
        | 'status'
        | 'assigned_to_employee_id'
        | 'fixed_by_employee_id'
        | 'verified_by_employee_id'
        | 'evidence'
        | 'reproduction_evidence'
        | 'retest_result'
        | 'updated_at'
        | 'closed_at'
      >
    >,
  ): SecurityDivisionFinding | null;
  createRetest(record: SecurityRetestRecord): SecurityRetestRecord;
  listRetests(
    ownerId: string,
    filter?: { findingId?: string; engagementId?: string; limit?: number },
  ): SecurityRetestRecord[];
  createScanRecord(input: {
    scanId: string;
    engagementId: string;
    ownerId: string;
    detail: string;
    createdAt: string;
  }): void;
}

export type SecurityDivisionOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface SecurityDivisionContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}
