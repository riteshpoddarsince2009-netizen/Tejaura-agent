import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";

export type RecoveryActionKind =
  "health_recheck" | "task_reconciliation" | "mission_reconciliation" | "backup_verification";

export interface RecoveryActionRecord {
  action_id: string;
  owner_id: string;
  kind: RecoveryActionKind;
  target: string;
  status: "running" | "completed" | "failed" | "skipped";
  detail: string;
  evidence: Record<string, unknown>;
  idempotency_key: string;
  started_at: string;
  finished_at: string | null;
  created_at: string;
}

export interface RecoveryStore {
  close(): void;
  getByIdempotency(ownerId: string, key: string): RecoveryActionRecord | null;
  insert(record: RecoveryActionRecord): RecoveryActionRecord;
  update(record: RecoveryActionRecord): RecoveryActionRecord;
  list(ownerId: string, limit?: number): RecoveryActionRecord[];
}

function safePath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Recovery store requires a safe database path.");
  }
  return dbPath;
}

function parseObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toRecord(row: Record<string, unknown>): RecoveryActionRecord {
  return {
    action_id: String(row.action_id),
    owner_id: String(row.owner_id),
    kind: row.kind as RecoveryActionKind,
    target: String(row.target),
    status: row.status as RecoveryActionRecord["status"],
    detail: String(row.detail ?? ""),
    evidence: parseObject(row.evidence_json),
    idempotency_key: String(row.idempotency_key),
    started_at: String(row.started_at),
    finished_at: row.finished_at === null ? null : String(row.finished_at),
    created_at: String(row.created_at),
  };
}

export class SqliteRecoveryStore implements RecoveryStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(safePath(options.dbPath));
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  getByIdempotency(ownerId: string, key: string): RecoveryActionRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM operational_recovery_actions WHERE owner_id = ? AND idempotency_key = ?",
      )
      .get(ownerId, key) as Record<string, unknown> | undefined;
    return row ? toRecord(row) : null;
  }

  insert(record: RecoveryActionRecord): RecoveryActionRecord {
    this.db
      .prepare(
        `INSERT INTO operational_recovery_actions (
          action_id, owner_id, kind, target, status, detail, evidence_json,
          idempotency_key, started_at, finished_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.action_id,
        record.owner_id,
        record.kind,
        record.target,
        record.status,
        record.detail,
        JSON.stringify(record.evidence),
        record.idempotency_key,
        record.started_at,
        record.finished_at,
        record.created_at,
      );
    return record;
  }

  update(record: RecoveryActionRecord): RecoveryActionRecord {
    this.db
      .prepare(
        `UPDATE operational_recovery_actions
         SET status = ?, detail = ?, evidence_json = ?, finished_at = ?
         WHERE action_id = ? AND owner_id = ?`,
      )
      .run(
        record.status,
        record.detail,
        JSON.stringify(record.evidence),
        record.finished_at,
        record.action_id,
        record.owner_id,
      );
    return record;
  }

  list(ownerId: string, limit = 50): RecoveryActionRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM operational_recovery_actions WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 200)) as Record<string, unknown>[];
    return rows.map(toRecord);
  }
}

export interface RecoveryServiceOptions {
  store: RecoveryStore;
  clock?: () => Date;
  healthRecheck?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  reconcileTasks?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  reconcileMissions?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  verifyBackup?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
}

export class RecoveryService {
  private readonly store: RecoveryStore;
  private readonly clock: () => Date;
  private readonly callbacks: Pick<
    RecoveryServiceOptions,
    "healthRecheck" | "reconcileTasks" | "reconcileMissions" | "verifyBackup"
  >;

  constructor(options: RecoveryServiceOptions) {
    this.store = options.store;
    this.clock = options.clock ?? (() => new Date());
    this.callbacks = {
      healthRecheck: options.healthRecheck,
      reconcileTasks: options.reconcileTasks,
      reconcileMissions: options.reconcileMissions,
      verifyBackup: options.verifyBackup,
    };
  }

  list(ownerId: string, limit = 50): RecoveryActionRecord[] {
    return this.store.list(ownerId, limit);
  }

  async run(
    ownerId: string,
    kind: RecoveryActionKind,
    idempotencyKey: string,
    target = "system",
  ): Promise<RecoveryActionRecord> {
    const safeKey = idempotencyKey.trim();
    if (safeKey.length < 8 || safeKey.length > 200) {
      throw new Error("Recovery idempotency key must be 8–200 characters.");
    }
    const existing = this.store.getByIdempotency(ownerId, safeKey);
    if (existing) return existing;
    const now = this.clock().toISOString();
    const action: RecoveryActionRecord = {
      action_id: `recovery_${crypto.randomUUID()}`,
      owner_id: ownerId,
      kind,
      target,
      status: "running",
      detail: "",
      evidence: {},
      idempotency_key: safeKey,
      started_at: now,
      finished_at: null,
      created_at: now,
    };
    this.store.insert(action);
    try {
      const evidence = await this.execute(kind);
      const completed: RecoveryActionRecord = {
        ...action,
        status: "completed",
        detail: `Recovery action ${kind} completed.`,
        evidence,
        finished_at: this.clock().toISOString(),
      };
      this.store.update(completed);
      return completed;
    } catch (error) {
      const failed: RecoveryActionRecord = {
        ...action,
        status: "failed",
        detail: error instanceof Error ? error.message : "Recovery action failed.",
        evidence: { error: error instanceof Error ? error.message : "unknown" },
        finished_at: this.clock().toISOString(),
      };
      this.store.update(failed);
      return failed;
    }
  }

  private async execute(kind: RecoveryActionKind): Promise<Record<string, unknown>> {
    if (kind === "health_recheck") {
      if (!this.callbacks.healthRecheck) throw new Error("Health recheck is not configured.");
      return { kind, result: await this.callbacks.healthRecheck() };
    }
    if (kind === "task_reconciliation") {
      if (!this.callbacks.reconcileTasks) throw new Error("Task reconciliation is not configured.");
      return { kind, result: await this.callbacks.reconcileTasks() };
    }
    if (kind === "mission_reconciliation") {
      if (!this.callbacks.reconcileMissions)
        throw new Error("Mission reconciliation is not configured.");
      return { kind, result: await this.callbacks.reconcileMissions() };
    }
    if (!this.callbacks.verifyBackup) throw new Error("Backup verification is not configured.");
    return { kind, result: await this.callbacks.verifyBackup() };
  }
}
