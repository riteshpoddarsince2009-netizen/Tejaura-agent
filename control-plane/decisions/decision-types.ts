import type { PolicyActor } from '../../core/policy/index.ts';

export type DecisionReversibility = 'reversible' | 'costly' | 'irreversible';
export type DecisionStatus = 'proposed' | 'decided' | 'superseded';

export interface DecisionOptionInput {
  option_id?: string;
  label: string;
  description?: string;
  expected_impact?: string;
  cost_usd?: number;
  confidence?: number;
  evidence_refs: string[];
}

export interface DecisionOptionRecord {
  option_id: string;
  decision_id: string;
  label: string;
  description: string;
  expected_impact: string;
  cost_usd: number;
  confidence: number;
  evidence_refs: string[];
  created_at: string;
}

export interface DecisionCreateInput {
  question: string;
  options: DecisionOptionInput[];
  reversibility: DecisionReversibility;
  recommendation_option_id?: string | null;
  single_option_reason?: string | null;
  estimated_cost_usd?: number;
  correction_of?: string | null;
}

export interface DecisionRecord {
  decision_id: string;
  owner_id: string;
  question: string;
  status: DecisionStatus;
  reversibility: DecisionReversibility;
  recommendation_option_id: string | null;
  single_option_reason: string | null;
  estimated_cost_usd: number;
  decided_option_id: string | null;
  decided_by: string | null;
  decided_at: string | null;
  correction_of: string | null;
  created_at: string;
  updated_at: string;
}

export interface DecisionView extends DecisionRecord {
  options: DecisionOptionRecord[];
  outcomes: DecisionOutcomeRecord[];
}

export interface DecisionOutcomeInput {
  observed_impact: string;
  actual_cost_usd?: number;
  evidence_refs: string[];
  notes?: string;
  success: boolean;
}

export interface DecisionOutcomeRecord {
  outcome_id: string;
  decision_id: string;
  observed_impact: string;
  actual_cost_usd: number;
  evidence_refs: string[];
  notes: string;
  success: boolean;
  recorded_at: string;
}

export interface DecisionStore {
  close(): void;
  create(decision: DecisionRecord, options: DecisionOptionRecord[]): DecisionView;
  get(decisionId: string, ownerId: string): DecisionView | null;
  list(ownerId: string, status?: DecisionStatus): DecisionView[];
  decide(input: {
    decisionId: string;
    ownerId: string;
    optionId: string;
    decidedBy: string;
    decidedAt: string;
  }): DecisionView | null;
  supersede(decisionId: string, ownerId: string, updatedAt: string): void;
  recordOutcome(outcome: DecisionOutcomeRecord): DecisionOutcomeRecord;
  listOutcomes(decisionId: string): DecisionOutcomeRecord[];
}

export interface DecisionContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type DecisionOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface DecisionDecideInput {
  option_id: string;
  auto?: boolean;
}
