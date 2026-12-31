import crypto from "node:crypto";

import type { ModelWorkerClient } from "../../agents/model-worker/model-worker-types.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import { TEJAURA_IDENTITY } from "../../core/identity/index.ts";
import { evaluatePolicyWithAudit } from "../../core/policy/index.ts";
import type { OperationalKillSwitch } from "../../core/operations/index.ts";
import type { BusinessService } from "../business/business-service.ts";
import type { ContextService } from "../context/context-service.ts";
import type { MetricService } from "../operations/metric-service.ts";
import type { OrganisationService } from "../organisation/organisation-service.ts";
import type { ResearchService } from "../research/research-service.ts";
import type { RevenueService } from "../revenue/revenue-service.ts";
import type { ToolStore } from "../tools/tool-types.ts";
import { ChiefIntelligenceOfficerOrchestrator } from "./cio-orchestrator.ts";
import {
  AGENT_CODE_MAP,
  validateOpportunityWeights,
  type SpecialistDependencies,
} from "./specialists.ts";
import type { SqliteIntelligenceDepartmentStore } from "./store.ts";
import {
  CIO_AUTHORITY_CONFIG,
  INTELLIGENCE_DEPARTMENT_ID,
  type AgentPerformanceMetricRecord,
  type CioConsolidatedReport,
  type DepartmentAgentLifecycleState,
  type DepartmentMissionSummary,
  type IntelligenceAgentCode,
  type IntelligenceAgentId,
  type IntelligenceContext,
  type IntelligenceMissionRequest,
  type IntelligenceOutcome,
  type KnowledgeCategory,
  type KnowledgeEntryRecord,
  type OpportunityScoringWeights,
} from "./types.ts";

export interface IntelligenceDepartmentServiceOptions {
  store: SqliteIntelligenceDepartmentStore;
  organisation: OrganisationService;
  auditLogger: AuditLogger;
  systemConfig: unknown;
  killSwitch?: OperationalKillSwitch | null;
  researchService?: ResearchService | null;
  contextService?: ContextService | null;
  businessService?: BusinessService | null;
  revenueService?: RevenueService | null;
  metricService?: MetricService | null;
  modelWorker?: ModelWorkerClient | null;
  toolStore?: ToolStore | null;
  clock?: () => Date;
}

const VALID_AGENT_IDS = new Set<IntelligenceAgentId>([
  "chief_intelligence_officer",
  "strategic_planning",
  "business_intelligence",
  "opportunity_research",
  "market_research",
  "competitive_analysis",
  "continuous_learning",
]);

const AGENT_PRIMARY_TOOL: Record<IntelligenceAgentId, string> = {
  chief_intelligence_officer: "intel_mission_decompose",
  strategic_planning: "plan_workspace",
  business_intelligence: "intel_bi_metrics_query",
  opportunity_research: "intel_opportunity_score",
  market_research: "intel_market_research",
  competitive_analysis: "intel_competitor_compare",
  continuous_learning: "intel_knowledge_curate",
};

export class IntelligenceDepartmentService {
  private readonly store: SqliteIntelligenceDepartmentStore;
  private readonly organisation: OrganisationService;
  private readonly auditLogger: AuditLogger;
  private readonly systemConfig: unknown;
  private readonly killSwitch: OperationalKillSwitch | null;
  private readonly researchService: ResearchService | null;
  private readonly contextService: ContextService | null;
  private readonly businessService: BusinessService | null;
  private readonly revenueService: RevenueService | null;
  private readonly metricService: MetricService | null;
  private readonly modelWorker: ModelWorkerClient | null;
  private readonly toolStore: ToolStore | null;
  private readonly clock: () => Date;
  private readonly activeMissionControllers = new Map<string, { ownerId: string; controller: AbortController }>();
  readonly cio = new ChiefIntelligenceOfficerOrchestrator();

  constructor(options: IntelligenceDepartmentServiceOptions) {
    this.store = options.store;
    this.organisation = options.organisation;
    this.auditLogger = options.auditLogger;
    this.systemConfig = options.systemConfig;
    this.killSwitch = options.killSwitch ?? null;
    this.researchService = options.researchService ?? null;
    this.contextService = options.contextService ?? null;
    this.businessService = options.businessService ?? null;
    this.revenueService = options.revenueService ?? null;
    this.metricService = options.metricService ?? null;
    this.modelWorker = options.modelWorker ?? null;
    this.toolStore = options.toolStore ?? null;
    this.clock = options.clock ?? (() => new Date());
  }

  private assertAuthorized(
    ctx: IntelligenceContext,
    action: "governance:read" | "governance:write" | "agent:plan" | "agent:research",
    environment: "local" | "sandbox" | "staging" = "local",
  ): IntelligenceOutcome<true> {
    if (ctx.actor.type === "owner" && ctx.actor.trusted_authenticated === true) {
      return { ok: true, data: true };
    }
    if (ctx.actor.type === "agent" && ctx.actor.trusted_authenticated === true) {
      if (ctx.actor.trusted_autonomy_level === "L4") {
        return {
          ok: false,
          code: "GOVERNANCE_AUTONOMY_CAP",
          error: "Agents cannot possess L4 autonomy.",
          http_status: 403,
        };
      }
      const policy = evaluatePolicyWithAudit({
        actor: ctx.actor,
        action,
        resource: { id: INTELLIGENCE_DEPARTMENT_ID, type: "system" },
        environment,
        declared_scopes: [action],
        approval: null,
        owner_confirmed_l4: false,
        now: this.clock(),
        system_config: this.systemConfig,
        audit_logger: this.auditLogger,
        correlation_id: ctx.correlation_id,
      });
      if (!policy.allowed) {
        return {
          ok: false,
          code: "INTELLIGENCE_POLICY_DENIED",
          error: policy.reason,
          http_status: 403,
        };
      }
      return { ok: true, data: true };
    }
    return {
      ok: false,
      code: "INTELLIGENCE_AUTH_REQUIRED",
      error: "Authenticated Human Owner or authorised CEO/supervisor actor required.",
      http_status: 403,
    };
  }

  private buildSpecialistDeps(ownerId: string): SpecialistDependencies {
    return {
      ownerId,
      clock: this.clock,
      researchService: this.researchService,
      contextService: this.contextService,
      businessService: this.businessService,
      revenueService: this.revenueService,
      metricService: this.metricService,
      modelWorker: this.modelWorker,
      listStoredKnowledge: (id) => this.store.listKnowledge(id, { limit: 150 }),
      listPastMissions: (id) =>
        this.store.listMissions(id, 10).map((m) => {
          const full = this.store.getMissionReport(id, m.mission_id);
          return {
            mission_id: m.mission_id,
            objective: m.objective,
            status: m.status,
            recommendations: full?.recommended_next_actions ?? [],
          };
        }),
    };
  }

  getDepartmentOverview(ctx: IntelligenceContext): IntelligenceOutcome<{
    department: ReturnType<OrganisationService["getDepartment"]>;
    identity: typeof TEJAURA_IDENTITY;
    cio_authority_config: typeof CIO_AUTHORITY_CONFIG;
    opportunity_weights: OpportunityScoringWeights;
    agents: Array<{
      agent_id: IntelligenceAgentId;
      agent_code: IntelligenceAgentCode;
      name: string;
      role: string;
      mission: string;
      reports_to_agent_id: string | null;
      lifecycle_state: DepartmentAgentLifecycleState;
      disabled: boolean;
      capabilities: string[];
      limitations: string[];
      tool_ids: string[];
      permission_ceiling: string[];
      model_policy: string;
      memory_access: string;
      metrics: AgentPerformanceMetricRecord;
      last_task_id: string | null;
      last_error: string | null;
    }>;
    recent_missions: DepartmentMissionSummary[];
    knowledge_counts: Record<KnowledgeCategory, number>;
    health: {
      status: "healthy" | "degraded" | "halted";
      kill_switch_active: boolean;
      available_agents: number;
      disabled_agents: number;
      model_worker_attached: boolean;
      model_worker_id: string | null;
      model_worker_scope: "local" | "external" | "none";
      active_missions: number;
    };
  }> {
    const auth = this.assertAuthorized(ctx, "governance:read");
    if (!auth.ok) return auth;

    const department = this.organisation.getDepartment(INTELLIGENCE_DEPARTMENT_ID);
    const orgAgents = this.organisation.listAgents({ department_id: INTELLIGENCE_DEPARTMENT_ID });
    const states = this.store.getAgentStates(ctx.owner_id);
    const metrics = this.store.getPerformanceMetrics(ctx.owner_id);
    const metricMap = new Map(metrics.map((m) => [m.agent_id, m]));
    const knowledge = this.store.listKnowledge(ctx.owner_id, { limit: 250 });

    const knowledgeCounts: Record<KnowledgeCategory, number> = {
      working: 0,
      episodic: 0,
      semantic: 0,
      procedural: 0,
    };
    for (const k of knowledge) {
      knowledgeCounts[k.category] = (knowledgeCounts[k.category] ?? 0) + 1;
    }

    const agents = orgAgents
      .filter((a): a is typeof a & { agent_id: IntelligenceAgentId } =>
        VALID_AGENT_IDS.has(a.agent_id as IntelligenceAgentId),
      )
      .map((a) => {
        const st = states[a.agent_id];
        const disabled = st?.disabled ?? a.status === "retired";
        const lifecycleState: DepartmentAgentLifecycleState = disabled
          ? "disabled"
          : st?.lifecycle_state ?? "available";
        return {
          agent_id: a.agent_id,
          agent_code: AGENT_CODE_MAP[a.agent_id],
          name: a.name,
          role: a.role,
          mission: a.mission,
          reports_to_agent_id: a.reports_to_agent_id,
          lifecycle_state: lifecycleState,
          disabled,
          capabilities: a.capabilities,
          limitations: a.limitations,
          tool_ids: a.tool_ids,
          permission_ceiling: a.permission_ceiling,
          model_policy: a.model_policy,
          memory_access: a.memory_access,
          metrics: metricMap.get(a.agent_id)!,
          last_task_id: st?.last_task_id ?? null,
          last_error: st?.last_error ?? null,
        };
      })
      .sort((a, b) => a.agent_code.localeCompare(b.agent_code));

    const killActive = this.killSwitch?.isPaused() ?? false;
    const disabledCount = agents.filter((a) => a.disabled).length;

    return {
      ok: true,
      data: {
        department,
        identity: TEJAURA_IDENTITY,
        cio_authority_config: CIO_AUTHORITY_CONFIG,
        opportunity_weights: this.store.getOpportunityWeights(ctx.owner_id),
        agents,
        recent_missions: this.store.listMissions(ctx.owner_id, 20),
        knowledge_counts: knowledgeCounts,
        health: {
          status: killActive ? "halted" : disabledCount > 2 ? "degraded" : "healthy",
          kill_switch_active: killActive,
          available_agents: agents.length - disabledCount,
          disabled_agents: disabledCount,
          model_worker_attached: this.modelWorker !== null,
          model_worker_id: this.modelWorker?.worker_id ?? null,
          model_worker_scope: !this.modelWorker
            ? "none"
            : this.modelWorker.runtime_type.includes("external")
              ? "external"
              : "local",
          active_missions: this.activeMissionControllers.size,
        },
      },
    };
  }

  getAgentProfile(
    ctx: IntelligenceContext,
    agentIdOrCode: string,
  ): IntelligenceOutcome<{
    agent: ReturnType<OrganisationService["getAgent"]>;
    agent_code: IntelligenceAgentCode;
    lifecycle_state: DepartmentAgentLifecycleState;
    disabled: boolean;
    metrics: AgentPerformanceMetricRecord;
    recent_tasks: ReturnType<SqliteIntelligenceDepartmentStore["listAgentTasks"]>;
    identity: typeof TEJAURA_IDENTITY;
  }> {
    const auth = this.assertAuthorized(ctx, "governance:read");
    if (!auth.ok) return auth;

    const resolved =
      VALID_AGENT_IDS.has(agentIdOrCode as IntelligenceAgentId)
        ? this.organisation.getAgent(agentIdOrCode)
        : this.organisation.resolveAlias(agentIdOrCode.toUpperCase()) ??
          this.organisation.resolveAlias(agentIdOrCode);

    if (!resolved || !VALID_AGENT_IDS.has(resolved.agent_id as IntelligenceAgentId)) {
      return {
        ok: false,
        code: "INTELLIGENCE_AGENT_NOT_FOUND",
        error: `Intelligence & Strategy agent "${agentIdOrCode}" was not found.`,
        http_status: 404,
      };
    }

    const agentId = resolved.agent_id as IntelligenceAgentId;
    const states = this.store.getAgentStates(ctx.owner_id);
    const st = states[agentId];
    const metrics = this.store.getPerformanceMetrics(ctx.owner_id).find((m) => m.agent_id === agentId)!;

    return {
      ok: true,
      data: {
        agent: resolved,
        agent_code: AGENT_CODE_MAP[agentId],
        lifecycle_state: st?.disabled ? "disabled" : st?.lifecycle_state ?? "available",
        disabled: st?.disabled ?? false,
        metrics,
        recent_tasks: this.store.listAgentTasks(ctx.owner_id, agentId, 20),
        identity: TEJAURA_IDENTITY,
      },
    };
  }

  setAgentDisabled(
    ctx: IntelligenceContext,
    agentId: string,
    disabled: boolean,
  ): IntelligenceOutcome<{ agent_id: IntelligenceAgentId; disabled: boolean }> {
    if (ctx.actor.type !== "owner" || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: "INTELLIGENCE_OWNER_ONLY",
        error: "Only the authenticated Human Owner may enable or disable department agents.",
        http_status: 403,
      };
    }
    if (!VALID_AGENT_IDS.has(agentId as IntelligenceAgentId)) {
      return {
        ok: false,
        code: "INTELLIGENCE_AGENT_NOT_FOUND",
        error: `Unknown Intelligence & Strategy agent "${agentId}".`,
        http_status: 404,
      };
    }
    const nowIso = this.clock().toISOString();
    const typedId = agentId as IntelligenceAgentId;
    this.store.setAgentState({
      ownerId: ctx.owner_id,
      agentId: typedId,
      lifecycleState: disabled ? "disabled" : "available",
      disabled,
      updatedAt: nowIso,
    });
    this.auditLogger.logEvent({
      actor_type: "owner",
      actor_id: ctx.actor.id,
      event_type: "intelligence_department.agent.state_changed",
      resource_type: "agent",
      resource_id: typedId,
      action: "governance:write",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { disabled },
    });
    return { ok: true, data: { agent_id: typedId, disabled } };
  }

  updateOpportunityWeights(
    ctx: IntelligenceContext,
    weights: Partial<OpportunityScoringWeights>,
  ): IntelligenceOutcome<{ weights: OpportunityScoringWeights }> {
    if (ctx.actor.type !== "owner" || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: "INTELLIGENCE_OWNER_ONLY",
        error: "Only the authenticated Human Owner may configure opportunity scoring weights.",
        http_status: 403,
      };
    }
    const validated = validateOpportunityWeights(weights);
    if (!validated.ok) {
      return {
        ok: false,
        code: "INTELLIGENCE_WEIGHTS_INVALID",
        error: validated.error,
        http_status: 400,
      };
    }
    const saved = this.store.saveOpportunityWeights(
      ctx.owner_id,
      validated.weights,
      this.clock().toISOString(),
    );
    this.auditLogger.logEvent({
      actor_type: "owner",
      actor_id: ctx.actor.id,
      event_type: "intelligence_department.weights.updated",
      resource_type: "governance",
      resource_id: INTELLIGENCE_DEPARTMENT_ID,
      action: "governance:write",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { weights: saved },
    });
    return { ok: true, data: { weights: saved } };
  }

  async executeCioMission(
    ctx: IntelligenceContext,
    request: IntelligenceMissionRequest,
  ): Promise<IntelligenceOutcome<{ report: CioConsolidatedReport }>> {
    const auth = this.assertAuthorized(ctx, "agent:plan");
    if (!auth.ok) return auth;

    if (this.killSwitch?.isPaused()) {
      return {
        ok: false,
        code: "KILL_SWITCH_ACTIVE",
        error: "TEJAURA kill switch is active; Intelligence & Strategy mission execution blocked.",
        http_status: 409,
      };
    }
    if (!request.objective || request.objective.trim().length < 6) {
      return {
        ok: false,
        code: "INTELLIGENCE_OBJECTIVE_INVALID",
        error: "Mission objective must be at least 6 characters.",
        http_status: 400,
      };
    }

    const storedWeights = this.store.getOpportunityWeights(ctx.owner_id);
    const mergedWeightsResult = validateOpportunityWeights(
      request.opportunity_weights ? { ...storedWeights, ...request.opportunity_weights } : storedWeights,
    );
    if (!mergedWeightsResult.ok) {
      return {
        ok: false,
        code: "INTELLIGENCE_WEIGHTS_INVALID",
        error: mergedWeightsResult.error,
        http_status: 400,
      };
    }

    const missionId = `imission_${crypto.randomBytes(5).toString("hex")}`;
    const states = this.store.getAgentStates(ctx.owner_id);

    this.store.setAgentState({
      ownerId: ctx.owner_id,
      agentId: "chief_intelligence_officer",
      lifecycleState: "running",
      lastTaskId: missionId,
      updatedAt: this.clock().toISOString(),
    });

    const auditStart = this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "intelligence_department.mission.started",
      resource_type: "mission",
      resource_id: missionId,
      action: "agent:plan",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: {
        objective: request.objective.slice(0, 200),
        cio_authority: CIO_AUTHORITY_CONFIG,
      },
    });
    if (!auditStart.ok) {
      return {
        ok: false,
        code: "AUDIT_STORAGE_FAILURE",
        error: "Mission aborted because audit logging failed.",
        http_status: 500,
      };
    }

    const missionController = new AbortController();
    this.activeMissionControllers.set(missionId, { ownerId: ctx.owner_id, controller: missionController });

    let report: CioConsolidatedReport;
    try {
      report = await this.cio.executeMission({
        missionId,
        ownerId: ctx.owner_id,
        correlationId: ctx.correlation_id,
        signal: missionController.signal,
        request: {
          ...request,
          opportunity_weights: mergedWeightsResult.weights,
        },
        deps: this.buildSpecialistDeps(ctx.owner_id),
        hooks: {
          isAgentDisabled: (id) => Boolean(states[id]?.disabled),
          onAgentLifecycle: (agentId, state) => {
            this.store.setAgentState({
              ownerId: ctx.owner_id,
              agentId,
              lifecycleState: state,
              updatedAt: this.clock().toISOString(),
            });
          },
          onSpecialistCompleted: (res) => {
            if (!this.toolStore) return;
            try {
              const argsPayload = {
                mission_id: missionId,
                task_id: res.task_id,
                agent_id: res.agent_id,
                round: res.round,
              };
              this.toolStore.recordInvocation({
                invocation_id: `inv_${crypto.randomBytes(6).toString("hex")}`,
                run_id: missionId,
                tool_name: AGENT_PRIMARY_TOOL[res.agent_id],
                args_hash: crypto.createHash("sha256").update(JSON.stringify(argsPayload)).digest("hex"),
                args: argsPayload,
                result: {
                  status: res.status,
                  confidence: res.confidence,
                  evidence_count: res.evidence.length,
                  model_assisted: res.model_assisted,
                  model_id: res.model_id,
                },
                error:
                  res.error_code
                    ? { code: res.error_code, message: res.error_message ?? "Specialist error" }
                    : null,
                status:
                  res.status === "completed"
                    ? "success"
                    : res.status === "blocked"
                      ? "denied"
                      : "error",
                duration_ms: Math.max(0, Math.round(res.duration_ms)),
                approval_id: null,
                created_at: res.completed_at,
              });
            } catch {
              // Non-fatal telemetry recording failure must not drop mission output
            }
          },
        },
      });
    } finally {
      this.activeMissionControllers.delete(missionId);
    }

    this.store.saveMissionReport(report);

    for (const res of report.specialist_results) {
      this.store.setAgentState({
        ownerId: ctx.owner_id,
        agentId: res.agent_id,
        lifecycleState: res.status === "completed" ? "completed" : "failed",
        lastTaskId: res.task_id,
        lastError: res.error_message ?? null,
        updatedAt: res.completed_at,
      });

      // Persist curated 4-category knowledge from INT-007 Continuous Learning cleanly
      if (res.agent_id === "continuous_learning" && res.status === "completed") {
        const curated =
          (res.structured_output.curated_entries as Array<Record<string, unknown>> | undefined) ??
          [];
        for (const item of curated) {
          this.store.saveKnowledgeEntry({
            entry_id: `know_${crypto.randomBytes(5).toString("hex")}`,
            owner_id: ctx.owner_id,
            mission_id: missionId,
            agent_id: "continuous_learning",
            category: String(item.category) as KnowledgeCategory,
            title: String(item.title ?? "Untitled learning"),
            content: String(item.content ?? ""),
            dedupe_hash: String(item.dedupe_hash ?? crypto.randomBytes(8).toString("hex")),
            source_date: item.source_date ? String(item.source_date) : null,
            data_date: item.data_date ? String(item.data_date) : null,
            freshness_status: (item.freshness_status as KnowledgeEntryRecord["freshness_status"]) ?? "current",
            contradicts_entry_id: item.contradicts_entry_id ? String(item.contradicts_entry_id) : null,
            confidence: Number(item.confidence ?? 0.7),
            status: item.contradicts_entry_id ? "contradicted" : "active",
            created_at: res.completed_at,
            updated_at: res.completed_at,
          });
        }
      }
    }

    this.store.setAgentState({
      ownerId: ctx.owner_id,
      agentId: "chief_intelligence_officer",
      lifecycleState: report.status === "failed" ? "failed" : "completed",
      lastTaskId: missionId,
      lastError: report.failed_or_incomplete_tasks[0]?.error_message ?? null,
      updatedAt: report.completed_at,
    });

    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "intelligence_department.mission.completed",
      resource_type: "mission",
      resource_id: missionId,
      action: "agent:plan",
      outcome: report.status === "failed" || report.status === "blocked" ? "denied" : "success",
      correlation_id: ctx.correlation_id,
      metadata: {
        status: report.status,
        overall_confidence: report.overall_confidence,
        waves: report.waves.length,
        conflicts: report.conflicts.length,
        escalations: report.escalations.length,
      },
    });

    return { ok: true, data: { report } };
  }

  cancelMission(
    ctx: IntelligenceContext,
    missionId: string,
  ): IntelligenceOutcome<{ mission_id: string; cancelled: boolean }> {
    const auth = this.assertAuthorized(ctx, "governance:write");
    if (!auth.ok) return auth;
    const entry = this.activeMissionControllers.get(missionId);
    if (!entry || entry.ownerId !== ctx.owner_id) {
      return {
        ok: false,
        code: "INTELLIGENCE_MISSION_NOT_ACTIVE",
        error: `Mission "${missionId}" is not currently running.`,
        http_status: 404,
      };
    }
    entry.controller.abort();
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "intelligence_department.mission.cancelled",
      resource_type: "mission",
      resource_id: missionId,
      action: "governance:write",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { mission_id: missionId },
    });
    return { ok: true, data: { mission_id: missionId, cancelled: true } };
  }

  getMissionReport(
    ctx: IntelligenceContext,
    missionId: string,
  ): IntelligenceOutcome<{ report: CioConsolidatedReport }> {
    const auth = this.assertAuthorized(ctx, "governance:read");
    if (!auth.ok) return auth;
    const report = this.store.getMissionReport(ctx.owner_id, missionId);
    if (!report) {
      return {
        ok: false,
        code: "INTELLIGENCE_MISSION_NOT_FOUND",
        error: `Intelligence mission "${missionId}" was not found.`,
        http_status: 404,
      };
    }
    return { ok: true, data: { report } };
  }

  listKnowledge(
    ctx: IntelligenceContext,
    filters: { category?: KnowledgeCategory; limit?: number } = {},
  ): IntelligenceOutcome<{ entries: KnowledgeEntryRecord[] }> {
    const auth = this.assertAuthorized(ctx, "governance:read");
    if (!auth.ok) return auth;
    return {
      ok: true,
      data: { entries: this.store.listKnowledge(ctx.owner_id, filters) },
    };
  }
}
