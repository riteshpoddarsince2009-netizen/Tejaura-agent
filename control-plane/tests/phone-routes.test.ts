import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import express from "express";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { DeviceService, SqliteDeviceStore, signDeviceRequest } from "../devices/index.ts";
import { PhoneAgentService, SqlitePhoneStore } from "../phone/index.ts";
import { registerPhoneRoutes } from "../server/phone-routes.ts";

const OWNER = "owner_phone_routes";
const cleanups: Array<() => void> = [];
let baseUrl = "";
let deviceId = "";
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
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

function signedHeaders(method: string, path: string): Record<string, string> {
  const timestamp = "2026-11-22T21:00:00.000Z";
  const nonce = crypto.randomUUID();
  const signature = signDeviceRequest({
    private_key: privateKey,
    method,
    path,
    timestamp,
    nonce,
  });
  return { "x-tejaura-device": `${deviceId}:${timestamp}:${nonce}:${signature}` };
}

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-phone-routes-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "phone-routes.db");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  const deviceStore = new SqliteDeviceStore({ dbPath });
  const phoneStore = new SqlitePhoneStore({ dbPath });
  cleanups.push(
    () => phoneStore.close(),
    () => deviceStore.close(),
  );
  const devices = new DeviceService({
    store: deviceStore,
    auditLogger,
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  const phone = new PhoneAgentService({
    store: phoneStore,
    auditLogger,
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
    deviceLookup: (id, ownerId) => deviceStore.getDevice(id, ownerId),
  });

  const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  privateKey = keys.privateKey;
  const ownerCtx = {
    actor: { id: OWNER, type: "owner" as const },
    owner_id: OWNER,
    correlation_id: "corr_phone_routes_owner",
  };
  const pairing = devices.createPairingCode(ownerCtx);
  if (!pairing.ok) throw new Error(pairing.error);
  const paired = devices.pairDevice(ownerCtx, {
    code: pairing.data.code,
    device_name: "Owner Pixel",
    public_key: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  });
  if (!paired.ok) throw new Error(paired.error);
  deviceId = paired.data.device.device_id;

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { tejauraSession: unknown }).tejauraSession = {
      session_id: "sess_phone_routes",
      owner_id: OWNER,
      toPolicyActor: () => ({ id: OWNER, type: "owner", trusted_autonomy_level: "L4" }),
    };
    (req as unknown as { tejauraCorrelationId: string }).tejauraCorrelationId = "corr_phone_routes";
    next();
  });
  registerPhoneRoutes({
    app,
    requireOwnerAuth: () => (_req, _res, next) => next(),
    phone,
    devices,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port.");
  baseUrl = `http://127.0.0.1:${address.port}`;
  cleanups.push(() => server.close());
});

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 19 phone routes", () => {
  it("requires device signatures on device routes", async () => {
    const response = await call("GET", "/api/v1/phone/device/next");
    assert.equal(response.status, 401);
    assert.equal(response.json.code, "PHONE_DEVICE_AUTH_REQUIRED");
  });

  it("reports health from the paired device", async () => {
    const response = await call(
      "POST",
      "/api/v1/phone/device/health",
      {
        app_version: "1.0.0",
        android_version: "15",
        accessibility_enabled: true,
        notification_access: true,
        screenshot_capable: true,
      },
      signedHeaders("POST", "/api/v1/phone/device/health"),
    );
    assert.equal(response.status, 200, JSON.stringify(response.json));
    const data = response.json.data as { health: { status: string } };
    assert.equal(data.health.status, "healthy");
  });

  it("creates a preview, waits for owner approval, and dispatches to the device", async () => {
    const preview = await call("POST", "/api/v1/phone/actions/preview", {
      device_id: deviceId,
      action_type: "navigate_ui",
      app_package: "com.example.notes",
      title: "Tap search",
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    const previewData = preview.json.data as {
      preview: { requires_confirmation: boolean; text: string };
    };
    assert.equal(previewData.preview.requires_confirmation, true);
    assert.match(previewData.preview.text, /Tap search/);

    const created = await call("POST", "/api/v1/phone/actions", {
      device_id: deviceId,
      action_type: "navigate_ui",
      app_package: "com.example.notes",
      title: "Tap search",
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const action = (created.json.data as { action: { action_id: string; status: string } }).action;
    assert.equal(action.status, "pending_owner");

    const approved = await call("POST", `/api/v1/phone/actions/${action.action_id}/approve`, {
      reason: "Owner approved after preview",
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));

    const claimed = await call(
      "GET",
      "/api/v1/phone/device/next",
      undefined,
      signedHeaders("GET", "/api/v1/phone/device/next"),
    );
    assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
    const claimedAction = (claimed.json.data as { action: { action_id: string; status: string } })
      .action;
    assert.equal(claimedAction.action_id, action.action_id);
    assert.equal(claimedAction.status, "dispatched");

    const completed = await call(
      "POST",
      `/api/v1/phone/device/actions/${action.action_id}/result`,
      {
        status: "completed",
        result: { screen: "search" },
        screenshot: {
          sha256: "c".repeat(64),
          storage_ref: "phone-evidence/owner-pixel/search.png",
          captured_at: "2026-11-22T21:00:01.000Z",
        },
      },
      signedHeaders("POST", `/api/v1/phone/device/actions/${action.action_id}/result`),
    );
    assert.equal(completed.status, 200, JSON.stringify(completed.json));

    const read = await call("GET", `/api/v1/phone/actions/${action.action_id}`);
    assert.equal(read.status, 200);
    const readAction = (read.json.data as { action: { status: string; evidence: unknown[] } })
      .action;
    assert.equal(readAction.status, "completed");
    assert.equal(readAction.evidence.length, 1);
  });

  it("rejects forbidden actions with a specific HTTP code", async () => {
    const response = await call("POST", "/api/v1/phone/actions", {
      device_id: deviceId,
      action_type: "read_notification",
      title: "Read OTP code",
    });
    assert.equal(response.status, 403);
    assert.equal(response.json.code, "PHONE_OTP_FORBIDDEN");
  });

  it("creates, approves, and runs a routine through the API", async () => {
    const created = await call("POST", "/api/v1/phone/routines", {
      name: "Check order status",
      steps: [
        { action_type: "open_app", app_package: "com.example.store", title: "Open the store app" },
        { action_type: "read_notification", title: "Read order notification" },
      ],
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const routine = (created.json.data as { routine: { routine_id: string; status: string } })
      .routine;
    assert.equal(routine.status, "draft");

    const approved = await call("POST", `/api/v1/phone/routines/${routine.routine_id}/approve`);
    assert.equal(approved.status, 200, JSON.stringify(approved.json));

    const run = await call("POST", `/api/v1/phone/routines/${routine.routine_id}/run`, {
      device_id: deviceId,
    });
    assert.equal(run.status, 201, JSON.stringify(run.json));
    const action = (run.json.data as { action: { action_id: string; status: string } }).action;
    assert.equal(action.status, "pending_owner");

    const denied = await call("POST", `/api/v1/phone/actions/${action.action_id}/deny`, {
      reason: "Owner does not want this routine now",
    });
    assert.equal(denied.status, 200, JSON.stringify(denied.json));
    const read = await call("GET", `/api/v1/phone/actions/${action.action_id}`);
    assert.equal(read.status, 200);
    assert.equal((read.json.data as { action: { status: string } }).action.status, "denied");
  });
});
