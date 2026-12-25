import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import express from 'express';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import { RevenueService, SqliteRevenueStore } from '../revenue/index.ts';
import { registerRevenueRoutes } from '../server/revenue-routes.ts';

const cleanups: Array<() => void | Promise<void>> = [];

function makeService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-revenue-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = () => new Date('2026-11-22T20:00:00.000Z');
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
  });
  const store = new SqliteRevenueStore({ dbPath: path.join(dir, 'revenue.db') });
  cleanups.push(() => store.close());
  return {
    service: new RevenueService({ store, auditLogger, clock }),
    store,
  };
}

const ctx = {
  actor: { id: 'owner_primary', type: 'owner' as const },
  owner_id: 'owner_primary',
  correlation_id: 'corr_revenue_test',
};

after(async () => {
  for (const fn of cleanups.reverse()) {
    await fn();
  }
});

describe('revenue event ledger', () => {
  it('exposes owner-authenticated reads and a signed Payoneer webhook', async () => {
    const { service } = makeService();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as express.Request & {
        tejauraSession: { owner_id: string; toPolicyActor: () => PolicyActor };
        tejauraCorrelationId: string;
      }).tejauraSession = {
        owner_id: ctx.owner_id,
        toPolicyActor: () => ({
          id: ctx.owner_id,
          type: 'owner',
          trusted_autonomy_level: 'L4',
          trusted_authenticated: true,
        }),
      };
      (req as express.Request & { tejauraCorrelationId: string }).tejauraCorrelationId =
        'corr_revenue_http';
      next();
    });
    registerRevenueRoutes({
      app,
      requireOwnerAuth: () => (_req, _res, next) => next(),
      revenue: service,
    });

    const previousSecret = process.env.TEJAURA_REVENUE_WEBHOOK_SECRET;
    const previousOwner = process.env.TEJAURA_REVENUE_OWNER_ID;
    process.env.TEJAURA_REVENUE_WEBHOOK_SECRET = 'test-revenue-secret';
    process.env.TEJAURA_REVENUE_OWNER_ID = ctx.owner_id;
    cleanups.push(() => {
      if (previousSecret === undefined) delete process.env.TEJAURA_REVENUE_WEBHOOK_SECRET;
      else process.env.TEJAURA_REVENUE_WEBHOOK_SECRET = previousSecret;
      if (previousOwner === undefined) delete process.env.TEJAURA_REVENUE_OWNER_ID;
      else process.env.TEJAURA_REVENUE_OWNER_ID = previousOwner;
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;

    const empty = await fetch(`${base}/api/revenue/events`);
    assert.equal(empty.status, 200);
    assert.equal(
      ((await empty.json()) as { data: { events: unknown[] } }).data.events.length,
      0,
    );

    const ownerRecord = await fetch(`${base}/api/revenue/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'manual',
        event_type: 'payment_received',
        amount_minor: 25_000,
        currency: 'USD',
        description: 'Owner logged payment',
      }),
    });
    assert.equal(ownerRecord.status, 201);

    const unauthenticated = await fetch(`${base}/api/webhooks/revenue/payoneer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: 'payoneer_hook_001' }),
    });
    assert.equal(unauthenticated.status, 401);

    const webhookBody = {
      event_id: 'payoneer_hook_001',
      event_type: 'payment_received',
      amount_minor: 125_000,
      currency: 'USD',
      description: 'Payoneer client payment',
    };
    const accepted = await fetch(`${base}/api/webhooks/revenue/payoneer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tejaura-revenue-secret': 'test-revenue-secret',
      },
      body: JSON.stringify(webhookBody),
    });
    assert.equal(accepted.status, 202);
    assert.equal(
      ((await accepted.json()) as { data: { duplicate: boolean } }).data.duplicate,
      false,
    );

    const duplicate = await fetch(`${base}/api/webhooks/revenue/payoneer`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-tejaura-revenue-secret': 'test-revenue-secret',
      },
      body: JSON.stringify(webhookBody),
    });
    assert.equal(duplicate.status, 202);
    assert.equal(
      ((await duplicate.json()) as { data: { duplicate: boolean } }).data.duplicate,
      true,
    );
  });

  it('records payment events and summarizes received revenue by currency', () => {
    const { service } = makeService();
    const first = service.record(ctx, {
      provider: 'payoneer',
      event_type: 'payment_received',
      amount_minor: 125_000,
      currency: 'USD',
      external_id: 'payoneer_pay_001',
      description: 'Client retainer',
      occurred_at: '2026-11-22T18:00:00.000Z',
    });
    assert.equal(first.ok, true);
    assert.equal(first.data?.event.provider, 'payoneer');
    assert.equal(first.data?.event.amount_minor, 125_000);

    const second = service.record(ctx, {
      provider: 'payoneer',
      event_type: 'payment_received',
      amount_minor: 75_000,
      currency: 'USD',
      external_id: 'payoneer_pay_002',
    });
    assert.equal(second.ok, true);

    const listed = service.listEvents(ctx);
    assert.equal(listed.ok, true);
    assert.equal(listed.data?.events.length, 2);
    assert.equal(listed.data?.summary.payment_count, 2);
    assert.equal(listed.data?.summary.total_received_minor, 200_000);
    assert.equal(listed.data?.summary.currency, 'USD');
  });

  it('is idempotent for the same provider and external event ID', () => {
    const { service } = makeService();
    const input = {
      provider: 'payoneer' as const,
      event_type: 'payment_received' as const,
      amount_minor: 50_000,
      currency: 'INR',
      external_id: 'payoneer_pay_same',
    };
    const first = service.record(ctx, input);
    const second = service.record(ctx, input);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(second.data?.duplicate, true);
    assert.equal(first.data?.event.event_id, second.data?.event.event_id);
    assert.equal(service.listEvents(ctx).data?.events.length, 1);
  });

  it('rejects invalid amounts, currencies, providers, and sensitive descriptions', () => {
    const { service } = makeService();
    const base = {
      provider: 'payoneer' as const,
      event_type: 'payment_received' as const,
      amount_minor: 10_000,
      currency: 'USD',
      external_id: 'payoneer_pay_bad',
    };
    assert.equal(service.record(ctx, { ...base, amount_minor: 0 }).code, 'INVALID_REVENUE_AMOUNT');
    assert.equal(service.record(ctx, { ...base, currency: 'US' }).code, 'INVALID_REVENUE_CURRENCY');
    assert.equal(
      service.record(ctx, { ...base, provider: 'unknown' as 'payoneer' }).code,
      'INVALID_REVENUE_PROVIDER',
    );
    assert.equal(
      service.record(ctx, { ...base, description: 'card 4111 1111 1111 1111' }).code,
      'SENSITIVE_PAYMENT_DATA_BLOCKED',
    );
  });

  it('returns the newest event first in the raw ledger', () => {
    const { service } = makeService();
    service.record(ctx, {
      provider: 'manual',
      event_type: 'fee',
      amount_minor: 1_000,
      currency: 'USD',
      external_id: 'manual_fee_001',
      occurred_at: '2026-11-22T19:00:00.000Z',
    });
    service.record(ctx, {
      provider: 'payoneer',
      event_type: 'payment_received',
      amount_minor: 25_000,
      currency: 'USD',
      external_id: 'payoneer_pay_003',
      occurred_at: '2026-11-22T17:00:00.000Z',
    });
    const events = service.listEvents(ctx).data?.events ?? [];
    assert.equal(events[0]?.event_type, 'fee');
    assert.equal(events[1]?.event_type, 'payment_received');
  });
});
