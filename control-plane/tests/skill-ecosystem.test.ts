import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import systemConfig from "../../core/configuration/system.json" with { type: "json" };
import {
  DelegationEngine,
  SqliteDelegationStore,
  toDepartmentAgentDefinitions,
  type DelegationSkillExecutor,
} from "../../agents/index.ts";
import type {
  AgentToolGateway,
  ToolExecutionRequest,
  ToolExecutionResult,
} from "../agent-loop/agent-loop-types.ts";
import { SqliteAgentLoopStore } from "../agent-loop/sqlite-agent-loop-store.ts";
import { ContextService } from "../context/index.ts";
import { MissionCompiler, SqliteMissionStore } from "../missions/index.ts";
import {
  SkillService,
  SqliteSkillStore,
  type SkillAgentDirectory,
  type SkillContext,
} from "../skills/index.ts";

const OWNER = "owner_ecosystem";
const cleanups: Array<() => void> = [];

function agentDirectory(): SkillAgentDirectory {
  const agents = {
    agent_alpha: {
      agent_id: "agent_alpha",
      department_id: "engineering",
      capabilities: ["write_code", "review_code"],
      tool_ids: ["echo", "slow"],
      permission_ceiling: ["agent:plan", "workspace:read"],
      max_autonomy: "L3" as const,
      status: "available",
    },
    agent_beta: {
      agent_id: "agent_beta",
      department_id: "research",
      capabilities: ["research"],
      tool_ids: ["echo"],
      permission_ceiling: ["agent:plan", "research:read"],
      max_autonomy: "L2" as const,
      status: "available",
    },
    agent_low: {
      agent_id: "agent_low",
      department_id: "engineering",
      capabilities: ["write_code"],
      tool_ids: ["echo"],
      permission_ceiling: ["agent:plan"],
      max_autonomy: "L1" as const,
      status: "available",
    },
    engineering_director: {
      agent_id: "engineering_director",
      department_id: "engineering",
      capabilities: ["write_code", "review_code"],
      tool_ids: ["echo"],
      permission_ceiling: ["agent:plan", "workspace:read"],
      max_autonomy: "L3" as const,
      status: "available",
    },
  };
  return {
    getAgent: (agentId) => agents[agentId as keyof typeof agents] ?? null,
    getDepartment: (departmentId) =>
      ["engineering", "research"].includes(departmentId) ? { department_id: departmentId } : null,
  };
}

function harness(options: { slowMs?: number; results?: ToolExecutionResult[] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-skill-ecosystem-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "skills.db");
  const store = new SqliteSkillStore({ dbPath });
  cleanups.push(() => store.close());
  const agentStore = new SqliteAgentLoopStore({ dbPath });
  cleanups.push(() => agentStore.close());
  let calls = 0;
  const requests: ToolExecutionRequest[] = [];
  const tools: AgentToolGateway = {
    listTools: () => [
      {
        tool_id: "echo",
        name: "echo",
        description: "Echo a value.",
        risk_level: "low",
        input_schema: {},
        destructive: false,
        requires_approval: false,
      },
      {
        tool_id: "slow",
        name: "slow",
        description: "Slow echo.",
        risk_level: "low",
        input_schema: {},
        destructive: false,
        requires_approval: false,
      },
    ],
    execute: async (request) => {
      calls += 1;
      requests.push(request);
      if (options.results) {
        return options.results[calls - 1] ?? { status: "error", observation: {} };
      }
      if (request.tool_name === "slow") {
        await new Promise((resolve) => setTimeout(resolve, options.slowMs ?? 250));
      }
      return {
        status: "success",
        observation: { tool: request.tool_name, echo: request.args.value, count: calls },
      };
    },
  };
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock: () => new Date("2026-11-22T15:00:00.000Z"),
    idGenerator: (() => {
      let n = 0;
      return () => `evt_ecosystem_${++n}`;
    })(),
  });
  const service = new SkillService({
    store,
    tools,
    traceSource: agentStore,
    auditLogger,
    agentDirectory: agentDirectory(),
    modelAvailability: (modelId) => modelId === "coder-13b",
    clock: () => new Date("2026-11-22T15:00:00.000Z"),
  });
  return { service, store, auditStorage, auditLogger, tools, calls: () => calls, requests };
}

const ownerCtx = (overrides: Partial<SkillContext> = {}): SkillContext => ({
  actor: {
    id: OWNER,
    type: "owner",
    trusted_autonomy_level: "L4",
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_ecosystem",
  ...overrides,
});

const agentCtx = (
  agentId = "agent_alpha",
  overrides: Partial<SkillContext> = {},
): SkillContext => ({
  actor: {
    id: agentId,
    type: "agent",
    trusted_autonomy_level: "L3",
    trusted_authenticated: false,
  },
  owner_id: OWNER,
  correlation_id: "corr_agent_ecosystem",
  project_id: "proj_alpha",
  ...overrides,
});

const inputSchema = {
  type: "object",
  additionalProperties: true,
  required: ["value"],
  properties: { value: { type: "string" } },
};

async function createReadySkill(
  h: ReturnType<typeof harness>,
  overrides: Partial<Parameters<SkillService["create"]>[1]> = {},
  options: { tool?: string; enable?: boolean } = {},
) {
  const base: Parameters<SkillService["create"]>[1] = {
    name: "echo_value",
    description: "Echo a value through a governed skill.",
    category: "engineering",
    compatible_agents: ["agent_alpha"],
    required_tools: [options.tool ?? "echo"],
    required_permissions: ["workspace:read"],
    min_autonomy: "L2",
  };
  const created = h.service.create(ownerCtx(), { ...base, ...overrides });
  assert.equal(created.ok, true);
  if (!created.ok) throw new Error("skill creation failed");
  const version = h.service.publishVersion(ownerCtx(), created.data.skill.skill_id, {
    input_schema: inputSchema,
    steps: [{ tool: options.tool ?? "echo", args: { value: "{{input.value}}" } }],
    assertions: [{ path: "steps.0.echo", equals: "hello" }],
  });
  assert.equal(version.ok, true);
  if (!version.ok) throw new Error("version publish failed");
  const validated = h.service.validate(
    ownerCtx(),
    created.data.skill.skill_id,
    version.data.version.version,
  );
  assert.equal(validated.ok, true);
  const replayed = await h.service.replay(
    ownerCtx(),
    created.data.skill.skill_id,
    version.data.version.version,
    { value: "hello" },
  );
  assert.equal(replayed.ok, true);
  const approved = h.service.approve(
    ownerCtx(),
    created.data.skill.skill_id,
    version.data.version.version,
  );
  assert.equal(approved.ok, true);
  if (options.enable !== false) {
    const enabled = h.service.enable(ownerCtx(), created.data.skill.skill_id);
    assert.equal(enabled.ok, true);
  }
  return { skillId: created.data.skill.skill_id, version: version.data.version.version };
}

async function assign(h: ReturnType<typeof harness>, skillId: string, agentId = "agent_alpha") {
  const requested = h.service.requestAssignment(
    ownerCtx(),
    skillId,
    agentId,
    "Needs the capability.",
  );
  assert.equal(requested.ok, true);
  if (!requested.ok) throw new Error("assignment request failed");
  const approved = h.service.decideAssignment(
    ownerCtx(),
    requested.data.assignment.assignment_id,
    "approved",
  );
  assert.equal(approved.ok, true);
  return approved.ok ? approved.data.assignment : null;
}

describe("Skill and capability ecosystem", () => {
  it("runs the full lifecycle: register, validate, replay, approve, enable, assign, execute", async () => {
    const h = harness();
    const { skillId, version } = await createReadySkill(h);
    await assign(h, skillId);

    const catalog = h.service.listForAgent(OWNER, "agent_alpha");
    assert.equal(catalog.length, 1);
    assert.equal(catalog[0]?.name, "echo_value");
    assert.equal(catalog[0]?.version, version);

    const ranked = h.service.listForAgent(OWNER, "agent_alpha", "echo a value");
    assert.equal(ranked[0]?.relevance_score, 100);
    assert.match(ranked[0]?.selection_reason ?? "", /Objective matched/);

    const execution = await h.service.executeForAgent({
      actor: agentCtx().actor,
      owner_id: OWNER,
      agent_id: "agent_alpha",
      skill_name: "echo_value",
      input: { value: "hello" },
      project_id: "proj_alpha",
      correlation_id: "corr_agent_execute",
    });
    assert.equal(execution.ok, true);
    if (!execution.ok) return;
    assert.equal(execution.observations?.[0]?.echo, "hello");
    assert.equal(execution.run?.status, "success");
    assert.equal(execution.run?.project_id, "proj_alpha");

    const inspected = h.service.inspect(OWNER, skillId);
    assert.equal(inspected?.skill.lifecycle_state, "enabled");
    assert.equal(inspected?.skill.active_version, version);
    assert.equal(inspected?.assignments[0]?.status, "approved");
    assert.ok((inspected?.runs.length ?? 0) >= 2);
    assert.ok(inspected?.changes.some((change) => change.change_type === "approved"));
    assert.ok(
      h.auditStorage.getEvents().some((event) => event.event_type === "skill.execution.succeeded"),
    );
  });

  it("denies execution without an approved assignment or when the agent is incompatible", async () => {
    const h = harness();
    const { skillId } = await createReadySkill(h);
    const unassigned = await h.service.executeForAgent({
      actor: agentCtx().actor,
      owner_id: OWNER,
      agent_id: "agent_alpha",
      skill_name: "echo_value",
      input: { value: "hello" },
      project_id: "proj_alpha",
      correlation_id: "corr_unassigned",
    });
    assert.equal(unassigned.ok, false);
    assert.equal(unassigned.code, "SKILL_NOT_ASSIGNED");

    const incompatible = h.service.requestAssignment(ownerCtx(), skillId, "agent_beta");
    assert.equal(incompatible.ok, false);
    if (incompatible.ok) return;
    assert.equal(incompatible.code, "SKILL_AGENT_INCOMPATIBLE");

    const denied = await h.service.executeForAgent({
      actor: agentCtx("agent_beta").actor,
      owner_id: OWNER,
      agent_id: "agent_beta",
      skill_name: "echo_value",
      input: { value: "hello" },
      project_id: "proj_alpha",
      correlation_id: "corr_incompatible",
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.code, "SKILL_NOT_ASSIGNED");
  });

  it("enforces permission ceilings, autonomy and cross-project scope", async () => {
    const h = harness();
    const privileged = h.service.create(ownerCtx(), {
      name: "sandbox_skill",
      description: "Requires sandbox execution.",
      compatible_agents: ["agent_alpha"],
      required_tools: ["echo"],
      required_permissions: ["exec:run:sandbox"],
    });
    assert.equal(privileged.ok, true);
    if (!privileged.ok) return;
    const version = h.service.publishVersion(ownerCtx(), privileged.data.skill.skill_id, {
      input_schema: inputSchema,
      steps: [{ tool: "echo", args: { value: "{{input.value}}" } }],
      assertions: [],
    });
    assert.equal(version.ok, true);
    if (!version.ok) return;
    await h.service.replay(
      ownerCtx(),
      privileged.data.skill.skill_id,
      version.data.version.version,
      {
        value: "hello",
      },
    );
    const denied = h.service.requestAssignment(
      ownerCtx(),
      privileged.data.skill.skill_id,
      "agent_alpha",
    );
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "SKILL_PERMISSION_DENIED");

    const { skillId } = await createReadySkill(h);
    await assign(h, skillId);
    const crossProject = await h.service.executeForAgent({
      actor: agentCtx().actor,
      owner_id: OWNER,
      agent_id: "agent_alpha",
      skill_name: "echo_value",
      input: { value: "hello", project_id: "proj_other" },
      project_id: "proj_alpha",
      correlation_id: "corr_cross_project",
    });
    assert.equal(crossProject.ok, false);
    assert.equal(crossProject.code, "SKILL_CROSS_PROJECT_ACCESS");

    const secret = await h.service.executeForAgent({
      actor: agentCtx().actor,
      owner_id: OWNER,
      agent_id: "agent_alpha",
      skill_name: "echo_value",
      input: { value: "hello", api_key: "sk-do-not-store" },
      project_id: "proj_alpha",
      correlation_id: "corr_secret",
    });
    assert.equal(secret.ok, false);
    assert.equal(secret.code, "SKILL_SECRET_INPUT");
  });

  it("keeps immutable versions and supports a verified rollback", async () => {
    const h = harness();
    const { skillId, version } = await createReadySkill(h);
    const second = h.service.publishVersion(ownerCtx(), skillId, {
      input_schema: inputSchema,
      steps: [{ tool: "echo", args: { value: "{{input.value}}" } }],
      assertions: [{ path: "steps.0.echo", equals: "hello" }],
      change_record: "Second immutable version.",
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.data.version.version, 2);
    const replay = await h.service.replay(ownerCtx(), skillId, 2, { value: "hello" });
    assert.equal(replay.ok, true);
    const approved = h.service.approve(ownerCtx(), skillId, 2);
    assert.equal(approved.ok, true);
    h.service.enable(ownerCtx(), skillId);

    const rolled = h.service.rollback(
      ownerCtx(),
      skillId,
      version,
      "Restore the verified version.",
    );
    assert.equal(rolled.ok, true);
    if (!rolled.ok) return;
    assert.equal(rolled.data.skill.active_version, version);
    assert.equal(rolled.data.skill.lifecycle_state, "enabled");
    assert.equal(h.service.versions(skillId).length, 2);
    assert.ok(h.service.changes(skillId).some((change) => change.change_type === "rolled_back"));
  });

  it("requires benchmark evidence for high-risk approval and records case-level evidence", async () => {
    const h = harness();
    const highRisk = h.service.create(ownerCtx(), {
      name: "high_risk_skill",
      description: "High-risk operation.",
      category: "security",
      compatible_agents: ["agent_alpha"],
      required_tools: ["echo"],
      required_permissions: ["workspace:read"],
      risk_level: "high",
    });
    assert.equal(highRisk.ok, true);
    if (!highRisk.ok) return;
    const version = h.service.publishVersion(ownerCtx(), highRisk.data.skill.skill_id, {
      input_schema: inputSchema,
      steps: [{ tool: "echo", args: { value: "{{input.value}}" } }],
      assertions: [{ path: "steps.0.echo", equals: "hello" }],
    });
    assert.equal(version.ok, true);
    if (!version.ok) return;
    await h.service.replay(ownerCtx(), highRisk.data.skill.skill_id, 1, { value: "hello" });
    h.service.validate(ownerCtx(), highRisk.data.skill.skill_id, 1);
    const blocked = h.service.approve(ownerCtx(), highRisk.data.skill.skill_id, 1);
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, "SKILL_BENCHMARK_REQUIRED");

    const failed = await h.service.benchmark(ownerCtx(), highRisk.data.skill.skill_id, 1, [
      { case_id: "good", input: { value: "hello" } },
      { case_id: "bad", input: { value: "other" } },
    ]);
    assert.equal(failed.ok, false);
    assert.equal(h.service.benchmarks(highRisk.data.skill.skill_id, 1).length, 2);

    const passed = await h.service.benchmark(ownerCtx(), highRisk.data.skill.skill_id, 1, [
      { case_id: "good-1", input: { value: "hello" } },
      { case_id: "good-2", input: { value: "hello" } },
    ]);
    assert.equal(passed.ok, true);
    if (!passed.ok) return;
    assert.equal(passed.data.summary.passed, 2);
    assert.equal(passed.data.summary.failed, 0);
    const approved = h.service.approve(ownerCtx(), highRisk.data.skill.skill_id, 1);
    assert.equal(approved.ok, true);
  });

  it("times out and cancels governed skill execution", async () => {
    const h = harness({ slowMs: 300 });
    const { skillId } = await createReadySkill(
      h,
      { name: "slow_skill" },
      { tool: "slow", enable: false },
    );
    const timedOut = await h.service.execute(ownerCtx({ timeout_ms: 100 }), "slow_skill", {
      value: "hello",
    });
    assert.equal(timedOut.ok, false);
    if (timedOut.ok) return;
    assert.equal(timedOut.code, "SKILL_TIMEOUT");
    assert.equal(
      h.service.runs(skillId).some((run) => run.error_code === "SKILL_TIMEOUT"),
      true,
    );

    const controller = new AbortController();
    controller.abort();
    const cancelled = await h.service.execute(
      ownerCtx({ signal: controller.signal }),
      "slow_skill",
      {
        value: "hello",
      },
    );
    assert.equal(cancelled.ok, false);
    if (cancelled.ok) return;
    assert.equal(cancelled.code, "SKILL_CANCELLED");
  });

  it("executes an approved and assigned skill through the delegation pathway", async () => {
    const h = harness();
    const { skillId } = await createReadySkill(h, {
      compatible_agents: ["engineering_director"],
      required_tools: [],
      required_permissions: [],
      min_autonomy: "L2",
    });
    await assign(h, skillId, "engineering_director");

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-skill-delegation-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const now = "2026-11-22T15:00:00.000Z";
    const delegationStore = new SqliteDelegationStore({ dbPath: path.join(dir, "delegation.db") });
    cleanups.push(() => delegationStore.close());
    const approvals = new ApprovalService({
      designatedOwnerId: OWNER,
      auditLogger: h.auditLogger,
      clock: () => new Date(now),
    });
    const skillExecutor: DelegationSkillExecutor = {
      execute: (request) => h.service.executeForAgent(request),
    };
    const engine = new DelegationEngine({
      store: delegationStore,
      approvals,
      auditLogger: h.auditLogger,
      systemConfig,
      clock: () => new Date(now),
      agentDefinitions: toDepartmentAgentDefinitions(),
      skillExecutor,
      maxConcurrentTasks: 2,
    });
    const projectId = "dproj_skill_ecosystem";
    delegationStore.createProject({
      project_id: projectId,
      name: "Skill execution project",
      objective: "Execute an approved skill through delegation.",
      context: {},
      allowed_agent_ids: ["engineering_director"],
      owner_id: OWNER,
      created_at: now,
      updated_at: now,
    });
    delegationStore.seedDepartmentAgentState(["engineering_director"], now);
    const taskId = "dtask_skill_ecosystem";
    delegationStore.createTask({
      task: {
        task_id: taskId,
        project_id: projectId,
        parent_task_id: null,
        root_task_id: taskId,
        agent_id: "engineering_director",
        department: "engineering",
        status: "QUEUED",
        action: "agent:skill",
        resource_id: "skill:echo_value",
        environment: "local",
        title: "Run echo skill",
        description: "Run the approved echo skill.",
        input: {
          skill_name: "echo_value",
          skill_input: { value: "hello" },
        },
        output: null,
        error: null,
        risk_level: "low",
        approval_id: null,
        approval_required: false,
        depth: 0,
        max_depth: 2,
        retry_count: 0,
        max_retries: 1,
        timeout_ms: 30_000,
        priority: 50,
        deadline_at: null,
        idempotency_key: null,
        dependencies: [],
        child_task_ids: [],
        correlation_id: "corr_delegation_skill",
        cancellation_requested: false,
        lease_owner: null,
        lease_token: null,
        lease_generation: 0,
        lease_expires_at: null,
        lease_heartbeat_at: null,
        attempt_count: 0,
        recovery_count: 0,
        next_attempt_at: null,
        started_at: null,
        finished_at: null,
        created_at: now,
        updated_at: now,
      },
      event: {
        event_id: "evt_dtask_skill_ecosystem",
        task_id: taskId,
        event_type: "task.queued",
        from_status: null,
        to_status: "QUEUED",
        actor_id: OWNER,
        message: "Queued delegated skill execution.",
        metadata: {},
        created_at: now,
      },
    });
    const summary = await engine.processQueue(1);
    assert.equal(summary.processed, 1);
    assert.equal(summary.completed, 1);
    const task = delegationStore.getTask(taskId);
    assert.equal(task?.status, "COMPLETED");
    assert.match(JSON.stringify(task?.output), /hello/);
    assert.equal(
      h.service.runs(skillId).some((run) => run.actor_id === "engineering_director"),
      true,
    );
  });

  it("attaches only assigned and enabled skills to mission delegation requests", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-skill-mission-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const missionStore = new SqliteMissionStore({ dbPath: path.join(dir, "mission.db") });
    cleanups.push(() => missionStore.close());
    const clock = () => new Date("2026-11-22T15:00:00.000Z");
    const auditLogger = new AuditLogger({
      storage: new InMemoryAuditStorage(),
      clock,
      idGenerator: (() => {
        let n = 0;
        return () => `evt_mission_skill_${++n}`;
      })(),
    });
    const contextService = new ContextService({ store: missionStore, clock, auditLogger });
    const compiler = new MissionCompiler({
      store: missionStore,
      contextService,
      auditLogger,
      clock,
      listProjects: () => [],
      skillCatalog: {
        listForAgent: () => [
          {
            skill_id: "skill_echo",
            name: "echo_value",
            description: "Echo a value.",
            category: "engineering",
            risk_level: "low",
            version: 1,
            supported_tasks: ["engineering"],
          },
        ],
      },
    });
    const compiled = compiler.compile(
      {
        instruction:
          "Build a website for a local bakery with a menu, contact page, and launch checklist.",
      },
      {
        actor: {
          id: OWNER,
          type: "owner",
          trusted_autonomy_level: "L4",
          trusted_authenticated: true,
        },
        correlation_id: "corr_mission_skill",
      },
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    assert.ok(compiled.mission.plan.delegation_requests.length > 0);
    for (const request of compiled.mission.plan.delegation_requests) {
      const available = request.input.available_skills as Array<{ name: string }>;
      assert.equal(available.length, 1);
      assert.equal(available[0]?.name, "echo_value");
    }
  });

  it("quarantines imported skills until the owner tests them", async () => {
    const h = harness();
    const imported = h.service.create(ownerCtx(), {
      name: "imported_skill",
      description: "Imported from an external source.",
      source: "imported",
      category: "general",
      compatible_agents: ["agent_alpha"],
      required_tools: ["echo"],
    });
    assert.equal(imported.ok, true);
    if (!imported.ok) return;
    assert.equal(imported.data.skill.lifecycle_state, "quarantined");
    const version = h.service.publishVersion(ownerCtx(), imported.data.skill.skill_id, {
      input_schema: inputSchema,
      steps: [{ tool: "echo", args: { value: "{{input.value}}" } }],
      assertions: [],
    });
    assert.equal(version.ok, true);
    if (!version.ok) return;
    const replay = await h.service.replay(ownerCtx(), imported.data.skill.skill_id, 1, {
      value: "hello",
    });
    assert.equal(replay.ok, true);
    assert.equal(
      h.service.inspect(OWNER, imported.data.skill.skill_id)?.skill.lifecycle_state,
      "tested",
    );
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
