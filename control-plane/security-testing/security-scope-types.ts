export const SECURITY_TEST_CAPABILITIES = [
  'recon',
  'dependency_cve',
  'container_cve',
  'secret_scan',
  'sast',
  'dast',
  'api_fuzz',
  'tls_review',
  'header_review',
] as const;

export type SecurityTestCapability = (typeof SECURITY_TEST_CAPABILITIES)[number];
export type SecurityFindingSeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export type SecurityEngagementStatus = 'active' | 'expired' | 'revoked';

export interface SecurityScopeTarget {
  host?: string;
  url?: string;
  paths?: string[];
  excluded_paths?: string[];
  ownership_proof?: SecurityOwnershipProof;
  ownership_proofs?: SecurityOwnershipProof[];
}

export interface SecurityOwnershipProof {
  target: string;
  type: 'dns_txt' | 'file' | 'registrar';
  value: string;
  verified?: boolean;
  verified_at?: string;
}

export interface SecurityAuthorization {
  signed_by?: string;
  owner_id?: string;
  signature: string;
  signed_at: string;
  expires_at?: string;
}

export interface SecurityTimeWindow {
  starts_at: string;
  ends_at: string;
}

export interface SecurityRateLimit {
  requests_per_second: number;
  max_requests?: number;
  concurrency?: number;
}

export interface SecurityScopeManifest {
  manifest_id?: string;
  engagement_id?: string;
  owner_id: string;
  targets: Array<string | SecurityScopeTarget>;
  ownership_proofs?: SecurityOwnershipProof[];
  ownership_proof?: SecurityOwnershipProof;
  authorization?: SecurityAuthorization;
  owner_authorization?: SecurityAuthorization;
  signed_owner_authorization?: string;
  time_window?: SecurityTimeWindow;
  rate_limit?: SecurityRateLimit;
  excluded_paths?: string[];
  capabilities?: SecurityTestCapability[];
  lab_mode?: boolean;
  lab?: boolean;
  isolated?: boolean;
  lab_network?: { isolated: boolean; public_egress: boolean };
  network_isolated?: boolean;
  public_egress?: boolean;
  bug_bounty?: boolean;
}

export interface SecurityEngagementRecord {
  engagement_id: string;
  owner_id: string;
  status: SecurityEngagementStatus;
  manifest: SecurityScopeManifest;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

export interface SecurityScanRequest {
  capability: SecurityTestCapability;
  target: string;
  path?: string;
  method?: string;
  payload?: unknown;
}

export interface SecurityFindingRecord {
  finding_id: string;
  scan_id: string;
  engagement_id: string;
  owner_id: string;
  target: string;
  path: string;
  capability: SecurityTestCapability;
  severity: SecurityFindingSeverity;
  title: string;
  detail: string;
  reproduction: string[];
  created_at: string;
}

export interface SecurityScanRecord {
  scan_id: string;
  engagement_id: string;
  owner_id: string;
  status: 'completed' | 'denied' | 'failed';
  detail: string;
  findings_count: number;
  created_at: string;
}

export interface SecurityScanResult {
  scan: SecurityScanRecord;
  findings: SecurityFindingRecord[];
}

export interface SecurityScannerInput {
  engagement: SecurityEngagementRecord;
  requests: SecurityScanRequest[];
}

export interface SecurityScannerFinding {
  target: string;
  path?: string;
  capability: SecurityTestCapability;
  severity: SecurityFindingSeverity;
  title: string;
  detail: string;
  reproduction?: string[];
}

export type SecurityScannerResult =
  | { ok: true; findings: SecurityScannerFinding[] }
  | { ok: false; code: string; error: string };

export interface SecurityScanner {
  readonly providerId: string;
  scan(input: SecurityScannerInput): Promise<SecurityScannerResult>;
}

export interface SecurityScopeStore {
  close(): void;
  createEngagement(record: SecurityEngagementRecord): SecurityEngagementRecord;
  getEngagement(engagementId: string, ownerId: string): SecurityEngagementRecord | null;
  listEngagements(ownerId: string, limit?: number): SecurityEngagementRecord[];
  updateEngagementStatus(input: {
    engagementId: string;
    ownerId: string;
    status: SecurityEngagementStatus;
    updatedAt: string;
  }): SecurityEngagementRecord | null;
  createScan(record: SecurityScanRecord): SecurityScanRecord;
  updateScanFindingsCount(input: {
    scanId: string;
    ownerId: string;
    findingsCount: number;
  }): void;
  createFinding(record: SecurityFindingRecord): SecurityFindingRecord;
  listFindings(engagementId: string, ownerId: string): SecurityFindingRecord[];
  listScans(engagementId: string, ownerId: string): SecurityScanRecord[];
}

export interface SecurityScopeContext {
  actor: { id: string; type: 'owner' | 'agent' | 'system' | 'adapter' };
  owner_id: string;
  correlation_id: string;
}

export type SecurityScopeOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface SecurityOwnershipVerifier {
  verify(input: {
    target: string;
    proof: SecurityOwnershipProof;
  }): boolean | Promise<boolean>;
}

export interface SecurityFindingSink {
  recordFinding(input: {
    engagement: SecurityEngagementRecord;
    finding: SecurityFindingRecord;
  }): void | Promise<void>;
}

export type ScopeManifest = SecurityScopeManifest;
export type ScopeTarget = SecurityScopeTarget;
export type SecurityScopeScanRequest = SecurityScanRequest;
