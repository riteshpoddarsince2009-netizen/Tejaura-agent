import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  ConnectionHealth,
  ConnectionRecord,
  ConnectionStatus,
  ConnectionStore,
} from './connection-types.ts';

function toRecord(row: Record<string, unknown>): ConnectionRecord {
  return {
    connection_id: String(row.connection_id),
    owner_id: String(row.owner_id),
    service_id: String(row.service_id),
    display_name: String(row.display_name),
    endpoint: row.endpoint === null ? null : String(row.endpoint),
    secret_ref: String(row.secret_ref),
    status: row.status as ConnectionStatus,
    health: row.health as ConnectionHealth,
    scopes: JSON.parse(String(row.scopes_json)) as string[],
    owner_notes: row.owner_notes === null ? null : String(row.owner_notes),
    version: Number(row.version),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    last_validated_at:
      row.last_validated_at === null ? null : String(row.last_validated_at),
  };
}

export class SqliteConnectionStore implements ConnectionStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Connection store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createConnection(record: ConnectionRecord): ConnectionRecord {
    this.db
      .prepare(
        `INSERT INTO provider_connections (
          connection_id, owner_id, service_id, display_name, endpoint, secret_ref,
          status, health, scopes_json, owner_notes, version, created_at, updated_at,
          last_validated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.connection_id,
        record.owner_id,
        record.service_id,
        record.display_name,
        record.endpoint,
        record.secret_ref,
        record.status,
        record.health,
        JSON.stringify(record.scopes),
        record.owner_notes,
        record.version,
        record.created_at,
        record.updated_at,
        record.last_validated_at,
      );
    return record;
  }

  getConnection(connectionId: string, ownerId: string): ConnectionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM provider_connections
         WHERE connection_id = ? AND owner_id = ? AND status != 'deleted'`,
      )
      .get(connectionId, ownerId) as Record<string, unknown> | undefined;
    return row ? toRecord(row) : null;
  }

  getByService(serviceId: string, ownerId: string): ConnectionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM provider_connections
         WHERE service_id = ? AND owner_id = ? AND status = 'active'
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(serviceId, ownerId) as Record<string, unknown> | undefined;
    return row ? toRecord(row) : null;
  }

  listConnections(ownerId: string, limit = 50): ConnectionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM provider_connections
         WHERE owner_id = ? AND status != 'deleted'
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(ownerId, Math.max(1, Math.min(200, limit))) as Record<string, unknown>[];
    return rows.map(toRecord);
  }

  updateConnection(input: {
    connectionId: string;
    ownerId: string;
    status?: ConnectionStatus;
    health?: ConnectionHealth;
    scopes?: string[];
    endpoint?: string | null;
    ownerNotes?: string | null;
    lastValidatedAt?: string | null;
    updatedAt: string;
  }): ConnectionRecord | null {
    const current = this.getConnection(input.connectionId, input.ownerId);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE provider_connections
         SET status = ?, health = ?, scopes_json = ?, endpoint = ?, owner_notes = ?,
             last_validated_at = ?, updated_at = ?, version = version + 1
         WHERE connection_id = ? AND owner_id = ?`,
      )
      .run(
        input.status ?? current.status,
        input.health ?? current.health,
        JSON.stringify(input.scopes ?? current.scopes),
        input.endpoint === undefined ? current.endpoint : input.endpoint,
        input.ownerNotes === undefined ? current.owner_notes : input.ownerNotes,
        input.lastValidatedAt === undefined
          ? current.last_validated_at
          : input.lastValidatedAt,
        input.updatedAt,
        input.connectionId,
        input.ownerId,
      );
    return this.getConnection(input.connectionId, input.ownerId);
  }

  deleteConnection(connectionId: string, ownerId: string, updatedAt: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE provider_connections
         SET status = 'deleted', deleted_at = ?, updated_at = ?, version = version + 1
         WHERE connection_id = ? AND owner_id = ? AND status != 'deleted'`,
      )
      .run(updatedAt, updatedAt, connectionId, ownerId);
    return Number(result.changes) > 0;
  }
}
