import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { BusinessService, SqliteBusinessStore } from '../business/index.ts';
import type { BusinessServiceContext } from '../business/index.ts';

const dirs: string[] = [];

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-business-'));
  dirs.push(dir);
  return path.join(dir, 'business.db');
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

const ownerCtx: BusinessServiceContext = {
  actor: {
    id: 'owner_1',
    type: 'owner',
    trusted_autonomy_level: 'L4',
    trusted_authenticated: true,
  },
  owner_id: 'owner_1',
  correlation_id: 'corr_business_test',
};

const agentCtx: BusinessServiceContext = {
  actor: {
    id: 'agent_1',
    type: 'agent',
    trusted_autonomy_level: 'L3',
    trusted_authenticated: true,
  },
  owner_id: 'owner_1',
  correlation_id: 'corr_business_agent',
};

function makeService() {
  const store = new SqliteBusinessStore({ dbPath: tempDbPath() });
  return { store, service: new BusinessService({ store }) };
}

describe('Business grounding — briefs, approval, privacy', () => {
  it('exposes a safe default brief without owner data', () => {
    const { service, store } = makeService();
    try {
      const defaults = service.getDefaultBrief();
      assert.match(defaults.positioning, /parent brand/i);
      assert.deepEqual(defaults.channels, ['x', 'youtube', 'instagram']);
      assert.equal(service.getLatestBrief('owner_1'), null);
    } finally {
      store.close();
    }
  });

  it('creates a draft, then only the owner can approve it', () => {
    const { service, store } = makeService();
    try {
      const drafted = service.createDraft(
        { content: { pricing: 'Owner-approved tiers only.' } },
        ownerCtx,
      );
      assert.equal(drafted.ok, true);
      if (!drafted.ok) return;
      assert.equal(drafted.brief.status, 'draft');
      assert.equal(drafted.brief.version, 1);

      const draftContext = service.briefContext('owner_1');
      assert.equal(draftContext.unapproved, true);
      assert.match(draftContext.text, /not approved/i);

      const denied = service.approveBrief(drafted.brief.brief_id, agentCtx);
      assert.equal(denied.ok, false);

      const approved = service.approveBrief(drafted.brief.brief_id, ownerCtx);
      assert.equal(approved.ok, true);
      if (!approved.ok) return;
      assert.equal(approved.brief.status, 'approved');
      assert.equal(approved.brief.approved_by, 'owner_1');

      const approvedContext = service.briefContext('owner_1');
      assert.equal(approvedContext.unapproved, false);
      assert.equal(approvedContext.status, 'approved');
      assert.match(approvedContext.text, /Approved business brief/);
    } finally {
      store.close();
    }
  });

  it('archives the previous approved version when a new one is approved', () => {
    const { service, store } = makeService();
    try {
      const first = service.createDraft({ content: { pricing: 'Tier one' } }, ownerCtx);
      assert.equal(first.ok, true);
      if (!first.ok) return;
      service.approveBrief(first.brief.brief_id, ownerCtx);

      const second = service.createDraft({ content: { pricing: 'Tier two' } }, ownerCtx);
      assert.equal(second.ok, true);
      if (!second.ok) return;
      assert.equal(second.brief.version, 2);
      service.approveBrief(second.brief.brief_id, ownerCtx);

      const briefs = service.listBriefs('owner_1');
      assert.equal(briefs.length, 2);
      assert.equal(briefs[0].status, 'approved');
      assert.equal(briefs[1].status, 'archived');
    } finally {
      store.close();
    }
  });

  it('scopes a product brief independently from the global brief', () => {
    const { service, store } = makeService();
    try {
      const product = service.createProduct(
        { name: 'Tejaura Studio', description: 'Content production offer.' },
        ownerCtx,
      );
      assert.equal(product.ok, true);
      if (!product.ok) return;

      const productBrief = service.createDraft(
        { product_id: product.product.product_id, content: { offer: 'Studio retainer' } },
        ownerCtx,
      );
      assert.equal(productBrief.ok, true);

      assert.equal(service.getLatestBrief('owner_1'), null);
      const scoped = service.getLatestBrief('owner_1', product.product.product_id);
      assert.equal(scoped?.offer, 'Studio retainer');
    } finally {
      store.close();
    }
  });

  it('blocks UPI, bank, card and personal data in briefs and products', () => {
    const { service, store } = makeService();
    try {
      const brief = service.createDraft(
        { content: { pricing: 'Send to ritesh@okaxis or account 123456789012' } },
        ownerCtx,
      );
      assert.equal(brief.ok, false);
      if (brief.ok) return;
      assert.equal(brief.code, 'SENSITIVE_DATA_BLOCKED');

      const product = service.createProduct(
        { name: 'Personal plan', description: 'Contact +91 9876543210' },
        ownerCtx,
      );
      assert.equal(product.ok, false);
      if (product.ok) return;
      assert.equal(product.code, 'SENSITIVE_DATA_BLOCKED');
    } finally {
      store.close();
    }
  });
});
