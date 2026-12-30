import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { ImprovementService, SqliteImprovementStore } from "../improvement/index.ts";

const OWNER = "owner_improvement";
const cleanups: Array<() => void> = [];

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-improvement-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteImprovementStore({ dbPath: path.join(dir, "improvement.db") });
  cleanups.push(() => store.close());
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T17:00:00.000Z"),
    idGenerator: (() => {
      let n = 0;
      return () => `evt_improve_${++n}`;
    })(),
  });
  const service = new ImprovementService({
    store,
    auditLogger,
    clock: () => new Date("2026-11-22T17:00:00.000Z"),
  });
  return { service };
}

const agentCtx = {
  actor: {
    id: "agent_improver",
    type: "agent" as const,
    trusted_autonomy_level: "L3" as const,
    trusted_authenticated: false,
  },
  owner_id: OWNER,
  correlation_id: "corr_improve_agent",
};

const qaAgentCtx = {
  actor: {
    id: "agent_qa",
    type: "agent" as const,
    trusted_autonomy_level: "L3" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_improve_qa",
};

const securityAgentCtx = {
  actor: {
    id: "agent_security",
    type: "agent" as const,
    trusted_autonomy_level: "L3" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_improve_security",
};

const ownerCtx = {
  actor: {
    id: OWNER,
    type: "owner" as const,
    trusted_autonomy_level: "L4" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_improve_owner",
};

const systemCtx = {
  actor: {
    id: "system_monitor",
    type: "system" as const,
    trusted_autonomy_level: "L3" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_improve_monitor",
};

function proposed(
  h: ReturnType<typeof harness>,
  overrides: Partial<{
    title: string;
    problem: string;
    evidence: Array<Record<string, unknown>>;
    proposed_change: string;
    risk_level: "low" | "medium" | "high";
    change_class: "prompt" | "skill" | "cadence" | "config" | "workflow" | "code" | "production";
  }> = {},
) {
  const result = h.service.propose(agentCtx, {
    title: "Improve support routing",
    problem: "Refund threads wait too long.",
    evidence: [{ metric: "support_response_minutes", value: 180 }],
    proposed_change: "Route refund intents directly to the owner queue.",
    risk_level: "medium",
    change_class: "workflow",
    ...overrides,
  });
  if (!result.ok) throw new Error(result.error);
  return result.data.proposal;
}

function passExperiment(h: ReturnType<typeof harness>, proposalId: string) {
  const result = h.service.experiment(agentCtx, proposalId, {
    baseline_score: 0.5,
    candidate_score: 0.7,
    sample_size: 50,
    confidence: 0.99,
    guardrail_regression: false,
  });
  if (!result.ok) throw new Error(result.error);
  return result.data.experiment;
}

function qaApprove(h: ReturnType<typeof harness>, proposalId: string, artifactHash?: string) {
  const result = h.service.review(qaAgentCtx, proposalId, {
    review_type: "qa",
    decision: "approve",
    reason: "Replayed the fixed suite and checked the rollback artifact.",
    artifact_hash: artifactHash,
  });
  if (!result.ok) throw new Error(result.error);
  return result.data.review;
}

describe("Improvement loop", () => {
  it("requires evidence and a real experiment sample", () => {
    const h = harness();
    const noEvidence = h.service.propose(agentCtx, {
      title: "x",
      problem: "y",
      evidence: [],
      proposed_change: "z",
      risk_level: "low",
    });
    assert.equal(noEvidence.ok, false);
    const proposal = proposed(h);
    const small = h.service.experiment(agentCtx, proposal.proposal_id, {
      baseline_score: 0.5,
      candidate_score: 0.7,
      sample_size: 10,
      confidence: 0.99,
      guardrail_regression: false,
    });
    assert.equal(small.ok, false);
    if (small.ok) return;
    assert.equal(small.code, "INSUFFICIENT_SAMPLE");
  });

  it("blocks a candidate that regresses a guardrail", () => {
    const h = harness();
    const proposal = proposed(h);
    const result = h.service.experiment(agentCtx, proposal.proposal_id, {
      baseline_score: 0.5,
      candidate_score: 0.9,
      sample_size: 50,
      confidence: 0.99,
      guardrail_regression: true,
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.data.experiment.result, "failed");
  });

  it("stores the fixed task suite behind an aggregate experiment score", () => {
    const h = harness();
    const proposal = proposed(h);
    const cases = Array.from({ length: 30 }, (_, index) => ({
      case_id: `case_${index + 1}`,
      baseline_score: 0.5,
      candidate_score: 0.7,
    }));
    const result = h.service.evaluate(agentCtx, proposal.proposal_id, {
      cases,
      confidence: 0.99,
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.data.experiment.cases?.length, 30);
    assert.equal(result.data.experiment.cases?.[0]?.case_id, "case_1");
    assert.equal(h.service.experiments(proposal.proposal_id)[0]?.cases?.length, 30);
  });

  it("does not let an agent apply without an owner or standing policy", () => {
    const h = harness();
    const proposal = proposed(h);
    passExperiment(h, proposal.proposal_id);
    qaApprove(h, proposal.proposal_id);
    const denied = h.service.apply(agentCtx, proposal.proposal_id, {
      rollback_artifact: { previous_route: "general" },
    });
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "STANDING_POLICY_REQUIRED");
  });

  it("requires independent QA review, applies with owner approval, then rolls back", () => {
    const h = harness();
    const proposal = proposed(h);
    passExperiment(h, proposal.proposal_id);
    const missingReview = h.service.apply(ownerCtx, proposal.proposal_id, {
      rollback_artifact: { previous_route: "general" },
    });
    assert.equal(missingReview.ok, false);
    if (!missingReview.ok) assert.equal(missingReview.code, "REVIEW_REQUIRED");
    qaApprove(h, proposal.proposal_id);
    const applied = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
    });
    assert.equal(applied.ok, true);
    if (!applied.ok) return;
    assert.equal(applied.data.application.status, "applied");
    assert.equal(applied.data.application.monitor_status, "pending");
    const rolled = h.service.rollback(
      ownerCtx,
      applied.data.application.application_id,
      "Regression.",
    );
    assert.equal(rolled.ok, true);
    if (!rolled.ok) return;
    assert.equal(rolled.data.application.status, "rolled_back");
  });

  it("refuses self-review", () => {
    const h = harness();
    const ownProposal = h.service.propose(ownerCtx, {
      title: "Owner proposal",
      problem: "Owner noticed a gap.",
      evidence: [{ source: "owner_observation" }],
      proposed_change: "Adjust the workflow.",
      risk_level: "low",
    });
    assert.equal(ownProposal.ok, true);
    if (!ownProposal.ok) return;
    const review = h.service.review(ownerCtx, ownProposal.data.proposal.proposal_id, {
      review_type: "owner",
      decision: "approve",
      reason: "Self approval attempt.",
    });
    assert.equal(review.ok, false);
    if (review.ok) return;
    assert.equal(review.code, "REVIEWER_NOT_INDEPENDENT");
  });

  it("lets a security rejection block an otherwise approved change", () => {
    const h = harness();
    const proposal = proposed(h);
    passExperiment(h, proposal.proposal_id);
    qaApprove(h, proposal.proposal_id);
    const security = h.service.review(securityAgentCtx, proposal.proposal_id, {
      review_type: "security",
      decision: "reject",
      reason: "The new route widens access to customer records.",
    });
    assert.equal(security.ok, true);
    const applied = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
    });
    assert.equal(applied.ok, false);
    if (applied.ok) return;
    assert.equal(applied.code, "SECURITY_REVIEW_BLOCKED");
  });

  it("requires an owner review for sensitive change classes", () => {
    const h = harness();
    const proposal = proposed(h, {
      title: "Change production routing",
      change_class: "production",
      risk_level: "medium",
    });
    passExperiment(h, proposal.proposal_id);
    qaApprove(h, proposal.proposal_id);
    const blocked = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
    });
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, "OWNER_REVIEW_REQUIRED");
    const ownerReview = h.service.review(ownerCtx, proposal.proposal_id, {
      review_type: "owner",
      decision: "approve",
      reason: "I accept the production change and its rollback plan.",
    });
    assert.equal(ownerReview.ok, true);
    const applied = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
    });
    assert.equal(applied.ok, true);
  });

  it("allows a low-risk config change under a bounded standing policy", () => {
    const h = harness();
    const policy = h.service.createStandingPolicy(ownerCtx, {
      name: "Low-risk config tuning",
      change_classes: ["config"],
      max_applications: 1,
    });
    assert.equal(policy.ok, true);
    if (!policy.ok) return;
    const first = proposed(h, {
      title: "Tune retry budget",
      problem: "Retries are too generous.",
      proposed_change: "Lower the retry budget.",
      risk_level: "low",
      change_class: "config",
    });
    passExperiment(h, first.proposal_id);
    qaApprove(h, first.proposal_id);
    const applied = h.service.apply(agentCtx, first.proposal_id, {
      rollback_artifact: { retry_budget: 3 },
    });
    assert.equal(applied.ok, true);
    if (!applied.ok) return;
    assert.equal(
      applied.data.application.approved_by,
      `standing_policy:${policy.data.policy.policy_id}`,
    );
    const second = proposed(h, {
      title: "Tune another config",
      problem: "A second config gap.",
      proposed_change: "Change the second config.",
      risk_level: "low",
      change_class: "config",
    });
    passExperiment(h, second.proposal_id);
    qaApprove(h, second.proposal_id);
    const exhausted = h.service.apply(agentCtx, second.proposal_id, {
      rollback_artifact: { config: "old" },
    });
    assert.equal(exhausted.ok, false);
    if (exhausted.ok) return;
    assert.equal(exhausted.code, "STANDING_POLICY_REQUIRED");
  });

  it("binds apply to the artifact hash reviewed by QA", () => {
    const h = harness();
    const proposal = proposed(h);
    passExperiment(h, proposal.proposal_id);
    const reviewedHash = "a".repeat(64);
    qaApprove(h, proposal.proposal_id, reviewedHash);
    const noHash = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
    });
    assert.equal(noHash.ok, false);
    if (!noHash.ok) assert.equal(noHash.code, "ARTIFACT_HASH_REQUIRED");
    const mismatch = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
      candidate_hash: "b".repeat(64),
    });
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.code, "REVIEWED_ARTIFACT_MISMATCH");
    const applied = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
      candidate_hash: reviewedHash,
    });
    assert.equal(applied.ok, true);
  });

  it("auto-rolls back a post-apply regression and alerts when auto-rollback is off", () => {
    const h = harness();
    const proposal = proposed(h);
    passExperiment(h, proposal.proposal_id);
    qaApprove(h, proposal.proposal_id);
    const applied = h.service.apply(ownerCtx, proposal.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
      auto_rollback_on_regression: true,
    });
    assert.equal(applied.ok, true);
    if (!applied.ok) return;
    const check = h.service.monitor(systemCtx, applied.data.application.application_id, {
      metric_key: "support_response_minutes",
      observed_value: 0.1,
      sample_size: 20,
    });
    assert.equal(check.ok, true);
    if (!check.ok) return;
    assert.equal(check.data.check.status, "regressed");
    assert.equal(check.data.rolled_back, true);
    assert.equal(check.data.application.status, "rolled_back");
    assert.equal(check.data.proposal.status, "rolled_back");

    const second = proposed(h);
    passExperiment(h, second.proposal_id);
    qaApprove(h, second.proposal_id);
    const secondApplied = h.service.apply(ownerCtx, second.proposal_id, {
      approved_by: OWNER,
      rollback_artifact: { previous_route: "general" },
      auto_rollback_on_regression: false,
    });
    assert.equal(secondApplied.ok, true);
    if (!secondApplied.ok) return;
    const alert = h.service.monitor(systemCtx, secondApplied.data.application.application_id, {
      metric_key: "support_response_minutes",
      observed_value: 0.1,
      sample_size: 20,
    });
    assert.equal(alert.ok, true);
    if (!alert.ok) return;
    assert.equal(alert.data.rolled_back, false);
    assert.equal(alert.data.owner_notified, true);
    assert.equal(alert.data.application.monitor_status, "regressed");
    assert.equal(alert.data.application.status, "applied");
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
