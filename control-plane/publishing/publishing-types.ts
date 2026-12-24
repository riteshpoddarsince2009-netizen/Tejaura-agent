export const PLATFORMS = ['x', 'youtube', 'instagram'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const CONTENT_STATUSES = [
  'draft',
  'approved',
  'scheduled',
  'published',
  'failed',
  'archived',
] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export interface ContentChannelRecord {
  channel_id: string;
  owner_id: string;
  platform: Platform;
  display_name: string;
  status: 'connected' | 'disconnected' | 'expired';
  secret_key: string | null;
  daily_cap: number;
  quiet_hours_start: number | null;
  quiet_hours_end: number | null;
  created_at: string;
  updated_at: string;
}

export interface ContentItemRecord {
  content_id: string;
  owner_id: string;
  channel_id: string | null;
  product_id: string | null;
  brief_id: string | null;
  brief_version: number | null;
  title: string;
  body: string;
  content_class: string;
  status: ContentStatus;
  idea_hash: string;
  scheduled_for: string | null;
  published_at: string | null;
  external_post_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContentAssetRecord {
  asset_id: string;
  content_id: string;
  kind: 'image' | 'video' | 'audio' | 'text';
  path: string | null;
  mime_type: string | null;
  bytes: number;
  created_at: string;
}

export interface PublishAttemptRecord {
  attempt_id: string;
  content_id: string;
  channel_id: string;
  status: 'approval_required' | 'published' | 'failed' | 'quota_exceeded';
  approval_id: string | null;
  external_post_id: string | null;
  error: string | null;
  attempted_at: string;
}

export interface PublishQuotaRecord {
  quota_id: string;
  owner_id: string;
  channel_id: string;
  content_class: string;
  daily_cap: number;
  used_today: number;
  quota_date: string;
  updated_at: string;
}

export interface PublishingStore {
  close(): void;
  createChannel(channel: ContentChannelRecord): ContentChannelRecord;
  getChannel(channelId: string, ownerId: string): ContentChannelRecord | null;
  listChannels(ownerId: string): ContentChannelRecord[];
  updateChannelStatus(
    channelId: string,
    ownerId: string,
    status: ContentChannelRecord['status'],
    updatedAt: string,
  ): ContentChannelRecord | null;
  findContentByIdeaHash(ownerId: string, ideaHash: string): ContentItemRecord | null;
  createContent(content: ContentItemRecord): ContentItemRecord;
  getContent(contentId: string, ownerId: string): ContentItemRecord | null;
  listContent(ownerId: string, limit?: number): ContentItemRecord[];
  updateContentStatus(params: {
    contentId: string;
    ownerId: string;
    status: ContentStatus;
    scheduledFor?: string | null;
    publishedAt?: string | null;
    externalPostId?: string | null;
    updatedAt: string;
  }): ContentItemRecord | null;
  addAsset(asset: ContentAssetRecord): ContentAssetRecord;
  listAssets(contentId: string): ContentAssetRecord[];
  recordAttempt(attempt: PublishAttemptRecord): PublishAttemptRecord;
  listAttempts(contentId: string): PublishAttemptRecord[];
  getQuota(params: {
    channelId: string;
    contentClass: string;
    quotaDate: string;
  }): PublishQuotaRecord | null;
  incrementQuota(params: {
    ownerId: string;
    channelId: string;
    contentClass: string;
    quotaDate: string;
    dailyCap: number;
    updatedAt: string;
  }): PublishQuotaRecord;
}

export interface PlatformPublisher {
  publish(input: {
    channel: ContentChannelRecord;
    content: ContentItemRecord;
    secret: string;
    idempotency_key: string;
  }): Promise<{ external_post_id: string }>;
}

export interface ContentPolicyGate {
  checkBannedClaims(
    ownerId: string,
    text: string,
    productId?: string | null,
  ):
    | { ok: true; brief_id: string | null; version: number }
    | {
        ok: false;
        code: 'MISSING_APPROVED_BRIEF' | 'BANNED_CLAIM';
        error: string;
        violations: string[];
        brief_id: string | null;
        version: number;
      };
}
