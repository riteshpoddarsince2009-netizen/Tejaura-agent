import type { PolicyActor } from "../../core/policy/index.ts";

export type SelfKnowledgeStatus =
  | "VERIFIED OPERATIONAL"
  | "PARTIALLY OPERATIONAL"
  | "IMPLEMENTED BUT NOT VERIFIED"
  | "NOT IMPLEMENTED"
  | "BLOCKED";

export type SelfKnowledgeDocumentType = "identity" | "constitution";
export type SelfKnowledgeDocumentStatus = "active" | "draft" | "superseded";

export interface SelfKnowledgeContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export interface SelfKnowledgeOutcome<T> {
  ok: true;
  data: T;
}

export interface SelfKnowledgeError {
  ok: false;
  code: string;
  error: string;
  http_status: number;
}

export type SelfKnowledgeResult<T> = SelfKnowledgeOutcome<T> | SelfKnowledgeError;

export interface IdentityDocumentRecord {
  document_id: string;
  document_type: SelfKnowledgeDocumentType;
  version: number;
  content_md: string;
  content_hash: string;
  status: SelfKnowledgeDocumentStatus;
  created_by: string;
  created_at: string;
  activated_by: string | null;
  activated_at: string | null;
  change_reason: string;
}

export interface IdentityDocumentSummary {
  document_id: string;
  document_type: SelfKnowledgeDocumentType;
  version: number;
  content_hash: string;
  status: SelfKnowledgeDocumentStatus;
  created_by: string;
  created_at: string;
  activated_by: string | null;
  activated_at: string | null;
  change_reason: string;
  creator: string;
  owner: string;
  preview: string;
}

export interface SelfKnowledgeComponent {
  component_id: string;
  name: string;
  category:
    | "governance"
    | "interface"
    | "intelligence"
    | "execution"
    | "workforce"
    | "memory"
    | "security"
    | "operations";
  purpose: string;
  implementation_status: "implemented" | "partial" | "absent" | "blocked";
  verification_status: "verified" | "partially_verified" | "not_verified" | "blocked";
  status: SelfKnowledgeStatus;
  dependencies: string[];
  interfaces: string[];
  permissions: string[];
  health: "healthy" | "degraded" | "unknown";
  last_verified_at: string | null;
  limitations: string[];
  evidence: string[];
}

export interface SelfKnowledgeModel {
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
}

export interface SelfKnowledgeCapability {
  capability_id: string;
  name: string;
  category: string;
  status: SelfKnowledgeStatus;
  provider: string | null;
  evidence: string[];
  limitations: string[];
}

export interface SelfKnowledgeVerificationRecord {
  snapshot_id: string;
  generated_at: string;
  overall_status: SelfKnowledgeStatus;
  snapshot_hash: string;
  trigger: string;
}

export interface SelfKnowledgeOverview {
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
  identity: IdentityDocumentSummary;
  constitution: IdentityDocumentSummary;
  components: SelfKnowledgeComponent[];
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
    models: SelfKnowledgeModel[];
  };
  capabilities: SelfKnowledgeCapability[];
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
    policy_engine: "enforced";
    sandbox_provider: string;
    limitations: string[];
  };
  autonomy: {
    default_level: string;
    max_autonomous_level: string;
    owner_exclusive_actions: string[];
    external_side_effects: "owner_approval_required" | "blocked";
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
  recent_verifications: SelfKnowledgeVerificationRecord[];
  limitations: string[];
  evidence: string[];
}
