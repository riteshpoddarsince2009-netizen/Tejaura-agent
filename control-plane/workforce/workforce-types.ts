import type { PolicyActor } from '../../core/policy/index.ts';
import type {
  WorkforceDepartmentId,
  WorkforceModelPolicy,
  WorkforceRoleDefinition,
} from '../../agents/role-catalogue.ts';

export type WorkforceEmployeeStatus = 'active' | 'idle' | 'blocked' | 'retired';
export type WorkforceAssignmentStatus =
  | 'assigned'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'blocked';
export type WorkforceReviewVerdict = 'pass' | 'pass_with_findings' | 'fail';

export interface WorkforceContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type WorkforceOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface WorkforceDepartmentRecord {
  owner_id: string;
  department_id: WorkforceDepartmentId;
  name: string;
  director_role_id: string;
  mission: string;
  active_employee_cap: number;
  monthly_budget_usd: number;
  created_at: string;
  updated_at: string;
}

export interface WorkforceEmployeeRecord {
  employee_id: string;
  owner_id: string;
  role_id: string;
  department_id: WorkforceDepartmentId;
  manager_employee_id: string | null;
  display_name: string;
  status: WorkforceEmployeeStatus;
  model_policy: WorkforceModelPolicy;
  tool_allowlist: string[];
  permission_scopes: string[];
  autonomy_level: 'L0' | 'L1' | 'L2' | 'L3';
  workload_units: number;
  activated_at: string | null;
  idle_at: string | null;
  retired_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkforceAssignmentRecord {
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

export interface WorkforceReviewRecord {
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

export interface WorkforceEmployeeFilters {
  department_id?: WorkforceDepartmentId;
  status?: WorkforceEmployeeStatus;
  role_id?: string;
}

export interface WorkforceAssignmentFilters {
  employee_id?: string;
  department_id?: WorkforceDepartmentId;
  project_id?: string;
  status?: WorkforceAssignmentStatus;
  limit?: number;
}

export interface WorkforceReviewFilters {
  employee_id?: string;
  reviewer_employee_id?: string;
  assignment_id?: string;
  limit?: number;
}

export interface WorkforceStore {
  close(): void;

  upsertDepartment(record: WorkforceDepartmentRecord): WorkforceDepartmentRecord;
  getDepartment(ownerId: string, departmentId: string): WorkforceDepartmentRecord | null;
  listDepartments(ownerId: string): WorkforceDepartmentRecord[];

  upsertRole(role: WorkforceRoleDefinition, updatedAt: string): WorkforceRoleDefinition;
  listRoles(departmentId?: string): WorkforceRoleDefinition[];
  getRole(roleId: string): WorkforceRoleDefinition | null;

  createEmployee(record: WorkforceEmployeeRecord): WorkforceEmployeeRecord;
  getEmployee(ownerId: string, employeeId: string): WorkforceEmployeeRecord | null;
  findEmployeeByRole(ownerId: string, roleId: string): WorkforceEmployeeRecord | null;
  listEmployees(ownerId: string, filters?: WorkforceEmployeeFilters): WorkforceEmployeeRecord[];
  updateEmployee(
    ownerId: string,
    employeeId: string,
    patch: Partial<
      Pick<
        WorkforceEmployeeRecord,
        | 'status'
        | 'model_policy'
        | 'tool_allowlist'
        | 'permission_scopes'
        | 'autonomy_level'
        | 'workload_units'
        | 'manager_employee_id'
        | 'activated_at'
        | 'idle_at'
        | 'retired_at'
      >
    >,
    updatedAt: string,
  ): WorkforceEmployeeRecord | null;

  createAssignment(record: WorkforceAssignmentRecord): WorkforceAssignmentRecord;
  getAssignment(ownerId: string, assignmentId: string): WorkforceAssignmentRecord | null;
  listAssignments(ownerId: string, filters?: WorkforceAssignmentFilters): WorkforceAssignmentRecord[];
  updateAssignment(
    ownerId: string,
    assignmentId: string,
    patch: Partial<
      Pick<
        WorkforceAssignmentRecord,
        'status' | 'evidence_refs' | 'workload_units' | 'completed_at' | 'priority'
      >
    >,
    updatedAt: string,
  ): WorkforceAssignmentRecord | null;

  createReview(record: WorkforceReviewRecord): WorkforceReviewRecord;
  getReview(ownerId: string, reviewId: string): WorkforceReviewRecord | null;
  listReviews(ownerId: string, filters?: WorkforceReviewFilters): WorkforceReviewRecord[];
}

export interface WorkforceDepartmentView extends WorkforceDepartmentRecord {
  director: WorkforceEmployeeRecord | null;
  employees: WorkforceEmployeeRecord[];
  roles: WorkforceRoleDefinition[];
  active_count: number;
  open_assignments: number;
}

export interface WorkforceOrgView {
  departments: WorkforceDepartmentView[];
  employees: WorkforceEmployeeRecord[];
  roles: WorkforceRoleDefinition[];
  active_specialists: number;
  max_active_specialists: number;
  warm_role_ids: string[];
}
