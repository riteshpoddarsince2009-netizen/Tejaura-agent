import type { Express, Request, Response } from "express";

import {
  parseDiscordInteraction,
  parseTelegramUpdate,
  parseVoiceTranscript,
  sendTelegramMessage,
  verifyDiscordSignature,
  verifyTelegramWebhookSecret,
  verifyVoiceToken,
} from "../connectors/index.ts";
import { WebhookReplayGuard } from "../connectors/index.ts";
import type { ConnectorService } from "../connectors/index.ts";

interface RawBodyRequest extends Request {
  rawBody?: string;
}

export interface WebhookRouteDependencies {
  app: Express;
  connectors: ConnectorService;
  replayGuard?: WebhookReplayGuard;
}

function sendConnectorOutcome(
  res: Response,
  outcome: Awaited<ReturnType<ConnectorService["handleInbound"]>>,
): void {
  if (!outcome.ok) {
    const status =
      outcome.code === "UNBOUND_CONNECTOR"
        ? 403
        : outcome.code === "SENSITIVE_MESSAGE_BLOCKED"
          ? 422
          : 400;
    res.status(status).json({ ok: false, code: outcome.code, error: outcome.error });
    return;
  }
  res.status(200).json({ ok: true, data: outcome.data });
}

export function registerWebhookRoutes(deps: WebhookRouteDependencies): void {
  const { app, connectors } = deps;
  const replayGuard = deps.replayGuard ?? new WebhookReplayGuard();

  app.post("/api/webhooks/telegram", async (req: Request, res: Response) => {
    const secret = process.env.TEJAURA_TELEGRAM_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({
        ok: false,
        code: "WEBHOOK_NOT_CONFIGURED",
        error: "Telegram webhook secret is not configured.",
      });
      return;
    }
    if (!verifyTelegramWebhookSecret(secret, req.get("x-telegram-bot-api-secret-token") ?? "")) {
      res
        .status(401)
        .json({ ok: false, code: "INVALID_WEBHOOK_SECRET", error: "Invalid webhook secret." });
      return;
    }
    const update = parseTelegramUpdate(JSON.stringify(req.body ?? {}));
    if (!update) {
      res
        .status(400)
        .json({ ok: false, code: "INVALID_TELEGRAM_UPDATE", error: "Update payload is invalid." });
      return;
    }
    const replayKey = update.update_id === null ? null : `telegram:${update.update_id}`;
    if (replayKey && !replayGuard.begin(replayKey)) {
      res.status(200).json({ ok: true, data: { duplicate: true } });
      return;
    }
    const outcome = await connectors.handleInbound({
      connector: "telegram",
      external_chat_id: update.external_chat_id,
      text: update.text,
      correlation_id: `corr_telegram_${update.update_id ?? Date.now()}`,
    });
    if (!outcome.ok && replayKey) replayGuard.release(replayKey);
    if (outcome.ok) {
      const botToken = process.env.TEJAURA_TELEGRAM_BOT_TOKEN?.trim();
      if (botToken) {
        const sent = await sendTelegramMessage({
          bot_token: botToken,
          chat_id: update.external_chat_id,
          text: outcome.data.reply,
        });
        if (!sent.ok) console.error("[TEJAURA] Telegram reply failed:", sent.error);
      }
    }
    sendConnectorOutcome(res, outcome);
  });

  app.post("/api/webhooks/voice", async (req: Request, res: Response) => {
    const token = process.env.TEJAURA_VOICE_WEBHOOK_TOKEN?.trim();
    if (!token) {
      res.status(503).json({
        ok: false,
        code: "WEBHOOK_NOT_CONFIGURED",
        error: "Voice webhook token is not configured.",
      });
      return;
    }
    const supplied = (req.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!verifyVoiceToken(token, supplied)) {
      res
        .status(401)
        .json({ ok: false, code: "INVALID_WEBHOOK_TOKEN", error: "Invalid webhook token." });
      return;
    }
    const transcript = parseVoiceTranscript(JSON.stringify(req.body ?? {}));
    if (!transcript) {
      res
        .status(400)
        .json({
          ok: false,
          code: "INVALID_VOICE_PAYLOAD",
          error: "Transcript payload is invalid.",
        });
      return;
    }
    sendConnectorOutcome(
      res,
      await connectors.handleInbound({
        connector: "voice",
        external_chat_id: transcript.external_chat_id,
        text: transcript.text,
        correlation_id: `corr_voice_${transcript.external_chat_id}`,
      }),
    );
  });

  app.post("/api/webhooks/discord", async (req: RawBodyRequest, res: Response) => {
    const publicKey = process.env.TEJAURA_DISCORD_PUBLIC_KEY?.trim();
    if (!publicKey) {
      res.status(503).json({
        ok: false,
        code: "WEBHOOK_NOT_CONFIGURED",
        error: "Discord public key is not configured.",
      });
      return;
    }
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});
    if (
      !verifyDiscordSignature({
        raw_body: rawBody,
        signature: req.get("x-signature-ed25519") ?? "",
        timestamp: req.get("x-signature-timestamp") ?? "",
        public_key: publicKey,
        now_ms: Date.now(),
      })
    ) {
      res
        .status(401)
        .json({
          ok: false,
          code: "INVALID_DISCORD_SIGNATURE",
          error: "Invalid request signature.",
        });
      return;
    }
    if ((req.body as { type?: number } | undefined)?.type === 1) {
      res.status(200).json({ type: 1 });
      return;
    }
    const interaction = parseDiscordInteraction(rawBody);
    if (!interaction) {
      res
        .status(400)
        .json({
          ok: false,
          code: "INVALID_DISCORD_PAYLOAD",
          error: "Interaction payload is invalid.",
        });
      return;
    }
    const replayKey =
      interaction.interaction_id === null ? null : `discord:${interaction.interaction_id}`;
    if (replayKey && !replayGuard.begin(replayKey)) {
      res.status(200).json({
        type: 4,
        data: { content: "Already handled.", flags: 64 },
      });
      return;
    }
    const outcome = await connectors.handleInbound({
      connector: "discord",
      external_chat_id: interaction.external_chat_id,
      text: interaction.text,
      correlation_id: `corr_discord_${interaction.interaction_id ?? Date.now()}`,
    });
    if (!outcome.ok) {
      if (replayKey) replayGuard.release(replayKey);
      sendConnectorOutcome(res, outcome);
      return;
    }
    res.status(200).json({
      type: 4,
      data: { content: outcome.data.reply, flags: 64 },
    });
  });
}
