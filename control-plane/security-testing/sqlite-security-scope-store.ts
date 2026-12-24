import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  SecurityEngagementRecord,
  SecurityFindingRecord,
  SecurityScanRecord,
  SecurityScopeManifest,
  SecurityScopeStore,
} from './security-scope-types.ts';

function toEngagement(row: Record<string, unknown>): SecurityEngagementRecord {
  return {
    engagement_id: String(row.engagement_id),
    owner_id: String(row.owner_id),
    status: row.status as SecurityEngagementRecord['status'],
    manifest: JSON.parse(String(row.manifest_json)) as SecurityScopeManifest,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    expires_at: row.expires_at === null ? null : String(row.expires_at),
  };
}

function toScan(row: Record<string, unknown>): SecurityScanRecord {
  return {
    scan_id: String(row.scan_id),
    engagement_id: String(row.engagement_id),
    owner_id: String(row.owner_id),
    status: row.status as SecurityScanRecord['status'],
    detail: String(row.detail),
    findings_count: Number(row.findings_count),
    created_at: String(row.created_at),
  };
}

function toFinding(row: Record<string, unknown>): SecurityFindingRecord {
  return {
    finding_id: String(row.finding_id),
    scan_id: String(row.scan_id),
    engagement_id: String(row.engagement_id),
    owner_id: String(row.owner_id),
    target: String(row.target),
    path: String(row.path),
    capability: row.capability as SecurityFindingRecord['capability'],
    severity: row.severity as SecurityFindingRecord['severity'],
    title: String(row.title),
    detail: String(row.detail),
    reproduction: JSON.parse(String(row.reproduction_json)) as string[],
    created_at: String(row.created_at),
  };
}

export class SqliteSecurityScopeStore implements SecurityScopeStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Security scope store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createEngagement(record: SecurityEngagementRecord): SecurityEngagementRecord {
    this.db
      .prepare(
        `INSERT INTO security_engagements (
          engagement_id, owner_id, status, manifest_json, created_at, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.engagement_id,
        record.owner_id,
        record.status,
        JSON.stringify(record.manifest),
        record.created_at,
        record.updated_at,
        record.expires_at,
      );
    return this.getEngagement(record.engagement_id, record.owner_id)!;
  }

  getEngagement(engagementId: string, ownerId: string): SecurityEngagementRecord | null {
    const row = this.db
      .prepare('SELECT * FROM security_engagements WHERE engagement_id = ? AND owner_id = ?')
      .get(engagementId, ownerId) as Record<string, unknown> | undefined;
    return row ? toEngagement(row) : null;
  }

  listEngagements(ownerId: string, limit = 50): SecurityEngagementRecord[] {
    const bounded = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = this.db
      .prepare(
        'SELECT * FROM security_engagements WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(ownerId, bounded) as Record<string, unknown>[];
    return rows.map(toEngagement);
  }

  updateEngagementStatus(input: {
    engagementId: string;
    ownerId: string;
    status: SecurityEngagementRecord['status'];
    updatedAt: string;
  }): SecurityEngagementRecord | null {
    this.db
      .prepare(
        'UPDATE security_engagements SET status = ?, updated_at = ? WHERE engagement_id = ? AND owner_id = ?',
      )
      .run(input.status, input.updatedAt, input.engagementId, input.ownerId);
    return this.getEngagement(input.engagementId, input.ownerId);
  }

  createScan(record: SecurityScanRecord): SecurityScanRecord {
    this.db
      .prepare(
        `INSERT INTO security_scans (
          scan_id, engagement_id, owner_id, status, detail, findings_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.scan_id,
        record.engagement_id,
        record.owner_id,
        record.status,
        record.detail,
        record.findings_count,
        record.created_at,
      );
    return record;
  }

  updateScanFindingsCount(input: {
    scanId: string;
    ownerId: string;
    findingsCount: number;
  }): void {
    this.db
      .prepare('UPDATE security_scans SET findings_count = ? WHERE scan_id = ? AND owner_id = ?')
      .run(input.findingsCount, input.scanId, input.ownerId);
  }

  createFinding(record: SecurityFindingRecord): SecurityFindingRecord {
    this.db
      .prepare(
        `INSERT INTO security_findings (
          finding_id, scan_id, engagement_id, owner_id, target, path, capability,
          severity, title, detail, reproduction_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.finding_id,
        record.scan_id,
        record.engagement_id,
        record.owner_id,
        record.target,
        record.path,
        record.capability,
        record.severity,
        record.title,
        record.detail,
        JSON.stringify(record.reproduction),
        record.created_at,
      );
    return record;
  }

  listFindings(engagementId: string, ownerId: string): SecurityFindingRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM security_findings WHERE engagement_id = ? AND owner_id = ? ORDER BY created_at ASC',
      )
      .all(engagementId, ownerId) as Record<string, unknown>[];
    return rows.map(toFinding);
  }

  listScans(engagementId: string, ownerId: string): SecurityScanRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM security_scans WHERE engagement_id = ? AND owner_id = ? ORDER BY created_at ASC',
      )
      .all(engagementId, ownerId) as Record<string, unknown>[];
    return rows.map(toScan);
  }
}
