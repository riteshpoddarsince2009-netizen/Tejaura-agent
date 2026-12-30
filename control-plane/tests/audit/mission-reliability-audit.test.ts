import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import systemConfig from "../../../core/configuration/system.json" with { type: "json" };
import securityConfigDefault from "../../../core/security/security-config.example.json" with { type: "json" };
import type { SecurityConfig } from "../../../core/security/index.ts";
import { ApprovalService } from "../../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../../core/audit/index.ts";
import {
  AgentSandboxExecutor,
  DelegationEngine,
  SqliteDelegationStore,
  ToolSelector,
  type DelegationSandboxExecutor,
  type DelegationTaskRecord,
} from "../../../agents/index.ts";
import { AgentExecutionEngine, ContainerSandboxAdapter } from "../../../execution/index.ts";
import { SqliteOrchestrationStore } from "../../db/index.ts";
import { ContextService } from "../../context/index.ts";
import {
  CeoOrchestrator,
  MissionCompiler,
  MissionRuntime,
  SqliteMissionStore,
} from "../../missions/index.ts";
import { selectReconciliationTask } from "../../missions/ceo-orchestrator.ts";
import type { MissionStepRecord } from "../../missions/mission-types.ts";
import { createControlPlaneApp } from "../../server/create-control-plane-app.ts";

const OWNER_ID = "owner_audit";
const OWNER_PASS = "TejauraAuditPass!987654";
const cleanups: Array<() => void> = [];

function makeHarness(
  options: {
    projects?: Array<{
      project_id: string;
      name: string;
      description: string;
      workspace_path?: string;
      project_type?: string;
      environment?: string;
    }>;
    sandboxExecutor?: DelegationSandboxExecutor;
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-"));
  let now = new Date("2026-11-22T08:00:00.000Z");
  const clock = () => now;
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  let seq = 0;
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock,
    idGenerator: () => `evt_audit_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER_ID,
    auditLogger,
    clock,
    idGenerator: () => `apr_audit_${++seq}`,
  });
  const delegationDbPath = path.join(dir, "delegation.db");
  const delegationStore = new SqliteDelegationStore({ dbPath: delegationDbPath });
  const delegationEngine = new DelegationEngine({
    store: delegationStore,
    approvals,
    auditLogger,
    systemConfig,
    clock,
    maxConcurrentTasks: 4,
    sandboxExecutor: options.sandboxExecutor,
  });
  const missionStore = new SqliteMissionStore({ dbPath: path.join(dir, "mission.db") });
  const contextService = new ContextService({ store: missionStore, clock, auditLogger });
  const toolSelector = new ToolSelector();
  const compiler = new MissionCompiler({
    store: missionStore,
    contextService,
    toolSelector,
    clock,
    auditLogger,
    listProjects: () => options.projects ?? [],
  });
  const ceo = new CeoOrchestrator({
    store: missionStore,
    delegationEngine,
    compiler,
    auditLogger,
    clock,
  });
  const runtime = new MissionRuntime({
    delegationEngine,
    ceoOrchestrator: ceo,
    ownerId: () => OWNER_ID,
    auditLogger,
    clock,
    maxTasksPerTick: 20,
  });
  const actor = {
    id: OWNER_ID,
    type: "owner" as const,
    trusted_autonomy_level: "L4" as const,
    trusted_authenticated: true,
  };
  cleanups.push(() => {
    try {
      missionStore.close();
    } catch {
      // Already closed by a crash simulation.
    }
    try {
      delegationStore.close();
    } catch {
      // Already closed by a crash simulation.
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    delegationDbPath,
    clock,
    advance,
    approvals,
    auditStorage,
    auditLogger,
    delegationStore,
    delegationEngine,
    missionStore,
    contextService,
    toolSelector,
    compiler,
    ceo,
    runtime,
    actor,
    compileCtx: { actor, correlation_id: "corr_audit_compile" },
  };
}

async function waitFor<T>(
  probe: () => T | null | undefined | false,
  timeoutMs = 5_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = probe();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for condition.");
}

function websiteProject(workspacePath: string) {
  return {
    project_id: "proj_audit_website",
    name: "Audit Website",
    description: "A managed marketing website with a landing page.",
    workspace_path: workspacePath,
    project_type: "web_app",
    environment: "sandbox",
  };
}

async function findDockerCommand(): Promise<string[] | null> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-docker-"));
  try {
    for (const command of [["docker"], ["sudo", "-n", "docker"]]) {
      const adapter = new ContainerSandboxAdapter({
        dockerCommand: command,
        sandboxRoot: root,
      });
      const capabilities = await adapter.getCapabilities();
      if (capabilities.available) return command;
    }
    return null;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function docker(args: string[], dockerCommand: string[]): string {
  if (dockerCommand[0] === "sudo") {
    return execFileSync("sudo", ["-n", "docker", ...args], { encoding: "utf8" });
  }
  return execFileSync("docker", args, { encoding: "utf8" });
}

const dockerCommand = await findDockerCommand();

function makeWebsiteSandbox(dir: string): {
  executor: AgentSandboxExecutor;
  execStore: SqliteOrchestrationStore;
} {
  const execStore = new SqliteOrchestrationStore({
    dbPath: path.join(dir, "execution.db"),
  });
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T08:00:00.000Z"),
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER_ID,
    auditLogger,
    clock: () => new Date("2026-11-22T08:00:00.000Z"),
  });
  const container = new ContainerSandboxAdapter({
    dockerCommand: dockerCommand!,
    sandboxRoot: path.join(dir, "sandbox"),
    image: "node:22-alpine",
  });
  const executionEngine = new AgentExecutionEngine({
    store: execStore,
    approvals,
    auditLogger,
    systemConfig,
    policyConfig: {
      workspaceRoot: process.cwd(),
      allowedRelativePaths: ["sandbox"],
      defaultNetworkMode: "none",
      defaultBrowserMode: "disabled",
    },
    adapters: [container],
    defaultSandboxProvider: "isolated_container_v1",
  });
  cleanups.push(() => execStore.close());
  return {
    executor: new AgentSandboxExecutor({
      executionEngine,
      providerId: "isolated_container_v1",
      allowSimulatedProvider: false,
    }),
    execStore,
  };
}

async function startApiHarness() {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-api-"));
  const securityConfig: SecurityConfig = {
    ...(securityConfigDefault as SecurityConfig),
    argon2id: {
      ...(securityConfigDefault as SecurityConfig).argon2id,
      memoryCostKiB: 19456,
      timeCost: 2,
      parallelism: 1,
    },
  };
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: "synthetic-audit-control-plane-master-key-32",
    securityConfig,
    environment: "development",
    clock: () => new Date("2026-11-22T08:00:00.000Z"),
    missionRuntimeIntervalMs: 60_000,
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind audit server");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      bundle.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

function headers(cookie?: string, csrf = false): Record<string, string> {
  const value: Record<string, string> = {};
  if (cookie) value.Cookie = cookie;
  if (csrf) {
    value["Content-Type"] = "application/json";
    value["X-TEJAURA-CSRF"] = "1";
  }
  return value;
}

async function login(baseUrl: string): Promise<string> {
  const setup = await fetch(`${baseUrl}/api/auth/setup`, {
    method: "POST",
    headers: headers(undefined, true),
    body: JSON.stringify({
      owner_id: "owner_audit_api",
      username: "owner_audit_api",
      email: "owner_audit_api@example.com",
      password: OWNER_PASS,
    }),
  });
  assert.equal(setup.status, 201);
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: headers(undefined, true),
    body: JSON.stringify({ identifier: "owner_audit_api", password: OWNER_PASS }),
  });
  assert.equal(loginResponse.status, 200);
  return (loginResponse.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
}

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe("TEJAURA mission engine reliability audit", () => {
  it("deduplicates explicit keys and identical requests inside the automatic key window", () => {
    const h = makeHarness();
    const instruction =
      "Research the local AI market and produce an evidence brief with market metrics";
    const first = h.compiler.compile(
      { instruction, idempotency_key: "audit-idem-1" },
      h.compileCtx,
    );
    const replay = h.compiler.compile(
      { instruction, idempotency_key: "audit-idem-1" },
      h.compileCtx,
    );
    assert.equal(first.ok, true);
    assert.equal(replay.ok, true);
    if (!first.ok || !replay.ok) return;
    assert.equal(replay.duplicate, true);
    assert.equal(replay.mission.mission_id, first.mission.mission_id);

    const noKeyA = h.compiler.compile({ instruction }, h.compileCtx);
    const noKeyB = h.compiler.compile({ instruction }, h.compileCtx);
    assert.equal(noKeyA.ok, true);
    assert.equal(noKeyB.ok, true);
    if (!noKeyA.ok || !noKeyB.ok) return;
    assert.equal(noKeyA.duplicate, false);
    assert.equal(noKeyB.duplicate, true);
    assert.equal(noKeyA.mission.mission_id, noKeyB.mission.mission_id);
    assert.match(noKeyA.mission.idempotency_key ?? "", /^auto:\d+:[a-f0-9]{32}$/);
    assert.equal(h.missionStore.listMissions({ ownerId: OWNER_ID, limit: 20 }).length, 2);
  });

  it("returns the same root task when start is replayed for a running mission", () => {
    const h = makeHarness();
    const compiled = h.compiler.compile(
      {
        instruction:
          "Research the local AI market and produce an evidence brief with market metrics",
        idempotency_key: "audit-start-1",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const first = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_start_1",
    });
    const replay = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_start_2",
    });
    assert.equal(first.ok, true);
    assert.equal(replay.ok, true);
    if (!first.ok || !replay.ok) return;
    assert.equal(replay.data.root_task_id, first.data.root_task_id);
    assert.equal(replay.data.delegation_project_id, first.data.delegation_project_id);
    assert.equal(
      h.missionStore
        .listMissionEvents(compiled.mission.mission_id, 0, 200)
        .filter((event) => event.event_type === "mission.started").length,
      1,
    );
    assert.equal(
      h.missionStore
        .listMissionCheckpoints(compiled.mission.mission_id, 50)
        .filter((checkpoint) => checkpoint.state.phase === "started").length,
      1,
    );
  });

  it("treats a concurrent start with the same expected version as idempotent", () => {
    const h = makeHarness();
    const compiled = h.compiler.compile(
      {
        instruction:
          "Research the local AI market and produce an evidence brief with market metrics",
        idempotency_key: "audit-start-concurrent",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const mission = h.missionStore.getMission(compiled.mission.mission_id, OWNER_ID);
    assert.ok(mission);
    const first = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_start_concurrent_1",
      expected_version: mission.version,
    });
    const second = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_start_concurrent_2",
      expected_version: mission.version,
    });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.equal(second.data.root_task_id, first.data.root_task_id);
    assert.equal(
      h.delegationEngine.listTasks({
        projectId: first.data.delegation_project_id,
        limit: 50,
      }).length,
      1,
    );
  });

  it("finalizes mission start atomically and rejects a stale version without partial writes", () => {
    const h = makeHarness();
    const compiled = h.compiler.compile(
      {
        instruction:
          "Research the local AI market and produce an evidence brief with market metrics",
        idempotency_key: "audit-start-atomic",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const missionId = compiled.mission.mission_id;
    const mission = h.missionStore.getMission(missionId, OWNER_ID);
    assert.ok(mission);
    const steps = h.missionStore.getMissionSteps(missionId);
    const queuedStepIds = steps
      .filter((step) => step.status === "planned")
      .map((step) => step.step_id);
    const nowIso = h.clock().toISOString();
    const base = {
      missionId,
      ownerId: OWNER_ID,
      delegationProjectId: `dproj_mission_${missionId}`,
      checkpoint: { phase: "started" },
      startedAt: nowIso,
      updatedAt: nowIso,
      queuedStepIds,
      event: {
        mission_id: missionId,
        event_type: "mission.started" as const,
        actor_id: OWNER_ID,
        data: { root_task_id: `dtask_mission_${missionId}_root` },
        created_at: nowIso,
      },
      checkpointRecord: {
        checkpoint_id: `mchk_${missionId}`,
        mission_id: missionId,
        sequence: 0,
        state: { phase: "started", status: "running" },
        created_at: nowIso,
      },
    };
    const stale = h.missionStore.finalizeMissionStart({
      ...base,
      expectedVersion: mission.version + 1,
    });
    assert.equal(stale, null);
    assert.equal(h.missionStore.getMission(missionId, OWNER_ID)?.status, "compiled");
    assert.ok(h.missionStore.getMissionSteps(missionId).every((step) => step.status === "planned"));
    assert.equal(
      h.missionStore
        .listMissionEvents(missionId, 0, 200)
        .filter((event) => event.event_type === "mission.started").length,
      0,
    );
    assert.equal(h.missionStore.listMissionCheckpoints(missionId, 50).length, 0);

    const finalized = h.missionStore.finalizeMissionStart({
      ...base,
      expectedVersion: mission.version,
    });
    assert.ok(finalized);
    assert.equal(finalized.status, "running");
    assert.ok(
      h.missionStore
        .getMissionSteps(missionId)
        .every((step) => (queuedStepIds.includes(step.step_id) ? step.status === "queued" : true)),
    );
    assert.equal(
      h.missionStore
        .listMissionEvents(missionId, 0, 200)
        .filter((event) => event.event_type === "mission.started").length,
      1,
    );
    assert.equal(h.missionStore.listMissionCheckpoints(missionId, 50).length, 1);
  });

  it("serializes overlapping runtime ticks instead of processing the queue twice", async () => {
    const h = makeHarness();
    const original = h.delegationEngine.processQueue.bind(h.delegationEngine);
    let active = 0;
    let maxActive = 0;
    h.delegationEngine.processQueue = async (maxTasks: number) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 25));
      try {
        return await original(maxTasks);
      } finally {
        active -= 1;
      }
    };
    const [first, second] = await Promise.all([h.runtime.tick(), h.runtime.tick()]);
    assert.equal(maxActive, 1);
    assert.equal(first.errors.length, 0);
    assert.equal(second.errors.length, 0);
    assert.equal(h.runtime.getStatus().tick_count, 2);
  });

  it("tracks restart recoveries separately from the business retry budget", () => {
    const h = makeHarness();
    const created = h.delegationEngine.createObjective(
      {
        name: "Recovery budget audit",
        objective: "Research the local AI market and produce an evidence brief with market metrics",
      },
      { actor: h.actor, correlation_id: "corr_recovery_budget" },
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const root = h.delegationStore.claimNextQueuedTask(
      h.clock().toISOString(),
      "worker:audit",
      1_000,
    );
    assert.ok(root);
    assert.equal(root!.task_id, created.data.task.task_id);
    h.delegationStore.close();

    const store2 = new SqliteDelegationStore({ dbPath: h.delegationDbPath });
    const engine2 = new DelegationEngine({
      store: store2,
      approvals: h.approvals,
      auditLogger: h.auditLogger,
      systemConfig,
      clock: () => new Date(h.clock().getTime() + 120_000),
      maxConcurrentTasks: 4,
    });
    const recovery = engine2.recoverOnStartup();
    assert.equal(recovery.requeued.includes(root!.task_id), true);
    const recovered = store2.getTask(root!.task_id);
    assert.ok(recovered);
    assert.equal(recovered!.status, "QUEUED");
    assert.equal(recovered!.retry_count, 0);
    assert.equal(recovered!.recovery_count, 1);
    store2.close();
  });

  it("quarantines an interrupted task when its execution outcome is unknown", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-restart-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const executor: DelegationSandboxExecutor = {
      async runEngineeringTask() {
        calls += 1;
        if (calls === 1) await gate;
        return {
          ok: true,
          result: {
            simulated: false,
            test_evidence: {
              executed: true,
              exit_code: 0,
              output: "# tests 1\n# pass 1\n# fail 0\n",
            },
            changed_files: [],
          },
        };
      },
    };
    const h = makeHarness({
      projects: [websiteProject(dir)],
      sandboxExecutor: executor,
    });
    const compiled = h.compiler.compile(
      {
        instruction: "Improve the website landing page accessibility and run the existing tests",
        project_id: "proj_audit_website",
        workspace_files: [
          {
            path: "test/audit.test.js",
            content:
              "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('audit', () => assert.equal(2 + 2, 4));\n",
          },
        ],
        test_command: "node --test",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const started = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_restart_start",
    });
    assert.equal(started.ok, true);
    if (!started.ok) return;

    const running = h.delegationEngine.processQueue(10).catch(() => undefined);
    const engineering = await waitFor(() => {
      const tasks = h.delegationEngine.listTasks({
        projectId: started.data.delegation_project_id,
        limit: 50,
      });
      return tasks.find((task) => task.agent_id === "engineering" && task.status === "RUNNING");
    });
    assert.equal(calls, 1);

    h.delegationStore.close();

    const store2 = new SqliteDelegationStore({ dbPath: h.delegationDbPath });
    const engine2 = new DelegationEngine({
      store: store2,
      approvals: h.approvals,
      auditLogger: h.auditLogger,
      systemConfig,
      clock: () => new Date(h.clock().getTime() + 120_000),
      maxConcurrentTasks: 4,
      sandboxExecutor: executor,
      executionJobLookup: () => ({
        status: "failed",
        result: null,
        error: {
          code: "INTERRUPTED_DELEGATION_UNKNOWN_OUTCOME",
          message: "Execution outcome unknown after restart.",
          retryable: false,
        },
      }),
    });
    const recovery = engine2.recoverOnStartup();
    assert.equal(recovery.requeued.includes(engineering.task_id), false);
    assert.equal(recovery.failed.includes(engineering.task_id), true);
    assert.equal(store2.getTask(engineering.task_id)?.status, "FAILED");
    assert.equal(
      store2.getTask(engineering.task_id)?.error?.code,
      "INTERRUPTED_DELEGATION_UNKNOWN_OUTCOME",
    );

    release();
    await running;

    await engine2.processQueue(10);
    assert.equal(calls, 1);
    assert.equal(store2.getTask(engineering.task_id)?.status, "FAILED");
    store2.close();
  });

  it("resumes a mission start that crashed after creating the delegation project", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-start-recovery-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const h = makeHarness({ projects: [websiteProject(dir)] });
    const compiled = h.compiler.compile(
      {
        instruction: "Improve the website landing page accessibility and run the existing tests",
        project_id: "proj_audit_website",
        workspace_files: [
          {
            path: "test/audit.test.js",
            content:
              "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('audit', () => assert.equal(2 + 2, 4));\n",
          },
        ],
        test_command: "node --test",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const missionId = compiled.mission.mission_id;
    const projectId = `dproj_mission_${missionId}`;
    const rootTaskId = `dtask_mission_${missionId}_root`;
    const mission = h.missionStore.getMission(missionId, OWNER_ID);
    assert.ok(mission);
    const starting = h.missionStore.updateMission({
      missionId,
      ownerId: OWNER_ID,
      expectedVersion: mission.version,
      checkpoint: {
        phase: "starting",
        delegation_project_id: projectId,
        root_task_id: rootTaskId,
        start_requested_at: h.clock().toISOString(),
      },
      updatedAt: h.clock().toISOString(),
    });
    assert.ok(starting);
    const created = h.delegationEngine.createObjective(
      {
        name: "Recovered mission",
        objective: mission.objective,
        context: { mission_id: missionId },
        environment: mission.environment,
        priority: mission.plan.priority,
        idempotency_key: `mission:${missionId}`,
        project_id: projectId,
        task_id: rootTaskId,
      },
      { actor: h.actor, correlation_id: "corr_audit_start_recovery" },
    );
    assert.equal(created.ok, true);

    const recovery = h.ceo.recoverIncompleteMissionStarts(OWNER_ID, "corr_audit_start_recovery_2");
    assert.equal(recovery.resumed, 1);
    assert.equal(recovery.failed, 0);
    const resumed = h.missionStore.getMission(missionId, OWNER_ID);
    assert.equal(resumed?.status, "running");
    assert.equal(resumed?.delegation_project_id, projectId);
    assert.equal(resumed?.checkpoint?.root_task_id, rootTaskId);
    assert.equal(h.delegationEngine.listTasks({ projectId, limit: 20 }).length, 1);
    assert.equal(h.delegationEngine.listTasks({ projectId, limit: 20 })[0]?.task_id, rootTaskId);
    assert.equal(
      h.missionStore
        .listMissionEvents(missionId, 0, 200)
        .filter((event) => event.event_type === "mission.started").length,
      1,
    );
    assert.equal(
      h.missionStore
        .listMissionCheckpoints(missionId, 50)
        .filter((checkpoint) => checkpoint.state.phase === "started").length,
      1,
    );
    const secondRecovery = h.ceo.recoverIncompleteMissionStarts(
      OWNER_ID,
      "corr_audit_start_recovery_3",
    );
    assert.equal(secondRecovery.resumed, 0);
    assert.equal(
      h.missionStore
        .listMissionEvents(missionId, 0, 200)
        .filter((event) => event.event_type === "mission.started").length,
      1,
    );
  });

  it("quarantines interrupted tasks whose execution job already completed", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-recovery-outcome-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const h = makeHarness({ projects: [websiteProject(dir)] });
    const compiled = h.compiler.compile(
      {
        instruction: "Improve the website landing page accessibility and run the existing tests",
        project_id: "proj_audit_website",
        workspace_files: [
          {
            path: "test/audit.test.js",
            content:
              "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('audit', () => assert.equal(2 + 2, 4));\n",
          },
        ],
        test_command: "node --test",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const started = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_recovery_outcome",
    });
    assert.equal(started.ok, true);
    if (!started.ok) return;

    const claimed = h.delegationStore.claimNextQueuedTask(h.clock().toISOString());
    assert.ok(claimed);
    h.delegationStore.close();

    const store2 = new SqliteDelegationStore({ dbPath: h.delegationDbPath });
    const engine2 = new DelegationEngine({
      store: store2,
      approvals: h.approvals,
      auditLogger: h.auditLogger,
      systemConfig,
      clock: () => new Date(h.clock().getTime() + 120_000),
      maxConcurrentTasks: 4,
      executionJobLookup: () => ({
        status: "completed",
        result: { summary: "completed before restart" },
        error: null,
      }),
    });
    const recovery = engine2.recoverOnStartup();
    assert.equal(recovery.requeued.includes(claimed.task_id), false);
    assert.equal(recovery.failed.includes(claimed.task_id), true);
    const recovered = store2.getTask(claimed.task_id);
    assert.equal(recovered?.status, "FAILED");
    assert.equal(recovered?.error?.code, "RECOVERY_COMPLETED_JOB_REQUIRES_REVIEW");
    assert.deepEqual(recovered?.output, { summary: "completed before restart" });
    store2.close();
  });

  it("schedules a bounded backoff before retrying a failing task", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-retry-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    let calls = 0;
    const executor: DelegationSandboxExecutor = {
      async runEngineeringTask() {
        calls += 1;
        return {
          ok: false,
          error: {
            code: "SANDBOX_TEST_FAILED",
            message: "forced audit failure",
            retryable: true,
          },
        };
      },
    };
    const h = makeHarness({
      projects: [websiteProject(dir)],
      sandboxExecutor: executor,
    });
    const compiled = h.compiler.compile(
      {
        instruction: "Improve the website landing page accessibility and run the existing tests",
        project_id: "proj_audit_website",
        workspace_files: [
          {
            path: "test/audit.test.js",
            content:
              "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('audit', () => assert.equal(2 + 2, 4));\n",
          },
        ],
        test_command: "node --test",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const started = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_retry_start",
    });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    await h.delegationEngine.processQueue(10);
    const waiting = h.delegationEngine
      .listTasks({ projectId: started.data.delegation_project_id, limit: 50 })
      .find((task) => task.agent_id === "engineering");
    assert.ok(waiting);
    assert.equal(calls, 1);
    assert.equal(waiting.retry_count, 1);
    assert.equal(waiting.status, "QUEUED");
    assert.ok(waiting.next_attempt_at);
    const delayMs = Date.parse(waiting.next_attempt_at!) - h.clock().getTime();
    assert.equal(delayMs, 1_000);

    await h.delegationEngine.processQueue(10);
    assert.equal(calls, 1, "task must not run before next_attempt_at");
    h.advance(1_001);
    await h.delegationEngine.processQueue(10);
    const engineering = h.delegationEngine
      .listTasks({ projectId: started.data.delegation_project_id, limit: 50 })
      .find((task) => task.agent_id === "engineering");
    assert.ok(engineering);
    assert.equal(calls, 2);
    assert.equal(engineering.retry_count, 1);
    assert.equal(engineering.status, "FAILED");
    assert.equal(engineering.next_attempt_at, null);
  });

  it("verifies approvals against the policy catalog and task identity", async () => {
    const h = makeHarness();
    const runCase = async (
      approvalEnvironment: "sandbox" | "local" | "production",
      permission: string,
      expectedCode: string,
    ) => {
      const created = h.delegationEngine.createObjective(
        {
          name: `Approval binding audit ${expectedCode}`,
          objective:
            "Research the local AI market and produce an evidence brief with market metrics",
        },
        { actor: h.actor, correlation_id: `corr_${expectedCode}` },
      );
      assert.equal(created.ok, true);
      if (!created.ok) return;
      const root = created.data.task;
      const requested = h.approvals.requestApproval({
        task_id: root.task_id,
        action: root.action,
        requested_by: "ceo",
        environment: approvalEnvironment,
        reason: "Approval issued with mismatched environment or scope.",
        scope: {
          resources: [root.resource_id],
          permissions: [permission],
          single_use: true,
          expires_at: new Date(h.clock().getTime() + 60_000).toISOString(),
        },
        correlation_id: root.correlation_id,
      });
      assert.equal(requested.ok, true);
      if (!requested.ok) return;
      const decided = h.approvals.decideApproval({
        approval_id: requested.record.id,
        decision: "approved",
        reviewer: {
          actor_id: h.actor.id,
          actor_type: "owner",
          authenticated: true,
          auth_source: "audit_test",
        },
        reason: "Owner approved the mismatched approval.",
        correlation_id: root.correlation_id,
      });
      assert.equal(decided.ok, true);
      h.delegationStore.updateTask({
        taskId: root.task_id,
        approvalId: requested.record.id,
        approvalRequired: true,
        updatedAt: h.clock().toISOString(),
        event: {
          event_id: `evt_${root.task_id}_approval_binding`,
          task_id: root.task_id,
          event_type: "task.approval_required",
          from_status: root.status,
          to_status: root.status,
          actor_id: "audit",
          message: "Approval binding audit setup.",
          metadata: {},
          created_at: h.clock().toISOString(),
        },
      });
      await h.delegationEngine.processQueue(5);
      const failed = h.delegationStore.getTask(root.task_id);
      assert.ok(failed);
      assert.equal(failed!.status, "FAILED");
      assert.equal(failed!.error?.code, expectedCode);
      assert.equal(h.approvals.getApproval(requested.record.id)?.consumed_at, null);
    };

    await runCase("production", "agent:plan", "APPROVAL_ENVIRONMENT_NOT_ALLOWED");
    await runCase("sandbox", "publish:public", "APPROVAL_SCOPE_MISMATCH");
  });

  it("runs two missions concurrently without crossing project tasks", async () => {
    const h = makeHarness();
    const first = h.compiler.compile(
      {
        instruction:
          "Research the local AI market and produce an evidence brief with market metrics",
        idempotency_key: "audit-concurrent-1",
      },
      h.compileCtx,
    );
    const second = h.compiler.compile(
      {
        instruction:
          "Research the local renewable energy market and produce an evidence brief with market metrics",
        idempotency_key: "audit-concurrent-2",
      },
      h.compileCtx,
    );
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    const firstStart = h.ceo.startMission(first.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_concurrent_1",
    });
    const secondStart = h.ceo.startMission(second.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_concurrent_2",
    });
    assert.equal(firstStart.ok, true);
    assert.equal(secondStart.ok, true);
    if (!firstStart.ok || !secondStart.ok) return;
    await h.delegationEngine.processQueue(20);
    await h.runtime.tick();

    const firstTasks = h.delegationEngine.listTasks({
      projectId: firstStart.data.delegation_project_id,
      limit: 50,
    });
    const secondTasks = h.delegationEngine.listTasks({
      projectId: secondStart.data.delegation_project_id,
      limit: 50,
    });
    assert.ok(firstTasks.length > 0);
    assert.ok(secondTasks.length > 0);
    assert.equal(
      firstTasks.every((task) => task.project_id === firstStart.data.delegation_project_id),
      true,
    );
    assert.equal(
      secondTasks.every((task) => task.project_id === secondStart.data.delegation_project_id),
      true,
    );
    assert.equal(
      firstTasks.some((task) => secondTasks.some((other) => other.task_id === task.task_id)),
      false,
    );
    const firstDetail = h.ceo.getMissionDetail(first.mission.mission_id, OWNER_ID);
    const secondDetail = h.ceo.getMissionDetail(second.mission.mission_id, OWNER_ID);
    assert.equal(firstDetail.ok, true);
    assert.equal(secondDetail.ok, true);
    if (firstDetail.ok && secondDetail.ok) {
      assert.equal(firstDetail.data.mission.status, "completed");
      assert.equal(secondDetail.data.mission.status, "completed");
    }
  });

  it("keeps the configured concurrency limit for concurrent in-process queue workers", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const executor: DelegationSandboxExecutor = {
      async runEngineeringTask() {
        calls += 1;
        await gate;
        return {
          ok: true,
          result: {
            simulated: false,
            test_evidence: { executed: true, exit_code: 0, output: "# tests 1\n# pass 1\n" },
            changed_files: [],
          },
        };
      },
    };
    const h = makeHarness({ sandboxExecutor: executor });
    const nowIso = h.clock().toISOString();
    const project = h.delegationStore.createProject({
      project_id: "dproj_audit_limit",
      name: "Concurrency limit probe",
      objective: "Probe queue concurrency limits with blocked engineering tasks.",
      context: {},
      allowed_agent_ids: ["engineering"],
      owner_id: OWNER_ID,
      created_at: nowIso,
      updated_at: nowIso,
    });
    for (let index = 0; index < 8; index += 1) {
      const taskId = `dtask_audit_limit_${index}`;
      const task: DelegationTaskRecord = {
        task_id: taskId,
        project_id: project.project_id,
        parent_task_id: null,
        root_task_id: taskId,
        agent_id: "engineering",
        department: "engineering",
        status: "QUEUED",
        action: "agent:write_code",
        resource_id: `project:${project.project_id}`,
        environment: "sandbox",
        title: `Concurrency probe ${index}`,
        description: "Probe the queue concurrency limit.",
        input: { files: [], test_command: "node --test" },
        output: null,
        error: null,
        risk_level: "medium",
        approval_id: null,
        approval_required: false,
        depth: 0,
        max_depth: 2,
        retry_count: 0,
        max_retries: 0,
        timeout_ms: 10_000,
        priority: 50,
        deadline_at: null,
        idempotency_key: null,
        dependencies: [],
        child_task_ids: [],
        correlation_id: "corr_audit_limit",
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
        created_at: nowIso,
        updated_at: nowIso,
      };
      h.delegationStore.createTask({
        task,
        event: {
          event_id: `evt_${taskId}_created`,
          task_id: taskId,
          event_type: "task.created",
          from_status: null,
          to_status: "QUEUED",
          actor_id: "system:audit",
          message: "Queued for concurrency probe.",
          metadata: {},
          created_at: nowIso,
        },
      });
    }

    const first = h.delegationEngine.processQueue(10);
    const second = h.delegationEngine.processQueue(10);
    const active = await waitFor(() => {
      const count = h.delegationStore.countActiveTasks();
      return count >= 4 ? count : null;
    });
    assert.equal(active, 4);
    assert.equal(calls, 4);
    release();
    await Promise.all([first, second]);
    assert.equal(calls, 8);
    assert.equal(
      h.delegationEngine
        .listTasks({ projectId: project.project_id, limit: 20 })
        .every((task) => task.status === "COMPLETED"),
      true,
    );
  });

  it("does not guess between ambiguous reconciliation task candidates", () => {
    const step = {
      step_id: "mstep_1",
      agent_id: "research",
      action: "research",
    } as MissionStepRecord;
    const makeTask = (taskId: string, input: Record<string, unknown>) =>
      ({
        task_id: taskId,
        agent_id: "research",
        action: "research",
        input,
      }) as DelegationTaskRecord;
    const first = makeTask("dtask_1", {});
    const second = makeTask("dtask_2", {});
    assert.equal(selectReconciliationTask([first, second], step, new Set()), undefined);
    assert.equal(selectReconciliationTask([first], step, new Set())?.task_id, "dtask_1");
    const explicit = makeTask("dtask_explicit", { mission_step_id: "mstep_1" });
    assert.equal(
      selectReconciliationTask([explicit, first, second], step, new Set())?.task_id,
      "dtask_explicit",
    );
  });

  it("cancels a mission while the planning task is still queued", () => {
    const h = makeHarness();
    const compiled = h.compiler.compile(
      {
        instruction:
          "Research the local AI market and produce an evidence brief with market metrics",
        idempotency_key: "audit-cancel-queued-1",
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const started = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: "corr_audit_cancel_queued_start",
    });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const cancelled = h.ceo.cancelMission(
      compiled.mission.mission_id,
      h.actor,
      "corr_audit_cancel_queued",
      "Audit queued cancellation.",
    );
    assert.equal(cancelled.ok, true);
    if (cancelled.ok) {
      assert.equal(cancelled.data.mission.status, "cancelled");
      assert.equal(
        cancelled.data.steps.every((step) => step.status === "cancelled"),
        true,
      );
    }
    assert.ok(
      h.missionStore
        .listMissionEvents(compiled.mission.mission_id)
        .some((event) => event.event_type === "mission.cancelled"),
    );
    assert.ok(
      h.missionStore
        .listMissionCheckpoints(compiled.mission.mission_id)
        .some((checkpoint) => checkpoint.state.phase === "cancelled"),
    );
    const tasks = h.delegationEngine.listTasks({
      projectId: started.data.delegation_project_id,
      limit: 50,
    });
    assert.equal(
      tasks.every((task) => task.status === "CANCELLED"),
      true,
    );
  });

  it(
    "mission cancellation stops the underlying sandbox job",
    { skip: dockerCommand ? false : "Docker with node:22-alpine is unavailable." },
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-cancel-"));
      cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
      const sandbox = makeWebsiteSandbox(dir);
      const h = makeHarness({
        projects: [websiteProject(dir)],
        sandboxExecutor: sandbox.executor,
      });
      const compiled = h.compiler.compile(
        {
          instruction: "Improve the website landing page accessibility and run the existing tests",
          project_id: "proj_audit_website",
          workspace_files: [
            {
              path: "test/slow.test.js",
              content:
                "import test from 'node:test';\ntest('slow audit', async () => { await new Promise((resolve) => setTimeout(resolve, 6000)); });\n",
            },
          ],
          test_command: "node --test",
        },
        h.compileCtx,
      );
      assert.equal(compiled.ok, true);
      if (!compiled.ok) return;
      const started = h.ceo.startMission(compiled.mission.mission_id, {
        actor: h.actor,
        correlation_id: "corr_audit_cancel_start",
      });
      assert.equal(started.ok, true);
      if (!started.ok) return;

      const running = h.delegationEngine.processQueue(10).catch(() => undefined);
      const engineering = await waitFor(() => {
        const tasks = h.delegationEngine.listTasks({
          projectId: started.data.delegation_project_id,
          limit: 50,
        });
        return tasks.find((task) => task.agent_id === "engineering" && task.status === "RUNNING");
      }, 10_000);
      await waitFor(
        () =>
          docker(
            ["ps", "--filter", "name=tejaura-sbx-", "--format", "{{.Names}}"],
            dockerCommand!,
          ).trim(),
        10_000,
      );

      const cancelled = h.ceo.cancelMission(
        compiled.mission.mission_id,
        h.actor,
        "corr_audit_cancel",
        "Audit cancellation test.",
      );
      assert.equal(cancelled.ok, true);
      if (cancelled.ok) assert.equal(cancelled.data.mission.status, "cancelled");

      const tasksAtCancel = h.delegationEngine.listTasks({
        projectId: started.data.delegation_project_id,
        limit: 50,
      });
      const rootAtCancel = tasksAtCancel.find((task) => task.parent_task_id === null);
      assert.ok(rootAtCancel);
      assert.equal(rootAtCancel.status, "COMPLETED");
      const directCancel = h.delegationEngine.cancelTask(
        rootAtCancel.task_id,
        { actor: h.actor, correlation_id: "corr_audit_direct_cancel" },
        "Audit direct cancel probe.",
      );
      assert.equal(directCancel.ok, false);
      if (!directCancel.ok) assert.equal(directCancel.code, "TASK_ALREADY_TERMINAL");
      const engineeringAtCancel = tasksAtCancel.find(
        (task) => task.task_id === engineering.task_id,
      );
      assert.ok(engineeringAtCancel);
      assert.equal(engineeringAtCancel.status, "CANCELLED");

      await running;
      await waitFor(
        () =>
          docker(
            ["ps", "--filter", "name=tejaura-sbx-", "--format", "{{.Names}}"],
            dockerCommand!,
          ).trim() === ""
            ? true
            : null,
        10_000,
      );
      const jobs = sandbox.execStore.listAgentExecutionJobs({ limit: 20 });
      assert.ok(jobs.length > 0);
      assert.equal(
        jobs.some((job) => job.status === "completed"),
        false,
      );
      assert.ok(jobs.some((job) => job.status === "cancelled"));
      assert.ok(jobs.some((job) => job.error?.code === "EXECUTION_CANCELLED"));
      const after = h.delegationEngine.listTasks({
        projectId: started.data.delegation_project_id,
        limit: 50,
      });
      assert.equal(after.find((task) => task.task_id === engineering.task_id)?.status, "CANCELLED");
    },
  );

  it(
    "direct task cancellation stops the underlying sandbox job",
    { skip: dockerCommand ? false : "Docker with node:22-alpine is unavailable." },
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-audit-direct-cancel-"));
      cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
      const sandbox = makeWebsiteSandbox(dir);
      const h = makeHarness({
        projects: [websiteProject(dir)],
        sandboxExecutor: sandbox.executor,
      });
      const compiled = h.compiler.compile(
        {
          instruction: "Improve the website landing page accessibility and run the existing tests",
          project_id: "proj_audit_website",
          workspace_files: [
            {
              path: "test/slow.test.js",
              content:
                "import test from 'node:test';\ntest('slow audit', async () => { await new Promise((resolve) => setTimeout(resolve, 5000)); });\n",
            },
          ],
          test_command: "node --test",
        },
        h.compileCtx,
      );
      assert.equal(compiled.ok, true);
      if (!compiled.ok) return;
      const started = h.ceo.startMission(compiled.mission.mission_id, {
        actor: h.actor,
        correlation_id: "corr_audit_direct_cancel_start",
      });
      assert.equal(started.ok, true);
      if (!started.ok) return;
      const running = h.delegationEngine.processQueue(10).catch(() => undefined);
      const engineering = await waitFor(() => {
        const tasks = h.delegationEngine.listTasks({
          projectId: started.data.delegation_project_id,
          limit: 50,
        });
        return tasks.find((task) => task.agent_id === "engineering" && task.status === "RUNNING");
      }, 10_000);
      await waitFor(
        () =>
          docker(
            ["ps", "--filter", "name=tejaura-sbx-", "--format", "{{.Names}}"],
            dockerCommand!,
          ).trim(),
        10_000,
      );

      const cancelled = h.delegationEngine.cancelTask(
        engineering.task_id,
        { actor: h.actor, correlation_id: "corr_audit_direct_cancel" },
        "Audit direct cancellation test.",
      );
      assert.equal(cancelled.ok, true);
      assert.equal(h.delegationStore.getTask(engineering.task_id)?.status, "CANCELLED");

      await running;
      await waitFor(
        () =>
          docker(
            ["ps", "--filter", "name=tejaura-sbx-", "--format", "{{.Names}}"],
            dockerCommand!,
          ).trim() === ""
            ? true
            : null,
        10_000,
      );
      const jobs = sandbox.execStore.listAgentExecutionJobs({ limit: 20 });
      assert.ok(jobs.length > 0);
      assert.equal(
        jobs.some((job) => job.status === "completed"),
        false,
      );
      assert.ok(jobs.some((job) => job.status === "cancelled"));
      assert.ok(jobs.some((job) => job.error?.code === "EXECUTION_CANCELLED"));
    },
  );

  it("replays persisted SSE events after Last-Event-ID without losing ordering", async () => {
    const harness = await startApiHarness();
    cleanups.push(() => {
      void harness.close();
    });
    const cookie = await login(harness.baseUrl);
    const compiled = await fetch(`${harness.baseUrl}/api/missions/compile`, {
      method: "POST",
      headers: headers(cookie, true),
      body: JSON.stringify({
        instruction:
          "Research the local AI market and produce an evidence brief with market metrics",
        idempotency_key: "audit-sse-1",
      }),
    });
    assert.equal(compiled.status, 201);
    const compiledJson = (await compiled.json()) as {
      mission: { mission_id: string; version: number };
    };
    const started = await fetch(
      `${harness.baseUrl}/api/missions/${compiledJson.mission.mission_id}/start`,
      {
        method: "POST",
        headers: headers(cookie, true),
        body: JSON.stringify({ expected_version: compiledJson.mission.version }),
      },
    );
    assert.equal(started.status, 202);
    for (let tick = 0; tick < 8; tick += 1) {
      await fetch(`${harness.baseUrl}/api/runtime/tick`, {
        method: "POST",
        headers: headers(cookie, true),
        body: "{}",
      });
      const detail = await fetch(
        `${harness.baseUrl}/api/missions/${compiledJson.mission.mission_id}`,
        { headers: headers(cookie) },
      );
      const detailJson = (await detail.json()) as { mission: { status: string } };
      if (["completed", "failed"].includes(detailJson.mission.status)) break;
    }
    const eventsResponse = await fetch(
      `${harness.baseUrl}/api/missions/${compiledJson.mission.mission_id}/events`,
      { headers: headers(cookie) },
    );
    const eventsJson = (await eventsResponse.json()) as {
      events: Array<{ event_id: number }>;
    };
    assert.ok(eventsJson.events.length >= 3);
    const afterEventId = eventsJson.events[Math.floor(eventsJson.events.length / 2)].event_id;

    const controller = new AbortController();
    const stream = await fetch(
      `${harness.baseUrl}/api/missions/${compiledJson.mission.mission_id}/events/stream?after_event_id=${afterEventId}`,
      { headers: headers(cookie), signal: controller.signal },
    );
    assert.equal(stream.status, 200);
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && !text.includes("event: mission.terminal")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    controller.abort();
    try {
      await reader.cancel();
    } catch {
      // Abort intentionally closes the stream.
    }
    assert.match(text, /event: mission.snapshot/);
    assert.match(text, /event: mission.terminal/);
    const ids = [...text.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
    assert.ok(ids.length > 0);
    assert.equal(
      ids.every((id) => id > afterEventId),
      true,
    );
    assert.deepEqual(
      ids,
      [...ids].sort((a, b) => a - b),
    );
  });
});
