import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  BuildBriefRecord,
  SelfBuildJobRecord,
  SelfBuildJobStatus,
  SelfBuildStore,
} from './self-build-types.ts';

interface BriefRow {
  brief_id: string;
  owner_id: string;
  project_id: string | null;
  problem: string;
  capability_gap: string;
  evidence_refs: string;
  acceptance_tests: string;
  files_likely_touched: string;
  rollback_plan: string;
  budget_usd: number | null;
  status: BuildBriefRecord['status'];
  created_at: string;
  updated_at: string;
  version: number;
}

interface JobRow {
  job_id: string;
  brief_id: string;
  owner_id: string;
  mode: SelfBuildJobRecord['mode'];
  provider_id: string;
  status: SelfBuildJobStatus;
  external_ref: string | null;
  detail: string;
  created_at: string;
  updated_at: string;
}

function parseList(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === 'string')
      : [];
  } catch {
    return [];
  }
}

function briefFromRow(row: Record<string, unknown>): BuildBriefRecord {
  return {
    brief_id: String(row.brief_id),
    owner_id: String(row.owner_id),
    project_id: row.project_id === null ? null : String(row.project_id),
    problem: String(row.problem),
    capability_gap: String(row.capability_gap),
    evidence_refs: parseList(String(row.evidence_refs)),
    acceptance_tests: parseList(String(row.acceptance_tests)),
    files_likely_touched: parseList(String(row.files_likely_touched)),
    rollback_plan: String(row.rollback_plan),
    budget_usd: row.budget_usd === null ? null : Number(row.budget_usd),
    status: row.status as BuildBriefRecord['status'],
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    version: Number(row.version),
  };
}

function jobFromRow(row: Record<string, unknown>): SelfBuildJobRecord {
  return {
    job_id: String(row.job_id),
    brief_id: String(row.brief_id),
    owner_id: String(row.owner_id),
    mode: row.mode as SelfBuildJobRecord['mode'],
    provider_id: String(row.provider_id),
    status: row.status as SelfBuildJobStatus,
    external_ref: row.external_ref === null ? null : String(row.external_ref),
    detail: String(row.detail),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteSelfBuildStore implements SelfBuildStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Self-build store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createBrief(record: BuildBriefRecord): BuildBriefRecord {
    this.db
      .prepare(
        `INSERT INTO self_build_briefs (
          brief_id, owner_id, project_id, problem, capability_gap, evidence_refs,
          acceptance_tests, files_likely_touched, rollback_plan, budget_usd,
          status, created_at, updated_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.brief_id,
        record.owner_id,
        record.project_id,
        record.problem,
        record.capability_gap,
        JSON.stringify(record.evidence_refs),
        JSON.stringify(record.acceptance_tests),
        JSON.stringify(record.files_likely_touched),
        record.rollback_plan,
        record.budget_usd,
        record.status,
        record.created_at,
        record.updated_at,
        record.version,
      );
    return record;
  }

  getBrief(briefId: string, ownerId: string): BuildBriefRecord | null {
    const row = this.db
      .prepare('SELECT * FROM self_build_briefs WHERE brief_id = ? AND owner_id = ?')
      .get(briefId, ownerId) as Record<string, unknown> | undefined;
    return row ? briefFromRow(row) : null;
  }

  listBriefs(ownerId: string, limit = 50): BuildBriefRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM self_build_briefs WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(ownerId, Math.max(1, Math.min(200, limit))) as Record<string, unknown>[];
    return rows.map(briefFromRow);
  }

  updateBriefStatus(input: {
    briefId: string;
    ownerId: string;
    status: BuildBriefRecord['status'];
    updatedAt: string;
  }): BuildBriefRecord | null {
    const result = this.db
      .prepare(
        `UPDATE self_build_briefs
         SET status = ?, updated_at = ?, version = version + 1
         WHERE brief_id = ? AND owner_id = ?`,
      )
      .run(input.status, input.updatedAt, input.briefId, input.ownerId);
    if (Number(result.changes) === 0) return null;
    return this.getBrief(input.briefId, input.ownerId);
  }

  createJob(record: SelfBuildJobRecord): SelfBuildJobRecord {
    this.db
      .prepare(
        `INSERT INTO self_build_jobs (
          job_id, brief_id, owner_id, mode, provider_id, status,
          external_ref, detail, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.job_id,
        record.brief_id,
        record.owner_id,
        record.mode,
        record.provider_id,
        record.status,
        record.external_ref,
        record.detail,
        record.created_at,
        record.updated_at,
      );
    return record;
  }

  getJob(jobId: string, ownerId: string): SelfBuildJobRecord | null {
    const row = this.db
      .prepare('SELECT * FROM self_build_jobs WHERE job_id = ? AND owner_id = ?')
      .get(jobId, ownerId) as Record<string, unknown> | undefined;
    return row ? jobFromRow(row) : null;
  }

  listJobs(ownerId: string, limit = 50): SelfBuildJobRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM self_build_jobs WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(ownerId, Math.max(1, Math.min(200, limit))) as Record<string, unknown>[];
    return rows.map(jobFromRow);
  }

  countJobsCreatedSince(ownerId: string, sinceIso: string): number {
    const row = this.db
      .prepare(
        'SELECT COUNT(*) AS count FROM self_build_jobs WHERE owner_id = ? AND created_at >= ?',
      )
      .get(ownerId, sinceIso) as { count: number };
    return Number(row.count);
  }

  countActiveJobs(ownerId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM self_build_jobs
         WHERE owner_id = ? AND status IN ('queued', 'in_progress', 'blocked')`,
      )
      .get(ownerId) as { count: number };
    return Number(row.count);
  }

  updateJobStatus(input: {
    jobId: string;
    ownerId: string;
    status: SelfBuildJobStatus;
    detail: string;
    updatedAt: string;
    externalRef?: string | null;
  }): SelfBuildJobRecord | null {
    const result = this.db
      .prepare(
        `UPDATE self_build_jobs
         SET status = ?, detail = ?, updated_at = ?,
             external_ref = COALESCE(?, external_ref)
         WHERE job_id = ? AND owner_id = ?`,
      )
      .run(
        input.status,
        input.detail,
        input.updatedAt,
        input.externalRef ?? null,
        input.jobId,
        input.ownerId,
      );
    if (Number(result.changes) === 0) return null;
    return this.getJob(input.jobId, input.ownerId);
  }
}
