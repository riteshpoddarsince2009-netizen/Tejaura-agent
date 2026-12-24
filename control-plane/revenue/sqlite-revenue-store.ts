import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/index.ts';
import type {
  RevenueEventRecord,
  RevenueProvider,
  RevenueStore,
  RevenueSummary,
} from './revenue-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (dbPath === ':memory:') return dbPath;
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0) {
    throw new Error('Revenue database path must be a non-empty path.');
  }
  const resolved = path.resolve(dbPath);
  const segments = path
    .dirname(resolved)
    .split(path.sep)
    .map((segment) => segment.toLowerCase())
    .filter(Boolean);
  if (
    segments.some((segment) =>
      ['public', 'dist', 'build', 'src', 'static', 'www'].includes(segment),
    )
  ) {
    throw new Error('Refusing to place the revenue database in a web-served directory.');
  }
  return resolved;
}

function parseMetadata(value: string): Record<string, string | number | boolean> {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, string | number | boolean> = {};
    for (const [key, item] of Object.entries(parsed)) {
      if (
        typeof item === 'string' ||
        typeof item === 'number' ||
        typeof item === 'boolean'
      ) {
        clean[key] = item;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function toEvent(row: Record<string, unknown>): RevenueEventRecord {
  return {
    event_id: String(row.event_id),
    owner_id: String(row.owner_id),
    provider: String(row.provider) as RevenueEventRecord['provider'],
    event_type: String(row.event_type) as RevenueEventRecord['event_type'],
    amount_minor: Number(row.amount_minor),
    currency: String(row.currency),
    status: String(row.status) as RevenueEventRecord['status'],
    external_id: String(row.external_id),
    description: String(row.description),
    metadata: parseMetadata(String(row.metadata_json)),
    occurred_at: String(row.occurred_at),
    created_at: String(row.created_at),
  };
}

export class SqliteRevenueStore implements RevenueStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  create(record: RevenueEventRecord): RevenueEventRecord {
    this.db
      .prepare(
        `INSERT INTO revenue_events
          (event_id, owner_id, provider, event_type, amount_minor, currency,
           status, external_id, description, metadata_json, occurred_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id, provider, external_id) DO NOTHING`,
      )
      .run(
        record.event_id,
        record.owner_id,
        record.provider,
        record.event_type,
        record.amount_minor,
        record.currency,
        record.status,
        record.external_id,
        record.description,
        JSON.stringify(record.metadata),
        record.occurred_at,
        record.created_at,
      );
    return this.getByExternalId(record.owner_id, record.provider, record.external_id)!;
  }

  getByExternalId(
    ownerId: string,
    provider: RevenueProvider,
    externalId: string,
  ): RevenueEventRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM revenue_events
         WHERE owner_id = ? AND provider = ? AND external_id = ?`,
      )
      .get(ownerId, provider, externalId) as Record<string, unknown> | undefined;
    return row ? toEvent(row) : null;
  }

  list(ownerId: string, limit: number): RevenueEventRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM revenue_events
         WHERE owner_id = ?
         ORDER BY occurred_at DESC, created_at DESC
         LIMIT ?`,
      )
      .all(ownerId, limit) as Record<string, unknown>[];
    return rows.map(toEvent);
  }

  summarize(ownerId: string): RevenueSummary {
    const rows = this.db
      .prepare(
        `SELECT currency, SUM(amount_minor) AS total, COUNT(*) AS count
         FROM revenue_events
         WHERE owner_id = ?
           AND event_type IN ('payment_received', 'subscription_payment')
           AND status = 'received'
         GROUP BY currency
         ORDER BY total DESC`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;
    const byCurrency = rows.map((row) => ({
      currency: String(row.currency),
      total_received_minor: Number(row.total ?? 0),
      payment_count: Number(row.count ?? 0),
    }));
    const last = this.db
      .prepare(
        `SELECT occurred_at FROM revenue_events
         WHERE owner_id = ?
           AND event_type IN ('payment_received', 'subscription_payment')
           AND status = 'received'
         ORDER BY occurred_at DESC
         LIMIT 1`,
      )
      .get(ownerId) as Record<string, unknown> | undefined;
    const primary = byCurrency[0] ?? null;
    return {
      total_received_minor: primary?.total_received_minor ?? 0,
      payment_count: byCurrency.reduce((sum, item) => sum + item.payment_count, 0),
      currency: primary?.currency ?? null,
      by_currency: byCurrency,
      last_payment_at: last ? String(last.occurred_at) : null,
    };
  }
}
