import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";

import express from "express";

import { VoiceService, validateVoiceWorkerUrl } from "../voice/index.ts";
import { registerVoiceRoutes } from "../server/voice-routes.ts";

const TOKEN = "voice-test-token";
const OWNER = "owner_voice";

async function fakeVoiceWorker(): Promise<{
  url: string;
  calls: Array<{ path: string; token: string | undefined; body: Record<string, unknown> }>;
  close(): Promise<void>;
}> {
  const calls: Array<{ path: string; token: string | undefined; body: Record<string, unknown> }> =
    [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      calls.push({
        path: req.url ?? "",
        token: req.headers["x-tejaura-worker-token"] as string | undefined,
        body,
      });
      if (req.headers["x-tejaura-worker-token"] !== TOKEN) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, code: "UNAUTHORIZED", error: "bad token" }));
        return;
      }
      if (req.url === "/internal/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ ok: true, mode: "mock", stt_configured: true, tts_configured: true }),
        );
        return;
      }
      if (req.url === "/internal/stt") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, text: "hello owner", language: "en" }));
        return;
      }
      if (req.url === "/internal/tts") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, audio_base64: "UklGRg==", mime_type: "audio/wav" }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: "NOT_FOUND", error: "missing" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake worker did not bind");
  return {
    url: `http://127.0.0.1:${address.port}`,
    calls,
    async close() {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

describe("Local voice worker integration", () => {
  it("validates worker URLs", () => {
    assert.equal(validateVoiceWorkerUrl("http://127.0.0.1:8766/"), "http://127.0.0.1:8766");
    assert.equal(validateVoiceWorkerUrl("https://voice.example.com"), "https://voice.example.com");
    assert.throws(() => validateVoiceWorkerUrl("http://voice.example.com"), /HTTPS/);
    assert.throws(
      () => validateVoiceWorkerUrl("https://user:pass@voice.example.com"),
      /credentials/,
    );
  });

  it("calls health, STT, and TTS with the worker token", async () => {
    const worker = await fakeVoiceWorker();
    try {
      const voice = new VoiceService({ baseUrl: worker.url, token: TOKEN });
      const health = await voice.health();
      assert.equal(health.ok, true);
      assert.equal(health.mode, "mock");

      const stt = await voice.transcribe({
        audio_base64: "YXVkaW8tYnl0ZXM=",
        mime_type: "audio/webm",
      });
      assert.equal(stt.text, "hello owner");
      const tts = await voice.speak("Hello owner");
      assert.equal(tts.mime_type, "audio/wav");
      assert.equal(
        worker.calls.every((call) => call.token === TOKEN),
        true,
      );
      assert.equal(
        worker.calls.find((call) => call.path === "/internal/stt")?.body.mime_type,
        "audio/webm",
      );
    } finally {
      await worker.close();
    }
  });

  it("reports a missing worker token without calling the network", async () => {
    const voice = new VoiceService({ baseUrl: "http://127.0.0.1:8766", token: "" });
    const health = await voice.health();
    assert.equal(health.ok, false);
    assert.equal(health.error, "VOICE_WORKER_NOT_CONFIGURED");
    await assert.rejects(() => voice.speak("hello"), /VOICE_WORKER_NOT_CONFIGURED/);
  });

  it("serves owner voice routes and rejects invalid input", async () => {
    const worker = await fakeVoiceWorker();
    const voice = new VoiceService({ baseUrl: worker.url, token: TOKEN });
    const app = express();
    app.use(express.json({ limit: "12mb" }));
    app.use((req, _res, next) => {
      (req as unknown as { tejauraSession: unknown }).tejauraSession = { owner_id: OWNER };
      next();
    });
    registerVoiceRoutes({
      app,
      requireOwnerAuth: () => (_req, _res, next) => next(),
      voice,
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("route server did not bind");
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const status = await fetch(`${base}/api/voice/status`);
      assert.equal(status.status, 200);
      assert.equal((await status.json()).data.voice.mode, "mock");

      const transcribed = await fetch(`${base}/api/voice/transcribe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audio_base64: "YXVkaW8tYnl0ZXM=", mime_type: "audio/webm" }),
      });
      assert.equal(transcribed.status, 200);
      assert.equal((await transcribed.json()).data.text, "hello owner");

      const invalid = await fetch(`${base}/api/voice/transcribe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ audio_base64: "short" }),
      });
      assert.equal(invalid.status, 400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await worker.close();
    }
  });
});
