export const BUILDER_MODES = ['human_triggered', 'local', 'external'] as const;
export type BuilderMode = (typeof BUILDER_MODES)[number];

export const SELF_BUILD_JOB_STATUSES = [
  'queued',
  'in_progress',
  'blocked',
  'completed',
  'failed',
  'cancelled',
] as const;
export type SelfBuildJobStatus = (typeof SELF_BUILD_JOB_STATUSES)[number];

export interface BuildBriefInput {
  problem: string;
  capability_gap?: string;
  evidence_refs: string[];
  acceptance_tests: string[];
  files_likely_touched: string[];
  rollback_plan: string;
  project_id?: string;
  budget_usd?: number;
}

export interface BuildBriefRecord {
  brief_id: string;
  owner_id: string;
  project_id: string | null;
  problem: string;
  capability_gap: string;
  evidence_refs: string[];
  acceptance_tests: string[];
  files_likely_touched: string[];
  rollback_plan: string;
  budget_usd: number | null;
  status: 'draft' | 'submitted' | 'completed' | 'cancelled';
  created_at: string;
  updated_at: string;
  version: number;
}

export interface SelfBuildJobRecord {
  job_id: string;
  brief_id: string;
  owner_id: string;
  mode: BuilderMode;
  provider_id: string;
  status: SelfBuildJobStatus;
  external_ref: string | null;
  detail: string;
  created_at: string;
  updated_at: string;
}

export interface BuilderSubmitInput {
  brief: BuildBriefRecord;
  owner_id: string;
  correlation_id: string;
}

export interface BuilderSubmitResult {
  ok: boolean;
  status: SelfBuildJobStatus;
  external_ref?: string | null;
  detail?: string;
  code?: string;
  error?: string;
}

export interface BuilderClient {
  readonly mode: BuilderMode;
  readonly providerId: string;
  submit(input: BuilderSubmitInput): Promise<BuilderSubmitResult>;
}

export interface SelfBuildStore {
  close(): void;
  createBrief(record: BuildBriefRecord): BuildBriefRecord;
  getBrief(briefId: string, ownerId: string): BuildBriefRecord | null;
  listBriefs(ownerId: string, limit?: number): BuildBriefRecord[];
  updateBriefStatus(input: {
    briefId: string;
    ownerId: string;
    status: BuildBriefRecord['status'];
    updatedAt: string;
  }): BuildBriefRecord | null;
  createJob(record: SelfBuildJobRecord): SelfBuildJobRecord;
  getJob(jobId: string, ownerId: string): SelfBuildJobRecord | null;
  listJobs(ownerId: string, limit?: number): SelfBuildJobRecord[];
  countJobsCreatedSince(ownerId: string, sinceIso: string): number;
  countActiveJobs(ownerId: string): number;
  updateJobStatus(input: {
    jobId: string;
    ownerId: string;
    status: SelfBuildJobStatus;
    detail: string;
    updatedAt: string;
    externalRef?: string | null;
  }): SelfBuildJobRecord | null;
}

export interface SelfBuildContext {
  actor: { id: string; type: 'owner' | 'agent' | 'system' | 'adapter' };
  owner_id: string;
  correlation_id: string;
}

export type SelfBuildOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface SelfBuildKillSwitch {
  isPaused(): boolean;
}
