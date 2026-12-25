import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  ConnectorBindingRecord,
  ConnectorKind,
  ConnectorStore,
} from './connector-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Connector store requires a safe database path.');
  }
  return dbPath;
}

function toBinding(row: Record<string, unknown>): ConnectorBindingRecord {
  return {
    binding_id: String(row.binding_id),
    owner_id: String(row.owner_id),
    connector: row.connector as ConnectorKind,
    external_chat_id: String(row.external_chat_id),
    status: row.status as ConnectorBindingRecord['status'],
    binding_code_hash: row.binding_code_hash === null ? null : String(row.binding_code_hash),
    binding_code_used: Number(row.binding_code_used) === 1,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteConnectorStore implements ConnectorStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createBinding(binding: ConnectorBindingRecord): ConnectorBindingRecord {
    this.db
      .prepare(
        `INSERT INTO connector_bindings (
          binding_id, owner_id, connector, external_chat_id, status,
          binding_code_hash, binding_code_used, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(connector, external_chat_id) DO UPDATE SET
          owner_id = excluded.owner_id,
          status = excluded.status,
          binding_code_hash = excluded.binding_code_hash,
          binding_code_used = excluded.binding_code_used,
          updated_at = excluded.updated_at`,
      )
      .run(
        binding.binding_id,
        binding.owner_id,
        binding.connector,
        binding.external_chat_id,
        binding.status,
        binding.binding_code_hash,
        binding.binding_code_used ? 1 : 0,
        binding.created_at,
        binding.updated_at,
      );
    return this.getBinding(binding.connector, binding.external_chat_id)!;
  }

  getBinding(connector: ConnectorKind, externalChatId: string): ConnectorBindingRecord | null {
    const row = this.db
      .prepare('SELECT * FROM connector_bindings WHERE connector = ? AND external_chat_id = ?')
      .get(connector, externalChatId) as Record<string, unknown> | undefined;
    return row ? toBinding(row) : null;
  }

  listBindings(ownerId: string): ConnectorBindingRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM connector_bindings WHERE owner_id = ? ORDER BY created_at DESC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toBinding);
  }

  revokeBinding(
    connector: ConnectorKind,
    externalChatId: string,
    updatedAt: string,
  ): ConnectorBindingRecord | null {
    this.db
      .prepare(
        "UPDATE connector_bindings SET status = 'revoked', updated_at = ? WHERE connector = ? AND external_chat_id = ?",
      )
      .run(updatedAt, connector, externalChatId);
    return this.getBinding(connector, externalChatId);
  }
}
