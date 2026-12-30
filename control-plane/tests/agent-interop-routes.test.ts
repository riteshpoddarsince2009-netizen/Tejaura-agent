import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import express from "express";

import systemConfig from "../../core/configuration/system.json" with { type: "json" };
import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  AgentInteropService,
  DelegationEngine,
  DelegationMessageExecutor,
  SqliteAgentMessageStore,
  SqliteDelegationStore,
  toDepartmentAgentDefinitions,
  type AgentMessageContext,
} from "../../agents/index.ts";
import { registerAgentInteropRoutes } from "../server/agent-interop-routes.ts";

const OWNER = "owner_interop_routes";
const cleanups: Array<() => void> = [];

async function startHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-interop-routes-"));
  const dbPath = path.join(dir, "interop.db");
  const now = new Date("2026-11-26T08:00:00.000Z");
  const clock = () => now;
  const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage(), clock });
  const delegationStore = new SqliteDelegationStore({ dbPath });
  const approvals = new ApprovalService({ designatedOwnerId: OWNER, auditLogger, clock });
  const engine = new DelegationEngine({
    store: delegationStore,
    agentDefinitions: toDepartmentAgentDefinitions(),
    approvals,
    auditLogger,
    systemConfig,
    clock,
    maxConcurrentTasks: 2,
    maxTotalTasksPerProject: 40,
  });
  const messageStore = new SqliteAgentMessageStore({ dbPath });
  delegationStore.createProject({
    project_id: "dproj_interop_routes",
    name: "Interop route test",
    objective: "Exercise owner-only interoperability routes.",
    context: {},
    allowed_agent_ids: ["ceo_strategy", "ui_designer"],
    owner_id: OWNER,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  });
  const interop = new AgentInteropService({
    store: messageStore,
    auditLogger,
    executor: new DelegationMessageExecutor({ engine }),
    taskLookup: (taskId) => {
      const task = engine.getTask(taskId);
      return task
        ? {
            task_id: task.task_id,
            project_id: task.project_id,
            agent_id: task.agent_id,
            status: task.status,
          }
        : null;
    },
    projectLookup: (projectId) => {
      const project = engine.getProject(projectId);
      return project
        ? {
            project_id: project.project_id,
            owner_id: project.owner_id,
            allowed_agent_ids: project.allowed_agent_ids,
          }
        : null;
    },
    approvalService: approvals,
    clock,
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.header("x-test-owner") === OWNER) {
      (req as express.Request & { tejauraSession: { owner_id: string } }).tejauraSession = {
        owner_id: OWNER,
      };
    }
    next();
  });
  const requireOwnerAuth =
    () => (req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (!(req as express.Request & { tejauraSession?: { owner_id: string } }).tejauraSession) {
        res
          .status(403)
          .json({ ok: false, code: "OWNER_AUTH_REQUIRED", error: "Owner auth required." });
        return;
      }
      next();
    };
  registerAgentInteropRoutes({ app, requireOwnerAuth, interop, store: messageStore });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const ceoCtx: AgentMessageContext = {
    actor: { id: "ceo", type: "agent", trusted_autonomy_level: "L3", trusted_authenticated: true },
    owner_id: OWNER,
    correlation_id: "corr_interop_routes",
  };
  cleanups.push(() => {
    server.close();
    messageStore.close();
    delegationStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { baseUrl, interop, messageStore, engine, ceoCtx };
}

async function jsonRequest(
  baseUrl: string,
  method: string,
  pathName: string,
  body?: unknown,
  authenticated = true,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${pathName}`, {
    method,
    headers: {
      ...(authenticated ? { "x-test-owner": OWNER } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

describe("Agent interoperability owner routes", () => {
  after(() => {
    for (const cleanup of cleanups) cleanup();
  });

  it("requires owner authentication for every route", async () => {
    const h = await startHarness();
    const response = await jsonRequest(
      h.baseUrl,
      "GET",
      "/api/interop/supervision",
      undefined,
      false,
    );
    assert.equal(response.status, 403);
    assert.equal(response.body.code, "OWNER_AUTH_REQUIRED");
  });

  it("lists messages, delivers a task, reports stats, and cancels a queued message", async () => {
    const h = await startHarness();
    const sent = h.interop.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_interop_routes",
      project_id: "dproj_interop_routes",
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:design",
        title: "Route design task",
        objective: "Produce a design specification through the HTTP route.",
        description: "Produce a design specification through the HTTP route.",
      },
    });
    assert.equal(sent.ok, true, sent.error);

    const listed = await jsonRequest(
      h.baseUrl,
      "GET",
      "/api/interop/messages?project_id=dproj_interop_routes",
    );
    assert.equal(listed.status, 200);
    const messages = (listed.body.data as { messages: Array<{ message_id: string }> }).messages;
    assert.equal(messages.length, 1);
    assert.equal(messages[0]!.message_id, sent.data!.message.message_id);

    const delivered = await jsonRequest(h.baseUrl, "POST", "/api/interop/deliver", { limit: 5 });
    assert.equal(delivered.status, 200);
    const delivery = (delivered.body.data as { delivery: { completed: number } }).delivery;
    assert.equal(delivery.completed, 1);

    const detail = await jsonRequest(
      h.baseUrl,
      "GET",
      `/api/interop/messages/${sent.data!.message.message_id}`,
    );
    assert.equal(detail.status, 200);
    const detailData = detail.body.data as {
      message: { delivery_status: string; linked_task_id: string };
      events: unknown[];
    };
    assert.equal(detailData.message.delivery_status, "completed");
    assert.ok(detailData.message.linked_task_id);
    assert.ok(detailData.events.length >= 3);

    const stats = await jsonRequest(
      h.baseUrl,
      "GET",
      "/api/interop/stats?project_id=dproj_interop_routes",
    );
    assert.equal(stats.status, 200);
    const statData = stats.body.data as { stats: { total: number } };
    assert.equal(statData.stats.total, 1);

    const second = h.interop.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_interop_routes_cancel",
      project_id: "dproj_interop_routes",
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:design",
        title: "Cancelled route design task",
        objective: "This task should be cancelled before delivery.",
        description: "This task should be cancelled before delivery.",
      },
    });
    assert.equal(second.ok, true, second.error);
    const cancelled = await jsonRequest(
      h.baseUrl,
      "POST",
      `/api/interop/messages/${second.data!.message.message_id}/cancel`,
      { reason: "Owner cancelled the route test." },
    );
    assert.equal(cancelled.status, 200);
    const cancelledMessage = h.interop.getMessage(
      {
        actor: {
          id: OWNER,
          type: "owner",
          trusted_autonomy_level: "L4",
          trusted_authenticated: true,
        },
        owner_id: OWNER,
        correlation_id: "c",
      },
      second.data!.message.message_id,
    );
    assert.equal(cancelledMessage?.delivery_status, "cancelled");

    const supervision = await jsonRequest(
      h.baseUrl,
      "GET",
      "/api/interop/supervision?project_id=dproj_interop_routes",
    );
    assert.equal(supervision.status, 200);
    const snapshot = supervision.body.data as { stats: { total: number }; conflicts: unknown[] };
    assert.equal(snapshot.stats.total, 2);
    assert.equal(snapshot.conflicts.length, 0);
  });
});
