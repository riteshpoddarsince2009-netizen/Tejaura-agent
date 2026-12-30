export type BenchmarkRunStatus = "running" | "completed" | "failed";

export type BenchmarkScenarioId =
  | "mission0_success"
  | "mission0_failure"
  | "mission0_interruption"
  | "mission0_recovery"
  | "memory_retrieval";

export interface BenchmarkCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface BenchmarkResourceUsage {
  wall_ms: number;
  cpu_user_ms: number;
  cpu_system_ms: number;
  rss_bytes: number;
  heap_used_bytes: number;
  external_bytes: number;
  output_bytes: number;
  db_bytes: number;
}

export interface BenchmarkPolicyEvidence {
  compliant: boolean;
  checks: BenchmarkCheck[];
  model_calls: number;
  external_transmission: boolean;
  data_classes: string[];
  pending_approvals: number;
  bounded_output: boolean;
}

export interface BenchmarkScenarioEvidence {
  scenario_id: BenchmarkScenarioId;
  scenario_version: string;
  instruction: string;
  project_id: string | null;
  workspace: string | null;
  mission_id: string | null;
  mission_status: string | null;
  mission_error: Record<string, unknown> | null;
  environment: string | null;
  event_count: number;
  step_statuses: Record<string, string>;
  step_errors: Record<string, string | null>;
  qa_verdict: string | null;
  deliverable: {
    path: string | null;
    exists: boolean;
    bytes: number;
    sha256: string | null;
    parsed: boolean;
    read_back_verified: boolean;
  };
  model_calls: Array<{
    request_id: string | null;
    model_name: string;
    prompt_kind: string;
    provider_scope: string | null;
    data_class: string | null;
    latency_ms: number;
  }>;
  recovery: Record<string, unknown> | null;
  checks: BenchmarkCheck[];
  notes: string[];
}

export interface BenchmarkScenarioResult {
  result_id: string;
  run_id: string;
  scenario_id: BenchmarkScenarioId;
  scenario_version: string;
  repeat_index: number;
  expected_outcome: string;
  actual_outcome: string;
  passed: boolean;
  mission_id: string | null;
  mission_status: string | null;
  completion_rate: number | null;
  correctness_score: number | null;
  latency_ms: number;
  resource: BenchmarkResourceUsage;
  policy: BenchmarkPolicyEvidence;
  evidence: BenchmarkScenarioEvidence;
  checks: BenchmarkCheck[];
  error: string | null;
  started_at: string;
  finished_at: string;
  created_at: string;
}

export interface BenchmarkRun {
  run_id: string;
  suite_id: string;
  suite_version: string;
  harness_version: string;
  scenario_hash: string;
  config_hash: string;
  git_commit: string | null;
  package_version: string;
  node_version: string;
  platform: string;
  started_at: string;
  finished_at: string | null;
  status: BenchmarkRunStatus;
  config: Record<string, unknown>;
  environment: Record<string, unknown>;
  metrics: Record<string, unknown>;
  evidence_path: string | null;
  error: string | null;
  created_at: string;
}

export interface BenchmarkConfig {
  suite_id: string;
  suite_version: string;
  harness_version: string;
  repeats: number;
  max_ticks: number;
  owner_id: string;
  model_mode: "scripted_local_fixture";
  live_policy_gates: boolean;
  sandbox_mode: "deterministic_host_handlers";
  scenario_ids: BenchmarkScenarioId[];
}
