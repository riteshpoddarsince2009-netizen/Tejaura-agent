import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type { DecisionService, DecisionStatus } from "../decisions/index.ts";
import type { DomainPackService } from "../domains/index.ts";
import type { ModeAction, OperatingModeService } from "../modes/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface DomainRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  domains: DomainPackService;
  modes: OperatingModeService;
  decisions: DecisionService;
}

type Outcome = { ok: true; data: unknown } | { ok: false; code: string; error: string };

function context(req: AuthedRequest) {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? `corr_domain_${req.tejauraSession!.session_id}`,
  };
}

function statusForCode(code: string): number {
  if (code.endsWith("_NOT_FOUND") || code === "DECISION_NOT_FOUND") return 404;
  if (code === "OWNER_ONLY" || code === "DECISION_OWNER_ONLY") return 403;
  if (
    code === "PACK_NOT_INSTALLED" ||
    code === "DECISION_IMMUTABLE" ||
    code === "DECISION_NOT_OPEN" ||
    code === "DECISION_NOT_DECIDED" ||
    code === "DECISION_AUTO_DECIDE_BLOCKED"
  )
    return 409;
  if (code === "MODE_UNKNOWN") return 404;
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

export function registerDomainRoutes(deps: DomainRouteDependencies): void {
  const { app, requireOwnerAuth, domains, modes, decisions } = deps;

  app.get(
    "/api/v1/domains",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { domains: domains.list(context(req)) } });
    },
  );

  app.get(
    "/api/v1/domains/catalog",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { domains: domains.available(context(req)) } });
    },
  );

  app.get(
    "/api/v1/domains/:id",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, domains.get(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/domains/:id/install",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const body = req.body as unknown;
      const manifest = isPlainObject(body)
        ? "manifest" in body
          ? body.manifest
          : typeof body.id === "string"
            ? body
            : undefined
        : undefined;
      sendOutcome(res, domains.install(context(req), routeParam(req.params.id), manifest), 201);
    },
  );

  app.post(
    "/api/v1/domains/:id/enable",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, domains.enable(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/domains/:id/disable",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, domains.disable(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/domains/:id/uninstall",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, domains.uninstall(context(req), routeParam(req.params.id)));
    },
  );

  app.get(
    "/api/v1/modes",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { modes: modes.list(), active: modes.active(context(req)) } });
    },
  );

  app.get(
    "/api/v1/modes/active",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: modes.active(context(req)) });
    },
  );

  app.post(
    "/api/v1/modes/:id/activate",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, modes.activate(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/modes/check",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.action !== "string") {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "action is required." });
        return;
      }
      const decision = modes.canAct(context(req), req.body.action as ModeAction);
      res.status(decision.allowed ? 200 : 409).json({ ok: decision.allowed, data: { decision } });
    },
  );

  app.get(
    "/api/v1/decisions",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const status =
        typeof req.query.status === "string" ? (req.query.status as DecisionStatus) : undefined;
      res.json({ ok: true, data: { decisions: decisions.list(context(req), status) } });
    },
  );

  app.post(
    "/api/v1/decisions",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, decisions.create(context(req), req.body), 201);
    },
  );

  app.get(
    "/api/v1/decisions/:id",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, decisions.get(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/decisions/:id/decide",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, decisions.decide(context(req), routeParam(req.params.id), req.body));
    },
  );

  app.post(
    "/api/v1/decisions/:id/outcome",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, decisions.recordOutcome(context(req), routeParam(req.params.id), req.body), 201);
    },
  );

  app.post(
    "/api/v1/decisions/:id/correct",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, decisions.correct(context(req), routeParam(req.params.id), req.body), 201);
    },
  );
}
