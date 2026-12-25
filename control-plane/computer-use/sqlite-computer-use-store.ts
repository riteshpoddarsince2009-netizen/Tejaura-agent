import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  ComputerUseActionRecord,
  ComputerUseSessionRecord,
  ComputerUseStore,
} from './computer-use-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Computer-use store requires a safe database path.');
  }
  return dbPath;
}

function toSession(row: Record<string, unknown>): ComputerUseSessionRecord {
  return {
    session_id: String(row.session_id),
    owner_id: String(row.owner_id),
    created_by: String(row.created_by),
    label: String(row.label),
    display: String(row.display),
    provider_id: String(row.provider_id),
    status: row.status as ComputerUseSessionRecord['status'],
    recording_path: row.recording_path === null ? null : String(row.recording_path),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    stopped_at: row.stopped_at === null ? null : String(row.stopped_at),
  };
}

function toAction(row: Record<string, unknown>): ComputerUseActionRecord {
  return {
    action_id: String(row.action_id),
    session_id: String(row.session_id),
    owner_id: String(row.owner_id),
    kind: row.kind as ComputerUseActionRecord['kind'],
    x: row.x === null ? null : Number(row.x),
    y: row.y === null ? null : Number(row.y),
    button: row.button === null ? null : String(row.button),
    text: row.text === null ? null : String(row.text),
    key: row.key === null ? null : String(row.key),
    scroll_amount: row.scroll_amount === null ? null : Number(row.scroll_amount),
    destructive: Number(row.destructive) === 1,
    approval_id: row.approval_id === null ? null : String(row.approval_id),
    status: row.status as ComputerUseActionRecord['status'],
    detail: String(row.detail),
    screenshot_path: row.screenshot_path === null ? null : String(row.screenshot_path),
    created_at: String(row.created_at),
    executed_at: row.executed_at === null ? null : String(row.executed_at),
  };
}

export class SqliteComputerUseStore implements ComputerUseStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createSession(session: ComputerUseSessionRecord): ComputerUseSessionRecord {
    this.db
      .prepare(
        `INSERT INTO computer_use_sessions (
          session_id, owner_id, created_by, label, display, provider_id,
          status, recording_path, created_at, updated_at, stopped_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        session.session_id,
        session.owner_id,
        session.created_by,
        session.label,
        session.display,
        session.provider_id,
        session.status,
        session.recording_path,
        session.created_at,
        session.updated_at,
        session.stopped_at,
      );
    return this.getSession(session.session_id, session.owner_id)!;
  }

  getSession(sessionId: string, ownerId: string): ComputerUseSessionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM computer_use_sessions WHERE session_id = ? AND owner_id = ?')
      .get(sessionId, ownerId) as Record<string, unknown> | undefined;
    return row ? toSession(row) : null;
  }

  listSessions(ownerId: string, limit = 50): ComputerUseSessionRecord[] {
    const bounded = Math.max(1, Math.min(200, Math.round(limit)));
    const rows = this.db
      .prepare(
        'SELECT * FROM computer_use_sessions WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(ownerId, bounded) as Record<string, unknown>[];
    return rows.map(toSession);
  }

  updateSessionStatus(input: {
    sessionId: string;
    ownerId: string;
    status: ComputerUseSessionRecord['status'];
    updatedAt: string;
    stoppedAt: string | null;
    recordingPath?: string | null;
  }): ComputerUseSessionRecord | null {
    this.db
      .prepare(
        `UPDATE computer_use_sessions
         SET status = ?, updated_at = ?, stopped_at = ?,
             recording_path = COALESCE(?, recording_path)
         WHERE session_id = ? AND owner_id = ?`,
      )
      .run(
        input.status,
        input.updatedAt,
        input.stoppedAt,
        input.recordingPath ?? null,
        input.sessionId,
        input.ownerId,
      );
    return this.getSession(input.sessionId, input.ownerId);
  }

  createAction(action: ComputerUseActionRecord): ComputerUseActionRecord {
    this.db
      .prepare(
        `INSERT INTO computer_use_actions (
          action_id, session_id, owner_id, kind, x, y, button, text, key,
          scroll_amount, destructive, approval_id, status, detail,
          screenshot_path, created_at, executed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        action.action_id,
        action.session_id,
        action.owner_id,
        action.kind,
        action.x,
        action.y,
        action.button,
        action.text,
        action.key,
        action.scroll_amount,
        action.destructive ? 1 : 0,
        action.approval_id,
        action.status,
        action.detail,
        action.screenshot_path,
        action.created_at,
        action.executed_at,
      );
    return this.getAction(action.action_id, action.owner_id)!;
  }

  updateAction(input: {
    actionId: string;
    ownerId: string;
    status: ComputerUseActionRecord['status'];
    detail?: string;
    screenshotPath?: string | null;
    executedAt?: string | null;
  }): ComputerUseActionRecord | null {
    this.db
      .prepare(
        `UPDATE computer_use_actions
         SET status = ?, detail = COALESCE(?, detail),
             screenshot_path = COALESCE(?, screenshot_path),
             executed_at = COALESCE(?, executed_at)
         WHERE action_id = ? AND owner_id = ?`,
      )
      .run(
        input.status,
        input.detail ?? null,
        input.screenshotPath ?? null,
        input.executedAt ?? null,
        input.actionId,
        input.ownerId,
      );
    return this.getAction(input.actionId, input.ownerId);
  }

  listActions(sessionId: string, ownerId: string): ComputerUseActionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM computer_use_actions
         WHERE session_id = ? AND owner_id = ? ORDER BY created_at ASC`,
      )
      .all(sessionId, ownerId) as Record<string, unknown>[];
    return rows.map(toAction);
  }

  private getAction(actionId: string, ownerId: string): ComputerUseActionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM computer_use_actions WHERE action_id = ? AND owner_id = ?')
      .get(actionId, ownerId) as Record<string, unknown> | undefined;
    return row ? toAction(row) : null;
  }
}
