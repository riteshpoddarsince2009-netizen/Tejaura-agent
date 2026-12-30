import crypto from "node:crypto";

import type { ApprovalService } from "../../core/approvals/index.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import { POLICY_ACTION_CATALOG, type PolicyActor } from "../../core/policy/index.ts";
import { getOrganisationAgent } from "../organisation-catalogue.ts";
import {
  AGENT_MESSAGE_CONTRACT_VERSION,
  AGENT_MESSAGE_PRIORITIES,
  AGENT_MESSAGE_TYPES,
  type AgentMessageContext,
  type AgentMessageDeliverySummary,
  type AgentMessageEventRecord,
  type AgentMessageExecutionResult,
  type AgentMessageExecutor,
  type AgentMessageFilter,
  type AgentMessageOutcome,
  type AgentMessageRecord,
  type AgentMessageStore,
  type SendAgentMessageInput,
} from "./agent-message-types.ts";

const SECRET_KEY_PATTERN =
  /(^|[_.-])(password|passphrase|secret|secret_?key|api_?key|access_?token|refresh_?token|bearer_?token|auth_?token|private_?key|client_?secret|credentials?|authorization|cookie|session|mfa|totp|recovery_?codes?|jwt|ssh_?key|master_?key)$/i;
const SECRET_VALUE_PATTERN =
  /(sk-[a-z0-9]{16,}|ghp_[a-z0-9]{20,}|bearer\s+[a-z0-9._-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

const TASK_MESSAGE_TYPES = new Set(["task_request", "delegation", "review_request"]);
const DELEGATING_MESSAGE_TYPES = new Set(["task_request", "delegation", "review_request"]);
const DEDUPLICATED_MESSAGE_TYPES = new Set([
  "task_request",
  "delegation",
  "cancellation",
  "approval_request",
  "review_request",
]);

interface TaskReference {
  task_id: string;
  project_id: string;
  agent_id: string;
  status: string;
}

interface ProjectReference {
  project_id: string;
  owner_id: string;
  allowed_agent_ids: string[];
}

export interface AgentInteropServiceOptions {
  store: AgentMessageStore;
  auditLogger: AuditLogger;
  executor?: AgentMessageExecutor | { execute: AgentMessageExecutor };
  taskLookup?: (taskId: string) => TaskReference | null;
  projectLookup?: (projectId: string) => ProjectReference | null;
  approvalService?: ApprovalService;
  delegationOverview?: (ownerId: string, projectId?: string | null) => Record<string, unknown>;
  onCancelTask?: (
    taskId: string,
    ctx: AgentMessageContext,
    reason: string,
  ) => { ok: boolean; error?: string };
  onCancellation?: (
    message: AgentMessageRecord,
    signal: AbortSignal,
  ) => Promise<AgentMessageExecutionResult>;
  clock?: () => Date;
  maxDepth?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  maxTtlMs?: number;
  defaultTtlMs?: number;
  defaultTimeoutMs?: number;
  maxPayloadBytes?: number;
  maxMessagesPerTaskPerHour?: number;
  maxMessagesPerCorrelationPerHour?: number;
  duplicateWindowMs?: number;
  processingLeaseMs?: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.trim().length > 0)));
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function hash(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function containsSecretLike(value: unknown, depth = 0): boolean {
  if (depth > 12) return false;
  if (typeof value === "string") return SECRET_VALUE_PATTERN.test(value);
  if (Array.isArray(value)) return value.some((entry) => containsSecretLike(entry, depth + 1));
  if (isPlainObject(value)) {
    for (const [key, nested] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key) || containsSecretLike(nested, depth + 1)) return true;
    }
  }
  return false;
}

function collectKeyValues(
  value: unknown,
  keyName: string,
  out: string[] = [],
  depth = 0,
): string[] {
  if (depth > 12) return out;
  if (Array.isArray(value)) {
    for (const entry of value) collectKeyValues(entry, keyName, out, depth + 1);
    return out;
  }
  if (!isPlainObject(value)) return out;
  for (const [key, nested] of Object.entries(value)) {
    if (key === keyName && typeof nested === "string") out.push(nested);
    collectKeyValues(nested, keyName, out, depth + 1);
  }
  return out;
}

function isOwner(ctx: AgentMessageContext): boolean {
  return ctx.actor.type === "owner" && ctx.actor.trusted_authenticated === true;
}

function isCeoActor(actor: PolicyActor): boolean {
  if (actor.id === "ceo_strategy") return true;
  return getOrganisationAgent(actor.id)?.is_ceo === true;
}

function executionAgentId(agentId: string): string | null {
  const agent = getOrganisationAgent(agentId);
  if (!agent) return null;
  return agent.execution_agent_id ?? agent.agent_id;
}

export class AgentInteropService {
  private readonly store: AgentMessageStore;
  private readonly auditLogger: AuditLogger;
  private readonly executor?: AgentMessageExecutor;
  private readonly taskLookup?: (taskId: string) => TaskReference | null;
  private readonly projectLookup?: (projectId: string) => ProjectReference | null;
  private readonly approvalService?: ApprovalService;
  private readonly delegationOverview?: AgentInteropServiceOptions["delegationOverview"];
  private readonly onCancelTask?: AgentInteropServiceOptions["onCancelTask"];
  private readonly onCancellation?: AgentInteropServiceOptions["onCancellation"];
  private readonly clock: () => Date;
  private readonly maxDepth: number;
  private readonly maxAttempts: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly maxTtlMs: number;
  private readonly defaultTtlMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly maxPayloadBytes: number;
  private readonly maxMessagesPerTaskPerHour: number;
  private readonly maxMessagesPerCorrelationPerHour: number;
  private readonly duplicateWindowMs: number;
  private readonly processingLeaseMs: number;
  private readonly inFlight = new Map<string, AbortController>();

  constructor(options: AgentInteropServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    const executorOption = options.executor;
    this.executor =
      typeof executorOption === "function"
        ? executorOption
        : executorOption
          ? (message, signal) => executorOption.execute(message, signal)
          : undefined;
    this.taskLookup = options.taskLookup;
    this.projectLookup = options.projectLookup;
    this.approvalService = options.approvalService;
    this.delegationOverview = options.delegationOverview;
    this.onCancelTask = options.onCancelTask;
    this.onCancellation = options.onCancellation;
    this.clock = options.clock ?? (() => new Date());
    this.maxDepth = Math.max(1, Math.min(options.maxDepth ?? 3, 6));
    this.maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 3, 10));
    this.retryBaseMs = Math.max(10, options.retryBaseMs ?? 1_000);
    this.retryMaxMs = Math.max(this.retryBaseMs, options.retryMaxMs ?? 5 * 60_000);
    this.maxTtlMs = Math.max(60_000, options.maxTtlMs ?? 24 * 60 * 60_000);
    this.defaultTtlMs = Math.max(
      1_000,
      Math.min(options.defaultTtlMs ?? 15 * 60_000, this.maxTtlMs),
    );
    this.defaultTimeoutMs = Math.max(100, Math.min(options.defaultTimeoutMs ?? 30_000, 5 * 60_000));
    this.maxPayloadBytes = Math.max(1_024, options.maxPayloadBytes ?? 64 * 1024);
    this.maxMessagesPerTaskPerHour = Math.max(1, options.maxMessagesPerTaskPerHour ?? 20);
    this.maxMessagesPerCorrelationPerHour = Math.max(
      1,
      options.maxMessagesPerCorrelationPerHour ?? 100,
    );
    this.duplicateWindowMs = Math.max(0, options.duplicateWindowMs ?? 5 * 60_000);
    this.processingLeaseMs = Math.max(1_000, options.processingLeaseMs ?? 5 * 60_000);
  }

  send(
    ctx: AgentMessageContext,
    input: SendAgentMessageInput,
  ): AgentMessageOutcome<{ message: AgentMessageRecord }> {
    if (ctx.actor.type !== "agent" || ctx.actor.trusted_authenticated !== true) {
      return this.fail(
        "AUTHENTICATED_AGENT_REQUIRED",
        "Only an authenticated agent may send an inter-agent message.",
      );
    }
    if (input.origin === "external") {
      return this.fail(
        "EXTERNAL_MESSAGE_UNTRUSTED",
        "External messages must pass a separate trust boundary before ingestion.",
      );
    }
    if (ctx.actor.id !== input.sender_agent_id) {
      return this.fail(
        "SENDER_IDENTITY_MISMATCH",
        "The authenticated actor must match sender_agent_id.",
      );
    }
    if (!AGENT_MESSAGE_TYPES.includes(input.message_type)) {
      return this.fail("INVALID_MESSAGE_TYPE", "Unknown agent message type.");
    }
    const sender = getOrganisationAgent(input.sender_agent_id);
    if (!sender) return this.fail("UNKNOWN_SENDER", "Sender is not in the workforce registry.");
    if (["retired", "blocked"].includes(sender.status)) {
      return this.fail(
        "SENDER_UNAVAILABLE",
        `Sender status "${sender.status}" cannot send messages.`,
      );
    }
    const recipient = getOrganisationAgent(input.recipient_agent_id);
    if (!recipient)
      return this.fail("UNKNOWN_RECIPIENT", "Recipient is not in the workforce registry.");
    if (["retired", "blocked"].includes(recipient.status)) {
      return this.fail(
        "RECIPIENT_UNAVAILABLE",
        `Recipient status "${recipient.status}" cannot receive messages.`,
      );
    }
    if (sender.agent_id === recipient.agent_id) {
      return this.fail(
        "SELF_MESSAGE_FORBIDDEN",
        "An agent cannot address an inter-agent message to itself.",
      );
    }
    if (
      DELEGATING_MESSAGE_TYPES.has(input.message_type) &&
      !sender.permission_ceiling.includes("delegation:create")
    ) {
      return this.fail(
        "SENDER_DELEGATION_DENIED",
        "The sender lacks delegation authority for task, delegation, or review messages.",
      );
    }
    if (!isPlainObject(input.payload)) {
      return this.fail("INVALID_PAYLOAD", "Message payload must be an object.");
    }
    const payloadSize = Buffer.byteLength(JSON.stringify(input.payload), "utf8");
    if (payloadSize > this.maxPayloadBytes) {
      return this.fail("PAYLOAD_TOO_LARGE", `Payload exceeds ${this.maxPayloadBytes} bytes.`);
    }
    if (containsSecretLike(input.payload)) {
      return this.fail(
        "SECRET_LIKE_PAYLOAD",
        "Message payload contains secret-like keys or values.",
      );
    }
    if (!input.payload_schema || input.payload_schema.length > 160) {
      return this.fail(
        "INVALID_PAYLOAD_SCHEMA",
        "payload_schema is required and must be at most 160 characters.",
      );
    }
    const payloadCheck = this.validatePayload(input.message_type, input.payload);
    if (payloadCheck) return payloadCheck;

    const correlationId = String(input.correlation_id ?? ctx.correlation_id).trim();
    if (correlationId.length < 2 || correlationId.length > 160) {
      return this.fail("INVALID_CORRELATION_ID", "A valid correlation_id is required.");
    }
    const now = this.clock();
    const nowIso = now.toISOString();
    const expiry = input.expires_at
      ? new Date(input.expires_at)
      : new Date(now.getTime() + this.defaultTtlMs);
    if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= now.getTime() + 1_000) {
      return this.fail("INVALID_EXPIRY", "expires_at must be a valid future timestamp.");
    }
    if (expiry.getTime() - now.getTime() > this.maxTtlMs) {
      return this.fail(
        "EXPIRY_TOO_LONG",
        `expires_at may be at most ${this.maxTtlMs} ms in the future.`,
      );
    }
    const timeoutMs = Math.max(10, Math.min(input.timeout_ms ?? this.defaultTimeoutMs, 5 * 60_000));
    const maxAttempts = Math.max(1, Math.min(input.max_attempts ?? this.maxAttempts, 10));

    const parent = input.parent_message_id
      ? this.store.getMessage(ctx.owner_id, input.parent_message_id)
      : null;
    if (input.parent_message_id && !parent) {
      return this.fail("PARENT_MESSAGE_NOT_FOUND", "Parent message was not found.");
    }
    if (parent) {
      if (parent.correlation_id !== correlationId) {
        return this.fail("CORRELATION_MISMATCH", "A reply must use the parent correlation_id.");
      }
      if (parent.recipient_agent_id !== input.sender_agent_id) {
        return this.fail(
          "PARENT_REPLY_MISMATCH",
          "Only the parent recipient may reply to a message.",
        );
      }
      if (parent.delivery_status === "cancelled" || parent.delivery_status === "expired") {
        return this.fail("PARENT_TERMINAL", "A cancelled or expired message cannot be extended.");
      }
    }
    const depth = parent ? parent.depth + 1 : 0;
    if (depth > this.maxDepth) {
      return this.fail("MESSAGE_CHAIN_LIMIT", `Message depth exceeds ${this.maxDepth}.`);
    }

    const projectCheck = this.validateProjectScope(ctx, input, recipient.agent_id);
    if (!projectCheck.ok) {
      return this.fail(
        projectCheck.code ?? "PROJECT_SCOPE_INVALID",
        projectCheck.error ?? "Project scope is invalid.",
      );
    }
    const projectId = projectCheck.data!.project_id;
    const taskId = projectCheck.data!.task_id;

    const requiredPermissions = unique([
      ...(input.required_permissions ?? []),
      ...this.actionPermissions(input.message_type, input.payload),
    ]);
    const missingPermissions = requiredPermissions.filter(
      (permission) => !recipient.permission_ceiling.includes(permission),
    );
    if (missingPermissions.length > 0) {
      return this.fail(
        "RECIPIENT_PERMISSION_DENIED",
        `Recipient lacks required permissions: ${missingPermissions.join(", ")}.`,
      );
    }

    const fingerprint = hash(
      stableStringify({
        version: AGENT_MESSAGE_CONTRACT_VERSION,
        sender: input.sender_agent_id,
        recipient: input.recipient_agent_id,
        type: input.message_type,
        correlation: correlationId,
        task: taskId,
        payload: input.payload,
      }),
    );
    if (input.idempotency_key) {
      const existing = this.store.findByIdempotencyKey(ctx.owner_id, input.idempotency_key);
      if (existing) {
        if (existing.sender_agent_id !== sender.agent_id) {
          return this.fail(
            "IDEMPOTENCY_CONFLICT",
            "The idempotency key is already owned by a different sender.",
          );
        }
        return this.duplicate(existing, "idempotency_key");
      }
    }
    if (DEDUPLICATED_MESSAGE_TYPES.has(input.message_type) && this.duplicateWindowMs > 0) {
      const existing = this.store.findByFingerprint(
        ctx.owner_id,
        fingerprint,
        new Date(now.getTime() - this.duplicateWindowMs).toISOString(),
      );
      if (existing) return this.duplicate(existing, "fingerprint");
    }

    if (taskId) {
      const recent = this.store.countMessages(ctx.owner_id, {
        task_id: taskId,
        sender_agent_id: input.sender_agent_id,
        since: new Date(now.getTime() - 60 * 60_000).toISOString(),
      });
      if (recent >= this.maxMessagesPerTaskPerHour) {
        return this.fail("MESSAGE_RATE_LIMIT", "Sender exceeded the message limit for this task.");
      }
    }
    const recentCorrelation = this.store.countMessages(ctx.owner_id, {
      correlation_id: correlationId,
      since: new Date(now.getTime() - 60 * 60_000).toISOString(),
    });
    if (recentCorrelation >= this.maxMessagesPerCorrelationPerHour) {
      return this.fail("MESSAGE_RATE_LIMIT", "Correlation exceeded the message limit.");
    }

    const message: AgentMessageRecord = {
      message_id: `msg_${crypto.randomUUID()}`,
      contract_version: AGENT_MESSAGE_CONTRACT_VERSION,
      correlation_id: correlationId,
      causation_id: input.causation_id ?? parent?.message_id ?? null,
      parent_message_id: parent?.message_id ?? null,
      owner_id: ctx.owner_id,
      sender_agent_id: sender.agent_id,
      sender_department_id: sender.department_id,
      recipient_agent_id: recipient.agent_id,
      recipient_department_id: recipient.department_id,
      mission_id: input.mission_id ?? null,
      task_id: taskId,
      project_id: projectId,
      message_type: input.message_type,
      priority: AGENT_MESSAGE_PRIORITIES.includes(input.priority ?? "normal")
        ? (input.priority ?? "normal")
        : "normal",
      payload_schema: input.payload_schema,
      payload: input.payload,
      required_permissions: requiredPermissions,
      created_at: nowIso,
      expires_at: expiry.toISOString(),
      acknowledged_at: null,
      delivered_at: null,
      completed_at: null,
      cancelled_at: null,
      acknowledgement_status: "pending",
      delivery_status: "queued",
      delivery_attempts: 0,
      max_attempts: maxAttempts,
      next_attempt_at: null,
      timeout_ms: timeoutMs,
      last_error: null,
      result: null,
      approval_id: null,
      linked_task_id: null,
      idempotency_key: input.idempotency_key ?? null,
      fingerprint,
      depth,
      max_depth: this.maxDepth,
      recovery_count: 0,
      updated_at: nowIso,
    };
    const created = this.store.createMessage(message, {
      message_id: message.message_id,
      event_type: "message.sent",
      from_status: null,
      to_status: "queued",
      actor_id: sender.agent_id,
      detail: `Message from ${sender.agent_id} to ${recipient.agent_id}.`,
      metadata: {
        message_type: message.message_type,
        priority: message.priority,
        project_id: projectId,
        task_id: taskId,
        depth,
        required_permissions: requiredPermissions,
      },
      created_at: nowIso,
    });
    if (!created.created) {
      if (created.message.sender_agent_id !== sender.agent_id) {
        return this.fail(
          "IDEMPOTENCY_CONFLICT",
          "The idempotency key is already owned by a different sender.",
        );
      }
      return this.duplicate(created.message, "idempotency_key");
    }
    const audited = this.audit(ctx, created.message, "agent.message.sent", "success", {
      recipient_agent_id: recipient.agent_id,
      message_type: message.message_type,
      project_id: projectId,
      task_id: taskId,
      depth,
    });
    if (!audited) {
      this.store.updateMessage(
        message.message_id,
        { delivery_status: "failed", last_error: "Audit storage failure.", updated_at: nowIso },
        {
          message_id: message.message_id,
          event_type: "message.failed",
          from_status: "queued",
          to_status: "failed",
          actor_id: "system:agent_interop",
          detail: "Message failed because audit storage was unavailable.",
          metadata: {},
          created_at: nowIso,
        },
      );
      return this.fail(
        "AUDIT_STORAGE_FAILURE",
        "Message was not accepted because audit logging failed.",
      );
    }
    return { ok: true, data: { message: created.message } };
  }

  async deliverDue(limit = 10, ownerId?: string): Promise<AgentMessageDeliverySummary> {
    const summary: AgentMessageDeliverySummary = {
      claimed: 0,
      completed: 0,
      delivered: 0,
      blocked: 0,
      failed: 0,
      retried: 0,
      expired: 0,
      cancelled: 0,
      skipped: 0,
    };
    const nowIso = this.clock().toISOString();
    const expired = this.store.expireMessages(nowIso, ownerId);
    summary.expired = expired.length;
    for (const message of expired) {
      this.auditSystem(message, "agent.message.expired", "cancelled", {
        expires_at: message.expires_at,
      });
    }
    const claimed = this.store.claimDueMessages(nowIso, limit, ownerId);
    summary.claimed = claimed.length;
    for (const message of claimed) {
      const outcome = await this.processMessage(message);
      if (outcome === "completed") summary.completed += 1;
      else if (outcome === "delivered") summary.delivered += 1;
      else if (outcome === "blocked") summary.blocked += 1;
      else if (outcome === "failed") summary.failed += 1;
      else if (outcome === "retried") summary.retried += 1;
      else if (outcome === "cancelled") summary.cancelled += 1;
      else summary.skipped += 1;
    }
    return summary;
  }

  acknowledge(
    ctx: AgentMessageContext,
    messageId: string,
    accepted: boolean,
    reason = "",
  ): AgentMessageOutcome<{ message: AgentMessageRecord }> {
    const message = this.store.getMessage(ctx.owner_id, messageId);
    if (!message) return this.fail("MESSAGE_NOT_FOUND", "Message was not found.");
    if (!isOwner(ctx) && ctx.actor.id !== message.recipient_agent_id) {
      return this.fail(
        "ACKNOWLEDGEMENT_DENIED",
        "Only the recipient or owner may acknowledge a message.",
      );
    }
    if (message.delivery_status === "expired" || message.delivery_status === "cancelled") {
      return this.fail(
        "MESSAGE_TERMINAL",
        "A cancelled or expired message cannot be acknowledged.",
      );
    }
    const nowIso = this.clock().toISOString();
    const updated = this.store.updateMessage(
      messageId,
      {
        acknowledgement_status: accepted ? "acknowledged" : "rejected",
        acknowledged_at: nowIso,
        delivery_status: accepted ? message.delivery_status : "rejected",
        updated_at: nowIso,
      },
      {
        message_id: messageId,
        event_type: accepted ? "message.acknowledged" : "message.rejected",
        from_status: message.delivery_status,
        to_status: accepted ? message.delivery_status : "rejected",
        actor_id: ctx.actor.id,
        detail: accepted
          ? "Recipient acknowledged the message."
          : `Recipient rejected the message${reason ? `: ${reason}` : "."}`,
        metadata: { reason },
        created_at: nowIso,
      },
    );
    if (!updated) return this.fail("MESSAGE_NOT_FOUND", "Message was not found.");
    this.audit(
      ctx,
      updated,
      accepted ? "agent.message.acknowledged" : "agent.message.rejected",
      accepted ? "success" : "denied",
      {
        reason,
      },
    );
    return { ok: true, data: { message: updated } };
  }

  cancel(
    ctx: AgentMessageContext,
    messageId: string,
    reason: string,
  ): AgentMessageOutcome<{ message: AgentMessageRecord }> {
    const message = this.store.getMessage(ctx.owner_id, messageId);
    if (!message) return this.fail("MESSAGE_NOT_FOUND", "Message was not found.");
    if (!isOwner(ctx) && ctx.actor.id !== message.sender_agent_id) {
      return this.fail("CANCELLATION_DENIED", "Only the sender or owner may cancel a message.");
    }
    if (
      ["completed", "failed", "expired", "cancelled", "rejected"].includes(message.delivery_status)
    ) {
      return this.fail("MESSAGE_TERMINAL", `Message is already "${message.delivery_status}".`);
    }
    if (message.linked_task_id && !isOwner(ctx)) {
      return this.fail(
        "OWNER_CANCELLATION_REQUIRED",
        "A message with a linked delegation task can only be cancelled by the owner.",
      );
    }
    const controller = this.inFlight.get(messageId);
    if (controller) controller.abort("cancelled");
    if (message.linked_task_id && isOwner(ctx) && this.onCancelTask) {
      const cancelled = this.onCancelTask(message.linked_task_id, ctx, reason);
      if (!cancelled.ok) {
        return this.fail(
          "TASK_CANCELLATION_FAILED",
          cancelled.error ?? "Linked task cancellation failed.",
        );
      }
    }
    const nowIso = this.clock().toISOString();
    const updated = this.store.updateMessage(
      messageId,
      {
        delivery_status: "cancelled",
        cancelled_at: nowIso,
        next_attempt_at: null,
        last_error: reason,
        updated_at: nowIso,
      },
      {
        message_id: messageId,
        event_type: "message.cancelled",
        from_status: message.delivery_status,
        to_status: "cancelled",
        actor_id: ctx.actor.id,
        detail: `Message cancelled: ${reason}`,
        metadata: { linked_task_id: message.linked_task_id },
        created_at: nowIso,
      },
    );
    if (!updated) return this.fail("MESSAGE_NOT_FOUND", "Message was not found.");
    this.audit(ctx, updated, "agent.message.cancelled", "cancelled", { reason });
    return { ok: true, data: { message: updated } };
  }

  recoverOnStartup(): { recovered: number; expired: number } {
    const nowIso = this.clock().toISOString();
    const olderThan = new Date(this.clock().getTime() - this.processingLeaseMs).toISOString();
    const recovered = this.store.recoverProcessing(olderThan, nowIso);
    for (const message of recovered) {
      this.auditSystem(message, "agent.message.recovered", "pending", {
        recovery_count: message.recovery_count,
      });
    }
    const expired = this.store.expireMessages(nowIso);
    for (const message of expired) {
      this.auditSystem(message, "agent.message.expired", "cancelled", {
        expires_at: message.expires_at,
      });
    }
    return { recovered: recovered.length, expired: expired.length };
  }

  getMessage(ctx: AgentMessageContext, messageId: string): AgentMessageRecord | null {
    const message = this.store.getMessage(ctx.owner_id, messageId);
    if (!message) return null;
    if (
      !isOwner(ctx) &&
      ![message.sender_agent_id, message.recipient_agent_id].includes(ctx.actor.id)
    ) {
      return null;
    }
    return message;
  }

  listMessages(ctx: AgentMessageContext, filter: AgentMessageFilter = {}): AgentMessageRecord[] {
    if (!isOwner(ctx) && filter.agent_id && filter.agent_id !== ctx.actor.id) {
      return [];
    }
    return this.store.listMessages(ctx.owner_id, {
      ...filter,
      ...(isOwner(ctx) ? {} : { agent_id: ctx.actor.id }),
    });
  }

  listEvents(ctx: AgentMessageContext, messageId: string): AgentMessageEventRecord[] {
    if (!this.getMessage(ctx, messageId)) return [];
    return this.store.listEvents(messageId);
  }

  supervisionSnapshot(ownerId: string, projectId?: string | null): Record<string, unknown> {
    const messages = this.store.listMessages(ownerId, {
      project_id: projectId ?? undefined,
      limit: 500,
    });
    const blocked = messages.filter((message) =>
      ["blocked", "failed", "rejected", "expired"].includes(message.delivery_status),
    );
    const pendingAck = messages.filter((message) => message.acknowledgement_status === "pending");
    const conflicts = this.detectConflicts(ownerId, projectId ?? null);
    return {
      stats: this.store.stats(ownerId, projectId ?? null),
      blocked_handoffs: blocked.slice(0, 50).map((message) => ({
        message_id: message.message_id,
        type: message.message_type,
        sender_agent_id: message.sender_agent_id,
        recipient_agent_id: message.recipient_agent_id,
        status: message.delivery_status,
        task_id: message.task_id,
        linked_task_id: message.linked_task_id,
        last_error: message.last_error,
      })),
      pending_acknowledgements: pendingAck.length,
      pending_approvals: messages.filter(
        (message) => message.approval_id !== null && message.delivery_status === "blocked",
      ).length,
      processing_messages: messages.filter((message) => message.delivery_status === "processing")
        .length,
      active_agents: unique(
        messages.flatMap((message) => [message.sender_agent_id, message.recipient_agent_id]),
      ),
      conflicts,
      delegation: this.delegationOverview?.(ownerId, projectId ?? null) ?? null,
    };
  }

  detectConflicts(
    ownerId: string,
    projectId?: string | null,
  ): Array<{
    task_id: string;
    messages: Array<{ message_id: string; sender_agent_id: string; hash: string }>;
  }> {
    const results = this.store
      .listMessages(ownerId, {
        project_id: projectId ?? undefined,
        message_type: "result",
        limit: 500,
      })
      .filter(
        (message) =>
          !["rejected", "cancelled", "expired", "failed"].includes(message.delivery_status),
      );
    const groups = new Map<
      string,
      Array<{ message_id: string; sender_agent_id: string; hash: string }>
    >();
    for (const message of results) {
      const key = message.task_id ?? message.correlation_id;
      const value = hash(stableStringify(message.payload.output ?? message.payload));
      const list = groups.get(key) ?? [];
      list.push({
        message_id: message.message_id,
        sender_agent_id: message.sender_agent_id,
        hash: value,
      });
      groups.set(key, list);
    }
    return [...groups.entries()]
      .filter(([, entries]) => new Set(entries.map((entry) => entry.hash)).size > 1)
      .map(([taskId, entries]) => ({ task_id: taskId, messages: entries }));
  }

  resolveConflict(
    ctx: AgentMessageContext,
    taskId: string,
    winnerMessageId: string,
    reason: string,
  ): AgentMessageOutcome<{ resolved: number }> {
    if (!isOwner(ctx) && !(ctx.actor.type === "agent" && isCeoActor(ctx.actor))) {
      return this.fail(
        "CEO_OR_OWNER_REQUIRED",
        "Only the CEO or owner may resolve conflicting results.",
      );
    }
    const conflicts = this.detectConflicts(ctx.owner_id);
    const conflict = conflicts.find((entry) => entry.task_id === taskId);
    if (!conflict) return this.fail("CONFLICT_NOT_FOUND", "No conflicting result set was found.");
    if (!conflict.messages.some((entry) => entry.message_id === winnerMessageId)) {
      return this.fail(
        "WINNER_NOT_IN_CONFLICT",
        "The winning message is not part of this conflict.",
      );
    }
    const nowIso = this.clock().toISOString();
    let resolved = 0;
    for (const entry of conflict.messages) {
      if (entry.message_id === winnerMessageId) continue;
      const message = this.store.getMessage(ctx.owner_id, entry.message_id);
      if (!message) continue;
      const updated = this.store.updateMessage(
        entry.message_id,
        {
          delivery_status: "rejected",
          acknowledgement_status: "rejected",
          last_error: `Conflict resolved in favour of ${winnerMessageId}: ${reason}`,
          updated_at: nowIso,
        },
        {
          message_id: entry.message_id,
          event_type: "message.conflict.resolved",
          from_status: message.delivery_status,
          to_status: "rejected",
          actor_id: ctx.actor.id,
          detail: `Conflicting result rejected in favour of ${winnerMessageId}.`,
          metadata: { winner_message_id: winnerMessageId, reason },
          created_at: nowIso,
        },
      );
      if (updated) resolved += 1;
    }
    const winner = this.store.getMessage(ctx.owner_id, winnerMessageId);
    if (winner) {
      this.audit(ctx, winner, "agent.message.conflict_resolved", "success", {
        task_id: taskId,
        winner_message_id: winnerMessageId,
        rejected: resolved,
        reason,
      });
    }
    return { ok: true, data: { resolved } };
  }

  reviewResult(
    ctx: AgentMessageContext,
    messageId: string,
    decision: "accepted" | "rejected" | "changes_requested",
    feedback: string,
  ): AgentMessageOutcome<{ message: AgentMessageRecord; feedback_message_id: string | null }> {
    if (!isOwner(ctx) && !(ctx.actor.type === "agent" && isCeoActor(ctx.actor))) {
      return this.fail("CEO_OR_OWNER_REQUIRED", "Only the CEO or owner may review agent results.");
    }
    const message = this.store.getMessage(ctx.owner_id, messageId);
    if (!message) return this.fail("MESSAGE_NOT_FOUND", "Message was not found.");
    if (message.message_type !== "result") {
      return this.fail("NOT_A_RESULT", "Only result messages can be reviewed.");
    }
    const nowIso = this.clock().toISOString();
    this.store.updateMessage(
      messageId,
      { updated_at: nowIso },
      {
        message_id: messageId,
        event_type: "message.reviewed",
        from_status: message.delivery_status,
        to_status: message.delivery_status,
        actor_id: ctx.actor.id,
        detail: `Result reviewed: ${decision}.`,
        metadata: { decision, feedback },
        created_at: nowIso,
      },
    );
    this.audit(
      ctx,
      message,
      "agent.message.reviewed",
      decision === "accepted" ? "success" : "pending",
      {
        decision,
        feedback,
      },
    );
    let feedbackMessageId: string | null = null;
    if (ctx.actor.type === "agent") {
      const feedbackResult = this.send(ctx, {
        sender_agent_id: ctx.actor.id,
        recipient_agent_id: message.sender_agent_id,
        message_type: "review_feedback",
        correlation_id: message.correlation_id,
        parent_message_id: message.message_id,
        mission_id: message.mission_id,
        task_id: message.task_id,
        project_id: message.project_id,
        payload_schema: "agent-message/review-feedback@1",
        payload: { message_id: messageId, decision, feedback },
      });
      if (feedbackResult.ok) feedbackMessageId = feedbackResult.data!.message.message_id;
    }
    return {
      ok: true,
      data: {
        message: this.store.getMessage(ctx.owner_id, messageId) ?? message,
        feedback_message_id: feedbackMessageId,
      },
    };
  }

  escalateToOwner(
    ctx: AgentMessageContext,
    messageId: string,
  ): AgentMessageOutcome<{ approval_id: string; message: AgentMessageRecord }> {
    if (!isOwner(ctx) && !(ctx.actor.type === "agent" && isCeoActor(ctx.actor))) {
      return this.fail(
        "CEO_OR_OWNER_REQUIRED",
        "Only the CEO or owner may escalate an approval request.",
      );
    }
    if (!this.approvalService)
      return this.fail("APPROVAL_SERVICE_UNAVAILABLE", "No approval service is configured.");
    const message = this.store.getMessage(ctx.owner_id, messageId);
    if (!message) return this.fail("MESSAGE_NOT_FOUND", "Message was not found.");
    if (message.message_type !== "approval_request") {
      return this.fail(
        "NOT_AN_APPROVAL_REQUEST",
        "Only approval_request messages can be escalated.",
      );
    }
    if (message.approval_id) {
      return { ok: true, data: { approval_id: message.approval_id, message } };
    }
    const action = asString(message.payload.action) || "agent:approval_request";
    const reason = asString(message.payload.reason) || "Agent requested owner approval.";
    const resources = Array.isArray(message.payload.resources)
      ? message.payload.resources.filter((entry): entry is string => typeof entry === "string")
      : [message.task_id ?? message.message_id];
    const permissions = unique([
      ...message.required_permissions,
      ...(Array.isArray(message.payload.permissions)
        ? message.payload.permissions.filter((entry): entry is string => typeof entry === "string")
        : []),
    ]);
    const requested = this.approvalService.requestApproval({
      task_id: message.task_id ?? message.message_id,
      action,
      requested_by: message.sender_agent_id,
      environment: "sandbox",
      reason,
      scope: {
        resources: resources.length > 0 ? resources : [message.message_id],
        permissions: permissions.length > 0 ? permissions : ["agent:plan"],
        single_use: true,
        expires_at: message.expires_at,
      },
      subject_type: message.task_id ? "delegation_task" : "task",
      subject_id: message.task_id ?? message.message_id,
      correlation_id: message.correlation_id,
    });
    if (!requested.ok) {
      return this.fail("APPROVAL_REQUEST_FAILED", requested.error);
    }
    const nowIso = this.clock().toISOString();
    const updated = this.store.updateMessage(
      messageId,
      {
        delivery_status: "blocked",
        acknowledgement_status: "acknowledged",
        acknowledged_at: nowIso,
        approval_id: requested.record.id,
        updated_at: nowIso,
      },
      {
        message_id: messageId,
        event_type: "message.escalated",
        from_status: message.delivery_status,
        to_status: "blocked",
        actor_id: ctx.actor.id,
        detail: `Escalated to owner approval ${requested.record.id}.`,
        metadata: { approval_id: requested.record.id, action },
        created_at: nowIso,
      },
    );
    if (!updated) return this.fail("MESSAGE_NOT_FOUND", "Message was not found.");
    this.audit(ctx, updated, "agent.message.escalated", "pending", {
      approval_id: requested.record.id,
      action,
    });
    return { ok: true, data: { approval_id: requested.record.id, message: updated } };
  }

  private async processMessage(
    message: AgentMessageRecord,
  ): Promise<
    "completed" | "delivered" | "blocked" | "failed" | "retried" | "cancelled" | "skipped"
  > {
    if (message.acknowledgement_status === "rejected") {
      return "skipped";
    }
    if (message.delivery_status !== "processing") return "skipped";
    if (message.message_type === "cancellation") {
      if (!this.onCancellation) return this.markDelivered(message);
      return this.executeWithTimeout(message, this.onCancellation);
    }
    if (!TASK_MESSAGE_TYPES.has(message.message_type) || !this.executor) {
      return this.markDelivered(message);
    }
    return this.executeWithTimeout(message, this.executor);
  }

  private async executeWithTimeout(
    message: AgentMessageRecord,
    executor: AgentMessageExecutor,
  ): Promise<"completed" | "blocked" | "failed" | "retried" | "cancelled" | "skipped"> {
    const controller = new AbortController();
    this.inFlight.set(message.message_id, controller);
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort("timeout");
    }, message.timeout_ms);
    let execution: AgentMessageExecutionResult;
    try {
      execution = await Promise.race([
        executor(message, controller.signal),
        new Promise<AgentMessageExecutionResult>((resolve) => {
          controller.signal.addEventListener(
            "abort",
            () => {
              if (timedOut) {
                resolve({
                  status: "failed",
                  error: {
                    code: "MESSAGE_TIMEOUT",
                    message: `Message delivery exceeded ${message.timeout_ms} ms.`,
                    retryable: true,
                  },
                });
              } else {
                resolve({
                  status: "failed",
                  error: {
                    code: "MESSAGE_CANCELLED",
                    message: "Message delivery was cancelled.",
                    retryable: false,
                  },
                });
              }
            },
            { once: true },
          );
        }),
      ]);
    } catch (err) {
      execution = {
        status: "failed",
        error: {
          code: "EXECUTOR_ERROR",
          message: err instanceof Error ? err.message : "Message executor failed.",
          retryable: true,
        },
      };
    } finally {
      clearTimeout(timeout);
      this.inFlight.delete(message.message_id);
    }
    const current = this.store.getMessage(message.owner_id, message.message_id);
    if (!current || current.delivery_status === "cancelled") return "cancelled";
    if (current.delivery_status === "expired") return "skipped";
    const nowIso = this.clock().toISOString();
    if (execution.status === "completed") {
      this.store.updateMessage(
        message.message_id,
        {
          delivery_status: "completed",
          acknowledgement_status: "acknowledged",
          delivered_at: nowIso,
          completed_at: nowIso,
          acknowledged_at: nowIso,
          result: execution.result ?? null,
          linked_task_id: execution.task_id ?? message.linked_task_id,
          approval_id: execution.approval_id ?? message.approval_id,
          updated_at: nowIso,
        },
        {
          message_id: message.message_id,
          event_type: "message.completed",
          from_status: "processing",
          to_status: "completed",
          actor_id: message.recipient_agent_id,
          detail: "Message delivery completed.",
          metadata: { task_id: execution.task_id ?? null },
          created_at: nowIso,
        },
      );
      this.auditSystem(message, "agent.message.completed", "success", {
        task_id: execution.task_id ?? null,
      });
      return "completed";
    }
    if (execution.status === "needs_approval") {
      this.store.updateMessage(
        message.message_id,
        {
          delivery_status: "blocked",
          acknowledgement_status: "acknowledged",
          delivered_at: nowIso,
          acknowledged_at: nowIso,
          result: execution.result ?? null,
          linked_task_id: execution.task_id ?? message.linked_task_id,
          approval_id: execution.approval_id ?? message.approval_id,
          last_error: "Waiting for owner approval.",
          updated_at: nowIso,
        },
        {
          message_id: message.message_id,
          event_type: "message.blocked",
          from_status: "processing",
          to_status: "blocked",
          actor_id: message.recipient_agent_id,
          detail: "Message delivery is waiting for owner approval.",
          metadata: {
            approval_id: execution.approval_id ?? null,
            task_id: execution.task_id ?? null,
          },
          created_at: nowIso,
        },
      );
      this.auditSystem(message, "agent.message.blocked", "pending", {
        approval_id: execution.approval_id ?? null,
      });
      return "blocked";
    }
    if (execution.status === "blocked") {
      this.store.updateMessage(
        message.message_id,
        {
          delivery_status: "blocked",
          acknowledgement_status: "acknowledged",
          delivered_at: nowIso,
          acknowledged_at: nowIso,
          result: execution.result ?? null,
          linked_task_id: execution.task_id ?? message.linked_task_id,
          approval_id: execution.approval_id ?? message.approval_id,
          last_error: execution.error?.message ?? "Delivery is blocked.",
          updated_at: nowIso,
        },
        {
          message_id: message.message_id,
          event_type: "message.blocked",
          from_status: "processing",
          to_status: "blocked",
          actor_id: message.recipient_agent_id,
          detail: execution.error?.message ?? "Message delivery is blocked.",
          metadata: {
            approval_id: execution.approval_id ?? null,
            task_id: execution.task_id ?? null,
            code: execution.error?.code ?? null,
          },
          created_at: nowIso,
        },
      );
      this.auditSystem(message, "agent.message.blocked", "pending", {
        approval_id: execution.approval_id ?? null,
        code: execution.error?.code ?? null,
      });
      return "blocked";
    }
    const retryable = execution.error?.retryable !== false;
    const canRetry = retryable && message.delivery_attempts < message.max_attempts;
    if (canRetry) {
      const delay = Math.min(
        this.retryMaxMs,
        this.retryBaseMs * 2 ** Math.max(0, message.delivery_attempts - 1),
      );
      const nextAttempt = new Date(this.clock().getTime() + delay).toISOString();
      this.store.updateMessage(
        message.message_id,
        {
          delivery_status: "queued",
          acknowledgement_status: "pending",
          next_attempt_at: nextAttempt,
          last_error: execution.error?.message ?? "Delivery failed.",
          linked_task_id: execution.task_id ?? message.linked_task_id,
          updated_at: nowIso,
        },
        {
          message_id: message.message_id,
          event_type: "message.retry_scheduled",
          from_status: "processing",
          to_status: "queued",
          actor_id: message.recipient_agent_id,
          detail: `Retry scheduled after ${delay} ms.`,
          metadata: {
            attempt: message.delivery_attempts,
            max_attempts: message.max_attempts,
            code: execution.error?.code ?? null,
            next_attempt_at: nextAttempt,
          },
          created_at: nowIso,
        },
      );
      this.auditSystem(message, "agent.message.retry_scheduled", "pending", {
        attempt: message.delivery_attempts,
        next_attempt_at: nextAttempt,
      });
      return "retried";
    }
    this.store.updateMessage(
      message.message_id,
      {
        delivery_status: "failed",
        acknowledgement_status: "rejected",
        next_attempt_at: null,
        last_error: execution.error?.message ?? "Delivery failed.",
        linked_task_id: execution.task_id ?? message.linked_task_id,
        updated_at: nowIso,
      },
      {
        message_id: message.message_id,
        event_type: "message.failed",
        from_status: "processing",
        to_status: "failed",
        actor_id: message.recipient_agent_id,
        detail: execution.error?.message ?? "Delivery failed.",
        metadata: { code: execution.error?.code ?? null },
        created_at: nowIso,
      },
    );
    this.auditSystem(message, "agent.message.failed", "failure", {
      code: execution.error?.code ?? null,
    });
    return "failed";
  }

  private markDelivered(message: AgentMessageRecord): "delivered" {
    const nowIso = this.clock().toISOString();
    this.store.updateMessage(
      message.message_id,
      {
        delivery_status: "delivered",
        delivered_at: nowIso,
        updated_at: nowIso,
      },
      {
        message_id: message.message_id,
        event_type: "message.delivered",
        from_status: "processing",
        to_status: "delivered",
        actor_id: message.recipient_agent_id,
        detail: "Message delivered to recipient inbox.",
        metadata: { acknowledgement_status: message.acknowledgement_status },
        created_at: nowIso,
      },
    );
    this.auditSystem(message, "agent.message.delivered", "success", {
      message_type: message.message_type,
    });
    return "delivered";
  }

  private validateProjectScope(
    ctx: AgentMessageContext,
    input: SendAgentMessageInput,
    recipientAgentId: string,
  ): AgentMessageOutcome<{ project_id: string | null; task_id: string | null }> {
    let task: TaskReference | null = null;
    let projectId = input.project_id ?? null;
    if (input.task_id) {
      if (!this.taskLookup) {
        return this.fail(
          "TASK_LOOKUP_UNAVAILABLE",
          "Task lookup is required to validate task references.",
        );
      }
      task = this.taskLookup(input.task_id);
      if (!task) return this.fail("TASK_NOT_FOUND", "Referenced task was not found.");
      if (projectId && projectId !== task.project_id) {
        return this.fail(
          "CROSS_PROJECT_MESSAGE",
          "Message project does not match the referenced task project.",
        );
      }
      projectId = task.project_id;
      if (
        ["task_request", "delegation"].includes(input.message_type) &&
        ["COMPLETED", "FAILED", "CANCELLED"].includes(task.status)
      ) {
        return this.fail("TASK_TERMINAL", `Referenced task is already "${task.status}".`);
      }
    }
    const payloadProjects = collectKeyValues(input.payload, "project_id");
    if (payloadProjects.some((value) => value !== projectId)) {
      return this.fail("CROSS_PROJECT_MESSAGE", "Payload references a different project.");
    }
    const payloadOwners = collectKeyValues(input.payload, "owner_id");
    if (payloadOwners.some((value) => value !== ctx.owner_id)) {
      return this.fail("CROSS_OWNER_MESSAGE", "Payload references a different owner.");
    }
    if (TASK_MESSAGE_TYPES.has(input.message_type) && !projectId) {
      return this.fail(
        "PROJECT_REQUIRED",
        "Task, delegation, and review messages require a project reference.",
      );
    }
    if (projectId) {
      if (!this.projectLookup) {
        return this.fail(
          "PROJECT_LOOKUP_UNAVAILABLE",
          "Project lookup is required to validate project scope.",
        );
      }
      const project = this.projectLookup(projectId);
      if (!project) return this.fail("PROJECT_NOT_FOUND", "Referenced project was not found.");
      if (project.owner_id !== ctx.owner_id) {
        return this.fail("CROSS_OWNER_MESSAGE", "Project belongs to another owner.");
      }
      const executionId = executionAgentId(recipientAgentId);
      if (!executionId || !project.allowed_agent_ids.includes(executionId)) {
        return this.fail(
          "RECIPIENT_NOT_IN_PROJECT",
          "Recipient is not allowed in the referenced project.",
        );
      }
    }
    return {
      ok: true,
      data: { project_id: projectId, task_id: task?.task_id ?? input.task_id ?? null },
    };
  }

  private validatePayload(
    messageType: SendAgentMessageInput["message_type"],
    payload: Record<string, unknown>,
  ): AgentMessageOutcome<never> | null {
    const text = (key: string, min: number, max: number): string | null => {
      const value = payload[key];
      if (typeof value !== "string") return null;
      const trimmed = value.trim();
      return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
    };
    if (TASK_MESSAGE_TYPES.has(messageType)) {
      const action = text("action", 3, 80);
      if (!action) {
        return this.fail("INVALID_PAYLOAD", "Task messages require a valid action.");
      }
      const actionDefinition = POLICY_ACTION_CATALOG[action as keyof typeof POLICY_ACTION_CATALOG];
      if (!actionDefinition) {
        return this.fail("UNKNOWN_MESSAGE_ACTION", `Unknown policy action "${action}".`);
      }
      if (actionDefinition.owner_exclusive) {
        return this.fail(
          "OWNER_EXCLUSIVE_ACTION",
          `Action "${action}" cannot be delegated by an agent.`,
        );
      }
      if (
        !text("title", 1, 200) &&
        !text("objective", 8, 4_000) &&
        !text("description", 1, 2_000)
      ) {
        return this.fail(
          "INVALID_PAYLOAD",
          "Task messages require a title, objective, or description.",
        );
      }
      if (payload.input !== undefined && !isPlainObject(payload.input)) {
        return this.fail("INVALID_PAYLOAD", "Task message input must be an object when present.");
      }
    }
    if (messageType === "progress_update") {
      if (!text("status", 1, 80))
        return this.fail("INVALID_PAYLOAD", "Progress messages require a status.");
      if (payload.percent !== undefined) {
        const percent = Number(payload.percent);
        if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
          return this.fail("INVALID_PAYLOAD", "Progress percent must be between 0 and 100.");
        }
      }
    }
    if (messageType === "result" || messageType === "handoff") {
      if (!text("summary", 1, 4_000)) {
        return this.fail("INVALID_PAYLOAD", "Result and handoff messages require a summary.");
      }
    }
    if (messageType === "error") {
      if (!text("code", 2, 80) || !text("message", 1, 2_000)) {
        return this.fail("INVALID_PAYLOAD", "Error messages require code and message.");
      }
    }
    if (messageType === "cancellation") {
      if (!text("reason", 1, 1_000)) {
        return this.fail("INVALID_PAYLOAD", "Cancellation messages require a reason.");
      }
    }
    if (messageType === "approval_request") {
      if (!text("action", 3, 80) || !text("reason", 1, 2_000)) {
        return this.fail("INVALID_PAYLOAD", "Approval requests require action and reason.");
      }
    }
    if (messageType === "review_feedback") {
      const decision = payload.decision;
      if (!["accepted", "rejected", "changes_requested"].includes(String(decision))) {
        return this.fail("INVALID_PAYLOAD", "Review feedback decision is invalid.");
      }
      if (!text("feedback", 1, 4_000)) {
        return this.fail("INVALID_PAYLOAD", "Review feedback requires feedback text.");
      }
    }
    return null;
  }

  private actionPermissions(
    messageType: SendAgentMessageInput["message_type"],
    payload: Record<string, unknown>,
  ): string[] {
    if (!TASK_MESSAGE_TYPES.has(messageType)) return [];
    const action = asString(payload.action);
    const definition = POLICY_ACTION_CATALOG[action as keyof typeof POLICY_ACTION_CATALOG];
    if (!definition) return [action];
    return [action, definition.required_scope];
  }

  private duplicate(
    message: AgentMessageRecord,
    reason: string,
  ): AgentMessageOutcome<{ message: AgentMessageRecord }> {
    return {
      ok: true,
      data: { message },
      duplicate: true,
      duplicate_reason: reason,
    };
  }

  private fail(code: string, error: string): AgentMessageOutcome<never> {
    return { ok: false, code, error };
  }

  private audit(
    ctx: AgentMessageContext,
    message: AgentMessageRecord,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending" | "cancelled",
    metadata: Record<string, unknown>,
  ): boolean {
    const result = this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "agent_message",
      resource_id: message.message_id,
      action: message.message_type,
      outcome,
      correlation_id: message.correlation_id,
      metadata: {
        ...metadata,
        sender_agent_id: message.sender_agent_id,
        recipient_agent_id: message.recipient_agent_id,
        project_id: message.project_id,
        task_id: message.task_id,
        contract_version: message.contract_version,
      },
    });
    return result.ok;
  }

  private auditSystem(
    message: AgentMessageRecord,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending" | "cancelled",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: "system",
      actor_id: "system:agent_interop",
      event_type: eventType,
      resource_type: "agent_message",
      resource_id: message.message_id,
      action: message.message_type,
      outcome,
      correlation_id: message.correlation_id,
      metadata: {
        ...metadata,
        sender_agent_id: message.sender_agent_id,
        recipient_agent_id: message.recipient_agent_id,
        project_id: message.project_id,
        task_id: message.task_id,
      },
    });
  }
}
