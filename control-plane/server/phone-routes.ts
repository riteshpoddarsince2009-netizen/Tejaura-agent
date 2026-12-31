import type { Express, NextFunction, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type { DeviceRecord } from "../devices/device-types.ts";
import type { DeviceService } from "../devices/index.ts";
import type {
  PhoneActionInput,
  PhoneActionStatus,
  PhoneAgentService,
  PhoneDeviceContext,
  PhoneHealthInput,
  PhoneRoutineStep,
} from "../phone/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
  phoneDevice?: DeviceRecord;
}

export interface PhoneRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  phone: PhoneAgentService;
  devices: DeviceService;
}

type Outcome = { ok: true; data: unknown } | { ok: false; code: string; error: string };

function context(req: AuthedRequest) {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? `corr_phone_${req.tejauraSession!.session_id}`,
  };
}

function deviceContext(req: AuthedRequest): PhoneDeviceContext {
  const device = req.phoneDevice!;
  return {
    actor: { id: device.device_id, type: "adapter" },
    owner_id: device.owner_id,
    device_id: device.device_id,
    device,
    correlation_id: req.get("x-tejaura-correlation-id") ?? `corr_phone_${device.device_id}`,
  };
}

function statusForCode(code: string): number {
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (code === "PHONE_OWNER_ONLY" || code === "PHONE_DEVICE_MISMATCH") return 403;
  if (code.includes("_FORBIDDEN")) return 403;
  if (
    code === "PHONE_AGENT_DISABLED" ||
    code === "PHONE_AGENT_REVOKED" ||
    code === "PHONE_DEVICE_NOT_ACTIVE" ||
    code === "PHONE_ACTION_NOT_PENDING" ||
    code === "PHONE_ACTION_NOT_DISPATCHED" ||
    code === "PHONE_ACTION_EXPIRED" ||
    code === "PHONE_ROUTINE_DISABLED" ||
    code === "PHONE_ROUTINE_NOT_APPROVED"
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

function readAction(
  body: Record<string, unknown>,
): { device_id: string; action: PhoneActionInput } | null {
  const source = isPlainObject(body.action) ? body.action : body;
  const deviceId = typeof body.device_id === "string" ? body.device_id : "";
  const actionType = typeof source.action_type === "string" ? source.action_type : "";
  const title = typeof source.title === "string" ? source.title : "";
  if (!deviceId || !actionType || !title) return null;
  return {
    device_id: deviceId,
    action: {
      action_type: actionType as PhoneActionInput["action_type"],
      app_package: typeof source.app_package === "string" ? source.app_package : null,
      title,
      payload: isPlainObject(source.payload) ? source.payload : {},
      expires_in_ms: typeof source.expires_in_ms === "number" ? source.expires_in_ms : undefined,
    },
  };
}

function requireDeviceAuth(devices: DeviceService): RequestHandler {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.get("x-tejaura-device");
    if (!header) {
      res.status(401).json({
        ok: false,
        code: "PHONE_DEVICE_AUTH_REQUIRED",
        error: "Device requests require the X-TEJAURA-DEVICE signature header.",
      });
      return;
    }
    const path = req.originalUrl.split("?")[0]!;
    const verified = devices.verifyDeviceHeader(header, req.method, path);
    if (!verified.ok) {
      res.status(401).json({ ok: false, code: verified.code, error: verified.error });
      return;
    }
    if (verified.data.device.status !== "active") {
      res.status(403).json({
        ok: false,
        code: "PHONE_DEVICE_NOT_ACTIVE",
        error: "Paired device is not active.",
      });
      return;
    }
    req.phoneDevice = verified.data.device;
    next();
  };
}

export function registerPhoneRoutes(deps: PhoneRouteDependencies): void {
  const { app, requireOwnerAuth, phone, devices } = deps;
  const deviceAuth = requireDeviceAuth(devices);

  app.post("/api/v1/phone/pair", (req: AuthedRequest, res: Response) => {
    if (
      !isPlainObject(req.body) ||
      typeof req.body.code !== "string" ||
      typeof req.body.device_name !== "string" ||
      typeof req.body.public_key !== "string"
    ) {
      res.status(400).json({
        ok: false,
        code: "INVALID_PAIRING",
        error: "code, device_name, and public_key are required.",
      });
      return;
    }
    const paired = devices.pairDeviceWithCode({
      code: req.body.code,
      device_name: req.body.device_name,
      public_key: req.body.public_key,
    });
    if (!paired.ok) {
      res.status(400).json({ ok: false, code: paired.code, error: paired.error });
      return;
    }
    res.status(201).json({ ok: true, data: paired.data });
  });

  app.get(
    "/api/v1/phone/agents",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { agents: phone.listAgents(context(req)) } });
    },
  );

  app.get(
    "/api/v1/phone/agents/:deviceId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, phone.getAgent(context(req), routeParam(req.params.deviceId)));
    },
  );

  app.post(
    "/api/v1/phone/agents/:deviceId/status",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (
        !isPlainObject(req.body) ||
        (req.body.status !== "active" && req.body.status !== "disabled")
      ) {
        res.status(400).json({
          ok: false,
          code: "PHONE_INVALID_STATUS",
          error: "status must be active or disabled.",
        });
        return;
      }
      sendOutcome(res, phone.setAgentStatus(context(req), routeParam(req.params.deviceId), req.body.status));
    },
  );

  app.put(
    "/api/v1/phone/agents/:deviceId/safe-actions",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.safe_actions)) {
        res.status(400).json({
          ok: false,
          code: "PHONE_SAFE_ACTION_INVALID",
          error: "safe_actions must be an array.",
        });
        return;
      }
      sendOutcome(
        res,
        phone.setSafeActions(context(req), routeParam(req.params.deviceId), req.body.safe_actions as string[]),
      );
    },
  );

  app.get(
    "/api/v1/phone/agents/:deviceId/health",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      sendOutcome(
        res,
        phone.listHealth(context(req), routeParam(req.params.deviceId), Number.isFinite(limit) ? limit : 20),
      );
    },
  );

  app.post(
    "/api/v1/phone/actions/preview",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "PHONE_INVALID_ACTION", error: "JSON object required." });
        return;
      }
      const input = readAction(req.body);
      if (!input) {
        res
          .status(400)
          .json({
            ok: false,
            code: "PHONE_INVALID_ACTION",
            error: "device_id and action are required.",
          });
        return;
      }
      sendOutcome(res, phone.previewAction(context(req), input.device_id, input.action));
    },
  );

  app.get(
    "/api/v1/phone/actions",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const deviceId = typeof req.query.device_id === "string" ? req.query.device_id : undefined;
      res.json({
        ok: true,
        data: {
          actions: phone.listActions(context(req), {
            status: status as PhoneActionStatus | undefined,
            device_id: deviceId,
            limit: Number.isFinite(limit) ? limit : 50,
          }),
        },
      });
    },
  );

  app.post(
    "/api/v1/phone/actions",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "PHONE_INVALID_ACTION", error: "JSON object required." });
        return;
      }
      const input = readAction(req.body);
      if (!input) {
        res
          .status(400)
          .json({
            ok: false,
            code: "PHONE_INVALID_ACTION",
            error: "device_id and action are required.",
          });
        return;
      }
      sendOutcome(res, phone.requestAction(context(req), input.device_id, input.action), 201);
    },
  );

  app.get(
    "/api/v1/phone/actions/:id",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, phone.getAction(context(req), routeParam(req.params.id)));
    },
  );

  app.get(
    "/api/v1/phone/actions/:id/run",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, phone.getRoutineRun(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/phone/actions/:id/approve",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "PHONE_REASON_REQUIRED", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        phone.approveAction(context(req), routeParam(req.params.id), String(req.body.reason ?? "")),
      );
    },
  );

  app.post(
    "/api/v1/phone/actions/:id/deny",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "PHONE_REASON_REQUIRED", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        phone.denyAction(context(req), routeParam(req.params.id), String(req.body.reason ?? "")),
      );
    },
  );

  app.get(
    "/api/v1/phone/routines",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { routines: phone.listRoutines(context(req)) } });
    },
  );

  app.post(
    "/api/v1/phone/routines",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.steps)) {
        res
          .status(400)
          .json({
            ok: false,
            code: "PHONE_INVALID_ROUTINE",
            error: "name and steps are required.",
          });
        return;
      }
      sendOutcome(
        res,
        phone.createRoutine(context(req), {
          name: String(req.body.name ?? ""),
          description: typeof req.body.description === "string" ? req.body.description : "",
          steps: req.body.steps as PhoneRoutineStep[],
        }),
        201,
      );
    },
  );

  app.get(
    "/api/v1/phone/routines/:id",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, phone.getRoutine(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/phone/routines/:id/approve",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, phone.approveRoutine(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/phone/routines/:id/disable",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, phone.disableRoutine(context(req), routeParam(req.params.id)));
    },
  );

  app.post(
    "/api/v1/phone/routines/:id/run",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.device_id !== "string") {
        res
          .status(400)
          .json({ ok: false, code: "PHONE_INVALID_ACTION", error: "device_id is required." });
        return;
      }
      sendOutcome(
        res,
        phone.requestRoutineRun(context(req), req.body.device_id, routeParam(req.params.id)),
        201,
      );
    },
  );

  app.post("/api/v1/phone/device/health", deviceAuth, (req: AuthedRequest, res: Response) => {
    if (!isPlainObject(req.body)) {
      res
        .status(400)
        .json({ ok: false, code: "PHONE_HEALTH_INVALID", error: "JSON object required." });
      return;
    }
    sendOutcome(
      res,
      phone.reportHealth(deviceContext(req), req.body as unknown as PhoneHealthInput),
    );
  });

  app.get("/api/v1/phone/device/next", deviceAuth, (req: AuthedRequest, res: Response) => {
    sendOutcome(res, phone.claimNextAction(deviceContext(req)));
  });

  app.post(
    "/api/v1/phone/device/actions/:id/result",
    deviceAuth,
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res
          .status(400)
          .json({ ok: false, code: "PHONE_INVALID_RESULT", error: "JSON object required." });
        return;
      }
      sendOutcome(res, phone.reportResult(deviceContext(req), routeParam(req.params.id), req.body as never));
    },
  );
}
