export const WORKBENCH_SESSION_STATUSES = ["active", "paused", "closed"] as const;
export type WorkbenchSessionStatus = (typeof WORKBENCH_SESSION_STATUSES)[number];

export const WORKBENCH_COMMAND_STATUSES = [
  "running",
  "succeeded",
  "failed",
  "cancelled",
  "timed_out",
  "interrupted",
] as const;
export type WorkbenchCommandStatus = (typeof WORKBENCH_COMMAND_STATUSES)[number];

export interface WorkbenchSessionRecord {
  session_id: string;
  owner_id: string;
  project_id: string | null;
  name: string;
  root_path: string;
  status: WorkbenchSessionStatus;
  created_at: string;
  updated_at: string;
}

export interface WorkbenchFileEntry {
  path: string;
  name: string;
  type: "file" | "directory";
  size: number | null;
}

export interface WorkbenchCommandRecord {
  command_id: string;
  session_id: string;
  owner_id: string;
  command: string;
  argv: string[];
  status: WorkbenchCommandStatus;
  exit_code: number | null;
  started_at: string;
  finished_at: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timeout_ms: number | null;
  isolation: "host_process" | "isolated_container";
}

export interface WorkbenchSelectionQuery {
  selector?: string;
  tag?: string;
  element_id?: string;
  classes?: string[];
  text?: string;
}

export interface WorkbenchAiEditResult {
  patch: WorkbenchPatchResult;
  model: {
    name: string;
    runtime_type: string;
    latency_ms: number | null;
    provider_scope: string | null;
    external_transmission: boolean;
    data_class: string | null;
  };
}

export interface WorkbenchSelectionMatch {
  path: string;
  line: number;
  column: number;
  snippet: string;
  reason: "id" | "class" | "selector" | "text";
  score: number;
}

export interface WorkbenchFileSnapshot {
  snapshot_id: string;
  session_id: string;
  path: string;
  content: string | null;
  sha256: string | null;
  created_at: string;
  reason: string;
}

export interface WorkbenchDiff {
  path: string;
  before_sha: string | null;
  after_sha: string | null;
  added: number;
  removed: number;
  snapshot_id: string | null;
}

export interface WorkbenchFileRead {
  path: string;
  content: string;
  sha256: string;
  size: number;
  updated_at: string;
}

export interface WorkbenchEvent {
  event_type:
    | "session.created"
    | "session.updated"
    | "file.written"
    | "file.rolled_back"
    | "command.started"
    | "command.output"
    | "command.finished";
  session_id: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export type WorkbenchEventListener = (event: WorkbenchEvent) => void;

export interface WorkbenchServiceOptions {
  stateDir: string;
  allowedRoots: string[];
  auditLogger?: import("../../core/audit/index.ts").AuditLogger | null;
  clock?: () => Date;
  maxFileBytes?: number;
  maxTreeEntries?: number;
  maxOutputBytes?: number;
  maxSnapshotsPerSession?: number;
  projectsRoot?: string | null;
  defaultCommandTimeoutMs?: number;
  spawn?: typeof import("node:child_process").spawn;
  guard?: WorkbenchGuard;
  commandIsolation?: "host" | "container";
  containerImage?: string;
  dockerCommand?: string[];
  requireIsolation?: boolean;
  modelWorker?: import("../../agents/model-worker/model-worker-types.ts").ModelWorkerClient | null;
  modelName?: string;
  modelTimeoutMs?: number;
}

import type { LifecycleHookPoint } from "../../core/hooks/index.ts";

export interface WorkbenchProject {
  project_id: string;
  name: string;
  root_path: string;
  created_at: string;
}

export interface WorkbenchSnapshotDiff {
  snapshot_id: string;
  path: string;
  before: string | null;
  after: string | null;
  added: number;
  removed: number;
  reason: string;
  created_at: string;
}

export interface WorkbenchGuardDecision {
  allow: boolean;
  reason?: string | null;
  blocked_by?: string | null;
}

export type WorkbenchGuard = (input: {
  point: LifecycleHookPoint;
  toolId: string;
  actorId: string;
  payload: unknown;
}) => WorkbenchGuardDecision;

export interface WorkbenchPatchFile {
  path: string;
  content: string;
  expected_sha256?: string | null;
}

export interface WorkbenchPatchResult {
  transaction_id: string;
  files: WorkbenchDiff[];
  snapshot_ids: string[];
  total_added: number;
  total_removed: number;
}
