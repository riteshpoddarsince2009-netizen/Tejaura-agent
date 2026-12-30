import crypto from "node:crypto";

import type { ApprovalService } from "../../core/approvals/index.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import { inspectSensitiveData } from "../../core/privacy/index.ts";
import type {
  SupportBriefProvider,
  SupportChannel,
  SupportDraftRecord,
  SupportSender,
  SupportStore,
  SupportThreadRecord,
} from "./support-types.ts";

export interface SupportContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" };
  owner_id: string;
  correlation_id: string;
}

export type SupportOutcome<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      error: string;
      approval_id?: string;
      requires_approval?: boolean;
    };

export interface SupportServiceOptions {
  store: SupportStore;
  approvals: ApprovalService;
  auditLogger: AuditLogger;
  briefs: SupportBriefProvider;
  sender?: SupportSender;
  killSwitch?: { isPaused(): boolean };
  clock?: () => Date;
  approvalTtlMs?: number;
  onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  modeGuard?: {
    canAct(
      ctx: SupportContext,
      action: "external_send",
    ): { allowed: boolean; requires_approval: boolean; code: string | null; reason: string };
  };
}

const INTENT_RULES: Array<{ intent: string; pattern: RegExp; escalate: boolean }> = [
  { intent: "refund", pattern: /refund|return|money back|cancel/i, escalate: true },
  { intent: "legal", pattern: /legal|lawyer|court|sue|compliance/i, escalate: true },
  { intent: "security", pattern: /hack|breach|stolen|password|account access/i, escalate: true },
  { intent: "pricing", pattern: /price|pricing|discount|coupon|cost/i, escalate: false },
  { intent: "shipping", pattern: /shipping|delivery|tracking|arrive/i, escalate: false },
  { intent: "technical", pattern: /bug|error|not working|broken|crash/i, escalate: false },
];

function detectIntent(text: string): { intent: string; escalate: boolean } {
  for (const rule of INTENT_RULES) {
    if (rule.pattern.test(text)) return { intent: rule.intent, escalate: rule.escalate };
  }
  return { intent: "other", escalate: true };
}

export class SupportService {
  private readonly store: SupportStore;
  private readonly approvals: ApprovalService;
  private readonly auditLogger: AuditLogger;
  private readonly briefs: SupportBriefProvider;
  private readonly sender?: SupportSender;
  private readonly killSwitch?: { isPaused(): boolean };
  private readonly clock: () => Date;
  private readonly approvalTtlMs: number;
  private readonly onEvent?: SupportServiceOptions["onEvent"];
  private readonly modeGuard?: SupportServiceOptions["modeGuard"];

  constructor(options: SupportServiceOptions) {
    this.store = options.store;
    this.approvals = options.approvals;
    this.auditLogger = options.auditLogger;
    this.briefs = options.briefs;
    this.sender = options.sender;
    this.killSwitch = options.killSwitch;
    this.clock = options.clock ?? (() => new Date());
    this.approvalTtlMs = Math.max(options.approvalTtlMs ?? 24 * 60 * 60_000, 60_000);
    this.onEvent = options.onEvent;
    this.modeGuard = options.modeGuard;
  }

  configureIntent(
    ctx: SupportContext,
    input: { name: string; auto_send?: boolean; requires_escalation?: boolean },
  ): SupportOutcome<{ intent_id: string }> {
    const name = input.name.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(name)) {
      return { ok: false, code: "INVALID_INTENT", error: "Intent name must be a lowercase slug." };
    }
    const record = this.store.upsertIntent({
      intent_id: `intent_${ctx.owner_id}_${name}`,
      owner_id: ctx.owner_id,
      name,
      auto_send: input.auto_send ?? false,
      requires_escalation: input.requires_escalation ?? false,
      created_at: this.clock().toISOString(),
    });
    return { ok: true, data: { intent_id: record.intent_id } };
  }

  configureSla(
    ctx: SupportContext,
    input: { intent: string; response_minutes: number; escalation_minutes: number },
  ): SupportOutcome<{ sla_id: string }> {
    if (
      !Number.isFinite(input.response_minutes) ||
      !Number.isFinite(input.escalation_minutes) ||
      input.response_minutes <= 0 ||
      input.escalation_minutes <= 0
    ) {
      return { ok: false, code: "INVALID_SLA", error: "SLA minutes must be positive numbers." };
    }
    const sla = this.store.upsertSla({
      sla_id: `sla_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      intent: input.intent.trim().toLowerCase(),
      response_minutes: Math.round(input.response_minutes),
      escalation_minutes: Math.round(input.escalation_minutes),
      created_at: this.clock().toISOString(),
    });
    return { ok: true, data: { sla_id: sla.sla_id } };
  }

  async ingest(
    ctx: SupportContext,
    input: {
      channel: SupportChannel;
      external_thread_id: string;
      customer_ref: string;
      subject: string;
      body: string;
    },
  ): Promise<SupportOutcome<{ thread: SupportThreadRecord; draft: SupportDraftRecord | null }>> {
    if (!input.external_thread_id.trim() || !input.body.trim()) {
      return {
        ok: false,
        code: "EMPTY_MESSAGE",
        error: "Thread id and message body are required.",
      };
    }
    const privacy = inspectSensitiveData(input.body);
    const safeBody = privacy.blocked ? privacy.redacted_text : input.body;
    const intent = detectIntent(input.body);
    const configured = this.store.getIntent(ctx.owner_id, intent.intent);
    const escalate = intent.escalate || configured?.requires_escalation === true;
    const now = this.clock();
    const sla = this.store.getSla(ctx.owner_id, intent.intent);
    const existing = this.store.findThread({
      ownerId: ctx.owner_id,
      channel: input.channel,
      externalThreadId: input.external_thread_id,
    });
    const thread =
      existing ??
      this.store.createThread({
        thread_id: `thread_${crypto.randomUUID()}`,
        owner_id: ctx.owner_id,
        channel: input.channel,
        external_thread_id: input.external_thread_id,
        customer_ref: crypto
          .createHash("sha256")
          .update(input.customer_ref.trim().toLowerCase())
          .digest("hex")
          .slice(0, 16),
        subject: input.subject.trim().slice(0, 200),
        status: escalate ? "escalated" : "open",
        intent: intent.intent,
        sla_due_at: sla
          ? new Date(now.getTime() + sla.response_minutes * 60_000).toISOString()
          : null,
        created_at: now.toISOString(),
        updated_at: now.toISOString(),
      });
    const messageId = `msg_${crypto.randomUUID()}`;
    this.store.addMessage({
      message_id: messageId,
      thread_id: thread.thread_id,
      direction: "inbound",
      body: safeBody,
      actor_id: "customer",
      created_at: now.toISOString(),
    });
    try {
      this.onEvent?.("support.message.received", {
        thread_id: thread.thread_id,
        message_id: messageId,
        channel: input.channel,
        intent: intent.intent,
        escalated: escalate,
      });
    } catch {
      // Event delivery is advisory and must not change support ingestion.
    }
    if (escalate) {
      const updated = this.store.updateThread({
        threadId: thread.thread_id,
        ownerId: ctx.owner_id,
        status: "escalated",
        intent: intent.intent,
        updatedAt: now.toISOString(),
      });
      this.audit(ctx, "support.thread.escalated", "pending", {
        thread_id: thread.thread_id,
        intent: intent.intent,
      });
      return { ok: true, data: { thread: updated ?? thread, draft: null } };
    }
    const draft = this.draftReply(ctx, thread.thread_id);
    if (!draft.ok) return draft;
    return {
      ok: true,
      data: {
        thread: this.store.getThread(thread.thread_id, ctx.owner_id) ?? thread,
        draft: draft.data.draft,
      },
    };
  }

  draftReply(ctx: SupportContext, threadId: string): SupportOutcome<{ draft: SupportDraftRecord }> {
    const thread = this.store.getThread(threadId, ctx.owner_id);
    if (!thread) return { ok: false, code: "THREAD_NOT_FOUND", error: "Thread was not found." };
    if (thread.status === "escalated") {
      return {
        ok: false,
        code: "THREAD_ESCALATED",
        error: "Escalated threads need an owner decision.",
      };
    }
    const brief = this.briefs.getApprovedBrief(ctx.owner_id);
    if (!brief) {
      return {
        ok: false,
        code: "MISSING_APPROVED_BRIEF",
        error: "Support replies require an owner-approved business brief.",
      };
    }
    let body: string;
    let citation: string;
    switch (thread.intent) {
      case "pricing":
        body = `Thanks for reaching out. Our current pricing position is: ${brief.pricing}`;
        citation = `business_brief:v${brief.version}:pricing`;
        break;
      case "shipping":
        body = `Thanks for reaching out. Our shipping position is: ${brief.shipping_policy}`;
        citation = `business_brief:v${brief.version}:shipping_policy`;
        break;
      case "technical":
        body =
          "Thanks for the report. I have logged the details for the owner to review. " +
          "I cannot confirm a fix or timeline until the owner verifies it.";
        citation = `business_brief:v${brief.version}:escalation_rules`;
        break;
      default:
        return {
          ok: false,
          code: "THREAD_REQUIRES_ESCALATION",
          error: "This intent has no approved reply policy and must go to the owner.",
        };
    }
    const now = this.clock().toISOString();
    const draft = this.store.createDraft({
      draft_id: `draft_${crypto.randomUUID()}`,
      thread_id: threadId,
      body,
      policy_citation: citation,
      status: "pending_approval",
      approval_id: null,
      created_at: now,
      updated_at: now,
    });
    this.store.updateThread({
      threadId,
      ownerId: ctx.owner_id,
      status: "pending_approval",
      updatedAt: now,
    });
    this.audit(ctx, "support.draft.created", "pending", {
      thread_id: threadId,
      draft_id: draft.draft_id,
      policy_citation: citation,
    });
    return { ok: true, data: { draft } };
  }

  approveDraft(
    ctx: SupportContext,
    draftId: string,
  ): SupportOutcome<{ draft: SupportDraftRecord }> {
    const draft = this.store.getDraft(draftId, ctx.owner_id);
    if (!draft) return { ok: false, code: "DRAFT_NOT_FOUND", error: "Draft was not found." };
    const updated = this.store.updateDraft({
      draftId,
      ownerId: ctx.owner_id,
      status: "approved",
      updatedAt: this.clock().toISOString(),
    });
    return updated
      ? { ok: true, data: { draft: updated } }
      : { ok: false, code: "DRAFT_NOT_FOUND", error: "Draft was not found." };
  }

  async send(
    ctx: SupportContext,
    draftId: string,
    options: { approval_id?: string | null } = {},
  ): Promise<SupportOutcome<{ external_message_id: string }>> {
    const mode = this.modeGuard?.canAct(ctx, "external_send");
    if (mode && !mode.allowed && !mode.requires_approval) {
      return { ok: false, code: mode.code ?? "MODE_ACTION_BLOCKED", error: mode.reason };
    }
    if (this.killSwitch?.isPaused()) {
      return {
        ok: false,
        code: "OPERATIONS_PAUSED",
        error: "Support sending is paused by the owner kill switch.",
      };
    }
    const draft = this.store.getDraft(draftId, ctx.owner_id);
    if (!draft) return { ok: false, code: "DRAFT_NOT_FOUND", error: "Draft was not found." };
    if (draft.status !== "approved") {
      return {
        ok: false,
        code: "DRAFT_NOT_APPROVED",
        error: "Owner approval of the draft is required.",
      };
    }
    if (!this.sender) {
      return {
        ok: false,
        code: "SENDER_NOT_CONNECTED",
        error: "Support channel sender is not connected.",
      };
    }
    if (!options.approval_id) {
      const approvalId = this.requestSendApproval(ctx, draft);
      if (!approvalId) {
        return {
          ok: false,
          code: "APPROVAL_CREATION_FAILED",
          error: "Could not request owner approval.",
        };
      }
      this.store.updateDraft({
        draftId,
        ownerId: ctx.owner_id,
        status: "approved",
        approvalId,
        updatedAt: this.clock().toISOString(),
      });
      return {
        ok: false,
        code: "APPROVAL_REQUIRED",
        error: "Owner approval is required before sending.",
        approval_id: approvalId,
        requires_approval: true,
      };
    }
    const consumed = this.approvals.verifyAndConsumeApproval({
      approval_id: options.approval_id,
      task_id: draft.draft_id,
      action: "support:send",
      resource_id: draft.draft_id,
      required_scope: "support:send",
      environment: "local",
      actor_id: ctx.actor.id,
      correlation_id: ctx.correlation_id,
    });
    if (!consumed.ok) {
      return { ok: false, code: consumed.code, error: consumed.error };
    }
    const thread = this.store.getThread(draft.thread_id, ctx.owner_id);
    if (!thread) return { ok: false, code: "THREAD_NOT_FOUND", error: "Thread was not found." };
    try {
      const result = await this.sender.send({ thread, draft });
      const now = this.clock().toISOString();
      this.store.updateDraft({
        draftId,
        ownerId: ctx.owner_id,
        status: "sent",
        approvalId: options.approval_id,
        updatedAt: now,
      });
      this.store.addMessage({
        message_id: `msg_${crypto.randomUUID()}`,
        thread_id: thread.thread_id,
        direction: "outbound",
        body: draft.body,
        actor_id: ctx.actor.id,
        created_at: now,
      });
      this.store.updateThread({
        threadId: thread.thread_id,
        ownerId: ctx.owner_id,
        status: "resolved",
        updatedAt: now,
      });
      this.audit(ctx, "support.draft.sent", "success", {
        thread_id: thread.thread_id,
        draft_id: draftId,
      });
      return { ok: true, data: { external_message_id: result.external_message_id } };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Support send failed.";
      this.audit(ctx, "support.draft.failed", "failure", { draft_id: draftId, message });
      return { ok: false, code: "SEND_FAILED", error: message };
    }
  }

  escalate(
    ctx: SupportContext,
    threadId: string,
    reason: string,
  ): SupportOutcome<{ thread: SupportThreadRecord }> {
    const thread = this.store.getThread(threadId, ctx.owner_id);
    if (!thread) return { ok: false, code: "THREAD_NOT_FOUND", error: "Thread was not found." };
    const updated = this.store.updateThread({
      threadId,
      ownerId: ctx.owner_id,
      status: "escalated",
      updatedAt: this.clock().toISOString(),
    });
    this.audit(ctx, "support.thread.escalated", "pending", { thread_id: threadId, reason });
    return updated
      ? { ok: true, data: { thread: updated } }
      : { ok: false, code: "THREAD_NOT_FOUND", error: "Thread was not found." };
  }

  listThreads(ownerId: string, status?: SupportThreadRecord["status"]) {
    return this.store.listThreads(ownerId, status);
  }

  listMessages(threadId: string) {
    return this.store.listMessages(threadId);
  }

  listDrafts(threadId: string) {
    return this.store.listDrafts(threadId);
  }

  private requestSendApproval(ctx: SupportContext, draft: SupportDraftRecord): string | null {
    const now = this.clock();
    const result = this.approvals.requestApproval({
      task_id: draft.draft_id,
      action: "support:send",
      requested_by: ctx.actor.id,
      environment: "local",
      reason: "Send an owner-approved support reply.",
      scope: {
        resources: [draft.draft_id],
        permissions: ["support:send"],
        single_use: true,
        expires_at: new Date(now.getTime() + this.approvalTtlMs).toISOString(),
      },
      subject_type: "task",
      subject_id: draft.draft_id,
      correlation_id: ctx.correlation_id,
    });
    return result.ok ? result.record.id : null;
  }

  private audit(
    ctx: SupportContext,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "business",
      resource_id: String(metadata.thread_id ?? metadata.draft_id ?? "support"),
      action: "support:send",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
