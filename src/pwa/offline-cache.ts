export type OfflineReadKey = 'conversations' | 'approvals' | 'brief' | 'daily_brief';

export interface CachedRead<T> {
  key: OfflineReadKey;
  data: T;
  cached_at: string;
  read_only: true;
}

export interface CacheStorageAdapter {
  get(key: string): string | null | Promise<string | null>;
  set(key: string, value: string): void | Promise<void>;
  remove(key: string): void | Promise<void>;
}

const DB_NAME = 'tej-read-cache';
const STORE = 'reads';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed.'));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed.'));
  });
}

export class IndexedDbCacheStorage implements CacheStorageAdapter {
  async get(key: string): Promise<string | null> {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readonly');
    const result = await requestResult<string | undefined>(tx.objectStore(STORE).get(key));
    return result ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    await requestResult(tx.objectStore(STORE).put(value, key));
  }

  async remove(key: string): Promise<void> {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    await requestResult(tx.objectStore(STORE).delete(key));
  }
}

export class MemoryCacheStorage implements CacheStorageAdapter {
  private readonly values = new Map<string, string>();

  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.values.set(key, value);
  }

  remove(key: string): void {
    this.values.delete(key);
  }
}

const PREFIX = 'tej.cache.';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export class OfflineReadCache {
  private readonly storage: CacheStorageAdapter;
  private readonly clock: () => Date;

  constructor(options: { storage?: CacheStorageAdapter; clock?: () => Date } = {}) {
    this.storage = options.storage ?? new IndexedDbCacheStorage();
    this.clock = options.clock ?? (() => new Date());
  }

  async save<T>(key: OfflineReadKey, data: T): Promise<CachedRead<T>> {
    const cached: CachedRead<T> = {
      key,
      data,
      cached_at: this.clock().toISOString(),
      read_only: true,
    };
    await this.storage.set(`${PREFIX}${key}`, JSON.stringify(cached));
    return cached;
  }

  async read<T>(key: OfflineReadKey): Promise<CachedRead<T> | null> {
    const raw = await this.storage.get(`${PREFIX}${key}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as CachedRead<T>;
      const age = this.clock().getTime() - new Date(parsed.cached_at).getTime();
      if (!Number.isFinite(age) || age > MAX_AGE_MS) {
        await this.storage.remove(`${PREFIX}${key}`);
        return null;
      }
      return { ...parsed, read_only: true };
    } catch {
      await this.storage.remove(`${PREFIX}${key}`);
      return null;
    }
  }

  async clear(key: OfflineReadKey): Promise<void> {
    await this.storage.remove(`${PREFIX}${key}`);
  }

  async clearAll(): Promise<void> {
    for (const key of ['conversations', 'approvals', 'brief', 'daily_brief'] as OfflineReadKey[]) {
      await this.clear(key);
    }
  }
}
