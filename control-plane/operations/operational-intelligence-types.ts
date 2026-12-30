import type { HealthCheckRecord, IncidentRecord } from "./health-service.ts";

export type OperationalSeverity = "low" | "medium" | "high" | "critical";
export type OperationalClassification = "confirmed" | "suspected";
export type OperationalFindingStatus = "open" | "acknowledged" | "resolved";

export interface OperationalTaskSignal {
  task_id: string;
  project_id: string;
  agent_id: string;
  department: string;
  action: string;
  status: string;
  title: string;
  error_code: string | null;
  error_message: string | null;
  retry_count: number;
  max_retries: number;
  correlation_id: string;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  model_ids: string[];
}

export interface OperationalMissionSignal {
  mission_id: string;
  status: string;
  objective: string;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface OperationalAgentSignal {
  agent_id: string;
  status: string;
  health: string;
  current_task_id: string | null;
  tasks_completed: number;
  tasks_failed: number;
  last_heartbeat_at: string | null;
}

export interface OperationalModelSignal {
  model_id: string;
  provider_id: string | null;
  health: string;
  circuit_state: string | null;
  consecutive_failures: number;
  latency_ms: number | null;
  last_error: string | null;
  available: boolean;
}

export interface OperationalSkillSignal {
  skill_id: string;
  name: string;
  status: string;
  run_count: number;
  failure_count: number;
  denied_count: number;
  last_run_at: string | null;
}

export interface OperationalMemorySignal {
  entry_count: number;
  retrieval_samples: number;
  latency_p50_ms: number | null;
  latency_p95_ms: number | null;
  last_retrieval_at: string | null;
  degraded: boolean;
}

export interface OperationalInteropSignal {
  failed_messages: number;
  blocked_messages: number;
  pending_acknowledgements: number;
  conflicts: number;
  last_failure_at: string | null;
}

export interface OperationalApprovalSignal {
  pending_count: number;
  oldest_pending_at: string | null;
}

export interface OperationalRecoverySignal {
  recent_actions: number;
  failed_actions: number;
  last_failure_at: string | null;
}

export interface OperationalSecuritySignal {
  failed_events: number;
  redaction_failures: number;
  last_event_at: string | null;
}

export interface OperationalSchedulerSignal {
  expected: boolean;
  last_tick_at: string | null;
  last_error: string | null;
  enabled_schedules: number;
}

export interface OperationalStorageSignal {
  db_bytes: number;
  integrity: "ok" | "failed" | "unknown";
  free_bytes: number | null;
  total_bytes: number | null;
}

export interface OperationalResourceSignal {
  cpu_percent: number | null;
  memory_percent: number | null;
  memory_rss_bytes: number;
  heap_used_bytes: number;
  load_average_1m: number | null;
  disk_percent: number | null;
  gpu: {
    available: boolean;
    utilisation_percent: number | null;
    memory_percent: number | null;
    source: string;
  };
  external_cost: {
    measured: boolean;
    cost_usd: number | null;
    source: string;
  };
}

export interface OperationalSignalSnapshot {
  owner_id: string;
  captured_at: string;
  health: HealthCheckRecord[];
  incidents: IncidentRecord[];
  tasks: OperationalTaskSignal[];
  missions: OperationalMissionSignal[];
  agents: OperationalAgentSignal[];
  models: OperationalModelSignal[];
  skills: OperationalSkillSignal[];
  memory: OperationalMemorySignal;
  interop: OperationalInteropSignal;
  approvals: OperationalApprovalSignal;
  recovery: OperationalRecoverySignal;
  security: OperationalSecuritySignal;
  scheduler: OperationalSchedulerSignal;
  storage: OperationalStorageSignal;
  resources: OperationalResourceSignal;
}

export interface OperationalFindingRecord {
  finding_id: string;
  owner_id: string;
  dedup_key: string;
  category: string;
  severity: OperationalSeverity;
  classification: OperationalClassification;
  status: OperationalFindingStatus;
  title: string;
  detail: string;
  evidence: string[];
  recommendation: string;
  confidence: number;
  first_seen_at: string;
  last_seen_at: string;
  occurrences: number;
  resolved_at: string | null;
  updated_at: string;
}

export interface OperationalAlertRule {
  rule_id: string;
  enabled: boolean;
  severity: OperationalSeverity;
  thresholds: Record<string, number | string | boolean>;
  updated_at: string;
}

export interface OperationalIntelligenceSummary {
  captured_at: string;
  status: "healthy" | "attention" | "degraded" | "critical" | "unknown";
  confirmed: number;
  suspected: number;
  open: number;
  acknowledged: number;
  by_severity: Record<OperationalSeverity, number>;
  top_findings: OperationalFindingRecord[];
  resources: OperationalResourceSignal;
  storage: OperationalStorageSignal;
  scheduler: OperationalSchedulerSignal;
  latest_evaluation_at: string | null;
}
