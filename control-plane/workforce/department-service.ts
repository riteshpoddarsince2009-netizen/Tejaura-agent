import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import { WARM_ROLE_IDS } from "../../agents/role-catalogue.ts";
import type {
  WorkforceAssignmentRecord,
  WorkforceContext,
  WorkforceOutcome,
  WorkforceStore,
} from "./workforce-types.ts";
import type { WorkforceAssignmentService } from "./assignment-service.ts";
import type { WorkforceEmployeeService } from "./employee-service.ts";

export interface WorkforceDepartmentServiceOptions {
  store: WorkforceStore;
  employees: WorkforceEmployeeService;
  assignments: WorkforceAssignmentService;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

export interface RunDepartmentCycleInput {
  objective: string;
  project_id?: string | null;
  constraints?: string[];
}

export interface DepartmentCycleReport {
  cycle_id: string;
  department_id: string;
  objective: string;
  director_employee_id: string;
  assignments: WorkforceAssignmentRecord[];
  stages: Array<{ stage: string; status: "completed" | "escalated"; detail: string }>;
  escalated: boolean;
  verified: boolean;
  report: string;
}

export class WorkforceDepartmentService {
  private readonly store: WorkforceStore;
  private readonly employees: WorkforceEmployeeService;
  private readonly assignments: WorkforceAssignmentService;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: WorkforceDepartmentServiceOptions) {
    this.store = options.store;
    this.employees = options.employees;
    this.assignments = options.assignments;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  runCycle(
    ctx: WorkforceContext,
    departmentId: string,
    input: RunDepartmentCycleInput,
  ): WorkforceOutcome<{ cycle: DepartmentCycleReport }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "WORKFORCE_OWNER_ONLY",
        error: "Only the owner can run a department cycle.",
      };
    }
    const objective = typeof input?.objective === "string" ? input.objective.trim() : "";
    if (objective.length < 8 || objective.length > 2_000) {
      return {
        ok: false,
        code: "WORKFORCE_OBJECTIVE_INVALID",
        error: "Department objective must be 8-2000 characters.",
      };
    }
    this.employees.ensureWarmStaff(ctx.owner_id);
    const department = this.store.getDepartment(ctx.owner_id, departmentId);
    if (!department) {
      return { ok: false, code: "WORKFORCE_DEPARTMENT_NOT_FOUND", error: "Department not found." };
    }
    const director = this.store.findEmployeeByRole(ctx.owner_id, department.director_role_id);
    if (!director) {
      return {
        ok: false,
        code: "WORKFORCE_DIRECTOR_NOT_FOUND",
        error: "Department director is missing.",
      };
    }
    const active = this.store
      .listEmployees(ctx.owner_id, { department_id: department.department_id, status: "active" })
      .filter((employee) => employee.employee_id !== director.employee_id);
    const specialists = active.filter(
      (employee) =>
        employee.role_id !== department.director_role_id &&
        !WARM_ROLE_IDS.includes(employee.role_id as (typeof WARM_ROLE_IDS)[number]),
    );
    const selected = specialists.slice(0, Math.max(1, Math.min(3, specialists.length)));
    const created: WorkforceAssignmentRecord[] = [];
    const stages: DepartmentCycleReport["stages"] = [];
    stages.push({
      stage: "decompose",
      status: "completed",
      detail: `Objective split into ${Math.max(1, selected.length)} bounded department assignment(s).`,
    });
    if (selected.length === 0) {
      stages.push({
        stage: "escalate",
        status: "escalated",
        detail:
          "No active specialist is available. The owner must activate one or handle the objective directly.",
      });
      const report: DepartmentCycleReport = {
        cycle_id: `wcyc_${crypto.randomUUID()}`,
        department_id: department.department_id,
        objective,
        director_employee_id: director.employee_id,
        assignments: [],
        stages,
        escalated: true,
        verified: false,
        report: "Department cycle escalated: no active specialist.",
      };
      this.audit(ctx, "workforce.department.cycle_escalated", "pending", report.cycle_id, {
        department_id: department.department_id,
        reason: "no_active_specialist",
      });
      return { ok: true, data: { cycle: report } };
    }
    for (const employee of selected) {
      const assigned = this.assignments.assign(ctx, {
        employee_id: employee.employee_id,
        title: `${department.name}: ${objective.slice(0, 120)}`,
        description: objective,
        project_id: input.project_id ?? null,
        priority: 50,
        workload_units: 1,
      });
      if (!assigned.ok) {
        return { ok: false, code: assigned.code, error: assigned.error };
      }
      created.push(assigned.data.assignment);
    }
    stages.push({
      stage: "assign",
      status: "completed",
      detail: `Assigned ${created.length} task(s) to active specialists.`,
    });
    stages.push({
      stage: "coordinate",
      status: "completed",
      detail: `Director ${director.display_name} owns dependency and escalation review.`,
    });
    stages.push({
      stage: "review",
      status: "completed",
      detail: "Independent review is required before any report is accepted.",
    });
    stages.push({
      stage: "verified_report",
      status: "completed",
      detail: "Report is provisional until evidence references are attached to each assignment.",
    });
    const report: DepartmentCycleReport = {
      cycle_id: `wcyc_${crypto.randomUUID()}`,
      department_id: department.department_id,
      objective,
      director_employee_id: director.employee_id,
      assignments: created,
      stages,
      escalated: false,
      verified: false,
      report: [
        `Department: ${department.name}`,
        `Objective: ${objective}`,
        `Assignments: ${created.length}`,
        "Status: provisional; evidence and independent review are still required.",
      ].join("\n"),
    };
    this.audit(ctx, "workforce.department.cycle_started", "success", report.cycle_id, {
      department_id: department.department_id,
      assignments: created.length,
    });
    return { ok: true, data: { cycle: report } };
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
      action: "workforce:coordinate",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
