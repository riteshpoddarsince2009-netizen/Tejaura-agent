import type { Express, Request, RequestHandler, Response } from "express";

import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  AgentInteropService,
  AgentMessageFilter,
  AgentMessageStore,
} from "../../agents/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: { owner_id: string };
  tejauraCorrelationId?: string;
}

export interface AgentInteropRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  interop: AgentInteropService;
  store: AgentMessageStore;
}

function sendError(res: Response, code: string, error: string, status = 400): void {
  res.status(status).json({ ok: false, code, error });
}

function ownerContext(req: AuthedRequest) {
  const ownerId = req.tejauraSession?.owner_id;
  if (!ownerId) return null;
  return {
    actor: {
      id: ownerId,
      type: "owner" as const,
      trusted_autonomy_level: "L4" as const,
      trusted_authenticated: true,
    },
    owner_id: ownerId,
    correlation_id: req.tejauraCorrelationId ?? "corr_agent_interop",
  };
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

export function registerAgentInteropRoutes(deps: AgentInteropRouteDependencies): void {
  const { app, requireOwnerAuth, interop, store } = deps;

  app.get(
    "/api/interop/supervision",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const projectId = typeof req.query.project_id === "string" ? req.query.project_id : null;
      res.json({ ok: true, data: interop.supervisionSnapshot(ctx.owner_id, projectId) });
    },
  );

  app.get(
    "/api/interop/messages",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const filter: AgentMessageFilter = {
        project_id: typeof req.query.project_id === "string" ? req.query.project_id : undefined,
        task_id: typeof req.query.task_id === "string" ? req.query.task_id : undefined,
        mission_id: typeof req.query.mission_id === "string" ? req.query.mission_id : undefined,
        correlation_id:
          typeof req.query.correlation_id === "string" ? req.query.correlation_id : undefined,
        agent_id: typeof req.query.agent_id === "string" ? req.query.agent_id : undefined,
        limit: Math.max(1, Math.min(Number(req.query.limit ?? 100) || 100, 500)),
      };
      res.json({ ok: true, data: { messages: interop.listMessages(ctx, filter) } });
    },
  );

  app.get(
    "/api/interop/messages/:messageId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const message = interop.getMessage(ctx, routeParam(req.params.messageId));
      if (!message) return sendError(res, "MESSAGE_NOT_FOUND", "Message was not found.", 404);
      res.json({
        ok: true,
        data: { message, events: interop.listEvents(ctx, routeParam(req.params.messageId)) },
      });
    },
  );

  app.post(
    "/api/interop/deliver",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const limit = Math.max(1, Math.min(Number(req.body?.limit ?? 10) || 10, 50));
      const summary = await interop.deliverDue(limit, ctx.owner_id);
      res.json({ ok: true, data: { delivery: summary } });
    },
  );

  app.post(
    "/api/interop/messages/:messageId/cancel",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const reason = text(req.body?.reason, 3, 1_000);
      if (!reason) return sendError(res, "INVALID_REASON", "A cancellation reason is required.");
      const result = interop.cancel(ctx, routeParam(req.params.messageId), reason);
      if (!result.ok)
        return sendError(res, result.code ?? "CANCEL_FAILED", result.error ?? "Cancel failed.");
      res.json({ ok: true, data: result.data });
    },
  );

  app.post(
    "/api/interop/messages/:messageId/acknowledge",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const result = interop.acknowledge(
        ctx,
        routeParam(req.params.messageId),
        req.body?.accepted !== false,
        text(req.body?.reason, 0, 1_000) ?? "",
      );
      if (!result.ok)
        return sendError(res, result.code ?? "ACK_FAILED", result.error ?? "Acknowledge failed.");
      res.json({ ok: true, data: result.data });
    },
  );

  app.post(
    "/api/interop/messages/:messageId/review",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const decision = req.body?.decision;
      if (!["accepted", "rejected", "changes_requested"].includes(String(decision))) {
        return sendError(
          res,
          "INVALID_DECISION",
          "decision must be accepted, rejected, or changes_requested.",
        );
      }
      const result = interop.reviewResult(
        ctx,
        routeParam(req.params.messageId),
        decision,
        text(req.body?.feedback, 1, 4_000) ?? "",
      );
      if (!result.ok)
        return sendError(res, result.code ?? "REVIEW_FAILED", result.error ?? "Review failed.");
      res.json({ ok: true, data: result.data });
    },
  );

  app.post(
    "/api/interop/messages/:messageId/escalate",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const result = interop.escalateToOwner(ctx, routeParam(req.params.messageId));
      if (!result.ok)
        return sendError(
          res,
          result.code ?? "ESCALATION_FAILED",
          result.error ?? "Escalation failed.",
        );
      res.json({ ok: true, data: result.data });
    },
  );

  app.post(
    "/api/interop/conflicts/:taskId/resolve",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const winner = text(req.body?.winner_message_id, 3, 200);
      const reason = text(req.body?.reason, 3, 1_000);
      if (!winner || !reason) {
        return sendError(
          res,
          "INVALID_CONFLICT_RESOLUTION",
          "winner_message_id and reason are required.",
        );
      }
      const result = interop.resolveConflict(ctx, routeParam(req.params.taskId), winner, reason);
      if (!result.ok)
        return sendError(
          res,
          result.code ?? "CONFLICT_FAILED",
          result.error ?? "Conflict resolution failed.",
        );
      res.json({ ok: true, data: result.data });
    },
  );

  app.get(
    "/api/interop/stats",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      if (!ctx) return sendError(res, "OWNER_CONTEXT_REQUIRED", "Owner context is required.", 401);
      const projectId = typeof req.query.project_id === "string" ? req.query.project_id : null;
      res.json({ ok: true, data: { stats: store.stats(ctx.owner_id, projectId) } });
    },
  );
}
