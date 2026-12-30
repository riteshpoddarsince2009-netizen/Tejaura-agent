import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  ConnectionService,
  SqliteConnectionStore,
  type HealthProber,
} from "../connections/index.ts";
import { DeviceService, SqliteDeviceStore, signDeviceRequest } from "../devices/index.ts";
import { SettingsService, SqliteSettingsStore } from "../settings/index.ts";

const OWNER = "owner_phase16";
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_phase16_owner",
};

const agentCtx = {
  actor: { id: "agent_phase16", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_phase16_agent",
};

function tempDb(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tejaura-${name}-`));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, `${name}.db`);
}

function auditLogger(): AuditLogger {
  return new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T18:00:00.000Z"),
  });
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 16 connections", () => {
  it("stores credentials in the vault and keeps only the secret_ref", async () => {
    const store = new SqliteConnectionStore({ dbPath: tempDb("connections") });
    cleanups.push(() => store.close());
    const written: Array<{ key: string; value: string }> = [];
    const service = new ConnectionService({
      store,
      auditLogger: auditLogger(),
      credentialWriter: {
        write: (entry) => {
          written.push({ key: entry.key, value: entry.value });
        },
      },
      clock: () => new Date("2026-11-22T18:00:00.000Z"),
    });
    const token = "ghp_phase16_plaintext_token";
    const created = await service.createConnection(ownerCtx, {
      service_id: "github",
      display_name: "GitHub owner account",
      credential: token,
      scopes: ["repo:read", "issues:write"],
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(written.length, 1);
    assert.equal(written[0].value, token);
    assert.equal(created.data.connection.secret_ref, written[0].key);
    assert.equal(JSON.stringify(created).includes(token), false);
    assert.equal(JSON.stringify(service.listConnections(ownerCtx)).includes(token), false);
  });

  it("fails closed for unknown services, missing credentials, and missing scopes", async () => {
    const store = new SqliteConnectionStore({ dbPath: tempDb("connections-fail") });
    cleanups.push(() => store.close());
    const service = new ConnectionService({ store, auditLogger: auditLogger() });
    const unknown = await service.createConnection(ownerCtx, {
      service_id: "not_a_service",
      display_name: "Unknown",
    });
    assert.equal(unknown.ok, false);
    if (unknown.ok) return;
    assert.equal(unknown.blocked_reason, "unknown_service");

    const missing = await service.createConnection(ownerCtx, {
      service_id: "github",
      display_name: "GitHub without a secret",
    });
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.equal(missing.blocked_reason, "missing_credential");

    const created = await service.createConnection(ownerCtx, {
      service_id: "github",
      display_name: "GitHub read only",
      secret_ref: "GITHUB_TOKEN",
      scopes: ["repo:read"],
    });
    assert.equal(created.ok, true);
    const denied = service.resolveForCall(ownerCtx, "github", ["issues:write"], "B");
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.blocked_reason, "missing_api_access");
  });

  it("keeps class C and D data on local model providers", async () => {
    const store = new SqliteConnectionStore({ dbPath: tempDb("connections-models") });
    cleanups.push(() => store.close());
    const service = new ConnectionService({ store, auditLogger: auditLogger() });
    await service.createConnection(ownerCtx, {
      service_id: "groq",
      display_name: "Groq external",
      secret_ref: "GROQ_API_KEY",
    });
    await service.createConnection(ownerCtx, {
      service_id: "ollama",
      display_name: "Ollama local",
    });
    const external = service.resolveModelProvider(ownerCtx, "groq", "C");
    assert.equal(external.ok, false);
    if (external.ok) return;
    assert.equal(external.blocked_reason, "data_class_blocked");
    const local = service.resolveModelProvider(ownerCtx, "ollama", "D");
    assert.equal(local.ok, true);
  });

  it("diffs scopes and requires the owner to approve them", async () => {
    const store = new SqliteConnectionStore({ dbPath: tempDb("connections-scopes") });
    cleanups.push(() => store.close());
    const service = new ConnectionService({ store, auditLogger: auditLogger() });
    const created = await service.createConnection(ownerCtx, {
      service_id: "github",
      display_name: "GitHub scope test",
      secret_ref: "GITHUB_TOKEN",
      scopes: ["repo:read"],
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const denied = service.approveScopes(agentCtx, created.data.connection.connection_id, [
      "repo:read",
      "repo:write",
    ]);
    assert.equal(denied.ok, false);
    const approved = service.approveScopes(ownerCtx, created.data.connection.connection_id, [
      "repo:read",
      "repo:write",
    ]);
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.deepEqual(approved.data.diff.added, ["repo:write"]);
    assert.deepEqual(approved.data.diff.removed, []);
  });

  it("records an invalid credential from the health probe", async () => {
    const store = new SqliteConnectionStore({ dbPath: tempDb("connections-health") });
    cleanups.push(() => store.close());
    const prober: HealthProber = {
      probe: async () => ({ health: "invalid", detail: "Credential rejected." }),
    };
    const service = new ConnectionService({
      store,
      auditLogger: auditLogger(),
      healthProber: prober,
    });
    const created = await service.createConnection(ownerCtx, {
      service_id: "github",
      display_name: "GitHub health",
      secret_ref: "GITHUB_TOKEN",
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const checked = await service.healthCheck(ownerCtx, created.data.connection.connection_id);
    assert.equal(checked.ok, true);
    if (!checked.ok) return;
    assert.equal(checked.data.connection.health, "invalid");
    const blocked = service.resolveForCall(ownerCtx, "github", ["repo:read"]);
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.blocked_reason, "missing_credential");
  });
});

describe("Phase 16 devices", () => {
  it("pairs a keypair, verifies a signed request, and rejects replay", () => {
    const store = new SqliteDeviceStore({ dbPath: tempDb("devices") });
    cleanups.push(() => store.close());
    const service = new DeviceService({
      store,
      auditLogger: auditLogger(),
      clock: () => new Date("2026-11-22T18:00:00.000Z"),
    });
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const codeResult = service.createPairingCode(ownerCtx);
    assert.equal(codeResult.ok, true);
    if (!codeResult.ok) return;
    const paired = service.pairDevice(ownerCtx, {
      code: codeResult.data.code,
      device_name: "Owner phone",
      public_key: publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    assert.equal(paired.ok, true);
    if (!paired.ok) return;
    const timestamp = "2026-11-22T18:00:00.000Z";
    const nonce = "nonce-1";
    const signature = signDeviceRequest({
      private_key: privateKey,
      method: "POST",
      path: "/api/missions",
      timestamp,
      nonce,
    });
    const verified = service.verifyRequest({
      device_id: paired.data.device.device_id,
      method: "POST",
      path: "/api/missions",
      timestamp,
      nonce,
      signature,
    });
    assert.equal(verified.ok, true);
    const replayed = service.verifyRequest({
      device_id: paired.data.device.device_id,
      method: "POST",
      path: "/api/missions",
      timestamp,
      nonce,
      signature,
    });
    assert.equal(replayed.ok, false);
    if (replayed.ok) return;
    assert.equal(replayed.code, "DEVICE_SIGNATURE_REPLAYED");
  });

  it("rejects a tampered signature and a revoked device", () => {
    const store = new SqliteDeviceStore({ dbPath: tempDb("devices-revoke") });
    cleanups.push(() => store.close());
    const service = new DeviceService({
      store,
      auditLogger: auditLogger(),
      clock: () => new Date("2026-11-22T18:00:00.000Z"),
    });
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const code = service.createPairingCode(ownerCtx);
    assert.equal(code.ok, true);
    if (!code.ok) return;
    const paired = service.pairDevice(ownerCtx, {
      code: code.data.code,
      device_name: "Owner tablet",
      public_key: publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    assert.equal(paired.ok, true);
    if (!paired.ok) return;
    const timestamp = "2026-11-22T18:00:00.000Z";
    const signature = signDeviceRequest({
      private_key: privateKey,
      method: "GET",
      path: "/api/status",
      timestamp,
      nonce: "nonce-tamper",
    });
    const tampered = service.verifyRequest({
      device_id: paired.data.device.device_id,
      method: "GET",
      path: "/api/other",
      timestamp,
      nonce: "nonce-tamper",
      signature,
    });
    assert.equal(tampered.ok, false);
    if (tampered.ok) return;
    assert.equal(tampered.code, "DEVICE_SIGNATURE_INVALID");
    assert.equal(service.revokeDevice(ownerCtx, paired.data.device.device_id).ok, true);
    const afterRevoke = service.verifyRequest({
      device_id: paired.data.device.device_id,
      method: "GET",
      path: "/api/status",
      timestamp,
      nonce: "nonce-revoked",
      signature,
    });
    assert.equal(afterRevoke.ok, false);
  });
});

describe("Phase 16 settings", () => {
  it("validates typed settings and audits updates", () => {
    const store = new SqliteSettingsStore({ dbPath: tempDb("settings") });
    cleanups.push(() => store.close());
    const service = new SettingsService({ store, auditLogger: auditLogger() });
    assert.equal(service.get(ownerCtx, "runtime.mode").ok, true);
    const updated = service.set(ownerCtx, "runtime.mode", "hybrid");
    assert.equal(updated.ok, true);
    const invalid = service.set(ownerCtx, "runtime.mode", "cloud");
    assert.equal(invalid.ok, false);
    if (invalid.ok) return;
    assert.equal(invalid.code, "INVALID_SETTING");
    const unknown = service.set(ownerCtx, "unknown.setting", true);
    assert.equal(unknown.ok, false);
    if (unknown.ok) return;
    assert.equal(unknown.code, "UNKNOWN_SETTING");
    const secret = service.set(ownerCtx, "github.api_key", "ghp_secret");
    assert.equal(secret.ok, false);
    if (secret.ok) return;
    assert.equal(secret.code, "SECRET_SETTING_DENIED");
    const agent = service.set(agentCtx, "runtime.mode", "local");
    assert.equal(agent.ok, false);
  });
});
