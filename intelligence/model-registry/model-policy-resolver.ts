import type { LocalModelEntry } from './local-model-registry.ts';
import type {
  CapabilityLevel,
  ModelTaskCategory,
} from './model-capability-types.ts';
import type { ModelCapability } from '../runtime/runtime-types.ts';

export interface ModelPolicyRequirement {
  capabilities: ModelCapability[];
  task_categories: ModelTaskCategory[];
  min_reasoning: CapabilityLevel;
  min_coding: CapabilityLevel;
}

export const MODEL_POLICY_REQUIREMENTS: Record<string, ModelPolicyRequirement> = {
  local_ops: {
    capabilities: ['chat', 'text_generation'],
    task_categories: ['chat', 'planning', 'summarization', 'extraction'],
    min_reasoning: 'basic',
    min_coding: 'basic',
  },
  local_content: {
    capabilities: ['chat', 'text_generation'],
    task_categories: ['chat', 'summarization'],
    min_reasoning: 'basic',
    min_coding: 'basic',
  },
  local_design: {
    capabilities: ['chat', 'text_generation'],
    task_categories: ['chat', 'planning'],
    min_reasoning: 'basic',
    min_coding: 'basic',
  },
  local_analysis: {
    capabilities: ['reasoning', 'text_generation'],
    task_categories: ['reasoning', 'planning', 'summarization'],
    min_reasoning: 'standard',
    min_coding: 'basic',
  },
  local_research: {
    capabilities: ['reasoning', 'text_generation'],
    task_categories: ['research', 'summarization', 'extraction'],
    min_reasoning: 'standard',
    min_coding: 'basic',
  },
  local_reasoning: {
    capabilities: ['reasoning', 'text_generation'],
    task_categories: ['reasoning', 'planning'],
    min_reasoning: 'standard',
    min_coding: 'basic',
  },
  local_code: {
    capabilities: ['code'],
    task_categories: ['coding'],
    min_reasoning: 'basic',
    min_coding: 'standard',
  },
  local_security: {
    capabilities: ['reasoning', 'structured_output'],
    task_categories: ['classification', 'reasoning', 'extraction'],
    min_reasoning: 'advanced',
    min_coding: 'basic',
  },
};

const LEVEL_RANK: Record<CapabilityLevel, number> = {
  basic: 1,
  standard: 2,
  advanced: 3,
  expert: 4,
};

export interface ModelPolicyReadiness {
  ready: boolean;
  blockers: string[];
  resolved_model_ids: string[];
}

export interface ModelRegistryLookup {
  listModels(): LocalModelEntry[];
  getModel(modelId: string): LocalModelEntry | null;
}

function levelAtLeast(actual: CapabilityLevel, required: CapabilityLevel): boolean {
  return LEVEL_RANK[actual] >= LEVEL_RANK[required];
}

function satisfiesPolicy(model: LocalModelEntry, policy: ModelPolicyRequirement): boolean {
  if (!model.enabled || model.compatibility_status !== 'verified') return false;
  if (model.modality !== 'text') return false;
  const profile = model.capability_profile?.verified;
  if (!profile) return false;
  if (!policy.capabilities.every((capability) => profile.capabilities.includes(capability))) {
    return false;
  }
  if (
    !policy.task_categories.some((category) =>
      profile.task_categories.includes(category),
    )
  ) {
    return false;
  }
  return (
    levelAtLeast(profile.reasoning_level, policy.min_reasoning) &&
    levelAtLeast(profile.coding_level, policy.min_coding)
  );
}

export function resolveModelPolicyReadiness(
  registry: ModelRegistryLookup,
  modelIds: string[],
): ModelPolicyReadiness {
  const blockers: string[] = [];
  const resolved: string[] = [];
  const models = registry.listModels();

  for (const modelId of modelIds) {
    const direct = registry.getModel(modelId);
    if (direct) {
      if (direct.enabled && direct.compatibility_status === 'verified') {
        resolved.push(direct.model_id);
      } else {
        blockers.push(`MODEL_NOT_VERIFIED:${modelId}`);
      }
      continue;
    }
    const policy = MODEL_POLICY_REQUIREMENTS[modelId];
    if (!policy) {
      blockers.push(`MODEL_POLICY_UNKNOWN:${modelId}`);
      continue;
    }
    const candidates = models.filter((model) => satisfiesPolicy(model, policy));
    if (candidates.length > 0) {
      resolved.push(...candidates.map((model) => model.model_id));
      continue;
    }
    if (models.length === 0) {
      blockers.push(`MODEL_NOT_REGISTERED:${modelId}`);
    } else if (models.some((model) => model.enabled)) {
      blockers.push(`MODEL_CAPABILITY_MISMATCH:${modelId}`);
    } else {
      blockers.push(`MODEL_NOT_VERIFIED:${modelId}`);
    }
  }

  return {
    ready: blockers.length === 0,
    blockers,
    resolved_model_ids: [...new Set(resolved)],
  };
}
