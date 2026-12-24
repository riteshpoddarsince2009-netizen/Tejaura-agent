import type { PolicyActor } from '../../core/policy/index.ts';

export const CONTEXT_SCOPES = [
  'owner',
  'company',
  'business',
  'project',
  'conversation',
  'mission',
  'task',
  'research',
  'agent',
  'decision',
  'lesson',
] as const;

export type ContextScope = (typeof CONTEXT_SCOPES)[number];

export const MEMORY_CATEGORIES = [
  'owner',
  'project',
  'business',
  'conversation',
  'operational',
  'rules',
] as const;

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_VERIFICATION_STATUSES = [
  'confirmed',
  'observed',
  'uncertain',
] as const;

export type MemoryVerificationStatus =
  (typeof MEMORY_VERIFICATION_STATUSES)[number];

export const CONTEXT_SENSITIVITIES = [
  'public',
  'internal',
  'confidential',
  'restricted',
] as const;

export type ContextSensitivity = (typeof CONTEXT_SENSITIVITIES)[number];

export const MEMORY_AUTHORITIES = [
  'owner_confirmed',
  'experimentally_verified',
  'externally_sourced',
  'agent_observed',
  'unverified',
] as const;

export type MemoryAuthority = (typeof MEMORY_AUTHORITIES)[number];

export const RETRIEVAL_STRATEGIES = [
  'auto',
  'keyword',
  'semantic',
  'hybrid',
  'recent',
] as const;

export type RetrievalStrategy = (typeof RETRIEVAL_STRATEGIES)[number];

export const MEMORY_CLASSES = [
  'owner',
  'business',
  'project',
  'conversation',
  'mission',
  'agent',
  'research',
  'learning',
] as const;

export type MemoryClass = (typeof MEMORY_CLASSES)[number];

export const CONTEXT_MEMORY_ACCESS_LEVELS = [
  'none',
  'task',
  'project',
  'department',
  'company',
  'owner',
] as const;

export type ContextMemoryAccess =
  (typeof CONTEXT_MEMORY_ACCESS_LEVELS)[number];

export interface ContextEntryRecord {
  entry_id: string;
  owner_id: string;
  scope: ContextScope;
  project_id: string | null;
  mission_id: string | null;
  conversation_id: string | null;
  agent_id: string | null;
  title: string;
  content: string;
  tags: string[];
  sensitivity: ContextSensitivity;
  source: string;
  source_reference: string | null;
  authority: MemoryAuthority;
  confidence: number;
  memory_category: MemoryCategory;
  verification_status: MemoryVerificationStatus;
  superseded_by: string | null;
  expires_at: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface ContextWriteInput {
  scope: ContextScope;
  title: string;
  content: string;
  tags?: string[];
  project_id?: string | null;
  mission_id?: string | null;
  conversation_id?: string | null;
  agent_id?: string | null;
  sensitivity?: ContextSensitivity;
  source?: string;
  source_reference?: string | null;
  authority?: MemoryAuthority;
  confidence?: number;
  memory_category?: MemoryCategory;
  verification_status?: MemoryVerificationStatus;
  superseded_by?: string | null;
  expires_at?: string | null;
}

export interface ContextUpdateInput {
  entry_id: string;
  expected_version?: number;
  title?: string;
  content?: string;
  tags?: string[];
  sensitivity?: ContextSensitivity;
  source_reference?: string | null;
  authority?: MemoryAuthority;
  confidence?: number;
  memory_category?: MemoryCategory;
  verification_status?: MemoryVerificationStatus;
  superseded_by?: string | null;
  expires_at?: string | null;
}

export interface ContextRetrievalOptions {
  query: string;
  project_id?: string | null;
  mission_id?: string | null;
  conversation_id?: string | null;
  agent_id?: string | null;
  scopes?: ContextScope[];
  categories?: MemoryCategory[];
  authorities?: MemoryAuthority[];
  strategy?: RetrievalStrategy;
  memory_access?: ContextMemoryAccess;
  min_confidence?: number;
  fresh_within_days?: number;
  limit?: number;
  max_chars?: number;
  include_restricted?: boolean;
  include_observed?: boolean;
}

export interface ContextRetrievalTraceEntry {
  entry_id: string;
  title: string;
  scope: ContextScope;
  memory_category: MemoryCategory;
  memory_class: MemoryClass;
  authority: MemoryAuthority;
  verification_status: MemoryVerificationStatus;
  source: string;
  source_reference: string | null;
  confidence: number;
  freshness_days: number | null;
  lexical_score: number;
  semantic_score: number;
  authority_score: number;
  recency_score: number;
  final_score: number;
  selected: boolean;
  excluded_reason: string | null;
}

export interface ContextRetrievalTrace {
  query: string;
  strategy: Exclude<RetrievalStrategy, 'auto'>;
  candidate_count: number;
  selected_count: number;
  entries: ContextRetrievalTraceEntry[];
}

export interface ContextSelection {
  entries: ContextEntryRecord[];
  total_chars: number;
  truncated: boolean;
  excluded: Array<{ entry_id: string; reason: string }>;
  embedding_model?: string;
  semantic?: boolean;
  strategy?: Exclude<RetrievalStrategy, 'auto'>;
  trace?: ContextRetrievalTrace;
}

export interface ContextEntryVersionRecord {
  entry_id: string;
  owner_id: string;
  version: number;
  title: string;
  content: string;
  tags: string[];
  sensitivity: ContextSensitivity;
  source: string;
  source_reference: string | null;
  authority: MemoryAuthority;
  confidence: number;
  memory_category: MemoryCategory;
  verification_status: MemoryVerificationStatus;
  superseded_by: string | null;
  expires_at: string | null;
  changed_by: string;
  change_type: 'created' | 'updated' | 'archived' | 'consolidated';
  change_reason: string | null;
  created_at: string;
}

export interface ContextEmbeddingRecord {
  entry_id: string;
  owner_id: string;
  model_id: string;
  dimensions: number;
  vector: number[];
  content_hash: string;
  created_at: string;
  updated_at: string;
}

export interface ContextEmbeddingStatus {
  active_model: string;
  local_model: string;
  dimensions: number;
  remote_configured: boolean;
  indexed_entries: number;
  total_entries: number;
}

export interface ContextServiceContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
  memory_access?: ContextMemoryAccess;
}

export interface ContextConsolidationOptions {
  dry_run?: boolean;
  now?: string;
  ttl_days?: Partial<Record<ContextScope, number>>;
}

export interface ContextConsolidationResult {
  scanned: number;
  expired: number;
  merged: number;
  duplicate_groups: number;
  retained: number;
  consolidated_at: string;
  dry_run: boolean;
}

export interface ContextProjectionOptions {
  workspace_root?: string;
}

export interface ContextProjectionResult {
  memory_path: string;
  user_path: string;
  memory_entries: number;
  user_entries: number;
  skipped_entries: number;
  generated_at: string;
}
