import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  ContentAssetRecord,
  ContentChannelRecord,
  ContentItemRecord,
  PublishAttemptRecord,
  PublishQuotaRecord,
  PublishingStore,
} from "./publishing-types.ts";

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Publishing store requires a safe database path.");
  }
  return dbPath;
}

function toChannel(row: Record<string, unknown>): ContentChannelRecord {
  return {
    channel_id: String(row.channel_id),
    owner_id: String(row.owner_id),
    platform: row.platform as ContentChannelRecord["platform"],
    display_name: String(row.display_name),
    status: row.status as ContentChannelRecord["status"],
    secret_key: row.secret_key === null ? null : String(row.secret_key),
    daily_cap: Number(row.daily_cap),
    quiet_hours_start: row.quiet_hours_start === null ? null : Number(row.quiet_hours_start),
    quiet_hours_end: row.quiet_hours_end === null ? null : Number(row.quiet_hours_end),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toContent(row: Record<string, unknown>): ContentItemRecord {
  return {
    content_id: String(row.content_id),
    owner_id: String(row.owner_id),
    channel_id: row.channel_id === null ? null : String(row.channel_id),
    product_id: row.product_id === null ? null : String(row.product_id),
    brief_id: row.brief_id === null ? null : String(row.brief_id),
    brief_version: row.brief_version === null ? null : Number(row.brief_version),
    title: String(row.title),
    body: String(row.body),
    content_class: String(row.content_class),
    status: row.status as ContentItemRecord["status"],
    idea_hash: String(row.idea_hash),
    scheduled_for: row.scheduled_for === null ? null : String(row.scheduled_for),
    published_at: row.published_at === null ? null : String(row.published_at),
    external_post_id: row.external_post_id === null ? null : String(row.external_post_id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toAsset(row: Record<string, unknown>): ContentAssetRecord {
  return {
    asset_id: String(row.asset_id),
    content_id: String(row.content_id),
    kind: row.kind as ContentAssetRecord["kind"],
    path: row.path === null ? null : String(row.path),
    mime_type: row.mime_type === null ? null : String(row.mime_type),
    bytes: Number(row.bytes),
    created_at: String(row.created_at),
  };
}

function toAttempt(row: Record<string, unknown>): PublishAttemptRecord {
  return {
    attempt_id: String(row.attempt_id),
    content_id: String(row.content_id),
    channel_id: String(row.channel_id),
    status: row.status as PublishAttemptRecord["status"],
    approval_id: row.approval_id === null ? null : String(row.approval_id),
    external_post_id: row.external_post_id === null ? null : String(row.external_post_id),
    error: row.error === null ? null : String(row.error),
    attempted_at: String(row.attempted_at),
  };
}

function toQuota(row: Record<string, unknown>): PublishQuotaRecord {
  return {
    quota_id: String(row.quota_id),
    owner_id: String(row.owner_id),
    channel_id: String(row.channel_id),
    content_class: String(row.content_class),
    daily_cap: Number(row.daily_cap),
    used_today: Number(row.used_today),
    quota_date: String(row.quota_date),
    updated_at: String(row.updated_at),
  };
}

export class SqlitePublishingStore implements PublishingStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createChannel(channel: ContentChannelRecord): ContentChannelRecord {
    this.db
      .prepare(
        `INSERT INTO content_channels (
          channel_id, owner_id, platform, display_name, status, secret_key,
          daily_cap, quiet_hours_start, quiet_hours_end, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        channel.channel_id,
        channel.owner_id,
        channel.platform,
        channel.display_name,
        channel.status,
        channel.secret_key,
        channel.daily_cap,
        channel.quiet_hours_start,
        channel.quiet_hours_end,
        channel.created_at,
        channel.updated_at,
      );
    return this.getChannel(channel.channel_id, channel.owner_id)!;
  }

  getChannel(channelId: string, ownerId: string): ContentChannelRecord | null {
    const row = this.db
      .prepare("SELECT * FROM content_channels WHERE channel_id = ? AND owner_id = ?")
      .get(channelId, ownerId) as Record<string, unknown> | undefined;
    return row ? toChannel(row) : null;
  }

  listChannels(ownerId: string): ContentChannelRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM content_channels WHERE owner_id = ? ORDER BY platform ASC")
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toChannel);
  }

  updateChannelStatus(
    channelId: string,
    ownerId: string,
    status: ContentChannelRecord["status"],
    updatedAt: string,
  ): ContentChannelRecord | null {
    this.db
      .prepare(
        "UPDATE content_channels SET status = ?, updated_at = ? WHERE channel_id = ? AND owner_id = ?",
      )
      .run(status, updatedAt, channelId, ownerId);
    return this.getChannel(channelId, ownerId);
  }

  findContentByIdeaHash(ownerId: string, ideaHash: string): ContentItemRecord | null {
    const row = this.db
      .prepare("SELECT * FROM content_items WHERE owner_id = ? AND idea_hash = ?")
      .get(ownerId, ideaHash) as Record<string, unknown> | undefined;
    return row ? toContent(row) : null;
  }

  createContent(content: ContentItemRecord): ContentItemRecord {
    this.db
      .prepare(
        `INSERT INTO content_items (
          content_id, owner_id, channel_id, product_id, brief_id, brief_version,
          title, body, content_class, status, idea_hash, scheduled_for, published_at,
          external_post_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        content.content_id,
        content.owner_id,
        content.channel_id,
        content.product_id,
        content.brief_id,
        content.brief_version,
        content.title,
        content.body,
        content.content_class,
        content.status,
        content.idea_hash,
        content.scheduled_for,
        content.published_at,
        content.external_post_id,
        content.created_at,
        content.updated_at,
      );
    return this.getContent(content.content_id, content.owner_id)!;
  }

  getContent(contentId: string, ownerId: string): ContentItemRecord | null {
    const row = this.db
      .prepare("SELECT * FROM content_items WHERE content_id = ? AND owner_id = ?")
      .get(contentId, ownerId) as Record<string, unknown> | undefined;
    return row ? toContent(row) : null;
  }

  listContent(ownerId: string, limit = 100): ContentItemRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM content_items WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toContent);
  }

  updateContentStatus(params: {
    contentId: string;
    ownerId: string;
    status: ContentItemRecord["status"];
    scheduledFor?: string | null;
    publishedAt?: string | null;
    externalPostId?: string | null;
    updatedAt: string;
  }): ContentItemRecord | null {
    const existing = this.getContent(params.contentId, params.ownerId);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE content_items SET status = ?, scheduled_for = ?, published_at = ?,
          external_post_id = ?, updated_at = ? WHERE content_id = ? AND owner_id = ?`,
      )
      .run(
        params.status,
        params.scheduledFor === undefined ? existing.scheduled_for : params.scheduledFor,
        params.publishedAt === undefined ? existing.published_at : params.publishedAt,
        params.externalPostId === undefined ? existing.external_post_id : params.externalPostId,
        params.updatedAt,
        params.contentId,
        params.ownerId,
      );
    return this.getContent(params.contentId, params.ownerId);
  }

  addAsset(asset: ContentAssetRecord): ContentAssetRecord {
    this.db
      .prepare(
        "INSERT INTO content_assets (asset_id, content_id, kind, path, mime_type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        asset.asset_id,
        asset.content_id,
        asset.kind,
        asset.path,
        asset.mime_type,
        asset.bytes,
        asset.created_at,
      );
    return asset;
  }

  listAssets(contentId: string): ContentAssetRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM content_assets WHERE content_id = ? ORDER BY created_at ASC")
      .all(contentId) as Record<string, unknown>[];
    return rows.map(toAsset);
  }

  recordAttempt(attempt: PublishAttemptRecord): PublishAttemptRecord {
    this.db
      .prepare(
        `INSERT INTO publish_attempts (
          attempt_id, content_id, channel_id, status, approval_id,
          external_post_id, error, attempted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        attempt.attempt_id,
        attempt.content_id,
        attempt.channel_id,
        attempt.status,
        attempt.approval_id,
        attempt.external_post_id,
        attempt.error,
        attempt.attempted_at,
      );
    return attempt;
  }

  listAttempts(contentId: string): PublishAttemptRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM publish_attempts WHERE content_id = ? ORDER BY attempted_at DESC, rowid DESC",
      )
      .all(contentId) as Record<string, unknown>[];
    return rows.map(toAttempt);
  }

  getQuota(params: {
    channelId: string;
    contentClass: string;
    quotaDate: string;
  }): PublishQuotaRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM publish_quotas WHERE channel_id = ? AND content_class = ? AND quota_date = ?",
      )
      .get(params.channelId, params.contentClass, params.quotaDate) as
      Record<string, unknown> | undefined;
    return row ? toQuota(row) : null;
  }

  incrementQuota(params: {
    ownerId: string;
    channelId: string;
    contentClass: string;
    quotaDate: string;
    dailyCap: number;
    updatedAt: string;
  }): PublishQuotaRecord {
    const existing = this.getQuota(params);
    if (existing) {
      this.db
        .prepare(
          "UPDATE publish_quotas SET used_today = used_today + 1, daily_cap = ?, updated_at = ? WHERE quota_id = ?",
        )
        .run(params.dailyCap, params.updatedAt, existing.quota_id);
    } else {
      this.db
        .prepare(
          `INSERT INTO publish_quotas (
            quota_id, owner_id, channel_id, content_class, daily_cap,
            used_today, quota_date, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(
          `quota_${params.channelId}_${params.contentClass}_${params.quotaDate}`,
          params.ownerId,
          params.channelId,
          params.contentClass,
          params.dailyCap,
          params.quotaDate,
          params.updatedAt,
        );
    }
    return this.getQuota(params)!;
  }
}
