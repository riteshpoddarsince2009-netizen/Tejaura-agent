import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  PhoneActionFilters,
  PhoneActionRecord,
  PhoneActionStatus,
  PhoneAgentRecord,
  PhoneAgentStatus,
  PhoneEvidenceRecord,
  PhoneHealthRecord,
  PhonePreview,
  PhoneRoutineRecord,
  PhoneRoutineRunRecord,
  PhoneRoutineStatus,
  PhoneStore,
} from './phone-types.ts';

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toAgent(row: Record<string, unknown>): PhoneAgentRecord {
  return {
    device_id: String(row.device_id),
    owner_id: String(row.owner_id),
    status: row.status as PhoneAgentStatus,
    app_version: row.app_version === null ? null : String(row.app_version),
    android_version: row.android_version === null ? null : String(row.android_version),
    accessibility_enabled: Number(row.accessibility_enabled) === 1,
    notification_access: Number(row.notification_access) === 1,
    screenshot_capable: Number(row.screenshot_capable) === 1,
    safe_actions: json<string[]>(row.safe_actions_json, []),
    last_health_at: row.last_health_at === null ? null : String(row.last_health_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toEvidence(row: Record<string, unknown>): PhoneEvidenceRecord {
  return {
    evidence_id: String(row.evidence_id),
    action_id: String(row.action_id),
    kind: 'screenshot',
    sha256: String(row.sha256),
    storage_ref: String(row.storage_ref),
    captured_at: String(row.captured_at),
    metadata: json<Record<string, unknown>>(row.metadata_json, {}),
    created_at: String(row.created_at),
  };
}

function toAction(row: Record<string, unknown>, evidence: PhoneEvidenceRecord[]): PhoneActionRecord {
  return {
    action_id: String(row.action_id),
    owner_id: String(row.owner_id),
    device_id: String(row.device_id),
    action_type: row.action_type as PhoneActionRecord['action_type'],
    app_package: row.app_package === null ? null : String(row.app_package),
    title: String(row.title),
    preview: json<PhonePreview>(row.preview_json, {
      text: String(row.preview_text),
      app_package: row.app_package === null ? null : String(row.app_package),
      steps: [String(row.title)],
      screenshot_required: true,
      risk: row.risk as PhonePreview['risk'],
      requires_confirmation: Number(row.requires_confirmation) === 1,
      safe_action: Number(row.safe_action) === 1,
    }),
    payload: json<Record<string, unknown>>(row.payload_json, {}),
    risk: row.risk as PhoneActionRecord['risk'],
    status: row.status as PhoneActionStatus,
    requires_confirmation: Number(row.requires_confirmation) === 1,
    safe_action: Number(row.safe_action) === 1,
    routine_id: row.routine_id === null ? null : String(row.routine_id),
    requested_by: String(row.requested_by),
    requested_at: String(row.requested_at),
    approved_by: row.approved_by === null ? null : String(row.approved_by),
    approved_at: row.approved_at === null ? null : String(row.approved_at),
    denied_reason: row.denied_reason === null ? null : String(row.denied_reason),
    dispatched_at: row.dispatched_at === null ? null : String(row.dispatched_at),
    completed_at: row.completed_at === null ? null : String(row.completed_at),
    result: row.result_json === null ? null : json<Record<string, unknown>>(row.result_json, {}),
    failure_code: row.failure_code === null ? null : String(row.failure_code),
    expires_at: row.expires_at === null ? null : String(row.expires_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    evidence,
  };
}

function toRoutine(row: Record<string, unknown>): PhoneRoutineRecord {
  return {
    routine_id: String(row.routine_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    description: String(row.description),
    steps: json<PhoneRoutineRecord['steps']>(row.steps_json, []),
    status: row.status as PhoneRoutineStatus,
    approved_by: row.approved_by === null ? null : String(row.approved_by),
    approved_at: row.approved_at === null ? null : String(row.approved_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toRoutineRun(row: Record<string, unknown>): PhoneRoutineRunRecord {
  return {
    run_id: String(row.run_id),
    routine_id: String(row.routine_id),
    action_id: String(row.action_id),
    device_id: String(row.device_id),
    status: row.status as PhoneRoutineRunRecord['status'],
    started_at: row.started_at === null ? null : String(row.started_at),
    completed_at: row.completed_at === null ? null : String(row.completed_at),
    result: row.result_json === null ? null : json<Record<string, unknown>>(row.result_json, {}),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toHealth(row: Record<string, unknown>): PhoneHealthRecord {
  return {
    check_id: String(row.check_id),
    device_id: String(row.device_id),
    owner_id: String(row.owner_id),
    status: row.status as PhoneHealthRecord['status'],
    accessibility_enabled: Number(row.accessibility_enabled) === 1,
    notification_access: Number(row.notification_access) === 1,
    screenshot_capable: Number(row.screenshot_capable) === 1,
    app_version: row.app_version === null ? null : String(row.app_version),
    android_version: row.android_version === null ? null : String(row.android_version),
    details: json<Record<string, unknown>>(row.details_json, {}),
    checked_at: String(row.checked_at),
  };
}

export class SqlitePhoneStore implements PhoneStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes('\0')) {
      throw new Error('Phone store requires a safe database path.');
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  upsertAgent(record: PhoneAgentRecord): PhoneAgentRecord {
    this.db
      .prepare(
        `INSERT INTO phone_agents (
          device_id, owner_id, status, app_version, android_version,
          accessibility_enabled, notification_access, screenshot_capable,
          safe_actions_json, last_health_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          owner_id = excluded.owner_id,
          app_version = excluded.app_version,
          android_version = excluded.android_version,
          accessibility_enabled = excluded.accessibility_enabled,
          notification_access = excluded.notification_access,
          screenshot_capable = excluded.screenshot_capable,
          last_health_at = excluded.last_health_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        record.device_id,
        record.owner_id,
        record.status,
        record.app_version,
        record.android_version,
        record.accessibility_enabled ? 1 : 0,
        record.notification_access ? 1 : 0,
        record.screenshot_capable ? 1 : 0,
        JSON.stringify(record.safe_actions),
        record.last_health_at,
        record.created_at,
        record.updated_at,
      );
    return this.getAgent(record.device_id, record.owner_id)!;
  }

  getAgent(deviceId: string, ownerId: string): PhoneAgentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM phone_agents WHERE device_id = ? AND owner_id = ?')
      .get(deviceId, ownerId) as Record<string, unknown> | undefined;
    return row ? toAgent(row) : null;
  }

  listAgents(ownerId: string): PhoneAgentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM phone_agents WHERE owner_id = ? ORDER BY updated_at DESC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toAgent);
  }

  setAgentStatus(
    deviceId: string,
    ownerId: string,
    status: PhoneAgentStatus,
    updatedAt: string,
  ): PhoneAgentRecord | null {
    const result = this.db
      .prepare(
        `UPDATE phone_agents SET status = ?, updated_at = ?
         WHERE device_id = ? AND owner_id = ? AND status != 'revoked'`,
      )
      .run(status, updatedAt, deviceId, ownerId);
    if (Number(result.changes) === 0) return null;
    return this.getAgent(deviceId, ownerId);
  }

  setSafeActions(
    deviceId: string,
    ownerId: string,
    actions: string[],
    updatedAt: string,
  ): PhoneAgentRecord | null {
    const result = this.db
      .prepare(
        `UPDATE phone_agents SET safe_actions_json = ?, updated_at = ?
         WHERE device_id = ? AND owner_id = ? AND status = 'active'`,
      )
      .run(JSON.stringify(actions), updatedAt, deviceId, ownerId);
    if (Number(result.changes) === 0) return null;
    return this.getAgent(deviceId, ownerId);
  }

  createAction(record: PhoneActionRecord): PhoneActionRecord {
    this.db
      .prepare(
        `INSERT INTO phone_actions (
          action_id, owner_id, device_id, action_type, app_package, title,
          preview_text, preview_json, payload_json, risk, status,
          requires_confirmation, safe_action, routine_id, requested_by,
          requested_at, approved_by, approved_at, denied_reason, dispatched_at,
          completed_at, result_json, failure_code, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.action_id,
        record.owner_id,
        record.device_id,
        record.action_type,
        record.app_package,
        record.title,
        record.preview.text,
        JSON.stringify(record.preview),
        JSON.stringify(record.payload),
        record.risk,
        record.status,
        record.requires_confirmation ? 1 : 0,
        record.safe_action ? 1 : 0,
        record.routine_id,
        record.requested_by,
        record.requested_at,
        record.approved_by,
        record.approved_at,
        record.denied_reason,
        record.dispatched_at,
        record.completed_at,
        record.result === null ? null : JSON.stringify(record.result),
        record.failure_code,
        record.expires_at,
        record.created_at,
        record.updated_at,
      );
    return this.getAction(record.action_id, record.owner_id)!;
  }

  getAction(actionId: string, ownerId: string): PhoneActionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM phone_actions WHERE action_id = ? AND owner_id = ?')
      .get(actionId, ownerId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return toAction(row, this.listEvidence(actionId));
  }

  expireActions(ownerId: string, now: string): number {
    const result = this.db
      .prepare(
        `UPDATE phone_actions SET status = 'expired', updated_at = ?
         WHERE owner_id = ? AND status IN ('pending_owner', 'approved')
           AND expires_at IS NOT NULL AND expires_at <= ?`,
      )
      .run(now, ownerId, now);
    return Number(result.changes);
  }

  listActions(ownerId: string, filters: PhoneActionFilters): PhoneActionRecord[] {
    const where = ['owner_id = ?'];
    const args: Array<string | number> = [ownerId];
    if (filters.status) {
      where.push('status = ?');
      args.push(filters.status);
    }
    if (filters.device_id) {
      where.push('device_id = ?');
      args.push(filters.device_id);
    }
    if (filters.routine_id) {
      where.push('routine_id = ?');
      args.push(filters.routine_id);
    }
    const limit = Math.max(1, Math.min(200, filters.limit ?? 50));
    args.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM phone_actions WHERE ${where.join(' AND ')}
         ORDER BY requested_at DESC LIMIT ?`,
      )
      .all(...args) as Record<string, unknown>[];
    return rows.map((row) => toAction(row, this.listEvidence(String(row.action_id))));
  }

  updateAction(
    actionId: string,
    ownerId: string,
    patch: Partial<
      Pick<
        PhoneActionRecord,
        | 'status'
        | 'approved_by'
        | 'approved_at'
        | 'denied_reason'
        | 'dispatched_at'
        | 'completed_at'
        | 'result'
        | 'failure_code'
        | 'expires_at'
      >
    >,
    updatedAt: string,
  ): PhoneActionRecord | null {
    const columns: Record<string, string> = {
      status: 'status',
      approved_by: 'approved_by',
      approved_at: 'approved_at',
      denied_reason: 'denied_reason',
      dispatched_at: 'dispatched_at',
      completed_at: 'completed_at',
      result: 'result_json',
      failure_code: 'failure_code',
      expires_at: 'expires_at',
    };
    const sets: string[] = ['updated_at = ?'];
    const args: Array<string | number | null> = [updatedAt];
    for (const [key, column] of Object.entries(columns)) {
      if (!(key in patch)) continue;
      const value = (patch as Record<string, unknown>)[key];
      sets.push(`${column} = ?`);
      if (key === 'result') args.push(value === null ? null : JSON.stringify(value));
      else if (typeof value === 'boolean') args.push(value ? 1 : 0);
      else args.push(value as string | number | null);
    }
    args.push(actionId, ownerId);
    const result = this.db
      .prepare(
        `UPDATE phone_actions SET ${sets.join(', ')}
         WHERE action_id = ? AND owner_id = ?`,
      )
      .run(...args);
    if (Number(result.changes) === 0) return null;
    return this.getAction(actionId, ownerId);
  }

  claimNextAction(
    deviceId: string,
    ownerId: string,
    dispatchedAt: string,
  ): PhoneActionRecord | null {
    const row = this.db
      .prepare(
        `SELECT action_id FROM phone_actions
         WHERE device_id = ? AND owner_id = ? AND status = 'approved'
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY requested_at ASC LIMIT 1`,
      )
      .get(deviceId, ownerId, dispatchedAt) as { action_id?: string } | undefined;
    if (!row?.action_id) return null;
    const updated = this.db
      .prepare(
        `UPDATE phone_actions SET status = 'dispatched', dispatched_at = ?, updated_at = ?
         WHERE action_id = ? AND status = 'approved'`,
      )
      .run(dispatchedAt, dispatchedAt, row.action_id);
    if (Number(updated.changes) === 0) return null;
    return this.getAction(row.action_id, ownerId);
  }

  addEvidence(record: PhoneEvidenceRecord): PhoneEvidenceRecord {
    this.db
      .prepare(
        `INSERT INTO phone_action_evidence (
          evidence_id, action_id, kind, sha256, storage_ref, captured_at, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.evidence_id,
        record.action_id,
        record.kind,
        record.sha256,
        record.storage_ref,
        record.captured_at,
        JSON.stringify(record.metadata),
        record.created_at,
      );
    return record;
  }

  listEvidence(actionId: string): PhoneEvidenceRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM phone_action_evidence WHERE action_id = ? ORDER BY created_at ASC',
      )
      .all(actionId) as Record<string, unknown>[];
    return rows.map(toEvidence);
  }

  createRoutine(record: PhoneRoutineRecord): PhoneRoutineRecord {
    this.db
      .prepare(
        `INSERT INTO phone_routines (
          routine_id, owner_id, name, description, steps_json, status,
          approved_by, approved_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.routine_id,
        record.owner_id,
        record.name,
        record.description,
        JSON.stringify(record.steps),
        record.status,
        record.approved_by,
        record.approved_at,
        record.created_at,
        record.updated_at,
      );
    return this.getRoutine(record.routine_id, record.owner_id)!;
  }

  getRoutine(routineId: string, ownerId: string): PhoneRoutineRecord | null {
    const row = this.db
      .prepare('SELECT * FROM phone_routines WHERE routine_id = ? AND owner_id = ?')
      .get(routineId, ownerId) as Record<string, unknown> | undefined;
    return row ? toRoutine(row) : null;
  }

  listRoutines(ownerId: string): PhoneRoutineRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM phone_routines WHERE owner_id = ? ORDER BY updated_at DESC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toRoutine);
  }

  approveRoutine(
    routineId: string,
    ownerId: string,
    approvedBy: string,
    approvedAt: string,
  ): PhoneRoutineRecord | null {
    const result = this.db
      .prepare(
        `UPDATE phone_routines SET status = 'approved', approved_by = ?, approved_at = ?, updated_at = ?
         WHERE routine_id = ? AND owner_id = ? AND status != 'disabled'`,
      )
      .run(approvedBy, approvedAt, approvedAt, routineId, ownerId);
    if (Number(result.changes) === 0) return null;
    return this.getRoutine(routineId, ownerId);
  }

  setRoutineStatus(
    routineId: string,
    ownerId: string,
    status: PhoneRoutineStatus,
    updatedAt: string,
  ): PhoneRoutineRecord | null {
    const result = this.db
      .prepare(
        'UPDATE phone_routines SET status = ?, updated_at = ? WHERE routine_id = ? AND owner_id = ?',
      )
      .run(status, updatedAt, routineId, ownerId);
    if (Number(result.changes) === 0) return null;
    return this.getRoutine(routineId, ownerId);
  }

  createRoutineRun(record: PhoneRoutineRunRecord): PhoneRoutineRunRecord {
    this.db
      .prepare(
        `INSERT INTO phone_routine_runs (
          run_id, routine_id, action_id, device_id, status, started_at, completed_at,
          result_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.run_id,
        record.routine_id,
        record.action_id,
        record.device_id,
        record.status,
        record.started_at,
        record.completed_at,
        record.result === null ? null : JSON.stringify(record.result),
        record.created_at,
        record.updated_at,
      );
    return this.getRoutineRunByAction(record.action_id)!;
  }

  getRoutineRunByAction(actionId: string): PhoneRoutineRunRecord | null {
    const row = this.db
      .prepare('SELECT * FROM phone_routine_runs WHERE action_id = ?')
      .get(actionId) as Record<string, unknown> | undefined;
    return row ? toRoutineRun(row) : null;
  }

  updateRoutineRun(
    runId: string,
    patch: Partial<
      Pick<PhoneRoutineRunRecord, 'status' | 'started_at' | 'completed_at' | 'result'>
    >,
    updatedAt: string,
  ): PhoneRoutineRunRecord | null {
    const sets: string[] = ['updated_at = ?'];
    const args: Array<string | null> = [updatedAt];
    for (const key of ['status', 'started_at', 'completed_at', 'result'] as const) {
      if (!(key in patch)) continue;
      const value = patch[key];
      sets.push(`${key === 'result' ? 'result_json' : key} = ?`);
      if (key === 'result') args.push(value === null ? null : JSON.stringify(value));
      else args.push((value as string | null) ?? null);
    }
    args.push(runId);
    const result = this.db
      .prepare(`UPDATE phone_routine_runs SET ${sets.join(', ')} WHERE run_id = ?`)
      .run(...args);
    if (Number(result.changes) === 0) return null;
    const row = this.db
      .prepare('SELECT * FROM phone_routine_runs WHERE run_id = ?')
      .get(runId) as Record<string, unknown> | undefined;
    return row ? toRoutineRun(row) : null;
  }

  createHealthCheck(record: PhoneHealthRecord): PhoneHealthRecord {
    this.db
      .prepare(
        `INSERT INTO phone_health_checks (
          check_id, device_id, owner_id, status, accessibility_enabled,
          notification_access, screenshot_capable, app_version, android_version,
          details_json, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.check_id,
        record.device_id,
        record.owner_id,
        record.status,
        record.accessibility_enabled ? 1 : 0,
        record.notification_access ? 1 : 0,
        record.screenshot_capable ? 1 : 0,
        record.app_version,
        record.android_version,
        JSON.stringify(record.details),
        record.checked_at,
      );
    return record;
  }

  listHealthChecks(deviceId: string, ownerId: string, limit = 20): PhoneHealthRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM phone_health_checks
         WHERE device_id = ? AND owner_id = ?
         ORDER BY checked_at DESC LIMIT ?`,
      )
      .all(deviceId, ownerId, Math.max(1, Math.min(100, limit))) as Record<string, unknown>[];
    return rows.map(toHealth);
  }
}
