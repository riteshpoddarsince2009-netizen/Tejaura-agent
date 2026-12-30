import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createControlPlaneApp } from '../control-plane/server/create-control-plane-app.ts';

const ollamaUrl = process.env.TEJAURA_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const modelName = process.env.TEJAURA_LOCAL_MODEL ?? 'qwen2.5:7b';
process.env.TEJAURA_LOCAL_MODEL = modelName;
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-wb-model-'));
const bundle = createControlPlaneApp({
  stateDir,
  masterKeyMaterial: 'synthetic-workbench-model-edit-key',
  environment: 'development',
  liveTest: false,
  trustedEndpoints: [
    {
      endpoint_id: 'workbench_ollama',
      runtime_type: 'ollama',
      base_url: ollamaUrl,
      node_id: 'local_host_ollama',
      enabled: true,
      requires_auth: false,
    },
  ],
});
const server = bundle.app.listen(0);
await new Promise<void>((resolve) => server.once('listening', () => resolve()));
const address = server.address();
if (!address || typeof address !== 'object') throw new Error('no port');
const base = `http://127.0.0.1:${address.port}`;
const csrf = { 'X-TEJAURA-CSRF': '1', 'content-type': 'application/json' };

type Json = Record<string, unknown>;
const evidence: Json = {
  generated_at: new Date().toISOString(),
  mode: 'REAL HTTP + REAL LOCAL MODEL + LIVE WORKBENCH',
  model: modelName,
  endpoint: ollamaUrl,
};

try {
  const setup = await fetch(`${base}/api/auth/setup`, {
    method: 'POST',
    headers: csrf,
    body: JSON.stringify({
      owner_id: 'owner_workbench_model',
      username: 'owner',
      email: 'owner@example.com',
      password: 'Workbench-Model-Pass-123!',
    }),
  });
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: csrf,
    body: JSON.stringify({ identifier: 'owner', password: 'Workbench-Model-Pass-123!' }),
  });
  const cookie = (login.headers.getSetCookie()[0] ?? '').split(';')[0] ?? '';
  const auth = { ...csrf, cookie };
  evidence.auth = { setup: setup.status, login: login.status, cookie: Boolean(cookie) };

  const projectRes = await fetch(`${base}/api/v1/workbench/projects`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Model Edit Site' }),
  });
  const project = (await projectRes.json()) as {
    data?: { project_id: string; root_path: string };
  };
  if (!project.data) throw new Error(`project creation failed: ${projectRes.status}`);
  const sessionRes = await fetch(`${base}/api/v1/workbench/sessions`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: 'Model edit', root_path: project.data.root_path }),
  });
  const session = (await sessionRes.json()) as { data?: { session_id: string } };
  if (!session.data) throw new Error(`session creation failed: ${sessionRes.status}`);
  const sessionId = session.data.session_id;
  evidence.session = { status: sessionRes.status, id: sessionId };

  const original = [
    '<!doctype html>',
    '<html lang="en">',
    '  <head><meta charset="utf-8"><title>TEJAURA site</title></head>',
    '  <body>',
    '    <main>',
    '      <h1>Workbench fixture</h1>',
    '      <p>Static page.</p>',
    '    </main>',
    '  </body>',
    '</html>',
    '',
  ].join('\n');
  const writeRes = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/file`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ path: 'index.html', content: original }),
  });
  evidence.write = { status: writeRes.status };

  const editRes = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/edit`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      path: 'index.html',
      instruction:
        'Change the h1 text to "TEJAURA Aurora" and add class "aurora" to the h1. Keep everything else.',
      selection: { tag: 'h1', text: 'Workbench fixture', classes: [] },
    }),
  });
  const editBody = (await editRes.json()) as {
    ok?: boolean;
    code?: string;
    error?: string;
    data?: {
      patch?: { files?: Array<{ path: string }>; transaction_id?: string };
      model?: Json;
    };
  };
  evidence.edit = {
    status: editRes.status,
    ok: editBody.ok === true,
    code: editBody.code ?? null,
    error: editBody.error ?? null,
    transaction_id: editBody.data?.patch?.transaction_id ?? null,
    model: editBody.data?.model ?? null,
  };
  if (!editBody.ok) throw new Error(`model edit failed: ${editBody.code} ${editBody.error}`);

  const readRes = await fetch(
    `${base}/api/v1/workbench/sessions/${sessionId}/file?path=index.html`,
    { headers: auth },
  );
  const read = (await readRes.json()) as { data?: { content: string } };
  const content = read.data?.content ?? '';
  const changed = /TEJAURA Aurora/.test(content) && /class="aurora"/.test(content);
  evidence.file = {
    status: readRes.status,
    changed,
    retains_original_structure: /<main>/.test(content) && /<\/html>/.test(content),
    content_preview: content.slice(0, 600),
  };

  const previewRes = await fetch(
    `${base}/api/v1/workbench/sessions/${sessionId}/preview/index.html`,
    { headers: auth },
  );
  const preview = await previewRes.text();
  evidence.preview = {
    status: previewRes.status,
    shows_edit: preview.includes('TEJAURA Aurora'),
    inspector: preview.includes('data-tejaura-inspector'),
  };

  const snapshotsRes = await fetch(
    `${base}/api/v1/workbench/sessions/${sessionId}/snapshots?path=index.html`,
    { headers: auth },
  );
  const snapshots = (await snapshotsRes.json()) as { data?: unknown[] };
  evidence.snapshots = { status: snapshotsRes.status, count: snapshots.data?.length ?? 0 };

  const localModel = editBody.data?.model?.provider_scope === 'local';
  const checks = {
    edit_ok: editBody.ok === true,
    file_changed: changed,
    preview_shows_edit: preview.includes('TEJAURA Aurora'),
    snapshot_created: (snapshots.data?.length ?? 0) >= 1,
    local_model: localModel,
    no_external_transmission: editBody.data?.model?.external_transmission === false,
  };
  evidence.checks = checks;
  evidence.status = Object.values(checks).every(Boolean) ? 'REAL PASS' : 'FAIL';
  const output = path.resolve('docs/tejaura-forge/evidence/workbench-model-edit.json');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify({ status: evidence.status, checks, evidence: output }, null, 2));
  if (evidence.status !== 'REAL PASS') process.exitCode = 1;
} catch (error) {
  evidence.status = 'FAIL';
  evidence.error = error instanceof Error ? error.message : String(error);
  const output = path.resolve('docs/tejaura-forge/evidence/workbench-model-edit.json');
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
  console.error(evidence.error);
  process.exitCode = 1;
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  bundle.close?.();
}
