import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  AssuranceEvidenceRecord,
  AssuranceGateDecision,
  AssuranceReleaseRecord,
  AssuranceScope,
  AssuranceStore,
} from "./assurance-types.ts";

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined || value === "") return fallback;
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

function stringArray(value: unknown): string[] {
  const parsed = parseJson<unknown>(value, []);
  return Array.isArray(parsed)
    ? parsed.filter((item): item is string => typeof item === "string")
    : [];
}

function toRelease(row: Record<string, unknown>): AssuranceReleaseRecord {
  return {
    release_id: String(row.release_id),
    owner_id: String(row.owner_id),
    product_id: String(row.product_id),
    project_id:
      row.project_id === null || row.project_id === undefined ? null : String(row.project_id),
    mission_id:
      row.mission_id === null || row.mission_id === undefined ? null : String(row.mission_id),
    artifact_hash:
      row.artifact_hash === null || row.artifact_hash === undefined
        ? null
        : String(row.artifact_hash),
    target_environment: row.target_environment as AssuranceReleaseRecord["target_environment"],
    status: row.status as AssuranceReleaseRecord["status"],
    scope: parseJson<AssuranceScope>(row.scope_json, {
      has_frontend: false,
      has_backend: false,
      handles_payments: false,
      handles_personal_data: false,
      public_facing: false,
    }),
    acceptance_criteria: stringArray(row.acceptance_criteria_json),
    gate_decision: parseJson<AssuranceGateDecision | null>(row.gate_decision_json, null),
    approved_by:
      row.approved_by === null || row.approved_by === undefined ? null : String(row.approved_by),
    approved_at:
      row.approved_at === null || row.approved_at === undefined ? null : String(row.approved_at),
    approval_reason:
      row.approval_reason === null || row.approval_reason === undefined
        ? null
        : String(row.approval_reason),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    version: Number(row.version ?? 1),
  };
}

function toEvidence(row: Record<string, unknown>): AssuranceEvidenceRecord {
  return {
    evidence_id: String(row.evidence_id),
    release_id: String(row.release_id),
    owner_id: String(row.owner_id),
    responsibility: row.responsibility as AssuranceEvidenceRecord["responsibility"],
    title: String(row.title),
    status: row.status as AssuranceEvidenceRecord["status"],
    produced_by: String(row.produced_by),
    reviewed_by:
      row.reviewed_by === null || row.reviewed_by === undefined ? null : String(row.reviewed_by),
    evidence_refs: stringArray(row.evidence_refs_json),
    test_result: parseJson<AssuranceEvidenceRecord["test_result"]>(row.test_result_json, null),
    checks: parseJson<Record<string, boolean>>(row.checks_json, {}),
    details: parseJson<Record<string, unknown>>(row.details_json, {}),
    created_at: String(row.created_at),
  };
}

export class SqliteAssuranceStore implements AssuranceStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes("\0")) {
      throw new Error("Assurance store requires a safe database path.");
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createRelease(record: AssuranceReleaseRecord): AssuranceReleaseRecord {
    this.db
      .prepare(
        `INSERT INTO assurance_releases (
          release_id, owner_id, product_id, project_id, mission_id, artifact_hash,
          target_environment, status, scope_json, acceptance_criteria_json,
          gate_decision_json, approved_by, approved_at, approval_reason,
          created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.release_id,
        record.owner_id,
        record.product_id,
        record.project_id,
        record.mission_id,
        record.artifact_hash,
        record.target_environment,
        record.status,
        JSON.stringify(record.scope),
        JSON.stringify(record.acceptance_criteria),
        record.gate_decision ? JSON.stringify(record.gate_decision) : null,
        record.approved_by,
        record.approved_at,
        record.approval_reason,
        record.created_at,
        record.updated_at,
        record.version,
      );
    return this.getRelease(record.owner_id, record.release_id)!;
  }

  getRelease(ownerId: string, releaseId: string): AssuranceReleaseRecord | null {
    const row = this.db
      .prepare("SELECT * FROM assurance_releases WHERE owner_id = ? AND release_id = ?")
      .get(ownerId, releaseId) as Record<string, unknown> | undefined;
    return row ? toRelease(row) : null;
  }

  listReleases(ownerId: string, limit = 50): AssuranceReleaseRecord[] {
    const bounded = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = this.db
      .prepare(
        "SELECT * FROM assurance_releases WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(ownerId, bounded) as Record<string, unknown>[];
    return rows.map(toRelease);
  }

  updateRelease(
    ownerId: string,
    releaseId: string,
    patch: Partial<
      Pick<
        AssuranceReleaseRecord,
        | "status"
        | "gate_decision"
        | "approved_by"
        | "approved_at"
        | "approval_reason"
        | "artifact_hash"
        | "updated_at"
      >
    >,
  ): AssuranceReleaseRecord | null {
    const existing = this.getRelease(ownerId, releaseId);
    if (!existing) return null;
    const next = { ...existing, ...patch, version: existing.version + 1 };
    this.db
      .prepare(
        `UPDATE assurance_releases SET
          status = ?, gate_decision_json = ?, approved_by = ?, approved_at = ?,
          approval_reason = ?, artifact_hash = ?, updated_at = ?, version = ?
         WHERE owner_id = ? AND release_id = ?`,
      )
      .run(
        next.status,
        next.gate_decision ? JSON.stringify(next.gate_decision) : null,
        next.approved_by,
        next.approved_at,
        next.approval_reason,
        next.artifact_hash,
        next.updated_at,
        next.version,
        ownerId,
        releaseId,
      );
    return this.getRelease(ownerId, releaseId);
  }

  createEvidence(record: AssuranceEvidenceRecord): AssuranceEvidenceRecord {
    this.db
      .prepare(
        `INSERT INTO assurance_evidence (
          evidence_id, release_id, owner_id, responsibility, title, status,
          produced_by, reviewed_by, evidence_refs_json, test_result_json,
          checks_json, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.evidence_id,
        record.release_id,
        record.owner_id,
        record.responsibility,
        record.title,
        record.status,
        record.produced_by,
        record.reviewed_by,
        JSON.stringify(record.evidence_refs),
        record.test_result ? JSON.stringify(record.test_result) : null,
        JSON.stringify(record.checks),
        JSON.stringify(record.details),
        record.created_at,
      );
    const row = this.db
      .prepare("SELECT * FROM assurance_evidence WHERE evidence_id = ?")
      .get(record.evidence_id) as Record<string, unknown>;
    return toEvidence(row);
  }

  listEvidence(ownerId: string, releaseId: string): AssuranceEvidenceRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM assurance_evidence
         WHERE owner_id = ? AND release_id = ?
         ORDER BY created_at DESC, evidence_id DESC`,
      )
      .all(ownerId, releaseId) as Record<string, unknown>[];
    return rows.map(toEvidence);
  }
}
