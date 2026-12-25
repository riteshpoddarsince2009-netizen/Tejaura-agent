export type OutboxStatus = 'queued' | 'sending' | 'failed';

export interface OutboxEntry {
  id: string;
  path: string;
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body: unknown;
  headers: Record<string, string>;
  idempotency_key: string;
  status: OutboxStatus;
  attempts: number;
  created_at: string;
  last_attempt_at?: string;
  last_error?: string;
}

export interface OutboxIntent {
  path: string;
  method: OutboxEntry['method'];
  body?: unknown;
  headers?: Record<string, string>;
  idempotency_key?: string;
}

export interface OutboxStorage {
  put(entry: OutboxEntry): Promise<void>;
  get(id: string): Promise<OutboxEntry | null>;
  list(): Promise<OutboxEntry[]>;
  delete(id: string): Promise<void>;
}

export class MemoryOutboxStorage implements OutboxStorage {
  private readonly entries = new Map<string, OutboxEntry>();

  async put(entry: OutboxEntry): Promise<void> {
    this.entries.set(entry.id, entry);
  }

  async get(id: string): Promise<OutboxEntry | null> {
    return this.entries.get(id) ?? null;
  }

  async list(): Promise<OutboxEntry[]> {
    return [...this.entries.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async delete(id: string): Promise<void> {
    this.entries.delete(id);
  }
}

const DB_NAME = 'tej-outbox';
const STORE = 'intents';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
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

export class IndexedDbOutboxStorage implements OutboxStorage {
  async put(entry: OutboxEntry): Promise<void> {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    await requestResult(tx.objectStore(STORE).put(entry));
  }

  async get(id: string): Promise<OutboxEntry | null> {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readonly');
    const result = await requestResult<OutboxEntry | undefined>(tx.objectStore(STORE).get(id));
    return result ?? null;
  }

  async list(): Promise<OutboxEntry[]> {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readonly');
    const result = await requestResult<OutboxEntry[]>(tx.objectStore(STORE).getAll());
    return result.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async delete(id: string): Promise<void> {
    const db = await openDb();
    const tx = db.transaction(STORE, 'readwrite');
    await requestResult(tx.objectStore(STORE).delete(id));
  }
}

export type OutboxFetcher = (
  path: string,
  init: RequestInit,
) => Promise<{ ok: boolean; status: number }>;

export interface FlushResult {
  sent: number;
  remaining: number;
  failed: number;
}

const APPROVAL_PATH = /\/approvals?(\/|$)|\/approve(\/|$)|\/decision(\/|$)/i;
const STALE_SENDING_MS = 60_000;

function newId(): string {
  return `outbox_${crypto.randomUUID()}`;
}

function newIdempotencyKey(): string {
  return `outbox_${crypto.randomUUID()}`;
}

export class OfflineOutbox {
  private readonly storage: OutboxStorage;
  private readonly fetcher: OutboxFetcher;
  private readonly clock: () => Date;

  constructor(options: {
    storage?: OutboxStorage;
    fetcher?: OutboxFetcher;
    clock?: () => Date;
  } = {}) {
    this.storage = options.storage ?? new IndexedDbOutboxStorage();
    this.fetcher =
      options.fetcher ??
      ((path, init) =>
        fetch(path, {
          ...init,
          credentials: 'include',
        }));
    this.clock = options.clock ?? (() => new Date());
  }

  async enqueue(intent: OutboxIntent): Promise<OutboxEntry> {
    if (APPROVAL_PATH.test(intent.path)) {
      throw new Error('APPROVAL_REQUIRES_CONNECTIVITY');
    }
    const entry: OutboxEntry = {
      id: newId(),
      path: intent.path,
      method: intent.method,
      body: intent.body ?? null,
      headers: { ...(intent.headers ?? {}) },
      idempotency_key: intent.idempotency_key ?? newIdempotencyKey(),
      status: 'queued',
      attempts: 0,
      created_at: this.clock().toISOString(),
    };
    await this.storage.put(entry);
    return entry;
  }

  async pending(): Promise<OutboxEntry[]> {
    await this.recoverStaleSending();
    return (await this.storage.list()).filter((entry) => entry.status !== 'sending');
  }

  private async recoverStaleSending(): Promise<void> {
    const now = this.clock().getTime();
    for (const entry of await this.storage.list()) {
      if (entry.status !== 'sending') continue;
      const started = entry.last_attempt_at
        ? new Date(entry.last_attempt_at).getTime()
        : Number.NaN;
      if (Number.isFinite(started) && now - started < STALE_SENDING_MS) continue;
      await this.storage.put({
        ...entry,
        status: 'queued',
        last_error: 'Recovered after an interrupted send.',
      });
    }
  }

  async flush(): Promise<FlushResult> {
    const entries = await this.pending();
    let sent = 0;
    let failed = 0;
    for (const entry of entries) {
      const sending: OutboxEntry = {
        ...entry,
        status: 'sending',
        attempts: entry.attempts + 1,
        last_attempt_at: this.clock().toISOString(),
      };
      await this.storage.put(sending);
      try {
        const response = await this.fetcher(entry.path, {
          method: entry.method,
          headers: {
            'Content-Type': 'application/json',
            'X-TEJAURA-CSRF': '1',
            'Idempotency-Key': entry.idempotency_key,
            ...entry.headers,
          },
          body: JSON.stringify(entry.body),
        });
        if (response.ok) {
          await this.storage.delete(entry.id);
          sent += 1;
        } else if (
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429
        ) {
          await this.storage.delete(entry.id);
          failed += 1;
        } else {
          await this.storage.put({
            ...sending,
            status: 'queued',
            last_error: `HTTP ${response.status}`,
          });
        }
      } catch (error) {
        await this.storage.put({
          ...sending,
          status: 'queued',
          last_error: error instanceof Error ? error.message : 'Network request failed.',
        });
      }
    }
    const remainingEntries = await this.storage.list();
    return { sent, remaining: remainingEntries.length, failed };
  }
}
