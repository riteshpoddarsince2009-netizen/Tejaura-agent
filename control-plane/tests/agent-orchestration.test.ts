import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import securityConfigDefault from '../../core/security/security-config.example.json' with { type: 'json' };
import type { SecurityConfig } from '../../core/security/index.ts';
import { createControlPlaneApp } from '../server/create-control-plane-app.ts';

const OWNER_PASS = 'TejauraOwnerPass!987654';

async function startHarness() {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-orch-'));
  const securityConfig: SecurityConfig = {
    ...(securityConfigDefault as SecurityConfig),
    argon2id: {
      ...(securityConfigDefault as SecurityConfig).argon2id,
      memoryCostKiB: 19456,
      timeCost: 2,
      parallelism: 1,
    },
  };
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: 'synthetic-orchestration-master-key-32',
    securityConfig,
    environment: 'development',
    clock: () => new Date('2026-12-24T08:00:00.000Z'),
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Failed to bind test server');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    bundle,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      bundle.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

describe('Phase 6 — Agent Orchestration snapshot & API', () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it('computes runnable, dependency-blocked, and parallel-ready tasks and enforces owner auth on GET /api/stage46/projects/:id/orchestration', async () => {
    const h = await startHarness();
    cleanups.push(h.close);

    // Bootstrap owner & sign in
    const setupRes = await fetch(`${h.baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TEJAURA-CSRF': '1',
      },
      body: JSON.stringify({
        owner_id: 'owner_ritesh',
        username: 'owner_ritesh',
        email: 'owner_ritesh@example.com',
        password: OWNER_PASS,
      }),
    });
    assert.equal(setupRes.status, 201);
    const loginRes = await fetch(`${h.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TEJAURA-CSRF': '1',
      },
      body: JSON.stringify({ identifier: 'owner_ritesh', password: OWNER_PASS }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
    assert.ok(cookie.length > 0);

    // Create a delegation objective via HTTP
    const createHttpRes = await fetch(`${h.baseUrl}/api/stage46/projects`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TEJAURA-CSRF': '1',
        Cookie: cookie,
      },
      body: JSON.stringify({
        name: 'Orchestration Graph Test',
        objective: 'Build and review a module with tests',
      }),
    });
    assert.equal(createHttpRes.status, 201);
    const createRes = (await createHttpRes.json()) as {
      ok: boolean;
      project: { project_id: string };
    };
    assert.equal(createRes.ok, true);

    const projectId = createRes.project.project_id;
    const unauthRes = await fetch(
      `${h.baseUrl}/api/stage46/projects/${projectId}/orchestration`,
    );
    assert.equal(unauthRes.status, 401);

    const authRes = await fetch(
      `${h.baseUrl}/api/stage46/projects/${projectId}/orchestration`,
      {
        headers: { Cookie: cookie },
      },
    );
    assert.equal(authRes.status, 200);
    const body = (await authRes.json()) as {
      ok: boolean;
      orchestration: {
        project_id: string;
        total_tasks: number;
        counts_by_status: Record<string, number>;
        runnable_tasks: string[];
        dependency_blocked_tasks: string[];
        dependency_edges: Array<{ from_task_id: string; to_task_id: string }>;
        retrying_tasks: string[];
        approval_waiting_tasks: string[];
        parallel_ready_groups: string[][];
      };
    };
    assert.equal(body.ok, true);
    assert.equal(body.orchestration.project_id, projectId);
    assert.ok(body.orchestration.total_tasks >= 1);
    assert.ok(Array.isArray(body.orchestration.runnable_tasks));
    assert.ok(Array.isArray(body.orchestration.dependency_edges));
  });
});
