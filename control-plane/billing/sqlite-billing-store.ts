import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/index.ts';
import type {
  BillingCurrency,
  BillingIntentRecord,
  BillingIntentStatus,
  BillingStore,
} from './billing-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (dbPath === ':memory:') return dbPath;
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0) {
    throw new Error('Billing database path must be a non-empty path.');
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
    throw new Error('Refusing to place the billing database in a web-served directory.');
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

function toIntent(row: Record<string, unknown>): BillingIntentRecord {
  return {
    intent_id: String(row.intent_id),
    owner_id: String(row.owner_id),
    amount_minor: Number(row.amount_minor),
    currency: String(row.currency) as BillingCurrency,
    vendor: String(row.vendor),
    purpose: String(row.purpose),
    status: String(row.status) as BillingIntentStatus,
    client_request_id:
      row.client_request_id === null ? null : String(row.client_request_id),
    approval_id: row.approval_id === null ? null : String(row.approval_id),
    metadata: parseMetadata(String(row.metadata_json)),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteBillingStore implements BillingStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  create(record: BillingIntentRecord): BillingIntentRecord {
    this.db
      .prepare(
        `INSERT INTO billing_intents
          (intent_id, owner_id, amount_minor, currency, vendor, purpose, status,
           client_request_id, approval_id, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.intent_id,
        record.owner_id,
        record.amount_minor,
        record.currency,
        record.vendor,
        record.purpose,
        record.status,
        record.client_request_id,
        record.approval_id,
        JSON.stringify(record.metadata),
        record.created_at,
        record.updated_at,
      );
    return record;
  }

  get(intentId: string, ownerId: string): BillingIntentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM billing_intents WHERE intent_id = ? AND owner_id = ?')
      .get(intentId, ownerId) as Record<string, unknown> | undefined;
    return row ? toIntent(row) : null;
  }

  getByClientRequestId(
    ownerId: string,
    clientRequestId: string,
  ): BillingIntentRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM billing_intents WHERE owner_id = ? AND client_request_id = ?',
      )
      .get(ownerId, clientRequestId) as Record<string, unknown> | undefined;
    return row ? toIntent(row) : null;
  }

  list(ownerId: string, limit = 50): BillingIntentRecord[] {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const rows = this.db
      .prepare(
        `SELECT * FROM billing_intents
         WHERE owner_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(ownerId, bounded) as Array<Record<string, unknown>>;
    return rows.map(toIntent);
  }

  updateStatus(
    intentId: string,
    ownerId: string,
    status: BillingIntentStatus,
    updatedAt: string,
  ): BillingIntentRecord | null {
    this.db
      .prepare(
        `UPDATE billing_intents
         SET status = ?, updated_at = ?
         WHERE intent_id = ? AND owner_id = ?`,
      )
      .run(status, updatedAt, intentId, ownerId);
    return this.get(intentId, ownerId);
  }
}
