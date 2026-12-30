import type { PolicyActor } from '../../core/policy/index.ts';

export const AUTONOMOUS_TASK_STATUSES = [
  'draft',
  'researching',
  'planning',
  'awaiting_owner_input',
  'awaiting_approval',
  'queued',
  'running',
  'verifying',
  'completed',
  'completed_with_findings',
  'failed',
  'cancelled',
  'recovering',
] as const;

export type AutonomousTaskStatus = (typeof AUTONOMOUS_TASK_STATUSES)[number];

export const AUTONOMOUS_PHASES = [
  'intake',
  'research',
  'planning',
  'approval',
  'execution',
  'verification',
  'repair',
  'memory',
  'done',
] as const;

export type AutonomousPhase = (typeof AUTONOMOUS_PHASES)[number];

export const AUTONOMOUS_ACTIVE_STATUSES: readonly AutonomousTaskStatus[] = [
  'researching',
  'planning',
  'awaiting_approval',
  'queued',
  'running',
  'verifying',
  'recovering',
];

export interface AutonomousTaskOptions {
  use_local_model: boolean;
  engineering_model: boolean;
  live_test: boolean;
  auto_approve_plan: boolean;
  test_command: string | null;
  workspace_files: Array<{ path: string; content: string }>;
  research_limit: number;
}

export interface AutonomousResearchEvidence {
  evidence_id: string;
  source_id: string;
  url: string;
  domain: string;
  title: string;
  excerpt: string;
  truth_class: string;
  confidence: number;
  injection_flags: string[];
}

export interface AutonomousResearchState {
  performed: boolean;
  query: string | null;
  requested_urls: string[];
  searched_urls: string[];
  evidence: AutonomousResearchEvidence[];
  gaps: string[];
}

export interface AutonomousVerification {
  mission_status: string;
  qa_verdict: string | null;
  engineering_steps: string[];
  tests_executed: number;
  test_exit_codes: number[];
  failed_tests: number;
  external_research: boolean;
  evidence_refs: string[];
  findings: string[];
  verified: boolean;
}

export interface AutonomousTaskRecord {
  task_id: string;
  owner_id: string;
  objective: string;
  project_id: string | null;
  workspace_path: string | null;
  constraints: string[];
  research_urls: string[];
  research_query: string | null;
  options: AutonomousTaskOptions;
  status: AutonomousTaskStatus;
  phase: AutonomousPhase;
  attempt: number;
  max_attempts: number;
  current_mission_id: string | null;
  mission_ids: string[];
  clarifications: string[];
  research: AutonomousResearchState;
  plan: Record<string, unknown>;
  result: Record<string, unknown>;
  error: { code: string; message: string; retryable: boolean } | null;
  checkpoint: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface AutonomousTaskEvent {
  event_id: number;
  task_id: string;
  owner_id: string;
  event_type: string;
  phase: string;
  actor_id: string;
  outcome: string;
  data: Record<string, unknown>;
  created_at: string;
}

export interface AutonomousTaskCheckpoint {
  checkpoint_id: string;
  task_id: string;
  owner_id: string;
  phase: string;
  state: Record<string, unknown>;
  created_at: string;
}

export interface AutonomousTaskDetail {
  task: AutonomousTaskRecord;
  events: AutonomousTaskEvent[];
  checkpoints: AutonomousTaskCheckpoint[];
  mission: Record<string, unknown> | null;
}

export interface AutonomousIntakeInput {
  objective: string;
  project_id?: string | null;
  workspace_path?: string | null;
  constraints?: string[];
  research_urls?: string[];
  research_query?: string | null;
  use_local_model?: boolean;
  engineering_model?: boolean;
  live_test?: boolean;
  auto_approve_plan?: boolean;
  test_command?: string | null;
  workspace_files?: Array<{ path: string; content: string }>;
  max_attempts?: number;
  research_limit?: number;
}

export interface AutonomousStartInput {
  clarification_answers?: string[];
}

export interface AutonomousContext {
  actor: PolicyActor;
  correlation_id: string;
}

export type AutonomousOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; http_status: number };

export interface AutonomousSearchResult {
  title: string;
  url: string;
  snippet: string;
  provider: string;
  rank: number;
}

export interface AutonomousSearchProvider {
  search(
    query: string,
    options: { limit: number; signal?: AbortSignal },
  ): Promise<AutonomousOutcome<AutonomousSearchResult[]>>;
}

export interface AutonomousTaskStore {
  close(): void;
  createTask(task: AutonomousTaskRecord): AutonomousTaskRecord;
  updateTask(task: AutonomousTaskRecord): AutonomousTaskRecord;
  getTask(ownerId: string, taskId: string): AutonomousTaskRecord | null;
  listTasks(params: {
    ownerId: string;
    statuses?: readonly AutonomousTaskStatus[];
    limit?: number;
  }): AutonomousTaskRecord[];
  listActiveOwners(): string[];
  appendEvent(event: Omit<AutonomousTaskEvent, 'event_id'>): AutonomousTaskEvent;
  listEvents(ownerId: string, taskId: string, afterEventId?: number): AutonomousTaskEvent[];
  addCheckpoint(checkpoint: AutonomousTaskCheckpoint): AutonomousTaskCheckpoint;
  listCheckpoints(ownerId: string, taskId: string): AutonomousTaskCheckpoint[];
}
