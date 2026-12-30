import crypto from "node:crypto";
import path from "node:path";

import type { ApprovalService } from "../../core/approvals/index.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import { inspectSensitiveData } from "../../core/privacy/index.ts";
import type {
  ContentItemRecord,
  ContentPolicyGate,
  Platform,
  PlatformPublisher,
  PublishingStore,
} from "./publishing-types.ts";

const PLATFORM_LIMITS: Record<Platform, { title: number; body: number }> = {
  x: { title: 120, body: 280 },
  youtube: { title: 100, body: 5_000 },
  instagram: { title: 120, body: 2_200 },
};

export interface PublishingContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" };
  owner_id: string;
  correlation_id: string;
}

export type PublishingOutcome<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      error: string;
      approval_id?: string;
      requires_approval?: boolean;
    };

export interface PublishingServiceOptions {
  store: PublishingStore;
  approvals: ApprovalService;
  auditLogger: AuditLogger;
  businessGate: ContentPolicyGate;
  publishers: Partial<Record<Platform, PlatformPublisher>>;
  secretResolver: (secretKey: string) => string | null;
  killSwitch?: { isPaused(): boolean };
  clock?: () => Date;
  approvalTtlMs?: number;
  onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  studyMode?: {
    checkAction(
      ctx: PublishingContext,
      action: { kind: "external_send" },
    ): { allowed: boolean; code: string | null; reason: string };
  };
  modeGuard?: {
    canAct(
      ctx: PublishingContext,
      action: "publish",
    ): { allowed: boolean; requires_approval: boolean; code: string | null; reason: string };
  };
}

export class PublishingService {
  private readonly store: PublishingStore;
  private readonly approvals: ApprovalService;
  private readonly auditLogger: AuditLogger;
  private readonly businessGate: ContentPolicyGate;
  private readonly publishers: Partial<Record<Platform, PlatformPublisher>>;
  private readonly secretResolver: (secretKey: string) => string | null;
  private readonly killSwitch?: { isPaused(): boolean };
  private readonly clock: () => Date;
  private readonly approvalTtlMs: number;
  private readonly onEvent?: PublishingServiceOptions["onEvent"];
  private readonly studyMode?: PublishingServiceOptions["studyMode"];
  private readonly modeGuard?: PublishingServiceOptions["modeGuard"];

  constructor(options: PublishingServiceOptions) {
    this.store = options.store;
    this.approvals = options.approvals;
    this.auditLogger = options.auditLogger;
    this.businessGate = options.businessGate;
    this.publishers = options.publishers;
    this.secretResolver = options.secretResolver;
    this.killSwitch = options.killSwitch;
    this.clock = options.clock ?? (() => new Date());
    this.approvalTtlMs = Math.max(options.approvalTtlMs ?? 24 * 60 * 60_000, 60_000);
    this.onEvent = options.onEvent;
    this.studyMode = options.studyMode;
    this.modeGuard = options.modeGuard;
  }

  connectChannel(
    ctx: PublishingContext,
    input: {
      platform: Platform;
      display_name: string;
      secret_key: string;
      daily_cap?: number;
      quiet_hours_start?: number | null;
      quiet_hours_end?: number | null;
    },
  ): PublishingOutcome<{ channel_id: string; status: string }> {
    if (!/^[A-Z][A-Z0-9_]{2,127}$/.test(input.secret_key)) {
      return { ok: false, code: "INVALID_SECRET_KEY", error: "Secret key name is invalid." };
    }
    const secret = this.secretResolver(input.secret_key);
    if (!secret) {
      return {
        ok: false,
        code: "CHANNEL_SECRET_MISSING",
        error: `Secret "${input.secret_key}" is not available in the owner vault.`,
      };
    }
    const now = this.clock().toISOString();
    const channel = this.store.createChannel({
      channel_id: `chan_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      platform: input.platform,
      display_name: input.display_name.trim(),
      status: "connected",
      secret_key: input.secret_key,
      daily_cap: Math.min(Math.max(input.daily_cap ?? 1, 0), 50),
      quiet_hours_start: input.quiet_hours_start ?? null,
      quiet_hours_end: input.quiet_hours_end ?? null,
      created_at: now,
      updated_at: now,
    });
    this.audit(ctx, "publishing.channel.connected", "success", {
      channel_id: channel.channel_id,
      platform: channel.platform,
    });
    return { ok: true, data: { channel_id: channel.channel_id, status: channel.status } };
  }

  listChannels(ownerId: string) {
    return this.store.listChannels(ownerId).map((channel) => ({
      ...channel,
      secret_key: channel.secret_key ? "[VAULT_REFERENCE]" : null,
    }));
  }

  createDraft(
    ctx: PublishingContext,
    input: {
      channel_id?: string | null;
      product_id?: string | null;
      title: string;
      body: string;
      content_class?: string;
      scheduled_for?: string | null;
    },
  ): PublishingOutcome<{ content: ContentItemRecord; deduplicated: boolean }> {
    const title = input.title.trim();
    const body = input.body.trim();
    if (title.length < 2 || body.length < 2) {
      return { ok: false, code: "EMPTY_CONTENT", error: "Title and body are required." };
    }
    const channel = input.channel_id ? this.store.getChannel(input.channel_id, ctx.owner_id) : null;
    if (input.channel_id && !channel) {
      return { ok: false, code: "CHANNEL_NOT_FOUND", error: "Channel was not found." };
    }
    if (channel) {
      const limit = PLATFORM_LIMITS[channel.platform];
      if (title.length > limit.title || body.length > limit.body) {
        return {
          ok: false,
          code: "PLATFORM_LIMIT_EXCEEDED",
          error: `${channel.platform} allows title ${limit.title} and body ${limit.body} characters.`,
        };
      }
    }
    const privacy = inspectSensitiveData(`${title}\n${body}`);
    if (privacy.blocked) {
      return {
        ok: false,
        code: "SENSITIVE_CONTENT_BLOCKED",
        error: `Draft contains blocked sensitive data: ${privacy.categories.join(", ")}.`,
      };
    }
    const gate = this.businessGate.checkBannedClaims(
      ctx.owner_id,
      `${title}\n${body}`,
      input.product_id,
    );
    if (!gate.ok) {
      return { ok: false, code: gate.code, error: gate.error };
    }
    const ideaHash = crypto
      .createHash("sha256")
      .update(`${title}\n${body}\n${input.product_id ?? ""}`.toLowerCase())
      .digest("hex");
    const existing = this.store.findContentByIdeaHash(ctx.owner_id, ideaHash);
    if (existing) {
      return { ok: true, data: { content: existing, deduplicated: true } };
    }
    const now = this.clock().toISOString();
    const content = this.store.createContent({
      content_id: `content_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      channel_id: input.channel_id ?? null,
      product_id: input.product_id ?? null,
      brief_id: gate.brief_id,
      brief_version: gate.version,
      title,
      body,
      content_class: input.content_class ?? "post",
      status: "draft",
      idea_hash: ideaHash,
      scheduled_for: input.scheduled_for ?? null,
      published_at: null,
      external_post_id: null,
      created_at: now,
      updated_at: now,
    });
    this.audit(ctx, "publishing.content.drafted", "success", {
      content_id: content.content_id,
      brief_id: gate.brief_id,
      brief_version: gate.version,
    });
    return { ok: true, data: { content, deduplicated: false } };
  }

  approveContent(ctx: PublishingContext, contentId: string): PublishingOutcome<ContentItemRecord> {
    const content = this.store.getContent(contentId, ctx.owner_id);
    if (!content) return { ok: false, code: "CONTENT_NOT_FOUND", error: "Content was not found." };
    const gate = this.businessGate.checkBannedClaims(
      ctx.owner_id,
      `${content.title}\n${content.body}`,
      content.product_id,
    );
    if (!gate.ok) return { ok: false, code: gate.code, error: gate.error };
    const updated = this.store.updateContentStatus({
      contentId,
      ownerId: ctx.owner_id,
      status: "approved",
      updatedAt: this.clock().toISOString(),
    });
    if (!updated) return { ok: false, code: "CONTENT_NOT_FOUND", error: "Content was not found." };
    this.audit(ctx, "publishing.content.approved", "success", { content_id: contentId });
    return { ok: true, data: updated };
  }

  async publish(
    ctx: PublishingContext,
    contentId: string,
    options: { approval_id?: string | null } = {},
  ): Promise<PublishingOutcome<{ content: ContentItemRecord; external_post_id: string }>> {
    const mode = this.modeGuard?.canAct(ctx, "publish");
    if (mode && !mode.allowed && !mode.requires_approval) {
      return { ok: false, code: mode.code ?? "MODE_ACTION_BLOCKED", error: mode.reason };
    }
    if (this.killSwitch?.isPaused()) {
      return {
        ok: false,
        code: "OPERATIONS_PAUSED",
        error: "Publishing is paused by the owner kill switch.",
      };
    }
    const content = this.store.getContent(contentId, ctx.owner_id);
    if (!content) return { ok: false, code: "CONTENT_NOT_FOUND", error: "Content was not found." };
    if (!content.channel_id) {
      return { ok: false, code: "CHANNEL_REQUIRED", error: "Content has no target channel." };
    }
    const channel = this.store.getChannel(content.channel_id, ctx.owner_id);
    if (!channel) return { ok: false, code: "CHANNEL_NOT_FOUND", error: "Channel was not found." };
    if (content.status !== "approved" && content.status !== "scheduled") {
      return {
        ok: false,
        code: "CONTENT_NOT_APPROVED",
        error: "Owner approval of the content is required before publishing.",
      };
    }
    const gate = this.businessGate.checkBannedClaims(
      ctx.owner_id,
      `${content.title}\n${content.body}`,
      content.product_id,
    );
    if (!gate.ok) {
      return { ok: false, code: gate.code, error: gate.error };
    }
    if (gate.version !== content.brief_version) {
      return {
        ok: false,
        code: "BRIEF_VERSION_CHANGED",
        error: "The approved business brief changed; re-approve this draft.",
      };
    }
    if (channel.status !== "connected" || !channel.secret_key) {
      return { ok: false, code: "CHANNEL_NOT_CONNECTED", error: "Channel is not connected." };
    }
    const secret = this.secretResolver(channel.secret_key);
    if (!secret) {
      return {
        ok: false,
        code: "CHANNEL_SECRET_MISSING",
        error: "Channel credential is unavailable.",
      };
    }
    const now = this.clock();
    if (this.inQuietHours(now, channel.quiet_hours_start, channel.quiet_hours_end)) {
      return {
        ok: false,
        code: "QUIET_HOURS",
        error: "Publishing is blocked during the owner-configured quiet hours.",
      };
    }
    const quotaDate = now.toISOString().slice(0, 10);
    const quota = this.store.getQuota({
      channelId: channel.channel_id,
      contentClass: content.content_class,
      quotaDate,
    });
    const cap = Math.min(channel.daily_cap, quota?.daily_cap ?? channel.daily_cap);
    if ((quota?.used_today ?? 0) >= cap) {
      this.store.recordAttempt({
        attempt_id: `attempt_${crypto.randomUUID()}`,
        content_id: content.content_id,
        channel_id: channel.channel_id,
        status: "quota_exceeded",
        approval_id: options.approval_id ?? null,
        external_post_id: null,
        error: "Daily quota exceeded.",
        attempted_at: now.toISOString(),
      });
      return { ok: false, code: "QUOTA_EXCEEDED", error: "Daily publishing quota is exhausted." };
    }

    const publisher = this.publishers[channel.platform];
    if (!publisher) {
      return {
        ok: false,
        code: "PUBLISHER_NOT_CONNECTED",
        error: "Platform publisher is not connected.",
      };
    }

    if (!options.approval_id) {
      const approval = this.requestPublishApproval(ctx, content, channel.channel_id);
      if (!approval) {
        return {
          ok: false,
          code: "APPROVAL_CREATION_FAILED",
          error: "Could not request owner approval.",
        };
      }
      this.store.recordAttempt({
        attempt_id: `attempt_${crypto.randomUUID()}`,
        content_id: content.content_id,
        channel_id: channel.channel_id,
        status: "approval_required",
        approval_id: approval,
        external_post_id: null,
        error: null,
        attempted_at: now.toISOString(),
      });
      return {
        ok: false,
        code: "APPROVAL_REQUIRED",
        error: "Owner approval is required before publishing.",
        approval_id: approval,
        requires_approval: true,
      };
    }

    const consumed = this.approvals.verifyAndConsumeApproval({
      approval_id: options.approval_id,
      task_id: content.content_id,
      action: "content:publish",
      resource_id: content.content_id,
      required_scope: "content:publish",
      environment: "local",
      actor_id: ctx.actor.id,
      correlation_id: ctx.correlation_id,
    });
    if (!consumed.ok) {
      return { ok: false, code: consumed.code, error: consumed.error };
    }

    try {
      const result = await publisher.publish({
        channel,
        content,
        secret,
        idempotency_key: `${content.content_id}:${channel.channel_id}`,
      });
      const publishedAt = this.clock().toISOString();
      const updated = this.store.updateContentStatus({
        contentId: content.content_id,
        ownerId: ctx.owner_id,
        status: "published",
        publishedAt,
        externalPostId: result.external_post_id,
        updatedAt: publishedAt,
      });
      this.store.recordAttempt({
        attempt_id: `attempt_${crypto.randomUUID()}`,
        content_id: content.content_id,
        channel_id: channel.channel_id,
        status: "published",
        approval_id: options.approval_id,
        external_post_id: result.external_post_id,
        error: null,
        attempted_at: publishedAt,
      });
      this.store.incrementQuota({
        ownerId: ctx.owner_id,
        channelId: channel.channel_id,
        contentClass: content.content_class,
        quotaDate,
        dailyCap: cap,
        updatedAt: publishedAt,
      });
      this.audit(ctx, "publishing.content.published", "success", {
        content_id: content.content_id,
        channel_id: channel.channel_id,
        platform: channel.platform,
        external_post_id: result.external_post_id,
      });
      return {
        ok: true,
        data: { content: updated ?? content, external_post_id: result.external_post_id },
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Publisher failed.";
      const attemptId = `attempt_${crypto.randomUUID()}`;
      this.store.recordAttempt({
        attempt_id: attemptId,
        content_id: content.content_id,
        channel_id: channel.channel_id,
        status: "failed",
        approval_id: options.approval_id,
        external_post_id: null,
        error: message,
        attempted_at: this.clock().toISOString(),
      });
      this.audit(ctx, "publishing.content.failed", "failure", {
        content_id: content.content_id,
        channel_id: channel.channel_id,
        message,
      });
      try {
        this.onEvent?.("publishing.content.failed", {
          content_id: content.content_id,
          channel_id: channel.channel_id,
          platform: channel.platform,
          attempt_id: attemptId,
          code: "PUBLISH_FAILED",
        });
      } catch {
        // Event delivery is advisory and must not change the publish outcome.
      }
      return { ok: false, code: "PUBLISH_FAILED", error: message };
    }
  }

  addAsset(
    ctx: PublishingContext,
    contentId: string,
    input: {
      kind: "image" | "video" | "audio" | "text";
      path: string;
      mime_type: string;
      bytes: number;
    },
  ): PublishingOutcome<{ asset_id: string }> {
    const content = this.store.getContent(contentId, ctx.owner_id);
    if (!content) return { ok: false, code: "CONTENT_NOT_FOUND", error: "Content was not found." };
    if (path.isAbsolute(input.path) || input.path.includes("\0")) {
      return {
        ok: false,
        code: "INVALID_ASSET_PATH",
        error: "Asset path must be workspace-relative.",
      };
    }
    const asset = this.store.addAsset({
      asset_id: `asset_${crypto.randomUUID()}`,
      content_id: contentId,
      kind: input.kind,
      path: input.path,
      mime_type: input.mime_type,
      bytes: Math.max(input.bytes, 0),
      created_at: this.clock().toISOString(),
    });
    return { ok: true, data: { asset_id: asset.asset_id } };
  }

  listContent(ownerId: string): ContentItemRecord[] {
    return this.store.listContent(ownerId);
  }

  listAttempts(contentId: string) {
    return this.store.listAttempts(contentId);
  }

  private requestPublishApproval(
    ctx: PublishingContext,
    content: ContentItemRecord,
    channelId: string,
  ): string | null {
    const now = this.clock();
    const result = this.approvals.requestApproval({
      task_id: content.content_id,
      action: "content:publish",
      requested_by: ctx.actor.id,
      environment: "local",
      reason: `Publish "${content.title}" to channel ${channelId}.`,
      scope: {
        resources: [content.content_id],
        permissions: ["content:publish"],
        single_use: true,
        expires_at: new Date(now.getTime() + this.approvalTtlMs).toISOString(),
      },
      subject_type: "task",
      subject_id: content.content_id,
      correlation_id: ctx.correlation_id,
    });
    return result.ok ? result.record.id : null;
  }

  private inQuietHours(now: Date, start: number | null, end: number | null): boolean {
    if (start === null || end === null) return false;
    const hour = now.getUTCHours();
    if (start === end) return false;
    if (start < end) return hour >= start && hour < end;
    return hour >= start || hour < end;
  }

  private audit(
    ctx: PublishingContext,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "business",
      resource_id: String(metadata.content_id ?? metadata.channel_id ?? "publishing"),
      action: "content:publish",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
