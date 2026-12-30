export interface ModelGroupPolicy {
  group_id: string;
  description: string;
  task_category:
    | "chat"
    | "reasoning"
    | "coding"
    | "research"
    | "summarization"
    | "extraction"
    | "classification"
    | "design";
  preferred_local_model_ids: string[];
  fallback_order: Array<"local_registry" | "owner_approved_external">;
  external_requires_owner_approval: boolean;
  paid_api_allowed: boolean;
  max_attempts: number;
}

export const MODEL_GROUP_POLICIES: readonly ModelGroupPolicy[] = [
  {
    group_id: "ceo_reasoning",
    description: "CEO analysis, routing and mission decomposition.",
    task_category: "reasoning",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
  {
    group_id: "engineering_coding",
    description: "Departmental engineering and repair work.",
    task_category: "coding",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
  {
    group_id: "research_synthesis",
    description: "Research synthesis over owner-supplied sources.",
    task_category: "research",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
  {
    group_id: "security_review",
    description: "Security review and exploit-validation reasoning.",
    task_category: "reasoning",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
  {
    group_id: "design_intelligence",
    description: "Design briefs, layout reasoning and visual QA.",
    task_category: "design",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
  {
    group_id: "content_operations",
    description: "Content drafts and summarisation.",
    task_category: "summarization",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
  {
    group_id: "business_operations",
    description: "Metrics extraction, briefs and operational classification.",
    task_category: "extraction",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
  {
    group_id: "customer_support",
    description: "Support intent classification and approved reply drafting.",
    task_category: "classification",
    preferred_local_model_ids: ["qwen2.5-7b-instruct"],
    fallback_order: ["local_registry", "owner_approved_external"],
    external_requires_owner_approval: true,
    paid_api_allowed: false,
    max_attempts: 3,
  },
];

export interface ModelGroupPolicyValidation {
  valid: boolean;
  errors: string[];
}

export function validateModelGroupPolicies(
  policies: readonly ModelGroupPolicy[] = MODEL_GROUP_POLICIES,
): ModelGroupPolicyValidation {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const policy of policies) {
    if (!policy.group_id.trim()) errors.push("group_id is required");
    if (seen.has(policy.group_id)) errors.push(`duplicate group_id: ${policy.group_id}`);
    seen.add(policy.group_id);
    if (policy.preferred_local_model_ids.length === 0) {
      errors.push(`${policy.group_id}: preferred_local_model_ids must not be empty`);
    }
    if (!policy.fallback_order.includes("local_registry")) {
      errors.push(`${policy.group_id}: local_registry must be in fallback_order`);
    }
    if (policy.paid_api_allowed) {
      errors.push(`${policy.group_id}: paid_api_allowed must be false`);
    }
    if (
      policy.fallback_order.includes("owner_approved_external") &&
      !policy.external_requires_owner_approval
    ) {
      errors.push(`${policy.group_id}: external fallback must require owner approval`);
    }
    if (
      !Number.isInteger(policy.max_attempts) ||
      policy.max_attempts < 1 ||
      policy.max_attempts > 5
    ) {
      errors.push(`${policy.group_id}: max_attempts must be between 1 and 5`);
    }
  }
  return { valid: errors.length === 0, errors };
}
