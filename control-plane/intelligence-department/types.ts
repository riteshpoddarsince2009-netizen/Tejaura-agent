import type { PolicyActor } from "../../core/policy/index.ts";

export const INTELLIGENCE_DEPARTMENT_ID = "intelligence_strategy" as const;

export const CIO_AUTHORITY_CONFIG = Object.freeze({
  authority: "department-plus" as const,
  coordination: "parallel-only" as const,
  final_reporting: "ceo" as const,
});

export type IntelligenceAgentId =
  | "chief_intelligence_officer"
  | "strategic_planning"
  | "business_intelligence"
  | "opportunity_research"
  | "market_research"
  | "competitive_analysis"
  | "continuous_learning";

export type IntelligenceAgentCode =
  | "INT-001"
  | "INT-002"
  | "INT-003"
  | "INT-004"
  | "INT-005"
  | "INT-006"
  | "INT-007";

export type DepartmentAgentLifecycleState =
  | "registered"
  | "configured"
  | "available"
  | "assigned"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "disabled";

export type DepartmentExecutionState =
  | "IDLE"
  | "QUEUED"
  | "RUNNING"
  | "PAUSED"
  | "WAITING_FOR_APPROVAL"
  | "REVIEW"
  | "COMPLETED"
  | "FAILED"
  | "BLOCKED"
  | "CANCELLED";

export type ExecutionMode = "deterministic" | "model_assisted" | "hybrid_validated";

export type IntelligenceBlockerCode =
  | "BLOCKED_MODEL_UNAVAILABLE"
  | "MODEL_INFERENCE_FAILED"
  | "MODEL_STRUCTURED_OUTPUT_INVALID"
  | "DATA_CLASS_D_MODEL_BLOCKED"
  | "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED"
  | "BLOCKED_RESEARCH_EGRESS_DENIED"
  | "BLOCKED_RESEARCH_RATE_LIMITED"
  | "BLOCKED_NO_OPPORTUNITY_EVIDENCE"
  | "NO_VERIFIED_PUBLIC_COMPETITORS"
  | "DELIVERABLE_SCHEMA_INVALID"
  | "TASK_INTERRUPTED_ON_RESTART"
  | "BI_MUTATION_FORBIDDEN"
  | "COMPETITIVE_NON_PUBLIC_FORBIDDEN"
  | "OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN"
  | "CONTINUOUS_LEARNING_GOVERNANCE_FORBIDDEN"
  | "AGENT_DISABLED"
  | "MISSION_PAUSED"
  | "MISSION_CANCELLED"
  | "SPECIALIST_TIMEOUT"
  | "SPECIALIST_FAILED";

export type KnowledgeCategory = "working" | "episodic" | "semantic" | "procedural";

export type SourceCredibilityTier =
  | "primary_official"
  | "owner_supplied"
  | "reputable_secondary"
  | "internal_store"
  | "community_anecdotal"
  | "unverified";

export type DataFreshnessStatus = "current" | "aging" | "stale" | "undated";

export interface OpportunityScoringWeights {
  market_demand: number;
  revenue_potential: number;
  feasibility: number;
  competition: number;
  investment_requirements: number;
  scalability: number;
  customer_problem_severity: number;
  strategic_fit: number;
}

export const DEFAULT_OPPORTUNITY_WEIGHTS: OpportunityScoringWeights = Object.freeze({
  market_demand: 0.2,
  revenue_potential: 0.2,
  feasibility: 0.15,
  competition: 0.1,
  investment_requirements: 0.1,
  scalability: 0.1,
  customer_problem_severity: 0.1,
  strategic_fit: 0.05,
});

export interface IntelligenceContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type IntelligenceOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; http_status?: number };

export interface EvidenceRecordInput {
  evidence_id?: string;
  title: string;
  source_url?: string | null;
  source_name?: string;
  source_type?: SourceCredibilityTier;
  source_date?: string | null;
  data_date?: string | null;
  excerpt: string;
  metric_value?: number | null;
  metric_unit?: string | null;
  tags?: string[];
  retrieval_timestamp?: string | null;
  verification_status?: "verified" | "owner_supplied" | "unverified";
  content_hash?: string | null;
}

export interface EvaluatedEvidenceItem {
  evidence_id: string;
  title: string;
  source_url: string | null;
  source_name: string;
  source_type: SourceCredibilityTier;
  source_date: string | null;
  data_date: string | null;
  credibility_score: number;
  freshness_status: DataFreshnessStatus;
  excerpt: string;
  tags: string[];
  notes: string[];
  retrieval_timestamp?: string | null;
  verification_status?: "verified" | "owner_supplied" | "unverified";
  content_hash?: string | null;
}

export interface ExpenseRecordInput {
  amount_usd: number;
  category?: string;
  vendor?: string;
  date?: string;
  verified?: boolean;
  source?: string;
}

export interface OpportunityCandidateInput {
  title: string;
  summary: string;
  target_customers?: string;
  monetization_model?: string;
  estimated_startup_cost_usd?: number | null;
  scores?: Partial<Record<keyof OpportunityScoringWeights, number | null>>;
  evidence_ids?: string[];
  notes?: string;
}

export interface CompetitorInput {
  name: string;
  category?: string;
  source_url?: string | null;
  source_date?: string | null;
  pricing_summary?: string | null;
  strengths?: string[];
  weaknesses?: string[];
  public_reviews_summary?: string | null;
  verified_public?: boolean;
}

export interface ModelTelemetryRecord {
  request_id: string;
  model_id: string;
  runtime_type: string;
  provider_scope: "local";
  latency_ms: number;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
  attempts: number;
  structured_valid: boolean;
  routing_reason?: string | null;
}

export interface TaskLogRecord {
  log_id: string;
  task_id: string;
  mission_id: string;
  owner_id: string;
  level: "info" | "warn" | "error";
  event_type: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface TaskArtifactRecord {
  artifact_id: string;
  mission_id: string;
  task_id: string;
  owner_id: string;
  agent_id: IntelligenceAgentId;
  artifact_type: string;
  schema_version: string;
  validated: boolean;
  validation_errors: string[];
  content: Record<string, unknown>;
  sha256: string;
  created_at: string;
}

export interface PersistedTaskRecord {
  task_id: string;
  mission_id: string;
  owner_id: string;
  agent_id: IntelligenceAgentId;
  agent_code: IntelligenceAgentCode;
  round: number;
  status: string;
  lifecycle_state: DepartmentExecutionState;
  attempt_count: number;
  max_retries: number;
  timeout_ms: number;
  heartbeat_at: string | null;
  lease_owner: string | null;
  approval_id: string | null;
  blocker_code: string | null;
  model_request_id: string | null;
  model_id: string | null;
  execution_mode: ExecutionMode;
  duration_ms: number;
  confidence: number;
  error_code: string | null;
  error_message: string | null;
  queued_at: string | null;
  started_at: string;
  completed_at: string;
}

export interface IntelligenceMissionRequest {
  objective: string;
  project_id?: string | null;
  constraints?: string[];
  free_first?: boolean;
  budget_usd?: number;
  requested_agents?: IntelligenceAgentId[];
  opportunity_weights?: Partial<OpportunityScoringWeights>;
  supplied_evidence?: EvidenceRecordInput[];
  opportunity_candidates?: OpportunityCandidateInput[];
  competitors?: CompetitorInput[];
  expense_records?: ExpenseRecordInput[];
  research_urls?: string[];
  competitor_urls?: string[];
  search_queries?: string[];
  require_live_research?: boolean;
  require_model?: boolean;
  proposed_action?: string | null;
  period_window_days?: number;
  max_concurrency?: number;
  task_timeout_ms?: number;
  /** Test/simulation hooks only used when explicitly supplied by caller */
  simulated_delays_ms?: Partial<Record<IntelligenceAgentId, number>>;
  inject_failure_agents?: Partial<Record<IntelligenceAgentId, string>>;
}

export interface SpecialistTaskEnvelope {
  task_id: string;
  mission_id: string;
  agent_id: IntelligenceAgentId;
  agent_code: IntelligenceAgentCode;
  round: number;
  depends_on_task_ids: string[];
  objective: string;
  constraints: string[];
  free_first: boolean;
  budget_usd: number;
  project_id: string | null;
  correlation_id: string;
  opportunity_weights: OpportunityScoringWeights;
  supplied_evidence: EvidenceRecordInput[];
  opportunity_candidates: OpportunityCandidateInput[];
  competitors: CompetitorInput[];
  expense_records?: ExpenseRecordInput[];
  research_urls?: string[];
  competitor_urls?: string[];
  search_queries?: string[];
  require_live_research?: boolean;
  require_model?: boolean;
  proposed_action: string | null;
  period_window_days: number;
  upstream_results: Record<string, SpecialistTaskResult>;
  simulated_delay_ms?: number;
  injected_failure?: string;
}

export interface SpecialistTaskResult {
  task_id: string;
  agent_id: IntelligenceAgentId;
  agent_code: IntelligenceAgentCode;
  agent_name: string;
  status: "completed" | "failed" | "blocked";
  lifecycle_state?: DepartmentExecutionState;
  execution_mode?: ExecutionMode;
  round: number;
  started_at: string;
  completed_at: string;
  duration_ms: number;
  summary: string;
  verified_claims: string[];
  assumptions: string[];
  unknowns_and_gaps: string[];
  risks: string[];
  recommendations: string[];
  evidence: EvaluatedEvidenceItem[];
  confidence: number;
  model_assisted: boolean;
  model_id: string | null;
  model_telemetry?: ModelTelemetryRecord | null;
  validation_passed?: boolean;
  validation_errors?: string[];
  artifact_id?: string | null;
  escalations: EscalationItem[];
  structured_output: Record<string, unknown>;
  error_code?: string | null;
  error_message?: string | null;
}

export interface ConflictFinding {
  conflict_id: string;
  severity: "low" | "medium" | "high";
  topic: string;
  agents_involved: IntelligenceAgentId[];
  description: string;
  resolution_note: string;
}

export interface EscalationItem {
  escalation_id: string;
  reason_code: string;
  title: string;
  target: "ceo" | "human_owner";
  requires_approval: true;
  requested_by_agent_id: IntelligenceAgentId;
  detail: string;
}

export interface KnowledgeEntryRecord {
  entry_id: string;
  owner_id: string;
  mission_id: string | null;
  agent_id: IntelligenceAgentId;
  category: KnowledgeCategory;
  title: string;
  content: string;
  dedupe_hash: string;
  source_date: string | null;
  data_date: string | null;
  freshness_status: DataFreshnessStatus;
  contradicts_entry_id: string | null;
  superseded_by?: string | null;
  evidence_refs?: string[];
  retrieval_tags?: string[];
  confidence: number;
  status: "active" | "stale" | "contradicted" | "archived";
  created_at: string;
  updated_at: string;
}

export interface ParallelDispatchWaveMetrics {
  round: number;
  task_ids: string[];
  agent_ids: IntelligenceAgentId[];
  started_at: string;
  completed_at: string;
  wall_duration_ms: number;
  sum_task_duration_ms: number;
  concurrent_execution_verified: boolean;
}

export interface CioConsolidatedReport {
  mission_id: string;
  owner_id: string;
  department_id: typeof INTELLIGENCE_DEPARTMENT_ID;
  cio_agent_id: "chief_intelligence_officer";
  cio_agent_code: "INT-001";
  authority_config: typeof CIO_AUTHORITY_CONFIG;
  identity_verification: {
    product_name: string;
    creator: string;
    identity_version: string;
    compliant: boolean;
    violations: string[];
  };
  objective: string;
  status: "completed" | "completed_with_warnings" | "blocked" | "failed" | "paused";
  lifecycle_state?: DepartmentExecutionState;
  resume_checkpoint?: {
    completed_round: number;
    next_round: number;
    completed_task_ids: string[];
    paused_at: string;
    request_snapshot: IntelligenceMissionRequest;
  } | null;
  intent_classification: {
    primary_intent: string;
    free_first: boolean;
    budget_usd: number;
    requires_external_market_research: boolean;
    requires_internal_bi: boolean;
    requires_opportunity_scoring: boolean;
    requires_competitor_analysis: boolean;
    requires_strategic_roadmap: boolean;
    requires_learning_curation: boolean;
    out_of_authority_actions_detected: string[];
  };
  selected_agents: IntelligenceAgentId[];
  waves: ParallelDispatchWaveMetrics[];
  specialist_results: SpecialistTaskResult[];
  failed_or_incomplete_tasks: Array<{
    task_id: string;
    agent_id: IntelligenceAgentId;
    status: string;
    error_code: string | null;
    error_message: string | null;
  }>;
  evidence_summary: {
    total_items: number;
    verified_primary_or_internal: number;
    secondary_or_owner: number;
    unverified_or_anecdotal: number;
    stale_items: number;
    missing_data_date_items: number;
    average_credibility: number;
  };
  conflicts: ConflictFinding[];
  escalations: EscalationItem[];
  executive_summary: string;
  verified_findings: string[];
  assumptions: string[];
  unknowns_and_gaps: string[];
  risks: string[];
  recommended_next_actions: string[];
  overall_confidence: number;
  confidence_label: "high" | "moderate" | "low" | "insufficient";
  duration_ms: number;
  created_at: string;
  completed_at: string;
}

export interface AgentPerformanceMetricRecord {
  agent_id: IntelligenceAgentId;
  agent_code: IntelligenceAgentCode;
  total_runs: number;
  completed_runs: number;
  failed_runs: number;
  blocked_runs: number;
  avg_duration_ms: number;
  avg_confidence: number;
  last_run_at: string | null;
  last_status: DepartmentAgentLifecycleState;
  execution_state?: DepartmentExecutionState;
}

export interface DepartmentMissionSummary {
  mission_id: string;
  owner_id: string;
  objective: string;
  status: string;
  overall_confidence: number;
  confidence_label: string;
  selected_agents: IntelligenceAgentId[];
  conflicts_count: number;
  escalations_count: number;
  failed_tasks_count: number;
  duration_ms: number;
  created_at: string;
  completed_at: string;
}
