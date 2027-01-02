export type AutonomyLevel = "L0" | "L1" | "L2" | "L3" | "L4";
export type ExecutionEnvironment = "sandbox" | "local" | "staging" | "production";
export type TaskStatus =
  "queued" | "running" | "waiting_for_approval" | "succeeded" | "failed" | "cancelled";

export interface OwnerSessionInfo {
  owner_id: string;
  username: string;
  role: string;
  session_id: string;
  expires_at: string;
  idle_expires_at: string;
}

export interface AuthStatusResponse {
  ok: true;
  initialized: boolean;
  authenticated: boolean;
  embedded_frame?: boolean;
  owner?: OwnerSessionInfo;
  transport_error?: string;
}

export interface ActionCatalogItem {
  action: string;
  required_autonomy: AutonomyLevel;
  required_scope: string;
  owner_exclusive: boolean;
  allowed_environments: ExecutionEnvironment[];
  description: string;
}

export interface SecretInventoryItem {
  key: string;
  source: "environment" | "encrypted_vault";
  scope: string;
  present: boolean;
  updated_at: string | null;
}

export interface TrustedEndpointItem {
  endpoint_id: string;
  runtime_type: string;
  base_url: string;
  node_id: string;
  enabled: boolean;
  requires_auth: boolean;
  auth_token_env_var: string | null;
}

export interface SystemOverviewResponse {
  ok: true;
  generated_at: string;
  owner: OwnerSessionInfo;
  persistence: {
    engine: string;
    migrations_applied: Array<{ version: number; name: string; applied_at: string }>;
  };
  worker: {
    worker_id: string;
    active_leases: number;
    lifecycle: {
      active_global: number;
      max_concurrent_global: number;
      max_concurrent_per_model: number;
      queued_count: number;
      max_queue_size: number;
      open_circuits: string[];
    };
    primary_runtime: string;
    paid_api_fallback_enabled: boolean;
  };
  counts: {
    tasks_by_status: Record<TaskStatus, number>;
    total_tasks: number;
    pending_approvals: number;
    active_schedules: number;
    total_schedules: number;
    registered_models: number;
    verified_enabled_models: number;
    online_compute_nodes: number;
    trusted_endpoints: number;
  };
  action_catalog: ActionCatalogItem[];
  trusted_endpoints: TrustedEndpointItem[];
  secrets_inventory: SecretInventoryItem[];
  system_governance?: {
    system: Record<string, unknown> | null;
    principles: Record<string, boolean> | null;
    governance: {
      humanOwnerControl?: boolean;
      allowAgentSelfPermission?: boolean;
      allowAgentSelfApproval?: boolean;
      failClosedOnPolicyError?: boolean;
      defaultAutonomyLevel?: AutonomyLevel;
      maxAutonomousLevel?: AutonomyLevel;
      autonomyLevels?: Record<AutonomyLevel, { id: string; description: string }>;
    } | null;
    approval_gates: Record<
      string,
      { required: boolean; autonomyLevel: AutonomyLevel; allowAutoApprove: boolean }
    > | null;
    security: Record<string, unknown> | null;
  };
  rbac_roles?: Record<string, readonly string[]>;
  auth_posture?: {
    mfa_enrolled_count: number;
    recovery_codes_remaining: number;
    active_sessions_count: number;
    cookie_name: string;
    same_site: string;
    http_only: boolean;
    secure_cookie: boolean;
    enforce_https_in_deployment: boolean;
  };
}

export interface OrchestratedTask {
  id: string;
  type: string;
  title: string;
  description: string;
  status: TaskStatus;
  autonomy_level: AutonomyLevel;
  environment: ExecutionEnvironment;
  action: string;
  resource_id: string;
  declared_scopes: string[];
  priority: number;
  idempotency_key: string | null;
  idempotent_action: boolean;
  deadline_at: string | null;
  retry_count: number;
  max_retries: number;
  timeout_ms: number;
  next_run_at: string;
  schedule_id: string | null;
  requested_by: string;
  assigned_agent_id: string | null;
  input: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: { code: string; message: string; retryable: boolean } | null;
  approval_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface TaskEvent {
  event_id: string;
  task_id: string;
  event_type: string;
  from_status: TaskStatus | null;
  to_status: TaskStatus | null;
  actor_id: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ExecutionAttempt {
  attempt_id: string;
  task_id: string;
  attempt_number: number;
  worker_id: string;
  lease_expires_at: string;
  status: string;
  started_at: string;
  heartbeat_at: string;
  finished_at: string | null;
  error_code: string | null;
  error_message: string | null;
  runtime_type: string | null;
  model_id: string | null;
  external_effect_dispatched: boolean;
}

export interface ScheduleItem {
  id: string;
  name: string;
  description: string;
  interval_seconds: number;
  next_run_at: string;
  enabled: boolean;
  task_template: {
    type: string;
    title: string;
    description: string;
    action: string;
    resource_id: string;
    environment: ExecutionEnvironment;
    autonomy_level: AutonomyLevel;
    declared_scopes: string[];
    priority: number;
    idempotent_action: boolean;
    max_retries: number;
    timeout_ms: number;
    input: Record<string, unknown>;
  };
  last_task_id: string | null;
  last_run_at: string | null;
  created_by: string;
  created_at: string;
}

export interface ApprovalItem {
  id: string;
  task_id: string;
  action: string;
  requested_by: string;
  requested_at: string;
  status: "pending" | "approved" | "rejected" | "expired";
  reviewed_by: string | null;
  reviewed_at: string | null;
  reason: string;
  decision_reason?: string | null;
  subject_type?: "task" | "project" | "delegation_task" | "worker" | "conversation";
  subject_id?: string;
  version?: number;
  scope: {
    resources: string[];
    permissions: string[];
    single_use: boolean;
    expires_at: string | null;
  };
  environment: ExecutionEnvironment;
  consumed_at: string | null;
  consumed_for_task_id: string | null;
}

export type ModelSource = "modelscope" | "huggingface" | "local_mirror" | "owner_archive";
export type ModelInstallStatus = "not_installed" | "installed_unverified" | "verified" | "failed";

export interface ModelInventoryItem {
  model_id: string;
  model_name: string;
  model_family: string;
  model_version: string;
  runtime_type: string;
  compatibility_status: string;
  modality: string;
  capabilities: string[];
  quantization: string;
  context_length: number;
  enabled: boolean;
  availability: string;
  controlled_runtime_endpoint: string | null;
  source?: ModelSource;
  repo_id?: string;
  revision?: string;
  local_model_path?: string | null;
  size_mb?: number;
  format?: string;
  install_status?: ModelInstallStatus;
  verified_on_disk?: boolean;
  is_default?: boolean;
  is_backup?: boolean;
  last_verified_at?: string | null;
  last_error?: string | null;
  breaker: {
    consecutive_failures: number;
    circuit_open: boolean;
  };
  best_node_fit: {
    fits: boolean;
    code: string;
    reason: string;
  };
  version?: number;
}

export type ProviderFailureCategory =
  | "none"
  | "budget_exhausted"
  | "authentication"
  | "authorization"
  | "rate_limited"
  | "unavailable"
  | "invalid_request"
  | "unknown";

export interface ProviderStatusItem {
  active_provider: {
    provider_id: string;
    provider_type: string;
    name: string;
    local: boolean;
  } | null;
  active_model: {
    model_id: string;
    model_name: string;
    local: boolean;
  } | null;
  local_model_available: boolean;
  local_models: Array<{ model_id: string; model_name: string; availability: string }>;
  cloud_provider_available: boolean;
  external_transmission_enabled: boolean;
  fallback_state:
    | "local_primary"
    | "external_owner_approved"
    | "external_approval_required"
    | "cooldown"
    | "unavailable";
  budget: {
    allowed: boolean;
    code: string;
    reason: string;
    mission_id: string | null;
    limits: {
      daily_requests: number;
      daily_tokens: number;
      mission_requests: number;
      mission_tokens: number;
    };
    usage: {
      daily_requests: number;
      daily_tokens: number;
      mission_requests: number;
      mission_tokens: number;
    };
  };
  budget_exhaustion: {
    tejaura_budget_exhausted: boolean;
    providers_exhausted: Array<{
      provider_id: string;
      name: string;
      failure_category: ProviderFailureCategory;
      cooldown_until: string | null;
      last_failure_at: string | null;
    }>;
  };
  providers: Array<{
    provider_id: string;
    name: string;
    provider_type: string;
    local: boolean;
    enabled: boolean;
    health_status: string;
    failure_category: ProviderFailureCategory;
    consecutive_failures: number;
    cooldown_until: string | null;
    last_error: string | null;
    model_ids: string[];
  }>;
  checked_at: string;
}

export interface ComputeNodeItem {
  node_id: string;
  name: string;
  location: string;
  online: boolean;
  has_gpu: boolean;
  total_ram_mb: number;
  available_ram_mb: number;
  total_vram_mb: number;
  available_vram_mb: number;
  supported_runtimes: string[];
  last_seen_at: string;
}

export interface AuditLogItem {
  id: string;
  timestamp: string;
  actor_type: string;
  actor_id: string;
  event_type: string;
  resource_type: string;
  resource_id: string;
  action: string;
  outcome: string;
  approval_id: string | null;
}

// ==================== Stage 4.5 Owner Management Types ====================

export interface OwnerProfileInfo {
  owner_id: string;
  username: string;
  email: string;
  display_name: string | null;
  timezone: string;
  role: string;
  created_at: string;
  updated_at: string;
  password_changed_at: string;
  mfa_enrolled_count: number;
  recovery_codes_remaining: number;
}

export interface MfaFactorInfo {
  factor_id: string;
  type: string;
  label: string;
  enabled: boolean;
  enrolled_at: string;
  last_used_at: string | null;
}

export interface ActiveSessionInfo {
  session_id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  idle_expires_at: string;
  user_agent: string;
  ip_address: string;
  revoked_at: string | null;
  is_current: boolean;
}

export type AgentDepartment =
  "research" | "engineering" | "seo" | "design" | "content" | "analytics" | "customer_support";

export type AgentStatus = "active" | "paused" | "disabled" | "retired";

export interface ManagedAgentItem {
  id: string;
  name: string;
  department: AgentDepartment;
  role: string;
  description: string;
  status: AgentStatus;
  enabled: boolean;
  permitted_autonomy_level: "L0" | "L1" | "L2" | "L3";
  allowed_tool_ids: string[];
  preferred_model_ids: string[];
  backup_model_ids: string[];
  max_concurrent_jobs: number;
  timeout_ms: number;
  allowed_paths: string[];
  network_mode: "none" | "allowlisted_endpoints";
  last_health_status: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  schema_version: string;
  version?: number;
}

export interface AgentExecutionJobItem {
  job_id: string;
  task_id: string;
  agent_id: string;
  adapter_id: string;
  status: string;
  environment: ExecutionEnvironment;
  autonomy_level: string;
  started_at: string | null;
  finished_at: string | null;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}

export interface AgentExecutionLogItem {
  log_id: string;
  job_id: string | null;
  task_id: string;
  agent_id: string;
  requested_action: string;
  outcome: string;
  summary: string;
  created_at: string;
}

export interface ManagedWorkerItem {
  worker_id: string;
  name: string;
  runtime_type: string;
  node_id: string;
  base_url: string;
  requires_auth: boolean;
  auth_token_env_var: string | null;
  enabled: boolean;
  health_status: "unknown" | "online" | "degraded" | "offline";
  current_model_id: string | null;
  active_jobs: number;
  queue_length: number;
  latency_ms: number | null;
  discovered_models: string[];
  last_checked_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export type ManagedProjectType = "website" | "web_app" | "api_service" | "automation";
export type ManagedProjectDeploymentStatus =
  "draft" | "pending_approval" | "deployed" | "failed" | "rolled_back";

export interface ManagedProjectItem {
  project_id: string;
  name: string;
  slug: string;
  project_type: ManagedProjectType;
  description: string;
  domain_url: string | null;
  workspace_path: string;
  environment: ExecutionEnvironment;
  deployment_status: ManagedProjectDeploymentStatus;
  health_status: string;
  assigned_agent_ids: string[];
  recent_changes: Array<{
    change_id: string;
    summary: string;
    actor_id: string;
    environment: string;
    created_at: string;
  }>;
  recent_errors: Array<{
    error_id: string;
    code: string;
    message: string;
    created_at: string;
  }>;
  pending_approval_id: string | null;
  last_deployed_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  version?: number;
  canonical_project_id?: string | null;
  canonical_status?: string | null;
}

export type ConversationStatus = "active" | "archived";
export type ConversationMessageStatus =
  "pending" | "sent" | "streaming" | "complete" | "failed" | "stopped";

export interface ConversationItem {
  conversation_id: string;
  owner_id: string;
  title: string;
  project_id: string | null;
  agent_id: string | null;
  status: ConversationStatus;
  deleted_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  last_message_at: string | null;
  message_count: number;
}

export interface MessageAttachmentItem {
  attachment_id: string;
  message_id: string;
  file_id: string;
  owner_id: string;
  original_name: string;
  kind: "document" | "image" | "audio" | "video";
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface AiProviderStatusItem {
  active_provider: "gemini" | "local";
  gemini: {
    configured: boolean;
    default_model: string;
    fast_model: string;
    supported_modalities: Array<"text" | "image" | "audio" | "video" | "document">;
  };
}

export interface ConversationMessageItem {
  message_id: string;
  conversation_id: string;
  owner_id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  status: ConversationMessageStatus;
  model_id: string | null;
  runtime_type: string | null;
  fallback_used: boolean;
  error_code: string | null;
  error_message: string | null;
  error_retryable: boolean | null;
  client_message_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  attachments?: MessageAttachmentItem[];
}

export interface ConversationStreamEvent {
  event_id: number;
  message_id: string;
  event_type: string;
  data: Record<string, unknown>;
  created_at: string;
}

export interface SystemConfigSettings {
  maintenance_mode: boolean;
  max_queue_depth: number;
  auto_recover_leases: boolean;
  preferred_model_source: ModelSource;
  default_model_id: string | null;
  backup_model_id: string | null;
}

export interface SystemBackupItem {
  backup_id: string;
  filename: string;
  size_bytes: number;
  sha256: string;
  summary: {
    agents: number;
    models: number;
    workers: number;
    projects: number;
  };
  created_by: string;
  created_at: string;
  restored_at: string | null;
}

export interface SystemAdminOverview {
  generated_at: string;
  database: {
    engine: string;
    integrity_ok: boolean;
    integrity_message: string;
    page_count: number;
    page_size: number;
    estimated_bytes: number;
    table_counts: Record<string, number>;
  };
  migrations: Array<{ version: number; name: string; applied_at: string }>;
  storage: {
    state_dir_bytes: number;
    backups_dir_bytes: number;
    db_estimated_bytes: number;
  };
  queue_health: {
    queued_tasks: number;
    queued_agent_jobs: number;
    active_leases: number;
    recent_failed_tasks: number;
    recent_failed_jobs: number;
  };
  workers_summary: {
    total: number;
    enabled: number;
    online: number;
    offline: number;
  };
  config: SystemConfigSettings;
  backups: SystemBackupItem[];
}

export interface UnifiedLogEntry {
  log_id: string;
  source: "audit" | "task_event" | "agent_execution";
  severity: "info" | "warn" | "error";
  timestamp: string;
  actor_id: string;
  action: string;
  outcome: string;
  resource_id: string;
  message: string;
}

// -------------------- Stage 4.6 Department Agents & Multi-Agent Orchestration --------------------

export type DelegationTaskStatus =
  | "CREATED"
  | "VALIDATING"
  | "QUEUED"
  | "ASSIGNED"
  | "RUNNING"
  | "WAITING_FOR_APPROVAL"
  | "RETRYING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type Stage46Department =
  | "executive"
  | "engineering"
  | "design"
  | "seo"
  | "content"
  | "analytics"
  | "security"
  | "qa"
  | "support"
  | "research";

export interface DepartmentAgentItem {
  definition: {
    id: string;
    name: string;
    department: Stage46Department;
    role: string;
    description: string;
    capabilities: string[];
    allowed_actions: string[];
    allowed_tool_ids: string[];
    scopes: string[];
    preferred_model_ids: string[];
    permitted_autonomy_level: AutonomyLevel;
    input_schema: string;
    output_schema: string;
    timeout_ms: number;
    max_retries: number;
    max_delegation_depth: number;
    max_children: number;
    allowed_delegate_ids: string[];
    risk_level: string;
    requires_model: boolean;
  };
  state: {
    agent_id: string;
    status: "active" | "paused" | "disabled" | "retired";
    health: "healthy" | "degraded" | "offline" | "unknown";
    current_task_id: string | null;
    tasks_completed: number;
    tasks_failed: number;
    last_heartbeat_at: string | null;
    updated_at: string;
  } | null;
}

export interface DelegationProjectItem {
  project_id: string;
  name: string;
  objective: string;
  context: Record<string, unknown>;
  allowed_agent_ids: string[];
  owner_id: string;
  created_at: string;
  updated_at: string;
}

export interface DelegationTaskItem {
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
  risk_level: string;
  approval_id: string | null;
  approval_required: boolean;
  depth: number;
  max_depth: number;
  retry_count: number;
  max_retries: number;
  timeout_ms: number;
  idempotency_key: string | null;
  dependencies: string[];
  child_task_ids: string[];
  correlation_id: string;
  cancellation_requested: boolean;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DelegationTaskEventItem {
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

export interface DelegationMetrics {
  counts: Record<DelegationTaskStatus, number>;
  active: number;
  queued: number;
  waiting_for_approval: number;
  oldest_queued_age_ms: number | null;
  total: number;
}

export interface DelegationAlertItem {
  alert_id: string;
  severity: "info" | "warning" | "critical";
  code: string;
  message: string;
  task_id: string | null;
  agent_id: string | null;
  worker_id: string | null;
  created_at: string;
  acknowledged_at: string | null;
}

export interface WorkerHeartbeatItem {
  worker_id: string;
  runtime_type: string;
  endpoint: string;
  health: "healthy" | "degraded" | "offline" | "unknown";
  active_jobs: number;
  queue_length: number;
  latency_ms: number | null;
  models: string[];
  last_error: string | null;
  last_heartbeat_at: string;
  updated_at: string;
}

export interface SandboxCapabilitiesItem {
  selected_provider: string;
  selected_isolation_level: string | null;
  os_isolated: boolean;
  available?: boolean;
  isolation_disclaimer: string | null;
  allow_simulated_provider: boolean;
  runtime_capabilities?: {
    available?: boolean;
    runtime?: string;
    runtime_version?: string | null;
    image?: string;
    image_present?: boolean;
    reasons?: string[];
  } | null;
  adapters: Array<{
    providerId: string;
    isolationLevel: string;
    supportsOsIsolation: boolean;
    isolationDisclaimer: string;
  }>;
}

export type BusinessBriefStatus = "draft" | "approved" | "archived";

export interface BusinessBriefContent {
  positioning: string;
  offer: string;
  pricing: string;
  ideal_customer: string;
  differentiators: string;
  tone_rules: string;
  banned_claims: string[];
  channels: string[];
  posting_cadence: string;
  kpi_targets: string[];
  escalation_rules: string;
  refund_policy: string;
  shipping_policy: string;
  legal_policy: string;
}

export interface BusinessBriefItem extends BusinessBriefContent {
  brief_id: string;
  owner_id: string;
  product_id: string | null;
  version: number;
  status: BusinessBriefStatus;
  approved_at: string | null;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessProductItem {
  product_id: string;
  owner_id: string;
  name: string;
  description: string;
  status: "draft" | "active" | "paused" | "retired";
  version: number;
  created_at: string;
  updated_at: string;
}

export interface BusinessBriefContextItem {
  text: string;
  brief_id: string | null;
  version: number;
  status: BusinessBriefStatus;
  persisted: boolean;
  unapproved: boolean;
  truncated: boolean;
}

export interface Stage46Overview {
  agents: DepartmentAgentItem[];
  projects: DelegationProjectItem[];
  metrics: DelegationMetrics;
  recent_tasks: DelegationTaskItem[];
  recent_events: DelegationTaskEventItem[];
  alerts: DelegationAlertItem[];
  workers: WorkerHeartbeatItem[];
  sandbox: SandboxCapabilitiesItem | null;
}

// ==================== Business Operations Types ====================

export interface KillSwitchState {
  paused: boolean;
  reason: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

export type BillingCurrency = "INR" | "USD";

export interface BillingIntentItem {
  intent_id: string;
  owner_id: string;
  amount_minor: number;
  currency: BillingCurrency;
  vendor: string;
  purpose: string;
  status: "owner_authorized" | "cancelled";
  client_request_id: string | null;
  approval_id: string | null;
  metadata: Record<string, string | number | boolean>;
  created_at: string;
  updated_at: string;
}

export type RevenueProvider = "payoneer" | "stripe" | "manual";
export type RevenueEventType =
  "payment_received" | "payout" | "refund" | "fee" | "subscription_payment";
export type RevenueStatus = "received" | "pending" | "failed" | "refunded";

export interface RevenueEventItem {
  event_id: string;
  owner_id: string;
  provider: RevenueProvider;
  event_type: RevenueEventType;
  amount_minor: number;
  currency: string;
  status: RevenueStatus;
  external_id: string;
  description: string;
  metadata: Record<string, string | number | boolean>;
  occurred_at: string;
  created_at: string;
}

export interface RevenueSummaryItem {
  total_received_minor: number;
  payment_count: number;
  currency: string | null;
  by_currency: Array<{
    currency: string;
    total_received_minor: number;
    payment_count: number;
  }>;
  last_payment_at: string | null;
}

export interface MetricSummaryItem {
  definition: {
    metric_id: string;
    key: string;
    name: string;
    unit: string;
    description: string;
    source: string;
    window: string;
    direction: "up" | "down" | "flat";
  };
  latest: {
    sample_id: string;
    value: number;
    source: string;
    quality: "measured" | "estimated" | "unknown" | "not-connected";
    recorded_at: string;
  } | null;
  previous: { value: number } | null;
  delta: number | null;
  status: "measured" | "estimated" | "unknown" | "not-connected";
}

export interface DailyBriefItem {
  brief_id: string;
  brief_date: string;
  summary: string;
  decisions: string[];
  missing_data: string[];
  created_at: string;
}

export interface HealthCheckItem {
  check_id: string;
  component: string;
  status: "healthy" | "degraded" | "unhealthy" | "unknown";
  detail: string;
  checked_at: string;
}

export interface HealthIncidentItem {
  incident_id: string;
  component: string;
  severity: string;
  status: string;
  title: string;
  created_at: string;
}

export interface ResearchEvidenceItem {
  evidence_id: string;
  claim: string;
  excerpt: string;
  truth_class: "official" | "primary" | "secondary" | "unverified";
  confidence: number;
  created_at: string;
}

export interface ContentChannelItem {
  channel_id: string;
  platform: "x" | "youtube" | "instagram";
  display_name: string;
  status: "connected" | "disconnected" | "expired";
  daily_cap: number;
  created_at: string;
}

export interface ContentItem {
  content_id: string;
  channel_id: string | null;
  title: string;
  body: string;
  content_class: string;
  status: "draft" | "approved" | "scheduled" | "published" | "failed" | "archived";
  scheduled_for: string | null;
  published_at: string | null;
  created_at: string;
}

export interface SupportThreadItem {
  thread_id: string;
  channel: "email" | "x_dm" | "instagram_dm" | "manual";
  customer_ref: string;
  subject: string;
  status: "open" | "pending_approval" | "resolved" | "escalated" | "closed";
  intent: string;
  sla_due_at: string | null;
  created_at: string;
}

export interface SkillItem {
  skill_id: string;
  owner_id?: string;
  name: string;
  description: string;
  status: "draft" | "healthy" | "unhealthy" | "archived";
  category: string;
  supported_tasks: string[];
  risk_level: "low" | "medium" | "high" | "critical";
  validation_status: "unvalidated" | "valid" | "invalid";
  benchmark_status: "not_run" | "passed" | "failed";
  lifecycle_state: string;
  quarantine_reason?: string | null;
  active_version?: number | null;
  created_at: string;
  updated_at: string;
}

export interface SkillVersionItem {
  version_id: string;
  skill_id: string;
  version: number;
  input_schema: Record<string, unknown>;
  output_schema: Record<string, unknown>;
  steps: Array<{ tool: string; args: Record<string, unknown>; save_as?: string }>;
  assertions: Array<Record<string, unknown>>;
  replay_input: Record<string, unknown> | null;
  replay_status: "pending" | "passed" | "failed";
  validation_status: "unvalidated" | "valid" | "invalid";
  benchmark_status: "not_run" | "passed" | "failed";
  created_at: string;
}

export interface SkillAssignmentItem {
  assignment_id: string;
  skill_id: string;
  owner_id: string;
  agent_id: string;
  department_id: string | null;
  status: "requested" | "approved" | "denied" | "revoked";
  requested_by: string;
  approved_by: string | null;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface SkillRunItem {
  run_id: string;
  skill_id: string;
  version: number;
  status: "success" | "failed" | "denied";
  detail: string;
  error_code: string | null;
  duration_ms: number;
  created_at: string;
}

export interface SkillChangeItem {
  change_id: string;
  skill_id: string;
  change_type: string;
  change_record: string;
  created_by: string;
  created_at: string;
}

export interface SkillDetailsItem {
  skill: SkillItem;
  versions: SkillVersionItem[];
  assignments: SkillAssignmentItem[];
  runs: SkillRunItem[];
  benchmarks: Array<Record<string, unknown>>;
  changes: SkillChangeItem[];
}

export interface TriggerItem {
  trigger_id: string;
  name: string;
  kind: "cron" | "event";
  cron_expression: string | null;
  event_type: string | null;
  enabled: boolean;
  last_fired_at: string | null;
  last_evaluated_at: string | null;
  last_missed_at: string | null;
  missed_count: number;
  created_at: string;
}

export type ImprovementChangeClass =
  | "prompt"
  | "skill"
  | "cadence"
  | "config"
  | "workflow"
  | "code"
  | "production"
  | "publishing"
  | "money"
  | "credentials"
  | "governance";

export interface ImprovementProposalItem {
  proposal_id: string;
  title: string;
  problem: string;
  proposed_change: string;
  risk_level: "low" | "medium" | "high";
  change_class: ImprovementChangeClass;
  status: string;
  created_by: string;
  dedupe_key: string | null;
  likely_cause: string;
  test_plan: string;
  rollback_plan: string;
  source: string;
  created_at: string;
}

export interface ImprovementReviewItem {
  review_id: string;
  proposal_id: string;
  review_type: "qa" | "security" | "owner";
  reviewer_id: string;
  reviewer_actor_type: string;
  decision: "approve" | "reject" | "request_changes";
  reason: string;
  artifact_hash: string | null;
  created_at: string;
}

export interface ImprovementStandingPolicyItem {
  policy_id: string;
  name: string;
  change_classes: ImprovementChangeClass[];
  max_risk: "low";
  max_applications: number;
  applications_used: number;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

export interface ImprovementMonitorCheckItem {
  check_id: string;
  application_id: string;
  metric_key: string;
  baseline_value: number | null;
  observed_value: number | null;
  sample_size: number;
  status: "pending" | "passed" | "regressed" | "inconclusive";
  detail: string;
  checked_at: string;
}

export interface ImprovementScanResultItem {
  window_hours: number;
  window_start: string;
  window_end: string;
  scanned: number;
  created: number;
  deduplicated: number;
  proposals: ImprovementProposalItem[];
}

export interface ImprovementApplicationItem {
  application_id: string;
  proposal_id: string;
  applied_by: string;
  approved_by: string;
  standing_policy_id: string | null;
  artifact_hash: string | null;
  monitor_window_hours: number;
  auto_rollback_on_regression: boolean;
  monitor_status: "pending" | "monitoring" | "verified" | "regressed";
  applied_at: string;
  status: "applied" | "rolled_back";
}

export interface ImprovementMonitorResultItem {
  check: ImprovementMonitorCheckItem;
  application: ImprovementApplicationItem;
  proposal: ImprovementProposalItem;
  rolled_back: boolean;
  owner_notified: boolean;
}

export type EvolutionSignalSourceType = "agent_run" | "mission_step" | "tool_invocation" | "model";

export type EvolutionSignalSeverity = "low" | "medium" | "high" | "critical";
export type EvolutionSignalStatus = "open" | "acknowledged" | "resolved" | "dismissed";

export interface EvolutionSignalItem {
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

export interface EvolutionSignalCountsItem {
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

export interface EvolutionSourceCountItem {
  source_type: EvolutionSignalSourceType;
  count: number;
}

export interface EvolutionOverviewItem {
  generated_at: string;
  phase: "phase_1_sensing";
  read_only: true;
  window_hours: number;
  counts: EvolutionSignalCountsItem;
  sources: EvolutionSourceCountItem[];
  last_sense_at: string | null;
  recent_signals: EvolutionSignalItem[];
}

export interface EvolutionSenseResultItem {
  window_hours: number;
  window_start: string;
  window_end: string;
  created: number;
  updated: number;
  signals: EvolutionSignalItem[];
}

export type EvolutionFindingStatus = "open" | "planned" | "dismissed";

export interface EvolutionFindingItem {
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
  | "proposed"
  | "experimenting"
  | "evaluated"
  | "awaiting_approval"
  | "approved"
  | "applied"
  | "monitoring"
  | "verified"
  | "rejected"
  | "rolled_back"
  | "monitor_failed";

export interface EvolutionProposalItem {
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
  risk_level: "low" | "medium" | "high";
  cost_basis: string | null;
  status: EvolutionProposalStatus;
  approval_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvolutionBenchmarkFileItem {
  path: string;
  content: string;
}

export interface EvolutionBenchmarkCaseItem {
  case_id: string;
  owner_id: string;
  name: string;
  task_type: string;
  input: {
    files: EvolutionBenchmarkFileItem[];
    test_command: "node --test" | "python -m unittest" | "pytest";
  };
  acceptance_criteria: string[];
  scoring_rubric: Record<string, unknown>;
  guardrails: {
    max_duration_ms?: number;
    forbidden_output_patterns?: string[];
    require_baseline_pass?: boolean;
  };
  source: string;
  version: number;
  active: boolean;
  created_at: string;
}

export interface EvolutionExperimentMetricsItem {
  target_metric: "pass_rate";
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

export interface EvolutionExperimentGuardrailItem {
  regression: boolean;
  reasons: string[];
}

export interface EvolutionExperimentItem {
  experiment_id: string;
  proposal_id: string;
  owner_id: string;
  environment: "sandbox";
  baseline_snapshot: Record<string, unknown>;
  candidate_snapshot: Record<string, unknown>;
  benchmark_case_ids: string[];
  metrics: EvolutionExperimentMetricsItem | Record<string, unknown>;
  guardrails: EvolutionExperimentGuardrailItem | Record<string, unknown>;
  sample_size: number;
  confidence: number | null;
  result: "pending" | "passed" | "failed" | "rejected";
  artifact_path: string | null;
  artifact_hash: string | null;
  detail: string;
  started_at: string;
  finished_at: string | null;
}

export interface EvolutionExperimentCaseResultItem {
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

export interface EvolutionAnalysisResultItem {
  findings_created: number;
  findings_updated: number;
  findings: EvolutionFindingItem[];
}

export interface EvolutionExperimentRunResultItem {
  experiment: EvolutionExperimentItem;
  results: EvolutionExperimentCaseResultItem[];
  proposal: EvolutionProposalItem;
}

export type EvolutionApplicationStatusItem = "applied" | "rolled_back";
export type EvolutionMonitorStatusItem = "pending" | "monitoring" | "verified" | "regressed";

export type EvolutionMonitorCheckStatusItem = "pending" | "passed" | "regressed" | "inconclusive";

export interface EvolutionMonitorCheckItem {
  check_id: string;
  application_id: string;
  owner_id: string;
  metric_key: string;
  baseline_value: number | null;
  observed_value: number | null;
  sample_size: number;
  status: EvolutionMonitorCheckStatusItem;
  detail: string;
  checked_at: string;
}

export interface EvolutionApplicationItem {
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
  monitor_status: EvolutionMonitorStatusItem;
  applied_at: string;
  status: EvolutionApplicationStatusItem;
}

export interface EvolutionApprovalRequestResultItem {
  approval: ApprovalItem;
  proposal: EvolutionProposalItem;
}

export interface EvolutionApplicationDetailItem {
  application: EvolutionApplicationItem;
  proposal: EvolutionProposalItem | null;
  experiment: EvolutionExperimentItem | null;
  monitor_checks: EvolutionMonitorCheckItem[];
}

export interface EvolutionApplyResultItem {
  application: EvolutionApplicationItem;
  proposal: EvolutionProposalItem;
}

export interface EvolutionMonitorResultItem {
  application: EvolutionApplicationItem;
  proposal: EvolutionProposalItem;
  check: EvolutionMonitorCheckItem;
  rolled_back: boolean;
}

export interface EvolutionRollbackResultItem {
  application: EvolutionApplicationItem;
  proposal: EvolutionProposalItem;
  reason: string;
}

export type EvolutionCapabilityCategoryItem =
  "reasoning" | "tool" | "integration" | "agent" | "workflow";

export type EvolutionCapabilityStatusItem =
  "proposed" | "experimental" | "active" | "degraded" | "retired";

export type EvolutionCapabilityHealthItem = "unknown" | "healthy" | "degraded" | "failing";

export type EvolutionCapabilityVersionStatusItem =
  "draft" | "benchmarked" | "approved" | "active" | "retired";

export interface EvolutionCapabilityItem {
  capability_id: string;
  owner_id: string;
  key: string;
  name: string;
  category: EvolutionCapabilityCategoryItem;
  status: EvolutionCapabilityStatusItem;
  version: number;
  health: EvolutionCapabilityHealthItem;
  reliability: number | null;
  cost_basis: string | null;
  permissions: string[];
  last_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EvolutionCapabilityVersionItem {
  version_id: string;
  capability_id: string;
  version: number;
  definition: Record<string, unknown>;
  benchmark_score: number | null;
  benchmark_sample_size: number | null;
  benchmark_measured_at: string | null;
  status: EvolutionCapabilityVersionStatusItem;
  approved_by: string | null;
  created_at: string;
}

export interface EvolutionCapabilityDetailItem {
  capability: EvolutionCapabilityItem;
  versions: EvolutionCapabilityVersionItem[];
}

export interface EvolutionCapabilityPromotionResultItem {
  capability: EvolutionCapabilityItem;
  version: EvolutionCapabilityVersionItem;
  retired_version_ids: string[];
}

export interface EvolutionModelPerformanceItem {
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

export type EvolutionAgentVersionStatusItem =
  "draft" | "benchmarked" | "approved" | "active" | "retired";

export interface EvolutionAgentVersionItem {
  agent_version_id: string;
  owner_id: string;
  agent_id: string;
  version: number;
  definition: Record<string, unknown>;
  benchmark_score: number | null;
  benchmark_sample_size: number | null;
  benchmark_measured_at: string | null;
  status: EvolutionAgentVersionStatusItem;
  approved_by: string | null;
  created_at: string;
}

export interface EvolutionAgentVersionPromotionResultItem {
  agent_version: EvolutionAgentVersionItem;
  retired_version_ids: string[];
}

export interface ConnectorBindingItem {
  binding_id: string;
  connector: "telegram" | "discord" | "voice";
  external_chat_id: string;
  status: "active" | "revoked";
  binding_code_used: boolean;
  created_at: string;
}

export interface AgentRunSummary {
  run_id: string;
  agent_id: string;
  status: string;
  objective: string;
  current_step: number;
  max_steps: number;
  result: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  created_at: string;
}

export interface McpServerItem {
  server_id: string;
  name: string;
  url: string;
  enabled: boolean;
  has_auth: boolean;
  tool_count: number;
  tools: Array<{ name: string; gateway_name: string; description: string }>;
  created_at: string;
  updated_at: string;
}

export interface VoiceStatusItem {
  ok: boolean;
  mode?: string;
  stt_configured?: boolean;
  tts_configured?: boolean;
  provider?: string;
  error?: string;
}

export type PhoneActionTypeItem =
  | "open_app"
  | "navigate_ui"
  | "read_notification"
  | "fill_form"
  | "capture_screenshot"
  | "run_routine";

export type PhoneActionStatusItem =
  | "pending_owner"
  | "approved"
  | "denied"
  | "dispatched"
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

export interface PairedDeviceItem {
  device_id: string;
  device_name: string;
  status: "active" | "revoked";
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
  revoked_at: string | null;
}

export interface PhoneAgentItem {
  device_id: string;
  owner_id: string;
  status: "active" | "disabled" | "revoked";
  app_version: string | null;
  android_version: string | null;
  accessibility_enabled: boolean;
  notification_access: boolean;
  screenshot_capable: boolean;
  safe_actions: string[];
  last_health_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PhonePreviewItem {
  text: string;
  app_package: string | null;
  steps: string[];
  screenshot_required: boolean;
  risk: "safe" | "confirm";
  requires_confirmation: boolean;
  safe_action: boolean;
}

export interface PhoneEvidenceItem {
  evidence_id: string;
  action_id: string;
  kind: "screenshot";
  sha256: string;
  storage_ref: string;
  captured_at: string;
  created_at: string;
}

export interface PhoneActionItem {
  action_id: string;
  owner_id: string;
  device_id: string;
  action_type: PhoneActionTypeItem;
  app_package: string | null;
  title: string;
  preview: PhonePreviewItem;
  payload: Record<string, unknown>;
  risk: "safe" | "confirm";
  status: PhoneActionStatusItem;
  requires_confirmation: boolean;
  safe_action: boolean;
  routine_id: string | null;
  requested_by: string;
  requested_at: string;
  approved_by: string | null;
  approved_at: string | null;
  denied_reason: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  result: Record<string, unknown> | null;
  failure_code: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  evidence: PhoneEvidenceItem[];
}

export interface PhoneRoutineStepItem {
  action_type: Exclude<PhoneActionTypeItem, "run_routine">;
  app_package?: string | null;
  title: string;
  payload?: Record<string, unknown>;
}

export interface PhoneRoutineItem {
  routine_id: string;
  owner_id: string;
  name: string;
  description: string;
  steps: PhoneRoutineStepItem[];
  status: "draft" | "approved" | "disabled";
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PhoneHealthItem {
  check_id: string;
  device_id: string;
  owner_id: string;
  status: "healthy" | "degraded" | "unavailable";
  accessibility_enabled: boolean;
  notification_access: boolean;
  screenshot_capable: boolean;
  app_version: string | null;
  android_version: string | null;
  details: Record<string, unknown>;
  checked_at: string;
}

// ==================== Workforce Registry Types ====================

export type WorkforceDepartmentId =
  | "executive"
  | "security"
  | "engineering"
  | "business"
  | "operations"
  | "design"
  | "quality"
  | "research"
  | "marketing";

export type WorkforceEmployeeStatus = "active" | "idle" | "blocked" | "retired";
export type WorkforceAssignmentStatus =
  "assigned" | "in_progress" | "completed" | "cancelled" | "blocked";
export type WorkforceReviewVerdict = "pass" | "pass_with_findings" | "fail";

export interface WorkforceRoleItem {
  role_id: string;
  title: string;
  department_id: WorkforceDepartmentId;
  description: string;
  capabilities: string[];
  limitations: string[];
  default_tool_ids: string[];
  permission_ceiling: string[];
  default_model_policy: string;
  permitted_autonomy_level: AutonomyLevel;
  reports_to_role_id: string | null;
  requires_model: boolean;
}

export interface WorkforceEmployeeItem {
  employee_id: string;
  owner_id: string;
  role_id: string;
  department_id: WorkforceDepartmentId;
  manager_employee_id: string | null;
  display_name: string;
  status: WorkforceEmployeeStatus;
  model_policy: string;
  tool_allowlist: string[];
  permission_scopes: string[];
  autonomy_level: AutonomyLevel;
  workload_units: number;
  activated_at: string | null;
  idle_at: string | null;
  retired_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkforceDepartmentItem {
  owner_id: string;
  department_id: WorkforceDepartmentId;
  name: string;
  director_role_id: string;
  mission: string;
  active_employee_cap: number;
  monthly_budget_usd: number;
  created_at: string;
  updated_at: string;
  director: WorkforceEmployeeItem | null;
  employees: WorkforceEmployeeItem[];
  roles: WorkforceRoleItem[];
  active_count: number;
  open_assignments: number;
}

export interface WorkforceOrgItem {
  departments: WorkforceDepartmentItem[];
  employees: WorkforceEmployeeItem[];
  roles: WorkforceRoleItem[];
  active_specialists: number;
  max_active_specialists: number;
  warm_role_ids: string[];
}

export interface WorkforceAssignmentItem {
  assignment_id: string;
  owner_id: string;
  employee_id: string;
  department_id: WorkforceDepartmentId;
  project_id: string | null;
  task_id: string | null;
  title: string;
  description: string;
  status: WorkforceAssignmentStatus;
  priority: number;
  workload_units: number;
  evidence_refs: string[];
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface WorkforceReviewItem {
  review_id: string;
  owner_id: string;
  employee_id: string;
  reviewer_employee_id: string;
  assignment_id: string | null;
  period_start: string;
  period_end: string;
  on_time: boolean;
  first_pass: boolean;
  rework_count: number;
  cost_usd: number;
  evidence_quality: number;
  verdict: WorkforceReviewVerdict;
  summary: string;
  created_at: string;
}

export interface WorkforcePerformanceItem {
  employee_id: string;
  reviews: number;
  on_time_rate: number;
  first_pass_rate: number;
  rework_total: number;
  cost_usd_total: number;
  evidence_quality_avg: number;
  verdicts: Record<WorkforceReviewVerdict, number>;
}

export interface WorkforceCycleItem {
  cycle_id: string;
  department_id: WorkforceDepartmentId;
  objective: string;
  director_employee_id: string;
  assignments: WorkforceAssignmentItem[];
  stages: Array<{
    stage: string;
    status: "completed" | "escalated";
    detail: string;
  }>;
  escalated: boolean;
  verified: boolean;
  report: string;
}

// ==================== Security Division Types ====================

export type SecurityAssetKind = "web_app" | "api" | "domain" | "container" | "repository" | "lab";
export type SecurityAssetEnvironment = "lab" | "staging" | "production";
export type SecurityAssetStatus = "pending" | "authorized" | "revoked";
export type SecurityFindingStatus =
  "open" | "validated" | "fix_in_progress" | "fixed" | "verified" | "closed" | "rejected";

export interface SecurityOwnershipProofItem {
  target: string;
  type: "dns_txt" | "file" | "registrar";
  value: string;
  verified?: boolean;
  verified_at?: string;
}

export interface SecurityAssetItem {
  asset_id: string;
  owner_id: string;
  name: string;
  kind: SecurityAssetKind;
  target: string;
  environment: SecurityAssetEnvironment;
  ownership_proof: SecurityOwnershipProofItem;
  excluded_paths: string[];
  status: SecurityAssetStatus;
  owner_approved: boolean;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SecurityDivisionStaffItem {
  role_id: string;
  employee: WorkforceEmployeeItem;
}

export interface SecurityDivisionEngagementItem {
  engagement_id: string;
  owner_id: string;
  status: "active" | "expired" | "revoked";
  asset_ids: string[];
  production_approved: boolean;
  manifest: Record<string, unknown>;
  emergency_stopped_at: string | null;
  emergency_stop_reason: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

export interface SecurityDivisionFindingItem {
  finding_id: string;
  scan_id: string;
  engagement_id: string;
  owner_id: string;
  asset_id: string | null;
  target: string;
  path: string;
  capability: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  title: string;
  detail: string;
  reproduction: string[];
  reproduction_evidence: string[];
  evidence: string[];
  status: SecurityFindingStatus;
  assigned_to_employee_id: string | null;
  fixed_by_employee_id: string | null;
  verified_by_employee_id: string | null;
  retest_result: "passed" | "failed" | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface SecurityRetestItem {
  retest_id: string;
  finding_id: string;
  engagement_id: string;
  owner_id: string;
  performed_by_employee_id: string;
  status: "pending" | "passed" | "failed";
  evidence: string[];
  notes: string;
  created_at: string;
  completed_at: string | null;
}

export interface SecurityDivisionOverviewItem {
  staff: SecurityDivisionStaffItem[];
  assets: SecurityAssetItem[];
  engagements: SecurityDivisionEngagementItem[];
  findings: SecurityDivisionFindingItem[];
  retests: SecurityRetestItem[];
}

// ==================== Desktop Companion Types ====================

export type DesktopRiskItem = "low" | "medium" | "high" | "destructive";
export type DesktopSessionStatusItem = "active" | "stopped" | "expired";
export type DesktopActionStatusItem =
  | "pending_owner"
  | "pending_confirm"
  | "approved"
  | "denied"
  | "dispatched"
  | "completed"
  | "failed"
  | "expired"
  | "stopped";

export interface DesktopToolItem {
  name: string;
  title: string;
  description: string;
  risk: DesktopRiskItem;
  permission_scope: string;
  policy_action: string;
  requires_approval: boolean;
  irreversible: boolean;
  requires_on_screen_confirm: boolean;
  visible_session_required: boolean;
  gesture_required: boolean;
  input_schema: Record<string, unknown>;
}

export interface DesktopSessionItem {
  session_id: string;
  owner_id: string;
  device_id: string;
  status: DesktopSessionStatusItem;
  mode: string;
  visible: boolean;
  recording: boolean;
  gesture_enabled: boolean;
  voice_enabled: boolean;
  wake_word: string;
  emergency_stop_hotkey: string;
  current_task: string | null;
  steps: string[];
  last_heartbeat_at: string | null;
  started_at: string;
  updated_at: string;
  stopped_at: string | null;
  stop_reason: string | null;
  emergency_stopped_at: string | null;
  expires_at: string;
}

export interface DesktopActionItem {
  action_id: string;
  session_id: string;
  owner_id: string;
  device_id: string;
  tool_name: string;
  title: string;
  args: Record<string, unknown>;
  risk: DesktopRiskItem;
  status: DesktopActionStatusItem;
  requires_approval: boolean;
  requires_on_screen_confirm: boolean;
  visible_session_required: boolean;
  approval_id: string | null;
  requested_at: string;
  approved_by: string | null;
  approved_at: string | null;
  confirmed_at: string | null;
  denied_reason: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  result: Record<string, unknown> | null;
  evidence: string[];
  failure_code: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface DesktopActionEventItem {
  event_id: string;
  action_id: string | null;
  session_id: string;
  owner_id: string;
  event_type: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface DesktopHudItem {
  session: DesktopSessionItem;
  current_task: string | null;
  steps: string[];
  mode: string;
  recording: boolean;
  visible: boolean;
  emergency_stop_hotkey: string;
  pending_actions: number;
  recent_events: DesktopActionEventItem[];
}

export interface DesktopPreviewItem {
  session_id: string;
  device_id: string;
  tool_name: string;
  title: string;
  summary: string;
  risk: DesktopRiskItem;
  requires_approval: boolean;
  requires_on_screen_confirm: boolean;
  blocked: boolean;
  blocked_reason: string | null;
  steps: string[];
}

// ==================== Owner personalisation ====================

export type MemoryCategory =
  "owner" | "project" | "business" | "conversation" | "operational" | "rules";

export type MemoryVerificationStatus = "confirmed" | "observed" | "uncertain";

export interface PersonalizationInteractionPreferences {
  voice_first: boolean;
  show_suggestions: boolean;
  keyboard_first: boolean;
}

export interface PersonalizationUiPreferences {
  density: "comfortable" | "compact";
  reduce_motion: boolean;
  compact_summaries: boolean;
}

export interface PersonalizationWorkHabits {
  planning_style: "structured" | "exploratory";
  focus_hours: string | null;
  pinned_project_ids: string[];
}

export interface PersonalizationProjectPreference {
  project_id: string;
  note: string;
  response_length: "brief" | "balanced" | "detailed" | null;
  updated_at: string;
}

export interface PersonalizationProfile {
  owner_id: string;
  preferred_name: string | null;
  language: string;
  timezone: string;
  communication_style: "warm_direct" | "concise" | "analytical" | "creative" | "collaborative";
  response_length: "brief" | "balanced" | "detailed";
  explanation_level: "minimal" | "contextual" | "thorough";
  interaction_preferences: PersonalizationInteractionPreferences;
  ui_preferences: PersonalizationUiPreferences;
  work_habits: PersonalizationWorkHabits;
  goals: string[];
  project_preferences: PersonalizationProjectPreference[];
  configured: boolean;
  version: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface PersonalizationObservation {
  observation_id: string;
  owner_id: string;
  category: "interaction" | "communication" | "workflow" | "ui" | "project";
  signal_key: string;
  signal_value: string;
  label: string;
  confidence: number;
  status: "observed" | "suggested" | "confirmed" | "dismissed";
  evidence_count: number;
  project_id: string | null;
  source: string;
  first_seen_at: string;
  last_seen_at: string;
  dismissed_at: string | null;
  confirmed_at: string | null;
  version: number;
}

export interface OwnerRulesState {
  owner_id: string;
  content: string;
  version: number;
  created_at: string | null;
  updated_at: string | null;
  is_empty: boolean;
}

export interface OwnerRuleVersion {
  version_id: string;
  owner_id: string;
  version: number;
  content: string;
  created_at: string;
  source: string;
}

export interface OwnerRuleConflict {
  code: string;
  message: string;
  severity: "warning" | "critical";
}

export type MemoryAuthority =
  | "owner_confirmed"
  | "experimentally_verified"
  | "externally_sourced"
  | "agent_observed"
  | "unverified";

export interface MemoryEntryItem {
  entry_id: string;
  owner_id: string;
  scope: string;
  project_id: string | null;
  mission_id: string | null;
  conversation_id: string | null;
  agent_id: string | null;
  title: string;
  content: string;
  tags: string[];
  sensitivity: string;
  source: string;
  source_reference: string | null;
  authority: MemoryAuthority;
  confidence: number;
  memory_category: MemoryCategory;
  verification_status: MemoryVerificationStatus;
  superseded_by: string | null;
  expires_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface MemoryConflictItem {
  category: MemoryCategory;
  title: string;
  entry_ids: string[];
  project_id: string | null;
  message: string;
}

export interface PersonalizationOverview {
  profile: PersonalizationProfile;
  suggestions: PersonalizationObservation[];
  observations: PersonalizationObservation[];
  memory_counts: Record<MemoryCategory, number>;
  rules: OwnerRulesState;
  conflicts: MemoryConflictItem[];
}

export interface ConversationSummary {
  conversation_id: string;
  title: string;
  message_count: number;
  last_message_at: string | null;
  last_user_message: string | null;
  last_assistant_message: string | null;
  last_status: string | null;
  has_unresolved_turn: boolean;
}

// -------------------- Phase 5 Organisation Execution --------------------

export type OrganisationDepartmentId =
  | "intelligence_strategy"
  | "engineering_development"
  | "design_experience"
  | "product_innovation"
  | "marketing_growth"
  | "business_operations"
  | "finance_administration"
  | "security_governance"
  | "customer_intelligence_support";

export type OrganisationRuntimeBinding =
  "mission_handler" | "agent_loop" | "security_division" | "workforce_only" | "unimplemented";

export type OrganisationAgentStatus =
  | "registered"
  | "configured"
  | "available"
  | "running"
  | "executing"
  | "finished"
  | "failed"
  | "blocked"
  | "retired";

export interface OrganisationDepartmentItem {
  department_id: OrganisationDepartmentId;
  name: string;
  chief_agent_id: string;
  mission: string;
  active_agent_cap: number;
  monthly_budget_usd: number;
  created_at: string;
  updated_at: string;
}

export interface OrganisationAgentItem {
  agent_id: string;
  name: string;
  department_id: OrganisationDepartmentId | "office_of_the_ceo";
  role: string;
  mission: string;
  capabilities: string[];
  permission_ceiling: string[];
  max_autonomy: "L0" | "L1" | "L2" | "L3";
  memory_access: string;
  reports_to_agent_id: string | null;
  runtime_binding: OrganisationRuntimeBinding;
  execution_agent_id: string | null;
  requires_model: boolean;
  preferred_model_ids: string[];
  status: OrganisationAgentStatus;
  is_ceo: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface OrganisationDepartmentViewItem extends OrganisationDepartmentItem {
  chief: OrganisationAgentItem | null;
  agents: OrganisationAgentItem[];
  agent_count: number;
  active_count: number;
  execution_ready_count: number;
}

export interface OrganisationOrgViewItem {
  departments: OrganisationDepartmentViewItem[];
  agents: OrganisationAgentItem[];
  ceo: OrganisationAgentItem | null;
  counts: {
    departments: number;
    departmental_agents: number;
    total_agents: number;
    by_status: Record<string, number>;
    by_runtime_binding: Record<string, number>;
  };
  validation: { valid: boolean; errors: string[] };
}

export interface OrganisationCeoDepartmentRationaleItem {
  department_id: OrganisationDepartmentId;
  rationale: string;
  capabilities: string[];
  chief_agent_id: string;
  chief_ready: boolean;
  blockers: string[];
}

export interface OrganisationCeoModelAssistanceItem {
  status: "executed" | "unavailable" | "invalid_output" | "not_requested";
  worker_id: string;
  runtime_type: string;
  model_name: string;
  latency_ms: number;
  external_transmission: boolean;
  validated: boolean;
  generated_at: string;
  error_code: string | null;
}

export interface OrganisationClarificationQuestionItem {
  question_id: string;
  question: string;
  source: "deterministic" | "model";
  answer: string | null;
  answered_at: string | null;
}

export interface OrganisationCeoAnalysisItem {
  objective: string;
  summary: string;
  mission_type: string;
  complexity: "low" | "moderate" | "high";
  estimated_agents: number;
  estimated_tasks: number;
  max_parallel_tasks: number;
  estimated_runtime_minutes: number;
  budget_usd: number;
  clarification_required: boolean;
  clarification_questions: string[];
  missing_information: string[];
  risk_flags: string[];
  approval_checkpoints: string[];
  department_rationales: OrganisationCeoDepartmentRationaleItem[];
  parallel_groups: string[][];
  capability_gaps: string[];
  model_assistance?: OrganisationCeoModelAssistanceItem;
}

export interface OrganisationRouteAssignmentItem {
  assignment_id: string;
  department_id: OrganisationDepartmentId;
  chief_agent_id: string;
  execution_agent_id: string | null;
  objective: string;
  status: "planned" | "blocked";
  execution_ready: boolean;
  blockers: string[];
  depends_on: string[];
  priority: number;
  deadline_at: string | null;
  acceptance_criteria: string[];
  approval_checkpoints: string[];
  parallel_group?: number;
  rationale?: string;
}

export interface OrganisationRoutePlanItem {
  plan_id: string;
  owner_id: string;
  project_id: string | null;
  mission_id: string | null;
  objective: string;
  mission_type: string;
  status: "planned" | "blocked";
  execution_ready: boolean;
  assignments: OrganisationRouteAssignmentItem[];
  blockers: string[];
  analysis: OrganisationCeoAnalysisItem;
  clarification_status: "required" | "answered" | "not_required";
  clarification_questions: OrganisationClarificationQuestionItem[];
  clarification_context_ids: string[];
  approval_status: "pending" | "approved";
  approved_at: string | null;
  approved_by: string | null;
  approval_reason: string | null;
  created_at: string;
}

export interface OrganisationExecutionReadinessItem {
  agent_id: string;
  execution_agent_id: string | null;
  action: string | null;
  ready: boolean;
  blockers: string[];
}

export interface OrganisationExecutorSelectionItem extends OrganisationExecutionReadinessItem {
  kind: "chief" | "specialist";
}

export interface OrganisationPlanReadinessItem {
  ready: boolean;
  blockers: string[];
  assignments: Array<{
    assignment_id: string;
    department_id: OrganisationDepartmentId;
    readiness: OrganisationExecutionReadinessItem;
    executor: OrganisationExecutorSelectionItem | null;
  }>;
}

export interface OrganisationDispatchAssignmentItem {
  assignment_id: string;
  department_id: OrganisationDepartmentId;
  canonical_chief_agent_id: string;
  canonical_executor_agent_id?: string;
  executor_kind?: "chief" | "specialist";
  execution_agent_id: string;
  action: string;
  delegation_key: string;
}

export interface OrganisationDispatchRecoveryItem {
  recommendation: "none" | "retry" | "reassign" | "pause" | "escalate";
  reason_codes: string[];
  retryable_task_ids: string[];
  non_retryable_task_ids: string[];
  failed_task_ids: string[];
  approval_blocked_task_ids: string[];
  notes: string[];
}

export interface OrganisationRecoveryActionItem {
  action_id: string;
  action: "retry" | "reassign" | "escalate" | "pause" | "cancel";
  status: "requested" | "completed" | "rejected";
  reason: string;
  actor_id: string;
  task_ids: string[];
  error_code: string | null;
  created_at: string;
}

export interface OrganisationDispatchItem {
  dispatch_id: string;
  owner_id: string;
  plan_id: string;
  project_id: string | null;
  delegation_project_id: string;
  root_task_id: string;
  status: "queued" | "running" | "completed" | "failed" | "blocked";
  assignments: OrganisationDispatchAssignmentItem[];
  summary: Record<string, unknown>;
  recovery: OrganisationDispatchRecoveryItem;
  recovery_actions: OrganisationRecoveryActionItem[];
  created_at: string;
  updated_at: string;
}

export type OrganisationRoleClassification =
  | "VERIFIED_OPERATIONAL"
  | "PARTIALLY_OPERATIONAL"
  | "IMPLEMENTED_BUT_NOT_VERIFIED"
  | "REGISTERED_ONLY"
  | "NOT_IMPLEMENTED"
  | "BLOCKED";

export interface OrganisationRoleInventoryItem {
  agent_id: string;
  name: string;
  department_id: OrganisationDepartmentId | "office_of_the_ceo";
  role: string;
  mission: string;
  capabilities: string[];
  limitations: string[];
  model_policy: string;
  preferred_model_ids: string[];
  requires_model: boolean;
  model_ready: boolean;
  model_blockers: string[];
  tool_ids: string[];
  permission_ceiling: string[];
  max_autonomy: "L0" | "L1" | "L2" | "L3";
  memory_access: string;
  reports_to_agent_id: string | null;
  runtime_binding: OrganisationRuntimeBinding;
  execution_agent_id: string | null;
  execution_adapter: string | null;
  action: string | null;
  input_schema: string;
  output_schema: string;
  acceptance_requirements: string[];
  readiness: OrganisationExecutionReadinessItem;
  adapter_specificity: "direct" | "domain_shared" | "shared" | "missing";
  classification: OrganisationRoleClassification;
  classification_reason: string;
  lifecycle_stages?: {
    defined: boolean;
    implemented: boolean;
    tool_connected: boolean;
    tested: boolean;
    operational: boolean;
  };
  current_status: OrganisationAgentStatus;
  active_dispatch_ids: string[];
  completed_dispatches: number;
  failed_dispatches: number;
  review_status: "not_run" | "pending" | "accepted" | "rejected" | "failed";
  execution_evidence: Array<{
    dispatch_id: string;
    plan_id: string;
    assignment_id: string;
    dispatch_status: OrganisationDispatchItem["status"];
    qa_accepted: boolean;
    updated_at: string;
  }>;
  adapter_health: "healthy" | "degraded" | "offline" | "unknown";
  adapter_busy: boolean;
}

export interface OrganisationDepartmentWorkforceItem {
  department_id: OrganisationDepartmentId;
  name: string;
  mission: string;
  chief_agent_id: string;
  role_count: number;
  classifications: Record<OrganisationRoleClassification, number>;
  stage_counts?: {
    defined: number;
    implemented: number;
    tool_connected: number;
    tested: number;
    operational: number;
  };
  execution_ready_count: number;
  operational_count: number;
  active_assignment_count: number;
  completed_dispatches: number;
  failed_dispatches: number;
  review_status: "not_run" | "pending" | "accepted" | "rejected" | "failed";
  health: "healthy" | "degraded" | "offline" | "unknown";
  blockers: string[];
  roles: OrganisationRoleInventoryItem[];
}

export interface OrganisationWorkforceInventoryItem {
  generated_at: string;
  owner_id: string;
  departments: OrganisationDepartmentWorkforceItem[];
  ceo: OrganisationRoleInventoryItem | null;
  counts: {
    departments: number;
    departmental_roles: number;
    total_roles_including_ceo: number;
    by_classification: Record<OrganisationRoleClassification, number>;
    by_stage?: {
      defined: number;
      implemented: number;
      tool_connected: number;
      tested: number;
      operational: number;
    };
    verified_operational: number;
    partially_operational: number;
    blocked: number;
    execution_ready: number;
    active_assignments: number;
  };
  execution_adapter_coverage: {
    direct: number;
    domain_shared: number;
    shared: number;
    missing: number;
  };
  model_availability: Array<{
    model_policy: string;
    roles: number;
    ready: number;
    blocked: number;
  }>;
  agent_health: {
    healthy: number;
    degraded: number;
    offline: number;
    unknown: number;
  };
  dispatches: OrganisationHealthItem["dispatches"];
  blockers: string[];
}

export interface OrganisationHealthItem {
  generated_at: string;
  status: "healthy" | "degraded" | "unhealthy" | "unknown";
  chiefs: {
    total: number;
    ready: number;
    blocked: number;
    items: Array<{
      agent_id: string;
      department_id: OrganisationDepartmentId;
      ready: boolean;
      blockers: string[];
    }>;
  };
  dispatches: {
    total: number;
    queued: number;
    running: number;
    completed: number;
    failed: number;
    blocked: number;
    stale: number;
    open: number;
  };
  executors: {
    specialist_assignments: number;
    chief_assignments: number;
  };
  stale_after_minutes: number;
  blockers: string[];
}

export interface OrganisationRuntimeTickItem {
  paused: boolean;
  processed_tasks: number;
  completed_tasks: number;
  failed_tasks: number;
  waiting_for_approval: number;
  reconciled_missions: number;
  recovered_mission_starts: number;
  triggered_schedules: number;
  organisation_dispatches_scanned: number;
  organisation_dispatches_updated: number;
  organisation_dispatches_completed: number;
  organisation_dispatches_failed: number;
  duration_ms: number;
  errors: string[];
}

export type OperationalSeverity = "low" | "medium" | "high" | "critical";
export type OperationalClassification = "confirmed" | "suspected";
export type OperationalFindingStatus = "open" | "acknowledged" | "resolved";

export interface OperationalFindingItem {
  finding_id: string;
  owner_id: string;
  dedup_key: string;
  category: string;
  severity: OperationalSeverity;
  classification: OperationalClassification;
  status: OperationalFindingStatus;
  title: string;
  detail: string;
  evidence: string[];
  recommendation: string;
  confidence: number;
  first_seen_at: string;
  last_seen_at: string;
  occurrences: number;
  resolved_at: string | null;
  updated_at: string;
}

export interface OperationalAlertRuleItem {
  rule_id: string;
  enabled: boolean;
  severity: OperationalSeverity;
  thresholds: Record<string, number | string | boolean>;
  updated_at: string;
}

export interface OperationalResourceItem {
  cpu_percent: number | null;
  memory_percent: number | null;
  memory_rss_bytes: number;
  heap_used_bytes: number;
  load_average_1m: number | null;
  disk_percent: number | null;
  gpu: {
    available: boolean;
    utilisation_percent: number | null;
    memory_percent: number | null;
    source: string;
  };
  external_cost: {
    measured: boolean;
    cost_usd: number | null;
    source: string;
  };
}

export interface OperationalStorageItem {
  db_bytes: number;
  integrity: "ok" | "failed" | "unknown";
  free_bytes: number | null;
  total_bytes: number | null;
}

export interface OperationalSchedulerItem {
  expected: boolean;
  last_tick_at: string | null;
  last_error: string | null;
  enabled_schedules: number;
}

export interface OperationalIntelligenceSummaryItem {
  captured_at: string;
  status: "healthy" | "attention" | "degraded" | "critical" | "unknown";
  confirmed: number;
  suspected: number;
  open: number;
  acknowledged: number;
  by_severity: Record<OperationalSeverity, number>;
  top_findings: OperationalFindingItem[];
  resources: OperationalResourceItem;
  storage: OperationalStorageItem;
  scheduler: OperationalSchedulerItem;
  latest_evaluation_at: string | null;
}

export interface OperationalBackupItem {
  backup_id: string;
  owner_id: string;
  archive_path: string;
  status: "created" | "verified" | "failed";
  created_at: string;
  db_size_bytes: number;
  archive_size_bytes: number;
  sha256: string;
  manifest: Record<string, unknown>;
  verified_at: string | null;
  restore_tested_at: string | null;
  restore_status: "passed" | "failed" | null;
  notes: string;
}

export interface DeploymentReadinessCheckItem {
  check_id: string;
  label: string;
  status: "pass" | "warn" | "fail" | "not-verified";
  detail: string;
  evidence: string[];
  recommendation: string;
}

export interface DeploymentReadinessReportItem {
  generated_at: string;
  environment: string;
  overall: "ready" | "partial" | "not-ready";
  production_ready: false;
  production_decision: "NO-GO";
  owner_approval_required: true;
  checks: DeploymentReadinessCheckItem[];
}

export interface OperationalTraceItem {
  trace_id: string;
  owner_id: string;
  correlation_id: string;
  root_kind: string;
  root_id: string | null;
  mission_id: string | null;
  task_id: string | null;
  agent_id: string | null;
  model_id: string | null;
  status: "running" | "completed" | "failed" | "blocked" | "cancelled";
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  input_summary: string;
  output_summary: string | null;
  error_code: string | null;
  error_message: string | null;
  verification_status: string;
  metadata: Record<string, unknown>;
}

export interface OperationalTraceSpanItem {
  span_id: string;
  trace_id: string;
  parent_span_id: string | null;
  name: string;
  component: string;
  actor_type: string;
  actor_id: string | null;
  status: string;
  detail: string;
  metadata: Record<string, unknown>;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
}

export interface OperationalTraceDetailItem {
  trace: OperationalTraceItem;
  spans: OperationalTraceSpanItem[];
}

export interface RecoveryActionItem {
  action_id: string;
  owner_id: string;
  kind: string;
  target: string;
  status: "running" | "completed" | "failed" | "skipped";
  detail: string;
  evidence: Record<string, unknown>;
  idempotency_key: string;
  started_at: string;
  finished_at: string | null;
  created_at: string;
}

export interface OperationalIntelligenceResponse {
  summary: OperationalIntelligenceSummaryItem;
  findings: OperationalFindingItem[];
  resources: OperationalResourceItem;
  storage: OperationalStorageItem;
  scheduler: OperationalSchedulerItem;
  latest_backup: OperationalBackupItem | null;
  recovery_actions: RecoveryActionItem[];
  deployment_readiness: DeploymentReadinessReportItem;
}

// -------------------- Owner HQ mission types --------------------

export type MissionStatusItem =
  | "needs_clarification"
  | "compiled"
  | "running"
  | "paused"
  | "waiting_for_approval"
  | "completed"
  | "failed"
  | "cancelled";

export type MissionStepStatusItem =
  | "planned"
  | "queued"
  | "running"
  | "waiting_for_approval"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "blocked";

export interface MissionPlanApprovalItem {
  status: "pending" | "approved" | "rejected";
  required: boolean;
  approved_at: string | null;
  approved_by: string | null;
  rejected_at: string | null;
  rejected_by: string | null;
  rejection_reason: string | null;
  plan_hash: string | null;
  mission_version: number | null;
  note?: string | null;
}

export interface MissionPlanStepItem {
  key: string;
  sequence: number;
  title: string;
  description: string;
  department: string;
  agent_id: string;
  action: string;
  depends_on: string[];
  parallelizable: boolean;
  expected_output: string;
  acceptance_criteria: string[];
  required_permissions: string[];
  approval_checkpoint: boolean;
  selected_tools: string[];
  context_entry_ids: string[];
}

export interface MissionPlanItem {
  objective: string;
  project_id: string | null;
  project_name: string | null;
  mission_type: string;
  priority: number;
  deadline_at: string | null;
  budget: {
    max_cost_usd: number;
    paid_api_allowed: false;
    max_steps: number;
    max_parallel_tasks: number;
  };
  workspace_file_count: number;
  test_command: string | null;
  requirements: Array<{ id: string; description: string; kind: string; mandatory: boolean }>;
  constraints: string[];
  required_capabilities: string[];
  available_agents: string[];
  selected_tools: string[];
  dependencies: Array<{ step_key: string; depends_on: string[] }>;
  execution_steps: MissionPlanStepItem[];
  parallel_groups: string[][];
  expected_outputs: string[];
  acceptance_criteria: string[];
  required_permissions: string[];
  approval_checkpoints: string[];
  assumptions: string[];
  context_snapshot: {
    entries: Array<{
      entry_id: string;
      scope: string;
      title: string;
      content: string;
      sensitivity: string;
    }>;
    total_chars: number;
    truncated: boolean;
  };
  delegation_requests: Array<Record<string, unknown>>;
  recurrence: { detected: boolean; interval_seconds: number | null; reason: string };
}

export interface MissionStepItem extends MissionPlanStepItem {
  step_id: string;
  mission_id: string;
  status: MissionStepStatusItem;
  delegation_task_id: string | null;
  orchestration_task_id: string | null;
  result: Record<string, unknown> | null;
  error: { code: string; message: string; retryable: boolean } | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MissionItem {
  mission_id: string;
  owner_id: string;
  parent_mission_id: string | null;
  project_id: string | null;
  delegation_project_id: string | null;
  objective: string;
  instruction: string;
  mission_type: string;
  status: MissionStatusItem;
  confidence: number;
  environment: ExecutionEnvironment;
  autonomy_level: AutonomyLevel;
  plan: MissionPlanItem;
  clarification_questions: string[];
  assumptions: string[];
  required_capabilities: string[];
  required_permissions: string[];
  approval_checkpoints: string[];
  acceptance_criteria: string[];
  expected_outputs: string[];
  context_snapshot: MissionPlanItem["context_snapshot"];
  result: Record<string, unknown> | null;
  error: { code: string; message: string; retryable: boolean } | null;
  checkpoint: Record<string, unknown> | null;
  idempotency_key: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  compiled_at: string | null;
  started_at: string | null;
  finished_at: string | null;
}

export interface MissionEventItem {
  event_id: number;
  mission_id: string;
  event_type: string;
  actor_id: string;
  data: Record<string, unknown>;
  created_at: string;
}

export interface MissionCheckpointItem {
  checkpoint_id: string;
  mission_id: string;
  sequence: number;
  state: Record<string, unknown>;
  created_at: string;
}

export interface MissionProgressItem {
  total_steps: number;
  succeeded: number;
  failed: number;
  running: number;
  queued: number;
  waiting_for_approval: number;
  blocked: number;
  cancelled: number;
  percent_complete: number;
  current_step_keys: string[];
  blockers: Array<{ step_key: string; code: string; message: string }>;
}

export interface MissionDetailItem {
  mission: MissionItem;
  steps: MissionStepItem[];
  events: MissionEventItem[];
  checkpoints: MissionCheckpointItem[];
  progress: MissionProgressItem;
  delegation_tasks: Array<Record<string, unknown>>;
  final_report: Record<string, unknown> | null;
}

export interface MissionMetricsItem {
  missions: Record<MissionStatusItem, number>;
  active_missions: number;
  completed_missions: number;
  failed_missions: number;
  average_compile_ms: number | null;
  average_execution_ms: number | null;
  average_steps_per_mission: number | null;
  queue: Record<string, unknown>;
  providers: Array<Record<string, unknown>>;
  generated_at: string;
}

export interface MissionReportTestResultItem {
  name: string;
  status: string;
  exit_code: number | null;
  passed: number | null;
  failed: number | null;
  command: string | null;
  evidence_refs: string[];
}

export interface MissionReportItem {
  mission_id: string;
  objective: string;
  status: string;
  mission_type: string;
  project_id: string | null;
  generated_at: string;
  executive_summary: string;
  completed_tasks: Array<{
    key: string;
    title: string;
    agent_id: string;
    status: string;
    summary: string | null;
  }>;
  changed_files: string[];
  test_results: MissionReportTestResultItem[];
  failed_tests: string[];
  security_findings: string[];
  architecture_decisions: string[];
  blockers: string[];
  remaining_work: string[];
  next_tasks: string[];
  evidence_refs: string[];
  git_commit: string | null;
  limitations: string[];
  markdown: string;
}

/* Phase 25 Self-Knowledge */

export type SelfKnowledgeStatus =
  | "VERIFIED OPERATIONAL"
  | "PARTIALLY OPERATIONAL"
  | "IMPLEMENTED BUT NOT VERIFIED"
  | "NOT IMPLEMENTED"
  | "BLOCKED";

export interface SelfKnowledgeDocumentItem {
  document_id: string;
  document_type: "identity" | "constitution";
  version: number;
  content_hash: string;
  status: "active" | "draft" | "superseded";
  created_by: string;
  created_at: string;
  activated_by: string | null;
  activated_at: string | null;
  change_reason: string;
  creator: string;
  owner: string;
  preview: string;
}

export interface SelfKnowledgeComponentItem {
  component_id: string;
  name: string;
  category: string;
  purpose: string;
  implementation_status: string;
  verification_status: string;
  status: SelfKnowledgeStatus;
  dependencies: string[];
  interfaces: string[];
  permissions: string[];
  health: string;
  last_verified_at: string | null;
  limitations: string[];
  evidence: string[];
}

export interface SelfKnowledgeOverviewItem {
  generated_at: string;
  owner_id: string;
  system: {
    name: string;
    nature: string;
    creator: string;
    owner: string;
    environment: string;
    version: string;
    commit: string | null;
  };
  overall_status: SelfKnowledgeStatus;
  identity: SelfKnowledgeDocumentItem;
  constitution: SelfKnowledgeDocumentItem;
  components: SelfKnowledgeComponentItem[];
  models: {
    registry_count: number;
    verified_count: number;
    paid_api_fallback_enabled: false;
    providers: Array<{
      provider_id: string;
      provider_type: string;
      name: string;
      enabled: boolean;
      health_status: string;
      model_ids: string[];
      verified_capabilities: string[];
    }>;
    models: Array<{
      model_id: string;
      model_name: string;
      runtime_type: string;
      endpoint: string | null;
      enabled: boolean;
      availability: string;
      compatibility_status: string;
      context_length: number;
      task_categories: string[];
      reasoning_level: string | null;
      coding_level: string | null;
      input_modalities: string[];
      output_modalities: string[];
      verified_at: string | null;
      limitations: string[];
    }>;
  };
  capabilities: Array<{
    capability_id: string;
    name: string;
    category: string;
    status: SelfKnowledgeStatus;
    provider: string | null;
    evidence: string[];
    limitations: string[];
  }>;
  workforce: {
    departments: number;
    roles: number;
    registered_employees: number;
    active_employees: number;
    execution_bridged_chiefs: number;
    limitations: string[];
  };
  memory: {
    entries: number;
    fts_rows: number;
    versions: number;
    by_authority: Record<string, number>;
    limitations: string[];
  };
  tools: {
    total: number;
    enabled: number;
    high_risk: number;
    destructive: number;
    approval_required: number;
    limitations: string[];
  };
  security: {
    owner_initialized: boolean;
    audit_ready: boolean;
    kill_switch_paused: boolean;
    policy_engine: string;
    sandbox_provider: string;
    limitations: string[];
  };
  autonomy: {
    default_level: string;
    max_autonomous_level: string;
    owner_exclusive_actions: string[];
    external_side_effects: string;
    limitations: string[];
  };
  file_support: Array<{
    family: string;
    formats: string[];
    upload: boolean;
    extraction: boolean;
    preview: boolean;
    analysis: boolean;
    export: boolean;
    status: SelfKnowledgeStatus;
    limitation: string;
  }>;
  recent_verifications: Array<{
    snapshot_id: string;
    generated_at: string;
    overall_status: SelfKnowledgeStatus;
    snapshot_hash: string;
    trigger: string;
  }>;
  limitations: string[];
  evidence: string[];
}

export type FileIngestionStatus =
  "pending" | "processing" | "ready" | "partial" | "failed" | "deleted";

export type FileIngestionKind = "document" | "image" | "audio" | "video";

export interface IngestedFileItem {
  file_id: string;
  owner_id: string;
  original_name: string;
  safe_name: string;
  extension: string;
  format: string;
  kind: FileIngestionKind;
  declared_mime: string | null;
  detected_mime: string;
  size_bytes: number;
  sha256: string;
  status: FileIngestionStatus;
  stage: string;
  error_code: string | null;
  error_message: string | null;
  metadata: Record<string, unknown>;
  text_chars: number;
  text_truncated: boolean;
  summary: string | null;
  malware_scan_status: string;
  created_at: string;
  updated_at: string;
  processed_at: string | null;
}

export interface IngestedFileDetailItem extends IngestedFileItem {
  text_excerpt: string;
  source_count: number;
}

export interface FileEventItem {
  event_id: string;
  file_id: string;
  stage: string;
  status: FileIngestionStatus;
  code: string | null;
  message: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface FileSourceReferenceItem {
  file_id: string;
  file_name: string;
  section_label: string;
  chunk_index: number;
  score: number;
  snippet: string;
}

export interface FileCitationItem {
  citation_id: string;
  file_id: string;
  file_name: string;
  section_label: string;
  chunk_index: number;
  page: number | null;
  excerpt: string;
}

export interface FileGroundingItem {
  supported: string[];
  inferred: string[];
  not_found: string[];
}

export interface FileAnalysisItem {
  analysis_id: string;
  kind: "summary" | "question" | "compare" | "extract";
  file_ids: string[];
  prompt: string | null;
  output: string;
  model_id: string | null;
  runtime_type: string | null;
  status: "complete" | "unavailable" | "failed";
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  citations: FileCitationItem[];
  grounding: FileGroundingItem;
}

export interface FileComparisonItem {
  files: Array<{ file_id: string; file_name: string; format: string; text_chars: number }>;
  common_terms: string[];
  unique_terms: Record<string, string[]>;
  similarity: Array<{ left: string; right: string; jaccard: number }>;
  analysis: FileAnalysisItem | null;
}

export interface FileCapabilityFamilyItem {
  family: string;
  formats: string[];
  upload: boolean;
  extraction: boolean;
  preview: boolean;
  analysis: boolean;
  export: boolean;
  status: string;
  limitation: string;
}

export interface FileCapabilitiesItem {
  max_file_bytes: number;
  max_text_chars: number;
  processing_timeout_ms: number;
  formats: string[];
  document_status: string;
  image_status: string;
  ocr_status: string;
  audio_status: string;
  transcription_status: string;
  video_status: string;
  frame_extraction_status: string;
  malware_scanner: "configured" | "not_configured";
  limitations: string[];
  families: FileCapabilityFamilyItem[];
}

// -------------------- Autonomous Core --------------------

export type AutonomousTaskStatusItem =
  | "draft"
  | "researching"
  | "planning"
  | "awaiting_owner_input"
  | "awaiting_approval"
  | "queued"
  | "running"
  | "verifying"
  | "completed"
  | "completed_with_findings"
  | "failed"
  | "cancelled"
  | "recovering";

export interface AutonomousTaskEvidenceItem {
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

export interface AutonomousTaskItem {
  task_id: string;
  owner_id: string;
  objective: string;
  project_id: string | null;
  constraints: string[];
  research_urls: string[];
  research_query: string | null;
  status: AutonomousTaskStatusItem;
  phase: string;
  attempt: number;
  max_attempts: number;
  current_mission_id: string | null;
  mission_ids: string[];
  clarifications: string[];
  research: {
    performed: boolean;
    query: string | null;
    requested_urls: string[];
    searched_urls: string[];
    evidence: AutonomousTaskEvidenceItem[];
    gaps: string[];
  };
  plan: Record<string, unknown>;
  result: Record<string, unknown>;
  error: { code: string; message: string; retryable: boolean } | null;
  checkpoint: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface AutonomousTaskEventItem {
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

export interface AutonomousTaskCheckpointItem {
  checkpoint_id: string;
  task_id: string;
  owner_id: string;
  phase: string;
  state: Record<string, unknown>;
  created_at: string;
}

export interface AutonomousTaskDetailItem {
  task: AutonomousTaskItem;
  events: AutonomousTaskEventItem[];
  checkpoints: AutonomousTaskCheckpointItem[];
  mission: Record<string, unknown> | null;
}

export type IntelligenceAgentIdItem =
  | "chief_intelligence_officer"
  | "strategic_planning"
  | "business_intelligence"
  | "opportunity_research"
  | "market_research"
  | "competitive_analysis"
  | "continuous_learning";

export type IntelligenceAgentCodeItem =
  "INT-001" | "INT-002" | "INT-003" | "INT-004" | "INT-005" | "INT-006" | "INT-007";

export type IntelligenceLifecycleStateItem =
  | "registered"
  | "configured"
  | "available"
  | "assigned"
  | "running"
  | "waiting"
  | "paused"
  | "completed"
  | "failed"
  | "disabled";

export interface IntelligenceOpportunityWeightsItem {
  market_demand: number;
  revenue_potential: number;
  feasibility: number;
  competition: number;
  investment_requirements: number;
  scalability: number;
  customer_problem_severity: number;
  strategic_fit: number;
}

export interface IntelligenceAgentMetricsItem {
  agent_id: IntelligenceAgentIdItem;
  agent_code: IntelligenceAgentCodeItem;
  total_runs: number;
  completed_runs: number;
  failed_runs: number;
  blocked_runs: number;
  avg_duration_ms: number;
  avg_confidence: number;
  last_run_at: string | null;
  last_status: IntelligenceLifecycleStateItem;
}

export interface IntelligenceDepartmentAgentCardItem {
  agent_id: IntelligenceAgentIdItem;
  agent_code: IntelligenceAgentCodeItem;
  name: string;
  role: string;
  mission: string;
  reports_to_agent_id: string | null;
  lifecycle_state: IntelligenceLifecycleStateItem;
  disabled: boolean;
  capabilities: string[];
  limitations: string[];
  tool_ids: string[];
  permission_ceiling: string[];
  model_policy: string;
  memory_access: string;
  metrics: IntelligenceAgentMetricsItem;
  last_task_id: string | null;
  last_error: string | null;
  last_heartbeat_at?: string | null;
  last_execution_mode?: "deterministic_rules" | "hybrid_validated" | null;
  last_model_id?: string | null;
  last_blocker_code?: string | null;
  last_completed_at?: string | null;
  active_mission_id?: string | null;
}

export interface IntelligenceMissionSummaryItem {
  mission_id: string;
  owner_id: string;
  objective: string;
  status: string;
  overall_confidence: number;
  confidence_label: string;
  selected_agents: IntelligenceAgentIdItem[];
  conflicts_count: number;
  escalations_count: number;
  failed_tasks_count: number;
  duration_ms: number;
  created_at: string;
  completed_at: string;
}

export interface IntelligencePersistedTaskItem {
  task_id: string;
  mission_id: string;
  owner_id: string;
  agent_id: IntelligenceAgentIdItem;
  agent_code: IntelligenceAgentCodeItem;
  round: number;
  lifecycle_state: string;
  worker_id: string | null;
  attempt: number;
  max_retries: number;
  execution_mode: "deterministic_rules" | "hybrid_validated" | null;
  model_id: string | null;
  model_request_id: string | null;
  confidence: number;
  duration_ms: number;
  error_code: string | null;
  error_message: string | null;
  blocker_code: string | null;
  heartbeat_at: string | null;
  started_at: string;
  completed_at: string;
}

export interface IntelligenceExecutionLogItem {
  log_id: string;
  mission_id: string;
  task_id: string | null;
  agent_id: IntelligenceAgentIdItem | null;
  level: "info" | "warn" | "error";
  event_type: string;
  message: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface IntelligenceArtifactItem {
  artifact_id: string;
  mission_id: string;
  task_id: string;
  agent_id: IntelligenceAgentIdItem;
  agent_code: IntelligenceAgentCodeItem;
  sha256: string;
  validated: boolean;
  validation_errors: string[];
  model_id: string | null;
  model_request_id: string | null;
  created_at: string;
}

export interface IntelligenceToolInvocationItem {
  invocation_id: string;
  run_id: string | null;
  tool_name: string;
  actor_id: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  error_code: string | null;
  approval_id: string | null;
}

export interface IntelligenceKnowledgeEntryItem {
  entry_id: string;
  owner_id: string;
  mission_id: string | null;
  agent_id: IntelligenceAgentIdItem;
  category: "working" | "episodic" | "semantic" | "procedural";
  title: string;
  content: string;
  dedupe_hash: string;
  source_date: string | null;
  data_date: string | null;
  freshness_status: "current" | "aging" | "stale" | "undated";
  contradicts_entry_id: string | null;
  confidence: number;
  status: "active" | "stale" | "contradicted" | "archived";
  created_at: string;
  updated_at: string;
}

export interface IntelligenceSpecialistResultItem {
  task_id: string;
  agent_id: IntelligenceAgentIdItem;
  agent_code: IntelligenceAgentCodeItem;
  agent_name: string;
  status: "completed" | "failed" | "blocked";
  round: number;
  started_at: string;
  completed_at: string;
  duration_ms: number;
  summary: string;
  verified_claims: string[];
  assumptions: string[];
  unknowns_and_gaps: string[];
  risks: string[];
  recommendations: string[];
  evidence: Array<{
    evidence_id: string;
    title: string;
    source_url: string | null;
    source_name: string;
    source_type: string;
    source_date: string | null;
    data_date: string | null;
    credibility_score: number;
    freshness_status: string;
    excerpt: string;
  }>;
  confidence: number;
  model_assisted: boolean;
  model_id: string | null;
  structured_output: Record<string, unknown>;
  error_code?: string | null;
  error_message?: string | null;
}

export interface IntelligenceCioReportItem {
  mission_id: string;
  owner_id: string;
  department_id: "intelligence_strategy";
  cio_agent_id: "chief_intelligence_officer";
  cio_agent_code: "INT-001";
  authority_config: {
    authority: "department-plus";
    coordination: "parallel-only";
    final_reporting: "ceo";
  };
  identity_verification: {
    product_name: string;
    creator: string;
    identity_version: string;
    compliant: boolean;
    violations: string[];
  };
  objective: string;
  status: "completed" | "completed_with_warnings" | "blocked" | "failed" | "paused";
  lifecycle_state?: string;
  selected_agents: IntelligenceAgentIdItem[];
  waves: Array<{
    round: number;
    task_ids: string[];
    agent_ids: IntelligenceAgentIdItem[];
    wall_duration_ms: number;
    sum_task_duration_ms: number;
    concurrent_execution_verified: boolean;
  }>;
  specialist_results: IntelligenceSpecialistResultItem[];
  failed_or_incomplete_tasks: Array<{
    task_id: string;
    agent_id: IntelligenceAgentIdItem;
    status: string;
    error_code: string | null;
    error_message: string | null;
  }>;
  evidence_summary: {
    total_items: number;
    verified_primary_or_internal: number;
    secondary_or_owner: number;
    unverified_or_anecdotal: number;
    stale_items: number;
    missing_data_date_items: number;
    average_credibility: number;
  };
  conflicts: Array<{
    conflict_id: string;
    severity: "low" | "medium" | "high";
    topic: string;
    agents_involved: IntelligenceAgentIdItem[];
    description: string;
    resolution_note: string;
  }>;
  escalations: Array<{
    escalation_id: string;
    reason_code: string;
    title: string;
    target: "ceo" | "human_owner";
    requires_approval: true;
    requested_by_agent_id: IntelligenceAgentIdItem;
    detail: string;
  }>;
  executive_summary: string;
  verified_findings: string[];
  assumptions: string[];
  unknowns_and_gaps: string[];
  risks: string[];
  recommended_next_actions: string[];
  overall_confidence: number;
  confidence_label: "high" | "moderate" | "low" | "insufficient";
  resume_checkpoint?: {
    completed_round: number;
    next_round: number;
    completed_task_ids: string[];
    paused_at: string;
  } | null;
  duration_ms: number;
  created_at: string;
  completed_at: string;
}

export interface IntelligenceDepartmentOverviewItem {
  department: {
    department_id: string;
    name: string;
    chief_agent_id: string;
    mission: string;
    active_agent_cap: number;
    monthly_budget_usd: number;
  } | null;
  identity: {
    version: string;
    productName: string;
    productIdentity: string;
    creator: string;
    founder: string;
    authority: string;
    organisationalModel: string;
  };
  cio_authority_config: {
    authority: "department-plus";
    coordination: "parallel-only";
    final_reporting: "ceo";
  };
  opportunity_weights: IntelligenceOpportunityWeightsItem;
  agents: IntelligenceDepartmentAgentCardItem[];
  recent_missions: IntelligenceMissionSummaryItem[];
  knowledge_counts: Record<"working" | "episodic" | "semantic" | "procedural", number>;
  health: {
    status: "healthy" | "degraded" | "halted";
    kill_switch_active: boolean;
    available_agents: number;
    disabled_agents: number;
    model_worker_attached: boolean;
    model_worker_id?: string | null;
    model_worker_scope?: "local" | "external" | "none";
    research_service_attached?: boolean;
    research_search_configured?: boolean;
    research_mode?: "live_search_and_fetch" | "https_fetch_only" | "unconfigured";
    active_missions?: number;
  };
  live_runtime?: {
    active_missions: Array<{
      mission_id: string;
      objective: string;
      started_at: string;
      pause_requested: boolean;
    }>;
    latest_mission_id: string | null;
    latest_mission_status: string | null;
    latest_mission_tasks: IntelligencePersistedTaskItem[];
    latest_logs: IntelligenceExecutionLogItem[];
    latest_tool_invocations: IntelligenceToolInvocationItem[];
  };
}
