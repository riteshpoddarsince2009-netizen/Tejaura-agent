import {
  DEFAULT_OPPORTUNITY_WEIGHTS,
  type IntelligenceMissionRequest,
  type OpportunityScoringWeights,
  type SpecialistTaskResult,
} from "./types.ts";

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extracts a JSON object from model output (tolerating markdown ```json code blocks
 * or brief surrounding prose without inventing missing keys).
 */
export function parseRecoveredJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const tryParse = (candidate: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    const fenced = tryParse(fencedMatch[1].trim());
    if (fenced) return fenced;
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return tryParse(trimmed.slice(firstBrace, lastBrace + 1));
  }

  return null;
}

export function validateOpportunityWeightsInput(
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

export function validateMissionRequestInput(request: IntelligenceMissionRequest): SchemaValidationResult {
  const errors: string[] = [];
  if (typeof request.objective !== "string" || request.objective.trim().length < 6) {
    errors.push("Mission objective must be a string with at least 6 characters.");
  }
  if (typeof request.objective === "string" && request.objective.length > 4_000) {
    errors.push("Mission objective must be 4,000 characters or fewer.");
  }
  if (request.budget_usd !== undefined && (typeof request.budget_usd !== "number" || !Number.isFinite(request.budget_usd) || request.budget_usd < 0)) {
    errors.push("budget_usd must be a non-negative finite number.");
  }
  if (request.research_urls !== undefined) {
    if (!Array.isArray(request.research_urls) || request.research_urls.length > 20) {
      errors.push("research_urls must be an array of at most 20 HTTPS URLs.");
    } else {
      for (const u of request.research_urls) {
        if (typeof u !== "string" || !u.startsWith("https://")) {
          errors.push(`research_urls entry "${String(u)}" must be an HTTPS URL.`);
        }
      }
    }
  }
  if (request.competitor_urls !== undefined) {
    if (!Array.isArray(request.competitor_urls) || request.competitor_urls.length > 20) {
      errors.push("competitor_urls must be an array of at most 20 HTTPS URLs.");
    } else {
      for (const u of request.competitor_urls) {
        if (typeof u !== "string" || !u.startsWith("https://")) {
          errors.push(`competitor_urls entry "${String(u)}" must be an HTTPS URL.`);
        }
      }
    }
  }
  if (request.search_queries !== undefined) {
    if (!Array.isArray(request.search_queries) || request.search_queries.length > 10) {
      errors.push("search_queries must be an array of at most 10 search strings.");
    } else {
      for (const q of request.search_queries) {
        if (typeof q !== "string" || q.trim().length < 2) {
          errors.push("Every search_queries entry must have at least 2 characters.");
        }
      }
    }
  }
  const weightsCheck = validateOpportunityWeightsInput(request.opportunity_weights);
  if (!weightsCheck.ok) {
    errors.push(weightsCheck.error);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validates that a specialist's completed output conforms to its Department 01 contract.
 * Tasks returning status="completed" that fail validation are failed closed by CIO orchestrator.
 */
export function validateSpecialistDeliverable(result: SpecialistTaskResult): SchemaValidationResult {
  const errors: string[] = [];
  if (!result.task_id) errors.push("Missing task_id.");
  if (!result.agent_id) errors.push("Missing agent_id.");
  if (typeof result.summary !== "string" || result.summary.trim().length < 10) {
    errors.push("Deliverable summary must be at least 10 characters.");
  }
  if (typeof result.confidence !== "number" || !Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1) {
    errors.push("Deliverable confidence must be between 0 and 1.");
  }
  if (!Array.isArray(result.verified_claims)) errors.push("verified_claims must be an array.");
  if (!Array.isArray(result.assumptions)) errors.push("assumptions must be an array.");
  if (!Array.isArray(result.unknowns_and_gaps)) errors.push("unknowns_and_gaps must be an array.");
  if (!Array.isArray(result.risks)) errors.push("risks must be an array.");
  if (!Array.isArray(result.recommendations)) errors.push("recommendations must be an array.");
  if (!Array.isArray(result.evidence)) errors.push("evidence must be an array.");

  for (const ev of result.evidence ?? []) {
    if (!ev.title || !ev.excerpt) {
      errors.push("Every evidence item must have non-empty title and excerpt.");
    }
    if (ev.source_url !== null && ev.source_url !== undefined) {
      if (typeof ev.source_url !== "string" || (!ev.source_url.startsWith("https://") && !ev.source_url.startsWith("http://"))) {
        errors.push(`Invalid evidence source_url "${String(ev.source_url)}".`);
      }
    }
  }

  // Only check rich domain payload when task claims completion
  if (result.status !== "completed") {
    return { valid: errors.length === 0, errors };
  }

  const out = result.structured_output;
  if (!isPlainObject(out)) {
    errors.push("structured_output must be a plain object.");
    return { valid: false, errors };
  }

  switch (result.agent_id) {
    case "strategic_planning": {
      const phases = out.roadmap_phases;
      if (!Array.isArray(phases) || phases.length === 0) {
        errors.push("INT-002 requires non-empty roadmap_phases.");
      } else {
        for (const p of phases) {
          if (!isPlainObject(p) || typeof p.phase !== "string" || !Array.isArray(p.milestones) || typeof p.exit_gate !== "string") {
            errors.push("INT-002 roadmap_phases entries must include phase, milestones[], and exit_gate.");
          }
        }
      }
      if (!Array.isArray(out.scenarios) || out.scenarios.length === 0) {
        errors.push("INT-002 requires non-empty scenarios.");
      }
      if (!Array.isArray(out.risk_register) || out.risk_register.length === 0) {
        errors.push("INT-002 requires non-empty risk_register.");
      }
      break;
    }
    case "business_intelligence": {
      if (out.read_only_enforced !== true) {
        errors.push("INT-003 requires read_only_enforced === true.");
      }
      if (!isPlainObject(out.financial_snapshot)) {
        errors.push("INT-003 requires financial_snapshot object.");
      } else {
        const fsSnap = out.financial_snapshot;
        if (typeof fsSnap.observed_revenue_usd !== "number" || !Number.isFinite(fsSnap.observed_revenue_usd)) {
          errors.push("INT-003 financial_snapshot.observed_revenue_usd must be finite number.");
        }
        if (
          fsSnap.observed_expenses_usd !== null &&
          (typeof fsSnap.observed_expenses_usd !== "number" || !Number.isFinite(fsSnap.observed_expenses_usd))
        ) {
          errors.push("INT-003 financial_snapshot.observed_expenses_usd must be finite number or null.");
        }
        if (typeof fsSnap.revenue_event_count !== "number") {
          errors.push("INT-003 financial_snapshot.revenue_event_count must be numeric.");
        }
      }
      if (!isPlainObject(out.operational_inventory)) {
        errors.push("INT-003 requires operational_inventory object.");
      }
      break;
    }
    case "opportunity_research": {
      if (out.autonomous_launch_permitted !== false) {
        errors.push("INT-004 requires autonomous_launch_permitted === false.");
      }
      if (!isPlainObject(out.weights_applied)) {
        errors.push("INT-004 requires weights_applied.");
      }
      if (!Array.isArray(out.opportunities)) {
        errors.push("INT-004 requires opportunities array.");
      } else {
        for (const opp of out.opportunities) {
          if (
            !isPlainObject(opp) ||
            typeof opp.title !== "string" ||
            typeof opp.weighted_score_observed !== "number" ||
            typeof opp.insufficient_information !== "boolean" ||
            !isPlainObject(opp.dimension_breakdown)
          ) {
            errors.push("INT-004 opportunity entries must include title, weighted_score_observed, insufficient_information, and dimension_breakdown.");
          }
        }
      }
      break;
    }
    case "market_research": {
      if (!isPlainObject(out.market_sizing) || !isPlainObject(out.market_sizing.source_date_vs_data_date_audit)) {
        errors.push("INT-005 requires market_sizing.source_date_vs_data_date_audit.");
      }
      if (!Array.isArray(out.customer_segments)) {
        errors.push("INT-005 requires customer_segments array.");
      }
      if (!Array.isArray(out.pricing_and_geography)) {
        errors.push("INT-005 requires pricing_and_geography array.");
      }
      break;
    }
    case "competitive_analysis": {
      if (out.public_only_enforced !== true) {
        errors.push("INT-006 requires public_only_enforced === true.");
      }
      if (!Array.isArray(out.competitor_matrix)) {
        errors.push("INT-006 requires competitor_matrix array.");
      }
      break;
    }
    case "continuous_learning": {
      if (out.governance_mutations_permitted !== false) {
        errors.push("INT-007 requires governance_mutations_permitted === false.");
      }
      const cats = out.knowledge_categories;
      if (
        !isPlainObject(cats) ||
        !Array.isArray(cats.working) ||
        !Array.isArray(cats.episodic) ||
        !Array.isArray(cats.semantic) ||
        !Array.isArray(cats.procedural)
      ) {
        errors.push("INT-007 requires knowledge_categories with working/episodic/semantic/procedural arrays.");
      }
      if (!Array.isArray(out.curated_entries)) {
        errors.push("INT-007 requires curated_entries array.");
      }
      break;
    }
    default:
      break;
  }

  return { valid: errors.length === 0, errors };
}
