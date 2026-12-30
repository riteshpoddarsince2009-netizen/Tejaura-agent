import type {
  ModelCapability,
  ModelCompatibilityStatus,
  ModelModality,
} from '../../runtime/index.ts';
import type {
  CapabilityLevel,
  ModelTaskCategory,
} from '../../model-registry/model-capability-types.ts';
import type { DataClass } from '../../../core/privacy/data-class.ts';
import type { PolicyActor } from '../../../core/policy/index.ts';
import type { Approval } from '../../../contracts/types/index.ts';

export const PROVIDER_TYPES = [
  'local',
  'openai_compatible',
  'gemini',
  'groq',
  'custom',
] as const;

export type ProviderType = (typeof PROVIDER_TYPES)[number];

export type ProviderHealth = 'healthy' | 'degraded' | 'offline' | 'unknown';

export type ProviderFailureCategory =
  | 'none'
  | 'budget_exhausted'
  | 'authentication'
  | 'authorization'
  | 'rate_limited'
  | 'unavailable'
  | 'invalid_request'
  | 'unknown';

export interface ModelProviderRecord {
  provider_id: string;
  provider_type: ProviderType;
  name: string;
  base_url: string | null;
  auth_secret_name: string | null;
  enabled: boolean;
  health_status: ProviderHealth;
  declared_capabilities: ModelCapability[];
  verified_capabilities: ModelCapability[];
  model_ids: string[];
  model_metadata: Record<string, ProviderModelMetadata>;
  latency_ms: number | null;
  last_checked_at: string | null;
  last_error: string | null;
  failure_category: ProviderFailureCategory;
  consecutive_failures: number;
  last_failure_at: string | null;
  cooldown_until: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface ProviderModelMetadata {
  declared_capabilities?: ModelCapability[];
  verified_capabilities?: ModelCapability[];
  context_length?: number;
  task_categories?: ModelTaskCategory[];
  reasoning_level?: CapabilityLevel;
  coding_level?: CapabilityLevel;
  input_modalities?: ModelModality[];
  output_modalities?: ModelModality[];
  max_output_tokens?: number;
  cost_per_1k_tokens_usd?: number;
  limitations?: string[];
  verified_at?: string;
  model_version?: string;
  latency_p50_ms?: number;
  latency_p95_ms?: number;
  reliability?: number;
}

export interface ProviderModelDescriptor {
  provider_id: string;
  provider_type: ProviderType;
  model_id: string;
  model_name: string;
  capabilities: ModelCapability[];
  verified_capabilities: ModelCapability[];
  compatibility_status: ModelCompatibilityStatus;
  context_length: number;
  latency_ms: number | null;
  availability: string;
  local_model_id?: string;
  task_categories?: ModelTaskCategory[];
  reasoning_level?: CapabilityLevel;
  coding_level?: CapabilityLevel;
  input_modalities?: ModelModality[];
  output_modalities?: ModelModality[];
  max_output_tokens?: number;
  cost_per_1k_tokens_usd?: number;
  limitations?: string[];
  verified_at?: string;
  model_version?: string;
  latency_p50_ms?: number | null;
  latency_p95_ms?: number | null;
  reliability?: number | null;
}

export interface ProviderUsageRecord {
  usage_id: string;
  provider_id: string;
  model_id: string;
  request_count: number;
  success_count: number;
  failure_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  latency_ms_total: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RegisterProviderInput {
  provider_type: Exclude<ProviderType, 'local'>;
  name: string;
  base_url: string;
  auth_secret_name?: string | null;
  declared_capabilities?: ModelCapability[];
  model_ids?: string[];
  model_metadata?: Record<string, ProviderModelMetadata>;
  enabled?: boolean;
}

export interface ProviderBudgetConfig {
  daily_requests: number;
  daily_tokens: number;
  mission_requests: number;
  mission_tokens: number;
}

export interface ProviderBudgetUsage {
  daily_requests: number;
  daily_tokens: number;
  mission_requests: number;
  mission_tokens: number;
}

export interface ProviderBudgetStatus {
  allowed: boolean;
  code: string;
  reason: string;
  mission_id: string | null;
  limits: ProviderBudgetConfig;
  usage: ProviderBudgetUsage;
}

export interface ProviderRoutingRequest {
  task_id: string;
  mission_id?: string;
  required_capabilities: ModelCapability[];
  min_context_length: number;
  priority?: 'low' | 'normal' | 'high';
  task_type?: string;
  task_category?: ModelTaskCategory;
  min_reasoning_level?: CapabilityLevel;
  min_coding_level?: CapabilityLevel;
  min_reliability?: number;
  max_timeout_rate?: number;
  max_error_rate?: number;
  max_latency_ms?: number;
  max_cost_per_1k_tokens_usd?: number;
  min_output_tokens?: number;
  required_input_modalities?: ModelModality[];
  required_output_modalities?: ModelModality[];
  require_verified_profile?: boolean;
  owner_id?: string;
  preferred_model_id?: string;
  preferred_provider_id?: string;
  max_ram_mb?: number;
  max_vram_mb?: number;
  allow_queue?: boolean;
  excluded_model_ids?: string[];
  data_class?: DataClass;
}

export interface ProviderRouteDecision {
  decision: 'routed' | 'queued' | 'unavailable' | 'approval_required';
  code: string;
  reason: string;
  provider: ModelProviderRecord | null;
  model: ProviderModelDescriptor | null;
  rejected_candidates: Array<{
    provider_id: string;
    model_id: string;
    code: string;
    reason: string;
  }>;
  paid_api_fallback_used: false;
  data_class?: DataClass;
  performance_tiebreaker?: {
    model_id: string;
    task_type: string;
    score: number;
    sample_size: number;
  } | null;
  decision_trace?: import('../../router/router-types.ts').RoutingDecisionTrace;
}

export interface ProviderInferenceRequest {
  request_id?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  max_tokens?: number;
  temperature?: number;
  timeout_ms?: number;
  signal?: AbortSignal;
  stream?: boolean;
  onToken?: (token: string) => void;
}

export interface ProviderInferenceResponse {
  ok: boolean;
  provider_id: string;
  provider_type: ProviderType;
  model_id: string;
  output_text: string;
  untrusted_model_output: true;
  finish_reason: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  latency_ms: number;
  cancelled?: boolean;
  error_code?: string;
  error?: string;
  http_status?: number;
  failure_category?: ProviderFailureCategory;
  retry_after_ms?: number | null;
  cooldown_until?: string | null;
}

export interface ProviderGovernanceContext {
  actor: PolicyActor;
  declared_scopes: string[];
  environment: 'sandbox' | 'local' | 'staging' | 'production';
  approval?: Approval | null;
  system_config: unknown;
  audit_logger: import('../../../core/audit/index.ts').AuditLogger;
  correlation_id: string;
  now?: Date;
}

export interface ProviderHealthReport {
  provider_id: string;
  provider_type: ProviderType;
  healthy: boolean;
  status: ProviderHealth;
  latency_ms: number;
  model_count: number;
  error?: string;
  failure_category?: ProviderFailureCategory;
  cooldown_until?: string | null;
  checked_at: string;
}

export interface ProviderStatusSummary {
  active_provider: {
    provider_id: string;
    provider_type: ProviderType;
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
    | 'local_primary'
    | 'external_owner_approved'
    | 'external_approval_required'
    | 'cooldown'
    | 'unavailable';
  budget: ProviderBudgetStatus;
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
    provider_type: ProviderType;
    local: boolean;
    enabled: boolean;
    health_status: ProviderHealth;
    failure_category: ProviderFailureCategory;
    consecutive_failures: number;
    cooldown_until: string | null;
    last_error: string | null;
    model_ids: string[];
  }>;
  checked_at: string;
}

export interface ProviderVerificationReport {
  provider_id: string;
  model_id: string;
  verified: boolean;
  verified_capabilities: ModelCapability[];
  latency_ms: number;
  error?: string;
}
