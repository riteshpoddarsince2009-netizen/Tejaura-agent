import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  ToolInvocationRecord,
  ToolRecord,
  ToolStore,
} from './tool-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Tool store requires a safe database path.');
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

function toTool(row: Record<string, unknown>): ToolRecord {
  return {
    tool_id: String(row.tool_id),
    name: String(row.name),
    description: String(row.description),
    risk_level: row.risk_level as ToolRecord['risk_level'],
    permission_scope: String(row.permission_scope),
    policy_action: String(row.policy_action),
    environment: row.environment as ToolRecord['environment'],
    input_schema: parseJson<Record<string, unknown>>(row.input_schema_json, {}),
    destructive: Number(row.destructive) === 1,
    requires_approval: Number(row.requires_approval) === 1,
    enabled: Number(row.enabled) === 1,
    allowed_agent_ids: parseJson<string[]>(row.allowed_agent_ids_json, []),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toInvocation(row: Record<string, unknown>): ToolInvocationRecord {
  return {
    invocation_id: String(row.invocation_id),
    run_id: row.run_id === null ? null : String(row.run_id),
    tool_name: String(row.tool_name),
    args_hash: String(row.args_hash),
    args: parseJson<Record<string, unknown>>(row.args_json, {}),
    result: parseJson<Record<string, unknown> | null>(row.result_json, null),
    error: parseJson<ToolInvocationRecord['error']>(row.error_json, null),
    status: row.status as ToolInvocationRecord['status'],
    duration_ms: Number(row.duration_ms),
    approval_id: row.approval_id === null ? null : String(row.approval_id),
    created_at: String(row.created_at),
  };
}

export class SqliteToolStore implements ToolStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  seed(tool: ToolRecord): void {
    this.insertTool(tool, 'DO NOTHING');
  }

  upsert(tool: ToolRecord): void {
    this.insertTool(
      tool,
      `DO UPDATE SET
        description = excluded.description,
        risk_level = excluded.risk_level,
        permission_scope = excluded.permission_scope,
        policy_action = excluded.policy_action,
        environment = excluded.environment,
        input_schema_json = excluded.input_schema_json,
        destructive = excluded.destructive,
        requires_approval = excluded.requires_approval,
        enabled = excluded.enabled,
        allowed_agent_ids_json = excluded.allowed_agent_ids_json,
        updated_at = excluded.updated_at`,
    );
  }

  disableToolsByPrefix(prefix: string): number {
    const result = this.db
      .prepare('UPDATE tool_registry SET enabled = 0 WHERE instr(name, ?) = 1')
      .run(prefix);
    return Number(result.changes);
  }

  private insertTool(tool: ToolRecord, conflictClause: string): void {
    this.db
      .prepare(
        `INSERT INTO tool_registry (
          tool_id, name, description, risk_level, permission_scope, policy_action,
          environment, input_schema_json, destructive, requires_approval, enabled,
          allowed_agent_ids_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(name) ${conflictClause}`,
      )
      .run(
        tool.tool_id,
        tool.name,
        tool.description,
        tool.risk_level,
        tool.permission_scope,
        tool.policy_action,
        tool.environment,
        JSON.stringify(tool.input_schema),
        tool.destructive ? 1 : 0,
        tool.requires_approval ? 1 : 0,
        tool.enabled ? 1 : 0,
        JSON.stringify(tool.allowed_agent_ids),
        tool.created_at,
        tool.updated_at,
      );
  }

  getTool(name: string): ToolRecord | null {
    const row = this.db
      .prepare('SELECT * FROM tool_registry WHERE name = ?')
      .get(name) as Record<string, unknown> | undefined;
    return row ? toTool(row) : null;
  }

  listTools(): ToolRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM tool_registry ORDER BY name ASC')
      .all() as Record<string, unknown>[];
    return rows.map(toTool);
  }

  recordInvocation(record: ToolInvocationRecord): ToolInvocationRecord {
    this.db
      .prepare(
        `INSERT INTO tool_invocations (
          invocation_id, run_id, tool_name, args_hash, args_json, result_json,
          error_json, status, duration_ms, approval_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.invocation_id,
        record.run_id,
        record.tool_name,
        record.args_hash,
        JSON.stringify(record.args),
        record.result ? JSON.stringify(record.result) : null,
        record.error ? JSON.stringify(record.error) : null,
        record.status,
        record.duration_ms,
        record.approval_id,
        record.created_at,
      );
    const row = this.db
      .prepare('SELECT * FROM tool_invocations WHERE invocation_id = ?')
      .get(record.invocation_id) as Record<string, unknown> | undefined;
    return toInvocation(row!);
  }

  listInvocations(params: { runId?: string; limit?: number }): ToolInvocationRecord[] {
    const limit = Math.min(Math.max(params.limit ?? 100, 1), 500);
    const rows = params.runId
      ? (this.db
          .prepare(
            'SELECT * FROM tool_invocations WHERE run_id = ? ORDER BY created_at DESC LIMIT ?',
          )
          .all(params.runId, limit) as Record<string, unknown>[])
      : (this.db
          .prepare('SELECT * FROM tool_invocations ORDER BY created_at DESC LIMIT ?')
          .all(limit) as Record<string, unknown>[]);
    return rows.map(toInvocation);
  }
}
