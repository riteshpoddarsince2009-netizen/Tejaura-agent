import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";

import { OpenAiCompatibleLocalAdapter } from "../runtime/adapters/openai-compatible-adapter.ts";

describe("M3 — streaming inference", () => {
  let server: http.Server;
  let serverUrl = "";

  before(async () => {
    server = http.createServer((req, res) => {
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
        res.statusCode = 404;
        res.end("{}");
        return;
      }
      res.setHeader("Content-Type", "text/event-stream");
      res.write('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n');
      res.end("data: [DONE]\n\n");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Failed to bind mock server");
    serverUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it("streams tokens and reconstructs the final text from SSE chunks", async () => {
    const adapter = new OpenAiCompatibleLocalAdapter();
    const tokens: string[] = [];
    const result = await adapter.infer(serverUrl, {
      model_name: "local-stream",
      messages: [{ role: "user", content: "Say hello." }],
      stream: true,
      onToken: (token) => tokens.push(token),
    });

    assert.equal(result.ok, true);
    assert.deepEqual(tokens, ["Hel", "lo"]);
    assert.equal(result.output_text, "Hello");
    assert.equal(result.untrusted_model_output, true);
  });
});
