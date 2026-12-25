import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createControlPlaneApp } from '../control-plane/server/create-control-plane-app.ts';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-wb-live-'));
const bundle = createControlPlaneApp({ stateDir, environment: 'development' });
const server = bundle.app.listen(0);
await new Promise<void>((resolve) => server.once('listening', () => resolve()));
const address = server.address();
if (!address || typeof address !== 'object') throw new Error('no port');
const base = `http://127.0.0.1:${address.port}`;
const csrf = { 'X-TEJAURA-CSRF': '1', 'content-type': 'application/json' };
const results: Record<string, unknown> = {};

try {
  const setup = await fetch(`${base}/api/auth/setup`, {
    method: 'POST',
    headers: csrf,
    body: JSON.stringify({
      owner_id: 'owner_live',
      username: 'owner',
      email: 'owner@example.com',
      password: 'Live-Verify-Pass-123!',
    }),
  });
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: csrf,
    body: JSON.stringify({ identifier: 'owner', password: 'Live-Verify-Pass-123!' }),
  });
  const cookie = (login.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
  results.setup = { status: setup.status };
  results.login = { status: login.status, cookie: Boolean(cookie) };
  const auth = { ...csrf, cookie };

  const projectRes = await fetch(`${base}/api/v1/workbench/projects`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Live Verify Site' }),
  });
  const project = (await projectRes.json()) as {
    data?: { project_id: string; root_path: string };
    code?: string;
  };
  results.project = { status: projectRes.status, id: project.data?.project_id };

  const sessionRes = await fetch(`${base}/api/v1/workbench/sessions`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Live session', root_path: project.data?.root_path }),
  });
  const session = (await sessionRes.json()) as { data?: { session_id: string } };
  const sessionId = session.data?.session_id;
  results.session = { status: sessionRes.status, id: sessionId };

  const write = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/file`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({
      path: 'test.js',
      content:
        "import assert from 'node:assert';\nimport { test } from 'node:test';\ntest('live', () => assert.equal(1, 1));\n",
    }),
  });
  results.write = { status: write.status };

  const context = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/context`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ objective: 'live test assert node' }),
  });
  const contextJson = (await context.json()) as {
    data?: {
      files?: Array<{ path: string; prompt_text: string }>;
      total_chars?: number;
      warnings?: string[];
    };
    code?: string;
  };
  results.context = {
    status: context.status,
    files: contextJson.data?.files?.map((file) => file.path) ?? [],
    total_chars: contextJson.data?.total_chars ?? 0,
    fenced: (contextJson.data?.files ?? []).every((file) =>
      file.prompt_text.includes('[UNTRUSTED EXTERNAL CONTENT'),
    ),
    warnings: contextJson.data?.warnings?.length ?? 0,
    code: contextJson.code,
  };

  const patch = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/patch`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      files: [
        { path: 'patch-a.js', content: 'export const patchA = true;\n' },
        { path: 'patch-b.js', content: 'export const patchB = true;\n' },
      ],
      reason: 'live patch verification',
    }),
  });
  const patchJson = (await patch.json()) as {
    data?: { transaction_id?: string; files?: Array<{ path: string }> };
    code?: string;
  };
  results.patch = {
    status: patch.status,
    transaction_id: patchJson.data?.transaction_id ?? null,
    files: patchJson.data?.files?.map((file) => file.path) ?? [],
    code: patchJson.code,
  };

  const secret = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/file`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({
      path: 'leak.js',
      content: 'const token = "ghp_abcdefghijklmnopqrstuvwx";\n',
    }),
  });
  const secretJson = (await secret.json()) as { code?: string };
  results.secretWrite = { status: secret.status, code: secretJson.code };

  const command = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/commands`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ command: 'node --test' }),
  });
  const commandJson = (await command.json()) as {
    data?: { command_id: string };
    code?: string;
  };
  const commandId = commandJson.data?.command_id;
  results.commandStart = { status: command.status, id: commandId, code: commandJson.code };
  let commandState: Record<string, unknown> = {};
  for (let i = 0; i < 60; i += 1) {
    const poll = await fetch(`${base}/api/v1/workbench/commands/${commandId}`, {
      headers: { cookie },
    });
    const pollJson = (await poll.json()) as {
      command?: {
        status: string;
        exit_code: number | null;
        stdout: string;
        stderr?: string;
        isolation?: string;
      };
    };
    commandState = pollJson.command ?? {};
    if (
      pollJson.command &&
      ['succeeded', 'failed', 'cancelled', 'timed_out', 'interrupted'].includes(
        pollJson.command.status,
      )
    ) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  results.command = {
    status: commandState.status,
    exit_code: commandState.exit_code,
    sawPass:
      /pass 1/.test(`${commandState.stdout ?? ''}${commandState.stderr ?? ''}`) &&
      /fail 0/.test(`${commandState.stdout ?? ''}${commandState.stderr ?? ''}`),
    stdoutHead: String(commandState.stdout ?? '').slice(0, 200),
    isolation: commandState.isolation ?? null,
  };

  const preview = await fetch(
    `${base}/api/v1/workbench/sessions/${sessionId}/preview/index.html`,
    { headers: { cookie } },
  );
  const previewBody = await preview.text();
  results.preview = {
    status: preview.status,
    csp: preview.headers.get('content-security-policy'),
    isHtml: /<!doctype html/i.test(previewBody),
  };

  const unauthPreview = await fetch(
    `${base}/api/v1/workbench/sessions/${sessionId}/preview/index.html`,
  );
  results.unauthPreview = { status: unauthPreview.status };

  const snapshots = await fetch(
    `${base}/api/v1/workbench/sessions/${sessionId}/snapshots?path=test.js`,
    { headers: { cookie } },
  );
  const snapshotsJson = (await snapshots.json()) as {
    data?: Array<{ snapshot_id: string }>;
  };
  const snapshotId = snapshotsJson.data?.[0]?.snapshot_id;
  const rollback = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/rollback`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ snapshot_id: snapshotId }),
  });
  const rollbackJson = (await rollback.json()) as { ok?: boolean; code?: string };
  results.rollback = {
    status: rollback.status,
    snapshotId,
    ok: rollbackJson.ok,
    code: rollbackJson.code,
  };

  const ecc = await fetch(`${base}/api/v1/ecc/status`, { headers: { cookie } });
  const eccJson = (await ecc.json()) as {
    status?: { evaluations: number; blocks: number };
  };
  results.ecc = {
    status: ecc.status,
    evaluations: eccJson.status?.evaluations,
    blocks: eccJson.status?.blocks,
  };

  const afterRollback = await fetch(
    `${base}/api/v1/workbench/sessions/${sessionId}/file?path=test.js`,
    { headers: { cookie } },
  );
  results.rollbackRemovedFile = { status: afterRollback.status };

  const evidencePath = path.resolve(
    'docs/tejaura-forge/evidence/workbench-live-verification.json',
  );
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.writeFileSync(
    evidencePath,
    `${JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2)}\n`,
  );
  console.log(JSON.stringify(results, null, 2));
  console.log(`evidence: ${evidencePath}`);
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await bundle.shutdown({ drainTimeoutMs: 1_000, abortAfterMs: 2_000 });
  fs.rmSync(stateDir, { recursive: true, force: true });
}
