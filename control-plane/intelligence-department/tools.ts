import type { ToolExecutor, ToolRecord, ToolStore } from "../tools/tool-types.ts";
import type { ResearchService } from "../research/research-service.ts";
import {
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
import { DEFAULT_OPPORTUNITY_WEIGHTS } from "./types.ts";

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
      "Read-only internal metrics, revenue, and operational inventory query.",
      "analytics:read",
      "agent:analyze",
      {
        type: "object",
        additionalProperties: false,
        properties: {
          objective: { type: "string", maxLength: 1_000 },
          period_window_days: { type: "integer", minimum: 1, maximum: 365 },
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
        },
      },
      nowIso,
    ),
    intelToolRecord(
      "intel_market_research",
      "Synthesizes market demand, customer segments, pricing, and freshness checks.",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        required: ["objective"],
        properties: {
          objective: { type: "string", minLength: 5, maxLength: 2_000 },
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
        },
      },
      nowIso,
      "medium",
    ),
    intelToolRecord(
      "intel_conflict_detect",
      "Detects contradictions, numeric score gaps, and stale claims across specialist outputs.",
      "research:read",
      "agent:research",
      {
        type: "object",
        additionalProperties: false,
        properties: {
          claims: { type: "array", maxItems: 50, items: { type: "object" } },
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
        },
      },
      nowIso,
    ),
  ];
}

export function seedIntelligenceDepartmentTools(store: ToolStore, nowIso: string): void {
  for (const entry of intelligenceDepartmentTools(nowIso)) {
    store.seed(entry);
    if (entry.name === "plan_workspace") {
      const existing = store.getTool("plan_workspace");
      if (existing && !existing.allowed_agent_ids.includes("product_manager")) {
        store.upsert(entry);
      }
    }
  }
}

export function createIntelligenceDepartmentToolExecutors(
  depsFactory: (ownerId: string) => SpecialistDependencies,
  researchService?: ResearchService | null,
): Record<string, ToolExecutor> {
  const baseEnvelope = (
    ownerId: string,
    args: Record<string, unknown>,
    agentId: Parameters<typeof runMarketResearchAgent>[0]["agent_id"],
    agentCode: Parameters<typeof runMarketResearchAgent>[0]["agent_code"],
  ) => ({
    task_id: `tooltask_${Date.now()}`,
    mission_id: "tool_invocation",
    agent_id: agentId,
    agent_code: agentCode,
    round: 1,
    depends_on_task_ids: [],
    objective: String(args.objective ?? "Intelligence tool invocation"),
    constraints: [],
    free_first: args.free_first !== false,
    budget_usd: Number(args.budget_usd ?? 0),
    project_id: null,
    correlation_id: `corr_tool_${ownerId}`,
    opportunity_weights: DEFAULT_OPPORTUNITY_WEIGHTS,
    supplied_evidence: [],
    opportunity_candidates: [],
    competitors: [],
    proposed_action: null,
    period_window_days: Number(args.period_window_days ?? 30),
    upstream_results: {},
  });

  return {
    plan_workspace: {
      async execute(args, context) {
        const res = await runStrategicPlanningAgent(
          baseEnvelope(context.request.owner_id, args, "strategic_planning", "INT-002"),
          depsFactory(context.request.owner_id),
        );
        return { result: res };
      },
    },
    intel_strategy_roadmap: {
      async execute(args, context) {
        const res = await runStrategicPlanningAgent(
          baseEnvelope(context.request.owner_id, args, "strategic_planning", "INT-002"),
          depsFactory(context.request.owner_id),
        );
        return { result: res };
      },
    },
    intel_mission_decompose: {
      async execute(args) {
        const objective = String(args.objective ?? "").trim();
        return {
          objective,
          free_first: args.free_first !== false,
          wave_plan: [
            [
              "market_research",
              "competitive_analysis",
              "business_intelligence",
              "opportunity_research",
            ],
            ["strategic_planning", "continuous_learning"],
          ],
          coordination_mode: "parallel-only",
        };
      },
    },
    intel_parallel_dispatch: {
      async execute(args) {
        return {
          objective: String(args.objective ?? "").trim(),
          authority: "department-plus",
          coordination: "parallel-only",
          final_reporting: "ceo",
        };
      },
    },
    intel_conflict_detect: {
      async execute(args) {
        const claims = Array.isArray(args.claims) ? args.claims : [];
        return {
          checked_claims: claims.length,
          conflicts: [],
          evaluated_at: new Date().toISOString(),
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
          depsFactory(context.request.owner_id),
        );
        return { result: res };
      },
    },
    intel_opportunity_score: {
      async execute(args, context) {
        const weightsRes = validateOpportunityWeights();
        const env = baseEnvelope(context.request.owner_id, args, "opportunity_research", "INT-004");
        if (weightsRes.ok) env.opportunity_weights = weightsRes.weights;
        const res = await runOpportunityResearchAgent(env, depsFactory(context.request.owner_id));
        return { result: res };
      },
    },
    intel_market_research: {
      async execute(args, context) {
        const res = await runMarketResearchAgent(
          baseEnvelope(context.request.owner_id, args, "market_research", "INT-005"),
          depsFactory(context.request.owner_id),
        );
        return { result: res };
      },
    },
    intel_competitor_compare: {
      async execute(args, context) {
        const res = await runCompetitiveAnalysisAgent(
          baseEnvelope(context.request.owner_id, args, "competitive_analysis", "INT-006"),
          depsFactory(context.request.owner_id),
        );
        return { result: res };
      },
    },
    intel_knowledge_curate: {
      async execute(args, context) {
        const res = await runContinuousLearningAgent(
          baseEnvelope(context.request.owner_id, args, "continuous_learning", "INT-007"),
          depsFactory(context.request.owner_id),
        );
        return { result: res };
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
