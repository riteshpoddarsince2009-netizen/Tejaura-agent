import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import express from "express";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { DecisionService, SqliteDecisionStore } from "../decisions/index.ts";
import { DomainPackService, SqliteDomainPackStore } from "../domains/index.ts";
import { OperatingModeService, SqliteOperatingModeStore } from "../modes/index.ts";
import { registerDomainRoutes } from "../server/domain-routes.ts";

const OWNER = "owner_domain_routes";
const cleanups: Array<() => void> = [];
let baseUrl = "";

async function call(method: string, url: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-domain-routes-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "routes.db");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
  const domainStore = new SqliteDomainPackStore({ dbPath });
  const modeStore = new SqliteOperatingModeStore({ dbPath });
  const decisionStore = new SqliteDecisionStore({ dbPath });
  cleanups.push(
    () => domainStore.close(),
    () => modeStore.close(),
    () => decisionStore.close(),
  );
  const domains = new DomainPackService({
    store: domainStore,
    auditLogger,
    packs: [
      {
        id: "marketing",
        name: "Marketing",
        version: "1.0.0",
        departments: ["marketing"],
        required_connections: ["x"],
        tools: [{ tool_id: "content.read", risk_level: "low", permission_scope: "content:read" }],
        policies: [
          { policy_id: "marketing.publish", action: "content:publish", requires_approval: true },
        ],
        playbooks: ["content-calendar"],
        brief_extension: { keys: ["tone_rules"] },
        kpis: [{ metric_id: "marketing.ctr", unit: "percent", source_required: true }],
        views: [{ view_id: "marketing-overview", title: "Marketing" }],
        migrations: [],
      },
    ],
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
  const modes = new OperatingModeService({ store: modeStore, auditLogger, domains });
  const decisions = new DecisionService({ store: decisionStore, auditLogger });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { tejauraSession: unknown }).tejauraSession = {
      session_id: "sess_domain_routes",
      owner_id: OWNER,
      toPolicyActor: () => ({ id: OWNER, type: "owner", trusted_autonomy_level: "L4" }),
    };
    (req as unknown as { tejauraCorrelationId: string }).tejauraCorrelationId =
      "corr_domain_routes";
    next();
  });
  registerDomainRoutes({
    app,
    requireOwnerAuth: () => (_req, _res, next) => next(),
    domains,
    modes,
    decisions,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port.");
  baseUrl = `http://127.0.0.1:${address.port}`;
  cleanups.push(() => server.close());
});

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 18 domain routes", () => {
  it("installs, enables, and lists a pack", async () => {
    const empty = await call("GET", "/api/v1/domains");
    assert.equal(empty.status, 200);
    assert.equal((empty.json.data as { domains: unknown[] }).domains.length, 0);
    const catalog = await call("GET", "/api/v1/domains/catalog");
    assert.equal(catalog.status, 200);
    assert.equal((catalog.json.data as { domains: unknown[] }).domains.length, 1);

    const installed = await call("POST", "/api/v1/domains/marketing/install", {});
    assert.equal(installed.status, 201, JSON.stringify(installed.json));
    const enabled = await call("POST", "/api/v1/domains/marketing/enable");
    assert.equal(enabled.status, 200, JSON.stringify(enabled.json));

    const listed = await call("GET", "/api/v1/domains");
    const domains = (
      listed.json.data as { domains: Array<{ pack_id: string; install: { status: string } }> }
    ).domains;
    assert.equal(domains[0]!.pack_id, "marketing");
    assert.equal(domains[0]!.install.status, "enabled");
  });

  it("installs a custom manifest and rejects a route bypass", async () => {
    const manifest = {
      id: "custom_ops",
      name: "Custom Ops",
      version: "1.0.0",
      departments: ["operations"],
      required_connections: ["email"],
      tools: [{ tool_id: "ops.read", risk_level: "low", permission_scope: "content:read" }],
      policies: [{ policy_id: "ops.publish", action: "ops:publish", requires_approval: true }],
      playbooks: ["weekly-review"],
      brief_extension: { keys: ["review_day"] },
      kpis: [{ metric_id: "ops.throughput", unit: "count", source_required: true }],
      views: [{ view_id: "ops-overview", title: "Ops" }],
      migrations: [],
    };
    const installed = await call("POST", "/api/v1/domains/custom_ops/install", manifest);
    assert.equal(installed.status, 201, JSON.stringify(installed.json));

    const rejected = await call("POST", "/api/v1/domains/custom_ops/install", {
      ...manifest,
      routes: ["/api/v1/bypass"],
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.json.code, "PACK_ROUTE_BYPASS");
  });

  it("activates study mode and blocks writes through the mode API", async () => {
    const activated = await call("POST", "/api/v1/modes/study/activate");
    assert.equal(activated.status, 200, JSON.stringify(activated.json));
    const blocked = await call("POST", "/api/v1/modes/check", { action: "write" });
    assert.equal(blocked.status, 409);
    assert.equal(
      (blocked.json.data as { decision: { code: string } }).decision.code,
      "MODE_STUDY_READ_ONLY",
    );
    const read = await call("POST", "/api/v1/modes/check", { action: "read" });
    assert.equal(read.status, 200);
    await call("POST", "/api/v1/modes/business_ops/activate");
  });

  it("creates, decides, and records an outcome through the decision API", async () => {
    const created = await call("POST", "/api/v1/decisions", {
      question: "Which channel?",
      reversibility: "reversible",
      options: [
        { option_id: "opt_a", label: "A", evidence_refs: ["evidence:a"] },
        { option_id: "opt_b", label: "B", evidence_refs: ["evidence:b"] },
      ],
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const id = (created.json.data as { decision_id: string }).decision_id;
    const decided = await call("POST", `/api/v1/decisions/${id}/decide`, { option_id: "opt_a" });
    assert.equal(decided.status, 200, JSON.stringify(decided.json));
    const outcome = await call("POST", `/api/v1/decisions/${id}/outcome`, {
      observed_impact: "A worked.",
      evidence_refs: ["evidence:result"],
      success: true,
    });
    assert.equal(outcome.status, 201, JSON.stringify(outcome.json));
    const read = await call("GET", `/api/v1/decisions/${id}`);
    assert.equal(read.status, 200);
    assert.equal((read.json.data as { outcomes: unknown[] }).outcomes.length, 1);
  });
});
