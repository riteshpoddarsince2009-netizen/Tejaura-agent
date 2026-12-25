import fs from 'node:fs/promises';
import path from 'node:path';

import type {
  ContentChannelRecord,
  ContentItemRecord,
  PlatformPublisher,
} from './publishing-types.ts';

type FetchLike = typeof fetch;

function parseSecret(secret: string): Record<string, string> {
  try {
    const parsed = JSON.parse(secret) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [key, String(value)]),
    );
  } catch {
    return { access_token: secret };
  }
}

async function assertOk(response: Response, platform: string): Promise<Record<string, unknown>> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${platform} API returned HTTP ${response.status}: ${text.slice(0, 300)}`);
  }
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { raw: text };
  }
}

export class XPublisher implements PlatformPublisher {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async publish(input: {
    channel: ContentChannelRecord;
    content: ContentItemRecord;
    secret: string;
    idempotency_key: string;
  }): Promise<{ external_post_id: string }> {
    const secret = parseSecret(input.secret);
    const token = secret.access_token ?? secret.bearer_token;
    if (!token) throw new Error('X credential is missing an access token.');
    const response = await this.fetchImpl('https://api.twitter.com/2/tweets', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': input.idempotency_key,
      },
      body: JSON.stringify({ text: input.content.body.slice(0, 280) }),
    });
    const payload = await assertOk(response, 'X');
    const data = payload.data as { id?: string } | undefined;
    if (!data?.id) throw new Error('X API response did not include a post id.');
    return { external_post_id: data.id };
  }
}

export class InstagramPublisher implements PlatformPublisher {
  constructor(private readonly fetchImpl: FetchLike = fetch) {}

  async publish(input: {
    channel: ContentChannelRecord;
    content: ContentItemRecord;
    secret: string;
    idempotency_key: string;
  }): Promise<{ external_post_id: string }> {
    const secret = parseSecret(input.secret);
    const token = secret.access_token;
    const userId = secret.ig_user_id;
    if (!token || !userId) {
      throw new Error('Instagram credential needs access_token and ig_user_id.');
    }
    const base = `https://graph.facebook.com/v21.0/${encodeURIComponent(userId)}`;
    const containerResponse = await this.fetchImpl(`${base}/media`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        image_url: secret.image_url,
        caption: input.content.body.slice(0, 2_200),
        access_token: token,
      }),
    });
    const container = await assertOk(containerResponse, 'Instagram');
    if (typeof container.id !== 'string') {
      throw new Error('Instagram did not return a media container id.');
    }
    const publishResponse = await this.fetchImpl(`${base}/media_publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ creation_id: container.id, access_token: token }),
    });
    const published = await assertOk(publishResponse, 'Instagram');
    if (typeof published.id !== 'string') {
      throw new Error('Instagram did not return a published media id.');
    }
    return { external_post_id: published.id };
  }
}

export class YouTubePublisher implements PlatformPublisher {
  constructor(
    private readonly fetchImpl: FetchLike = fetch,
    private readonly workspaceRoot: string,
  ) {}

  async publish(input: {
    channel: ContentChannelRecord;
    content: ContentItemRecord;
    secret: string;
    idempotency_key: string;
  }): Promise<{ external_post_id: string }> {
    const secret = parseSecret(input.secret);
    const token = secret.access_token;
    if (!token) throw new Error('YouTube credential is missing an access token.');
    if (!secret.video_path) throw new Error('YouTube publish requires a video asset path.');
    const relative = secret.video_path;
    if (path.isAbsolute(relative) || relative.includes('\0')) {
      throw new Error('YouTube video path must be workspace-relative.');
    }
    const resolved = path.resolve(this.workspaceRoot, relative);
    if (!resolved.startsWith(`${path.resolve(this.workspaceRoot)}${path.sep}`)) {
      throw new Error('YouTube video path escapes the workspace.');
    }
    const video = await fs.readFile(resolved);
    const metadata = JSON.stringify({
      snippet: {
        title: input.content.title.slice(0, 100),
        description: input.content.body.slice(0, 5_000),
      },
      status: { privacyStatus: 'private' },
    });
    const boundary = `tejaura_${input.idempotency_key.replace(/[^a-zA-Z0-9]/g, '')}`;
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
          `--${boundary}\r\nContent-Type: video/*\r\n\r\n`,
      ),
      video,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const response = await this.fetchImpl(
      'https://www.googleapis.com/upload/youtube/v3/videos?part=snippet,status',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': `multipart/related; boundary=${boundary}`,
        },
        body,
      },
    );
    const payload = await assertOk(response, 'YouTube');
    if (typeof payload.id !== 'string') {
      throw new Error('YouTube did not return a video id.');
    }
    return { external_post_id: payload.id };
  }
}
