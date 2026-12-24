import type { ExecutionEnvironment } from '../../contracts/types/index.ts';

export const PROJECT_STATUSES = [
  'draft',
  'active',
  'paused',
  'archived',
  'completed',
] as const;

export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_EVIDENCE_STATES = ['verified', 'missing', 'stale'] as const;
export type ProjectEvidenceState = (typeof PROJECT_EVIDENCE_STATES)[number];

export const PROJECT_EVIDENCE_SOURCE_KINDS = [
  'task',
  'approval',
  'audit',
  'manual',
  'artifact',
  'research',
  'security',
] as const;
export type ProjectEvidenceSourceKind =
  (typeof PROJECT_EVIDENCE_SOURCE_KINDS)[number];

export const PROJECT_ACTIVITY_KINDS = [
  'project',
  'task',
  'approval',
  'deployment',
  'audit',
  'memory',
  'evidence',
] as const;
export type ProjectActivityKind = (typeof PROJECT_ACTIVITY_KINDS)[number];

export interface ProjectRecord {
  project_id: string;
  owner_id: string;
  name: string;
  slug: string;
  project_type: string;
  description: string;
  environment: ExecutionEnvironment;
  status: ProjectStatus;
  managed_project_id: string | null;
  delegation_project_id: string | null;
  workspace_path: string | null;
  version: number;
  created_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ProjectEvidenceRecord {
  evidence_id: string;
  project_id: string;
  owner_id: string;
  label: string;
  detail: string;
  state: ProjectEvidenceState;
  source_kind: ProjectEvidenceSourceKind;
  source_id: string | null;
  version: number;
  superseded_by: string | null;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectDecisionRecord {
  decision_id: string;
  project_id: string;
  owner_id: string;
  title: string;
  decision: string;
  rationale: string;
  decided_by: string;
  supersedes_decision_id: string | null;
  superseded_by: string | null;
  version: number;
  created_at: string;
}

export interface ProjectActivityRecord {
  activity_id: string;
  project_id: string;
  owner_id: string;
  kind: ProjectActivityKind;
  title: string;
  detail: string;
  actor_id: string;
  source_id: string | null;
  created_at: string;
}

export interface ProjectDetail {
  project: ProjectRecord;
  evidence: ProjectEvidenceRecord[];
  decisions: ProjectDecisionRecord[];
  activity: ProjectActivityRecord[];
  delegation_project_ids: string[];
}

export type ProjectOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; http_status: number };
