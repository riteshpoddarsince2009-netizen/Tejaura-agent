import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import {
  WARM_ROLE_IDS,
  getRole,
  loadRoleCatalogue,
  type WorkforceModelPolicy,
  type WorkforceRoleDefinition,
} from "../../agents/role-catalogue.ts";
import type {
  WorkforceContext,
  WorkforceEmployeeRecord,
  WorkforceOrgView,
  WorkforceOutcome,
  WorkforceStore,
} from "./workforce-types.ts";

const AUTONOMY_RANK: Record<WorkforceEmployeeRecord["autonomy_level"], number> = {
  L0: 0,
  L1: 1,
  L2: 2,
  L3: 3,
};

const MODEL_POLICIES: ReadonlySet<string> = new Set([
  "local_reasoning",
  "local_code",
  "local_content",
  "local_design",
  "local_security",
  "local_research",
  "local_analysis",
  "local_ops",
]);

export interface WorkforceEmployeeServiceOptions {
  store: WorkforceStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  maxActiveSpecialists?: number;
}

export interface InstantiateEmployeeInput {
  role_id: string;
  display_name?: string;
  manager_employee_id?: string | null;
}

export interface UpdateEmployeePolicyInput {
  model_policy?: WorkforceModelPolicy;
  tool_allowlist?: string[];
  permission_scopes?: string[];
  autonomy_level?: WorkforceEmployeeRecord["autonomy_level"];
}

export class WorkforceEmployeeService {
  private readonly store: WorkforceStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  readonly maxActiveSpecialists: number;

  constructor(options: WorkforceEmployeeServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.maxActiveSpecialists = Math.max(1, Math.min(32, options.maxActiveSpecialists ?? 8));
  }

  listRoles(ctx: WorkforceContext, departmentId?: string): WorkforceRoleDefinition[] {
    if (ctx.actor.type !== "owner") return [];
    this.ensureCatalogue();
    return this.store.listRoles(departmentId);
  }

  listEmployees(
    ctx: WorkforceContext,
    filters: Parameters<WorkforceStore["listEmployees"]>[1] = {},
  ): WorkforceEmployeeRecord[] {
    if (ctx.actor.type !== "owner") return [];
    this.ensureWarmStaff(ctx.owner_id);
    return this.store.listEmployees(ctx.owner_id, filters);
  }

  getEmployee(
    ctx: WorkforceContext,
    employeeId: string,
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "WORKFORCE_OWNER_ONLY",
        error: "Only the owner can read employees.",
      };
    }
    this.ensureWarmStaff(ctx.owner_id);
    const employee = this.store.getEmployee(ctx.owner_id, employeeId);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    return { ok: true, data: { employee } };
  }

  getOrg(ctx: WorkforceContext): WorkforceOutcome<WorkforceOrgView> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "WORKFORCE_OWNER_ONLY",
        error: "Only the owner can read the organisation.",
      };
    }
    this.ensureWarmStaff(ctx.owner_id);
    const departments = this.store.listDepartments(ctx.owner_id);
    const employees = this.store.listEmployees(ctx.owner_id);
    const roles = this.store.listRoles();
    const activeSpecialists = employees.filter(
      (employee) =>
        employee.status === "active" &&
        !WARM_ROLE_IDS.includes(employee.role_id as (typeof WARM_ROLE_IDS)[number]),
    ).length;
    return {
      ok: true,
      data: {
        departments: departments.map((department) => {
          const departmentEmployees = employees.filter(
            (employee) => employee.department_id === department.department_id,
          );
          const openAssignments = this.store.listAssignments(ctx.owner_id, {
            department_id: department.department_id,
            limit: 200,
          });
          return {
            ...department,
            director:
              departmentEmployees.find(
                (employee) => employee.role_id === department.director_role_id,
              ) ?? null,
            employees: departmentEmployees,
            roles: roles.filter((role) => role.department_id === department.department_id),
            active_count: departmentEmployees.filter((employee) => employee.status === "active")
              .length,
            open_assignments: openAssignments.filter(
              (assignment) =>
                assignment.status === "assigned" || assignment.status === "in_progress",
            ).length,
          };
        }),
        employees,
        roles,
        active_specialists: activeSpecialists,
        max_active_specialists: this.maxActiveSpecialists,
        warm_role_ids: [...WARM_ROLE_IDS],
      },
    };
  }

  instantiateEmployee(
    ctx: WorkforceContext,
    input: InstantiateEmployeeInput,
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    this.ensureWarmStaff(ctx.owner_id);
    const role = this.store.getRole(input?.role_id) ?? getRole(input?.role_id);
    if (!role) {
      return { ok: false, code: "WORKFORCE_ROLE_NOT_FOUND", error: "Unknown workforce role." };
    }
    if (
      WARM_ROLE_IDS.includes(role.role_id as (typeof WARM_ROLE_IDS)[number]) &&
      this.store.findEmployeeByRole(ctx.owner_id, role.role_id)
    ) {
      return {
        ok: false,
        code: "WORKFORCE_ROLE_ALREADY_STAFFED",
        error:
          "This warm role already has an employee. Activate or reassign the existing employee.",
      };
    }
    const manager =
      input.manager_employee_id === undefined
        ? this.defaultManager(ctx.owner_id, role)
        : input.manager_employee_id;
    if (manager !== null) {
      const managerRecord = this.store.getEmployee(ctx.owner_id, manager);
      if (!managerRecord) {
        return { ok: false, code: "WORKFORCE_MANAGER_NOT_FOUND", error: "Manager not found." };
      }
      if (managerRecord.employee_id === role.role_id) {
        return {
          ok: false,
          code: "WORKFORCE_SELF_MANAGER",
          error: "An employee cannot manage itself.",
        };
      }
    }
    const displayName =
      typeof input.display_name === "string" && input.display_name.trim().length >= 2
        ? input.display_name.trim().slice(0, 120)
        : role.title;
    const now = this.now();
    const employee: WorkforceEmployeeRecord = {
      employee_id: `emp_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      role_id: role.role_id,
      department_id: role.department_id,
      manager_employee_id: manager,
      display_name: displayName,
      status: "idle",
      model_policy: role.default_model_policy,
      tool_allowlist: [...role.default_tool_ids],
      permission_scopes: [...role.permission_ceiling],
      autonomy_level: role.permitted_autonomy_level,
      workload_units: 0,
      activated_at: null,
      idle_at: null,
      retired_at: null,
      created_at: now,
      updated_at: now,
    };
    const created = this.store.createEmployee(employee);
    this.audit(ctx, "workforce.employee.created", "success", created.employee_id, {
      role_id: created.role_id,
      department_id: created.department_id,
    });
    return { ok: true, data: { employee: created } };
  }

  activateEmployee(
    ctx: WorkforceContext,
    employeeId: string,
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const employee = this.store.getEmployee(ctx.owner_id, employeeId);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    if (employee.status === "retired" || employee.status === "blocked") {
      return {
        ok: false,
        code: "WORKFORCE_EMPLOYEE_INACTIVE",
        error: "A blocked or retired employee cannot be activated.",
      };
    }
    if (employee.status === "active") return { ok: true, data: { employee } };
    if (!this.isWarmRole(employee.role_id)) {
      const active = this.store
        .listEmployees(ctx.owner_id, { status: "active" })
        .filter((candidate) => !this.isWarmRole(candidate.role_id)).length;
      if (active >= this.maxActiveSpecialists) {
        return {
          ok: false,
          code: "WORKFORCE_ACTIVATION_CAP",
          error: `Activation cap reached (${this.maxActiveSpecialists}). Idle a specialist first.`,
        };
      }
    }
    const updated = this.store.updateEmployee(
      ctx.owner_id,
      employeeId,
      { status: "active", activated_at: this.now(), idle_at: null },
      this.now(),
    );
    if (!updated) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    this.audit(ctx, "workforce.employee.activated", "success", employeeId, {
      role_id: updated.role_id,
      department_id: updated.department_id,
    });
    return { ok: true, data: { employee: updated } };
  }

  idleEmployee(
    ctx: WorkforceContext,
    employeeId: string,
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    return this.setStatus(ctx, employeeId, "idle");
  }

  blockEmployee(
    ctx: WorkforceContext,
    employeeId: string,
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    return this.setStatus(ctx, employeeId, "blocked");
  }

  retireEmployee(
    ctx: WorkforceContext,
    employeeId: string,
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const employee = this.store.getEmployee(ctx.owner_id, employeeId);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    if (employee.role_id === "ceo_strategy") {
      return { ok: false, code: "WORKFORCE_CEO_PROTECTED", error: "The AI CEO cannot be retired." };
    }
    return this.setStatus(ctx, employeeId, "retired");
  }

  updateEmployeePolicy(
    ctx: WorkforceContext,
    employeeId: string,
    input: UpdateEmployeePolicyInput,
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    if (ctx.actor.type !== "owner") {
      if (ctx.actor.id === employeeId) {
        return {
          ok: false,
          code: "WORKFORCE_SELF_EDIT_FORBIDDEN",
          error: "An employee cannot edit its own scope, model policy, or tool allowlist.",
        };
      }
      return {
        ok: false,
        code: "WORKFORCE_OWNER_ONLY",
        error: "Only the owner can change employee policy.",
      };
    }
    const employee = this.store.getEmployee(ctx.owner_id, employeeId);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    const role = this.store.getRole(employee.role_id) ?? getRole(employee.role_id);
    if (!role) {
      return { ok: false, code: "WORKFORCE_ROLE_NOT_FOUND", error: "Employee role is missing." };
    }
    const patch: Parameters<WorkforceStore["updateEmployee"]>[2] = {};
    if (input.permission_scopes !== undefined) {
      if (
        !Array.isArray(input.permission_scopes) ||
        input.permission_scopes.some((scope) => !role.permission_ceiling.includes(scope))
      ) {
        return {
          ok: false,
          code: "WORKFORCE_POLICY_WIDENING",
          error: "Employee scopes cannot exceed the role permission ceiling.",
        };
      }
      patch.permission_scopes = [...new Set(input.permission_scopes)];
    }
    if (input.tool_allowlist !== undefined) {
      if (
        !Array.isArray(input.tool_allowlist) ||
        input.tool_allowlist.some((tool) => !role.default_tool_ids.includes(tool))
      ) {
        return {
          ok: false,
          code: "WORKFORCE_POLICY_WIDENING",
          error: "Employee tools cannot exceed the role default tool allowlist.",
        };
      }
      patch.tool_allowlist = [...new Set(input.tool_allowlist)];
    }
    if (input.model_policy !== undefined) {
      if (!MODEL_POLICIES.has(input.model_policy)) {
        return {
          ok: false,
          code: "WORKFORCE_MODEL_POLICY_INVALID",
          error: "Unknown local model policy.",
        };
      }
      patch.model_policy = input.model_policy;
    }
    if (input.autonomy_level !== undefined) {
      if (
        !(input.autonomy_level in AUTONOMY_RANK) ||
        AUTONOMY_RANK[input.autonomy_level] > AUTONOMY_RANK[role.permitted_autonomy_level]
      ) {
        return {
          ok: false,
          code: "WORKFORCE_POLICY_WIDENING",
          error: "Employee autonomy cannot exceed the role ceiling.",
        };
      }
      patch.autonomy_level = input.autonomy_level;
    }
    if (Object.keys(patch).length === 0) {
      return { ok: false, code: "WORKFORCE_POLICY_EMPTY", error: "No policy change was supplied." };
    }
    const updated = this.store.updateEmployee(ctx.owner_id, employeeId, patch, this.now());
    if (!updated) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    this.audit(ctx, "workforce.employee.policy_changed", "success", employeeId, {
      fields: Object.keys(patch),
      role_id: updated.role_id,
    });
    return { ok: true, data: { employee: updated } };
  }

  sweepIdle(
    ctx: WorkforceContext,
    idleAfterMs: number = 30 * 60_000,
  ): WorkforceOutcome<{ idled: number }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const cutoff = this.clock().getTime() - Math.max(60_000, idleAfterMs);
    let idled = 0;
    for (const employee of this.store.listEmployees(ctx.owner_id, { status: "active" })) {
      if (this.isWarmRole(employee.role_id) || employee.workload_units > 0) continue;
      if (new Date(employee.updated_at).getTime() > cutoff) continue;
      this.store.updateEmployee(
        ctx.owner_id,
        employee.employee_id,
        { status: "idle", idle_at: this.now() },
        this.now(),
      );
      idled += 1;
    }
    if (idled > 0) {
      this.audit(ctx, "workforce.employees.idled", "success", ctx.owner_id, { idled });
    }
    return { ok: true, data: { idled } };
  }

  ensureWarmStaff(ownerId: string, ctx?: WorkforceContext): WorkforceEmployeeRecord[] {
    this.ensureCatalogue(ownerId);
    const now = this.now();
    const warm: WorkforceEmployeeRecord[] = [];
    for (const roleId of WARM_ROLE_IDS) {
      const existing = this.store.findEmployeeByRole(ownerId, roleId);
      if (existing) {
        warm.push(existing);
        continue;
      }
      const role = this.store.getRole(roleId);
      if (!role) continue;
      const managerEmployeeId =
        roleId === "ceo_strategy"
          ? null
          : (this.store.findEmployeeByRole(ownerId, "ceo_strategy")?.employee_id ?? null);
      const created = this.store.createEmployee({
        employee_id: `emp_warm_${roleId}`,
        owner_id: ownerId,
        role_id: role.role_id,
        department_id: role.department_id,
        manager_employee_id: managerEmployeeId,
        display_name: role.title,
        status: "active",
        model_policy: role.default_model_policy,
        tool_allowlist: [...role.default_tool_ids],
        permission_scopes: [...role.permission_ceiling],
        autonomy_level: role.permitted_autonomy_level,
        workload_units: 0,
        activated_at: now,
        idle_at: null,
        retired_at: null,
        created_at: now,
        updated_at: now,
      });
      warm.push(created);
      if (ctx) {
        this.audit(ctx, "workforce.employee.warm_started", "success", created.employee_id, {
          role_id: created.role_id,
          department_id: created.department_id,
        });
      }
    }
    return warm;
  }

  private ensureCatalogue(ownerId?: string): void {
    const now = this.now();
    const catalogue = loadRoleCatalogue();
    for (const role of catalogue.roles) this.store.upsertRole(role, now);
    if (!ownerId) return;
    const existingDepartments = this.store.listDepartments(ownerId);
    if (existingDepartments.length > 0) return;
    for (const department of catalogue.departments) {
      this.store.upsertDepartment({
        owner_id: ownerId,
        department_id: department.department_id,
        name: department.name,
        director_role_id: department.director_role_id,
        mission: department.mission,
        active_employee_cap: department.active_employee_cap,
        monthly_budget_usd: department.monthly_budget_usd,
        created_at: now,
        updated_at: now,
      });
    }
  }

  private defaultManager(ownerId: string, role: WorkforceRoleDefinition): string | null {
    if (role.role_id === "ceo_strategy") return null;
    if (role.role_id === "chief_operating_officer") {
      return this.store.findEmployeeByRole(ownerId, "ceo_strategy")?.employee_id ?? null;
    }
    const department = this.store.getDepartment(ownerId, role.department_id);
    if (department) {
      const director = this.store.findEmployeeByRole(ownerId, department.director_role_id);
      if (director) return director.employee_id;
    }
    return this.store.findEmployeeByRole(ownerId, "ceo_strategy")?.employee_id ?? null;
  }

  private setStatus(
    ctx: WorkforceContext,
    employeeId: string,
    status: WorkforceEmployeeRecord["status"],
  ): WorkforceOutcome<{ employee: WorkforceEmployeeRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const employee = this.store.getEmployee(ctx.owner_id, employeeId);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    const patch: Parameters<WorkforceStore["updateEmployee"]>[2] = { status };
    if (status === "idle") patch.idle_at = this.now();
    if (status === "retired") patch.retired_at = this.now();
    const updated = this.store.updateEmployee(ctx.owner_id, employeeId, patch, this.now());
    if (!updated) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    this.audit(ctx, `workforce.employee.${status}`, "success", employeeId, {
      role_id: updated.role_id,
    });
    return { ok: true, data: { employee: updated } };
  }

  private requireOwner(ctx: WorkforceContext): { ok: false; code: string; error: string } | null {
    if (ctx.actor.type === "owner") return null;
    return {
      ok: false,
      code: "WORKFORCE_OWNER_ONLY",
      error: "Only the owner can change the workforce.",
    };
  }

  private isWarmRole(roleId: string): boolean {
    return WARM_ROLE_IDS.includes(roleId as (typeof WARM_ROLE_IDS)[number]);
  }

  private now(): string {
    return this.clock().toISOString();
  }

  private audit(
    ctx: WorkforceContext,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending" | "cancelled",
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "workforce",
      resource_id: resourceId,
      action: "workforce:manage",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
