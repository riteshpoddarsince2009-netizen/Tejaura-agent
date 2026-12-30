import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  ReactAgentLoop,
  SqliteAgentLoopStore,
  type AgentBrain,
  type AgentDecision,
  type AgentToolDescriptor,
  type AgentToolGateway,
  type ToolExecutionRequest,
  type ToolExecutionResult,
} from "../agent-loop/index.ts";
import {
  ContextConsolidationScheduler,
  ContextService,
  type ContextEntryRecord,
  type ContextScope,
  type ContextServiceContext,
} from "../context/index.ts";
import { SqliteMissionStore } from "../missions/sqlite-mission-store.ts";

const OWNER = "owner_memory_phase8";
const NOW = "2026-11-22T00:00:00.000Z";
const cleanups: Array<() => void> = [];

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-context-memory-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock: () => new Date(NOW),
  });
  const store = new SqliteMissionStore({ dbPath: path.join(dir, "memory.db") });
  cleanups.push(() => store.close());
  const service = new ContextService({
    store,
    auditLogger,
    clock: () => new Date(NOW),
    workspaceRoot: path.join(dir, "workspace"),
  });
  const ctx: ContextServiceContext = {
    actor: {
      id: OWNER,
      type: "owner",
      trusted_autonomy_level: "L4",
      trusted_authenticated: true,
    },
    owner_id: OWNER,
    correlation_id: "corr_context_memory",
  };
  return { dir, store, service, ctx, auditStorage };
}

let seq = 0;
function seed(
  store: SqliteMissionStore,
  input: {
    scope: ContextScope;
    title: string;
    content: string;
    project_id?: string | null;
    mission_id?: string | null;
    agent_id?: string | null;
    tags?: string[];
    sensitivity?: ContextEntryRecord["sensitivity"];
    confidence?: number;
    memory_category?: ContextEntryRecord["memory_category"];
    verification_status?: ContextEntryRecord["verification_status"];
    created_at?: string;
    expires_at?: string | null;
  },
): ContextEntryRecord {
  const createdAt = input.created_at ?? NOW;
  return store.createContextEntry({
    entry_id: `ctx_seed_${++seq}`,
    owner_id: OWNER,
    scope: input.scope,
    project_id: input.project_id ?? null,
    mission_id: input.mission_id ?? null,
    conversation_id: null,
    agent_id: input.agent_id ?? null,
    title: input.title,
    content: input.content,
    tags: input.tags ?? [],
    sensitivity: input.sensitivity ?? "internal",
    source: "test",
    source_reference: null,
    authority:
      (input.verification_status ?? "confirmed") === "confirmed"
        ? "owner_confirmed"
        : "agent_observed",
    confidence: input.confidence ?? 0.5,
    memory_category: input.memory_category ?? "operational",
    verification_status: input.verification_status ?? "confirmed",
    superseded_by: null,
    expires_at: input.expires_at ?? null,
    version: 1,
    created_at: createdAt,
    updated_at: createdAt,
  });
}

describe("Phase 8 — memory and lessons", () => {
  it("expires stale facts, merges duplicate lessons, and keeps owner facts", () => {
    const { store, service, ctx } = harness();
    seed(store, {
      scope: "research",
      title: "Old market note",
      content: "Stale research that should expire.",
      created_at: "2026-01-01T00:00:00.000Z",
    });
    seed(store, {
      scope: "owner",
      title: "Owner preference",
      content: "Owner prefers concise weekly reports.",
      created_at: "2020-01-01T00:00:00.000Z",
    });
    const first = seed(store, {
      scope: "lesson",
      title: "Retry after failure",
      content: "First observation: the tool timed out.",
      project_id: "proj_memory",
      agent_id: "agent_ops",
      tags: ["retry"],
      confidence: 0.6,
      created_at: "2026-11-01T00:00:00.000Z",
    });
    const duplicate = seed(store, {
      scope: "lesson",
      title: "Retry after failure",
      content: "Second observation: a smaller request succeeded.",
      project_id: "proj_memory",
      agent_id: "agent_ops",
      tags: ["recovery"],
      confidence: 0.9,
      created_at: "2026-11-02T00:00:00.000Z",
    });
    seed(store, {
      scope: "decision",
      title: "Release gate",
      content: "Project A releases only after owner approval.",
      project_id: "proj_a",
      created_at: "2026-11-01T00:00:00.000Z",
    });
    seed(store, {
      scope: "decision",
      title: "Release gate",
      content: "Project B releases only after security review.",
      project_id: "proj_b",
      created_at: "2026-11-01T00:00:00.000Z",
    });

    const result = service.consolidate(ctx, { now: NOW });
    assert.equal(result.scanned, 6);
    assert.equal(result.expired, 1);
    assert.equal(result.merged, 1);
    assert.equal(result.duplicate_groups, 1);
    assert.equal(result.retained, 4);

    const canonical = service.getEntry(first.entry_id, OWNER);
    assert.ok(canonical);
    assert.match(canonical.content, /First observation/);
    assert.match(canonical.content, /Second observation/);
    assert.equal(canonical.confidence, 0.9);
    assert.deepEqual([...canonical.tags].sort(), ["consolidated", "recovery", "retry"]);

    const merged = service.getEntry(duplicate.entry_id, OWNER);
    assert.ok(merged?.expires_at);
    assert.ok(merged.expires_at <= NOW);
    assert.ok(merged.tags.includes("consolidated"));

    const ownerFact = service.list(OWNER, { scopes: ["owner"] })[0];
    assert.equal(ownerFact?.expires_at, null);
    const expiredResearch = service.list(OWNER, { scopes: ["research"] })[0];
    assert.ok(expiredResearch?.expires_at);
    assert.ok(expiredResearch.tags.includes("ttl_expired"));

    const lessons = service.retrieve(ctx, {
      query: "retry after failure",
      project_id: "proj_memory",
      scopes: ["lesson"],
      limit: 5,
    });
    assert.equal(lessons.entries.length, 1);
    assert.equal(lessons.entries[0]?.entry_id, first.entry_id);
    assert.ok(store.listContextEntries({ ownerId: OWNER, scopes: ["decision"] }).length === 2);
    assert.ok(
      store
        .listContextEntries({ ownerId: OWNER, scopes: ["decision"] })
        .every((entry) => entry.expires_at === null),
    );
  });

  it("denies memory consolidation and projection to non-owners or mismatched owners", () => {
    const { service, ctx } = harness();
    const agentCtx: ContextServiceContext = {
      ...ctx,
      actor: {
        id: "agent_ops",
        type: "agent",
        trusted_autonomy_level: "L3",
        trusted_authenticated: true,
      },
    };
    assert.throws(() => service.consolidate(agentCtx), /Only an authenticated owner/);
    assert.throws(() => service.projectMemory(agentCtx), /Only an authenticated owner/);
    assert.throws(
      () => service.projectMemory({ ...ctx, owner_id: "owner_other" }),
      /Owner context mismatch/,
    );
  });

  it("ranks recent lessons ahead of stale lessons at equal relevance", () => {
    const { store, service, ctx } = harness();
    seed(store, {
      scope: "lesson",
      title: "Deployment note old",
      content: "Deployment note from last year.",
      created_at: "2025-01-01T00:00:00.000Z",
    });
    const recent = seed(store, {
      scope: "lesson",
      title: "Deployment note recent",
      content: "Deployment note from yesterday.",
      created_at: "2026-11-21T00:00:00.000Z",
    });
    const selection = service.retrieve(ctx, {
      query: "deployment note",
      scopes: ["lesson"],
      limit: 1,
    });
    assert.equal(selection.entries[0]?.entry_id, recent.entry_id);
  });

  it("supports dry-run consolidation without mutating entries", () => {
    const { store, service, ctx } = harness();
    const first = seed(store, {
      scope: "lesson",
      title: "Same lesson",
      content: "First.",
      project_id: "proj_memory",
    });
    seed(store, {
      scope: "lesson",
      title: "Same lesson",
      content: "Second.",
      project_id: "proj_memory",
    });
    const result = service.consolidate(ctx, { now: NOW, dry_run: true });
    assert.equal(result.merged, 1);
    assert.equal(result.dry_run, true);
    assert.equal(service.getEntry(first.entry_id, OWNER)?.content, "First.");
    assert.equal(service.list(OWNER, { scopes: ["lesson"] }).length, 2);
  });

  it("runs consolidation through the scheduled job for every known owner", async () => {
    const { store, service, ctx } = harness();
    seed(store, {
      scope: "lesson",
      title: "Scheduled duplicate",
      content: "First.",
      project_id: "proj_memory",
    });
    seed(store, {
      scope: "lesson",
      title: "Scheduled duplicate",
      content: "Second.",
      project_id: "proj_memory",
    });
    const scheduler = new ContextConsolidationScheduler({
      contextService: service,
      ownerIds: () => store.listContextOwnerIds(),
      clock: () => new Date(NOW),
    });
    const result = await scheduler.runNow();
    assert.equal(result.owners, 1);
    assert.equal(result.merged, 1);
    assert.deepEqual(result.errors, []);
    assert.equal(service.list(OWNER, { scopes: ["lesson"] }).length, 2);
    assert.ok(
      service.retrieve(ctx, { query: "scheduled duplicate", scopes: ["lesson"] }).entries.length ===
        1,
    );
  });

  it("projects MEMORY.md and USER.md one-way without restricted or expired facts", () => {
    const { store, service, ctx, auditStorage } = harness();
    seed(store, {
      scope: "owner",
      title: "Owner profile",
      content: "The owner reviews the daily brief at 08:00.",
    });
    seed(store, {
      scope: "company",
      title: "Company positioning",
      content: "TEJAURA sells governed local automation.",
    });
    seed(store, {
      scope: "project",
      title: "Project memory",
      content: "Project Atlas uses the local model router.",
      project_id: "proj_atlas",
    });
    seed(store, {
      scope: "lesson",
      title: "Lesson memory",
      content: "Retry with a smaller request after a timeout.",
    });
    seed(store, {
      scope: "decision",
      title: "Restricted decision",
      content: "This restricted fact must not be projected.",
      sensitivity: "restricted",
    });
    seed(store, {
      scope: "research",
      title: "Expired research",
      content: "This expired fact must not be projected.",
      expires_at: "2026-01-01T00:00:00.000Z",
    });

    const result = service.projectMemory(ctx);
    assert.ok(fs.existsSync(result.memory_path));
    assert.ok(fs.existsSync(result.user_path));
    assert.equal(result.skipped_entries, 2);
    const memory = fs.readFileSync(result.memory_path, "utf8");
    const user = fs.readFileSync(result.user_path, "utf8");
    assert.match(memory, /Project memory/);
    assert.match(memory, /Lesson memory/);
    assert.match(user, /Owner profile/);
    assert.match(user, /Company positioning/);
    assert.doesNotMatch(memory, /Restricted decision/);
    assert.doesNotMatch(memory, /Expired research/);
    assert.doesNotMatch(user, /Restricted decision/);
    assert.match(memory, /one-way output/);

    fs.writeFileSync(result.memory_path, "manual edit", "utf8");
    service.projectMemory(ctx);
    assert.doesNotMatch(fs.readFileSync(result.memory_path, "utf8"), /manual edit/);
    assert.ok(auditStorage.getEvents().some((event) => event.event_type === "context.projected"));
  });

  it("writes a lesson when a retry succeeds after a corrected tool call", async () => {
    const { dir, store, service } = harness();
    const agentStore = new SqliteAgentLoopStore({ dbPath: path.join(dir, "agent.db") });
    cleanups.push(() => agentStore.close());
    const auditStorage = new InMemoryAuditStorage();
    const auditLogger = new AuditLogger({
      storage: auditStorage,
      clock: () => new Date(NOW),
    });
    const tool: AgentToolDescriptor = {
      tool_id: "tool_fs_read",
      name: "fs_read",
      description: "Read a file.",
      risk_level: "low",
      input_schema: { type: "object" },
      destructive: false,
      requires_approval: false,
    };
    const brain: AgentBrain = {
      async decide(): Promise<AgentDecision> {
        const call = brainCalls++;
        if (call === 0) {
          return { type: "tool", tool: "fs_read", args: { path: "large.txt" }, rationale: "read" };
        }
        if (call === 1) {
          return { type: "tool", tool: "fs_read", args: { path: "small.txt" }, rationale: "retry" };
        }
        return { type: "final", answer: "Recovered." };
      },
    };
    let brainCalls = 0;
    const gateway: AgentToolGateway = {
      listTools: () => [tool],
      async execute(_request: ToolExecutionRequest): Promise<ToolExecutionResult> {
        if (gatewayCalls++ === 0) {
          return {
            status: "error",
            observation: { error: "timeout" },
            error: { code: "TOOL_TIMEOUT", message: "The first request timed out." },
            retryable: true,
            destructive: false,
          };
        }
        return { status: "success", observation: { content: "small file" } };
      },
    };
    let gatewayCalls = 0;
    const loop = new ReactAgentLoop({
      store: agentStore,
      brain,
      tools: gateway,
      auditLogger,
      contextService: service,
      clock: () => new Date(NOW),
    });
    const run = await loop.start({
      owner_id: OWNER,
      agent_id: "agent_ops",
      project_id: "proj_memory",
      objective: "Read a file and recover from a timeout.",
      correlation_id: "corr_retry_lesson",
    });
    assert.equal(run.status, "done");
    const lessons = store.listContextEntries({
      ownerId: OWNER,
      scopes: ["lesson"],
      projectId: "proj_memory",
    });
    assert.equal(lessons.length, 1);
    assert.match(lessons[0]!.title, /corrected retry succeeded/i);
    assert.match(lessons[0]!.content, /Wrong approach: The first request timed out/);
    assert.match(
      lessons[0]!.content,
      /Correct approach: The retry used a different bounded tool call/,
    );
    assert.match(lessons[0]!.content, /Evidence: run=.*step=\d+ agent=agent_ops/);
    assert.ok(lessons[0]!.tags.includes("recovery"));
  });
});
