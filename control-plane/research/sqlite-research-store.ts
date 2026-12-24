import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  ResearchEvidenceRecord,
  ResearchSourceRecord,
  ResearchStore,
} from './research-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Research store requires a safe database path.');
  }
  return dbPath;
}

function toSource(row: Record<string, unknown>): ResearchSourceRecord {
  return {
    source_id: String(row.source_id),
    owner_id: String(row.owner_id),
    url: String(row.url),
    domain: String(row.domain),
    title: String(row.title),
    content_hash: String(row.content_hash),
    fetched_at: String(row.fetched_at),
    truth_class: row.truth_class as ResearchSourceRecord['truth_class'],
    confidence: Number(row.confidence),
    created_at: String(row.created_at),
  };
}

function toEvidence(row: Record<string, unknown>): ResearchEvidenceRecord {
  return {
    evidence_id: String(row.evidence_id),
    owner_id: String(row.owner_id),
    project_id: row.project_id === null ? null : String(row.project_id),
    source_id: String(row.source_id),
    excerpt: String(row.excerpt),
    claim: String(row.claim),
    truth_class: row.truth_class as ResearchEvidenceRecord['truth_class'],
    confidence: Number(row.confidence),
    created_at: String(row.created_at),
  };
}

export class SqliteResearchStore implements ResearchStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  getSourceByHash(ownerId: string, contentHash: string): ResearchSourceRecord | null {
    const row = this.db
      .prepare('SELECT * FROM research_sources WHERE owner_id = ? AND content_hash = ?')
      .get(ownerId, contentHash) as Record<string, unknown> | undefined;
    return row ? toSource(row) : null;
  }

  createSource(source: ResearchSourceRecord): ResearchSourceRecord {
    this.db
      .prepare(
        `INSERT INTO research_sources (
          source_id, owner_id, url, domain, title, content_hash, fetched_at,
          truth_class, confidence, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        source.source_id,
        source.owner_id,
        source.url,
        source.domain,
        source.title,
        source.content_hash,
        source.fetched_at,
        source.truth_class,
        source.confidence,
        source.created_at,
      );
    return this.getSourceByHash(source.owner_id, source.content_hash)!;
  }

  createEvidence(evidence: ResearchEvidenceRecord): ResearchEvidenceRecord {
    this.db
      .prepare(
        `INSERT INTO research_evidence (
          evidence_id, owner_id, project_id, source_id, excerpt, claim,
          truth_class, confidence, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        evidence.evidence_id,
        evidence.owner_id,
        evidence.project_id,
        evidence.source_id,
        evidence.excerpt,
        evidence.claim,
        evidence.truth_class,
        evidence.confidence,
        evidence.created_at,
      );
    const row = this.db
      .prepare('SELECT * FROM research_evidence WHERE evidence_id = ?')
      .get(evidence.evidence_id) as Record<string, unknown> | undefined;
    return toEvidence(row!);
  }

  listEvidence(params: {
    ownerId: string;
    projectId?: string | null;
    claim?: string;
    limit?: number;
  }): ResearchEvidenceRecord[] {
    const limit = Math.min(Math.max(params.limit ?? 100, 1), 500);
    const rows = this.db
      .prepare(
        `SELECT * FROM research_evidence
         WHERE owner_id = ?
           AND (? IS NULL OR project_id = ?)
           AND (? IS NULL OR claim LIKE ?)
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(
        params.ownerId,
        params.projectId ?? null,
        params.projectId ?? null,
        params.claim ?? null,
        params.claim ? `%${params.claim}%` : null,
        limit,
      ) as Record<string, unknown>[];
    return rows.map(toEvidence);
  }

  listSources(ownerId: string, limit = 100): ResearchSourceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM research_sources WHERE owner_id = ? ORDER BY fetched_at DESC LIMIT ?')
      .all(ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toSource);
  }
}
