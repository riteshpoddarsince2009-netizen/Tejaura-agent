import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  DesktopActionEventRecord,
  DesktopActionFilters,
  DesktopActionRecord,
  DesktopSessionRecord,
  DesktopStore,
} from "./desktop-types.ts";

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toSession(row: Record<string, unknown>): DesktopSessionRecord {
  return {
    session_id: String(row.session_id),
    owner_id: String(row.owner_id),
    device_id: String(row.device_id),
    status: row.status as DesktopSessionRecord["status"],
    mode: String(row.mode),
    visible: Number(row.visible) === 1,
    recording: Number(row.recording) === 1,
    gesture_enabled: Number(row.gesture_enabled) === 1,
    voice_enabled: Number(row.voice_enabled) === 1,
    wake_word: String(row.wake_word),
    emergency_stop_hotkey: String(row.emergency_stop_hotkey),
    current_task: row.current_task === null ? null : String(row.current_task),
    steps: json<string[]>(row.steps_json, []),
    last_heartbeat_at: row.last_heartbeat_at === null ? null : String(row.last_heartbeat_at),
    started_at: String(row.started_at),
    updated_at: String(row.updated_at),
    stopped_at: row.stopped_at === null ? null : String(row.stopped_at),
    stop_reason: row.stop_reason === null ? null : String(row.stop_reason),
    emergency_stopped_at:
      row.emergency_stopped_at === null ? null : String(row.emergency_stopped_at),
    expires_at: String(row.expires_at),
  };
}

function toAction(row: Record<string, unknown>): DesktopActionRecord {
  return {
    action_id: String(row.action_id),
    session_id: String(row.session_id),
    owner_id: String(row.owner_id),
    device_id: String(row.device_id),
    tool_name: String(row.tool_name),
    title: String(row.title),
    args: json<Record<string, unknown>>(row.args_json, {}),
    risk: row.risk as DesktopActionRecord["risk"],
    status: row.status as DesktopActionRecord["status"],
    requires_approval: Number(row.requires_approval) === 1,
    requires_on_screen_confirm: Number(row.requires_on_screen_confirm) === 1,
    visible_session_required: Number(row.visible_session_required) === 1,
    approval_id: row.approval_id === null ? null : String(row.approval_id),
    requested_at: String(row.requested_at),
    approved_by: row.approved_by === null ? null : String(row.approved_by),
    approved_at: row.approved_at === null ? null : String(row.approved_at),
    confirmed_at: row.confirmed_at === null ? null : String(row.confirmed_at),
    denied_reason: row.denied_reason === null ? null : String(row.denied_reason),
    dispatched_at: row.dispatched_at === null ? null : String(row.dispatched_at),
    completed_at: row.completed_at === null ? null : String(row.completed_at),
    result: row.result_json === null ? null : json<Record<string, unknown>>(row.result_json, {}),
    evidence: json<string[]>(row.evidence_json, []),
    failure_code: row.failure_code === null ? null : String(row.failure_code),
    expires_at: String(row.expires_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toEvent(row: Record<string, unknown>): DesktopActionEventRecord {
  return {
    event_id: String(row.event_id),
    action_id: row.action_id === null ? null : String(row.action_id),
    session_id: String(row.session_id),
    owner_id: String(row.owner_id),
    event_type: String(row.event_type),
    detail: json<Record<string, unknown>>(row.detail_json, {}),
    created_at: String(row.created_at),
  };
}

export class SqliteDesktopStore implements DesktopStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes("\0")) {
      throw new Error("Desktop store requires a safe database path.");
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createSession(record: DesktopSessionRecord): DesktopSessionRecord {
    this.db
      .prepare(
        `INSERT INTO desktop_sessions (
          session_id, owner_id, device_id, status, mode, visible, recording,
          gesture_enabled, voice_enabled, wake_word, emergency_stop_hotkey,
          current_task, steps_json, last_heartbeat_at, started_at, updated_at,
          stopped_at, stop_reason, emergency_stopped_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.session_id,
        record.owner_id,
        record.device_id,
        record.status,
        record.mode,
        record.visible ? 1 : 0,
        record.recording ? 1 : 0,
        record.gesture_enabled ? 1 : 0,
        record.voice_enabled ? 1 : 0,
        record.wake_word,
        record.emergency_stop_hotkey,
        record.current_task,
        JSON.stringify(record.steps),
        record.last_heartbeat_at,
        record.started_at,
        record.updated_at,
        record.stopped_at,
        record.stop_reason,
        record.emergency_stopped_at,
        record.expires_at,
      );
    return this.getSession(record.session_id, record.owner_id)!;
  }

  getSession(sessionId: string, ownerId: string): DesktopSessionRecord | null {
    const row = this.db
      .prepare("SELECT * FROM desktop_sessions WHERE session_id = ? AND owner_id = ?")
      .get(sessionId, ownerId) as Record<string, unknown> | undefined;
    return row ? toSession(row) : null;
  }

  getActiveSessionForDevice(deviceId: string, ownerId: string): DesktopSessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM desktop_sessions
         WHERE device_id = ? AND owner_id = ? AND status = 'active'
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(deviceId, ownerId) as Record<string, unknown> | undefined;
    return row ? toSession(row) : null;
  }

  listSessions(ownerId: string, limit = 50): DesktopSessionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM desktop_sessions WHERE owner_id = ?
         ORDER BY started_at DESC LIMIT ?`,
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 200)) as Record<string, unknown>[];
    return rows.map(toSession);
  }

  updateSession(
    sessionId: string,
    ownerId: string,
    patch: Parameters<DesktopStore["updateSession"]>[2],
    now: string,
  ): DesktopSessionRecord | null {
    const columns: string[] = [];
    const values: Array<string | number | null> = [];
    const add = (column: string, value: string | number | null) => {
      columns.push(`${column} = ?`);
      values.push(value);
    };
    if (patch.status !== undefined) add("status", patch.status);
    if (patch.current_task !== undefined) add("current_task", patch.current_task);
    if (patch.steps !== undefined) add("steps_json", JSON.stringify(patch.steps));
    if (patch.last_heartbeat_at !== undefined) add("last_heartbeat_at", patch.last_heartbeat_at);
    if (patch.stopped_at !== undefined) add("stopped_at", patch.stopped_at);
    if (patch.stop_reason !== undefined) add("stop_reason", patch.stop_reason);
    if (patch.emergency_stopped_at !== undefined) {
      add("emergency_stopped_at", patch.emergency_stopped_at);
    }
    add("updated_at", patch.updated_at ?? now);
    values.push(sessionId, ownerId);
    const result = this.db
      .prepare(
        `UPDATE desktop_sessions SET ${columns.join(", ")} WHERE session_id = ? AND owner_id = ?`,
      )
      .run(...values);
    if (Number(result.changes) === 0) return null;
    return this.getSession(sessionId, ownerId);
  }

  createAction(record: DesktopActionRecord): DesktopActionRecord {
    this.db
      .prepare(
        `INSERT INTO desktop_actions (
          action_id, session_id, owner_id, device_id, tool_name, title, args_json,
          risk, status, requires_approval, requires_on_screen_confirm,
          visible_session_required, approval_id, requested_at, approved_by,
          approved_at, confirmed_at, denied_reason, dispatched_at, completed_at,
          result_json, evidence_json, failure_code, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.action_id,
        record.session_id,
        record.owner_id,
        record.device_id,
        record.tool_name,
        record.title,
        JSON.stringify(record.args),
        record.risk,
        record.status,
        record.requires_approval ? 1 : 0,
        record.requires_on_screen_confirm ? 1 : 0,
        record.visible_session_required ? 1 : 0,
        record.approval_id,
        record.requested_at,
        record.approved_by,
        record.approved_at,
        record.confirmed_at,
        record.denied_reason,
        record.dispatched_at,
        record.completed_at,
        record.result === null ? null : JSON.stringify(record.result),
        JSON.stringify(record.evidence),
        record.failure_code,
        record.expires_at,
        record.created_at,
        record.updated_at,
      );
    return this.getAction(record.action_id, record.owner_id)!;
  }

  getAction(actionId: string, ownerId: string): DesktopActionRecord | null {
    const row = this.db
      .prepare("SELECT * FROM desktop_actions WHERE action_id = ? AND owner_id = ?")
      .get(actionId, ownerId) as Record<string, unknown> | undefined;
    return row ? toAction(row) : null;
  }

  getActionForDevice(actionId: string, deviceId: string): DesktopActionRecord | null {
    const row = this.db
      .prepare("SELECT * FROM desktop_actions WHERE action_id = ? AND device_id = ?")
      .get(actionId, deviceId) as Record<string, unknown> | undefined;
    return row ? toAction(row) : null;
  }

  listActions(ownerId: string, filters: DesktopActionFilters = {}): DesktopActionRecord[] {
    const where = ["owner_id = ?"];
    const values: Array<string | number | null> = [ownerId];
    if (filters.session_id) {
      where.push("session_id = ?");
      values.push(filters.session_id);
    }
    if (filters.status) {
      where.push("status = ?");
      values.push(filters.status);
    }
    values.push(Math.min(Math.max(filters.limit ?? 50, 1), 200));
    const rows = this.db
      .prepare(
        `SELECT * FROM desktop_actions WHERE ${where.join(" AND ")}
         ORDER BY requested_at DESC LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toAction);
  }

  updateAction(
    actionId: string,
    ownerId: string,
    patch: Parameters<DesktopStore["updateAction"]>[2],
    now: string,
  ): DesktopActionRecord | null {
    const columns: string[] = [];
    const values: Array<string | number | null> = [];
    const add = (column: string, value: string | number | null) => {
      columns.push(`${column} = ?`);
      values.push(value);
    };
    if (patch.status !== undefined) add("status", patch.status);
    if (patch.approval_id !== undefined) add("approval_id", patch.approval_id);
    if (patch.approved_by !== undefined) add("approved_by", patch.approved_by);
    if (patch.approved_at !== undefined) add("approved_at", patch.approved_at);
    if (patch.confirmed_at !== undefined) add("confirmed_at", patch.confirmed_at);
    if (patch.denied_reason !== undefined) add("denied_reason", patch.denied_reason);
    if (patch.dispatched_at !== undefined) add("dispatched_at", patch.dispatched_at);
    if (patch.completed_at !== undefined) add("completed_at", patch.completed_at);
    if (patch.result !== undefined) {
      add("result_json", patch.result === null ? null : JSON.stringify(patch.result));
    }
    if (patch.evidence !== undefined) add("evidence_json", JSON.stringify(patch.evidence));
    if (patch.failure_code !== undefined) add("failure_code", patch.failure_code);
    add("updated_at", patch.updated_at ?? now);
    values.push(actionId, ownerId);
    const result = this.db
      .prepare(
        `UPDATE desktop_actions SET ${columns.join(", ")} WHERE action_id = ? AND owner_id = ?`,
      )
      .run(...values);
    if (Number(result.changes) === 0) return null;
    return this.getAction(actionId, ownerId);
  }

  claimNextAction(deviceId: string, ownerId: string, now: string): DesktopActionRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.* FROM desktop_actions a
         JOIN desktop_sessions s ON s.session_id = a.session_id
         WHERE a.device_id = ? AND a.owner_id = ?
           AND a.status = 'approved' AND s.status = 'active'
           AND (a.expires_at IS NULL OR a.expires_at > ?)
         ORDER BY a.requested_at ASC LIMIT 1`,
      )
      .get(deviceId, ownerId, now) as Record<string, unknown> | undefined;
    if (!row) return null;
    const actionId = String(row.action_id);
    this.db
      .prepare(
        `UPDATE desktop_actions SET status = 'dispatched', dispatched_at = ?, updated_at = ?
         WHERE action_id = ? AND owner_id = ? AND status = 'approved'`,
      )
      .run(now, now, actionId, ownerId);
    return this.getAction(actionId, ownerId);
  }

  expireActions(ownerId: string, now: string): number {
    const result = this.db
      .prepare(
        `UPDATE desktop_actions SET status = 'expired', updated_at = ?
         WHERE owner_id = ? AND status IN ('pending_owner', 'pending_confirm', 'approved')
           AND expires_at <= ?`,
      )
      .run(now, ownerId, now);
    return Number(result.changes);
  }

  stopPendingActions(ownerId: string, sessionId: string, now: string): number {
    const result = this.db
      .prepare(
        `UPDATE desktop_actions SET status = 'stopped', updated_at = ?
         WHERE owner_id = ? AND session_id = ?
           AND status IN ('pending_owner', 'pending_confirm', 'approved', 'dispatched')`,
      )
      .run(now, ownerId, sessionId);
    return Number(result.changes);
  }

  recordEvent(record: DesktopActionEventRecord): DesktopActionEventRecord {
    this.db
      .prepare(
        `INSERT INTO desktop_action_events (
          event_id, action_id, session_id, owner_id, event_type, detail_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.event_id,
        record.action_id,
        record.session_id,
        record.owner_id,
        record.event_type,
        JSON.stringify(record.detail),
        record.created_at,
      );
    return record;
  }

  listEvents(
    ownerId: string,
    filters: { session_id?: string; action_id?: string; limit?: number } = {},
  ): DesktopActionEventRecord[] {
    const where = ["owner_id = ?"];
    const values: Array<string | number | null> = [ownerId];
    if (filters.session_id) {
      where.push("session_id = ?");
      values.push(filters.session_id);
    }
    if (filters.action_id) {
      where.push("action_id = ?");
      values.push(filters.action_id);
    }
    values.push(Math.min(Math.max(filters.limit ?? 50, 1), 500));
    const rows = this.db
      .prepare(
        `SELECT * FROM desktop_action_events WHERE ${where.join(" AND ")}
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(...values) as Record<string, unknown>[];
    return rows.map(toEvent);
  }
}
