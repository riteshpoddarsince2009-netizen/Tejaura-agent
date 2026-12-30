import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { AgentPermittedAutonomyLevel } from "../contracts/types/index.ts";
import { PLANNING_AGENT_DEFINITION } from "./agent-definitions.ts";
import type { DepartmentAgentDefinition, Stage46Department } from "./agent-types.ts";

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

export type WorkforceModelPolicy =
  | "local_reasoning"
  | "local_code"
  | "local_content"
  | "local_design"
  | "local_security"
  | "local_research"
  | "local_analysis"
  | "local_ops";

export interface WorkforceDepartmentDefinition {
  department_id: WorkforceDepartmentId;
  name: string;
  director_role_id: string;
  mission: string;
  active_employee_cap: number;
  monthly_budget_usd: number;
}

export interface WorkforceRoleDefinition {
  role_id: string;
  title: string;
  department_id: WorkforceDepartmentId;
  description: string;
  capabilities: string[];
  limitations: string[];
  default_tool_ids: string[];
  permission_ceiling: string[];
  default_model_policy: WorkforceModelPolicy;
  permitted_autonomy_level: AgentPermittedAutonomyLevel;
  reports_to_role_id: string | null;
  requires_model: boolean;
}

export interface WorkforceRoleCatalogue {
  schema_version: "1.0.0";
  departments: WorkforceDepartmentDefinition[];
  roles: WorkforceRoleDefinition[];
}

export const WARM_ROLE_IDS = [
  "ceo_strategy",
  "chief_operating_officer",
  "security_director",
  "engineering_director",
  "business_director",
  "operations_director",
  "design_director",
  "quality_director",
  "research_director",
  "marketing_director",
] as const;

const DEPARTMENT_MAP: Record<WorkforceDepartmentId, Stage46Department> = {
  executive: "executive",
  security: "security",
  engineering: "engineering",
  business: "analytics",
  operations: "customer_support",
  design: "design",
  quality: "quality_assurance",
  research: "research",
  marketing: "content",
};

const ROLE_DEPARTMENT_OVERRIDES: Record<string, Stage46Department> = {
  seo: "seo",
  content_social: "content",
};

const MODEL_POLICIES = new Set<WorkforceModelPolicy>([
  "local_reasoning",
  "local_code",
  "local_content",
  "local_design",
  "local_security",
  "local_research",
  "local_analysis",
  "local_ops",
]);

const DEFAULT_INPUT_SCHEMA = "agents/schemas/delegation-task.schema.json";
const DEFAULT_OUTPUT_SCHEMA = "agents/schemas/delegation-result.schema.json";
const REVIEW_OUTPUT_SCHEMA = "agents/schemas/review-result.schema.json";

let cached: WorkforceRoleCatalogue | null = null;

export function loadRoleCatalogue(
  filePath: string = join(import.meta.dirname, "role-catalogue.json"),
): WorkforceRoleCatalogue {
  if (cached) return cached;
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  const validated = validateRoleCatalogue(parsed);
  if (!validated.valid) {
    throw new Error(`Invalid workforce role catalogue: ${validated.error}`);
  }
  cached = parsed as WorkforceRoleCatalogue;
  return cached;
}

export function validateRoleCatalogue(
  value: unknown,
): { valid: true } | { valid: false; error: string } {
  if (!isRecord(value)) return { valid: false, error: "catalogue must be an object" };
  if (value.schema_version !== "1.0.0")
    return { valid: false, error: "schema_version must be 1.0.0" };
  if (!Array.isArray(value.departments) || value.departments.length !== 9) {
    return { valid: false, error: "exactly 9 departments are required" };
  }
  if (!Array.isArray(value.roles) || value.roles.length !== 61) {
    return { valid: false, error: "exactly 61 roles are required" };
  }
  const departmentIds = new Set<string>();
  for (const department of value.departments) {
    if (!isRecord(department) || typeof department.department_id !== "string") {
      return { valid: false, error: "department_id is required" };
    }
    if (departmentIds.has(department.department_id)) {
      return { valid: false, error: `duplicate department ${department.department_id}` };
    }
    departmentIds.add(department.department_id);
    if (
      typeof department.name !== "string" ||
      typeof department.director_role_id !== "string" ||
      typeof department.mission !== "string" ||
      typeof department.active_employee_cap !== "number" ||
      typeof department.monthly_budget_usd !== "number"
    ) {
      return { valid: false, error: `department ${department.department_id} is incomplete` };
    }
  }
  const roleIds = new Set<string>();
  const counts = new Map<string, number>();
  for (const role of value.roles) {
    if (!isRecord(role) || typeof role.role_id !== "string") {
      return { valid: false, error: "role_id is required" };
    }
    if (roleIds.has(role.role_id)) {
      return { valid: false, error: `duplicate role ${role.role_id}` };
    }
    roleIds.add(role.role_id);
    if (typeof role.department_id !== "string" || !departmentIds.has(role.department_id)) {
      return { valid: false, error: `role ${role.role_id} has an unknown department` };
    }
    counts.set(role.department_id, (counts.get(role.department_id) ?? 0) + 1);
    if (
      typeof role.title !== "string" ||
      typeof role.description !== "string" ||
      !Array.isArray(role.capabilities) ||
      !Array.isArray(role.limitations) ||
      !Array.isArray(role.default_tool_ids) ||
      !Array.isArray(role.permission_ceiling) ||
      typeof role.default_model_policy !== "string" ||
      typeof role.permitted_autonomy_level !== "string" ||
      (role.reports_to_role_id !== null && typeof role.reports_to_role_id !== "string")
    ) {
      return { valid: false, error: `role ${role.role_id} is incomplete` };
    }
    if (!["L0", "L1", "L2", "L3"].includes(role.permitted_autonomy_level)) {
      return { valid: false, error: `role ${role.role_id} has an invalid autonomy ceiling` };
    }
    if (!MODEL_POLICIES.has(role.default_model_policy as WorkforceModelPolicy)) {
      return { valid: false, error: `role ${role.role_id} has an unknown model policy` };
    }
    if (role.permission_ceiling.some((scope) => !isSafeScope(scope))) {
      return { valid: false, error: `role ${role.role_id} has an unsafe scope` };
    }
  }
  const expected: Record<string, number> = {
    executive: 5,
    security: 7,
    engineering: 8,
    business: 7,
    operations: 6,
    design: 7,
    quality: 6,
    research: 6,
    marketing: 9,
  };
  for (const [departmentId, count] of Object.entries(expected)) {
    if ((counts.get(departmentId) ?? 0) !== count) {
      return { valid: false, error: `department ${departmentId} must contain ${count} roles` };
    }
  }
  return { valid: true };
}

export function getRole(roleId: string): WorkforceRoleDefinition | null {
  return loadRoleCatalogue().roles.find((role) => role.role_id === roleId) ?? null;
}

export function getDepartment(departmentId: string): WorkforceDepartmentDefinition | null {
  return (
    loadRoleCatalogue().departments.find(
      (department) => department.department_id === departmentId,
    ) ?? null
  );
}

export function rolesForDepartment(departmentId: string): WorkforceRoleDefinition[] {
  return loadRoleCatalogue().roles.filter((role) => role.department_id === departmentId);
}

const SCOPE_ACTION_MAP: Record<string, string> = {
  "design:write": "agent:design",
  "fs:write:sandbox": "agent:write_code",
  "fs:write:output": "agent:write_file",
  "exec:run:sandbox": "agent:write_code",
  "seo:analyze": "agent:seo_analyze",
  "content:draft": "agent:draft_content",
  "research:read": "agent:research",
  "analytics:read": "agent:analyze",
  "ops:monitor": "agent:monitor",
  "security:review": "agent:security_review",
  "support:draft": "agent:support_draft",
  "delegation:create": "agent:delegate",
};

function actionsForRole(role: WorkforceRoleDefinition): string[] {
  const actions = new Set(role.permission_ceiling.filter((scope) => scope.startsWith("agent:")));
  for (const scope of role.permission_ceiling) {
    const action = SCOPE_ACTION_MAP[scope];
    if (action) actions.add(action);
  }
  return [...actions];
}

export function toDepartmentAgentDefinition(
  role: WorkforceRoleDefinition,
  id: string = role.role_id,
): DepartmentAgentDefinition {
  const department = ROLE_DEPARTMENT_OVERRIDES[role.role_id] ?? DEPARTMENT_MAP[role.department_id];
  const isWarmDirector = WARM_ROLE_IDS.includes(role.role_id as (typeof WARM_ROLE_IDS)[number]);
  const isCeo = role.role_id === "ceo_strategy";
  const departmentRoleIds = rolesForDepartment(role.department_id)
    .filter((candidate) => candidate.role_id !== role.role_id)
    .map((candidate) => candidate.role_id);
  const allRoleIds = loadRoleCatalogue()
    .roles.filter((candidate) => candidate.role_id !== role.role_id)
    .map((candidate) => candidate.role_id);
  const legacyExecutionIds = [
    "engineering",
    "design",
    "seo",
    "content_social",
    "customer_support",
    "analytics",
    "security",
    "qa_reviewer",
    "research",
    "planning",
  ];
  return {
    id,
    name: role.title,
    department,
    role: role.title,
    description: role.description,
    capabilities: [...role.capabilities],
    allowed_actions: actionsForRole(role),
    allowed_tool_ids: [...role.default_tool_ids],
    scopes: [...role.permission_ceiling],
    preferred_model_ids: [role.default_model_policy],
    permitted_autonomy_level: role.permitted_autonomy_level,
    input_schema: DEFAULT_INPUT_SCHEMA,
    output_schema:
      role.department_id === "security" || role.department_id === "quality"
        ? REVIEW_OUTPUT_SCHEMA
        : DEFAULT_OUTPUT_SCHEMA,
    timeout_ms:
      role.department_id === "engineering"
        ? 600_000
        : role.role_id === "research" || role.role_id === "analytics"
          ? 180_000
          : 60_000,
    max_retries: 1,
    max_delegation_depth: isCeo ? 2 : isWarmDirector ? 1 : 0,
    max_children: isCeo ? 8 : isWarmDirector ? 6 : 0,
    allowed_delegate_ids: isCeo
      ? [...new Set([...allRoleIds, ...legacyExecutionIds])]
      : isWarmDirector
        ? departmentRoleIds
        : [],
    risk_level:
      role.department_id === "security"
        ? "high"
        : role.department_id === "executive"
          ? "low"
          : "medium",
    requires_model: role.requires_model,
  };
}

export function toDepartmentAgentDefinitions(): DepartmentAgentDefinition[] {
  return [
    ...loadRoleCatalogue().roles.map((role) => toDepartmentAgentDefinition(role)),
    PLANNING_AGENT_DEFINITION,
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeScope(value: unknown): value is string {
  if (typeof value !== "string" || !/^[a-z][a-z0-9:_-]{2,79}$/.test(value)) return false;
  return !/^(secrets|auth|rbac|approval|owner|worker):/.test(value);
}
