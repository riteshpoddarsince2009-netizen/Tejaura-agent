import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { createControlPlaneApp } from '../server/create-control-plane-app.ts';

async function headersFor(environment: 'development' | 'production', urlPath: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-headers-'));
  const bundle = createControlPlaneApp({
    stateDir: dir,
    environment,
    masterKeyMaterial: 'synthetic-security-headers-key-32b',
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const response = await fetch(`http://127.0.0.1:${address.port}${urlPath}`);
  const headers = Object.fromEntries(response.headers.entries());
  await new Promise<void>((resolve) => server.close(() => resolve()));
  bundle.close();
  fs.rmSync(dir, { recursive: true, force: true });
  return headers;
}

describe('Security headers', () => {
  it('denies framing of deployment UI while keeping local preview embeddable', async () => {
    const production = await headersFor('production', '/');
    assert.equal(production['x-frame-options'], 'DENY');

    const development = await headersFor('development', '/');
    assert.equal(development['x-frame-options'], undefined);
  });

  it('protects API responses from framing and caching', async () => {
    const headers = await headersFor('production', '/api/health');
    assert.equal(headers['x-frame-options'], 'DENY');
    assert.equal(headers['content-security-policy'], "frame-ancestors 'none'");
    assert.match(headers['cache-control'], /no-store/);
    assert.equal(headers['x-content-type-options'], 'nosniff');
  });
});
