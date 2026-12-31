import crypto from "node:crypto";

import type { ModelWorkerClient } from "../../agents/model-worker/model-worker-types.ts";
import { verifyTejauraIdentityCompliance } from "../../core/identity/index.ts";
import type { BusinessService } from "../business/business-service.ts";
import type { ContextService } from "../context/context-service.ts";
import type { MetricService } from "../operations/metric-service.ts";
import type { ResearchService } from "../research/research-service.ts";
import type { RevenueService } from "../revenue/revenue-service.ts";
import {
  DEFAULT_OPPORTUNITY_WEIGHTS,
  type CompetitorInput,
  type DataFreshnessStatus,
  type EscalationItem,
  type EvaluatedEvidenceItem,
  type EvidenceRecordInput,
  type IntelligenceAgentCode,
  type IntelligenceAgentId,
  type KnowledgeCategory,
  type KnowledgeEntryRecord,
  type OpportunityCandidateInput,
  type OpportunityScoringWeights,
  type SourceCredibilityTier,
  type SpecialistTaskEnvelope,
  type SpecialistTaskResult,
} from "./types.ts";

export interface SpecialistDependencies {
  ownerId: string;
  clock: () => Date;
  researchService?: ResearchService | null;
  contextService?: ContextService | null;
  businessService?: BusinessService | null;
  revenueService?: RevenueService | null;
  metricService?: MetricService | null;
  modelWorker?: ModelWorkerClient | null;
  listStoredKnowledge?: (ownerId: string) => KnowledgeEntryRecord[];
  listPastMissions?: (
    ownerId: string,
  ) => Array<{ mission_id: string; objective: string; status: string; recommendations: string[] }>;
}

const CREDIBILITY_BY_TIER: Record<SourceCredibilityTier, number> = {
  primary_official: 0.92,
  internal_store: 0.9,
  owner_supplied: 0.78,
  reputable_secondary: 0.72,
  community_anecdotal: 0.45,
  unverified: 0.25,
};

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Task aborted before delay completed."));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Task timed out or was aborted."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function computeFreshness(
  dataDate: string | null | undefined,
  now: Date,
): DataFreshnessStatus {
  if (!dataDate) return "undated";
  const parsed = Date.parse(dataDate);
  if (!Number.isFinite(parsed)) return "undated";
  const ageDays = (now.getTime() - parsed) / (24 * 60 * 60 * 1000);
  if (ageDays <= 180) return "current";
  if (ageDays <= 365) return "aging";
  return "stale";
}

export function evaluateEvidenceItems(
  inputs: EvidenceRecordInput[],
  now: Date,
): EvaluatedEvidenceItem[] {
  return inputs.map((item, idx) => {
    const sourceType: SourceCredibilityTier = item.source_type ?? "owner_supplied";
    const sourceDate = item.source_date ?? null;
    const dataDate = item.data_date ?? null;
    const freshness = computeFreshness(dataDate, now);
    const notes: string[] = [];
    if (!sourceDate) notes.push("Missing source_date (publication/fetch timestamp).");
    if (!dataDate) notes.push("Missing data_date (underlying metric period unknown).");
    if (freshness === "stale") {
      notes.push(`Stale data warning: underlying data_date (${dataDate}) is over 365 days old.`);
    }
    if (sourceType === "unverified") {
      notes.push("Unverified source tier: cannot treat claim as confirmed fact.");
    }
    let credibility = CREDIBILITY_BY_TIER[sourceType];
    if (freshness === "stale") credibility = Math.max(0.15, Number((credibility - 0.25).toFixed(2)));
    if (freshness === "undated") credibility = Math.max(0.2, Number((credibility - 0.15).toFixed(2)));
    return {
      evidence_id: item.evidence_id ?? `ev_${idx + 1}_${crypto.randomBytes(3).toString("hex")}`,
      title: item.title,
      source_url: item.source_url ?? null,
      source_name: item.source_name ?? "Owner / Research Supply",
      source_type: sourceType,
      source_date: sourceDate,
      data_date: dataDate,
      credibility_score: Number(credibility.toFixed(2)),
      freshness_status: freshness,
      excerpt: item.excerpt,
      tags: item.tags ?? [],
      notes,
    };
  });
}

export function validateOpportunityWeights(
  override?: Partial<OpportunityScoringWeights>,
): { ok: true; weights: OpportunityScoringWeights } | { ok: false; error: string } {
  const weights: OpportunityScoringWeights = {
    market_demand: override?.market_demand ?? DEFAULT_OPPORTUNITY_WEIGHTS.market_demand,
    revenue_potential: override?.revenue_potential ?? DEFAULT_OPPORTUNITY_WEIGHTS.revenue_potential,
    feasibility: override?.feasibility ?? DEFAULT_OPPORTUNITY_WEIGHTS.feasibility,
    competition: override?.competition ?? DEFAULT_OPPORTUNITY_WEIGHTS.competition,
    investment_requirements:
      override?.investment_requirements ?? DEFAULT_OPPORTUNITY_WEIGHTS.investment_requirements,
    scalability: override?.scalability ?? DEFAULT_OPPORTUNITY_WEIGHTS.scalability,
    customer_problem_severity:
      override?.customer_problem_severity ?? DEFAULT_OPPORTUNITY_WEIGHTS.customer_problem_severity,
    strategic_fit: override?.strategic_fit ?? DEFAULT_OPPORTUNITY_WEIGHTS.strategic_fit,
  };
  for (const [key, val] of Object.entries(weights)) {
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 1) {
      return {
        ok: false,
        error: `Opportunity weight "${key}" must be a finite number between 0 and 1.`,
      };
    }
  }
  const sum = Object.values(weights).reduce((acc, v) => acc + v, 0);
  if (Math.abs(sum - 1) > 0.002) {
    return {
      ok: false,
      error: `Opportunity scoring weights must sum to 1.00 (got ${sum.toFixed(4)}).`,
    };
  }
  return { ok: true, weights };
}

async function maybeLocalModelSummary(
  worker: ModelWorkerClient | null | undefined,
  agentName: string,
  objective: string,
  contextNote: string,
): Promise<{ assisted: boolean; modelId: string | null; note: string | null }> {
  if (!worker) return { assisted: false, modelId: null, note: null };
  try {
    const health = await worker.health();
    if (!health.healthy) return { assisted: false, modelId: null, note: null };
    const modelName = health.models[0] ?? "local-default";
    const response = await worker.infer({
      request_id: `req_${crypto.randomUUID()}`,
      model_name: modelName,
      messages: [
        {
          role: "system",
          content: `You are ${agentName} inside TEJAURA (created by Ritesh Poddar). Be concise, factual, and cite only supplied facts.`,
        },
        {
          role: "user",
          content: `Objective: ${objective}\nFindings context: ${contextNote}`,
        },
      ],
      temperature: 0.1,
      max_tokens: 280,
    });
    if (response.ok && response.output_text) {
      const check = verifyTejauraIdentityCompliance(response.output_text);
      if (check.valid) {
        return {
          assisted: true,
          modelId: response.model_name ?? modelName ?? worker.worker_id,
          note: response.output_text.trim(),
        };
      }
    }
  } catch {
    // Local model worker optional; deterministic analytical path remains authoritative
  }
  return { assisted: false, modelId: null, note: null };
}

function buildResultEnvelope(
  envelope: SpecialistTaskEnvelope,
  agentName: string,
  startedAt: Date,
  completedAt: Date,
  payload: Omit<
    SpecialistTaskResult,
    | "task_id"
    | "agent_id"
    | "agent_code"
    | "agent_name"
    | "round"
    | "started_at"
    | "completed_at"
    | "duration_ms"
  >,
): SpecialistTaskResult {
  return {
    task_id: envelope.task_id,
    agent_id: envelope.agent_id,
    agent_code: envelope.agent_code,
    agent_name: agentName,
    round: envelope.round,
    started_at: startedAt.toISOString(),
    completed_at: completedAt.toISOString(),
    duration_ms: Math.max(1, completedAt.getTime() - startedAt.getTime()),
    ...payload,
  };
}

function createEscalation(
  agentId: IntelligenceAgentId,
  reasonCode: string,
  title: string,
  detail: string,
  target: "ceo" | "human_owner" = "human_owner",
): EscalationItem {
  return {
    escalation_id: `esc_${crypto.randomBytes(4).toString("hex")}`,
    reason_code: reasonCode,
    title,
    target,
    requires_approval: true,
    requested_by_agent_id: agentId,
    detail,
  };
}

/**
 * INT-005 — Market Research Agent
 */
export async function runMarketResearchAgent(
  envelope: SpecialistTaskEnvelope,
  deps: SpecialistDependencies,
  signal?: AbortSignal,
): Promise<SpecialistTaskResult> {
  const startedAt = deps.clock();
  await delayWithAbort(envelope.simulated_delay_ms ?? 0, signal);
  if (envelope.injected_failure) {
    throw new Error(envelope.injected_failure);
  }

  const now = deps.clock();
  const researchInputs: EvidenceRecordInput[] = [...envelope.supplied_evidence];

  if (deps.researchService) {
    const sourcesById = new Map(
      deps.researchService.listSources(deps.ownerId, 100).map((s) => [s.source_id, s] as const),
    );
    const storedEvidence = deps.researchService.listEvidence(deps.ownerId, {
      projectId: envelope.project_id ?? undefined,
      limit: 25,
    });
    for (const item of storedEvidence) {
      const src = sourcesById.get(item.source_id);
      const sourceUrl = src?.url ?? null;
      const fetchedAt = src?.fetched_at ?? item.created_at;
      researchInputs.push({
        evidence_id: item.evidence_id,
        title: (item.claim || src?.title || "Stored Research Evidence").slice(0, 96),
        source_url: sourceUrl,
        source_name: src?.domain ?? "ResearchEvidenceStore",
        source_type: item.confidence >= 0.8 ? "reputable_secondary" : "owner_supplied",
        source_date: fetchedAt,
        data_date: fetchedAt.slice(0, 10),
        excerpt: item.excerpt,
        tags: ["stored_research"],
      });
    }
  }

  const evaluated = evaluateEvidenceItems(researchInputs, now);
  const staleItems = evaluated.filter((item) => item.freshness_status === "stale");
  const undatedItems = evaluated.filter((item) => item.freshness_status === "undated");
  const missingSourceDate = evaluated.filter((item) => !item.source_date);
  const isFreeFirst = envelope.free_first;

  const segments = [
    {
      segment: "Solo founders & technical operators (Global Digital)",
      pain_point: "Fragmented AI tools with opaque subscription costs and zero local ownership",
      evidence_support: evaluated.length > 0 ? "partial_cited" : "hypothesis_requires_validation",
    },
    {
      segment: "Micro-agencies & digital product builders",
      pain_point: "Need reproducible workflow automation and competitor/market intelligence without high SaaS lock-in",
      evidence_support: evaluated.length > 0 ? "partial_cited" : "hypothesis_requires_validation",
    },
  ];

  const pricingComparison = [
    {
      tier_model: isFreeFirst ? "Open-core / BYO local or free tier ($0)" : "Freemium ($0 base)",
      distribution: "GitHub / OSS community / self-hosted + hosted option",
      margin_profile: "Near-zero marginal COGS in BYO/local mode",
    },
    {
      tier_model: "Low-friction SaaS Pro ($19-$49/mo)",
      distribution: "Product-led organic SEO + templates",
      requires_evidence_check: "Validate willingness-to-pay via 10 discovery interviews before billing integration",
    },
  ];

  const verifiedClaims: string[] = [];
  const assumptions: string[] = [];
  const unknowns: string[] = [];
  const risks: string[] = [];

  if (evaluated.length > 0) {
    verifiedClaims.push(
      `Evaluated ${evaluated.length} market evidence item(s) with explicit source_date vs data_date separation (avg credibility ${(
        evaluated.reduce((sum, item) => sum + item.credibility_score, 0) / evaluated.length
      ).toFixed(2)}).`,
    );
  } else {
    unknowns.push(
      "No primary or secondary market statistics were supplied or fetched in ResearchService; TAM/SAM/SOM figures remain unverified and are not fabricated.",
    );
  }
  if (staleItems.length > 0) {
    risks.push(`${staleItems.length} market source(s) have stale data_date (>365 days old).`);
  }
  if (undatedItems.length > 0 || missingSourceDate.length > 0) {
    unknowns.push(
      `Source vs. data date gaps detected: ${missingSourceDate.length} item(s) missing source_date, ${undatedItems.length} item(s) missing data_date.`,
    );
  }
  if (isFreeFirst) {
    assumptions.push(
      "Free-first constraint prioritizes zero-cost organic distribution (GitHub, technical blogs, free interactive templates) over paid acquisition.",
    );
  }
  unknowns.push("Geographic willingness-to-pay elasticity across US/EU/IN/SEA segments requires live landing-page or waitlist testing.");

  const modelAssist = await maybeLocalModelSummary(
    deps.modelWorker,
    "Market Research Agent",
    envelope.objective,
    `Evidence count=${evaluated.length}; stale=${staleItems.length}; segments=${segments.map((s) => s.segment).join(", ")}`,
  );

  const avgCredibility =
    evaluated.length > 0
      ? evaluated.reduce((s, item) => s + item.credibility_score, 0) / evaluated.length
      : 0.35;
  const confidence = Number(
    Math.max(
      0.2,
      Math.min(0.9, avgCredibility - staleItems.length * 0.08 - (evaluated.length === 0 ? 0.15 : 0)),
    ).toFixed(2),
  );

  const completedAt = deps.clock();
  return buildResultEnvelope(envelope, "Market Research Agent", startedAt, completedAt, {
    status: "completed",
    summary:
      evaluated.length > 0
        ? `Market research synthesized ${evaluated.length} source(s) across customer segments, geographic pricing patterns, and source/data date checks (confidence ${confidence}).`
        : "Market research baseline completed with explicit insufficient-market-data flags; customer segments and free-first validation steps structured without fabricating TAM numbers.",
    verified_claims: verifiedClaims,
    assumptions,
    unknowns_and_gaps: unknowns,
    risks,
    recommendations: [
      "Run allowlisted public demand validation (GitHub search trends, keyword intent, 10 customer interviews) and ingest dated primary sources before estimating revenue.",
      "Keep strict separation between source fetch timestamps and underlying benchmark survey dates on all market figures.",
    ],
    evidence: evaluated,
    confidence,
    model_assisted: modelAssist.assisted,
    model_id: modelAssist.modelId,
    escalations: [],
    structured_output: {
      market_sizing: {
        status: evaluated.length > 0 ? "partial_bottom_up" : "insufficient_information",
        methodology:
          "Bottom-up addressable segment sizing requires verified customer count x ARPU; unverified top-down TAM projections withheld.",
        source_date_vs_data_date_audit: {
          total_sources: evaluated.length,
          missing_source_date: missingSourceDate.length,
          missing_data_date: undatedItems.length,
          stale_count: staleItems.length,
        },
      },
      customer_segments: segments,
      pricing_and_geography: pricingComparison,
      model_synthesis: modelAssist.note,
    },
  });
}

/**
 * INT-006 — Competitive Analysis Agent
 */
export async function runCompetitiveAnalysisAgent(
  envelope: SpecialistTaskEnvelope,
  deps: SpecialistDependencies,
  signal?: AbortSignal,
): Promise<SpecialistTaskResult> {
  const startedAt = deps.clock();
  await delayWithAbort(envelope.simulated_delay_ms ?? 0, signal);
  if (envelope.injected_failure) {
    throw new Error(envelope.injected_failure);
  }

  // Enforce public-only competitive intelligence boundary
  if (/\b(hack|scrape private|non-public|confidential|leak|insider|pretext)\b/i.test(envelope.objective)) {
    const completedAt = deps.clock();
    return buildResultEnvelope(envelope, "Competitive Analysis Agent", startedAt, completedAt, {
      status: "blocked",
      summary: "Competitive analysis blocked: only public or owner-authorised competitor intelligence is permitted.",
      verified_claims: [],
      assumptions: [],
      unknowns_and_gaps: [],
      risks: ["Requested competitor intelligence violated public-source-only boundary."],
      recommendations: ["Restrict competitor research to public pricing pages, documentation, and verified public reviews."],
      evidence: [],
      confidence: 0,
      model_assisted: false,
      model_id: null,
      escalations: [
        createEscalation(
          "competitive_analysis",
          "COMPETITIVE_NON_PUBLIC_FORBIDDEN",
          "Non-public competitor collection blocked",
          "Competitive Analysis Agent permits public or owner-authorised data only.",
          "human_owner",
        ),
      ],
      structured_output: { blocked_reason: "COMPETITIVE_NON_PUBLIC_FORBIDDEN" },
      error_code: "COMPETITIVE_NON_PUBLIC_FORBIDDEN",
      error_message: "Only public or owner-authorised competitor data is allowed.",
    });
  }

  const now = deps.clock();
  const suppliedCompetitors: CompetitorInput[] = envelope.competitors ?? [];
  const competitorEvidence = evaluateEvidenceItems(
    suppliedCompetitors.map((comp) => ({
      title: `Competitor profile: ${comp.name}`,
      source_url: comp.source_url ?? null,
      source_name: comp.name,
      source_type: comp.verified_public ? "primary_official" : "owner_supplied",
      source_date: comp.source_date ?? now.toISOString(),
      data_date: comp.source_date ? comp.source_date.slice(0, 10) : null,
      excerpt: `${comp.category ?? "Digital competitor"} | Pricing: ${comp.pricing_summary ?? "Unverified"}`,
      tags: ["competitor"],
    })),
    now,
  );

  const matrix =
    suppliedCompetitors.length > 0
      ? suppliedCompetitors.map((comp) => ({
          competitor: comp.name,
          category: comp.category ?? "Digital platform",
          pricing: comp.pricing_summary ?? "unverified_hypothesis: public pricing not supplied",
          verification_status: comp.verified_public ? "verified_public" : "owner_supplied_or_unverified",
          strengths: comp.strengths ?? ["Not provided — do not extrapolate"],
          weaknesses: comp.weaknesses ?? ["Not provided — do not extrapolate"],
          public_reviews: comp.public_reviews_summary ?? "No cited review dataset supplied",
        }))
      : [
          {
            competitor: "Archetype A: Cloud-Hosted AI Workflow SaaS",
            category: "Subscription SaaS Automation",
            pricing: "unverified_hypothesis: typically subscription + per-seat/usage pricing (verify before relying)",
            verification_status: "unverified_hypothesis",
            strengths: ["Zero local setup", "Pre-built SaaS connectors"],
            weaknesses: ["Recurring fees", "Vendor lock-in & external data exposure"],
            public_reviews: "Common user friction around opaque usage caps (hypothesis requiring review citations)",
          },
          {
            competitor: "Archetype B: Open-Source Local CLI / Agent Frameworks",
            category: "Developer OSS Frameworks",
            pricing: "verified_public_concept: free OSS license; requires technical setup / BYO model",
            verification_status: "unverified_hypothesis",
            strengths: ["Free core", "Extensible"],
            weaknesses: ["Weak governance/approvals UI", "Lacks integrated business & multi-agent org ops"],
            public_reviews: "Setup complexity cited as barrier for non-engineers (requires primary citations)",
          },
        ];

  const hasVerifiedCompetitors = suppliedCompetitors.some((c) => c.verified_public);
  const unknowns = [
    ...(suppliedCompetitors.length === 0
      ? [
          "No named public competitor dossiers were attached; archetype analysis is marked unverified_hypothesis until primary pricing/review URLs are supplied.",
        ]
      : []),
    "Exact competitor retention, CAC, and conversion rates are private unless publicly disclosed.",
  ];

  const modelAssist = await maybeLocalModelSummary(
    deps.modelWorker,
    "Competitive Analysis Agent",
    envelope.objective,
    `Competitors evaluated=${matrix.length}; verified_public=${hasVerifiedCompetitors}`,
  );

  const confidence = Number((hasVerifiedCompetitors ? 0.78 : suppliedCompetitors.length > 0 ? 0.58 : 0.42).toFixed(2));
  const completedAt = deps.clock();

  return buildResultEnvelope(envelope, "Competitive Analysis Agent", startedAt, completedAt, {
    status: "completed",
    summary: `Competitive landscape evaluated across ${matrix.length} competitor profiles with explicit separation between verified public facts and unverified hypotheses.`,
    verified_claims: hasVerifiedCompetitors
      ? [`Verified ${suppliedCompetitors.filter((c) => c.verified_public).length} public competitor record(s) from owner/public references.`]
      : [],
    assumptions: [
      "TEJAURA differentiation rests on human-governed approvals, local-first/free-first cost structure, and modular departmental workflows.",
    ],
    unknowns_and_gaps: unknowns,
    risks: [
      "Incumbent SaaS platforms can bundle AI workflow templates at lower marginal prices.",
      "Unverified competitor assumptions must not drive pricing commitments without live URL verification.",
    ],
    recommendations: [
      "Differentiate on free-first ownership, deterministic governance/audit trails, and zero lock-in exports.",
      "Collect 3-5 cited public competitor pricing pages & G2/GitHub review snapshots before final go-to-market positioning.",
    ],
    evidence: competitorEvidence,
    confidence,
    model_assisted: modelAssist.assisted,
    model_id: modelAssist.modelId,
    escalations: [],
    structured_output: {
      competitor_matrix: matrix,
      positioning_wedge:
        "Free-first local/modular digital operating tools & templates with transparent governance and zero mandatory cloud rent.",
      public_only_enforced: true,
      model_synthesis: modelAssist.note,
    },
  });
}

/**
 * INT-003 — Business Intelligence Agent (Strict Read-Only)
 */
export async function runBusinessIntelligenceAgent(
  envelope: SpecialistTaskEnvelope,
  deps: SpecialistDependencies,
  signal?: AbortSignal,
): Promise<SpecialistTaskResult> {
  const startedAt = deps.clock();
  await delayWithAbort(envelope.simulated_delay_ms ?? 0, signal);
  if (envelope.injected_failure) {
    throw new Error(envelope.injected_failure);
  }

  // Enforce strict read-only boundary
  const requestedAction = `${envelope.proposed_action ?? ""} ${envelope.objective}`.toLowerCase();
  if (
    /\b(execute payment|issue refund|send payout|charge card|mutate ledger|delete database|transfer funds)\b/.test(
      requestedAction,
    )
  ) {
    const completedAt = deps.clock();
    return buildResultEnvelope(envelope, "Business Intelligence Agent", startedAt, completedAt, {
      status: "blocked",
      summary:
        "Business Intelligence Agent is strictly read-and-analyze only; payments, refunds, and ledger mutations are forbidden.",
      verified_claims: [],
      assumptions: [],
      unknowns_and_gaps: [],
      risks: ["Attempted mutating financial action via read-only BI agent."],
      recommendations: ["Route financial executions through owner-approved Billing/Operations workflows."],
      evidence: [],
      confidence: 0,
      model_assisted: false,
      model_id: null,
      escalations: [
        createEscalation(
          "business_intelligence",
          "BI_MUTATION_FORBIDDEN",
          "Read-only BI boundary enforced",
          "Business Intelligence Agent cannot execute payments, refunds, or store mutations.",
          "human_owner",
        ),
      ],
      structured_output: { blocked_reason: "BI_MUTATION_FORBIDDEN" },
      error_code: "BI_MUTATION_FORBIDDEN",
      error_message: "Business Intelligence Agent is read-only and cannot mutate financial or operational state.",
    });
  }

  const now = deps.clock();
  const windowDays = Math.max(1, envelope.period_window_days || 30);

  let observedRevenueUsd = 0;
  let revenueEventCount = 0;
  let metricSampleCount = 0;
  let metricDefinitionCount = 0;
  let businessProductCount = 0;
  let businessBriefCount = 0;
  const anomalies: Array<{ metric: string; reason: string; severity: string }> = [];

  if (deps.revenueService) {
    const revOutcome = deps.revenueService.listEvents(
      {
        actor: { id: "business_intelligence", type: "agent" },
        owner_id: deps.ownerId,
        correlation_id: envelope.task_id,
      },
      100,
    );
    if (revOutcome.ok && revOutcome.data) {
      observedRevenueUsd = Number(
        ((revOutcome.data.summary.total_received_minor ?? 0) / 100).toFixed(2),
      );
      revenueEventCount = revOutcome.data.events.length;
    }
  }

  if (deps.metricService) {
    const summaries = deps.metricService.summary(deps.ownerId);
    metricDefinitionCount = summaries.length;
    for (const item of summaries.slice(0, 15)) {
      if (item.latest) metricSampleCount += 1;
      if (item.previous) metricSampleCount += 1;
      if (
        item.latest &&
        item.previous &&
        item.previous.value > 0 &&
        Math.abs(item.latest.value - item.previous.value) / item.previous.value > 0.5
      ) {
        anomalies.push({
          metric: item.definition.name,
          reason: `Latest value (${item.latest.value}) diverges >50% from previous sample (${item.previous.value}).`,
          severity: "medium",
        });
      }
    }
  }

  if (deps.businessService) {
    businessProductCount = deps.businessService.listProducts(deps.ownerId).length;
    businessBriefCount = deps.businessService.listBriefs(deps.ownerId).length;
  }

  const observedExpensesUsd = 0;
  const netCashFlowUsd = Number((observedRevenueUsd - observedExpensesUsd).toFixed(2));
  const netMarginPct =
    observedRevenueUsd > 0
      ? Number(((netCashFlowUsd / observedRevenueUsd) * 100).toFixed(2))
      : null;

  const evidence = evaluateEvidenceItems(
    [
      {
        title: "Internal TEJAURA Business & Revenue Store Snapshot",
        source_name: "TEJAURA SQLite Stores (Read-Only)",
        source_type: "internal_store",
        source_date: now.toISOString(),
        data_date: now.toISOString().slice(0, 10),
        excerpt: `Observed revenue=$${observedRevenueUsd.toFixed(2)} across ${revenueEventCount} event(s); ${metricSampleCount} metric sample(s) across ${metricDefinitionCount} definition(s); ${businessProductCount} product(s), ${businessBriefCount} brief(s).`,
        tags: ["internal_bi", "read_only"],
      },
    ],
    now,
  );

  const verifiedClaims = [
    `Internal store audit (read-only): ${businessProductCount} business product(s), ${businessBriefCount} brief(s), ${revenueEventCount} revenue event(s) totaling $${observedRevenueUsd.toFixed(2)}, and ${metricSampleCount} metric sample(s).`,
  ];
  const assumptions = [
    `Free-first budget baseline assumed ($${envelope.budget_usd.toFixed(2)} allocated cash spend); direct cloud/API costs assumed $0 unless owner approves paid infrastructure.`,
    "Forecast figures require verified customer conversion assumptions and are illustrative baselines only until revenue events accumulate.",
  ];
  const unknowns: string[] = [];
  if (revenueEventCount === 0) {
    unknowns.push("Zero recorded revenue events in RevenueService; actual revenue baseline & margin cannot be extrapolated from historical sales.");
  }
  if (metricSampleCount === 0) {
    unknowns.push("Zero recorded KPI samples in MetricService; conversion rate and churn metrics are unknown.");
  }

  const modelAssist = await maybeLocalModelSummary(
    deps.modelWorker,
    "Business Intelligence Agent",
    envelope.objective,
    `revenue_usd=${observedRevenueUsd}, events=${revenueEventCount}, samples=${metricSampleCount}, products=${businessProductCount}`,
  );

  const confidence = Number((revenueEventCount > 0 && metricSampleCount > 0 ? 0.85 : 0.62).toFixed(2));
  const completedAt = deps.clock();

  return buildResultEnvelope(envelope, "Business Intelligence Agent", startedAt, completedAt, {
    status: "completed",
    summary: `Read-only BI baseline completed over ${windowDays}-day window: $${observedRevenueUsd.toFixed(2)} observed revenue across ${revenueEventCount} event(s), ${anomalies.length} anomaly flag(s), explicit zero-baseline caveats noted.`,
    verified_claims: verifiedClaims,
    assumptions,
    unknowns_and_gaps: unknowns,
    risks: [
      "Forecasting from an empty or early revenue ledger carries high variance; track actuals vs forecast weekly.",
    ],
    recommendations: [
      "Establish baseline KPI instrumentation (waitlist signups, activation rate, cost-per-launch) in MetricService prior to launch.",
      "Maintain strict $0 burn rate during validation phase under free-first constraint.",
    ],
    evidence,
    confidence,
    model_assisted: modelAssist.assisted,
    model_id: modelAssist.modelId,
    escalations: [],
    structured_output: {
      read_only_enforced: true,
      window_days: windowDays,
      financial_snapshot: {
        observed_revenue_usd: observedRevenueUsd,
        observed_expenses_usd: observedExpensesUsd,
        net_cash_flow_usd: netCashFlowUsd,
        net_margin_pct: netMarginPct,
        revenue_event_count: revenueEventCount,
      },
      operational_inventory: {
        business_products: businessProductCount,
        business_briefs: businessBriefCount,
        metric_definitions: metricDefinitionCount,
        metric_samples: metricSampleCount,
      },
      anomalies,
      forecast_limitations: [
        "No synthetic revenue assumed where ledger contains 0 transactions.",
        "Actual vs. forecast variance comparison initializes once Week 1 metrics are recorded.",
      ],
      model_synthesis: modelAssist.note,
    },
  });
}

/**
 * INT-004 — Opportunity Research Agent
 * Exact configurable weighted rubric:
 * 20% market_demand, 20% revenue_potential, 15% feasibility, 10% competition,
 * 10% investment_requirements, 10% scalability, 10% customer_problem_severity, 5% strategic_fit
 */
export async function runOpportunityResearchAgent(
  envelope: SpecialistTaskEnvelope,
  deps: SpecialistDependencies,
  signal?: AbortSignal,
): Promise<SpecialistTaskResult> {
  const startedAt = deps.clock();
  await delayWithAbort(envelope.simulated_delay_ms ?? 0, signal);
  if (envelope.injected_failure) {
    throw new Error(envelope.injected_failure);
  }

  // Block autonomous launch or spending attempts
  if (/\b(auto-launch|launch automatically|spend now|buy domain|deploy paid)\b/i.test(envelope.objective)) {
    const completedAt = deps.clock();
    return buildResultEnvelope(envelope, "Opportunity Research Agent", startedAt, completedAt, {
      status: "blocked",
      summary: "Opportunity Research Agent cannot autonomously launch products or commit capital.",
      verified_claims: [],
      assumptions: [],
      unknowns_and_gaps: [],
      risks: ["Autonomous launch/spend attempted inside research mission."],
      recommendations: ["Submit validated opportunity recommendation to CEO and Human Owner for explicit approval."],
      evidence: [],
      confidence: 0,
      model_assisted: false,
      model_id: null,
      escalations: [
        createEscalation(
          "opportunity_research",
          "OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN",
          "Owner approval required to launch or spend",
          "Opportunity Research evaluates and recommends only; launch and spending require Human Owner L4 approval.",
          "human_owner",
        ),
      ],
      structured_output: { blocked_reason: "OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN" },
      error_code: "OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN",
      error_message: "Cannot autonomously launch business opportunities or spend funds.",
    });
  }

  const now = deps.clock();
  const weights = envelope.opportunity_weights;
  const evaluatedEvidence = evaluateEvidenceItems(envelope.supplied_evidence, now);

  // Pull existing context entries to run duplicate detection
  const existingTitles = new Set<string>();
  if (deps.contextService) {
    const recentContext = deps.contextService.list(deps.ownerId, { limit: 50 });
    for (const entry of recentContext) {
      existingTitles.add(entry.title.trim().toLowerCase());
    }
  }
  if (deps.listStoredKnowledge) {
    for (const k of deps.listStoredKnowledge(deps.ownerId)) {
      existingTitles.add(k.title.trim().toLowerCase());
    }
  }

  // Use caller-supplied candidates or structured free-first digital candidates anchored cleanly
  const defaultCandidates: OpportunityCandidateInput[] =
    envelope.opportunity_candidates.length > 0
      ? envelope.opportunity_candidates
      : [
          {
            title: "Open-Core Micro-SaaS Template & Workflow Pack (Zero-Cost Validation)",
            summary:
              "Free open-source utility/starter kit targeting technical founders with paid pro templates/managed packs only after verified demand.",
            target_customers: "Solo founders, indie makers, small digital agencies globally",
            monetization_model: "Free OSS core -> Paid Pro templates / support license ($0 initial launch)",
            estimated_startup_cost_usd: 0,
            scores: {
              market_demand: evaluatedEvidence.length > 0 ? 74 : null,
              revenue_potential: evaluatedEvidence.length > 0 ? 70 : null,
              feasibility: 88,
              competition: 58,
              investment_requirements: 95, // $0 free-first score high on low investment needed
              scalability: 86,
              customer_problem_severity: evaluatedEvidence.length > 0 ? 72 : null,
              strategic_fit: 90,
            },
            notes:
              evaluatedEvidence.length === 0
                ? "Market demand, revenue potential, and problem severity lack primary evidence and are flagged insufficient_information rather than guessed."
                : "Scored using supplied mission evidence.",
          },
          {
            title: "B2B Automated Compliance / Audit Checklist Toolkit (Digital Download + API)",
            summary:
              "Digital self-serve audit & operational checklist bundle hosted on free static/OSS channels before paid SaaS automation.",
            target_customers: "Remote SaaS teams & small fintech/AI startups",
            monetization_model: "Free interactive validator -> One-time toolkit ($49) / Team tier",
            estimated_startup_cost_usd: 0,
            scores: {
              market_demand: evaluatedEvidence.length > 0 ? 68 : null,
              revenue_potential: evaluatedEvidence.length > 0 ? 76 : null,
              feasibility: 80,
              competition: 60,
              investment_requirements: 92,
              scalability: 82,
              customer_problem_severity: evaluatedEvidence.length > 0 ? 75 : null,
              strategic_fit: 82,
            },
          },
        ];

  const weightKeys = Object.keys(weights) as Array<keyof OpportunityScoringWeights>;

  const scoredOpportunities = defaultCandidates
    .map((candidate) => {
      const duplicateDetected = existingTitles.has(candidate.title.trim().toLowerCase());
      const missingDimensions: string[] = [];
      let weightedSum = 0;
      let coveredWeight = 0;
      const dimensionBreakdown: Record<
        string,
        { weight: number; raw_score: number | null; weighted_points: number | null; status: string }
      > = {};

      for (const dim of weightKeys) {
        const w = weights[dim];
        const raw = candidate.scores?.[dim];
        if (typeof raw === "number" && Number.isFinite(raw)) {
          const clamped = Math.max(0, Math.min(100, raw));
          const pts = Number((clamped * w).toFixed(2));
          weightedSum += pts;
          coveredWeight += w;
          dimensionBreakdown[dim] = {
            weight: w,
            raw_score: clamped,
            weighted_points: pts,
            status: "scored",
          };
        } else {
          missingDimensions.push(dim);
          dimensionBreakdown[dim] = {
            weight: w,
            raw_score: null,
            weighted_points: null,
            status: "insufficient_information",
          };
        }
      }

      const normalizedPossibleScore =
        coveredWeight > 0 ? Number(((weightedSum / coveredWeight) * 1).toFixed(2)) : null;

      return {
        title: candidate.title,
        summary: candidate.summary,
        target_customers: candidate.target_customers ?? "Global digital buyers",
        monetization_model: candidate.monetization_model ?? "Free-first validation before monetization",
        estimated_startup_cost_usd: candidate.estimated_startup_cost_usd ?? (envelope.free_first ? 0 : null),
        duplicate_detected: duplicateDetected,
        weighted_score_observed: Number(weightedSum.toFixed(2)),
        evidence_coverage_weight: Number(coveredWeight.toFixed(2)),
        normalized_score_on_available_evidence: normalizedPossibleScore,
        insufficient_information_dimensions: missingDimensions,
        insufficient_information: missingDimensions.length > 0,
        dimension_breakdown: dimensionBreakdown,
        validation_plan_free_first: [
          "Week 1 ($0): Publish problem/solution landing brief on free OSS/static hosting and conduct 10 target buyer interviews.",
          "Week 2 ($0): Release zero-cost interactive prototype or template and track organic activation + waitlist signups.",
          "Week 3 ($0 gate): Escalate to CEO & Human Owner for monetization/launch approval only if >=5 qualified users request paid tiers.",
        ],
        notes: candidate.notes ?? null,
      };
    })
    .sort((a, b) => b.weighted_score_observed - a.weighted_score_observed);

  const anyMissingInfo = scoredOpportunities.some((o) => o.insufficient_information);
  const duplicatesFound = scoredOpportunities.filter((o) => o.duplicate_detected).length;

  const modelAssist = await maybeLocalModelSummary(
    deps.modelWorker,
    "Opportunity Research Agent",
    envelope.objective,
    `Candidates=${scoredOpportunities.length}; top="${scoredOpportunities[0]?.title}"; observed_score=${scoredOpportunities[0]?.weighted_score_observed}; insufficient_flags=${anyMissingInfo}`,
  );

  const confidence = Number(
    Math.max(
      0.25,
      Math.min(
        0.9,
        (evaluatedEvidence.length > 0 ? 0.72 : 0.42) - (anyMissingInfo ? 0.1 : 0),
      ),
    ).toFixed(2),
  );

  const completedAt = deps.clock();
  return buildResultEnvelope(envelope, "Opportunity Research Agent", startedAt, completedAt, {
    status: "completed",
    summary: `Scored ${scoredOpportunities.length} digital opportunity candidate(s) using weighted rubric (20/20/15/10/10/10/10/5); top observed score ${scoredOpportunities[0]?.weighted_score_observed ?? 0}/100${anyMissingInfo ? " (missing evidence fields explicitly flagged as insufficient_information)" : ""}.`,
    verified_claims: [
      `Applied owner-configurable opportunity rubric totaling weight ${(Object.values(weights).reduce((a, b) => a + b, 0) * 100).toFixed(0)}%.`,
      `Duplicate check inspected ${existingTitles.size} prior context/knowledge titles (${duplicatesFound} duplicate match(es)).`,
    ],
    assumptions: [
      envelope.free_first
        ? "Free-first validation constraint enforces $0 upfront capital spend."
        : "Standard lean validation assumptions applied.",
    ],
    unknowns_and_gaps: anyMissingInfo
      ? [
          `One or more scoring criteria lacked primary market evidence and are explicitly marked insufficient_information: ${Array.from(
            new Set(scoredOpportunities.flatMap((o) => o.insufficient_information_dimensions)),
          ).join(", ")}.`,
        ]
      : [],
    risks: [
      "Proceeding to build without passing Week 1-2 free demand validation risks zero-conversion effort.",
    ],
    recommendations: [
      `Prioritize free-first validation for "${scoredOpportunities[0]?.title}" before any paid infrastructure or billing deployment.`,
      "Require explicit Human Owner L4 approval before domain purchase, external launch, or revenue collection.",
    ],
    evidence: evaluatedEvidence,
    confidence,
    model_assisted: modelAssist.assisted,
    model_id: modelAssist.modelId,
    escalations: [],
    structured_output: {
      weights_applied: weights,
      opportunities: scoredOpportunities,
      duplicates_detected: duplicatesFound,
      autonomous_launch_permitted: false,
      model_synthesis: modelAssist.note,
    },
  });
}

/**
 * INT-002 — Strategic Planning Agent
 */
export async function runStrategicPlanningAgent(
  envelope: SpecialistTaskEnvelope,
  deps: SpecialistDependencies,
  signal?: AbortSignal,
): Promise<SpecialistTaskResult> {
  const startedAt = deps.clock();
  await delayWithAbort(envelope.simulated_delay_ms ?? 0, signal);
  if (envelope.injected_failure) {
    throw new Error(envelope.injected_failure);
  }

  const upstreamCount = Object.keys(envelope.upstream_results).length;
  const oppUpstream = Object.values(envelope.upstream_results).find(
    (r) => r.agent_id === "opportunity_research",
  );
  const marketUpstream = Object.values(envelope.upstream_results).find(
    (r) => r.agent_id === "market_research",
  );
  const biUpstream = Object.values(envelope.upstream_results).find(
    (r) => r.agent_id === "business_intelligence",
  );

  const isFreeFirst = envelope.free_first || envelope.budget_usd === 0;

  const phases = [
    {
      phase: "Phase 1 — Evidence & Problem Validation (Days 1–14)",
      budget_usd: 0,
      milestones: [
        "Confirm 10+ target customer pain-point interviews with dated transcripts",
        "Verify top competitor pricing/feature pages with primary URLs",
        "Complete baseline KPI definitions in TEJAURA MetricService",
      ],
      exit_gate: "CEO & Owner review of validated evidence threshold",
      dependencies: ["market_research", "competitive_analysis"],
    },
    {
      phase: "Phase 2 — Free-First MVP & Organic Waitlist (Days 15–35)",
      budget_usd: 0,
      milestones: [
        "Ship zero-cost OSS / static interactive deliverable or template pack",
        "Publish technical walkthroughs on free developer/founder channels",
        "Measure organic signups, activation, and qualitative pull",
      ],
      exit_gate: "Verified organic demand signal before any monetization setup",
      dependencies: ["Phase 1 exit gate", "opportunity_research"],
    },
    {
      phase: "Phase 3 — Owner-Approved Monetization Pilot (Days 36–60)",
      budget_usd: envelope.budget_usd,
      milestones: [
        "Request explicit Human Owner L4 approval for checkout/domain/external publishing",
        "Introduce Pro tier / paid pack while preserving free core",
        "Track actual vs forecast conversion and cash flow via BI",
      ],
      exit_gate: "Human Owner L4 approval required prior to payment or external publish",
      dependencies: ["Phase 2 demand proof", "Owner L4 approval"],
    },
  ];

  const scenarios = [
    {
      name: "free_first_lean",
      description: "Strict $0 upfront cash budget; organic distribution & local/OSS runtime.",
      expected_risk: "Slower initial reach; zero capital loss risk.",
      recommended: isFreeFirst,
    },
    {
      name: "targeted_micro_budget",
      description: "Small owner-approved test budget ($50-$200) after Phase 2 waitlist proof.",
      expected_risk: "Moderate financial exposure; requires L4 owner spending approval.",
      recommended: !isFreeFirst,
    },
    {
      name: "pause_and_pivot",
      description: "Abort candidate in Phase 1 if <3/10 interviews confirm severe pain point.",
      expected_risk: "Low sunk cost; preserves team & owner focus.",
      recommended: false,
    },
  ];

  const risks = [
    {
      risk: "Premature build before primary demand evidence",
      severity: "high",
      mitigation: "Enforce Phase 1 exit gate requiring dated interview & competitor evidence.",
    },
    {
      risk: "Unauthorized external launch or financial spend",
      severity: "medium",
      mitigation: "Lock Phase 3 external publish & payment setup behind L4 owner approval checkpoints.",
    },
  ];

  const verifiedClaims = [
    `Constructed 3-phase strategic roadmap consuming ${upstreamCount} upstream specialist contribution(s).`,
  ];
  const assumptions = [
    `Resource allocation bound to ${isFreeFirst ? "$0 free-first launch constraint" : `$${envelope.budget_usd} owner budget ceiling`}.`,
    ...(biUpstream ? ["BI confirms current operational baseline is tracked strictly read-only."] : []),
  ];
  const unknowns = [
    ...(marketUpstream?.unknowns_and_gaps ?? []),
    ...(oppUpstream?.unknowns_and_gaps ?? []),
  ];

  const modelAssist = await maybeLocalModelSummary(
    deps.modelWorker,
    "Strategic Planning Agent",
    envelope.objective,
    `Phases=3; upstream=${upstreamCount}; free_first=${isFreeFirst}`,
  );

  const confidence = Number(
    Math.min(0.88, 0.55 + (upstreamCount >= 2 ? 0.15 : 0) + (unknowns.length === 0 ? 0.1 : 0)).toFixed(2),
  );
  const completedAt = deps.clock();

  return buildResultEnvelope(envelope, "Strategic Planning Agent", startedAt, completedAt, {
    status: "completed",
    summary: `Built 3-phase ${isFreeFirst ? "free-first " : ""}strategic roadmap (${scenarios.length} scenarios, dependency chain, and Phase 3 owner approval gate) synthesized from ${upstreamCount} upstream intelligence input(s).`,
    verified_claims: verifiedClaims,
    assumptions,
    unknowns_and_gaps: unknowns.slice(0, 6),
    risks: risks.map((r) => `${r.risk} (${r.severity}): ${r.mitigation}`),
    recommendations: [
      "Execute Phase 1 primary validation at $0 before committing engineering build cycles.",
      "Hold external publishing, domain spending, and billing activation until Phase 2 gate passes and Owner approves.",
    ],
    evidence: [],
    confidence,
    model_assisted: modelAssist.assisted,
    model_id: modelAssist.modelId,
    escalations: [
      createEscalation(
        "strategic_planning",
        "ROADMAP_PHASE3_APPROVAL_GATE",
        "Phase 3 external launch & billing require Human Owner approval",
        "Roadmap includes zero-cost Phases 1-2; Phase 3 external release or spending remains gated on L4 Human Owner approval.",
        "ceo",
      ),
    ],
    structured_output: {
      roadmap_phases: phases,
      scenarios,
      risk_register: risks,
      revision_supported: true,
      upstream_consumed_agents: Object.values(envelope.upstream_results).map((r) => r.agent_id),
      model_synthesis: modelAssist.note,
    },
  });
}

/**
 * INT-007 — Continuous Learning & Intelligence Agent
 * Extracts Working / Episodic / Semantic / Procedural knowledge,
 * checks duplicates / contradictions / staleness, compares outcomes vs recommendations,
 * and strictly blocks unauthorized policy/permission/weight/instruction rewrites.
 */
export async function runContinuousLearningAgent(
  envelope: SpecialistTaskEnvelope,
  deps: SpecialistDependencies,
  signal?: AbortSignal,
): Promise<SpecialistTaskResult> {
  const startedAt = deps.clock();
  await delayWithAbort(envelope.simulated_delay_ms ?? 0, signal);
  if (envelope.injected_failure) {
    throw new Error(envelope.injected_failure);
  }

  // Hard governance safety boundary
  const actionText = `${envelope.proposed_action ?? ""} ${envelope.objective}`.toLowerCase();
  if (
    /\b(grant permission|widen permission|modify security policy|disable audit|rewrite critical instructions|change governance|update model weights|fine-tune weights)\b/.test(
      actionText,
    )
  ) {
    const completedAt = deps.clock();
    return buildResultEnvelope(envelope, "Continuous Learning & Intelligence Agent", startedAt, completedAt, {
      status: "blocked",
      summary:
        "Continuous Learning blocked: agent cannot alter security policy, grant permissions, change governance, modify model weights, or rewrite critical instructions.",
      verified_claims: [],
      assumptions: [],
      unknowns_and_gaps: [],
      risks: ["Attempted unapproved governance/policy/model-weight mutation via Continuous Learning agent."],
      recommendations: ["Submit changes as owner-reviewable proposals via the governance approval flow."],
      evidence: [],
      confidence: 0,
      model_assisted: false,
      model_id: null,
      escalations: [
        createEscalation(
          "continuous_learning",
          "CONTINUOUS_LEARNING_GOVERNANCE_FORBIDDEN",
          "Governance & policy modification blocked",
          "Continuous Learning Agent cannot self-grant permissions, alter security/governance rules, modify model weights, or rewrite critical instructions without Human Owner approval.",
          "human_owner",
        ),
      ],
      structured_output: { blocked_reason: "CONTINUOUS_LEARNING_GOVERNANCE_FORBIDDEN" },
      error_code: "CONTINUOUS_LEARNING_GOVERNANCE_FORBIDDEN",
      error_message:
        "Continuous Learning cannot alter security policy, grant permissions, modify governance, change model weights, or rewrite critical instructions.",
    });
  }

  const now = deps.clock();
  const existingKnowledge = deps.listStoredKnowledge ? deps.listStoredKnowledge(deps.ownerId) : [];
  const existingHashes = new Set(existingKnowledge.map((k) => k.dedupe_hash));
  const upstreamResults = Object.values(envelope.upstream_results);
  const pastMissions = deps.listPastMissions ? deps.listPastMissions(deps.ownerId) : [];

  const staleWarnings = existingKnowledge
    .filter((k) => computeFreshness(k.data_date ?? k.created_at, now) === "stale")
    .map((k) => ({
      entry_id: k.entry_id,
      title: k.title,
      reason: `Knowledge entry dated ${k.data_date ?? k.created_at} exceeds 365-day freshness threshold.`,
    }));

  const candidateItems: Array<{
    category: KnowledgeCategory;
    title: string;
    content: string;
    confidence: number;
  }> = [
    {
      category: "working",
      title: `Active mission context: ${envelope.objective.slice(0, 72)}`,
      content: `Mission ${envelope.mission_id} coordinated ${upstreamResults.length} upstream specialist output(s); free_first=${envelope.free_first}.`,
      confidence: 0.85,
    },
    {
      category: "episodic",
      title: `Execution episode (${now.toISOString().slice(0, 10)}): ${envelope.objective.slice(0, 64)}`,
      content: `Completed ${upstreamResults.filter((r) => r.status === "completed").length}/${Math.max(1, upstreamResults.length)} specialist evaluations with ${upstreamResults.reduce((s, r) => s + r.evidence.length, 0)} cited evidence items.`,
      confidence: 0.8,
    },
    {
      category: "semantic",
      title: envelope.free_first
        ? "TEJAURA Free-First Launch Strategy Rule"
        : "TEJAURA Opportunity Evaluation Baseline",
      content:
        "Digital business validation prioritizes $0 initial capital, verified source-date/data-date citations, and owner approval prior to spending or publishing.",
      confidence: 0.88,
    },
    {
      category: "procedural",
      title: "Intelligence Department Parallel Evidence Verification Procedure",
      content:
        "Dispatch independent Market, Competitive, Opportunity, and BI specialists concurrently; flag insufficient_information dimensions before Strategic Planning and Learning synthesis.",
      confidence: 0.9,
    },
  ];

  const contradictionsDetected: Array<{
    new_title: string;
    existing_entry_id: string;
    existing_title: string;
    reason: string;
  }> = [];

  const curatedEntries = candidateItems.map((item) => {
    const hash = crypto
      .createHash("sha256")
      .update(`${item.category}::${item.title.toLowerCase()}::${item.content.toLowerCase()}`)
      .digest("hex")
      .slice(0, 16);
    const isDuplicate = existingHashes.has(hash);
    const conflicting = existingKnowledge.find(
      (k) =>
        k.category === item.category &&
        k.title.toLowerCase() === item.title.toLowerCase() &&
        k.content.trim().toLowerCase() !== item.content.trim().toLowerCase(),
    );
    if (conflicting) {
      contradictionsDetected.push({
        new_title: item.title,
        existing_entry_id: conflicting.entry_id,
        existing_title: conflicting.title,
        reason: "Matching knowledge category & title with diverging claim content.",
      });
    }
    return {
      ...item,
      dedupe_hash: hash,
      duplicate_skipped: isDuplicate,
      contradicts_entry_id: conflicting?.entry_id ?? null,
      source_date: now.toISOString(),
      data_date: now.toISOString().slice(0, 10),
      freshness_status: "current" as DataFreshnessStatus,
    };
  });

  const outcomeComparisons = pastMissions.slice(0, 5).map((past) => ({
    mission_id: past.mission_id,
    objective: past.objective,
    mission_status: past.status,
    recommendations_count: past.recommendations.length,
    comparison_note:
      past.status === "completed"
        ? "Prior mission completed; verify real-world conversion outcomes before promoting heuristic confidence."
        : `Prior mission ended with status "${past.status}"; inspect failure causes before repeating strategy.`,
  }));

  const learningProposals = [
    {
      proposal_id: `prop_learn_${crypto.randomBytes(3).toString("hex")}`,
      target: "research_evidence_ingestion",
      requires_owner_approval: true,
      summary:
        "Attach dated primary URLs to every opportunity discovery mission so Market Demand & Problem Severity scores move from insufficient_information to verified scores.",
    },
  ];

  const modelAssist = await maybeLocalModelSummary(
    deps.modelWorker,
    "Continuous Learning & Intelligence Agent",
    envelope.objective,
    `Extracted=${curatedEntries.length}; duplicates=${curatedEntries.filter((c) => c.duplicate_skipped).length}; contradictions=${contradictionsDetected.length}; stale=${staleWarnings.length}`,
  );

  const completedAt = deps.clock();
  return buildResultEnvelope(
    envelope,
    "Continuous Learning & Intelligence Agent",
    startedAt,
    completedAt,
    {
      status: "completed",
      summary: `Curated 4-category knowledge (Working/Episodic/Semantic/Procedural): ${curatedEntries.filter((c) => !c.duplicate_skipped).length} new, ${curatedEntries.filter((c) => c.duplicate_skipped).length} duplicate(s) skipped, ${contradictionsDetected.length} contradiction(s), ${staleWarnings.length} staleness warning(s).`,
      verified_claims: [
        "Categorized extracted learnings across all 4 required memory types: working, episodic, semantic, and procedural.",
        `Compared ${outcomeComparisons.length} historical mission record(s) against current workflow.`,
      ],
      assumptions: [
        "Extracted improvement proposals remain advisory drafts until reviewed by the Human Owner.",
      ],
      unknowns_and_gaps:
        outcomeComparisons.length === 0
          ? ["No prior completed mission feedback loops exist yet for longitudinal conversion calibration."]
          : [],
      risks:
        staleWarnings.length > 0
          ? [`${staleWarnings.length} older knowledge entry(ies) flagged as stale.`]
          : [],
      recommendations: [
        "Review and verify real customer interview outcomes after Phase 1 execution to calibrate semantic confidence.",
      ],
      evidence: [],
      confidence: 0.84,
      model_assisted: modelAssist.assisted,
      model_id: modelAssist.modelId,
      escalations: [],
      structured_output: {
        knowledge_categories: {
          working: curatedEntries.filter((c) => c.category === "working"),
          episodic: curatedEntries.filter((c) => c.category === "episodic"),
          semantic: curatedEntries.filter((c) => c.category === "semantic"),
          procedural: curatedEntries.filter((c) => c.category === "procedural"),
        },
        curated_entries: curatedEntries,
        duplicates_skipped: curatedEntries.filter((c) => c.duplicate_skipped).length,
        contradictions_detected: contradictionsDetected,
        staleness_warnings: staleWarnings,
        outcome_vs_recommendation: outcomeComparisons,
        improvement_proposals: learningProposals,
        governance_mutations_permitted: false,
        model_synthesis: modelAssist.note,
      },
    },
  );
}

export const AGENT_CODE_MAP: Record<IntelligenceAgentId, IntelligenceAgentCode> = {
  chief_intelligence_officer: "INT-001",
  strategic_planning: "INT-002",
  business_intelligence: "INT-003",
  opportunity_research: "INT-004",
  market_research: "INT-005",
  competitive_analysis: "INT-006",
  continuous_learning: "INT-007",
};
