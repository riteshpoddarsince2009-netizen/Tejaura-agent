import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  DecisionOptionRecord,
  DecisionOutcomeRecord,
  DecisionRecord,
  DecisionStatus,
  DecisionStore,
  DecisionView,
} from "./decision-types.ts";

function decisionFromRow(row: Record<string, unknown>): DecisionRecord {
  return {
    decision_id: String(row.decision_id),
    owner_id: String(row.owner_id),
    question: String(row.question),
    status: String(row.status) as DecisionStatus,
    reversibility: String(row.reversibility) as DecisionRecord["reversibility"],
    recommendation_option_id: row.recommendation_option_id
      ? String(row.recommendation_option_id)
      : null,
    single_option_reason: row.single_option_reason ? String(row.single_option_reason) : null,
    estimated_cost_usd: Number(row.estimated_cost_usd),
    decided_option_id: row.decided_option_id ? String(row.decided_option_id) : null,
    decided_by: row.decided_by ? String(row.decided_by) : null,
    decided_at: row.decided_at ? String(row.decided_at) : null,
    correction_of: row.correction_of ? String(row.correction_of) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function optionFromRow(row: Record<string, unknown>): DecisionOptionRecord {
  return {
    option_id: String(row.option_id),
    decision_id: String(row.decision_id),
    label: String(row.label),
    description: String(row.description),
    expected_impact: String(row.expected_impact),
    cost_usd: Number(row.cost_usd),
    confidence: Number(row.confidence),
    evidence_refs: JSON.parse(String(row.evidence_refs_json)) as string[],
    created_at: String(row.created_at),
  };
}

function outcomeFromRow(row: Record<string, unknown>): DecisionOutcomeRecord {
  return {
    outcome_id: String(row.outcome_id),
    decision_id: String(row.decision_id),
    observed_impact: String(row.observed_impact),
    actual_cost_usd: Number(row.actual_cost_usd),
    evidence_refs: JSON.parse(String(row.evidence_refs_json)) as string[],
    notes: String(row.notes),
    success: Number(row.success) === 1,
    recorded_at: String(row.recorded_at),
  };
}

export class SqliteDecisionStore implements DecisionStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    if (!options.dbPath || options.dbPath.includes("\0")) {
      throw new Error("Decision store requires a safe database path.");
    }
    this.db = new DatabaseSync(options.dbPath);
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  create(decision: DecisionRecord, options: DecisionOptionRecord[]): DecisionView {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO decisions
            (decision_id, owner_id, question, status, reversibility, recommendation_option_id,
             single_option_reason, estimated_cost_usd, decided_option_id, decided_by, decided_at,
             correction_of, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          decision.decision_id,
          decision.owner_id,
          decision.question,
          decision.status,
          decision.reversibility,
          decision.recommendation_option_id,
          decision.single_option_reason,
          decision.estimated_cost_usd,
          decision.decided_option_id,
          decision.decided_by,
          decision.decided_at,
          decision.correction_of,
          decision.created_at,
          decision.updated_at,
        );
      const insertOption = this.db.prepare(
        `INSERT INTO decision_options
          (option_id, decision_id, label, description, expected_impact, cost_usd, confidence,
           evidence_refs_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const option of options) {
        insertOption.run(
          option.option_id,
          option.decision_id,
          option.label,
          option.description,
          option.expected_impact,
          option.cost_usd,
          option.confidence,
          JSON.stringify(option.evidence_refs),
          option.created_at,
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.get(decision.decision_id, decision.owner_id)!;
  }

  get(decisionId: string, ownerId: string): DecisionView | null {
    const row = this.db
      .prepare("SELECT * FROM decisions WHERE decision_id = ? AND owner_id = ?")
      .get(decisionId, ownerId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const decision = decisionFromRow(row);
    return {
      ...decision,
      options: this.listOptions(decisionId),
      outcomes: this.listOutcomes(decisionId),
    };
  }

  list(ownerId: string, status?: DecisionStatus): DecisionView[] {
    const rows = status
      ? (this.db
          .prepare(
            "SELECT * FROM decisions WHERE owner_id = ? AND status = ? ORDER BY created_at DESC",
          )
          .all(ownerId, status) as Record<string, unknown>[])
      : (this.db
          .prepare("SELECT * FROM decisions WHERE owner_id = ? ORDER BY created_at DESC")
          .all(ownerId) as Record<string, unknown>[]);
    return rows.map((row) => {
      const decision = decisionFromRow(row);
      return {
        ...decision,
        options: this.listOptions(decision.decision_id),
        outcomes: this.listOutcomes(decision.decision_id),
      };
    });
  }

  private listOptions(decisionId: string): DecisionOptionRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM decision_options WHERE decision_id = ? ORDER BY rowid ASC")
      .all(decisionId) as Record<string, unknown>[];
    return rows.map(optionFromRow);
  }

  decide(input: {
    decisionId: string;
    ownerId: string;
    optionId: string;
    decidedBy: string;
    decidedAt: string;
  }): DecisionView | null {
    const result = this.db
      .prepare(
        `UPDATE decisions
         SET status = 'decided', decided_option_id = ?, decided_by = ?, decided_at = ?, updated_at = ?
         WHERE decision_id = ? AND owner_id = ? AND status = 'proposed'`,
      )
      .run(
        input.optionId,
        input.decidedBy,
        input.decidedAt,
        input.decidedAt,
        input.decisionId,
        input.ownerId,
      );
    if (Number(result.changes) === 0) return null;
    return this.get(input.decisionId, input.ownerId);
  }

  supersede(decisionId: string, ownerId: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE decisions SET status = 'superseded', updated_at = ?
         WHERE decision_id = ? AND owner_id = ? AND status = 'proposed'`,
      )
      .run(updatedAt, decisionId, ownerId);
  }

  recordOutcome(outcome: DecisionOutcomeRecord): DecisionOutcomeRecord {
    this.db
      .prepare(
        `INSERT INTO decision_outcomes
          (outcome_id, decision_id, observed_impact, actual_cost_usd, evidence_refs_json, notes,
           success, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        outcome.outcome_id,
        outcome.decision_id,
        outcome.observed_impact,
        outcome.actual_cost_usd,
        JSON.stringify(outcome.evidence_refs),
        outcome.notes,
        outcome.success ? 1 : 0,
        outcome.recorded_at,
      );
    return outcome;
  }

  listOutcomes(decisionId: string): DecisionOutcomeRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM decision_outcomes WHERE decision_id = ? ORDER BY recorded_at DESC")
      .all(decisionId) as Record<string, unknown>[];
    return rows.map(outcomeFromRow);
  }
}
