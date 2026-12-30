import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  PublishingService,
  SqlitePublishingStore,
  type ContentPolicyGate,
  type PlatformPublisher,
} from "../publishing/index.ts";

const OWNER = "owner_publishing";
const cleanups: Array<() => void> = [];

function harness(options: { gateOk?: boolean; failPublish?: boolean; modeBlocked?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-publish-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  let seq = 0;
  const clock = () => new Date("2026-11-22T13:00:00.000Z");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_publish_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    auditLogger,
    clock,
    idGenerator: () => `apr_publish_${++seq}`,
  });
  const store = new SqlitePublishingStore({ dbPath: path.join(dir, "publishing.db") });
  cleanups.push(() => store.close());
  const gate: ContentPolicyGate = {
    checkBannedClaims: () =>
      options.gateOk === false
        ? {
            ok: false,
            code: "MISSING_APPROVED_BRIEF",
            error: "No approved business brief.",
            violations: ["missing brief"],
            brief_id: null,
            version: 0,
          }
        : { ok: true, brief_id: "brief_1", version: 3 },
  };
  const publisher: PlatformPublisher = {
    publish: async ({ content }) => {
      if (options.failPublish) throw new Error("platform unavailable");
      return { external_post_id: `ext_${content.content_id}` };
    },
  };
  const kill = {
    paused: false,
    isPaused() {
      return this.paused;
    },
  };
  const events: Array<{ event_type: string; payload: Record<string, unknown> }> = [];
  const service = new PublishingService({
    store,
    approvals,
    auditLogger,
    businessGate: gate,
    publishers: { x: publisher },
    secretResolver: (key) => (key === "X_TOKEN" ? "token" : null),
    killSwitch: kill,
    clock,
    onEvent: (event_type, payload) => events.push({ event_type, payload }),
    modeGuard: options.modeBlocked
      ? {
          canAct: () => ({
            allowed: false,
            requires_approval: false,
            code: "MODE_STUDY_READ_ONLY",
            reason: "Study mode blocks publishing.",
          }),
        }
      : undefined,
  });
  return { service, approvals, store, publisher, kill, events };
}

const ctx = {
  actor: { id: "agent_publisher", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_publish",
};

function ownerReviewer() {
  return {
    actor_id: OWNER,
    actor_type: "owner" as const,
    authenticated: true,
    auth_source: "owner_session",
  };
}

function approvedDraft(h: ReturnType<typeof harness>, cap = 5) {
  const channel = h.service.connectChannel(ctx, {
    platform: "x",
    display_name: "Main X",
    secret_key: "X_TOKEN",
    daily_cap: cap,
  });
  if (!channel.ok) throw new Error(channel.error);
  assert.equal(channel.ok, true);
  const draft = h.service.createDraft(ctx, {
    channel_id: channel.data.channel_id,
    title: "Launch note",
    body: "Our product is available now.",
  });
  if (!draft.ok) throw new Error(draft.error);
  assert.equal(draft.ok, true);
  const approved = h.service.approveContent(ctx, draft.data.content.content_id);
  if (!approved.ok) throw new Error(approved.error);
  assert.equal(approved.ok, true);
  return { channelId: channel.data.channel_id, content: approved.data };
}

describe("Publishing", () => {
  it("blocks a direct publish call when the operating mode denies it", async () => {
    const h = harness({ modeBlocked: true });
    const { content } = approvedDraft(h);
    const blocked = await h.service.publish(ctx, content.content_id);
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, "MODE_STUDY_READ_ONLY");
  });

  it("blocks drafts without an owner-approved business brief", () => {
    const h = harness({ gateOk: false });
    const channel = h.service.connectChannel(ctx, {
      platform: "x",
      display_name: "Main X",
      secret_key: "X_TOKEN",
    });
    assert.equal(channel.ok, true);
    if (!channel.ok) return;
    const draft = h.service.createDraft(ctx, {
      channel_id: channel.data.channel_id,
      title: "Claim",
      body: "A banned claim.",
    });
    assert.equal(draft.ok, false);
    if (draft.ok) return;
    assert.equal(draft.code, "MISSING_APPROVED_BRIEF");
  });

  it("deduplicates identical ideas and enforces platform limits", () => {
    const h = harness();
    const first = approvedDraft(h);
    const again = h.service.createDraft(ctx, {
      channel_id: first.channelId,
      title: "Launch note",
      body: "Our product is available now.",
    });
    assert.equal(again.ok, true);
    if (!again.ok) return;
    assert.equal(again.data.deduplicated, true);
    assert.equal(again.data.content.content_id, first.content.content_id);

    const tooLong = h.service.createDraft(ctx, {
      channel_id: first.channelId,
      title: "x".repeat(121),
      body: "short",
    });
    assert.equal(tooLong.ok, false);
    if (tooLong.ok) return;
    assert.equal(tooLong.code, "PLATFORM_LIMIT_EXCEEDED");
  });

  it("refuses to publish while the owner kill switch is active", async () => {
    const h = harness();
    const { content } = approvedDraft(h);
    h.kill.paused = true;
    const result = await h.service.publish(ctx, content.content_id);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "OPERATIONS_PAUSED");
  });

  it("pauses for owner approval and publishes once after approval", async () => {
    const h = harness();
    const { content } = approvedDraft(h);
    const pending = await h.service.publish(ctx, content.content_id);
    assert.equal(pending.ok, false);
    if (pending.ok) return;
    assert.equal(pending.code, "APPROVAL_REQUIRED");
    assert.ok(pending.approval_id);
    const approval = h.approvals.getApproval(pending.approval_id!);
    assert.equal(approval?.action, "content:publish");
    assert.deepEqual(approval?.scope.resources, [content.content_id]);

    const decided = h.approvals.decideApproval({
      approval_id: pending.approval_id!,
      decision: "approved",
      reviewer: ownerReviewer(),
      reason: "Approved.",
      correlation_id: "corr_decide_publish",
    });
    assert.equal(decided.ok, true);

    const published = await h.service.publish(ctx, content.content_id, {
      approval_id: pending.approval_id!,
    });
    assert.equal(published.ok, true);
    if (!published.ok) return;
    assert.equal(published.data.content.status, "published");
    assert.match(published.data.external_post_id, /^ext_/);

    const replay = await h.service.publish(ctx, content.content_id, {
      approval_id: pending.approval_id!,
    });
    assert.equal(replay.ok, false);
    if (replay.ok) return;
    assert.equal(replay.code, "CONTENT_NOT_APPROVED");
  });

  it("enforces the daily quota after the first publish", async () => {
    const h = harness();
    const { content } = approvedDraft(h, 1);
    const pending = await h.service.publish(ctx, content.content_id);
    assert.equal(pending.ok, false);
    if (pending.ok) return;
    h.approvals.decideApproval({
      approval_id: pending.approval_id!,
      decision: "approved",
      reviewer: ownerReviewer(),
      reason: "Approved.",
      correlation_id: "corr_decide_quota",
    });
    const published = await h.service.publish(ctx, content.content_id, {
      approval_id: pending.approval_id!,
    });
    assert.equal(published.ok, true);

    const second = h.service.createDraft(ctx, {
      channel_id: content.channel_id,
      title: "Second note",
      body: "A second post for quota testing.",
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    h.service.approveContent(ctx, second.data.content.content_id);
    const blocked = await h.service.publish(ctx, second.data.content.content_id);
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, "QUOTA_EXCEEDED");
  });

  it("records a failed attempt when the platform rejects the publish", async () => {
    const h = harness({ failPublish: true });
    const { content } = approvedDraft(h);
    const pending = await h.service.publish(ctx, content.content_id);
    assert.equal(pending.ok, false);
    if (pending.ok) return;
    h.approvals.decideApproval({
      approval_id: pending.approval_id!,
      decision: "approved",
      reviewer: ownerReviewer(),
      reason: "Approved.",
      correlation_id: "corr_decide_fail",
    });
    const failed = await h.service.publish(ctx, content.content_id, {
      approval_id: pending.approval_id!,
    });
    assert.equal(failed.ok, false);
    if (failed.ok) return;
    assert.equal(failed.code, "PUBLISH_FAILED");
    assert.equal(h.service.listAttempts(content.content_id)[0]?.status, "failed");
    assert.equal(h.events.length, 1);
    assert.equal(h.events[0]?.event_type, "publishing.content.failed");
    assert.equal(h.events[0]?.payload.content_id, content.content_id);
    assert.equal(h.events[0]?.payload.platform, "x");
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
