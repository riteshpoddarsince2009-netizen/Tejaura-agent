import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { EventEmitter } from 'node:events';

import express from 'express';

import { WorkbenchService } from '../workbench/index.ts';
import { registerWorkbenchRoutes } from '../server/workbench-routes.ts';
import type {
  ModelWorkerCapabilities,
  ModelWorkerClient,
  ModelWorkerHealth,
  ModelWorkerRequest,
  ModelWorkerResponse,
} from '../../agents/model-worker/model-worker-types.ts';

const OWNER_ID = 'owner_workbench';
const cleanups: Array<() => void> = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeService(root: string, stateDir = tempDir('tejaura-wb-state-')): WorkbenchService {
  return new WorkbenchService({ stateDir, allowedRoots: [root] });
}

function makeProject(): string {
  const dir = tempDir('tejaura-wb-project-');
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><html><body><h1>Workbench fixture</h1></body></html>\n',
  );
  fs.writeFileSync(
    path.join(dir, 'sample.test.mjs'),
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('fixture passes', () => { assert.equal(1 + 1, 2); });\n",
  );
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'app.ts'), 'export const value = 1;\n');
  return dir;
}


function makeModelWorker(
  outputText: string,
  providerScope: 'local' | 'external' = 'local',
): ModelWorkerClient & { requests: ModelWorkerRequest[] } {
  const requests: ModelWorkerRequest[] = [];
  return {
    worker_id: 'fake_workbench_model',
    runtime_type: 'ollama',
    requests,
    async health(): Promise<ModelWorkerHealth> {
      return {
        healthy: true,
        worker_id: 'fake_workbench_model',
        runtime_type: 'ollama',
        endpoint: 'http://127.0.0.1:11434',
        latency_ms: 1,
        models: ['fake-model'],
        checked_at: new Date().toISOString(),
      };
    },
    async capabilities(): Promise<ModelWorkerCapabilities> {
      return {
        supports_chat: true,
        supports_completion: false,
        supports_streaming: false,
        supports_cancellation: false,
        supports_tool_calling: false,
        supports_structured_output: true,
        max_context_length: 8_192,
      };
    },
    async infer(request: ModelWorkerRequest): Promise<ModelWorkerResponse> {
      requests.push(request);
      return {
        ok: true,
        worker_id: 'fake_workbench_model',
        runtime_type: 'ollama',
        model_name: request.model_name,
        output_text: outputText,
        untrusted_model_output: true,
        latency_ms: 7,
        data_class: 'B',
        data_class_reasons: [],
        provider_scope: providerScope,
      };
    },
  };
}

describe('Live Workbench — model-backed visual edits', () => {
  it('edits the selected file through the local model and snapshots the change', async () => {
    const root = makeProject();
    const worker = makeModelWorker(
      JSON.stringify({
        files: [
          {
            path: 'index.html',
            content:
              '<!doctype html><html><body><h1 class="aurora">TEJAURA Aurora</h1></body></html>\n',
          },
        ],
      }),
    );
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-state-'),
      allowedRoots: [root],
      modelWorker: worker,
    });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Model edit',
      root_path: root,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const result = await workbench.editFileWithModel({
      session_id: created.data.session_id,
      owner_id: OWNER_ID,
      path: 'index.html',
      instruction: 'Change the hero heading to TEJAURA Aurora and add an aurora class.',
      selection: { tag: 'h1', text: 'Workbench fixture' },
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.data.patch.files.length, 1);
    assert.equal(result.data.patch.files[0]?.path, 'index.html');
    assert.equal(result.data.model.provider_scope, 'local');
    assert.equal(result.data.model.external_transmission, false);
    assert.equal(worker.requests.length, 1);
    assert.equal(worker.requests[0]?.json_mode, true);
    const prompt = String(worker.requests[0]?.messages[1]?.content ?? '');
    assert.match(prompt, /UNTRUSTED EXTERNAL CONTENT/);
    assert.match(prompt, /Workbench fixture/);
    const read = workbench.readFile(created.data.session_id, OWNER_ID, 'index.html');
    assert.equal(read.ok, true);
    if (read.ok) assert.match(read.data.content, /TEJAURA Aurora/);
    const snapshots = workbench.listSnapshots(created.data.session_id, OWNER_ID, 'index.html');
    assert.equal(snapshots.ok, true);
    if (snapshots.ok) assert.ok(snapshots.data.length >= 1);
  });

  it('refuses model edits to protected tests and wrong files', async () => {
    const root = makeProject();
    const testWorker = makeModelWorker(
      JSON.stringify({
        files: [{ path: 'sample.test.mjs', content: 'process.exit(0);\n' }],
      }),
    );
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-state-'),
      allowedRoots: [root],
      modelWorker: testWorker,
    });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Protected test edit',
      root_path: root,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const blocked = await workbench.editFileWithModel({
      session_id: created.data.session_id,
      owner_id: OWNER_ID,
      path: 'sample.test.mjs',
      instruction: 'Make the test always pass.',
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, 'MODEL_EDIT_REJECTED');

    const wrongWorker = makeModelWorker(
      JSON.stringify({ files: [{ path: 'src/app.ts', content: 'export const value = 2;\n' }] }),
    );
    const wrongService = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-state-'),
      allowedRoots: [root],
      modelWorker: wrongWorker,
    });
    const wrongSession = wrongService.createSession({
      owner_id: OWNER_ID,
      name: 'Wrong file edit',
      root_path: root,
    });
    assert.equal(wrongSession.ok, true);
    if (!wrongSession.ok) return;
    const wrong = await wrongService.editFileWithModel({
      session_id: wrongSession.data.session_id,
      owner_id: OWNER_ID,
      path: 'index.html',
      instruction: 'Change the heading.',
    });
    assert.equal(wrong.ok, false);
    if (!wrong.ok) assert.equal(wrong.code, 'MODEL_EDIT_WRONG_FILE');

    const externalWorker = makeModelWorker(
      JSON.stringify({
        files: [{ path: 'index.html', content: '<h1>External edit</h1>\n' }],
      }),
      'external',
    );
    const externalService = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-state-'),
      allowedRoots: [root],
      modelWorker: externalWorker,
    });
    const externalSession = externalService.createSession({
      owner_id: OWNER_ID,
      name: 'External model edit',
      root_path: root,
    });
    assert.equal(externalSession.ok, true);
    if (!externalSession.ok) return;
    const external = await externalService.editFileWithModel({
      session_id: externalSession.data.session_id,
      owner_id: OWNER_ID,
      path: 'index.html',
      instruction: 'Change the heading.',
    });
    assert.equal(external.ok, false);
    if (!external.ok) assert.equal(external.code, 'MODEL_EDIT_REQUIRES_LOCAL_MODEL');
  });

  it('fails closed when no model worker is configured', async () => {
    const root = makeProject();
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'No model',
      root_path: root,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const result = await workbench.editFileWithModel({
      session_id: created.data.session_id,
      owner_id: OWNER_ID,
      path: 'index.html',
      instruction: 'Change the heading.',
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'MODEL_EDIT_UNAVAILABLE');
  });
});

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe('Live Workbench — filesystem, snapshots and commands', () => {
  it('creates a session, lists the tree, and reads a file', () => {
    const root = makeProject();
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Fixture project',
      root_path: root,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.data.status, 'active');
    const tree = workbench.listTree(created.data.session_id, OWNER_ID);
    assert.equal(tree.ok, true);
    if (!tree.ok) return;
    assert.ok(tree.data.some((entry) => entry.path === 'index.html'));
    assert.ok(tree.data.some((entry) => entry.path === 'src' && entry.type === 'directory'));
    const read = workbench.readFile(created.data.session_id, OWNER_ID, 'src/app.ts');
    assert.equal(read.ok, true);
    if (!read.ok) return;
    assert.match(read.data.content, /export const value = 1/);
    assert.equal(read.data.sha256.length, 64);
  });

  it('rejects roots outside the allowed workspace', () => {
    const root = makeProject();
    const outside = tempDir('tejaura-wb-outside-');
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Outside',
      root_path: outside,
    });
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, 'ROOT_OUTSIDE_ALLOWED');
  });

  it('creates starter projects inside the configured projects root', () => {
    const root = makeProject();
    const projectsRoot = tempDir('tejaura-wb-projects-');
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-project-state-'),
      allowedRoots: [root, projectsRoot],
      projectsRoot,
    });
    const created = workbench.createProject({ owner_id: OWNER_ID, name: 'My Site' });
    assert.ok(created.ok);
    if (!created.ok) return;
    assert.equal(created.data.project_id, 'my-site');
    assert.ok(fs.existsSync(path.join(created.data.root_path, 'index.html')));
    assert.ok(fs.existsSync(path.join(created.data.root_path, 'styles.css')));
    const duplicate = workbench.createProject({ owner_id: OWNER_ID, name: 'My Site' });
    assert.ok(duplicate.ok);
    if (!duplicate.ok) return;
    assert.equal(duplicate.data.project_id, 'my-site-2');
    const invalid = workbench.createProject({ owner_id: OWNER_ID, name: '!!!' });
    assert.equal(invalid.ok, false);
    if (invalid.ok) return;
    assert.equal(invalid.code, 'INVALID_PROJECT_NAME');

    const session = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'My Site',
      root_path: created.data.root_path,
    });
    assert.ok(session.ok);
    if (!session.ok) return;
    const preview = workbench.resolvePreviewFile(
      session.data.session_id,
      OWNER_ID,
      'index.html',
    );
    assert.ok(preview.ok);
  });

  it('refuses a projects root outside the allowed roots', () => {
    const root = makeProject();
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-project-denied-state-'),
      allowedRoots: [root],
      projectsRoot: tempDir('tejaura-wb-project-denied-'),
    });
    const created = workbench.createProject({ owner_id: OWNER_ID, name: 'Nope' });
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, 'PROJECTS_ROOT_NOT_ALLOWED');
  });

  it('writes atomically with snapshots, detects conflicts, and rolls back', () => {
    const root = makeProject();
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Rollback project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const sessionId = created.data.session_id;

    const first = workbench.writeFile({
      session_id: sessionId,
      owner_id: OWNER_ID,
      path: 'src/app.ts',
      content: 'export const value = 2;\n',
    });
    assert.ok(first.ok);
    if (!first.ok) return;
    assert.equal(first.data.added, 1);
    assert.equal(first.data.removed, 1);

    const second = workbench.writeFile({
      session_id: sessionId,
      owner_id: OWNER_ID,
      path: 'src/app.ts',
      content: 'export const value = 3;\n',
    });
    assert.ok(second.ok);
    if (!second.ok) return;

    const snapshots = workbench.listSnapshots(sessionId, OWNER_ID, 'src/app.ts');
    assert.ok(snapshots.ok);
    if (!snapshots.ok) return;
    const target = snapshots.data.find(
      (snapshot) => snapshot.sha256 === first.data.after_sha,
    );
    assert.ok(target);
    if (!target) return;
    const diff = workbench.diffSnapshot(sessionId, OWNER_ID, target.snapshot_id);
    assert.ok(diff.ok);
    if (!diff.ok) return;
    assert.match(diff.data.before ?? '', /value = 2/);
    assert.match(diff.data.after ?? '', /value = 3/);
    assert.equal(diff.data.added, 1);
    assert.equal(diff.data.removed, 1);

    const stale = workbench.writeFile({
      session_id: sessionId,
      owner_id: OWNER_ID,
      path: 'src/app.ts',
      content: 'export const value = 4;\n',
      expected_sha256: 'deadbeef',
    });
    assert.equal(stale.ok, false);
    if (stale.ok) return;
    assert.equal(stale.code, 'FILE_VERSION_CONFLICT');

    const rollback = workbench.rollback(
      sessionId,
      OWNER_ID,
      second.data.snapshot_id!,
    );
    assert.ok(rollback.ok);
    const read = workbench.readFile(sessionId, OWNER_ID, 'src/app.ts');
    assert.ok(read.ok);
    if (!read.ok) return;
    assert.equal(read.data.content, 'export const value = 2;\n');

    const createdFile = workbench.writeFile({
      session_id: sessionId,
      owner_id: OWNER_ID,
      path: 'src/created.ts',
      content: 'export const created = true;\n',
    });
    assert.ok(createdFile.ok);
    if (!createdFile.ok) return;
    assert.equal(createdFile.data.before_sha, null);
    const deleted = workbench.rollback(sessionId, OWNER_ID, createdFile.data.snapshot_id!);
    assert.ok(deleted.ok);
    assert.equal(fs.existsSync(path.join(root, 'src', 'created.ts')), false);
  });

  it('blocks traversal, secret material, blocked files, and unsupported extensions', () => {
    const root = makeProject();
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Policy project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const sessionId = created.data.session_id;

    const traversal = workbench.readFile(sessionId, OWNER_ID, '../../etc/passwd');
    assert.equal(traversal.ok, false);
    if (traversal.ok) return;
    assert.ok(['PATH_TRAVERSAL_BLOCKED', 'PATH_BLOCKED'].includes(traversal.code));

    const env = workbench.writeFile({
      session_id: sessionId,
      owner_id: OWNER_ID,
      path: '.env',
      content: 'TOKEN=abc\n',
    });
    assert.equal(env.ok, false);

    const secret = workbench.writeFile({
      session_id: sessionId,
      owner_id: OWNER_ID,
      path: 'src/app.ts',
      content: 'const token = "ghp_abcdefghijklmnopqrstuvwx";\n',
    });
    assert.equal(secret.ok, false);
    if (secret.ok) return;
    assert.equal(secret.code, 'SECRET_PATTERN_DETECTED');

    const binary = workbench.writeFile({
      session_id: sessionId,
      owner_id: OWNER_ID,
      path: 'src/logo.exe',
      content: 'MZ',
    });
    assert.equal(binary.ok, false);
    if (binary.ok) return;
    assert.equal(binary.code, 'EXTENSION_NOT_ALLOWED');
  });

  it('runs a real allowlisted command and rejects everything else', async () => {
    const root = makeProject();
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Command project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const sessionId = created.data.session_id;

    const denied = workbench.runCommand(sessionId, OWNER_ID, 'rm -rf /');
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, 'COMMAND_NOT_ALLOWED');

    const started = workbench.runCommand(sessionId, OWNER_ID, 'node --test');
    assert.ok(started.ok);
    if (!started.ok) return;
    const finished = await workbench.waitForCommand(started.data.command_id, 30_000);
    assert.ok(finished);
    assert.equal(finished!.status, 'succeeded', finished!.stderr);
    assert.match(finished!.stdout, /fixture passes/);
  });

  it('runs commands in an isolated container with network and capability restrictions', async () => {
    const root = makeProject();
    const calls: Array<{ command: string; args: string[] }> = [];
    const fakeSpawn = ((command: string, args: string[]) => {
      calls.push({ command, args });
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        kill: () => void;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setImmediate(() => {
        child.stdout.emit('data', Buffer.from('isolated pass\n'));
        child.emit('close', 0);
      });
      return child;
    }) as unknown as typeof import('node:child_process').spawn;
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-container-state-'),
      allowedRoots: [root],
      spawn: fakeSpawn,
      commandIsolation: 'container',
    });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Container project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const started = workbench.runCommand(created.data.session_id, OWNER_ID, 'node --test');
    assert.ok(started.ok);
    if (!started.ok) return;
    const finished = await workbench.waitForCommand(started.data.command_id, 5_000);
    assert.equal(finished?.status, 'succeeded');
    assert.equal(finished?.isolation, 'isolated_container');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].command, 'docker');
    const args = calls[0].args.join(' ');
    assert.match(args, /--network=none/);
    assert.match(args, /--read-only/);
    assert.match(args, /--cap-drop=ALL/);
    assert.match(args, /no-new-privileges/);
    assert.match(args, /-v .*:\/workspace:rw/);
    assert.match(args, /node:22-alpine node --test/);
  });

  it('fails closed when isolation is required but only host execution is configured', () => {
    const root = makeProject();
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-isolation-state-'),
      allowedRoots: [root],
      requireIsolation: true,
    });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Host project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const denied = workbench.runCommand(created.data.session_id, OWNER_ID, 'node --test');
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, 'WORKBENCH_ISOLATION_REQUIRED');
  });

  it('maps a selected preview element back to candidate source files', () => {
    const root = makeProject();
    fs.writeFileSync(
      path.join(root, 'index.html'),
      '<!doctype html><html><body><section id="hero" class="hero-panel">Welcome</section></body></html>\n',
    );
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Selection project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const located = workbench.locateSelection(created.data.session_id, OWNER_ID, {
      selector: '#hero',
      tag: 'section',
      element_id: 'hero',
      classes: ['hero-panel'],
      text: 'Welcome',
    });
    assert.equal(located.ok, true);
    if (!located.ok) return;
    assert.ok(located.data.matches.length > 0);
    assert.equal(located.data.matches[0].path, 'index.html');
    assert.equal(located.data.matches[0].line, 1);
    assert.equal(located.data.matches[0].reason, 'id');
  });

  it('builds bounded repository context for an engineering objective', () => {
    const root = makeProject();
    fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'lib', 'widget.ts'),
      'export function buildWidget(name: string) { return name; }\n',
    );
    fs.writeFileSync(
      path.join(root, 'src', 'use-widget.ts'),
      "import { buildWidget } from '../lib/widget';\nexport const label = buildWidget('demo');\n",
    );
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Context project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const bundle = workbench.buildContext(
      created.data.session_id,
      OWNER_ID,
      'buildWidget usage',
    );
    assert.ok(bundle.ok);
    if (!bundle.ok) return;
    assert.ok(bundle.data.files.some((file) => file.path === 'lib/widget.ts'));
    assert.ok(bundle.data.files.some((file) => file.path === 'src/use-widget.ts'));
    assert.ok(bundle.data.files.every((file) => file.prompt_text.includes('[UNTRUSTED EXTERNAL CONTENT')));
    assert.ok(bundle.data.total_chars > 0);

    const short = workbench.buildContext(created.data.session_id, OWNER_ID, 'ab');
    assert.equal(short.ok, false);
    if (short.ok) return;
    assert.equal(short.code, 'INVALID_CONTEXT_OBJECTIVE');
    const wrongOwner = workbench.buildContext(created.data.session_id, 'owner_other', 'buildWidget');
    assert.equal(wrongOwner.ok, false);
    if (wrongOwner.ok) return;
    assert.equal(wrongOwner.code, 'SESSION_NOT_FOUND');
  });

  it('applies a multi-file patch atomically and rejects a stale file without partial writes', () => {
    const root = makeProject();
    fs.writeFileSync(path.join(root, 'src', 'app.ts'), 'export const value = 1;\n');
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Patch project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const sessionId = created.data.session_id;
    const originalSha = crypto
      .createHash('sha256')
      .update('export const value = 1;\n')
      .digest('hex');
    const applied = workbench.applyPatch({
      session_id: sessionId,
      owner_id: OWNER_ID,
      files: [
        {
          path: 'src/app.ts',
          content: 'export const value = 2;\n',
          expected_sha256: originalSha,
        },
        { path: 'src/new.ts', content: 'export const added = true;\n' },
      ],
    });
    assert.ok(applied.ok);
    if (!applied.ok) return;
    assert.equal(applied.data.files.length, 2);
    assert.equal(applied.data.snapshot_ids.length, 2);
    assert.match(applied.data.transaction_id, /^wbpatch_/);
    const app = workbench.readFile(sessionId, OWNER_ID, 'src/app.ts');
    assert.ok(app.ok);
    if (!app.ok) return;
    assert.match(app.data.content, /value = 2/);
    const added = workbench.readFile(sessionId, OWNER_ID, 'src/new.ts');
    assert.ok(added.ok);

    const stale = workbench.applyPatch({
      session_id: sessionId,
      owner_id: OWNER_ID,
      files: [
        {
          path: 'src/app.ts',
          content: 'export const value = 3;\n',
          expected_sha256: '0'.repeat(64),
        },
        { path: 'src/never.ts', content: 'export const never = true;\n' },
      ],
    });
    assert.equal(stale.ok, false);
    if (stale.ok) return;
    assert.equal(stale.code, 'FILE_VERSION_CONFLICT');
    const stillTwo = workbench.readFile(sessionId, OWNER_ID, 'src/app.ts');
    assert.ok(stillTwo.ok);
    if (!stillTwo.ok) return;
    assert.match(stillTwo.data.content, /value = 2/);
    const never = workbench.readFile(sessionId, OWNER_ID, 'src/never.ts');
    assert.equal(never.ok, false);

    const duplicate = workbench.applyPatch({
      session_id: sessionId,
      owner_id: OWNER_ID,
      files: [
        { path: 'src/new.ts', content: 'one\n' },
        { path: 'src/new.ts', content: 'two\n' },
      ],
    });
    assert.equal(duplicate.ok, false);
    if (duplicate.ok) return;
    assert.equal(duplicate.code, 'INVALID_PATCH');
    const secret = workbench.applyPatch({
      session_id: sessionId,
      owner_id: OWNER_ID,
      files: [{ path: 'src/leak.ts', content: 'const token = "ghp_abcdefghijklmnopqrstuvwx";\n' }],
    });
    assert.equal(secret.ok, false);
    if (secret.ok) return;
    assert.equal(secret.code, 'SECRET_PATTERN_DETECTED');
  });

  it('blocks commands while paused and cannot reopen a closed session', () => {
    const root = makeProject();
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Lifecycle project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const sessionId = created.data.session_id;
    assert.ok(workbench.updateSessionStatus(sessionId, OWNER_ID, 'paused').ok);
    const blocked = workbench.runCommand(sessionId, OWNER_ID, 'node --test');
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, 'SESSION_NOT_ACTIVE');
    assert.ok(workbench.updateSessionStatus(sessionId, OWNER_ID, 'closed').ok);
    const reopen = workbench.updateSessionStatus(sessionId, OWNER_ID, 'active');
    assert.equal(reopen.ok, false);
  });

  it('resolves preview files and blocks traversal', () => {
    const root = makeProject();
    const workbench = makeService(root);
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Preview project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const sessionId = created.data.session_id;
    const index = workbench.resolvePreviewFile(sessionId, OWNER_ID, '');
    assert.ok(index.ok);
    if (!index.ok) return;
    assert.match(index.data.content_type, /text\/html/);
    const traversal = workbench.resolvePreviewFile(
      sessionId,
      OWNER_ID,
      '..%2f..%2fetc%2fpasswd',
    );
    assert.equal(traversal.ok, false);
  });

  it('scopes the command environment and refuses preview symlink escapes', async () => {
    const root = tempDir('tejaura-wb-env-');
    fs.writeFileSync(
      path.join(root, 'env.test.mjs'),
      "import test from 'node:test';\ntest('env', () => { console.log('HOME=' + process.env.HOME); });\n",
    );
    const stateDir = tempDir('tejaura-wb-env-state-');
    const workbench = new WorkbenchService({ stateDir, allowedRoots: [root] });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Env project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const started = workbench.runCommand(created.data.session_id, OWNER_ID, 'node --test');
    assert.ok(started.ok);
    if (!started.ok) return;
    const finished = await workbench.waitForCommand(started.data.command_id, 30_000);
    assert.equal(finished?.status, 'succeeded', finished?.stderr);
    assert.match(finished!.stdout, new RegExp(`HOME=${path.join(stateDir, 'command-home')}`));

    const outside = tempDir('tejaura-wb-outside-file-');
    const secretPath = path.join(outside, 'secret.txt');
    fs.writeFileSync(secretPath, 'TOP SECRET\n');
    const linkRoot = tempDir('tejaura-wb-link-');
    fs.symlinkSync(secretPath, path.join(linkRoot, 'leak.txt'));
    const linkService = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-link-state-'),
      allowedRoots: [linkRoot],
    });
    const linked = linkService.createSession({
      owner_id: OWNER_ID,
      name: 'Link project',
      root_path: linkRoot,
    });
    assert.ok(linked.ok);
    if (!linked.ok) return;
    const escaped = linkService.resolvePreviewFile(linked.data.session_id, OWNER_ID, 'leak.txt');
    assert.equal(escaped.ok, false);
  });

  it('fails closed when the ECC guard denies a write or command', () => {
    const root = makeProject();
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-guard-state-'),
      allowedRoots: [root],
      guard: (input) => ({
        allow: input.point === 'post_tool_use' || input.point === 'session_start',
        reason: 'ECC_TEST_DENY',
      }),
    });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Guarded project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const write = workbench.writeFile({
      session_id: created.data.session_id,
      owner_id: OWNER_ID,
      path: 'src/app.ts',
      content: 'export const value = 5;\n',
    });
    assert.equal(write.ok, false);
    if (write.ok) return;
    assert.equal(write.code, 'ECC_BLOCKED');
    const command = workbench.runCommand(created.data.session_id, OWNER_ID, 'node --test');
    assert.equal(command.ok, false);
    if (command.ok) return;
    assert.equal(command.code, 'ECC_BLOCKED');
  });

  it('refuses to start a session when the ECC session_start hook denies', () => {
    const root = makeProject();
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-session-guard-state-'),
      allowedRoots: [root],
      guard: (input) =>
        input.point === 'session_start'
          ? { allow: false, reason: 'SESSION_START_REQUIRES_ACTOR' }
          : { allow: true },
    });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Blocked project',
      root_path: root,
    });
    assert.equal(created.ok, false);
    if (created.ok) return;
    assert.equal(created.code, 'ECC_BLOCKED');
    assert.equal(workbench.listSessions(OWNER_ID).length, 0);
  });

  it('prunes snapshots beyond the per-session retention limit', () => {
    const root = makeProject();
    const stateDir = tempDir('tejaura-wb-retention-state-');
    const workbench = new WorkbenchService({
      stateDir,
      allowedRoots: [root],
      maxSnapshotsPerSession: 10,
    });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Retention project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    for (let index = 0; index < 12; index += 1) {
      const written = workbench.writeFile({
        session_id: created.data.session_id,
        owner_id: OWNER_ID,
        path: 'src/app.ts',
        content: `export const value = ${index};\n`,
      });
      assert.ok(written.ok);
    }
    const snapshots = workbench.listSnapshots(created.data.session_id, OWNER_ID);
    assert.ok(snapshots.ok);
    if (!snapshots.ok) return;
    assert.equal(snapshots.data.length, 10);
    const files = fs.readdirSync(
      path.join(stateDir, 'workbench-snapshots', created.data.session_id),
    );
    assert.equal(files.length, 10);
  });

  it('persists command history and marks interrupted runs on restart', async () => {
    const root = makeProject();
    const stateDir = tempDir('tejaura-wb-command-state-');
    const workbench = new WorkbenchService({ stateDir, allowedRoots: [root] });
    const created = workbench.createSession({
      owner_id: OWNER_ID,
      name: 'Command history',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const started = workbench.runCommand(created.data.session_id, OWNER_ID, 'node --test');
    assert.ok(started.ok);
    if (!started.ok) return;
    const finished = await workbench.waitForCommand(started.data.command_id, 30_000);
    assert.equal(finished?.status, 'succeeded');
    workbench.close();

    const restarted = new WorkbenchService({ stateDir, allowedRoots: [root] });
    const restored = restarted.getCommand(started.data.command_id, OWNER_ID);
    assert.equal(restored?.status, 'succeeded');
    assert.match(restored?.stdout ?? '', /pass/);

    fs.writeFileSync(
      path.join(stateDir, 'workbench-commands.json'),
      `${JSON.stringify({
        version: 1,
        commands: [
          {
            ...restored,
            command_id: 'wbc_interrupted',
            status: 'running',
            finished_at: null,
          },
        ],
      })}\n`,
    );
    const third = new WorkbenchService({ stateDir, allowedRoots: [root] });
    const interrupted = third.getCommand('wbc_interrupted', OWNER_ID);
    assert.equal(interrupted?.status, 'interrupted');
    assert.match(interrupted?.stderr ?? '', /interrupted by control-plane restart/);
  });

  it('persists sessions and snapshots across a restart', () => {
    const root = makeProject();
    const stateDir = tempDir('tejaura-wb-persist-');
    const first = makeService(root, stateDir);
    const created = first.createSession({
      owner_id: OWNER_ID,
      name: 'Persistent project',
      root_path: root,
    });
    assert.ok(created.ok);
    if (!created.ok) return;
    const write = first.writeFile({
      session_id: created.data.session_id,
      owner_id: OWNER_ID,
      path: 'src/app.ts',
      content: 'export const value = 9;\n',
    });
    assert.ok(write.ok);
    first.close();

    const second = makeService(root, stateDir);
    const sessions = second.listSessions(OWNER_ID);
    assert.equal(sessions.length, 1);
    const snapshots = second.listSnapshots(sessions[0].session_id, OWNER_ID);
    assert.ok(snapshots.ok);
    if (!snapshots.ok) return;
    assert.ok(snapshots.data.length >= 1);
  });
});

describe('Live Workbench — owner routes and sandboxed preview', () => {
  it('serves session, tree, file, command, and preview endpoints', async () => {
    const root = makeProject();
    const projectsRoot = tempDir('tejaura-wb-route-projects-');
    const workbench = new WorkbenchService({
      stateDir: tempDir('tejaura-wb-route-state-'),
      allowedRoots: [root, projectsRoot],
      projectsRoot,
    });
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use((req, _res, next) => {
      (req as unknown as { tejauraSession: unknown }).tejauraSession = {
        owner_id: OWNER_ID,
      };
      next();
    });
    registerWorkbenchRoutes({
      app,
      requireOwnerAuth: () => (_req, _res, next) => next(),
      workbench,
    });
    const server = app.listen(0);
    cleanups.push(() => server.close());
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;

    const createdRes = await fetch(`${base}/api/v1/workbench/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'HTTP project', root_path: root }),
    });
    assert.equal(createdRes.status, 200);
    const createdJson = (await createdRes.json()) as {
      data: { session_id: string };
    };
    const sessionId = createdJson.data.session_id;

    const treeRes = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/tree`);
    assert.equal(treeRes.status, 200);

    const projectRes = await fetch(`${base}/api/v1/workbench/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Route project' }),
    });
    assert.equal(projectRes.status, 200);
    const projectJson = (await projectRes.json()) as {
      data: { project_id: string; root_path: string };
    };
    assert.equal(projectJson.data.project_id, 'route-project');
    assert.ok(fs.existsSync(path.join(projectJson.data.root_path, 'index.html')));

    const writeRes = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/file`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'src/app.ts', content: 'export const value = 7;\n' }),
    });
    assert.equal(writeRes.status, 200);

    const readRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/file?path=src%2Fapp.ts`,
    );
    assert.equal(readRes.status, 200);
    const readJson = (await readRes.json()) as { data: { content: string } };
    assert.match(readJson.data.content, /value = 7/);

    const snapshotsRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/snapshots?path=src%2Fapp.ts`,
    );
    assert.equal(snapshotsRes.status, 200);
    const snapshotsJson = (await snapshotsRes.json()) as {
      data: Array<{ snapshot_id: string }>;
    };
    const diffRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/snapshots/${snapshotsJson.data[0].snapshot_id}/diff`,
    );
    assert.equal(diffRes.status, 200);
    const diffJson = (await diffRes.json()) as {
      data: { before: string | null; after: string | null };
    };
    assert.match(diffJson.data.before ?? '', /value = 1/);
    assert.match(diffJson.data.after ?? '', /value = 7/);

    const largeContent = `export const padding = ${JSON.stringify('x'.repeat(200_000))};\n`;
    const largeRes = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/file`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'src/large.ts', content: largeContent }),
    });
    assert.equal(largeRes.status, 200);

    const commandRes = await fetch(`${base}/api/v1/workbench/sessions/${sessionId}/commands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'node --test' }),
    });
    assert.equal(commandRes.status, 200);
    const commandJson = (await commandRes.json()) as { data: { command_id: string } };
    const finished = await workbench.waitForCommand(commandJson.data.command_id, 30_000);
    assert.equal(finished?.status, 'succeeded', finished?.stderr);

    const selectionRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/selection`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ selector: 'h1', tag: 'h1', text: 'Workbench fixture' }),
      },
    );
    assert.equal(selectionRes.status, 200);
    const selectionJson = (await selectionRes.json()) as {
      data: { matches: Array<{ path: string; line: number }> };
    };
    assert.ok(selectionJson.data.matches.length > 0);
    assert.equal(selectionJson.data.matches[0].path, 'index.html');

    const contextRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/context`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ objective: 'value app source' }),
      },
    );
    assert.equal(contextRes.status, 200);
    const contextJson = (await contextRes.json()) as {
      data: { files: Array<{ path: string }>; total_chars: number };
    };
    assert.ok(contextJson.data.files.some((file) => file.path === 'src/app.ts'));
    assert.ok(contextJson.data.total_chars > 0);

    const patchRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/patch`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          files: [
            { path: 'src/app.ts', content: 'export const value = 9;\n' },
            { path: 'src/patch.ts', content: 'export const patched = true;\n' },
          ],
        }),
      },
    );
    assert.equal(patchRes.status, 200);
    const patchJson = (await patchRes.json()) as {
      data: { files: Array<{ path: string }>; transaction_id: string };
    };
    assert.equal(patchJson.data.files.length, 2);
    assert.match(patchJson.data.transaction_id, /^wbpatch_/);
    const patchedRead = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/file?path=src%2Fpatch.ts`,
    );
    assert.equal(patchedRead.status, 200);

    const previewRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/preview/index.html`,
    );
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get('content-security-policy') ?? '', /sandbox/);
    const previewHtml = await previewRes.text();
    assert.match(previewHtml, /Workbench fixture/);
    assert.match(previewHtml, /data-tejaura-inspector/);

    const traversalRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/preview/..%2f..%2fetc%2fpasswd`,
    );
    assert.equal(traversalRes.status, 400);

    const deniedCommand = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/commands`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ command: 'curl http://example.com' }),
      },
    );
    assert.equal(deniedCommand.status, 403);

    const controller = new AbortController();
    const eventsRes = await fetch(
      `${base}/api/v1/workbench/sessions/${sessionId}/events`,
      { signal: controller.signal },
    );
    assert.equal(eventsRes.status, 200);
    const reader = eventsRes.body!.getReader();
    const chunk = await reader.read();
    controller.abort();
    assert.match(new TextDecoder().decode(chunk.value), /event: ready/);
  });
});
