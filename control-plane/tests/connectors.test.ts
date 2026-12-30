import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  ConnectorService,
  SqliteConnectorStore,
  sendTelegramMessage,
  parseDiscordInteraction,
  parseTelegramUpdate,
  parseVoiceTranscript,
  verifyDiscordSignature,
  verifyTelegramWebhookSecret,
  verifyVoiceToken,
} from "../connectors/index.ts";

const OWNER = "owner_connectors";
const cleanups: Array<() => void> = [];

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-connectors-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteConnectorStore({ dbPath: path.join(dir, "connectors.db") });
  cleanups.push(() => store.close());
  let nowMs = Date.parse("2026-11-22T18:00:00.000Z");
  const clock = () => new Date(nowMs);
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_connector_${++n}`;
    })(),
  });
  const dispatched: string[] = [];
  const service = new ConnectorService({
    store,
    auditLogger,
    dispatcher: async (input) => {
      dispatched.push(input.text);
      return { reply: "Handled.", status: "ok", run_id: "run_connector" };
    },
    clock,
  });
  return {
    service,
    dispatched,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_connector_owner",
};

const agentCtx = {
  actor: { id: "agent_connector", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_connector_agent",
};

describe("Connectors", () => {
  it("requires the owner to issue a binding and a one-time code to activate it", async () => {
    const h = harness();
    const denied = h.service.issueBindingCode(agentCtx, {
      connector: "telegram",
      external_chat_id: "chat_1",
    });
    assert.equal(denied.ok, false);

    const issued = h.service.issueBindingCode(ownerCtx, {
      connector: "telegram",
      external_chat_id: "chat_1",
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const unbound = await h.service.handleInbound({
      connector: "telegram",
      external_chat_id: "chat_1",
      text: "hello",
      correlation_id: "corr_unbound",
    });
    assert.equal(unbound.ok, false);

    const wrong = h.service.bind("telegram", "chat_1", "wrong-code");
    assert.equal(wrong.ok, false);
    const bound = h.service.bind("telegram", "chat_1", issued.data.binding_code);
    assert.equal(bound.ok, true);

    const handled = await h.service.handleInbound({
      connector: "telegram",
      external_chat_id: "chat_1",
      text: "what is the status?",
      correlation_id: "corr_bound",
    });
    assert.equal(handled.ok, true);
    if (!handled.ok) return;
    assert.equal(handled.data.status, "ok");
    assert.deepEqual(h.dispatched, ["what is the status?"]);

    const replay = h.service.bind("telegram", "chat_1", issued.data.binding_code);
    assert.equal(replay.ok, false);
  });

  it("binds an unbound chat from a one-time code sent through the connector", async () => {
    const h = harness();
    const issued = h.service.issueBindingCode(ownerCtx, {
      connector: "telegram",
      external_chat_id: "chat_inbound_bind",
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;

    const bound = await h.service.handleInbound({
      connector: "telegram",
      external_chat_id: "chat_inbound_bind",
      text: `/bind ${issued.data.binding_code}`,
      correlation_id: "corr_inbound_bind",
    });
    assert.equal(bound.ok, true);
    if (!bound.ok) return;
    assert.equal(bound.data.status, "ok");
    assert.match(bound.data.reply, /bound/i);
    assert.equal(h.dispatched.length, 0);

    const handled = await h.service.handleInbound({
      connector: "telegram",
      external_chat_id: "chat_inbound_bind",
      text: "status please",
      correlation_id: "corr_after_bind",
    });
    assert.equal(handled.ok, true);
    assert.deepEqual(h.dispatched, ["status please"]);
  });

  it("rejects binding codes after ten minutes", () => {
    const h = harness();
    const issued = h.service.issueBindingCode(ownerCtx, {
      connector: "discord",
      external_chat_id: "channel_expired",
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;
    h.advance(10 * 60 * 1000 + 1);
    const bound = h.service.bind("discord", "channel_expired", issued.data.binding_code);
    assert.equal(bound.ok, false);
    if (bound.ok) return;
    assert.equal(bound.code, "BINDING_EXPIRED");
  });

  it("blocks sensitive inbound messages before dispatch", async () => {
    const h = harness();
    const issued = h.service.issueBindingCode(ownerCtx, {
      connector: "discord",
      external_chat_id: "channel_1",
    });
    assert.equal(issued.ok, true);
    if (!issued.ok) return;
    h.service.bind("discord", "channel_1", issued.data.binding_code);
    const result = await h.service.handleInbound({
      connector: "discord",
      external_chat_id: "channel_1",
      text: "my card is 4111 1111 1111 1111",
      correlation_id: "corr_sensitive",
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "SENSITIVE_MESSAGE_BLOCKED");
    assert.equal(h.dispatched.length, 0);
  });

  it("sends Telegram replies without exposing the bot token", async () => {
    let captured: { url: string; body: string } | null = null;
    const sent = await sendTelegramMessage({
      bot_token: "bot-token-for-test",
      chat_id: "42",
      text: "Hello owner",
      fetchImpl: async (url, init) => {
        captured = { url: String(url), body: String(init?.body ?? "") };
        return new Response("{}", { status: 200 });
      },
    });
    assert.deepEqual(sent, { ok: true });
    assert.match(captured!.url, /sendMessage$/);
    assert.match(captured!.url, /bot-token-for-test/);
    assert.equal(JSON.parse(captured!.body).chat_id, "42");

    const missing = await sendTelegramMessage({
      bot_token: "",
      chat_id: "42",
      text: "Hello owner",
    });
    assert.equal(missing.ok, false);
  });

  it("verifies webhook secrets and Ed25519 Discord signatures", () => {
    assert.equal(verifyTelegramWebhookSecret("secret", "secret"), true);
    assert.equal(verifyTelegramWebhookSecret("secret", "other"), false);
    assert.equal(verifyVoiceToken("token", "token"), true);

    const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
    const publicHex = publicKey.export({ format: "der", type: "spki" }).toString("hex");
    const nowMs = Date.now();
    const timestamp = String(Math.floor(nowMs / 1_000));
    const body = JSON.stringify({ id: "1", channel_id: "2" });
    const signature = crypto
      .sign(null, Buffer.from(`${timestamp}${body}`), privateKey)
      .toString("hex");
    assert.equal(
      verifyDiscordSignature({
        raw_body: body,
        signature,
        timestamp,
        public_key: publicHex,
        now_ms: nowMs,
      }),
      true,
    );
    assert.equal(
      verifyDiscordSignature({
        raw_body: `${body} `,
        signature,
        timestamp,
        public_key: publicHex,
        now_ms: nowMs,
      }),
      false,
    );
    assert.equal(
      verifyDiscordSignature({
        raw_body: body,
        signature,
        timestamp,
        public_key: publicHex,
        now_ms: nowMs + 301_000,
      }),
      false,
    );
  });

  it("parses Telegram, Discord, and voice payloads without trusting raw audio", () => {
    assert.deepEqual(
      parseTelegramUpdate('{"update_id":7,"message":{"chat":{"id":42},"text":"hi"}}'),
      {
        external_chat_id: "42",
        text: "hi",
        update_id: 7,
      },
    );
    assert.deepEqual(
      parseDiscordInteraction(
        '{"id":"i1","channel_id":"c1","data":{"options":[{"name":"text","value":"hello"}]}}',
      ),
      { external_chat_id: "c1", text: "hello", interaction_id: "i1" },
    );
    assert.deepEqual(parseVoiceTranscript('{"call_id":"call_1","transcript":"hello"}'), {
      external_chat_id: "call_1",
      text: "hello",
    });
    assert.equal(parseTelegramUpdate("not json"), null);
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
