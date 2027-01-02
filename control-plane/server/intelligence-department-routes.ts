import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import { resolveTejauraIdentityResponse, TEJAURA_IDENTITY } from "../../core/identity/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  IntelligenceDepartmentService,
} from "../intelligence-department/service.ts";
import type {
  IntelligenceContext,
  IntelligenceMissionRequest,
  IntelligenceOutcome,
  KnowledgeCategory,
  OpportunityScoringWeights,
} from "../intelligence-department/types.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface IntelligenceDepartmentRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  intelligenceDepartment: IntelligenceDepartmentService;
}

function buildContext(req: AuthedRequest): IntelligenceContext {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id:
      req.tejauraCorrelationId ?? `corr_intel_dept_${req.tejauraSession!.session_id}`,
  };
}

function sendOutcome<T>(
  res: Response,
  outcome: IntelligenceOutcome<T>,
  successStatus = 200,
): void {
  if (outcome.ok) {
    res.status(successStatus).json({ ok: true, data: outcome.data });
    return;
  }
  const status =
    outcome.http_status ??
    (outcome.code.endsWith("_NOT_FOUND")
      ? 404
      : outcome.code.includes("_FORBIDDEN") || outcome.code.includes("_OWNER_ONLY") || outcome.code.includes("_DENIED")
        ? 403
        : outcome.code === "KILL_SWITCH_ACTIVE"
          ? 409
          : 400);
  res.status(status).json({
    ok: false,
    code: outcome.code,
    error: outcome.error,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const VALID_KNOWLEDGE_CATEGORIES = new Set<KnowledgeCategory>([
  "working",
  "episodic",
  "semantic",
  "procedural",
]);

export function registerIntelligenceDepartmentRoutes(
  deps: IntelligenceDepartmentRouteDependencies,
): void {
  const { app, requireOwnerAuth, intelligenceDepartment } = deps;

  app.get(
    "/api/v1/intelligence-department/overview",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, intelligenceDepartment.getDepartmentOverview(buildContext(req)));
    },
  );

  app.get(
    "/api/v1/intelligence-department/identity",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const q = typeof req.query.q === "string" ? req.query.q : "What is TEJAURA and who created it?";
      res.json({
        ok: true,
        data: {
          identity: TEJAURA_IDENTITY,
          resolution: resolveTejauraIdentityResponse(q),
        },
      });
    },
  );

  app.get(
    "/api/v1/intelligence-department/agents/:agentId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        intelligenceDepartment.getAgentProfile(buildContext(req), routeParam(req.params.agentId)),
      );
    },
  );

  app.post(
    "/api/v1/intelligence-department/agents/:agentId/disabled",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.disabled !== "boolean") {
        res.status(400).json({
          ok: false,
          code: "INTELLIGENCE_INPUT_INVALID",
          error: 'Body must contain boolean "disabled".',
        });
        return;
      }
      sendOutcome(
        res,
        intelligenceDepartment.setAgentDisabled(
          buildContext(req),
          routeParam(req.params.agentId),
          req.body.disabled,
        ),
      );
    },
  );

  app.post(
    "/api/v1/intelligence-department/weights",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || !isPlainObject(req.body.weights)) {
        res.status(400).json({
          ok: false,
          code: "INTELLIGENCE_WEIGHTS_INVALID",
          error: 'Body must contain "weights" object.',
        });
        return;
      }
      sendOutcome(
        res,
        intelligenceDepartment.updateOpportunityWeights(
          buildContext(req),
          req.body.weights as Partial<OpportunityScoringWeights>,
        ),
      );
    },
  );

  app.post(
    "/api/v1/intelligence-department/missions",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.objective !== "string") {
        res.status(400).json({
          ok: false,
          code: "INTELLIGENCE_OBJECTIVE_INVALID",
          error: 'Body must contain string "objective".',
        });
        return;
      }
      try {
        if (req.body.async_mode === true) {
          const started = intelligenceDepartment.startCioMissionAsync(
            buildContext(req),
            req.body as unknown as IntelligenceMissionRequest,
          );
          sendOutcome(res, started, 202);
          return;
        }
        const outcome = await intelligenceDepartment.executeCioMission(
          buildContext(req),
          req.body as unknown as IntelligenceMissionRequest,
        );
        sendOutcome(res, outcome, 201);
      } catch (err) {
        res.status(500).json({
          ok: false,
          code: "INTELLIGENCE_EXECUTION_ERROR",
          error: err instanceof Error ? err.message : "Failed to run CIO mission.",
        });
      }
    },
  );

  app.post(
    "/api/v1/intelligence-department/missions/:missionId/pause",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        intelligenceDepartment.pauseMission(buildContext(req), routeParam(req.params.missionId)),
      );
    },
  );

  app.post(
    "/api/v1/intelligence-department/missions/:missionId/resume",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      try {
        const outcome = await intelligenceDepartment.resumeMission(
          buildContext(req),
          routeParam(req.params.missionId),
        );
        sendOutcome(res, outcome);
      } catch (err) {
        res.status(500).json({
          ok: false,
          code: "INTELLIGENCE_EXECUTION_ERROR",
          error: err instanceof Error ? err.message : "Failed to resume CIO mission.",
        });
      }
    },
  );

  app.post(
    "/api/v1/intelligence-department/missions/:missionId/cancel",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        intelligenceDepartment.cancelMission(buildContext(req), routeParam(req.params.missionId)),
      );
    },
  );

  app.get(
    "/api/v1/intelligence-department/missions/:missionId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        intelligenceDepartment.getMissionReport(buildContext(req), routeParam(req.params.missionId)),
      );
    },
  );

  app.get(
    "/api/v1/intelligence-department/knowledge",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const cat =
        typeof req.query.category === "string" &&
        VALID_KNOWLEDGE_CATEGORIES.has(req.query.category as KnowledgeCategory)
          ? (req.query.category as KnowledgeCategory)
          : undefined;
      const q = typeof req.query.query === "string" ? req.query.query.slice(0, 300) : undefined;
      const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : 100;
      sendOutcome(
        res,
        intelligenceDepartment.listKnowledge(buildContext(req), {
          category: cat,
          query: q,
          limit: Number.isFinite(limit) ? limit : 100,
        }),
      );
    },
  );
}
