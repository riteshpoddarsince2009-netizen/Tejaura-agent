import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type {
  WorkforceAssignmentRecord,
  WorkforceContext,
  WorkforceOutcome,
  WorkforceStore,
} from "./workforce-types.ts";

export interface WorkforceAssignmentServiceOptions {
  store: WorkforceStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

export interface AssignWorkInput {
  employee_id: string;
  title: string;
  description?: string;
  project_id?: string | null;
  task_id?: string | null;
  priority?: number;
  workload_units?: number;
  evidence_refs?: string[];
}

export class WorkforceAssignmentService {
  private readonly store: WorkforceStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: WorkforceAssignmentServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  listAssignments(
    ctx: WorkforceContext,
    filters: Parameters<WorkforceStore["listAssignments"]>[1] = {},
  ): WorkforceAssignmentRecord[] {
    if (ctx.actor.type !== "owner") return [];
    return this.store.listAssignments(ctx.owner_id, filters);
  }

  getAssignment(
    ctx: WorkforceContext,
    assignmentId: string,
  ): WorkforceOutcome<{ assignment: WorkforceAssignmentRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "WORKFORCE_OWNER_ONLY",
        error: "Only the owner can read assignments.",
      };
    }
    const assignment = this.store.getAssignment(ctx.owner_id, assignmentId);
    if (!assignment) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    return { ok: true, data: { assignment } };
  }

  assign(
    ctx: WorkforceContext,
    input: AssignWorkInput,
  ): WorkforceOutcome<{ assignment: WorkforceAssignmentRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const employee = this.store.getEmployee(ctx.owner_id, input?.employee_id);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    if (employee.status !== "active") {
      return {
        ok: false,
        code: "WORKFORCE_EMPLOYEE_NOT_ACTIVE",
        error: "Activate the employee before assigning work.",
      };
    }
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (title.length < 3 || title.length > 200) {
      return {
        ok: false,
        code: "WORKFORCE_ASSIGNMENT_TITLE_INVALID",
        error: "Assignment title must be 3-200 characters.",
      };
    }
    const description =
      typeof input.description === "string" ? input.description.trim().slice(0, 2_000) : "";
    const workload = Number.isFinite(input.workload_units)
      ? Math.max(0, Math.min(100, Math.round(input.workload_units!)))
      : 1;
    const priority = Number.isFinite(input.priority)
      ? Math.max(0, Math.min(100, Math.round(input.priority!)))
      : 50;
    const now = this.now();
    const assignment = this.store.createAssignment({
      assignment_id: `wasg_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      employee_id: employee.employee_id,
      department_id: employee.department_id,
      project_id: input.project_id ?? null,
      task_id: input.task_id ?? null,
      title,
      description,
      status: "assigned",
      priority,
      workload_units: workload,
      evidence_refs: Array.isArray(input.evidence_refs) ? input.evidence_refs.slice(0, 20) : [],
      created_at: now,
      updated_at: now,
      completed_at: null,
    });
    this.recalculateWorkload(ctx.owner_id, employee.employee_id);
    this.audit(ctx, "workforce.assignment.created", "success", assignment.assignment_id, {
      employee_id: employee.employee_id,
      department_id: employee.department_id,
      project_id: assignment.project_id,
    });
    return { ok: true, data: { assignment } };
  }

  start(
    ctx: WorkforceContext,
    assignmentId: string,
  ): WorkforceOutcome<{ assignment: WorkforceAssignmentRecord }> {
    return this.transition(
      ctx,
      assignmentId,
      ["assigned"],
      "in_progress",
      "workforce.assignment.started",
    );
  }

  complete(
    ctx: WorkforceContext,
    assignmentId: string,
    evidenceRefs: string[],
  ): WorkforceOutcome<{ assignment: WorkforceAssignmentRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const existing = this.store.getAssignment(ctx.owner_id, assignmentId);
    if (!existing) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    if (existing.status !== "assigned" && existing.status !== "in_progress") {
      return {
        ok: false,
        code: "WORKFORCE_ASSIGNMENT_NOT_OPEN",
        error: "Only an open assignment can be completed.",
      };
    }
    const refs = Array.isArray(evidenceRefs)
      ? evidenceRefs.filter((ref) => typeof ref === "string" && ref.trim().length > 0).slice(0, 20)
      : [];
    if (refs.length === 0) {
      return {
        ok: false,
        code: "WORKFORCE_EVIDENCE_REQUIRED",
        error: "Completion requires at least one evidence reference.",
      };
    }
    const updated = this.store.updateAssignment(
      ctx.owner_id,
      assignmentId,
      { status: "completed", evidence_refs: refs, completed_at: this.now() },
      this.now(),
    );
    if (!updated) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    this.recalculateWorkload(ctx.owner_id, updated.employee_id);
    this.audit(ctx, "workforce.assignment.completed", "success", assignmentId, {
      employee_id: updated.employee_id,
      evidence_refs: refs.length,
    });
    return { ok: true, data: { assignment: updated } };
  }

  cancel(
    ctx: WorkforceContext,
    assignmentId: string,
    reason: string,
  ): WorkforceOutcome<{ assignment: WorkforceAssignmentRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const existing = this.store.getAssignment(ctx.owner_id, assignmentId);
    if (!existing) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    if (existing.status === "completed" || existing.status === "cancelled") {
      return {
        ok: false,
        code: "WORKFORCE_ASSIGNMENT_CLOSED",
        error: "A completed or cancelled assignment cannot be cancelled again.",
      };
    }
    if (typeof reason !== "string" || reason.trim().length < 3) {
      return {
        ok: false,
        code: "WORKFORCE_REASON_REQUIRED",
        error: "A cancellation reason is required.",
      };
    }
    const updated = this.store.updateAssignment(
      ctx.owner_id,
      assignmentId,
      { status: "cancelled" },
      this.now(),
    );
    if (!updated) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    this.recalculateWorkload(ctx.owner_id, updated.employee_id);
    this.audit(ctx, "workforce.assignment.cancelled", "success", assignmentId, {
      employee_id: updated.employee_id,
      reason: reason.trim().slice(0, 500),
    });
    return { ok: true, data: { assignment: updated } };
  }

  reassign(
    ctx: WorkforceContext,
    assignmentId: string,
    employeeId: string,
  ): WorkforceOutcome<{ assignment: WorkforceAssignmentRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const existing = this.store.getAssignment(ctx.owner_id, assignmentId);
    if (!existing) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    if (existing.status === "completed" || existing.status === "cancelled") {
      return {
        ok: false,
        code: "WORKFORCE_ASSIGNMENT_CLOSED",
        error: "A closed assignment cannot be reassigned.",
      };
    }
    if (existing.employee_id === employeeId) {
      return { ok: true, data: { assignment: existing } };
    }
    const target = this.store.getEmployee(ctx.owner_id, employeeId);
    if (!target || target.status !== "active") {
      return {
        ok: false,
        code: "WORKFORCE_EMPLOYEE_NOT_ACTIVE",
        error: "Reassignment target must be an active employee.",
      };
    }
    this.store.updateAssignment(ctx.owner_id, assignmentId, { status: "cancelled" }, this.now());
    const now = this.now();
    const replacement = this.store.createAssignment({
      ...existing,
      assignment_id: `wasg_${crypto.randomUUID()}`,
      employee_id: target.employee_id,
      department_id: target.department_id,
      status: "assigned",
      created_at: now,
      updated_at: now,
      completed_at: null,
    });
    this.recalculateWorkload(ctx.owner_id, existing.employee_id);
    this.recalculateWorkload(ctx.owner_id, target.employee_id);
    this.audit(ctx, "workforce.assignment.reassigned", "success", replacement.assignment_id, {
      from_employee_id: existing.employee_id,
      to_employee_id: target.employee_id,
    });
    return { ok: true, data: { assignment: replacement } };
  }

  private transition(
    ctx: WorkforceContext,
    assignmentId: string,
    from: WorkforceAssignmentRecord["status"][],
    to: WorkforceAssignmentRecord["status"],
    eventType: string,
  ): WorkforceOutcome<{ assignment: WorkforceAssignmentRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const existing = this.store.getAssignment(ctx.owner_id, assignmentId);
    if (!existing) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    if (!from.includes(existing.status)) {
      return {
        ok: false,
        code: "WORKFORCE_ASSIGNMENT_TRANSITION_INVALID",
        error: `Cannot move assignment from ${existing.status} to ${to}.`,
      };
    }
    const updated = this.store.updateAssignment(
      ctx.owner_id,
      assignmentId,
      { status: to },
      this.now(),
    );
    if (!updated) {
      return { ok: false, code: "WORKFORCE_ASSIGNMENT_NOT_FOUND", error: "Assignment not found." };
    }
    this.recalculateWorkload(ctx.owner_id, updated.employee_id);
    this.audit(ctx, eventType, "success", assignmentId, {
      employee_id: updated.employee_id,
    });
    return { ok: true, data: { assignment: updated } };
  }

  private recalculateWorkload(ownerId: string, employeeId: string): void {
    const open = this.store
      .listAssignments(ownerId, { employee_id: employeeId, limit: 200 })
      .filter(
        (assignment) => assignment.status === "assigned" || assignment.status === "in_progress",
      );
    const workload = open.reduce((sum, assignment) => sum + assignment.workload_units, 0);
    this.store.updateEmployee(ownerId, employeeId, { workload_units: workload }, this.now());
  }

  private requireOwner(ctx: WorkforceContext): { ok: false; code: string; error: string } | null {
    if (ctx.actor.type === "owner") return null;
    return {
      ok: false,
      code: "WORKFORCE_OWNER_ONLY",
      error: "Only the owner can change assignments.",
    };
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
      action: "workforce:assign",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
