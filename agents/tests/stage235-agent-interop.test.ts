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
  AgentInteropService,
  DelegationEngine,
  DelegationMessageExecutor,
  SqliteAgentMessageStore,
  SqliteDelegationStore,
  toDepartmentAgentDefinitions,
  type AgentMessageContext,
  type AgentMessageExecutor,
  type DelegationProjectRecord,
} from "../index.ts";

const OWNER: PolicyActor = {
  id: "owner_primary",
  type: "owner",
  trusted_autonomy_level: "L4",
  trusted_authenticated: true,
};

function agentActor(
  id: string,
  autonomy: PolicyActor["trusted_autonomy_level"] = "L2",
): PolicyActor {
  return {
    id,
    type: "agent",
    trusted_autonomy_level: autonomy,
    trusted_authenticated: true,
  };
}

function makeHarness(options: { executor?: AgentMessageExecutor } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-stage235-"));
  const dbPath = path.join(stateDir, "stage235.db");
  let now = new Date("2026-11-25T08:00:00.000Z");
  const clock = () => now;
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({ storage: auditStorage, clock });
  const delegationStore = new SqliteDelegationStore({ dbPath });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER.id,
    auditLogger,
    clock,
  });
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
  const projectId = "dproj_interop";
  const project: DelegationProjectRecord = {
    project_id: projectId,
    name: "Interop mission",
    objective: "Coordinate a design and independent security review.",
    context: {},
    allowed_agent_ids: ["ceo_strategy", "ui_designer", "security_auditor", "backend_engineer"],
    owner_id: OWNER.id,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
  delegationStore.createProject(project);
  const executor = options.executor ?? new DelegationMessageExecutor({ engine });
  const service = new AgentInteropService({
    store: messageStore,
    auditLogger,
    executor,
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
    projectLookup: (id) => {
      const found = engine.getProject(id);
      return found
        ? {
            project_id: found.project_id,
            owner_id: found.owner_id,
            allowed_agent_ids: found.allowed_agent_ids,
          }
        : null;
    },
    approvalService: approvals,
    delegationOverview: (ownerId, project) => ({
      owner_id: ownerId,
      project_id: project ?? null,
      tasks: engine.listTasks({ projectId: project ?? undefined, limit: 50 }).map((task) => ({
        task_id: task.task_id,
        agent_id: task.agent_id,
        action: task.action,
        status: task.status,
      })),
    }),
    onCancelTask: (taskId, ctx, reason) =>
      engine.cancelTask(taskId, { actor: ctx.actor, correlation_id: ctx.correlation_id }, reason),
    clock,
    retryBaseMs: 100,
    retryMaxMs: 1_000,
    processingLeaseMs: 60_000,
    maxMessagesPerTaskPerHour: 50,
  });
  const ownerCtx: AgentMessageContext = {
    actor: OWNER,
    owner_id: OWNER.id,
    correlation_id: "corr_owner",
  };
  const ceoCtx: AgentMessageContext = {
    actor: agentActor("ceo", "L3"),
    owner_id: OWNER.id,
    correlation_id: "corr_e2e",
  };
  const designerCtx: AgentMessageContext = {
    actor: agentActor("ui_designer"),
    owner_id: OWNER.id,
    correlation_id: "corr_e2e",
  };
  const securityCtx: AgentMessageContext = {
    actor: agentActor("security_auditor"),
    owner_id: OWNER.id,
    correlation_id: "corr_e2e",
  };
  return {
    stateDir,
    dbPath,
    projectId,
    clock,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    auditStorage,
    auditLogger,
    delegationStore,
    engine,
    messageStore,
    service,
    approvals,
    ownerCtx,
    ceoCtx,
    designerCtx,
    securityCtx,
    close: () => {
      messageStore.close();
      delegationStore.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

function taskPayload(overrides: Record<string, unknown> = {}) {
  return {
    action: "agent:design",
    title: "Design the owner control panel",
    objective: "Produce an implementation-ready control panel design specification.",
    description: "Produce an implementation-ready control panel design specification.",
    input: {
      objective: "Produce an implementation-ready control panel design specification.",
    },
    ...overrides,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("TEJAURA Phase 23.5 — Agent Interoperability & Coordination", () => {
  const cleanups: Array<() => void> = [];
  after(() => {
    for (const cleanup of cleanups) cleanup();
  });

  it("1. delivers a valid versioned message and records the complete lifecycle", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_valid",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload(),
    });
    assert.equal(sent.ok, true, sent.error);
    const message = sent.data!.message;
    assert.equal(message.contract_version, "1.0");
    assert.equal(message.sender_department_id, "office_of_the_ceo");
    assert.equal(message.recipient_department_id, "design_experience");
    assert.equal(message.delivery_status, "queued");
    assert.equal(message.acknowledgement_status, "pending");

    const delivery = await h.service.deliverDue(5);
    assert.equal(delivery.completed, 1);
    const updated = h.service.getMessage(h.ownerCtx, message.message_id)!;
    assert.equal(updated.delivery_status, "completed");
    assert.equal(updated.acknowledgement_status, "acknowledged");
    assert.ok(updated.linked_task_id);
    const task = h.engine.getTask(updated.linked_task_id!)!;
    assert.equal(task.status, "COMPLETED");
    assert.equal(task.agent_id, "ui_designer");
    const events = h.messageStore.listEvents(message.message_id).map((event) => event.event_type);
    assert.deepEqual(events, ["message.sent", "message.claimed", "message.completed"]);

    const longObjective = "x".repeat(300);
    const sentLong = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_long_title",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:design",
        objective: longObjective,
        description: "A long objective without a title must still enqueue.",
      },
    });
    assert.equal(sentLong.ok, true, sentLong.error);
    const longDelivery = await h.service.deliverDue(5);
    assert.equal(longDelivery.completed, 1);
    const longTask = h.engine.getTask(
      h.service.getMessage(h.ownerCtx, sentLong.data!.message.message_id)!.linked_task_id!,
    )!;
    assert.equal(longTask.title.length, 200);
  });

  it("2. rejects spoofed senders, owner sends, and external-origin messages", () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const spoofed = h.service.send(h.ceoCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "ceo",
      message_type: "result",
      project_id: h.projectId,
      payload_schema: "agent-message/result@1",
      payload: { summary: "Spoofed result." },
    });
    assert.equal(spoofed.ok, false);
    assert.equal(spoofed.code, "SENDER_IDENTITY_MISMATCH");

    const ownerSend = h.service.send(h.ownerCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload(),
    });
    assert.equal(ownerSend.ok, false);
    assert.equal(ownerSend.code, "AUTHENTICATED_AGENT_REQUIRED");

    const external = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      project_id: h.projectId,
      origin: "external",
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload(),
    });
    assert.equal(external.ok, false);
    assert.equal(external.code, "EXTERNAL_MESSAGE_UNTRUSTED");
  });

  it("3. rejects unknown or unauthorised recipients", () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const unknown = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "not_an_agent",
      message_type: "task_request",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload(),
    });
    assert.equal(unknown.ok, false);
    assert.equal(unknown.code, "UNKNOWN_RECIPIENT");

    const unauthorised = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "security_auditor",
      message_type: "task_request",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload(),
    });
    assert.equal(unauthorised.ok, false);
    assert.equal(unauthorised.code, "RECIPIENT_PERMISSION_DENIED");

    const noDelegationAuthority = h.service.send(h.designerCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "backend_engineer",
      message_type: "task_request",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:write_code",
        title: "Unauthorised delegation",
        objective: "An agent without delegation authority must not assign work.",
        description: "An agent without delegation authority must not assign work.",
      },
    });
    assert.equal(noDelegationAuthority.ok, false);
    assert.equal(noDelegationAuthority.code, "SENDER_DELEGATION_DENIED");
  });

  it("4. coordinates a cross-department delegation and result exchange", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "delegation",
      correlation_id: "corr_cross_dept",
      project_id: h.projectId,
      payload_schema: "agent-message/delegation@1",
      payload: taskPayload({ title: "Cross-department design delegation" }),
    });
    assert.equal(sent.ok, true, sent.error);
    assert.equal(sent.data!.message.sender_department_id, "office_of_the_ceo");
    assert.equal(sent.data!.message.recipient_department_id, "design_experience");
    const delivery = await h.service.deliverDue(5);
    assert.equal(delivery.completed, 1);

    const result = h.service.send(h.designerCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: "corr_cross_dept",
      project_id: h.projectId,
      task_id: h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)!.linked_task_id,
      payload_schema: "agent-message/result@1",
      payload: { summary: "Design specification delivered.", output: { status: "ready" } },
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.data!.message.sender_department_id, "design_experience");
    assert.equal(result.data!.message.recipient_department_id, "office_of_the_ceo");
    const resultDelivery = await h.service.deliverDue(5);
    assert.equal(resultDelivery.delivered, 1);
    assert.equal(
      h.service.getMessage(h.ownerCtx, result.data!.message.message_id)!.delivery_status,
      "delivered",
    );
  });

  it("5. detects duplicate messages and executes the delegated task only once", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const input = {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request" as const,
      correlation_id: "corr_duplicate",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Duplicate-safe design task" }),
      idempotency_key: "idem_duplicate_1",
    };
    const first = h.service.send(h.ceoCtx, input);
    const second = h.service.send(h.ceoCtx, input);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(second.duplicate, true);
    assert.equal(second.data!.message.message_id, first.data!.message.message_id);
    const fingerprintDuplicate = h.service.send(h.ceoCtx, {
      ...input,
      idempotency_key: "idem_duplicate_2",
    });
    assert.equal(fingerprintDuplicate.ok, true);
    assert.equal(fingerprintDuplicate.duplicate, true);
    assert.equal(fingerprintDuplicate.duplicate_reason, "fingerprint");
    const crossSender = h.service.send(h.securityCtx, {
      sender_agent_id: "security_auditor",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: "corr_duplicate",
      project_id: h.projectId,
      payload_schema: "agent-message/result@1",
      payload: { summary: "A different sender must not reuse the key." },
      idempotency_key: "idem_duplicate_1",
    });
    assert.equal(crossSender.ok, false);
    assert.equal(crossSender.code, "IDEMPOTENCY_CONFLICT");

    await h.service.deliverDue(5);
    await h.service.deliverDue(5);
    assert.equal(h.engine.listTasks({ projectId: h.projectId, limit: 50 }).length, 1);
    assert.equal(
      h.service.getMessage(h.ownerCtx, first.data!.message.message_id)!.delivery_status,
      "completed",
    );
  });

  it("6. expires messages without executing them", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_expiry",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Expiring design task" }),
      expires_at: new Date(h.clock().getTime() + 2_000).toISOString(),
    });
    assert.equal(sent.ok, true, sent.error);
    h.advance(3_000);
    const delivery = await h.service.deliverDue(5);
    assert.equal(delivery.expired, 1);
    const message = h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)!;
    assert.equal(message.delivery_status, "expired");
    assert.equal(h.engine.listTasks({ projectId: h.projectId, limit: 50 }).length, 0);
  });

  it("7. retries a transient failure with bounded exponential backoff", async () => {
    let calls = 0;
    const executor: AgentMessageExecutor = async () => {
      calls += 1;
      if (calls < 3) {
        return {
          status: "failed",
          error: { code: "TRANSIENT", message: "Temporary delivery failure.", retryable: true },
        };
      }
      return { status: "completed", result: { delivered: true } };
    };
    const h = makeHarness({ executor });
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_retry",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Retry design task" }),
      max_attempts: 3,
    });
    assert.equal(sent.ok, true, sent.error);
    assert.equal((await h.service.deliverDue(5)).retried, 1);
    let message = h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)!;
    assert.equal(message.delivery_status, "queued");
    assert.equal(message.delivery_attempts, 1);
    assert.ok(message.next_attempt_at);
    h.advance(200);
    assert.equal((await h.service.deliverDue(5)).retried, 1);
    h.advance(400);
    assert.equal((await h.service.deliverDue(5)).completed, 1);
    message = h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)!;
    assert.equal(message.delivery_status, "completed");
    assert.equal(message.delivery_attempts, 3);
    assert.equal(calls, 3);
  });

  it("8. times out a stalled executor and records a terminal failure", async () => {
    const executor: AgentMessageExecutor = async () => new Promise(() => undefined);
    const h = makeHarness({ executor });
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_timeout",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Stalled design task" }),
      timeout_ms: 50,
      max_attempts: 1,
    });
    assert.equal(sent.ok, true, sent.error);
    const delivery = await h.service.deliverDue(5);
    assert.equal(delivery.failed, 1);
    const message = h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)!;
    assert.equal(message.delivery_status, "failed");
    assert.match(message.last_error ?? "", /exceeded 50 ms/);
  });

  it("9. propagates cancellation to an in-flight delivery", async () => {
    let started = false;
    let aborted = false;
    const executor: AgentMessageExecutor = async (_message, signal) => {
      started = true;
      await new Promise<void>((resolve) => {
        signal.addEventListener(
          "abort",
          () => {
            aborted = true;
            resolve();
          },
          { once: true },
        );
      });
      return {
        status: "failed",
        error: { code: "MESSAGE_CANCELLED", message: "Cancelled.", retryable: false },
      };
    };
    const h = makeHarness({ executor });
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_cancel",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Cancelled design task" }),
      max_attempts: 1,
    });
    assert.equal(sent.ok, true, sent.error);
    const delivery = h.service.deliverDue(5);
    await waitFor(() => started);
    const cancelled = h.service.cancel(
      h.ownerCtx,
      sent.data!.message.message_id,
      "Owner cancelled the handoff.",
    );
    assert.equal(cancelled.ok, true, cancelled.error);
    const summary = await delivery;
    assert.equal(summary.cancelled, 1);
    assert.equal(aborted, true);
    assert.equal(
      h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)!.delivery_status,
      "cancelled",
    );
  });

  it("10. recovers an interrupted delivery lease after restart", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_recovery",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Recovered design task" }),
    });
    assert.equal(sent.ok, true, sent.error);
    const claimed = h.messageStore.claimDueMessages(h.clock().toISOString(), 1);
    assert.equal(claimed.length, 1);
    assert.equal(claimed[0]!.delivery_status, "processing");
    h.advance(10 * 60_000);
    const recovered = h.service.recoverOnStartup();
    assert.equal(recovered.recovered, 1);
    const delivery = await h.service.deliverDue(5);
    assert.equal(delivery.completed, 1);
    const message = h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)!;
    assert.equal(message.delivery_status, "completed");
    assert.equal(message.recovery_count, 1);
    assert.equal(h.engine.listTasks({ projectId: h.projectId, limit: 50 }).length, 1);
  });

  it("11. claims each due message exactly once under concurrent delivery loops", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    for (const [index, title] of ["Concurrent design A", "Concurrent design B"].entries()) {
      const sent = h.service.send(h.ceoCtx, {
        sender_agent_id: "ceo",
        recipient_agent_id: "ui_designer",
        message_type: "task_request",
        correlation_id: `corr_concurrent_${index}`,
        project_id: h.projectId,
        payload_schema: "agent-message/task-request@1",
        payload: taskPayload({ title }),
      });
      assert.equal(sent.ok, true, sent.error);
    }
    const [first, second] = await Promise.all([h.service.deliverDue(10), h.service.deliverDue(10)]);
    assert.equal(first.claimed + second.claimed, 2);
    assert.equal(first.completed + second.completed, 2);
    assert.equal(h.engine.listTasks({ projectId: h.projectId, limit: 50 }).length, 2);
  });

  it("12. rejects cross-project, cross-owner, and out-of-project recipients", () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const otherProject = "dproj_other";
    h.delegationStore.createProject({
      project_id: otherProject,
      name: "Other project",
      objective: "A separate project that must remain isolated.",
      context: {},
      allowed_agent_ids: ["ceo_strategy", "ui_designer"],
      owner_id: OWNER.id,
      created_at: h.clock().toISOString(),
      updated_at: h.clock().toISOString(),
    });
    const crossProject = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_cross_project",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ project_id: otherProject, title: "Cross-project design task" }),
    });
    assert.equal(crossProject.ok, false);
    assert.equal(crossProject.code, "CROSS_PROJECT_MESSAGE");

    const restrictedProject = "dproj_restricted";
    h.delegationStore.createProject({
      project_id: restrictedProject,
      name: "Restricted project",
      objective: "Only the CEO may participate in this project.",
      context: {},
      allowed_agent_ids: ["ceo_strategy"],
      owner_id: OWNER.id,
      created_at: h.clock().toISOString(),
      updated_at: h.clock().toISOString(),
    });
    const outOfProject = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_out_of_project",
      project_id: restrictedProject,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Restricted design task" }),
    });
    assert.equal(outOfProject.ok, false);
    assert.equal(outOfProject.code, "RECIPIENT_NOT_IN_PROJECT");

    const foreignOwnerProject = "dproj_foreign_owner";
    h.delegationStore.createProject({
      project_id: foreignOwnerProject,
      name: "Foreign owner project",
      objective: "A project owned by a different human owner.",
      context: {},
      allowed_agent_ids: ["ceo_strategy", "ui_designer"],
      owner_id: "owner_other",
      created_at: h.clock().toISOString(),
      updated_at: h.clock().toISOString(),
    });
    const crossOwner = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_cross_owner",
      project_id: foreignOwnerProject,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Foreign owner design task" }),
    });
    assert.equal(crossOwner.ok, false);
    assert.equal(crossOwner.code, "CROSS_OWNER_MESSAGE");
  });

  it("13. detects conflicting results and lets the CEO resolve them", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const task = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_conflict",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Conflict design task" }),
    });
    assert.equal(task.ok, true, task.error);
    await h.service.deliverDue(5);
    const taskId = h.service.getMessage(h.ownerCtx, task.data!.message.message_id)!.linked_task_id!;
    const first = h.service.send(h.designerCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: "corr_conflict",
      project_id: h.projectId,
      task_id: taskId,
      payload_schema: "agent-message/result@1",
      payload: { summary: "Design result A", output: { layout: "A" } },
    });
    const second = h.service.send(h.securityCtx, {
      sender_agent_id: "security_auditor",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: "corr_conflict",
      project_id: h.projectId,
      task_id: taskId,
      payload_schema: "agent-message/result@1",
      payload: { summary: "Design result B", output: { layout: "B" } },
    });
    assert.equal(first.ok, true, first.error);
    assert.equal(second.ok, true, second.error);
    await h.service.deliverDue(5);
    const conflicts = h.service.detectConflicts(OWNER.id, h.projectId);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0]!.messages.length, 2);
    const resolved = h.service.resolveConflict(
      h.ceoCtx,
      taskId,
      first.data!.message.message_id,
      "Designer output is the authoritative source.",
    );
    assert.equal(resolved.ok, true, resolved.error);
    assert.equal(resolved.data!.resolved, 1);
    assert.equal(
      h.service.getMessage(h.ownerCtx, second.data!.message.message_id)!.delivery_status,
      "rejected",
    );
    assert.equal(
      h.service.getMessage(h.ownerCtx, first.data!.message.message_id)!.delivery_status,
      "delivered",
    );
    assert.equal(h.service.detectConflicts(OWNER.id).length, 0);
  });

  it("14. audits send, delivery, and acknowledgement without leaking secrets", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_audit",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Audited design task" }),
    });
    assert.equal(sent.ok, true, sent.error);
    await h.service.deliverDue(5);
    const ack = h.service.acknowledge(
      h.designerCtx,
      sent.data!.message.message_id,
      true,
      "Accepted.",
    );
    assert.equal(ack.ok, true, ack.error);
    const events = h.auditStorage
      .getEvents()
      .filter((event) => event.event_type.startsWith("agent.message."));
    const types = new Set(events.map((event) => event.event_type));
    assert.ok(types.has("agent.message.sent"));
    assert.ok(types.has("agent.message.completed"));
    assert.ok(types.has("agent.message.acknowledged"));
    assert.ok(events.every((event) => event.metadata.correlation_id === "corr_audit"));
    assert.ok(events.every((event) => !JSON.stringify(event.metadata).includes("secret-value")));

    const secret = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_secret",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ api_key: "sk-live-1234567890abcdef" }),
    });
    assert.equal(secret.ok, false);
    assert.equal(secret.code, "SECRET_LIKE_PAYLOAD");
  });

  it("15. runs an end-to-end multi-agent mission with CEO supervision", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const design = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_mission",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: taskPayload({ title: "Mission design task" }),
    });
    assert.equal(design.ok, true, design.error);
    assert.equal((await h.service.deliverDue(5)).completed, 1);
    const designMessage = h.service.getMessage(h.ownerCtx, design.data!.message.message_id)!;
    const designTaskId = designMessage.linked_task_id!;
    const designResult = h.service.send(h.designerCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: "corr_mission",
      project_id: h.projectId,
      task_id: designTaskId,
      payload_schema: "agent-message/result@1",
      payload: {
        summary: "Design specification is ready for independent review.",
        output: designMessage.result?.output ?? {},
      },
    });
    assert.equal(designResult.ok, true, designResult.error);
    assert.equal((await h.service.deliverDue(5)).delivered, 1);

    const review = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "security_auditor",
      message_type: "review_request",
      correlation_id: "corr_mission",
      project_id: h.projectId,
      task_id: designTaskId,
      payload_schema: "agent-message/review-request@1",
      payload: {
        action: "agent:security_review",
        title: "Independent security review of the design",
        description: "Review the delivered design for security and secret exposure risks.",
        upstream_outputs: [{ agent_id: "design", output: designMessage.result?.output ?? {} }],
        input: {
          upstream_outputs: [{ agent_id: "design", output: designMessage.result?.output ?? {} }],
        },
      },
    });
    assert.equal(review.ok, true, review.error);
    assert.equal((await h.service.deliverDue(5)).completed, 1);
    const reviewMessage = h.service.getMessage(h.ownerCtx, review.data!.message.message_id)!;
    assert.equal(reviewMessage.linked_task_id !== null, true);
    assert.equal(h.engine.getTask(reviewMessage.linked_task_id!)!.agent_id, "security_auditor");

    const securityResult = h.service.send(h.securityCtx, {
      sender_agent_id: "security_auditor",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: "corr_mission",
      project_id: h.projectId,
      task_id: reviewMessage.linked_task_id!,
      payload_schema: "agent-message/result@1",
      payload: {
        summary: "Security review completed with no critical findings.",
        output: reviewMessage.result?.output ?? {},
      },
    });
    assert.equal(securityResult.ok, true, securityResult.error);
    assert.equal((await h.service.deliverDue(5)).delivered, 1);
    const reviewed = h.service.reviewResult(
      h.ceoCtx,
      securityResult.data!.message.message_id,
      "accepted",
      "Independent review accepted.",
    );
    assert.equal(reviewed.ok, true, reviewed.error);
    assert.ok(reviewed.data!.feedback_message_id);
    assert.equal((await h.service.deliverDue(5)).delivered, 1);

    const snapshot = h.service.supervisionSnapshot(OWNER.id, h.projectId);
    assert.equal((snapshot.stats as { total: number }).total, 5);
    assert.equal((snapshot.conflicts as unknown[]).length, 0);
    assert.equal((snapshot.delegation as { tasks: unknown[] }).tasks.length, 2);
    const events = h.messageStore
      .listEvents(securityResult.data!.message.message_id)
      .map((event) => event.event_type);
    assert.ok(events.includes("message.reviewed"));
  });

  it("16. escalates an agent approval request to the human owner", async () => {
    const h = makeHarness();
    cleanups.push(h.close);
    const request = h.service.send(h.designerCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "ceo",
      message_type: "approval_request",
      correlation_id: "corr_approval",
      project_id: h.projectId,
      payload_schema: "agent-message/approval-request@1",
      payload: {
        action: "agent:design",
        reason: "The owner must approve publishing the design outside the sandbox.",
        resources: ["design_specification"],
        permissions: ["design:write"],
      },
    });
    assert.equal(request.ok, true, request.error);
    const escalated = h.service.escalateToOwner(h.ceoCtx, request.data!.message.message_id);
    assert.equal(escalated.ok, true, escalated.error);
    assert.ok(escalated.data!.approval_id);
    assert.equal(escalated.data!.message.delivery_status, "blocked");
    const approval = h.approvals.getApproval(escalated.data!.approval_id);
    assert.ok(approval);
    assert.equal(approval!.status, "pending");
  });
});
