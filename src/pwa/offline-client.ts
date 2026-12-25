import {
  OfflineOutbox,
  type FlushResult,
  type OutboxEntry,
  type OutboxIntent,
} from './offline-outbox.ts';
import { OfflineReadCache, type OfflineReadKey } from './offline-cache.ts';

let outbox: OfflineOutbox | null = null;
let cache: OfflineReadCache | null = null;

function getOutbox(): OfflineOutbox {
  outbox ??= new OfflineOutbox();
  return outbox;
}

function getCache(): OfflineReadCache {
  cache ??= new OfflineReadCache();
  return cache;
}

export function cacheKeyForPath(path: string): OfflineReadKey | null {
  const pathname = path.split('?')[0];
  switch (pathname) {
    case '/api/approvals':
      return 'approvals';
    case '/api/business/brief':
      return 'brief';
    case '/api/operations/brief/latest':
      return 'daily_brief';
    case '/api/v1/conversations':
      return 'conversations';
    default:
      return null;
  }
}

export async function saveReadSnapshot(path: string, data: unknown): Promise<void> {
  const key = cacheKeyForPath(path);
  if (!key) return;
  await getCache().save(key, data);
}

export async function readCachedSnapshot<T>(path: string): Promise<T | null> {
  const key = cacheKeyForPath(path);
  if (!key) return null;
  const cached = await getCache().read<T>(key);
  if (!cached) return null;
  if (typeof cached.data === 'object' && cached.data !== null && !Array.isArray(cached.data)) {
    return {
      ...(cached.data as Record<string, unknown>),
      offline: true,
      cached_at: cached.cached_at,
    } as T;
  }
  return cached.data;
}

export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|networkerror|load failed|network request failed|offline/i.test(message);
}

export async function queueOfflineMutation(input: OutboxIntent): Promise<OutboxEntry> {
  return getOutbox().enqueue(input);
}

export async function pendingOutboxCount(): Promise<number> {
  try {
    return (await getOutbox().pending()).length;
  } catch {
    return 0;
  }
}

export async function flushOfflineOutbox(): Promise<FlushResult | null> {
  try {
    return await getOutbox().flush();
  } catch {
    return null;
  }
}

export function startOfflineReplay(): void {
  if (typeof window === 'undefined') return;
  const marker = window as Window & { __tejauraOfflineReplay?: boolean };
  if (marker.__tejauraOfflineReplay) return;
  marker.__tejauraOfflineReplay = true;
  window.addEventListener('online', () => {
    void flushOfflineOutbox();
  });
}
