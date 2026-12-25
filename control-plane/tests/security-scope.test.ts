import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import {
  MockSecurityScanner,
  SecurityScopeService,
  SqliteSecurityScopeStore,
  type SecurityScopeManifest,
} from '../security-testing/index.ts';

const OWNER = 'owner_security_scope';
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: 'owner' as const },
  owner_id: OWNER,
  correlation_id: 'corr_security_scope',
};

function manifest(overrides: Partial<SecurityScopeManifest> = {}): SecurityScopeManifest {
  return {
    owner_id: OWNER,
    targets: ['example.com'],
    ownership_proofs: [
      {
        target: 'example.com',
        type: 'dns_txt',
        value: 'tejaura-verify=abc123',
        verified: true,
      },
    ],
    authorization: {
      signed_by: OWNER,
      signature: 'owner-signed-authorization',
      signed_at: '2026-11-22T17:00:00.000Z',
      expires_at: '2026-11-22T20:00:00.000Z',
    },
    time_window: {
      starts_at: '2026-11-22T17:00:00.000Z',
      ends_at: '2026-11-22T20:00:00.000Z',
    },
    rate_limit: { requests_per_second: 2 },
    excluded_paths: ['/admin'],
    ...overrides,
  };
}

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-security-scope-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteSecurityScopeStore({ dbPath: path.join(dir, 'security.db') });
  cleanups.push(() => store.close());
  const scanner = new MockSecurityScanner([
    {
      target: 'example.com',
      path: '/login',
      capability: 'dast',
      severity: 'high',
      title: 'Reflected input',
      detail: 'The login page reflects an unencoded parameter.',
      reproduction: ['GET /login?q=%3Cscript%3E'],
    },
  ]);
  const service = new SecurityScopeService({
    store,
    scanner,
    auditLogger: new AuditLogger({
      storage: new InMemoryAuditStorage(),
      clock: () => new Date('2026-11-22T18:00:00.000Z'),
    }),
    clock: () => new Date('2026-11-22T18:00:00.000Z'),
  });
  return { service, store, scanner };
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe('Authorized security scope', () => {
  it('denies a scan without a scope manifest', async () => {
    const h = harness();
    const created = await h.service.createEngagement(
      ownerCtx,
      undefined as unknown as SecurityScopeManifest,
    );
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, 'SCOPE_MANIFEST_REQUIRED');
  });

  it('denies a target without an ownership proof', async () => {
    const h = harness();
    const created = await h.service.createEngagement(
      ownerCtx,
      manifest({ ownership_proofs: [] }),
    );
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, 'OWNERSHIP_PROOF_REQUIRED');
  });

  it('denies an unverified ownership proof', async () => {
    const h = harness();
    const created = await h.service.createEngagement(
      ownerCtx,
      manifest({
        ownership_proofs: [
          {
            target: 'example.com',
            type: 'dns_txt',
            value: 'tejaura-verify=abc123',
          },
        ],
      }),
    );
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, 'OWNERSHIP_PROOF_INVALID');
  });

  it('never contacts an out-of-scope host', async () => {
    const h = harness();
    const created = await h.service.createEngagement(ownerCtx, manifest());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const scan = await h.service.runScan(ownerCtx, created.data.engagement.engagement_id, {
      capability: 'dast',
      target: 'evil.example.net',
      path: '/login',
    });
    assert.equal(scan.ok, false);
    if (scan.ok) return;
    assert.equal(scan.code, 'OUT_OF_SCOPE_TARGET');
    assert.equal(h.scanner.calls.length, 0);
  });

  it('enforces the manifest rate limit', async () => {
    const h = harness();
    const created = await h.service.createEngagement(
      ownerCtx,
      manifest({ rate_limit: { requests_per_second: 1 } }),
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const first = await h.service.runScan(ownerCtx, created.data.engagement.engagement_id, {
      capability: 'dast',
      target: 'example.com',
      path: '/login',
    });
    assert.equal(first.ok, true);
    const second = await h.service.runScan(ownerCtx, created.data.engagement.engagement_id, {
      capability: 'dast',
      target: 'example.com',
      path: '/login',
    });
    assert.equal(second.ok, false);
    if (second.ok) return;
    assert.equal(second.code, 'RATE_LIMIT_EXCEEDED');
    assert.equal(h.scanner.calls.length, 1);
  });

  it('rejects a public target in lab mode', async () => {
    const h = harness();
    const created = await h.service.createEngagement(
      ownerCtx,
      manifest({
        lab_mode: true,
        lab_network: { isolated: true, public_egress: false },
      }),
    );
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, 'LAB_NETWORK_PUBLIC_TARGET');
  });

  it('stores findings and rejects excluded paths', async () => {
    const h = harness();
    const created = await h.service.createEngagement(ownerCtx, manifest());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const engagementId = created.data.engagement.engagement_id;
    const excluded = await h.service.runScan(ownerCtx, engagementId, {
      capability: 'dast',
      target: 'example.com',
      path: '/admin/users',
    });
    assert.equal(excluded.ok, false);
    if (excluded.ok) return;
    assert.equal(excluded.code, 'EXCLUDED_PATH');

    const scanned = await h.service.runScan(ownerCtx, engagementId, {
      capability: 'dast',
      target: 'example.com',
      path: '/login',
    });
    assert.equal(scanned.ok, true);
    if (!scanned.ok) return;
    assert.equal(scanned.data.findings.length, 1);
    assert.equal(scanned.data.findings[0].severity, 'high');
    assert.equal(h.service.listFindings(ownerCtx, engagementId).ok, true);
  });
});
