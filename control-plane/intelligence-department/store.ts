import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import {
  DEFAULT_OPPORTUNITY_WEIGHTS,
  type AgentPerformanceMetricRecord,
  type CioConsolidatedReport,
  type DepartmentAgentLifecycleState,
  type DepartmentExecutionState,
  type DepartmentMissionSummary,
  type ExecutionMode,
  type ExpenseRecordInput,
  type IntelligenceAgentCode,
  type IntelligenceAgentId,
  type KnowledgeCategory,
  type KnowledgeEntryRecord,
  type OpportunityScoringWeights,
  type PersistedTaskRecord,
  type TaskArtifactRecord,
  type TaskLogRecord,
} from "./types.ts";

const ALL_INTEL_AGENTS: Array<{ agent_id: IntelligenceAgentId; agent_code: IntelligenceAgentCode }> = [
  { agent_id: "chief_intelligence_officer", agent_code: "INT-001" },
  { agent_id: "strategic_planning", agent_code: "INT-002" },
  { agent_id: "business_intelligence", agent_code: "INT-003" },
  { agent_id: "opportunity_research", agent_code: "INT-004" },
  { agent_id: "market_research", agent_code: "INT-005" },
  { agent_id: "competitive_analysis", agent_code: "INT-006" },
  { agent_id: "continuous_learning", agent_code: "INT-007" },
];

export class SqliteIntelligenceDepartmentStore {
  private readonly db: DatabaseSync;
  private readonly ownsDb: boolean;

  constructor(options: { dbPath?: string; db?: DatabaseSync } = {}) {
    if (options.db) {
      this.db = options.db;
      this.ownsDb = false;
    } else {
      this.db = new DatabaseSync(options.dbPath ?? ":memory:");
      this.ownsDb = true;
    }
    this.db.exec("PRAGMA foreign_keys = ON");
    applyStage3Migrations(this.db);
  }

  close(): void {
    if (this.ownsDb) this.db.close();
  }

  createMissionShell(params: {
    missionId: string;
    ownerId: string;
    objective: string;
    selectedAgents: IntelligenceAgentId[];
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO intelligence_dept_missions (
          mission_id, owner_id, objective, status, overall_confidence, confidence_label,
          selected_agents_json, conflicts_count, escalations_count, failed_tasks_count,
          duration_ms, report_json, created_at, completed_at
        ) VALUES (?, ?, ?, 'running', 0, 'insufficient', ?, 0, 0, 0, 0, '{}', ?, ?)
        ON CONFLICT(mission_id) DO NOTHING`,
      )
      .run(
        params.missionId,
        params.ownerId,
        params.objective,
        JSON.stringify(params.selectedAgents),
        params.createdAt,
        params.createdAt,
      );
  }

  updateMissionStatus(ownerId: string, missionId: string, status: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE intelligence_dept_missions
         SET status = ?, completed_at = ?
         WHERE owner_id = ? AND mission_id = ?`,
      )
      .run(status, updatedAt, ownerId, missionId);
  }

  enqueueTask(params: {
    taskId: string;
    missionId: string;
    ownerId: string;
    agentId: IntelligenceAgentId;
    agentCode: IntelligenceAgentCode;
    round: number;
    maxRetries: number;
    timeoutMs: number;
    queuedAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO intelligence_dept_tasks (
          task_id, mission_id, owner_id, agent_id, agent_code, round, status,
          lifecycle_state, attempt_count, max_retries, timeout_ms, heartbeat_at,
          lease_owner, approval_id, blocker_code, model_request_id, model_id,
          execution_mode, duration_ms, confidence, error_code, error_message,
          result_json, queued_at, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 'QUEUED', 0, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, 'deterministic', 0, 0, NULL, NULL, '{}', ?, ?, ?)
        ON CONFLICT(task_id) DO NOTHING`,
      )
      .run(
        params.taskId,
        params.missionId,
        params.ownerId,
        params.agentId,
        params.agentCode,
        params.round,
        params.maxRetries,
        params.timeoutMs,
        params.queuedAt,
        params.queuedAt,
        params.queuedAt,
      );
  }

  claimTask(
    taskId: string,
    leaseOwner: string,
    nowIso: string,
  ): { claimed: boolean; attemptCount: number } {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(
          `SELECT lifecycle_state, attempt_count, max_retries
           FROM intelligence_dept_tasks
           WHERE task_id = ?`,
        )
        .get(taskId) as
        | { lifecycle_state: string; attempt_count: number; max_retries: number }
        | undefined;
      if (
        !row ||
        (row.lifecycle_state !== "QUEUED" && row.lifecycle_state !== "FAILED") ||
        row.attempt_count >= row.max_retries + 1
      ) {
        this.db.exec("ROLLBACK");
        return { claimed: false, attemptCount: row?.attempt_count ?? 0 };
      }
      const nextAttempt = row.attempt_count + 1;
      const res = this.db
        .prepare(
          `UPDATE intelligence_dept_tasks
           SET lifecycle_state = 'RUNNING',
               status = 'running',
               attempt_count = ?,
               lease_owner = ?,
               heartbeat_at = ?,
               started_at = CASE WHEN attempt_count = 0 THEN ? ELSE started_at END
           WHERE task_id = ?`,
        )
        .run(nextAttempt, leaseOwner, nowIso, nowIso, taskId);
      this.db.exec("COMMIT");
      return { claimed: res.changes > 0, attemptCount: nextAttempt };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  heartbeatTask(taskId: string, leaseOwner: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE intelligence_dept_tasks
         SET heartbeat_at = ?
         WHERE task_id = ? AND lease_owner = ? AND lifecycle_state = 'RUNNING'`,
      )
      .run(nowIso, taskId, leaseOwner);
  }

  transitionTaskState(
    taskId: string,
    updates: {
      lifecycleState: DepartmentExecutionState;
      status: string;
      durationMs?: number;
      confidence?: number;
      errorCode?: string | null;
      errorMessage?: string | null;
      blockerCode?: string | null;
      approvalId?: string | null;
      modelRequestId?: string | null;
      modelId?: string | null;
      executionMode?: ExecutionMode;
      resultJson?: string;
      completedAt?: string;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE intelligence_dept_tasks
         SET lifecycle_state = ?,
             status = ?,
             duration_ms = COALESCE(?, duration_ms),
             confidence = COALESCE(?, confidence),
             error_code = ?,
             error_message = ?,
             blocker_code = COALESCE(?, blocker_code),
             approval_id = COALESCE(?, approval_id),
             model_request_id = COALESCE(?, model_request_id),
             model_id = COALESCE(?, model_id),
             execution_mode = COALESCE(?, execution_mode),
             result_json = COALESCE(?, result_json),
             completed_at = COALESCE(?, completed_at)
         WHERE task_id = ?`,
      )
      .run(
        updates.lifecycleState,
        updates.status,
        updates.durationMs ?? null,
        updates.confidence ?? null,
        updates.errorCode ?? null,
        updates.errorMessage ?? null,
        updates.blockerCode ?? null,
        updates.approvalId ?? null,
        updates.modelRequestId ?? null,
        updates.modelId ?? null,
        updates.executionMode ?? null,
        updates.resultJson ?? null,
        updates.completedAt ?? null,
        taskId,
      );
  }

  appendTaskLog(entry: Omit<TaskLogRecord, "log_id"> & { log_id?: string }): TaskLogRecord {
    const logId = entry.log_id ?? `itlog_${crypto.randomBytes(6).toString("hex")}`;
    this.db
      .prepare(
        `INSERT INTO intelligence_dept_task_logs (
          log_id, task_id, mission_id, owner_id, level, event_type, message, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        logId,
        entry.task_id,
        entry.mission_id,
        entry.owner_id,
        entry.level,
        entry.event_type,
        entry.message,
        JSON.stringify(entry.metadata ?? {}),
        entry.created_at,
      );
    return { ...entry, log_id: logId };
  }

  listTaskLogs(ownerId: string, missionId: string, taskId?: string): TaskLogRecord[] {
    const sql = taskId
      ? `SELECT * FROM intelligence_dept_task_logs WHERE owner_id = ? AND mission_id = ? AND task_id = ? ORDER BY created_at ASC`
      : `SELECT * FROM intelligence_dept_task_logs WHERE owner_id = ? AND mission_id = ? ORDER BY created_at ASC`;
    const rows = (taskId
      ? this.db.prepare(sql).all(ownerId, missionId, taskId)
      : this.db.prepare(sql).all(ownerId, missionId)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      log_id: String(r.log_id),
      task_id: String(r.task_id),
      mission_id: String(r.mission_id),
      owner_id: String(r.owner_id),
      level: String(r.level) as TaskLogRecord["level"],
      event_type: String(r.event_type),
      message: String(r.message),
      metadata: JSON.parse(String(r.metadata_json || "{}")) as Record<string, unknown>,
      created_at: String(r.created_at),
    }));
  }

  saveTaskArtifact(params: {
    artifactId?: string;
    missionId: string;
    taskId: string;
    ownerId: string;
    agentId: IntelligenceAgentId;
    artifactType: string;
    schemaVersion: string;
    validated: boolean;
    validationErrors: string[];
    content: Record<string, unknown>;
    createdAt: string;
  }): TaskArtifactRecord {
    const artifactId = params.artifactId ?? `iart_${crypto.randomBytes(6).toString("hex")}`;
    const contentJson = JSON.stringify(params.content);
    const sha256 = crypto.createHash("sha256").update(contentJson).digest("hex");
    this.db
      .prepare(
        `INSERT INTO intelligence_dept_artifacts (
          artifact_id, mission_id, task_id, owner_id, agent_id, artifact_type,
          schema_version, validated, validation_errors_json, content_json, sha256, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        artifactId,
        params.missionId,
        params.taskId,
        params.ownerId,
        params.agentId,
        params.artifactType,
        params.schemaVersion,
        params.validated ? 1 : 0,
        JSON.stringify(params.validationErrors),
        contentJson,
        sha256,
        params.createdAt,
      );
    return {
      artifact_id: artifactId,
      mission_id: params.missionId,
      task_id: params.taskId,
      owner_id: params.ownerId,
      agent_id: params.agentId,
      artifact_type: params.artifactType,
      schema_version: params.schemaVersion,
      validated: params.validated,
      validation_errors: params.validationErrors,
      content: params.content,
      sha256,
      created_at: params.createdAt,
    };
  }

  listMissionArtifacts(ownerId: string, missionId: string): TaskArtifactRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM intelligence_dept_artifacts WHERE owner_id = ? AND mission_id = ? ORDER BY created_at ASC`,
      )
      .all(ownerId, missionId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      artifact_id: String(r.artifact_id),
      mission_id: String(r.mission_id),
      task_id: String(r.task_id),
      owner_id: String(r.owner_id),
      agent_id: String(r.agent_id) as IntelligenceAgentId,
      artifact_type: String(r.artifact_type),
      schema_version: String(r.schema_version),
      validated: Number(r.validated) === 1,
      validation_errors: JSON.parse(String(r.validation_errors_json || "[]")) as string[],
      content: JSON.parse(String(r.content_json || "{}")) as Record<string, unknown>,
      sha256: String(r.sha256),
      created_at: String(r.created_at),
    }));
  }

  listMissionTasks(ownerId: string, missionId: string): PersistedTaskRecord[] {
    const rows = this.db
      .prepare(
        `SELECT task_id, mission_id, owner_id, agent_id, agent_code, round, status,
                lifecycle_state, attempt_count, max_retries, timeout_ms, heartbeat_at,
                lease_owner, approval_id, blocker_code, model_request_id, model_id,
                execution_mode, duration_ms, confidence, error_code, error_message,
                queued_at, started_at, completed_at
         FROM intelligence_dept_tasks
         WHERE owner_id = ? AND mission_id = ?
         ORDER BY round ASC, agent_id ASC`,
      )
      .all(ownerId, missionId) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      task_id: String(row.task_id),
      mission_id: String(row.mission_id),
      owner_id: String(row.owner_id),
      agent_id: String(row.agent_id) as IntelligenceAgentId,
      agent_code: String(row.agent_code) as IntelligenceAgentCode,
      round: Number(row.round),
      status: String(row.status),
      lifecycle_state: String(row.lifecycle_state ?? "COMPLETED") as DepartmentExecutionState,
      attempt_count: Number(row.attempt_count ?? 1),
      max_retries: Number(row.max_retries ?? 1),
      timeout_ms: Number(row.timeout_ms ?? 15000),
      heartbeat_at: row.heartbeat_at === null ? null : String(row.heartbeat_at),
      lease_owner: row.lease_owner === null ? null : String(row.lease_owner),
      approval_id: row.approval_id === null ? null : String(row.approval_id),
      blocker_code: row.blocker_code === null ? null : String(row.blocker_code),
      model_request_id: row.model_request_id === null ? null : String(row.model_request_id),
      model_id: row.model_id === null ? null : String(row.model_id),
      execution_mode: String(row.execution_mode ?? "deterministic") as ExecutionMode,
      duration_ms: Number(row.duration_ms),
      confidence: Number(row.confidence),
      error_code: row.error_code === null ? null : String(row.error_code),
      error_message: row.error_message === null ? null : String(row.error_message),
      queued_at: row.queued_at === null ? null : String(row.queued_at),
      started_at: String(row.started_at),
      completed_at: String(row.completed_at),
    }));
  }

  recoverInterruptedMissions(nowIso: string): {
    recoveredTasks: number;
    recoveredMissions: number;
    affectedMissionIds: string[];
  } {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const interruptedTasks = this.db
        .prepare(
          `SELECT task_id, mission_id, owner_id, agent_id
           FROM intelligence_dept_tasks
           WHERE lifecycle_state IN ('QUEUED', 'RUNNING', 'REVIEW', 'WAITING_FOR_APPROVAL')`,
        )
        .all() as Array<{ task_id: string; mission_id: string; owner_id: string; agent_id: string }>;

      const affectedMissionSet = new Set<string>();
      for (const task of interruptedTasks) {
        affectedMissionSet.add(task.mission_id);
        this.db
          .prepare(
            `UPDATE intelligence_dept_tasks
             SET lifecycle_state = 'FAILED',
                 status = 'failed',
                 error_code = 'TASK_INTERRUPTED_ON_RESTART',
                 error_message = 'Task interrupted by process restart before completion; fail-closed recovery applied.',
                 blocker_code = 'TASK_INTERRUPTED_ON_RESTART',
                 completed_at = ?
             WHERE task_id = ?`,
          )
          .run(nowIso, task.task_id);

        this.appendTaskLog({
          task_id: task.task_id,
          mission_id: task.mission_id,
          owner_id: task.owner_id,
          level: "error",
          event_type: "task.recovered_after_restart",
          message: `Task ${task.task_id} (${task.agent_id}) failed closed with TASK_INTERRUPTED_ON_RESTART on startup recovery.`,
          metadata: { previous_state: "in_flight" },
          created_at: nowIso,
        });
      }

      const staleMissions = this.db
        .prepare(
          `SELECT mission_id, owner_id
           FROM intelligence_dept_missions
           WHERE status IN ('queued', 'running')`,
        )
        .all() as Array<{ mission_id: string; owner_id: string }>;

      for (const mission of staleMissions) {
        affectedMissionSet.add(mission.mission_id);
        this.db
          .prepare(
            `UPDATE intelligence_dept_missions
             SET status = 'failed',
                 completed_at = ?
             WHERE mission_id = ?`,
          )
          .run(nowIso, mission.mission_id);
      }

      // Reset lingering agent running states to available on startup
      this.db
        .prepare(
          `UPDATE intelligence_dept_agent_states
           SET lifecycle_state = CASE WHEN disabled = 1 THEN 'disabled' ELSE 'available' END,
               execution_state = CASE WHEN disabled = 1 THEN 'BLOCKED' ELSE 'IDLE' END,
               updated_at = ?
           WHERE lifecycle_state IN ('assigned', 'running', 'waiting')`,
        )
        .run(nowIso);

      this.db.exec("COMMIT");
      return {
        recoveredTasks: interruptedTasks.length,
        recoveredMissions: staleMissions.length,
        affectedMissionIds: Array.from(affectedMissionSet),
      };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  listVerifiedBillingExpenses(ownerId: string, windowStartIso: string): ExpenseRecordInput[] {
    try {
      const rows = this.db
        .prepare(
          `SELECT amount_minor, currency, vendor, purpose, status, created_at
           FROM billing_intents
           WHERE owner_id = ? AND status = 'owner_authorized' AND created_at >= ?
           ORDER BY created_at DESC
           LIMIT 200`,
        )
        .all(ownerId, windowStartIso) as Array<Record<string, unknown>>;
      return rows
        .filter((r) => String(r.currency).toUpperCase() === "USD")
        .map((r) => ({
          amount_usd: Number((Number(r.amount_minor) / 100).toFixed(2)),
          category: String(r.purpose ?? "billing_intent"),
          vendor: String(r.vendor ?? "Unknown vendor"),
          date: String(r.created_at),
          verified: true,
          source: "billing_intents",
        }));
    } catch {
      return [];
    }
  }

  saveMissionReport(report: CioConsolidatedReport): void {
    this.db
      .prepare(
        `INSERT INTO intelligence_dept_missions (
          mission_id, owner_id, objective, status, overall_confidence, confidence_label,
          selected_agents_json, conflicts_count, escalations_count, failed_tasks_count,
          duration_ms, report_json, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(mission_id) DO UPDATE SET
          status = excluded.status,
          overall_confidence = excluded.overall_confidence,
          confidence_label = excluded.confidence_label,
          conflicts_count = excluded.conflicts_count,
          escalations_count = excluded.escalations_count,
          failed_tasks_count = excluded.failed_tasks_count,
          duration_ms = excluded.duration_ms,
          report_json = excluded.report_json,
          completed_at = excluded.completed_at`,
      )
      .run(
        report.mission_id,
        report.owner_id,
        report.objective,
        report.status,
        report.overall_confidence,
        report.confidence_label,
        JSON.stringify(report.selected_agents),
        report.conflicts.length,
        report.escalations.length,
        report.failed_or_incomplete_tasks.length,
        report.duration_ms,
        JSON.stringify(report),
        report.created_at,
        report.completed_at,
      );

    for (const task of report.specialist_results) {
      const lifecycleState: DepartmentExecutionState =
        task.lifecycle_state ??
        (task.status === "completed"
          ? "COMPLETED"
          : task.status === "blocked"
            ? task.error_code === "MISSION_CANCELLED"
              ? "CANCELLED"
              : "BLOCKED"
            : "FAILED");
      this.db
        .prepare(
          `INSERT INTO intelligence_dept_tasks (
            task_id, mission_id, owner_id, agent_id, agent_code, round, status,
            lifecycle_state, model_request_id, model_id, execution_mode, blocker_code,
            duration_ms, confidence, error_code, error_message, result_json, started_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(task_id) DO UPDATE SET
            status = excluded.status,
            lifecycle_state = excluded.lifecycle_state,
            model_request_id = COALESCE(excluded.model_request_id, intelligence_dept_tasks.model_request_id),
            model_id = COALESCE(excluded.model_id, intelligence_dept_tasks.model_id),
            execution_mode = excluded.execution_mode,
            blocker_code = COALESCE(excluded.blocker_code, intelligence_dept_tasks.blocker_code),
            duration_ms = excluded.duration_ms,
            confidence = excluded.confidence,
            error_code = excluded.error_code,
            error_message = excluded.error_message,
            result_json = excluded.result_json,
            completed_at = excluded.completed_at`,
        )
        .run(
          task.task_id,
          report.mission_id,
          report.owner_id,
          task.agent_id,
          task.agent_code,
          task.round,
          task.status,
          lifecycleState,
          task.model_telemetry?.request_id ?? null,
          task.model_id ?? null,
          task.execution_mode ?? (task.model_assisted ? "hybrid_validated" : "deterministic"),
          task.status !== "completed" ? (task.error_code ?? null) : null,
          task.duration_ms,
          task.confidence,
          task.error_code ?? null,
          task.error_message ?? null,
          JSON.stringify(task),
          task.started_at,
          task.completed_at,
        );
    }
  }

  getMissionReport(ownerId: string, missionId: string): CioConsolidatedReport | null {
    const row = this.db
      .prepare("SELECT report_json FROM intelligence_dept_missions WHERE owner_id = ? AND mission_id = ?")
      .get(ownerId, missionId) as { report_json: string } | undefined;
    if (!row || row.report_json === "{}") return null;
    try {
      return JSON.parse(row.report_json) as CioConsolidatedReport;
    } catch {
      return null;
    }
  }

  listMissions(ownerId: string, limit = 25): DepartmentMissionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT mission_id, owner_id, objective, status, overall_confidence, confidence_label,
                selected_agents_json, conflicts_count, escalations_count, failed_tasks_count,
                duration_ms, created_at, completed_at
         FROM intelligence_dept_missions
         WHERE owner_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(ownerId, Math.max(1, Math.min(limit, 100))) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      mission_id: String(row.mission_id),
      owner_id: String(row.owner_id),
      objective: String(row.objective),
      status: String(row.status),
      overall_confidence: Number(row.overall_confidence),
      confidence_label: String(row.confidence_label),
      selected_agents: JSON.parse(String(row.selected_agents_json || "[]")) as IntelligenceAgentId[],
      conflicts_count: Number(row.conflicts_count),
      escalations_count: Number(row.escalations_count),
      failed_tasks_count: Number(row.failed_tasks_count),
      duration_ms: Number(row.duration_ms),
      created_at: String(row.created_at),
      completed_at: String(row.completed_at),
    }));
  }

  saveKnowledgeEntry(entry: KnowledgeEntryRecord): { inserted: boolean; entry: KnowledgeEntryRecord } {
    const existing = this.db
      .prepare(
        "SELECT * FROM intelligence_dept_knowledge WHERE owner_id = ? AND dedupe_hash = ?",
      )
      .get(entry.owner_id, entry.dedupe_hash) as Record<string, unknown> | undefined;
    if (existing) {
      return { inserted: false, entry: this.rowToKnowledge(existing) };
    }
    this.db
      .prepare(
        `INSERT INTO intelligence_dept_knowledge (
          entry_id, owner_id, mission_id, agent_id, category, title, content,
          dedupe_hash, source_date, data_date, freshness_status, contradicts_entry_id,
          superseded_by, evidence_refs_json, retrieval_tags_json,
          confidence, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.entry_id,
        entry.owner_id,
        entry.mission_id,
        entry.agent_id,
        entry.category,
        entry.title,
        entry.content,
        entry.dedupe_hash,
        entry.source_date,
        entry.data_date,
        entry.freshness_status,
        entry.contradicts_entry_id,
        entry.superseded_by ?? null,
        JSON.stringify(entry.evidence_refs ?? []),
        JSON.stringify(entry.retrieval_tags ?? []),
        entry.confidence,
        entry.status,
        entry.created_at,
        entry.updated_at,
      );
    return { inserted: true, entry };
  }

  markKnowledgeSuperseded(
    ownerId: string,
    oldEntryId: string,
    supersededByEntryId: string,
    updatedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE intelligence_dept_knowledge
         SET superseded_by = ?, status = 'archived', updated_at = ?
         WHERE owner_id = ? AND entry_id = ?`,
      )
      .run(supersededByEntryId, updatedAt, ownerId, oldEntryId);
  }

  listKnowledge(
    ownerId: string,
    filters: { category?: KnowledgeCategory; limit?: number } = {},
  ): KnowledgeEntryRecord[] {
    const clauses = ["owner_id = ?"];
    const args: Array<string | number> = [ownerId];
    if (filters.category) {
      clauses.push("category = ?");
      args.push(filters.category);
    }
    args.push(Math.max(1, Math.min(filters.limit ?? 100, 250)));
    const rows = this.db
      .prepare(
        `SELECT * FROM intelligence_dept_knowledge WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC LIMIT ?`,
      )
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map((row) => this.rowToKnowledge(row));
  }

  queryKnowledge(
    ownerId: string,
    params: { query?: string; category?: KnowledgeCategory; includeInactive?: boolean; limit?: number },
  ): Array<KnowledgeEntryRecord & { relevance_score: number }> {
    const all = this.listKnowledge(ownerId, {
      category: params.category,
      limit: 250,
    }).filter((entry) => params.includeInactive || entry.status === "active");

    const tokens = (params.query ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3);

    const scored = all.map((entry) => {
      const haystack = `${entry.title} ${entry.content} ${(entry.retrieval_tags ?? []).join(" ")}`.toLowerCase();
      let tokenMatches = 0;
      for (const tok of tokens) {
        if (haystack.includes(tok)) tokenMatches += 1;
      }
      const overlap = tokens.length > 0 ? tokenMatches / tokens.length : 0.4;
      const freshnessBoost = entry.freshness_status === "current" ? 0.2 : entry.freshness_status === "aging" ? 0.1 : 0;
      const score = Number((overlap * 0.6 + entry.confidence * 0.2 + freshnessBoost).toFixed(3));
      return { ...entry, relevance_score: score };
    });

    scored.sort((a, b) => b.relevance_score - a.relevance_score || b.created_at.localeCompare(a.created_at));
    return scored.slice(0, Math.max(1, Math.min(params.limit ?? 20, 100)));
  }

  private rowToKnowledge(row: Record<string, unknown>): KnowledgeEntryRecord {
    return {
      entry_id: String(row.entry_id),
      owner_id: String(row.owner_id),
      mission_id: row.mission_id === null ? null : String(row.mission_id),
      agent_id: String(row.agent_id) as IntelligenceAgentId,
      category: String(row.category) as KnowledgeCategory,
      title: String(row.title),
      content: String(row.content),
      dedupe_hash: String(row.dedupe_hash),
      source_date: row.source_date === null ? null : String(row.source_date),
      data_date: row.data_date === null ? null : String(row.data_date),
      freshness_status: String(row.freshness_status) as KnowledgeEntryRecord["freshness_status"],
      contradicts_entry_id:
        row.contradicts_entry_id === null ? null : String(row.contradicts_entry_id),
      superseded_by: row.superseded_by ? String(row.superseded_by) : null,
      evidence_refs: row.evidence_refs_json
        ? (JSON.parse(String(row.evidence_refs_json)) as string[])
        : [],
      retrieval_tags: row.retrieval_tags_json
        ? (JSON.parse(String(row.retrieval_tags_json)) as string[])
        : [],
      confidence: Number(row.confidence),
      status: String(row.status) as KnowledgeEntryRecord["status"],
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  setAgentState(params: {
    ownerId: string;
    agentId: IntelligenceAgentId;
    lifecycleState: DepartmentAgentLifecycleState;
    executionState?: DepartmentExecutionState;
    disabled?: boolean;
    lastTaskId?: string | null;
    lastError?: string | null;
    updatedAt: string;
  }): void {
    const existing = this.db
      .prepare(
        "SELECT disabled, last_task_id, last_error, execution_state FROM intelligence_dept_agent_states WHERE owner_id = ? AND agent_id = ?",
      )
      .get(params.ownerId, params.agentId) as
      | {
          disabled: number;
          last_task_id: string | null;
          last_error: string | null;
          execution_state?: string | null;
        }
      | undefined;

    const disabledVal =
      params.disabled !== undefined ? (params.disabled ? 1 : 0) : (existing?.disabled ?? 0);
    const taskId = params.lastTaskId !== undefined ? params.lastTaskId : (existing?.last_task_id ?? null);
    const lastErr = params.lastError !== undefined ? params.lastError : (existing?.last_error ?? null);
    const execState: DepartmentExecutionState =
      params.executionState ??
      (disabledVal === 1
        ? "BLOCKED"
        : params.lifecycleState === "running" || params.lifecycleState === "assigned"
          ? "RUNNING"
          : params.lifecycleState === "waiting"
            ? "WAITING_FOR_APPROVAL"
            : params.lifecycleState === "completed"
              ? "COMPLETED"
              : params.lifecycleState === "failed"
                ? "FAILED"
                : "IDLE");

    this.db
      .prepare(
        `INSERT INTO intelligence_dept_agent_states (
          owner_id, agent_id, lifecycle_state, execution_state, disabled, last_task_id, last_error, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, agent_id) DO UPDATE SET
          lifecycle_state = excluded.lifecycle_state,
          execution_state = excluded.execution_state,
          disabled = excluded.disabled,
          last_task_id = excluded.last_task_id,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at`,
      )
      .run(
        params.ownerId,
        params.agentId,
        params.lifecycleState,
        execState,
        disabledVal,
        taskId,
        lastErr,
        params.updatedAt,
      );
  }

  getAgentStates(
    ownerId: string,
  ): Record<
    string,
    {
      lifecycle_state: DepartmentAgentLifecycleState;
      execution_state: DepartmentExecutionState;
      disabled: boolean;
      last_task_id: string | null;
      last_error: string | null;
      updated_at: string | null;
    }
  > {
    const rows = this.db
      .prepare("SELECT * FROM intelligence_dept_agent_states WHERE owner_id = ?")
      .all(ownerId) as Array<Record<string, unknown>>;
    const map: Record<
      string,
      {
        lifecycle_state: DepartmentAgentLifecycleState;
        execution_state: DepartmentExecutionState;
        disabled: boolean;
        last_task_id: string | null;
        last_error: string | null;
        updated_at: string | null;
      }
    > = {};
    for (const row of rows) {
      map[String(row.agent_id)] = {
        lifecycle_state: String(row.lifecycle_state) as DepartmentAgentLifecycleState,
        execution_state: String(row.execution_state ?? "IDLE") as DepartmentExecutionState,
        disabled: Number(row.disabled) === 1,
        last_task_id: row.last_task_id === null ? null : String(row.last_task_id),
        last_error: row.last_error === null ? null : String(row.last_error),
        updated_at: String(row.updated_at),
      };
    }
    return map;
  }

  listAgentTasks(ownerId: string, agentId: IntelligenceAgentId, limit = 20): Array<{
    task_id: string;
    mission_id: string;
    status: string;
    lifecycle_state: DepartmentExecutionState;
    attempt_count: number;
    execution_mode: ExecutionMode;
    duration_ms: number;
    confidence: number;
    error_code: string | null;
    error_message: string | null;
    started_at: string;
    completed_at: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT task_id, mission_id, status, lifecycle_state, attempt_count, execution_mode,
                duration_ms, confidence, error_code, error_message, started_at, completed_at
         FROM intelligence_dept_tasks
         WHERE owner_id = ? AND agent_id = ?
         ORDER BY completed_at DESC
         LIMIT ?`,
      )
      .all(ownerId, agentId, Math.max(1, Math.min(limit, 100))) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      task_id: String(row.task_id),
      mission_id: String(row.mission_id),
      status: String(row.status),
      lifecycle_state: String(row.lifecycle_state ?? "COMPLETED") as DepartmentExecutionState,
      attempt_count: Number(row.attempt_count ?? 1),
      execution_mode: String(row.execution_mode ?? "deterministic") as ExecutionMode,
      duration_ms: Number(row.duration_ms),
      confidence: Number(row.confidence),
      error_code: row.error_code === null ? null : String(row.error_code),
      error_message: row.error_message === null ? null : String(row.error_message),
      started_at: String(row.started_at),
      completed_at: String(row.completed_at),
    }));
  }

  getPerformanceMetrics(ownerId: string): AgentPerformanceMetricRecord[] {
    const states = this.getAgentStates(ownerId);
    const taskRows = this.db
      .prepare(
        `SELECT agent_id,
                COUNT(*) AS total_runs,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_runs,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_runs,
                SUM(CASE WHEN status = 'blocked' THEN 1 ELSE 0 END) AS blocked_runs,
                AVG(duration_ms) AS avg_duration_ms,
                AVG(confidence) AS avg_confidence,
                MAX(completed_at) AS last_run_at
         FROM intelligence_dept_tasks
         WHERE owner_id = ?
         GROUP BY agent_id`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;

    const missionStats = this.db
      .prepare(
        `SELECT COUNT(*) AS total_runs,
                SUM(CASE WHEN status IN ('completed', 'completed_with_warnings') THEN 1 ELSE 0 END) AS completed_runs,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_runs,
                SUM(CASE WHEN status = 'blocked' THEN 1 ELSE 0 END) AS blocked_runs,
                AVG(duration_ms) AS avg_duration_ms,
                AVG(overall_confidence) AS avg_confidence,
                MAX(completed_at) AS last_run_at
         FROM intelligence_dept_missions
         WHERE owner_id = ?`,
      )
      .get(ownerId) as Record<string, unknown> | undefined;

    const byAgent = new Map(taskRows.map((row) => [String(row.agent_id), row]));

    return ALL_INTEL_AGENTS.map(({ agent_id, agent_code }) => {
      const state = states[agent_id];
      const defaultState: DepartmentAgentLifecycleState = state?.disabled
        ? "disabled"
        : state?.lifecycle_state ?? "available";

      if (agent_id === "chief_intelligence_officer") {
        const total = Number(missionStats?.total_runs ?? 0);
        return {
          agent_id,
          agent_code,
          total_runs: total,
          completed_runs: Number(missionStats?.completed_runs ?? 0),
          failed_runs: Number(missionStats?.failed_runs ?? 0),
          blocked_runs: Number(missionStats?.blocked_runs ?? 0),
          avg_duration_ms: Math.round(Number(missionStats?.avg_duration_ms ?? 0)),
          avg_confidence: Number(Number(missionStats?.avg_confidence ?? 0).toFixed(2)),
          last_run_at: missionStats?.last_run_at ? String(missionStats.last_run_at) : null,
          last_status: defaultState,
          execution_state: state?.execution_state ?? "IDLE",
        };
      }

      const row = byAgent.get(agent_id);
      return {
        agent_id,
        agent_code,
        total_runs: Number(row?.total_runs ?? 0),
        completed_runs: Number(row?.completed_runs ?? 0),
        failed_runs: Number(row?.failed_runs ?? 0),
        blocked_runs: Number(row?.blocked_runs ?? 0),
        avg_duration_ms: Math.round(Number(row?.avg_duration_ms ?? 0)),
        avg_confidence: Number(Number(row?.avg_confidence ?? 0).toFixed(2)),
        last_run_at: row?.last_run_at ? String(row.last_run_at) : null,
        last_status: defaultState,
        execution_state: state?.execution_state ?? "IDLE",
      };
    });
  }

  getOpportunityWeights(ownerId: string): OpportunityScoringWeights {
    const row = this.db
      .prepare("SELECT opportunity_weights_json FROM intelligence_dept_settings WHERE owner_id = ?")
      .get(ownerId) as { opportunity_weights_json: string } | undefined;
    if (!row) return { ...DEFAULT_OPPORTUNITY_WEIGHTS };
    try {
      return { ...DEFAULT_OPPORTUNITY_WEIGHTS, ...(JSON.parse(row.opportunity_weights_json) as Partial<OpportunityScoringWeights>) };
    } catch {
      return { ...DEFAULT_OPPORTUNITY_WEIGHTS };
    }
  }

  saveOpportunityWeights(
    ownerId: string,
    weights: OpportunityScoringWeights,
    updatedAt: string,
  ): OpportunityScoringWeights {
    this.db
      .prepare(
        `INSERT INTO intelligence_dept_settings (owner_id, opportunity_weights_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(owner_id) DO UPDATE SET
           opportunity_weights_json = excluded.opportunity_weights_json,
           updated_at = excluded.updated_at`,
      )
      .run(ownerId, JSON.stringify(weights), updatedAt);
    return weights;
  }
}
