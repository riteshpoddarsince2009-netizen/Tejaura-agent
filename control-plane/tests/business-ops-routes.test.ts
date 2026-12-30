import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import express from "express";

import { ApprovalService } from "../../core/approvals/index.ts";
import { OperationalKillSwitch } from "../../core/operations/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import type { AgentBrain, AgentToolGateway } from "../agent-loop/index.ts";
import { ReactAgentLoop, SqliteAgentLoopStore } from "../agent-loop/index.ts";
import { ConnectorService, SqliteConnectorStore } from "../connectors/index.ts";
import {
  ComputerUseService,
  MockComputerUseAdapter,
  SqliteComputerUseStore,
} from "../computer-use/index.ts";
import {
  ImprovementDetectorService,
  ImprovementService,
  SqliteImprovementSignalReader,
  SqliteImprovementStore,
} from "../improvement/index.ts";
import {
  DailyBriefService,
  HealthService,
  MetricService,
  SqliteDailyBriefStore,
  SqliteHealthStore,
  SqliteMetricStore,
} from "../operations/index.ts";
import { PublishingService, SqlitePublishingStore } from "../publishing/index.ts";
import { ResearchService, SqliteResearchStore } from "../research/index.ts";
import {
  MockSecurityScanner,
  SecurityScopeService,
  SqliteSecurityScopeStore,
} from "../security-testing/index.ts";
import { ConnectionService, SqliteConnectionStore } from "../connections/index.ts";
import { DeviceService, SqliteDeviceStore, signDeviceRequest } from "../devices/index.ts";
import { SettingsService, SqliteSettingsStore } from "../settings/index.ts";
import { StudyModeService } from "../study-mode/index.ts";
import { OperatingModeService, SqliteOperatingModeStore } from "../modes/index.ts";
import {
  HumanTriggeredBuilderClient,
  SelfBuildService,
  SqliteSelfBuildStore,
} from "../self-build/index.ts";
import { registerBusinessOpsRoutes } from "../server/business-ops-routes.ts";
import { SkillService, SqliteSkillStore } from "../skills/index.ts";
import { SqliteSupportStore, SupportService } from "../support/index.ts";
import { SqliteTriggerStore, TriggerService } from "../triggers/index.ts";

const OWNER = "owner_routes";
const cleanups: Array<() => void> = [];

async function startHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-ops-routes-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "routes.db");
  const clock = () => new Date("2026-11-22T19:00:00.000Z");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_routes_${++n}`;
    })(),
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    auditLogger,
    clock,
    idGenerator: (() => {
      let n = 0;
      return () => `apr_routes_${++n}`;
    })(),
  });

  const metricStore = new SqliteMetricStore({ dbPath });
  const healthStore = new SqliteHealthStore({ dbPath });
  const briefStore = new SqliteDailyBriefStore({ dbPath });
  const researchStore = new SqliteResearchStore({ dbPath });
  const publishingStore = new SqlitePublishingStore({ dbPath });
  const supportStore = new SqliteSupportStore({ dbPath });
  const skillStore = new SqliteSkillStore({ dbPath });
  const triggerStore = new SqliteTriggerStore({ dbPath });
  const improvementStore = new SqliteImprovementStore({ dbPath });
  const improvementSignalReader = new SqliteImprovementSignalReader({ dbPath, clock });
  const connectorStore = new SqliteConnectorStore({ dbPath });
  const computerUseStore = new SqliteComputerUseStore({ dbPath });
  const securityScopeStore = new SqliteSecurityScopeStore({ dbPath });
  const selfBuildStore = new SqliteSelfBuildStore({ dbPath });
  const connectionStore = new SqliteConnectionStore({ dbPath });
  const deviceStore = new SqliteDeviceStore({ dbPath });
  const settingsStore = new SqliteSettingsStore({ dbPath });
  const agentStore = new SqliteAgentLoopStore({ dbPath });
  for (const store of [
    metricStore,
    healthStore,
    briefStore,
    researchStore,
    publishingStore,
    supportStore,
    skillStore,
    triggerStore,
    improvementStore,
    improvementSignalReader,
    connectorStore,
    computerUseStore,
    securityScopeStore,
    selfBuildStore,
    connectionStore,
    deviceStore,
    settingsStore,
    agentStore,
  ]) {
    cleanups.push(() => store.close());
  }

  const killSwitch = new OperationalKillSwitch({
    filePath: path.join(dir, "kill-switch.json"),
    clock,
  });
  const metrics = new MetricService({ store: metricStore, clock });
  const health = new HealthService({ store: healthStore, clock });
  const dailyBriefs = new DailyBriefService({ store: briefStore, metrics, health, clock });
  const research = new ResearchService({
    store: researchStore,
    fetcher: {
      fetch: async (url) => ({
        status: 200,
        final_url: url,
        content_type: "text/html",
        body: "<title>Source</title><p>Verified public source text for the claim.</p>",
        bytes: 100,
      }),
    },
    auditLogger,
    clock,
  });
  const publishing = new PublishingService({
    store: publishingStore,
    approvals,
    auditLogger,
    businessGate: {
      checkBannedClaims: () => ({ ok: true, brief_id: "brief_1", version: 1 }),
    },
    publishers: { x: { publish: async () => ({ external_post_id: "ext_1" }) } },
    secretResolver: () => "token",
    clock,
  });
  const support = new SupportService({
    store: supportStore,
    approvals,
    auditLogger,
    briefs: {
      getApprovedBrief: () => ({
        version: 1,
        pricing: "Starter is 49 USD.",
        refund_policy: "Owner reviews refunds.",
        shipping_policy: "Digital delivery.",
        escalation_rules: "Escalate refunds.",
        legal_policy: "Owner handles legal.",
      }),
    },
    clock,
  });
  const tools: AgentToolGateway = {
    listTools: () => [],
    execute: async () => ({ status: "success", observation: { ok: true } }),
  };
  const skills = new SkillService({
    store: skillStore,
    tools,
    traceSource: agentStore,
    auditLogger,
    clock,
  });
  const triggers = new TriggerService({ store: triggerStore, auditLogger, handlers: {}, clock });
  const improvement = new ImprovementService({ store: improvementStore, auditLogger, clock });
  const improvementDetector = new ImprovementDetectorService({
    improvement,
    reader: improvementSignalReader,
    auditLogger,
    clock,
  });
  const computerUse = new ComputerUseService({
    store: computerUseStore,
    adapter: new MockComputerUseAdapter(),
    recordingDir: path.join(dir, "computer-use-recordings"),
    auditLogger,
    clock,
  });
  const securityScope = new SecurityScopeService({
    store: securityScopeStore,
    scanner: new MockSecurityScanner(),
    auditLogger,
    clock,
  });
  const connections = new ConnectionService({
    store: connectionStore,
    auditLogger,
    clock,
  });
  const devices = new DeviceService({ store: deviceStore, auditLogger, clock });
  const settings = new SettingsService({ store: settingsStore, auditLogger, clock });
  const studyMode = new StudyModeService({ settings, auditLogger, clock });
  const modes = new OperatingModeService({
    store: new SqliteOperatingModeStore({ dbPath }),
    auditLogger,
    studyMode,
    clock,
  });
  const selfBuild = new SelfBuildService({
    store: selfBuildStore,
    builderClient: new HumanTriggeredBuilderClient(),
    allowExternalBuilder: false,
    killSwitch,
    auditLogger,
    clock,
  });
  const connectors = new ConnectorService({
    store: connectorStore,
    auditLogger,
    dispatcher: async () => ({ reply: "ok", status: "ok" }),
    clock,
  });
  const brain: AgentBrain = {
    decide: async () => ({ type: "final", answer: "Done." }),
  };
  const agentLoop = new ReactAgentLoop({
    store: agentStore,
    brain,
    tools,
    auditLogger,
    clock,
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { tejauraSession: unknown }).tejauraSession = {
      owner_id: OWNER,
      toPolicyActor: () => ({
        id: OWNER,
        type: "owner",
        trusted_autonomy_level: "L4",
        trusted_authenticated: true,
      }),
    };
    (req as unknown as { tejauraCorrelationId: string }).tejauraCorrelationId = "corr_routes";
    next();
  });
  registerBusinessOpsRoutes({
    app,
    requireOwnerAuth: () => (_req, _res, next) => next(),
    metrics,
    health,
    dailyBriefs,
    killSwitch,
    auditLogger,
    research,
    publishing,
    support,
    skills,
    triggers,
    improvement,
    improvementDetector,
    connectors,
    computerUse,
    securityScope,
    selfBuild,
    connections,
    devices,
    settings,
    studyMode,
    modes,
    agentLoop,
    agentStore,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind route test server.");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  cleanups.push(() => server.close());
  return { baseUrl, approvals, agentStore, modes };
}

async function call(
  baseUrl: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

function ownerReviewer() {
  return {
    actor_id: OWNER,
    actor_type: "owner" as const,
    authenticated: true,
    auth_source: "owner_session",
  };
}

describe("Business ops HTTP routes", () => {
  it("serves metrics, daily briefs, and health snapshots", async () => {
    const h = await startHarness();
    const metrics = await call(h.baseUrl, "GET", "/api/operations/metrics");
    assert.equal(metrics.status, 200);
    assert.equal((metrics.json.data as { metrics: unknown[] }).metrics.length >= 7, true);

    const rejected = await call(h.baseUrl, "POST", "/api/operations/metrics", {
      key: "revenue",
      value: 100,
      source: "",
      quality: "measured",
    });
    assert.equal(rejected.status, 400);

    const recorded = await call(h.baseUrl, "POST", "/api/operations/metrics", {
      key: "revenue",
      value: 100,
      source: "stripe_export",
      quality: "measured",
    });
    assert.equal(recorded.status, 201);
    assert.equal((recorded.json.data as { sample: { value: number } }).sample.value, 100);

    const brief = await call(h.baseUrl, "POST", "/api/operations/brief", {
      brief_date: "2026-11-22",
    });
    assert.equal(brief.status, 201);
    const health = await call(h.baseUrl, "POST", "/api/operations/health", {
      component: "api",
      status: "healthy",
      detail: "Reachable.",
    });
    assert.equal(health.status, 201);
  });

  it("pauses and resumes outbound operations through the kill switch", async () => {
    const h = await startHarness();
    const initial = await call(h.baseUrl, "GET", "/api/operations/kill-switch");
    assert.equal(initial.status, 200);
    assert.equal(
      (initial.json.data as { kill_switch: { paused: boolean } }).kill_switch.paused,
      false,
    );

    const invalid = await call(h.baseUrl, "POST", "/api/operations/kill-switch", { paused: true });
    assert.equal(invalid.status, 400);

    const paused = await call(h.baseUrl, "POST", "/api/operations/kill-switch", {
      paused: true,
      reason: "Owner paused publishing and support.",
    });
    assert.equal(paused.status, 200);
    assert.equal(
      (paused.json.data as { kill_switch: { paused: boolean } }).kill_switch.paused,
      true,
    );

    const resumed = await call(h.baseUrl, "POST", "/api/operations/kill-switch", { paused: false });
    assert.equal(resumed.status, 200);
    assert.equal(
      (resumed.json.data as { kill_switch: { paused: boolean } }).kill_switch.paused,
      false,
    );
  });

  it("drafts, approves, and publishes content through the approval API", async () => {
    const h = await startHarness();
    const channel = await call(h.baseUrl, "POST", "/api/publishing/channels", {
      platform: "x",
      display_name: "Main X",
      secret_key: "X_TOKEN",
    });
    assert.equal(channel.status, 201);
    const channelId = (channel.json.data as { channel_id: string }).channel_id;

    const draft = await call(h.baseUrl, "POST", "/api/publishing/content", {
      channel_id: channelId,
      title: "Launch",
      body: "Our product is available.",
    });
    assert.equal(draft.status, 201);
    const contentId = (draft.json.data as { content: { content_id: string } }).content.content_id;
    assert.equal(
      (await call(h.baseUrl, "POST", `/api/publishing/content/${contentId}/approve`)).status,
      200,
    );

    const pending = await call(h.baseUrl, "POST", `/api/publishing/content/${contentId}/publish`);
    assert.equal(pending.status, 409);
    assert.equal(pending.json.code, "APPROVAL_REQUIRED");
    assert.equal(typeof pending.json.approval_id, "string", JSON.stringify(pending.json));
    const approvalId = String(pending.json.approval_id);
    const decided = h.approvals.decideApproval({
      approval_id: approvalId,
      decision: "approved",
      reviewer: ownerReviewer(),
      reason: "Approved.",
      correlation_id: "corr_route_publish",
    });
    assert.equal(decided.ok, true, JSON.stringify(decided));
    const published = await call(
      h.baseUrl,
      "POST",
      `/api/publishing/content/${contentId}/publish`,
      {
        approval_id: approvalId,
      },
    );
    assert.equal(published.status, 200, JSON.stringify(published.json));
    assert.equal((published.json.data as { external_post_id: string }).external_post_id, "ext_1");
  });

  it("creates, versions, replays, and runs skills", async () => {
    const h = await startHarness();
    const created = await call(h.baseUrl, "POST", "/api/skills", {
      name: "route_skill",
      description: "Route test skill.",
    });
    assert.equal(created.status, 201);
    const skillId = (created.json.data as { skill: { skill_id: string } }).skill.skill_id;

    const version = await call(h.baseUrl, "POST", `/api/skills/${skillId}/versions`, {
      input_schema: {
        type: "object",
        required: ["value"],
        properties: { value: { type: "string" } },
      },
      steps: [{ tool: "echo", args: { value: "{{input.value}}" } }],
      assertions: [{ path: "steps.0.ok", equals: true }],
    });
    assert.equal(version.status, 201);

    const replay = await call(h.baseUrl, "POST", `/api/skills/${skillId}/versions/1/replay`, {
      input: { value: "hello" },
    });
    assert.equal(replay.status, 200);
    const run = await call(h.baseUrl, "POST", "/api/skills/route_skill/run", {
      input: { value: "hello" },
    });
    assert.equal(run.status, 200);
  });

  it("learns a skill from a successful agent run and offers it only after replay", async () => {
    const h = await startHarness();
    const now = "2026-11-22T19:00:00.000Z";
    const run = h.agentStore.createRun({
      run_id: "run_route_learn",
      owner_id: OWNER,
      agent_id: "agent_routes",
      project_id: null,
      mission_id: null,
      objective: "Generate route report",
      status: "done",
      current_step: 2,
      max_steps: 12,
      deadline_at: null,
      result: { answer: "done" },
      error: null,
      checkpoint: { completed_steps: [1, 2] },
      version: 1,
      created_at: now,
      updated_at: now,
      finished_at: now,
    });
    for (const [index, value] of ["first", "second"].entries()) {
      h.agentStore.createStep({
        step_id: `step_route_${index + 1}`,
        run_id: run.run_id,
        step_number: index + 1,
        status: "complete",
        decision: { type: "tool", tool: "echo", args: { value } },
        tool_name: "echo",
        tool_args: { value },
        observation: { ok: true },
        error: null,
        started_at: now,
        finished_at: now,
      });
    }
    const learned = await call(h.baseUrl, "POST", "/api/skills/learn", {
      run_id: run.run_id,
    });
    assert.equal(learned.status, 201, JSON.stringify(learned.json));
    const learnedData = learned.json.data as {
      skill: { skill_id: string; name: string; status: string };
      version: { version: number; replay_input: Record<string, unknown> };
    };
    assert.equal(learnedData.skill.name, "generate_route_report");
    assert.equal(learnedData.skill.status, "draft");
    assert.deepEqual(learnedData.version.replay_input, { value: "first", value_2: "second" });

    const before = await call(h.baseUrl, "GET", "/api/skills/runnable");
    assert.equal((before.json.data as { skills: unknown[] }).skills.length, 0);

    const replay = await call(
      h.baseUrl,
      "POST",
      `/api/skills/${learnedData.skill.skill_id}/versions/1/replay`,
      {},
    );
    assert.equal(replay.status, 200, JSON.stringify(replay.json));
    const after = await call(h.baseUrl, "GET", "/api/skills/runnable");
    assert.equal((after.json.data as { skills: unknown[] }).skills.length, 1);
  });

  it("lists trigger event types and toggles a trigger", async () => {
    const h = await startHarness();
    const eventTypes = await call(h.baseUrl, "GET", "/api/triggers/events");
    assert.equal(eventTypes.status, 200);
    assert.ok(
      (eventTypes.json.data as { event_types: string[] }).event_types.includes(
        "support.message.received",
      ),
    );
    const created = await call(h.baseUrl, "POST", "/api/triggers", {
      name: "support follow-up",
      kind: "event",
      event_type: "support.message.received",
      filter: { channel: "email" },
      action: { handler: "run_agent", objective: "Review the new support message." },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const triggerId = (created.json.data as { trigger: { trigger_id: string } }).trigger.trigger_id;
    const disabled = await call(h.baseUrl, "POST", `/api/triggers/${triggerId}/enabled`, {
      enabled: false,
    });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.json));
    assert.equal((disabled.json.data as { trigger: { enabled: boolean } }).trigger.enabled, false);
    const invalid = await call(h.baseUrl, "POST", `/api/triggers/${triggerId}/enabled`, {
      enabled: "no",
    });
    assert.equal(invalid.status, 400);
    const listed = await call(h.baseUrl, "GET", "/api/triggers");
    assert.equal(
      (listed.json.data as { triggers: Array<{ enabled: boolean }> }).triggers[0]?.enabled,
      false,
    );
  });

  it("serves the improvement detector, change classes, and standing policies", async () => {
    const h = await startHarness();
    const detected = await call(h.baseUrl, "POST", "/api/improvements/detect", {});
    assert.equal(detected.status, 201);
    assert.equal((detected.json.data as { scanned: number }).scanned, 0);

    const created = await call(h.baseUrl, "POST", "/api/improvements", {
      title: "Tune retry budget",
      problem: "Retries are too generous.",
      proposed_change: "Lower the retry budget.",
      risk_level: "low",
      change_class: "config",
      evidence: [{ metric: "retry_count", value: 7 }],
    });
    assert.equal(created.status, 201);
    const proposal = (created.json.data as { proposal: { change_class: string; source: string } })
      .proposal;
    assert.equal(proposal.change_class, "config");
    assert.equal(proposal.source, "manual");

    const policy = await call(h.baseUrl, "POST", "/api/improvements/standing-policies", {
      name: "Low-risk config tuning",
      change_classes: ["config"],
      max_applications: 2,
    });
    assert.equal(policy.status, 201);
    const policies = await call(h.baseUrl, "GET", "/api/improvements/standing-policies");
    assert.equal(policies.status, 200);
    assert.equal((policies.json.data as { policies: unknown[] }).policies.length, 1);

    const invalidPolicy = await call(h.baseUrl, "POST", "/api/improvements/standing-policies", {
      name: "Too broad",
      change_classes: ["production"],
      max_applications: 2,
    });
    assert.equal(invalidPolicy.status, 400);

    const selfReview = await call(
      h.baseUrl,
      "POST",
      `/api/improvements/${(created.json.data as { proposal: { proposal_id: string } }).proposal.proposal_id}/reviews`,
      {
        review_type: "owner",
        decision: "approve",
        reason: "Self review should fail.",
      },
    );
    assert.equal(selfReview.status, 400);
    assert.equal(selfReview.json.code, "REVIEWER_NOT_INDEPENDENT");
  });

  it("serves computer-use sessions and blocks destructive clicks without approval", async () => {
    const h = await startHarness();
    const status = await call(h.baseUrl, "GET", "/api/computer-use/status");
    assert.equal(status.status, 200);

    const started = await call(h.baseUrl, "POST", "/api/computer-use/sessions", {
      display: ":99",
      label: "Route session",
    });
    assert.equal(started.status, 201);
    const sessionId = (started.json.data as { session: { session_id: string } }).session.session_id;

    const captured = await call(
      h.baseUrl,
      "POST",
      `/api/computer-use/sessions/${sessionId}/actions`,
      { kind: "screenshot" },
    );
    assert.equal(captured.status, 200);

    const destructive = await call(
      h.baseUrl,
      "POST",
      `/api/computer-use/sessions/${sessionId}/actions`,
      { kind: "click", x: 10, y: 20, destructive: true },
    );
    assert.equal(destructive.status, 409);
    assert.equal(destructive.json.code, "APPROVAL_REQUIRED");

    const stopped = await call(
      h.baseUrl,
      "POST",
      `/api/computer-use/sessions/${sessionId}/stop`,
      {},
    );
    assert.equal(stopped.status, 200);
  });

  it("requires an authorized scope before running a security scan", async () => {
    const h = await startHarness();
    const denied = await call(h.baseUrl, "POST", "/api/security/engagements", {
      owner_id: OWNER,
      targets: ["example.com"],
    });
    assert.equal(denied.status, 403);
    assert.equal(denied.json.code, "OWNERSHIP_PROOF_REQUIRED");

    const created = await call(h.baseUrl, "POST", "/api/security/engagements", {
      owner_id: OWNER,
      targets: ["example.com"],
      ownership_proofs: [
        {
          target: "example.com",
          type: "dns_txt",
          value: "tejaura-verify=abc123",
          verified: true,
        },
      ],
      authorization: {
        signed_by: OWNER,
        signature: "owner-signed-authorization",
        signed_at: "2026-11-22T18:00:00.000Z",
      },
      time_window: {
        starts_at: "2026-11-22T18:00:00.000Z",
        ends_at: "2026-11-22T20:00:00.000Z",
      },
      rate_limit: { requests_per_second: 2 },
    });
    assert.equal(created.status, 201);
    const engagementId = (created.json.data as { engagement: { engagement_id: string } }).engagement
      .engagement_id;

    const scanned = await call(h.baseUrl, "POST", `/api/security/engagements/${engagementId}/run`, {
      capability: "dast",
      target: "example.com",
      path: "/login",
    });
    assert.equal(scanned.status, 200);

    const outOfScope = await call(
      h.baseUrl,
      "POST",
      `/api/security/engagements/${engagementId}/run`,
      { capability: "dast", target: "evil.example.net", path: "/login" },
    );
    assert.equal(outOfScope.status, 403);
    assert.equal(outOfScope.json.code, "OUT_OF_SCOPE_TARGET");
  });

  it("serves connections, devices, and typed settings", async () => {
    const h = await startHarness();
    const catalog = await call(h.baseUrl, "GET", "/api/connections/catalog");
    assert.equal(catalog.status, 200);
    assert.ok(
      (catalog.json.data as { services: Array<{ service_id: string }> }).services.some(
        (service) => service.service_id === "github",
      ),
    );

    const created = await call(h.baseUrl, "POST", "/api/connections", {
      service_id: "github",
      display_name: "GitHub owner",
      secret_ref: "GITHUB_TOKEN",
      scopes: ["repo:read"],
    });
    assert.equal(created.status, 201);
    assert.equal(JSON.stringify(created).includes("GITHUB_TOKEN_VALUE"), false);

    const denied = await call(h.baseUrl, "POST", "/api/connections/resolve", {
      service_id: "github",
      scopes: ["issues:write"],
      data_class: "B",
    });
    assert.equal(denied.status, 409);
    assert.equal(denied.json.code, "MISSING_API_ACCESS");

    const setting = await call(h.baseUrl, "PUT", "/api/settings/runtime.mode", {
      value: "hybrid",
    });
    assert.equal(setting.status, 200);
    const invalidSetting = await call(h.baseUrl, "PUT", "/api/settings/runtime.mode", {
      value: "cloud",
    });
    assert.equal(invalidSetting.status, 400);

    const pairing = await call(h.baseUrl, "POST", "/api/devices/pairing-codes", {});
    assert.equal(pairing.status, 201);
    const pairingCode = (pairing.json.data as { code: string }).code;
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const paired = await call(h.baseUrl, "POST", "/api/devices/pair", {
      code: pairingCode,
      device_name: "Owner phone",
      public_key: publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    assert.equal(paired.status, 201);
    const deviceId = (paired.json.data as { device: { device_id: string } }).device.device_id;
    const timestamp = "2026-11-22T19:00:00.000Z";
    const signature = signDeviceRequest({
      private_key: privateKey,
      method: "POST",
      path: "/api/missions",
      timestamp,
      nonce: "nonce-routes",
    });
    const verified = await call(h.baseUrl, "POST", "/api/devices/verify", {
      device_id: deviceId,
      method: "POST",
      path: "/api/missions",
      timestamp,
      nonce: "nonce-routes",
      signature,
    });
    assert.equal(verified.status, 200);
  });

  it("turns Study mode on and blocks publish actions", async () => {
    const h = await startHarness();
    const off = await call(h.baseUrl, "GET", "/api/study-mode");
    assert.equal(off.status, 200);
    assert.equal((off.json.data as { study_mode: { enabled: boolean } }).study_mode.enabled, false);

    const enabled = await call(h.baseUrl, "POST", "/api/study-mode", { enabled: true });
    assert.equal(enabled.status, 200);
    assert.equal((enabled.json.data as { enabled: boolean }).enabled, true);

    const blocked = await call(h.baseUrl, "POST", "/api/study-mode/check", { kind: "publish" });
    assert.equal(blocked.status, 409);
    assert.equal(
      (blocked.json.data as { decision: { code: string } }).decision.code,
      "STUDY_MODE_DRAFT_ONLY",
    );
    const approval = await call(h.baseUrl, "POST", "/api/study-mode/check", { kind: "approval" });
    assert.equal(approval.status, 409);
    assert.equal((approval.json.data as { decision: { queued: boolean } }).decision.queued, true);
    const draft = await call(h.baseUrl, "POST", "/api/study-mode/check", { kind: "draft" });
    assert.equal(draft.status, 200);
  });

  it("blocks publishing while the study operating mode is active", async () => {
    const h = await startHarness();
    const channel = await call(h.baseUrl, "POST", "/api/publishing/channels", {
      platform: "x",
      display_name: "Mode X",
      secret_key: "X_TOKEN",
    });
    assert.equal(channel.status, 201);
    const channelId = (channel.json.data as { channel_id: string }).channel_id;
    const draft = await call(h.baseUrl, "POST", "/api/publishing/content", {
      channel_id: channelId,
      title: "Mode draft",
      body: "Draft only.",
    });
    assert.equal(draft.status, 201);
    const contentId = (draft.json.data as { content: { content_id: string } }).content.content_id;
    assert.equal(
      (await call(h.baseUrl, "POST", `/api/publishing/content/${contentId}/approve`)).status,
      200,
    );

    const activated = h.modes.activate(
      {
        actor: { id: OWNER, type: "owner", trusted_autonomy_level: "L4" },
        owner_id: OWNER,
        correlation_id: "corr_route_mode",
      },
      "study",
    );
    assert.equal(activated.ok, true);

    const blocked = await call(h.baseUrl, "POST", `/api/publishing/content/${contentId}/publish`);
    assert.equal(blocked.status, 409, JSON.stringify(blocked.json));
    assert.equal(blocked.json.code, "MODE_STUDY_READ_ONLY");
  });

  it("blocks publishing while Study mode is on", async () => {
    const h = await startHarness();
    const channel = await call(h.baseUrl, "POST", "/api/publishing/channels", {
      platform: "x",
      display_name: "Study X",
      secret_key: "X_TOKEN",
    });
    assert.equal(channel.status, 201);
    const channelId = (channel.json.data as { channel_id: string }).channel_id;
    const draft = await call(h.baseUrl, "POST", "/api/publishing/content", {
      channel_id: channelId,
      title: "Study draft",
      body: "Draft only.",
    });
    assert.equal(draft.status, 201);
    const contentId = (draft.json.data as { content: { content_id: string } }).content.content_id;
    assert.equal(
      (await call(h.baseUrl, "POST", `/api/publishing/content/${contentId}/approve`)).status,
      200,
    );
    assert.equal((await call(h.baseUrl, "POST", "/api/study-mode/enable")).status, 200);
    const blocked = await call(h.baseUrl, "POST", `/api/publishing/content/${contentId}/publish`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.code, "STUDY_MODE_DRAFT_ONLY");
  });

  it("creates a self-build brief and requires owner review before merge", async () => {
    const h = await startHarness();
    const status = await call(h.baseUrl, "GET", "/api/self-build/status");
    assert.equal(status.status, 200);
    assert.equal((status.json.data as { mode: string }).mode, "human_triggered");

    const invalid = await call(h.baseUrl, "POST", "/api/self-build/briefs", {
      problem: "The operator cannot export a project audit trail.",
      evidence_refs: ["docs/evidence.md"],
      files_likely_touched: ["control-plane/projects/project-routes.ts"],
      rollback_plan: "Revert the commit and remove the route.",
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.code, "ACCEPTANCE_TESTS_REQUIRED");

    const created = await call(h.baseUrl, "POST", "/api/self-build/briefs", {
      problem: "The operator cannot export a project audit trail.",
      capability_gap: "No export endpoint exists.",
      evidence_refs: ["docs/evidence.md"],
      acceptance_tests: ["GET /api/projects/:id/export returns a signed JSON archive"],
      files_likely_touched: ["control-plane/projects/project-routes.ts"],
      rollback_plan: "Revert the commit and remove the export route.",
    });
    assert.equal(created.status, 201);
    const briefId = (created.json.data as { brief: { brief_id: string } }).brief.brief_id;

    const submitted = await call(h.baseUrl, "POST", `/api/self-build/briefs/${briefId}/submit`, {});
    assert.equal(submitted.status, 201);
    assert.equal(
      (submitted.json.data as { job: { mode: string; status: string } }).job.mode,
      "human_triggered",
    );
  });

  it("binds connectors with a one-time code and serves agent runs", async () => {
    const h = await startHarness();
    const issued = await call(h.baseUrl, "POST", "/api/connectors/bindings", {
      connector: "telegram",
      external_chat_id: "chat_1",
    });
    assert.equal(issued.status, 201);
    const code = (issued.json.data as { binding_code: string }).binding_code;
    const bound = await call(h.baseUrl, "POST", "/api/connectors/bindings/confirm", {
      connector: "telegram",
      external_chat_id: "chat_1",
      binding_code: code,
    });
    assert.equal(bound.status, 200);

    const runs = await call(h.baseUrl, "GET", "/api/agent/runs");
    assert.equal(runs.status, 200);
    assert.equal((runs.json.data as { runs: unknown[] }).runs.length, 0);
    const missing = await call(h.baseUrl, "GET", "/api/agent/runs/run_missing");
    assert.equal(missing.status, 404);
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
