import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  OrganisationAgentFilters,
  OrganisationAgentStatus,
  OrganisationContext,
  OrganisationOutcome,
  OrganisationRouteInput,
  OrganisationRuntimeBinding,
} from "../../agents/organisation-types.ts";
import type { CeoRoutingService } from "../organisation/ceo-routing-service.ts";
import type { OrganisationExecutionService } from "../organisation/organisation-execution-service.ts";
import type { OrganisationService } from "../organisation/organisation-service.ts";
import type { OrganisationWorkforceService } from "../organisation/organisation-workforce-service.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface OrganisationRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  organisation: OrganisationService;
  organisationExecution: OrganisationExecutionService;
  organisationWorkforce: OrganisationWorkforceService;
  ceoRouting: CeoRoutingService;
}

function context(req: AuthedRequest): OrganisationContext {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id:
      req.tejauraCorrelationId ?? `corr_organisation_${req.tejauraSession!.session_id}`,
  };
}

function statusForCode(code: string): number {
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (code === "ORGANISATION_OWNER_ONLY" || code.includes("_FORBIDDEN")) return 403;
  if (
    code === "ORGANISATION_PLAN_BLOCKED" ||
    code === "ORGANISATION_CLARIFICATION_REQUIRED" ||
    code === "ORGANISATION_PLAN_APPROVAL_REQUIRED" ||
    code === "ORGANISATION_DISPATCH_RUNNING" ||
    code === "ORGANISATION_DISPATCH_NOT_RECOVERABLE" ||
    code === "ORGANISATION_DISPATCH_ALREADY_COMPLETED"
  ) {
    return 409;
  }
  if (code.includes("_INVALID") || code.includes("_UNMATCHED")) return 400;
  return 400;
}

function sendOutcome(
  res: Response,
  outcome: OrganisationOutcome<unknown>,
  successStatus = 200,
): void {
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

export function registerOrganisationRoutes(deps: OrganisationRouteDependencies): void {
  const {
    app,
    requireOwnerAuth,
    organisation,
    organisationExecution,
    organisationWorkforce,
    ceoRouting,
  } = deps;

  app.get(
    "/api/v1/organisation/org",
    requireOwnerAuth("governance:read"),
    (_req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: organisation.getOrgView() });
    },
  );

  app.get(
    "/api/v1/organisation/workforce",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, organisationWorkforce.inventory(context(req)));
    },
  );

  app.post(
    "/api/v1/organisation/analyze",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "ORGANISATION_ROUTE_INVALID",
          error: "Analysis body must be a JSON object.",
        });
        return;
      }
      try {
        sendOutcome(
          res,
          await ceoRouting.analyzeWithModel(
            context(req),
            req.body as unknown as OrganisationRouteInput,
          ),
        );
      } catch {
        res.status(503).json({
          ok: false,
          code: "CEO_MODEL_ANALYSIS_FAILED",
          error: "CEO model analysis failed before producing a validated result.",
        });
      }
    },
  );

  app.get(
    "/api/v1/organisation/health",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const raw = req.query.stale_after_minutes;
      const staleAfterMinutes = typeof raw === "string" ? Number(raw) : 15;
      if (!Number.isFinite(staleAfterMinutes) || staleAfterMinutes <= 0) {
        res.status(400).json({
          ok: false,
          code: "ORGANISATION_HEALTH_INVALID",
          error: "stale_after_minutes must be a positive number.",
        });
        return;
      }
      res.json({
        ok: true,
        data: organisationExecution.healthSnapshot(req.tejauraSession!.owner_id, staleAfterMinutes),
      });
    },
  );

  app.get(
    "/api/v1/organisation/departments",
    requireOwnerAuth("governance:read"),
    (_req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { departments: organisation.listDepartments() } });
    },
  );

  app.get(
    "/api/v1/organisation/departments/:departmentId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const department = organisation.getDepartment(routeParam(req.params.departmentId));
      if (!department) {
        res.status(404).json({
          ok: false,
          code: "ORGANISATION_DEPARTMENT_NOT_FOUND",
          error: "Department not found.",
        });
        return;
      }
      res.json({ ok: true, data: { department } });
    },
  );

  app.get(
    "/api/v1/organisation/agents",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const filters: OrganisationAgentFilters = {};
      if (typeof req.query.department_id === "string") {
        filters.department_id = req.query.department_id as never;
      }
      if (typeof req.query.status === "string") {
        filters.status = req.query.status as OrganisationAgentStatus;
      }
      if (typeof req.query.runtime_binding === "string") {
        filters.runtime_binding = req.query.runtime_binding as OrganisationRuntimeBinding;
      }
      if (req.query.is_ceo === "true" || req.query.is_ceo === "false") {
        filters.is_ceo = req.query.is_ceo === "true";
      }
      res.json({ ok: true, data: { agents: organisation.listAgents(filters) } });
    },
  );

  app.get(
    "/api/v1/organisation/agents/:agentId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const agent = organisation.getAgent(routeParam(req.params.agentId));
      if (!agent) {
        res.status(404).json({
          ok: false,
          code: "ORGANISATION_AGENT_NOT_FOUND",
          error: "Agent not found.",
        });
        return;
      }
      res.json({ ok: true, data: { agent } });
    },
  );

  app.get(
    "/api/v1/organisation/aliases/:aliasId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const agent = organisation.resolveAlias(routeParam(req.params.aliasId));
      if (!agent) {
        res.status(404).json({
          ok: false,
          code: "ORGANISATION_ALIAS_NOT_FOUND",
          error: "Alias not found.",
        });
        return;
      }
      res.json({ ok: true, data: { agent } });
    },
  );

  app.get(
    "/api/v1/organisation/agents/:agentId/readiness",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, organisationExecution.checkAgent(routeParam(req.params.agentId)));
    },
  );

  app.post(
    "/api/v1/organisation/route",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "ORGANISATION_ROUTE_INVALID",
          error: "Routing body must be a JSON object.",
        });
        return;
      }
      try {
        sendOutcome(
          res,
          await ceoRouting.routeWithModel(
            context(req),
            req.body as unknown as OrganisationRouteInput,
          ),
          201,
        );
      } catch {
        res.status(503).json({
          ok: false,
          code: "CEO_MODEL_ROUTING_FAILED",
          error: "CEO model routing failed before producing a durable plan.",
        });
      }
    },
  );

  app.get(
    "/api/v1/organisation/plans",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      sendOutcome(res, ceoRouting.listPlans(context(req), Number.isFinite(limit) ? limit : 50));
    },
  );

  app.get(
    "/api/v1/organisation/plans/:planId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, ceoRouting.getPlan(context(req), routeParam(req.params.planId)));
    },
  );

  app.get(
    "/api/v1/organisation/plans/:planId/readiness",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const plan = ceoRouting.getPlan(context(req), routeParam(req.params.planId));
      if (!plan.ok) {
        sendOutcome(res, plan);
        return;
      }
      sendOutcome(res, organisationExecution.checkPlan(plan.data.plan));
    },
  );

  app.post(
    "/api/v1/organisation/plans/:planId/clarifications",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.answers)) {
        res.status(400).json({
          ok: false,
          code: "ORGANISATION_CLARIFICATION_INVALID",
          error: "Clarification body must contain an answers array.",
        });
        return;
      }
      sendOutcome(
        res,
        ceoRouting.answerClarifications(
          context(req),
          routeParam(req.params.planId),
          req.body.answers as Array<{ question_id: string; answer: string }>,
        ),
      );
    },
  );

  app.post(
    "/api/v1/organisation/plans/:planId/approve",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string"
          ? req.body.reason
          : undefined;
      sendOutcome(res, ceoRouting.approvePlan(context(req), routeParam(req.params.planId), reason));
    },
  );

  app.post(
    "/api/v1/organisation/plans/:planId/dispatch",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      try {
        sendOutcome(
          res,
          await organisationExecution.dispatchPlan(context(req), routeParam(req.params.planId)),
          201,
        );
      } catch {
        res.status(503).json({
          ok: false,
          code: "ORGANISATION_DISPATCH_FAILED",
          error: "Dispatch failed before a durable dispatch record was created.",
        });
      }
    },
  );

  app.get(
    "/api/v1/organisation/dispatches",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 50;
      sendOutcome(
        res,
        organisationExecution.listDispatches(context(req), Number.isFinite(limit) ? limit : 50),
      );
    },
  );

  app.get(
    "/api/v1/organisation/dispatches/:dispatchId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, organisationExecution.getDispatch(context(req), routeParam(req.params.dispatchId)));
    },
  );

  app.post(
    "/api/v1/organisation/dispatches/:dispatchId/process",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      try {
        const limit = typeof req.body?.limit === "number" ? req.body.limit : 20;
        const outcome = await organisationExecution.processDispatch(
          context(req),
          routeParam(req.params.dispatchId),
          limit,
        );
        sendOutcome(res, outcome);
      } catch (error) {
        res.status(500).json({
          ok: false,
          code: "ORGANISATION_DISPATCH_PROCESS_FAILED",
          error: error instanceof Error ? error.message : "Dispatch processing failed.",
        });
      }
    },
  );

  app.get(
    "/api/v1/organisation/dispatches/:dispatchId/recovery",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        organisationExecution.getDispatchRecovery(context(req), routeParam(req.params.dispatchId)),
      );
    },
  );

  app.post(
    "/api/v1/organisation/dispatches/:dispatchId/recovery-actions",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: "ORGANISATION_RECOVERY_ACTION_INVALID",
          error: "Recovery action body must be a JSON object.",
        });
        return;
      }
      sendOutcome(
        res,
        organisationExecution.recordRecoveryAction(context(req), routeParam(req.params.dispatchId), {
          action: typeof req.body.action === "string" ? req.body.action : undefined,
          reason: typeof req.body.reason === "string" ? req.body.reason : undefined,
          task_ids: Array.isArray(req.body.task_ids)
            ? req.body.task_ids.filter((value): value is string => typeof value === "string")
            : undefined,
        }),
        201,
      );
    },
  );

  app.post(
    "/api/v1/organisation/dispatches/:dispatchId/cancel",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const reason = isPlainObject(req.body) ? req.body.reason : undefined;
      sendOutcome(
        res,
        organisationExecution.cancelDispatch(
          context(req),
          routeParam(req.params.dispatchId),
          typeof reason === "string" ? reason : "",
        ),
      );
    },
  );

  app.patch(
    "/api/v1/organisation/agents/:agentId/status",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.status !== "string") {
        res.status(400).json({
          ok: false,
          code: "ORGANISATION_STATUS_INVALID",
          error: "status is required.",
        });
        return;
      }
      sendOutcome(
        res,
        organisation.updateAgentStatus(
          context(req),
          routeParam(req.params.agentId),
          req.body.status as OrganisationAgentStatus,
        ),
      );
    },
  );
}
