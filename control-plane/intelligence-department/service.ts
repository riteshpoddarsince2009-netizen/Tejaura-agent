import crypto from "node:crypto";

import type { ModelWorkerClient } from "../../agents/model-worker/model-worker-types.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import { TEJAURA_IDENTITY } from "../../core/identity/index.ts";
import { evaluatePolicyWithAudit } from "../../core/policy/index.ts";
import type { OperationalKillSwitch } from "../../core/operations/index.ts";
import type { ModelRouter } from "../../intelligence/router/index.ts";
import type { BillingService } from "../billing/billing-service.ts";
import type { BusinessService } from "../business/business-service.ts";
import type { ContextService } from "../context/context-service.ts";
import type { MetricService } from "../operations/metric-service.ts";
import type { OrganisationService } from "../organisation/organisation-service.ts";
import type { ResearchService } from "../research/research-service.ts";
import type { RevenueService } from "../revenue/revenue-service.ts";
import type { ToolStore } from "../tools/tool-types.ts";
import { ChiefIntelligenceOfficerOrchestrator } from "./cio-orchestrator.ts";
import { IntelligenceModelAdapter } from "./model-adapter.ts";
import type { IntelligenceResearchAdapter } from "./research-adapter.ts";
import { validateMissionRequestInput } from "./schemas.ts";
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
  type DepartmentExecutionState,
  type DepartmentMissionSummary,
  type IntelligenceAgentCode,
  type IntelligenceAgentId,
  type IntelligenceContext,
  type IntelligenceMissionRequest,
  type IntelligenceOutcome,
  type KnowledgeCategory,
  type KnowledgeEntryRecord,
  type OpportunityScoringWeights,
  type PersistedTaskRecord,
  type TaskArtifactRecord,
  type TaskLogRecord,
} from "./types.ts";

export interface IntelligenceDepartmentServiceOptions {
  store: SqliteIntelligenceDepartmentStore;
  organisation: OrganisationService;
  auditLogger: AuditLogger;
  systemConfig: unknown;
  killSwitch?: OperationalKillSwitch | null;
  researchService?: ResearchService | null;
  researchAdapter?: IntelligenceResearchAdapter | null;
  contextService?: ContextService | null;
  businessService?: BusinessService | null;
  revenueService?: RevenueService | null;
  billingService?: BillingService | null;
  metricService?: MetricService | null;
  modelWorker?: ModelWorkerClient | null;
  modelRouter?: ModelRouter | null;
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
  private readonly researchAdapter: IntelligenceResearchAdapter | null;
  private readonly contextService: ContextService | null;
  private readonly businessService: BusinessService | null;
  private readonly revenueService: RevenueService | null;
  private readonly billingService: BillingService | null;
  private readonly metricService: MetricService | null;
  private readonly modelWorker: ModelWorkerClient | null;
  private readonly modelRouter: ModelRouter | null;
  private readonly modelAdapter: IntelligenceModelAdapter;
  private readonly toolStore: ToolStore | null;
  private readonly clock: () => Date;
  private readonly activeMissionControllers = new Map<
    string,
    {
      ownerId: string;
      controller: AbortController;
      pauseRequested: boolean;
      objective: string;
      startedAt: string;
    }
  >();
  readonly cio = new ChiefIntelligenceOfficerOrchestrator();

  constructor(options: IntelligenceDepartmentServiceOptions) {
    this.store = options.store;
    this.organisation = options.organisation;
    this.auditLogger = options.auditLogger;
    this.systemConfig = options.systemConfig;
    this.killSwitch = options.killSwitch ?? null;
    this.researchService = options.researchService ?? null;
    this.researchAdapter = options.researchAdapter ?? null;
    this.contextService = options.contextService ?? null;
    this.businessService = options.businessService ?? null;
    this.revenueService = options.revenueService ?? null;
    this.billingService = options.billingService ?? null;
    this.metricService = options.metricService ?? null;
    // Free-first guarantee: refuse external paid workers automatically
    const candidateWorker = options.modelWorker ?? null;
    this.modelWorker =
      candidateWorker && !candidateWorker.runtime_type.toLowerCase().includes("external")
        ? candidateWorker
        : null;
    this.modelRouter = options.modelRouter ?? null;
    this.modelAdapter = new IntelligenceModelAdapter({
      modelWorker: this.modelWorker,
      modelRouter: this.modelRouter,
    });
    this.toolStore = options.toolStore ?? null;
    this.clock = options.clock ?? (() => new Date());
  }

  /**
   * Startup restart recovery: marks interrupted QUEUED/RUNNING/REVIEW/WAITING tasks failed closed
   * and emits an audit event so restarted servers never leave zombie states.
   */
  recoverInterruptedMissions(): {
    recoveredTasks: number;
    recoveredMissions: number;
    affectedMissionIds: string[];
  } {
    const nowIso = this.clock().toISOString();
    const summary = this.store.recoverInterruptedMissions(nowIso);
    if (summary.recoveredTasks > 0 || summary.recoveredMissions > 0) {
      this.auditLogger.logEvent({
        actor_type: "system",
        actor_id: "intelligence_department_recovery",
        event_type: "intelligence_department.recovery.completed",
        resource_type: "mission",
        resource_id: INTELLIGENCE_DEPARTMENT_ID,
        action: "governance:write",
        outcome: "success",
        correlation_id: `corr_recovery_${nowIso}`,
        metadata: summary,
      });
    }
    return summary;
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

  private buildSpecialistDeps(ownerId: string, actor?: IntelligenceContext["actor"]): SpecialistDependencies {
    return {
      ownerId,
      actor,
      clock: this.clock,
      researchService: this.researchService,
      researchAdapter: this.researchAdapter,
      contextService: this.contextService,
      businessService: this.businessService,
      revenueService: this.revenueService,
      billingService: this.billingService,
      metricService: this.metricService,
      modelWorker: this.modelWorker,
      modelRouter: this.modelRouter,
      modelAdapter: this.modelAdapter,
      listStoredKnowledge: (id) => this.store.listKnowledge(id, { limit: 150 }),
      listVerifiedExpenses: (id, windowStartIso) =>
        this.store.listVerifiedBillingExpenses(id, windowStartIso),
      listToolInvocations: (runId) =>
        this.toolStore ? this.toolStore.listInvocations({ runId }) : [],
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
      execution_state: DepartmentExecutionState;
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
      last_heartbeat_at: string | null;
      last_execution_mode: string | null;
      last_model_id: string | null;
      last_blocker_code: string | null;
      last_completed_at: string | null;
      active_mission_id: string | null;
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
      research_service_attached: boolean;
      research_search_configured: boolean;
      research_mode: "live_search_and_fetch" | "https_fetch_only" | "unconfigured";
      active_missions: number;
    };
    live_runtime: {
      active_missions: Array<{
        mission_id: string;
        objective: string;
        status: string;
        pause_requested: boolean;
        started_at: string;
      }>;
      latest_mission_id: string | null;
      latest_mission_status: string | null;
      latest_mission_tasks: PersistedTaskRecord[];
      latest_logs: TaskLogRecord[];
      latest_tool_invocations: Array<{
        invocation_id: string;
        run_id: string | null;
        tool_name: string;
        status: string;
        duration_ms: number;
        created_at: string;
        error: { code?: string; message?: string } | null;
      }>;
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
    const recentMissions = this.store.listMissions(ctx.owner_id, 20);

    const activeControllers = Array.from(this.activeMissionControllers.entries())
      .filter(([, meta]) => meta.ownerId === ctx.owner_id)
      .map(([missionId, meta]) => ({
        mission_id: missionId,
        objective: meta.objective,
        status: meta.pauseRequested ? "pausing" : "running",
        pause_requested: meta.pauseRequested,
        started_at: meta.startedAt,
      }));

    const pausedFromDb = recentMissions
      .filter((m) => m.status === "paused" && !this.activeMissionControllers.has(m.mission_id))
      .map((m) => ({
        mission_id: m.mission_id,
        objective: m.objective,
        status: "paused",
        pause_requested: false,
        started_at: m.created_at,
      }));

    const activeMissionsList = [...activeControllers, ...pausedFromDb];
    const latestMission =
      activeControllers[0]?.mission_id ?? recentMissions[0]?.mission_id ?? null;
    const latestMissionStatus = activeControllers[0]
      ? activeControllers[0].status
      : recentMissions[0]?.status ?? null;
    const latestTasks = latestMission
      ? this.store.listMissionTasks(ctx.owner_id, latestMission)
      : [];
    const latestLogs = latestMission
      ? this.store.listTaskLogs(ctx.owner_id, latestMission).slice(-40)
      : [];
    const latestToolInvocations =
      latestMission && this.toolStore
        ? this.toolStore.listInvocations({ runId: latestMission }).slice(0, 25).map((inv) => ({
            invocation_id: inv.invocation_id,
            run_id: inv.run_id,
            tool_name: inv.tool_name,
            status: inv.status,
            duration_ms: inv.duration_ms,
            created_at: inv.created_at,
            error: inv.error ? { code: inv.error.code, message: inv.error.message } : null,
          }))
        : [];

    const taskByAgent = new Map(latestTasks.map((t) => [t.agent_id, t]));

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
        const executionState: DepartmentExecutionState = disabled
          ? "BLOCKED"
          : st?.execution_state ?? "IDLE";
        const latestTask =
          taskByAgent.get(a.agent_id) ??
          (() => {
            const prev = this.store.listAgentTasks(ctx.owner_id, a.agent_id, 1)[0];
            return prev ?? null;
          })();
        const lastTaskFull = taskByAgent.get(a.agent_id) ?? null;

        return {
          agent_id: a.agent_id,
          agent_code: AGENT_CODE_MAP[a.agent_id],
          name: a.name,
          role: a.role,
          mission: a.mission,
          reports_to_agent_id: a.reports_to_agent_id,
          lifecycle_state: lifecycleState,
          execution_state: executionState,
          disabled,
          capabilities: a.capabilities,
          limitations: a.limitations,
          tool_ids: a.tool_ids,
          permission_ceiling: a.permission_ceiling,
          model_policy: a.model_policy,
          memory_access: a.memory_access,
          metrics: metricMap.get(a.agent_id)!,
          last_task_id: st?.last_task_id ?? latestTask?.task_id ?? null,
          last_error: st?.last_error ?? latestTask?.error_message ?? null,
          last_heartbeat_at: lastTaskFull?.heartbeat_at ?? null,
          last_execution_mode: latestTask?.execution_mode ?? null,
          last_model_id: lastTaskFull?.model_id ?? null,
          last_blocker_code: lastTaskFull?.blocker_code ?? latestTask?.error_code ?? null,
          last_completed_at: latestTask?.completed_at ?? metricMap.get(a.agent_id)?.last_run_at ?? null,
          active_mission_id: latestTask?.mission_id ?? (a.agent_id === "chief_intelligence_officer" ? latestMission : null),
        };
      })
      .sort((a, b) => a.agent_code.localeCompare(b.agent_code));

    const killActive = this.killSwitch?.isPaused() ?? false;
    const disabledCount = agents.filter((a) => a.disabled).length;
    const workerInfo = this.modelAdapter.getWorkerInfo();
    const researchFetchAttached = Boolean(this.researchAdapter?.hasFetchCapability?.() || this.researchService);
    const researchSearchConfigured = Boolean(this.researchAdapter?.hasLiveSearchProvider?.());
    const researchMode =
      researchFetchAttached && researchSearchConfigured
        ? "live_search_and_fetch"
        : researchFetchAttached
          ? "https_fetch_only"
          : "unconfigured";

    return {
      ok: true,
      data: {
        department,
        identity: TEJAURA_IDENTITY,
        cio_authority_config: CIO_AUTHORITY_CONFIG,
        opportunity_weights: this.store.getOpportunityWeights(ctx.owner_id),
        agents,
        recent_missions: recentMissions,
        knowledge_counts: knowledgeCounts,
        health: {
          status: killActive ? "halted" : disabledCount > 2 ? "degraded" : "healthy",
          kill_switch_active: killActive,
          available_agents: agents.length - disabledCount,
          disabled_agents: disabledCount,
          model_worker_attached: workerInfo.attached,
          model_worker_id: workerInfo.worker_id,
          model_worker_scope: workerInfo.scope === "local" ? "local" : "none",
          research_service_attached: researchFetchAttached,
          research_search_configured: researchSearchConfigured,
          research_mode: researchMode,
          active_missions: activeControllers.length,
        },
        live_runtime: {
          active_missions: activeMissionsList,
          latest_mission_id: latestMission,
          latest_mission_status: latestMissionStatus,
          latest_mission_tasks: latestTasks,
          latest_logs: latestLogs,
          latest_tool_invocations: latestToolInvocations,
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
    execution_state: DepartmentExecutionState;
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
        execution_state: st?.disabled ? "BLOCKED" : st?.execution_state ?? "IDLE",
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
      executionState: disabled ? "BLOCKED" : "IDLE",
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

  private prepareMissionLaunch(
    ctx: IntelligenceContext,
    request: IntelligenceMissionRequest,
  ): IntelligenceOutcome<{
    missionId: string;
    normalizedRequest: IntelligenceMissionRequest;
    selectedPreview: IntelligenceAgentId[];
  }> {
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
    const inputValidation = validateMissionRequestInput(request);
    if (!inputValidation.valid) {
      return {
        ok: false,
        code: "INTELLIGENCE_OBJECTIVE_INVALID",
        error: inputValidation.errors.join("; "),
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
    const intentPreview = this.cio.analyzeIntent(request);
    const selectedPreview = this.cio.selectAgents(request, intentPreview);

    this.store.createMissionShell({
      missionId,
      ownerId: ctx.owner_id,
      objective: request.objective,
      selectedAgents: selectedPreview,
      createdAt: this.clock().toISOString(),
    });

    this.store.setAgentState({
      ownerId: ctx.owner_id,
      agentId: "chief_intelligence_officer",
      lifecycleState: "running",
      executionState: "RUNNING",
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

    return {
      ok: true,
      data: {
        missionId,
        selectedPreview,
        normalizedRequest: {
          ...request,
          opportunity_weights: mergedWeightsResult.weights,
        },
      },
    };
  }

  private async runMissionLifecycle(params: {
    ctx: IntelligenceContext;
    missionId: string;
    request: IntelligenceMissionRequest;
    resumeState?: Parameters<ChiefIntelligenceOfficerOrchestrator["executeMission"]>[0]["resumeState"];
  }): Promise<CioConsolidatedReport> {
    const { ctx, missionId, request, resumeState } = params;
    const states = this.store.getAgentStates(ctx.owner_id);
    const missionController = new AbortController();
    const controllerEntry = {
      ownerId: ctx.owner_id,
      controller: missionController,
      pauseRequested: false,
      objective: request.objective,
      startedAt: this.clock().toISOString(),
    };
    this.activeMissionControllers.set(missionId, controllerEntry);

    let report: CioConsolidatedReport;
    try {
      report = await this.cio.executeMission({
        missionId,
        ownerId: ctx.owner_id,
        correlationId: ctx.correlation_id,
        signal: missionController.signal,
        request,
        deps: this.buildSpecialistDeps(ctx.owner_id, ctx.actor),
        resumeState,
        hooks: {
          isAgentDisabled: (id) => Boolean(states[id]?.disabled),
          isPauseRequested: () => controllerEntry.pauseRequested,
          onAgentLifecycle: (agentId, state) => {
            this.store.setAgentState({
              ownerId: ctx.owner_id,
              agentId,
              lifecycleState: state,
              updatedAt: this.clock().toISOString(),
            });
          },
          onTaskEnqueued: (env, maxRetries, timeoutMs) => {
            this.store.enqueueTask({
              taskId: env.task_id,
              missionId: env.mission_id,
              ownerId: ctx.owner_id,
              agentId: env.agent_id,
              agentCode: env.agent_code,
              round: env.round,
              maxRetries,
              timeoutMs,
              queuedAt: this.clock().toISOString(),
            });
          },
          onTaskClaimed: (env, leaseOwner) => {
            return this.store.claimTask(env.task_id, leaseOwner, this.clock().toISOString());
          },
          onTaskHeartbeat: (taskId, leaseOwner) => {
            this.store.heartbeatTask(taskId, leaseOwner, this.clock().toISOString());
          },
          onTaskReview: (taskId) => {
            this.store.transitionTaskState(taskId, {
              lifecycleState: "REVIEW",
              status: "review",
            });
          },
          onTaskArtifact: ({ result, validated, validationErrors }) => {
            const art = this.store.saveTaskArtifact({
              missionId,
              taskId: result.task_id,
              ownerId: ctx.owner_id,
              agentId: result.agent_id,
              artifactType: `${result.agent_code.toLowerCase()}_deliverable`,
              schemaVersion: "v1",
              validated,
              validationErrors,
              content: result.structured_output,
              createdAt: this.clock().toISOString(),
            });
            return art.artifact_id;
          },
          onTaskFinalized: (res) => {
            const lifecycleState: DepartmentExecutionState =
              res.lifecycle_state ??
              (res.status === "completed"
                ? "COMPLETED"
                : res.status === "blocked"
                  ? res.error_code === "MISSION_CANCELLED"
                    ? "CANCELLED"
                    : "BLOCKED"
                  : "FAILED");
            this.store.transitionTaskState(res.task_id, {
              lifecycleState,
              status: res.status,
              durationMs: res.duration_ms,
              confidence: res.confidence,
              errorCode: res.error_code ?? null,
              errorMessage: res.error_message ?? null,
              blockerCode: res.status !== "completed" ? (res.error_code ?? null) : null,
              modelRequestId: res.model_telemetry?.request_id ?? null,
              modelId: res.model_id ?? null,
              executionMode: res.execution_mode ?? (res.model_assisted ? "hybrid_validated" : "deterministic"),
              resultJson: JSON.stringify(res),
              completedAt: res.completed_at,
            });
          },
          onTaskLog: ({ taskId, missionId: mId, level, eventType, message, metadata }) => {
            this.store.appendTaskLog({
              task_id: taskId,
              mission_id: mId,
              owner_id: ctx.owner_id,
              level,
              event_type: eventType,
              message,
              metadata: metadata ?? {},
              created_at: this.clock().toISOString(),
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
                  lifecycle_state: res.lifecycle_state ?? null,
                  confidence: res.confidence,
                  evidence_count: res.evidence.length,
                  model_assisted: res.model_assisted,
                  model_id: res.model_id,
                  execution_mode: res.execution_mode ?? "deterministic",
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
        executionState: res.lifecycle_state,
        lastTaskId: res.task_id,
        lastError: res.error_message ?? null,
        updatedAt: res.completed_at,
      });

      if (report.status !== "paused" && res.agent_id === "continuous_learning" && res.status === "completed") {
        const curated =
          (res.structured_output.curated_entries as Array<Record<string, unknown>> | undefined) ??
          [];
        for (const item of curated) {
          const entryId = `know_${crypto.randomBytes(5).toString("hex")}`;
          const saved = this.store.saveKnowledgeEntry({
            entry_id: entryId,
            owner_id: ctx.owner_id,
            mission_id: missionId,
            agent_id: "continuous_learning",
            category: String(item.category) as KnowledgeCategory,
            title: String(item.title ?? "Untitled learning"),
            content: String(item.content ?? ""),
            dedupe_hash: String(item.dedupe_hash ?? crypto.randomBytes(16).toString("hex")),
            source_date: item.source_date ? String(item.source_date) : null,
            data_date: item.data_date ? String(item.data_date) : null,
            freshness_status: (item.freshness_status as KnowledgeEntryRecord["freshness_status"]) ?? "current",
            contradicts_entry_id: item.contradicts_entry_id ? String(item.contradicts_entry_id) : null,
            superseded_by: null,
            evidence_refs: Array.isArray(item.evidence_refs) ? item.evidence_refs.map(String) : [],
            retrieval_tags: Array.isArray(item.retrieval_tags) ? item.retrieval_tags.map(String) : [],
            confidence: Number(item.confidence ?? 0.7),
            status: item.contradicts_entry_id ? "contradicted" : "active",
            created_at: res.completed_at,
            updated_at: res.completed_at,
          });
          if (saved.inserted && item.contradicts_entry_id) {
            this.store.markKnowledgeSuperseded(
              ctx.owner_id,
              String(item.contradicts_entry_id),
              saved.entry.entry_id,
              res.completed_at,
            );
          }
        }
      }
    }

    this.store.setAgentState({
      ownerId: ctx.owner_id,
      agentId: "chief_intelligence_officer",
      lifecycleState:
        report.status === "paused"
          ? "waiting"
          : report.status === "failed"
            ? "failed"
            : "completed",
      executionState:
        report.lifecycle_state ??
        (report.status === "paused" ? "PAUSED" : report.status === "failed" ? "FAILED" : "COMPLETED"),
      lastTaskId: missionId,
      lastError: report.failed_or_incomplete_tasks[0]?.error_message ?? null,
      updatedAt: report.completed_at,
    });

    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type:
        report.status === "paused"
          ? "intelligence_department.mission.paused"
          : "intelligence_department.mission.completed",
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

    return report;
  }

  async executeCioMission(
    ctx: IntelligenceContext,
    request: IntelligenceMissionRequest,
  ): Promise<IntelligenceOutcome<{ report: CioConsolidatedReport }>> {
    const prep = this.prepareMissionLaunch(ctx, request);
    if (!prep.ok) return prep;

    const report = await this.runMissionLifecycle({
      ctx,
      missionId: prep.data.missionId,
      request: prep.data.normalizedRequest,
    });

    return { ok: true, data: { report } };
  }

  startCioMissionAsync(
    ctx: IntelligenceContext,
    request: IntelligenceMissionRequest,
  ): IntelligenceOutcome<{ mission_id: string; status: "running"; created_at: string; async: true }> {
    const prep = this.prepareMissionLaunch(ctx, request);
    if (!prep.ok) return prep;
    const createdAt = this.clock().toISOString();

    void this.runMissionLifecycle({
      ctx,
      missionId: prep.data.missionId,
      request: prep.data.normalizedRequest,
    }).catch((err) => {
      const nowIso = this.clock().toISOString();
      this.store.updateMissionStatus(ctx.owner_id, prep.data.missionId, "failed", nowIso);
      this.store.setAgentState({
        ownerId: ctx.owner_id,
        agentId: "chief_intelligence_officer",
        lifecycleState: "failed",
        executionState: "FAILED",
        lastTaskId: prep.data.missionId,
        lastError: err instanceof Error ? err.message : "Async CIO mission crashed.",
        updatedAt: nowIso,
      });
    });

    return {
      ok: true,
      data: {
        mission_id: prep.data.missionId,
        status: "running",
        created_at: createdAt,
        async: true,
      },
    };
  }

  pauseMission(
    ctx: IntelligenceContext,
    missionId: string,
  ): IntelligenceOutcome<{ mission_id: string; pause_requested: boolean; note: string }> {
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
    entry.pauseRequested = true;
    this.store.setAgentState({
      ownerId: ctx.owner_id,
      agentId: "chief_intelligence_officer",
      lifecycleState: "waiting",
      executionState: "PAUSED",
      lastTaskId: missionId,
      updatedAt: this.clock().toISOString(),
    });
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "intelligence_department.mission.pause_requested",
      resource_type: "mission",
      resource_id: missionId,
      action: "governance:write",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { mission_id: missionId },
    });
    return {
      ok: true,
      data: {
        mission_id: missionId,
        pause_requested: true,
        note: "Mission will pause safely after the current wave boundary completes.",
      },
    };
  }

  async resumeMission(
    ctx: IntelligenceContext,
    missionId: string,
  ): Promise<IntelligenceOutcome<{ report: CioConsolidatedReport }>> {
    const auth = this.assertAuthorized(ctx, "agent:plan");
    if (!auth.ok) return auth;
    if (this.killSwitch?.isPaused()) {
      return {
        ok: false,
        code: "KILL_SWITCH_ACTIVE",
        error: "TEJAURA kill switch is active; cannot resume mission.",
        http_status: 409,
      };
    }
    if (this.activeMissionControllers.has(missionId)) {
      return {
        ok: false,
        code: "INTELLIGENCE_MISSION_ALREADY_RUNNING",
        error: `Mission "${missionId}" is already executing.`,
        http_status: 409,
      };
    }
    const existing = this.store.getMissionReport(ctx.owner_id, missionId);
    if (!existing) {
      return {
        ok: false,
        code: "INTELLIGENCE_MISSION_NOT_FOUND",
        error: `Intelligence mission "${missionId}" was not found.`,
        http_status: 404,
      };
    }
    if (existing.status !== "paused" || !existing.resume_checkpoint) {
      return {
        ok: false,
        code: "INTELLIGENCE_MISSION_NOT_PAUSED",
        error: `Mission "${missionId}" is in status "${existing.status}" and cannot be resumed.`,
        http_status: 409,
      };
    }

    const nowIso = this.clock().toISOString();
    this.store.updateMissionStatus(ctx.owner_id, missionId, "running", nowIso);
    this.store.setAgentState({
      ownerId: ctx.owner_id,
      agentId: "chief_intelligence_officer",
      lifecycleState: "running",
      executionState: "RUNNING",
      lastTaskId: missionId,
      updatedAt: nowIso,
    });
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "intelligence_department.mission.resumed",
      resource_type: "mission",
      resource_id: missionId,
      action: "agent:plan",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { next_round: existing.resume_checkpoint.next_round },
    });

    const report = await this.runMissionLifecycle({
      ctx,
      missionId,
      request: existing.resume_checkpoint.request_snapshot,
      resumeState: {
        completedResults: existing.specialist_results,
        completedWaves: existing.waves,
        nextRound: existing.resume_checkpoint.next_round,
        createdAt: existing.created_at,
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
      const existing = this.store.getMissionReport(ctx.owner_id, missionId);
      if (existing && existing.status === "paused") {
        const nowIso = this.clock().toISOString();
        const cancelledReport: CioConsolidatedReport = {
          ...existing,
          status: "blocked",
          lifecycle_state: "CANCELLED",
          resume_checkpoint: null,
          executive_summary: `${existing.executive_summary} Cancelled cleanly while paused by owner.`,
          completed_at: nowIso,
        };
        this.store.saveMissionReport(cancelledReport);
        this.store.setAgentState({
          ownerId: ctx.owner_id,
          agentId: "chief_intelligence_officer",
          lifecycleState: "available",
          executionState: "CANCELLED",
          lastTaskId: missionId,
          updatedAt: nowIso,
        });
        return { ok: true, data: { mission_id: missionId, cancelled: true } };
      }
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
  ): IntelligenceOutcome<{
    report: CioConsolidatedReport | null;
    active: boolean;
    mission_summary: DepartmentMissionSummary | null;
    persisted_tasks: PersistedTaskRecord[];
    logs: TaskLogRecord[];
    artifacts: TaskArtifactRecord[];
  }> {
    const auth = this.assertAuthorized(ctx, "governance:read");
    if (!auth.ok) return auth;
    const report = this.store.getMissionReport(ctx.owner_id, missionId);
    const activeEntry = this.activeMissionControllers.get(missionId);
    const summary =
      this.store.listMissions(ctx.owner_id, 50).find((m) => m.mission_id === missionId) ?? null;
    if (!report && !summary && (!activeEntry || activeEntry.ownerId !== ctx.owner_id)) {
      return {
        ok: false,
        code: "INTELLIGENCE_MISSION_NOT_FOUND",
        error: `Intelligence mission "${missionId}" was not found.`,
        http_status: 404,
      };
    }
    return {
      ok: true,
      data: {
        report,
        active: Boolean(activeEntry && activeEntry.ownerId === ctx.owner_id),
        mission_summary: summary,
        persisted_tasks: this.store.listMissionTasks(ctx.owner_id, missionId),
        logs: this.store.listTaskLogs(ctx.owner_id, missionId),
        artifacts: this.store.listMissionArtifacts(ctx.owner_id, missionId),
      },
    };
  }

  listKnowledge(
    ctx: IntelligenceContext,
    filters: { category?: KnowledgeCategory; query?: string; limit?: number } = {},
  ): IntelligenceOutcome<{ entries: KnowledgeEntryRecord[] }> {
    const auth = this.assertAuthorized(ctx, "governance:read");
    if (!auth.ok) return auth;
    if (filters.query && filters.query.trim().length > 0) {
      return {
        ok: true,
        data: {
          entries: this.store.queryKnowledge(ctx.owner_id, {
            query: filters.query,
            category: filters.category,
            limit: filters.limit,
          }),
        },
      };
    }
    return {
      ok: true,
      data: { entries: this.store.listKnowledge(ctx.owner_id, filters) },
    };
  }
}
