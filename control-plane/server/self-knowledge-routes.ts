import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  SelfKnowledgeContext,
  SelfKnowledgeDocumentType,
  SelfKnowledgeService,
} from "../self-knowledge/index.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface SelfKnowledgeRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  selfKnowledge: SelfKnowledgeService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function ownerContext(req: AuthedRequest): SelfKnowledgeContext {
  const session = req.tejauraSession!;
  return {
    actor: {
      id: session.owner_id,
      type: "owner",
      trusted_autonomy_level: "L4",
      trusted_authenticated: true,
    },
    owner_id: session.owner_id,
    correlation_id: req.tejauraCorrelationId ?? "corr_self_knowledge",
  };
}

function documentType(value: string): SelfKnowledgeDocumentType | null {
  return value === "identity" || value === "constitution" ? value : null;
}

function sendFailure(
  res: Response,
  outcome: { code: string; error: string; http_status: number },
): void {
  res.status(outcome.http_status).json({ ok: false, code: outcome.code, error: outcome.error });
}

export function registerSelfKnowledgeRoutes(deps: SelfKnowledgeRouteDependencies): void {
  const { app, requireOwnerAuth, selfKnowledge } = deps;

  app.get(
    "/api/v1/self-knowledge/overview",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const outcome = selfKnowledge.status(ownerContext(req));
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    "/api/v1/self-knowledge/verify",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const trigger =
        isPlainObject(req.body) && typeof req.body.trigger === "string"
          ? req.body.trigger.trim()
          : "owner_request";
      const outcome = selfKnowledge.verify(ownerContext(req), trigger || "owner_request");
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(201).json({ ok: true, data: outcome.data });
    },
  );

  app.get(
    "/api/v1/self-knowledge/identity",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const outcome = selfKnowledge.getIdentityDocuments(ownerContext(req));
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.json({ ok: true, data: outcome.data });
    },
  );

  app.get(
    "/api/v1/self-knowledge/constitution",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const outcome = selfKnowledge.getConstitutionDocuments(ownerContext(req));
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.json({ ok: true, data: outcome.data });
    },
  );

  app.get(
    "/api/v1/self-knowledge/:documentType/active",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const type = documentType(String(req.params.documentType ?? ""));
      if (!type) {
        res.status(400).json({
          ok: false,
          code: "INVALID_DOCUMENT_TYPE",
          error: "Document type must be identity or constitution.",
        });
        return;
      }
      const outcome = selfKnowledge.getActiveDocument(ownerContext(req), type);
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    "/api/v1/self-knowledge/:documentType/drafts",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const type = documentType(String(req.params.documentType ?? ""));
      if (!type) {
        res.status(400).json({
          ok: false,
          code: "INVALID_DOCUMENT_TYPE",
          error: "Document type must be identity or constitution.",
        });
        return;
      }
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_BODY", error: "A JSON body is required." });
        return;
      }
      const outcome = selfKnowledge.createDraft(ownerContext(req), {
        document_type: type,
        content_md: String(req.body.content_md ?? ""),
        change_reason: String(req.body.change_reason ?? ""),
      });
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(201).json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    "/api/v1/self-knowledge/:documentType/:version/activate",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const type = documentType(String(req.params.documentType ?? ""));
      if (!type) {
        res.status(400).json({
          ok: false,
          code: "INVALID_DOCUMENT_TYPE",
          error: "Document type must be identity or constitution.",
        });
        return;
      }
      const version = Number(req.params.version);
      const outcome = selfKnowledge.activateVersion(ownerContext(req), type, version);
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.json({ ok: true, data: outcome.data });
    },
  );
}
