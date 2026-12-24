import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  AgentEventRecord,
  AgentLoopStore,
  AgentRunRecord,
  AgentStepRecord,
} from './agent-loop-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Agent loop store requires a safe database path.');
  }
  return dbPath;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.trim().length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

type RunRow = Record<string, unknown>;
type StepRow = Record<string, unknown>;
type EventRow = Record<string, unknown>;

function toRun(row: RunRow): AgentRunRecord {
  return {
    run_id: String(row.run_id),
    owner_id: String(row.owner_id),
    agent_id: String(row.agent_id),
    project_id: row.project_id === null ? null : String(row.project_id),
    mission_id: row.mission_id === null ? null : String(row.mission_id),
    objective: String(row.objective),
    status: row.status as AgentRunRecord['status'],
    current_step: Number(row.current_step),
    max_steps: Number(row.max_steps),
    deadline_at: row.deadline_at === null ? null : String(row.deadline_at),
    result: parseJson<Record<string, unknown> | null>(row.result_json, null),
    error: parseJson<AgentRunRecord['error']>(row.error_json, null),
    checkpoint: parseJson<Record<string, unknown>>(row.checkpoint_json, {}),
    version: Number(row.version),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
  };
}

function toStep(row: StepRow): AgentStepRecord {
  return {
    step_id: String(row.step_id),
    run_id: String(row.run_id),
    step_number: Number(row.step_number),
    status: row.status as AgentStepRecord['status'],
    decision: parseJson<Record<string, unknown> | null>(row.decision_json, null),
    tool_name: row.tool_name === null ? null : String(row.tool_name),
    tool_args: parseJson<Record<string, unknown> | null>(row.tool_args_json, null),
    observation: parseJson<Record<string, unknown> | null>(row.observation_json, null),
    error: parseJson<AgentStepRecord['error']>(row.error_json, null),
    started_at: String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
  };
}

function toEvent(row: EventRow): AgentEventRecord {
  return {
    event_id: Number(row.event_id),
    run_id: String(row.run_id),
    event_type: String(row.event_type),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    created_at: String(row.created_at),
  };
}

export class SqliteAgentLoopStore implements AgentLoopStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createRun(run: AgentRunRecord): AgentRunRecord {
    this.db
      .prepare(
        `INSERT INTO agent_runs (
          run_id, owner_id, agent_id, project_id, mission_id, objective, status,
          current_step, max_steps, deadline_at, result_json, error_json,
          checkpoint_json, version, created_at, updated_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.run_id,
        run.owner_id,
        run.agent_id,
        run.project_id,
        run.mission_id,
        run.objective,
        run.status,
        run.current_step,
        run.max_steps,
        run.deadline_at,
        run.result ? JSON.stringify(run.result) : null,
        run.error ? JSON.stringify(run.error) : null,
        JSON.stringify(run.checkpoint),
        run.version,
        run.created_at,
        run.updated_at,
        run.finished_at,
      );
    return this.getRun(run.run_id, run.owner_id)!;
  }

  getRun(runId: string, ownerId: string): AgentRunRecord | null {
    const row = this.db
      .prepare('SELECT * FROM agent_runs WHERE run_id = ? AND owner_id = ?')
      .get(runId, ownerId) as RunRow | undefined;
    return row ? toRun(row) : null;
  }

  listRuns(params: { ownerId: string; limit?: number }): AgentRunRecord[] {
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
    const rows = this.db
      .prepare('SELECT * FROM agent_runs WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(params.ownerId, limit) as RunRow[];
    return rows.map(toRun);
  }

  updateRun(params: {
    runId: string;
    ownerId: string;
    status?: AgentRunRecord['status'];
    currentStep?: number;
    result?: Record<string, unknown> | null;
    error?: AgentRunRecord['error'];
    checkpoint?: Record<string, unknown>;
    finishedAt?: string | null;
    updatedAt: string;
  }): AgentRunRecord | null {
    const existing = this.getRun(params.runId, params.ownerId);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE agent_runs SET
          status = ?, current_step = ?, result_json = ?, error_json = ?,
          checkpoint_json = ?, version = version + 1, updated_at = ?, finished_at = ?
        WHERE run_id = ? AND owner_id = ?`,
      )
      .run(
        params.status ?? existing.status,
        params.currentStep ?? existing.current_step,
        params.result === undefined
          ? existing.result
            ? JSON.stringify(existing.result)
            : null
          : params.result
            ? JSON.stringify(params.result)
            : null,
        params.error === undefined
          ? existing.error
            ? JSON.stringify(existing.error)
            : null
          : params.error
            ? JSON.stringify(params.error)
            : null,
        JSON.stringify(params.checkpoint ?? existing.checkpoint),
        params.updatedAt,
        params.finishedAt === undefined ? existing.finished_at : params.finishedAt,
        params.runId,
        params.ownerId,
      );
    return this.getRun(params.runId, params.ownerId);
  }

  createStep(step: AgentStepRecord): AgentStepRecord {
    this.db
      .prepare(
        `INSERT INTO agent_steps (
          step_id, run_id, step_number, status, decision_json, tool_name,
          tool_args_json, observation_json, error_json, started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        step.step_id,
        step.run_id,
        step.step_number,
        step.status,
        step.decision ? JSON.stringify(step.decision) : null,
        step.tool_name,
        step.tool_args ? JSON.stringify(step.tool_args) : null,
        step.observation ? JSON.stringify(step.observation) : null,
        step.error ? JSON.stringify(step.error) : null,
        step.started_at,
        step.finished_at,
      );
    const row = this.db
      .prepare('SELECT * FROM agent_steps WHERE step_id = ?')
      .get(step.step_id) as StepRow | undefined;
    return toStep(row!);
  }

  updateStep(params: {
    stepId: string;
    status: AgentStepRecord['status'];
    decision?: Record<string, unknown> | null;
    toolName?: string | null;
    toolArgs?: Record<string, unknown> | null;
    observation?: Record<string, unknown> | null;
    error?: AgentStepRecord['error'];
    finishedAt: string;
  }): AgentStepRecord | null {
    const existing = this.db
      .prepare('SELECT * FROM agent_steps WHERE step_id = ?')
      .get(params.stepId) as StepRow | undefined;
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE agent_steps SET
          status = ?, decision_json = ?, tool_name = ?, tool_args_json = ?,
          observation_json = ?, error_json = ?, finished_at = ?
        WHERE step_id = ?`,
      )
      .run(
        params.status,
        params.decision === undefined
          ? (existing.decision_json as string | null)
          : params.decision
            ? JSON.stringify(params.decision)
            : null,
        params.toolName === undefined ? (existing.tool_name as string | null) : params.toolName,
        params.toolArgs === undefined
          ? (existing.tool_args_json as string | null)
          : params.toolArgs
            ? JSON.stringify(params.toolArgs)
            : null,
        params.observation === undefined
          ? (existing.observation_json as string | null)
          : params.observation
            ? JSON.stringify(params.observation)
            : null,
        params.error === undefined
          ? (existing.error_json as string | null)
          : params.error
            ? JSON.stringify(params.error)
            : null,
        params.finishedAt,
        params.stepId,
      );
    const row = this.db
      .prepare('SELECT * FROM agent_steps WHERE step_id = ?')
      .get(params.stepId) as StepRow | undefined;
    return row ? toStep(row) : null;
  }

  listSteps(runId: string): AgentStepRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM agent_steps WHERE run_id = ? ORDER BY step_number ASC')
      .all(runId) as StepRow[];
    return rows.map(toStep);
  }

  appendEvent(event: Omit<AgentEventRecord, 'event_id'>): AgentEventRecord {
    const result = this.db
      .prepare(
        'INSERT INTO agent_events (run_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(event.run_id, event.event_type, JSON.stringify(event.payload), event.created_at);
    const row = this.db
      .prepare('SELECT * FROM agent_events WHERE event_id = ?')
      .get(Number(result.lastInsertRowid)) as EventRow | undefined;
    return toEvent(row!);
  }

  listEvents(runId: string, afterEventId = 0, limit = 500): AgentEventRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_events
         WHERE run_id = ? AND event_id > ?
         ORDER BY event_id ASC LIMIT ?`,
      )
      .all(runId, afterEventId, Math.min(Math.max(limit, 1), 1000)) as EventRow[];
    return rows.map(toEvent);
  }
}
