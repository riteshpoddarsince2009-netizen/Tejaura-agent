import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  SecurityAssetInput,
  SecurityDivisionContext,
  SecurityDivisionEngagementInput,
  SecurityDivisionService,
} from "../security-division/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface SecurityDivisionRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  securityDivision: SecurityDivisionService;
}

type Outcome = { ok: true; data: unknown } | { ok: false; code: string; error: string };

function context(req: AuthedRequest): SecurityDivisionContext {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id:
      req.tejauraCorrelationId ?? `corr_security_division_${req.tejauraSession!.session_id}`,
  };
}

function statusForCode(code: string): number {
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (code === "SECURITY_OWNER_ONLY" || code === "FINDING_IMPLEMENTER_CANNOT_VERIFY") return 403;
  if (
    [
      "ASSET_ALREADY_REGISTERED",
      "ASSET_NOT_AUTHORIZED",
      "ASSET_REVOKED",
      "PRODUCTION_APPROVAL_REQUIRED",
      "ENGAGEMENT_NOT_ACTIVE",
      "FINDING_NOT_VALIDATABLE",
      "FINDING_NOT_VALIDATED",
      "FINDING_NOT_IN_FIX",
      "FINDING_NOT_FIXED",
      "FINDING_NOT_VERIFIED",
      "FINDING_FIX_OWNER_MISMATCH",
      "FINDING_AUDITOR_MISMATCH",
      "EMPLOYEE_NOT_ACTIVE",
    ].includes(code)
  ) {
    return 409;
  }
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

function stringValue(value: unknown, max = 500): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim().slice(0, max) : null;
}

export function registerSecurityDivisionRoutes(deps: SecurityDivisionRouteDependencies): void {
  const { app, requireOwnerAuth, securityDivision } = deps;

  app.get(
    ["/api/v1/security/division/overview", "/api/security/division/overview"],
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, securityDivision.getOverview(context(req)));
    },
  );

  app.get(
    ["/api/v1/security/assets", "/api/security/assets"],
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      sendOutcome(
        res,
        securityDivision.listAssets(context(req), Number.isFinite(limit) ? limit : 100),
      );
    },
  );

  app.post(
    ["/api/v1/security/assets", "/api/security/assets"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        securityDivision.registerAsset(context(req), req.body as unknown as SecurityAssetInput),
        201,
      );
    },
  );

  app.post(
    ["/api/v1/security/assets/:id/authorize", "/api/security/assets/:id/authorize"],
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      sendOutcome(res, await securityDivision.authorizeAsset(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    ["/api/v1/security/assets/:id/revoke", "/api/security/assets/:id/revoke"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, securityDivision.revokeAsset(context(req), routeParam(req.params.id)));
    },
  );

  app.get(
    ["/api/v1/security/engagements", "/api/security/division/engagements"],
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      sendOutcome(
        res,
        securityDivision.listEngagements(context(req), Number.isFinite(limit) ? limit : 50),
      );
    },
  );

  app.post(
    ["/api/v1/security/engagements", "/api/security/division/engagements"],
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        await securityDivision.createEngagement(
          context(req),
          req.body as unknown as SecurityDivisionEngagementInput,
        ),
        201,
      );
    },
  );

  app.post(
    [
      "/api/v1/security/engagements/:id/emergency-stop",
      "/api/security/engagements/:id/emergency-stop",
    ],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string" ? req.body.reason : "";
      sendOutcome(res, securityDivision.emergencyStop(context(req), routeParam(req.params.id), reason));
    },
  );

  app.get(
    ["/api/v1/security/findings", "/api/security/findings"],
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      sendOutcome(
        res,
        securityDivision.listFindings(context(req), {
          engagementId:
            typeof req.query.engagement_id === "string" ? req.query.engagement_id : undefined,
          status: typeof req.query.status === "string" ? (req.query.status as never) : undefined,
          limit: Number.isFinite(limit) ? limit : undefined,
        }),
      );
    },
  );

  app.post(
    ["/api/v1/security/findings", "/api/security/findings"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        securityDivision.recordFinding(
          context(req),
          req.body as unknown as Parameters<SecurityDivisionService["recordFinding"]>[1],
        ),
        201,
      );
    },
  );

  app.post(
    ["/api/v1/security/findings/:id/validate", "/api/security/findings/:id/validate"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        securityDivision.validateFinding(context(req), routeParam(req.params.id), {
          employee_id: stringValue(req.body.employee_id, 120) ?? "",
          reproduction_evidence: Array.isArray(req.body.reproduction_evidence)
            ? (req.body.reproduction_evidence as string[])
            : [],
          evidence: Array.isArray(req.body.evidence)
            ? (req.body.evidence as string[])
            : Array.isArray(req.body.evidence_refs)
              ? (req.body.evidence_refs as string[])
              : undefined,
        }),
      );
    },
  );

  app.post(
    ["/api/v1/security/findings/:id/assign-fix", "/api/security/findings/:id/assign-fix"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const employeeId =
        isPlainObject(req.body) && typeof req.body.employee_id === "string"
          ? req.body.employee_id
          : isPlainObject(req.body) && typeof req.body.assigned_to_employee_id === "string"
            ? req.body.assigned_to_employee_id
            : "";
      sendOutcome(res, securityDivision.assignFix(context(req), routeParam(req.params.id), employeeId));
    },
  );

  app.post(
    ["/api/v1/security/findings/:id/fix", "/api/security/findings/:id/fix"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        securityDivision.markFixed(context(req), routeParam(req.params.id), {
          employee_id: stringValue(req.body.employee_id, 120) ?? "",
          evidence: Array.isArray(req.body.evidence)
            ? (req.body.evidence as string[])
            : Array.isArray(req.body.evidence_refs)
              ? (req.body.evidence_refs as string[])
              : [],
          summary: typeof req.body.summary === "string" ? req.body.summary : undefined,
        }),
      );
    },
  );

  app.post(
    ["/api/v1/security/findings/:id/retest", "/api/security/findings/:id/retest"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        securityDivision.retestFinding(context(req), routeParam(req.params.id), {
          employee_id: stringValue(req.body.employee_id, 120) ?? "",
          passed:
            req.body.passed === true ||
            req.body.status === "passed" ||
            req.body.result === "passed",
          evidence: Array.isArray(req.body.evidence)
            ? (req.body.evidence as string[])
            : Array.isArray(req.body.evidence_refs)
              ? (req.body.evidence_refs as string[])
              : [],
          notes: typeof req.body.notes === "string" ? req.body.notes : undefined,
          close: req.body.close === true,
        }),
      );
    },
  );

  app.post(
    ["/api/v1/security/findings/:id/close", "/api/security/findings/:id/close"],
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const employeeId =
        isPlainObject(req.body) && typeof req.body.employee_id === "string"
          ? req.body.employee_id
          : "";
      sendOutcome(res, securityDivision.closeFinding(context(req), routeParam(req.params.id), employeeId));
    },
  );
}
