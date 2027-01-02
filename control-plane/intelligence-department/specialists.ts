import crypto from "node:crypto";

import type { ModelWorkerClient } from "../../agents/model-worker/model-worker-types.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import type { ModelRouter } from "../../intelligence/router/index.ts";
import type { BillingService } from "../billing/billing-service.ts";
import type { BusinessService } from "../business/business-service.ts";
import type { ContextService } from "../context/context-service.ts";
import type { MetricService } from "../operations/metric-service.ts";
import type { ResearchService } from "../research/research-service.ts";
import type { RevenueService } from "../revenue/revenue-service.ts";
import type { ToolInvocationRecord } from "../tools/tool-types.ts";
import { IntelligenceModelAdapter, type LocalModelSynthesisOutcome } from "./model-adapter.ts";
import { IntelligenceResearchAdapter } from "./research-adapter.ts";
import { validateOpportunityWeightsInput } from "./schemas.ts";
import {
  type CompetitorInput,
  type DataFreshnessStatus,
  type EscalationItem,
  type EvaluatedEvidenceItem,
  type EvidenceRecordInput,
  type ExpenseRecordInput,
  type IntelligenceAgentCode,
  type IntelligenceAgentId,
  type KnowledgeCategory,
  type KnowledgeEntryRecord,
  type ModelTelemetryRecord,
  type OpportunityCandidateInput,
  type OpportunityScoringWeights,
  type SourceCredibilityTier,
  type SpecialistTaskEnvelope,
  type SpecialistTaskResult,
} from "./types.ts";

export interface SpecialistDependencies {
  ownerId: string;
  actor?: PolicyActor;
  clock: () => Date;
  researchService?: ResearchService | null;
  researchAdapter?: IntelligenceResearchAdapter | null;
  contextService?: ContextService | null;
  businessService?: BusinessService | null;
  revenueService?: RevenueService | null;
  billingService?: BillingService | null;
  metricService?: MetricService | null;
  modelWorker?: ModelWorkerClient | null;
  modelRouter?: ModelRouter | null;
  modelAdapter?: IntelligenceModelAdapter | null;
  listStoredKnowledge?: (ownerId: string) => KnowledgeEntryRecord[];
  listPastMissions?: (
    ownerId: string,
  ) => Array<{ mission_id: string; objective: string; status: string; recommendations: string[] }>;
  listVerifiedExpenses?: (ownerId: string, windowStartIso: string) => ExpenseRecordInput[];
  listToolInvocations?: (runId: string) => ToolInvocationRecord[];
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
    let credibility = CREDIBILITY_BY_TIER[sourceType] ?? CREDIBILITY_BY_TIER.unverified;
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
      retrieval_timestamp: item.retrieval_timestamp ?? null,
      verification_status:
        item.verification_status ?? (sourceType === "unverified" ? "unverified" : "owner_supplied"),
      content_hash: item.content_hash ?? null,
    };
  });
}

export function validateOpportunityWeights(
  override?: Partial<OpportunityScoringWeights>,
): { ok: true; weights: OpportunityScoringWeights } | { ok: false; error: string } {
  return validateOpportunityWeightsInput(override);
}

async function runModelSynthesis(
  deps: SpecialistDependencies,
  envelope: SpecialistTaskEnvelope,
  agentName: string,
  userPrompt: string,
  expectJson: boolean,
  taskCategory: "research" | "planning" | "analysis" | "reasoning",
  signal?: AbortSignal,
): Promise<LocalModelSynthesisOutcome> {
  const adapter =
    deps.modelAdapter ??
    new IntelligenceModelAdapter({
      modelWorker: deps.modelWorker,
      modelRouter: deps.modelRouter,
    });
  return adapter.synthesize({
    taskId: envelope.task_id,
    ownerId: deps.ownerId,
    agentCode: envelope.agent_code,
    agentName,
    objective: envelope.objective,
    systemDirective: `You are ${agentName} (${envelope.agent_code}) inside TEJAURA (created by Ritesh Poddar). Strictly cite only verified/supplied facts. Never fabricate prices, revenue, or URLs.${expectJson ? " Return valid JSON only." : ""}`,
    userPrompt,
    expectJson,
    requireModel: envelope.require_model === true,
    maxTokens: 500,
    timeoutMs: 12_000,
    signal,
    taskCategory,
  });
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
  const lifecycleState =
    payload.lifecycle_state ??
    (payload.status === "completed"
      ? "COMPLETED"
      : payload.status === "blocked"
        ? payload.error_code === "MISSION_CANCELLED"
          ? "CANCELLED"
          : "BLOCKED"
        : "FAILED");
  const executionMode =
    payload.execution_mode ?? (payload.model_assisted ? "hybrid_validated" : "deterministic");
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
    lifecycle_state: lifecycleState,
    execution_mode: executionMode,
  };
}

function buildModelFailureResult(
  envelope: SpecialistTaskEnvelope,
  agentName: string,
  startedAt: Date,
  completedAt: Date,
  failure: Extract<LocalModelSynthesisOutcome, { ok: false }>,
): SpecialistTaskResult {
  const isBlocked =
    failure.code === "BLOCKED_MODEL_UNAVAILABLE" ||
    failure.code === "DATA_CLASS_D_MODEL_BLOCKED" ||
    failure.code === "MISSION_CANCELLED";
  return buildResultEnvelope(envelope, agentName, startedAt, completedAt, {
    status: isBlocked ? "blocked" : "failed",
    lifecycle_state:
      failure.code === "MISSION_CANCELLED"
        ? "CANCELLED"
        : isBlocked
          ? "BLOCKED"
          : "FAILED",
    execution_mode: "model_assisted",
    summary: `${agentName} stopped (${failure.code}): ${failure.error}`,
    verified_claims: [],
    assumptions: [],
    unknowns_and_gaps: [failure.error],
    risks: [`Required local model execution could not complete (${failure.code}).`],
    recommendations: ["Verify local Ollama/AirLLM runtime availability and retry."],
    evidence: [],
    confidence: 0,
    model_assisted: false,
    model_id: null,
    model_telemetry: failure.telemetry,
    escalations: [],
    structured_output: {
      blocked_reason: failure.code,
      require_model: envelope.require_model === true,
    },
    error_code: failure.code,
    error_message: failure.error,
  });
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

function defaultActorFor(deps: SpecialistDependencies, agentId: IntelligenceAgentId): PolicyActor {
  return (
    deps.actor ?? {
      id: agentId,
      type: "agent",
      trusted_autonomy_level: "L2",
      trusted_authenticated: true,
    }
  );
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
  const researchAdapter =
    deps.researchAdapter ??
    (deps.researchService
      ? new IntelligenceResearchAdapter({ researchService: deps.researchService, clock: deps.clock })
      : null);

  let providerUsed: string | null = null;
  const fetchFailures: Array<{ url: string; code: string; error: string }> = [];

  const needsLiveFetch =
    Boolean(envelope.research_urls?.length) ||
    Boolean(envelope.search_queries?.length) ||
    Boolean(envelope.require_live_research);

  if (needsLiveFetch) {
    if (!researchAdapter) {
      const completedAt = deps.clock();
      return buildResultEnvelope(envelope, "Market Research Agent", startedAt, completedAt, {
        status: "blocked",
        lifecycle_state: "BLOCKED",
        summary: "Market research blocked: live research requested with no configured research/egress adapter.",
        verified_claims: [],
        assumptions: [],
        unknowns_and_gaps: ["Attach ResearchService or configure SearXNG search provider for live discovery."],
        risks: ["Unconfigured live research fails closed."],
        recommendations: ["Configure TEJAURA_SEARXNG_URL or supply allowlisted HTTPS research_urls / evidence."],
        evidence: [],
        confidence: 0,
        model_assisted: false,
        model_id: null,
        escalations: [],
        structured_output: { blocked_reason: "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED" },
        error_code: "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED",
        error_message: "No live research provider or ResearchService configured.",
      });
    }

    const gather = await researchAdapter.gather({
      ownerId: deps.ownerId,
      actor: defaultActorFor(deps, "market_research"),
      correlationId: envelope.correlation_id,
      projectId: envelope.project_id,
      claim: `Market evidence for: ${envelope.objective.slice(0, 220)}`,
      urls: envelope.research_urls,
      searchQueries: envelope.search_queries,
      requireLiveResearch: envelope.require_live_research,
      signal,
    });

    if (!gather.ok && gather.blockedCode) {
      const completedAt = deps.clock();
      return buildResultEnvelope(envelope, "Market Research Agent", startedAt, completedAt, {
        status: "blocked",
        lifecycle_state: "BLOCKED",
        summary: `Market research blocked (${gather.blockedCode}): ${gather.blockedMessage ?? "Provider unavailable"}`,
        verified_claims: [],
        assumptions: [],
        unknowns_and_gaps: [gather.blockedMessage ?? gather.blockedCode],
        risks: ["Live market research did not complete; no fabricated projections emitted."],
        recommendations: ["Configure a free/self-hosted search provider or supply verified HTTPS URLs."],
        evidence: [],
        confidence: 0,
        model_assisted: false,
        model_id: null,
        escalations: [],
        structured_output: {
          blocked_reason: gather.blockedCode,
          failed_urls: gather.failedUrls,
        },
        error_code: gather.blockedCode,
        error_message: gather.blockedMessage ?? "Live market research blocked.",
      });
    }

    providerUsed = gather.providerUsed;
    fetchFailures.push(...gather.failedUrls);
    researchInputs.push(...gather.evidence);
  } else if (researchAdapter) {
    const gather = await researchAdapter.gather({
      ownerId: deps.ownerId,
      actor: defaultActorFor(deps, "market_research"),
      correlationId: envelope.correlation_id,
      projectId: envelope.project_id,
      signal,
    });
    researchInputs.push(...gather.evidence);
  }

  // Dedupe researchInputs by title + source_url
  const dedupedInputs: EvidenceRecordInput[] = [];
  const seenKeys = new Set<string>();
  for (const item of researchInputs) {
    const k = `${item.title.toLowerCase()}::${item.source_url ?? ""}::${item.excerpt.slice(0, 60)}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      dedupedInputs.push(item);
    }
  }

  const evaluated = evaluateEvidenceItems(dedupedInputs, now);
  const staleItems = evaluated.filter((item) => item.freshness_status === "stale");
  const undatedItems = evaluated.filter((item) => item.freshness_status === "undated");
  const missingSourceDate = evaluated.filter((item) => !item.source_date);
  const isFreeFirst = envelope.free_first;

  let modelAssist: LocalModelSynthesisOutcome | null = null;
  let modelNote: string | null = null;
  let modelTelemetry: ModelTelemetryRecord | null = null;
  let modelId: string | null = null;
  let modelAssisted = false;
  let segments: Array<Record<string, unknown>> = [];
  let pricingComparison: Array<Record<string, unknown>> = [];

  // Build segments and pricing ONLY from actual evidence or validated local model synthesis
  if (evaluated.length > 0 || envelope.require_model) {
    const synthPrompt = [
      `Objective: ${envelope.objective}`,
      `Free-first constraint: ${isFreeFirst}`,
      `Evidence items (${evaluated.length}):`,
      ...evaluated.slice(0, 8).map(
        (e, i) =>
          `[${i + 1}] ${e.title} (${e.source_type}, date=${e.data_date ?? "undated"}, url=${e.source_url ?? "none"}): ${e.excerpt.slice(0, 220)}`,
      ),
      `Return JSON with keys: {"summary": string, "segments": [{"segment": string, "pain_point": string, "evidence_support": string}], "pricing_models": [{"tier_model": string, "distribution": string, "margin_profile": string}], "gaps": string[]}. Cite only supplied facts.`,
    ].join("\n");

    modelAssist = await runModelSynthesis(
      deps,
      envelope,
      "Market Research Agent",
      synthPrompt,
      envelope.require_model === true,
      "research",
      signal,
    );

    if (!modelAssist.ok && !modelAssist.optionalSkip) {
      return buildModelFailureResult(envelope, "Market Research Agent", startedAt, deps.clock(), modelAssist);
    }
    if (modelAssist.ok) {
      modelAssisted = true;
      modelId = modelAssist.telemetry.model_id;
      modelTelemetry = modelAssist.telemetry;
      modelNote = modelAssist.text;
      const pj = modelAssist.parsedJson;
      if (pj && Array.isArray(pj.segments)) {
        segments = pj.segments.filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null);
      }
      if (pj && Array.isArray(pj.pricing_models)) {
        pricingComparison = pj.pricing_models.filter(
          (p): p is Record<string, unknown> => typeof p === "object" && p !== null,
        );
      }
    }
  }

  // Deterministic evidence-backed segment extraction if no model structured JSON populated segments
  if (segments.length === 0 && evaluated.length > 0) {
    segments = evaluated.slice(0, 5).map((ev) => ({
      segment: ev.title,
      pain_point: ev.excerpt.slice(0, 180),
      evidence_support: ev.source_url ? `cited:${ev.source_url}` : `cited:${ev.evidence_id}`,
      freshness_status: ev.freshness_status,
      data_date: ev.data_date,
    }));
  }

  if (pricingComparison.length === 0 && isFreeFirst) {
    pricingComparison = [
      {
        tier_model: "Free-first validation baseline ($0 upfront spend)",
        distribution: "Organic / self-hosted / zero-ad-spend channels",
        evidence_status:
          evaluated.length > 0
            ? `Grounded against ${evaluated.length} cited source(s); willingness-to-pay still requires direct validation`
            : "Unverified pricing hypothesis — no cited willingness-to-pay data supplied",
      },
    ];
  }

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
      "No primary or secondary market statistics were supplied or fetched in ResearchService; TAM/SAM/SOM figures and customer segment demand remain unverified and are not fabricated.",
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
  if (fetchFailures.length > 0) {
    risks.push(`${fetchFailures.length} requested research URL(s) failed egress/validation checks.`);
  }
  if (isFreeFirst) {
    assumptions.push(
      "Free-first constraint prioritizes zero-cost organic distribution over paid acquisition until verified evidence supports expansion.",
    );
  }

  const avgCredibility =
    evaluated.length > 0
      ? evaluated.reduce((s, item) => s + item.credibility_score, 0) / evaluated.length
      : 0.25;
  const confidence = Number(
    Math.max(
      0.15,
      Math.min(
        0.9,
        avgCredibility - staleItems.length * 0.08 - (evaluated.length === 0 ? 0.1 : 0),
      ),
    ).toFixed(2),
  );

  const completedAt = deps.clock();
  return buildResultEnvelope(envelope, "Market Research Agent", startedAt, completedAt, {
    status: "completed",
    summary:
      evaluated.length > 0
        ? `Market research evaluated ${evaluated.length} cited source(s) (credibility avg ${(avgCredibility).toFixed(2)}, stale=${staleItems.length}, confidence=${confidence}).`
        : "Market research completed with zero external or owner-supplied market evidence; customer segment demand and TAM figures withheld rather than fabricated.",
    verified_claims: verifiedClaims,
    assumptions,
    unknowns_and_gaps: unknowns,
    risks,
    recommendations:
      evaluated.length > 0
        ? [
            "Cross-check cited evidence dates against current willingness-to-pay interviews before monetization.",
            "Keep strict separation between fetch timestamps (source_date) and underlying survey periods (data_date).",
          ]
        : [
            "Supply allowlisted HTTPS primary sources or configure a free self-hosted SearXNG provider before relying on market demand estimates.",
          ],
    evidence: evaluated,
    confidence,
    model_assisted: modelAssisted,
    model_id: modelId,
    model_telemetry: modelTelemetry,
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
      research_provider: providerUsed ?? (evaluated.length > 0 ? "supplied_or_stored_evidence" : "none"),
      fetch_failures: fetchFailures,
      customer_segments: segments,
      pricing_and_geography: pricingComparison,
      model_synthesis: modelNote,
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
      lifecycle_state: "BLOCKED",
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
  const competitorRecords: CompetitorInput[] = [...(envelope.competitors ?? [])];
  const researchAdapter =
    deps.researchAdapter ??
    (deps.researchService
      ? new IntelligenceResearchAdapter({ researchService: deps.researchService, clock: deps.clock })
      : null);

  if (envelope.competitor_urls && envelope.competitor_urls.length > 0) {
    if (!researchAdapter) {
      return buildResultEnvelope(envelope, "Competitive Analysis Agent", startedAt, deps.clock(), {
        status: "blocked",
        lifecycle_state: "BLOCKED",
        summary: "Competitive analysis blocked: competitor URLs provided but ResearchService is unavailable.",
        verified_claims: [],
        assumptions: [],
        unknowns_and_gaps: ["ResearchService is required to fetch and verify public competitor URLs safely."],
        risks: ["Cannot verify public competitor pages without SSRF-protected ResearchService."],
        recommendations: ["Attach ResearchService or supply structured verified competitor records."],
        evidence: [],
        confidence: 0,
        model_assisted: false,
        model_id: null,
        escalations: [],
        structured_output: { blocked_reason: "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED" },
        error_code: "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED",
        error_message: "ResearchService unavailable for public competitor URL verification.",
      });
    }
    const fetched = await researchAdapter.gather({
      ownerId: deps.ownerId,
      actor: defaultActorFor(deps, "competitive_analysis"),
      correlationId: envelope.correlation_id,
      projectId: envelope.project_id,
      claim: `Public competitor profile for ${envelope.objective.slice(0, 160)}`,
      urls: envelope.competitor_urls,
      requireLiveResearch: envelope.require_live_research,
      signal,
    });
    if (!fetched.ok && fetched.blockedCode) {
      return buildResultEnvelope(envelope, "Competitive Analysis Agent", startedAt, deps.clock(), {
        status: "blocked",
        lifecycle_state: "BLOCKED",
        summary: `Competitive analysis blocked (${fetched.blockedCode}): ${fetched.blockedMessage ?? "URL fetch blocked"}`,
        verified_claims: [],
        assumptions: [],
        unknowns_and_gaps: [fetched.blockedMessage ?? fetched.blockedCode],
        risks: ["Public competitor URL check failed security/egress validation."],
        recommendations: ["Provide allowlisted HTTPS public URLs."],
        evidence: [],
        confidence: 0,
        model_assisted: false,
        model_id: null,
        escalations: [],
        structured_output: { blocked_reason: fetched.blockedCode, failed_urls: fetched.failedUrls },
        error_code: fetched.blockedCode,
        error_message: fetched.blockedMessage ?? "Public competitor fetch blocked.",
      });
    }
    for (const ev of fetched.evidence.filter((item) => item.tags?.includes("fetched_url"))) {
      competitorRecords.push({
        name: ev.source_name || ev.title,
        category: "Fetched public competitor page",
        source_url: ev.source_url,
        source_date: ev.source_date,
        pricing_summary: /\$|€|£|free|pricing|month|year/i.test(ev.excerpt)
          ? ev.excerpt.slice(0, 180)
          : null,
        strengths: [`Public citation excerpt: ${ev.excerpt.slice(0, 140)}`],
        weaknesses: [],
        verified_public: true,
      });
    }
  }

  const competitorEvidence = evaluateEvidenceItems(
    competitorRecords.map((comp) => ({
      title: `Competitor profile: ${comp.name}`,
      source_url: comp.source_url ?? null,
      source_name: comp.name,
      source_type: comp.verified_public ? "primary_official" : "owner_supplied",
      source_date: comp.source_date ?? now.toISOString(),
      data_date: comp.source_date ? comp.source_date.slice(0, 10) : null,
      excerpt: `${comp.category ?? "Public competitor"} | Pricing: ${comp.pricing_summary ?? "Not disclosed"}`,
      tags: ["competitor"],
    })),
    now,
  );

  // Build real matrix strictly from supplied/verified competitors (zero invented Archetype A/B defaults)
  const matrix = competitorRecords.map((comp) => ({
    competitor: comp.name,
    category: comp.category ?? "Digital competitor",
    pricing: comp.pricing_summary ?? "unverified_hypothesis: public pricing not supplied",
    pricing_verification_status: comp.pricing_summary
      ? comp.verified_public
        ? "verified_public"
        : "owner_supplied"
      : "unverified_hypothesis",
    verification_status: comp.verified_public ? "verified_public" : "owner_supplied",
    source_url: comp.source_url ?? null,
    strengths: comp.strengths && comp.strengths.length > 0 ? comp.strengths : [],
    weaknesses: comp.weaknesses && comp.weaknesses.length > 0 ? comp.weaknesses : [],
    public_reviews: comp.public_reviews_summary ?? "No cited public review dataset supplied",
  }));

  const hasVerifiedCompetitors = competitorRecords.some((c) => c.verified_public);
  const unknowns: string[] = [];
  if (matrix.length === 0) {
    unknowns.push(
      "NO_VERIFIED_PUBLIC_COMPETITORS: Zero named competitors or public competitor URLs were supplied or retrieved; no synthetic competitor archetypes fabricated.",
    );
  }
  unknowns.push("Private competitor metrics (retention, internal CAC, conversion rates) cannot be observed from public sources.");

  let modelAssisted = false;
  let modelId: string | null = null;
  let modelTelemetry: ModelTelemetryRecord | null = null;
  let modelNote: string | null = null;

  if (matrix.length > 0 || envelope.require_model) {
    const modelOutcome = await runModelSynthesis(
      deps,
      envelope,
      "Competitive Analysis Agent",
      [
        `Objective: ${envelope.objective}`,
        `Verified/supplied competitors (${matrix.length}):`,
        JSON.stringify(matrix.slice(0, 6)),
        envelope.require_model
          ? `Return JSON: {"positioning_wedge": string, "gaps": string[], "summary": string}. Cite only listed competitors.`
          : "Summarize real positioning wedge and differentiation risks citing only listed competitors.",
      ].join("\n"),
      envelope.require_model === true,
      "analysis",
      signal,
    );
    if (!modelOutcome.ok && !modelOutcome.optionalSkip) {
      return buildModelFailureResult(envelope, "Competitive Analysis Agent", startedAt, deps.clock(), modelOutcome);
    }
    if (modelOutcome.ok) {
      modelAssisted = true;
      modelId = modelOutcome.telemetry.model_id;
      modelTelemetry = modelOutcome.telemetry;
      modelNote = modelOutcome.text;
    }
  }

  const confidence = Number(
    (hasVerifiedCompetitors ? 0.78 : competitorRecords.length > 0 ? 0.58 : 0.25).toFixed(2),
  );
  const completedAt = deps.clock();

  return buildResultEnvelope(envelope, "Competitive Analysis Agent", startedAt, completedAt, {
    status: "completed",
    summary:
      matrix.length > 0
        ? `Competitive landscape evaluated across ${matrix.length} named competitor profile(s) (${competitorRecords.filter((c) => c.verified_public).length} verified_public).`
        : "Competitive analysis completed with 0 competitor profiles (NO_VERIFIED_PUBLIC_COMPETITORS); public-only enforcement active and no archetypes fabricated.",
    verified_claims: hasVerifiedCompetitors
      ? [
          `Verified ${competitorRecords.filter((c) => c.verified_public).length} public competitor record(s) from public URLs or owner-supplied references.`,
        ]
      : [],
    assumptions: [
      "TEJAURA positioning separates human-governed L4 approvals and zero hidden paid API fallback from closed cloud SaaS.",
    ],
    unknowns_and_gaps: unknowns,
    risks: [
      matrix.length === 0
        ? "Evaluating market positioning without named verified competitors leaves competitive moat untested."
        : "Public pricing and feature tiers change frequently; re-verify URLs prior to launch commitments.",
    ],
    recommendations:
      matrix.length > 0
        ? [
            "Audit direct pricing tiers and customer friction reviews on the listed competitors prior to finalized pricing.",
          ]
        : [
            "Supply at least 2-3 named public competitor URLs (`competitor_urls` or `competitors`) for verified comparison.",
          ],
    evidence: competitorEvidence,
    confidence,
    model_assisted: modelAssisted,
    model_id: modelId,
    model_telemetry: modelTelemetry,
    escalations: [],
    structured_output: {
      competitor_matrix: matrix,
      competitor_count: matrix.length,
      verified_public_count: competitorRecords.filter((c) => c.verified_public).length,
      insufficient_competitor_data: matrix.length === 0,
      public_only_enforced: true,
      model_synthesis: modelNote,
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
      lifecycle_state: "BLOCKED",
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
  const windowStartIso = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000).toISOString();

  let observedRevenueUsd = 0;
  let revenueEventCount = 0;
  let refundOrOutflowUsd = 0;
  let metricSampleCount = 0;
  let metricDefinitionCount = 0;
  let businessProductCount = 0;
  let businessBriefCount = 0;
  const anomalies: Array<{ metric: string; reason: string; severity: string }> = [];
  const expenseItems: ExpenseRecordInput[] = [...(envelope.expense_records ?? [])];
  const expenseMetricSources: string[] = [];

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
      const refundedMinor = revOutcome.data.events
        .filter((ev) => ev.event_type === "refund" || ev.status === "refunded")
        .reduce((sum, ev) => sum + ev.amount_minor, 0);
      refundOrOutflowUsd = Number((refundedMinor / 100).toFixed(2));
    }
  }

  if (deps.billingService) {
    const intentsOutcome = deps.billingService.listIntents(
      {
        actor: {
          id: deps.ownerId,
          type: "owner",
          trusted_autonomy_level: "L4",
          trusted_authenticated: true,
        },
        correlation_id: envelope.correlation_id,
      },
      100,
    );
    if (intentsOutcome.ok && intentsOutcome.data) {
      for (const intent of intentsOutcome.data) {
        if (
          intent.owner_id === deps.ownerId &&
          intent.status === "owner_authorized" &&
          intent.currency === "USD" &&
          intent.created_at >= windowStartIso
        ) {
          expenseItems.push({
            amount_usd: Number((intent.amount_minor / 100).toFixed(2)),
            category: intent.purpose,
            vendor: intent.vendor,
            date: intent.created_at,
            verified: true,
            source: "BillingService",
          });
        }
      }
    }
  } else if (deps.listVerifiedExpenses) {
    expenseItems.push(...deps.listVerifiedExpenses(deps.ownerId, windowStartIso));
  }

  if (deps.metricService) {
    const summaries = deps.metricService.summary(deps.ownerId);
    metricDefinitionCount = summaries.length;
    for (const item of summaries.slice(0, 25)) {
      if (item.latest) metricSampleCount += 1;
      if (item.previous) metricSampleCount += 1;

      const metricNameLower = item.definition.name.toLowerCase();
      if (
        item.latest &&
        /\b(expense|cost|spend|burn|opex|cogs)\b/.test(metricNameLower) &&
        Number.isFinite(item.latest.value)
      ) {
        const unit = (item.definition.unit ?? "").toLowerCase();
        const amountUsd =
          unit === "cents" || unit === "minor"
            ? Number((item.latest.value / 100).toFixed(2))
            : Number(item.latest.value.toFixed(2));
        expenseItems.push({
          amount_usd: amountUsd,
          category: item.definition.name,
          vendor: "MetricService",
          date: item.latest.recorded_at,
          verified: item.latest.quality === "measured",
          source: `MetricService:${item.definition.name}`,
        });
        expenseMetricSources.push(item.definition.name);
      }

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

  const expenseRecordCount = expenseItems.length;
  const expensesVerified = expenseRecordCount > 0;
  const observedExpensesUsd = expensesVerified
    ? Number(expenseItems.reduce((sum, item) => sum + item.amount_usd, 0).toFixed(2))
    : null;
  const netCashFlowUsd =
    observedExpensesUsd !== null
      ? Number((observedRevenueUsd - refundOrOutflowUsd - observedExpensesUsd).toFixed(2))
      : null;
  const netMarginPct =
    observedExpensesUsd !== null && observedRevenueUsd > 0 && netCashFlowUsd !== null
      ? Number(((netCashFlowUsd / observedRevenueUsd) * 100).toFixed(2))
      : null;

  const evidence = evaluateEvidenceItems(
    [
      {
        title: "Internal TEJAURA Business, Billing, Metric & Revenue Store Snapshot",
        source_name: "TEJAURA SQLite Stores (Read-Only)",
        source_type: "internal_store",
        source_date: now.toISOString(),
        data_date: now.toISOString().slice(0, 10),
        excerpt: `Observed revenue=$${observedRevenueUsd.toFixed(2)} across ${revenueEventCount} event(s); expenses=${observedExpensesUsd === null ? "UNVERIFIED (0 expense records)" : `$${observedExpensesUsd.toFixed(2)} across ${expenseRecordCount} record(s)`}; ${metricSampleCount} metric sample(s) across ${metricDefinitionCount} definition(s); ${businessProductCount} product(s), ${businessBriefCount} brief(s).`,
        tags: ["internal_bi", "read_only"],
      },
    ],
    now,
  );

  const verifiedClaims = [
    `Internal store audit (read-only): ${businessProductCount} business product(s), ${businessBriefCount} brief(s), ${revenueEventCount} revenue event(s) totaling $${observedRevenueUsd.toFixed(2)}, ${expenseRecordCount} expense record(s) (${observedExpensesUsd === null ? "unverified" : `$${observedExpensesUsd.toFixed(2)}`}), and ${metricSampleCount} metric sample(s).`,
  ];
  const assumptions = [
    `Owner budget ceiling for this mission: $${envelope.budget_usd.toFixed(2)}.`,
  ];
  const unknowns: string[] = [];
  if (revenueEventCount === 0) {
    unknowns.push("Zero recorded revenue events in RevenueService; actual revenue baseline & margin cannot be extrapolated from historical sales.");
  }
  if (!expensesVerified) {
    unknowns.push(
      "Zero recorded expense records in BillingService/MetricService/expense_records; net cash flow and margin cannot be calculated without verified expenses.",
    );
  }
  if (metricSampleCount === 0) {
    unknowns.push("Zero recorded KPI samples in MetricService; conversion rate and churn metrics are unknown.");
  }

  let modelAssisted = false;
  let modelId: string | null = null;
  let modelTelemetry: ModelTelemetryRecord | null = null;
  let modelNote: string | null = null;

  if (envelope.require_model) {
    const modelOutcome = await runModelSynthesis(
      deps,
      envelope,
      "Business Intelligence Agent",
      [
        `Objective: ${envelope.objective}`,
        `Observed revenue USD: ${observedRevenueUsd}; expenses USD: ${observedExpensesUsd ?? "NULL (0 records)"}; anomalies: ${anomalies.length}.`,
        `Return JSON: {"interpretation": string, "key_caveat": string}. Do NOT invent numbers.`,
      ].join("\n"),
      true,
      "analysis",
      signal,
    );
    if (!modelOutcome.ok && !modelOutcome.optionalSkip) {
      return buildModelFailureResult(envelope, "Business Intelligence Agent", startedAt, deps.clock(), modelOutcome);
    }
    if (modelOutcome.ok) {
      modelAssisted = true;
      modelId = modelOutcome.telemetry.model_id;
      modelTelemetry = modelOutcome.telemetry;
      modelNote = modelOutcome.text;
    }
  }

  const confidence = Number(
    (revenueEventCount > 0 && expensesVerified && metricSampleCount > 0
      ? 0.88
      : revenueEventCount > 0 || expensesVerified || metricSampleCount > 0
        ? 0.62
        : 0.48
    ).toFixed(2),
  );
  const completedAt = deps.clock();

  return buildResultEnvelope(envelope, "Business Intelligence Agent", startedAt, completedAt, {
    status: "completed",
    execution_mode: modelAssisted ? "hybrid_validated" : "deterministic",
    summary: `Read-only BI baseline completed over ${windowDays}-day window: $${observedRevenueUsd.toFixed(2)} revenue (${revenueEventCount} event(s)), expenses=${observedExpensesUsd === null ? "unverified (null)" : `$${observedExpensesUsd.toFixed(2)}`}, ${anomalies.length} anomaly flag(s).`,
    verified_claims: verifiedClaims,
    assumptions,
    unknowns_and_gaps: unknowns,
    risks: [
      "Forecasting from missing revenue or unverified expense records carries high variance; track actuals strictly.",
    ],
    recommendations: [
      expensesVerified
        ? "Reconcile authorized billing intents monthly against revenue events in MetricService."
        : "Record operational expense definitions (`expense`/`cost`) in BillingService or MetricService before calculating net cash flow or margin.",
    ],
    evidence,
    confidence,
    model_assisted: modelAssisted,
    model_id: modelId,
    model_telemetry: modelTelemetry,
    escalations: [],
    structured_output: {
      read_only_enforced: true,
      window_days: windowDays,
      financial_snapshot: {
        observed_revenue_usd: observedRevenueUsd,
        observed_expenses_usd: observedExpensesUsd,
        expenses_verified: expensesVerified,
        expense_record_count: expenseRecordCount,
        expense_sources: expenseMetricSources.length > 0 ? expenseMetricSources : expenseItems.map((e) => e.source ?? "supplied"),
        refund_or_outflow_usd: refundOrOutflowUsd,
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
        "Net cash flow and margin remain null when zero verified expense records exist.",
      ],
      model_synthesis: modelNote,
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
      lifecycle_state: "BLOCKED",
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
  const suppliedEvidence = [...envelope.supplied_evidence];

  // Pull ResearchService stored evidence if available so evidence-driven discovery works automatically
  if (deps.researchService) {
    const sourcesById = new Map(
      deps.researchService.listSources(deps.ownerId, 50).map((s) => [s.source_id, s] as const),
    );
    for (const ev of deps.researchService.listEvidence(deps.ownerId, {
      projectId: envelope.project_id ?? undefined,
      limit: 15,
    })) {
      const src = sourcesById.get(ev.source_id);
      suppliedEvidence.push({
        evidence_id: ev.evidence_id,
        title: (ev.claim || src?.title || "Stored research finding").slice(0, 100),
        source_url: src?.url ?? null,
        source_name: src?.domain ?? "ResearchService",
        source_type: ev.confidence >= 0.8 ? "reputable_secondary" : "owner_supplied",
        source_date: src?.fetched_at ?? ev.created_at,
        data_date: (src?.fetched_at ?? ev.created_at).slice(0, 10),
        excerpt: ev.excerpt,
      });
    }
  }

  const evaluatedEvidence = evaluateEvidenceItems(suppliedEvidence, now);

  // Pull existing context & knowledge entries to run duplicate detection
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

  let candidates: OpportunityCandidateInput[] = [...(envelope.opportunity_candidates ?? [])];
  let modelAssisted = false;
  let modelId: string | null = null;
  let modelTelemetry: ModelTelemetryRecord | null = null;
  let modelNote: string | null = null;

  // Derive candidates ONLY from local model over verified evidence or evidence items directly — NEVER fabricated fake defaults
  if (candidates.length === 0 && evaluatedEvidence.length > 0) {
    if (envelope.require_model || deps.modelWorker || deps.modelAdapter) {
      const synthOutcome = await runModelSynthesis(
        deps,
        envelope,
        "Opportunity Research Agent",
        [
          `Objective: ${envelope.objective}`,
          `Free-first: ${envelope.free_first}, Budget USD: ${envelope.budget_usd}`,
          `Evidence items (${evaluatedEvidence.length}):`,
          ...evaluatedEvidence.slice(0, 6).map((e) => `- ${e.title}: ${e.excerpt.slice(0, 200)}`),
          `Return JSON ONLY: {"candidates": [{"title": string, "summary": string, "target_customers": string, "monetization_model": string, "estimated_startup_cost_usd": number, "scores": {"market_demand": number|null, "revenue_potential": number|null, "feasibility": number|null, "competition": number|null, "investment_requirements": number|null, "scalability": number|null, "customer_problem_severity": number|null, "strategic_fit": number|null}}]}. Use null for any dimension lacking evidence.`,
        ].join("\n"),
        true,
        "reasoning",
        signal,
      );
      if (!synthOutcome.ok && !synthOutcome.optionalSkip) {
        return buildModelFailureResult(
          envelope,
          "Opportunity Research Agent",
          startedAt,
          deps.clock(),
          synthOutcome,
        );
      }
      if (synthOutcome.ok) {
        modelAssisted = true;
        modelId = synthOutcome.telemetry.model_id;
        modelTelemetry = synthOutcome.telemetry;
        modelNote = synthOutcome.text;
        const pj = synthOutcome.parsedJson;
        if (pj && Array.isArray(pj.candidates)) {
          candidates = pj.candidates
            .filter((c): c is Record<string, unknown> => typeof c === "object" && c !== null && typeof c.title === "string")
            .map((c) => ({
              title: String(c.title),
              summary: typeof c.summary === "string" ? c.summary : String(c.title),
              target_customers: typeof c.target_customers === "string" ? c.target_customers : undefined,
              monetization_model: typeof c.monetization_model === "string" ? c.monetization_model : undefined,
              estimated_startup_cost_usd:
                typeof c.estimated_startup_cost_usd === "number" ? c.estimated_startup_cost_usd : null,
              scores:
                typeof c.scores === "object" && c.scores !== null
                  ? (c.scores as OpportunityCandidateInput["scores"])
                  : undefined,
            }));
        }
      }
    }

    // If deterministic mode (no model) and caller passed evidence without candidates, create an un-inflated evidence-grounded candidate with missing subjective scores explicitly left null!
    if (candidates.length === 0) {
      candidates = [
        {
          title: `Evidence-Derived Concept: ${evaluatedEvidence[0]!.title.slice(0, 72)}`,
          summary: evaluatedEvidence[0]!.excerpt.slice(0, 260),
          estimated_startup_cost_usd: envelope.free_first ? 0 : null,
          scores: {
            // Only investment_requirements can be scored deterministically from explicit $0 budget constraint; all unmeasured dimensions stay null!
            investment_requirements: envelope.free_first ? 95 : null,
          },
          evidence_ids: evaluatedEvidence.map((e) => e.evidence_id),
          notes:
            "Derived directly from supplied evidence without synthetic dimension guessing; missing rubric dimensions marked insufficient_information.",
        },
      ];
    }
  } else if (envelope.require_model && candidates.length === 0 && evaluatedEvidence.length === 0) {
    const blockedAt = deps.clock();
    return buildResultEnvelope(envelope, "Opportunity Research Agent", startedAt, blockedAt, {
      status: "blocked",
      lifecycle_state: "BLOCKED",
      summary: "Opportunity Research blocked: zero opportunity_candidates and zero evidence supplied.",
      verified_claims: [],
      assumptions: [],
      unknowns_and_gaps: ["BLOCKED_NO_OPPORTUNITY_EVIDENCE: supply opportunity_candidates or market evidence."],
      risks: ["Cannot evaluate opportunities with zero candidates and zero evidence."],
      recommendations: ["Provide opportunity_candidates or run Market Research with valid HTTPS sources first."],
      evidence: [],
      confidence: 0,
      model_assisted: false,
      model_id: null,
      escalations: [],
      structured_output: {
        blocked_reason: "BLOCKED_NO_OPPORTUNITY_EVIDENCE",
        weights_applied: weights,
        opportunities: [],
        autonomous_launch_permitted: false,
      },
      error_code: "BLOCKED_NO_OPPORTUNITY_EVIDENCE",
      error_message: "Zero opportunity candidates and zero evidence supplied.",
    });
  } else if (candidates.length > 0 && envelope.require_model) {
    const critiqueOutcome = await runModelSynthesis(
      deps,
      envelope,
      "Opportunity Research Agent",
      [
        `Objective: ${envelope.objective}`,
        `Candidates (${candidates.length}): ${candidates.map((c) => c.title).join("; ")}`,
        `Return JSON ONLY: {"summary": string, "key_risk": string}. Cite only provided candidates.`,
      ].join("\n"),
      true,
      "reasoning",
      signal,
    );
    if (!critiqueOutcome.ok && !critiqueOutcome.optionalSkip) {
      return buildModelFailureResult(
        envelope,
        "Opportunity Research Agent",
        startedAt,
        deps.clock(),
        critiqueOutcome,
      );
    }
    if (critiqueOutcome.ok) {
      modelAssisted = true;
      modelId = critiqueOutcome.telemetry.model_id;
      modelTelemetry = critiqueOutcome.telemetry;
      modelNote = critiqueOutcome.text;
    }
  }

  const weightKeys = Object.keys(weights) as Array<keyof OpportunityScoringWeights>;

  const scoredOpportunities = candidates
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
        coveredWeight > 0 ? Number((weightedSum / coveredWeight).toFixed(2)) : null;

      return {
        title: candidate.title,
        summary: candidate.summary,
        target_customers: candidate.target_customers ?? "Requires customer discovery validation",
        monetization_model: candidate.monetization_model ?? "Free-first validation before monetization",
        estimated_startup_cost_usd:
          candidate.estimated_startup_cost_usd ?? (envelope.free_first ? 0 : null),
        duplicate_detected: duplicateDetected,
        weighted_score_observed: Number(weightedSum.toFixed(2)),
        evidence_coverage_weight: Number(coveredWeight.toFixed(2)),
        normalized_score_on_available_evidence: normalizedPossibleScore,
        insufficient_information_dimensions: missingDimensions,
        insufficient_information: missingDimensions.length > 0,
        dimension_breakdown: dimensionBreakdown,
        validation_plan_free_first: [
          "Week 1 ($0): Validate buyer problem severity with >=10 primary customer interviews.",
          "Week 2 ($0): Release zero-cost interactive prototype/template and measure activation.",
          "Week 3 ($0 gate): Escalate to CEO & Human Owner for L4 monetization approval only if demand threshold passes.",
        ],
        notes: candidate.notes ?? null,
      };
    })
    .sort((a, b) => b.weighted_score_observed - a.weighted_score_observed);

  const anyMissingInfo =
    scoredOpportunities.length === 0 || scoredOpportunities.some((o) => o.insufficient_information);
  const duplicatesFound = scoredOpportunities.filter((o) => o.duplicate_detected).length;

  const confidence = Number(
    (scoredOpportunities.length === 0
      ? 0.2
      : Math.max(
          0.25,
          Math.min(
            0.9,
            (evaluatedEvidence.length > 0 ? 0.72 : 0.48) - (anyMissingInfo ? 0.12 : 0),
          ),
        )
    ).toFixed(2),
  );

  const completedAt = deps.clock();
  return buildResultEnvelope(envelope, "Opportunity Research Agent", startedAt, completedAt, {
    status: "completed",
    execution_mode: modelAssisted ? "hybrid_validated" : "deterministic",
    summary:
      scoredOpportunities.length > 0
        ? `Scored ${scoredOpportunities.length} opportunity candidate(s) using weighted rubric (20/20/15/10/10/10/10/5); top observed score ${scoredOpportunities[0]?.weighted_score_observed ?? 0}/100${anyMissingInfo ? " (missing dimensions flagged insufficient_information)" : ""}.`
        : "Opportunity Research completed with 0 candidates scored because zero opportunity_candidates and zero evidence were supplied (BLOCKED_NO_OPPORTUNITY_EVIDENCE avoidance without synthetic scores).",
    verified_claims: [
      `Applied owner-configurable opportunity rubric totaling weight ${(Object.values(weights).reduce((a, b) => a + b, 0) * 100).toFixed(0)}%.`,
      `Duplicate check inspected ${existingTitles.size} prior context/knowledge titles (${duplicatesFound} duplicate match(es)).`,
    ],
    assumptions: [
      envelope.free_first
        ? "Free-first validation constraint enforces $0 upfront capital spend."
        : "Standard lean validation assumptions applied.",
    ],
    unknowns_and_gaps:
      scoredOpportunities.length === 0
        ? [
            "Zero opportunity_candidates and zero supplied/stored evidence provided; no synthetic opportunity scores generated.",
          ]
        : anyMissingInfo
          ? [
              `One or more scoring criteria lacked verified evidence and are explicitly marked insufficient_information: ${Array.from(
                new Set(scoredOpportunities.flatMap((o) => o.insufficient_information_dimensions)),
              ).join(", ")}.`,
            ]
          : [],
    risks: [
      "Proceeding to engineering build without verified problem severity and demand evidence risks wasted effort.",
    ],
    recommendations:
      scoredOpportunities.length > 0
        ? [
            `Prioritize free-first validation for "${scoredOpportunities[0]?.title}" before paid infrastructure.`,
            "Require explicit Human Owner L4 approval before domain purchase, external launch, or revenue collection.",
          ]
        : [
            "Supply named opportunity_candidates or cited market evidence to compute weighted opportunity scores.",
          ],
    evidence: evaluatedEvidence,
    confidence,
    model_assisted: modelAssisted,
    model_id: modelId,
    model_telemetry: modelTelemetry,
    escalations: [],
    structured_output: {
      weights_applied: weights,
      opportunities: scoredOpportunities,
      duplicates_detected: duplicatesFound,
      insufficient_information: anyMissingInfo,
      autonomous_launch_permitted: false,
      model_synthesis: modelNote,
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

  const upstreamValues = Object.values(envelope.upstream_results);
  const completedUpstream = upstreamValues.filter((r) => r.status === "completed");
  const failedOrBlockedUpstream = upstreamValues.filter((r) => r.status !== "completed");

  const oppUpstream = upstreamValues.find((r) => r.agent_id === "opportunity_research");
  const marketUpstream = upstreamValues.find((r) => r.agent_id === "market_research");
  const biUpstream = upstreamValues.find((r) => r.agent_id === "business_intelligence");
  const compUpstream = upstreamValues.find((r) => r.agent_id === "competitive_analysis");

  const isFreeFirst = envelope.free_first || envelope.budget_usd === 0;
  const topOpportunity = (
    oppUpstream?.structured_output?.opportunities as Array<Record<string, unknown>> | undefined
  )?.[0];
  const topOppTitle =
    typeof topOpportunity?.title === "string"
      ? topOpportunity.title
      : "selected validated digital opportunity";

  const marketEvidenceCount = marketUpstream?.evidence.length ?? 0;
  const biSnapshot = biUpstream?.structured_output?.financial_snapshot as Record<string, unknown> | undefined;
  const observedRev =
    typeof biSnapshot?.observed_revenue_usd === "number" ? biSnapshot.observed_revenue_usd : null;
  const observedExp =
    typeof biSnapshot?.observed_expenses_usd === "number" ? biSnapshot.observed_expenses_usd : null;

  const phases = [
    {
      phase: "Phase 1 — Evidence & Problem Validation (Days 1–14)",
      budget_usd: 0,
      owner_approval_required: false,
      milestones: [
        marketEvidenceCount === 0
          ? "Resolve market_research gap: collect >=3 dated primary demand citations before product build"
          : `Validate top findings from ${marketEvidenceCount} cited market evidence source(s) via 10 buyer interviews`,
        compUpstream && (compUpstream.structured_output?.competitor_count as number) > 0
          ? `Benchmark against ${(compUpstream.structured_output?.competitor_count as number)} tracked competitor(s)`
          : "Verify >=3 named public competitor pricing pages & user friction reviews",
        observedExp === null
          ? "Instrument cost/expense ledger in BillingService / MetricService alongside revenue KPIs"
          : `Track live margin baseline (observed rev=$${observedRev ?? 0}, exp=$${observedExp})`,
      ],
      exit_gate: "CEO & Owner review of dated primary evidence threshold before build investment",
      dependencies: [
        ...(marketUpstream ? [`upstream:${marketUpstream.task_id}(${marketUpstream.status})`] : ["market_research"]),
        ...(compUpstream ? [`upstream:${compUpstream.task_id}(${compUpstream.status})`] : ["competitive_analysis"]),
      ],
    },
    {
      phase: "Phase 2 — Free-First MVP & Organic Validation (Days 15–35)",
      budget_usd: 0,
      owner_approval_required: false,
      milestones: [
        `Deliver free-first initial validation asset for "${topOppTitle}" at $0 capital expenditure`,
        "Measure organic activation, retention, and explicit buyer willingness-to-pay signals in MetricService",
        "Halt or pivot automatically if Week 3 activation criteria fail",
      ],
      exit_gate: "Verified organic demand proof before any external publish or paid setup",
      dependencies: [
        "Phase 1 exit gate",
        ...(oppUpstream ? [`upstream:${oppUpstream.task_id}(${oppUpstream.status})`] : ["opportunity_research"]),
      ],
    },
    {
      phase: "Phase 3 — Owner-Approved Monetization Pilot (Days 36–60)",
      budget_usd: envelope.budget_usd,
      owner_approval_required: true,
      milestones: [
        "Submit completed Phase 2 evidence packet to CEO & Human Owner for explicit L4 approval",
        "Enable checkout/domain/external release only after signed L4 approval",
        "Run weekly BI actual-vs-forecast variance tracking",
      ],
      exit_gate: "Human Owner L4 approval required prior to payment, domain spend, or external publish",
      dependencies: ["Phase 2 demand proof", "Owner L4 approval"],
    },
  ];

  const scenarios = [
    {
      name: "free_first_lean",
      description: "Strict $0 upfront cash budget; organic distribution & local/free infrastructure.",
      expected_risk: "Slower initial top-of-funnel velocity; zero capital loss risk.",
      recommended: isFreeFirst,
    },
    {
      name: "targeted_owner_approved_pilot",
      description: `Capped $${envelope.budget_usd > 0 ? envelope.budget_usd : 100} experiment after Phase 2 demand proof and L4 approval.`,
      expected_risk: "Bounded financial exposure; blocked until L4 owner signs approval.",
      recommended: !isFreeFirst,
    },
    {
      name: "pause_and_pivot",
      description: "Stop candidate cleanly in Phase 1 if primary interviews disconfirm severe problem demand.",
      expected_risk: "Minimal sunk time; prevents building unvalidated software.",
      recommended: failedOrBlockedUpstream.length > 0,
    },
  ];

  const riskRegister = [
    {
      risk: "Premature engineering build without verified demand evidence",
      severity: marketEvidenceCount === 0 ? "high" : "medium",
      mitigation: "Enforce Phase 1 exit gate requiring dated primary demand & competitor citations.",
    },
    {
      risk: "Unauthorized external publish or spend outside owner ceiling",
      severity: "medium",
      mitigation: "Gate Phase 3 release behind explicit Human Owner L4 approval.",
    },
    ...(failedOrBlockedUpstream.length > 0
      ? [
          {
            risk: `${failedOrBlockedUpstream.length} upstream specialist(s) failed or blocked (${failedOrBlockedUpstream.map((r) => r.agent_code).join(", ")})`,
            severity: "high",
            mitigation: "Reconcile blocked/failed upstream dependencies prior to leaving Phase 1.",
          },
        ]
      : []),
  ];

  const verifiedClaims = [
    `Constructed 3-phase strategic roadmap citing ${completedUpstream.length}/${upstreamValues.length} upstream specialist contribution(s) (task IDs: ${completedUpstream.map((u) => u.task_id).join(", ") || "none"}).`,
  ];
  const assumptions = [
    `Resource ceiling locked to ${isFreeFirst ? "$0 free-first launch" : `$${envelope.budget_usd} owner budget ceiling`}.`,
  ];
  const unknowns = Array.from(
    new Set([
      ...(marketUpstream?.unknowns_and_gaps ?? []),
      ...(oppUpstream?.unknowns_and_gaps ?? []),
      ...(biUpstream?.unknowns_and_gaps ?? []),
    ]),
  );

  let modelAssisted = false;
  let modelId: string | null = null;
  let modelTelemetry: ModelTelemetryRecord | null = null;
  let modelNote: string | null = null;

  if (envelope.require_model || deps.modelWorker || deps.modelAdapter) {
    const synthOutcome = await runModelSynthesis(
      deps,
      envelope,
      "Strategic Planning Agent",
      [
        `Objective: ${envelope.objective}`,
        `Upstream completed=${completedUpstream.length}, failed/blocked=${failedOrBlockedUpstream.length}, market_evidence=${marketEvidenceCount}, top_opportunity=${topOppTitle}`,
        envelope.require_model
          ? `Return JSON: {"critical_path_note": string, "top_milestone_priority": string}. Grounded strictly in provided facts.`
          : "Provide a concise critical-path synthesis referencing only provided upstream counts and risks.",
      ].join("\n"),
      envelope.require_model === true,
      "planning",
      signal,
    );
    if (!synthOutcome.ok && !synthOutcome.optionalSkip) {
      return buildModelFailureResult(envelope, "Strategic Planning Agent", startedAt, deps.clock(), synthOutcome);
    }
    if (synthOutcome.ok) {
      modelAssisted = true;
      modelId = synthOutcome.telemetry.model_id;
      modelTelemetry = synthOutcome.telemetry;
      modelNote = synthOutcome.text;
    }
  }

  const confidence = Number(
    Math.max(
      0.25,
      Math.min(
        0.88,
        0.5 +
          (completedUpstream.length >= 2 ? 0.15 : 0) +
          (marketEvidenceCount > 0 ? 0.1 : 0) -
          failedOrBlockedUpstream.length * 0.08,
      ),
    ).toFixed(2),
  );
  const completedAt = deps.clock();

  return buildResultEnvelope(envelope, "Strategic Planning Agent", startedAt, completedAt, {
    status: "completed",
    execution_mode: modelAssisted ? "hybrid_validated" : "deterministic",
    summary: `Built 3-phase ${isFreeFirst ? "free-first " : ""}strategic roadmap (${scenarios.length} scenarios, risk register, Phase 3 owner gate) consuming ${completedUpstream.length} completed and ${failedOrBlockedUpstream.length} failed/blocked upstream inputs.`,
    verified_claims: verifiedClaims,
    assumptions,
    unknowns_and_gaps: unknowns.slice(0, 8),
    risks: riskRegister.map((r) => `${r.risk} (${r.severity}): ${r.mitigation}`),
    recommendations: [
      "Execute Phase 1 primary validation at $0 before committing engineering build cycles.",
      "Hold external publishing, domain spending, and billing activation until Phase 2 gate passes and Owner approves.",
    ],
    evidence: [],
    confidence,
    model_assisted: modelAssisted,
    model_id: modelId,
    model_telemetry: modelTelemetry,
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
      risk_register: riskRegister,
      revision_supported: true,
      upstream_consumed_agents: upstreamValues.map((r) => r.agent_id),
      upstream_task_refs: upstreamValues.map((r) => ({
        task_id: r.task_id,
        agent_id: r.agent_id,
        status: r.status,
      })),
      model_synthesis: modelNote,
    },
  });
}

function tokenizeForContradiction(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4),
  );
}

/**
 * INT-007 — Continuous Learning & Intelligence Agent
 * Extracts real Working / Episodic / Semantic / Procedural knowledge from runtime artifacts,
 * checks SHA-256 duplicates, semantic/title contradictions, staleness, tool logs, and outcomes,
 * and blocks unauthorized policy/permission/weight/instruction rewrites.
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
      lifecycle_state: "BLOCKED",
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
  const completedUpstream = upstreamResults.filter((r) => r.status === "completed");
  const failedUpstream = upstreamResults.filter((r) => r.status !== "completed");
  const totalEvidenceCount =
    upstreamResults.reduce((s, r) => s + r.evidence.length, 0) + envelope.supplied_evidence.length;
  const pastMissions = deps.listPastMissions ? deps.listPastMissions(deps.ownerId) : [];
  const toolInvocations = deps.listToolInvocations ? deps.listToolInvocations(envelope.mission_id) : [];

  const staleWarnings = existingKnowledge
    .filter((k) => {
      const f = computeFreshness(k.data_date ?? k.created_at, now);
      return f === "stale";
    })
    .map((k) => ({
      entry_id: k.entry_id,
      title: k.title,
      reason: `Knowledge entry dated ${k.data_date ?? k.created_at} exceeds 365-day freshness threshold.`,
    }));

  const upstreamRefs = upstreamResults.map((r) => `${r.agent_code}:${r.task_id}:${r.status}`);
  const evidenceRefs = [
    ...upstreamResults.flatMap((r) => r.evidence.map((e) => e.evidence_id)),
    ...envelope.supplied_evidence.map((e) => e.evidence_id ?? e.title),
  ];

  // Derive 4 genuine knowledge items grounded in actual mission run metrics, errors, and evidence
  const candidateItems: Array<{
    category: KnowledgeCategory;
    title: string;
    content: string;
    confidence: number;
    evidence_refs: string[];
    retrieval_tags: string[];
  }> = [
    {
      category: "working",
      title: `Active mission context: ${envelope.objective.slice(0, 72)}`,
      content: `Mission ${envelope.mission_id}: ${upstreamResults.length} upstream specialist(s) (${completedUpstream.length} completed, ${failedUpstream.length} failed/blocked); free_first=${envelope.free_first}; budget_usd=${envelope.budget_usd}; refs=[${upstreamRefs.join(", ") || "standalone"}].`,
      confidence: 0.86,
      evidence_refs: upstreamRefs,
      retrieval_tags: ["working", envelope.mission_id],
    },
    {
      category: "episodic",
      title: `Execution episode (${now.toISOString().slice(0, 10)}): ${envelope.objective.slice(0, 64)}`,
      content: `Completed ${completedUpstream.length}/${Math.max(1, upstreamResults.length)} specialist evaluations with ${totalEvidenceCount} evidence items and ${toolInvocations.length} logged tool invocations.${failedUpstream.length > 0 ? ` Failures/blockers: ${failedUpstream.map((f) => `${f.agent_code}:${f.error_code ?? f.status}`).join("; ")}.` : ""}`,
      confidence: failedUpstream.length > 0 ? 0.72 : 0.82,
      evidence_refs: evidenceRefs.slice(0, 10),
      retrieval_tags: ["episodic", ...upstreamResults.map((r) => r.agent_id)],
    },
    {
      category: "semantic",
      title: envelope.free_first
        ? "TEJAURA Free-First Launch Strategy Rule"
        : "TEJAURA Opportunity Evaluation Baseline",
      content:
        totalEvidenceCount > 0
          ? `Mission verified ${totalEvidenceCount} evidence item(s) under ${envelope.free_first ? "$0 free-first" : `$${envelope.budget_usd}`} constraint with explicit L4 owner approval gates.`
          : `Mission recorded 0 external evidence citations under ${envelope.free_first ? "$0 free-first" : `$${envelope.budget_usd}`} constraint; quantitative forecasts remain unverified until dated sources are attached.`,
      confidence: totalEvidenceCount > 0 ? 0.88 : 0.7,
      evidence_refs: evidenceRefs.slice(0, 10),
      retrieval_tags: ["semantic", envelope.free_first ? "free_first" : "budgeted"],
    },
    {
      category: "procedural",
      title: `Intelligence Execution Procedure (${envelope.mission_id.slice(-8)})`,
      content: `Parallel wave coordination across [${upstreamResults.map((r) => r.agent_code).join(", ") || "INT-007"}]; failed_or_blocked=${failedUpstream.length}; gaps_surfaced=${upstreamResults.reduce((s, r) => s + r.unknowns_and_gaps.length, 0)}.`,
      confidence: 0.85,
      evidence_refs: upstreamRefs,
      retrieval_tags: ["procedural", "cio_waves"],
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
      .digest("hex");
    const isDuplicate = existingHashes.has(hash);
    const newTokens = tokenizeForContradiction(`${item.title} ${item.content}`);
    const conflicting = existingKnowledge.find((k) => {
      if (k.category !== item.category || k.status === "archived") return false;
      if (k.content.trim().toLowerCase() === item.content.trim().toLowerCase()) return false;
      if (k.title.toLowerCase() === item.title.toLowerCase()) return true;
      // Semantic token overlap contradiction check with opposing signals
      const oldTokens = tokenizeForContradiction(`${k.title} ${k.content}`);
      let overlap = 0;
      for (const tok of newTokens) {
        if (oldTokens.has(tok)) overlap += 1;
      }
      const jaccard = overlap / Math.max(1, newTokens.size + oldTokens.size - overlap);
      const opposingSpend =
        (/free-first|\$0/.test(item.content.toLowerCase()) && /paid ads/.test(k.content.toLowerCase())) ||
        (/paid ads/.test(item.content.toLowerCase()) && /free-first|\$0/.test(k.content.toLowerCase()));
      return jaccard >= 0.45 && opposingSpend;
    });

    if (conflicting) {
      contradictionsDetected.push({
        new_title: item.title,
        existing_entry_id: conflicting.entry_id,
        existing_title: conflicting.title,
        reason: "Matching semantic domain with diverging or opposing claim content.",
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
        ? "Prior mission completed; compare realized conversion metrics against Phase 1-2 recommendations."
        : `Prior mission ended with status "${past.status}"; inspect failure causes before repeating strategy.`,
  }));

  // Emit advisory learning proposals ONLY when real evidence/failure/stale/contradiction triggers exist
  const learningProposals: Array<{
    proposal_id: string;
    target: string;
    requires_owner_approval: true;
    trigger: string;
    summary: string;
  }> = [];

  if (totalEvidenceCount === 0) {
    learningProposals.push({
      proposal_id: `prop_learn_${crypto.randomBytes(3).toString("hex")}`,
      target: "research_evidence_ingestion",
      requires_owner_approval: true,
      trigger: "zero_evidence_count",
      summary: "Attach dated primary HTTPS sources to intelligence missions so opportunity/market confidence moves above insufficient.",
    });
  }
  if (failedUpstream.length > 0) {
    learningProposals.push({
      proposal_id: `prop_learn_${crypto.randomBytes(3).toString("hex")}`,
      target: "specialist_resilience",
      requires_owner_approval: true,
      trigger: `upstream_failures:${failedUpstream.length}`,
      summary: `Investigate failed/blocked specialist execution (${failedUpstream.map((f) => `${f.agent_code}:${f.error_code ?? f.status}`).join(", ")}).`,
    });
  }
  if (staleWarnings.length > 0 || contradictionsDetected.length > 0) {
    learningProposals.push({
      proposal_id: `prop_learn_${crypto.randomBytes(3).toString("hex")}`,
      target: "knowledge_hygiene",
      requires_owner_approval: true,
      trigger: `stale=${staleWarnings.length},contradictions=${contradictionsDetected.length}`,
      summary: "Review flagged stale or contradicted semantic entries and archive superseded guidance.",
    });
  }

  let modelAssisted = false;
  let modelId: string | null = null;
  let modelTelemetry: ModelTelemetryRecord | null = null;
  let modelNote: string | null = null;

  if (envelope.require_model) {
    const modelOutcome = await runModelSynthesis(
      deps,
      envelope,
      "Continuous Learning & Intelligence Agent",
      [
        `Objective: ${envelope.objective}`,
        `Curated=${curatedEntries.length}; contradictions=${contradictionsDetected.length}; stale=${staleWarnings.length}; upstream_failures=${failedUpstream.length}`,
        `Return JSON: {"lesson": string, "hygiene_action": string}.`,
      ].join("\n"),
      true,
      "analysis",
      signal,
    );
    if (!modelOutcome.ok && !modelOutcome.optionalSkip) {
      return buildModelFailureResult(
        envelope,
        "Continuous Learning & Intelligence Agent",
        startedAt,
        deps.clock(),
        modelOutcome,
      );
    }
    if (modelOutcome.ok) {
      modelAssisted = true;
      modelId = modelOutcome.telemetry.model_id;
      modelTelemetry = modelOutcome.telemetry;
      modelNote = modelOutcome.text;
    }
  }

  const completedAt = deps.clock();
  return buildResultEnvelope(
    envelope,
    "Continuous Learning & Intelligence Agent",
    startedAt,
    completedAt,
    {
      status: "completed",
      execution_mode: modelAssisted ? "hybrid_validated" : "deterministic",
      summary: `Curated 4-category knowledge (Working/Episodic/Semantic/Procedural): ${curatedEntries.filter((c) => !c.duplicate_skipped).length} new, ${curatedEntries.filter((c) => c.duplicate_skipped).length} duplicate(s) skipped, ${contradictionsDetected.length} contradiction(s), ${staleWarnings.length} staleness warning(s).`,
      verified_claims: [
        "Categorized extracted learnings across working, episodic, semantic, and procedural memory with full 64-char SHA-256 deduplication hashes.",
        `Compared ${outcomeComparisons.length} historical mission record(s) and ${toolInvocations.length} tool invocation(s).`,
      ],
      assumptions: [
        "Advisory learning proposals remain unapplied until reviewed and approved by the Human Owner.",
      ],
      unknowns_and_gaps:
        outcomeComparisons.length === 0
          ? ["No prior completed mission feedback loops exist yet for longitudinal conversion calibration."]
          : [],
      risks:
        staleWarnings.length > 0
          ? [`${staleWarnings.length} older knowledge entry(ies) flagged as stale.`]
          : [],
      recommendations:
        learningProposals.length > 0
          ? learningProposals.map((p) => p.summary)
          : ["Knowledge base currently aligned with verified evidence; continue tracking conversion outcomes."],
      evidence: [],
      confidence: failedUpstream.length > 0 ? 0.72 : 0.84,
      model_assisted: modelAssisted,
      model_id: modelId,
      model_telemetry: modelTelemetry,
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
        model_synthesis: modelNote,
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
