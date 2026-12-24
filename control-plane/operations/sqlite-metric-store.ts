import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  MetricDefinitionRecord,
  MetricSampleRecord,
  MetricStore,
} from './metric-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Metric store requires a safe database path.');
  }
  return dbPath;
}

function toDefinition(row: Record<string, unknown>): MetricDefinitionRecord {
  return {
    metric_id: String(row.metric_id),
    owner_id: String(row.owner_id),
    key: String(row.key),
    name: String(row.name),
    unit: String(row.unit),
    description: String(row.description),
    source: String(row.source),
    window: String(row.window),
    direction: row.direction as MetricDefinitionRecord['direction'],
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toSample(row: Record<string, unknown>): MetricSampleRecord {
  return {
    sample_id: String(row.sample_id),
    metric_id: String(row.metric_id),
    owner_id: String(row.owner_id),
    value: Number(row.value),
    sample_window: String(row.sample_window),
    source: String(row.source),
    quality: row.quality as MetricSampleRecord['quality'],
    recorded_at: String(row.recorded_at),
    created_at: String(row.created_at),
  };
}

export class SqliteMetricStore implements MetricStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  upsertDefinition(definition: MetricDefinitionRecord): MetricDefinitionRecord {
    this.db
      .prepare(
        `INSERT INTO metric_definitions (
          metric_id, owner_id, key, name, unit, description, source, window,
          direction, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, key) DO UPDATE SET
          name = excluded.name,
          unit = excluded.unit,
          description = excluded.description,
          source = excluded.source,
          window = excluded.window,
          direction = excluded.direction,
          updated_at = excluded.updated_at`,
      )
      .run(
        definition.metric_id,
        definition.owner_id,
        definition.key,
        definition.name,
        definition.unit,
        definition.description,
        definition.source,
        definition.window,
        definition.direction,
        definition.created_at,
        definition.updated_at,
      );
    return this.getDefinition(definition.owner_id, definition.key)!;
  }

  getDefinition(ownerId: string, key: string): MetricDefinitionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM metric_definitions WHERE owner_id = ? AND key = ?')
      .get(ownerId, key) as Record<string, unknown> | undefined;
    return row ? toDefinition(row) : null;
  }

  listDefinitions(ownerId: string): MetricDefinitionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM metric_definitions WHERE owner_id = ? ORDER BY key ASC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toDefinition);
  }

  recordSample(sample: MetricSampleRecord): MetricSampleRecord {
    this.db
      .prepare(
        `INSERT INTO metric_samples (
          sample_id, metric_id, owner_id, value, sample_window, source,
          quality, recorded_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sample.sample_id,
        sample.metric_id,
        sample.owner_id,
        sample.value,
        sample.sample_window,
        sample.source,
        sample.quality,
        sample.recorded_at,
        sample.created_at,
      );
    const row = this.db
      .prepare('SELECT * FROM metric_samples WHERE sample_id = ?')
      .get(sample.sample_id) as Record<string, unknown> | undefined;
    return toSample(row!);
  }

  listSamples(params: {
    ownerId: string;
    metricId?: string;
    since?: string;
    limit?: number;
  }): MetricSampleRecord[] {
    const limit = Math.min(Math.max(params.limit ?? 100, 1), 1_000);
    const rows = this.db
      .prepare(
        `SELECT * FROM metric_samples
         WHERE owner_id = ?
           AND (? IS NULL OR metric_id = ?)
           AND (? IS NULL OR recorded_at >= ?)
         ORDER BY recorded_at DESC LIMIT ?`,
      )
      .all(
        params.ownerId,
        params.metricId ?? null,
        params.metricId ?? null,
        params.since ?? null,
        params.since ?? null,
        limit,
      ) as Record<string, unknown>[];
    return rows.map(sample => toSample(sample));
  }
}
