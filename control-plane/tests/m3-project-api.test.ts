import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import securityConfigDefault from '../../core/security/security-config.example.json' with { type: 'json' };
import type { SecurityConfig } from '../../core/security/index.ts';
import { createControlPlaneApp } from '../server/create-control-plane-app.ts';

const SYNTHETIC_MASTER_KEY = 'synthetic-m3-master-key-do-not-reuse-32b';
const SYNTHETIC_WORKER_TOKEN = 'synthetic-m3-worker-token-never-expose';
const OWNER_PASS = 'TejauraM3Pass!2026';

function extractCookies(headers: string[]): string[] {
  return headers.map((header) => header.split(';')[0] ?? '').filter(Boolean);
}

async function reqJson(
  url: string,
  init: RequestInit & { cookie?: string } = {},
): Promise<{
  status: number;
  setCookie: string[];
  data: Record<string, unknown>;
}> {
  const headers: Record<string, string> = {};
  if (init.method && init.method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    headers['X-TEJAURA-CSRF'] = '1';
  }
  if (init.cookie) headers.Cookie = init.cookie;
  const res = await fetch(url, { ...init, headers });
  const setCookie =
    typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, setCookie, data };
}

describe('M3 — canonical project read model API', () => {
  const cleanups: Array<() => Promise<void>> = [];

  after(async () => {
    for (const cleanup of cleanups) await cleanup();
    delete process.env.TEJAURA_AIRLLM_WORKER_TOKEN;
  });

  it('projects one canonical identity from managed projects with evidence and decisions', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-m3-api-'));
    process.env.TEJAURA_AIRLLM_WORKER_TOKEN = SYNTHETIC_WORKER_TOKEN;
    const fastSecurityConfig: SecurityConfig = {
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
      masterKeyMaterial: SYNTHETIC_MASTER_KEY,
      securityConfig: fastSecurityConfig,
      environment: 'development',
    });
    const server = http.createServer(bundle.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind test server.');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      bundle.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    });

    const setup = await reqJson(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      body: JSON.stringify({
        owner_id: 'owner_primary',
        username: 'm3_owner',
        email: 'm3@tejaura.local',
        password: OWNER_PASS,
      }),
    });
    assert.equal(setup.status, 201);
    const login = await reqJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ identifier: 'm3_owner', password: OWNER_PASS }),
    });
    assert.equal(login.status, 200);
    const cookie = extractCookies(login.setCookie)[0]!;
    assert.ok(cookie.length > 0);

    const unauthenticated = await reqJson(`${baseUrl}/api/v1/read/projects`);
    assert.equal(unauthenticated.status, 401);

    const managed = await reqJson(`${baseUrl}/api/projects`, {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        name: 'Owner Operations',
        slug: 'owner-operations',
        project_type: 'automation',
        environment: 'local',
      }),
    });
    assert.equal(managed.status, 201);
    const managedId = (managed.data.project as { project_id: string }).project_id;
    const canonical = managed.data.canonical_project as {
      project_id: string;
      managed_project_id: string;
      version: number;
    };
    assert.match(canonical.project_id, /^proj_/);
    assert.equal(canonical.managed_project_id, managedId);

    const list = await reqJson(`${baseUrl}/api/v1/read/projects`, { cookie });
    assert.equal(list.status, 200);
    const listed = list.data.data as {
      projects: Array<{ project_id: string; managed_project_id: string }>;
    };
    assert.ok(
      listed.projects.some(
        (item) =>
          item.project_id === canonical.project_id &&
          item.managed_project_id === managedId,
      ),
    );

    const detailByCanonical = await reqJson(
      `${baseUrl}/api/v1/read/projects/${encodeURIComponent(canonical.project_id)}`,
      { cookie },
    );
    assert.equal(detailByCanonical.status, 200);
    const detailData = detailByCanonical.data.data as {
      project: { project_id: string };
      linked_delegation_project_id: string | null;
      evidence: unknown[];
      decisions: unknown[];
      activity: unknown[];
    };
    assert.equal(detailData.project.project_id, canonical.project_id);
    assert.equal(detailData.linked_delegation_project_id, null);
    assert.ok(detailData.activity.length >= 1);

    const detailByManaged = await reqJson(
      `${baseUrl}/api/v1/read/projects/${encodeURIComponent(managedId)}`,
      { cookie },
    );
    assert.equal(detailByManaged.status, 200);
    assert.equal(
      (detailByManaged.data.data as { project: { project_id: string } }).project
        .project_id,
      canonical.project_id,
    );

    const evidence = await reqJson(
      `${baseUrl}/api/projects/${encodeURIComponent(managedId)}/evidence`,
      {
        method: 'POST',
        cookie,
        body: JSON.stringify({
          label: 'Owner approval',
          detail: 'Owner approved the operation.',
          state: 'verified',
          source_kind: 'approval',
          source_id: 'approval_1',
        }),
      },
    );
    assert.equal(evidence.status, 201);

    const decision = await reqJson(
      `${baseUrl}/api/projects/${encodeURIComponent(managedId)}/decisions`,
      {
        method: 'POST',
        cookie,
        body: JSON.stringify({
          title: 'Execution boundary',
          decision: 'Keep agents at L3.',
          rationale: 'Owner retains L4 authority.',
        }),
      },
    );
    assert.equal(decision.status, 201);

    const finalDetail = await reqJson(
      `${baseUrl}/api/v1/read/projects/${encodeURIComponent(managedId)}`,
      { cookie },
    );
    const finalData = finalDetail.data.data as {
      evidence: Array<{ label: string; state: string }>;
      decisions: Array<{ title: string }>;
      activity: Array<{ title: string }>;
    };
    assert.ok(finalData.evidence.some((item) => item.label === 'Owner approval'));
    assert.ok(finalData.decisions.some((item) => item.title === 'Execution boundary'));
    assert.ok(finalData.activity.some((item) => item.title === 'Evidence recorded'));
  });

  it('P0.2 — compiles, starts and executes a mission against one canonical project', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-p02-api-'));
    process.env.TEJAURA_AIRLLM_WORKER_TOKEN = SYNTHETIC_WORKER_TOKEN;
    const fastSecurityConfig: SecurityConfig = {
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
      masterKeyMaterial: SYNTHETIC_MASTER_KEY,
      securityConfig: fastSecurityConfig,
      environment: 'development',
      missionRuntimeIntervalMs: 50,
      maxConcurrentDelegationTasks: 8,
    });
    const server = http.createServer(bundle.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind test server.');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      bundle.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    });

    const setup = await reqJson(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      body: JSON.stringify({
        owner_id: 'owner_p02_api',
        username: 'p02_owner',
        email: 'p02@tejaura.local',
        password: OWNER_PASS,
      }),
    });
    assert.equal(setup.status, 201);
    const login = await reqJson(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ identifier: 'p02_owner', password: OWNER_PASS }),
    });
    assert.equal(login.status, 200);
    const cookie = extractCookies(login.setCookie)[0]!;

    const managed = await reqJson(`${baseUrl}/api/projects`, {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        name: 'P0.2 Integration Project',
        slug: 'p02-integration-project',
        project_type: 'automation',
        environment: 'local',
      }),
    });
    assert.equal(managed.status, 201);
    const managedId = (managed.data.project as { project_id: string }).project_id;
    const canonical = managed.data.canonical_project as {
      project_id: string;
      version: number;
      status: string;
    };
    assert.equal(canonical.status, 'draft');

    const activated = await reqJson(
      `${baseUrl}/api/projects/${encodeURIComponent(managedId)}`,
      {
        method: 'PATCH',
        cookie,
        body: JSON.stringify({ canonical_status: 'active' }),
      },
    );
    assert.equal(activated.status, 200, JSON.stringify(activated.data));
    const activeProject = activated.data.canonical_project as {
      project_id: string;
      status: string;
      version: number;
    };
    assert.equal(activeProject.project_id, canonical.project_id);
    assert.equal(activeProject.status, 'active');

    const managedList = await reqJson(`${baseUrl}/api/projects`, { cookie });
    assert.equal(managedList.status, 200);
    const listedManaged = (
      managedList.data.projects as Array<{
        project_id: string;
        canonical_project_id: string | null;
        canonical_status: string | null;
      }>
    ).find((item) => item.project_id === managedId);
    assert.equal(listedManaged?.canonical_project_id, canonical.project_id);
    assert.equal(listedManaged?.canonical_status, 'active');

    const compiled = await reqJson(`${baseUrl}/api/missions/compile`, {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        instruction:
          'Research the local AI market and produce an evidence brief with market metrics',
        project_id: canonical.project_id,
        idempotency_key: 'p02-api-mission',
      }),
    });
    assert.equal(compiled.status, 201, JSON.stringify(compiled.data));
    const mission = compiled.data.mission as {
      mission_id: string;
      project_id: string;
      plan: { project_id: string };
      version: number;
    };
    assert.equal(mission.project_id, canonical.project_id);
    assert.equal(mission.plan.project_id, canonical.project_id);

    const started = await reqJson(
      `${baseUrl}/api/missions/${encodeURIComponent(mission.mission_id)}/start`,
      {
        method: 'POST',
        cookie,
        body: JSON.stringify({ expected_version: mission.version }),
      },
    );
    assert.equal(started.status, 202, JSON.stringify(started.data));
    const delegationProjectId = started.data.delegation_project_id as string;
    assert.match(delegationProjectId, /^dproj_/);

    let finalStatus = '';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await bundle.missionRuntime.tick();
      const current = await reqJson(
        `${baseUrl}/api/missions/${encodeURIComponent(mission.mission_id)}`,
        { cookie },
      );
      const detail = current.data.mission as { status: string } | undefined;
      finalStatus = detail?.status ?? '';
      if (['completed', 'failed', 'cancelled'].includes(finalStatus)) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(finalStatus, 'completed');

    const projectDetail = await reqJson(
      `${baseUrl}/api/v1/read/projects/${encodeURIComponent(canonical.project_id)}`,
      { cookie },
    );
    assert.equal(projectDetail.status, 200);
    const data = projectDetail.data.data as {
      missions: Array<{ mission_id: string; project_id: string; delegation_project_id: string }>;
      tasks: Array<{ project_id: string; status: string }>;
      linked_delegation_project_ids: string[];
    };
    assert.ok(
      data.missions.some(
        (item) =>
          item.mission_id === mission.mission_id &&
          item.project_id === canonical.project_id &&
          item.delegation_project_id === delegationProjectId,
      ),
    );
    assert.ok(data.linked_delegation_project_ids.includes(delegationProjectId));
    assert.ok(data.tasks.length > 0);
    assert.ok(
      data.tasks.every(
        (task) =>
          task.project_id === delegationProjectId && task.status === 'COMPLETED',
      ),
    );
  });
});
