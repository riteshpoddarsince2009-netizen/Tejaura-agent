import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type {
  WorkforceContext,
  WorkforceOutcome,
  WorkforceReviewRecord,
  WorkforceStore,
} from "./workforce-types.ts";

export interface WorkforceReviewServiceOptions {
  store: WorkforceStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

export interface CreateWorkforceReviewInput {
  employee_id: string;
  reviewer_employee_id: string;
  assignment_id?: string | null;
  period_start: string;
  period_end: string;
  on_time: boolean;
  first_pass: boolean;
  rework_count?: number;
  cost_usd?: number;
  evidence_quality?: number;
  verdict: WorkforceReviewRecord["verdict"];
  summary: string;
  security_fix?: boolean;
}

export interface EmployeePerformance {
  employee_id: string;
  reviews: number;
  on_time_rate: number;
  first_pass_rate: number;
  rework_total: number;
  cost_usd_total: number;
  evidence_quality_avg: number;
  verdicts: Record<WorkforceReviewRecord["verdict"], number>;
}

export class WorkforceReviewService {
  private readonly store: WorkforceStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: WorkforceReviewServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  listReviews(
    ctx: WorkforceContext,
    filters: Parameters<WorkforceStore["listReviews"]>[1] = {},
  ): WorkforceReviewRecord[] {
    if (ctx.actor.type !== "owner") return [];
    return this.store.listReviews(ctx.owner_id, filters);
  }

  getPerformance(
    ctx: WorkforceContext,
    employeeId: string,
  ): WorkforceOutcome<{ performance: EmployeePerformance }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "WORKFORCE_OWNER_ONLY",
        error: "Only the owner can read performance.",
      };
    }
    const employee = this.store.getEmployee(ctx.owner_id, employeeId);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    const reviews = this.store.listReviews(ctx.owner_id, { employee_id: employeeId, limit: 200 });
    return { ok: true, data: { performance: summarize(employeeId, reviews) } };
  }

  createReview(
    ctx: WorkforceContext,
    input: CreateWorkforceReviewInput,
  ): WorkforceOutcome<{ review: WorkforceReviewRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const employee = this.store.getEmployee(ctx.owner_id, input?.employee_id);
    if (!employee) {
      return { ok: false, code: "WORKFORCE_EMPLOYEE_NOT_FOUND", error: "Employee not found." };
    }
    const reviewer = this.store.getEmployee(ctx.owner_id, input.reviewer_employee_id);
    if (!reviewer) {
      return {
        ok: false,
        code: "WORKFORCE_REVIEWER_NOT_FOUND",
        error: "Reviewer employee not found.",
      };
    }
    if (reviewer.employee_id === employee.employee_id) {
      return {
        ok: false,
        code: "WORKFORCE_SELF_REVIEW_FORBIDDEN",
        error: "An employee cannot review itself.",
      };
    }
    if (input.security_fix === true) {
      const department = this.store.getDepartment(ctx.owner_id, employee.department_id);
      if (
        department &&
        reviewer.role_id === department.director_role_id &&
        reviewer.department_id === employee.department_id
      ) {
        return {
          ok: false,
          code: "WORKFORCE_SELF_DEPARTMENT_APPROVAL",
          error: "A director cannot approve a security fix from its own department.",
        };
      }
    }
    if (
      typeof input.period_start !== "string" ||
      typeof input.period_end !== "string" ||
      Number.isNaN(Date.parse(input.period_start)) ||
      Number.isNaN(Date.parse(input.period_end)) ||
      Date.parse(input.period_end) < Date.parse(input.period_start)
    ) {
      return {
        ok: false,
        code: "WORKFORCE_REVIEW_PERIOD_INVALID",
        error: "A valid review period is required.",
      };
    }
    if (
      !["pass", "pass_with_findings", "fail"].includes(input.verdict) ||
      typeof input.summary !== "string" ||
      input.summary.trim().length < 10 ||
      input.summary.length > 2_000
    ) {
      return {
        ok: false,
        code: "WORKFORCE_REVIEW_INVALID",
        error: "Verdict and a summary of 10-2000 characters are required.",
      };
    }
    const assignmentId = input.assignment_id ?? null;
    if (assignmentId) {
      const assignment = this.store.getAssignment(ctx.owner_id, assignmentId);
      if (!assignment || assignment.employee_id !== employee.employee_id) {
        return {
          ok: false,
          code: "WORKFORCE_ASSIGNMENT_NOT_FOUND",
          error: "Review assignment does not belong to this employee.",
        };
      }
    }
    const reworkCount = Number.isFinite(input.rework_count)
      ? Math.max(0, Math.min(100, Math.round(input.rework_count!)))
      : 0;
    const costUsd = Number.isFinite(input.cost_usd)
      ? Math.max(0, Math.min(1_000_000, input.cost_usd!))
      : 0;
    const evidenceQuality = Number.isFinite(input.evidence_quality)
      ? Math.max(0, Math.min(1, input.evidence_quality!))
      : 0;
    const review = this.store.createReview({
      review_id: `wrev_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      employee_id: employee.employee_id,
      reviewer_employee_id: reviewer.employee_id,
      assignment_id: assignmentId,
      period_start: input.period_start,
      period_end: input.period_end,
      on_time: input.on_time === true,
      first_pass: input.first_pass === true,
      rework_count: reworkCount,
      cost_usd: costUsd,
      evidence_quality: evidenceQuality,
      verdict: input.verdict,
      summary: input.summary.trim(),
      created_at: this.now(),
    });
    this.audit(ctx, "workforce.review.recorded", "success", review.review_id, {
      employee_id: review.employee_id,
      reviewer_employee_id: review.reviewer_employee_id,
      verdict: review.verdict,
      security_fix: input.security_fix === true,
    });
    return { ok: true, data: { review } };
  }

  private requireOwner(ctx: WorkforceContext): { ok: false; code: string; error: string } | null {
    if (ctx.actor.type === "owner") return null;
    return {
      ok: false,
      code: "WORKFORCE_OWNER_ONLY",
      error: "Only the owner can record reviews.",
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
      action: "workforce:review",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}

function summarize(employeeId: string, reviews: WorkforceReviewRecord[]): EmployeePerformance {
  const verdicts: EmployeePerformance["verdicts"] = {
    pass: 0,
    pass_with_findings: 0,
    fail: 0,
  };
  for (const review of reviews) verdicts[review.verdict] += 1;
  const count = reviews.length;
  return {
    employee_id: employeeId,
    reviews: count,
    on_time_rate: count ? reviews.filter((review) => review.on_time).length / count : 0,
    first_pass_rate: count ? reviews.filter((review) => review.first_pass).length / count : 0,
    rework_total: reviews.reduce((sum, review) => sum + review.rework_count, 0),
    cost_usd_total: reviews.reduce((sum, review) => sum + review.cost_usd, 0),
    evidence_quality_avg: count
      ? reviews.reduce((sum, review) => sum + review.evidence_quality, 0) / count
      : 0,
    verdicts,
  };
}
