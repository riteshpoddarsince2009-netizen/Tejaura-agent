import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import express, { type Request } from "express";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { ConnectorService, SqliteConnectorStore } from "../connectors/index.ts";
import { registerWebhookRoutes } from "../server/webhook-routes.ts";

const OWNER = "owner_webhooks";
const cleanups: Array<() => void | Promise<void>> = [];
const envKeys = [
  "TEJAURA_TELEGRAM_WEBHOOK_SECRET",
  "TEJAURA_VOICE_WEBHOOK_TOKEN",
  "TEJAURA_DISCORD_PUBLIC_KEY",
] as const;
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

async function startHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-webhooks-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteConnectorStore({ dbPath: path.join(dir, "connectors.db") });
  cleanups.push(() => store.close());
  const clock = () => new Date("2026-11-22T20:00:00.000Z");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_webhook_${++n}`;
    })(),
  });
  const connectors = new ConnectorService({
    store,
    auditLogger,
    dispatcher: async (input) => ({
      reply: `handled: ${input.text}`,
      status: "ok",
      run_id: "run_1",
    }),
    clock,
  });
  const app = express();
  app.use(
    express.json({
      verify: (req, _res, buffer) => {
        (req as Request & { rawBody?: string }).rawBody = buffer.toString("utf8");
      },
    }),
  );
  registerWebhookRoutes({ app, connectors });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Failed to bind webhook test server.");
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { baseUrl: `http://127.0.0.1:${address.port}`, connectors };
}

function ownerCtx() {
  return {
    actor: { id: OWNER, type: "owner" as const },
    owner_id: OWNER,
    correlation_id: "corr_webhook_test",
  };
}

async function bind(
  connectors: ConnectorService,
  connector: "telegram" | "discord" | "voice",
  chatId: string,
) {
  const issued = connectors.issueBindingCode(ownerCtx(), { connector, external_chat_id: chatId });
  if (!issued.ok) throw new Error(issued.error);
  assert.equal(issued.ok, true);
  const bound = connectors.bind(connector, chatId, issued.data.binding_code);
  assert.equal(bound.ok, true);
}

async function post(
  baseUrl: string,
  pathname: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

describe("Connector webhook routes", () => {
  it("rejects unconfigured and unauthenticated Telegram webhooks", async () => {
    const h = await startHarness();
    delete process.env.TEJAURA_TELEGRAM_WEBHOOK_SECRET;
    const unconfigured = await post(h.baseUrl, "/api/webhooks/telegram", {});
    assert.equal(unconfigured.status, 503);

    process.env.TEJAURA_TELEGRAM_WEBHOOK_SECRET = "telegram-secret";
    const unauthorized = await post(h.baseUrl, "/api/webhooks/telegram", {});
    assert.equal(unauthorized.status, 401);
  });

  it("accepts a verified Telegram update for a bound chat", async () => {
    const h = await startHarness();
    process.env.TEJAURA_TELEGRAM_WEBHOOK_SECRET = "telegram-secret";
    await bind(h.connectors, "telegram", "42");
    const response = await post(
      h.baseUrl,
      "/api/webhooks/telegram",
      { update_id: 7, message: { chat: { id: 42 }, text: "status?" } },
      { "x-telegram-bot-api-secret-token": "telegram-secret" },
    );
    assert.equal(response.status, 200);
    assert.equal((response.json.data as { reply: string }).reply, "handled: status?");

    const duplicate = await post(
      h.baseUrl,
      "/api/webhooks/telegram",
      { update_id: 7, message: { chat: { id: 42 }, text: "status?" } },
      { "x-telegram-bot-api-secret-token": "telegram-secret" },
    );
    assert.equal(duplicate.status, 200);
    assert.equal((duplicate.json.data as { duplicate: boolean }).duplicate, true);
  });

  it("verifies Discord signatures and answers PING and interactions", async () => {
    const h = await startHarness();
    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
    process.env.TEJAURA_DISCORD_PUBLIC_KEY = publicKey
      .export({ format: "der", type: "spki" })
      .toString("hex");
    await bind(h.connectors, "discord", "channel_1");

    const timestamp = String(Math.floor(Date.now() / 1_000));
    const pingBody = JSON.stringify({ id: "1", type: 1 });
    const pingSignature = crypto
      .sign(null, Buffer.from(`${timestamp}${pingBody}`), privateKey)
      .toString("hex");
    const ping = await post(h.baseUrl, "/api/webhooks/discord", JSON.parse(pingBody), {
      "x-signature-ed25519": pingSignature,
      "x-signature-timestamp": timestamp,
    });
    assert.equal(ping.status, 200);
    assert.equal(ping.json.type, 1);

    const interactionBody = JSON.stringify({
      id: "2",
      channel_id: "channel_1",
      data: { options: [{ name: "text", value: "hello" }] },
    });
    const interactionSignature = crypto
      .sign(null, Buffer.from(`${timestamp}${interactionBody}`), privateKey)
      .toString("hex");
    const interaction = await post(
      h.baseUrl,
      "/api/webhooks/discord",
      JSON.parse(interactionBody),
      {
        "x-signature-ed25519": interactionSignature,
        "x-signature-timestamp": timestamp,
      },
    );
    assert.equal(interaction.status, 200);
    assert.equal(interaction.json.type, 4);
    assert.equal((interaction.json.data as { content: string }).content, "handled: hello");

    const duplicateInteraction = await post(
      h.baseUrl,
      "/api/webhooks/discord",
      JSON.parse(interactionBody),
      {
        "x-signature-ed25519": interactionSignature,
        "x-signature-timestamp": timestamp,
      },
    );
    assert.equal(duplicateInteraction.status, 200);
    assert.equal(
      (duplicateInteraction.json.data as { content: string }).content,
      "Already handled.",
    );

    const staleTimestamp = String(Math.floor(Date.now() / 1_000) - 301);
    const staleSignature = crypto
      .sign(null, Buffer.from(`${staleTimestamp}${pingBody}`), privateKey)
      .toString("hex");
    const stale = await post(h.baseUrl, "/api/webhooks/discord", JSON.parse(pingBody), {
      "x-signature-ed25519": staleSignature,
      "x-signature-timestamp": staleTimestamp,
    });
    assert.equal(stale.status, 401);
  });

  it("requires the voice bearer token and accepts transcript-only payloads", async () => {
    const h = await startHarness();
    process.env.TEJAURA_VOICE_WEBHOOK_TOKEN = "voice-token";
    await bind(h.connectors, "voice", "call_1");
    const unauthorized = await post(h.baseUrl, "/api/webhooks/voice", {
      call_id: "call_1",
      transcript: "hello",
    });
    assert.equal(unauthorized.status, 401);

    const accepted = await post(
      h.baseUrl,
      "/api/webhooks/voice",
      { call_id: "call_1", transcript: "hello" },
      { authorization: "Bearer voice-token" },
    );
    assert.equal(accepted.status, 200);
  });
});

after(async () => {
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  for (const cleanup of cleanups.reverse()) await cleanup();
});
