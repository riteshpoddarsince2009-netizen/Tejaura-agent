import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  TriggerDefinitionRecord,
  TriggerFireRecord,
  TriggerStore,
} from './trigger-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Trigger store requires a safe database path.');
  }
  return dbPath;
}

function parseJson<T>(value: unknown, fallback: T): T {
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

function toTrigger(row: Record<string, unknown>): TriggerDefinitionRecord {
  return {
    trigger_id: String(row.trigger_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    kind: row.kind as TriggerDefinitionRecord['kind'],
    cron_expression: row.cron_expression === null ? null : String(row.cron_expression),
    event_type: row.event_type === null ? null : String(row.event_type),
    filter: parseJson<Record<string, unknown>>(row.filter_json, {}),
    action: parseJson<Record<string, unknown>>(row.action_json, {}),
    enabled: Number(row.enabled) === 1,
    last_fired_at: row.last_fired_at === null ? null : String(row.last_fired_at),
    last_evaluated_at:
      row.last_evaluated_at === null || row.last_evaluated_at === undefined
        ? null
        : String(row.last_evaluated_at),
    last_missed_at:
      row.last_missed_at === null || row.last_missed_at === undefined
        ? null
        : String(row.last_missed_at),
    missed_count: Number(row.missed_count ?? 0),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toFire(row: Record<string, unknown>): TriggerFireRecord {
  return {
    fire_id: String(row.fire_id),
    trigger_id: String(row.trigger_id),
    slot_key: String(row.slot_key),
    fired_at: String(row.fired_at),
    outcome: String(row.outcome),
    detail: String(row.detail),
  };
}

export class SqliteTriggerStore implements TriggerStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createTrigger(trigger: TriggerDefinitionRecord): TriggerDefinitionRecord {
    this.db
      .prepare(
        `INSERT INTO trigger_definitions (
          trigger_id, owner_id, name, kind, cron_expression, event_type,
          filter_json, action_json, enabled, last_fired_at, last_evaluated_at,
          last_missed_at, missed_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trigger.trigger_id,
        trigger.owner_id,
        trigger.name,
        trigger.kind,
        trigger.cron_expression,
        trigger.event_type,
        JSON.stringify(trigger.filter),
        JSON.stringify(trigger.action),
        trigger.enabled ? 1 : 0,
        trigger.last_fired_at,
        trigger.last_evaluated_at,
        trigger.last_missed_at,
        trigger.missed_count,
        trigger.created_at,
        trigger.updated_at,
      );
    return this.getTrigger(trigger.trigger_id, trigger.owner_id)!;
  }

  getTrigger(triggerId: string, ownerId: string): TriggerDefinitionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM trigger_definitions WHERE trigger_id = ? AND owner_id = ?')
      .get(triggerId, ownerId) as Record<string, unknown> | undefined;
    return row ? toTrigger(row) : null;
  }

  listTriggers(ownerId: string): TriggerDefinitionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM trigger_definitions WHERE owner_id = ? ORDER BY name ASC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toTrigger);
  }

  listEnabledTriggers(): TriggerDefinitionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM trigger_definitions WHERE enabled = 1 ORDER BY name ASC')
      .all() as Record<string, unknown>[];
    return rows.map(toTrigger);
  }

  updateTrigger(params: {
    triggerId: string;
    ownerId: string;
    enabled?: boolean;
    lastFiredAt?: string | null;
    lastEvaluatedAt?: string | null;
    lastMissedAt?: string | null;
    missedCount?: number;
    updatedAt: string;
  }): TriggerDefinitionRecord | null {
    const existing = this.getTrigger(params.triggerId, params.ownerId);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE trigger_definitions SET enabled = ?, last_fired_at = ?,
          last_evaluated_at = ?, last_missed_at = ?, missed_count = ?, updated_at = ?
         WHERE trigger_id = ? AND owner_id = ?`,
      )
      .run(
        params.enabled === undefined ? (existing.enabled ? 1 : 0) : params.enabled ? 1 : 0,
        params.lastFiredAt === undefined ? existing.last_fired_at : params.lastFiredAt,
        params.lastEvaluatedAt === undefined
          ? existing.last_evaluated_at
          : params.lastEvaluatedAt,
        params.lastMissedAt === undefined ? existing.last_missed_at : params.lastMissedAt,
        params.missedCount === undefined ? existing.missed_count : params.missedCount,
        params.updatedAt,
        params.triggerId,
        params.ownerId,
      );
    return this.getTrigger(params.triggerId, params.ownerId);
  }

  getFire(triggerId: string, slotKey: string): TriggerFireRecord | null {
    const row = this.db
      .prepare('SELECT * FROM trigger_fires WHERE trigger_id = ? AND slot_key = ?')
      .get(triggerId, slotKey) as Record<string, unknown> | undefined;
    return row ? toFire(row) : null;
  }

  recordFire(fire: TriggerFireRecord): TriggerFireRecord {
    this.db
      .prepare(
        'INSERT INTO trigger_fires (fire_id, trigger_id, slot_key, fired_at, outcome, detail) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(fire.fire_id, fire.trigger_id, fire.slot_key, fire.fired_at, fire.outcome, fire.detail);
    return fire;
  }

  listFires(triggerId: string, limit = 50): TriggerFireRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM trigger_fires WHERE trigger_id = ? ORDER BY fired_at DESC LIMIT ?')
      .all(triggerId, Math.min(Math.max(limit, 1), 200)) as Record<string, unknown>[];
    return rows.map(toFire);
  }
}
