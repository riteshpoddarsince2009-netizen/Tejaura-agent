import type { PolicyActor } from '../core/policy/index.ts';
import type { WorkforceModelPolicy } from './role-catalogue.ts';

export const ORGANISATION_DEPARTMENT_IDS = [
  'intelligence_strategy',
  'engineering_development',
  'design_experience',
  'product_innovation',
  'marketing_growth',
  'business_operations',
  'finance_administration',
  'security_governance',
  'customer_intelligence_support',
] as const;

export type OrganisationDepartmentId = (typeof ORGANISATION_DEPARTMENT_IDS)[number];
export type OrganisationAgentDepartmentId =
  | OrganisationDepartmentId
  | 'office_of_the_ceo';

export const ORGANISATION_RUNTIME_BINDINGS = [
  'mission_handler',
  'agent_loop',
  'security_division',
  'workforce_only',
  'unimplemented',
] as const;

export type OrganisationRuntimeBinding =
  (typeof ORGANISATION_RUNTIME_BINDINGS)[number];

export const ORGANISATION_MEMORY_ACCESS_LEVELS = [
  'none',
  'task',
  'project',
  'department',
  'company',
  'owner',
] as const;

export type OrganisationMemoryAccessLevel =
  (typeof ORGANISATION_MEMORY_ACCESS_LEVELS)[number];

export const ORGANISATION_AGENT_STATUSES = [
  'registered',
  'configured',
  'available',
  'running',
  'executing',
  'finished',
  'failed',
  'blocked',
  'retired',
] as const;

export type OrganisationAgentStatus =
  (typeof ORGANISATION_AGENT_STATUSES)[number];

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
  max_autonomy: 'L0' | 'L1' | 'L2' | 'L3';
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
  schema_version: '1.0.0';
  departments: OrganisationDepartmentDefinition[];
  agents: OrganisationAgentDefinition[];
}

export interface OrganisationDepartmentRecord
  extends OrganisationDepartmentDefinition {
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
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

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

export interface OrganisationRouteInput {
  objective: string;
  project_id?: string | null;
  mission_id?: string | null;
  priority?: number;
  deadline_at?: string | null;
  requested_department_ids?: string[];
  max_departments?: number;
}

export interface OrganisationRouteAssignment {
  assignment_id: string;
  department_id: OrganisationDepartmentId;
  chief_agent_id: string;
  execution_agent_id: string | null;
  objective: string;
  status: 'planned' | 'blocked';
  execution_ready: boolean;
  blockers: string[];
  depends_on: string[];
  priority: number;
  deadline_at: string | null;
  acceptance_criteria: string[];
  approval_checkpoints: string[];
}

export interface OrganisationRoutePlanRecord {
  plan_id: string;
  owner_id: string;
  project_id: string | null;
  mission_id: string | null;
  objective: string;
  mission_type: string;
  status: 'planned' | 'blocked';
  execution_ready: boolean;
  assignments: OrganisationRouteAssignment[];
  blockers: string[];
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
  executor_kind?: 'chief' | 'specialist';
  execution_agent_id: string;
  action: string;
  delegation_key: string;
}

export type OrganisationDispatchStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'blocked';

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
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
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
