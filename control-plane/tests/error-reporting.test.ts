import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

import { describeError, redactErrorText } from '../../src/api/error-details.ts';
import { describeGenerationError } from '../../src/components/intelligence/generation-error.ts';
import { ErrorNotice } from '../../src/components/ErrorNotice.tsx';
import { createControlPlaneApp } from '../server/create-control-plane-app.ts';

const cleanups: Array<() => void> = [];
after(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

describe('error reporting', () => {
  it('describes API errors with a code, component, time, reference, and recovery', () => {
    const details = describeError({
      code: 'INTERNAL_CONTROL_PLANE_ERROR',
      message: 'Internal control plane error.',
      component: 'control-plane-api',
      timestamp: '2026-12-25T09:00:00.000Z',
      diagnosticId: 'corr_http_abc123',
      status: 500,
      retryable: false,
    });
    assert.equal(details.title, 'INTERNAL_CONTROL_PLANE_ERROR');
    assert.equal(details.component, 'control-plane-api');
    assert.equal(details.diagnosticId, 'corr_http_abc123');
    assert.equal(details.status, 500);
    assert.equal(details.timestamp, '2026-12-25T09:00:00.000Z');
    assert.match(details.recovery, /Retry once/);
  });

  it('redacts credentials from error text before display', () => {
    const text = redactErrorText(
      'failed with Bearer abc.def.ghi and token ghp_abcdefghijklmnopqrstuvwx and api_key=supersecret',
    );
    assert.doesNotMatch(text, /abc\.def\.ghi/);
    assert.doesNotMatch(text, /ghp_abcdefghijklmnopqrstuvwx/);
    assert.doesNotMatch(text, /supersecret/);
    assert.match(text, /\[redacted/);
  });

  it('redacts emails, URL credentials, JWTs, and private keys from error text', () => {
    const text = redactErrorText(
      'owner@example.com failed at https://user:pass@example.com/x with ' +
        'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop ' +
        'and -----BEGIN RSA PRIVATE KEY-----\nsecret\n-----END RSA PRIVATE KEY-----',
    );
    assert.doesNotMatch(text, /owner@example\.com/);
    assert.doesNotMatch(text, /user:pass/);
    assert.doesNotMatch(text, /eyJhbGciOiJIUzI1NiJ9/);
    assert.doesNotMatch(text, /secret/);
    assert.match(text, /\[redacted/);
  });

  it('turns a bare "Code" generation failure into an actionable message', () => {
    for (const code of ['Code', 'ERROR', '', null]) {
      const details = describeGenerationError(code, null);
      assert.equal(details.code, 'GENERATION_FAILED');
      assert.equal(details.title, 'Generation failed');
      assert.match(details.message, /without a readable explanation|did not complete/);
      assert.match(details.recovery, /Retry|check the model health/);
    }
  });

  it('maps known generation codes to recovery guidance', () => {
    const noModel = describeGenerationError('NO_MODELS_REGISTERED', null);
    assert.match(noModel.message, /registry is empty/);
    assert.match(noModel.recovery, /Models and runtimes/);
    const timeout = describeGenerationError('MODEL_TIMEOUT', 'request timed out');
    assert.equal(timeout.title, 'The model timed out');
    assert.match(timeout.message, /request timed out/);
  });

  it('renders the safe diagnostic reference without a secret', () => {
    const html = renderToString(
      createElement(ErrorNotice, {
        error: {
          code: 'REQUEST_FAILED',
          message: 'Request failed with Bearer abc.def.ghi',
          component: 'control-plane-api',
          timestamp: '2026-12-25T09:00:00.000Z',
          diagnosticId: 'corr_http_abc123',
          status: 500,
        },
        fallback: 'Fallback',
      }),
    );
    assert.match(html, /REQUEST_FAILED/);
    assert.match(html, /corr_http_abc123/);
    assert.match(html, /control-plane-api/);
    assert.match(html, /Next:/);
    assert.doesNotMatch(html, /abc\.def\.ghi/);
  });

  it('returns a diagnostic envelope for unmatched and malformed API requests', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-errors-'));
    const bundle = createControlPlaneApp({
      stateDir,
      dbPath: path.join(stateDir, 'errors.sqlite'),
      environment: 'development',
    });
    const server = bundle.app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    cleanups.push(() => {
      server.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    });
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;

    const missing = await fetch(`${base}/api/v1/not-a-real-route`);
    assert.equal(missing.status, 404);
    const missingBody = (await missing.json()) as Record<string, unknown>;
    assert.equal(missingBody.code, 'API_ROUTE_NOT_FOUND');
    assert.equal(missingBody.component, 'control-plane-api');
    assert.match(String(missingBody.timestamp), /^\d{4}-\d{2}-\d{2}T/);
    assert.match(String(missingBody.diagnostic_id), /^corr_http_/);
    assert.match(String(missingBody.recovery), /endpoint path/);
    assert.equal(
      missing.headers.get('X-TEJAURA-DIAGNOSTIC'),
      missingBody.diagnostic_id,
    );

    const malformed = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"identifier":',
    });
    assert.equal(malformed.status, 400);
    const malformedBody = (await malformed.json()) as Record<string, unknown>;
    assert.equal(malformedBody.code, 'INVALID_JSON');
    assert.match(String(malformedBody.diagnostic_id), /^corr_http_/);
    assert.match(String(malformedBody.recovery), /valid JSON/);

    const oversized = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier: 'x', password: 'x'.repeat(70 * 1024) }),
    });
    assert.equal(oversized.status, 413);
    const oversizedBody = (await oversized.json()) as Record<string, unknown>;
    assert.equal(oversizedBody.code, 'PAYLOAD_TOO_LARGE');
    assert.match(String(oversizedBody.diagnostic_id), /^corr_http_/);
    assert.match(String(oversizedBody.recovery), /Reduce the request body/);
  });
});
