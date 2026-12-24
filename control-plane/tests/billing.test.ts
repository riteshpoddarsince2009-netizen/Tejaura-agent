import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import express from 'express';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import { evaluatePolicy } from '../../core/policy/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import { BillingService, SqliteBillingStore } from '../billing/index.ts';
import { registerBillingRoutes } from '../server/billing-routes.ts';

const SYSTEM_CONFIG = JSON.parse(
  fs.readFileSync(
    path.join(process.cwd(), 'core/configuration/system.json'),
    'utf8',
  ),
);

const OWNER: PolicyActor = {
  id: 'owner_primary',
  type: 'owner',
  trusted_autonomy_level: 'L4',
  trusted_authenticated: true,
};

const AGENT: PolicyActor = {
  id: 'agent_finance',
  type: 'agent',
  trusted_autonomy_level: 'L3',
  trusted_authenticated: true,
};

const cleanups: Array<() => void | Promise<void>> = [];

function makeService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-billing-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = () => new Date('2026-11-22T20:00:00.000Z');
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
  });
  const store = new SqliteBillingStore({ dbPath: path.join(dir, 'billing.db') });
  cleanups.push(() => store.close());
  return {
    service: new BillingService({ store, auditLogger, clock, systemConfig: SYSTEM_CONFIG }),
    store,
  };
}

after(async () => {
  for (const fn of cleanups.reverse()) {
    await fn();
  }
});

describe('L4 owner-exclusive billing and production deployment gates', () => {
  it('denies production deployment to agents and requires explicit owner confirmation for owners', () => {
    const base = {
      action: 'deploy:production',
      resource: { id: 'project:proj_live', type: 'system' },
      environment: 'production' as const,
      declared_scopes: ['deploy:production'],
      approval: null,
      system_config: SYSTEM_CONFIG,
      now: '2026-11-22T20:00:00Z',
    };

    const agent = evaluatePolicy({ ...base, actor: AGENT });
    assert.equal(agent.allowed, false);
    assert.equal(agent.reason_code, 'OWNER_EXCLUSIVE_ACTION_DENIED');

    const unconfirmedOwner = evaluatePolicy({
      ...base,
      actor: OWNER,
      owner_confirmed_l4: false,
    });
    assert.equal(unconfirmedOwner.allowed, false);
    assert.equal(unconfirmedOwner.reason_code, 'OWNER_CONFIRMATION_REQUIRED');

    const confirmedOwner = evaluatePolicy({
      ...base,
      actor: OWNER,
      owner_confirmed_l4: true,
    });
    assert.equal(confirmedOwner.allowed, true);
    assert.equal(confirmedOwner.reason_code, 'POLICY_ALLOW_OWNER_L4');
  });

  it('denies billing transactions to agents and records an owner-authorized intent', () => {
    const { service, store } = makeService();

    const denied = service.createIntent(
      {
        amount_minor: 499_900,
        currency: 'INR',
        vendor: 'Example Hosting',
        purpose: 'Annual staging server renewal',
      },
      { actor: AGENT, correlation_id: 'corr_billing_agent', owner_confirmed_l4: true },
    );
    assert.equal(denied.ok, false);
    assert.equal(denied.code, 'OWNER_EXCLUSIVE_ACTION_DENIED');

    const created = service.createIntent(
      {
        amount_minor: 499_900,
        currency: 'INR',
        vendor: 'Example Hosting',
        purpose: 'Annual staging server renewal',
        client_request_id: 'req_billing_0001',
        metadata: { invoice: 'inv-2026-11', recurring: true },
      },
      { actor: OWNER, correlation_id: 'corr_billing_owner', owner_confirmed_l4: true },
    );
    assert.equal(created.ok, true);
    assert.equal(created.data?.status, 'owner_authorized');
    assert.equal(created.data?.amount_minor, 499_900);
    assert.equal(store.list(OWNER.id).length, 1);

    const duplicate = service.createIntent(
      {
        amount_minor: 499_900,
        currency: 'INR',
        vendor: 'Example Hosting',
        purpose: 'Annual staging server renewal',
        client_request_id: 'req_billing_0001',
      },
      { actor: OWNER, correlation_id: 'corr_billing_duplicate', owner_confirmed_l4: true },
    );
    assert.equal(duplicate.ok, true);
    assert.equal(duplicate.data?.intent_id, created.data?.intent_id);
    assert.equal(store.list(OWNER.id).length, 1);
  });

  it('rejects unauthenticated owners and sensitive payment data', () => {
    const { service } = makeService();

    const unauthenticated = service.createIntent(
      {
        amount_minor: 100,
        currency: 'USD',
        vendor: 'Example Vendor',
        purpose: 'Test charge',
      },
      {
        actor: { ...OWNER, trusted_authenticated: false },
        correlation_id: 'corr_billing_unauth',
        owner_confirmed_l4: true,
      },
    );
    assert.equal(unauthenticated.ok, false);
    assert.equal(unauthenticated.code, 'UNAUTHENTICATED_OWNER');

    const sensitive = service.createIntent(
      {
        amount_minor: 100,
        currency: 'USD',
        vendor: 'Example Vendor',
        purpose: 'Charge card 4111 1111 1111 1111 for renewal',
      },
      { actor: OWNER, correlation_id: 'corr_billing_sensitive', owner_confirmed_l4: true },
    );
    assert.equal(sensitive.ok, false);
    assert.equal(sensitive.code, 'SENSITIVE_PAYMENT_DATA_BLOCKED');
  });

  it('cancels an owner-authorized intent and lists it with the new status', () => {
    const { service } = makeService();
    const created = service.createIntent(
      {
        amount_minor: 25_000,
        currency: 'USD',
        vendor: 'Example SaaS',
        purpose: 'Monthly tool subscription',
      },
      { actor: OWNER, correlation_id: 'corr_billing_create', owner_confirmed_l4: true },
    );
    assert.equal(created.ok, true);

    const cancelled = service.cancelIntent(created.data!.intent_id, {
      actor: OWNER,
      correlation_id: 'corr_billing_cancel',
      owner_confirmed_l4: true,
    });
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.data?.status, 'cancelled');

    const listed = service.listIntents({
      actor: OWNER,
      correlation_id: 'corr_billing_list',
      owner_confirmed_l4: true,
    });
    assert.equal(listed.data?.[0]?.status, 'cancelled');
  });

  it('requires the L4 confirmation flag at the HTTP boundary', async () => {
    const { service } = makeService();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as express.Request & {
        tejauraSession: { owner_id: string; toPolicyActor: () => PolicyActor };
        tejauraCorrelationId: string;
      }).tejauraSession = {
        owner_id: OWNER.id,
        toPolicyActor: () => OWNER,
      };
      (req as express.Request & { tejauraCorrelationId: string }).tejauraCorrelationId =
        'corr_billing_http';
      next();
    });
    registerBillingRoutes({
      app,
      requireOwnerAuth: () => (_req, _res, next) => next(),
      billingService: service,
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    cleanups.push(
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;

    const missing = await fetch(`${base}/api/billing/intents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount_minor: 1000,
        currency: 'INR',
        vendor: 'Example Vendor',
        purpose: 'Example renewal',
      }),
    });
    assert.equal(missing.status, 400);
    assert.equal(
      ((await missing.json()) as { code: string }).code,
      'L4_CONFIRMATION_REQUIRED',
    );

    const confirmed = await fetch(`${base}/api/billing/intents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        confirm_l4: true,
        amount_minor: 1000,
        currency: 'INR',
        vendor: 'Example Vendor',
        purpose: 'Example renewal',
      }),
    });
    assert.equal(confirmed.status, 201);
    const body = (await confirmed.json()) as {
      data: { intent: { intent_id: string; status: string } };
    };
    assert.equal(body.data.intent.status, 'owner_authorized');

    const cancel = await fetch(
      `${base}/api/billing/intents/${body.data.intent.intent_id}/cancel`,
      { method: 'POST' },
    );
    assert.equal(cancel.status, 200);
    assert.equal(
      ((await cancel.json()) as { data: { intent: { status: string } } }).data.intent.status,
      'cancelled',
    );
  });
});
