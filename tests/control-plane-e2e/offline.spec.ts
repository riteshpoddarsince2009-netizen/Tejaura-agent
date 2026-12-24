import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.startsWith('/api/')) {
      await route.fallback();
      return;
    }
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (pathname === '/api/approvals') {
      await json({
        ok: true,
        approvals: [
          {
            id: 'apr_offline_1',
            task_id: 'task_offline_1',
            action: 'content:publish',
            requested_by: 'agent_publisher',
            status: 'pending',
            reason: 'Offline cache probe',
            created_at: '2026-11-22T20:00:00.000Z',
          },
        ],
      });
      return;
    }
    if (pathname === '/api/tasks') {
      await json({ ok: true, tasks: [], duplicate: false });
      return;
    }
    await json({ ok: true, data: {} });
  });
});

test('offline cache serves approvals and the outbox replays a queued mutation from IndexedDB', async ({
  page,
}) => {
  await page.goto('/prototype.html');
  await page.evaluate(async () => {
    await Promise.all(
      ['tej-outbox', 'tej-read-cache'].map(
        (name) =>
          new Promise<void>((resolve) => {
            const request = indexedDB.deleteDatabase(name);
            request.onsuccess = () => resolve();
            request.onerror = () => resolve();
            request.onblocked = () => resolve();
          }),
      ),
    );
  });

  let failApprovals = false;
  let failTasks = false;
  await page.route('**/api/approvals', async (route) => {
    if (failApprovals) return route.abort('failed');
    return route.fallback();
  });
  await page.route('**/api/tasks', async (route) => {
    if (failTasks) return route.abort('failed');
    return route.fallback();
  });

  const online = await page.evaluate(async () => {
    const { controlPlaneApi } = await import('/src/api/client.ts' as string);
    return controlPlaneApi.listApprovals();
  });
  expect(online.approvals).toHaveLength(1);

  failApprovals = true;
  const cached = await page.evaluate(async () => {
    const { controlPlaneApi } = await import('/src/api/client.ts' as string);
    return controlPlaneApi.listApprovals() as Promise<
      { ok: true; approvals: Array<{ id: string }>; offline?: boolean; cached_at?: string }
    >;
  });
  expect(cached.offline).toBe(true);
  expect(cached.cached_at).toBeTruthy();
  expect(cached.approvals.map((entry) => entry.id)).toEqual(['apr_offline_1']);

  failTasks = true;
  const queued = await page.evaluate(async () => {
    const { controlPlaneApi } = await import('/src/api/client.ts' as string);
    try {
      await controlPlaneApi.createTask({
        title: 'Offline queued task',
        description: 'Queued while the network was down.',
        action: 'workspace:read',
        resource_id: 'offline_task_1',
        environment: 'sandbox',
        autonomy_level: 'L1',
        declared_scopes: ['fs:read:workspace'],
        priority: 1,
        idempotent_action: true,
        max_retries: 1,
        timeout_ms: 30_000,
        input: {},
      });
      return { code: null as string | null };
    } catch (error) {
      return { code: (error as { code?: string }).code ?? null };
    }
  });
  expect(queued.code).toBe('OFFLINE_QUEUED');

  const stored = await page.evaluate(async () => {
    const { IndexedDbOutboxStorage } = await import('/src/pwa/offline-outbox.ts' as string);
    const entries = await new IndexedDbOutboxStorage().list();
    return entries.map((entry: { path: string; status: string }) => ({ path: entry.path, status: entry.status }));
  });
  expect(stored).toEqual([{ path: '/api/tasks', status: 'queued' }]);

  failTasks = false;
  const flushed = await page.evaluate(async () => {
    const { flushOfflineOutbox } = await import('/src/pwa/offline-client.ts' as string);
    const result = await flushOfflineOutbox();
    const { IndexedDbOutboxStorage } = await import('/src/pwa/offline-outbox.ts' as string);
    return { result, remaining: await new IndexedDbOutboxStorage().list() };
  });
  expect(flushed.result).toEqual({ sent: 1, remaining: 0, failed: 0 });
  expect(flushed.remaining).toHaveLength(0);
});
