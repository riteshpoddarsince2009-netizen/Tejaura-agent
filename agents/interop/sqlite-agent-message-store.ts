import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../../control-plane/db/migrations.ts';
import {
  AGENT_MESSAGE_CONTRACT_VERSION,
  type AgentMessageEventRecord,
  type AgentMessageFilter,
  type AgentMessagePatch,
  type AgentMessageRecord,
  type AgentMessageStore,
} from './agent-message-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Agent message store requires a safe database path.');
  }
  return dbPath;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toMessage(row: Record<string, unknown>): AgentMessageRecord {
  return {
    message_id: String(row.message_id),
    contract_version: AGENT_MESSAGE_CONTRACT_VERSION,
    correlation_id: String(row.correlation_id),
    causation_id: row.causation_id ? String(row.causation_id) : null,
    parent_message_id: row.parent_message_id ? String(row.parent_message_id) : null,
    owner_id: String(row.owner_id),
    sender_agent_id: String(row.sender_agent_id),
    sender_department_id: String(row.sender_department_id),
    recipient_agent_id: String(row.recipient_agent_id),
    recipient_department_id: String(row.recipient_department_id),
    mission_id: row.mission_id ? String(row.mission_id) : null,
    task_id: row.task_id ? String(row.task_id) : null,
    project_id: row.project_id ? String(row.project_id) : null,
    message_type: row.message_type as AgentMessageRecord['message_type'],
    priority: row.priority as AgentMessageRecord['priority'],
    payload_schema: String(row.payload_schema),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    required_permissions: parseJson<string[]>(row.required_permissions_json, []),
    created_at: String(row.created_at),
    expires_at: String(row.expires_at),
    acknowledged_at: row.acknowledged_at ? String(row.acknowledged_at) : null,
    delivered_at: row.delivered_at ? String(row.delivered_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
    cancelled_at: row.cancelled_at ? String(row.cancelled_at) : null,
    acknowledgement_status:
      row.acknowledgement_status as AgentMessageRecord['acknowledgement_status'],
    delivery_status: row.delivery_status as AgentMessageRecord['delivery_status'],
    delivery_attempts: Number(row.delivery_attempts ?? 0),
    max_attempts: Number(row.max_attempts ?? 3),
    next_attempt_at: row.next_attempt_at ? String(row.next_attempt_at) : null,
    timeout_ms: Number(row.timeout_ms ?? 30_000),
    last_error: row.last_error ? String(row.last_error) : null,
    result: row.result_json
      ? parseJson<Record<string, unknown>>(row.result_json, {})
      : null,
    approval_id: row.approval_id ? String(row.approval_id) : null,
    linked_task_id: row.linked_task_id ? String(row.linked_task_id) : null,
    idempotency_key: row.idempotency_key ? String(row.idempotency_key) : null,
    fingerprint: String(row.fingerprint),
    depth: Number(row.depth ?? 0),
    max_depth: Number(row.max_depth ?? 3),
    recovery_count: Number(row.recovery_count ?? 0),
    updated_at: String(row.updated_at),
  };
}

function toEvent(row: Record<string, unknown>): AgentMessageEventRecord {
  return {
    event_id: Number(row.event_id),
    message_id: String(row.message_id),
    event_type: String(row.event_type),
    from_status: row.from_status ? String(row.from_status) : null,
    to_status: row.to_status ? String(row.to_status) : null,
    actor_id: String(row.actor_id),
    detail: String(row.detail),
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    created_at: String(row.created_at),
  };
}

export class SqliteAgentMessageStore implements AgentMessageStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createMessage(
    message: AgentMessageRecord,
    event: Omit<AgentMessageEventRecord, 'event_id'>,
  ): { created: boolean; message: AgentMessageRecord } {
    if (message.idempotency_key) {
      const existing = this.findByIdempotencyKey(message.owner_id, message.idempotency_key);
      if (existing) return { created: false, message: existing };
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO agent_messages (
            message_id, contract_version, correlation_id, causation_id, parent_message_id,
            owner_id, sender_agent_id, sender_department_id, recipient_agent_id,
            recipient_department_id, mission_id, task_id, project_id, message_type, priority,
            payload_schema, payload_json, required_permissions_json, created_at, expires_at,
            acknowledged_at, delivered_at, completed_at, cancelled_at, acknowledgement_status,
            delivery_status, delivery_attempts, max_attempts, next_attempt_at, timeout_ms,
            last_error, result_json, approval_id, linked_task_id, idempotency_key, fingerprint,
            depth, max_depth, recovery_count, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          )`,
        )
        .run(
          message.message_id,
          message.contract_version,
          message.correlation_id,
          message.causation_id,
          message.parent_message_id,
          message.owner_id,
          message.sender_agent_id,
          message.sender_department_id,
          message.recipient_agent_id,
          message.recipient_department_id,
          message.mission_id,
          message.task_id,
          message.project_id,
          message.message_type,
          message.priority,
          message.payload_schema,
          JSON.stringify(message.payload),
          JSON.stringify(message.required_permissions),
          message.created_at,
          message.expires_at,
          message.acknowledged_at,
          message.delivered_at,
          message.completed_at,
          message.cancelled_at,
          message.acknowledgement_status,
          message.delivery_status,
          message.delivery_attempts,
          message.max_attempts,
          message.next_attempt_at,
          message.timeout_ms,
          message.last_error,
          message.result ? JSON.stringify(message.result) : null,
          message.approval_id,
          message.linked_task_id,
          message.idempotency_key,
          message.fingerprint,
          message.depth,
          message.max_depth,
          message.recovery_count,
          message.updated_at,
        );
      this.insertEvent(event);
      this.db.exec('COMMIT');
      return { created: true, message };
    } catch (err) {
      this.db.exec('ROLLBACK');
      if (message.idempotency_key) {
        const existing = this.findByIdempotencyKey(message.owner_id, message.idempotency_key);
        if (existing) return { created: false, message: existing };
      }
      throw err;
    }
  }

  getMessage(ownerId: string, messageId: string): AgentMessageRecord | null {
    const row = this.db
      .prepare('SELECT * FROM agent_messages WHERE owner_id = ? AND message_id = ?')
      .get(ownerId, messageId) as Record<string, unknown> | undefined;
    return row ? toMessage(row) : null;
  }

  findByIdempotencyKey(ownerId: string, key: string): AgentMessageRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM agent_messages WHERE owner_id = ? AND idempotency_key = ? LIMIT 1',
      )
      .get(ownerId, key) as Record<string, unknown> | undefined;
    return row ? toMessage(row) : null;
  }

  findByFingerprint(
    ownerId: string,
    fingerprint: string,
    sinceIso: string,
  ): AgentMessageRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM agent_messages
         WHERE owner_id = ? AND fingerprint = ? AND created_at >= ?
           AND delivery_status NOT IN ('cancelled','expired','rejected')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(ownerId, fingerprint, sinceIso) as Record<string, unknown> | undefined;
    return row ? toMessage(row) : null;
  }

  listMessages(ownerId: string, filter: AgentMessageFilter = {}): AgentMessageRecord[] {
    const { where, params } = this.buildWhere(ownerId, filter);
    const limit = Math.max(1, Math.min(filter.limit ?? 100, 500));
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_messages WHERE ${where}
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(...params, limit) as Record<string, unknown>[];
    return rows.map(toMessage);
  }

  listEvents(messageId: string): AgentMessageEventRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM agent_message_events WHERE message_id = ? ORDER BY event_id ASC',
      )
      .all(messageId) as Record<string, unknown>[];
    return rows.map(toEvent);
  }

  claimDueMessages(
    nowIso: string,
    limit: number,
    ownerId?: string,
  ): AgentMessageRecord[] {
    const bounded = Math.max(1, Math.min(limit, 100));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const ownerClause = ownerId ? 'AND owner_id = ?' : '';
      const params: Array<string | number> = [nowIso, nowIso];
      if (ownerId) params.push(ownerId);
      const rows = this.db
        .prepare(
          `SELECT * FROM agent_messages
           WHERE delivery_status = 'queued'
             AND acknowledgement_status != 'rejected'
             AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
             AND expires_at > ?
             ${ownerClause}
           ORDER BY CASE priority
             WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
             created_at ASC
           LIMIT ?`,
        )
        .all(...params, bounded) as Record<string, unknown>[];
      const claimed: AgentMessageRecord[] = [];
      for (const row of rows) {
        const message = toMessage(row);
        const nextAttempts = message.delivery_attempts + 1;
        this.db
          .prepare(
            `UPDATE agent_messages
             SET delivery_status = 'processing', delivery_attempts = ?, next_attempt_at = NULL,
                 updated_at = ?
             WHERE message_id = ? AND delivery_status = 'queued'`,
          )
          .run(nextAttempts, nowIso, message.message_id);
        const updated = this.getById(message.message_id);
        if (updated) {
          this.insertEvent({
            message_id: message.message_id,
            event_type: 'message.claimed',
            from_status: 'queued',
            to_status: 'processing',
            actor_id: 'system:agent_interop',
            detail: `Delivery attempt ${nextAttempts} claimed.`,
            metadata: { attempt: nextAttempts },
            created_at: nowIso,
          });
          claimed.push(updated);
        }
      }
      this.db.exec('COMMIT');
      return claimed;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  updateMessage(
    messageId: string,
    patch: AgentMessagePatch,
    event: Omit<AgentMessageEventRecord, 'event_id'>,
  ): AgentMessageRecord | null {
    const existing = this.getById(messageId);
    if (!existing) return null;
    const columns: string[] = [];
    const values: Array<string | number | null> = [];
    const add = (column: string, value: string | number | null) => {
      columns.push(`${column} = ?`);
      values.push(value);
    };
    if (patch.acknowledgement_status !== undefined) {
      add('acknowledgement_status', patch.acknowledgement_status);
    }
    if (patch.delivery_status !== undefined) add('delivery_status', patch.delivery_status);
    if (patch.acknowledged_at !== undefined) add('acknowledged_at', patch.acknowledged_at);
    if (patch.delivered_at !== undefined) add('delivered_at', patch.delivered_at);
    if (patch.completed_at !== undefined) add('completed_at', patch.completed_at);
    if (patch.cancelled_at !== undefined) add('cancelled_at', patch.cancelled_at);
    if (patch.next_attempt_at !== undefined) add('next_attempt_at', patch.next_attempt_at);
    if (patch.last_error !== undefined) add('last_error', patch.last_error);
    if (patch.result !== undefined) {
      add('result_json', patch.result ? JSON.stringify(patch.result) : null);
    }
    if (patch.approval_id !== undefined) add('approval_id', patch.approval_id);
    if (patch.linked_task_id !== undefined) add('linked_task_id', patch.linked_task_id);
    if (patch.recovery_count !== undefined) add('recovery_count', patch.recovery_count);
    add('updated_at', patch.updated_at ?? event.created_at);
    if (columns.length === 0) return existing;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(`UPDATE agent_messages SET ${columns.join(', ')} WHERE message_id = ?`)
        .run(...values, messageId);
      this.insertEvent(event);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.getById(messageId);
  }

  expireMessages(nowIso: string, ownerId?: string): AgentMessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_messages
         WHERE delivery_status IN ('queued','processing','delivered','blocked')
           AND expires_at <= ?
           ${ownerId ? 'AND owner_id = ?' : ''}`,
      )
      .all(...(ownerId ? [nowIso, ownerId] : [nowIso])) as Record<string, unknown>[];
    const expired: AgentMessageRecord[] = [];
    for (const row of rows) {
      const message = toMessage(row);
      const updated = this.updateMessage(
        message.message_id,
        { delivery_status: 'expired', next_attempt_at: null, updated_at: nowIso },
        {
          message_id: message.message_id,
          event_type: 'message.expired',
          from_status: message.delivery_status,
          to_status: 'expired',
          actor_id: 'system:agent_interop',
          detail: 'Message expired before delivery completed.',
          metadata: { expires_at: message.expires_at },
          created_at: nowIso,
        },
      );
      if (updated) expired.push(updated);
    }
    return expired;
  }

  recoverProcessing(olderThanIso: string, nowIso: string): AgentMessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_messages
         WHERE delivery_status = 'processing' AND updated_at <= ?`,
      )
      .all(olderThanIso) as Record<string, unknown>[];
    const recovered: AgentMessageRecord[] = [];
    for (const row of rows) {
      const message = toMessage(row);
      const updated = this.updateMessage(
        message.message_id,
        {
          delivery_status: 'queued',
          next_attempt_at: nowIso,
          last_error: 'Recovered after an interrupted delivery lease.',
          recovery_count: message.recovery_count + 1,
          updated_at: nowIso,
        },
        {
          message_id: message.message_id,
          event_type: 'message.recovered',
          from_status: 'processing',
          to_status: 'queued',
          actor_id: 'system:agent_interop',
          detail: 'Interrupted delivery returned to the queue.',
          metadata: { previous_attempts: message.delivery_attempts },
          created_at: nowIso,
        },
      );
      if (updated) recovered.push(updated);
    }
    return recovered;
  }

  countMessages(
    ownerId: string,
    filter: Omit<AgentMessageFilter, 'limit'>,
  ): number {
    const { where, params } = this.buildWhere(ownerId, filter);
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM agent_messages WHERE ${where}`)
      .get(...params) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  stats(ownerId: string, projectId?: string | null): {
    total: number;
    by_delivery_status: Record<string, number>;
    by_message_type: Record<string, number>;
    pending_acknowledgement: number;
    duplicate_risk: number;
  } {
    const projectClause = projectId ? 'AND project_id = ?' : '';
    const params = projectId ? [ownerId, projectId] : [ownerId];
    const statusRows = this.db
      .prepare(
        `SELECT delivery_status, COUNT(*) AS count FROM agent_messages
         WHERE owner_id = ? ${projectClause} GROUP BY delivery_status`,
      )
      .all(...params) as Array<{ delivery_status: string; count: number }>;
    const typeRows = this.db
      .prepare(
        `SELECT message_type, COUNT(*) AS count FROM agent_messages
         WHERE owner_id = ? ${projectClause} GROUP BY message_type`,
      )
      .all(...params) as Array<{ message_type: string; count: number }>;
    const pending = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM agent_messages
         WHERE owner_id = ? ${projectClause} AND acknowledgement_status = 'pending'`,
      )
      .get(...params) as { count?: number } | undefined;
    const total = Object.values(statusRows).reduce(
      (sum, row) => sum + Number(row.count),
      0,
    );
    return {
      total,
      by_delivery_status: Object.fromEntries(
        statusRows.map((row) => [row.delivery_status, Number(row.count)]),
      ),
      by_message_type: Object.fromEntries(
        typeRows.map((row) => [row.message_type, Number(row.count)]),
      ),
      pending_acknowledgement: Number(pending?.count ?? 0),
      duplicate_risk: this.countDuplicateFingerprints(ownerId, projectId),
    };
  }

  private countDuplicateFingerprints(ownerId: string, projectId?: string | null): number {
    const projectClause = projectId ? 'AND project_id = ?' : '';
    const params = projectId ? [ownerId, projectId] : [ownerId];
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM (
           SELECT fingerprint FROM agent_messages
           WHERE owner_id = ? ${projectClause}
           GROUP BY fingerprint HAVING COUNT(*) > 1
         )`,
      )
      .get(...params) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  private getById(messageId: string): AgentMessageRecord | null {
    const row = this.db
      .prepare('SELECT * FROM agent_messages WHERE message_id = ?')
      .get(messageId) as Record<string, unknown> | undefined;
    return row ? toMessage(row) : null;
  }

  private insertEvent(event: Omit<AgentMessageEventRecord, 'event_id'>): void {
    this.db
      .prepare(
        `INSERT INTO agent_message_events
          (message_id, event_type, from_status, to_status, actor_id, detail, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.message_id,
        event.event_type,
        event.from_status,
        event.to_status,
        event.actor_id,
        event.detail,
        JSON.stringify(event.metadata),
        event.created_at,
      );
  }

  private buildWhere(
    ownerId: string,
    filter: AgentMessageFilter,
  ): { where: string; params: Array<string | number> } {
    const clauses = ['owner_id = ?'];
    const params: Array<string | number> = [ownerId];
    if (filter.since) {
      clauses.push('created_at >= ?');
      params.push(filter.since);
    }
    if (filter.agent_id) {
      clauses.push('(sender_agent_id = ? OR recipient_agent_id = ?)');
      params.push(filter.agent_id, filter.agent_id);
    }
    const fields: Array<[keyof AgentMessageFilter, string]> = [
      ['sender_agent_id', 'sender_agent_id'],
      ['recipient_agent_id', 'recipient_agent_id'],
      ['project_id', 'project_id'],
      ['mission_id', 'mission_id'],
      ['task_id', 'task_id'],
      ['correlation_id', 'correlation_id'],
      ['message_type', 'message_type'],
      ['delivery_status', 'delivery_status'],
      ['acknowledgement_status', 'acknowledgement_status'],
    ];
    for (const [key, column] of fields) {
      const value = filter[key];
      if (typeof value === 'string' && value.length > 0) {
        clauses.push(`${column} = ?`);
        params.push(value);
      }
    }
    return { where: clauses.join(' AND '), params };
  }
}
