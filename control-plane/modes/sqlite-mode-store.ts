import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  OperatingModeId,
  OperatingModeState,
  OperatingModeStore,
} from './mode-types.ts';

export class SqliteOperatingModeStore implements OperatingModeStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Operating mode store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  get(ownerId: string): OperatingModeState | null {
    const row = this.db
      .prepare('SELECT * FROM operating_modes WHERE owner_id = ?')
      .get(ownerId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      owner_id: String(row.owner_id),
      mode_id: String(row.mode_id) as OperatingModeId,
      activated_at: String(row.activated_at),
      updated_at: String(row.updated_at),
    };
  }

  set(state: OperatingModeState): OperatingModeState {
    this.db
      .prepare(
        `INSERT INTO operating_modes (owner_id, mode_id, activated_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (owner_id) DO UPDATE SET
           mode_id = excluded.mode_id,
           activated_at = excluded.activated_at,
           updated_at = excluded.updated_at`,
      )
      .run(state.owner_id, state.mode_id, state.activated_at, state.updated_at);
    return this.get(state.owner_id)!;
  }
}
