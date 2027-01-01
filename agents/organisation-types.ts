import type { PolicyActor } from "../core/policy/index.ts";
import type { WorkforceModelPolicy } from "./role-catalogue.ts";

export const ORGANISATION_DEPARTMENT_IDS = [
  "intelligence_strategy",
  "engineering_development",
  "design_experience",
  "product_innovation",
  "marketing_growth",
  "business_operations",
  "finance_administration",
  "security_governance",
  "customer_intelligence_support",
] as const;

export type OrganisationDepartmentId = (typeof ORGANISATION_DEPARTMENT_IDS)[number];
export type OrganisationAgentDepartmentId = OrganisationDepartmentId | "office_of_the_ceo";

export const ORGANISATION_RUNTIME_BINDINGS = [
  "mission_handler",
  "agent_loop",
  "security_division",
  "workforce_only",
  "unimplemented",
] as const;

export type OrganisationRuntimeBinding = (typeof ORGANISATION_RUNTIME_BINDINGS)[number];

export const ORGANISATION_MEMORY_ACCESS_LEVELS = [
  "none",
  "task",
  "project",
  "department",
  "company",
  "owner",
] as const;

export type OrganisationMemoryAccessLevel = (typeof ORGANISATION_MEMORY_ACCESS_LEVELS)[number];

export const ORGANISATION_AGENT_STATUSES = [
  "registered",
  "configured",
  "available",
  "running",
  "executing",
  "finished",
  "failed",
  "blocked",
  "retired",
] as const;

export type OrganisationAgentStatus = (typeof ORGANISATION_AGENT_STATUSES)[number];

export interface OrganisationDepartmentDefinition {
  department_id: OrganisationDepartmentId;
  name: string;
  chief_agent_id: string;
  mission: string;
  active_agent_cap: number;
  monthly_budget_usd: number;
}

export interface OrganisationAgentDefinition {
  agent_id: string;
  name: string;
  department_id: OrganisationAgentDepartmentId;
  role: string;
  mission: string;
  system_instructions: string;
  capabilities: string[];
  limitations: string[];
  model_policy: WorkforceModelPolicy;
  preferred_model_ids: string[];
  fallback_model_ids: string[];
  requires_model: boolean;
  tool_ids: string[];
  permission_ceiling: string[];
  max_autonomy: "L0" | "L1" | "L2" | "L3";
  memory_access: OrganisationMemoryAccessLevel;
  reports_to_agent_id: string | null;
  runtime_binding: OrganisationRuntimeBinding;
  execution_agent_id: string | null;
  status: OrganisationAgentStatus;
  is_ceo: boolean;
  input_schema: string;
  output_schema: string;
  acceptance_requirements: string[];
  source_aliases: string[];
}

export interface OrganisationCatalogue {
  schema_version: "1.0.0";
  departments: OrganisationDepartmentDefinition[];
  agents: OrganisationAgentDefinition[];
}

export interface OrganisationDepartmentRecord extends OrganisationDepartmentDefinition {
  created_at: string;
  updated_at: string;
}

export interface OrganisationAgentRecord extends OrganisationAgentDefinition {
  version: number;
  created_at: string;
  updated_at: string;
}

export interface OrganisationAliasRecord {
  alias_id: string;
  agent_id: string;
  source: string;
  created_at: string;
}

export interface OrganisationContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type OrganisationOutcome<T> =
  { ok: true; data: T } | { ok: false; code: string; error: string };

export interface OrganisationAgentFilters {
  department_id?: OrganisationAgentDepartmentId;
  status?: OrganisationAgentStatus;
  runtime_binding?: OrganisationRuntimeBinding;
  is_ceo?: boolean;
}

export interface OrganisationValidation {
  valid: boolean;
  errors: string[];
}

export interface OrganisationDepartmentView extends OrganisationDepartmentRecord {
  chief: OrganisationAgentRecord | null;
  agents: OrganisationAgentRecord[];
  agent_count: number;
  active_count: number;
  execution_ready_count: number;
}

export interface OrganisationOrgView {
  departments: OrganisationDepartmentView[];
  agents: OrganisationAgentRecord[];
  ceo: OrganisationAgentRecord | null;
  counts: {
    departments: number;
    departmental_agents: number;
    total_agents: number;
    by_status: Record<string, number>;
    by_runtime_binding: Record<string, number>;
  };
  validation: OrganisationValidation;
}

export interface OrganisationWorkspaceFile {
  path: string;
  content: string;
}

export interface OrganisationRouteInput {
  objective: string;
  project_id?: string | null;
  mission_id?: string | null;
  priority?: number;
  deadline_at?: string | null;
  requested_department_ids?: string[];
  requested_agent_ids?: string[];
  workspace_files?: OrganisationWorkspaceFile[];
  test_command?: string;
  max_departments?: number;
  require_model?: boolean;
}

export type OrganisationModelAssistanceStatus =
  "not_requested" | "not_configured" | "unavailable" | "invalid_output" | "executed";

export interface OrganisationCeoModelAssistance {
  status: OrganisationModelAssistanceStatus;
  worker_id: string | null;
  runtime_type: string | null;
  model_name: string | null;
  latency_ms: number | null;
  external_transmission: boolean;
  validated: boolean;
  generated_at: string | null;
  error_code: string | null;
}

export type OrganisationComplexity = "low" | "moderate" | "high";

export interface OrganisationCeoDepartmentRationale {
  department_id: OrganisationDepartmentId;
  rationale: string;
  capabilities: string[];
  chief_agent_id: string;
  chief_ready: boolean;
  blockers: string[];
}

export interface OrganisationContextReference {
  entry_id: string;
  title: string;
  content: string;
  authority: string;
  confidence: number;
  entry_scope: string;
  source_reference: string | null;
}

export interface OrganisationContextSnapshot {
  status: "available" | "unavailable" | "not_configured";
  memory_access: OrganisationMemoryAccessLevel;
  entries: OrganisationContextReference[];
  total_chars: number;
  truncated: boolean;
  excluded_count: number;
  error_code: string | null;
}

export interface OrganisationCeoAnalysis {
  objective: string;
  summary: string;
  mission_type: string;
  complexity: OrganisationComplexity;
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
  department_rationales: OrganisationCeoDepartmentRationale[];
  parallel_groups: string[][];
  capability_gaps: string[];
  model_assistance: OrganisationCeoModelAssistance;
}

export interface OrganisationClarificationQuestion {
  question_id: string;
  question: string;
  mandatory: boolean;
  answer: string | null;
  answered_at: string | null;
  answered_by: string | null;
}

export type OrganisationClarificationStatus = "not_required" | "required" | "answered";
export type OrganisationPlanApprovalStatus = "pending" | "approved";

export interface OrganisationRouteAssignment {
  assignment_id: string;
  department_id: OrganisationDepartmentId;
  chief_agent_id: string;
  execution_agent_id: string | null;
  requested_executor_agent_id?: string | null;
  workspace_files?: OrganisationWorkspaceFile[];
  test_command?: string;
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

export interface OrganisationRoutePlanRecord {
  plan_id: string;
  owner_id: string;
  project_id: string | null;
  mission_id: string | null;
  objective: string;
  mission_type: string;
  status: "planned" | "blocked";
  execution_ready: boolean;
  assignments: OrganisationRouteAssignment[];
  blockers: string[];
  analysis: OrganisationCeoAnalysis;
  clarification_status: OrganisationClarificationStatus;
  clarification_questions: OrganisationClarificationQuestion[];
  clarification_context_ids: string[];
  approval_status: OrganisationPlanApprovalStatus;
  approved_at: string | null;
  approved_by: string | null;
  approval_reason: string | null;
  created_at: string;
}

export interface OrganisationExecutionReadiness {
  agent_id: string;
  execution_agent_id: string | null;
  action: string | null;
  ready: boolean;
  blockers: string[];
}

export interface OrganisationDispatchAssignment {
  assignment_id: string;
  department_id: OrganisationDepartmentId;
  canonical_chief_agent_id: string;
  canonical_executor_agent_id?: string;
  executor_kind?: "chief" | "specialist";
  execution_agent_id: string;
  action: string;
  delegation_key: string;
}

export type OrganisationDispatchStatus = "queued" | "running" | "completed" | "failed" | "blocked";

export type OrganisationRecoveryRecommendation =
  "none" | "retry" | "reassign" | "pause" | "escalate";

export interface OrganisationDispatchRecovery {
  recommendation: OrganisationRecoveryRecommendation;
  reason_codes: string[];
  retryable_task_ids: string[];
  non_retryable_task_ids: string[];
  failed_task_ids: string[];
  approval_blocked_task_ids: string[];
  notes: string[];
}

export interface OrganisationRecoveryActionRecord {
  action_id: string;
  action: "retry" | "reassign" | "escalate" | "pause" | "cancel";
  status: "requested" | "completed" | "rejected";
  reason: string;
  actor_id: string;
  task_ids: string[];
  error_code: string | null;
  created_at: string;
}

export interface OrganisationDispatchRecord {
  dispatch_id: string;
  owner_id: string;
  plan_id: string;
  project_id: string | null;
  delegation_project_id: string;
  root_task_id: string;
  status: OrganisationDispatchStatus;
  assignments: OrganisationDispatchAssignment[];
  summary: Record<string, unknown>;
  recovery: OrganisationDispatchRecovery;
  recovery_actions: OrganisationRecoveryActionRecord[];
  created_at: string;
  updated_at: string;
}

export interface OrganisationChiefHealth {
  agent_id: string;
  department_id: OrganisationDepartmentId;
  ready: boolean;
  blockers: string[];
}

export interface OrganisationDispatchHealthCounts {
  total: number;
  queued: number;
  running: number;
  completed: number;
  failed: number;
  blocked: number;
  stale: number;
  open: number;
}

export interface OrganisationHealthSnapshot {
  generated_at: string;
  status: "healthy" | "degraded" | "unhealthy" | "unknown";
  chiefs: {
    total: number;
    ready: number;
    blocked: number;
    items: OrganisationChiefHealth[];
  };
  dispatches: OrganisationDispatchHealthCounts;
  executors: {
    specialist_assignments: number;
    chief_assignments: number;
  };
  stale_after_minutes: number;
  blockers: string[];
}

export const ORGANISATION_ROLE_CLASSIFICATIONS = [
  "VERIFIED_OPERATIONAL",
  "PARTIALLY_OPERATIONAL",
  "IMPLEMENTED_BUT_NOT_VERIFIED",
  "REGISTERED_ONLY",
  "NOT_IMPLEMENTED",
  "BLOCKED",
] as const;

export type OrganisationRoleClassification = (typeof ORGANISATION_ROLE_CLASSIFICATIONS)[number];

export interface OrganisationRoleExecutionEvidence {
  dispatch_id: string;
  plan_id: string;
  assignment_id: string;
  dispatch_status: OrganisationDispatchStatus;
  qa_accepted: boolean;
  updated_at: string;
}

export interface OrganisationRoleLifecycleStages {
  defined: boolean;
  implemented: boolean;
  tool_connected: boolean;
  tested: boolean;
  operational: boolean;
}

export interface OrganisationRoleInventory {
  agent_id: string;
  name: string;
  department_id: OrganisationAgentDepartmentId;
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
  memory_access: OrganisationMemoryAccessLevel;
  reports_to_agent_id: string | null;
  runtime_binding: OrganisationRuntimeBinding;
  execution_agent_id: string | null;
  execution_adapter: string | null;
  action: string | null;
  input_schema: string;
  output_schema: string;
  acceptance_requirements: string[];
  readiness: OrganisationExecutionReadiness;
  adapter_specificity: "direct" | "domain_shared" | "shared" | "missing";
  classification: OrganisationRoleClassification;
  classification_reason: string;
  lifecycle_stages: OrganisationRoleLifecycleStages;
  current_status: OrganisationAgentStatus;
  active_dispatch_ids: string[];
  completed_dispatches: number;
  failed_dispatches: number;
  review_status: "not_run" | "pending" | "accepted" | "rejected" | "failed";
  execution_evidence: OrganisationRoleExecutionEvidence[];
  adapter_health: "healthy" | "degraded" | "offline" | "unknown";
  adapter_busy: boolean;
}

export interface OrganisationDepartmentWorkforceInventory {
  department_id: OrganisationDepartmentId;
  name: string;
  mission: string;
  chief_agent_id: string;
  role_count: number;
  classifications: Record<OrganisationRoleClassification, number>;
  stage_counts: {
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
  roles: OrganisationRoleInventory[];
}

export interface OrganisationWorkforceInventory {
  generated_at: string;
  owner_id: string;
  departments: OrganisationDepartmentWorkforceInventory[];
  ceo: OrganisationRoleInventory | null;
  counts: {
    departments: number;
    departmental_roles: number;
    total_roles_including_ceo: number;
    by_classification: Record<OrganisationRoleClassification, number>;
    by_stage: {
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
  dispatches: OrganisationDispatchHealthCounts;
  blockers: string[];
}
