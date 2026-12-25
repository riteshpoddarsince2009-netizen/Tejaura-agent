import type { ExecutionEnvironment } from '../contracts/types/index.ts';
import type { PolicyActor } from '../core/policy/index.ts';
import type {
  AgentRiskLevel,
  DepartmentAgentDefinition,
  Stage46Department,
} from './agent-types.ts';

export const DELEGATION_TASK_STATUSES = [
  'CREATED',
  'VALIDATING',
  'QUEUED',
  'ASSIGNED',
  'RUNNING',
  'WAITING_FOR_APPROVAL',
  'RETRYING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const;

export type DelegationTaskStatus = (typeof DELEGATION_TASK_STATUSES)[number];

export type DelegationTerminalStatus = 'COMPLETED' | 'FAILED' | 'CANCELLED';

export interface DelegationShutdownReport {
  accepted_new_work: false;
  aborted_task_ids: string[];
  drained_task_ids: string[];
  timed_out_task_ids: string[];
}

export interface DelegationProjectRecord {
  project_id: string;
  name: string;
  objective: string;
  context: Record<string, unknown>;
  allowed_agent_ids: string[];
  owner_id: string;
  created_at: string;
  updated_at: string;
}

export interface DelegationTaskRecord {
  task_id: string;
  project_id: string;
  parent_task_id: string | null;
  root_task_id: string;
  agent_id: string;
  department: Stage46Department;
  status: DelegationTaskStatus;
  action: string;
  resource_id: string;
  environment: ExecutionEnvironment;
  title: string;
  description: string;
  input: Record<string, unknown>;
  output: Record<string, unknown> | null;
  error: { code: string; message: string; retryable: boolean } | null;
  risk_level: AgentRiskLevel;
  approval_id: string | null;
  approval_required: boolean;
  depth: number;
  max_depth: number;
  retry_count: number;
  max_retries: number;
  timeout_ms: number;
  priority: number;
  deadline_at: string | null;
  idempotency_key: string | null;
  dependencies: string[];
  child_task_ids: string[];
  correlation_id: string;
  cancellation_requested: boolean;
  lease_owner: string | null;
  lease_token: string | null;
  lease_generation: number;
  lease_expires_at: string | null;
  lease_heartbeat_at: string | null;
  attempt_count: number;
  recovery_count: number;
  next_attempt_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DelegationTaskEventRecord {
  event_id: string;
  task_id: string;
  event_type: string;
  from_status: DelegationTaskStatus | null;
  to_status: DelegationTaskStatus | null;
  actor_id: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface DepartmentAgentStateRecord {
  agent_id: string;
  status: 'active' | 'paused' | 'disabled' | 'retired';
  health: 'healthy' | 'degraded' | 'offline' | 'unknown';
  current_task_id: string | null;
  tasks_completed: number;
  tasks_failed: number;
  last_heartbeat_at: string | null;
  updated_at: string;
}

export interface WorkerHeartbeatRecord {
  worker_id: string;
  runtime_type: string;
  endpoint: string;
  health: 'healthy' | 'degraded' | 'offline' | 'unknown';
  active_jobs: number;
  queue_length: number;
  latency_ms: number | null;
  models: string[];
  last_error: string | null;
  last_heartbeat_at: string;
  updated_at: string;
}

export interface ExecutionAlertRecord {
  alert_id: string;
  severity: 'info' | 'warning' | 'critical';
  code: string;
  message: string;
  task_id: string | null;
  agent_id: string | null;
  worker_id: string | null;
  created_at: string;
  acknowledged_at: string | null;
}

export type RepositoryContextProfile =
  | 'engineering'
  | 'security'
  | 'quality_assurance'
  | 'design'
  | 'explicit';

export interface RepositoryContextEvidenceEnvelope {
  version: string;
  profile?: string;
  hash: string;
  root_label: string;
  files_indexed: number;
  files_skipped: number;
  bytes_indexed: number;
  files_included: number;
  total_chars: number;
  truncated: boolean;
  injection_flags: string[];
  generated_at: string;
}

export interface RepositoryContextEnvelope {
  version: string;
  profile?: string;
  objective: string;
  root_label: string;
  paths: string[];
  prompt_text: string;
  total_chars: number;
  files_included: number;
  truncated: boolean;
  warnings: string[];
  injection_flags: string[];
  evidence: RepositoryContextEvidenceEnvelope;
}

export type RepositoryContextBuildResult =
  | { ok: true; context: RepositoryContextEnvelope }
  | {
      ok: false;
      code: string;
      message: string;
    };

export interface RepositoryContextRequest {
  owner_id: string;
  project_id: string;
  mission_id: string | null;
  objective: string;
  root_path: string;
  profile?: RepositoryContextProfile;
  max_files?: number;
  max_chars?: number;
}

export type RepositoryContextBuilder = (
  request: RepositoryContextRequest,
) => Promise<RepositoryContextBuildResult> | RepositoryContextBuildResult;

export interface DelegationRequest {
  key: string;
  target_agent_id: string;
  title: string;
  description: string;
  action: string;
  input: Record<string, unknown>;
  depends_on_keys?: string[];
}

export interface DelegationSkillExecutor {
  execute(request: {
    actor: PolicyActor;
    owner_id: string;
    agent_id: string;
    skill_name: string;
    input: Record<string, unknown>;
    project_id: string;
    mission_id: string | null;
    correlation_id: string;
    timeout_ms: number;
    signal?: AbortSignal;
  }): Promise<{
    ok: boolean;
    code?: string;
    error?: string;
    approval_id?: string;
    requires_approval?: boolean;
    observations?: Array<Record<string, unknown>>;
    run?: { run_id: string };
  }>;
}

export interface AgentApprovalRequest {
  action: string;
  resource_id: string;
  reason: string;
  risk_level: AgentRiskLevel;
  required_scope: string;
  environment?: ExecutionEnvironment;
}

export interface DepartmentAgentResult {
  status: 'completed' | 'needs_approval' | 'blocked' | 'failed';
  summary: string;
  deliverables: Array<{
    name: string;
    kind:
      | 'plan'
      | 'specification'
      | 'copy'
      | 'code'
      | 'report'
      | 'review'
      | 'recommendation'
      | 'test_evidence';
    content: string;
  }>;
  delegations?: DelegationRequest[];
  approval_request?: AgentApprovalRequest;
  model_assisted: boolean;
  test_evidence?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface ReviewAgentResult {
  status: 'completed' | 'needs_approval' | 'blocked' | 'failed';
  summary: string;
  verdict: 'pass' | 'pass_with_findings' | 'fail';
  findings: Array<{
    severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
    code: string;
    message: string;
    recommendation?: string;
  }>;
  acceptance_criteria?: Array<{
    criterion: string;
    met: boolean;
    evidence?: string;
  }>;
  model_assisted: boolean;
  metadata?: Record<string, unknown>;
}

export interface WatchdogResult {
  status: 'completed' | 'needs_approval' | 'blocked' | 'failed';
  summary: string;
  alerts: Array<{
    severity: 'info' | 'warning' | 'critical';
    code: string;
    message: string;
    task_id?: string;
    agent_id?: string;
    worker_id?: string;
  }>;
  model_assisted: boolean;
  metadata?: Record<string, unknown>;
}

export interface CreateObjectiveInput {
  name: string;
  objective: string;
  context?: Record<string, unknown>;
  environment?: ExecutionEnvironment;
  priority?: number;
  deadline_at?: string | null;
  idempotency_key?: string;
  project_id?: string;
  task_id?: string;
}

export interface CreateObjectiveResult {
  project: DelegationProjectRecord;
  task: DelegationTaskRecord;
  duplicate: boolean;
}

export interface DelegationExecutionSummary {
  processed: number;
  completed: number;
  failed: number;
  waiting_for_approval: number;
  tasks: DelegationTaskRecord[];
}

export interface DelegationQueueMetrics {
  counts: Record<DelegationTaskStatus, number>;
  active: number;
  queued: number;
  waiting_for_approval: number;
  oldest_queued_age_ms: number | null;
  total: number;
}

export interface DelegationEngineOptions {
  store: DelegationStore;
  approvals: {
    requestApproval: (
      input: import('../core/approvals/index.ts').CreateApprovalRequestInput,
    ) => import('../core/approvals/index.ts').ApprovalOperationResult;
    verifyAndConsumeApproval: (
      input: import('../core/approvals/index.ts').VerifyAndConsumeApprovalInput,
    ) => import('../core/approvals/index.ts').ApprovalOperationResult;
    decideApproval: (
      input: import('../core/approvals/index.ts').DecideApprovalInput,
    ) => import('../core/approvals/index.ts').ApprovalOperationResult;
    getApproval: (
      approvalId: string,
    ) => import('../core/approvals/index.ts').ApprovalRecord | null;
    listApprovals: () => import('../core/approvals/index.ts').ApprovalRecord[];
    cancelApproval: (
      approvalId: string,
      correlationId: string,
      reason: string,
    ) => import('../core/approvals/index.ts').ApprovalOperationResult;
  };
  auditLogger: import('../core/audit/index.ts').AuditLogger;
  systemConfig: unknown;
  agentDefinitions?: readonly DepartmentAgentDefinition[];
  clock?: () => Date;
  modelWorker?: import('./model-worker/model-worker-types.ts').ModelWorkerClient | null;
  sandboxExecutor?: DelegationSandboxExecutor | null;
  skillExecutor?: DelegationSkillExecutor | null;
  repositoryContextBuilder?: RepositoryContextBuilder | null;
  liveTest?: boolean;
  maxConcurrentTasks?: number;
  maxDelegationDepth?: number;
  maxTotalTasksPerProject?: number;
  stuckTaskAfterMs?: number;
  leaseMs?: number;
  leaseHeartbeatMs?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  executionJobLookup?: (taskId: string) => {
    status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
    result: Record<string, unknown> | null;
    error: { code: string; message: string; retryable: boolean } | null;
  } | null;
}

export interface DelegationSandboxExecutor {
  runEngineeringTask(params: {
    task: DelegationTaskRecord;
    agentId: string;
    input: Record<string, unknown>;
    signal: AbortSignal;
  }): Promise<{
    ok: boolean;
    result?: Record<string, unknown>;
    error?: { code: string; message: string; retryable: boolean };
  }>;
  getCapabilities?(): Promise<Record<string, unknown>>;
}

export interface DelegationStore {
  close(): void;
  seedDepartmentAgentState(agentIds: readonly string[], nowIso: string): void;
  getDepartmentAgentState(agentId: string): DepartmentAgentStateRecord | null;
  listDepartmentAgentStates(): DepartmentAgentStateRecord[];
  updateDepartmentAgentState(params: {
    agentId: string;
    status?: DepartmentAgentStateRecord['status'];
    health?: DepartmentAgentStateRecord['health'];
    currentTaskId?: string | null;
    incrementCompleted?: boolean;
    incrementFailed?: boolean;
    lastHeartbeatAt?: string | null;
    updatedAt: string;
  }): DepartmentAgentStateRecord | null;

  createProject(project: DelegationProjectRecord): DelegationProjectRecord;
  createObjectiveAtomically(params: {
    project: DelegationProjectRecord;
    task: DelegationTaskRecord;
    events: DelegationTaskEventRecord[];
  }): { created: boolean; project: DelegationProjectRecord; task: DelegationTaskRecord };
  getProject(projectId: string): DelegationProjectRecord | null;
  listProjects(limit?: number): DelegationProjectRecord[];

  createTask(params: {
    task: DelegationTaskRecord;
    event: DelegationTaskEventRecord;
  }): { created: boolean; task: DelegationTaskRecord };
  getTask(taskId: string): DelegationTaskRecord | null;
  getTaskByIdempotencyKey(key: string): DelegationTaskRecord | null;
  listTasks(filter?: {
    projectId?: string;
    parentTaskId?: string | null;
    status?: DelegationTaskStatus;
    agentId?: string;
    limit?: number;
  }): DelegationTaskRecord[];
  listChildren(parentTaskId: string): DelegationTaskRecord[];
  claimNextQueuedTask(
    nowIso: string,
    leaseOwner?: string,
    leaseMs?: number,
    maxActiveTasks?: number,
  ): DelegationTaskRecord | null;
  claimTask(
    taskId: string,
    nowIso: string,
    leaseOwner?: string,
    leaseMs?: number,
  ): DelegationTaskRecord | null;
  renewTaskLease(
    taskId: string,
    leaseOwner: string,
    nowIso: string,
    leaseMs: number,
    leaseToken?: string,
  ): boolean;
  releaseTaskLease(
    taskId: string,
    nowIso: string,
    leaseOwner?: string,
    leaseToken?: string,
  ): boolean;
  updateTask(params: {
    taskId: string;
    status?: DelegationTaskStatus;
    output?: Record<string, unknown> | null;
    error?: DelegationTaskRecord['error'];
    approvalId?: string | null;
    approvalRequired?: boolean;
    retryCount?: number;
    recoveryCount?: number;
    nextAttemptAt?: string | null;
    dependencies?: string[];
    childTaskIds?: string[];
    cancellationRequested?: boolean;
    startedAt?: string | null;
    finishedAt?: string | null;
    updatedAt: string;
    expectedLeaseOwner?: string;
    expectedLeaseToken?: string;
    event: DelegationTaskEventRecord;
  }): DelegationTaskRecord | null;
  countActiveTasks(): number;
  countTasksByStatus(): Record<DelegationTaskStatus, number>;
  countProjectTasks(projectId: string): number;
  listStaleTasks(nowIso: string, olderThanMs: number): DelegationTaskRecord[];
  recoverInterruptedTasks(
    nowIso: string,
    executionJobLookup?: (taskId: string) => {
      status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
      result: Record<string, unknown> | null;
      error: { code: string; message: string; retryable: boolean } | null;
    } | null,
  ): { requeued: string[]; failed: string[] };

  appendEvent(event: DelegationTaskEventRecord): void;
  listEvents(taskId: string, limit?: number): DelegationTaskEventRecord[];
  listRecentEvents(limit?: number): DelegationTaskEventRecord[];

  upsertWorkerHeartbeat(record: WorkerHeartbeatRecord): WorkerHeartbeatRecord;
  listWorkerHeartbeats(): WorkerHeartbeatRecord[];

  createAlert(alert: ExecutionAlertRecord): ExecutionAlertRecord;
  listAlerts(limit?: number): ExecutionAlertRecord[];
  acknowledgeAlert(alertId: string, acknowledgedAt: string): boolean;
}

export interface DelegationActorContext {
  actor: PolicyActor;
  correlation_id: string;
}
