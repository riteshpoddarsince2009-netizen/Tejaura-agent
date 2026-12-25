import crypto from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { AuditLogger } from '../../core/audit/index.ts';
import { detectSecretPatterns } from '../../core/hooks/index.ts';
import { applyStage3Migrations } from '../db/index.ts';
import type {
  InstinctRecord,
  InstinctReviewStatus,
  InstinctScope,
  RecordInstinctInput,
  ReviewInstinctInput,
} from './instinct-types.ts';

function assertSafeDbPath(dbPath: string): string {
  const trimmed = dbPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('Invalid database path.');
  }
  if (trimmed === ':memory:') return trimmed;
  return path.resolve(trimmed);
}

interface InstinctRow {
  instinct_id: string;
  owner_id: string;
  scope: string;
  project_id: string | null;
  domain: string;
  pattern: string;
  action: string;
  confidence: number;
  evidence_refs_json: string;
  reinforcement_count: number;
  decay_rate: number;
  review_status: string;
  review_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  last_reinforced_at: string;
  created_at: string;
  updated_at: string;
}

const MIN_CONFIDENCE = 0.1;
const MAX_UNCONFIRMED_CONFIDENCE = 0.95;
const DECAY_STATUS_THRESHOLD = 0.25;

function clampConfidence(value: number, max = MAX_UNCONFIRMED_CONFIDENCE): number {
  return Math.round(Math.max(MIN_CONFIDENCE, Math.min(max, value)) * 1000) / 1000;
}

function rowToRecord(row: InstinctRow): InstinctRecord {
  let evidenceRefs: string[] = [];
  try {
    const parsed = JSON.parse(row.evidence_refs_json);
    if (Array.isArray(parsed)) {
      evidenceRefs = parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    evidenceRefs = [];
  }
  return {
    instinct_id: row.instinct_id,
    owner_id: row.owner_id,
    scope: row.scope as InstinctScope,
    project_id: row.project_id,
    domain: row.domain,
    pattern: row.pattern,
    action: row.action,
    confidence: row.confidence,
    evidence_refs: evidenceRefs,
    reinforcement_count: row.reinforcement_count,
    decay_rate: row.decay_rate,
    review_status: row.review_status as InstinctReviewStatus,
    review_reason: row.review_reason,
    reviewed_by: row.reviewed_by,
    reviewed_at: row.reviewed_at,
    last_reinforced_at: row.last_reinforced_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class InstinctService {
  private readonly db: DatabaseSync;
  private readonly ownsDb: boolean;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: {
    db?: DatabaseSync;
    dbPath?: string;
    auditLogger: AuditLogger;
    clock?: () => Date;
  }) {
    if (options.db) {
      this.db = options.db;
      this.ownsDb = false;
    } else if (options.dbPath) {
      const safePath = assertSafeDbPath(options.dbPath);
      this.db = new DatabaseSync(safePath);
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
      this.db.exec('PRAGMA foreign_keys = ON;');
      this.db.exec('PRAGMA busy_timeout = 5000;');
      applyStage3Migrations(this.db);
      this.ownsDb = true;
    } else {
      throw new Error('InstinctService requires either db or dbPath.');
    }
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  close(): void {
    if (this.ownsDb) {
      this.db.close();
    }
  }

  recordOrReinforce(
    input: RecordInstinctInput,
  ): { ok: true; instinct: InstinctRecord; reinforced: boolean } | { ok: false; code: string; error: string } {
    const pattern = input.pattern.trim();
    const action = input.action.trim();
    const domain = input.domain.trim();
    const evidenceRefs = Array.from(
      new Set(input.evidence_refs.map((ref) => ref.trim()).filter((ref) => ref.length > 0)),
    );

    if (!pattern || !action || !domain) {
      return {
        ok: false,
        code: 'INVALID_INSTINCT_FIELDS',
        error: 'Instinct domain, pattern, and action are required.',
      };
    }
    if (evidenceRefs.length === 0) {
      return {
        ok: false,
        code: 'EVIDENCE_REQUIRED',
        error: 'At least one evidence reference is required to record an instinct.',
      };
    }
    if (input.scope === 'project' && !input.project_id) {
      return {
        ok: false,
        code: 'PROJECT_ID_REQUIRED',
        error: 'Project-scoped instincts require project_id.',
      };
    }
    const secretHits = detectSecretPatterns(`${pattern}\n${action}\n${evidenceRefs.join('\n')}`);
    if (secretHits.length > 0) {
      return {
        ok: false,
        code: 'SECRET_PATTERN_DETECTED',
        error: `Instinct rejected because it matched secret patterns: ${secretHits.join(', ')}.`,
      };
    }

    const nowIso = this.clock().toISOString();
    const existing = this.db
      .prepare(
        `SELECT * FROM instincts
         WHERE owner_id = ? AND scope = ? AND COALESCE(project_id, '') = COALESCE(?, '') AND domain = ? AND pattern = ?
         LIMIT 1`,
      )
      .get(
        input.owner_id,
        input.scope,
        input.project_id ?? null,
        domain,
        pattern,
      ) as InstinctRow | undefined;

    if (existing) {
      const mergedEvidence = Array.from(
        new Set([...rowToRecord(existing).evidence_refs, ...evidenceRefs]),
      );
      const maxConf =
        existing.review_status === 'approved' ? 0.99 : MAX_UNCONFIRMED_CONFIDENCE;
      const nextConfidence = clampConfidence(existing.confidence + 0.1, maxConf);
      const nextCount = existing.reinforcement_count + 1;
      const nextStatus: InstinctReviewStatus =
        existing.review_status === 'decayed'
          ? 'pending'
          : (existing.review_status as InstinctReviewStatus);

      this.db
        .prepare(
          `UPDATE instincts
           SET action = ?, confidence = ?, evidence_refs_json = ?, reinforcement_count = ?,
               review_status = ?, last_reinforced_at = ?, updated_at = ?
           WHERE instinct_id = ?`,
        )
        .run(
          action,
          nextConfidence,
          JSON.stringify(mergedEvidence),
          nextCount,
          nextStatus,
          nowIso,
          nowIso,
          existing.instinct_id,
        );

      const updated = this.getInstinct(existing.instinct_id, input.owner_id)!;
      this.auditLogger.logEvent({
        event_type: 'instinct.reinforced',
        actor_id: input.owner_id,
        actor_type: 'owner',
        resource_type: 'configuration',
        resource_id: updated.instinct_id,
        action: 'instinct:reinforce',
        outcome: 'success',
        correlation_id: updated.instinct_id,
        metadata: {
          reason: `Reinforced instinct (${updated.reinforcement_count}x, confidence=${updated.confidence}).`,
        },
      });
      return { ok: true, instinct: updated, reinforced: true };
    }

    const instinctId = `inst_${crypto.randomUUID()}`;
    const initialConfidence = clampConfidence(input.initial_confidence ?? 0.55);
    const decayRate = Math.max(0.005, Math.min(0.25, input.decay_rate ?? 0.02));

    this.db
      .prepare(
        `INSERT INTO instincts (
          instinct_id, owner_id, scope, project_id, domain, pattern, action,
          confidence, evidence_refs_json, reinforcement_count, decay_rate,
          review_status, review_reason, reviewed_by, reviewed_at,
          last_reinforced_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'pending', NULL, NULL, NULL, ?, ?, ?)`,
      )
      .run(
        instinctId,
        input.owner_id,
        input.scope,
        input.project_id ?? null,
        domain,
        pattern,
        action,
        initialConfidence,
        JSON.stringify(evidenceRefs),
        decayRate,
        nowIso,
        nowIso,
        nowIso,
      );

    const created = this.getInstinct(instinctId, input.owner_id)!;
    this.auditLogger.logEvent({
      event_type: 'instinct.recorded',
      actor_id: input.owner_id,
      actor_type: 'owner',
      resource_type: 'configuration',
      resource_id: created.instinct_id,
      action: 'instinct:record',
      outcome: 'success',
      correlation_id: created.instinct_id,
      metadata: {
        reason: `Recorded new ${created.scope} instinct (confidence=${created.confidence}).`,
      },
    });
    return { ok: true, instinct: created, reinforced: false };
  }

  getInstinct(instinctId: string, ownerId: string): InstinctRecord | null {
    const row = this.db
      .prepare('SELECT * FROM instincts WHERE instinct_id = ? AND owner_id = ?')
      .get(instinctId, ownerId) as InstinctRow | undefined;
    return row ? rowToRecord(row) : null;
  }

  listInstincts(params: {
    owner_id: string;
    scope?: InstinctScope;
    project_id?: string;
    review_status?: InstinctReviewStatus;
    limit?: number;
  }): InstinctRecord[] {
    const clauses = ['owner_id = ?'];
    const args: Array<string | number> = [params.owner_id];
    if (params.scope) {
      clauses.push('scope = ?');
      args.push(params.scope);
    }
    if (params.project_id) {
      clauses.push('project_id = ?');
      args.push(params.project_id);
    }
    if (params.review_status) {
      clauses.push('review_status = ?');
      args.push(params.review_status);
    }
    const limit = Math.max(1, Math.min(200, params.limit ?? 100));
    args.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM instincts
         WHERE ${clauses.join(' AND ')}
         ORDER BY confidence DESC, updated_at DESC
         LIMIT ?`,
      )
      .all(...args) as unknown as InstinctRow[];
    return rows.map(rowToRecord);
  }

  applyDecay(ownerId: string, nowIso = this.clock().toISOString()): {
    evaluated: number;
    decayed: number;
    marked_decayed: number;
  } {
    const nowMs = Date.parse(nowIso);
    const rows = this.db
      .prepare(
        `SELECT * FROM instincts
         WHERE owner_id = ? AND review_status IN ('pending', 'approved')`,
      )
      .all(ownerId) as unknown as InstinctRow[];

    let decayed = 0;
    let markedDecayed = 0;

    for (const row of rows) {
      const lastMs = Date.parse(row.last_reinforced_at);
      const elapsedDays = Math.max(0, (nowMs - lastMs) / 86_400_000);
      if (elapsedDays < 1) continue;

      const nextConfidence = clampConfidence(
        row.confidence - elapsedDays * row.decay_rate,
        0.99,
      );
      if (nextConfidence >= row.confidence) continue;

      decayed += 1;
      const nextStatus: InstinctReviewStatus =
        nextConfidence < DECAY_STATUS_THRESHOLD
          ? 'decayed'
          : (row.review_status as InstinctReviewStatus);
      if (nextStatus === 'decayed' && row.review_status !== 'decayed') {
        markedDecayed += 1;
      }

      this.db
        .prepare(
          `UPDATE instincts
           SET confidence = ?, review_status = ?, updated_at = ?
           WHERE instinct_id = ?`,
        )
        .run(nextConfidence, nextStatus, nowIso, row.instinct_id);
    }

    return {
      evaluated: rows.length,
      decayed,
      marked_decayed: markedDecayed,
    };
  }

  reviewInstinct(
    input: ReviewInstinctInput,
  ): { ok: true; instinct: InstinctRecord } | { ok: false; code: string; error: string } {
    const existing = this.getInstinct(input.instinct_id, input.owner_id);
    if (!existing) {
      return {
        ok: false,
        code: 'INSTINCT_NOT_FOUND',
        error: 'Instinct not found.',
      };
    }
    const reason = input.reason.trim();
    if (!reason) {
      return {
        ok: false,
        code: 'REVIEW_REASON_REQUIRED',
        error: 'A review reason is required.',
      };
    }
    const nowIso = this.clock().toISOString();
    const nextConfidence =
      input.decision === 'approved'
        ? clampConfidence(Math.max(existing.confidence, 0.8), 0.99)
        : clampConfidence(Math.min(existing.confidence, 0.2), 0.99);

    this.db
      .prepare(
        `UPDATE instincts
         SET review_status = ?, review_reason = ?, reviewed_by = ?, reviewed_at = ?,
             confidence = ?, updated_at = ?
         WHERE instinct_id = ? AND owner_id = ?`,
      )
      .run(
        input.decision,
        reason,
        input.actor_id,
        nowIso,
        nextConfidence,
        nowIso,
        input.instinct_id,
        input.owner_id,
      );

    const updated = this.getInstinct(input.instinct_id, input.owner_id)!;
    this.auditLogger.logEvent({
      event_type: `instinct.${input.decision}`,
      actor_id: input.actor_id,
      actor_type: 'owner',
      resource_type: 'configuration',
      resource_id: updated.instinct_id,
      action: 'instinct:review',
      outcome: input.decision === 'approved' ? 'success' : 'denied',
      correlation_id: updated.instinct_id,
      metadata: { reason },
    });
    return { ok: true, instinct: updated };
  }
}
