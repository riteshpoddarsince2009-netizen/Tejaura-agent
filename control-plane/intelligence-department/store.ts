import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import {
  DEFAULT_OPPORTUNITY_WEIGHTS,
  type AgentPerformanceMetricRecord,
  type CioConsolidatedReport,
  type DepartmentAgentLifecycleState,
  type DepartmentMissionSummary,
  type IntelligenceAgentCode,
  type IntelligenceAgentId,
  type KnowledgeCategory,
  type KnowledgeEntryRecord,
  type OpportunityScoringWeights,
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
      this.db
        .prepare(
          `INSERT INTO intelligence_dept_tasks (
            task_id, mission_id, owner_id, agent_id, agent_code, round, status,
            duration_ms, confidence, error_code, error_message, result_json, started_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(task_id) DO UPDATE SET
            status = excluded.status,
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
    if (!row) return null;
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
          confidence, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        entry.confidence,
        entry.status,
        entry.created_at,
        entry.updated_at,
      );
    return { inserted: true, entry };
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
    disabled?: boolean;
    lastTaskId?: string | null;
    lastError?: string | null;
    updatedAt: string;
  }): void {
    const existing = this.db
      .prepare(
        "SELECT disabled, last_task_id, last_error FROM intelligence_dept_agent_states WHERE owner_id = ? AND agent_id = ?",
      )
      .get(params.ownerId, params.agentId) as
      | { disabled: number; last_task_id: string | null; last_error: string | null }
      | undefined;

    const disabledVal =
      params.disabled !== undefined ? (params.disabled ? 1 : 0) : (existing?.disabled ?? 0);
    const taskId = params.lastTaskId !== undefined ? params.lastTaskId : (existing?.last_task_id ?? null);
    const lastErr = params.lastError !== undefined ? params.lastError : (existing?.last_error ?? null);

    this.db
      .prepare(
        `INSERT INTO intelligence_dept_agent_states (
          owner_id, agent_id, lifecycle_state, disabled, last_task_id, last_error, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, agent_id) DO UPDATE SET
          lifecycle_state = excluded.lifecycle_state,
          disabled = excluded.disabled,
          last_task_id = excluded.last_task_id,
          last_error = excluded.last_error,
          updated_at = excluded.updated_at`,
      )
      .run(
        params.ownerId,
        params.agentId,
        params.lifecycleState,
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
        disabled: boolean;
        last_task_id: string | null;
        last_error: string | null;
        updated_at: string | null;
      }
    > = {};
    for (const row of rows) {
      map[String(row.agent_id)] = {
        lifecycle_state: String(row.lifecycle_state) as DepartmentAgentLifecycleState,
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
    duration_ms: number;
    confidence: number;
    error_code: string | null;
    error_message: string | null;
    started_at: string;
    completed_at: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT task_id, mission_id, status, duration_ms, confidence, error_code, error_message, started_at, completed_at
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
