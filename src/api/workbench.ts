import { apiRequestWithMeta } from './client.ts';
import type {
  WorkbenchCommand,
  WorkbenchDiff,
  WorkbenchFileEntry,
  WorkbenchFileRead,
  WorkbenchFileSnapshot,
  WorkbenchSession,
  WorkbenchSnapshotDiff,
  WorkbenchProject,
  WorkbenchSelectionMatch,
  WorkbenchSelectionQuery,
  RepositoryContextBundle,
  WorkbenchPatchFile,
  WorkbenchPatchResult,
  WorkbenchAiEditResult,
} from '../types/workbench.ts';

const BASE = '/api/v1/workbench';

export async function listWorkbenchSessions(): Promise<WorkbenchSession[]> {
  const res = await apiRequestWithMeta<{ ok: true; sessions: WorkbenchSession[] }>(
    `${BASE}/sessions`,
  );
  return res.data.sessions;
}

export async function createWorkbenchSession(input: {
  name: string;
  root_path: string;
  project_id?: string | null;
}): Promise<WorkbenchSession> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchSession }>(
    `${BASE}/sessions`,
    { method: 'POST', body: input },
  );
  return res.data.data;
}

export async function setWorkbenchSessionStatus(
  sessionId: string,
  action: 'pause' | 'resume' | 'close',
): Promise<WorkbenchSession> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchSession }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/${action}`,
    { method: 'POST', body: {} },
  );
  return res.data.data;
}

export async function listWorkbenchTree(sessionId: string): Promise<WorkbenchFileEntry[]> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchFileEntry[] }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/tree`,
  );
  return res.data.data;
}

export async function readWorkbenchFile(
  sessionId: string,
  filePath: string,
): Promise<WorkbenchFileRead> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchFileRead }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/file?path=${encodeURIComponent(filePath)}`,
  );
  return res.data.data;
}

export async function writeWorkbenchFile(input: {
  sessionId: string;
  path: string;
  content: string;
  expected_sha256?: string | null;
  reason?: string;
}): Promise<WorkbenchDiff> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchDiff }>(
    `${BASE}/sessions/${encodeURIComponent(input.sessionId)}/file`,
    {
      method: 'PUT',
      body: {
        path: input.path,
        content: input.content,
        expected_sha256: input.expected_sha256 ?? null,
        reason: input.reason,
      },
    },
  );
  return res.data.data;
}

export async function applyWorkbenchPatch(input: {
  sessionId: string;
  files: WorkbenchPatchFile[];
  reason?: string;
}): Promise<WorkbenchPatchResult> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchPatchResult }>(
    `${BASE}/sessions/${encodeURIComponent(input.sessionId)}/patch`,
    { method: 'POST', body: { files: input.files, reason: input.reason } },
  );
  return res.data.data;
}

export async function editWorkbenchFileWithModel(input: {
  sessionId: string;
  path: string;
  instruction: string;
  selection?: {
    tag?: string;
    element_id?: string;
    classes?: string[];
    text?: string;
  } | null;
}): Promise<WorkbenchAiEditResult> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchAiEditResult }>(
    `${BASE}/sessions/${encodeURIComponent(input.sessionId)}/edit`,
    {
      method: 'POST',
      body: {
        path: input.path,
        instruction: input.instruction,
        selection: input.selection ?? null,
      },
    },
  );
  return res.data.data;
}

export async function listWorkbenchSnapshots(
  sessionId: string,
  filePath?: string,
): Promise<WorkbenchFileSnapshot[]> {
  const suffix = filePath ? `?path=${encodeURIComponent(filePath)}` : '';
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchFileSnapshot[] }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/snapshots${suffix}`,
  );
  return res.data.data;
}

export async function rollbackWorkbenchFile(
  sessionId: string,
  snapshotId: string,
): Promise<WorkbenchDiff> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchDiff }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/rollback`,
    { method: 'POST', body: { snapshot_id: snapshotId } },
  );
  return res.data.data;
}

export async function runWorkbenchCommand(
  sessionId: string,
  command: string,
): Promise<WorkbenchCommand> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchCommand }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/commands`,
    { method: 'POST', body: { command } },
  );
  return res.data.data;
}

export async function listWorkbenchCommands(sessionId: string): Promise<WorkbenchCommand[]> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchCommand[] }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/commands`,
  );
  return res.data.data;
}

export async function getWorkbenchCommand(commandId: string): Promise<WorkbenchCommand> {
  const res = await apiRequestWithMeta<{ ok: true; command: WorkbenchCommand }>(
    `${BASE}/commands/${encodeURIComponent(commandId)}`,
  );
  return res.data.command;
}

export async function cancelWorkbenchCommand(commandId: string): Promise<WorkbenchCommand> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchCommand }>(
    `${BASE}/commands/${encodeURIComponent(commandId)}/cancel`,
    { method: 'POST', body: {} },
  );
  return res.data.data;
}

export async function locateWorkbenchSelection(
  sessionId: string,
  query: WorkbenchSelectionQuery,
): Promise<WorkbenchSelectionMatch[]> {
  const res = await apiRequestWithMeta<{
    ok: true;
    data: { matches: WorkbenchSelectionMatch[] };
  }>(`${BASE}/sessions/${encodeURIComponent(sessionId)}/selection`, {
    method: 'POST',
    body: query,
  });
  return res.data.data.matches;
}

export async function buildWorkbenchContext(
  sessionId: string,
  objective: string,
  options: { max_files?: number; max_chars?: number } = {},
): Promise<RepositoryContextBundle> {
  const res = await apiRequestWithMeta<{ ok: true; data: RepositoryContextBundle }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/context`,
    { method: 'POST', body: { objective, ...options } },
  );
  return res.data.data;
}

export function workbenchPreviewUrl(sessionId: string, cacheKey: number): string {
  return `${BASE}/sessions/${encodeURIComponent(sessionId)}/preview/index.html?t=${cacheKey}`;
}

export function workbenchEventsUrl(sessionId: string): string {
  return `${BASE}/sessions/${encodeURIComponent(sessionId)}/events`;
}

export async function getWorkbenchSnapshotDiff(
  sessionId: string,
  snapshotId: string,
): Promise<WorkbenchSnapshotDiff> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchSnapshotDiff }>(
    `${BASE}/sessions/${encodeURIComponent(sessionId)}/snapshots/${encodeURIComponent(snapshotId)}/diff`,
  );
  return res.data.data;
}

export async function createWorkbenchProject(name: string): Promise<WorkbenchProject> {
  const res = await apiRequestWithMeta<{ ok: true; data: WorkbenchProject }>(
    `${BASE}/projects`,
    { method: 'POST', body: { name } },
  );
  return res.data.data;
}
