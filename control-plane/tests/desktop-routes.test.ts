import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import express from 'express';

import { ApprovalService } from '../../core/approvals/index.ts';
import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import { DesktopCompanionService, SqliteDesktopStore } from '../desktop/index.ts';
import { DeviceService, SqliteDeviceStore, signDeviceRequest } from '../devices/index.ts';
import { registerDesktopRoutes } from '../server/desktop-routes.ts';
import type { VoiceService } from '../voice/index.ts';

const OWNER = 'owner_desktop_routes';
const cleanups: Array<() => void> = [];
const clock = () => new Date('2026-11-22T22:00:00.000Z');
let baseUrl = '';
let deviceId = '';
let privateKey: crypto.KeyObject;

async function call(
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

function signedHeaders(method: string, requestPath: string): Record<string, string> {
  const timestamp = '2026-11-22T22:00:00.000Z';
  const nonce = crypto.randomUUID();
  const signature = signDeviceRequest({
    private_key: privateKey,
    method,
    path: requestPath,
    timestamp,
    nonce,
  });
  return { 'x-tejaura-device': `${deviceId}:${timestamp}:${nonce}:${signature}` };
}

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-desktop-routes-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'desktop-routes.db');
  const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage(), clock });
  const deviceStore = new SqliteDeviceStore({ dbPath });
  const desktopStore = new SqliteDesktopStore({ dbPath });
  cleanups.push(() => desktopStore.close(), () => deviceStore.close());
  const devices = new DeviceService({ store: deviceStore, auditLogger, clock });
  const desktop = new DesktopCompanionService({
    store: desktopStore,
    auditLogger,
    approvals: new ApprovalService({ designatedOwnerId: OWNER, clock }),
    deviceLookup: (id, ownerId) => deviceStore.getDevice(id, ownerId),
    clock,
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { tejauraSession: unknown }).tejauraSession = {
      session_id: 'sess_desktop_routes',
      owner_id: OWNER,
      toPolicyActor: () => ({ id: OWNER, type: 'owner', trusted_autonomy_level: 'L4' }),
    };
    (req as unknown as { tejauraCorrelationId: string }).tejauraCorrelationId = 'corr_desktop_routes';
    next();
  });
  const voice = {
    health: async () => ({ ok: true, stt_configured: true, tts_configured: true }),
    transcribe: async () => ({ text: 'owner voice note' }),
    speak: async () => ({ audio_base64: 'AA==', mime_type: 'audio/wav' }),
  } as unknown as VoiceService;
  registerDesktopRoutes({
    app,
    requireOwnerAuth: () => (_req, _res, next) => next(),
    desktop,
    devices,
    voice,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test port.');
  baseUrl = `http://127.0.0.1:${address.port}`;
  cleanups.push(() => server.close());

  const pairing = await call('POST', '/api/v1/desktop/pairing-code', {});
  assert.equal(pairing.status, 200, JSON.stringify(pairing.json));
  const code = (pairing.json.data as { code: string }).code;
  const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  privateKey = keys.privateKey;
  const paired = await call('POST', '/api/v1/desktop/pair', {
    code,
    device_name: 'Owner MacBook',
    public_key: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  });
  assert.equal(paired.status, 201, JSON.stringify(paired.json));
  deviceId = (paired.json.data as { device: { device_id: string } }).device.device_id;
});

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe('Phase 22 desktop routes', () => {
  it('requires device signatures on desktop device routes', async () => {
    const response = await call('GET', '/api/v1/desktop/device/next');
    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'DESKTOP_DEVICE_AUTH_REQUIRED');
  });

  it('runs the owner write flow through signed desktop dispatch and result reporting', async () => {
    const started = await call('POST', '/api/v1/desktop/sessions', {
      device_id: deviceId,
      current_task: 'Update the owner note',
      steps: ['Preview', 'Approve', 'Confirm'],
    });
    assert.equal(started.status, 201, JSON.stringify(started.json));
    const session = (started.json.data as { session: { session_id: string } }).session;

    const preview = await call(
      'POST',
      `/api/v1/desktop/sessions/${session.session_id}/actions/preview`,
      {
        tool_name: 'desktop_file_write',
        title: 'Write the owner note',
        args: { path: 'notes/today.txt', content: 'Owner note' },
      },
    );
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    const previewData = preview.json.data as {
      preview: { requires_approval: boolean; requires_on_screen_confirm: boolean };
    };
    assert.equal(previewData.preview.requires_approval, true);
    assert.equal(previewData.preview.requires_on_screen_confirm, true);

    const created = await call('POST', `/api/v1/desktop/sessions/${session.session_id}/actions`, {
      tool_name: 'desktop_file_write',
      title: 'Write the owner note',
      args: { path: 'notes/today.txt', content: 'Owner note' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const action = (created.json.data as { action: { action_id: string; status: string } }).action;
    assert.equal(action.status, 'pending_owner');

    const approved = await call('POST', `/api/v1/desktop/actions/${action.action_id}/approve`, {
      reason: 'Owner reviewed the write preview',
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    assert.equal(
      (approved.json.data as { action: { status: string } }).action.status,
      'pending_confirm',
    );

    const confirmed = await call('POST', `/api/v1/desktop/actions/${action.action_id}/confirm`, {
      confirmed: true,
      evidence: ['Owner confirmed in the visible HUD'],
    });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.json));

    const next = await call(
      'GET',
      '/api/v1/desktop/device/next',
      undefined,
      signedHeaders('GET', '/api/v1/desktop/device/next'),
    );
    assert.equal(next.status, 200, JSON.stringify(next.json));
    const claimed = (next.json.data as { action: { action_id: string; status: string } | null }).action;
    assert.ok(claimed);
    assert.equal(claimed?.status, 'dispatched');

    const result = await call(
      'POST',
      `/api/v1/desktop/device/actions/${action.action_id}/result`,
      {
        status: 'completed',
        result: { bytes: 10 },
        evidence: ['notes/today.txt written'],
      },
      signedHeaders('POST', `/api/v1/desktop/device/actions/${action.action_id}/result`),
    );
    assert.equal(result.status, 200, JSON.stringify(result.json));
    assert.equal(
      (result.json.data as { action: { status: string } }).action.status,
      'completed',
    );

    const hud = await call('GET', `/api/v1/desktop/sessions/${session.session_id}/hud`);
    assert.equal(hud.status, 200, JSON.stringify(hud.json));
    const hudData = hud.json.data as {
      hud: { recording: boolean; current_task: string; recent_events: Array<{ event_type: string }> };
    };
    assert.equal(hudData.hud.recording, true);
    assert.equal(hudData.hud.current_task, 'Update the owner note');
    assert.ok(hudData.hud.recent_events.some((event) => event.event_type === 'action.result'));
  });

  it('exposes local voice only through signed device routes', async () => {
    const unauthorized = await call('GET', '/api/v1/desktop/device/voice/status');
    assert.equal(unauthorized.status, 401);

    const status = await call(
      'GET',
      '/api/v1/desktop/device/voice/status',
      undefined,
      signedHeaders('GET', '/api/v1/desktop/device/voice/status'),
    );
    assert.equal(status.status, 200, JSON.stringify(status.json));

    const spoken = await call(
      'POST',
      '/api/v1/desktop/device/voice/speak',
      { text: 'Good evening, Ritesh.' },
      signedHeaders('POST', '/api/v1/desktop/device/voice/speak'),
    );
    assert.equal(spoken.status, 200, JSON.stringify(spoken.json));
    assert.equal((spoken.json.data as { mime_type: string }).mime_type, 'audio/wav');

    const transcript = await call(
      'POST',
      '/api/v1/desktop/device/voice/transcribe',
      { audio_base64: 'AAAA'.repeat(8), mime_type: 'audio/webm' },
      signedHeaders('POST', '/api/v1/desktop/device/voice/transcribe'),
    );
    assert.equal(transcript.status, 200, JSON.stringify(transcript.json));
    assert.equal((transcript.json.data as { text: string }).text, 'owner voice note');
  });

  it('blocks a banking window over HTTP and stops the session with the emergency hotkey', async () => {
    const sessions = await call('GET', '/api/v1/desktop/sessions');
    const session = (sessions.json.data as { sessions: Array<{ session_id: string }> }).sessions[0];
    assert.ok(session);

    const blocked = await call(
      'POST',
      `/api/v1/desktop/sessions/${session.session_id}/actions`,
      {
        tool_name: 'desktop_open_app',
        title: 'Open the bank',
        args: { app_name: 'Banking app' },
      },
    );
    assert.equal(blocked.status, 403, JSON.stringify(blocked.json));
    assert.match(String(blocked.json.code), /^DESKTOP_SENSITIVE_TARGET/);

    const stopped = await call(
      'POST',
      `/api/v1/desktop/device/emergency-stop`,
      { session_id: session.session_id, reason: 'Owner pressed the emergency hotkey' },
      signedHeaders('POST', '/api/v1/desktop/device/emergency-stop'),
    );
    assert.equal(stopped.status, 200, JSON.stringify(stopped.json));
    assert.equal(
      (stopped.json.data as { session: { status: string } }).session.status,
      'stopped',
    );
  });
});
