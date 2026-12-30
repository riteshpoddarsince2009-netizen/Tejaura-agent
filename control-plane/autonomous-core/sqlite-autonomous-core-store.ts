import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/index.ts';
import type {
  AutonomousTaskCheckpoint,
  AutonomousTaskEvent,
  AutonomousTaskRecord,
  AutonomousTaskStatus,
  AutonomousTaskStore,
} from './autonomous-core-types.ts';

type Row = Record<string, unknown>;

function objectValue(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || value.trim().length === 0) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function arrayValue<T>(value: unknown, fallback: T[] = []): T[] {
  if (typeof value !== 'string') return fallback;
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function toTask(row: Row): AutonomousTaskRecord {
  const error = objectValue(row.error_json);
  return {
    task_id: String(row.task_id),
    owner_id: String(row.owner_id),
    objective: String(row.objective),
    project_id: row.project_id === null ? null : String(row.project_id),
    workspace_path: row.workspace_path === null ? null : String(row.workspace_path),
    constraints: arrayValue<string>(row.constraints_json),
    research_urls: arrayValue<string>(row.research_urls_json),
    research_query: row.research_query === null ? null : String(row.research_query),
    options: objectValue(row.options_json) as unknown as AutonomousTaskRecord['options'],
    status: String(row.status) as AutonomousTaskStatus,
    phase: String(row.phase) as AutonomousTaskRecord['phase'],
    attempt: Number(row.attempt ?? 0),
    max_attempts: Number(row.max_attempts ?? 2),
    current_mission_id:
      row.current_mission_id === null ? null : String(row.current_mission_id),
    mission_ids: arrayValue<string>(row.mission_ids_json),
    clarifications: arrayValue<string>(row.clarifications_json),
    research: objectValue(row.research_json) as unknown as AutonomousTaskRecord['research'],
    plan: objectValue(row.plan_json),
    result: objectValue(row.result_json),
    error:
      Object.keys(error).length > 0
        ? {
            code: String(error.code ?? 'UNKNOWN'),
            message: String(error.message ?? 'Unknown error'),
            retryable: error.retryable === true,
          }
        : null,
    checkpoint: objectValue(row.checkpoint_json),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    started_at: row.started_at === null ? null : String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
  };
}

function toEvent(row: Row): AutonomousTaskEvent {
  return {
    event_id: Number(row.event_id),
    task_id: String(row.task_id),
    owner_id: String(row.owner_id),
    event_type: String(row.event_type),
    phase: String(row.phase),
    actor_id: String(row.actor_id),
    outcome: String(row.outcome),
    data: objectValue(row.data_json),
    created_at: String(row.created_at),
  };
}

function toCheckpoint(row: Row): AutonomousTaskCheckpoint {
  return {
    checkpoint_id: String(row.checkpoint_id),
    task_id: String(row.task_id),
    owner_id: String(row.owner_id),
    phase: String(row.phase),
    state: objectValue(row.state_json),
    created_at: String(row.created_at),
  };
}

export class SqliteAutonomousCoreStore implements AutonomousTaskStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    fs.mkdirSync(path.dirname(options.dbPath), { recursive: true });
    this.db = new DatabaseSync(options.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createTask(task: AutonomousTaskRecord): AutonomousTaskRecord {
    this.db
      .prepare(
        `INSERT INTO autonomous_tasks (
          task_id, owner_id, objective, project_id, workspace_path,
          constraints_json, research_urls_json, research_query, options_json,
          status, phase, attempt, max_attempts, current_mission_id,
          mission_ids_json, clarifications_json, research_json, plan_json,
          result_json, error_json, checkpoint_json, created_at, updated_at,
          started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.task_id,
        task.owner_id,
        task.objective,
        task.project_id,
        task.workspace_path,
        JSON.stringify(task.constraints),
        JSON.stringify(task.research_urls),
        task.research_query,
        JSON.stringify(task.options),
        task.status,
        task.phase,
        task.attempt,
        task.max_attempts,
        task.current_mission_id,
        JSON.stringify(task.mission_ids),
        JSON.stringify(task.clarifications),
        JSON.stringify(task.research),
        JSON.stringify(task.plan),
        JSON.stringify(task.result),
        task.error ? JSON.stringify(task.error) : null,
        JSON.stringify(task.checkpoint),
        task.created_at,
        task.updated_at,
        task.started_at,
        task.finished_at,
      );
    return task;
  }

  updateTask(task: AutonomousTaskRecord): AutonomousTaskRecord {
    this.db
      .prepare(
        `UPDATE autonomous_tasks SET
          objective = ?, project_id = ?, workspace_path = ?, constraints_json = ?,
          research_urls_json = ?, research_query = ?, options_json = ?, status = ?,
          phase = ?, attempt = ?, max_attempts = ?, current_mission_id = ?,
          mission_ids_json = ?, clarifications_json = ?, research_json = ?,
          plan_json = ?, result_json = ?, error_json = ?, checkpoint_json = ?,
          updated_at = ?, started_at = ?, finished_at = ?
        WHERE task_id = ? AND owner_id = ?`,
      )
      .run(
        task.objective,
        task.project_id,
        task.workspace_path,
        JSON.stringify(task.constraints),
        JSON.stringify(task.research_urls),
        task.research_query,
        JSON.stringify(task.options),
        task.status,
        task.phase,
        task.attempt,
        task.max_attempts,
        task.current_mission_id,
        JSON.stringify(task.mission_ids),
        JSON.stringify(task.clarifications),
        JSON.stringify(task.research),
        JSON.stringify(task.plan),
        JSON.stringify(task.result),
        task.error ? JSON.stringify(task.error) : null,
        JSON.stringify(task.checkpoint),
        task.updated_at,
        task.started_at,
        task.finished_at,
        task.task_id,
        task.owner_id,
      );
    return task;
  }

  getTask(ownerId: string, taskId: string): AutonomousTaskRecord | null {
    const row = this.db
      .prepare('SELECT * FROM autonomous_tasks WHERE task_id = ? AND owner_id = ?')
      .get(taskId, ownerId) as Row | undefined;
    return row ? toTask(row) : null;
  }

  listTasks(params: {
    ownerId: string;
    statuses?: readonly AutonomousTaskStatus[];
    limit?: number;
  }): AutonomousTaskRecord[] {
    const limit = Math.max(1, Math.min(200, params.limit ?? 50));
    const rows = params.statuses?.length
      ? (this.db
          .prepare(
            `SELECT * FROM autonomous_tasks
             WHERE owner_id = ? AND status IN (${params.statuses.map(() => '?').join(',')})
             ORDER BY updated_at DESC LIMIT ?`,
          )
          .all(params.ownerId, ...params.statuses, limit) as unknown as Row[])
      : (this.db
          .prepare(
            `SELECT * FROM autonomous_tasks
             WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ?`,
          )
          .all(params.ownerId, limit) as unknown as Row[]);
    return rows.map(toTask);
  }

  listActiveOwners(): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT owner_id FROM autonomous_tasks
         WHERE status IN ('researching','planning','awaiting_approval','queued','running','verifying','recovering')`,
      )
      .all() as unknown as Row[];
    return rows.map((row) => String(row.owner_id));
  }

  appendEvent(event: Omit<AutonomousTaskEvent, 'event_id'>): AutonomousTaskEvent {
    const result = this.db
      .prepare(
        `INSERT INTO autonomous_task_events (
          task_id, owner_id, event_type, phase, actor_id, outcome, data_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.task_id,
        event.owner_id,
        event.event_type,
        event.phase,
        event.actor_id,
        event.outcome,
        JSON.stringify(event.data),
        event.created_at,
      );
    return { ...event, event_id: Number(result.lastInsertRowid) };
  }

  listEvents(ownerId: string, taskId: string, afterEventId = 0): AutonomousTaskEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM autonomous_task_events
         WHERE owner_id = ? AND task_id = ? AND event_id > ?
         ORDER BY event_id ASC LIMIT 500`,
      )
      .all(ownerId, taskId, afterEventId) as unknown as Row[];
    return rows.map(toEvent);
  }

  addCheckpoint(checkpoint: AutonomousTaskCheckpoint): AutonomousTaskCheckpoint {
    this.db
      .prepare(
        `INSERT INTO autonomous_task_checkpoints (
          checkpoint_id, task_id, owner_id, phase, state_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        checkpoint.checkpoint_id,
        checkpoint.task_id,
        checkpoint.owner_id,
        checkpoint.phase,
        JSON.stringify(checkpoint.state),
        checkpoint.created_at,
      );
    return checkpoint;
  }

  listCheckpoints(ownerId: string, taskId: string): AutonomousTaskCheckpoint[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM autonomous_task_checkpoints
         WHERE owner_id = ? AND task_id = ? ORDER BY created_at ASC LIMIT 200`,
      )
      .all(ownerId, taskId) as unknown as Row[];
    return rows.map(toCheckpoint);
  }
}
