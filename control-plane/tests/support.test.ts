import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { SqliteSupportStore, SupportService, type SupportBriefProvider } from "../support/index.ts";

const OWNER = "owner_support";
const cleanups: Array<() => void> = [];

function harness(options: { withBrief?: boolean; modeBlocked?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-support-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  let seq = 0;
  const clock = () => new Date("2026-11-22T14:00:00.000Z");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_support_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    auditLogger,
    clock,
    idGenerator: () => `apr_support_${++seq}`,
  });
  const store = new SqliteSupportStore({ dbPath: path.join(dir, "support.db") });
  cleanups.push(() => store.close());
  const briefs: SupportBriefProvider = {
    getApprovedBrief: () =>
      options.withBrief === false
        ? null
        : {
            version: 2,
            pricing: "Starter is 49 USD per month.",
            refund_policy: "Refunds require owner review.",
            shipping_policy: "Digital delivery only.",
            escalation_rules: "Escalate legal and refund requests.",
            legal_policy: "Owner handles legal requests.",
          },
  };
  const sender = {
    send: async () => ({ external_message_id: "ext_msg_1" }),
  };
  const kill = {
    paused: false,
    isPaused() {
      return this.paused;
    },
  };
  const events: Array<{ event_type: string; payload: Record<string, unknown> }> = [];
  const service = new SupportService({
    store,
    approvals,
    auditLogger,
    briefs,
    sender,
    killSwitch: kill,
    clock,
    onEvent: (event_type, payload) => events.push({ event_type, payload }),
    modeGuard: options.modeBlocked
      ? {
          canAct: () => ({
            allowed: false,
            requires_approval: false,
            code: "MODE_STUDY_READ_ONLY",
            reason: "Study mode blocks external sends.",
          }),
        }
      : undefined,
  });
  return { service, approvals, store, kill, events };
}

const ctx = {
  actor: { id: "agent_support", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_support",
};

function ownerReviewer() {
  return {
    actor_id: OWNER,
    actor_type: "owner" as const,
    authenticated: true,
    auth_source: "owner_session",
  };
}

describe("Support", () => {
  it("escalates refund and legal requests instead of drafting a reply", async () => {
    const h = harness();
    const result = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_refund_1",
      customer_ref: "customer@example.com",
      subject: "Refund",
      body: "I want a refund for my last order.",
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.data.thread.status, "escalated");
    assert.equal(result.data.thread.intent, "refund");
    assert.equal(result.data.draft, null);
  });

  it("emits a support message event even when drafting is blocked", async () => {
    const h = harness({ withBrief: false });
    const result = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_event_1",
      customer_ref: "event@example.com",
      subject: "Question",
      body: "Can you share your pricing?",
    });
    assert.equal(result.ok, false);
    assert.equal(h.events.length, 1);
    assert.equal(h.events[0]?.event_type, "support.message.received");
    assert.equal(h.events[0]?.payload.channel, "email");
    assert.equal(h.events[0]?.payload.intent, "pricing");
  });

  it("drafts a pricing reply with an exact approved-brief citation", async () => {
    const h = harness();
    const result = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_price_1",
      customer_ref: "buyer@example.com",
      subject: "Pricing",
      body: "What does the starter plan cost?",
    });
    assert.equal(result.ok, true);
    if (!result.ok || !result.data.draft) return;
    assert.equal(result.data.thread.status, "pending_approval");
    assert.equal(result.data.draft.policy_citation, "business_brief:v2:pricing");
    assert.match(result.data.draft.body, /49 USD/);
  });

  it("refuses to draft without an approved brief", async () => {
    const h = harness({ withBrief: false });
    const result = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_nobrief",
      customer_ref: "buyer@example.com",
      subject: "Shipping",
      body: "When will my order arrive?",
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "MISSING_APPROVED_BRIEF");
  });

  it("redacts payment data before storing an inbound customer message", async () => {
    const h = harness();
    const result = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_redact",
      customer_ref: "customer@example.com",
      subject: "Pricing",
      body: "My card is 4111 1111 1111 1111 and I want pricing.",
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const messages = h.service.listMessages(result.data.thread.thread_id);
    assert.equal(JSON.stringify(messages).includes("4111"), false);
  });

  it("refuses to send while the owner kill switch is active", async () => {
    const h = harness();
    const ingested = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_paused",
      customer_ref: "buyer@example.com",
      subject: "Pricing",
      body: "Can you share pricing?",
    });
    assert.equal(ingested.ok, true);
    if (!ingested.ok || !ingested.data.draft) return;
    const draftId = ingested.data.draft.draft_id;
    assert.equal(h.service.approveDraft(ctx, draftId).ok, true);
    h.kill.paused = true;
    const result = await h.service.send(ctx, draftId);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "OPERATIONS_PAUSED");
  });

  it("blocks a direct send when the operating mode denies it", async () => {
    const h = harness({ modeBlocked: true });
    const ingested = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_mode_blocked",
      customer_ref: "buyer@example.com",
      subject: "Pricing",
      body: "Can you share pricing?",
    });
    assert.equal(ingested.ok, true);
    if (!ingested.ok || !ingested.data.draft) return;
    const draftId = ingested.data.draft.draft_id;
    assert.equal(h.service.approveDraft(ctx, draftId).ok, true);
    const blocked = await h.service.send(ctx, draftId);
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, "MODE_STUDY_READ_ONLY");
  });

  it("sends only after owner approval and records the outbound message", async () => {
    const h = harness();
    const ingested = await h.service.ingest(ctx, {
      channel: "email",
      external_thread_id: "thread_send",
      customer_ref: "buyer@example.com",
      subject: "Pricing",
      body: "Can you share pricing?",
    });
    assert.equal(ingested.ok, true);
    if (!ingested.ok || !ingested.data.draft) return;
    const draftId = ingested.data.draft.draft_id;
    assert.equal(h.service.approveDraft(ctx, draftId).ok, true);

    const pending = await h.service.send(ctx, draftId);
    assert.equal(pending.ok, false);
    if (pending.ok) return;
    assert.equal(pending.code, "APPROVAL_REQUIRED");
    assert.ok(pending.approval_id);

    h.approvals.decideApproval({
      approval_id: pending.approval_id!,
      decision: "approved",
      reviewer: ownerReviewer(),
      reason: "Approved.",
      correlation_id: "corr_support_decide",
    });
    const sent = await h.service.send(ctx, draftId, { approval_id: pending.approval_id! });
    assert.equal(sent.ok, true);
    if (!sent.ok) return;
    assert.equal(sent.data.external_message_id, "ext_msg_1");
    const messages = h.service.listMessages(ingested.data.thread.thread_id);
    assert.equal(
      messages.some((message) => message.direction === "outbound"),
      true,
    );
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
