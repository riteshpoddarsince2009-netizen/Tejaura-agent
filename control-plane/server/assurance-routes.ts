import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  AssuranceContext,
  AssuranceEvidenceInput,
  AssuranceReleaseInput,
  AssuranceService,
} from "../assurance/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface AssuranceRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  assurance: AssuranceService;
}

type Outcome =
  { ok: true; data: unknown } | { ok: false; code: string; error: string; http_status?: number };

function context(req: AuthedRequest): AssuranceContext {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? `corr_assurance_${req.tejauraSession!.session_id}`,
  };
}

function statusForCode(code: string, fallback = 400): number {
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (code === "ASSURANCE_OWNER_ONLY") return 403;
  if (
    [
      "RELEASE_FINALIZED",
      "GATE_BLOCKED",
      "ARTIFACT_HASH_MISMATCH",
      "RELEASE_PROJECT_MISMATCH",
      "PRODUCTION_RELEASE_REQUIRED",
      "ASSURANCE_GATE_NOT_APPROVED",
    ].includes(code)
  ) {
    return 409;
  }
  return fallback;
}

function sendOutcome(res: Response, outcome: Outcome, successStatus = 200): void {
  if (outcome.ok) {
    res.status(successStatus).json({ ok: true, data: outcome.data });
    return;
  }
  res.status(outcome.http_status ?? statusForCode(outcome.code)).json({
    ok: false,
    code: outcome.code,
    error: outcome.error,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function registerAssuranceRoutes(deps: AssuranceRouteDependencies): void {
  const { app, requireOwnerAuth, assurance } = deps;

  app.get(
    ["/api/v1/assurance/releases", "/api/assurance/releases"],
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      sendOutcome(res, assurance.listReleases(context(req), Number.isFinite(limit) ? limit : 50));
    },
  );

  app.get(
    ["/api/v1/assurance/releases/:id", "/api/assurance/releases/:id"],
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, assurance.getRelease(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    ["/api/v1/assurance/releases", "/api/assurance/releases"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        assurance.createRelease(context(req), req.body as unknown as AssuranceReleaseInput),
        201,
      );
    },
  );

  app.post(
    ["/api/v1/assurance/releases/:id/evidence", "/api/assurance/releases/:id/evidence"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        assurance.recordEvidence(
          context(req),
          routeParam(req.params.id),
          req.body as unknown as AssuranceEvidenceInput,
        ),
        201,
      );
    },
  );

  app.post(
    ["/api/v1/assurance/releases/:id/evaluate", "/api/assurance/releases/:id/evaluate"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, assurance.evaluate(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    ["/api/v1/assurance/releases/:id/approve", "/api/assurance/releases/:id/approve"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const body = isPlainObject(req.body) ? req.body : {};
      sendOutcome(
        res,
        assurance.approve(context(req), routeParam(req.params.id), {
          artifact_hash: typeof body.artifact_hash === "string" ? body.artifact_hash : undefined,
          reason: typeof body.reason === "string" ? body.reason : undefined,
        }),
      );
    },
  );

  app.post(
    ["/api/v1/assurance/releases/:id/reject", "/api/assurance/releases/:id/reject"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const body = isPlainObject(req.body) ? req.body : {};
      sendOutcome(
        res,
        assurance.reject(
          context(req),
          routeParam(req.params.id),
          typeof body.reason === "string" ? body.reason : "",
        ),
      );
    },
  );
}
