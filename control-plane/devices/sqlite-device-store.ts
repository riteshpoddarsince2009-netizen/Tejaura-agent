import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type { DeviceRecord, DeviceStore } from './device-types.ts';

function toDevice(row: Record<string, unknown>): DeviceRecord {
  return {
    device_id: String(row.device_id),
    owner_id: String(row.owner_id),
    device_name: String(row.device_name),
    public_key: String(row.public_key),
    status: row.status as DeviceRecord['status'],
    session_id: row.session_id === null ? null : String(row.session_id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    last_seen_at: row.last_seen_at === null ? null : String(row.last_seen_at),
    revoked_at: row.revoked_at === null ? null : String(row.revoked_at),
  };
}

export class SqliteDeviceStore implements DeviceStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Device store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createPairingCode(record: {
    code_hash: string;
    owner_id: string;
    expires_at: string;
    created_at: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO device_pairing_codes (code_hash, owner_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(record.code_hash, record.owner_id, record.expires_at, record.created_at);
  }

  getPairingCode(
    codeHash: string,
    ownerId: string,
  ): {
    code_hash: string;
    owner_id: string;
    expires_at: string;
    consumed_at: string | null;
  } | null {
    const row = this.db
      .prepare(
        `SELECT code_hash, owner_id, expires_at, consumed_at
         FROM device_pairing_codes WHERE code_hash = ? AND owner_id = ?`,
      )
      .get(codeHash, ownerId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      code_hash: String(row.code_hash),
      owner_id: String(row.owner_id),
      expires_at: String(row.expires_at),
      consumed_at: row.consumed_at === null ? null : String(row.consumed_at),
    };
  }

  getPairingCodeByHash(codeHash: string): {
    code_hash: string;
    owner_id: string;
    expires_at: string;
    consumed_at: string | null;
  } | null {
    const row = this.db
      .prepare(
        `SELECT code_hash, owner_id, expires_at, consumed_at
         FROM device_pairing_codes WHERE code_hash = ?`,
      )
      .get(codeHash) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      code_hash: String(row.code_hash),
      owner_id: String(row.owner_id),
      expires_at: String(row.expires_at),
      consumed_at: row.consumed_at === null ? null : String(row.consumed_at),
    };
  }

  consumePairingCode(input: {
    codeHash: string;
    ownerId: string;
    consumedAt: string;
  }): boolean {
    const result = this.db
      .prepare(
        `UPDATE device_pairing_codes SET consumed_at = ?
         WHERE code_hash = ? AND owner_id = ? AND consumed_at IS NULL`,
      )
      .run(input.consumedAt, input.codeHash, input.ownerId);
    return Number(result.changes) > 0;
  }

  createDevice(record: DeviceRecord): DeviceRecord {
    this.db
      .prepare(
        `INSERT INTO devices (
          device_id, owner_id, device_name, public_key, status, session_id,
          created_at, updated_at, last_seen_at, revoked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.device_id,
        record.owner_id,
        record.device_name,
        record.public_key,
        record.status,
        record.session_id,
        record.created_at,
        record.updated_at,
        record.last_seen_at,
        record.revoked_at,
      );
    return record;
  }

  getDevice(deviceId: string, ownerId: string): DeviceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM devices WHERE device_id = ? AND owner_id = ?')
      .get(deviceId, ownerId) as Record<string, unknown> | undefined;
    return row ? toDevice(row) : null;
  }

  getDeviceById(deviceId: string): DeviceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM devices WHERE device_id = ?')
      .get(deviceId) as Record<string, unknown> | undefined;
    return row ? toDevice(row) : null;
  }

  listDevices(ownerId: string, limit = 50): DeviceRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM devices WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(ownerId, Math.max(1, Math.min(200, limit))) as Record<string, unknown>[];
    return rows.map(toDevice);
  }

  revokeDevice(deviceId: string, ownerId: string, revokedAt: string): DeviceRecord | null {
    const result = this.db
      .prepare(
        `UPDATE devices
         SET status = 'revoked', revoked_at = ?, updated_at = ?
         WHERE device_id = ? AND owner_id = ? AND status = 'active'`,
      )
      .run(revokedAt, revokedAt, deviceId, ownerId);
    if (Number(result.changes) === 0) return null;
    return this.getDevice(deviceId, ownerId);
  }

  touchDevice(deviceId: string, seenAt: string): void {
    this.db
      .prepare('UPDATE devices SET last_seen_at = ? WHERE device_id = ?')
      .run(seenAt, deviceId);
  }
}
