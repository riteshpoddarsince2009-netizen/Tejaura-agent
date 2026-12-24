import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  ImprovementFailureSignal,
  ImprovementSignalReader,
} from './improvement-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Improvement signal reader requires a safe database path.');
  }
  return dbPath;
}

function parseJson(value: unknown): Record<string, unknown> {
  try {
    const parsed = JSON.parse(String(value));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export class SqliteImprovementSignalReader implements ImprovementSignalReader {
  private readonly db: DatabaseSync;
  private readonly clock: () => Date;

  constructor(options: { dbPath: string; clock?: () => Date }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    this.clock = options.clock ?? (() => new Date());
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  listFailureSignals(ownerId: string, since: string, limit: number): ImprovementFailureSignal[] {
    const boundedLimit = Math.min(Math.max(limit, 1), 200);
    const nowIso = this.clock().toISOString();
    const signals: ImprovementFailureSignal[] = [];

    const failedMissions = this.db
      .prepare(
        `SELECT mission_id, objective, mission_type, error_json, updated_at
         FROM missions
         WHERE owner_id = ? AND status = 'failed' AND updated_at >= ?
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(ownerId, since, boundedLimit) as Record<string, unknown>[];
    for (const row of failedMissions) {
      const error = parseJson(row.error_json);
      const objective = asText(row.objective);
      signals.push({
        signal_id: `mission:${String(row.mission_id)}`,
        kind: 'failed_mission',
        title: objective.slice(0, 120) || String(row.mission_id),
        detail: `Mission "${objective.slice(0, 200)}" failed with ${
          asText(error.code) || 'an unknown error'
        }.`,
        severity: 'high',
        evidence: [
          {
            mission_id: String(row.mission_id),
            mission_type: String(row.mission_type),
            error_code: asText(error.code) || null,
            error_message: asText(error.message) || null,
          },
        ],
        occurred_at: String(row.updated_at),
      });
    }

    const retryHotspots = this.db
      .prepare(
        `SELECT id, title, type, retry_count, max_retries, error_json, updated_at
         FROM tasks
         WHERE requested_by = ? AND status = 'failed' AND retry_count >= 2 AND updated_at >= ?
         ORDER BY retry_count DESC, updated_at DESC LIMIT ?`,
      )
      .all(ownerId, since, boundedLimit) as Record<string, unknown>[];
    for (const row of retryHotspots) {
      const error = parseJson(row.error_json);
      const title = asText(row.title) || String(row.id);
      signals.push({
        signal_id: `task:${String(row.id)}`,
        kind: 'repeated_retries',
        title: title.slice(0, 120),
        detail: `Task "${title.slice(0, 200)}" was retried ${Number(row.retry_count)} of ${Number(
          row.max_retries,
        )} allowed times.`,
        severity: Number(row.retry_count) >= 4 ? 'high' : 'medium',
        evidence: [
          {
            task_id: String(row.id),
            task_type: String(row.type),
            retry_count: Number(row.retry_count),
            max_retries: Number(row.max_retries),
            error_code: asText(error.code) || null,
            error_message: asText(error.message) || null,
          },
        ],
        occurred_at: String(row.updated_at),
      });
    }

    const rejectedApprovals = this.db
      .prepare(
        `SELECT id, task_id, action, reason, reviewed_by, reviewed_at
         FROM approvals
         WHERE status = 'rejected' AND reviewed_by = ? AND reviewed_at >= ?
         ORDER BY reviewed_at DESC LIMIT ?`,
      )
      .all(ownerId, since, boundedLimit) as Record<string, unknown>[];
    for (const row of rejectedApprovals) {
      const action = asText(row.action) || 'approval request';
      signals.push({
        signal_id: `approval:${String(row.id)}`,
        kind: 'rejected_approval',
        title: action.slice(0, 120),
        detail: `Owner rejected "${action}" for task ${String(row.task_id)}: ${
          asText(row.reason) || 'no reason recorded'
        }.`,
        severity: 'medium',
        evidence: [
          {
            approval_id: String(row.id),
            task_id: String(row.task_id),
            action,
            reason: asText(row.reason),
            reviewed_by: asText(row.reviewed_by),
          },
        ],
        occurred_at: String(row.reviewed_at),
      });
    }

    const slaBreaches = this.db
      .prepare(
        `SELECT thread_id, customer_ref, subject, intent, sla_due_at, status, updated_at
         FROM support_threads
         WHERE owner_id = ? AND sla_due_at IS NOT NULL AND sla_due_at < ?
           AND status IN ('open', 'pending_approval', 'escalated')
           AND updated_at >= ?
         ORDER BY sla_due_at ASC LIMIT ?`,
      )
      .all(ownerId, nowIso, since, boundedLimit) as Record<string, unknown>[];
    for (const row of slaBreaches) {
      const subject = asText(row.subject) || `Support thread ${String(row.thread_id)}`;
      signals.push({
        signal_id: `support:${String(row.thread_id)}`,
        kind: 'sla_breach',
        title: subject.slice(0, 120),
        detail: `Support thread "${subject.slice(0, 200)}" breached its SLA at ${String(
          row.sla_due_at,
        )} and is still ${String(row.status)}.`,
        severity: 'high',
        evidence: [
          {
            thread_id: String(row.thread_id),
            customer_ref: asText(row.customer_ref),
            intent: asText(row.intent),
            sla_due_at: String(row.sla_due_at),
            status: String(row.status),
          },
        ],
        occurred_at: String(row.updated_at),
      });
    }

    const underperformingContent = this.db
      .prepare(
        `SELECT c.content_id, c.title, c.status, COUNT(a.attempt_id) AS failed_attempts,
                MAX(a.attempted_at) AS last_attempt
         FROM content_items c
         JOIN publish_attempts a ON a.content_id = c.content_id
         WHERE c.owner_id = ? AND a.status = 'failed' AND a.attempted_at >= ?
         GROUP BY c.content_id
         HAVING COUNT(a.attempt_id) >= 2
         ORDER BY failed_attempts DESC, last_attempt DESC LIMIT ?`,
      )
      .all(ownerId, since, boundedLimit) as Record<string, unknown>[];
    for (const row of underperformingContent) {
      const title = asText(row.title) || String(row.content_id);
      signals.push({
        signal_id: `content:${String(row.content_id)}`,
        kind: 'underperforming_content',
        title: title.slice(0, 120),
        detail: `Content "${title.slice(0, 200)}" has ${Number(
          row.failed_attempts,
        )} failed publish attempts since ${since}.`,
        severity: 'medium',
        evidence: [
          {
            content_id: String(row.content_id),
            content_status: String(row.status),
            failed_attempts: Number(row.failed_attempts),
            last_attempt: String(row.last_attempt),
          },
        ],
        occurred_at: String(row.last_attempt),
      });
    }

    return signals
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .slice(0, boundedLimit);
  }
}
