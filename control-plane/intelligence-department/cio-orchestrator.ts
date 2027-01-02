import crypto from "node:crypto";

import {
  TEJAURA_IDENTITY,
  verifyTejauraIdentityCompliance,
} from "../../core/identity/index.ts";
import {
  validateMissionRequestInput,
  validateSpecialistDeliverable,
} from "./schemas.ts";
import {
  AGENT_CODE_MAP,
  evaluateEvidenceItems,
  runBusinessIntelligenceAgent,
  runCompetitiveAnalysisAgent,
  runContinuousLearningAgent,
  runMarketResearchAgent,
  runOpportunityResearchAgent,
  runStrategicPlanningAgent,
  validateOpportunityWeights,
  type SpecialistDependencies,
} from "./specialists.ts";
import {
  CIO_AUTHORITY_CONFIG,
  INTELLIGENCE_DEPARTMENT_ID,
  type CioConsolidatedReport,
  type ConflictFinding,
  type DepartmentExecutionState,
  type EscalationItem,
  type EvaluatedEvidenceItem,
  type IntelligenceAgentId,
  type IntelligenceMissionRequest,
  type ParallelDispatchWaveMetrics,
  type SpecialistTaskEnvelope,
  type SpecialistTaskResult,
} from "./types.ts";

export interface CioOrchestratorHooks {
  onAgentLifecycle?: (
    agentId: IntelligenceAgentId,
    state: "assigned" | "running" | "waiting" | "completed" | "failed" | "available",
  ) => void;
  isAgentDisabled?: (agentId: IntelligenceAgentId) => boolean;
  onTaskEnqueued?: (envelope: SpecialistTaskEnvelope, maxRetries: number, timeoutMs: number) => void;
  onTaskClaimed?: (envelope: SpecialistTaskEnvelope, leaseOwner: string) => { claimed: boolean; attemptCount: number };
  onTaskHeartbeat?: (taskId: string, leaseOwner: string) => void;
  onTaskReview?: (taskId: string) => void;
  onTaskFinalized?: (result: SpecialistTaskResult) => void;
  onTaskLog?: (params: {
    taskId: string;
    missionId: string;
    level: "info" | "warn" | "error";
    eventType: string;
    message: string;
    metadata?: Record<string, unknown>;
  }) => void;
  onTaskArtifact?: (params: {
    result: SpecialistTaskResult;
    validated: boolean;
    validationErrors: string[];
  }) => string | null;
  onSpecialistCompleted?: (result: SpecialistTaskResult) => void;
  isPauseRequested?: () => boolean;
}

const DEFAULT_CONCURRENCY = 6;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TRANSIENT_RETRIES = 1;
const HEARTBEAT_INTERVAL_MS = 2_000;

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const cap = Math.max(1, Math.min(limit, items.length || 1));
  let nextIndex = 0;
  async function runner(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: cap }, () => runner()));
}

export class ChiefIntelligenceOfficerOrchestrator {
  readonly agentId = "chief_intelligence_officer" as const;
  readonly agentCode = "INT-001" as const;
  readonly authorityConfig = CIO_AUTHORITY_CONFIG;

  /**
   * 1. Intent Analyzer
   */
  analyzeIntent(request: IntelligenceMissionRequest): CioConsolidatedReport["intent_classification"] {
    const text = request.objective.toLowerCase();
    const constraintsText = (request.constraints ?? []).join(" ").toLowerCase();
    const combined = `${text} ${constraintsText}`;

    const freeFirst =
      request.free_first ??
      (/\b(free-first|free first|zero cost|\$0|no upfront|bootstrapped)\b/.test(combined) ||
        (request.budget_usd ?? 0) === 0);

    const outOfAuthority: string[] = [];
    if (/\b(execute payment|spend money|charge card|issue refund|buy domain now)\b/.test(text)) {
      outOfAuthority.push("financial_spending_or_payment_execution");
    }
    if (/\b(publish externally|post to social|send newsletter|launch automatically|deploy to production)\b/.test(text)) {
      outOfAuthority.push("external_publishing_or_production_deploy");
    }
    if (/\b(grant permission|modify security policy|disable audit|rewrite critical instructions)\b/.test(text)) {
      outOfAuthority.push("security_or_governance_modification");
    }

    const requiresOpportunity =
      /\b(opportunity|business|venture|monetiz|viability|launch|idea|digital)\b/.test(combined) ||
      (request.opportunity_candidates?.length ?? 0) > 0;
    const requiresMarket =
      /\b(market|demand|customer|segment|pricing|global|tam|sam|som|industry)\b/.test(combined) ||
      requiresOpportunity ||
      (request.research_urls?.length ?? 0) > 0 ||
      (request.search_queries?.length ?? 0) > 0;
    const requiresCompetitive =
      /\b(competitor|competition|competitive|moat|positioning|alternative|differentiation|review)\b/.test(
        combined,
      ) ||
      requiresOpportunity ||
      (request.competitor_urls?.length ?? 0) > 0 ||
      (request.competitors?.length ?? 0) > 0;
    const requiresBi =
      /\b(bi|metric|revenue|margin|cash flow|kpi|forecast|expense|viability|feasibility|financial)\b/.test(
        combined,
      ) ||
      requiresOpportunity ||
      (request.expense_records?.length ?? 0) > 0;
    const requiresStrategy =
      /\b(strategy|roadmap|plan|approach|risk|milestone|scenario|launch|recommend)\b/.test(
        combined,
      ) || requiresOpportunity;
    const hasDomainSignal =
      requiresOpportunity || requiresMarket || requiresCompetitive || requiresBi || requiresStrategy;
    const requiresLearning = true;

    return {
      primary_intent: requiresOpportunity
        ? "opportunity_discovery_and_viability_intelligence"
        : requiresMarket
          ? "market_and_competitive_intelligence"
          : requiresBi
            ? "internal_business_intelligence"
            : hasDomainSignal
              ? "strategic_intelligence_synthesis"
              : "general_discovery_intelligence",
      free_first: freeFirst,
      budget_usd: Math.max(0, request.budget_usd ?? 0),
      requires_external_market_research: requiresMarket,
      requires_internal_bi: requiresBi,
      requires_opportunity_scoring: requiresOpportunity,
      requires_competitor_analysis: requiresCompetitive,
      requires_strategic_roadmap: requiresStrategy,
      requires_learning_curation: requiresLearning,
      out_of_authority_actions_detected: outOfAuthority,
    };
  }

  /**
   * 3. Agent Selector
   */
  selectAgents(
    request: IntelligenceMissionRequest,
    intent: CioConsolidatedReport["intent_classification"],
  ): IntelligenceAgentId[] {
    if (request.requested_agents && request.requested_agents.length > 0) {
      return Array.from(
        new Set(
          request.requested_agents.filter(
            (id): id is IntelligenceAgentId => id !== "chief_intelligence_officer",
          ),
        ),
      );
    }
    const selected: IntelligenceAgentId[] = [];
    if (intent.requires_external_market_research) selected.push("market_research");
    if (intent.requires_competitor_analysis) selected.push("competitive_analysis");
    if (intent.requires_internal_bi) selected.push("business_intelligence");
    if (intent.requires_opportunity_scoring) selected.push("opportunity_research");
    if (intent.requires_strategic_roadmap) selected.push("strategic_planning");
    if (selected.length === 0) {
      selected.push("market_research", "strategic_planning");
    }
    if (intent.requires_learning_curation && !selected.includes("continuous_learning")) {
      selected.push("continuous_learning");
    }
    return selected;
  }

  /**
   * 2. Mission Decomposer into parallel dependency waves
   */
  decomposeMission(params: {
    missionId: string;
    request: IntelligenceMissionRequest;
    selectedAgents: IntelligenceAgentId[];
    intent: CioConsolidatedReport["intent_classification"];
    correlationId: string;
  }): { round1: SpecialistTaskEnvelope[]; round2: SpecialistTaskEnvelope[] } {
    const weightsResult = validateOpportunityWeights(params.request.opportunity_weights);
    if (!weightsResult.ok) {
      throw new Error(weightsResult.error);
    }

    const round1Agents: IntelligenceAgentId[] = [
      "market_research",
      "competitive_analysis",
      "business_intelligence",
      "opportunity_research",
    ];
    const round2Agents: IntelligenceAgentId[] = ["strategic_planning", "continuous_learning"];

    const mkEnvelope = (
      agentId: IntelligenceAgentId,
      round: number,
      dependsOn: string[],
    ): SpecialistTaskEnvelope => ({
      task_id: `itask_${params.missionId.slice(-6)}_${AGENT_CODE_MAP[agentId].toLowerCase()}_${crypto.randomBytes(2).toString("hex")}`,
      mission_id: params.missionId,
      agent_id: agentId,
      agent_code: AGENT_CODE_MAP[agentId],
      round,
      depends_on_task_ids: dependsOn,
      objective: params.request.objective,
      constraints: params.request.constraints ?? [],
      free_first: params.intent.free_first,
      budget_usd: params.intent.budget_usd,
      project_id: params.request.project_id ?? null,
      correlation_id: params.correlationId,
      opportunity_weights: weightsResult.weights,
      supplied_evidence: params.request.supplied_evidence ?? [],
      opportunity_candidates: params.request.opportunity_candidates ?? [],
      competitors: params.request.competitors ?? [],
      expense_records: params.request.expense_records,
      research_urls: params.request.research_urls,
      competitor_urls: params.request.competitor_urls,
      search_queries: params.request.search_queries,
      require_live_research: params.request.require_live_research,
      require_model: params.request.require_model,
      proposed_action: params.request.proposed_action ?? null,
      period_window_days: params.request.period_window_days ?? 30,
      upstream_results: {},
      simulated_delay_ms: params.request.simulated_delays_ms?.[agentId],
      injected_failure: params.request.inject_failure_agents?.[agentId],
    });

    const round1 = params.selectedAgents
      .filter((id) => round1Agents.includes(id))
      .map((id) => mkEnvelope(id, 1, []));

    const round1Ids = round1.map((t) => t.task_id);
    const round2 = params.selectedAgents
      .filter((id) => round2Agents.includes(id))
      .map((id) => mkEnvelope(id, 2, round1Ids));

    return { round1, round2 };
  }

  /**
   * 5. Resource Coordinator
   */
  coordinateResources(
    request: IntelligenceMissionRequest,
    selectedAgents: IntelligenceAgentId[],
  ): {
    maxConcurrency: number;
    taskTimeoutMs: number;
    escalations: EscalationItem[];
  } {
    const escalations: EscalationItem[] = [];
    if ((request.budget_usd ?? 0) > 0) {
      escalations.push({
        escalation_id: `esc_${crypto.randomBytes(4).toString("hex")}`,
        reason_code: "CIO_BUDGET_REQUIRES_OWNER_APPROVAL",
        title: `Budget allocation ($${request.budget_usd}) requires owner approval`,
        target: "human_owner",
        requires_approval: true,
        requested_by_agent_id: "chief_intelligence_officer",
        detail:
          "Intelligence & Strategy monthly department budget is $0.00; any paid spend requires CEO & Human Owner approval.",
      });
    }
    const maxConcurrency = Math.max(
      1,
      Math.min(request.max_concurrency ?? DEFAULT_CONCURRENCY, Math.max(1, selectedAgents.length)),
    );
    const taskTimeoutMs = Math.max(250, Math.min(request.task_timeout_ms ?? DEFAULT_TIMEOUT_MS, 60_000));
    return { maxConcurrency, taskTimeoutMs, escalations };
  }

  private finalizeDeliverable(
    result: SpecialistTaskResult,
    hooks?: CioOrchestratorHooks,
  ): SpecialistTaskResult {
    hooks?.onTaskReview?.(result.task_id);
    const validation = validateSpecialistDeliverable(result);
    let finalResult: SpecialistTaskResult = {
      ...result,
      validation_passed: validation.valid,
      validation_errors: validation.errors,
    };

    if (result.status === "completed" && !validation.valid) {
      finalResult = {
        ...finalResult,
        status: "failed",
        lifecycle_state: "FAILED",
        error_code: "DELIVERABLE_SCHEMA_INVALID",
        error_message: `Specialist deliverable failed validation: ${validation.errors.join("; ")}`,
        risks: [
          ...finalResult.risks,
          `Deliverable rejected at REVIEW gate (${validation.errors.join("; ")}).`,
        ],
      };
    } else if (!finalResult.lifecycle_state) {
      const derivedState: DepartmentExecutionState =
        finalResult.status === "completed"
          ? "COMPLETED"
          : finalResult.status === "blocked"
            ? finalResult.error_code === "MISSION_CANCELLED"
              ? "CANCELLED"
              : "BLOCKED"
            : "FAILED";
      finalResult.lifecycle_state = derivedState;
    }

    const artifactId = hooks?.onTaskArtifact?.({
      result: finalResult,
      validated: validation.valid,
      validationErrors: validation.errors,
    });
    if (artifactId) {
      finalResult.artifact_id = artifactId;
    }
    hooks?.onTaskFinalized?.(finalResult);
    hooks?.onSpecialistCompleted?.(finalResult);
    return finalResult;
  }

  private async executeSpecialist(
    envelope: SpecialistTaskEnvelope,
    deps: SpecialistDependencies,
    timeoutMs: number,
    hooks?: CioOrchestratorHooks,
    parentSignal?: AbortSignal,
  ): Promise<SpecialistTaskResult> {
    const maxAttempts = envelope.injected_failure ? 1 : 1 + MAX_TRANSIENT_RETRIES;
    const leaseOwner = `cio_worker_${envelope.mission_id.slice(-6)}_${envelope.agent_code}`;
    hooks?.onTaskEnqueued?.(envelope, maxAttempts - 1, timeoutMs);
    hooks?.onTaskLog?.({
      taskId: envelope.task_id,
      missionId: envelope.mission_id,
      level: "info",
      eventType: "task.queued",
      message: `Enqueued ${envelope.agent_code} (${envelope.agent_id}) in Round ${envelope.round}.`,
      metadata: { round: envelope.round, depends_on: envelope.depends_on_task_ids },
    });

    if (parentSignal?.aborted) {
      const nowIso = deps.clock().toISOString();
      hooks?.onTaskLog?.({
        taskId: envelope.task_id,
        missionId: envelope.mission_id,
        level: "warn",
        eventType: "task.cancelled",
        message: `Task cancelled before execution started.`,
      });
      return this.finalizeDeliverable(
        {
          task_id: envelope.task_id,
          agent_id: envelope.agent_id,
          agent_code: envelope.agent_code,
          agent_name: envelope.agent_id,
          status: "blocked",
          lifecycle_state: "CANCELLED",
          execution_mode: "deterministic",
          round: envelope.round,
          started_at: nowIso,
          completed_at: nowIso,
          duration_ms: 1,
          summary: `Task cancelled before ${envelope.agent_code} execution.`,
          verified_claims: [],
          assumptions: [],
          unknowns_and_gaps: [`${envelope.agent_id} skipped because mission was cancelled.`],
          risks: [],
          recommendations: [],
          evidence: [],
          confidence: 0,
          model_assisted: false,
          model_id: null,
          escalations: [],
          structured_output: { execution_attempts: 0, cancelled: true },
          error_code: "MISSION_CANCELLED",
          error_message: "Mission cancelled by owner.",
        },
        hooks,
      );
    }

    if (hooks?.isAgentDisabled?.(envelope.agent_id)) {
      const nowIso = deps.clock().toISOString();
      hooks?.onTaskLog?.({
        taskId: envelope.task_id,
        missionId: envelope.mission_id,
        level: "warn",
        eventType: "task.blocked_disabled",
        message: `Agent ${envelope.agent_code} is disabled by owner governance.`,
      });
      return this.finalizeDeliverable(
        {
          task_id: envelope.task_id,
          agent_id: envelope.agent_id,
          agent_code: envelope.agent_code,
          agent_name: envelope.agent_id,
          status: "blocked",
          lifecycle_state: "BLOCKED",
          execution_mode: "deterministic",
          round: envelope.round,
          started_at: nowIso,
          completed_at: nowIso,
          duration_ms: 1,
          summary: `Agent ${envelope.agent_code} (${envelope.agent_id}) is disabled by owner governance.`,
          verified_claims: [],
          assumptions: [],
          unknowns_and_gaps: [`${envelope.agent_id} disabled; task skipped.`],
          risks: [],
          recommendations: [],
          evidence: [],
          confidence: 0,
          model_assisted: false,
          model_id: null,
          escalations: [],
          structured_output: { execution_attempts: 0 },
          error_code: "AGENT_DISABLED",
          error_message: `Agent ${envelope.agent_id} is currently disabled.`,
        },
        hooks,
      );
    }

    const claimCheck = hooks?.onTaskClaimed?.(envelope, leaseOwner);
    if (claimCheck && !claimCheck.claimed) {
      const nowIso = deps.clock().toISOString();
      return this.finalizeDeliverable(
        {
          task_id: envelope.task_id,
          agent_id: envelope.agent_id,
          agent_code: envelope.agent_code,
          agent_name: envelope.agent_id,
          status: "failed",
          lifecycle_state: "FAILED",
          execution_mode: "deterministic",
          round: envelope.round,
          started_at: nowIso,
          completed_at: nowIso,
          duration_ms: 1,
          summary: `Worker claim rejected for ${envelope.task_id}.`,
          verified_claims: [],
          assumptions: [],
          unknowns_and_gaps: ["Task lease already claimed or retry budget exhausted."],
          risks: ["Duplicate or stale worker lease rejected."],
          recommendations: [],
          evidence: [],
          confidence: 0,
          model_assisted: false,
          model_id: null,
          escalations: [],
          structured_output: { execution_attempts: claimCheck.attemptCount },
          error_code: "TASK_LEASE_REJECTED",
          error_message: "Unable to acquire task lease.",
        },
        hooks,
      );
    }

    const runnerMap: Record<
      Exclude<IntelligenceAgentId, "chief_intelligence_officer">,
      (
        env: SpecialistTaskEnvelope,
        d: SpecialistDependencies,
        sig?: AbortSignal,
      ) => Promise<SpecialistTaskResult>
    > = {
      strategic_planning: runStrategicPlanningAgent,
      business_intelligence: runBusinessIntelligenceAgent,
      opportunity_research: runOpportunityResearchAgent,
      market_research: runMarketResearchAgent,
      competitive_analysis: runCompetitiveAnalysisAgent,
      continuous_learning: runContinuousLearningAgent,
    };
    const runner =
      runnerMap[envelope.agent_id as Exclude<IntelligenceAgentId, "chief_intelligence_officer">];

    hooks?.onAgentLifecycle?.(envelope.agent_id, "running");
    const heartbeatTimer = hooks?.onTaskHeartbeat
      ? setInterval(() => {
          try {
            hooks.onTaskHeartbeat?.(envelope.task_id, leaseOwner);
          } catch {
            // Heartbeat errors must not throw unhandled rejections
          }
        }, HEARTBEAT_INTERVAL_MS)
      : null;

    const startedAt = deps.clock();
    let lastError: unknown = null;
    let timedOut = false;
    let cancelled = false;

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const controller = new AbortController();
        const onParentAbort = () => controller.abort();
        parentSignal?.addEventListener("abort", onParentAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          hooks?.onTaskLog?.({
            taskId: envelope.task_id,
            missionId: envelope.mission_id,
            level: "info",
            eventType: "task.attempt_started",
            message: `Attempt ${attempt}/${maxAttempts} started for ${envelope.agent_code}.`,
          });
          const result = await runner(envelope, deps, controller.signal);
          const enriched: SpecialistTaskResult = {
            ...result,
            structured_output: {
              ...result.structured_output,
              execution_attempts: attempt,
            },
          };
          const finalized = this.finalizeDeliverable(enriched, hooks);
          hooks?.onAgentLifecycle?.(
            envelope.agent_id,
            finalized.status === "completed" ? "completed" : "failed",
          );
          hooks?.onTaskLog?.({
            taskId: envelope.task_id,
            missionId: envelope.mission_id,
            level: finalized.status === "completed" ? "info" : "warn",
            eventType: `task.${finalized.lifecycle_state?.toLowerCase() ?? finalized.status}`,
            message: `Task finished with status=${finalized.status}, state=${finalized.lifecycle_state}, confidence=${finalized.confidence}, mode=${finalized.execution_mode}.`,
            metadata: {
              error_code: finalized.error_code ?? null,
              validation_passed: finalized.validation_passed,
              model_id: finalized.model_id,
            },
          });
          return finalized;
        } catch (err) {
          lastError = err;
          cancelled = Boolean(parentSignal?.aborted);
          timedOut = !cancelled && controller.signal.aborted;
          hooks?.onTaskLog?.({
            taskId: envelope.task_id,
            missionId: envelope.mission_id,
            level: "error",
            eventType: "task.attempt_error",
            message: err instanceof Error ? err.message : "Specialist execution threw error.",
            metadata: { attempt, cancelled, timedOut },
          });
          if (cancelled || timedOut || attempt === maxAttempts) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 60 * attempt));
        } finally {
          clearTimeout(timer);
          parentSignal?.removeEventListener("abort", onParentAbort);
        }
      }
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    }

    const completedAt = deps.clock();
    hooks?.onAgentLifecycle?.(envelope.agent_id, "failed");
    const message = lastError instanceof Error ? lastError.message : "Specialist execution failed.";
    return this.finalizeDeliverable(
      {
        task_id: envelope.task_id,
        agent_id: envelope.agent_id,
        agent_code: envelope.agent_code,
        agent_name: envelope.agent_id,
        status: cancelled ? "blocked" : "failed",
        lifecycle_state: cancelled ? "CANCELLED" : "FAILED",
        execution_mode: "deterministic",
        round: envelope.round,
        started_at: startedAt.toISOString(),
        completed_at: completedAt.toISOString(),
        duration_ms: Math.max(1, completedAt.getTime() - startedAt.getTime()),
        summary: cancelled
          ? `Specialist ${envelope.agent_code} cancelled by owner.`
          : `Specialist ${envelope.agent_code} failed cleanly with isolated failure handling: ${message}`,
        verified_claims: [],
        assumptions: [],
        unknowns_and_gaps: [`Specialist ${envelope.agent_code} (${envelope.agent_id}) failed: ${message}`],
        risks: [`Missing contribution from ${envelope.agent_code} reduces report completeness.`],
        recommendations: [],
        evidence: [],
        confidence: 0,
        model_assisted: false,
        model_id: null,
        escalations: [],
        structured_output: { execution_attempts: maxAttempts, cancelled, timed_out: timedOut },
        error_code: cancelled
          ? "MISSION_CANCELLED"
          : timedOut
            ? "SPECIALIST_TIMEOUT"
            : "SPECIALIST_FAILED",
        error_message: message,
      },
      hooks,
    );
  }

  /**
   * 4. Parallel Dispatcher ("parallel-only" coordination across waves)
   */
  async dispatchParallelWave(params: {
    round: number;
    tasks: SpecialistTaskEnvelope[];
    deps: SpecialistDependencies;
    maxConcurrency: number;
    timeoutMs: number;
    hooks?: CioOrchestratorHooks;
    signal?: AbortSignal;
  }): Promise<{ results: SpecialistTaskResult[]; metrics: ParallelDispatchWaveMetrics }> {
    const waveStartMs = Date.now();
    const waveStartedIso = params.deps.clock().toISOString();
    const resultsByIndex = new Array<SpecialistTaskResult>(params.tasks.length);

    for (const task of params.tasks) {
      params.hooks?.onAgentLifecycle?.(task.agent_id, "assigned");
    }

    const indexed = params.tasks.map((task, idx) => ({ task, idx }));
    await runWithConcurrency(indexed, params.maxConcurrency, async ({ task, idx }) => {
      resultsByIndex[idx] = await this.executeSpecialist(
        task,
        params.deps,
        params.timeoutMs,
        params.hooks,
        params.signal,
      );
    });

    const waveEndMs = Date.now();
    const waveCompletedIso = params.deps.clock().toISOString();
    const wallDurationMs = Math.max(1, waveEndMs - waveStartMs);
    const sumTaskDurationMs = resultsByIndex.reduce((sum, res) => sum + res.duration_ms, 0);

    return {
      results: resultsByIndex,
      metrics: {
        round: params.round,
        task_ids: params.tasks.map((t) => t.task_id),
        agent_ids: params.tasks.map((t) => t.agent_id),
        started_at: waveStartedIso,
        completed_at: waveCompletedIso,
        wall_duration_ms: wallDurationMs,
        sum_task_duration_ms: sumTaskDurationMs,
        concurrent_execution_verified:
          params.tasks.length <= 1 || wallDurationMs <= sumTaskDurationMs + 25,
      },
    };
  }

  /**
   * 6. Evidence Evaluator
   */
  evaluateEvidence(
    results: SpecialistTaskResult[],
    requestEvidence: SpecialistTaskEnvelope["supplied_evidence"],
    now: Date,
  ): CioConsolidatedReport["evidence_summary"] {
    const combined: EvaluatedEvidenceItem[] = [];
    const seen = new Set<string>();
    for (const res of results) {
      for (const item of res.evidence) {
        const key = `${item.title}::${item.source_url ?? ""}`;
        if (!seen.has(key)) {
          seen.add(key);
          combined.push(item);
        }
      }
    }
    if (combined.length === 0 && requestEvidence.length > 0) {
      combined.push(...evaluateEvidenceItems(requestEvidence, now));
    }
    const avg =
      combined.length > 0
        ? Number(
            (combined.reduce((sum, item) => sum + item.credibility_score, 0) / combined.length).toFixed(2),
          )
        : 0;
    return {
      total_items: combined.length,
      verified_primary_or_internal: combined.filter(
        (e) => e.source_type === "primary_official" || e.source_type === "internal_store",
      ).length,
      secondary_or_owner: combined.filter(
        (e) => e.source_type === "reputable_secondary" || e.source_type === "owner_supplied",
      ).length,
      unverified_or_anecdotal: combined.filter(
        (e) => e.source_type === "unverified" || e.source_type === "community_anecdotal",
      ).length,
      stale_items: combined.filter((e) => e.freshness_status === "stale").length,
      missing_data_date_items: combined.filter((e) => !e.data_date).length,
      average_credibility: avg,
    };
  }

  /**
   * 7. Conflict Detector
   */
  detectConflicts(results: SpecialistTaskResult[]): ConflictFinding[] {
    const conflicts: ConflictFinding[] = [];
    const opp = results.find((r) => r.agent_id === "opportunity_research" && r.status === "completed");
    const market = results.find((r) => r.agent_id === "market_research" && r.status === "completed");
    const bi = results.find((r) => r.agent_id === "business_intelligence" && r.status === "completed");
    const comp = results.find((r) => r.agent_id === "competitive_analysis" && r.status === "completed");
    const learn = results.find((r) => r.agent_id === "continuous_learning" && r.status === "completed");

    if (opp && market) {
      const topScore = Number(
        ((opp.structured_output.opportunities as Array<Record<string, unknown>> | undefined)?.[0]
          ?.weighted_score_observed as number) ?? 0,
      );
      if (topScore >= 75 && market.evidence.length === 0) {
        conflicts.push({
          conflict_id: `conf_${crypto.randomBytes(3).toString("hex")}`,
          severity: "high",
          topic: "opportunity_score_vs_market_evidence",
          agents_involved: ["opportunity_research", "market_research"],
          description: `Opportunity Research produced score ${topScore}/100 while Market Research recorded 0 primary market evidence citations.`,
          resolution_note:
            "Downgrade execution confidence to insufficient/moderate until primary market demand citations are supplied.",
        });
      }
    }

    if (bi && opp) {
      const biSnap = bi.structured_output.financial_snapshot as Record<string, unknown> | undefined;
      const rev = Number(biSnap?.observed_revenue_usd ?? 0);
      const expensesUnverified = biSnap?.observed_expenses_usd === null;
      const topScore = Number(
        ((opp.structured_output.opportunities as Array<Record<string, unknown>> | undefined)?.[0]
          ?.weighted_score_observed as number) ?? 0,
      );
      if ((rev === 0 || expensesUnverified) && topScore >= 70) {
        conflicts.push({
          conflict_id: `conf_${crypto.randomBytes(3).toString("hex")}`,
          severity: "medium",
          topic: "forecast_optimism_vs_zero_historical_revenue",
          agents_involved: ["business_intelligence", "opportunity_research"],
          description: expensesUnverified
            ? `Internal BI reports $${rev.toFixed(2)} revenue and unverified expenses while opportunity rubric estimates ${topScore}/100 commercial viability.`
            : `Internal BI reports $${rev.toFixed(2)} observed historical revenue while opportunity rubric estimates ${topScore}/100 commercial viability.`,
          resolution_note:
            "Treat revenue potential as an untested hypothesis validated only via Phase 1-2 free-first experiments.",
        });
      }
    }

    if (market && comp) {
      const staleCount = market.evidence.filter((e) => e.freshness_status === "stale").length;
      if (staleCount > 0) {
        conflicts.push({
          conflict_id: `conf_${crypto.randomBytes(3).toString("hex")}`,
          severity: "medium",
          topic: "stale_market_sources_in_competitive_context",
          agents_involved: ["market_research", "competitive_analysis"],
          description: `${staleCount} market research source(s) exceed 365-day freshness while competitive benchmarks require current pricing.`,
          resolution_note: "Refresh market & pricing URLs with current data_date prior to launch pricing.",
        });
      }
    }

    if (learn) {
      const learningConflicts =
        (learn.structured_output.contradictions_detected as Array<Record<string, unknown>> | undefined) ??
        [];
      for (const lc of learningConflicts) {
        conflicts.push({
          conflict_id: `conf_${crypto.randomBytes(3).toString("hex")}`,
          severity: "medium",
          topic: "knowledge_contradiction",
          agents_involved: ["continuous_learning"],
          description: `Knowledge contradiction for "${String(lc.new_title ?? "")}": ${String(lc.reason ?? "")}`,
          resolution_note: "Require owner or primary source confirmation before overwriting prior semantic rule.",
        });
      }
    }

    return conflicts;
  }

  /**
   * 8-12. Orchestrate Mission End-to-End
   */
  async executeMission(params: {
    missionId: string;
    ownerId: string;
    correlationId: string;
    request: IntelligenceMissionRequest;
    deps: SpecialistDependencies;
    hooks?: CioOrchestratorHooks;
    signal?: AbortSignal;
    resumeState?: {
      completedResults: SpecialistTaskResult[];
      completedWaves: ParallelDispatchWaveMetrics[];
      nextRound: number;
      createdAt?: string;
    };
  }): Promise<CioConsolidatedReport> {
    const startWallMs = Date.now();
    const createdAt = params.resumeState?.createdAt ?? params.deps.clock().toISOString();

    const inputCheck = validateMissionRequestInput(params.request);
    if (!inputCheck.valid) {
      throw new Error(inputCheck.errors.join("; "));
    }

    const intent = this.analyzeIntent(params.request);
    const selectedAgents = this.selectAgents(params.request, intent);
    const resources = this.coordinateResources(params.request, selectedAgents);
    const { round1, round2 } = this.decomposeMission({
      missionId: params.missionId,
      request: params.request,
      selectedAgents,
      intent,
      correlationId: params.correlationId,
    });

    const resumeRound = params.resumeState?.nextRound ?? 1;
    const waves: ParallelDispatchWaveMetrics[] = [...(params.resumeState?.completedWaves ?? [])];
    const allResults: SpecialistTaskResult[] = [...(params.resumeState?.completedResults ?? [])];
    const upstreamMap: Record<string, SpecialistTaskResult> = {};
    for (const prev of allResults) {
      upstreamMap[prev.task_id] = prev;
    }

    if (resumeRound <= 1 && round1.length > 0 && !params.signal?.aborted) {
      const w1 = await this.dispatchParallelWave({
        round: 1,
        tasks: round1,
        deps: params.deps,
        maxConcurrency: resources.maxConcurrency,
        timeoutMs: resources.taskTimeoutMs,
        hooks: params.hooks,
        signal: params.signal,
      });
      waves.push(w1.metrics);
      allResults.push(...w1.results);
      for (const r of w1.results) upstreamMap[r.task_id] = r;

      if (params.hooks?.isPauseRequested?.() && round2.length > 0 && !params.signal?.aborted) {
        const pausedAt = params.deps.clock().toISOString();
        const evidenceSummaryPaused = this.evaluateEvidence(
          allResults,
          params.request.supplied_evidence ?? [],
          params.deps.clock(),
        );
        const conflictsPaused = this.detectConflicts(allResults);
        const pausedSummary = `${TEJAURA_IDENTITY.productName} Intelligence & Strategy paused safely after Wave 1 (${allResults.length} task(s) saved; awaiting owner resume for Wave 2 strategic planning & continuous learning).`;
        return {
          mission_id: params.missionId,
          owner_id: params.ownerId,
          department_id: INTELLIGENCE_DEPARTMENT_ID,
          cio_agent_id: this.agentId,
          cio_agent_code: this.agentCode,
          authority_config: this.authorityConfig,
          identity_verification: {
            product_name: TEJAURA_IDENTITY.productName,
            creator: TEJAURA_IDENTITY.creator,
            identity_version: TEJAURA_IDENTITY.version,
            compliant: true,
            violations: [],
          },
          objective: params.request.objective,
          status: "paused",
          lifecycle_state: "PAUSED",
          resume_checkpoint: {
            completed_round: 1,
            next_round: 2,
            completed_task_ids: allResults.map((r) => r.task_id),
            paused_at: pausedAt,
            request_snapshot: params.request,
          },
          intent_classification: intent,
          selected_agents: selectedAgents,
          waves,
          specialist_results: allResults,
          failed_or_incomplete_tasks: [],
          evidence_summary: evidenceSummaryPaused,
          conflicts: conflictsPaused,
          escalations: resources.escalations,
          executive_summary: pausedSummary,
          verified_findings: Array.from(new Set(allResults.flatMap((r) => r.verified_claims))),
          assumptions: Array.from(new Set(allResults.flatMap((r) => r.assumptions))),
          unknowns_and_gaps: Array.from(new Set(allResults.flatMap((r) => r.unknowns_and_gaps))),
          risks: Array.from(new Set(allResults.flatMap((r) => r.risks))),
          recommended_next_actions: ["Resume mission to complete Wave 2 (INT-002 Strategic Planning & INT-007 Continuous Learning) and final CIO synthesis."],
          overall_confidence: 0,
          confidence_label: "insufficient",
          duration_ms: Math.max(1, Date.now() - startWallMs),
          created_at: createdAt,
          completed_at: pausedAt,
        };
      }
    }

    if (resumeRound <= 2 && round2.length > 0 && !params.signal?.aborted) {
      for (const task of round2) {
        task.depends_on_task_ids = allResults
          .filter((r) => r.round === 1)
          .map((r) => r.task_id);
        task.upstream_results = { ...upstreamMap };
      }
      const w2 = await this.dispatchParallelWave({
        round: 2,
        tasks: round2,
        deps: params.deps,
        maxConcurrency: resources.maxConcurrency,
        timeoutMs: resources.taskTimeoutMs,
        hooks: params.hooks,
        signal: params.signal,
      });
      waves.push(w2.metrics);
      allResults.push(...w2.results);
      for (const r of w2.results) upstreamMap[r.task_id] = r;
    }

    let evidenceSummary = this.evaluateEvidence(
      allResults,
      params.request.supplied_evidence ?? [],
      params.deps.clock(),
    );
    let conflicts = this.detectConflicts(allResults);

    const shouldRunAdaptiveRound =
      !params.signal?.aborted &&
      !params.request.requested_agents?.length &&
      allResults.some((r) => r.status === "completed") &&
      (conflicts.some((c) => c.severity === "high" || c.severity === "medium") ||
        (selectedAgents.includes("market_research") && evidenceSummary.total_items === 0));

    if (shouldRunAdaptiveRound && !params.hooks?.isAgentDisabled?.("strategic_planning")) {
      const weightsResult = validateOpportunityWeights(params.request.opportunity_weights);
      if (weightsResult.ok) {
        const conflictNotes = conflicts.map((c) => `[${c.severity}] ${c.topic}: ${c.description}`);
        const followUpTask: SpecialistTaskEnvelope = {
          task_id: `itask_${params.missionId.slice(-6)}_w3_${crypto.randomBytes(2).toString("hex")}`,
          mission_id: params.missionId,
          agent_id: "strategic_planning",
          agent_code: AGENT_CODE_MAP.strategic_planning,
          round: 3,
          depends_on_task_ids: allResults.map((r) => r.task_id),
          objective: `Adaptive reconciliation round for: ${params.request.objective}`,
          constraints: [
            ...(params.request.constraints ?? []),
            ...conflictNotes.slice(0, 4),
            ...(evidenceSummary.total_items === 0
              ? ["Evidence gap flagged: require primary citations before irreversible investment."]
              : []),
          ],
          free_first: intent.free_first,
          budget_usd: intent.budget_usd,
          project_id: params.request.project_id ?? null,
          correlation_id: params.correlationId,
          opportunity_weights: weightsResult.weights,
          supplied_evidence: params.request.supplied_evidence ?? [],
          opportunity_candidates: params.request.opportunity_candidates ?? [],
          competitors: params.request.competitors ?? [],
          expense_records: params.request.expense_records,
          research_urls: params.request.research_urls,
          competitor_urls: params.request.competitor_urls,
          search_queries: params.request.search_queries,
          require_live_research: params.request.require_live_research,
          require_model: params.request.require_model,
          proposed_action: params.request.proposed_action ?? null,
          period_window_days: params.request.period_window_days ?? 30,
          upstream_results: { ...upstreamMap },
        };
        const w3 = await this.dispatchParallelWave({
          round: 3,
          tasks: [followUpTask],
          deps: params.deps,
          maxConcurrency: 1,
          timeoutMs: resources.taskTimeoutMs,
          hooks: params.hooks,
          signal: params.signal,
        });
        waves.push(w3.metrics);
        allResults.push(...w3.results);
        evidenceSummary = this.evaluateEvidence(
          allResults,
          params.request.supplied_evidence ?? [],
          params.deps.clock(),
        );
        conflicts = this.detectConflicts(allResults);
      }
    }

    const escalations: EscalationItem[] = [...resources.escalations];
    for (const actionCode of intent.out_of_authority_actions_detected) {
      escalations.push({
        escalation_id: `esc_${crypto.randomBytes(4).toString("hex")}`,
        reason_code: `CIO_ESCALATION_${actionCode.toUpperCase()}`,
        title: `CEO & Human Owner approval required: ${actionCode.replaceAll("_", " ")}`,
        target: "human_owner",
        requires_approval: true,
        requested_by_agent_id: "chief_intelligence_officer",
        detail: `CIO authority is department-plus; action "${actionCode}" exceeds intelligence department permissions.`,
      });
    }
    for (const res of allResults) {
      escalations.push(...res.escalations);
    }

    const failedTasks = allResults.filter((r) => r.status !== "completed");
    const completedTasks = allResults.filter((r) => r.status === "completed");

    const verifiedFindings = Array.from(new Set(completedTasks.flatMap((r) => r.verified_claims)));
    const assumptions = Array.from(new Set(completedTasks.flatMap((r) => r.assumptions)));
    const unknowns = Array.from(new Set(allResults.flatMap((r) => r.unknowns_and_gaps)));
    const risks = Array.from(new Set(allResults.flatMap((r) => r.risks)));
    const recommendations = Array.from(new Set(completedTasks.flatMap((r) => r.recommendations)));

    const avgSpecialistConfidence =
      completedTasks.length > 0
        ? completedTasks.reduce((sum, r) => sum + r.confidence, 0) / completedTasks.length
        : 0;
    const failurePenalty = failedTasks.length * 0.12;
    const conflictPenalty =
      conflicts.filter((c) => c.severity === "high").length * 0.12 +
      conflicts.filter((c) => c.severity === "medium").length * 0.05;
    const overallConfidence = Number(
      Math.max(0, Math.min(0.95, avgSpecialistConfidence - failurePenalty - conflictPenalty)).toFixed(2),
    );
    const confidenceLabel: CioConsolidatedReport["confidence_label"] =
      completedTasks.length === 0
        ? "insufficient"
        : overallConfidence >= 0.75
          ? "high"
          : overallConfidence >= 0.5
            ? "moderate"
            : overallConfidence >= 0.3
              ? "low"
              : "insufficient";

    const status: CioConsolidatedReport["status"] =
      completedTasks.length === 0 && failedTasks.some((f) => f.status === "blocked")
        ? "blocked"
        : completedTasks.length === 0
          ? "failed"
          : failedTasks.length > 0 || conflicts.length > 0 || escalations.length > 0
            ? "completed_with_warnings"
            : "completed";

    const lifecycleState: DepartmentExecutionState =
      params.signal?.aborted
        ? "CANCELLED"
        : status === "blocked"
          ? "BLOCKED"
          : status === "failed"
            ? "FAILED"
            : "COMPLETED";

    const executiveSummary = [
      `${TEJAURA_IDENTITY.productName} Intelligence & Strategy (INT-001 Chief Intelligence Officer, reporting to CEO; created by ${TEJAURA_IDENTITY.creator})`,
      `coordinated ${completedTasks.length}/${allResults.length} specialist agent(s) across ${waves.length} parallel wave(s) for "${params.request.objective}".`,
      intent.free_first
        ? "Free-first ($0 upfront spend) constraint preserved; no autonomous launch or payment actions executed."
        : `Evaluated within owner budget ceiling $${intent.budget_usd}.`,
      `Overall confidence: ${overallConfidence} (${confidenceLabel}); ${evidenceSummary.total_items} evidence item(s), ${conflicts.length} conflict(s), ${escalations.length} escalation(s), ${failedTasks.length} failed/blocked task(s).`,
    ].join(" ");

    const identityCheck = verifyTejauraIdentityCompliance(
      `${executiveSummary}\n${recommendations.join("\n")}\n${verifiedFindings.join("\n")}`,
    );

    const completedAt = params.deps.clock().toISOString();
    const durationMs = Math.max(1, Date.now() - startWallMs);

    return {
      mission_id: params.missionId,
      owner_id: params.ownerId,
      department_id: INTELLIGENCE_DEPARTMENT_ID,
      cio_agent_id: this.agentId,
      cio_agent_code: this.agentCode,
      authority_config: this.authorityConfig,
      identity_verification: {
        product_name: TEJAURA_IDENTITY.productName,
        creator: TEJAURA_IDENTITY.creator,
        identity_version: TEJAURA_IDENTITY.version,
        compliant: identityCheck.valid,
        violations: identityCheck.violations,
      },
      objective: params.request.objective,
      status,
      lifecycle_state: lifecycleState,
      intent_classification: intent,
      selected_agents: selectedAgents,
      waves,
      specialist_results: allResults,
      failed_or_incomplete_tasks: failedTasks.map((f) => ({
        task_id: f.task_id,
        agent_id: f.agent_id,
        status: f.status,
        error_code: f.error_code ?? null,
        error_message: f.error_message ?? null,
      })),
      evidence_summary: evidenceSummary,
      conflicts,
      escalations,
      executive_summary: executiveSummary,
      verified_findings: verifiedFindings,
      assumptions,
      unknowns_and_gaps: unknowns,
      risks,
      recommended_next_actions: recommendations,
      overall_confidence: overallConfidence,
      confidence_label: confidenceLabel,
      resume_checkpoint: null,
      duration_ms: durationMs,
      created_at: createdAt,
      completed_at: completedAt,
    };
  }
}
