import type { ComputeNode } from "../hardware/index.ts";
import type { TaskPriority } from "../lifecycle/index.ts";
import type {
  CapabilityLevel,
  ModelTaskCategory,
} from "../model-registry/model-capability-types.ts";
import type { LocalModelEntry } from "../model-registry/local-model-registry.ts";
import type {
  LocalRuntimeType,
  ModelCapability,
  ModelModality,
  RuntimeInferenceResponse,
} from "../runtime/index.ts";

export interface RoutingRequest {
  task_id: string;
  required_capabilities: ModelCapability[];
  min_context_length: number;
  priority: TaskPriority;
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
  preferred_runtime_type?: LocalRuntimeType;
  max_ram_mb?: number;
  max_vram_mb?: number;
  allow_queue?: boolean;
  excluded_model_ids?: string[];
}

export interface RejectedCandidate {
  model_id: string;
  code: string;
  reason: string;
}

export interface RoutingFactor {
  name: string;
  weight: number;
  detail: string;
}

export interface RoutingCandidateTrace {
  model_id: string;
  eligible: boolean;
  score: number | null;
  code: string | null;
  reason: string | null;
  profile_source: "verified_profile" | "legacy_registry" | null;
  factors: RoutingFactor[];
}

export interface RoutingDecisionTrace {
  request: {
    task_id: string;
    task_category: string | null;
    required_capabilities: string[];
    min_context_length: number;
    priority: string;
    min_reasoning_level: string | null;
    min_coding_level: string | null;
    min_reliability: number | null;
    max_timeout_rate: number | null;
    max_error_rate: number | null;
    max_latency_ms: number | null;
    max_cost_per_1k_tokens_usd: number | null;
    min_output_tokens: number | null;
    required_input_modalities: string[];
    required_output_modalities: string[];
    require_verified_profile: boolean;
    preferred_model_id: string | null;
    preferred_runtime_type: string | null;
    max_ram_mb: number | null;
    max_vram_mb: number | null;
    excluded_model_ids: string[];
  };
  considered: RoutingCandidateTrace[];
  selected_model_id: string | null;
  selected_score: number | null;
  selected_factors: RoutingFactor[];
  fallback_candidates: string[];
}

export interface RoutingDecision {
  decision: "routed" | "queued" | "unavailable";
  code: string;
  reason: string;
  paid_api_fallback_used: false;
  selected_model: LocalModelEntry | null;
  selected_node: ComputeNode | null;
  rejected_candidates: RejectedCandidate[];
  performance_tiebreaker?: {
    model_id: string;
    task_type: string;
    score: number;
    sample_size: number;
  } | null;
  decision_trace: RoutingDecisionTrace;
}

export interface RoutedInferenceResult {
  ok: boolean;
  routing: RoutingDecision;
  response?: RuntimeInferenceResponse;
  error_code?: string;
  error?: string;
}
