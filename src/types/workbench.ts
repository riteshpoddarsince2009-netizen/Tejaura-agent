export type WorkbenchSessionStatus = 'active' | 'paused' | 'closed';

export type WorkbenchCommandStatus =
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out';

export interface WorkbenchSession {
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
  type: 'file' | 'directory';
  size: number | null;
}

export interface WorkbenchFileRead {
  path: string;
  content: string;
  sha256: string;
  size: number;
  updated_at: string;
}

export interface WorkbenchCommand {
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
  isolation?: 'host_process' | 'isolated_container';
}

export interface WorkbenchSelectionQuery {
  selector?: string;
  tag?: string;
  element_id?: string;
  classes?: string[];
  text?: string;
}

export interface WorkbenchSelectionMatch {
  path: string;
  line: number;
  column: number;
  snippet: string;
  reason: 'id' | 'class' | 'selector' | 'text';
  score: number;
}

export interface WorkbenchSelection extends WorkbenchSelectionQuery {
  selector: string;
  tag: string;
  element_id: string;
  classes: string[];
  text: string;
  rect: { x: number; y: number; width: number; height: number };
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

export interface WorkbenchEvent {
  event_type: string;
  session_id: string;
  payload: Record<string, unknown>;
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

export interface WorkbenchProject {
  project_id: string;
  name: string;
  root_path: string;
  created_at: string;
}
