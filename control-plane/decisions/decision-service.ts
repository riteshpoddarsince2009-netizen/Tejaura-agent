import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type {
  DecisionContext,
  DecisionCreateInput,
  DecisionDecideInput,
  DecisionOptionInput,
  DecisionOptionRecord,
  DecisionOutcome,
  DecisionOutcomeInput,
  DecisionOutcomeRecord,
  DecisionRecord,
  DecisionReversibility,
  DecisionStore,
  DecisionView,
} from "./decision-types.ts";

const REVERSIBILITY: DecisionReversibility[] = ["reversible", "costly", "irreversible"];

function nonEmpty(value: unknown, max = 4_000): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function validEvidenceRefs(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every((entry) => nonEmpty(entry, 500));
}

export interface DecisionServiceOptions {
  store: DecisionStore;
  auditLogger: AuditLogger;
  autoDecisionCapUsd?: number;
  clock?: () => Date;
}

export class DecisionService {
  private readonly store: DecisionStore;
  private readonly auditLogger: AuditLogger;
  private readonly autoDecisionCapUsd: number;
  private readonly clock: () => Date;

  constructor(options: DecisionServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.autoDecisionCapUsd = Math.max(0, options.autoDecisionCapUsd ?? 100);
    this.clock = options.clock ?? (() => new Date());
  }

  create(ctx: DecisionContext, input: DecisionCreateInput): DecisionOutcome<DecisionView> {
    if (!nonEmpty(input?.question)) {
      return {
        ok: false,
        code: "DECISION_QUESTION_REQUIRED",
        error: "A decision question is required.",
      };
    }
    if (!Array.isArray(input.options) || input.options.length === 0) {
      return {
        ok: false,
        code: "DECISION_OPTIONS_REQUIRED",
        error: "At least one option is required.",
      };
    }
    if (input.options.length < 2 && !nonEmpty(input.single_option_reason, 1_000)) {
      return {
        ok: false,
        code: "DECISION_SINGLE_OPTION_REASON_REQUIRED",
        error: "A single-option decision needs an explicit single_option_reason.",
      };
    }
    if (!REVERSIBILITY.includes(input.reversibility)) {
      return {
        ok: false,
        code: "DECISION_REVERSIBILITY_INVALID",
        error: "reversibility must be reversible, costly, or irreversible.",
      };
    }
    const now = this.clock().toISOString();
    const decisionId = `dec_${crypto.randomUUID()}`;
    const options: DecisionOptionRecord[] = [];
    const seen = new Set<string>();
    for (const option of input.options) {
      const validated = this.validateOption(option);
      if (!validated.ok) return validated;
      const optionId = option.option_id?.trim() || `opt_${crypto.randomUUID()}`;
      if (seen.has(optionId)) {
        return {
          ok: false,
          code: "DECISION_DUPLICATE_OPTION",
          error: `Duplicate option ${optionId}.`,
        };
      }
      seen.add(optionId);
      options.push({
        option_id: optionId,
        decision_id: decisionId,
        label: validated.data.label,
        description: validated.data.description,
        expected_impact: validated.data.expected_impact,
        cost_usd: validated.data.cost_usd,
        confidence: validated.data.confidence,
        evidence_refs: validated.data.evidence_refs,
        created_at: now,
      });
    }
    const recommendation = input.recommendation_option_id?.trim() || null;
    if (recommendation && !seen.has(recommendation)) {
      return {
        ok: false,
        code: "DECISION_RECOMMENDATION_UNKNOWN",
        error: `recommendation_option_id ${recommendation} is not one of the options.`,
      };
    }
    const estimated =
      typeof input.estimated_cost_usd === "number" && Number.isFinite(input.estimated_cost_usd)
        ? Math.max(0, input.estimated_cost_usd)
        : Math.max(...options.map((option) => option.cost_usd));
    const decision: DecisionRecord = {
      decision_id: decisionId,
      owner_id: ctx.owner_id,
      question: input.question.trim(),
      status: "proposed",
      reversibility: input.reversibility,
      recommendation_option_id: recommendation,
      single_option_reason: input.single_option_reason?.trim() || null,
      estimated_cost_usd: estimated,
      decided_option_id: null,
      decided_by: null,
      decided_at: null,
      correction_of: input.correction_of?.trim() || null,
      created_at: now,
      updated_at: now,
    };
    const view = this.store.create(decision, options);
    this.audit(ctx, "decision.proposed", decisionId, "success", {
      options: options.length,
      reversibility: decision.reversibility,
    });
    return { ok: true, data: view };
  }

  createDecision(ctx: DecisionContext, input: DecisionCreateInput): DecisionOutcome<DecisionView> {
    return this.create(ctx, input);
  }

  get(ctx: DecisionContext, decisionId: string): DecisionOutcome<DecisionView> {
    const view = this.store.get(decisionId, ctx.owner_id);
    if (!view) {
      return { ok: false, code: "DECISION_NOT_FOUND", error: `Unknown decision: ${decisionId}.` };
    }
    return { ok: true, data: view };
  }

  list(ctx: DecisionContext, status?: DecisionView["status"]): DecisionView[] {
    return this.store.list(ctx.owner_id, status);
  }

  listDecisions(ctx: DecisionContext, status?: DecisionView["status"]): DecisionView[] {
    return this.list(ctx, status);
  }

  decide(
    ctx: DecisionContext,
    decisionId: string,
    input: DecisionDecideInput,
  ): DecisionOutcome<DecisionView> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "DECISION_OWNER_ONLY", error: "Only the owner can decide." };
    }
    const existing = this.store.get(decisionId, ctx.owner_id);
    if (!existing) {
      return { ok: false, code: "DECISION_NOT_FOUND", error: `Unknown decision: ${decisionId}.` };
    }
    if (existing.status === "decided") {
      return {
        ok: false,
        code: "DECISION_IMMUTABLE",
        error: "A decided record cannot be edited. Create a correction that references it.",
      };
    }
    if (existing.status !== "proposed") {
      return {
        ok: false,
        code: "DECISION_NOT_OPEN",
        error: "Only a proposed decision can be decided.",
      };
    }
    if (
      !nonEmpty(input?.option_id, 160) ||
      !existing.options.some((option) => option.option_id === input.option_id)
    ) {
      return {
        ok: false,
        code: "DECISION_OPTION_UNKNOWN",
        error: "Choose one of the recorded options.",
      };
    }
    if (input.auto === true) {
      if (existing.reversibility === "irreversible") {
        return {
          ok: false,
          code: "DECISION_AUTO_DECIDE_BLOCKED",
          error: "An irreversible decision cannot be auto-decided.",
        };
      }
      if (existing.estimated_cost_usd > this.autoDecisionCapUsd) {
        return {
          ok: false,
          code: "DECISION_AUTO_DECIDE_BLOCKED",
          error: `An above-cap decision cannot be auto-decided (cap $${this.autoDecisionCapUsd}).`,
        };
      }
    }
    const now = this.clock().toISOString();
    const decided = this.store.decide({
      decisionId,
      ownerId: ctx.owner_id,
      optionId: input.option_id,
      decidedBy: ctx.actor.id,
      decidedAt: now,
    });
    if (!decided) {
      return { ok: false, code: "DECISION_IMMUTABLE", error: "The decision was already closed." };
    }
    this.audit(ctx, "decision.decided", decisionId, "success", {
      option_id: input.option_id,
      auto: input.auto === true,
    });
    return { ok: true, data: decided };
  }

  decideDecision(
    ctx: DecisionContext,
    decisionId: string,
    input: DecisionDecideInput,
  ): DecisionOutcome<DecisionView> {
    return this.decide(ctx, decisionId, input);
  }

  correct(
    ctx: DecisionContext,
    decisionId: string,
    input: DecisionCreateInput,
  ): DecisionOutcome<DecisionView> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "DECISION_OWNER_ONLY",
        error: "Only the owner can correct a decision.",
      };
    }
    const original = this.store.get(decisionId, ctx.owner_id);
    if (!original) {
      return { ok: false, code: "DECISION_NOT_FOUND", error: `Unknown decision: ${decisionId}.` };
    }
    if (original.status !== "decided") {
      return {
        ok: false,
        code: "DECISION_NOT_DECIDED",
        error: "Only a decided record can be corrected.",
      };
    }
    return this.create(ctx, { ...input, correction_of: decisionId });
  }

  recordOutcome(
    ctx: DecisionContext,
    decisionId: string,
    input: DecisionOutcomeInput,
  ): DecisionOutcome<DecisionOutcomeRecord> {
    const decision = this.store.get(decisionId, ctx.owner_id);
    if (!decision) {
      return { ok: false, code: "DECISION_NOT_FOUND", error: `Unknown decision: ${decisionId}.` };
    }
    if (decision.status !== "decided") {
      return {
        ok: false,
        code: "DECISION_NOT_DECIDED",
        error: "An outcome can only be recorded after the owner decides.",
      };
    }
    if (!nonEmpty(input?.observed_impact, 2_000)) {
      return {
        ok: false,
        code: "DECISION_OUTCOME_REQUIRED",
        error: "observed_impact is required.",
      };
    }
    if (!validEvidenceRefs(input.evidence_refs)) {
      return {
        ok: false,
        code: "DECISION_OUTCOME_EVIDENCE_REQUIRED",
        error: "An outcome needs at least one evidence ref.",
      };
    }
    const actualCost =
      typeof input.actual_cost_usd === "number" && Number.isFinite(input.actual_cost_usd)
        ? Math.max(0, input.actual_cost_usd)
        : 0;
    const outcome: DecisionOutcomeRecord = {
      outcome_id: `outcome_${crypto.randomUUID()}`,
      decision_id: decisionId,
      observed_impact: input.observed_impact.trim(),
      actual_cost_usd: actualCost,
      evidence_refs: input.evidence_refs,
      notes: input.notes?.trim() || "",
      success: input.success === true,
      recorded_at: this.clock().toISOString(),
    };
    this.store.recordOutcome(outcome);
    this.audit(ctx, "decision.outcome_recorded", decisionId, "success", {
      outcome_id: outcome.outcome_id,
      success: outcome.success,
    });
    return { ok: true, data: outcome };
  }

  recordDecisionOutcome(
    ctx: DecisionContext,
    decisionId: string,
    input: DecisionOutcomeInput,
  ): DecisionOutcome<DecisionOutcomeRecord> {
    return this.recordOutcome(ctx, decisionId, input);
  }

  private validateOption(
    option: DecisionOptionInput,
  ): DecisionOutcome<Required<Omit<DecisionOptionInput, "option_id">>> {
    if (!nonEmpty(option?.label, 200)) {
      return {
        ok: false,
        code: "DECISION_OPTION_LABEL_REQUIRED",
        error: "Every option needs a label.",
      };
    }
    if (!validEvidenceRefs(option.evidence_refs)) {
      return {
        ok: false,
        code: "DECISION_EVIDENCE_REQUIRED",
        error: `Option "${option.label}" needs at least one evidence ref.`,
      };
    }
    const cost = option.cost_usd ?? 0;
    if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) {
      return {
        ok: false,
        code: "DECISION_COST_INVALID",
        error: "cost_usd must be a non-negative number.",
      };
    }
    const confidence = option.confidence ?? 0.5;
    if (
      typeof confidence !== "number" ||
      !Number.isFinite(confidence) ||
      confidence < 0 ||
      confidence > 1
    ) {
      return {
        ok: false,
        code: "DECISION_CONFIDENCE_INVALID",
        error: "confidence must be between 0 and 1.",
      };
    }
    return {
      ok: true,
      data: {
        label: option.label.trim(),
        description: option.description?.trim() || "",
        expected_impact: option.expected_impact?.trim() || "",
        cost_usd: cost,
        confidence,
        evidence_refs: option.evidence_refs,
      },
    };
  }

  private audit(
    ctx: DecisionContext,
    eventType: string,
    decisionId: string,
    outcome: "success" | "failure" | "denied",
    metadata: Record<string, unknown> = {},
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "decision",
      resource_id: decisionId,
      action: "decision:manage",
      outcome,
      correlation_id: ctx.correlation_id,
      metadata,
    });
  }
}
