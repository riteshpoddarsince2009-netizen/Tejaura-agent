import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/index.ts';
import type {
  BusinessBriefContent,
  BusinessBriefRecord,
  BusinessBriefStatus,
  BusinessBriefStore,
  BusinessProductRecord,
} from './business-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (dbPath === ':memory:') return dbPath;
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0) {
    throw new Error('Business database path must be a non-empty path.');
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
    throw new Error('Refusing to place the business database in a web-served directory.');
  }
  return resolved;
}

function parseContent(value: string): BusinessBriefContent {
  const parsed = JSON.parse(value) as Partial<BusinessBriefContent>;
  return {
    positioning: String(parsed.positioning ?? ''),
    offer: String(parsed.offer ?? ''),
    pricing: String(parsed.pricing ?? ''),
    ideal_customer: String(parsed.ideal_customer ?? ''),
    differentiators: String(parsed.differentiators ?? ''),
    tone_rules: String(parsed.tone_rules ?? ''),
    banned_claims: Array.isArray(parsed.banned_claims)
      ? parsed.banned_claims.filter((item): item is string => typeof item === 'string')
      : [],
    channels: Array.isArray(parsed.channels)
      ? parsed.channels.filter((item): item is string => typeof item === 'string')
      : [],
    posting_cadence: String(parsed.posting_cadence ?? ''),
    kpi_targets: Array.isArray(parsed.kpi_targets)
      ? parsed.kpi_targets.filter((item): item is string => typeof item === 'string')
      : [],
    escalation_rules: String(parsed.escalation_rules ?? ''),
    refund_policy: String(parsed.refund_policy ?? ''),
    shipping_policy: String(parsed.shipping_policy ?? ''),
    legal_policy: String(parsed.legal_policy ?? ''),
  };
}

function rowToBrief(row: Record<string, unknown>): BusinessBriefRecord {
  return {
    brief_id: String(row.brief_id),
    owner_id: String(row.owner_id),
    product_id: (row.product_id as string | null) ?? null,
    version: Number(row.version),
    status: String(row.status) as BusinessBriefStatus,
    ...parseContent(String(row.content_json)),
    approved_at: (row.approved_at as string | null) ?? null,
    approved_by: (row.approved_by as string | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function rowToProduct(row: Record<string, unknown>): BusinessProductRecord {
  return {
    product_id: String(row.product_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    description: String(row.description),
    status: row.status as BusinessProductRecord['status'],
    version: Number(row.version),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteBusinessStore implements BusinessBriefStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createBrief(record: BusinessBriefRecord): BusinessBriefRecord {
    const content: BusinessBriefContent = {
      positioning: record.positioning,
      offer: record.offer,
      pricing: record.pricing,
      ideal_customer: record.ideal_customer,
      differentiators: record.differentiators,
      tone_rules: record.tone_rules,
      banned_claims: record.banned_claims,
      channels: record.channels,
      posting_cadence: record.posting_cadence,
      kpi_targets: record.kpi_targets,
      escalation_rules: record.escalation_rules,
      refund_policy: record.refund_policy,
      shipping_policy: record.shipping_policy,
      legal_policy: record.legal_policy,
    };
    this.db
      .prepare(
        `INSERT INTO business_briefs
          (brief_id, owner_id, product_id, version, status, content_json,
           approved_at, approved_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.brief_id,
        record.owner_id,
        record.product_id,
        record.version,
        record.status,
        JSON.stringify(content),
        record.approved_at,
        record.approved_by,
        record.created_at,
        record.updated_at,
      );
    return record;
  }

  getBrief(briefId: string, ownerId: string): BusinessBriefRecord | null {
    const row = this.db
      .prepare('SELECT * FROM business_briefs WHERE brief_id = ? AND owner_id = ?')
      .get(briefId, ownerId) as Record<string, unknown> | undefined;
    return row ? rowToBrief(row) : null;
  }

  getLatestBrief(ownerId: string, productId: string | null = null): BusinessBriefRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM business_briefs
         WHERE owner_id = ? AND COALESCE(product_id, '') = COALESCE(?, '')
         ORDER BY version DESC LIMIT 1`,
      )
      .get(ownerId, productId) as Record<string, unknown> | undefined;
    return row ? rowToBrief(row) : null;
  }

  getApprovedBrief(ownerId: string, productId: string | null = null): BusinessBriefRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM business_briefs
         WHERE owner_id = ? AND status = 'approved'
           AND COALESCE(product_id, '') = COALESCE(?, '')
         ORDER BY version DESC LIMIT 1`,
      )
      .get(ownerId, productId) as Record<string, unknown> | undefined;
    return row ? rowToBrief(row) : null;
  }

  listBriefs(ownerId: string, productId?: string | null, limit = 50): BusinessBriefRecord[] {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const rows = (
      productId === undefined
        ? this.db
            .prepare(
              `SELECT * FROM business_briefs
               WHERE owner_id = ? ORDER BY version DESC LIMIT ?`,
            )
            .all(ownerId, safeLimit)
        : this.db
            .prepare(
              `SELECT * FROM business_briefs
               WHERE owner_id = ? AND COALESCE(product_id, '') = COALESCE(?, '')
               ORDER BY version DESC LIMIT ?`,
            )
            .all(ownerId, productId, safeLimit)
    ) as unknown as Record<string, unknown>[];
    return rows.map(rowToBrief);
  }

  archiveApprovedBriefs(
    ownerId: string,
    productId: string | null,
    exceptBriefId: string,
    updatedAt: string,
  ): number {
    const result = this.db
      .prepare(
        `UPDATE business_briefs
         SET status = 'archived', updated_at = ?
         WHERE owner_id = ? AND status = 'approved' AND brief_id <> ?
           AND COALESCE(product_id, '') = COALESCE(?, '')`,
      )
      .run(updatedAt, ownerId, exceptBriefId, productId);
    return Number(result.changes);
  }

  updateBriefStatus(
    briefId: string,
    ownerId: string,
    status: BusinessBriefStatus,
    approvedBy: string | null,
    approvedAt: string | null,
    updatedAt: string,
  ): BusinessBriefRecord | null {
    const result = this.db
      .prepare(
        `UPDATE business_briefs
         SET status = ?, approved_by = ?, approved_at = ?, updated_at = ?
         WHERE brief_id = ? AND owner_id = ?`,
      )
      .run(status, approvedBy, approvedAt, updatedAt, briefId, ownerId);
    if (Number(result.changes) === 0) return null;
    return this.getBrief(briefId, ownerId);
  }

  createProduct(record: BusinessProductRecord): BusinessProductRecord {
    this.db
      .prepare(
        `INSERT INTO business_products
          (product_id, owner_id, name, description, status, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.product_id,
        record.owner_id,
        record.name,
        record.description,
        record.status,
        record.version,
        record.created_at,
        record.updated_at,
      );
    return record;
  }

  listProducts(ownerId: string, limit = 50): BusinessProductRecord[] {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 200);
    const rows = this.db
      .prepare(
        'SELECT * FROM business_products WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(ownerId, safeLimit) as unknown as Record<string, unknown>[];
    return rows.map(rowToProduct);
  }
}
