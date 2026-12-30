import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type { WorkforceRoleDefinition } from "../../agents/role-catalogue.ts";
import type {
  WorkforceAssignmentFilters,
  WorkforceAssignmentRecord,
  WorkforceDepartmentRecord,
  WorkforceEmployeeFilters,
  WorkforceEmployeeRecord,
  WorkforceReviewFilters,
  WorkforceReviewRecord,
  WorkforceStore,
} from "./workforce-types.ts";

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowToDepartment(row: Record<string, unknown>): WorkforceDepartmentRecord {
  return {
    owner_id: String(row.owner_id),
    department_id: row.department_id as WorkforceDepartmentRecord["department_id"],
    name: String(row.name),
    director_role_id: String(row.director_role_id),
    mission: String(row.mission),
    active_employee_cap: Number(row.active_employee_cap),
    monthly_budget_usd: Number(row.monthly_budget_usd),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function rowToRole(row: Record<string, unknown>): WorkforceRoleDefinition {
  return {
    role_id: String(row.role_id),
    title: String(row.title),
    department_id: row.department_id as WorkforceRoleDefinition["department_id"],
    description: String(row.description),
    capabilities: json<string[]>(row.capabilities_json, []),
    limitations: json<string[]>(row.limitations_json, []),
    default_tool_ids: json<string[]>(row.default_tool_ids_json, []),
    permission_ceiling: json<string[]>(row.permission_ceiling_json, []),
    default_model_policy:
      row.default_model_policy as WorkforceRoleDefinition["default_model_policy"],
    permitted_autonomy_level:
      row.permitted_autonomy_level as WorkforceRoleDefinition["permitted_autonomy_level"],
    reports_to_role_id: row.reports_to_role_id === null ? null : String(row.reports_to_role_id),
    requires_model: Number(row.requires_model) === 1,
  };
}

function rowToEmployee(row: Record<string, unknown>): WorkforceEmployeeRecord {
  return {
    employee_id: String(row.employee_id),
    owner_id: String(row.owner_id),
    role_id: String(row.role_id),
    department_id: row.department_id as WorkforceEmployeeRecord["department_id"],
    manager_employee_id: row.manager_employee_id === null ? null : String(row.manager_employee_id),
    display_name: String(row.display_name),
    status: row.status as WorkforceEmployeeRecord["status"],
    model_policy: row.model_policy as WorkforceEmployeeRecord["model_policy"],
    tool_allowlist: json<string[]>(row.tool_allowlist_json, []),
    permission_scopes: json<string[]>(row.permission_scopes_json, []),
    autonomy_level: row.autonomy_level as WorkforceEmployeeRecord["autonomy_level"],
    workload_units: Number(row.workload_units),
    activated_at: row.activated_at === null ? null : String(row.activated_at),
    idle_at: row.idle_at === null ? null : String(row.idle_at),
    retired_at: row.retired_at === null ? null : String(row.retired_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function rowToAssignment(row: Record<string, unknown>): WorkforceAssignmentRecord {
  return {
    assignment_id: String(row.assignment_id),
    owner_id: String(row.owner_id),
    employee_id: String(row.employee_id),
    department_id: row.department_id as WorkforceAssignmentRecord["department_id"],
    project_id: row.project_id === null ? null : String(row.project_id),
    task_id: row.task_id === null ? null : String(row.task_id),
    title: String(row.title),
    description: String(row.description),
    status: row.status as WorkforceAssignmentRecord["status"],
    priority: Number(row.priority),
    workload_units: Number(row.workload_units),
    evidence_refs: json<string[]>(row.evidence_refs_json, []),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    completed_at: row.completed_at === null ? null : String(row.completed_at),
  };
}

function rowToReview(row: Record<string, unknown>): WorkforceReviewRecord {
  return {
    review_id: String(row.review_id),
    owner_id: String(row.owner_id),
    employee_id: String(row.employee_id),
    reviewer_employee_id: String(row.reviewer_employee_id),
    assignment_id: row.assignment_id === null ? null : String(row.assignment_id),
    period_start: String(row.period_start),
    period_end: String(row.period_end),
    on_time: Number(row.on_time) === 1,
    first_pass: Number(row.first_pass) === 1,
    rework_count: Number(row.rework_count),
    cost_usd: Number(row.cost_usd),
    evidence_quality: Number(row.evidence_quality),
    verdict: row.verdict as WorkforceReviewRecord["verdict"],
    summary: String(row.summary),
    created_at: String(row.created_at),
  };
}

export class SqliteWorkforceStore implements WorkforceStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes("\0")) {
      throw new Error("Workforce store requires a safe database path.");
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  upsertDepartment(record: WorkforceDepartmentRecord): WorkforceDepartmentRecord {
    this.db
      .prepare(
        `INSERT INTO workforce_departments
          (owner_id, department_id, name, director_role_id, mission, active_employee_cap, monthly_budget_usd, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id, department_id) DO UPDATE SET
          name = excluded.name,
          director_role_id = excluded.director_role_id,
          mission = excluded.mission,
          active_employee_cap = excluded.active_employee_cap,
          monthly_budget_usd = excluded.monthly_budget_usd,
          updated_at = excluded.updated_at`,
      )
      .run(
        record.owner_id,
        record.department_id,
        record.name,
        record.director_role_id,
        record.mission,
        record.active_employee_cap,
        record.monthly_budget_usd,
        record.created_at,
        record.updated_at,
      );
    return this.getDepartment(record.owner_id, record.department_id)!;
  }

  getDepartment(ownerId: string, departmentId: string): WorkforceDepartmentRecord | null {
    const row = this.db
      .prepare("SELECT * FROM workforce_departments WHERE owner_id = ? AND department_id = ?")
      .get(ownerId, departmentId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToDepartment(row) : null;
  }

  listDepartments(ownerId: string): WorkforceDepartmentRecord[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM workforce_departments WHERE owner_id = ? ORDER BY department_id ASC",
        )
        .all(ownerId) as unknown as Record<string, unknown>[]
    ).map(rowToDepartment);
  }

  upsertRole(role: WorkforceRoleDefinition, updatedAt: string): WorkforceRoleDefinition {
    this.db
      .prepare(
        `INSERT INTO workforce_roles
          (role_id, department_id, title, description, capabilities_json, limitations_json,
           default_tool_ids_json, permission_ceiling_json, default_model_policy,
           permitted_autonomy_level, reports_to_role_id, requires_model, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(role_id) DO UPDATE SET
          department_id = excluded.department_id,
          title = excluded.title,
          description = excluded.description,
          capabilities_json = excluded.capabilities_json,
          limitations_json = excluded.limitations_json,
          default_tool_ids_json = excluded.default_tool_ids_json,
          permission_ceiling_json = excluded.permission_ceiling_json,
          default_model_policy = excluded.default_model_policy,
          permitted_autonomy_level = excluded.permitted_autonomy_level,
          reports_to_role_id = excluded.reports_to_role_id,
          requires_model = excluded.requires_model,
          updated_at = excluded.updated_at`,
      )
      .run(
        role.role_id,
        role.department_id,
        role.title,
        role.description,
        JSON.stringify(role.capabilities),
        JSON.stringify(role.limitations),
        JSON.stringify(role.default_tool_ids),
        JSON.stringify(role.permission_ceiling),
        role.default_model_policy,
        role.permitted_autonomy_level,
        role.reports_to_role_id,
        role.requires_model ? 1 : 0,
        updatedAt,
        updatedAt,
      );
    return this.getRole(role.role_id)!;
  }

  getRole(roleId: string): WorkforceRoleDefinition | null {
    const row = this.db
      .prepare("SELECT * FROM workforce_roles WHERE role_id = ?")
      .get(roleId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToRole(row) : null;
  }

  listRoles(departmentId?: string): WorkforceRoleDefinition[] {
    const rows = departmentId
      ? (this.db
          .prepare("SELECT * FROM workforce_roles WHERE department_id = ? ORDER BY role_id ASC")
          .all(departmentId) as unknown as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM workforce_roles ORDER BY department_id ASC, role_id ASC")
          .all() as unknown as Record<string, unknown>[]);
    return rows.map(rowToRole);
  }

  createEmployee(record: WorkforceEmployeeRecord): WorkforceEmployeeRecord {
    this.db
      .prepare(
        `INSERT INTO workforce_employees
          (employee_id, owner_id, role_id, department_id, manager_employee_id, display_name,
           status, model_policy, tool_allowlist_json, permission_scopes_json, autonomy_level,
           workload_units, activated_at, idle_at, retired_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.employee_id,
        record.owner_id,
        record.role_id,
        record.department_id,
        record.manager_employee_id,
        record.display_name,
        record.status,
        record.model_policy,
        JSON.stringify(record.tool_allowlist),
        JSON.stringify(record.permission_scopes),
        record.autonomy_level,
        record.workload_units,
        record.activated_at,
        record.idle_at,
        record.retired_at,
        record.created_at,
        record.updated_at,
      );
    return this.getEmployee(record.owner_id, record.employee_id)!;
  }

  getEmployee(ownerId: string, employeeId: string): WorkforceEmployeeRecord | null {
    const row = this.db
      .prepare("SELECT * FROM workforce_employees WHERE owner_id = ? AND employee_id = ?")
      .get(ownerId, employeeId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToEmployee(row) : null;
  }

  findEmployeeByRole(ownerId: string, roleId: string): WorkforceEmployeeRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM workforce_employees
         WHERE owner_id = ? AND role_id = ?
         ORDER BY created_at ASC LIMIT 1`,
      )
      .get(ownerId, roleId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToEmployee(row) : null;
  }

  listEmployees(
    ownerId: string,
    filters: WorkforceEmployeeFilters = {},
  ): WorkforceEmployeeRecord[] {
    const clauses = ["owner_id = ?"];
    const values: Array<string | number> = [ownerId];
    if (filters.department_id) {
      clauses.push("department_id = ?");
      values.push(filters.department_id);
    }
    if (filters.status) {
      clauses.push("status = ?");
      values.push(filters.status);
    }
    if (filters.role_id) {
      clauses.push("role_id = ?");
      values.push(filters.role_id);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM workforce_employees WHERE ${clauses.join(" AND ")}
         ORDER BY department_id ASC, created_at ASC`,
      )
      .all(...values) as unknown as Record<string, unknown>[];
    return rows.map(rowToEmployee);
  }

  updateEmployee(
    ownerId: string,
    employeeId: string,
    patch: Parameters<WorkforceStore["updateEmployee"]>[2],
    updatedAt: string,
  ): WorkforceEmployeeRecord | null {
    const existing = this.getEmployee(ownerId, employeeId);
    if (!existing) return null;
    const next = { ...existing, ...patch, updated_at: updatedAt };
    this.db
      .prepare(
        `UPDATE workforce_employees SET
          status = ?, model_policy = ?, tool_allowlist_json = ?, permission_scopes_json = ?,
          autonomy_level = ?, workload_units = ?, manager_employee_id = ?, activated_at = ?,
          idle_at = ?, retired_at = ?, updated_at = ?
         WHERE owner_id = ? AND employee_id = ?`,
      )
      .run(
        next.status,
        next.model_policy,
        JSON.stringify(next.tool_allowlist),
        JSON.stringify(next.permission_scopes),
        next.autonomy_level,
        next.workload_units,
        next.manager_employee_id,
        next.activated_at,
        next.idle_at,
        next.retired_at,
        next.updated_at,
        ownerId,
        employeeId,
      );
    return this.getEmployee(ownerId, employeeId);
  }

  createAssignment(record: WorkforceAssignmentRecord): WorkforceAssignmentRecord {
    this.db
      .prepare(
        `INSERT INTO workforce_assignments
          (assignment_id, owner_id, employee_id, department_id, project_id, task_id, title,
           description, status, priority, workload_units, evidence_refs_json, created_at,
           updated_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.assignment_id,
        record.owner_id,
        record.employee_id,
        record.department_id,
        record.project_id,
        record.task_id,
        record.title,
        record.description,
        record.status,
        record.priority,
        record.workload_units,
        JSON.stringify(record.evidence_refs),
        record.created_at,
        record.updated_at,
        record.completed_at,
      );
    return this.getAssignment(record.owner_id, record.assignment_id)!;
  }

  getAssignment(ownerId: string, assignmentId: string): WorkforceAssignmentRecord | null {
    const row = this.db
      .prepare("SELECT * FROM workforce_assignments WHERE owner_id = ? AND assignment_id = ?")
      .get(ownerId, assignmentId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToAssignment(row) : null;
  }

  listAssignments(
    ownerId: string,
    filters: WorkforceAssignmentFilters = {},
  ): WorkforceAssignmentRecord[] {
    const clauses = ["owner_id = ?"];
    const values: Array<string | number> = [ownerId];
    if (filters.employee_id) {
      clauses.push("employee_id = ?");
      values.push(filters.employee_id);
    }
    if (filters.department_id) {
      clauses.push("department_id = ?");
      values.push(filters.department_id);
    }
    if (filters.project_id) {
      clauses.push("project_id = ?");
      values.push(filters.project_id);
    }
    if (filters.status) {
      clauses.push("status = ?");
      values.push(filters.status);
    }
    const limit = Math.max(1, Math.min(200, filters.limit ?? 50));
    values.push(limit);
    return (
      this.db
        .prepare(
          `SELECT * FROM workforce_assignments WHERE ${clauses.join(" AND ")}
           ORDER BY created_at DESC LIMIT ?`,
        )
        .all(...values) as unknown as Record<string, unknown>[]
    ).map(rowToAssignment);
  }

  updateAssignment(
    ownerId: string,
    assignmentId: string,
    patch: Parameters<WorkforceStore["updateAssignment"]>[2],
    updatedAt: string,
  ): WorkforceAssignmentRecord | null {
    const existing = this.getAssignment(ownerId, assignmentId);
    if (!existing) return null;
    const next = { ...existing, ...patch, updated_at: updatedAt };
    this.db
      .prepare(
        `UPDATE workforce_assignments SET
          status = ?, priority = ?, workload_units = ?, evidence_refs_json = ?,
          completed_at = ?, updated_at = ?
         WHERE owner_id = ? AND assignment_id = ?`,
      )
      .run(
        next.status,
        next.priority,
        next.workload_units,
        JSON.stringify(next.evidence_refs),
        next.completed_at,
        next.updated_at,
        ownerId,
        assignmentId,
      );
    return this.getAssignment(ownerId, assignmentId);
  }

  createReview(record: WorkforceReviewRecord): WorkforceReviewRecord {
    this.db
      .prepare(
        `INSERT INTO workforce_reviews
          (review_id, owner_id, employee_id, reviewer_employee_id, assignment_id, period_start,
           period_end, on_time, first_pass, rework_count, cost_usd, evidence_quality, verdict,
           summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.review_id,
        record.owner_id,
        record.employee_id,
        record.reviewer_employee_id,
        record.assignment_id,
        record.period_start,
        record.period_end,
        record.on_time ? 1 : 0,
        record.first_pass ? 1 : 0,
        record.rework_count,
        record.cost_usd,
        record.evidence_quality,
        record.verdict,
        record.summary,
        record.created_at,
      );
    return this.getReview(record.owner_id, record.review_id)!;
  }

  getReview(ownerId: string, reviewId: string): WorkforceReviewRecord | null {
    const row = this.db
      .prepare("SELECT * FROM workforce_reviews WHERE owner_id = ? AND review_id = ?")
      .get(ownerId, reviewId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToReview(row) : null;
  }

  listReviews(ownerId: string, filters: WorkforceReviewFilters = {}): WorkforceReviewRecord[] {
    const clauses = ["owner_id = ?"];
    const values: Array<string | number> = [ownerId];
    if (filters.employee_id) {
      clauses.push("employee_id = ?");
      values.push(filters.employee_id);
    }
    if (filters.reviewer_employee_id) {
      clauses.push("reviewer_employee_id = ?");
      values.push(filters.reviewer_employee_id);
    }
    if (filters.assignment_id) {
      clauses.push("assignment_id = ?");
      values.push(filters.assignment_id);
    }
    const limit = Math.max(1, Math.min(200, filters.limit ?? 50));
    values.push(limit);
    return (
      this.db
        .prepare(
          `SELECT * FROM workforce_reviews WHERE ${clauses.join(" AND ")}
           ORDER BY created_at DESC LIMIT ?`,
        )
        .all(...values) as unknown as Record<string, unknown>[]
    ).map(rowToReview);
  }
}
