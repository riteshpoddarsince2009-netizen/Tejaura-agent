import crypto from "node:crypto";

import type { ResearchService } from "../research/research-service.ts";
import type { ToolExecutor, ToolRecord, ToolStore } from "../tools/tool-types.ts";
import { ChiefIntelligenceOfficerOrchestrator } from "./cio-orchestrator.ts";
import { validateSpecialistDeliverable } from "./schemas.ts";
import {
  computeFreshness,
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
  DEFAULT_OPPORTUNITY_WEIGHTS,
  type CompetitorInput,
  type EvidenceRecordInput,
  type ExpenseRecordInput,
  type IntelligenceAgentId,
  type OpportunityCandidateInput,
  type OpportunityScoringWeights,
  type SpecialistTaskEnvelope,
  type SpecialistTaskResult,
} from "./types.ts";

const DEPT_01_AGENT_IDS = [
  "chief_intelligence_officer",
  "strategic_planning",
  "business_intelligence",
  "opportunity_research",
  "market_research",
  "competitive_analysis",
  "continuous_learning",
];

const PLAN_WORKSPACE_ALLOWED_AGENT_IDS = [
  ...DEPT_01_AGENT_IDS,
  "product_manager",
  "product_strategy",
  "product_roadmap",
  "project_manager",
];

export const INTEL_TOOL_EXECUTOR_NAMES: ReadonlySet<string> = new Set([
  "plan_workspace",
  "intel_mission_decompose",
  "intel_evidence_evaluate",
  "intel_bi_metrics_query",
  "intel_opportunity_score",
  "intel_market_research",
  "intel_competitor_compare",
  "intel_knowledge_curate",
  "intel_parallel_dispatch",
  "intel_conflict_detect",
  "intel_strategy_roadmap",
  "research_fetch",
]);

function intelToolRecord(
  name: string,
  description: string,
  permission_scope: string,
  policy_action: string,
  input_schema: Record<string, unknown>,
  nowIso: string,
  risk_level: ToolRecord["risk_level"] = "low",
  allowed_agent_ids: string[] = DEPT_01_AGENT_IDS,
): ToolRecord {
  return {
    tool_id: `tool_${name}`,
    name,
    description,
    risk_level,
    permission_scope,
    policy_action,
    environment: "local",
    input_schema,
    destructive: false,
    requires_approval: false,
    enabled: true,
    allowed_agent_ids: [...allowed_agent_ids],
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export function intelligenceDepartmentTools(nowIso: string): ToolRecord[] {
  return [
    intelToolRecord(
      "plan_workspace",
      "Structures strategic goals, phased roadmaps, milestones, and scenarios inside the owner workspace.",
      "agent:plan",
      "agent:plan",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          free_first: { type: "boolean" },
          budget_usd: { type: "number", minimum: 0 },
          constraints: { type: "array", maxItems: 20, items: { type: "string" } },
          require_model: { type: "boolean" },
        },
      },
      nowIso,
      "low",
      PLAN_WORKSPACE_ALLOWED_AGENT_IDS,
    ),
    intelToolRecord(
      "intel_mission_decompose",
      "Analyzes CEO intent and decomposes complex intelligence objectives into parallel wave tasks.",
      "agent:plan",
      "agent:plan",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          free_first: { type: "boolean" },
          budget_usd: { type: "number", minimum: 0 },
          constraints: { type: "array", maxItems: 20, items: { type: "string" } },
          requested_agents: { type: "array", maxItems: 7, items: { type: "string" } },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_evidence_evaluate",
      "Evaluates source credibility tier, freshness, and source_date vs data_date compliance.",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        required: ["evidence"],
        properties: {
          evidence: {
            type: "array",
            maxItems: 50,
            items: {
              type: "object",
              required: ["title", "excerpt"],
              properties: {
                title: { type: "string", minLength: 1, maxLength: 300 },
                excerpt: { type: "string", minLength: 1, maxLength: 4_000 },
                source_url: { type: ["string", "null"] },
                source_name: { type: "string" },
                source_type: { type: "string" },
                source_date: { type: ["string", "null"] },
                data_date: { type: ["string", "null"] },
              },
            },
          },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_bi_metrics_query",
      "Read-only internal metrics, revenue, verified expenses, and operational inventory query.",
      "analytics:read",
      "agent:analyze",
      {
        type: "object",
        additionalProperties: false,
        properties: {
          objective: { type: "string", maxLength: 1_000 },
          period_window_days: { type: "integer", minimum: 1, maximum: 365 },
          budget_usd: { type: "number", minimum: 0 },
          proposed_action: { type: ["string", "null"], maxLength: 500 },
          expense_records: { type: "array", maxItems: 100, items: { type: "object" } },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_opportunity_score",
      "Evaluates opportunity candidates using configurable rubric weights (20/20/15/10/10/10/10/5).",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          free_first: { type: "boolean" },
          budget_usd: { type: "number", minimum: 0 },
          opportunity_weights: { type: "object" },
          opportunity_candidates: { type: "array", maxItems: 25, items: { type: "object" } },
          supplied_evidence: { type: "array", maxItems: 50, items: { type: "object" } },
          require_model: { type: "boolean" },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_market_research",
      "Synthesizes market demand, customer segments, pricing, and freshness checks from real/supplied evidence.",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          free_first: { type: "boolean" },
          supplied_evidence: { type: "array", maxItems: 50, items: { type: "object" } },
          research_urls: { type: "array", maxItems: 20, items: { type: "string" } },
          search_queries: { type: "array", maxItems: 10, items: { type: "string" } },
          require_live_research: { type: "boolean" },
          require_model: { type: "boolean" },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_competitor_compare",
      "Compares public or owner-authorised competitors without fabrication.",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          competitors: { type: "array", maxItems: 25, items: { type: "object" } },
          competitor_urls: { type: "array", maxItems: 20, items: { type: "string" } },
          require_live_research: { type: "boolean" },
          require_model: { type: "boolean" },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_knowledge_curate",
      "Extracts and deduplicates Working/Episodic/Semantic/Procedural knowledge with contradiction & staleness checks.",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          free_first: { type: "boolean" },
          supplied_evidence: { type: "array", maxItems: 50, items: { type: "object" } },
          proposed_action: { type: ["string", "null"], maxLength: 500 },
          require_model: { type: "boolean" },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_parallel_dispatch",
      "Coordinates parallel specialist dispatch waves under department-plus governance.",
      "delegation:create",
      "agent:delegate",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          free_first: { type: "boolean" },
          budget_usd: { type: "number", minimum: 0 },
          requested_agents: { type: "array", maxItems: 7, items: { type: "string" } },
          execute_wave: { type: "boolean" },
          max_concurrency: { type: "integer", minimum: 1, maximum: 6 },
          supplied_evidence: { type: "array", maxItems: 50, items: { type: "object" } },
          competitors: { type: "array", maxItems: 25, items: { type: "object" } },
        },
      },
      nowIso,
      "medium",
    ),
    intelToolRecord(
      "intel_conflict_detect",
      "Detects contradictions, numeric score gaps, and stale claims across specialist outputs and evidence claims.",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        properties: {
          claims: { type: "array", maxItems: 50, items: { type: "object" } },
          specialist_results: { type: "array", maxItems: 12, items: { type: "object" } },
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_strategy_roadmap",
      "Generates resource-aware phased roadmaps, dependency maps, and risk registers.",
      "agent:plan",
      "agent:plan",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
          free_first: { type: "boolean" },
          budget_usd: { type: "number", minimum: 0 },
          constraints: { type: "array", maxItems: 20, items: { type: "string" } },
          require_model: { type: "boolean" },
        },
      },
      nowIso,
    ),
  ];
}

export function seedIntelligenceDepartmentTools(store: ToolStore, nowIso: string): void {
  for (const entry of intelligenceDepartmentTools(nowIso)) {
    const existing = store.getTool(entry.name);
    if (!existing) {
      store.seed(entry);
    } else {
      // Refresh schemas cleanly on startup without overriding disabled toggle
      store.upsert({ ...entry, enabled: existing.enabled });
    }
  }
}

function throwIfFailedOrBlocked(res: SpecialistTaskResult): SpecialistTaskResult {
  const validation = validateSpecialistDeliverable(res);
  if (res.status === "blocked" || res.status === "failed") {
    const err = new Error(res.error_message || res.summary) as Error & { code: string };
    err.code = res.error_code || (res.status === "blocked" ? "SPECIALIST_BLOCKED" : "SPECIALIST_FAILED");
    throw err;
  }
  if (!validation.valid) {
    const err = new Error(`Deliverable validation failed: ${validation.errors.join("; ")}`) as Error & {
      code: string;
    };
    err.code = "DELIVERABLE_SCHEMA_INVALID";
    throw err;
  }
  return res;
}

export function createIntelligenceDepartmentToolExecutors(
  depsFactory: (ownerId: string) => SpecialistDependencies,
  researchService?: ResearchService | null,
): Record<string, ToolExecutor> {
  const cio = new ChiefIntelligenceOfficerOrchestrator();

  const baseEnvelope = (
    ownerId: string,
    args: Record<string, unknown>,
    agentId: Exclude<IntelligenceAgentId, "chief_intelligence_officer">,
    agentCode: SpecialistTaskEnvelope["agent_code"],
  ): SpecialistTaskEnvelope => {
    const weightsRes = validateOpportunityWeights(
      typeof args.opportunity_weights === "object" && args.opportunity_weights !== null
        ? (args.opportunity_weights as Partial<OpportunityScoringWeights>)
        : undefined,
    );
    if (!weightsRes.ok) {
      const err = new Error(weightsRes.error) as Error & { code: string };
      err.code = "INTELLIGENCE_WEIGHTS_INVALID";
      throw err;
    }
    return {
      task_id: `tooltask_${crypto.randomBytes(5).toString("hex")}`,
      mission_id: `tool_${ownerId}_${Date.now()}`,
      agent_id: agentId,
      agent_code: agentCode,
      round: agentId === "strategic_planning" || agentId === "continuous_learning" ? 2 : 1,
      depends_on_task_ids: [],
      objective: String(args.objective ?? "Intelligence tool invocation"),
      constraints: Array.isArray(args.constraints) ? args.constraints.map(String) : [],
      free_first: args.free_first !== false,
      budget_usd: Number(args.budget_usd ?? 0),
      project_id: typeof args.project_id === "string" ? args.project_id : null,
      correlation_id: `corr_tool_${ownerId}`,
      opportunity_weights: weightsRes.weights ?? { ...DEFAULT_OPPORTUNITY_WEIGHTS },
      supplied_evidence: Array.isArray(args.supplied_evidence)
        ? (args.supplied_evidence as EvidenceRecordInput[])
        : [],
      opportunity_candidates: Array.isArray(args.opportunity_candidates)
        ? (args.opportunity_candidates as OpportunityCandidateInput[])
        : [],
      competitors: Array.isArray(args.competitors)
        ? (args.competitors as CompetitorInput[])
        : [],
      expense_records: Array.isArray(args.expense_records)
        ? (args.expense_records as ExpenseRecordInput[])
        : undefined,
      research_urls: Array.isArray(args.research_urls) ? args.research_urls.map(String) : undefined,
      competitor_urls: Array.isArray(args.competitor_urls)
        ? args.competitor_urls.map(String)
        : undefined,
      search_queries: Array.isArray(args.search_queries)
        ? args.search_queries.map(String)
        : undefined,
      require_live_research: args.require_live_research === true,
      require_model: args.require_model === true,
      proposed_action: typeof args.proposed_action === "string" ? args.proposed_action : null,
      period_window_days: Number(args.period_window_days ?? 30),
      upstream_results: {},
    };
  };

  return {
    plan_workspace: {
      async execute(args, context) {
        const res = await runStrategicPlanningAgent(
          baseEnvelope(context.request.owner_id, args, "strategic_planning", "INT-002"),
          { ...depsFactory(context.request.owner_id), actor: context.request.actor },
        );
        return { result: throwIfFailedOrBlocked(res) };
      },
    },
    intel_strategy_roadmap: {
      async execute(args, context) {
        const res = await runStrategicPlanningAgent(
          baseEnvelope(context.request.owner_id, args, "strategic_planning", "INT-002"),
          { ...depsFactory(context.request.owner_id), actor: context.request.actor },
        );
        return { result: throwIfFailedOrBlocked(res) };
      },
    },
    intel_mission_decompose: {
      async execute(args) {
        const req = {
          objective: String(args.objective ?? "").trim(),
          free_first: args.free_first !== false,
          budget_usd: Number(args.budget_usd ?? 0),
          constraints: Array.isArray(args.constraints) ? args.constraints.map(String) : [],
          requested_agents: Array.isArray(args.requested_agents)
            ? (args.requested_agents as IntelligenceAgentId[])
            : undefined,
        };
        const intent = cio.analyzeIntent(req);
        const selected = cio.selectAgents(req, intent);
        const { round1, round2 } = cio.decomposeMission({
          missionId: `decomp_${crypto.randomBytes(4).toString("hex")}`,
          request: req,
          selectedAgents: selected,
          intent,
          correlationId: "corr_decompose",
        });
        return {
          objective: req.objective,
          free_first: intent.free_first,
          intent_classification: intent,
          selected_agents: selected,
          wave_plan: [
            round1.map((t) => ({ task_id: t.task_id, agent_id: t.agent_id, agent_code: t.agent_code })),
            round2.map((t) => ({
              task_id: t.task_id,
              agent_id: t.agent_id,
              agent_code: t.agent_code,
              depends_on: t.depends_on_task_ids,
            })),
          ].filter((w) => w.length > 0),
          coordination_mode: "parallel-only",
        };
      },
    },
    intel_parallel_dispatch: {
      async execute(args, context) {
        const req = {
          objective: String(args.objective ?? "").trim(),
          free_first: args.free_first !== false,
          budget_usd: Number(args.budget_usd ?? 0),
          requested_agents: Array.isArray(args.requested_agents)
            ? (args.requested_agents as IntelligenceAgentId[])
            : undefined,
          max_concurrency:
            typeof args.max_concurrency === "number" ? args.max_concurrency : undefined,
          supplied_evidence: Array.isArray(args.supplied_evidence)
            ? (args.supplied_evidence as EvidenceRecordInput[])
            : undefined,
          competitors: Array.isArray(args.competitors)
            ? (args.competitors as CompetitorInput[])
            : undefined,
        };
        const intent = cio.analyzeIntent(req);
        const selected = cio.selectAgents(req, intent);
        const resources = cio.coordinateResources(req, selected);
        const { round1, round2 } = cio.decomposeMission({
          missionId: `pdisp_${crypto.randomBytes(4).toString("hex")}`,
          request: req,
          selectedAgents: selected,
          intent,
          correlationId: context.request.correlation_id,
        });

        if (args.execute_wave === true) {
          const deps = { ...depsFactory(context.request.owner_id), actor: context.request.actor };
          const w1 = await cio.dispatchParallelWave({
            round: 1,
            tasks: round1,
            deps,
            maxConcurrency: resources.maxConcurrency,
            timeoutMs: resources.taskTimeoutMs,
          });
          return {
            objective: req.objective,
            authority: "department-plus",
            coordination: "parallel-only",
            final_reporting: "ceo",
            dispatched: true,
            wave_metrics: w1.metrics,
            results: w1.results,
            queued_round2_agents: round2.map((t) => t.agent_id),
          };
        }

        return {
          objective: req.objective,
          authority: "department-plus",
          coordination: "parallel-only",
          final_reporting: "ceo",
          dispatched: false,
          max_concurrency: resources.maxConcurrency,
          wave_plan: [round1.map((t) => t.agent_id), round2.map((t) => t.agent_id)].filter(
            (w) => w.length > 0,
          ),
          escalations: resources.escalations,
        };
      },
    },
    intel_conflict_detect: {
      async execute(args, context) {
        const deps = depsFactory(context.request.owner_id);
        const now = deps.clock();
        const specialistResults = Array.isArray(args.specialist_results)
          ? (args.specialist_results as SpecialistTaskResult[])
          : [];
        const conflicts = cio.detectConflicts(specialistResults);

        const claims = Array.isArray(args.claims)
          ? (args.claims as Array<Record<string, unknown>>)
          : [];
        const claimConflicts: Array<{
          severity: "low" | "medium" | "high";
          topic: string;
          description: string;
        }> = [];

        const topics = new Map<string, Array<Record<string, unknown>>>();
        for (const c of claims) {
          const topicKey = String(c.topic ?? c.title ?? "general").trim().toLowerCase();
          const list = topics.get(topicKey) ?? [];
          list.push(c);
          topics.set(topicKey, list);

          if (typeof c.data_date === "string" && computeFreshness(c.data_date, now) === "stale") {
            claimConflicts.push({
              severity: "medium",
              topic: `stale_claim:${topicKey}`,
              description: `Claim under "${topicKey}" relies on stale data_date (${c.data_date} > 365 days old).`,
            });
          }
        }

        for (const [topicKey, group] of topics.entries()) {
          if (group.length < 2) continue;
          const values = group
            .map((g) => (typeof g.value === "number" ? g.value : null))
            .filter((v): v is number => v !== null);
          if (values.length >= 2) {
            const min = Math.min(...values);
            const max = Math.max(...values);
            if (max > 0 && (max - min) / max > 0.3) {
              claimConflicts.push({
                severity: "high",
                topic: `numeric_divergence:${topicKey}`,
                description: `Claims for "${topicKey}" diverge >30% (min=${min}, max=${max}).`,
              });
            }
          }
          const texts = group.map((g) => String(g.statement ?? g.claim ?? "").toLowerCase());
          const hasPos = texts.some((t) => /\b(viable|growing|high demand|free|zero)\b/.test(t));
          const hasNeg = texts.some((t) => /\b(unviable|declining|no demand|paid only|expensive)\b/.test(t));
          if (hasPos && hasNeg) {
            claimConflicts.push({
              severity: "high",
              topic: `polarity_contradiction:${topicKey}`,
              description: `Conflicting assertions detected on "${topicKey}" across supplied claims.`,
            });
          }
        }

        return {
          checked_specialist_results: specialistResults.length,
          checked_claims: claims.length,
          conflicts: [...conflicts, ...claimConflicts],
          conflict_count: conflicts.length + claimConflicts.length,
          evaluated_at: now.toISOString(),
        };
      },
    },
    intel_evidence_evaluate: {
      async execute(args, context) {
        const deps = depsFactory(context.request.owner_id);
        const items = Array.isArray(args.evidence)
          ? (args.evidence as Parameters<typeof evaluateEvidenceItems>[0])
          : [];
        return { evaluated: evaluateEvidenceItems(items, deps.clock()) };
      },
    },
    intel_bi_metrics_query: {
      async execute(args, context) {
        const res = await runBusinessIntelligenceAgent(
          baseEnvelope(context.request.owner_id, args, "business_intelligence", "INT-003"),
          { ...depsFactory(context.request.owner_id), actor: context.request.actor },
        );
        return { result: throwIfFailedOrBlocked(res) };
      },
    },
    intel_opportunity_score: {
      async execute(args, context) {
        const res = await runOpportunityResearchAgent(
          baseEnvelope(context.request.owner_id, args, "opportunity_research", "INT-004"),
          { ...depsFactory(context.request.owner_id), actor: context.request.actor },
        );
        return { result: throwIfFailedOrBlocked(res) };
      },
    },
    intel_market_research: {
      async execute(args, context) {
        const res = await runMarketResearchAgent(
          baseEnvelope(context.request.owner_id, args, "market_research", "INT-005"),
          { ...depsFactory(context.request.owner_id), actor: context.request.actor },
        );
        return { result: throwIfFailedOrBlocked(res) };
      },
    },
    intel_competitor_compare: {
      async execute(args, context) {
        const res = await runCompetitiveAnalysisAgent(
          baseEnvelope(context.request.owner_id, args, "competitive_analysis", "INT-006"),
          { ...depsFactory(context.request.owner_id), actor: context.request.actor },
        );
        return { result: throwIfFailedOrBlocked(res) };
      },
    },
    intel_knowledge_curate: {
      async execute(args, context) {
        const res = await runContinuousLearningAgent(
          baseEnvelope(context.request.owner_id, args, "continuous_learning", "INT-007"),
          { ...depsFactory(context.request.owner_id), actor: context.request.actor },
        );
        return { result: throwIfFailedOrBlocked(res) };
      },
    },
    research_fetch: {
      async execute(args, context) {
        if (!researchService) {
          const err = new Error(
            "Research service is unavailable; remote source fetch is fail-closed.",
          ) as Error & { code: string };
          err.code = "RESEARCH_SERVICE_UNAVAILABLE";
          throw err;
        }
        const out = await researchService.research(
          {
            actor: context.request.actor,
            owner_id: context.request.owner_id,
            correlation_id: context.request.correlation_id,
          },
          {
            url: String(args.url ?? ""),
            claim: typeof args.claim === "string" ? args.claim : undefined,
            project_id: typeof args.project_id === "string" ? args.project_id : undefined,
          },
        );
        if (!out.ok) {
          const err = new Error(out.error) as Error & { code: string };
          err.code = out.code;
          throw err;
        }
        return out.data as unknown as Record<string, unknown>;
      },
    },
  };
}
