import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  OrganisationAgentFilters,
  OrganisationAgentRecord,
  OrganisationAgentStatus,
  OrganisationAliasRecord,
  OrganisationDepartmentRecord,
  OrganisationDispatchAssignment,
  OrganisationDispatchRecord,
  OrganisationDispatchStatus,
  OrganisationRouteAssignment,
  OrganisationRoutePlanRecord,
  OrganisationCeoAnalysis,
  OrganisationClarificationQuestion,
  OrganisationClarificationStatus,
  OrganisationDispatchRecovery,
  OrganisationRecoveryActionRecord,
} from "../../agents/organisation-types.ts";

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowToDepartment(row: Record<string, unknown>): OrganisationDepartmentRecord {
  return {
    department_id: String(row.department_id) as OrganisationDepartmentRecord["department_id"],
    name: String(row.name),
    chief_agent_id: String(row.chief_agent_id),
    mission: String(row.mission),
    active_agent_cap: Number(row.active_agent_cap),
    monthly_budget_usd: Number(row.monthly_budget_usd),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function rowToAgent(row: Record<string, unknown>): OrganisationAgentRecord {
  return {
    agent_id: String(row.agent_id),
    name: String(row.name),
    department_id: String(row.department_id) as OrganisationAgentRecord["department_id"],
    role: String(row.role),
    mission: String(row.mission),
    system_instructions: String(row.system_instructions),
    capabilities: json<string[]>(row.capabilities_json, []),
    limitations: json<string[]>(row.limitations_json, []),
    model_policy: String(row.model_policy) as OrganisationAgentRecord["model_policy"],
    preferred_model_ids: json<string[]>(row.preferred_model_ids_json, []),
    fallback_model_ids: json<string[]>(row.fallback_model_ids_json, []),
    requires_model: Number(row.requires_model) === 1,
    tool_ids: json<string[]>(row.tool_ids_json, []),
    permission_ceiling: json<string[]>(row.permission_ceiling_json, []),
    max_autonomy: String(row.max_autonomy) as OrganisationAgentRecord["max_autonomy"],
    memory_access: String(row.memory_access) as OrganisationAgentRecord["memory_access"],
    reports_to_agent_id: row.reports_to_agent_id === null ? null : String(row.reports_to_agent_id),
    runtime_binding: String(row.runtime_binding) as OrganisationAgentRecord["runtime_binding"],
    execution_agent_id: row.execution_agent_id === null ? null : String(row.execution_agent_id),
    status: String(row.status) as OrganisationAgentStatus,
    is_ceo: Number(row.is_ceo) === 1,
    input_schema: String(row.input_schema),
    output_schema: String(row.output_schema),
    acceptance_requirements: json<string[]>(row.acceptance_requirements_json, []),
    source_aliases: json<string[]>(row.source_aliases_json, []),
    version: Number(row.version),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function rowToAlias(row: Record<string, unknown>): OrganisationAliasRecord {
  return {
    alias_id: String(row.alias_id),
    agent_id: String(row.agent_id),
    source: String(row.source),
    created_at: String(row.created_at),
  };
}

function emptyAnalysis(objective = ""): OrganisationCeoAnalysis {
  return {
    objective,
    summary: "",
    mission_type: "general",
    complexity: "low",
    estimated_agents: 0,
    estimated_tasks: 0,
    max_parallel_tasks: 0,
    estimated_runtime_minutes: 0,
    budget_usd: 0,
    clarification_required: false,
    clarification_questions: [],
    missing_information: [],
    risk_flags: [],
    approval_checkpoints: [],
    department_rationales: [],
    parallel_groups: [],
    capability_gaps: [],
    model_assistance: {
      status: "not_requested",
      worker_id: null,
      runtime_type: null,
      model_name: null,
      latency_ms: null,
      external_transmission: false,
      validated: false,
      generated_at: null,
      error_code: null,
    },
  };
}

function emptyRecovery(): OrganisationDispatchRecovery {
  return {
    recommendation: "none",
    reason_codes: [],
    retryable_task_ids: [],
    non_retryable_task_ids: [],
    failed_task_ids: [],
    approval_blocked_task_ids: [],
    notes: [],
  };
}

function rowToPlan(row: Record<string, unknown>): OrganisationRoutePlanRecord {
  const parsedAnalysis = json<Partial<OrganisationCeoAnalysis>>(row.analysis_json, {});
  return {
    plan_id: String(row.plan_id),
    owner_id: String(row.owner_id),
    project_id:
      row.project_id === null || row.project_id === undefined ? null : String(row.project_id),
    mission_id: row.mission_id === null ? null : String(row.mission_id),
    objective: String(row.objective),
    mission_type: String(row.mission_type),
    status: String(row.status) as OrganisationRoutePlanRecord["status"],
    execution_ready: Number(row.execution_ready) === 1,
    assignments: json<OrganisationRouteAssignment[]>(row.assignments_json, []),
    blockers: json<string[]>(row.blockers_json, []),
    analysis: {
      ...emptyAnalysis(String(row.objective)),
      ...parsedAnalysis,
      objective: parsedAnalysis.objective ?? String(row.objective),
      mission_type: parsedAnalysis.mission_type ?? String(row.mission_type),
      model_assistance: {
        ...emptyAnalysis().model_assistance,
        ...(parsedAnalysis.model_assistance ?? {}),
      },
    },
    clarification_status: String(
      row.clarification_status ?? "not_required",
    ) as OrganisationClarificationStatus,
    clarification_questions: json<OrganisationClarificationQuestion[]>(row.clarification_json, []),
    clarification_context_ids: json<string[]>(row.clarification_context_ids_json, []),
    approval_status: String(row.approval_status ?? "pending") as "pending" | "approved",
    approved_at:
      row.approved_at === null || row.approved_at === undefined ? null : String(row.approved_at),
    approved_by:
      row.approved_by === null || row.approved_by === undefined ? null : String(row.approved_by),
    approval_reason:
      row.approval_reason === null || row.approval_reason === undefined
        ? null
        : String(row.approval_reason),
    created_at: String(row.created_at),
  };
}

function rowToDispatch(row: Record<string, unknown>): OrganisationDispatchRecord {
  return {
    dispatch_id: String(row.dispatch_id),
    owner_id: String(row.owner_id),
    plan_id: String(row.plan_id),
    project_id:
      row.project_id === null || row.project_id === undefined ? null : String(row.project_id),
    delegation_project_id: String(row.delegation_project_id),
    root_task_id: String(row.root_task_id),
    status: String(row.status) as OrganisationDispatchStatus,
    assignments: json<OrganisationDispatchAssignment[]>(row.assignments_json, []),
    summary: json<Record<string, unknown>>(row.summary_json, {}),
    recovery: {
      ...emptyRecovery(),
      ...json<Partial<OrganisationDispatchRecovery>>(row.recovery_json, {}),
    },
    recovery_actions: json<OrganisationRecoveryActionRecord[]>(row.recovery_actions_json, []),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteOrganisationStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes("\0")) {
      throw new Error("Organisation store requires a safe database path.");
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  seedDepartment(record: OrganisationDepartmentRecord): OrganisationDepartmentRecord {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO organisation_departments
          (department_id, name, chief_agent_id, mission, active_agent_cap, monthly_budget_usd, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.department_id,
        record.name,
        record.chief_agent_id,
        record.mission,
        record.active_agent_cap,
        record.monthly_budget_usd,
        record.created_at,
        record.updated_at,
      );
    return this.getDepartment(record.department_id)!;
  }

  getDepartment(departmentId: string): OrganisationDepartmentRecord | null {
    const row = this.db
      .prepare("SELECT * FROM organisation_departments WHERE department_id = ?")
      .get(departmentId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToDepartment(row) : null;
  }

  listDepartments(): OrganisationDepartmentRecord[] {
    return (
      this.db
        .prepare("SELECT * FROM organisation_departments ORDER BY department_id ASC")
        .all() as unknown as Record<string, unknown>[]
    ).map(rowToDepartment);
  }

  seedAgent(record: OrganisationAgentRecord): OrganisationAgentRecord {
    const existing = this.getAgent(record.agent_id);
    if (!existing) {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO organisation_agents
            (agent_id, name, department_id, role, mission, system_instructions,
             capabilities_json, limitations_json, model_policy, preferred_model_ids_json,
             fallback_model_ids_json, requires_model, tool_ids_json, permission_ceiling_json,
             max_autonomy, memory_access, reports_to_agent_id, runtime_binding,
             execution_agent_id, status, is_ceo, input_schema, output_schema,
             acceptance_requirements_json, source_aliases_json, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.agent_id,
          record.name,
          record.department_id,
          record.role,
          record.mission,
          record.system_instructions,
          JSON.stringify(record.capabilities),
          JSON.stringify(record.limitations),
          record.model_policy,
          JSON.stringify(record.preferred_model_ids),
          JSON.stringify(record.fallback_model_ids),
          record.requires_model ? 1 : 0,
          JSON.stringify(record.tool_ids),
          JSON.stringify(record.permission_ceiling),
          record.max_autonomy,
          record.memory_access,
          record.reports_to_agent_id,
          record.runtime_binding,
          record.execution_agent_id,
          record.status,
          record.is_ceo ? 1 : 0,
          record.input_schema,
          record.output_schema,
          JSON.stringify(record.acceptance_requirements),
          JSON.stringify(record.source_aliases),
          record.version,
          record.created_at,
          record.updated_at,
        );
      return this.getAgent(record.agent_id)!;
    }

    if (
      record.department_id === "intelligence_strategy" &&
      (existing.system_instructions !== record.system_instructions ||
        JSON.stringify(existing.tool_ids) !== JSON.stringify(record.tool_ids) ||
        JSON.stringify(existing.source_aliases) !== JSON.stringify(record.source_aliases))
    ) {
      this.db
        .prepare(
          `UPDATE organisation_agents
           SET mission = ?,
               system_instructions = ?,
               capabilities_json = ?,
               limitations_json = ?,
               tool_ids_json = ?,
               permission_ceiling_json = ?,
               source_aliases_json = ?,
               updated_at = ?
           WHERE agent_id = ?`,
        )
        .run(
          record.mission,
          record.system_instructions,
          JSON.stringify(record.capabilities),
          JSON.stringify(record.limitations),
          JSON.stringify(record.tool_ids),
          JSON.stringify(record.permission_ceiling),
          JSON.stringify(record.source_aliases),
          record.updated_at,
          record.agent_id,
        );
    }
    return this.getAgent(record.agent_id)!;
  }

  getAgent(agentId: string): OrganisationAgentRecord | null {
    const row = this.db
      .prepare("SELECT * FROM organisation_agents WHERE agent_id = ?")
      .get(agentId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToAgent(row) : null;
  }

  listAgents(filters: OrganisationAgentFilters = {}): OrganisationAgentRecord[] {
    const clauses: string[] = [];
    const values: Array<string | number> = [];
    if (filters.department_id) {
      clauses.push("department_id = ?");
      values.push(filters.department_id);
    }
    if (filters.status) {
      clauses.push("status = ?");
      values.push(filters.status);
    }
    if (filters.runtime_binding) {
      clauses.push("runtime_binding = ?");
      values.push(filters.runtime_binding);
    }
    if (filters.is_ceo !== undefined) {
      clauses.push("is_ceo = ?");
      values.push(filters.is_ceo ? 1 : 0);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return (
      this.db
        .prepare(
          `SELECT * FROM organisation_agents ${where} ORDER BY is_ceo DESC, department_id ASC, agent_id ASC`,
        )
        .all(...values) as unknown as Record<string, unknown>[]
    ).map(rowToAgent);
  }

  updateAgentStatus(
    agentId: string,
    status: OrganisationAgentStatus,
    updatedAt: string,
  ): OrganisationAgentRecord | null {
    const result = this.db
      .prepare(
        `UPDATE organisation_agents
         SET status = ?, version = version + 1, updated_at = ?
         WHERE agent_id = ?`,
      )
      .run(status, updatedAt, agentId);
    if (Number(result.changes) === 0) return null;
    return this.getAgent(agentId);
  }

  seedAlias(record: OrganisationAliasRecord): OrganisationAliasRecord {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO organisation_agent_aliases
          (alias_id, agent_id, source, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(record.alias_id, record.agent_id, record.source, record.created_at);
    return this.getAlias(record.alias_id)!;
  }

  getAlias(aliasId: string): OrganisationAliasRecord | null {
    const row = this.db
      .prepare("SELECT * FROM organisation_agent_aliases WHERE alias_id = ?")
      .get(aliasId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToAlias(row) : null;
  }

  listAliases(): OrganisationAliasRecord[] {
    return (
      this.db
        .prepare("SELECT * FROM organisation_agent_aliases ORDER BY alias_id ASC")
        .all() as unknown as Record<string, unknown>[]
    ).map(rowToAlias);
  }

  createPlan(record: OrganisationRoutePlanRecord): OrganisationRoutePlanRecord {
    this.db
      .prepare(
        `INSERT INTO organisation_routing_plans
          (plan_id, owner_id, project_id, mission_id, objective, mission_type, status,
           execution_ready, assignments_json, blockers_json, analysis_json,
           clarification_status, clarification_json, clarification_context_ids_json,
           approval_status, approved_at, approved_by, approval_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.plan_id,
        record.owner_id,
        record.project_id,
        record.mission_id,
        record.objective,
        record.mission_type,
        record.status,
        record.execution_ready ? 1 : 0,
        JSON.stringify(record.assignments),
        JSON.stringify(record.blockers),
        JSON.stringify(record.analysis),
        record.clarification_status,
        JSON.stringify(record.clarification_questions),
        JSON.stringify(record.clarification_context_ids),
        record.approval_status,
        record.approved_at,
        record.approved_by,
        record.approval_reason,
        record.created_at,
      );
    return this.getPlan(record.plan_id, record.owner_id)!;
  }

  updatePlan(
    ownerId: string,
    planId: string,
    patch: {
      status?: OrganisationRoutePlanRecord["status"];
      execution_ready?: boolean;
      blockers?: string[];
      analysis?: OrganisationCeoAnalysis;
      clarification_status?: OrganisationClarificationStatus;
      clarification_questions?: OrganisationClarificationQuestion[];
      clarification_context_ids?: string[];
      approval_status?: "pending" | "approved";
      approved_at?: string | null;
      approved_by?: string | null;
      approval_reason?: string | null;
    },
  ): OrganisationRoutePlanRecord | null {
    const existing = this.getPlan(planId, ownerId);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE organisation_routing_plans
         SET status = ?, execution_ready = ?, blockers_json = ?, analysis_json = ?,
             clarification_status = ?, clarification_json = ?, clarification_context_ids_json = ?,
             approval_status = ?, approved_at = ?, approved_by = ?, approval_reason = ?
         WHERE owner_id = ? AND plan_id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        (patch.execution_ready ?? existing.execution_ready) ? 1 : 0,
        JSON.stringify(patch.blockers ?? existing.blockers),
        JSON.stringify(patch.analysis ?? existing.analysis),
        patch.clarification_status ?? existing.clarification_status,
        JSON.stringify(patch.clarification_questions ?? existing.clarification_questions),
        JSON.stringify(patch.clarification_context_ids ?? existing.clarification_context_ids),
        patch.approval_status ?? existing.approval_status,
        patch.approved_at === undefined ? existing.approved_at : patch.approved_at,
        patch.approved_by === undefined ? existing.approved_by : patch.approved_by,
        patch.approval_reason === undefined ? existing.approval_reason : patch.approval_reason,
        ownerId,
        planId,
      );
    return this.getPlan(planId, ownerId);
  }

  getPlan(planId: string, ownerId: string): OrganisationRoutePlanRecord | null {
    const row = this.db
      .prepare("SELECT * FROM organisation_routing_plans WHERE plan_id = ? AND owner_id = ?")
      .get(planId, ownerId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToPlan(row) : null;
  }

  listPlans(ownerId: string, limit = 50): OrganisationRoutePlanRecord[] {
    const bounded = Math.min(Math.max(Math.round(limit), 1), 200);
    return (
      this.db
        .prepare(
          "SELECT * FROM organisation_routing_plans WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
        )
        .all(ownerId, bounded) as unknown as Record<string, unknown>[]
    ).map(rowToPlan);
  }

  createDispatch(record: OrganisationDispatchRecord): OrganisationDispatchRecord {
    this.db
      .prepare(
        `INSERT INTO organisation_dispatches
          (dispatch_id, owner_id, plan_id, project_id, delegation_project_id,
           root_task_id, status, assignments_json, summary_json, recovery_json,
           recovery_actions_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.dispatch_id,
        record.owner_id,
        record.plan_id,
        record.project_id,
        record.delegation_project_id,
        record.root_task_id,
        record.status,
        JSON.stringify(record.assignments),
        JSON.stringify(record.summary),
        JSON.stringify(record.recovery),
        JSON.stringify(record.recovery_actions),
        record.created_at,
        record.updated_at,
      );
    return this.getDispatch(record.owner_id, record.dispatch_id)!;
  }

  getDispatch(ownerId: string, dispatchId: string): OrganisationDispatchRecord | null {
    const row = this.db
      .prepare("SELECT * FROM organisation_dispatches WHERE owner_id = ? AND dispatch_id = ?")
      .get(ownerId, dispatchId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToDispatch(row) : null;
  }

  getDispatchByPlan(ownerId: string, planId: string): OrganisationDispatchRecord | null {
    const row = this.db
      .prepare("SELECT * FROM organisation_dispatches WHERE owner_id = ? AND plan_id = ?")
      .get(ownerId, planId) as unknown as Record<string, unknown> | undefined;
    return row ? rowToDispatch(row) : null;
  }

  listDispatches(ownerId: string, limit = 50): OrganisationDispatchRecord[] {
    const bounded = Math.min(Math.max(Math.round(limit), 1), 200);
    return (
      this.db
        .prepare(
          "SELECT * FROM organisation_dispatches WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
        )
        .all(ownerId, bounded) as unknown as Record<string, unknown>[]
    ).map(rowToDispatch);
  }

  listDispatchesByStatus(
    ownerId: string,
    statuses: readonly OrganisationDispatchStatus[],
    limit = 50,
  ): OrganisationDispatchRecord[] {
    if (statuses.length === 0) return [];
    const bounded = Math.min(Math.max(Math.round(limit), 1), 200);
    const placeholders = statuses.map(() => "?").join(", ");
    return (
      this.db
        .prepare(
          `SELECT * FROM organisation_dispatches
           WHERE owner_id = ? AND status IN (${placeholders})
           ORDER BY created_at ASC LIMIT ?`,
        )
        .all(ownerId, ...statuses, bounded) as unknown as Record<string, unknown>[]
    ).map(rowToDispatch);
  }

  updateDispatch(
    ownerId: string,
    dispatchId: string,
    patch: {
      status?: OrganisationDispatchStatus;
      summary?: Record<string, unknown>;
      recovery?: OrganisationDispatchRecovery;
      recovery_actions?: OrganisationRecoveryActionRecord[];
      updated_at: string;
    },
  ): OrganisationDispatchRecord | null {
    const existing = this.getDispatch(ownerId, dispatchId);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE organisation_dispatches
         SET status = ?, summary_json = ?, recovery_json = ?, recovery_actions_json = ?, updated_at = ?
         WHERE owner_id = ? AND dispatch_id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        JSON.stringify(patch.summary ?? existing.summary),
        JSON.stringify(patch.recovery ?? existing.recovery),
        JSON.stringify(patch.recovery_actions ?? existing.recovery_actions),
        patch.updated_at,
        ownerId,
        dispatchId,
      );
    return this.getDispatch(ownerId, dispatchId);
  }
}
