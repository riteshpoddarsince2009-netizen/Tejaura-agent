import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  ChangeApplicationRecord,
  ExperimentRecord,
  ImprovementMonitorCheckRecord,
  ImprovementProposalRecord,
  ImprovementReviewRecord,
  ImprovementStandingPolicyRecord,
  ImprovementStore,
  RollbackRecord,
} from "./improvement-types.ts";

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Improvement store requires a safe database path.");
  }
  return dbPath;
}

function parseJson<T>(value: unknown, fallback: T): T {
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

function toProposal(row: Record<string, unknown>): ImprovementProposalRecord {
  return {
    proposal_id: String(row.proposal_id),
    owner_id: String(row.owner_id),
    title: String(row.title),
    problem: String(row.problem),
    evidence: parseJson<Array<Record<string, unknown>>>(row.evidence_json, []),
    proposed_change: String(row.proposed_change),
    risk_level: row.risk_level as ImprovementProposalRecord["risk_level"],
    change_class: row.change_class as ImprovementProposalRecord["change_class"],
    status: row.status as ImprovementProposalRecord["status"],
    created_by: String(row.created_by ?? "unknown"),
    dedupe_key:
      row.dedupe_key === null || row.dedupe_key === undefined ? null : String(row.dedupe_key),
    likely_cause: String(row.likely_cause ?? ""),
    test_plan: String(row.test_plan ?? ""),
    rollback_plan: String(row.rollback_plan ?? ""),
    source: String(row.source ?? "manual"),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toExperiment(row: Record<string, unknown>): ExperimentRecord {
  return {
    experiment_id: String(row.experiment_id),
    proposal_id: String(row.proposal_id),
    baseline_score: row.baseline_score === null ? null : Number(row.baseline_score),
    candidate_score: row.candidate_score === null ? null : Number(row.candidate_score),
    sample_size: Number(row.sample_size),
    confidence: row.confidence === null ? null : Number(row.confidence),
    guardrail_regression: Number(row.guardrail_regression) === 1,
    business_kpi_regression: Number(row.business_kpi_regression ?? 0) === 1,
    cases: parseJson<ExperimentRecord["cases"]>(row.cases_json, []),
    result: row.result as ExperimentRecord["result"],
    detail: String(row.detail),
    created_at: String(row.created_at),
  };
}

function toReview(row: Record<string, unknown>): ImprovementReviewRecord {
  return {
    review_id: String(row.review_id),
    proposal_id: String(row.proposal_id),
    owner_id: String(row.owner_id),
    review_type: row.review_type as ImprovementReviewRecord["review_type"],
    reviewer_id: String(row.reviewer_id),
    reviewer_actor_type: String(row.reviewer_actor_type),
    decision: row.decision as ImprovementReviewRecord["decision"],
    reason: String(row.reason),
    artifact_hash: row.artifact_hash === null ? null : String(row.artifact_hash),
    created_at: String(row.created_at),
  };
}

function toStandingPolicy(row: Record<string, unknown>): ImprovementStandingPolicyRecord {
  return {
    policy_id: String(row.policy_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    change_classes: parseJson<ImprovementStandingPolicyRecord["change_classes"]>(
      row.change_classes_json,
      [],
    ),
    max_risk: "low",
    max_applications: Number(row.max_applications),
    applications_used: Number(row.applications_used),
    enabled: Number(row.enabled) === 1,
    created_by: String(row.created_by),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    expires_at: row.expires_at === null ? null : String(row.expires_at),
  };
}

function toMonitorCheck(row: Record<string, unknown>): ImprovementMonitorCheckRecord {
  return {
    check_id: String(row.check_id),
    application_id: String(row.application_id),
    owner_id: String(row.owner_id),
    metric_key: String(row.metric_key),
    baseline_value: row.baseline_value === null ? null : Number(row.baseline_value),
    observed_value: row.observed_value === null ? null : Number(row.observed_value),
    sample_size: Number(row.sample_size),
    status: row.status as ImprovementMonitorCheckRecord["status"],
    detail: String(row.detail),
    checked_at: String(row.checked_at),
  };
}

function toApplication(row: Record<string, unknown>): ChangeApplicationRecord {
  return {
    application_id: String(row.application_id),
    proposal_id: String(row.proposal_id),
    applied_by: String(row.applied_by),
    approved_by: String(row.approved_by),
    standing_policy_id:
      row.standing_policy_id === null || row.standing_policy_id === undefined
        ? null
        : String(row.standing_policy_id),
    artifact_hash:
      row.artifact_hash === null || row.artifact_hash === undefined
        ? null
        : String(row.artifact_hash),
    candidate_artifact:
      row.candidate_artifact_json === null || row.candidate_artifact_json === undefined
        ? null
        : parseJson<Record<string, unknown>>(row.candidate_artifact_json, {}),
    rollback_artifact: parseJson<Record<string, unknown>>(row.rollback_artifact_json, {}),
    monitor_window_hours: Number(row.monitor_window_hours ?? 24),
    auto_rollback_on_regression: Number(row.auto_rollback_on_regression ?? 0) === 1,
    monitor_status: (row.monitor_status ?? "pending") as ChangeApplicationRecord["monitor_status"],
    applied_at: String(row.applied_at),
    status: row.status as ChangeApplicationRecord["status"],
  };
}

export class SqliteImprovementStore implements ImprovementStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createProposal(proposal: ImprovementProposalRecord): ImprovementProposalRecord {
    this.db
      .prepare(
        `INSERT INTO improvement_proposals (
          proposal_id, owner_id, title, problem, evidence_json, proposed_change,
          risk_level, change_class, status, created_by, dedupe_key, likely_cause,
          test_plan, rollback_plan, source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        proposal.proposal_id,
        proposal.owner_id,
        proposal.title,
        proposal.problem,
        JSON.stringify(proposal.evidence),
        proposal.proposed_change,
        proposal.risk_level,
        proposal.change_class,
        proposal.status,
        proposal.created_by,
        proposal.dedupe_key,
        proposal.likely_cause,
        proposal.test_plan,
        proposal.rollback_plan,
        proposal.source,
        proposal.created_at,
        proposal.updated_at,
      );
    return this.getProposal(proposal.proposal_id, proposal.owner_id)!;
  }

  getProposal(proposalId: string, ownerId: string): ImprovementProposalRecord | null {
    const row = this.db
      .prepare("SELECT * FROM improvement_proposals WHERE proposal_id = ? AND owner_id = ?")
      .get(proposalId, ownerId) as Record<string, unknown> | undefined;
    return row ? toProposal(row) : null;
  }

  getProposalByDedupeKey(ownerId: string, dedupeKey: string): ImprovementProposalRecord | null {
    const row = this.db
      .prepare("SELECT * FROM improvement_proposals WHERE owner_id = ? AND dedupe_key = ?")
      .get(ownerId, dedupeKey) as Record<string, unknown> | undefined;
    return row ? toProposal(row) : null;
  }

  listProposals(ownerId: string, limit = 100): ImprovementProposalRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM improvement_proposals WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?",
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toProposal);
  }

  updateProposalStatus(
    proposalId: string,
    ownerId: string,
    status: ImprovementProposalRecord["status"],
    updatedAt: string,
  ): ImprovementProposalRecord | null {
    this.db
      .prepare(
        "UPDATE improvement_proposals SET status = ?, updated_at = ? WHERE proposal_id = ? AND owner_id = ?",
      )
      .run(status, updatedAt, proposalId, ownerId);
    return this.getProposal(proposalId, ownerId);
  }

  createExperiment(experiment: ExperimentRecord): ExperimentRecord {
    this.db
      .prepare(
        `INSERT INTO experiments (
          experiment_id, proposal_id, baseline_score, candidate_score, sample_size,
          confidence, guardrail_regression, business_kpi_regression, cases_json, result,
          detail, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        experiment.experiment_id,
        experiment.proposal_id,
        experiment.baseline_score,
        experiment.candidate_score,
        experiment.sample_size,
        experiment.confidence,
        experiment.guardrail_regression ? 1 : 0,
        experiment.business_kpi_regression ? 1 : 0,
        JSON.stringify(experiment.cases ?? []),
        experiment.result,
        experiment.detail,
        experiment.created_at,
      );
    return experiment;
  }

  latestExperiment(proposalId: string): ExperimentRecord | null {
    const row = this.db
      .prepare("SELECT * FROM experiments WHERE proposal_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(proposalId) as Record<string, unknown> | undefined;
    return row ? toExperiment(row) : null;
  }

  listExperiments(proposalId: string): ExperimentRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM experiments WHERE proposal_id = ? ORDER BY created_at DESC")
      .all(proposalId) as Record<string, unknown>[];
    return rows.map(toExperiment);
  }

  createReview(review: ImprovementReviewRecord): ImprovementReviewRecord {
    this.db
      .prepare(
        `INSERT INTO improvement_reviews (
          review_id, proposal_id, owner_id, review_type, reviewer_id,
          reviewer_actor_type, decision, reason, artifact_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        review.review_id,
        review.proposal_id,
        review.owner_id,
        review.review_type,
        review.reviewer_id,
        review.reviewer_actor_type,
        review.decision,
        review.reason,
        review.artifact_hash,
        review.created_at,
      );
    return review;
  }

  listReviews(proposalId: string, ownerId: string, limit = 100): ImprovementReviewRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM improvement_reviews
         WHERE proposal_id = ? AND owner_id = ?
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(proposalId, ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toReview);
  }

  createStandingPolicy(policy: ImprovementStandingPolicyRecord): ImprovementStandingPolicyRecord {
    this.db
      .prepare(
        `INSERT INTO improvement_standing_policies (
          policy_id, owner_id, name, change_classes_json, max_risk,
          max_applications, applications_used, enabled, created_by,
          created_at, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        policy.policy_id,
        policy.owner_id,
        policy.name,
        JSON.stringify(policy.change_classes),
        policy.max_risk,
        policy.max_applications,
        policy.applications_used,
        policy.enabled ? 1 : 0,
        policy.created_by,
        policy.created_at,
        policy.updated_at,
        policy.expires_at,
      );
    return this.getStandingPolicy(policy.policy_id, policy.owner_id)!;
  }

  getStandingPolicy(policyId: string, ownerId: string): ImprovementStandingPolicyRecord | null {
    const row = this.db
      .prepare("SELECT * FROM improvement_standing_policies WHERE policy_id = ? AND owner_id = ?")
      .get(policyId, ownerId) as Record<string, unknown> | undefined;
    return row ? toStandingPolicy(row) : null;
  }

  listStandingPolicies(ownerId: string, limit = 100): ImprovementStandingPolicyRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM improvement_standing_policies
         WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toStandingPolicy);
  }

  updateStandingPolicy(
    policyId: string,
    ownerId: string,
    patch: { enabled?: boolean; applicationsUsed?: number },
    updatedAt: string,
  ): ImprovementStandingPolicyRecord | null {
    const existing = this.getStandingPolicy(policyId, ownerId);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE improvement_standing_policies
         SET enabled = ?, applications_used = ?, updated_at = ?
         WHERE policy_id = ? AND owner_id = ?`,
      )
      .run(
        patch.enabled === undefined ? (existing.enabled ? 1 : 0) : patch.enabled ? 1 : 0,
        patch.applicationsUsed === undefined ? existing.applications_used : patch.applicationsUsed,
        updatedAt,
        policyId,
        ownerId,
      );
    return this.getStandingPolicy(policyId, ownerId);
  }

  createApplication(application: ChangeApplicationRecord): ChangeApplicationRecord {
    this.db
      .prepare(
        `INSERT INTO change_applications (
          application_id, proposal_id, applied_by, approved_by, standing_policy_id,
          artifact_hash, candidate_artifact_json, rollback_artifact_json,
          monitor_window_hours, auto_rollback_on_regression, monitor_status,
          applied_at, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        application.application_id,
        application.proposal_id,
        application.applied_by,
        application.approved_by,
        application.standing_policy_id,
        application.artifact_hash,
        application.candidate_artifact ? JSON.stringify(application.candidate_artifact) : null,
        JSON.stringify(application.rollback_artifact),
        application.monitor_window_hours,
        application.auto_rollback_on_regression ? 1 : 0,
        application.monitor_status,
        application.applied_at,
        application.status,
      );
    return application;
  }

  getApplication(applicationId: string, ownerId: string): ChangeApplicationRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.* FROM change_applications a
         JOIN improvement_proposals p ON p.proposal_id = a.proposal_id
         WHERE a.application_id = ? AND p.owner_id = ?`,
      )
      .get(applicationId, ownerId) as Record<string, unknown> | undefined;
    return row ? toApplication(row) : null;
  }

  updateApplicationStatus(
    applicationId: string,
    ownerId: string,
    status: ChangeApplicationRecord["status"],
  ): ChangeApplicationRecord | null {
    const existing = this.getApplication(applicationId, ownerId);
    if (!existing) return null;
    this.db
      .prepare("UPDATE change_applications SET status = ? WHERE application_id = ?")
      .run(status, applicationId);
    return this.getApplication(applicationId, ownerId);
  }

  updateApplicationMonitor(
    applicationId: string,
    ownerId: string,
    monitorStatus: ChangeApplicationRecord["monitor_status"],
  ): ChangeApplicationRecord | null {
    const existing = this.getApplication(applicationId, ownerId);
    if (!existing) return null;
    this.db
      .prepare("UPDATE change_applications SET monitor_status = ? WHERE application_id = ?")
      .run(monitorStatus, applicationId);
    return this.getApplication(applicationId, ownerId);
  }

  createRollback(rollback: RollbackRecord): RollbackRecord {
    this.db
      .prepare(
        "INSERT INTO rollbacks (rollback_id, application_id, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(
        rollback.rollback_id,
        rollback.application_id,
        rollback.reason,
        rollback.actor_id,
        rollback.created_at,
      );
    return rollback;
  }

  createMonitorCheck(check: ImprovementMonitorCheckRecord): ImprovementMonitorCheckRecord {
    this.db
      .prepare(
        `INSERT INTO improvement_monitor_checks (
          check_id, application_id, owner_id, metric_key, baseline_value,
          observed_value, sample_size, status, detail, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        check.check_id,
        check.application_id,
        check.owner_id,
        check.metric_key,
        check.baseline_value,
        check.observed_value,
        check.sample_size,
        check.status,
        check.detail,
        check.checked_at,
      );
    return check;
  }

  listMonitorChecks(
    applicationId: string,
    ownerId: string,
    limit = 100,
  ): ImprovementMonitorCheckRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM improvement_monitor_checks
         WHERE application_id = ? AND owner_id = ?
         ORDER BY checked_at DESC LIMIT ?`,
      )
      .all(applicationId, ownerId, Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[];
    return rows.map(toMonitorCheck);
  }
}
