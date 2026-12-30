import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import { redactSensitiveText, redactSensitiveValue } from "../../execution/secret-redactor.ts";

export const TRACE_STATUSES = ["running", "completed", "failed", "blocked", "cancelled"] as const;
export type TraceStatus = (typeof TRACE_STATUSES)[number];

export const VERIFICATION_STATUSES = [
  "unknown",
  "pending",
  "verified",
  "failed",
  "not_required",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export interface ExecutionTraceRecord {
  trace_id: string;
  owner_id: string;
  correlation_id: string;
  root_kind: string;
  root_id: string | null;
  mission_id: string | null;
  task_id: string | null;
  agent_id: string | null;
  model_id: string | null;
  status: TraceStatus;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  input_summary: string;
  output_summary: string | null;
  error_code: string | null;
  error_message: string | null;
  verification_status: VerificationStatus;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface TraceSpanRecord {
  span_id: string;
  trace_id: string;
  parent_span_id: string | null;
  name: string;
  component: string;
  actor_type: "owner" | "agent" | "system" | "adapter";
  actor_id: string | null;
  status: TraceStatus;
  detail: string;
  metadata: Record<string, unknown>;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
  created_at: string;
}

export interface ExecutionTraceStore {
  close(): void;
  createTrace(trace: ExecutionTraceRecord): ExecutionTraceRecord;
  updateTrace(trace: ExecutionTraceRecord): ExecutionTraceRecord;
  getTrace(ownerId: string, traceId: string): ExecutionTraceRecord | null;
  getTraceById(traceId: string): ExecutionTraceRecord | null;
  listTraces(
    ownerId: string,
    filter?: { limit?: number; status?: TraceStatus; taskId?: string; missionId?: string },
  ): ExecutionTraceRecord[];
  listByCorrelation(ownerId: string, correlationId: string, limit?: number): ExecutionTraceRecord[];
  createSpan(span: TraceSpanRecord): TraceSpanRecord;
  listSpans(traceId: string): TraceSpanRecord[];
  prune(ownerId: string, keep: number): number;
}

function safePath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Execution trace store requires a safe database path.");
  }
  return dbPath;
}

function parseJson(
  value: unknown,
  fallback: Record<string, unknown> = {},
): Record<string, unknown> {
  if (typeof value !== "string" || value.trim().length === 0) return fallback;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : fallback;
  } catch {
    return fallback;
  }
}

function toTrace(row: Record<string, unknown>): ExecutionTraceRecord {
  return {
    trace_id: String(row.trace_id),
    owner_id: String(row.owner_id),
    correlation_id: String(row.correlation_id),
    root_kind: String(row.root_kind),
    root_id: row.root_id === null ? null : String(row.root_id),
    mission_id: row.mission_id === null ? null : String(row.mission_id),
    task_id: row.task_id === null ? null : String(row.task_id),
    agent_id: row.agent_id === null ? null : String(row.agent_id),
    model_id: row.model_id === null ? null : String(row.model_id),
    status: row.status as TraceStatus,
    started_at: String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
    duration_ms: row.duration_ms === null ? null : Number(row.duration_ms),
    input_summary: String(row.input_summary ?? ""),
    output_summary: row.output_summary === null ? null : String(row.output_summary),
    error_code: row.error_code === null ? null : String(row.error_code),
    error_message: row.error_message === null ? null : String(row.error_message),
    verification_status: row.verification_status as VerificationStatus,
    metadata: parseJson(row.metadata_json),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toSpan(row: Record<string, unknown>): TraceSpanRecord {
  return {
    span_id: String(row.span_id),
    trace_id: String(row.trace_id),
    parent_span_id: row.parent_span_id === null ? null : String(row.parent_span_id),
    name: String(row.name),
    component: String(row.component),
    actor_type: row.actor_type as TraceSpanRecord["actor_type"],
    actor_id: row.actor_id === null ? null : String(row.actor_id),
    status: row.status as TraceStatus,
    detail: String(row.detail ?? ""),
    metadata: parseJson(row.metadata_json),
    started_at: String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
    duration_ms: row.duration_ms === null ? null : Number(row.duration_ms),
    created_at: String(row.created_at),
  };
}

export class SqliteExecutionTraceStore implements ExecutionTraceStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(safePath(options.dbPath));
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createTrace(trace: ExecutionTraceRecord): ExecutionTraceRecord {
    this.db
      .prepare(
        `INSERT INTO execution_traces (
          trace_id, owner_id, correlation_id, root_kind, root_id, mission_id, task_id,
          agent_id, model_id, status, started_at, finished_at, duration_ms,
          input_summary, output_summary, error_code, error_message,
          verification_status, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        trace.trace_id,
        trace.owner_id,
        trace.correlation_id,
        trace.root_kind,
        trace.root_id,
        trace.mission_id,
        trace.task_id,
        trace.agent_id,
        trace.model_id,
        trace.status,
        trace.started_at,
        trace.finished_at,
        trace.duration_ms,
        trace.input_summary,
        trace.output_summary,
        trace.error_code,
        trace.error_message,
        trace.verification_status,
        JSON.stringify(trace.metadata),
        trace.created_at,
        trace.updated_at,
      );
    return trace;
  }

  updateTrace(trace: ExecutionTraceRecord): ExecutionTraceRecord {
    this.db
      .prepare(
        `UPDATE execution_traces SET
          owner_id = ?, correlation_id = ?, root_kind = ?, root_id = ?, mission_id = ?,
          task_id = ?, agent_id = ?, model_id = ?, status = ?, started_at = ?,
          finished_at = ?, duration_ms = ?, input_summary = ?, output_summary = ?,
          error_code = ?, error_message = ?, verification_status = ?,
          metadata_json = ?, updated_at = ?
         WHERE trace_id = ?`,
      )
      .run(
        trace.owner_id,
        trace.correlation_id,
        trace.root_kind,
        trace.root_id,
        trace.mission_id,
        trace.task_id,
        trace.agent_id,
        trace.model_id,
        trace.status,
        trace.started_at,
        trace.finished_at,
        trace.duration_ms,
        trace.input_summary,
        trace.output_summary,
        trace.error_code,
        trace.error_message,
        trace.verification_status,
        JSON.stringify(trace.metadata),
        trace.updated_at,
        trace.trace_id,
      );
    return trace;
  }

  getTrace(ownerId: string, traceId: string): ExecutionTraceRecord | null {
    const row = this.db
      .prepare("SELECT * FROM execution_traces WHERE owner_id = ? AND trace_id = ?")
      .get(ownerId, traceId) as Record<string, unknown> | undefined;
    return row ? toTrace(row) : null;
  }

  getTraceById(traceId: string): ExecutionTraceRecord | null {
    const row = this.db
      .prepare("SELECT * FROM execution_traces WHERE trace_id = ?")
      .get(traceId) as Record<string, unknown> | undefined;
    return row ? toTrace(row) : null;
  }

  listTraces(
    ownerId: string,
    filter: { limit?: number; status?: TraceStatus; taskId?: string; missionId?: string } = {},
  ): ExecutionTraceRecord[] {
    const limit = Math.min(Math.max(filter.limit ?? 50, 1), 500);
    const rows = this.db
      .prepare(
        `SELECT * FROM execution_traces
         WHERE owner_id = ?
           AND (? IS NULL OR status = ?)
           AND (? IS NULL OR task_id = ?)
           AND (? IS NULL OR mission_id = ?)
         ORDER BY started_at DESC LIMIT ?`,
      )
      .all(
        ownerId,
        filter.status ?? null,
        filter.status ?? null,
        filter.taskId ?? null,
        filter.taskId ?? null,
        filter.missionId ?? null,
        filter.missionId ?? null,
        limit,
      ) as Record<string, unknown>[];
    return rows.map(toTrace);
  }

  listByCorrelation(ownerId: string, correlationId: string, limit = 100): ExecutionTraceRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM execution_traces
         WHERE owner_id = ? AND correlation_id = ?
         ORDER BY started_at ASC LIMIT ?`,
      )
      .all(ownerId, correlationId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toTrace);
  }

  createSpan(span: TraceSpanRecord): TraceSpanRecord {
    this.db
      .prepare(
        `INSERT INTO execution_trace_spans (
          span_id, trace_id, parent_span_id, name, component, actor_type, actor_id,
          status, detail, metadata_json, started_at, finished_at, duration_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        span.span_id,
        span.trace_id,
        span.parent_span_id,
        span.name,
        span.component,
        span.actor_type,
        span.actor_id,
        span.status,
        span.detail,
        JSON.stringify(span.metadata),
        span.started_at,
        span.finished_at,
        span.duration_ms,
        span.created_at,
      );
    return span;
  }

  listSpans(traceId: string): TraceSpanRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM execution_trace_spans WHERE trace_id = ? ORDER BY started_at ASC, created_at ASC",
      )
      .all(traceId) as Record<string, unknown>[];
    return rows.map(toSpan);
  }

  prune(ownerId: string, keep: number): number {
    const safeKeep = Math.max(1, keep);
    const result = this.db
      .prepare(
        `DELETE FROM execution_traces
         WHERE owner_id = ? AND trace_id NOT IN (
           SELECT trace_id FROM execution_traces WHERE owner_id = ?
           ORDER BY started_at DESC LIMIT ?
         )`,
      )
      .run(ownerId, ownerId, safeKeep);
    return Number(result.changes ?? 0);
  }
}

export interface TraceStartInput {
  owner_id: string;
  correlation_id: string;
  root_kind: string;
  root_id?: string | null;
  mission_id?: string | null;
  task_id?: string | null;
  agent_id?: string | null;
  model_id?: string | null;
  input_summary?: string;
  metadata?: Record<string, unknown>;
  started_at?: string;
}

export interface SpanInput {
  parent_span_id?: string | null;
  name: string;
  component: string;
  actor_type?: TraceSpanRecord["actor_type"];
  actor_id?: string | null;
  status?: TraceStatus;
  detail?: string;
  metadata?: Record<string, unknown>;
  started_at?: string;
  finished_at?: string | null;
}

export interface TraceFinishInput {
  status: TraceStatus;
  owner_id?: string;
  output_summary?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  verification_status?: VerificationStatus;
  mission_id?: string | null;
  task_id?: string | null;
  agent_id?: string | null;
  model_id?: string | null;
  metadata?: Record<string, unknown>;
  finished_at?: string;
}

export interface TraceDetail {
  trace: ExecutionTraceRecord;
  spans: TraceSpanRecord[];
}

function clip(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}...`;
}

export class ExecutionTraceService {
  private readonly store: ExecutionTraceStore;
  private readonly clock: () => Date;
  private readonly retention: number;
  private writes = 0;

  constructor(options: { store: ExecutionTraceStore; clock?: () => Date; retention?: number }) {
    this.store = options.store;
    this.clock = options.clock ?? (() => new Date());
    this.retention = Math.max(100, options.retention ?? 5_000);
  }

  startTrace(input: TraceStartInput): ExecutionTraceRecord {
    const now = input.started_at ?? this.clock().toISOString();
    const inputSummary = redactSensitiveText(clip(input.input_summary ?? "", 1_000)).value;
    const metadata = redactSensitiveValue(input.metadata ?? {}).value as Record<string, unknown>;
    const trace: ExecutionTraceRecord = {
      trace_id: `trace_${crypto.randomUUID()}`,
      owner_id: input.owner_id,
      correlation_id: input.correlation_id,
      root_kind: input.root_kind,
      root_id: input.root_id ?? null,
      mission_id: input.mission_id ?? null,
      task_id: input.task_id ?? null,
      agent_id: input.agent_id ?? null,
      model_id: input.model_id ?? null,
      status: "running",
      started_at: now,
      finished_at: null,
      duration_ms: null,
      input_summary: inputSummary,
      output_summary: null,
      error_code: null,
      error_message: null,
      verification_status: "unknown",
      metadata,
      created_at: now,
      updated_at: now,
    };
    this.store.createTrace(trace);
    this.writes += 1;
    if (this.writes % 100 === 0) {
      this.store.prune(trace.owner_id, this.retention);
    }
    return trace;
  }

  recordSpan(traceId: string, input: SpanInput): TraceSpanRecord | null {
    const now = this.clock().toISOString();
    const startedAt = input.started_at ?? now;
    const finishedAt =
      input.finished_at ?? (input.status && input.status !== "running" ? now : null);
    const detail = redactSensitiveText(clip(input.detail ?? "", 2_000)).value;
    const metadata = redactSensitiveValue(input.metadata ?? {}).value as Record<string, unknown>;
    const span: TraceSpanRecord = {
      span_id: `span_${crypto.randomUUID()}`,
      trace_id: traceId,
      parent_span_id: input.parent_span_id ?? null,
      name: input.name,
      component: input.component,
      actor_type: input.actor_type ?? "system",
      actor_id: input.actor_id ?? null,
      status: input.status ?? "completed",
      detail,
      metadata,
      started_at: startedAt,
      finished_at: finishedAt,
      duration_ms:
        finishedAt === null
          ? null
          : Math.max(0, new Date(finishedAt).getTime() - new Date(startedAt).getTime()),
      created_at: now,
    };
    try {
      return this.store.createSpan(span);
    } catch {
      return null;
    }
  }

  finishTrace(traceId: string, input: TraceFinishInput): ExecutionTraceRecord | null {
    const existing = this.store.getTraceById(traceId);
    if (!existing) return null;
    if (
      input.owner_id &&
      existing.owner_id !== input.owner_id &&
      existing.owner_id !== "anonymous"
    ) {
      return null;
    }
    const now = input.finished_at ?? this.clock().toISOString();
    const metadata = redactSensitiveValue({
      ...existing.metadata,
      ...(input.metadata ?? {}),
    }).value as Record<string, unknown>;
    const updated: ExecutionTraceRecord = {
      ...existing,
      owner_id: input.owner_id ?? existing.owner_id,
      mission_id: input.mission_id ?? existing.mission_id,
      task_id: input.task_id ?? existing.task_id,
      agent_id: input.agent_id ?? existing.agent_id,
      model_id: input.model_id ?? existing.model_id,
      status: input.status,
      finished_at: now,
      duration_ms: Math.max(0, new Date(now).getTime() - new Date(existing.started_at).getTime()),
      output_summary:
        input.output_summary === undefined || input.output_summary === null
          ? existing.output_summary
          : redactSensitiveText(clip(input.output_summary, 1_000)).value,
      error_code: input.error_code ?? existing.error_code,
      error_message:
        input.error_message === undefined || input.error_message === null
          ? existing.error_message
          : redactSensitiveText(clip(input.error_message, 1_000)).value,
      verification_status: input.verification_status ?? existing.verification_status,
      metadata,
      updated_at: now,
    };
    this.store.updateTrace(updated);
    return updated;
  }

  getTrace(ownerId: string, traceId: string): TraceDetail | null {
    const trace = this.store.getTrace(ownerId, traceId);
    if (!trace) return null;
    return { trace, spans: this.store.listSpans(traceId) };
  }

  listTraces(
    ownerId: string,
    filter?: { limit?: number; status?: TraceStatus; taskId?: string; missionId?: string },
  ): ExecutionTraceRecord[] {
    return this.store.listTraces(ownerId, filter);
  }

  listByCorrelation(ownerId: string, correlationId: string): TraceDetail[] {
    return this.store
      .listByCorrelation(ownerId, correlationId)
      .map((trace) => ({ trace, spans: this.store.listSpans(trace.trace_id) }));
  }

  async traceOperation<T>(
    input: TraceStartInput,
    operation: (trace: ExecutionTraceRecord) => Promise<T> | T,
  ): Promise<T> {
    const trace = this.startTrace(input);
    try {
      const result = await operation(trace);
      this.finishTrace(trace.trace_id, {
        status: "completed",
        output_summary: "Operation completed.",
        verification_status: "not_required",
      });
      return result;
    } catch (error) {
      this.finishTrace(trace.trace_id, {
        status: "failed",
        error_code: "OPERATION_FAILED",
        error_message: error instanceof Error ? error.message : "Unknown operation error.",
        verification_status: "failed",
      });
      throw error;
    }
  }
}
