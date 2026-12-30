import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import {
  MEMORY_AUTHORITIES,
  MEMORY_CATEGORIES,
  MEMORY_VERIFICATION_STATUSES,
} from "../context/context-types.ts";
import type {
  MemoryAuthority,
  MemoryCategory,
  MemoryVerificationStatus,
} from "../context/context-types.ts";
import type { PersonalizationService } from "../personalization/index.ts";
import type { PersonalizationContext } from "../personalization/index.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface PersonalizationRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  personalization: PersonalizationService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function context(req: AuthedRequest): PersonalizationContext {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? "corr_personalization",
  };
}

function route(handler: (req: AuthedRequest, res: Response) => void): RequestHandler {
  return (req, res, next) => {
    try {
      handler(req as AuthedRequest, res);
    } catch (error) {
      next(error);
    }
  };
}

function sendOutcome(
  res: Response,
  outcome:
    { ok: true; data: unknown } | { ok: false; code: string; error: string; http_status: number },
  successStatus = 200,
): void {
  if (outcome.ok) {
    res.status(successStatus).json({ ok: true, data: outcome.data });
    return;
  }
  res.status(outcome.http_status).json({
    ok: false,
    code: outcome.code,
    error: outcome.error,
  });
}

export function registerPersonalizationRoutes(deps: PersonalizationRouteDependencies): void {
  const { app, requireOwnerAuth, personalization } = deps;

  app.get(
    "/api/v1/personalization/overview",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const ownerId = req.tejauraSession!.owner_id;
      const memory = personalization.memory(ownerId);
      res.json({
        ok: true,
        data: {
          profile: personalization.profile(ownerId),
          suggestions: personalization.suggestions(ownerId),
          observations: personalization.observations(ownerId).slice(0, 20),
          memory_counts: memory.counts,
          rules: memory.rules,
          conflicts: personalization.conflicts(ownerId),
        },
      });
    }),
  );

  app.get(
    "/api/v1/personalization/profile",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: {
          profile: personalization.profile(req.tejauraSession!.owner_id),
          suggestions: personalization.suggestions(req.tejauraSession!.owner_id),
        },
      });
    }),
  );

  app.put(
    "/api/v1/personalization/profile",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      const expectedVersion =
        typeof req.body.expected_version === "number"
          ? Math.round(req.body.expected_version)
          : undefined;
      const patch = { ...req.body };
      delete patch.expected_version;
      sendOutcome(res, personalization.updateProfile(context(req), patch, expectedVersion));
    }),
  );

  app.get(
    "/api/v1/personalization/suggestions",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { suggestions: personalization.suggestions(req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.post(
    "/api/v1/personalization/observations",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      const category = ["interaction", "communication", "workflow", "ui", "project"].includes(
        String(req.body.category),
      )
        ? (req.body.category as "interaction" | "communication" | "workflow" | "ui" | "project")
        : null;
      const key = text(req.body.key, 2, 120);
      const value = text(req.body.value, 1, 160);
      if (!category || !key || !value) {
        res.status(400).json({
          ok: false,
          code: "INVALID_SIGNAL",
          error: "category, key, and value are required.",
        });
        return;
      }
      sendOutcome(
        res,
        personalization.observe(context(req), {
          category,
          key,
          value,
          project_id: text(req.body.project_id, 2, 128),
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/v1/personalization/suggestions/:id/confirm",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const observationId = text(req.params.id, 3, 128);
      if (!observationId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_OBSERVATION_ID", error: "Observation ID required." });
        return;
      }
      sendOutcome(res, personalization.confirmSuggestion(context(req), observationId));
    }),
  );

  app.post(
    "/api/v1/personalization/suggestions/:id/dismiss",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const observationId = text(req.params.id, 3, 128);
      if (!observationId) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_OBSERVATION_ID", error: "Observation ID required." });
        return;
      }
      sendOutcome(res, personalization.dismissSuggestion(context(req), observationId));
    }),
  );

  app.get(
    "/api/v1/personalization/memory",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const category =
        typeof req.query.category === "string" &&
        (MEMORY_CATEGORIES as readonly string[]).includes(req.query.category)
          ? (req.query.category as MemoryCategory)
          : undefined;
      const verification =
        typeof req.query.verification === "string" &&
        (MEMORY_VERIFICATION_STATUSES as readonly string[]).includes(req.query.verification)
          ? (req.query.verification as MemoryVerificationStatus)
          : undefined;
      const authority =
        typeof req.query.authority === "string" &&
        (MEMORY_AUTHORITIES as readonly string[]).includes(req.query.authority)
          ? (req.query.authority as MemoryAuthority)
          : undefined;
      const ownerId = req.tejauraSession!.owner_id;
      const result = personalization.memory(ownerId, {
        category,
        verification,
        authority,
        query: typeof req.query.q === "string" ? req.query.q.trim() : undefined,
        projectId: typeof req.query.project_id === "string" ? req.query.project_id : undefined,
        limit:
          typeof req.query.limit === "string" && Number.isFinite(Number(req.query.limit))
            ? Number(req.query.limit)
            : undefined,
      });
      res.json({
        ok: true,
        data: {
          ...result,
          conflicts: personalization.conflicts(ownerId),
        },
      });
    }),
  );

  app.get(
    "/api/v1/personalization/memory/conflicts",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { conflicts: personalization.conflicts(req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.get(
    "/api/v1/personalization/rules",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const ownerId = req.tejauraSession!.owner_id;
      res.json({
        ok: true,
        data: {
          rules: personalization.rules(ownerId),
          history: personalization.ruleVersions(ownerId),
        },
      });
    }),
  );

  app.put(
    "/api/v1/personalization/rules",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || typeof req.body.content !== "string") {
        res.status(400).json({
          ok: false,
          code: "INVALID_BODY",
          error: "content string is required.",
        });
        return;
      }
      const expectedVersion =
        typeof req.body.expected_version === "number"
          ? Math.round(req.body.expected_version)
          : undefined;
      sendOutcome(res, personalization.saveRules(context(req), req.body.content, expectedVersion));
    }),
  );
}
