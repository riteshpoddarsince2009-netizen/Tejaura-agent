import type { NextFunction, Request, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { VoiceService } from "../voice/index.ts";

type AuthedRequest = Request & { tejauraSession?: AuthenticatedSessionContext };

export interface VoiceRouteDependencies {
  app: import("express").Express;
  requireOwnerAuth: (
    permission: "governance:read" | "governance:write",
  ) => (req: AuthedRequest, res: Response, next: NextFunction) => void;
  voice: VoiceService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function statusFor(message: string): number {
  if (message.includes("NOT_CONFIGURED")) return 503;
  if (message.includes("TIMEOUT")) return 504;
  return 502;
}

export function registerVoiceRoutes(deps: VoiceRouteDependencies): void {
  const { app, requireOwnerAuth, voice } = deps;

  app.get(
    "/api/voice/status",
    requireOwnerAuth("governance:read"),
    async (_req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { voice: await voice.health() } });
    },
  );

  app.post(
    "/api/voice/transcribe",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      const audio = req.body.audio_base64;
      const mimeType = req.body.mime_type;
      if (typeof audio !== "string" || audio.length < 16 || audio.length > 16_000_000) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_AUDIO", error: "audio_base64 is required." });
        return;
      }
      try {
        const result = await voice.transcribe({
          audio_base64: audio,
          mime_type:
            typeof mimeType === "string" && mimeType.length <= 80 ? mimeType : "audio/webm",
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Voice transcription failed.";
        res
          .status(statusFor(message))
          .json({ ok: false, code: "VOICE_TRANSCRIBE_FAILED", error: message });
      }
    },
  );

  app.post(
    "/api/voice/speak",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
        return;
      }
      const text = typeof req.body.text === "string" ? req.body.text.trim() : "";
      if (text.length < 1 || text.length > 4_000) {
        res
          .status(400)
          .json({ ok: false, code: "INVALID_TEXT", error: "text must be 1-4000 characters." });
        return;
      }
      try {
        res.json({ ok: true, data: await voice.speak(text) });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Voice synthesis failed.";
        res
          .status(statusFor(message))
          .json({ ok: false, code: "VOICE_SPEAK_FAILED", error: message });
      }
    },
  );
}
