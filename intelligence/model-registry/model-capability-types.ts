import type { ModelCapability, ModelModality } from "../runtime/runtime-types.ts";

export const MODEL_TASK_CATEGORIES = [
  "chat",
  "classification",
  "coding",
  "reasoning",
  "research",
  "planning",
  "summarization",
  "extraction",
  "embedding",
  "vision",
] as const;

export type ModelTaskCategory = (typeof MODEL_TASK_CATEGORIES)[number];

export const CAPABILITY_LEVELS = ["basic", "standard", "advanced", "expert"] as const;

export type CapabilityLevel = (typeof CAPABILITY_LEVELS)[number];

export const MODEL_VERIFICATION_METHODS = [
  "owner_registry",
  "runtime_probe",
  "benchmark",
  "adapter_capability_probe",
] as const;

export type ModelVerificationMethod = (typeof MODEL_VERIFICATION_METHODS)[number];

export interface ModelCapabilityDeclaration {
  capabilities: ModelCapability[];
  task_categories: ModelTaskCategory[];
  reasoning_level: CapabilityLevel;
  coding_level: CapabilityLevel;
  input_modalities: ModelModality[];
  output_modalities: ModelModality[];
  context_length: number;
  max_output_tokens: number;
  cost_per_1k_tokens_usd: number;
  limitations: string[];
  model_version: string;
}

export interface ModelLatencyObservation {
  p50_ms: number | null;
  p95_ms: number | null;
  sample_size: number;
}

export interface ModelReliabilityObservation {
  success_rate: number | null;
  timeout_rate: number | null;
  error_rate: number | null;
  sample_size: number;
}

export interface VerifiedModelCapabilityProfile extends ModelCapabilityDeclaration {
  verified_at: string;
  verification_method: ModelVerificationMethod;
  verified_by: string;
  evidence: string[];
  latency: ModelLatencyObservation;
  reliability: ModelReliabilityObservation;
}

export interface ModelCapabilityProfile {
  declared: ModelCapabilityDeclaration;
  verified: VerifiedModelCapabilityProfile | null;
}

export const CAPABILITY_LEVEL_RANK: Record<CapabilityLevel, number> = {
  basic: 1,
  standard: 2,
  advanced: 3,
  expert: 4,
};

export function meetsCapabilityLevel(
  observed: CapabilityLevel,
  required: CapabilityLevel,
): boolean {
  return CAPABILITY_LEVEL_RANK[observed] >= CAPABILITY_LEVEL_RANK[required];
}
