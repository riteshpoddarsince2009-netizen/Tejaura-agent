import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MemoryCacheStorage, OfflineReadCache } from '../../src/pwa/offline-cache.ts';
import {
  MemoryOutboxStorage,
  OfflineOutbox,
  type OutboxFetcher,
} from '../../src/pwa/offline-outbox.ts';

describe('Phase 17 offline outbox', () => {
  it('rejects approvals because they need connectivity', async () => {
    const outbox = new OfflineOutbox({ storage: new MemoryOutboxStorage() });
    await assert.rejects(
      () => outbox.enqueue({ path: '/api/approvals/apr_1/approve', method: 'POST', body: {} }),
      /APPROVAL_REQUIRES_CONNECTIVITY/,
    );
  });

  it('queues with an idempotency key and replays it on reconnect', async () => {
    const storage = new MemoryOutboxStorage();
    const calls: Array<{ path: string; init: RequestInit }> = [];
    const fetcher: OutboxFetcher = async (path, init) => {
      calls.push({ path, init });
      return { ok: true, status: 200 };
    };
    const outbox = new OfflineOutbox({
      storage,
      fetcher,
      clock: () => new Date('2026-11-22T20:00:00.000Z'),
    });
    const entry = await outbox.enqueue({
      path: '/api/tasks',
      method: 'POST',
      body: { title: 'Draft the study plan' },
    });
    assert.equal(entry.status, 'queued');
    assert.match(entry.idempotency_key, /^outbox_/);
    assert.equal((await outbox.pending()).length, 1);

    const result = await outbox.flush();
    assert.deepEqual(result, { sent: 1, remaining: 0, failed: 0 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/api/tasks');
    assert.equal(
      (calls[0].init.headers as Record<string, string>)['Idempotency-Key'],
      entry.idempotency_key,
    );
    assert.equal((await outbox.pending()).length, 0);
  });

  it('keeps the intent when the network is down', async () => {
    const storage = new MemoryOutboxStorage();
    const outbox = new OfflineOutbox({
      storage,
      fetcher: async () => {
        throw new Error('offline');
      },
    });
    await outbox.enqueue({ path: '/api/tasks', method: 'POST', body: {} });
    const result = await outbox.flush();
    assert.equal(result.sent, 0);
    assert.equal(result.remaining, 1);
    const pending = await outbox.pending();
    assert.equal(pending[0].attempts, 1);
    assert.equal(pending[0].last_error, 'offline');
  });

  it('drops a terminal 4xx and reports it as failed, not sent', async () => {
    const storage = new MemoryOutboxStorage();
    const outbox = new OfflineOutbox({
      storage,
      fetcher: async () => ({ ok: false, status: 422 }),
    });
    await outbox.enqueue({ path: '/api/tasks', method: 'POST', body: {} });
    const result = await outbox.flush();
    assert.deepEqual(result, { sent: 0, remaining: 0, failed: 1 });
  });

  it('recovers an entry left in sending after a crash', async () => {
    const storage = new MemoryOutboxStorage();
    await storage.put({
      id: 'outbox_stale',
      path: '/api/tasks',
      method: 'POST',
      body: {},
      headers: {},
      idempotency_key: 'idem_stale',
      status: 'sending',
      attempts: 1,
      created_at: '2026-11-22T19:00:00.000Z',
      last_attempt_at: '2026-11-22T19:00:00.000Z',
    });
    const outbox = new OfflineOutbox({
      storage,
      fetcher: async () => ({ ok: true, status: 200 }),
      clock: () => new Date('2026-11-22T20:00:00.000Z'),
    });
    const result = await outbox.flush();
    assert.deepEqual(result, { sent: 1, remaining: 0, failed: 0 });
  });
});

describe('Phase 17 offline read cache', () => {
  it('stores read-only snapshots with a timestamp', async () => {
    const cache = new OfflineReadCache({
      storage: new MemoryCacheStorage(),
      clock: () => new Date('2026-11-22T20:00:00.000Z'),
    });
    const saved = await cache.save('daily_brief', { title: 'Today' });
    assert.equal(saved.read_only, true);
    assert.equal(saved.cached_at, '2026-11-22T20:00:00.000Z');
    const read = await cache.read<{ title: string }>('daily_brief');
    assert.equal(read?.data.title, 'Today');
    assert.equal(read?.read_only, true);
  });

  it('drops a stale snapshot', async () => {
    let now = new Date('2026-11-22T20:00:00.000Z');
    const cache = new OfflineReadCache({
      storage: new MemoryCacheStorage(),
      clock: () => now,
    });
    await cache.save('brief', { title: 'Old' });
    now = new Date('2026-12-22T20:00:00.000Z');
    assert.equal(await cache.read('brief'), null);
  });
});
