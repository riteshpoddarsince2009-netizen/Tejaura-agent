import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import systemConfig from "../../core/configuration/system.json" with { type: "json" };
import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import {
  DelegationEngine,
  SqliteDelegationStore,
  ToolSelector,
  type DelegationSandboxExecutor,
} from "../../agents/index.ts";
import {
  AutonomousCoreService,
  SqliteAutonomousCoreStore,
  SearxngSearchProvider,
  StaticSearchProvider,
  WikipediaSearchProvider,
} from "../autonomous-core/index.ts";
import type { EgressFetcher } from "../research/index.ts";
import { ResearchService, SqliteResearchStore } from "../research/index.ts";
import { ContextService } from "../context/index.ts";
import {
  CeoOrchestrator,
  MissionCompiler,
  MissionRuntime,
  SqliteMissionStore,
} from "../missions/index.ts";

const OWNER_ID = "owner_autonomous_core";
const OTHER_OWNER_ID = "owner_autonomous_other";
const cleanups: Array<() => void> = [];

const actor: PolicyActor = {
  id: OWNER_ID,
  type: "owner",
  trusted_authenticated: true,
  trusted_autonomy_level: "L4",
};

const ctx = { actor, correlation_id: "corr_autonomous_core" };

function testProject(dir: string) {
  return {
    project_id: "proj_acore_test",
    name: "Autonomous Core Test Project",
    slug: "autonomous-core-test",
    description: "Isolated project for autonomous core tests.",
    project_type: "website",
    environment: "sandbox",
    workspace_path: dir,
    status: "active",
  };
}

function makeFetcher(htmlByHost: Record<string, string> = {}): EgressFetcher {
  return {
    async fetch(url) {
      const host = new URL(url).hostname;
      const body =
        htmlByHost[host] ??
        htmlByHost.default ??
        `<html><title>${host}</title><body>${"A".repeat(120)}</body></html>`;
      return {
        status: 200,
        final_url: url,
        content_type: "text/html",
        body,
        bytes: Buffer.byteLength(body),
      };
    },
  };
}

function makeHarness(
  options: {
    sandboxExecutor?: DelegationSandboxExecutor;
    htmlByHost?: Record<string, string>;
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-acore-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = new Date("2026-12-29T10:00:00.000Z");
  const clock = () => now;
  let seq = 0;
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_acore_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER_ID,
    auditLogger,
    clock,
    idGenerator: () => `apr_acore_${++seq}`,
  });
  const delegationStore = new SqliteDelegationStore({
    dbPath: path.join(dir, "delegation.db"),
  });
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
  const compiler = new MissionCompiler({
    store: missionStore,
    contextService,
    toolSelector: new ToolSelector(),
    clock,
    auditLogger,
    modelAssistAvailable: true,
    listProjects: () => [testProject(dir)],
    resolveProject: (projectId) => (projectId === "proj_acore_test" ? testProject(dir) : null),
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
  const researchStore = new SqliteResearchStore({ dbPath: path.join(dir, "research.db") });
  const research = new ResearchService({
    store: researchStore,
    fetcher: makeFetcher(options.htmlByHost),
    auditLogger,
    clock,
  });
  const store = new SqliteAutonomousCoreStore({ dbPath: path.join(dir, "autonomous.db") });
  const core = new AutonomousCoreService({
    store,
    compiler,
    ceo,
    runtime,
    auditLogger,
    research,
    context: contextService,
    search: new StaticSearchProvider([
      {
        title: "Synthetic research source",
        url: "https://research.example.test/source",
        snippet: "A bounded synthetic source for the core lifecycle test.",
        provider: "test",
        rank: 1,
      },
    ]),
    clock,
    defaults: {
      use_local_model: false,
      engineering_model: false,
      live_test: false,
      auto_approve_plan: false,
      research_limit: 3,
    },
    maxAttempts: 2,
  });
  cleanups.push(() => {
    store.close();
    researchStore.close();
    delegationStore.close();
    missionStore.close();
  });
  return {
    dir,
    clock,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    auditLogger,
    delegationEngine,
    missionStore,
    contextService,
    compiler,
    ceo,
    runtime,
    research,
    store,
    core,
  };
}

function engineeringSandbox(
  options: {
    failFirst?: boolean;
    testEvidence?: boolean;
    simulated?: boolean;
  } = {},
): DelegationSandboxExecutor & { calls: number } {
  const executor = {
    calls: 0,
    async runEngineeringTask() {
      executor.calls += 1;
      if (options.failFirst && executor.calls === 1) {
        return {
          ok: false,
          error: {
            code: "TEST_EXECUTION_FAILED",
            message: "The test command failed on the first attempt.",
            retryable: false,
          },
        };
      }
      const simulated = options.simulated !== false;
      const result: Record<string, unknown> = {
        operation: "run_tests",
        cwd: "/workspace",
        uid: 10001,
        changed_files: ["src/app.js"],
        sandbox_provider: "test_deterministic",
        isolation_level: "test_only",
        os_isolated: true,
        simulated,
        duration_ms: 12,
      };
      if (options.testEvidence !== false) {
        result.test_evidence = {
          executed: true,
          command: "node --test",
          exit_code: 0,
          timed_out: false,
          duration_ms: 12,
          output: "TAP version 13\n# tests 1\n# pass 1\n# fail 0",
          test_failed: false,
          simulated,
        };
      }
      return { ok: true, result };
    },
  };
  return executor;
}

async function settle(
  h: ReturnType<typeof makeHarness>,
  taskId: string,
  maxTicks = 20,
): Promise<void> {
  for (let tick = 0; tick < maxTicks; tick += 1) {
    await h.runtime.tick();
    await h.core.reconcile(OWNER_ID);
    const current = h.store.getTask(OWNER_ID, taskId);
    if (
      current &&
      [
        "completed",
        "completed_with_findings",
        "failed",
        "cancelled",
        "awaiting_approval",
        "awaiting_owner_input",
      ].includes(current.status)
    ) {
      return;
    }
  }
}

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe("Autonomous Core — durable reasoning, research, execution and recovery", () => {
  it("persists tasks with owner isolation, checkpoints and events", () => {
    const h = makeHarness();
    const created = h.core.ingest(
      {
        objective: "Research local-first AI operating systems and produce an evidence brief.",
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.data.status, "draft");
    assert.equal(h.store.getTask(OWNER_ID, created.data.task_id)?.task_id, created.data.task_id);
    assert.equal(h.store.getTask(OTHER_OWNER_ID, created.data.task_id), null);
    assert.equal(h.store.listEvents(OWNER_ID, created.data.task_id).length, 1);
    assert.equal(h.store.listCheckpoints(OWNER_ID, created.data.task_id).length, 1);
    assert.equal(h.core.getTask(OTHER_OWNER_ID, created.data.task_id).ok, false);
  });

  it("performs guarded internet research, compiles, executes and verifies a research mission", async () => {
    const h = makeHarness({
      htmlByHost: {
        "research.example.test":
          "<html><title>Local-first AI systems</title><body>Local-first AI systems keep inference and private data on the owner host while external research remains an explicit, bounded action.</body></html>",
      },
    });
    const created = h.core.ingest(
      {
        objective:
          "Research local-first AI operating systems and produce an evidence brief with the key trade-offs.",
        research_query: "local-first AI operating systems",
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const started = await h.core.start(created.data.task_id, {}, ctx);
    assert.equal(started.ok, true, JSON.stringify(started));
    if (!started.ok) return;
    assert.equal(started.data.status, "queued");
    assert.equal(started.data.research.evidence.length, 1);
    await settle(h, created.data.task_id);
    const detail = h.core.getTask(OWNER_ID, created.data.task_id);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    assert.ok(
      ["completed", "completed_with_findings"].includes(detail.data.task.status),
      `unexpected status ${detail.data.task.status}: ${JSON.stringify(detail.data.task.error)}`,
    );
    assert.equal(detail.data.task.research.performed, true);
    assert.equal(detail.data.task.research.evidence[0]?.domain, "research.example.test");
    assert.ok(detail.data.task.mission_ids.length >= 1);
    assert.ok(detail.data.events.some((event) => event.event_type === "task.research_evidence"));
    let memories = h.contextService.list(OWNER_ID, {
      scopes: ["research", "mission", "lesson"],
    });
    for (let attempt = 0; attempt < 20 && memories.length < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      memories = h.contextService.list(OWNER_ID, {
        scopes: ["research", "mission", "lesson"],
      });
    }
    assert.ok(memories.length >= 2);
    assert.ok(memories.some((entry) => entry.scope === "research"));
    assert.ok(memories.some((entry) => entry.scope === "mission"));
  });

  it("asks the owner for clarification instead of inventing missing information", async () => {
    const h = makeHarness();
    const created = h.core.ingest({ objective: "Build it" }, ctx);
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, "INVALID_OBJECTIVE");

    const validButAmbiguous = h.core.ingest(
      { objective: "Build the thing we discussed and make it work.", use_local_model: false },
      ctx,
    );
    assert.equal(validButAmbiguous.ok, true);
    if (!validButAmbiguous.ok) return;
    const started = await h.core.start(validButAmbiguous.data.task_id, {}, ctx);
    assert.equal(started.ok, true, JSON.stringify(started));
    if (!started.ok) return;
    if (started.data.status === "awaiting_owner_input") {
      assert.ok(started.data.clarifications.length > 0);
      const blocked = await h.core.start(started.data.task_id, {}, ctx);
      assert.equal(blocked.ok, false);
      if (!blocked.ok) assert.equal(blocked.code, "CLARIFICATION_REQUIRED");
    }
  });

  it("does not launch a model-assisted plan until the owner approves it", async () => {
    const h = makeHarness();
    const created = h.core.ingest(
      {
        objective:
          "Build a small website landing page with a tested call-to-action and a responsive layout.",
        project_id: "proj_acore_test",
        use_local_model: true,
        engineering_model: true,
        workspace_files: [
          {
            path: "src/app.js",
            content: "export const value = 'ok';\n",
          },
        ],
        test_command: "node --test",
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const started = await h.core.start(created.data.task_id, {}, ctx);
    assert.equal(started.ok, true, JSON.stringify(started));
    if (!started.ok) return;
    assert.equal(started.data.status, "awaiting_approval");
    const approved = h.core.approvePlan(created.data.task_id, ctx);
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.data.status, "queued");
    const cancelled = h.core.cancel(created.data.task_id, "test cleanup", ctx);
    assert.equal(cancelled.ok, true);
  });

  it("rejects an engineering mission that has no executed test evidence", async () => {
    const h = makeHarness({ sandboxExecutor: engineeringSandbox({ testEvidence: false }) });
    const created = h.core.ingest(
      {
        objective:
          "Build a tested website landing page with a working app source and a clear call-to-action.",
        project_id: "proj_acore_test",
        workspace_files: [
          {
            path: "src/app.js",
            content: "export const value = 'ok';\n",
          },
        ],
        test_command: "node --test",
        max_attempts: 1,
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const started = await h.core.start(created.data.task_id, {}, ctx);
    assert.equal(started.ok, true, JSON.stringify(started));
    await settle(h, created.data.task_id);
    const detail = h.core.getTask(OWNER_ID, created.data.task_id);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    assert.equal(detail.data.task.status, "failed");
    assert.ok(
      ["VERIFICATION_FAILED", "QA_FAILED", "QA_REJECTED"].includes(
        detail.data.task.error?.code ?? "",
      ),
      `unexpected error ${JSON.stringify(detail.data.task.error)}`,
    );
  });

  it("accepts executed test evidence from the engineering step result", async () => {
    const h = makeHarness({
      sandboxExecutor: engineeringSandbox({ testEvidence: true, simulated: false }),
    });
    const created = h.core.ingest(
      {
        objective:
          "Build a tested website landing page with a working app source and a clear call-to-action.",
        project_id: "proj_acore_test",
        workspace_files: [
          {
            path: "src/app.js",
            content: "export const value = 'ok';\n",
          },
        ],
        test_command: "node --test",
        max_attempts: 1,
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const started = await h.core.start(created.data.task_id, {}, ctx);
    assert.equal(started.ok, true, JSON.stringify(started));
    await settle(h, created.data.task_id);
    const detail = h.core.getTask(OWNER_ID, created.data.task_id);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    assert.ok(
      ["completed", "completed_with_findings"].includes(detail.data.task.status),
      JSON.stringify(detail.data.task.error),
    );
    const verification = detail.data.task.result.verification as Record<string, unknown>;
    assert.equal(verification.tests_executed, 1);
    assert.deepEqual(verification.test_exit_codes, [0]);
    assert.equal(verification.verified, true);
  });

  it("runs a bounded repair mission and still refuses simulated evidence", async () => {
    const sandbox = engineeringSandbox({ failFirst: true, testEvidence: true });
    const h = makeHarness({ sandboxExecutor: sandbox });
    const created = h.core.ingest(
      {
        objective:
          "Build a tested website landing page with a working app source and a clear call-to-action.",
        project_id: "proj_acore_test",
        workspace_files: [
          {
            path: "src/app.js",
            content: "export const value = 'ok';\n",
          },
        ],
        test_command: "node --test",
        max_attempts: 2,
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const started = await h.core.start(created.data.task_id, {}, ctx);
    assert.equal(started.ok, true, JSON.stringify(started));
    if (!started.ok) return;
    assert.equal(started.data.status, "queued");
    await settle(h, created.data.task_id, 40);
    const detail = h.core.getTask(OWNER_ID, created.data.task_id);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    assert.equal(detail.data.task.attempt, 2, JSON.stringify(detail.data.task.error));
    assert.equal(detail.data.task.mission_ids.length, 2);
    assert.ok(detail.data.events.some((event) => event.event_type === "task.repair_started"));
    assert.equal(detail.data.task.status, "failed");
    assert.equal(detail.data.task.error?.code, "QA_REJECTED");
    assert.equal(sandbox.calls, 2);
  });

  it("recovers a task interrupted before mission creation and allows a clean restart", async () => {
    const h = makeHarness();
    const created = h.core.ingest(
      {
        objective:
          "Research local-first data ownership models and produce an evidence brief with cited trade-offs.",
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const task = h.store.getTask(OWNER_ID, created.data.task_id);
    assert.ok(task);
    task.status = "researching";
    task.phase = "research";
    h.store.updateTask(task);

    const report = await h.core.reconcile(OWNER_ID);
    assert.equal(report.failed, 1);
    const interrupted = h.store.getTask(OWNER_ID, created.data.task_id);
    assert.equal(interrupted?.status, "failed");
    assert.equal(interrupted?.error?.code, "INTERRUPTED_BEFORE_MISSION");
    assert.equal(interrupted?.error?.retryable, true);

    const restarted = await h.core.start(created.data.task_id, {}, ctx);
    assert.equal(restarted.ok, true);
    await settle(h, created.data.task_id);
    const final = h.store.getTask(OWNER_ID, created.data.task_id);
    assert.ok(
      ["completed", "completed_with_findings"].includes(final?.status ?? ""),
      JSON.stringify(final?.error),
    );
  });

  it("parses Wikipedia search results through the guarded fetcher", async () => {
    const provider = new WikipediaSearchProvider({
      fetcher: makeFetcher({
        "en.wikipedia.org": JSON.stringify({
          query: {
            search: [
              {
                title: "Local-first software",
                snippet: "Local-first software keeps <b>data</b> on the device.",
              },
              { title: "Edge computing", snippet: "Computation near the data source." },
            ],
          },
        }),
      }),
    });
    const outcome = await provider.search("local first", { limit: 2 });
    assert.equal(outcome.ok, true);
    if (!outcome.ok) return;
    assert.equal(outcome.data.length, 2);
    assert.equal(outcome.data[0]?.url, "https://en.wikipedia.org/wiki/Local-first_software");
    assert.equal(outcome.data[0]?.provider, "wikipedia");
    assert.ok(!outcome.data[0]?.snippet.includes("<b>"));
  });

  it("parses an owner-configured SearXNG endpoint and rejects non-HTTPS endpoints", async () => {
    const provider = new SearxngSearchProvider({
      endpoint: "https://search.example.test/search",
      fetcher: makeFetcher({
        "search.example.test": JSON.stringify({
          results: [
            {
              title: "Primary result",
              url: "https://docs.example.test/topic",
              content: "<p>Primary <b>source</b> content.</p>",
              engine: "brave",
            },
            { title: "Unsafe", url: "http://plain.example.test/topic", content: "x" },
          ],
        }),
      }),
    });
    const outcome = await provider.search("topic", { limit: 5 });
    assert.equal(outcome.ok, true);
    if (!outcome.ok) return;
    assert.equal(outcome.data.length, 1);
    assert.equal(outcome.data[0]?.provider, "brave");
    assert.equal(outcome.data[0]?.snippet, "Primary source content.");
    assert.throws(
      () =>
        new SearxngSearchProvider({
          endpoint: "http://search.example.test/search",
          fetcher: makeFetcher(),
        }),
      /HTTPS/,
    );
  });
});
