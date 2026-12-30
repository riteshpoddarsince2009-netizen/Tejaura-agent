import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type { DeviceContext, DeviceOutcome, DeviceRecord, DeviceStore } from "./device-types.ts";

export interface DeviceServiceOptions {
  store: DeviceStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  pairingTtlMs?: number;
  maxClockSkewMs?: number;
}

export interface VerifyDeviceRequestInput {
  device_id: string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
  signature: string;
}

export function deviceSignaturePayload(input: {
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
}): string {
  return `${input.method.toUpperCase()}\n${input.path}\n${input.timestamp}\n${input.nonce}`;
}

export function signDeviceRequest(input: {
  private_key: crypto.KeyObject | string;
  method: string;
  path: string;
  timestamp: string;
  nonce: string;
}): string {
  return crypto
    .sign("sha256", Buffer.from(deviceSignaturePayload(input)), input.private_key)
    .toString("base64");
}

function hashPairingCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

export class DeviceService {
  private readonly store: DeviceStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly pairingTtlMs: number;
  private readonly maxClockSkewMs: number;
  private readonly seenNonces = new Map<string, number>();

  constructor(options: DeviceServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.pairingTtlMs = options.pairingTtlMs ?? 10 * 60_000;
    this.maxClockSkewMs = options.maxClockSkewMs ?? 5 * 60_000;
  }

  createPairingCode(ctx: DeviceContext): DeviceOutcome<{ code: string; expires_at: string }> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "OWNER_ONLY", error: "Only the owner can create a pairing code." };
    }
    const code = crypto.randomBytes(24).toString("base64url");
    const now = this.clock();
    const expiresAt = new Date(now.getTime() + this.pairingTtlMs).toISOString();
    this.store.createPairingCode({
      code_hash: hashPairingCode(code),
      owner_id: ctx.owner_id,
      expires_at: expiresAt,
      created_at: now.toISOString(),
    });
    this.audit(ctx, "device.pairing_code.created", "success", "pairing_code", {
      expires_at: expiresAt,
    });
    return { ok: true, data: { code, expires_at: expiresAt } };
  }

  pairDevice(
    ctx: DeviceContext,
    input: { code: string; device_name: string; public_key: string },
  ): DeviceOutcome<{ device: DeviceRecord }> {
    const code = typeof input.code === "string" ? input.code.trim() : "";
    const deviceName = typeof input.device_name === "string" ? input.device_name.trim() : "";
    if (!code || deviceName.length < 2 || deviceName.length > 120) {
      return { ok: false, code: "INVALID_PAIRING", error: "code and device_name are required." };
    }
    let publicKey: crypto.KeyObject;
    try {
      publicKey = crypto.createPublicKey(input.public_key);
    } catch {
      return {
        ok: false,
        code: "INVALID_PUBLIC_KEY",
        error: "public_key is not a valid public key.",
      };
    }
    if (
      publicKey.asymmetricKeyType !== "rsa" ||
      (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
    ) {
      return {
        ok: false,
        code: "INVALID_PUBLIC_KEY",
        error: "public_key must be RSA with at least 2048 bits.",
      };
    }
    const codeHash = hashPairingCode(code);
    const stored = this.store.getPairingCode(codeHash, ctx.owner_id);
    if (!stored) {
      return { ok: false, code: "PAIRING_CODE_INVALID", error: "Pairing code is invalid." };
    }
    if (stored.consumed_at) {
      return { ok: false, code: "PAIRING_CODE_CONSUMED", error: "Pairing code was already used." };
    }
    if (stored.expires_at < this.clock().toISOString()) {
      return { ok: false, code: "PAIRING_CODE_EXPIRED", error: "Pairing code expired." };
    }
    const consumed = this.store.consumePairingCode({
      codeHash,
      ownerId: ctx.owner_id,
      consumedAt: this.clock().toISOString(),
    });
    if (!consumed) {
      return { ok: false, code: "PAIRING_CODE_CONSUMED", error: "Pairing code was already used." };
    }
    const now = this.clock().toISOString();
    const device: DeviceRecord = {
      device_id: `dev_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      device_name: deviceName,
      public_key: publicKey.export({ type: "spki", format: "pem" }).toString(),
      status: "active",
      session_id: `ds_${crypto.randomUUID()}`,
      created_at: now,
      updated_at: now,
      last_seen_at: null,
      revoked_at: null,
    };
    this.store.createDevice(device);
    this.audit(ctx, "device.paired", "success", device.device_id, {
      device_name: device.device_name,
    });
    return { ok: true, data: { device } };
  }

  pairDeviceWithCode(input: {
    code: string;
    device_name: string;
    public_key: string;
  }): DeviceOutcome<{ device: DeviceRecord }> {
    const code = typeof input.code === "string" ? input.code.trim() : "";
    const deviceName = typeof input.device_name === "string" ? input.device_name.trim() : "";
    if (!code || deviceName.length < 2 || deviceName.length > 120) {
      return { ok: false, code: "INVALID_PAIRING", error: "code and device_name are required." };
    }
    let publicKey: crypto.KeyObject;
    try {
      publicKey = crypto.createPublicKey(input.public_key);
    } catch {
      return {
        ok: false,
        code: "INVALID_PUBLIC_KEY",
        error: "public_key is not a valid public key.",
      };
    }
    if (
      publicKey.asymmetricKeyType !== "rsa" ||
      (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
    ) {
      return {
        ok: false,
        code: "INVALID_PUBLIC_KEY",
        error: "public_key must be RSA with at least 2048 bits.",
      };
    }
    const codeHash = hashPairingCode(code);
    const stored = this.store.getPairingCodeByHash(codeHash);
    if (!stored) {
      return { ok: false, code: "PAIRING_CODE_INVALID", error: "Pairing code is invalid." };
    }
    if (stored.consumed_at) {
      return { ok: false, code: "PAIRING_CODE_CONSUMED", error: "Pairing code was already used." };
    }
    if (stored.expires_at < this.clock().toISOString()) {
      return { ok: false, code: "PAIRING_CODE_EXPIRED", error: "Pairing code expired." };
    }
    const consumed = this.store.consumePairingCode({
      codeHash,
      ownerId: stored.owner_id,
      consumedAt: this.clock().toISOString(),
    });
    if (!consumed) {
      return { ok: false, code: "PAIRING_CODE_CONSUMED", error: "Pairing code was already used." };
    }
    const now = this.clock().toISOString();
    const device: DeviceRecord = {
      device_id: `dev_${crypto.randomUUID()}`,
      owner_id: stored.owner_id,
      device_name: deviceName,
      public_key: publicKey.export({ type: "spki", format: "pem" }).toString(),
      status: "active",
      session_id: `ds_${crypto.randomUUID()}`,
      created_at: now,
      updated_at: now,
      last_seen_at: null,
      revoked_at: null,
    };
    this.store.createDevice(device);
    this.audit(
      {
        actor: { id: "device_pairing", type: "system" },
        owner_id: stored.owner_id,
        correlation_id: `corr_device_pair_${device.device_id}`,
      },
      "device.paired",
      "success",
      device.device_id,
      { device_name: device.device_name, pairing_channel: "phone_agent" },
    );
    return { ok: true, data: { device } };
  }

  listDevices(ctx: DeviceContext, limit = 50): DeviceRecord[] {
    return this.store.listDevices(ctx.owner_id, limit);
  }

  getDevice(ctx: DeviceContext, deviceId: string): DeviceOutcome<{ device: DeviceRecord }> {
    const device = this.store.getDevice(deviceId, ctx.owner_id);
    if (!device) return { ok: false, code: "DEVICE_NOT_FOUND", error: "Device not found." };
    return { ok: true, data: { device } };
  }

  revokeDevice(ctx: DeviceContext, deviceId: string): DeviceOutcome<{ device: DeviceRecord }> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "OWNER_ONLY", error: "Only the owner can revoke a device." };
    }
    const device = this.store.revokeDevice(deviceId, ctx.owner_id, this.clock().toISOString());
    if (!device) return { ok: false, code: "DEVICE_NOT_FOUND", error: "Device not found." };
    this.audit(ctx, "device.revoked", "success", deviceId, {});
    return { ok: true, data: { device } };
  }

  createPairing(ctx: DeviceContext): DeviceOutcome<{ code: string; expires_at: string }> {
    return this.createPairingCode(ctx);
  }

  pair(
    ctx: DeviceContext,
    input: { code: string; device_name: string; public_key: string },
  ): DeviceOutcome<{ device: DeviceRecord }> {
    return this.pairDevice(ctx, input);
  }

  pairWithCode(input: {
    code: string;
    device_name: string;
    public_key: string;
  }): DeviceOutcome<{ device: DeviceRecord }> {
    return this.pairDeviceWithCode(input);
  }

  verify(input: VerifyDeviceRequestInput): DeviceOutcome<{ device: DeviceRecord }> {
    return this.verifyRequest(input);
  }

  verifyRequest(input: VerifyDeviceRequestInput): DeviceOutcome<{ device: DeviceRecord }> {
    const device = this.store.getDeviceById(input.device_id);
    if (!device || device.status !== "active") {
      return { ok: false, code: "DEVICE_NOT_FOUND", error: "Device is not active." };
    }
    const timestampMs = Date.parse(input.timestamp);
    if (!Number.isFinite(timestampMs)) {
      return { ok: false, code: "DEVICE_SIGNATURE_INVALID", error: "Invalid request timestamp." };
    }
    if (Math.abs(this.clock().getTime() - timestampMs) > this.maxClockSkewMs) {
      return {
        ok: false,
        code: "DEVICE_SIGNATURE_EXPIRED",
        error: "Request timestamp is outside the allowed window.",
      };
    }
    const nonceKey = `${input.device_id}:${input.nonce}`;
    this.pruneNonces();
    if (this.seenNonces.has(nonceKey)) {
      return {
        ok: false,
        code: "DEVICE_SIGNATURE_REPLAYED",
        error: "Request nonce was already used.",
      };
    }
    let valid = false;
    try {
      valid = crypto.verify(
        "sha256",
        Buffer.from(deviceSignaturePayload(input)),
        crypto.createPublicKey(device.public_key),
        Buffer.from(input.signature, "base64"),
      );
    } catch {
      valid = false;
    }
    if (!valid) {
      return { ok: false, code: "DEVICE_SIGNATURE_INVALID", error: "Device signature is invalid." };
    }
    this.seenNonces.set(nonceKey, this.clock().getTime());
    this.store.touchDevice(device.device_id, this.clock().toISOString());
    return { ok: true, data: { device } };
  }

  verifyDeviceHeader(
    header: string,
    method: string,
    path: string,
  ): DeviceOutcome<{ device: DeviceRecord }> {
    const first = header.indexOf(":");
    const last = header.lastIndexOf(":");
    if (first <= 0 || last <= first) {
      return { ok: false, code: "DEVICE_SIGNATURE_INVALID", error: "Malformed device header." };
    }
    const deviceId = header.slice(0, first);
    const signature = header.slice(last + 1);
    const middle = header.slice(first + 1, last);
    const nonceSeparator = middle.lastIndexOf(":");
    if (nonceSeparator <= 0) {
      return { ok: false, code: "DEVICE_SIGNATURE_INVALID", error: "Malformed device header." };
    }
    const timestamp = middle.slice(0, nonceSeparator);
    const nonce = middle.slice(nonceSeparator + 1);
    return this.verifyRequest({ device_id: deviceId, method, path, timestamp, nonce, signature });
  }

  private pruneNonces(): void {
    const cutoff = this.clock().getTime() - this.maxClockSkewMs * 2;
    for (const [key, seenAt] of this.seenNonces) {
      if (seenAt < cutoff) this.seenNonces.delete(key);
    }
  }

  private audit(
    ctx: DeviceContext,
    eventType: string,
    outcome: "success" | "failure" | "denied",
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "device",
      resource_id: resourceId,
      action: "device:manage",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
