import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type { SettingRecord, SettingsStore, SettingValue } from './settings-types.ts';

function toRecord(row: Record<string, unknown>): SettingRecord {
  return {
    key: String(row.setting_key),
    value: JSON.parse(String(row.setting_value_json)) as SettingValue,
    version: Number(row.version),
    updated_at: String(row.updated_at),
  };
}

export class SqliteSettingsStore implements SettingsStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Settings store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  list(ownerId: string): SettingRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM settings WHERE owner_id = ? ORDER BY setting_key ASC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toRecord);
  }

  get(ownerId: string, key: string): SettingRecord | null {
    const row = this.db
      .prepare('SELECT * FROM settings WHERE owner_id = ? AND setting_key = ?')
      .get(ownerId, key) as Record<string, unknown> | undefined;
    return row ? toRecord(row) : null;
  }

  set(input: {
    ownerId: string;
    key: string;
    value: SettingValue;
    updatedAt: string;
  }): SettingRecord {
    this.db
      .prepare(
        `INSERT INTO settings (owner_id, setting_key, setting_value_json, version, updated_at)
         VALUES (?, ?, ?, 1, ?)
         ON CONFLICT (owner_id, setting_key) DO UPDATE SET
           setting_value_json = excluded.setting_value_json,
           version = settings.version + 1,
           updated_at = excluded.updated_at`,
      )
      .run(input.ownerId, input.key, JSON.stringify(input.value), input.updatedAt);
    return this.get(input.ownerId, input.key)!;
  }

  reset(ownerId: string, key: string): boolean {
    const result = this.db
      .prepare('DELETE FROM settings WHERE owner_id = ? AND setting_key = ?')
      .run(ownerId, key);
    return Number(result.changes) > 0;
  }
}
