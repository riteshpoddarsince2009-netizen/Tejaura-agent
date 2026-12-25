export const INSTINCT_SCOPES = ['project', 'domain', 'global'] as const;
export type InstinctScope = (typeof INSTINCT_SCOPES)[number];

export const INSTINCT_REVIEW_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'decayed',
] as const;
export type InstinctReviewStatus = (typeof INSTINCT_REVIEW_STATUSES)[number];

export interface InstinctRecord {
  instinct_id: string;
  owner_id: string;
  scope: InstinctScope;
  project_id: string | null;
  domain: string;
  pattern: string;
  action: string;
  confidence: number;
  evidence_refs: string[];
  reinforcement_count: number;
  decay_rate: number;
  review_status: InstinctReviewStatus;
  review_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  last_reinforced_at: string;
  created_at: string;
  updated_at: string;
}

export interface RecordInstinctInput {
  owner_id: string;
  scope: InstinctScope;
  project_id?: string | null;
  domain: string;
  pattern: string;
  action: string;
  evidence_refs: string[];
  initial_confidence?: number;
  decay_rate?: number;
}

export interface ReviewInstinctInput {
  instinct_id: string;
  owner_id: string;
  decision: 'approved' | 'rejected';
  reason: string;
  actor_id: string;
}
