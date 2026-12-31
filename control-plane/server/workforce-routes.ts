import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  WorkforceAssignmentService,
  WorkforceContext,
  WorkforceDepartmentService,
  WorkforceEmployeeService,
  WorkforceReviewService,
} from "../workforce/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface WorkforceRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  employees: WorkforceEmployeeService;
  assignments: WorkforceAssignmentService;
  reviews: WorkforceReviewService;
  departments: WorkforceDepartmentService;
}

type Outcome = { ok: true; data: unknown } | { ok: false; code: string; error: string };

function context(req: AuthedRequest): WorkforceContext {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? `corr_workforce_${req.tejauraSession!.session_id}`,
  };
}

function statusForCode(code: string): number {
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (code === "WORKFORCE_OWNER_ONLY" || code === "WORKFORCE_SELF_EDIT_FORBIDDEN") return 403;
  if (code === "WORKFORCE_ACTIVATION_CAP" || code === "WORKFORCE_EMPLOYEE_INACTIVE") return 409;
  if (code.includes("_FORBIDDEN")) return 403;
  return 400;
}

function sendOutcome(res: Response, outcome: Outcome, successStatus = 200): void {
  if (outcome.ok) {
    res.status(successStatus).json({ ok: true, data: outcome.data });
    return;
  }
  res.status(statusForCode(outcome.code)).json({
    ok: false,
    code: outcome.code,
    error: outcome.error,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, max = 200): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim().slice(0, max) : null;
}

function optionalString(value: unknown, max = 200): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return stringValue(value, max);
}

export function registerWorkforceRoutes(deps: WorkforceRouteDependencies): void {
  const { app, requireOwnerAuth, employees, assignments, reviews, departments } = deps;

  app.get(
    "/api/v1/workforce/org",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, employees.getOrg(context(req)));
    },
  );

  app.get(
    "/api/v1/workforce/roles",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const departmentId =
        typeof req.query.department_id === "string" ? req.query.department_id : undefined;
      res.json({ ok: true, data: { roles: employees.listRoles(context(req), departmentId) } });
    },
  );

  app.get(
    "/api/v1/workforce/employees",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const filters = {
        department_id:
          typeof req.query.department_id === "string"
            ? (req.query.department_id as never)
            : undefined,
        status: typeof req.query.status === "string" ? (req.query.status as never) : undefined,
        role_id: typeof req.query.role_id === "string" ? req.query.role_id : undefined,
      };
      res.json({ ok: true, data: { employees: employees.listEmployees(context(req), filters) } });
    },
  );

  app.get(
    "/api/v1/workforce/employees/:employeeId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, employees.getEmployee(context(req), routeParam(req.params.employeeId)));
    },
  );

  app.post(
    "/api/v1/workforce/employees",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.role_id !== "string") {
        res.status(400).json({
          ok: false,
          code: "WORKFORCE_ROLE_REQUIRED",
          error: "role_id is required.",
        });
        return;
      }
      sendOutcome(
        res,
        employees.instantiateEmployee(context(req), {
          role_id: req.body.role_id,
          display_name: optionalString(req.body.display_name, 120) ?? undefined,
          manager_employee_id:
            req.body.manager_employee_id === undefined
              ? undefined
              : optionalString(req.body.manager_employee_id, 160),
        }),
        201,
      );
    },
  );

  for (const action of ["activate", "idle", "block", "retire"] as const) {
    app.post(
      `/api/v1/workforce/employees/:employeeId/${action}`,
      requireOwnerAuth("governance:write"),
      (req: AuthedRequest, res: Response) => {
        const ctx = context(req);
        const employeeId = routeParam(req.params.employeeId);
        if (action === "activate") sendOutcome(res, employees.activateEmployee(ctx, employeeId));
        else if (action === "idle") sendOutcome(res, employees.idleEmployee(ctx, employeeId));
        else if (action === "block") sendOutcome(res, employees.blockEmployee(ctx, employeeId));
        else sendOutcome(res, employees.retireEmployee(ctx, employeeId));
      },
    );
  }

  app.patch(
    "/api/v1/workforce/employees/:employeeId/policy",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "WORKFORCE_POLICY_INVALID",
          error: "Policy body must be a JSON object.",
        });
        return;
      }
      sendOutcome(
        res,
        employees.updateEmployeePolicy(context(req), routeParam(req.params.employeeId), {
          model_policy:
            typeof req.body.model_policy === "string"
              ? (req.body.model_policy as never)
              : undefined,
          tool_allowlist: Array.isArray(req.body.tool_allowlist)
            ? (req.body.tool_allowlist as string[])
            : undefined,
          permission_scopes: Array.isArray(req.body.permission_scopes)
            ? (req.body.permission_scopes as string[])
            : undefined,
          autonomy_level:
            typeof req.body.autonomy_level === "string"
              ? (req.body.autonomy_level as never)
              : undefined,
        }),
      );
    },
  );

  app.post(
    "/api/v1/workforce/employees/:employeeId/sweep-idle",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const idleAfterMs =
        isPlainObject(req.body) && typeof req.body.idle_after_ms === "number"
          ? req.body.idle_after_ms
          : undefined;
      sendOutcome(res, employees.sweepIdle(context(req), idleAfterMs));
    },
  );

  app.get(
    "/api/v1/workforce/assignments",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      res.json({
        ok: true,
        data: {
          assignments: assignments.listAssignments(context(req), {
            employee_id:
              typeof req.query.employee_id === "string" ? req.query.employee_id : undefined,
            department_id:
              typeof req.query.department_id === "string"
                ? (req.query.department_id as never)
                : undefined,
            project_id: typeof req.query.project_id === "string" ? req.query.project_id : undefined,
            status: typeof req.query.status === "string" ? (req.query.status as never) : undefined,
            limit: Number.isFinite(limit) ? limit : 50,
          }),
        },
      });
    },
  );

  app.get(
    "/api/v1/workforce/assignments/:assignmentId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, assignments.getAssignment(context(req), routeParam(req.params.assignmentId)));
    },
  );

  app.post(
    "/api/v1/workforce/assignments",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (
        !isPlainObject(req.body) ||
        typeof req.body.employee_id !== "string" ||
        typeof req.body.title !== "string"
      ) {
        res.status(400).json({
          ok: false,
          code: "WORKFORCE_ASSIGNMENT_INVALID",
          error: "employee_id and title are required.",
        });
        return;
      }
      sendOutcome(
        res,
        assignments.assign(context(req), {
          employee_id: req.body.employee_id,
          title: req.body.title,
          description: optionalString(req.body.description, 2_000) ?? undefined,
          project_id: optionalString(req.body.project_id, 200),
          task_id: optionalString(req.body.task_id, 200),
          priority: typeof req.body.priority === "number" ? req.body.priority : undefined,
          workload_units:
            typeof req.body.workload_units === "number" ? req.body.workload_units : undefined,
          evidence_refs: Array.isArray(req.body.evidence_refs)
            ? (req.body.evidence_refs as string[])
            : undefined,
        }),
        201,
      );
    },
  );

  app.post(
    "/api/v1/workforce/assignments/:assignmentId/start",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, assignments.start(context(req), routeParam(req.params.assignmentId)));
    },
  );

  app.post(
    "/api/v1/workforce/assignments/:assignmentId/complete",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const evidenceRefs =
        isPlainObject(req.body) && Array.isArray(req.body.evidence_refs)
          ? (req.body.evidence_refs as string[])
          : [];
      sendOutcome(res, assignments.complete(context(req), routeParam(req.params.assignmentId), evidenceRefs));
    },
  );

  app.post(
    "/api/v1/workforce/assignments/:assignmentId/cancel",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const reason = isPlainObject(req.body) ? stringValue(req.body.reason, 500) : null;
      if (!reason) {
        res.status(400).json({
          ok: false,
          code: "WORKFORCE_REASON_REQUIRED",
          error: "A cancellation reason is required.",
        });
        return;
      }
      sendOutcome(res, assignments.cancel(context(req), routeParam(req.params.assignmentId), reason));
    },
  );

  app.post(
    "/api/v1/workforce/assignments/:assignmentId/reassign",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const employeeId = isPlainObject(req.body) ? stringValue(req.body.employee_id, 160) : null;
      if (!employeeId) {
        res.status(400).json({
          ok: false,
          code: "WORKFORCE_EMPLOYEE_REQUIRED",
          error: "employee_id is required.",
        });
        return;
      }
      sendOutcome(res, assignments.reassign(context(req), routeParam(req.params.assignmentId), employeeId));
    },
  );

  app.get(
    "/api/v1/workforce/reviews",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      res.json({
        ok: true,
        data: {
          reviews: reviews.listReviews(context(req), {
            employee_id:
              typeof req.query.employee_id === "string" ? req.query.employee_id : undefined,
            reviewer_employee_id:
              typeof req.query.reviewer_employee_id === "string"
                ? req.query.reviewer_employee_id
                : undefined,
            assignment_id:
              typeof req.query.assignment_id === "string" ? req.query.assignment_id : undefined,
            limit: Number.isFinite(limit) ? limit : 50,
          }),
        },
      });
    },
  );

  app.post(
    "/api/v1/workforce/reviews",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "WORKFORCE_REVIEW_INVALID",
          error: "Review body must be a JSON object.",
        });
        return;
      }
      sendOutcome(
        res,
        reviews.createReview(context(req), {
          employee_id: String(req.body.employee_id ?? ""),
          reviewer_employee_id: String(req.body.reviewer_employee_id ?? ""),
          assignment_id: optionalString(req.body.assignment_id, 200),
          period_start: String(req.body.period_start ?? ""),
          period_end: String(req.body.period_end ?? ""),
          on_time: req.body.on_time === true,
          first_pass: req.body.first_pass === true,
          rework_count:
            typeof req.body.rework_count === "number" ? req.body.rework_count : undefined,
          cost_usd: typeof req.body.cost_usd === "number" ? req.body.cost_usd : undefined,
          evidence_quality:
            typeof req.body.evidence_quality === "number" ? req.body.evidence_quality : undefined,
          verdict: (typeof req.body.verdict === "string" ? req.body.verdict : "fail") as never,
          summary: String(req.body.summary ?? ""),
          security_fix: req.body.security_fix === true,
        }),
        201,
      );
    },
  );

  app.get(
    "/api/v1/workforce/employees/:employeeId/performance",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, reviews.getPerformance(context(req), routeParam(req.params.employeeId)));
    },
  );

  app.post(
    "/api/v1/workforce/departments/:departmentId/cycle",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.objective !== "string") {
        res.status(400).json({
          ok: false,
          code: "WORKFORCE_OBJECTIVE_REQUIRED",
          error: "objective is required.",
        });
        return;
      }
      sendOutcome(
        res,
        departments.runCycle(context(req), routeParam(req.params.departmentId), {
          objective: req.body.objective,
          project_id: optionalString(req.body.project_id, 200),
          constraints: Array.isArray(req.body.constraints)
            ? (req.body.constraints as string[])
            : undefined,
        }),
        201,
      );
    },
  );
}
