import type { Express, NextFunction, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type { DeviceRecord } from "../devices/device-types.ts";
import type { DeviceService } from "../devices/index.ts";
import type { VoiceService } from "../voice/index.ts";
import type {
  DesktopActionInput,
  DesktopActionStatus,
  DesktopCompanionService,
  DesktopDeviceContext,
  DesktopResultInput,
} from "../desktop/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
  desktopDevice?: DeviceRecord;
}

export interface DesktopRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  desktop: DesktopCompanionService;
  devices: DeviceService;
  voice?: VoiceService;
}

type Outcome = { ok: true; data: unknown } | { ok: false; code: string; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function context(req: AuthedRequest) {
  return {
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? `corr_desktop_${req.tejauraSession!.session_id}`,
  };
}

function deviceContext(req: AuthedRequest): DesktopDeviceContext {
  const device = req.desktopDevice!;
  return {
    actor: { id: device.device_id, type: "adapter" },
    owner_id: device.owner_id,
    device_id: device.device_id,
    device,
    correlation_id: req.get("x-tejaura-correlation-id") ?? `corr_desktop_${device.device_id}`,
  };
}

function statusForCode(code: string): number {
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (
    code === "DESKTOP_OWNER_ONLY" ||
    code === "DESKTOP_DEVICE_MISMATCH" ||
    code === "DESKTOP_DEVICE_NOT_ACTIVE" ||
    code.includes("_FORBIDDEN") ||
    code.startsWith("DESKTOP_SENSITIVE") ||
    code === "DESKTOP_VISIBLE_SESSION_REQUIRED" ||
    code === "DESKTOP_GESTURE_DISABLED" ||
    code === "DESKTOP_COMMAND_NOT_ALLOWED" ||
    code === "DESKTOP_COMMAND_INVALID" ||
    code === "DESKTOP_PATH_INVALID"
  ) {
    return 403;
  }
  if (
    code === "DESKTOP_SESSION_INACTIVE" ||
    code === "DESKTOP_SESSION_EXPIRED" ||
    code === "DESKTOP_ACTION_NOT_PENDING" ||
    code === "DESKTOP_ACTION_NOT_PENDING_CONFIRM" ||
    code === "DESKTOP_ACTION_NOT_DISPATCHED" ||
    code === "DESKTOP_ACTION_EXPIRED"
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

function readActionInput(body: Record<string, unknown>): DesktopActionInput | null {
  const source = isPlainObject(body.action) ? body.action : body;
  const toolName = typeof source.tool_name === "string" ? source.tool_name : "";
  const title = typeof source.title === "string" ? source.title : "";
  if (!toolName || !title) return null;
  return {
    tool_name: toolName,
    title,
    args: isPlainObject(source.args) ? source.args : {},
    expires_in_ms: typeof source.expires_in_ms === "number" ? source.expires_in_ms : undefined,
  };
}

function requireDeviceAuth(devices: DeviceService): RequestHandler {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.get("x-tejaura-device");
    if (!header) {
      res.status(401).json({
        ok: false,
        code: "DESKTOP_DEVICE_AUTH_REQUIRED",
        error: "Desktop requests require the X-TEJAURA-DEVICE signature header.",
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
        code: "DESKTOP_DEVICE_NOT_ACTIVE",
        error: "Paired desktop client is not active.",
      });
      return;
    }
    req.desktopDevice = verified.data.device;
    next();
  };
}

export function registerDesktopRoutes(deps: DesktopRouteDependencies): void {
  const { app, requireOwnerAuth, desktop, devices, voice } = deps;
  const deviceAuth = requireDeviceAuth(devices);

  app.post("/api/v1/desktop/pair", (req: AuthedRequest, res: Response) => {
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

  app.post(
    "/api/v1/desktop/pairing-code",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, devices.createPairingCode(context(req)));
    },
  );

  app.get(
    "/api/v1/desktop/devices",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { devices: devices.listDevices(context(req)) } });
    },
  );

  app.get(
    "/api/v1/desktop/tools",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, desktop.listTools(context(req)));
    },
  );

  app.get(
    "/api/v1/desktop/sessions",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: { sessions: desktop.listSessions(context(req), Number.isFinite(limit) ? limit : 50) },
      });
    },
  );

  app.post(
    "/api/v1/desktop/sessions",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.device_id !== "string") {
        res.status(400).json({
          ok: false,
          code: "DESKTOP_DEVICE_REQUIRED",
          error: "device_id is required.",
        });
        return;
      }
      sendOutcome(
        res,
        desktop.startSession(context(req), {
          device_id: req.body.device_id,
          mode: typeof req.body.mode === "string" ? req.body.mode : undefined,
          visible: req.body.visible !== false,
          recording: req.body.recording !== false,
          gesture_enabled: req.body.gesture_enabled === true,
          voice_enabled: req.body.voice_enabled !== false,
          wake_word: typeof req.body.wake_word === "string" ? req.body.wake_word : undefined,
          emergency_stop_hotkey:
            typeof req.body.emergency_stop_hotkey === "string"
              ? req.body.emergency_stop_hotkey
              : undefined,
          current_task:
            typeof req.body.current_task === "string" ? req.body.current_task : undefined,
          steps: Array.isArray(req.body.steps) ? (req.body.steps as string[]) : undefined,
        }),
        201,
      );
    },
  );

  app.get(
    "/api/v1/desktop/sessions/:sessionId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, desktop.getSession(context(req), routeParam(req.params.sessionId)));
    },
  );

  app.patch(
    "/api/v1/desktop/sessions/:sessionId",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      sendOutcome(
        res,
        desktop.updateSession(context(req), routeParam(req.params.sessionId), {
          current_task:
            typeof req.body.current_task === "string" || req.body.current_task === null
              ? req.body.current_task
              : undefined,
          steps: Array.isArray(req.body.steps) ? (req.body.steps as string[]) : undefined,
        }),
      );
    },
  );

  app.get(
    "/api/v1/desktop/sessions/:sessionId/hud",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, desktop.hud(context(req), routeParam(req.params.sessionId)));
    },
  );

  app.post(
    "/api/v1/desktop/sessions/:sessionId/stop",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string" ? req.body.reason : "";
      sendOutcome(res, desktop.emergencyStop(context(req), routeParam(req.params.sessionId), reason));
    },
  );

  app.post(
    "/api/v1/desktop/sessions/:sessionId/actions/preview",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      const input = readActionInput(req.body);
      if (!input) {
        res.status(400).json({
          ok: false,
          code: "DESKTOP_ACTION_REQUIRED",
          error: "tool_name and title are required.",
        });
        return;
      }
      sendOutcome(res, desktop.previewAction(context(req), routeParam(req.params.sessionId), input));
    },
  );

  app.post(
    "/api/v1/desktop/sessions/:sessionId/actions",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      const input = readActionInput(req.body);
      if (!input) {
        res.status(400).json({
          ok: false,
          code: "DESKTOP_ACTION_REQUIRED",
          error: "tool_name and title are required.",
        });
        return;
      }
      sendOutcome(res, desktop.requestAction(context(req), routeParam(req.params.sessionId), input), 201);
    },
  );

  app.get(
    "/api/v1/desktop/actions",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          actions: desktop.listActions(context(req), {
            session_id: typeof req.query.session_id === "string" ? req.query.session_id : undefined,
            status:
              typeof req.query.status === "string"
                ? (req.query.status as DesktopActionStatus)
                : undefined,
            limit: Number.isFinite(limit) ? limit : 50,
          }),
        },
      });
    },
  );

  app.get(
    "/api/v1/desktop/actions/:actionId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, desktop.getAction(context(req), routeParam(req.params.actionId)));
    },
  );

  app.post(
    "/api/v1/desktop/actions/:actionId/approve",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string" ? req.body.reason : "";
      sendOutcome(res, desktop.approveAction(context(req), routeParam(req.params.actionId), reason));
    },
  );

  app.post(
    "/api/v1/desktop/actions/:actionId/confirm",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        desktop.confirmAction(context(req), routeParam(req.params.actionId), {
          confirmed: isPlainObject(req.body) && req.body.confirmed === true,
          evidence:
            isPlainObject(req.body) && Array.isArray(req.body.evidence)
              ? (req.body.evidence as string[])
              : undefined,
        }),
      );
    },
  );

  app.post(
    "/api/v1/desktop/actions/:actionId/deny",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string" ? req.body.reason : "";
      sendOutcome(res, desktop.denyAction(context(req), routeParam(req.params.actionId), reason));
    },
  );

  app.get("/api/v1/desktop/device/session", deviceAuth, (req: AuthedRequest, res: Response) => {
    const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : "";
    if (!sessionId) {
      res.status(400).json({
        ok: false,
        code: "DESKTOP_SESSION_REQUIRED",
        error: "session_id is required.",
      });
      return;
    }
    sendOutcome(res, desktop.deviceHud(deviceContext(req), sessionId));
  });

  app.get(
    "/api/v1/desktop/device/active-session",
    deviceAuth,
    (req: AuthedRequest, res: Response) => {
      sendOutcome(res, desktop.activeSessionForDevice(deviceContext(req)));
    },
  );

  app.get(
    "/api/v1/desktop/device/voice/status",
    deviceAuth,
    async (_req: AuthedRequest, res: Response) => {
      if (!voice) {
        res.status(503).json({
          ok: false,
          code: "DESKTOP_VOICE_NOT_CONFIGURED",
          error: "The local voice worker is not configured.",
        });
        return;
      }
      res.json({ ok: true, data: { voice: await voice.health() } });
    },
  );

  app.post(
    "/api/v1/desktop/device/voice/transcribe",
    deviceAuth,
    async (req: AuthedRequest, res: Response) => {
      if (!voice) {
        res.status(503).json({
          ok: false,
          code: "DESKTOP_VOICE_NOT_CONFIGURED",
          error: "The local voice worker is not configured.",
        });
        return;
      }
      if (
        !isPlainObject(req.body) ||
        typeof req.body.audio_base64 !== "string" ||
        req.body.audio_base64.length < 16 ||
        req.body.audio_base64.length > 16_000_000
      ) {
        res.status(400).json({
          ok: false,
          code: "DESKTOP_INVALID_AUDIO",
          error: "audio_base64 is required.",
        });
        return;
      }
      try {
        const result = await voice.transcribe({
          audio_base64: req.body.audio_base64,
          mime_type:
            typeof req.body.mime_type === "string" && req.body.mime_type.length <= 80
              ? req.body.mime_type
              : "audio/webm",
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        res.status(502).json({
          ok: false,
          code: "DESKTOP_VOICE_TRANSCRIBE_FAILED",
          error: err instanceof Error ? err.message : "Voice transcription failed.",
        });
      }
    },
  );

  app.post(
    "/api/v1/desktop/device/voice/speak",
    deviceAuth,
    async (req: AuthedRequest, res: Response) => {
      if (!voice) {
        res.status(503).json({
          ok: false,
          code: "DESKTOP_VOICE_NOT_CONFIGURED",
          error: "The local voice worker is not configured.",
        });
        return;
      }
      const text =
        isPlainObject(req.body) && typeof req.body.text === "string" ? req.body.text.trim() : "";
      if (text.length < 1 || text.length > 4_000) {
        res.status(400).json({
          ok: false,
          code: "DESKTOP_INVALID_TEXT",
          error: "text must be 1-4000 characters.",
        });
        return;
      }
      try {
        res.json({ ok: true, data: await voice.speak(text) });
      } catch (err) {
        res.status(502).json({
          ok: false,
          code: "DESKTOP_VOICE_SPEAK_FAILED",
          error: err instanceof Error ? err.message : "Voice synthesis failed.",
        });
      }
    },
  );

  app.get("/api/v1/desktop/device/next", deviceAuth, (req: AuthedRequest, res: Response) => {
    sendOutcome(res, desktop.claimNextAction(deviceContext(req)));
  });

  app.post(
    "/api/v1/desktop/device/actions/:actionId/confirm",
    deviceAuth,
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        desktop.confirmAction(deviceContext(req), routeParam(req.params.actionId), {
          confirmed: isPlainObject(req.body) && req.body.confirmed === true,
          evidence:
            isPlainObject(req.body) && Array.isArray(req.body.evidence)
              ? (req.body.evidence as string[])
              : undefined,
        }),
      );
    },
  );

  app.post(
    "/api/v1/desktop/device/actions/:actionId/result",
    deviceAuth,
    (req: AuthedRequest, res: Response) => {
      if (
        !isPlainObject(req.body) ||
        (req.body.status !== "completed" && req.body.status !== "failed")
      ) {
        res.status(400).json({
          ok: false,
          code: "DESKTOP_RESULT_INVALID",
          error: "status must be completed or failed.",
        });
        return;
      }
      const input: DesktopResultInput = {
        status: req.body.status,
        result: isPlainObject(req.body.result) ? req.body.result : undefined,
        evidence: Array.isArray(req.body.evidence) ? (req.body.evidence as string[]) : [],
        failure_code: typeof req.body.failure_code === "string" ? req.body.failure_code : undefined,
      };
      sendOutcome(res, desktop.reportResult(deviceContext(req), routeParam(req.params.actionId), input));
    },
  );

  app.post("/api/v1/desktop/device/heartbeat", deviceAuth, (req: AuthedRequest, res: Response) => {
    const sessionId =
      isPlainObject(req.body) && typeof req.body.session_id === "string" ? req.body.session_id : "";
    if (!sessionId) {
      res.status(400).json({
        ok: false,
        code: "DESKTOP_SESSION_REQUIRED",
        error: "session_id is required.",
      });
      return;
    }
    sendOutcome(res, desktop.heartbeat(deviceContext(req), sessionId));
  });

  app.post(
    "/api/v1/desktop/device/emergency-stop",
    deviceAuth,
    (req: AuthedRequest, res: Response) => {
      const sessionId =
        isPlainObject(req.body) && typeof req.body.session_id === "string"
          ? req.body.session_id
          : "";
      if (!sessionId) {
        res.status(400).json({
          ok: false,
          code: "DESKTOP_SESSION_REQUIRED",
          error: "session_id is required.",
        });
        return;
      }
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === "string"
          ? req.body.reason
          : "Desktop emergency stop hotkey.";
      sendOutcome(res, desktop.emergencyStop(deviceContext(req), sessionId, reason));
    },
  );
}
