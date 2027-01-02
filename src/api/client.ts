import {
  isNetworkFailure,
  queueOfflineMutation,
  readCachedSnapshot,
  saveReadSnapshot,
} from '../pwa/offline-client.ts';
import type {
  ActiveSessionInfo,
  AgentDepartment,
  AiProviderStatusItem,
  AutonomousTaskDetailItem,
  AutonomousTaskItem,
  AgentExecutionJobItem,
  AgentExecutionLogItem,
  AgentStatus,
  ApprovalItem,
  AuditLogItem,
  AuthStatusResponse,
  AutonomyLevel,
  BusinessBriefContent,
  BusinessBriefContextItem,
  BusinessBriefItem,
  BusinessProductItem,
  BillingCurrency,
  BillingIntentItem,
  RevenueEventItem,
  RevenueSummaryItem,
  AgentRunSummary,
  ConnectorBindingItem,
  McpServerItem,
  VoiceStatusItem,
  FileAnalysisItem,
  FileCapabilitiesItem,
  FileComparisonItem,
  FileEventItem,
  FileSourceReferenceItem,
  IngestedFileDetailItem,
  IngestedFileItem,
  ContentChannelItem,
  ContentItem,
  DailyBriefItem,
  HealthCheckItem,
  HealthIncidentItem,
  ImprovementApplicationItem,
  ImprovementChangeClass,
  ImprovementMonitorCheckItem,
  ImprovementMonitorResultItem,
  ImprovementProposalItem,
  ImprovementReviewItem,
  ImprovementScanResultItem,
  ImprovementStandingPolicyItem,
  EvolutionAnalysisResultItem,
  EvolutionApplicationDetailItem,
  EvolutionApplicationItem,
  EvolutionApplyResultItem,
  EvolutionMonitorCheckItem,
  EvolutionModelPerformanceItem,
  EvolutionMonitorResultItem,
  EvolutionRollbackResultItem,
  EvolutionApprovalRequestResultItem,
  EvolutionAgentVersionItem,
  EvolutionAgentVersionPromotionResultItem,
  EvolutionBenchmarkCaseItem,
  EvolutionCapabilityCategoryItem,
  EvolutionCapabilityDetailItem,
  EvolutionCapabilityItem,
  EvolutionCapabilityPromotionResultItem,
  EvolutionExperimentCaseResultItem,
  EvolutionExperimentItem,
  EvolutionExperimentRunResultItem,
  EvolutionFindingItem,
  EvolutionFindingStatus,
  EvolutionOverviewItem,
  EvolutionProposalItem,
  EvolutionProposalStatus,
  EvolutionSenseResultItem,
  EvolutionSignalItem,
  EvolutionSignalSeverity,
  EvolutionSignalStatus,
  KillSwitchState,
  MetricSummaryItem,
  ResearchEvidenceItem,
  SkillItem,
  SkillDetailsItem,
  SkillVersionItem,
  SkillAssignmentItem,
  SupportThreadItem,
  TriggerItem,
  ComputeNodeItem,
  ConversationItem,
  ConversationMessageItem,
  ConversationStreamEvent,
  ExecutionAttempt,
  ExecutionEnvironment,
  ManagedAgentItem,
  ManagedProjectItem,
  ManagedProjectType,
  ManagedWorkerItem,
  MissionDetailItem,
  MissionItem,
  MissionMetricsItem,
  MissionReportItem,
  MissionStatusItem,
  MfaFactorInfo,
  OperationalAlertRuleItem,
  OperationalBackupItem,
  OperationalFindingItem,
  OperationalIntelligenceResponse,
  OperationalTraceDetailItem,
  OperationalTraceItem,
  RecoveryActionItem,
  DeploymentReadinessReportItem,
  PairedDeviceItem,
  PhoneActionItem,
  PhoneActionStatusItem,
  PhoneActionTypeItem,
  PhoneAgentItem,
  PhoneHealthItem,
  PhonePreviewItem,
  PhoneRoutineItem,
  PhoneRoutineStepItem,
  ModelInventoryItem,
  ModelSource,
  OrchestratedTask,
  OwnerProfileInfo,
  ScheduleItem,
  DelegationMetrics,
  DelegationProjectItem,
  DelegationTaskEventItem,
  DelegationTaskItem,
  DelegationTaskStatus,
  DepartmentAgentItem,
  SandboxCapabilitiesItem,
  Stage46Overview,
  SystemAdminOverview,
  DelegationAlertItem,
  WorkerHeartbeatItem,
  SystemBackupItem,
  SystemConfigSettings,
  SystemOverviewResponse,
  TaskEvent,
  TaskStatus,
  UnifiedLogEntry,
  WorkforceAssignmentItem,
  WorkforceCycleItem,
  WorkforceDepartmentId,
  WorkforceEmployeeItem,
  WorkforceEmployeeStatus,
  WorkforceOrgItem,
  WorkforcePerformanceItem,
  WorkforceReviewItem,
  WorkforceReviewVerdict,
  WorkforceRoleItem,
  SecurityAssetItem,
  SecurityDivisionEngagementItem,
  SecurityDivisionFindingItem,
  SecurityDivisionOverviewItem,
  SecurityRetestItem,
  DesktopActionItem,
  DesktopActionStatusItem,
  DesktopHudItem,
  DesktopPreviewItem,
  DesktopSessionItem,
  DesktopToolItem,
  PersonalizationOverview,
  PersonalizationProfile,
  PersonalizationObservation,
  OwnerRulesState,
  OwnerRuleVersion,
  OwnerRuleConflict,
  MemoryEntryItem,
  MemoryConflictItem,
  MemoryAuthority,
  MemoryCategory,
  MemoryVerificationStatus,
  ConversationSummary,
  OrganisationAgentItem,
  OrganisationCeoAnalysisItem,
  OrganisationDepartmentItem,
  OrganisationDispatchItem,
  OrganisationDispatchRecoveryItem,
  OrganisationExecutionReadinessItem,
  OrganisationHealthItem,
  OrganisationOrgViewItem,
  OrganisationPlanReadinessItem,
  OrganisationRoutePlanItem,
  OrganisationRuntimeTickItem,
  OrganisationWorkforceInventoryItem,
  ProviderStatusItem,
  SelfKnowledgeDocumentItem,
  SelfKnowledgeOverviewItem,
} from '../types/controlPlane.ts';
import { redactErrorText } from './error-details.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly mfaRequired?: boolean;
  readonly approvalId?: string;
  readonly requiresApproval?: boolean;
  readonly retryable: boolean;
  readonly component: string;
  readonly timestamp: string;
  readonly diagnosticId: string | null;
  readonly recovery: string;

  constructor(
    status: number,
    code: string,
    message: string,
    mfaRequired?: boolean,
    approvalId?: string,
    requiresApproval?: boolean,
    retryable = false,
    meta: {
      component?: string;
      timestamp?: string;
      diagnosticId?: string | null;
      recovery?: string;
    } = {},
  ) {
    super(redactErrorText(message));
    this.status = status;
    this.code = code;
    this.mfaRequired = mfaRequired;
    this.approvalId = approvalId;
    this.requiresApproval = requiresApproval;
    this.retryable = retryable;
    this.component = meta.component ?? 'web-ui';
    this.timestamp = meta.timestamp ?? new Date().toISOString();
    this.diagnosticId = meta.diagnosticId ?? null;
    this.recovery = meta.recovery ?? 'Review the message and retry.';
  }
}

export interface ApiResponseMeta<T> {
  data: T;
  status: number;
  etag: string | null;
  idempotentReplay: boolean;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  ifMatch?: string | number;
  idempotencyKey?: string;
}

export async function apiRequestWithMeta<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiResponseMeta<T>> {
  const method = options.method ?? 'GET';
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-TEJAURA-CSRF'] = '1';
  }
  if (options.ifMatch !== undefined) {
    headers['If-Match'] =
      typeof options.ifMatch === 'number'
        ? `"${options.ifMatch}"`
        : options.ifMatch;
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (error) {
    if (!isNetworkFailure(error)) throw error;
    if (method === 'GET') {
      const cached = await readCachedSnapshot<T>(path).catch(() => null);
      if (cached) {
        return { data: cached, status: 200, etag: null, idempotentReplay: false };
      }
      throw new ApiError(
        0,
        'OFFLINE_NO_CACHE',
        'You are offline and no cached snapshot is available for this view.',
        false,
        undefined,
        false,
        true,
      );
    }
    try {
      await queueOfflineMutation({
        path,
        method: method as 'POST' | 'PUT' | 'PATCH' | 'DELETE',
        body: options.body,
        headers,
        idempotency_key: options.idempotencyKey,
      });
    } catch (queueError) {
      const message = queueError instanceof Error ? queueError.message : 'Offline queue failed.';
      if (message.includes('APPROVAL_REQUIRES_CONNECTIVITY')) {
        throw new ApiError(
          0,
          'APPROVAL_REQUIRES_CONNECTIVITY',
          'Approvals and decisions need a live owner connection.',
          false,
          undefined,
          false,
          true,
        );
      }
      throw new ApiError(0, 'OFFLINE_QUEUE_FAILED', message, false, undefined, false, true);
    }
    throw new ApiError(
      0,
      'OFFLINE_QUEUED',
      'You are offline. This change was queued and will replay when the connection returns.',
      false,
      undefined,
      false,
      true,
    );
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || data.ok === false) {
    const approval = data.approval as { id?: unknown } | undefined;
    const nestedError =
      typeof data.error === 'object' && data.error !== null
        ? (data.error as Record<string, unknown>)
        : null;
    const code =
      typeof data.code === 'string' && data.code.trim().length > 0
        ? data.code
        : 'REQUEST_FAILED';
    const diagnosticId =
      typeof data.diagnostic_id === 'string'
        ? data.diagnostic_id
        : res.headers.get('X-TEJAURA-DIAGNOSTIC');
    const component =
      typeof data.component === 'string'
        ? data.component
        : (res.headers.get('X-TEJAURA-COMPONENT') ?? 'control-plane-api');
    const timestamp =
      typeof data.timestamp === 'string'
        ? data.timestamp
        : (res.headers.get('Date') ?? new Date().toISOString());
    const recovery =
      typeof data.recovery === 'string' ? data.recovery : undefined;
    const rawMessage =
      typeof data.error === 'string'
        ? data.error
        : typeof nestedError?.message === 'string'
          ? nestedError.message
          : null;
    const fallbackMessage = `Request failed (${code}, HTTP ${res.status})${
      diagnosticId ? ` · diagnostic ${diagnosticId}` : ''
    }.`;
    throw new ApiError(
      res.status,
      code,
      rawMessage ?? fallbackMessage,
      data.mfa_required === true,
      typeof data.approval_id === 'string'
        ? data.approval_id
        : typeof approval?.id === 'string'
          ? approval.id
          : undefined,
      data.requires_approval === true,
      data.retryable === true || nestedError?.retryable === true,
      { component, timestamp, diagnosticId, recovery },
    );
  }

  if (method === 'GET' && res.ok && data.ok !== false) {
    await saveReadSnapshot(path, data).catch(() => undefined);
  }

  return {
    data: data as T,
    status: res.status,
    etag: res.headers.get('ETag'),
    idempotentReplay: res.headers.get('Idempotent-Replayed') === 'true',
  };
}

async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const response = await apiRequestWithMeta<T>(path, options);
  return response.data;
}

export function createIdempotencyKey(prefix = 'idem'): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export const controlPlaneApi = {
  getAuthStatus(): Promise<AuthStatusResponse> {
    return apiRequest('/api/auth/status');
  },

  setupOwner(input: {
    owner_id: string;
    username: string;
    email: string;
    password: string;
  }): Promise<{
    ok: true;
    owner_id: string;
    username: string;
    recovery_codes: string[];
  }> {
    return apiRequest('/api/auth/setup', { method: 'POST', body: input });
  },

  login(input: {
    identifier: string;
    password: string;
    mfa_code?: string;
  }): Promise<{ ok: true; owner: SystemOverviewResponse['owner'] }> {
    return apiRequest('/api/auth/login', { method: 'POST', body: input });
  },

  logout(): Promise<{ ok: true }> {
    return apiRequest('/api/auth/logout', { method: 'POST', body: {} });
  },

  recoverAccount(input: {
    identifier: string;
    recovery_code: string;
    new_password: string;
  }): Promise<{
    ok: true;
    owner_id: string;
    revoked_sessions: number;
    remaining_recovery_codes: number;
  }> {
    return apiRequest('/api/auth/recover', { method: 'POST', body: input });
  },

  enrollMfa(label: string): Promise<{
    ok: true;
    factor_id: string;
    type: 'totp';
    otpauth_uri?: string;
    provisioning_secret?: string;
  }> {
    return apiRequest('/api/auth/mfa/enroll', {
      method: 'POST',
      body: { label },
    });
  },

  revokeAllSessions(): Promise<{ ok: true; revoked_count: number }> {
    return apiRequest('/api/auth/sessions/revoke-all', {
      method: 'POST',
      body: {},
    });
  },

  getOverview(): Promise<SystemOverviewResponse> {
    return apiRequest('/api/system/overview');
  },

  listTasks(status?: TaskStatus): Promise<{ ok: true; tasks: OrchestratedTask[] }> {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiRequest(`/api/tasks${q}`);
  },

  getTaskDetail(taskId: string): Promise<{
    ok: true;
    task: OrchestratedTask;
    events: TaskEvent[];
    attempts: ExecutionAttempt[];
  }> {
    return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}`);
  },

  createTask(input: {
    title: string;
    description: string;
    action: string;
    resource_id: string;
    environment: ExecutionEnvironment;
    autonomy_level: AutonomyLevel;
    declared_scopes: string[];
    priority: number;
    idempotency_key?: string;
    idempotent_action: boolean;
    max_retries: number;
    timeout_ms: number;
    input: Record<string, unknown>;
  }): Promise<{
    ok: true;
    duplicate: boolean;
    task: OrchestratedTask;
    approval_id?: string;
  }> {
    return apiRequest('/api/tasks', { method: 'POST', body: input });
  },

  cancelTask(taskId: string, reason: string): Promise<{ ok: true; task: OrchestratedTask }> {
    return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST',
      body: { reason },
    });
  },

  retryTask(
    taskId: string,
    confirmNonIdempotentRetry: boolean,
  ): Promise<{ ok: true; task: OrchestratedTask }> {
    return apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/retry`, {
      method: 'POST',
      body: { confirm_non_idempotent_retry: confirmNonIdempotentRetry },
    });
  },

  listSchedules(): Promise<{ ok: true; schedules: ScheduleItem[] }> {
    return apiRequest('/api/schedules');
  },

  createSchedule(input: {
    name: string;
    description: string;
    interval_seconds: number;
    task_template: ScheduleItem['task_template'];
  }): Promise<{ ok: true; schedule: ScheduleItem }> {
    return apiRequest('/api/schedules', { method: 'POST', body: input });
  },

  toggleSchedule(
    scheduleId: string,
    enabled: boolean,
  ): Promise<{ ok: true; schedule: ScheduleItem }> {
    return apiRequest(`/api/schedules/${encodeURIComponent(scheduleId)}/toggle`, {
      method: 'POST',
      body: { enabled },
    });
  },

  listApprovals(): Promise<{ ok: true; approvals: ApprovalItem[] }> {
    return apiRequest('/api/approvals');
  },

  decideApproval(
    approvalId: string,
    decision: 'approved' | 'rejected',
    reason: string,
    version?: number,
  ): Promise<{
    ok: true;
    approval: ApprovalItem;
    task: OrchestratedTask | null;
  }> {
    return apiRequest(`/api/approvals/${encodeURIComponent(approvalId)}/decide`, {
      method: 'POST',
      ifMatch: version,
      body: { decision, reason, decision_reason: reason },
    });
  },

  listModels(): Promise<{
    ok: true;
    primary_runtime: string;
    models: ModelInventoryItem[];
    compute_nodes: ComputeNodeItem[];
    trusted_endpoints: SystemOverviewResponse['trusted_endpoints'];
  }> {
    return apiRequest('/api/models');
  },

  getProviderStatus(): Promise<{ ok: true; status: ProviderStatusItem }> {
    return apiRequest('/api/providers/status');
  },

  probeModel(modelId: string): Promise<{
    ok: true;
    probe: {
      available: boolean;
      status: string;
      code: string;
      reason: string;
    };
  }> {
    return apiRequest(`/api/models/${encodeURIComponent(modelId)}/probe`, {
      method: 'POST',
      body: {},
    });
  },

  runWorkerTick(): Promise<{
    ok: true;
    report: {
      recovered_abandoned: number;
      schedules_triggered: number;
      task_executed: boolean;
      executed_task_id?: string;
      executed_status?: string;
    };
  }> {
    return apiRequest('/api/worker/tick', { method: 'POST', body: {} });
  },

  listAuditEvents(): Promise<{ ok: true; events: AuditLogItem[] }> {
    return apiRequest('/api/audit');
  },

  // -------------------- Stage 4.5 Profile, Sessions & MFA --------------------

  getProfile(): Promise<{ ok: true; profile: OwnerProfileInfo }> {
    return apiRequest('/api/auth/profile');
  },

  updateProfile(input: {
    display_name?: string;
    email?: string;
    timezone?: string;
  }): Promise<{ ok: true; profile: OwnerProfileInfo }> {
    return apiRequest('/api/auth/profile', { method: 'PATCH', body: input });
  },

  changePassword(input: {
    current_password: string;
    new_password: string;
  }): Promise<{ ok: true; revoked_other_sessions: number; password_changed_at: string }> {
    return apiRequest('/api/auth/password', { method: 'POST', body: input });
  },

  listSessions(includeRevoked = false): Promise<{
    ok: true;
    sessions: ActiveSessionInfo[];
  }> {
    return apiRequest(`/api/auth/sessions${includeRevoked ? '?include_revoked=true' : ''}`);
  },

  revokeSession(sessionId: string): Promise<{ ok: true; revoked_current: boolean }> {
    return apiRequest(`/api/auth/sessions/${encodeURIComponent(sessionId)}/revoke`, {
      method: 'POST',
      body: {},
    });
  },

  revokeOtherSessions(): Promise<{ ok: true; revoked_count: number }> {
    return apiRequest('/api/auth/sessions/revoke-others', {
      method: 'POST',
      body: {},
    });
  },

  listMfaFactors(): Promise<{
    ok: true;
    factors: MfaFactorInfo[];
    recovery_codes_remaining: number;
  }> {
    return apiRequest('/api/auth/mfa');
  },

  toggleMfaFactor(
    factorId: string,
    enabled: boolean,
    currentPassword: string,
  ): Promise<{ ok: true; factor: MfaFactorInfo }> {
    return apiRequest(`/api/auth/mfa/${encodeURIComponent(factorId)}/toggle`, {
      method: 'POST',
      body: { enabled, current_password: currentPassword },
    });
  },

  removeMfaFactor(
    factorId: string,
    currentPassword: string,
  ): Promise<{ ok: true; factor_id: string }> {
    return apiRequest(`/api/auth/mfa/${encodeURIComponent(factorId)}`, {
      method: 'DELETE',
      body: { current_password: currentPassword },
    });
  },

  regenerateRecoveryCodes(currentPassword: string): Promise<{
    ok: true;
    recovery_codes: string[];
  }> {
    return apiRequest('/api/auth/recovery-codes/regenerate', {
      method: 'POST',
      body: { current_password: currentPassword },
    });
  },

  // -------------------- Stage 4.5 Agent Management --------------------

  listAgents(filter?: {
    department?: AgentDepartment | 'all';
    status?: AgentStatus | 'all';
    limit?: number;
    offset?: number;
  }): Promise<{
    ok: true;
    agents: ManagedAgentItem[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const params = new URLSearchParams();
    if (filter?.department && filter.department !== 'all') {
      params.set('department', filter.department);
    }
    if (filter?.status && filter.status !== 'all') {
      params.set('status', filter.status);
    }
    if (filter?.limit !== undefined) params.set('limit', String(filter.limit));
    if (filter?.offset !== undefined) params.set('offset', String(filter.offset));
    const q = params.toString();
    return apiRequest(`/api/agents${q ? `?${q}` : ''}`);
  },

  createAgent(input: {
    id?: string;
    name: string;
    department: AgentDepartment;
    role: string;
    description: string;
    permitted_autonomy_level: 'L0' | 'L1' | 'L2' | 'L3';
    allowed_tool_ids: string[];
    preferred_model_ids: string[];
    backup_model_ids: string[];
    max_concurrent_jobs: number;
    timeout_ms: number;
    allowed_paths: string[];
    network_mode: 'none' | 'allowlisted_endpoints';
  }): Promise<{ ok: true; agent: ManagedAgentItem }> {
    return apiRequest('/api/agents', { method: 'POST', body: input });
  },

  updateAgent(
    agentId: string,
    input: Partial<Omit<ManagedAgentItem, 'id' | 'created_at' | 'updated_at'>>,
    version?: number,
  ): Promise<{ ok: true; agent: ManagedAgentItem }> {
    return apiRequest(`/api/agents/${encodeURIComponent(agentId)}`, {
      method: 'PATCH',
      ifMatch: version,
      body: input,
    });
  },

  setAgentStatus(
    agentId: string,
    status: AgentStatus,
    enabled: boolean,
    version?: number,
  ): Promise<{ ok: true; agent: ManagedAgentItem }> {
    return apiRequest(`/api/agents/${encodeURIComponent(agentId)}/status`, {
      method: 'POST',
      ifMatch: version,
      body: { status, enabled },
    });
  },

  getAgentHistory(agentId: string): Promise<{
    ok: true;
    agent: ManagedAgentItem;
    jobs: AgentExecutionJobItem[];
    logs: AgentExecutionLogItem[];
  }> {
    return apiRequest(`/api/agents/${encodeURIComponent(agentId)}/history`);
  },

  // -------------------- Stage 4.5 Model Management --------------------

  createModel(input: {
    model_id: string;
    model_name: string;
    model_family: string;
    model_version: string;
    source: ModelSource;
    repo_id: string;
    revision?: string;
    runtime_type: string;
    format?: string;
    size_mb?: number;
    quantization?: string;
    context_length?: number;
    compatibility_status?: 'verified' | 'untested' | 'unsupported';
    local_model_path?: string | null;
    controlled_runtime_endpoint?: string | null;
    enabled?: boolean;
  }): Promise<{ ok: true; model: ModelInventoryItem }> {
    return apiRequest('/api/models', { method: 'POST', body: input });
  },

  toggleModel(
    modelId: string,
    enabled: boolean,
    version?: number,
  ): Promise<{ ok: true; model: ModelInventoryItem }> {
    return apiRequest(`/api/models/${encodeURIComponent(modelId)}/toggle`, {
      method: 'POST',
      ifMatch: version,
      body: { enabled },
    });
  },

  setModelRole(
    modelId: string,
    role: 'default' | 'backup',
    version?: number,
  ): Promise<{ ok: true; model: ModelInventoryItem }> {
    return apiRequest(`/api/models/${encodeURIComponent(modelId)}/role`, {
      method: 'POST',
      ifMatch: version,
      body: { role },
    });
  },

  verifyModelInstall(modelId: string, version?: number): Promise<{
    ok: true;
    model: ModelInventoryItem;
  }> {
    return apiRequest(`/api/models/${encodeURIComponent(modelId)}/verify-install`, {
      method: 'POST',
      ifMatch: version,
      body: {},
    });
  },

  deleteModel(modelId: string, version?: number): Promise<{ ok: true; model_id: string }> {
    return apiRequest(`/api/models/${encodeURIComponent(modelId)}`, {
      method: 'DELETE',
      ifMatch: version,
    });
  },

  // -------------------- Stage 4.5 Worker & Compute Management --------------------

  listWorkers(limit = 50, offset = 0): Promise<{
    ok: true;
    workers: ManagedWorkerItem[];
    total: number;
  }> {
    return apiRequest(`/api/workers?limit=${limit}&offset=${offset}`);
  },

  createWorker(input: {
    worker_id?: string;
    name: string;
    runtime_type: string;
    node_id: string;
    base_url: string;
    requires_auth?: boolean;
    auth_token_env_var?: string | null;
    enabled?: boolean;
    approval_id?: string;
  }): Promise<{ ok: true; worker: ManagedWorkerItem }> {
    return apiRequest('/api/workers', { method: 'POST', body: input });
  },

  toggleWorker(
    workerId: string,
    enabled: boolean,
    approvalId?: string,
  ): Promise<{ ok: true; worker: ManagedWorkerItem }> {
    return apiRequest(`/api/workers/${encodeURIComponent(workerId)}/toggle`, {
      method: 'POST',
      body: { enabled, ...(approvalId ? { approval_id: approvalId } : {}) },
    });
  },

  probeWorker(workerId: string): Promise<{ ok: true; worker: ManagedWorkerItem }> {
    return apiRequest(`/api/workers/${encodeURIComponent(workerId)}/probe`, {
      method: 'POST',
      body: {},
    });
  },

  deleteWorker(
    workerId: string,
    approvalId?: string,
  ): Promise<{ ok: true; worker_id: string }> {
    const query = approvalId
      ? `?approval_id=${encodeURIComponent(approvalId)}`
      : '';
    return apiRequest(
      `/api/workers/${encodeURIComponent(workerId)}${query}`,
      { method: 'DELETE' },
    );
  },

  // -------------------- Stage 4.5 Project & Website Management --------------------

  listProjects(filter?: {
    environment?: ExecutionEnvironment | 'all';
    limit?: number;
    offset?: number;
  }): Promise<{
    ok: true;
    projects: ManagedProjectItem[];
    total: number;
  }> {
    const params = new URLSearchParams();
    if (filter?.environment && filter.environment !== 'all') {
      params.set('environment', filter.environment);
    }
    if (filter?.limit !== undefined) params.set('limit', String(filter.limit));
    if (filter?.offset !== undefined) params.set('offset', String(filter.offset));
    const q = params.toString();
    return apiRequest(`/api/projects${q ? `?${q}` : ''}`);
  },

  createProject(input: {
    name: string;
    slug?: string;
    project_type: ManagedProjectType;
    description?: string;
    domain_url?: string | null;
    workspace_path?: string;
    environment: ExecutionEnvironment;
    assigned_agent_ids: string[];
  }): Promise<{ ok: true; project: ManagedProjectItem }> {
    return apiRequest('/api/projects', { method: 'POST', body: input });
  },

  updateProject(
    projectId: string,
    input: Partial<{
      name: string;
      slug: string;
      project_type: ManagedProjectType;
      description: string;
      domain_url: string | null;
      workspace_path: string;
      environment: ExecutionEnvironment;
      assigned_agent_ids: string[];
      canonical_status: 'draft' | 'active' | 'paused' | 'archived' | 'completed';
    }>,
    version?: number,
  ): Promise<{ ok: true; project: ManagedProjectItem }> {
    return apiRequest(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      ifMatch: version,
      body: input,
    });
  },

  deployProject(
    projectId: string,
    input: {
      target_environment?: ExecutionEnvironment;
      notes?: string;
      approval_id?: string;
    },
    version?: number,
  ): Promise<{
    ok: true;
    project: ManagedProjectItem;
    requires_approval: boolean;
    approval?: ApprovalItem;
  }> {
    return apiRequest(`/api/projects/${encodeURIComponent(projectId)}/deploy`, {
      method: 'POST',
      ifMatch: version,
      body: input,
    });
  },

  deleteProject(
    projectId: string,
    version?: number,
  ): Promise<{ ok: true; project_id: string }> {
    return apiRequest(`/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
      ifMatch: version,
    });
  },

  // -------------------- M1 Owner Conversations --------------------

  listConversations(params: {
    q?: string;
    archived?: boolean;
    project_id?: string;
    limit?: number;
    cursor?: string;
  } = {}): Promise<{
    ok: true;
    conversations: ConversationItem[];
    next_cursor: string | null;
    has_more: boolean;
  }> {
    const query = new URLSearchParams();
    if (params.q) query.set('q', params.q);
    if (params.archived) query.set('archived', 'true');
    if (params.project_id) query.set('project_id', params.project_id);
    if (params.limit) query.set('limit', String(params.limit));
    if (params.cursor) query.set('cursor', params.cursor);
    const suffix = query.toString();
    return apiRequest(`/api/v1/conversations${suffix ? `?${suffix}` : ''}`);
  },

  createConversation(
    input: { title?: string; project_id?: string | null; agent_id?: string | null },
    idempotencyKey: string,
  ): Promise<{ ok: true; conversation: ConversationItem }> {
    return apiRequest('/api/v1/conversations', {
      method: 'POST',
      idempotencyKey,
      body: input,
    });
  },

  getConversation(
    conversationId: string,
  ): Promise<{ ok: true; conversation: ConversationItem }> {
    return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}`);
  },

  updateConversation(
    conversationId: string,
    input: Partial<{
      title: string;
      status: 'active' | 'archived';
      project_id: string | null;
      agent_id: string | null;
    }>,
    version: number,
  ): Promise<{ ok: true; conversation: ConversationItem }> {
    return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      ifMatch: version,
      body: input,
    });
  },

  deleteConversation(
    conversationId: string,
    version: number,
  ): Promise<{ ok: true; conversation_id: string; deleted: true }> {
    return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
      ifMatch: version,
    });
  },

  listConversationMessages(
    conversationId: string,
    params: { limit?: number; after_message_id?: string } = {},
  ): Promise<{ ok: true; messages: ConversationMessageItem[]; has_more: boolean }> {
    const query = new URLSearchParams();
    if (params.limit) query.set('limit', String(params.limit));
    if (params.after_message_id) query.set('after_message_id', params.after_message_id);
    const suffix = query.toString();
    return apiRequest(
      `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages${suffix ? `?${suffix}` : ''}`,
    );
  },

  appendConversationMessage(
    conversationId: string,
    input: {
      content: string;
      requested_agent_id?: string | null;
      client_message_id?: string;
      attachment_ids?: string[];
    },
    idempotencyKey: string,
  ): Promise<{
    ok: true;
    user_message: ConversationMessageItem;
    assistant_message: ConversationMessageItem;
    stream_url: string;
    duplicate: boolean;
  }> {
    return apiRequest(
      `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: 'POST', idempotencyKey, body: input },
    );
  },

  stopConversationMessage(
    messageId: string,
  ): Promise<{ ok: true; message: ConversationMessageItem }> {
    return apiRequest(`/api/v1/messages/${encodeURIComponent(messageId)}/stop`, {
      method: 'POST',
      body: {},
    });
  },

  // -------------------- Phase 5 Organisation Execution --------------------

  getOrganisation(): Promise<{ ok: true; data: OrganisationOrgViewItem }> {
    return apiRequest('/api/v1/organisation/org');
  },

  getOrganisationHealth(
    staleAfterMinutes = 15,
  ): Promise<{ ok: true; data: OrganisationHealthItem }> {
    return apiRequest(
      `/api/v1/organisation/health?stale_after_minutes=${encodeURIComponent(String(staleAfterMinutes))}`,
    );
  },

  listOrganisationDepartments(): Promise<{
    ok: true;
    data: { departments: OrganisationDepartmentItem[] };
  }> {
    return apiRequest('/api/v1/organisation/departments');
  },

  listOrganisationAgents(): Promise<{
    ok: true;
    data: { agents: OrganisationAgentItem[] };
  }> {
    return apiRequest('/api/v1/organisation/agents');
  },

  getOrganisationAgentReadiness(
    agentId: string,
  ): Promise<{ ok: true; data: OrganisationExecutionReadinessItem }> {
    return apiRequest(
      `/api/v1/organisation/agents/${encodeURIComponent(agentId)}/readiness`,
    );
  },

  analyzeOrganisationMission(input: {
    objective: string;
    mission_id?: string | null;
    priority?: number;
    deadline_at?: string | null;
    requested_department_ids?: string[];
    max_departments?: number;
  }): Promise<{
    ok: true;
    data: { analysis: OrganisationCeoAnalysisItem; department_ids: string[] };
  }> {
    return apiRequest('/api/v1/organisation/analyze', {
      method: 'POST',
      body: input,
    });
  },

  getOrganisationWorkforce(): Promise<{
    ok: true;
    data: OrganisationWorkforceInventoryItem;
  }> {
    return apiRequest('/api/v1/organisation/workforce');
  },

  routeOrganisationMission(input: {
    objective: string;
    mission_id?: string | null;
    priority?: number;
    deadline_at?: string | null;
    requested_department_ids?: string[];
    requested_agent_ids?: string[];
    workspace_files?: Array<{ path: string; content: string }>;
    test_command?: string;
    max_departments?: number;
  }): Promise<{ ok: true; data: { plan: OrganisationRoutePlanItem } }> {
    return apiRequest('/api/v1/organisation/route', {
      method: 'POST',
      body: input,
    });
  },

  listOrganisationPlans(limit = 50): Promise<{
    ok: true;
    data: { plans: OrganisationRoutePlanItem[] };
  }> {
    return apiRequest(`/api/v1/organisation/plans?limit=${encodeURIComponent(String(limit))}`);
  },

  getOrganisationPlanReadiness(
    planId: string,
  ): Promise<{ ok: true; data: OrganisationPlanReadinessItem }> {
    return apiRequest(
      `/api/v1/organisation/plans/${encodeURIComponent(planId)}/readiness`,
    );
  },

  answerOrganisationClarifications(
    planId: string,
    answers: Array<{ question_id: string; answer: string }>,
  ): Promise<{ ok: true; data: { plan: OrganisationRoutePlanItem } }> {
    return apiRequest(
      `/api/v1/organisation/plans/${encodeURIComponent(planId)}/clarifications`,
      { method: 'POST', body: { answers } },
    );
  },

  approveOrganisationPlan(
    planId: string,
    reason?: string,
  ): Promise<{ ok: true; data: { plan: OrganisationRoutePlanItem } }> {
    return apiRequest(
      `/api/v1/organisation/plans/${encodeURIComponent(planId)}/approve`,
      { method: 'POST', body: reason ? { reason } : {} },
    );
  },

  dispatchOrganisationPlan(
    planId: string,
  ): Promise<{
    ok: true;
    data: { dispatch: OrganisationDispatchItem; duplicate: boolean };
  }> {
    return apiRequest(
      `/api/v1/organisation/plans/${encodeURIComponent(planId)}/dispatch`,
      { method: 'POST', body: {} },
    );
  },

  listOrganisationDispatches(limit = 50): Promise<{
    ok: true;
    data: { dispatches: OrganisationDispatchItem[] };
  }> {
    return apiRequest(
      `/api/v1/organisation/dispatches?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  getOrganisationDispatch(
    dispatchId: string,
  ): Promise<{ ok: true; data: { dispatch: OrganisationDispatchItem } }> {
    return apiRequest(
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}`,
    );
  },

  getOrganisationDispatchRecovery(
    dispatchId: string,
  ): Promise<{ ok: true; data: { recovery: OrganisationDispatchRecoveryItem } }> {
    return apiRequest(
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}/recovery`,
    );
  },

  recordOrganisationRecoveryAction(
    dispatchId: string,
    input: {
      action: 'retry' | 'reassign' | 'escalate' | 'pause' | 'cancel';
      reason: string;
      task_ids?: string[];
    },
  ): Promise<{ ok: true; data: { dispatch: OrganisationDispatchItem } }> {
    return apiRequest(
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}/recovery-actions`,
      { method: 'POST', body: input },
    );
  },

  cancelOrganisationDispatch(
    dispatchId: string,
    reason: string,
  ): Promise<{
    ok: true;
    data: { dispatch: OrganisationDispatchItem; cancelled_count: number };
  }> {
    return apiRequest(
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}/cancel`,
      { method: 'POST', body: { reason } },
    );
  },

  processOrganisationDispatch(
    dispatchId: string,
    limit = 20,
  ): Promise<{ ok: true; data: { dispatch: OrganisationDispatchItem } }> {
    return apiRequest(
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}/process`,
      { method: 'POST', body: { limit } },
    );
  },

  getMissionRuntimeStatus(): Promise<{
    ok: true;
    runtime: OrganisationRuntimeTickItem & {
      running: boolean;
      paused: boolean;
      pause_reason: string | null;
      interval_ms: number;
      last_tick_at: string | null;
      tick_count: number;
      last_tick: OrganisationRuntimeTickItem | null;
    };
  }> {
    return apiRequest('/api/runtime/status');
  },

  // -------------------- Personalisation --------------------

  getPersonalizationOverview(): Promise<{ ok: true; data: PersonalizationOverview }> {
    return apiRequest('/api/v1/personalization/overview');
  },

  // -------------------- Owner HQ missions --------------------

  compileMission(input: {
    instruction: string;
    project_id?: string | null;
    conversation_id?: string | null;
    environment?: ExecutionEnvironment;
    autonomy_level?: AutonomyLevel;
    idempotency_key?: string | null;
    parent_mission_id?: string | null;
    deadline_at?: string | null;
    priority?: number;
    workspace_files?: Array<{ path: string; content: string }>;
    test_command?: string | null;
    require_plan_approval?: boolean;
    use_local_model?: boolean;
  }): Promise<{
    ok: true;
    duplicate: boolean;
    mission: MissionItem;
    steps: MissionDetailItem['steps'];
    plan: MissionItem['plan'];
    clarification_questions: string[];
  }> {
    return apiRequest('/api/missions/compile', { method: 'POST', body: input });
  },

  listMissions(status?: MissionStatusItem): Promise<{ ok: true; missions: MissionItem[] }> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiRequest(`/api/missions${query}`);
  },

  getMission(missionId: string): Promise<{ ok: true } & MissionDetailItem> {
    return apiRequest(`/api/missions/${encodeURIComponent(missionId)}`);
  },

  getMissionMetrics(): Promise<{
    ok: true;
    metrics: MissionMetricsItem;
    runtime: Record<string, unknown>;
  }> {
    return apiRequest('/api/missions/metrics');
  },

  startMission(
    missionId: string,
    expectedVersion?: number,
  ): Promise<{
    ok: true;
    mission: MissionItem;
    steps: MissionDetailItem['steps'];
    delegation_project_id: string;
    root_task_id: string;
  }> {
    return apiRequest(`/api/missions/${encodeURIComponent(missionId)}/start`, {
      method: 'POST',
      body: { expected_version: expectedVersion },
    });
  },

  cancelMission(
    missionId: string,
    reason: string,
  ): Promise<{ ok: true; mission: MissionItem; steps: MissionDetailItem['steps'] }> {
    return apiRequest(`/api/missions/${encodeURIComponent(missionId)}/cancel`, {
      method: 'POST',
      body: { reason },
    });
  },

  approveMissionPlan(
    missionId: string,
    expectedVersion?: number,
    note?: string,
  ): Promise<{ ok: true; mission: MissionItem }> {
    return apiRequest(`/api/missions/${encodeURIComponent(missionId)}/plan/approve`, {
      method: 'POST',
      body: { expected_version: expectedVersion, note: note ?? null },
    });
  },

  rejectMissionPlan(
    missionId: string,
    reason: string,
    expectedVersion?: number,
  ): Promise<{ ok: true; mission: MissionItem }> {
    return apiRequest(`/api/missions/${encodeURIComponent(missionId)}/plan/reject`, {
      method: 'POST',
      body: { reason, expected_version: expectedVersion },
    });
  },

  clarifyMission(
    missionId: string,
    answers: Array<{ question: string; answer: string }>,
  ): Promise<{
    ok: true;
    mission: MissionItem;
    steps: MissionDetailItem['steps'];
    plan: MissionItem['plan'];
    clarification_questions: string[];
  }> {
    return apiRequest(`/api/missions/${encodeURIComponent(missionId)}/clarify`, {
      method: 'POST',
      body: { answers },
    });
  },

  getMissionReport(missionId: string): Promise<{ ok: true; report: MissionReportItem }> {
    return apiRequest(`/api/missions/${encodeURIComponent(missionId)}/report`);
  },

  pauseMissionRuntime(reason: string): Promise<{ ok: true }> {
    return apiRequest('/api/runtime/pause', { method: 'POST', body: { reason } });
  },

  resumeMissionRuntime(): Promise<{ ok: true }> {
    return apiRequest('/api/runtime/resume', { method: 'POST', body: {} });
  },

  runMissionRuntimeTick(): Promise<{ ok: true; report: Record<string, unknown> }> {
    return apiRequest('/api/runtime/tick', { method: 'POST', body: {} });
  },



  updatePersonalizationProfile(
    patch: Partial<PersonalizationProfile>,
    expectedVersion?: number,
  ): Promise<{ ok: true; data: PersonalizationProfile }> {
    return apiRequest('/api/v1/personalization/profile', {
      method: 'PUT',
      body: { ...patch, expected_version: expectedVersion },
    });
  },

  recordPersonalizationSignal(input: {
    category: PersonalizationObservation['category'];
    key: string;
    value: string;
    project_id?: string | null;
  }): Promise<{ ok: true; data: PersonalizationObservation }> {
    return apiRequest('/api/v1/personalization/observations', {
      method: 'POST',
      body: input,
    });
  },

  confirmPersonalizationSuggestion(
    observationId: string,
  ): Promise<{ ok: true; data: { observation: PersonalizationObservation; profile: PersonalizationProfile } }> {
    return apiRequest(
      `/api/v1/personalization/suggestions/${encodeURIComponent(observationId)}/confirm`,
      { method: 'POST', body: {} },
    );
  },

  dismissPersonalizationSuggestion(
    observationId: string,
  ): Promise<{ ok: true; data: PersonalizationObservation }> {
    return apiRequest(
      `/api/v1/personalization/suggestions/${encodeURIComponent(observationId)}/dismiss`,
      { method: 'POST', body: {} },
    );
  },

  getMemory(params: {
    category?: MemoryCategory;
    verification?: MemoryVerificationStatus;
    authority?: MemoryAuthority;
    q?: string;
    project_id?: string;
    limit?: number;
  } = {}): Promise<{
    ok: true;
    data: {
      entries: MemoryEntryItem[];
      counts: Record<MemoryCategory, number>;
      rules: OwnerRulesState;
      conflicts: MemoryConflictItem[];
    };
  }> {
    const query = new URLSearchParams();
    if (params.category) query.set('category', params.category);
    if (params.verification) query.set('verification', params.verification);
    if (params.authority) query.set('authority', params.authority);
    if (params.q) query.set('q', params.q);
    if (params.project_id) query.set('project_id', params.project_id);
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString();
    return apiRequest(`/api/v1/personalization/memory${suffix ? `?${suffix}` : ''}`);
  },

  updateMemoryEntry(
    entryId: string,
    input: Partial<{
      title: string;
      content: string;
      confidence: number;
      source_reference: string | null;
      authority: MemoryAuthority;
      memory_category: MemoryCategory;
      verification_status: MemoryVerificationStatus;
    }>,
    expectedVersion?: number,
  ): Promise<{ ok: true; entry: MemoryEntryItem }> {
    return apiRequest(`/api/context/${encodeURIComponent(entryId)}`, {
      method: 'PATCH',
      body: { ...input, expected_version: expectedVersion },
    });
  },

  archiveMemoryEntry(
    entryId: string,
    expectedVersion?: number,
  ): Promise<{ ok: true; entry: MemoryEntryItem }> {
    const suffix = expectedVersion !== undefined ? `?expected_version=${expectedVersion}` : '';
    return apiRequest(`/api/context/${encodeURIComponent(entryId)}${suffix}`, {
      method: 'DELETE',
    });
  },

  getRules(): Promise<{
    ok: true;
    data: { rules: OwnerRulesState; history: OwnerRuleVersion[] };
  }> {
    return apiRequest('/api/v1/personalization/rules');
  },

  saveRules(
    content: string,
    expectedVersion?: number,
  ): Promise<{
    ok: true;
    data: { rules: OwnerRulesState; conflicts: OwnerRuleConflict[] };
  }> {
    return apiRequest('/api/v1/personalization/rules', {
      method: 'PUT',
      body: { content, expected_version: expectedVersion },
    });
  },

  getConversationSummary(
    conversationId: string,
  ): Promise<{ ok: true; data: { summary: ConversationSummary } }> {
    return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}/summary`);
  },

  conversationStreamUrl(messageId: string): string {
    return `/api/v1/messages/${encodeURIComponent(messageId)}/stream`;
  },

  openConversationStream(
    messageId: string,
    handlers: {
      onEvent: (event: ConversationStreamEvent) => void;
      onEnd?: (status: string) => void;
      onError?: () => void;
    },
  ): EventSource {
    const source = new EventSource(this.conversationStreamUrl(messageId));
    const eventTypes = [
      'message.pending',
      'message.delta',
      'message.citation',
      'message.action',
      'message.done',
      'message.error',
      'message.stopped',
    ];
    for (const eventType of eventTypes) {
      source.addEventListener(eventType, (event) => {
        const payload = JSON.parse((event as MessageEvent).data) as Record<string, unknown>;
        handlers.onEvent({
          event_id: Number((event as MessageEvent).lastEventId || 0),
          message_id: messageId,
          event_type: eventType,
          data: payload,
          created_at: new Date().toISOString(),
        });
      });
    }
    source.addEventListener('stream.end', (event) => {
      const payload = JSON.parse((event as MessageEvent).data) as { status?: unknown };
      handlers.onEnd?.(typeof payload.status === 'string' ? payload.status : 'complete');
      source.close();
    });
    source.onerror = () => handlers.onError?.();
    return source;
  },

  // -------------------- Autonomous Core --------------------

  listAutonomousTasks(): Promise<{ ok: true; tasks: AutonomousTaskItem[] }> {
    return apiRequest('/api/v1/autonomous/tasks');
  },

  getAutonomousTask(taskId: string): Promise<{ ok: true; data: AutonomousTaskDetailItem }> {
    return apiRequest(`/api/v1/autonomous/tasks/${encodeURIComponent(taskId)}`);
  },

  createAutonomousTask(input: {
    objective: string;
    project_id?: string | null;
    constraints?: string[];
    research_query?: string | null;
    research_urls?: string[];
    use_local_model?: boolean;
    engineering_model?: boolean;
    live_test?: boolean;
    auto_approve_plan?: boolean;
    test_command?: string | null;
    max_attempts?: number;
  }): Promise<{ ok: true; data: AutonomousTaskItem }> {
    return apiRequest('/api/v1/autonomous/tasks', { method: 'POST', body: input });
  },

  startAutonomousTask(
    taskId: string,
    clarificationAnswers?: string[],
  ): Promise<{ ok: true; data: AutonomousTaskItem }> {
    return apiRequest(`/api/v1/autonomous/tasks/${encodeURIComponent(taskId)}/start`, {
      method: 'POST',
      body: { clarification_answers: clarificationAnswers ?? [] },
    });
  },

  approveAutonomousPlan(taskId: string): Promise<{ ok: true; data: AutonomousTaskItem }> {
    return apiRequest(`/api/v1/autonomous/tasks/${encodeURIComponent(taskId)}/approve`, {
      method: 'POST',
      body: {},
    });
  },

  cancelAutonomousTask(
    taskId: string,
    reason: string,
  ): Promise<{ ok: true; data: AutonomousTaskItem }> {
    return apiRequest(`/api/v1/autonomous/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST',
      body: { reason },
    });
  },

  recoverAutonomousTasks(): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest('/api/v1/autonomous/recover', { method: 'POST', body: {} });
  },

  // -------------------- Stage 4.6 Department Agents & Orchestration --------------------

  getStage46Overview(): Promise<{ ok: true } & Stage46Overview> {
    return apiRequest('/api/stage46/overview');
  },

  listStage46Agents(): Promise<{
    ok: true;
    agents: DepartmentAgentItem[];
    sandbox: SandboxCapabilitiesItem | null;
  }> {
    return apiRequest('/api/stage46/agents');
  },

  getStage46Sandbox(): Promise<{ ok: true; sandbox: SandboxCapabilitiesItem | null }> {
    return apiRequest('/api/stage46/sandbox');
  },

  listStage46Projects(): Promise<{ ok: true; projects: DelegationProjectItem[] }> {
    return apiRequest('/api/stage46/projects');
  },

  createStage46Project(input: {
    name: string;
    objective: string;
    context?: Record<string, unknown>;
    environment?: 'sandbox' | 'local' | 'staging';
    idempotency_key?: string;
  }): Promise<{
    ok: true;
    project: DelegationProjectItem;
    task: DelegationTaskItem;
    duplicate: boolean;
  }> {
    return apiRequest('/api/stage46/projects', { method: 'POST', body: input });
  },

  listStage46Tasks(filter?: {
    project_id?: string;
    agent_id?: string;
    status?: DelegationTaskStatus;
    limit?: number;
  }): Promise<{
    ok: true;
    tasks: DelegationTaskItem[];
    metrics: DelegationMetrics;
  }> {
    const params = new URLSearchParams();
    if (filter?.project_id) params.set('project_id', filter.project_id);
    if (filter?.agent_id) params.set('agent_id', filter.agent_id);
    if (filter?.status) params.set('status', filter.status);
    if (filter?.limit !== undefined) params.set('limit', String(filter.limit));
    const q = params.toString();
    return apiRequest(`/api/stage46/tasks${q ? `?${q}` : ''}`);
  },

  getStage46Task(taskId: string): Promise<{
    ok: true;
    task: DelegationTaskItem;
    project: DelegationProjectItem | null;
    events: DelegationTaskEventItem[];
    children: DelegationTaskItem[];
  }> {
    return apiRequest(`/api/stage46/tasks/${encodeURIComponent(taskId)}`);
  },

  cancelStage46Task(taskId: string, reason: string): Promise<{
    ok: true;
    task: DelegationTaskItem;
    cancelled_count: number;
  }> {
    return apiRequest(`/api/stage46/tasks/${encodeURIComponent(taskId)}/cancel`, {
      method: 'POST',
      body: { reason },
    });
  },

  processStage46Queue(limit = 5): Promise<{
    ok: true;
    summary: {
      processed: number;
      completed: number;
      failed: number;
      waiting_for_approval: number;
    };
    metrics: DelegationMetrics;
  }> {
    return apiRequest('/api/stage46/queue/process', {
      method: 'POST',
      body: { limit },
    });
  },

  getStage46Metrics(): Promise<{
    ok: true;
    metrics: DelegationMetrics;
    alerts: DelegationAlertItem[];
    workers: WorkerHeartbeatItem[];
  }> {
    return apiRequest('/api/stage46/metrics');
  },

  acknowledgeStage46Alert(alertId: string): Promise<{ ok: true; alert_id: string }> {
    return apiRequest(`/api/stage46/alerts/${encodeURIComponent(alertId)}/ack`, {
      method: 'POST',
      body: {},
    });
  },

  // -------------------- Stage 4.5 System Administration --------------------

  getSystemAdmin(): Promise<{ ok: true; admin: SystemAdminOverview }> {
    return apiRequest('/api/system/admin');
  },

  updateSystemConfig(input: Partial<SystemConfigSettings>): Promise<{
    ok: true;
    config: SystemConfigSettings;
  }> {
    return apiRequest('/api/system/config', { method: 'PATCH', body: input });
  },

  listSystemLogs(filter?: {
    source?: 'all' | 'audit' | 'task_event' | 'agent_execution';
    severity?: 'all' | 'info' | 'warn' | 'error';
    limit?: number;
    offset?: number;
  }): Promise<{
    ok: true;
    logs: UnifiedLogEntry[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const params = new URLSearchParams();
    if (filter?.source) params.set('source', filter.source);
    if (filter?.severity) params.set('severity', filter.severity);
    if (filter?.limit !== undefined) params.set('limit', String(filter.limit));
    if (filter?.offset !== undefined) params.set('offset', String(filter.offset));
    const q = params.toString();
    return apiRequest(`/api/system/logs${q ? `?${q}` : ''}`);
  },

  createBackup(): Promise<{ ok: true; backup: SystemBackupItem }> {
    return apiRequest('/api/system/backups', { method: 'POST', body: {} });
  },

  restoreBackup(backupId: string): Promise<{ ok: true; backup: SystemBackupItem }> {
    return apiRequest(`/api/system/backups/${encodeURIComponent(backupId)}/restore`, {
      method: 'POST',
      body: {},
    });
  },

  getBusinessBrief(productId?: string | null): Promise<{
    ok: true;
    data: {
      brief: BusinessBriefItem | null;
      defaults: BusinessBriefContent;
      context: BusinessBriefContextItem;
    };
  }> {
    const params = new URLSearchParams();
    if (productId) params.set('product_id', productId);
    const q = params.toString();
    return apiRequest(`/api/business/brief${q ? `?${q}` : ''}`);
  },

  saveBusinessBrief(input: {
    product_id?: string | null;
    content: Partial<BusinessBriefContent>;
  }): Promise<{ ok: true; data: { brief: BusinessBriefItem } }> {
    return apiRequest('/api/business/brief', { method: 'POST', body: input });
  },

  approveBusinessBrief(briefId: string): Promise<{
    ok: true;
    data: { brief: BusinessBriefItem };
  }> {
    return apiRequest(`/api/business/brief/${encodeURIComponent(briefId)}/approve`, {
      method: 'POST',
      body: {},
    });
  },

  listBusinessBriefs(productId?: string | null, limit = 20): Promise<{
    ok: true;
    data: { briefs: BusinessBriefItem[] };
  }> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (productId) params.set('product_id', productId);
    return apiRequest(`/api/business/briefs?${params.toString()}`);
  },

  listBusinessProducts(limit = 100): Promise<{
    ok: true;
    data: { products: BusinessProductItem[] };
  }> {
    return apiRequest(`/api/business/products?limit=${limit}`);
  },

  createBusinessProduct(input: {
    name: string;
    description: string;
  }): Promise<{ ok: true; data: { product: BusinessProductItem } }> {
    return apiRequest('/api/business/products', { method: 'POST', body: input });
  },


  // -------------------- Phase 20 Workforce Registry --------------------

  getWorkforceOrg(): Promise<{ ok: true; data: WorkforceOrgItem }> {
    return apiRequest('/api/v1/workforce/org');
  },

  listWorkforceRoles(departmentId?: WorkforceDepartmentId): Promise<{
    ok: true;
    data: { roles: WorkforceRoleItem[] };
  }> {
    const q = departmentId ? `?department_id=${encodeURIComponent(departmentId)}` : '';
    return apiRequest(`/api/v1/workforce/roles${q}`);
  },

  listWorkforceEmployees(filter?: {
    department_id?: WorkforceDepartmentId;
    status?: WorkforceEmployeeStatus;
    role_id?: string;
  }): Promise<{ ok: true; data: { employees: WorkforceEmployeeItem[] } }> {
    const params = new URLSearchParams();
    if (filter?.department_id) params.set('department_id', filter.department_id);
    if (filter?.status) params.set('status', filter.status);
    if (filter?.role_id) params.set('role_id', filter.role_id);
    const q = params.toString();
    return apiRequest(`/api/v1/workforce/employees${q ? `?${q}` : ''}`);
  },

  instantiateWorkforceEmployee(input: {
    role_id: string;
    display_name?: string;
    manager_employee_id?: string | null;
  }): Promise<{ ok: true; data: { employee: WorkforceEmployeeItem } }> {
    return apiRequest('/api/v1/workforce/employees', { method: 'POST', body: input });
  },

  setWorkforceEmployeeState(
    employeeId: string,
    action: 'activate' | 'idle' | 'block' | 'retire',
  ): Promise<{ ok: true; data: { employee: WorkforceEmployeeItem } }> {
    return apiRequest(
      `/api/v1/workforce/employees/${encodeURIComponent(employeeId)}/${action}`,
      { method: 'POST', body: {} },
    );
  },

  updateWorkforceEmployeePolicy(
    employeeId: string,
    input: {
      model_policy?: string;
      tool_allowlist?: string[];
      permission_scopes?: string[];
      autonomy_level?: string;
    },
  ): Promise<{ ok: true; data: { employee: WorkforceEmployeeItem } }> {
    return apiRequest(
      `/api/v1/workforce/employees/${encodeURIComponent(employeeId)}/policy`,
      { method: 'PATCH', body: input },
    );
  },

  listWorkforceAssignments(filter?: {
    employee_id?: string;
    department_id?: WorkforceDepartmentId;
    project_id?: string;
    status?: string;
    limit?: number;
  }): Promise<{ ok: true; data: { assignments: WorkforceAssignmentItem[] } }> {
    const params = new URLSearchParams();
    if (filter?.employee_id) params.set('employee_id', filter.employee_id);
    if (filter?.department_id) params.set('department_id', filter.department_id);
    if (filter?.project_id) params.set('project_id', filter.project_id);
    if (filter?.status) params.set('status', filter.status);
    if (filter?.limit !== undefined) params.set('limit', String(filter.limit));
    const q = params.toString();
    return apiRequest(`/api/v1/workforce/assignments${q ? `?${q}` : ''}`);
  },

  assignWorkforceWork(input: {
    employee_id: string;
    title: string;
    description?: string;
    project_id?: string | null;
    task_id?: string | null;
    priority?: number;
    workload_units?: number;
  }): Promise<{ ok: true; data: { assignment: WorkforceAssignmentItem } }> {
    return apiRequest('/api/v1/workforce/assignments', { method: 'POST', body: input });
  },

  completeWorkforceAssignment(
    assignmentId: string,
    evidenceRefs: string[],
  ): Promise<{ ok: true; data: { assignment: WorkforceAssignmentItem } }> {
    return apiRequest(
      `/api/v1/workforce/assignments/${encodeURIComponent(assignmentId)}/complete`,
      { method: 'POST', body: { evidence_refs: evidenceRefs } },
    );
  },

  cancelWorkforceAssignment(
    assignmentId: string,
    reason: string,
  ): Promise<{ ok: true; data: { assignment: WorkforceAssignmentItem } }> {
    return apiRequest(
      `/api/v1/workforce/assignments/${encodeURIComponent(assignmentId)}/cancel`,
      { method: 'POST', body: { reason } },
    );
  },

  listWorkforceReviews(filter?: {
    employee_id?: string;
    reviewer_employee_id?: string;
    assignment_id?: string;
    limit?: number;
  }): Promise<{ ok: true; data: { reviews: WorkforceReviewItem[] } }> {
    const params = new URLSearchParams();
    if (filter?.employee_id) params.set('employee_id', filter.employee_id);
    if (filter?.reviewer_employee_id) params.set('reviewer_employee_id', filter.reviewer_employee_id);
    if (filter?.assignment_id) params.set('assignment_id', filter.assignment_id);
    if (filter?.limit !== undefined) params.set('limit', String(filter.limit));
    const q = params.toString();
    return apiRequest(`/api/v1/workforce/reviews${q ? `?${q}` : ''}`);
  },

  createWorkforceReview(input: {
    employee_id: string;
    reviewer_employee_id: string;
    assignment_id?: string | null;
    period_start: string;
    period_end: string;
    on_time: boolean;
    first_pass: boolean;
    rework_count?: number;
    cost_usd?: number;
    evidence_quality?: number;
    verdict: WorkforceReviewVerdict;
    summary: string;
    security_fix?: boolean;
  }): Promise<{ ok: true; data: { review: WorkforceReviewItem } }> {
    return apiRequest('/api/v1/workforce/reviews', { method: 'POST', body: input });
  },

  getWorkforcePerformance(
    employeeId: string,
  ): Promise<{ ok: true; data: { performance: WorkforcePerformanceItem } }> {
    return apiRequest(
      `/api/v1/workforce/employees/${encodeURIComponent(employeeId)}/performance`,
    );
  },

  runWorkforceDepartmentCycle(
    departmentId: WorkforceDepartmentId,
    input: { objective: string; project_id?: string | null; constraints?: string[] },
  ): Promise<{ ok: true; data: { cycle: WorkforceCycleItem } }> {
    return apiRequest(
      `/api/v1/workforce/departments/${encodeURIComponent(departmentId)}/cycle`,
      { method: 'POST', body: input },
    );
  },

  // ==================== Phase 21 Security Division ====================

  getSecurityDivisionOverview(): Promise<{ ok: true; data: SecurityDivisionOverviewItem }> {
    return apiRequest('/api/v1/security/division/overview');
  },

  listSecurityAssets(): Promise<{ ok: true; data: { assets: SecurityAssetItem[] } }> {
    return apiRequest('/api/v1/security/assets');
  },

  registerSecurityAsset(input: {
    name: string;
    kind: string;
    target: string;
    environment: string;
    ownership_proof: {
      target: string;
      type: 'dns_txt' | 'file' | 'registrar';
      value: string;
      verified?: boolean;
    };
    excluded_paths?: string[];
  }): Promise<{ ok: true; data: { asset: SecurityAssetItem } }> {
    return apiRequest('/api/v1/security/assets', { method: 'POST', body: input });
  },

  authorizeSecurityAsset(assetId: string): Promise<{ ok: true; data: { asset: SecurityAssetItem } }> {
    return apiRequest(`/api/v1/security/assets/${encodeURIComponent(assetId)}/authorize`, {
      method: 'POST',
    });
  },

  revokeSecurityAsset(assetId: string): Promise<{ ok: true; data: { asset: SecurityAssetItem } }> {
    return apiRequest(`/api/v1/security/assets/${encodeURIComponent(assetId)}/revoke`, {
      method: 'POST',
    });
  },

  listSecurityEngagements(): Promise<{
    ok: true;
    data: { engagements: SecurityDivisionEngagementItem[] };
  }> {
    return apiRequest('/api/v1/security/engagements');
  },

  createSecurityEngagement(input: {
    asset_ids: string[];
    time_window: { starts_at: string; ends_at: string };
    rate_limit: { requests_per_second: number; max_requests?: number };
    excluded_paths?: string[];
    capabilities?: string[];
    lab_mode?: boolean;
    production_approved?: boolean;
  }): Promise<{ ok: true; data: { engagement: SecurityDivisionEngagementItem } }> {
    return apiRequest('/api/v1/security/engagements', { method: 'POST', body: input });
  },

  emergencyStopSecurityEngagement(
    engagementId: string,
    reason: string,
  ): Promise<{ ok: true; data: { engagement: SecurityDivisionEngagementItem } }> {
    return apiRequest(
      `/api/v1/security/engagements/${encodeURIComponent(engagementId)}/emergency-stop`,
      { method: 'POST', body: { reason } },
    );
  },

  listSecurityFindings(filter?: {
    engagement_id?: string;
    status?: string;
  }): Promise<{ ok: true; data: { findings: SecurityDivisionFindingItem[] } }> {
    const params = new URLSearchParams();
    if (filter?.engagement_id) params.set('engagement_id', filter.engagement_id);
    if (filter?.status) params.set('status', filter.status);
    const q = params.toString();
    return apiRequest(`/api/v1/security/findings${q ? `?${q}` : ''}`);
  },

  recordSecurityFinding(input: {
    engagement_id: string;
    asset_id: string;
    employee_id: string;
    capability: string;
    severity: string;
    title: string;
    detail: string;
    path?: string;
    reproduction: string[];
    reproduction_evidence: string[];
    evidence?: string[];
  }): Promise<{ ok: true; data: { finding: SecurityDivisionFindingItem } }> {
    return apiRequest('/api/v1/security/findings', { method: 'POST', body: input });
  },

  validateSecurityFinding(
    findingId: string,
    input: { employee_id: string; reproduction_evidence: string[]; evidence?: string[] },
  ): Promise<{ ok: true; data: { finding: SecurityDivisionFindingItem } }> {
    return apiRequest(`/api/v1/security/findings/${encodeURIComponent(findingId)}/validate`, {
      method: 'POST',
      body: input,
    });
  },

  assignSecurityFindingFix(
    findingId: string,
    employeeId: string,
  ): Promise<{ ok: true; data: { finding: SecurityDivisionFindingItem } }> {
    return apiRequest(
      `/api/v1/security/findings/${encodeURIComponent(findingId)}/assign-fix`,
      { method: 'POST', body: { employee_id: employeeId } },
    );
  },

  markSecurityFindingFixed(
    findingId: string,
    input: { employee_id: string; evidence: string[]; summary?: string },
  ): Promise<{ ok: true; data: { finding: SecurityDivisionFindingItem } }> {
    return apiRequest(`/api/v1/security/findings/${encodeURIComponent(findingId)}/fix`, {
      method: 'POST',
      body: input,
    });
  },

  retestSecurityFinding(
    findingId: string,
    input: {
      employee_id: string;
      passed: boolean;
      evidence: string[];
      notes?: string;
      close?: boolean;
    },
  ): Promise<{
    ok: true;
    data: { finding: SecurityDivisionFindingItem; retest: SecurityRetestItem };
  }> {
    return apiRequest(`/api/v1/security/findings/${encodeURIComponent(findingId)}/retest`, {
      method: 'POST',
      body: input,
    });
  },

  closeSecurityFinding(
    findingId: string,
    employeeId: string,
  ): Promise<{ ok: true; data: { finding: SecurityDivisionFindingItem } }> {
    return apiRequest(`/api/v1/security/findings/${encodeURIComponent(findingId)}/close`, {
      method: 'POST',
      body: { employee_id: employeeId },
    });
  },

  // ==================== Business Operations ====================

  getOperationsMetrics(): Promise<{ ok: true; data: { metrics: MetricSummaryItem[] } }> {
    return apiRequest('/api/operations/metrics');
  },

  recordMetric(input: {
    key: string;
    value: number;
    source: string;
    quality: 'measured' | 'estimated' | 'unknown' | 'not-connected';
    sample_window?: string;
  }): Promise<{ ok: true; data: { sample: Record<string, unknown> } }> {
    return apiRequest('/api/operations/metrics', { method: 'POST', body: input });
  },

  getLatestDailyBrief(): Promise<{ ok: true; data: { brief: DailyBriefItem | null } }> {
    return apiRequest('/api/operations/brief/latest');
  },

  generateDailyBrief(briefDate?: string): Promise<{ ok: true; data: { brief: DailyBriefItem } }> {
    return apiRequest('/api/operations/brief', {
      method: 'POST',
      body: briefDate ? { brief_date: briefDate } : {},
    });
  },

  getHealthSnapshot(): Promise<{
    ok: true;
    data: { checks: HealthCheckItem[]; open_incidents: HealthIncidentItem[] };
  }> {
    return apiRequest('/api/operations/health');
  },

  listBillingIntents(): Promise<{ ok: true; data: { intents: BillingIntentItem[] } }> {
    return apiRequest('/api/billing/intents');
  },

  createBillingIntent(input: {
    amount_minor: number;
    currency: BillingCurrency;
    vendor: string;
    purpose: string;
    client_request_id?: string;
    metadata?: Record<string, string | number | boolean>;
  }): Promise<{ ok: true; data: { intent: BillingIntentItem } }> {
    return apiRequest('/api/billing/intents', {
      method: 'POST',
      body: { ...input, confirm_l4: true },
    });
  },

  cancelBillingIntent(intentId: string): Promise<{ ok: true; data: { intent: BillingIntentItem } }> {
    return apiRequest(`/api/billing/intents/${encodeURIComponent(intentId)}/cancel`, {
      method: 'POST',
    });
  },

  listRevenueEvents(limit = 20): Promise<{
    ok: true;
    data: { events: RevenueEventItem[]; summary: RevenueSummaryItem };
  }> {
    return apiRequest(`/api/revenue/events?limit=${encodeURIComponent(String(limit))}`);
  },

  recordRevenueEvent(input: {
    provider: 'payoneer' | 'stripe' | 'manual';
    event_type:
      | 'payment_received'
      | 'payout'
      | 'refund'
      | 'fee'
      | 'subscription_payment';
    amount_minor: number;
    currency: string;
    status?: 'received' | 'pending' | 'failed' | 'refunded';
    external_id?: string;
    description?: string;
    metadata?: Record<string, string | number | boolean>;
    occurred_at?: string;
  }): Promise<{
    ok: true;
    data: { event: RevenueEventItem; duplicate: boolean };
  }> {
    return apiRequest('/api/revenue/events', { method: 'POST', body: input });
  },

  getKillSwitch(): Promise<{ ok: true; data: { kill_switch: KillSwitchState } }> {
    return apiRequest('/api/operations/kill-switch');
  },

  setKillSwitch(input: {
    paused: boolean;
    reason?: string;
  }): Promise<{ ok: true; data: { kill_switch: KillSwitchState } }> {
    return apiRequest('/api/operations/kill-switch', { method: 'POST', body: input });
  },

  listResearchEvidence(params: {
    claim?: string;
    project_id?: string | null;
    limit?: number;
  } = {}): Promise<{ ok: true; data: { evidence: ResearchEvidenceItem[] } }> {
    const query = new URLSearchParams();
    if (params.claim) query.set('claim', params.claim);
    if (params.project_id) query.set('project_id', params.project_id);
    if (params.limit) query.set('limit', String(params.limit));
    const q = query.toString();
    return apiRequest(`/api/research/evidence${q ? `?${q}` : ''}`);
  },

  runResearch(input: {
    url: string;
    claim: string;
    project_id?: string | null;
  }): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest('/api/research', { method: 'POST', body: input });
  },

  listPublishingChannels(): Promise<{ ok: true; data: { channels: ContentChannelItem[] } }> {
    return apiRequest('/api/publishing/channels');
  },

  createPublishingChannel(input: {
    platform: 'x' | 'youtube' | 'instagram';
    display_name: string;
    secret_key: string;
    daily_cap?: number;
  }): Promise<{ ok: true; data: { channel_id: string; status: string } }> {
    return apiRequest('/api/publishing/channels', { method: 'POST', body: input });
  },

  listContent(): Promise<{ ok: true; data: { content: ContentItem[] } }> {
    return apiRequest('/api/publishing/content');
  },

  createContent(input: {
    title: string;
    body: string;
    channel_id?: string | null;
    content_class?: string;
    scheduled_for?: string | null;
  }): Promise<{ ok: true; data: { content: ContentItem; deduplicated: boolean } }> {
    return apiRequest('/api/publishing/content', { method: 'POST', body: input });
  },

  approveContent(contentId: string): Promise<{ ok: true; data: { content: ContentItem } }> {
    return apiRequest(`/api/publishing/content/${encodeURIComponent(contentId)}/approve`, {
      method: 'POST',
      body: {},
    });
  },

  publishContent(
    contentId: string,
    approvalId?: string | null,
  ): Promise<{ ok: true; data: { content: ContentItem; external_post_id: string } }> {
    return apiRequest(`/api/publishing/content/${encodeURIComponent(contentId)}/publish`, {
      method: 'POST',
      body: approvalId ? { approval_id: approvalId } : {},
    });
  },

  listSupportThreads(): Promise<{ ok: true; data: { threads: SupportThreadItem[] } }> {
    return apiRequest('/api/support/threads');
  },

  ingestSupportMessage(input: {
    channel: 'email' | 'x_dm' | 'instagram_dm' | 'manual';
    external_thread_id: string;
    customer_ref: string;
    subject?: string;
    body: string;
  }): Promise<{ ok: true; data: { thread: SupportThreadItem; draft: Record<string, unknown> | null } }> {
    return apiRequest('/api/support/threads', { method: 'POST', body: input });
  },

  listSupportDrafts(threadId: string): Promise<{ ok: true; data: { drafts: Record<string, unknown>[] } }> {
    return apiRequest(`/api/support/threads/${encodeURIComponent(threadId)}/drafts`);
  },

  approveSupportDraft(draftId: string): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest(`/api/support/drafts/${encodeURIComponent(draftId)}/approve`, {
      method: 'POST',
      body: {},
    });
  },

  sendSupportDraft(
    draftId: string,
    approvalId?: string | null,
  ): Promise<{ ok: true; data: { external_message_id: string } }> {
    return apiRequest(`/api/support/drafts/${encodeURIComponent(draftId)}/send`, {
      method: 'POST',
      body: approvalId ? { approval_id: approvalId } : {},
    });
  },

  listSkills(): Promise<{ ok: true; data: { skills: SkillItem[] } }> {
    return apiRequest('/api/skills');
  },

  createSkill(input: {
    name: string;
    description: string;
    category?: string;
    risk_level?: string;
    supported_tasks?: string[];
    required_tools?: string[];
    required_models?: string[];
    required_permissions?: string[];
    compatible_agents?: string[];
    compatible_departments?: string[];
    min_autonomy?: string;
    source?: string;
  }): Promise<{ ok: true; data: { skill: SkillItem } }> {
    return apiRequest('/api/skills', { method: 'POST', body: input });
  },

  getSkill(skillId: string): Promise<{ ok: true; data: SkillDetailsItem }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}`);
  },

  publishSkillVersion(skillId: string, input: {
    input_schema: Record<string, unknown>;
    output_schema?: Record<string, unknown>;
    steps: Array<{ tool: string; args: Record<string, unknown>; save_as?: string }>;
    assertions?: Array<Record<string, unknown>>;
    compatibility?: Record<string, unknown>;
    change_record?: string;
    replay_input?: Record<string, unknown>;
  }): Promise<{ ok: true; data: { version: SkillVersionItem } }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/versions`, { method: 'POST', body: input });
  },

  validateSkill(skillId: string, version?: number): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/validate`, { method: 'POST', body: version ? { version } : {} });
  },

  replaySkillVersion(skillId: string, version: number, input?: Record<string, unknown>): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/versions/${version}/replay`, { method: 'POST', body: input ? { input } : {} });
  },

  approveSkill(skillId: string, version?: number): Promise<{ ok: true; data: { skill: SkillItem } }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/approve`, { method: 'POST', body: version ? { version } : {} });
  },

  enableSkill(skillId: string): Promise<{ ok: true; data: { skill: SkillItem } }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/enable`, { method: 'POST', body: {} });
  },

  disableSkill(skillId: string, reason?: string): Promise<{ ok: true; data: { skill: SkillItem } }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/disable`, { method: 'POST', body: reason ? { reason } : {} });
  },

  benchmarkSkill(skillId: string, version: number, cases: Array<{
    case_id: string;
    input: Record<string, unknown>;
    expect_success?: boolean;
    assertions?: Array<Record<string, unknown>>;
  }>): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/benchmark`, { method: 'POST', body: { version, cases } });
  },

  requestSkillAssignment(skillId: string, agentId: string, reason?: string): Promise<{ ok: true; data: { assignment: SkillAssignmentItem } }> {
    return apiRequest(`/api/skills/${encodeURIComponent(skillId)}/assignments`, { method: 'POST', body: { agent_id: agentId, ...(reason ? { reason } : {}) } });
  },

  decideSkillAssignment(assignmentId: string, decision: 'approved' | 'denied' | 'revoked', reason?: string): Promise<{ ok: true; data: { assignment: SkillAssignmentItem } }> {
    return apiRequest(`/api/skills/assignments/${encodeURIComponent(assignmentId)}/decision`, { method: 'POST', body: { decision, ...(reason ? { reason } : {}) } });
  },

  runSkill(
    name: string,
    input: Record<string, unknown>,
  ): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest(`/api/skills/${encodeURIComponent(name)}/run`, {
      method: 'POST',
      body: { input },
    });
  },

  listTriggers(): Promise<{ ok: true; data: { triggers: TriggerItem[] } }> {
    return apiRequest('/api/triggers');
  },

  createTrigger(input: {
    name: string;
    kind: 'cron' | 'event';
    cron_expression?: string | null;
    event_type?: string | null;
    action: Record<string, unknown>;
  }): Promise<{ ok: true; data: { trigger: TriggerItem } }> {
    return apiRequest('/api/triggers', { method: 'POST', body: input });
  },

  listTriggerEventTypes(): Promise<{ ok: true; data: { event_types: string[] } }> {
    return apiRequest('/api/triggers/events');
  },

  setTriggerEnabled(
    triggerId: string,
    enabled: boolean,
  ): Promise<{ ok: true; data: { trigger: TriggerItem } }> {
    return apiRequest(`/api/triggers/${encodeURIComponent(triggerId)}/enabled`, {
      method: 'POST',
      body: { enabled },
    });
  },

  tickTriggers(): Promise<{ ok: true; data: { fires: Record<string, unknown>[] } }> {
    return apiRequest('/api/triggers/tick', { method: 'POST', body: {} });
  },

  listImprovements(): Promise<{ ok: true; data: { proposals: ImprovementProposalItem[] } }> {
    return apiRequest('/api/improvements');
  },

  proposeImprovement(input: {
    title: string;
    problem: string;
    evidence: Array<Record<string, unknown>>;
    proposed_change: string;
    risk_level: 'low' | 'medium' | 'high';
    change_class?: ImprovementChangeClass;
    likely_cause?: string;
    test_plan?: string;
    rollback_plan?: string;
  }): Promise<{ ok: true; data: { proposal: ImprovementProposalItem } }> {
    return apiRequest('/api/improvements', { method: 'POST', body: input });
  },

  detectImprovements(input: { window_hours?: number; limit?: number } = {}): Promise<{
    ok: true;
    data: ImprovementScanResultItem;
  }> {
    return apiRequest('/api/improvements/detect', { method: 'POST', body: input });
  },

  listImprovementReviews(
    proposalId: string,
  ): Promise<{ ok: true; data: { reviews: ImprovementReviewItem[] } }> {
    return apiRequest(`/api/improvements/${proposalId}/reviews`);
  },

  reviewImprovement(
    proposalId: string,
    input: {
      review_type: 'qa' | 'security' | 'owner';
      decision: 'approve' | 'reject' | 'request_changes';
      reason: string;
      artifact_hash?: string;
    },
  ): Promise<{ ok: true; data: { review: ImprovementReviewItem; proposal: ImprovementProposalItem } }> {
    return apiRequest(`/api/improvements/${proposalId}/reviews`, {
      method: 'POST',
      body: input,
    });
  },

  listImprovementPolicies(): Promise<{
    ok: true;
    data: { policies: ImprovementStandingPolicyItem[] };
  }> {
    return apiRequest('/api/improvements/standing-policies');
  },

  createImprovementPolicy(input: {
    name: string;
    change_classes: ImprovementChangeClass[];
    max_applications: number;
    expires_at?: string | null;
  }): Promise<{ ok: true; data: { policy: ImprovementStandingPolicyItem } }> {
    return apiRequest('/api/improvements/standing-policies', {
      method: 'POST',
      body: input,
    });
  },

  revokeImprovementPolicy(
    policyId: string,
  ): Promise<{ ok: true; data: { policy: ImprovementStandingPolicyItem } }> {
    return apiRequest(`/api/improvements/standing-policies/${policyId}/revoke`, {
      method: 'POST',
      body: {},
    });
  },

  evaluateImprovement(
    proposalId: string,
    input: {
      cases: Array<{
        case_id: string;
        baseline_score: number;
        candidate_score: number;
        guardrail_regression?: boolean;
      }>;
      confidence: number;
      business_kpi_regression?: boolean;
      detail?: string;
    },
  ): Promise<{ ok: true; data: Record<string, unknown> }> {
    return apiRequest(`/api/improvements/${proposalId}/evaluate`, {
      method: 'POST',
      body: input,
    });
  },

  applyImprovement(
    proposalId: string,
    input: {
      rollback_artifact: Record<string, unknown>;
      candidate_artifact?: Record<string, unknown>;
      candidate_hash?: string;
      monitor_window_hours?: number;
      auto_rollback_on_regression?: boolean;
    },
  ): Promise<{ ok: true; data: { application: ImprovementApplicationItem } }> {
    return apiRequest(`/api/improvements/${proposalId}/apply`, {
      method: 'POST',
      body: input,
    });
  },

  monitorImprovement(
    applicationId: string,
    input: {
      metric_key: string;
      observed_value: number;
      sample_size: number;
      baseline_value?: number;
      regression_threshold?: number;
      detail?: string;
    },
  ): Promise<{ ok: true; data: ImprovementMonitorResultItem }> {
    return apiRequest(`/api/improvements/applications/${applicationId}/monitor`, {
      method: 'POST',
      body: input,
    });
  },

  listImprovementMonitorChecks(
    applicationId: string,
  ): Promise<{ ok: true; data: { checks: ImprovementMonitorCheckItem[] } }> {
    return apiRequest(`/api/improvements/applications/${applicationId}/monitor-checks`);
  },

  rollbackImprovement(
    applicationId: string,
    reason: string,
  ): Promise<{ ok: true; data: { application: ImprovementApplicationItem } }> {
    return apiRequest(`/api/improvements/applications/${applicationId}/rollback`, {
      method: 'POST',
      body: { reason },
    });
  },

  getEvolutionOverview(): Promise<{ ok: true; data: EvolutionOverviewItem }> {
    return apiRequest('/api/evolution/overview');
  },

  listEvolutionSignals(options: {
    status?: EvolutionSignalStatus;
    severity?: EvolutionSignalSeverity;
    limit?: number;
  } = {}): Promise<{ ok: true; data: { signals: EvolutionSignalItem[] } }> {
    const params = new URLSearchParams();
    if (options.status) params.set('status', options.status);
    if (options.severity) params.set('severity', options.severity);
    if (options.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return apiRequest(`/api/evolution/signals${query ? `?${query}` : ''}`);
  },

  getEvolutionSignal(signalId: string): Promise<{ ok: true; data: { signal: EvolutionSignalItem } }> {
    return apiRequest(`/api/evolution/signals/${encodeURIComponent(signalId)}`);
  },

  runEvolutionSense(input: { window_hours?: number } = {}): Promise<{
    ok: true;
    data: EvolutionSenseResultItem;
  }> {
    return apiRequest('/api/evolution/sense', { method: 'POST', body: input });
  },

  analyzeEvolution(): Promise<{ ok: true; data: EvolutionAnalysisResultItem }> {
    return apiRequest('/api/evolution/analyze', { method: 'POST', body: {} });
  },

  listEvolutionFindings(options: {
    status?: EvolutionFindingStatus;
    limit?: number;
  } = {}): Promise<{ ok: true; data: { findings: EvolutionFindingItem[] } }> {
    const params = new URLSearchParams();
    if (options.status) params.set('status', options.status);
    if (options.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return apiRequest(`/api/evolution/findings${query ? `?${query}` : ''}`);
  },

  getEvolutionFinding(
    findingId: string,
  ): Promise<{ ok: true; data: { finding: EvolutionFindingItem } }> {
    return apiRequest(`/api/evolution/findings/${encodeURIComponent(findingId)}`);
  },

  listEvolutionProposals(options: {
    status?: EvolutionProposalStatus;
    limit?: number;
  } = {}): Promise<{ ok: true; data: { proposals: EvolutionProposalItem[] } }> {
    const params = new URLSearchParams();
    if (options.status) params.set('status', options.status);
    if (options.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return apiRequest(`/api/evolution/proposals${query ? `?${query}` : ''}`);
  },

  getEvolutionProposal(
    proposalId: string,
  ): Promise<{ ok: true; data: { proposal: EvolutionProposalItem } }> {
    return apiRequest(`/api/evolution/proposals/${encodeURIComponent(proposalId)}`);
  },

  createEvolutionProposal(input: {
    finding_id: string;
  }): Promise<{ ok: true; data: { proposal: EvolutionProposalItem } }> {
    return apiRequest('/api/evolution/proposals', { method: 'POST', body: input });
  },

  listEvolutionBenchmarkCases(options: {
    task_type?: string;
    limit?: number;
  } = {}): Promise<{ ok: true; data: { cases: EvolutionBenchmarkCaseItem[] } }> {
    const params = new URLSearchParams();
    if (options.task_type) params.set('task_type', options.task_type);
    if (options.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return apiRequest(`/api/evolution/benchmark-cases${query ? `?${query}` : ''}`);
  },

  createEvolutionBenchmarkCase(input: {
    name: string;
    task_type: string;
    input: {
      files: Array<{ path: string; content: string }>;
      test_command: 'node --test' | 'python -m unittest' | 'pytest';
    };
    acceptance_criteria?: string[];
    scoring_rubric?: Record<string, unknown>;
    guardrails?: Record<string, unknown>;
    source?: string;
  }): Promise<{ ok: true; data: { case: EvolutionBenchmarkCaseItem } }> {
    return apiRequest('/api/evolution/benchmark-cases', { method: 'POST', body: input });
  },

  listEvolutionExperiments(
    limit = 100,
  ): Promise<{ ok: true; data: { experiments: EvolutionExperimentItem[] } }> {
    return apiRequest(`/api/evolution/experiments?limit=${encodeURIComponent(String(limit))}`);
  },

  getEvolutionExperiment(experimentId: string): Promise<{
    ok: true;
    data: { experiment: EvolutionExperimentItem; results: EvolutionExperimentCaseResultItem[] };
  }> {
    return apiRequest(`/api/evolution/experiments/${encodeURIComponent(experimentId)}`);
  },

  runEvolutionExperiment(
    proposalId: string,
    input: Record<string, unknown>,
  ): Promise<{ ok: true; data: EvolutionExperimentRunResultItem }> {
    return apiRequest(`/api/evolution/proposals/${encodeURIComponent(proposalId)}/experiment`, {
      method: 'POST',
      body: input,
    });
  },

  requestEvolutionApproval(
    proposalId: string,
    input: {
      environment?: 'local' | 'production';
      expires_in_hours?: number;
      reason?: string;
    } = {},
  ): Promise<{ ok: true; data: EvolutionApprovalRequestResultItem }> {
    return apiRequest(
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/request-approval`,
      { method: 'POST', body: input },
    );
  },

  getEvolutionProposalApproval(proposalId: string): Promise<{
    ok: true;
    data: { proposal: EvolutionProposalItem; approval: ApprovalItem | null };
  }> {
    return apiRequest(
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/approval`,
    );
  },

  applyEvolutionProposal(
    proposalId: string,
    input: {
      rollback_artifact: Record<string, unknown>;
      artifact?: Record<string, unknown>;
      artifact_type?: string;
      monitor_window_hours?: number;
      auto_rollback_on_regression?: boolean;
    },
  ): Promise<{ ok: true; data: EvolutionApplyResultItem }> {
    return apiRequest(
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/apply`,
      { method: 'POST', body: input },
    );
  },

  listEvolutionApplications(
    limit = 100,
  ): Promise<{ ok: true; data: { applications: EvolutionApplicationItem[] } }> {
    return apiRequest(
      `/api/evolution/applications?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  getEvolutionApplication(
    applicationId: string,
  ): Promise<{ ok: true; data: EvolutionApplicationDetailItem }> {
    return apiRequest(
      `/api/evolution/applications/${encodeURIComponent(applicationId)}`,
    );
  },

  listEvolutionMonitorChecks(
    applicationId: string,
    limit = 100,
  ): Promise<{ ok: true; data: { checks: EvolutionMonitorCheckItem[] } }> {
    return apiRequest(
      `/api/evolution/applications/${encodeURIComponent(applicationId)}/monitor-checks?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  monitorEvolutionApplication(
    applicationId: string,
  ): Promise<{ ok: true; data: EvolutionMonitorResultItem }> {
    return apiRequest(
      `/api/evolution/applications/${encodeURIComponent(applicationId)}/monitor`,
      { method: 'POST', body: {} },
    );
  },

  rollbackEvolutionApplication(
    applicationId: string,
    input: { reason?: string } = {},
  ): Promise<{ ok: true; data: EvolutionRollbackResultItem }> {
    return apiRequest(
      `/api/evolution/applications/${encodeURIComponent(applicationId)}/rollback`,
      { method: 'POST', body: input },
    );
  },

  listEvolutionCapabilities(
    limit = 100,
  ): Promise<{ ok: true; data: { capabilities: EvolutionCapabilityItem[] } }> {
    return apiRequest(
      `/api/evolution/capabilities?limit=${encodeURIComponent(String(limit))}`,
    );
  },

  getEvolutionCapability(
    capabilityId: string,
  ): Promise<{ ok: true; data: EvolutionCapabilityDetailItem }> {
    return apiRequest(
      `/api/evolution/capabilities/${encodeURIComponent(capabilityId)}`,
    );
  },

  registerEvolutionCapability(input: {
    key: string;
    name: string;
    category: EvolutionCapabilityCategoryItem;
    permissions?: string[];
    cost_basis?: string;
    definition?: Record<string, unknown>;
  }): Promise<{ ok: true; data: EvolutionCapabilityDetailItem }> {
    return apiRequest('/api/evolution/capabilities', { method: 'POST', body: input });
  },

  addEvolutionCapabilityVersion(
    capabilityId: string,
    input: {
      definition: Record<string, unknown>;
      benchmark_score?: number;
      benchmark_sample_size?: number;
      benchmark_measured_at?: string;
    },
  ): Promise<{ ok: true; data: EvolutionCapabilityDetailItem }> {
    return apiRequest(
      `/api/evolution/capabilities/${encodeURIComponent(capabilityId)}/versions`,
      { method: 'POST', body: input },
    );
  },

  promoteEvolutionCapabilityVersion(
    capabilityId: string,
    versionId: string,
  ): Promise<{ ok: true; data: EvolutionCapabilityPromotionResultItem }> {
    return apiRequest(
      `/api/evolution/capabilities/${encodeURIComponent(capabilityId)}/versions/${encodeURIComponent(versionId)}/promote`,
      { method: 'POST', body: {} },
    );
  },

  listEvolutionModelPerformance(
    options: { modelId?: string; taskType?: string; limit?: number } = {},
  ): Promise<{ ok: true; data: { performance: EvolutionModelPerformanceItem[] } }> {
    const params = new URLSearchParams();
    if (options.modelId) params.set('model_id', options.modelId);
    if (options.taskType) params.set('task_type', options.taskType);
    params.set('limit', String(options.limit ?? 100));
    return apiRequest(`/api/evolution/models?${params.toString()}`);
  },

  recordEvolutionModelPerformance(input: {
    model_id: string;
    task_type: string;
    sample_size: number;
    success_count: number;
    failure_count: number;
    avg_latency_ms?: number;
    quality_score?: number;
    cost_basis?: string;
    measured_at?: string;
  }): Promise<{ ok: true; data: { performance: EvolutionModelPerformanceItem } }> {
    return apiRequest('/api/evolution/models/performance', {
      method: 'POST',
      body: input,
    });
  },

  listEvolutionAgentVersions(
    options: { agentId?: string; limit?: number } = {},
  ): Promise<{ ok: true; data: { agent_versions: EvolutionAgentVersionItem[] } }> {
    const params = new URLSearchParams();
    if (options.agentId) params.set('agent_id', options.agentId);
    params.set('limit', String(options.limit ?? 100));
    return apiRequest(`/api/evolution/agents?${params.toString()}`);
  },

  getEvolutionAgentVersion(
    agentVersionId: string,
  ): Promise<{ ok: true; data: { agent_version: EvolutionAgentVersionItem } }> {
    return apiRequest(`/api/evolution/agents/${encodeURIComponent(agentVersionId)}`);
  },

  registerEvolutionAgentVersion(input: {
    agent_id: string;
    definition: Record<string, unknown>;
  }): Promise<{ ok: true; data: { agent_version: EvolutionAgentVersionItem } }> {
    return apiRequest('/api/evolution/agents', { method: 'POST', body: input });
  },

  benchmarkEvolutionAgentVersion(
    agentVersionId: string,
    input: { benchmark_score: number; sample_size: number; measured_at?: string },
  ): Promise<{ ok: true; data: { agent_version: EvolutionAgentVersionItem } }> {
    return apiRequest(
      `/api/evolution/agents/${encodeURIComponent(agentVersionId)}/benchmark`,
      { method: 'POST', body: input },
    );
  },

  promoteEvolutionAgentVersion(
    agentVersionId: string,
  ): Promise<{ ok: true; data: EvolutionAgentVersionPromotionResultItem }> {
    return apiRequest(
      `/api/evolution/agents/${encodeURIComponent(agentVersionId)}/promote`,
      { method: 'POST', body: {} },
    );
  },

  listConnectorBindings(): Promise<{ ok: true; data: { bindings: ConnectorBindingItem[] } }> {
    return apiRequest('/api/connectors/bindings');
  },

  issueConnectorBinding(input: {
    connector: 'telegram' | 'discord' | 'voice';
    external_chat_id: string;
  }): Promise<{ ok: true; data: { binding_code: string; expires_note: string } }> {
    return apiRequest('/api/connectors/bindings', { method: 'POST', body: input });
  },

  listAgentRuns(limit = 50): Promise<{ ok: true; data: { runs: AgentRunSummary[] } }> {
    return apiRequest(`/api/agent/runs?limit=${limit}`);
  },

  startAgentRun(input: {
    agent_id: string;
    objective: string;
    project_id?: string | null;
    max_steps?: number;
  }): Promise<{ ok: true; data: AgentRunSummary }> {
    return apiRequest('/api/agent/runs', { method: 'POST', body: input });
  },

  listMcpServers(): Promise<{ ok: true; data: { servers: McpServerItem[] } }> {
    return apiRequest('/api/mcp/servers');
  },

  registerMcpServer(input: {
    name: string;
    url: string;
    auth_secret_key?: string | null;
  }): Promise<{ ok: true; data: { server: McpServerItem } }> {
    return apiRequest('/api/mcp/servers', { method: 'POST', body: input });
  },

  refreshMcpServer(serverId: string): Promise<{ ok: true; data: { server: McpServerItem } }> {
    return apiRequest(`/api/mcp/servers/${encodeURIComponent(serverId)}/refresh`, {
      method: 'POST',
      body: {},
    });
  },

  removeMcpServer(serverId: string): Promise<{ ok: true; data: { removed: true } }> {
    return apiRequest(`/api/mcp/servers/${encodeURIComponent(serverId)}`, {
      method: 'DELETE',
    });
  },

  getVoiceStatus(): Promise<{ ok: true; data: { voice: VoiceStatusItem } }> {
    return apiRequest('/api/voice/status');
  },

  transcribeVoice(input: {
    audio_base64: string;
    mime_type: string;
  }): Promise<{ ok: true; data: { text: string; language?: string } }> {
    return apiRequest('/api/voice/transcribe', { method: 'POST', body: input });
  },

  getFileCapabilities(): Promise<{ ok: true; data: FileCapabilitiesItem }> {
    return apiRequest('/api/v1/files/capabilities');
  },

  listFiles(limit = 50): Promise<{ ok: true; data: IngestedFileItem[] }> {
    return apiRequest(`/api/v1/files?limit=${encodeURIComponent(String(limit))}`);
  },

  getFile(fileId: string): Promise<{ ok: true; data: IngestedFileDetailItem }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}`);
  },

  getFileEvents(fileId: string): Promise<{ ok: true; data: FileEventItem[] }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}/events`);
  },

  searchFiles(query: string, limit = 20): Promise<{ ok: true; data: FileSourceReferenceItem[] }> {
    return apiRequest(
      `/api/v1/files/search?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
    );
  },

  getFilePassages(
    fileId: string,
    query = '',
    limit = 10,
  ): Promise<{ ok: true; data: FileSourceReferenceItem[] }> {
    return apiRequest(
      `/api/v1/files/${encodeURIComponent(fileId)}/passages?q=${encodeURIComponent(query)}&limit=${encodeURIComponent(String(limit))}`,
    );
  },

  uploadFile(file: File): Promise<{
    ok: true;
    data: { file: IngestedFileItem; duplicate: boolean };
  }> {
    return (async () => {
      const response = await fetch(`/api/v1/files?filename=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-TEJAURA-CSRF': '1',
        },
        body: file,
      });
      const body = (await response.json().catch(() => null)) as
        | { ok: true; data: { file: IngestedFileItem; duplicate: boolean } }
        | { ok: false; code?: string; error?: string }
        | null;
      if (!response.ok || !body || body.ok !== true) {
        throw new ApiError(
          response.status,
          body && body.ok === false ? body.code ?? 'FILE_UPLOAD_FAILED' : 'FILE_UPLOAD_FAILED',
          body && body.ok === false ? body.error ?? 'File upload failed.' : 'File upload failed.',
        );
      }
      return body;
    })();
  },

  deleteFile(fileId: string): Promise<{ ok: true; data: { deleted: true } }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
  },

  reindexFile(fileId: string): Promise<{ ok: true; data: { queued: true } }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}/reindex`, {
      method: 'POST',
      body: {},
    });
  },

  summarizeFile(fileId: string): Promise<{ ok: true; data: FileAnalysisItem }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}/summarize`, {
      method: 'POST',
      body: {},
    });
  },

  analyzeFileWithGemini(
    fileId: string,
    prompt?: string,
  ): Promise<{
    ok: true;
    data: { file_id: string; output: string; model_id: string; runtime_type: string };
  }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}/analyze`, {
      method: 'POST',
      body: prompt ? { prompt } : {},
    });
  },

  getAiStatus(): Promise<{ ok: true } & AiProviderStatusItem> {
    return apiRequest('/api/v1/ai/status');
  },

  askFile(fileId: string, question: string): Promise<{ ok: true; data: FileAnalysisItem }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}/ask`, {
      method: 'POST',
      body: { question },
    });
  },

  extractFile(fileId: string, fields: string[]): Promise<{ ok: true; data: { analysis: FileAnalysisItem; data: unknown } }> {
    return apiRequest(`/api/v1/files/${encodeURIComponent(fileId)}/extract`, {
      method: 'POST',
      body: { fields },
    });
  },

  compareFiles(
    fileIds: string[],
    useModel = false,
  ): Promise<{ ok: true; data: FileComparisonItem }> {
    return apiRequest('/api/v1/files/compare', {
      method: 'POST',
      body: { file_ids: fileIds, use_model: useModel },
    });
  },

  async getFileFrameBlob(fileId: string): Promise<Blob> {
    const response = await fetch(`/api/v1/files/${encodeURIComponent(fileId)}/frame`, {
      credentials: 'include',
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { code?: string; error?: string } | null;
      throw new ApiError(response.status, body?.code ?? 'FRAME_READ_FAILED', body?.error ?? 'Frame read failed.');
    }
    return response.blob();
  },

  async getFileBlob(fileId: string, inline = false): Promise<Blob> {
    const response = await fetch(
      `/api/v1/files/${encodeURIComponent(fileId)}/content${inline ? '?inline=1' : ''}`,
      { credentials: 'include' },
    );
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as
        | { code?: string; error?: string }
        | null;
      throw new ApiError(
        response.status,
        body?.code ?? 'FILE_READ_FAILED',
        body?.error ?? 'File content could not be read.',
      );
    }
    return response.blob();
  },


  createDevicePairingCode(): Promise<{
    ok: true;
    data: { code: string; expires_at: string };
  }> {
    return apiRequest('/api/devices/pairing-codes', { method: 'POST', body: {} });
  },

  listPairedDevices(): Promise<{ ok: true; data: { devices: PairedDeviceItem[] } }> {
    return apiRequest('/api/devices');
  },

  listPhoneAgents(): Promise<{ ok: true; data: { agents: PhoneAgentItem[] } }> {
    return apiRequest('/api/v1/phone/agents');
  },

  listPhoneHealth(deviceId: string): Promise<{ ok: true; data: { health: PhoneHealthItem[] } }> {
    return apiRequest(`/api/v1/phone/agents/${encodeURIComponent(deviceId)}/health`);
  },

  setPhoneAgentStatus(
    deviceId: string,
    status: 'active' | 'disabled',
  ): Promise<{ ok: true; data: { agent: PhoneAgentItem } }> {
    return apiRequest(`/api/v1/phone/agents/${encodeURIComponent(deviceId)}/status`, {
      method: 'POST',
      body: { status },
    });
  },

  setPhoneSafeActions(
    deviceId: string,
    safeActions: string[],
  ): Promise<{ ok: true; data: { agent: PhoneAgentItem } }> {
    return apiRequest(`/api/v1/phone/agents/${encodeURIComponent(deviceId)}/safe-actions`, {
      method: 'PUT',
      body: { safe_actions: safeActions },
    });
  },

  listPhoneActions(params?: {
    status?: PhoneActionStatusItem;
    device_id?: string;
    limit?: number;
  }): Promise<{ ok: true; data: { actions: PhoneActionItem[] } }> {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.device_id) query.set('device_id', params.device_id);
    if (params?.limit) query.set('limit', String(params.limit));
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return apiRequest(`/api/v1/phone/actions${suffix}`);
  },

  previewPhoneAction(
    deviceId: string,
    action: {
      action_type: PhoneActionTypeItem;
      app_package?: string | null;
      title: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<{ ok: true; data: { preview: PhonePreviewItem } }> {
    return apiRequest('/api/v1/phone/actions/preview', {
      method: 'POST',
      body: { device_id: deviceId, ...action },
    });
  },

  createPhoneAction(
    deviceId: string,
    action: {
      action_type: PhoneActionTypeItem;
      app_package?: string | null;
      title: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<{ ok: true; data: { action: PhoneActionItem } }> {
    return apiRequest('/api/v1/phone/actions', {
      method: 'POST',
      body: { device_id: deviceId, ...action },
    });
  },

  approvePhoneAction(
    actionId: string,
    reason: string,
  ): Promise<{ ok: true; data: { action: PhoneActionItem } }> {
    return apiRequest(`/api/v1/phone/actions/${encodeURIComponent(actionId)}/approve`, {
      method: 'POST',
      body: { reason },
    });
  },

  denyPhoneAction(
    actionId: string,
    reason: string,
  ): Promise<{ ok: true; data: { action: PhoneActionItem } }> {
    return apiRequest(`/api/v1/phone/actions/${encodeURIComponent(actionId)}/deny`, {
      method: 'POST',
      body: { reason },
    });
  },

  listPhoneRoutines(): Promise<{ ok: true; data: { routines: PhoneRoutineItem[] } }> {
    return apiRequest('/api/v1/phone/routines');
  },

  createPhoneRoutine(input: {
    name: string;
    description?: string;
    steps: PhoneRoutineStepItem[];
  }): Promise<{ ok: true; data: { routine: PhoneRoutineItem } }> {
    return apiRequest('/api/v1/phone/routines', { method: 'POST', body: input });
  },

  approvePhoneRoutine(
    routineId: string,
  ): Promise<{ ok: true; data: { routine: PhoneRoutineItem } }> {
    return apiRequest(`/api/v1/phone/routines/${encodeURIComponent(routineId)}/approve`, {
      method: 'POST',
      body: {},
    });
  },

  disablePhoneRoutine(
    routineId: string,
  ): Promise<{ ok: true; data: { routine: PhoneRoutineItem } }> {
    return apiRequest(`/api/v1/phone/routines/${encodeURIComponent(routineId)}/disable`, {
      method: 'POST',
      body: {},
    });
  },

  runPhoneRoutine(
    routineId: string,
    deviceId: string,
  ): Promise<{ ok: true; data: { action: PhoneActionItem } }> {
    return apiRequest(`/api/v1/phone/routines/${encodeURIComponent(routineId)}/run`, {
      method: 'POST',
      body: { device_id: deviceId },
    });
  },

  speakText(text: string): Promise<{
    ok: true;
    data: { audio_base64: string; mime_type: string };
  }> {
    return apiRequest('/api/voice/speak', { method: 'POST', body: { text } });
  },

  // ==================== Phase 22 Desktop Companion ====================

  listDesktopDevices(): Promise<{ ok: true; data: { devices: PairedDeviceItem[] } }> {
    return apiRequest('/api/v1/desktop/devices');
  },

  createDesktopPairingCode(): Promise<{
    ok: true;
    data: { code: string; expires_at: string };
  }> {
    return apiRequest('/api/v1/desktop/pairing-code', { method: 'POST', body: {} });
  },

  listDesktopTools(): Promise<{ ok: true; data: { tools: DesktopToolItem[] } }> {
    return apiRequest('/api/v1/desktop/tools');
  },

  listDesktopSessions(): Promise<{ ok: true; data: { sessions: DesktopSessionItem[] } }> {
    return apiRequest('/api/v1/desktop/sessions');
  },

  startDesktopSession(input: {
    device_id: string;
    mode?: string;
    visible?: boolean;
    recording?: boolean;
    gesture_enabled?: boolean;
    voice_enabled?: boolean;
    wake_word?: string;
    emergency_stop_hotkey?: string;
    current_task?: string;
    steps?: string[];
  }): Promise<{ ok: true; data: { session: DesktopSessionItem } }> {
    return apiRequest('/api/v1/desktop/sessions', { method: 'POST', body: input });
  },

  updateDesktopSession(
    sessionId: string,
    input: { current_task?: string | null; steps?: string[] },
  ): Promise<{ ok: true; data: { session: DesktopSessionItem } }> {
    return apiRequest(`/api/v1/desktop/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: input,
    });
  },

  getDesktopHud(sessionId: string): Promise<{ ok: true; data: { hud: DesktopHudItem } }> {
    return apiRequest(`/api/v1/desktop/sessions/${encodeURIComponent(sessionId)}/hud`);
  },

  stopDesktopSession(
    sessionId: string,
    reason: string,
  ): Promise<{ ok: true; data: { session: DesktopSessionItem } }> {
    return apiRequest(`/api/v1/desktop/sessions/${encodeURIComponent(sessionId)}/stop`, {
      method: 'POST',
      body: { reason },
    });
  },

  previewDesktopAction(
    sessionId: string,
    input: { tool_name: string; title: string; args?: Record<string, unknown> },
  ): Promise<{ ok: true; data: { preview: DesktopPreviewItem } }> {
    return apiRequest(
      `/api/v1/desktop/sessions/${encodeURIComponent(sessionId)}/actions/preview`,
      { method: 'POST', body: input },
    );
  },

  requestDesktopAction(
    sessionId: string,
    input: { tool_name: string; title: string; args?: Record<string, unknown> },
  ): Promise<{ ok: true; data: { action: DesktopActionItem } }> {
    return apiRequest(`/api/v1/desktop/sessions/${encodeURIComponent(sessionId)}/actions`, {
      method: 'POST',
      body: input,
    });
  },

  listDesktopActions(filter?: {
    session_id?: string;
    status?: DesktopActionStatusItem;
    limit?: number;
  }): Promise<{ ok: true; data: { actions: DesktopActionItem[] } }> {
    const params = new URLSearchParams();
    if (filter?.session_id) params.set('session_id', filter.session_id);
    if (filter?.status) params.set('status', filter.status);
    if (filter?.limit) params.set('limit', String(filter.limit));
    const query = params.toString();
    return apiRequest(`/api/v1/desktop/actions${query ? `?${query}` : ''}`);
  },

  approveDesktopAction(
    actionId: string,
    reason: string,
  ): Promise<{ ok: true; data: { action: DesktopActionItem } }> {
    return apiRequest(`/api/v1/desktop/actions/${encodeURIComponent(actionId)}/approve`, {
      method: 'POST',
      body: { reason },
    });
  },

  confirmDesktopAction(
    actionId: string,
    evidence?: string[],
  ): Promise<{ ok: true; data: { action: DesktopActionItem } }> {
    return apiRequest(`/api/v1/desktop/actions/${encodeURIComponent(actionId)}/confirm`, {
      method: 'POST',
      body: { confirmed: true, evidence },
    });
  },

  denyDesktopAction(
    actionId: string,
    reason: string,
  ): Promise<{ ok: true; data: { action: DesktopActionItem } }> {
    return apiRequest(`/api/v1/desktop/actions/${encodeURIComponent(actionId)}/deny`, {
      method: 'POST',
      body: { reason },
    });
  },

  // -------------------- Phase 23.6 Operational Intelligence --------------------

  getOperationalIntelligence(): Promise<{ ok: true; data: OperationalIntelligenceResponse }> {
    return apiRequest('/api/operations/intelligence');
  },

  runOperationalEvaluation(): Promise<{
    ok: true;
    data: { findings: OperationalFindingItem[]; summary: OperationalIntelligenceResponse['summary'] };
  }> {
    return apiRequest('/api/operations/intelligence/evaluate', { method: 'POST', body: {} });
  },

  acknowledgeOperationalFinding(
    findingId: string,
  ): Promise<{ ok: true; data: { finding: OperationalFindingItem } }> {
    return apiRequest(
      `/api/operations/findings/${encodeURIComponent(findingId)}/acknowledge`,
      { method: 'POST', body: {} },
    );
  },

  resolveOperationalFinding(
    findingId: string,
  ): Promise<{ ok: true; data: { finding: OperationalFindingItem } }> {
    return apiRequest(`/api/operations/findings/${encodeURIComponent(findingId)}/resolve`, {
      method: 'POST',
      body: {},
    });
  },

  listOperationalAlertRules(): Promise<{ ok: true; data: { rules: OperationalAlertRuleItem[] } }> {
    return apiRequest('/api/operations/alert-rules');
  },

  listOperationalTraces(limit = 25): Promise<{ ok: true; data: { traces: OperationalTraceItem[] } }> {
    return apiRequest(`/api/operations/traces?limit=${encodeURIComponent(String(limit))}`);
  },

  getOperationalTrace(
    traceId: string,
  ): Promise<{ ok: true; data: OperationalTraceDetailItem }> {
    return apiRequest(`/api/operations/traces/${encodeURIComponent(traceId)}`);
  },

  getDeploymentReadiness(): Promise<{
    ok: true;
    data: { report: DeploymentReadinessReportItem };
  }> {
    return apiRequest('/api/operations/deployment-readiness');
  },

  listOperationalBackups(): Promise<{ ok: true; data: { backups: OperationalBackupItem[] } }> {
    return apiRequest('/api/operations/backups');
  },

  createOperationalBackup(
    notes = '',
  ): Promise<{ ok: true; data: { backup: OperationalBackupItem } }> {
    return apiRequest('/api/operations/backups', { method: 'POST', body: { notes } });
  },

  verifyOperationalBackup(
    backupId: string,
  ): Promise<{ ok: true; data: { backup: OperationalBackupItem } }> {
    return apiRequest(`/api/operations/backups/${encodeURIComponent(backupId)}/verify`, {
      method: 'POST',
      body: {},
    });
  },

  restoreOperationalBackup(
    backupId: string,
    force = false,
  ): Promise<{ ok: true; data: { backup: OperationalBackupItem; restart_required: boolean } }> {
    return apiRequest(`/api/operations/backups/${encodeURIComponent(backupId)}/restore`, {
      method: 'POST',
      body: { confirm: 'RESTORE', force },
    });
  },

  listRecoveryActions(): Promise<{ ok: true; data: { actions: RecoveryActionItem[] } }> {
    return apiRequest('/api/operations/recovery');
  },

  runRecoveryAction(
    kind: string,
    idempotencyKey?: string,
  ): Promise<{ ok: boolean; data: { action: RecoveryActionItem } }> {
    return apiRequest(`/api/operations/recovery/${encodeURIComponent(kind)}`, {
      method: 'POST',
      body: idempotencyKey ? { idempotency_key: idempotencyKey } : {},
    });
  },

  getSelfKnowledgeOverview(): Promise<{ ok: true; data: { overview: SelfKnowledgeOverviewItem } }> {
    return apiRequest('/api/v1/self-knowledge/overview');
  },

  verifySelfKnowledge(trigger = 'owner_request'): Promise<{
    ok: true;
    data: {
      overview: SelfKnowledgeOverviewItem;
      snapshot: { snapshot_id: string; snapshot_hash: string };
    };
  }> {
    return apiRequest('/api/v1/self-knowledge/verify', {
      method: 'POST',
      body: { trigger },
    });
  },

  getSelfKnowledgeDocuments(
    documentType: 'identity' | 'constitution',
  ): Promise<{
    ok: true;
    data: { documents: SelfKnowledgeDocumentItem[]; active: SelfKnowledgeDocumentItem | null };
  }> {
    return apiRequest(`/api/v1/self-knowledge/${documentType}`);
  },

  getSelfKnowledgeActive(
    documentType: 'identity' | 'constitution',
  ): Promise<{
    ok: true;
    data: { document: SelfKnowledgeDocumentItem; content_md: string };
  }> {
    return apiRequest(`/api/v1/self-knowledge/${documentType}/active`);
  },

  createSelfKnowledgeDraft(
    documentType: 'identity' | 'constitution',
    input: { content_md: string; change_reason: string },
  ): Promise<{ ok: true; data: { document: SelfKnowledgeDocumentItem } }> {
    return apiRequest(`/api/v1/self-knowledge/${documentType}/drafts`, {
      method: 'POST',
      body: input,
    });
  },

  activateSelfKnowledgeVersion(
    documentType: 'identity' | 'constitution',
    version: number,
  ): Promise<{ ok: true; data: { document: SelfKnowledgeDocumentItem } }> {
    return apiRequest(`/api/v1/self-knowledge/${documentType}/${version}/activate`, {
      method: 'POST',
      body: {},
    });
  },

  // -------------------- Department 01: Intelligence & Strategy --------------------

  getIntelligenceDepartmentOverview(): Promise<{
    ok: true;
    data: import('../types/controlPlane.ts').IntelligenceDepartmentOverviewItem;
  }> {
    return apiRequest('/api/v1/intelligence-department/overview');
  },

  getIntelligenceDepartmentAgent(agentId: string): Promise<{
    ok: true;
    data: {
      agent: OrganisationAgentItem;
      agent_code: string;
      lifecycle_state: string;
      disabled: boolean;
      metrics: import('../types/controlPlane.ts').IntelligenceAgentMetricsItem;
      recent_tasks: Array<{
        task_id: string;
        mission_id: string;
        status: string;
        duration_ms: number;
        confidence: number;
        error_code: string | null;
        error_message: string | null;
        started_at: string;
        completed_at: string;
      }>;
    };
  }> {
    return apiRequest(`/api/v1/intelligence-department/agents/${encodeURIComponent(agentId)}`);
  },

  setIntelligenceDepartmentAgentDisabled(
    agentId: string,
    disabled: boolean,
  ): Promise<{ ok: true; data: { agent_id: string; disabled: boolean } }> {
    return apiRequest(
      `/api/v1/intelligence-department/agents/${encodeURIComponent(agentId)}/disabled`,
      { method: 'POST', body: { disabled } },
    );
  },

  updateIntelligenceOpportunityWeights(
    weights: Partial<import('../types/controlPlane.ts').IntelligenceOpportunityWeightsItem>,
  ): Promise<{
    ok: true;
    data: { weights: import('../types/controlPlane.ts').IntelligenceOpportunityWeightsItem };
  }> {
    return apiRequest('/api/v1/intelligence-department/weights', {
      method: 'POST',
      body: { weights },
    });
  },

  executeIntelligenceMission(input: {
    objective: string;
    free_first?: boolean;
    budget_usd?: number;
    constraints?: string[];
    requested_agents?: string[];
    max_concurrency?: number;
    async_mode?: boolean;
    research_urls?: string[];
    competitor_urls?: string[];
    search_queries?: string[];
    require_live_research?: boolean;
    require_model?: boolean;
  }): Promise<{
    ok: true;
    data: {
      mission_id?: string;
      status?: string;
      report?: import('../types/controlPlane.ts').IntelligenceCioReportItem;
    };
  }> {
    return apiRequest('/api/v1/intelligence-department/missions', {
      method: 'POST',
      body: input,
    });
  },

  pauseIntelligenceMission(missionId: string): Promise<{
    ok: true;
    data: { mission_id: string; pause_requested: boolean; status: string };
  }> {
    return apiRequest(
      `/api/v1/intelligence-department/missions/${encodeURIComponent(missionId)}/pause`,
      { method: 'POST', body: {} },
    );
  },

  resumeIntelligenceMission(missionId: string): Promise<{
    ok: true;
    data: { report: import('../types/controlPlane.ts').IntelligenceCioReportItem };
  }> {
    return apiRequest(
      `/api/v1/intelligence-department/missions/${encodeURIComponent(missionId)}/resume`,
      { method: 'POST', body: {} },
    );
  },

  cancelIntelligenceMission(missionId: string): Promise<{
    ok: true;
    data: { mission_id: string; cancelled: boolean };
  }> {
    return apiRequest(
      `/api/v1/intelligence-department/missions/${encodeURIComponent(missionId)}/cancel`,
      { method: 'POST', body: {} },
    );
  },

  getIntelligenceMissionReport(missionId: string): Promise<{
    ok: true;
    data: {
      report: import('../types/controlPlane.ts').IntelligenceCioReportItem | null;
      active?: boolean;
      mission_summary?: import('../types/controlPlane.ts').IntelligenceMissionSummaryItem | null;
      persisted_tasks?: import('../types/controlPlane.ts').IntelligencePersistedTaskItem[];
      logs?: import('../types/controlPlane.ts').IntelligenceExecutionLogItem[];
      artifacts?: import('../types/controlPlane.ts').IntelligenceArtifactItem[];
    };
  }> {
    return apiRequest(
      `/api/v1/intelligence-department/missions/${encodeURIComponent(missionId)}`,
    );
  },

  listIntelligenceKnowledge(category?: string): Promise<{
    ok: true;
    data: { entries: import('../types/controlPlane.ts').IntelligenceKnowledgeEntryItem[] };
  }> {
    const suffix = category ? `?category=${encodeURIComponent(category)}` : '';
    return apiRequest(`/api/v1/intelligence-department/knowledge${suffix}`);
  },
};
