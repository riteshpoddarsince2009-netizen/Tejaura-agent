import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import {
  IMPROVEMENT_CHANGE_CLASSES,
  SENSITIVE_CHANGE_CLASSES,
  STANDING_POLICY_CHANGE_CLASSES,
  type ChangeApplicationRecord,
  type ExperimentRecord,
  type ImprovementChangeClass,
  type ImprovementMonitorCheckRecord,
  type ImprovementProposalRecord,
  type ImprovementReviewDecision,
  type ImprovementReviewRecord,
  type ImprovementReviewType,
  type ImprovementStandingPolicyRecord,
  type ImprovementStore,
} from "./improvement-types.ts";

export interface ImprovementContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type ImprovementOutcome<T> =
  { ok: true; data: T } | { ok: false; code: string; error: string };

export interface ImprovementExperimentCase {
  case_id: string;
  baseline_score: number;
  candidate_score: number;
  guardrail_regression?: boolean;
}

export interface ImprovementMonitorResult {
  check: ImprovementMonitorCheckRecord;
  application: ChangeApplicationRecord;
  proposal: ImprovementProposalRecord;
  rolled_back: boolean;
  owner_notified: boolean;
}

const MIN_SAMPLE_SIZE = 30;
const MIN_CONFIDENCE = 0.95;
const MONITOR_MIN_SAMPLE_SIZE = 3;
const DEFAULT_REGRESSION_THRESHOLD = 0.05;
const STANDING_POLICY_CLASSES = new Set<string>(STANDING_POLICY_CHANGE_CLASSES);

function isOwner(ctx: ImprovementContext): boolean {
  return ctx.actor.type === "owner" && ctx.actor.trusted_authenticated === true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function isChangeClass(value: unknown): value is ImprovementChangeClass {
  return (
    typeof value === "string" && (IMPROVEMENT_CHANGE_CLASSES as readonly string[]).includes(value)
  );
}

function validArtifactHash(value: string | undefined): boolean {
  return value === undefined || /^[a-f0-9]{64}$/i.test(value);
}

export class ImprovementService {
  private readonly store: ImprovementStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: { store: ImprovementStore; auditLogger: AuditLogger; clock?: () => Date }) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  propose(
    ctx: ImprovementContext,
    input: {
      title: string;
      problem: string;
      evidence: Array<Record<string, unknown>>;
      proposed_change: string;
      risk_level: "low" | "medium" | "high";
      change_class?: ImprovementChangeClass;
      likely_cause?: string;
      test_plan?: string;
      rollback_plan?: string;
      source?: string;
      dedupe_key?: string | null;
    },
  ): ImprovementOutcome<{ proposal: ImprovementProposalRecord; deduplicated?: boolean }> {
    if (
      typeof input.title !== "string" ||
      typeof input.problem !== "string" ||
      typeof input.proposed_change !== "string" ||
      !input.title.trim() ||
      !input.problem.trim() ||
      !input.proposed_change.trim()
    ) {
      return {
        ok: false,
        code: "INCOMPLETE_PROPOSAL",
        error: "Title, problem, and change are required.",
      };
    }
    if (!Array.isArray(input.evidence) || input.evidence.length === 0) {
      return {
        ok: false,
        code: "EVIDENCE_REQUIRED",
        error: "A proposal needs at least one evidence item.",
      };
    }
    const changeClass = input.change_class ?? "workflow";
    if (!isChangeClass(changeClass)) {
      return { ok: false, code: "INVALID_CHANGE_CLASS", error: "Change class is not recognized." };
    }
    if (!["low", "medium", "high"].includes(input.risk_level)) {
      return { ok: false, code: "INVALID_RISK", error: "Risk level must be low, medium, or high." };
    }
    const dedupeKey = input.dedupe_key?.trim() || null;
    if (dedupeKey && (dedupeKey.length < 3 || dedupeKey.length > 300)) {
      return {
        ok: false,
        code: "INVALID_DEDUPE_KEY",
        error: "Dedupe key must be 3-300 characters.",
      };
    }
    if (dedupeKey) {
      const existing = this.store.getProposalByDedupeKey(ctx.owner_id, dedupeKey);
      if (existing) return { ok: true, data: { proposal: existing, deduplicated: true } };
    }
    const now = this.clock().toISOString();
    const proposal = this.store.createProposal({
      proposal_id: `proposal_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      title: input.title.trim().slice(0, 200),
      problem: input.problem.trim(),
      evidence: input.evidence,
      proposed_change: input.proposed_change.trim(),
      risk_level: input.risk_level,
      change_class: changeClass,
      status: "proposed",
      created_by: ctx.actor.id,
      dedupe_key: dedupeKey,
      likely_cause: input.likely_cause?.trim().slice(0, 5_000) ?? "",
      test_plan: input.test_plan?.trim().slice(0, 5_000) ?? "",
      rollback_plan: input.rollback_plan?.trim().slice(0, 5_000) ?? "",
      source: input.source?.trim().slice(0, 100) || "manual",
      created_at: now,
      updated_at: now,
    });
    this.audit(ctx, "improvement.proposal.created", "pending", {
      proposal_id: proposal.proposal_id,
      risk_level: proposal.risk_level,
      change_class: proposal.change_class,
      source: proposal.source,
    });
    return { ok: true, data: { proposal } };
  }

  experiment(
    ctx: ImprovementContext,
    proposalId: string,
    input: {
      baseline_score: number;
      candidate_score: number;
      sample_size: number;
      confidence: number;
      guardrail_regression: boolean;
      business_kpi_regression?: boolean;
      cases?: ImprovementExperimentCase[];
      detail?: string;
    },
  ): ImprovementOutcome<{ experiment: ExperimentRecord; proposal: ImprovementProposalRecord }> {
    const proposal = this.store.getProposal(proposalId, ctx.owner_id);
    if (!proposal)
      return { ok: false, code: "PROPOSAL_NOT_FOUND", error: "Proposal was not found." };
    if (["applied", "rolled_back", "rejected"].includes(proposal.status)) {
      return {
        ok: false,
        code: "PROPOSAL_NOT_EXPERIMENTABLE",
        error: `Proposal status "${proposal.status}" cannot accept a new experiment.`,
      };
    }
    if (!Number.isFinite(input.baseline_score) || !Number.isFinite(input.candidate_score)) {
      return { ok: false, code: "INVALID_SCORE", error: "Scores must be finite numbers." };
    }
    if (!Number.isInteger(input.sample_size) || input.sample_size < MIN_SAMPLE_SIZE) {
      return {
        ok: false,
        code: "INSUFFICIENT_SAMPLE",
        error: `An experiment needs at least ${MIN_SAMPLE_SIZE} real examples.`,
      };
    }
    if (!Number.isFinite(input.confidence) || input.confidence < MIN_CONFIDENCE) {
      return {
        ok: false,
        code: "INSUFFICIENT_CONFIDENCE",
        error: `Confidence must be at least ${MIN_CONFIDENCE}.`,
      };
    }
    const passed = !input.guardrail_regression && input.candidate_score > input.baseline_score;
    const experiment = this.store.createExperiment({
      experiment_id: `experiment_${crypto.randomUUID()}`,
      proposal_id: proposalId,
      baseline_score: input.baseline_score,
      candidate_score: input.candidate_score,
      sample_size: input.sample_size,
      confidence: input.confidence,
      guardrail_regression: input.guardrail_regression,
      business_kpi_regression: input.business_kpi_regression === true,
      cases:
        input.cases?.map((item) => ({
          case_id: item.case_id,
          baseline_score: item.baseline_score,
          candidate_score: item.candidate_score,
          guardrail_regression: item.guardrail_regression === true,
        })) ?? [],
      result: passed ? "passed" : "failed",
      detail:
        input.detail ??
        (passed
          ? "Candidate improved the target metric without a guardrail regression."
          : input.guardrail_regression
            ? "Candidate caused a guardrail regression."
            : "Candidate did not improve the target metric."),
      created_at: this.clock().toISOString(),
    });
    const updated = this.store.updateProposalStatus(
      proposalId,
      ctx.owner_id,
      passed ? "approved" : "experimenting",
      this.clock().toISOString(),
    );
    this.audit(ctx, "improvement.experiment.recorded", passed ? "success" : "failure", {
      proposal_id: proposalId,
      experiment_id: experiment.experiment_id,
      sample_size: input.sample_size,
    });
    return { ok: true, data: { experiment, proposal: updated ?? proposal } };
  }

  evaluate(
    ctx: ImprovementContext,
    proposalId: string,
    input: {
      cases: ImprovementExperimentCase[];
      confidence: number;
      business_kpi_regression?: boolean;
      detail?: string;
    },
  ): ImprovementOutcome<{ experiment: ExperimentRecord; proposal: ImprovementProposalRecord }> {
    if (!Array.isArray(input.cases) || input.cases.length === 0) {
      return {
        ok: false,
        code: "INVALID_CASES",
        error: "A fixed task suite needs at least one case.",
      };
    }
    if (
      input.cases.some(
        (item) =>
          !item.case_id ||
          !Number.isFinite(item.baseline_score) ||
          !Number.isFinite(item.candidate_score),
      )
    ) {
      return {
        ok: false,
        code: "INVALID_CASES",
        error: "Every case needs an id and finite scores.",
      };
    }
    const total = input.cases.length;
    const baselineScore = input.cases.reduce((sum, item) => sum + item.baseline_score, 0) / total;
    const candidateScore = input.cases.reduce((sum, item) => sum + item.candidate_score, 0) / total;
    const wins = input.cases.filter((item) => item.candidate_score > item.baseline_score).length;
    const losses = input.cases.filter((item) => item.candidate_score < item.baseline_score).length;
    const guardrailRegression =
      input.business_kpi_regression === true ||
      input.cases.some((item) => item.guardrail_regression === true);
    return this.experiment(ctx, proposalId, {
      baseline_score: baselineScore,
      candidate_score: candidateScore,
      sample_size: total,
      confidence: input.confidence,
      guardrail_regression: guardrailRegression,
      business_kpi_regression: input.business_kpi_regression === true,
      cases: input.cases.map((item) => ({
        case_id: item.case_id,
        baseline_score: item.baseline_score,
        candidate_score: item.candidate_score,
        guardrail_regression: item.guardrail_regression === true,
      })),
      detail:
        input.detail ??
        `Fixed suite of ${total} cases: ${wins} wins, ${losses} losses, ${total - wins - losses} ties.`,
    });
  }

  review(
    ctx: ImprovementContext,
    proposalId: string,
    input: {
      review_type: ImprovementReviewType;
      decision: ImprovementReviewDecision;
      reason: string;
      artifact_hash?: string;
    },
  ): ImprovementOutcome<{ review: ImprovementReviewRecord; proposal: ImprovementProposalRecord }> {
    const proposal = this.store.getProposal(proposalId, ctx.owner_id);
    if (!proposal)
      return { ok: false, code: "PROPOSAL_NOT_FOUND", error: "Proposal was not found." };
    if (["applied", "rolled_back"].includes(proposal.status)) {
      return {
        ok: false,
        code: "PROPOSAL_NOT_REVIEWABLE",
        error: `Proposal status "${proposal.status}" cannot accept a new review.`,
      };
    }
    if (ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: "REVIEWER_NOT_AUTHENTICATED",
        error: "Reviews require an authenticated identity.",
      };
    }
    if (ctx.actor.id === proposal.created_by) {
      return {
        ok: false,
        code: "REVIEWER_NOT_INDEPENDENT",
        error: "A reviewer cannot review their own proposal.",
      };
    }
    if (input.review_type === "owner" && ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_REVIEW_REQUIRED",
        error: "Only an owner can record an owner review.",
      };
    }
    if (!["qa", "security", "owner"].includes(input.review_type)) {
      return {
        ok: false,
        code: "INVALID_REVIEW_TYPE",
        error: "Review type must be qa, security, or owner.",
      };
    }
    if (!["approve", "reject", "request_changes"].includes(input.decision)) {
      return { ok: false, code: "INVALID_REVIEW_DECISION", error: "Review decision is invalid." };
    }
    if (typeof input.reason !== "string") {
      return {
        ok: false,
        code: "INVALID_REVIEW_REASON",
        error: "Review reason must be 2-2,000 characters.",
      };
    }
    const reason = input.reason.trim();
    if (reason.length < 2 || reason.length > 2_000) {
      return {
        ok: false,
        code: "INVALID_REVIEW_REASON",
        error: "Review reason must be 2-2,000 characters.",
      };
    }
    if (!validArtifactHash(input.artifact_hash)) {
      return {
        ok: false,
        code: "INVALID_ARTIFACT_HASH",
        error: "Artifact hash must be a SHA-256 hex digest.",
      };
    }
    const review = this.store.createReview({
      review_id: `review_${crypto.randomUUID()}`,
      proposal_id: proposalId,
      owner_id: ctx.owner_id,
      review_type: input.review_type,
      reviewer_id: ctx.actor.id,
      reviewer_actor_type: ctx.actor.type,
      decision: input.decision,
      reason,
      artifact_hash: input.artifact_hash ?? null,
      created_at: this.clock().toISOString(),
    });
    let nextStatus = proposal.status;
    if (input.decision === "reject") nextStatus = "rejected";
    else if (input.decision === "request_changes") nextStatus = "experimenting";
    else if (input.review_type === "owner") nextStatus = "approved";
    else if (proposal.status === "rejected") nextStatus = "experimenting";
    const updated =
      nextStatus === proposal.status
        ? proposal
        : (this.store.updateProposalStatus(
            proposalId,
            ctx.owner_id,
            nextStatus,
            this.clock().toISOString(),
          ) ?? proposal);
    this.audit(
      ctx,
      "improvement.review.recorded",
      input.decision === "approve" ? "success" : "failure",
      {
        proposal_id: proposalId,
        review_id: review.review_id,
        review_type: review.review_type,
        decision: review.decision,
        reviewer_id: review.reviewer_id,
        artifact_hash: review.artifact_hash,
      },
    );
    return { ok: true, data: { review, proposal: updated } };
  }

  createStandingPolicy(
    ctx: ImprovementContext,
    input: {
      name: string;
      change_classes: ImprovementChangeClass[];
      max_applications: number;
      expires_at?: string | null;
    },
  ): ImprovementOutcome<{ policy: ImprovementStandingPolicyRecord }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_EXCLUSIVE_ACTION_DENIED",
        error: "Only an authenticated owner can create a standing policy.",
      };
    }
    if (typeof input.name !== "string") {
      return {
        ok: false,
        code: "INVALID_POLICY_NAME",
        error: "Policy name must be 2-120 characters.",
      };
    }
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120) {
      return {
        ok: false,
        code: "INVALID_POLICY_NAME",
        error: "Policy name must be 2-120 characters.",
      };
    }
    if (!Array.isArray(input.change_classes)) {
      return {
        ok: false,
        code: "INVALID_POLICY_CLASS",
        error: "Standing policy only covers prompt, skill, cadence, or config changes.",
      };
    }
    const classes = [...new Set(input.change_classes)];
    if (classes.length === 0 || classes.some((item) => !STANDING_POLICY_CLASSES.has(item))) {
      return {
        ok: false,
        code: "INVALID_POLICY_CLASS",
        error: "Standing policy only covers prompt, skill, cadence, or config changes.",
      };
    }
    if (
      !Number.isInteger(input.max_applications) ||
      input.max_applications < 1 ||
      input.max_applications > 100
    ) {
      return { ok: false, code: "INVALID_POLICY_BUDGET", error: "max_applications must be 1-100." };
    }
    let expiresAt: string | null = null;
    if (input.expires_at) {
      const parsed = Date.parse(input.expires_at);
      if (!Number.isFinite(parsed) || parsed <= this.clock().getTime()) {
        return {
          ok: false,
          code: "INVALID_POLICY_EXPIRY",
          error: "expires_at must be a future timestamp.",
        };
      }
      expiresAt = new Date(parsed).toISOString();
    }
    const now = this.clock().toISOString();
    const policy = this.store.createStandingPolicy({
      policy_id: `policy_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      name,
      change_classes: classes,
      max_risk: "low",
      max_applications: input.max_applications,
      applications_used: 0,
      enabled: true,
      created_by: ctx.actor.id,
      created_at: now,
      updated_at: now,
      expires_at: expiresAt,
    });
    this.audit(ctx, "improvement.policy.created", "success", {
      policy_id: policy.policy_id,
      change_classes: policy.change_classes,
      max_applications: policy.max_applications,
      expires_at: policy.expires_at,
    });
    return { ok: true, data: { policy } };
  }

  listStandingPolicies(ownerId: string): ImprovementStandingPolicyRecord[] {
    return this.store.listStandingPolicies(ownerId);
  }

  revokeStandingPolicy(
    ctx: ImprovementContext,
    policyId: string,
  ): ImprovementOutcome<{ policy: ImprovementStandingPolicyRecord }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_EXCLUSIVE_ACTION_DENIED",
        error: "Only an authenticated owner can revoke a standing policy.",
      };
    }
    const policy = this.store.updateStandingPolicy(
      policyId,
      ctx.owner_id,
      { enabled: false },
      this.clock().toISOString(),
    );
    if (!policy) return { ok: false, code: "POLICY_NOT_FOUND", error: "Policy was not found." };
    this.audit(ctx, "improvement.policy.revoked", "success", { policy_id: policyId });
    return { ok: true, data: { policy } };
  }

  apply(
    ctx: ImprovementContext,
    proposalId: string,
    input: {
      approved_by?: string;
      rollback_artifact: Record<string, unknown>;
      candidate_artifact?: Record<string, unknown>;
      candidate_hash?: string;
      monitor_window_hours?: number;
      auto_rollback_on_regression?: boolean;
    },
  ): ImprovementOutcome<{ application: ChangeApplicationRecord }> {
    const proposal = this.store.getProposal(proposalId, ctx.owner_id);
    if (!proposal)
      return { ok: false, code: "PROPOSAL_NOT_FOUND", error: "Proposal was not found." };
    const reviews = this.store.listReviews(proposalId, ctx.owner_id);
    const latestSecurity = reviews.find((review) => review.review_type === "security");
    if (latestSecurity && latestSecurity.decision !== "approve") {
      return {
        ok: false,
        code: "SECURITY_REVIEW_BLOCKED",
        error: "A security review blocks this change.",
      };
    }
    if (proposal.status !== "experimenting" && proposal.status !== "approved") {
      return {
        ok: false,
        code: "PROPOSAL_NOT_APPLICABLE",
        error: `Proposal status "${proposal.status}" cannot be applied.`,
      };
    }
    const experiment = this.store.latestExperiment(proposalId);
    if (!experiment || experiment.result !== "passed") {
      return {
        ok: false,
        code: "EXPERIMENT_NOT_PASSED",
        error: "A passing experiment is required.",
      };
    }
    if (
      !isPlainObject(input.rollback_artifact) ||
      Object.keys(input.rollback_artifact).length === 0
    ) {
      return {
        ok: false,
        code: "ROLLBACK_ARTIFACT_REQUIRED",
        error: "A non-empty rollback artifact is required.",
      };
    }
    if (input.candidate_artifact !== undefined && !isPlainObject(input.candidate_artifact)) {
      return {
        ok: false,
        code: "INVALID_ARTIFACT",
        error: "candidate_artifact must be an object.",
      };
    }
    if (!validArtifactHash(input.candidate_hash)) {
      return {
        ok: false,
        code: "INVALID_ARTIFACT_HASH",
        error: "candidate_hash must be a SHA-256 hex digest.",
      };
    }
    const qaApproved = reviews.some(
      (review) => review.review_type === "qa" && review.decision === "approve",
    );
    if (!qaApproved) {
      return {
        ok: false,
        code: "REVIEW_REQUIRED",
        error: "An independent QA approval is required.",
      };
    }
    const sensitive =
      proposal.risk_level === "high" || SENSITIVE_CHANGE_CLASSES.has(proposal.change_class);
    const ownerApproved = reviews.some(
      (review) => review.review_type === "owner" && review.decision === "approve",
    );
    if (sensitive && !ownerApproved) {
      return {
        ok: false,
        code: "OWNER_REVIEW_REQUIRED",
        error: "An owner review is required for this sensitive change.",
      };
    }
    const reviewedHash =
      reviews.find((review) => review.decision === "approve" && review.artifact_hash)
        ?.artifact_hash ?? null;
    if (reviewedHash && !input.candidate_hash) {
      return {
        ok: false,
        code: "ARTIFACT_HASH_REQUIRED",
        error: "The reviewed artifact hash must be supplied at apply time.",
      };
    }
    if (
      reviewedHash &&
      input.candidate_hash &&
      input.candidate_hash.toLowerCase() !== reviewedHash.toLowerCase()
    ) {
      return {
        ok: false,
        code: "REVIEWED_ARTIFACT_MISMATCH",
        error: "The candidate artifact differs from the reviewed artifact.",
      };
    }

    let standingPolicy: ImprovementStandingPolicyRecord | null = null;
    if (!isOwner(ctx)) {
      standingPolicy = this.findStandingPolicy(ctx.owner_id, proposal);
      if (!standingPolicy) {
        return {
          ok: false,
          code: "STANDING_POLICY_REQUIRED",
          error: "This change has no owner approval or active standing policy.",
        };
      }
    }
    const monitorWindowHours = input.monitor_window_hours ?? 24;
    if (
      !Number.isInteger(monitorWindowHours) ||
      monitorWindowHours < 1 ||
      monitorWindowHours > 720
    ) {
      return {
        ok: false,
        code: "INVALID_MONITOR_WINDOW",
        error: "monitor_window_hours must be 1-720.",
      };
    }
    const candidateArtifact = input.candidate_artifact ?? null;
    const artifactHash =
      input.candidate_hash ??
      (candidateArtifact ? sha256(JSON.stringify(candidateArtifact)) : null);
    const approvedBy = standingPolicy
      ? `standing_policy:${standingPolicy.policy_id}`
      : input.approved_by?.trim() || ctx.actor.id;
    const now = this.clock().toISOString();
    const application = this.store.createApplication({
      application_id: `application_${crypto.randomUUID()}`,
      proposal_id: proposalId,
      applied_by: ctx.actor.id,
      approved_by: approvedBy,
      standing_policy_id: standingPolicy?.policy_id ?? null,
      artifact_hash: artifactHash,
      candidate_artifact: candidateArtifact,
      rollback_artifact: input.rollback_artifact,
      monitor_window_hours: monitorWindowHours,
      auto_rollback_on_regression: input.auto_rollback_on_regression === true,
      monitor_status: "pending",
      applied_at: now,
      status: "applied",
    });
    this.store.updateProposalStatus(proposalId, ctx.owner_id, "applied", now);
    if (standingPolicy) {
      this.store.updateStandingPolicy(
        standingPolicy.policy_id,
        ctx.owner_id,
        { applicationsUsed: standingPolicy.applications_used + 1 },
        now,
      );
    }
    this.audit(ctx, "improvement.change.applied", "success", {
      proposal_id: proposalId,
      application_id: application.application_id,
      approved_by: approvedBy,
      standing_policy_id: standingPolicy?.policy_id ?? null,
      artifact_hash: artifactHash,
      monitor_window_hours: monitorWindowHours,
      auto_rollback_on_regression: application.auto_rollback_on_regression,
    });
    return { ok: true, data: { application } };
  }

  monitor(
    ctx: ImprovementContext,
    applicationId: string,
    input: {
      metric_key: string;
      observed_value: number;
      sample_size: number;
      baseline_value?: number;
      regression_threshold?: number;
      detail?: string;
    },
  ): ImprovementOutcome<ImprovementMonitorResult> {
    const trustedMonitor =
      ctx.actor.type === "system" ||
      (ctx.actor.type === "owner" && ctx.actor.trusted_authenticated === true);
    if (!trustedMonitor) {
      return {
        ok: false,
        code: "MONITOR_ACTOR_DENIED",
        error: "Only an owner or system monitor can record checks.",
      };
    }
    const application = this.store.getApplication(applicationId, ctx.owner_id);
    if (!application) {
      return { ok: false, code: "APPLICATION_NOT_FOUND", error: "Application was not found." };
    }
    if (application.status === "rolled_back") {
      return {
        ok: false,
        code: "APPLICATION_ALREADY_ROLLED_BACK",
        error: "This application is already rolled back.",
      };
    }
    const proposal = this.store.getProposal(application.proposal_id, ctx.owner_id);
    if (!proposal) {
      return { ok: false, code: "PROPOSAL_NOT_FOUND", error: "The linked proposal was not found." };
    }
    if (typeof input.metric_key !== "string") {
      return { ok: false, code: "INVALID_METRIC", error: "metric_key must be 2-100 characters." };
    }
    const metricKey = input.metric_key.trim();
    if (metricKey.length < 2 || metricKey.length > 100) {
      return { ok: false, code: "INVALID_METRIC", error: "metric_key must be 2-100 characters." };
    }
    if (!Number.isFinite(input.observed_value)) {
      return { ok: false, code: "INVALID_OBSERVATION", error: "observed_value must be finite." };
    }
    if (!Number.isInteger(input.sample_size) || input.sample_size < 0) {
      return {
        ok: false,
        code: "INVALID_SAMPLE",
        error: "sample_size must be a non-negative integer.",
      };
    }
    const threshold = input.regression_threshold ?? DEFAULT_REGRESSION_THRESHOLD;
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
      return { ok: false, code: "INVALID_THRESHOLD", error: "regression_threshold must be 0-1." };
    }
    const experiment = this.store.latestExperiment(proposal.proposal_id);
    const baseline = input.baseline_value ?? experiment?.baseline_score ?? null;
    const now = this.clock().toISOString();
    let status: ImprovementMonitorCheckRecord["status"] = "inconclusive";
    let detail = "";
    if (baseline === null) {
      detail = "No baseline value is available for this application.";
    } else if (input.sample_size < MONITOR_MIN_SAMPLE_SIZE) {
      detail = `Only ${input.sample_size} post-apply samples; at least ${MONITOR_MIN_SAMPLE_SIZE} are required.`;
    } else if (input.observed_value < baseline * (1 - threshold)) {
      status = "regressed";
      detail = `Observed ${input.observed_value} is below baseline ${baseline} beyond the ${threshold} threshold (n=${input.sample_size}).`;
    } else {
      status = "passed";
      detail = `Observed ${input.observed_value} meets baseline ${baseline} within the ${threshold} threshold (n=${input.sample_size}).`;
    }
    const check = this.store.createMonitorCheck({
      check_id: `check_${crypto.randomUUID()}`,
      application_id: applicationId,
      owner_id: ctx.owner_id,
      metric_key: metricKey,
      baseline_value: baseline,
      observed_value: input.observed_value,
      sample_size: input.sample_size,
      status,
      detail: input.detail?.trim().slice(0, 2_000) || detail,
      checked_at: now,
    });
    let currentApplication =
      this.store.updateApplicationMonitor(
        applicationId,
        ctx.owner_id,
        status === "passed" ? "verified" : status === "regressed" ? "regressed" : "monitoring",
      ) ?? application;
    let currentProposal = proposal;
    let rolledBack = false;
    let ownerNotified = false;
    if (status === "regressed") {
      if (application.auto_rollback_on_regression) {
        const rollback = this.performRollback(
          ctx,
          currentApplication,
          currentProposal,
          "Automatic rollback: post-apply regression crossed the pre-approved threshold.",
        );
        currentApplication = rollback.application;
        currentProposal = rollback.proposal;
        rolledBack = true;
      } else {
        ownerNotified = true;
      }
    }
    this.audit(ctx, "improvement.monitor.checked", status === "regressed" ? "failure" : "success", {
      application_id: applicationId,
      proposal_id: proposal.proposal_id,
      check_id: check.check_id,
      metric_key: metricKey,
      status,
      baseline_value: baseline,
      observed_value: input.observed_value,
      sample_size: input.sample_size,
      rolled_back: rolledBack,
      owner_notified: ownerNotified,
    });
    return {
      ok: true,
      data: {
        check,
        application: currentApplication,
        proposal: currentProposal,
        rolled_back: rolledBack,
        owner_notified: ownerNotified,
      },
    };
  }

  listMonitorChecks(applicationId: string, ownerId: string): ImprovementMonitorCheckRecord[] {
    return this.store.listMonitorChecks(applicationId, ownerId);
  }

  listReviews(proposalId: string, ownerId: string): ImprovementReviewRecord[] {
    return this.store.listReviews(proposalId, ownerId);
  }

  rollback(
    ctx: ImprovementContext,
    applicationId: string,
    reason: string,
  ): ImprovementOutcome<{ application: ChangeApplicationRecord }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_EXCLUSIVE_ACTION_DENIED",
        error: "Only an authenticated owner can roll back a change.",
      };
    }
    const application = this.store.getApplication(applicationId, ctx.owner_id);
    if (!application) {
      return { ok: false, code: "APPLICATION_NOT_FOUND", error: "Application was not found." };
    }
    if (application.status === "rolled_back") {
      return {
        ok: false,
        code: "APPLICATION_ALREADY_ROLLED_BACK",
        error: "This application is already rolled back.",
      };
    }
    const proposal = this.store.getProposal(application.proposal_id, ctx.owner_id);
    if (!proposal) {
      return { ok: false, code: "PROPOSAL_NOT_FOUND", error: "The linked proposal was not found." };
    }
    const result = this.performRollback(
      ctx,
      application,
      proposal,
      reason.trim() || "Owner rollback.",
    );
    return { ok: true, data: { application: result.application } };
  }

  list(ownerId: string) {
    return this.store.listProposals(ownerId);
  }

  experiments(proposalId: string) {
    return this.store.listExperiments(proposalId);
  }

  private findStandingPolicy(
    ownerId: string,
    proposal: ImprovementProposalRecord,
  ): ImprovementStandingPolicyRecord | null {
    if (proposal.risk_level !== "low") return null;
    if (SENSITIVE_CHANGE_CLASSES.has(proposal.change_class)) return null;
    const now = this.clock().getTime();
    return (
      this.store
        .listStandingPolicies(ownerId)
        .find(
          (policy) =>
            policy.enabled &&
            policy.applications_used < policy.max_applications &&
            policy.change_classes.includes(proposal.change_class) &&
            (policy.expires_at === null || Date.parse(policy.expires_at) > now),
        ) ?? null
    );
  }

  private performRollback(
    ctx: ImprovementContext,
    application: ChangeApplicationRecord,
    proposal: ImprovementProposalRecord,
    reason: string,
  ): { application: ChangeApplicationRecord; proposal: ImprovementProposalRecord } {
    this.store.createRollback({
      rollback_id: `rollback_${crypto.randomUUID()}`,
      application_id: application.application_id,
      reason,
      actor_id: ctx.actor.id,
      created_at: this.clock().toISOString(),
    });
    const updatedApplication =
      this.store.updateApplicationStatus(application.application_id, ctx.owner_id, "rolled_back") ??
      application;
    const updatedProposal =
      this.store.updateProposalStatus(
        proposal.proposal_id,
        ctx.owner_id,
        "rolled_back",
        this.clock().toISOString(),
      ) ?? proposal;
    this.audit(ctx, "improvement.change.rolled_back", "success", {
      application_id: application.application_id,
      proposal_id: proposal.proposal_id,
      reason,
    });
    return { application: updatedApplication, proposal: updatedProposal };
  }

  private audit(
    ctx: ImprovementContext,
    eventType: string,
    outcome: "success" | "failure" | "pending",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "governance",
      resource_id: String(metadata.proposal_id ?? metadata.application_id ?? "improvement"),
      action: "improvement:apply",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
