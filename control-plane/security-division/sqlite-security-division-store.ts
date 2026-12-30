import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  SecurityAssetRecord,
  SecurityDivisionEngagement,
  SecurityDivisionFinding,
  SecurityDivisionStore,
  SecurityFindingStatus,
  SecurityRetestRecord,
} from "./security-division-types.ts";

function jsonArray(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value));
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function toAsset(row: Record<string, unknown>): SecurityAssetRecord {
  return {
    asset_id: String(row.asset_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    kind: row.kind as SecurityAssetRecord["kind"],
    target: String(row.target),
    environment: row.environment as SecurityAssetRecord["environment"],
    ownership_proof: JSON.parse(
      String(row.ownership_proof_json),
    ) as SecurityAssetRecord["ownership_proof"],
    excluded_paths: jsonArray(row.excluded_paths_json),
    status: row.status as SecurityAssetRecord["status"],
    owner_approved: Number(row.owner_approved) === 1,
    approved_at: row.approved_at === null ? null : String(row.approved_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toEngagement(row: Record<string, unknown>): SecurityDivisionEngagement {
  return {
    engagement_id: String(row.engagement_id),
    owner_id: String(row.owner_id),
    status: row.status as SecurityDivisionEngagement["status"],
    asset_ids: jsonArray(row.asset_ids_json),
    production_approved: Number(row.production_approved ?? 0) === 1,
    manifest: JSON.parse(String(row.manifest_json)) as SecurityDivisionEngagement["manifest"],
    emergency_stopped_at:
      row.emergency_stopped_at === null || row.emergency_stopped_at === undefined
        ? null
        : String(row.emergency_stopped_at),
    emergency_stop_reason:
      row.emergency_stop_reason === null || row.emergency_stop_reason === undefined
        ? null
        : String(row.emergency_stop_reason),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    expires_at: row.expires_at === null ? null : String(row.expires_at),
  };
}

function toFinding(row: Record<string, unknown>): SecurityDivisionFinding {
  return {
    finding_id: String(row.finding_id),
    scan_id: String(row.scan_id),
    engagement_id: String(row.engagement_id),
    owner_id: String(row.owner_id),
    asset_id: row.asset_id === null || row.asset_id === undefined ? null : String(row.asset_id),
    target: String(row.target),
    path: String(row.path),
    capability: row.capability as SecurityDivisionFinding["capability"],
    severity: row.severity as SecurityDivisionFinding["severity"],
    title: String(row.title),
    detail: String(row.detail),
    reproduction: jsonArray(row.reproduction_json),
    reproduction_evidence: jsonArray(row.reproduction_evidence_json),
    evidence: jsonArray(row.evidence_json),
    status: String(row.status ?? "open") as SecurityFindingStatus,
    assigned_to_employee_id:
      row.assigned_to_employee_id === null || row.assigned_to_employee_id === undefined
        ? null
        : String(row.assigned_to_employee_id),
    fixed_by_employee_id:
      row.fixed_by_employee_id === null || row.fixed_by_employee_id === undefined
        ? null
        : String(row.fixed_by_employee_id),
    verified_by_employee_id:
      row.verified_by_employee_id === null || row.verified_by_employee_id === undefined
        ? null
        : String(row.verified_by_employee_id),
    retest_result:
      row.retest_result === null || row.retest_result === undefined
        ? null
        : (String(row.retest_result) as SecurityDivisionFinding["retest_result"]),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at ?? row.created_at),
    closed_at: row.closed_at === null || row.closed_at === undefined ? null : String(row.closed_at),
  };
}

function toRetest(row: Record<string, unknown>): SecurityRetestRecord {
  return {
    retest_id: String(row.retest_id),
    finding_id: String(row.finding_id),
    engagement_id: String(row.engagement_id),
    owner_id: String(row.owner_id),
    performed_by_employee_id: String(row.performed_by_employee_id),
    status: row.status as SecurityRetestRecord["status"],
    evidence: jsonArray(row.evidence_json),
    notes: String(row.notes ?? ""),
    created_at: String(row.created_at),
    completed_at: row.completed_at === null ? null : String(row.completed_at),
  };
}

export class SqliteSecurityDivisionStore implements SecurityDivisionStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes("\0")) {
      throw new Error("Security division store requires a safe database path.");
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createAsset(record: SecurityAssetRecord): SecurityAssetRecord {
    this.db
      .prepare(
        `INSERT INTO security_assets (
          asset_id, owner_id, name, kind, target, environment, ownership_proof_json,
          excluded_paths_json, status, owner_approved, approved_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.asset_id,
        record.owner_id,
        record.name,
        record.kind,
        record.target,
        record.environment,
        JSON.stringify(record.ownership_proof),
        JSON.stringify(record.excluded_paths),
        record.status,
        record.owner_approved ? 1 : 0,
        record.approved_at,
        record.created_at,
        record.updated_at,
      );
    return this.getAsset(record.owner_id, record.asset_id)!;
  }

  getAsset(ownerId: string, assetId: string): SecurityAssetRecord | null {
    const row = this.db
      .prepare("SELECT * FROM security_assets WHERE owner_id = ? AND asset_id = ?")
      .get(ownerId, assetId) as Record<string, unknown> | undefined;
    return row ? toAsset(row) : null;
  }

  getAssetByTarget(ownerId: string, target: string): SecurityAssetRecord | null {
    const row = this.db
      .prepare("SELECT * FROM security_assets WHERE owner_id = ? AND target = ?")
      .get(ownerId, target) as Record<string, unknown> | undefined;
    return row ? toAsset(row) : null;
  }

  listAssets(ownerId: string, limit = 100): SecurityAssetRecord[] {
    const bounded = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = this.db
      .prepare("SELECT * FROM security_assets WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(ownerId, bounded) as Record<string, unknown>[];
    return rows.map(toAsset);
  }

  updateAsset(
    ownerId: string,
    assetId: string,
    patch: Partial<
      Pick<SecurityAssetRecord, "status" | "owner_approved" | "approved_at" | "updated_at">
    >,
  ): SecurityAssetRecord | null {
    const current = this.getAsset(ownerId, assetId);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE security_assets
         SET status = ?, owner_approved = ?, approved_at = ?, updated_at = ?
         WHERE owner_id = ? AND asset_id = ?`,
      )
      .run(
        next.status,
        next.owner_approved ? 1 : 0,
        next.approved_at,
        next.updated_at,
        ownerId,
        assetId,
      );
    return this.getAsset(ownerId, assetId);
  }

  attachEngagementAssets(input: {
    engagementId: string;
    ownerId: string;
    assetIds: string[];
    productionApproved: boolean;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE security_engagements
         SET asset_ids_json = ?, production_approved = ?, updated_at = ?
         WHERE engagement_id = ? AND owner_id = ?`,
      )
      .run(
        JSON.stringify(input.assetIds),
        input.productionApproved ? 1 : 0,
        input.updatedAt,
        input.engagementId,
        input.ownerId,
      );
  }

  getEngagement(ownerId: string, engagementId: string): SecurityDivisionEngagement | null {
    const row = this.db
      .prepare("SELECT * FROM security_engagements WHERE engagement_id = ? AND owner_id = ?")
      .get(engagementId, ownerId) as Record<string, unknown> | undefined;
    return row ? toEngagement(row) : null;
  }

  listEngagements(ownerId: string, limit = 50): SecurityDivisionEngagement[] {
    const bounded = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = this.db
      .prepare(
        "SELECT * FROM security_engagements WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(ownerId, bounded) as Record<string, unknown>[];
    return rows.map(toEngagement);
  }

  emergencyStopEngagement(input: {
    ownerId: string;
    engagementId: string;
    reason: string;
    stoppedAt: string;
  }): SecurityDivisionEngagement | null {
    this.db
      .prepare(
        `UPDATE security_engagements
         SET status = 'revoked', emergency_stopped_at = ?, emergency_stop_reason = ?, updated_at = ?
         WHERE engagement_id = ? AND owner_id = ?`,
      )
      .run(input.stoppedAt, input.reason, input.stoppedAt, input.engagementId, input.ownerId);
    return this.getEngagement(input.ownerId, input.engagementId);
  }

  createScanRecord(input: {
    scanId: string;
    engagementId: string;
    ownerId: string;
    detail: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO security_scans (
          scan_id, engagement_id, owner_id, status, detail, findings_count, created_at
        ) VALUES (?, ?, ?, 'completed', ?, 1, ?)`,
      )
      .run(input.scanId, input.engagementId, input.ownerId, input.detail, input.createdAt);
  }

  createFinding(record: SecurityDivisionFinding): SecurityDivisionFinding {
    this.db
      .prepare(
        `INSERT INTO security_findings (
          finding_id, scan_id, engagement_id, owner_id, asset_id, target, path, capability,
          severity, title, detail, reproduction_json, reproduction_evidence_json, evidence_json,
          status, assigned_to_employee_id, fixed_by_employee_id, verified_by_employee_id,
          retest_result, created_at, updated_at, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.finding_id,
        record.scan_id,
        record.engagement_id,
        record.owner_id,
        record.asset_id,
        record.target,
        record.path,
        record.capability,
        record.severity,
        record.title,
        record.detail,
        JSON.stringify(record.reproduction),
        JSON.stringify(record.reproduction_evidence),
        JSON.stringify(record.evidence),
        record.status,
        record.assigned_to_employee_id,
        record.fixed_by_employee_id,
        record.verified_by_employee_id,
        record.retest_result,
        record.created_at,
        record.updated_at,
        record.closed_at,
      );
    return this.getFinding(record.owner_id, record.finding_id)!;
  }

  getFinding(ownerId: string, findingId: string): SecurityDivisionFinding | null {
    const row = this.db
      .prepare("SELECT * FROM security_findings WHERE owner_id = ? AND finding_id = ?")
      .get(ownerId, findingId) as Record<string, unknown> | undefined;
    return row ? toFinding(row) : null;
  }

  listFindings(
    ownerId: string,
    filter: { engagementId?: string; status?: SecurityFindingStatus; limit?: number } = {},
  ): SecurityDivisionFinding[] {
    const limit = Math.max(1, Math.min(500, Math.round(filter.limit ?? 200)));
    const clauses = ["owner_id = ?"];
    const values: Array<string | number> = [ownerId];
    if (filter.engagementId) {
      clauses.push("engagement_id = ?");
      values.push(filter.engagementId);
    }
    if (filter.status) {
      clauses.push("status = ?");
      values.push(filter.status);
    }
    values.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM security_findings WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toFinding);
  }

  updateFinding(
    ownerId: string,
    findingId: string,
    patch: Partial<
      Pick<
        SecurityDivisionFinding,
        | "status"
        | "assigned_to_employee_id"
        | "fixed_by_employee_id"
        | "verified_by_employee_id"
        | "evidence"
        | "reproduction_evidence"
        | "retest_result"
        | "updated_at"
        | "closed_at"
      >
    >,
  ): SecurityDivisionFinding | null {
    const current = this.getFinding(ownerId, findingId);
    if (!current) return null;
    const next = { ...current, ...patch };
    this.db
      .prepare(
        `UPDATE security_findings SET
          status = ?, assigned_to_employee_id = ?, fixed_by_employee_id = ?,
          verified_by_employee_id = ?, evidence_json = ?, reproduction_evidence_json = ?,
          retest_result = ?, updated_at = ?, closed_at = ?
         WHERE owner_id = ? AND finding_id = ?`,
      )
      .run(
        next.status,
        next.assigned_to_employee_id,
        next.fixed_by_employee_id,
        next.verified_by_employee_id,
        JSON.stringify(next.evidence),
        JSON.stringify(next.reproduction_evidence),
        next.retest_result,
        next.updated_at,
        next.closed_at,
        ownerId,
        findingId,
      );
    return this.getFinding(ownerId, findingId);
  }

  createRetest(record: SecurityRetestRecord): SecurityRetestRecord {
    this.db
      .prepare(
        `INSERT INTO security_retests (
          retest_id, finding_id, engagement_id, owner_id, performed_by_employee_id,
          status, evidence_json, notes, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.retest_id,
        record.finding_id,
        record.engagement_id,
        record.owner_id,
        record.performed_by_employee_id,
        record.status,
        JSON.stringify(record.evidence),
        record.notes,
        record.created_at,
        record.completed_at,
      );
    return record;
  }

  listRetests(
    ownerId: string,
    filter: { findingId?: string; engagementId?: string; limit?: number } = {},
  ): SecurityRetestRecord[] {
    const limit = Math.max(1, Math.min(500, Math.round(filter.limit ?? 200)));
    const clauses = ["owner_id = ?"];
    const values: Array<string | number> = [ownerId];
    if (filter.findingId) {
      clauses.push("finding_id = ?");
      values.push(filter.findingId);
    }
    if (filter.engagementId) {
      clauses.push("engagement_id = ?");
      values.push(filter.engagementId);
    }
    values.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM security_retests WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toRetest);
  }
}
