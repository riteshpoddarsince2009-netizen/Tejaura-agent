import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import express from "express";

import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { McpClient, McpRegistry, validateMcpUrl } from "../mcp/index.ts";
import { registerMcpRoutes } from "../server/mcp-routes.ts";
import { SqliteToolStore, ToolGateway, type ToolExecutor } from "../tools/index.ts";

const OWNER = "owner_mcp";
const cleanups: Array<() => void> = [];

interface FakeMcpServer {
  url: string;
  calls: Array<{
    method: string;
    headers: http.IncomingHttpHeaders;
    body: Record<string, unknown>;
  }>;
  setTools(
    tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>,
  ): void;
  close(): Promise<void>;
}

async function fakeMcpServer(): Promise<FakeMcpServer> {
  let tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> = [
    {
      name: "echo",
      description: "Echo arguments back.",
      inputSchema: {
        type: "object",
        additionalProperties: true,
        properties: { text: { type: "string" } },
      },
    },
  ];
  const calls: FakeMcpServer["calls"] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      calls.push({ method: String(body.method), headers: req.headers, body });
      if (body.method === "notifications/initialized") {
        res.writeHead(202).end();
        return;
      }
      const id = body.id as number;
      let result: Record<string, unknown>;
      if (body.method === "initialize") {
        res.setHeader("Mcp-Session-Id", "session_test_1");
        result = {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "fake-mcp", version: "1.0.0" },
        };
      } else if (body.method === "tools/list") {
        result = { tools };
      } else if (body.method === "tools/call") {
        const params = body.params as Record<string, unknown>;
        result = {
          content: [
            {
              type: "text",
              text: JSON.stringify({ tool: params.name, arguments: params.arguments }),
            },
          ],
          isError: false,
        };
      } else {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: "unknown method" },
          }),
        );
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fake server did not bind");
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    calls,
    setTools(next) {
      tools = next;
    },
    async close() {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    },
  };
}

function harness(options: { secret?: string | null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-mcp-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = () => new Date("2026-11-22T18:00:00.000Z");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_mcp_${++n}`;
    })(),
  });
  const toolStore = new SqliteToolStore({ dbPath: path.join(dir, "tools.db") });
  cleanups.push(() => toolStore.close());
  const executors: Record<string, ToolExecutor> = {};
  const registry = new McpRegistry({
    filePath: path.join(dir, "mcp-servers.json"),
    secretResolver: (key) => (key === "MCP_TOKEN" ? (options.secret ?? null) : null),
    toolStore,
    toolGateway: {
      registerExecutor: (name, executor) => {
        executors[name] = executor;
      },
    },
    auditLogger,
    clock,
  });
  return { dir, clock, auditLogger, toolStore, executors, registry };
}

describe("MCP client and registry", () => {
  it("validates MCP URLs and blocks unsafe endpoints", () => {
    assert.equal(validateMcpUrl("https://mcp.example.com/rpc"), "https://mcp.example.com/rpc");
    assert.equal(validateMcpUrl("http://127.0.0.1:8787/mcp"), "http://127.0.0.1:8787/mcp");
    assert.throws(() => validateMcpUrl("http://mcp.example.com/rpc"), /HTTPS/);
    assert.throws(() => validateMcpUrl("https://user:pass@mcp.example.com/rpc"), /credentials/);
    assert.throws(() => validateMcpUrl("https://169.254.169.254/latest"), /metadata/);
  });

  it("discovers tools, persists the server, and registers gateway executors", async () => {
    const server = await fakeMcpServer();
    try {
      const h = harness();
      const registered = await h.registry.register(OWNER, {
        name: "Fake Tools",
        url: server.url,
      });
      assert.equal(registered.tool_count, 1);
      assert.equal(registered.tools[0]?.name, "echo");
      const gatewayName = registered.tools[0]!.gateway_name;
      assert.match(gatewayName, /^mcp__fake_tools_[a-f0-9]{6}__echo$/);
      assert.ok(h.executors[gatewayName]);
      assert.ok(h.toolStore.getTool(gatewayName));

      const initialized = server.calls.find((call) => call.method === "initialize");
      assert.ok(initialized);
      assert.equal(initialized.headers["mcp-protocol-version"], "2025-06-18");
      const listCall = server.calls.find((call) => call.method === "tools/list");
      assert.equal(listCall?.headers["mcp-session-id"], "session_test_1");

      const result = await h.executors[gatewayName]!.execute(
        { text: "hello" },
        {
          tool: h.toolStore.getTool(gatewayName)!,
          request: {
            run_id: null,
            tool_name: gatewayName,
            args: { text: "hello" },
            actor: {
              id: "agent_runtime",
              type: "agent",
              trusted_autonomy_level: "L3",
            },
            owner_id: OWNER,
            correlation_id: "corr_mcp",
          },
          workspace_root: h.dir,
        },
      );
      assert.equal(
        (result.content as Array<{ text: string }>)[0]?.text,
        '{"tool":"echo","arguments":{"text":"hello"}}',
      );
    } finally {
      await server.close();
    }
  });

  it("uses the vault token as a bearer header and never persists the token", async () => {
    const server = await fakeMcpServer();
    try {
      const h = harness({ secret: "super-secret-mcp-token" });
      await h.registry.register(OWNER, {
        name: "Authed Tools",
        url: server.url,
        auth_secret_key: "MCP_TOKEN",
      });
      const initialized = server.calls.find((call) => call.method === "initialize");
      assert.equal(initialized?.headers.authorization, "Bearer super-secret-mcp-token");
      const persisted = fs.readFileSync(path.join(h.dir, "mcp-servers.json"), "utf8");
      assert.equal(persisted.includes("super-secret-mcp-token"), false);
      assert.equal(persisted.includes("MCP_TOKEN"), true);
    } finally {
      await server.close();
    }
  });

  it("refreshes tools and disables them on removal", async () => {
    const server = await fakeMcpServer();
    try {
      const h = harness();
      const registered = await h.registry.register(OWNER, {
        name: "Changing Tools",
        url: server.url,
      });
      server.setTools([
        {
          name: "new_tool",
          description: "A new tool.",
          inputSchema: { type: "object", additionalProperties: true },
        },
      ]);
      const refreshed = await h.registry.refresh(OWNER, registered.server_id);
      assert.equal(refreshed.tools[0]?.name, "new_tool");
      const gatewayName = refreshed.tools[0]!.gateway_name;
      assert.equal(h.toolStore.getTool(gatewayName)?.enabled, true);

      h.registry.remove(OWNER, registered.server_id);
      assert.equal(h.toolStore.getTool(gatewayName)?.enabled, false);
      assert.equal(h.registry.list(OWNER).length, 0);
    } finally {
      await server.close();
    }
  });

  it("serves owner MCP server routes", async () => {
    const server = await fakeMcpServer();
    const h = harness();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { tejauraSession: unknown }).tejauraSession = { owner_id: OWNER };
      next();
    });
    registerMcpRoutes({
      app,
      requireOwnerAuth: () => (_req, _res, next) => next(),
      registry: h.registry,
    });
    const httpServer = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => httpServer.once("listening", () => resolve()));
    const address = httpServer.address();
    if (!address || typeof address === "string") throw new Error("route server did not bind");
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const empty = await fetch(`${base}/api/mcp/servers`);
      assert.equal(empty.status, 200);
      assert.deepEqual((await empty.json()).data.servers, []);

      const created = await fetch(`${base}/api/mcp/servers`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Route Tools", url: server.url }),
      });
      assert.equal(created.status, 201);
      const createdBody = await created.json();
      assert.equal(createdBody.data.server.tool_count, 1);

      const listed = await fetch(`${base}/api/mcp/servers`);
      assert.equal((await listed.json()).data.servers.length, 1);

      const removed = await fetch(`${base}/api/mcp/servers/${createdBody.data.server.server_id}`, {
        method: "DELETE",
      });
      assert.equal(removed.status, 200);
      assert.equal((await removed.json()).data.removed, true);
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await server.close();
    }
  });

  it("keeps MCP tool calls behind the gateway approval gate", async () => {
    const server = await fakeMcpServer();
    try {
      const h = harness();
      const registered = await h.registry.register(OWNER, {
        name: "Approval Tools",
        url: server.url,
      });
      const gatewayName = registered.tools[0]!.gateway_name;
      const approvals = new ApprovalService({
        designatedOwnerId: OWNER,
        auditLogger: h.auditLogger,
        clock: h.clock,
      });
      const gateway = new ToolGateway({
        store: h.toolStore,
        approvals,
        auditLogger: h.auditLogger,
        systemConfig: {},
        executors: h.executors,
        workspaceRoot: h.dir,
        clock: h.clock,
      });
      const result = await gateway.execute({
        run_id: "run_mcp_approval",
        tool_name: gatewayName,
        args: { text: "hello" },
        actor: { id: "agent_runtime", type: "agent", trusted_autonomy_level: "L3" },
        owner_id: OWNER,
        environment: "local",
        correlation_id: "corr_mcp_approval",
      });
      assert.equal(result.status, "approval_required");
      assert.ok(result.approval_id);
    } finally {
      await server.close();
    }
  });
});

after(async () => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
