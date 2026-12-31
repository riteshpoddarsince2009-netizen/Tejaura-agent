import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bug,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  GitCompareArrows,
  Hammer,
  Loader2,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Smartphone,
  Square,
  Tablet,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';

import {
  applyWorkbenchPatch,
  buildWorkbenchContext,
  cancelWorkbenchCommand,
  createWorkbenchProject,
  createWorkbenchSession,
  editWorkbenchFileWithModel,
  getWorkbenchCommand,
  getWorkbenchSnapshotDiff,
  listWorkbenchCommands,
  listWorkbenchSessions,
  listWorkbenchSnapshots,
  listWorkbenchTree,
  locateWorkbenchSelection,
  readWorkbenchFile,
  rollbackWorkbenchFile,
  runWorkbenchCommand,
  setWorkbenchSessionStatus,
  workbenchEventsUrl,
  workbenchPreviewUrl,
  writeWorkbenchFile,
} from '../api/workbench.ts';
import type {
  WorkbenchCommand,
  WorkbenchEvent,
  WorkbenchFileEntry,
  WorkbenchSelection,
  WorkbenchSelectionMatch,
  WorkbenchSession,
  WorkbenchSnapshotDiff,
  RepositoryContextBundle,
} from '../types/workbench.ts';
import { formatTimestamp } from './formatters.ts';

function buildDiffLines(
  before: string | null,
  after: string | null,
): Array<{ type: 'context' | 'add' | 'remove'; text: string }> {
  const a = (before ?? '').split('\n');
  const b = (after ?? '').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA -= 1;
    endB -= 1;
  }
  const lines: Array<{ type: 'context' | 'add' | 'remove'; text: string }> = [];
  for (let i = Math.max(0, start - 3); i < start; i += 1) {
    lines.push({ type: 'context', text: a[i] });
  }
  for (let i = start; i <= endA; i += 1) {
    lines.push({ type: 'remove', text: a[i] });
  }
  for (let i = start; i <= endB; i += 1) {
    lines.push({ type: 'add', text: b[i] });
  }
  for (let i = endA + 1; i <= Math.min(a.length - 1, endA + 3); i += 1) {
    lines.push({ type: 'context', text: a[i] });
  }
  return lines;
}

const COMMAND_BUTTONS: Array<{
  label: string;
  command: string;
  icon: typeof Hammer;
}> = [
  { label: 'Build', command: 'npm run build', icon: Hammer },
  { label: 'Test', command: 'npm test', icon: Bug },
  { label: 'Lint', command: 'npm run lint', icon: ShieldCheck },
  { label: 'Typecheck', command: 'npx tsc --noEmit', icon: Wrench },
  { label: 'Git status', command: 'git status', icon: GitCompareArrows },
  { label: 'Git diff', command: 'git diff', icon: GitCompareArrows },
];

const VIEWPORTS: Array<{ id: string; label: string; width: string; icon: typeof Monitor }> = [
  { id: 'mobile', label: 'Mobile 390px', width: '390px', icon: Smartphone },
  { id: 'tablet', label: 'Tablet 768px', width: '768px', icon: Tablet },
  { id: 'desktop', label: 'Full width', width: '100%', icon: Monitor },
];

export function WorkbenchView() {
  const [sessions, setSessions] = useState<WorkbenchSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [tree, setTree] = useState<WorkbenchFileEntry[]>([]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [fileSha, setFileSha] = useState<string | null>(null);
  const [commands, setCommands] = useState<WorkbenchCommand[]>([]);
  const [activeCommand, setActiveCommand] = useState<WorkbenchCommand | null>(null);
  const [events, setEvents] = useState<WorkbenchEvent[]>([]);
  const [centerTab, setCenterTab] = useState<'preview' | 'editor'>('preview');
  const [viewport, setViewport] = useState('100%');
  const [previewKey, setPreviewKey] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [diff, setDiff] = useState<WorkbenchSnapshotDiff | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRoot, setNewRoot] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [inspectMode, setInspectMode] = useState(false);
  const [selection, setSelection] = useState<WorkbenchSelection | null>(null);
  const [selectionMatches, setSelectionMatches] = useState<WorkbenchSelectionMatch[]>([]);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [editInstruction, setEditInstruction] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [contextObjective, setContextObjective] = useState('');
  const [contextBusy, setContextBusy] = useState(false);
  const [contextBundle, setContextBundle] = useState<RepositoryContextBundle | null>(null);
  const [patchOpen, setPatchOpen] = useState(false);
  const [patchText, setPatchText] = useState('');
  const [patchBusy, setPatchBusy] = useState(false);
  const terminalRef = useRef<HTMLPreElement | null>(null);
  const previewFrameRef = useRef<HTMLIFrameElement | null>(null);

  const session = useMemo(
    () => sessions.find((entry) => entry.session_id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );
  const dirty = selectedPath !== null && fileContent !== savedContent;
  const runningCommand = commands.find((command) => command.status === 'running') ?? null;

  const modelEditTarget = selectionMatches[0]?.path ?? selectedPath;

  const loadTree = useCallback(async (sessionId: string) => {
    try {
      setTree(await listWorkbenchTree(sessionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the project tree.');
    }
  }, []);

  const applyModelEdit = useCallback(async () => {
    if (!session || !modelEditTarget || editInstruction.trim().length < 3) return;
    setEditBusy(true);
    setEditError(null);
    setNotice(null);
    try {
      const result = await editWorkbenchFileWithModel({
        sessionId: session.session_id,
        path: modelEditTarget,
        instruction: editInstruction.trim(),
        selection,
      });
      setEditInstruction('');
      setPreviewKey(Date.now());
      await loadTree(session.session_id);
      await openFile(result.patch.files[0]?.path ?? modelEditTarget);
      setCenterTab('preview');
      setNotice(
        `Model edit applied to ${result.patch.files[0]?.path ?? modelEditTarget} with ${
          result.model.name
        } (${result.model.latency_ms ?? 0} ms, ${result.model.provider_scope ?? 'unknown'}).`,
      );
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'The model edit failed.');
    } finally {
      setEditBusy(false);
    }
  }, [editInstruction, loadTree, modelEditTarget, openFile, selection, session]);

  const loadSessions = useCallback(async () => {
    try {
      const loaded = await listWorkbenchSessions();
      setSessions(loaded);
      setActiveSessionId((current) => current ?? loaded[0]?.session_id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workbench sessions.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCommands = useCallback(async (sessionId: string) => {
    try {
      const loaded = await listWorkbenchCommands(sessionId);
      setCommands(loaded);
      setActiveCommand((current) => {
        if (!current) return loaded[0] ?? null;
        return loaded.find((entry) => entry.command_id === current.command_id) ?? current;
      });
    } catch {
      // Command history is advisory; a read failure must not block editing.
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== previewFrameRef.current?.contentWindow) return;
      const data = event.data as { type?: string; payload?: Partial<WorkbenchSelection> } | null;
      if (!data || data.type !== 'tejaura:selection' || !data.payload) return;
      const payload = data.payload;
      if (typeof payload.selector !== 'string' || typeof payload.tag !== 'string') return;
      const normalized: WorkbenchSelection = {
        tag: payload.tag.slice(0, 40),
        element_id: typeof payload.element_id === 'string' ? payload.element_id.slice(0, 120) : '',
        classes: Array.isArray(payload.classes)
          ? payload.classes.filter((entry): entry is string => typeof entry === 'string').slice(0, 20)
          : [],
        selector: payload.selector.slice(0, 300),
        text: typeof payload.text === 'string' ? payload.text.slice(0, 500) : '',
        rect: {
          x: Number(payload.rect?.x) || 0,
          y: Number(payload.rect?.y) || 0,
          width: Number(payload.rect?.width) || 0,
          height: Number(payload.rect?.height) || 0,
        },
      };
      setSelection(normalized);
      if (!activeSessionId) return;
      setSelectionBusy(true);
      void locateWorkbenchSelection(activeSessionId, {
        selector: normalized.selector,
        tag: normalized.tag,
        element_id: normalized.element_id,
        classes: normalized.classes,
        text: normalized.text,
      })
        .then((matches) => setSelectionMatches(matches))
        .catch(() => setSelectionMatches([]))
        .finally(() => setSelectionBusy(false));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeSessionId]);

  useEffect(() => {
    previewFrameRef.current?.contentWindow?.postMessage(
      { type: 'tejaura:inspect', enabled: inspectMode },
      '*',
    );
  }, [inspectMode, centerTab, previewKey]);

  useEffect(() => {
    if (!activeSessionId) return;
    setEvents([]);
    void loadTree(activeSessionId);
    void loadCommands(activeSessionId);
    const source = new EventSource(workbenchEventsUrl(activeSessionId));
    source.onmessage = () => undefined;
    const record = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as WorkbenchEvent;
        setEvents((current) => [parsed, ...current].slice(0, 60));
      } catch {
        // Ignore malformed events.
      }
    };
    for (const name of [
      'session.updated',
      'file.written',
      'file.rolled_back',
      'command.started',
      'command.output',
      'command.finished',
    ]) {
      source.addEventListener(name, record as EventListener);
    }
    source.onerror = () => undefined;
    return () => source.close();
  }, [activeSessionId, loadTree, loadCommands]);

  useEffect(() => {
    if (!activeSessionId) return;
    const timer = setInterval(() => {
      void loadCommands(activeSessionId);
      if (activeCommand && activeCommand.status === 'running') {
        void getWorkbenchCommand(activeCommand.command_id)
          .then((fresh) => setActiveCommand(fresh))
          .catch(() => undefined);
      }
    }, 1_500);
    return () => clearInterval(timer);
  }, [activeSessionId, activeCommand, loadCommands]);

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [activeCommand?.stdout, activeCommand?.stderr, activeCommand?.status]);

  async function createSession() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createWorkbenchSession({
        name: newName.trim(),
        root_path: newRoot.trim(),
      });
      setSessions((current) => [created, ...current]);
      setActiveSessionId(created.session_id);
      setCreateOpen(false);
      setNewName('');
      setNewRoot('');
      setNotice(`Session "${created.name}" created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create the session.');
    } finally {
      setBusy(false);
    }
  }

  async function createProject() {
    if (busy || newProjectName.trim().length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const project = await createWorkbenchProject(newProjectName.trim());
      const created = await createWorkbenchSession({
        name: project.name,
        root_path: project.root_path,
        project_id: project.project_id,
      });
      setSessions((current) => [created, ...current]);
      setActiveSessionId(created.session_id);
      setCreateOpen(false);
      setNewProjectName('');
      setNotice(`Project "${project.project_id}" created and opened.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create the project.');
    } finally {
      setBusy(false);
    }
  }

  async function openFile(filePath: string) {
    if (!activeSessionId) return;
    setError(null);
    try {
      const file = await readWorkbenchFile(activeSessionId, filePath);
      setSelectedPath(file.path);
      setFileContent(file.content);
      setSavedContent(file.content);
      setFileSha(file.sha256);
      setDiff(null);
      setCenterTab('editor');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open the file.');
    }
  }

  async function applyPatch() {
    if (!activeSessionId || patchBusy) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(patchText);
    } catch {
      setError('Patch JSON is invalid.');
      return;
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      setError('Patch JSON must be a non-empty array of { path, content } objects.');
      return;
    }
    const files = parsed
      .filter(
        (entry): entry is { path: string; content: string; expected_sha256?: string | null } =>
          typeof entry === 'object' &&
          entry !== null &&
          typeof (entry as { path?: unknown }).path === 'string' &&
          typeof (entry as { content?: unknown }).content === 'string',
      )
      .map((entry) => ({
        path: entry.path,
        content: entry.content,
        expected_sha256: entry.expected_sha256 ?? null,
      }));
    if (files.length !== parsed.length) {
      setError('Every patch entry needs a string path and content.');
      return;
    }
    setPatchBusy(true);
    setError(null);
    try {
      const result = await applyWorkbenchPatch({
        sessionId: activeSessionId,
        files,
        reason: 'owner multi-file patch',
      });
      setNotice(
        `Applied ${result.files.length} files as ${result.transaction_id} (+${result.total_added} / -${result.total_removed}).`,
      );
      setPatchOpen(false);
      setPatchText('');
      setPreviewKey(Date.now());
      await loadTree(activeSessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply the patch.');
    } finally {
      setPatchBusy(false);
    }
  }

  async function findContext() {
    if (!activeSessionId || contextBusy || contextObjective.trim().length < 3) return;
    setContextBusy(true);
    setError(null);
    try {
      const bundle = await buildWorkbenchContext(activeSessionId, contextObjective.trim());
      setContextBundle(bundle);
      setNotice(
        bundle.files.length > 0
          ? `Found ${bundle.files.length} relevant file${bundle.files.length === 1 ? '' : 's'} for the objective.`
          : 'No indexed file matched that objective.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to build repository context.');
    } finally {
      setContextBusy(false);
    }
  }

  async function saveFile() {
    if (!activeSessionId || !selectedPath || busy) return;
    setBusy(true);
    setError(null);
    try {
      const diff = await writeWorkbenchFile({
        sessionId: activeSessionId,
        path: selectedPath,
        content: fileContent,
        expected_sha256: fileSha,
        reason: 'owner edit in Forge workbench',
      });
      setSavedContent(fileContent);
      setFileSha(diff.after_sha);
      setDiff(null);
      setNotice(`Saved ${diff.path}: +${diff.added} / -${diff.removed} lines.`);
      setPreviewKey(Date.now());
      await loadTree(activeSessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save the file.');
    } finally {
      setBusy(false);
    }
  }

  async function rollbackFile() {
    if (!activeSessionId || !selectedPath || busy) return;
    setBusy(true);
    setError(null);
    try {
      const snapshots = await listWorkbenchSnapshots(activeSessionId, selectedPath);
      if (snapshots.length === 0) {
        setNotice('No snapshot exists for this file yet.');
        return;
      }
      await rollbackWorkbenchFile(activeSessionId, snapshots[0].snapshot_id);
      const restored = await readWorkbenchFile(activeSessionId, selectedPath);
      setFileContent(restored.content);
      setSavedContent(restored.content);
      setFileSha(restored.sha256);
      setPreviewKey(Date.now());
      setNotice(`Rolled back ${selectedPath} to the previous snapshot.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to roll back the file.');
    } finally {
      setBusy(false);
    }
  }

  async function reviewDiff() {
    if (!activeSessionId || !selectedPath || busy) return;
    setBusy(true);
    setError(null);
    try {
      const snapshots = await listWorkbenchSnapshots(activeSessionId, selectedPath);
      if (snapshots.length === 0) {
        setNotice('No snapshot exists for this file yet.');
        setDiff(null);
        return;
      }
      setDiff(await getWorkbenchSnapshotDiff(activeSessionId, snapshots[0].snapshot_id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the diff.');
    } finally {
      setBusy(false);
    }
  }

  async function run(command: string) {
    if (!activeSessionId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const record = await runWorkbenchCommand(activeSessionId, command);
      setActiveCommand(record);
      setCommands((current) => [record, ...current]);
      setNotice(`Started ${command}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run the command.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel(commandId: string) {
    setError(null);
    try {
      const record = await cancelWorkbenchCommand(commandId);
      setActiveCommand(record);
      if (activeSessionId) await loadCommands(activeSessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel the command.');
    }
  }

  async function setStatus(action: 'pause' | 'resume' | 'close') {
    if (!activeSessionId) return;
    setError(null);
    try {
      const updated = await setWorkbenchSessionStatus(activeSessionId, action);
      setSessions((current) =>
        current.map((entry) =>
          entry.session_id === updated.session_id ? updated : entry,
        ),
      );
      setNotice(`Session ${action === 'close' ? 'closed' : `${action}d`}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the session.');
    }
  }

  const visibleTree = useMemo(() => {
    return tree.filter(
      (entry) =>
        ![...collapsed].some((dir) => entry.path.startsWith(`${dir}/`)),
    );
  }, [tree, collapsed]);

  const terminalText = activeCommand
    ? `${activeCommand.stdout}${activeCommand.stderr}`
    : '';

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
            TEJAURA Forge
          </p>
          <h1 className="mt-1 font-serif text-3xl font-light text-ivory">Live Workbench</h1>
          <p className="mt-2 max-w-2xl text-sm font-light leading-relaxed text-muted">
            Real files, real commands, real preview. Every write is snapshotted and every command
            runs from an allowlist inside the owner-approved workspace root.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {session && (
            <span
              className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] ${
                session.status === 'active'
                  ? 'border-jade/40 text-jade'
                  : session.status === 'paused'
                    ? 'border-amber/40 text-amber'
                    : 'border-rust/40 text-rust'
              }`}
            >
              {session.status}
            </span>
          )}
          <button
            type="button"
            onClick={() => setCreateOpen((current) => !current)}
            className="inline-flex items-center gap-2 border border-line px-3 py-2 text-xs font-medium text-ivory transition-colors hover:border-jade/50 hover:text-jade"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New session
          </button>
          {session && (
            <button
              type="button"
              onClick={() => setPatchOpen((current) => !current)}
              className="inline-flex items-center gap-2 border border-line px-3 py-2 text-xs font-medium text-ivory transition-colors hover:border-jade/50 hover:text-jade"
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              Patch
            </button>
          )}
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-4 border border-rust/40 bg-[#1d1110] px-4 py-3 text-xs text-rust"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="border border-jade/35 bg-[#0f1816] px-4 py-3 text-xs text-jade"
        >
          {notice}
        </div>
      )}

      {patchOpen && session && (
        <section aria-label="Apply multi-file patch" className="border border-line bg-surface/20 p-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                Multi-file patch
              </p>
              <p className="mt-1 text-[11px] text-muted">
                Paste a JSON array of files. The patch is atomic: every file is validated,
                snapshotted, and restored if any write fails.
              </p>
            </div>
            <span className="font-mono text-[10px] text-quiet">{session.root_path}</span>
          </div>
          <label htmlFor="workbench-patch-json" className="sr-only">
            Patch JSON
          </label>
          <textarea
            id="workbench-patch-json"
            value={patchText}
            onChange={(event) => setPatchText(event.target.value)}
            spellCheck={false}
            placeholder={'[{"path":"src/app.ts","content":"export const value = 2;\n"}]'}
            className="mt-3 h-32 w-full resize-y border border-line bg-transparent px-3 py-2 font-mono text-[11px] text-ivory outline-none focus:border-jade/50"
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void applyPatch()}
              disabled={patchBusy || patchText.trim().length === 0}
              className="inline-flex items-center gap-2 border border-jade/50 px-3 py-1.5 text-[11px] text-jade disabled:opacity-40"
            >
              {patchBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Apply patch
            </button>
            <button
              type="button"
              onClick={() => {
                setPatchOpen(false);
                setPatchText('');
              }}
              className="border border-line px-3 py-1.5 text-[11px] text-muted"
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {createOpen && (
        <section aria-label="Create workbench session" className="border border-line bg-surface/20 p-4">
          <div className="grid gap-3 md:grid-cols-[1fr_2fr_auto]">
            <label className="block text-[11px] text-muted">
              Session name
              <input
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                className="mt-1 w-full border border-line bg-transparent px-3 py-2 text-sm text-ivory outline-none focus:border-jade/50"
                placeholder="Website build"
              />
            </label>
            <label className="block text-[11px] text-muted">
              Absolute root path inside an approved workspace
              <input
                value={newRoot}
                onChange={(event) => setNewRoot(event.target.value)}
                className="mt-1 w-full border border-line bg-transparent px-3 py-2 font-mono text-xs text-ivory outline-none focus:border-jade/50"
                placeholder="/path/to/project"
              />
            </label>
            <button
              type="button"
              onClick={() => void createSession()}
              disabled={busy || newName.trim().length < 2 || newRoot.trim().length < 2}
              className="mt-5 inline-flex h-9 items-center gap-2 border border-jade/50 px-3 text-xs font-medium text-jade disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Create
            </button>
          </div>
          <div className="mt-4 border-t border-line pt-3">
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
              Start a new project
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                aria-label="New project name"
                value={newProjectName}
                onChange={(event) => setNewProjectName(event.target.value)}
                className="min-w-[14rem] flex-1 border border-line bg-transparent px-3 py-2 text-sm text-ivory outline-none focus:border-jade/50"
                placeholder="Portfolio site"
              />
              <button
                type="button"
                onClick={() => void createProject()}
                disabled={busy || newProjectName.trim().length < 2}
                className="inline-flex h-9 items-center gap-2 border border-line px-3 text-xs font-medium text-ivory disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Create project
              </button>
            </div>
            <p className="mt-2 text-[10px] text-quiet">
              Creates a starter site under the workbench projects root and opens it as a session.
            </p>
          </div>
        </section>
      )}

      {loading ? (
        <p className="text-sm text-muted">Loading workbench…</p>
      ) : !session ? (
        <section className="border border-line bg-surface/20 p-8 text-center">
          <Folder className="mx-auto h-8 w-8 text-quiet" aria-hidden="true" />
          <p className="mt-3 text-sm text-ivory">No workbench session yet.</p>
          <p className="mt-1 text-xs text-muted">
            Create a session against an owner-approved project directory to browse files, run
            commands, and preview the application.
          </p>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="workbench-session-select">
              Active workbench session
            </label>
            <select
              id="workbench-session-select"
              value={activeSessionId ?? ''}
              onChange={(event) => {
                setActiveSessionId(event.target.value);
                setSelectedPath(null);
                setFileContent('');
                setSavedContent('');
                setFileSha(null);
                setContextBundle(null);
                setContextObjective('');
              }}
              className="border border-line bg-transparent px-3 py-2 text-xs text-ivory outline-none"
            >
              {sessions.map((entry) => (
                <option key={entry.session_id} value={entry.session_id}>
                  {entry.name} — {entry.root_path}
                </option>
              ))}
            </select>
            {session.status === 'active' ? (
              <button
                type="button"
                onClick={() => void setStatus('pause')}
                className="inline-flex items-center gap-1.5 border border-amber/40 px-2.5 py-1.5 text-[11px] text-amber"
              >
                <Pause className="h-3 w-3" aria-hidden="true" /> Pause
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void setStatus('resume')}
                disabled={session.status === 'closed'}
                className="inline-flex items-center gap-1.5 border border-jade/40 px-2.5 py-1.5 text-[11px] text-jade disabled:opacity-40"
              >
                <Play className="h-3 w-3" aria-hidden="true" /> Resume
              </button>
            )}
            <button
              type="button"
              onClick={() => void setStatus('close')}
              disabled={session.status === 'closed'}
              className="inline-flex items-center gap-1.5 border border-rust/40 px-2.5 py-1.5 text-[11px] text-rust disabled:opacity-40"
            >
              <Square className="h-3 w-3" aria-hidden="true" /> Close
            </button>
            <span className="ml-auto font-mono text-[10px] text-quiet">{session.root_path}</span>
          </div>

          <div className="grid gap-4 xl:grid-cols-[230px_minmax(0,1fr)_300px]">
            <section aria-label="Project files" className="border border-line bg-surface/20">
              <div className="flex items-center justify-between border-b border-line px-3 py-2">
                <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                  Files
                </p>
                <button
                  type="button"
                  onClick={() => void loadTree(session.session_id)}
                  aria-label="Refresh file tree"
                  className="text-quiet transition-colors hover:text-ivory"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <ul className="max-h-[420px] overflow-auto py-1">
                {visibleTree.map((entry) => {
                  const depth = entry.path.split('/').length - 1;
                  const isDir = entry.type === 'directory';
                  const isCollapsed = collapsed.has(entry.path);
                  return (
                    <li key={entry.path}>
                      <button
                        type="button"
                        onClick={() => {
                          if (isDir) {
                            setCollapsed((current) => {
                              const next = new Set(current);
                              if (next.has(entry.path)) next.delete(entry.path);
                              else next.add(entry.path);
                              return next;
                            });
                          } else {
                            void openFile(entry.path);
                          }
                        }}
                        aria-expanded={isDir ? !isCollapsed : undefined}
                        className={`flex w-full items-center gap-1.5 px-2 py-1 text-left text-[11px] transition-colors hover:bg-surface/40 ${
                          selectedPath === entry.path ? 'text-jade' : 'text-muted'
                        }`}
                        style={{ paddingLeft: `${8 + depth * 12}px` }}
                      >
                        {isDir ? (
                          isCollapsed ? (
                            <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                          )
                        ) : (
                          <FileCode2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        <span className="truncate">{entry.name}</span>
                      </button>
                    </li>
                  );
                })}
                {visibleTree.length === 0 && (
                  <li className="px-3 py-3 text-[11px] text-quiet">No visible files.</li>
                )}
              </ul>
              <div className="border-t border-line p-2">
                <label
                  htmlFor="workbench-context-objective"
                  className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet"
                >
                  Find relevant files
                </label>
                <div className="mt-1 flex items-center gap-1">
                  <input
                    id="workbench-context-objective"
                    value={contextObjective}
                    onChange={(event) => setContextObjective(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void findContext();
                    }}
                    placeholder="What are you changing?"
                    className="min-w-0 flex-1 border border-line bg-transparent px-2 py-1.5 text-[11px] text-ivory outline-none focus:border-jade/50"
                  />
                  <button
                    type="button"
                    onClick={() => void findContext()}
                    disabled={contextBusy || contextObjective.trim().length < 3}
                    aria-label="Find relevant project files"
                    className="border border-line p-1.5 text-quiet transition-colors hover:border-jade/40 hover:text-jade disabled:opacity-40"
                  >
                    {contextBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Search className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {contextBundle && (
                  <div className="mt-2" aria-live="polite">
                    <p className="font-mono text-[9px] text-quiet">
                      {contextBundle.index.files} files indexed · {contextBundle.total_chars} chars
                      {contextBundle.truncated ? ' · truncated' : ''}
                    </p>
                    <ul className="mt-1 space-y-1">
                      {contextBundle.files.map((file) => (
                        <li key={file.path}>
                          <button
                            type="button"
                            onClick={() => {
                              void openFile(file.path);
                              setCenterTab('editor');
                            }}
                            className="w-full text-left text-[10px] text-muted transition-colors hover:text-jade"
                            title={`${file.reasons.join(', ')} · lines ${file.start_line}-${file.end_line}`}
                          >
                            <span className="block truncate font-mono">{file.path}</span>
                            <span className="block truncate text-quiet">
                              score {file.score} · {file.reasons.join(', ')}
                              {file.injection_flags.length > 0 ? ' · injection flagged' : ''}
                            </span>
                          </button>
                        </li>
                      ))}
                      {contextBundle.files.length === 0 && (
                        <li className="text-[10px] text-quiet">No indexed file matched.</li>
                      )}
                    </ul>
                  </div>
                )}
              </div>
            </section>

            <section aria-label="Preview and editor" className="border border-line bg-surface/20">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setCenterTab('preview')}
                    aria-pressed={centerTab === 'preview'}
                    className={`px-2 py-1 text-[11px] ${
                      centerTab === 'preview' ? 'text-jade' : 'text-quiet hover:text-ivory'
                    }`}
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setCenterTab('editor')}
                    aria-pressed={centerTab === 'editor'}
                    className={`px-2 py-1 text-[11px] ${
                      centerTab === 'editor' ? 'text-jade' : 'text-quiet hover:text-ivory'
                    }`}
                  >
                    Editor{selectedPath ? ` — ${selectedPath}` : ''}
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setInspectMode((value) => !value)}
                    aria-label="Select an element in the preview"
                    aria-pressed={inspectMode}
                    className={`p-1.5 ${inspectMode ? 'text-jade' : 'text-quiet hover:text-ivory'}`}
                  >
                    <MousePointerClick className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  {VIEWPORTS.map((mode) => {
                    const Icon = mode.icon;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setViewport(mode.width)}
                        aria-label={mode.label}
                        aria-pressed={viewport === mode.width}
                        className={`p-1.5 ${viewport === mode.width ? 'text-jade' : 'text-quiet hover:text-ivory'}`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setPreviewKey(Date.now())}
                    aria-label="Refresh preview"
                    className="p-1.5 text-quiet hover:text-ivory"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              {centerTab === 'preview' ? (
                <div>
                  <div className="flex justify-center overflow-auto bg-[#0a0c0d] p-2">
                    <iframe
                      key={previewKey}
                      ref={previewFrameRef}
                      title="Live project preview"
                      src={workbenchPreviewUrl(session.session_id, previewKey)}
                      sandbox="allow-scripts allow-forms allow-modals allow-popups"
                      className="h-[520px] border border-line bg-white"
                      style={{ width: viewport }}
                      onLoad={() =>
                        previewFrameRef.current?.contentWindow?.postMessage(
                          { type: 'tejaura:inspect', enabled: inspectMode },
                          '*',
                        )
                      }
                    />
                  </div>
                  {selection && (
                    <div className="border-t border-line bg-surface/40 px-3 py-2 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-jade">
                          {selection.tag}
                          {selection.element_id ? `#${selection.element_id}` : ''}
                          {selection.classes.length > 0 ? `.${selection.classes.join('.')}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelection(null);
                            setSelectionMatches([]);
                          }}
                          className="text-quiet hover:text-ivory"
                        >
                          Clear
                        </button>
                      </div>
                      {selection.text && (
                        <p className="mt-1 line-clamp-2 text-quiet">{selection.text}</p>
                      )}
                      <div className="mt-2 rounded border border-line bg-ink/50 p-2">
                        <label
                          htmlFor="workbench-model-edit"
                          className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-quiet"
                        >
                          <Sparkles className="h-3 w-3 text-jade" aria-hidden="true" />
                          Ask TEJAURA to change this
                        </label>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            id="workbench-model-edit"
                            value={editInstruction}
                            onChange={(event) => setEditInstruction(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') void applyModelEdit();
                            }}
                            maxLength={2_000}
                            placeholder={`e.g. improve this ${selection.tag} for mobile`}
                            className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-[11px] text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void applyModelEdit()}
                            disabled={
                              !modelEditTarget ||
                              editBusy ||
                              editInstruction.trim().length < 3
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-jade/40 bg-jade/10 px-2 py-1 text-[11px] text-jade disabled:opacity-40"
                          >
                            {editBusy ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : (
                              <Sparkles className="h-3 w-3" aria-hidden="true" />
                            )}
                            {editBusy ? 'Editing' : 'Apply'}
                          </button>
                        </div>
                        <p className="mt-1 truncate font-mono text-[10px] text-quiet">
                          Target: {modelEditTarget ?? 'open a matching source file'}
                        </p>
                        {editError && (
                          <p className="mt-1 text-[10px] text-rust" role="alert">
                            {editError}
                          </p>
                        )}
                      </div>
                      <div className="mt-2 space-y-1">
                        {selectionBusy && <p className="text-quiet">Finding source…</p>}
                        {!selectionBusy && selectionMatches.length === 0 && (
                          <p className="text-quiet">No matching source file found.</p>
                        )}
                        {selectionMatches.slice(0, 5).map((match) => (
                          <div
                            key={`${match.path}:${match.line}`}
                            className="flex items-center justify-between gap-2"
                          >
                            <span className="min-w-0 truncate font-mono text-quiet">
                              {match.path}:{match.line} · {match.snippet}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                void openFile(match.path);
                                setCenterTab('editor');
                              }}
                              className="shrink-0 text-jade hover:text-ivory"
                            >
                              Open
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex h-[520px] flex-col">
                  <div className="flex items-center justify-between border-b border-line px-3 py-2">
                    <span className="truncate font-mono text-[10px] text-quiet">
                      {selectedPath ?? 'Select a file'}
                      {fileSha ? ` · ${fileSha.slice(0, 10)}` : ''}
                      {dirty ? ' · unsaved' : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void reviewDiff()}
                        disabled={!selectedPath || busy}
                        className="inline-flex items-center gap-1 text-[10px] text-muted disabled:opacity-40"
                      >
                        <GitCompareArrows className="h-3 w-3" aria-hidden="true" /> Review diff
                      </button>
                      <button
                        type="button"
                        onClick={() => void rollbackFile()}
                        disabled={!selectedPath || busy}
                        className="inline-flex items-center gap-1 text-[10px] text-amber disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" /> Rollback
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveFile()}
                        disabled={!selectedPath || !dirty || busy}
                        className="inline-flex items-center gap-1 border border-jade/40 px-2 py-1 text-[10px] text-jade disabled:opacity-40"
                      >
                        <Save className="h-3 w-3" aria-hidden="true" /> Save
                      </button>
                    </div>
                  </div>
                  <textarea
                    aria-label="File content"
                    value={fileContent}
                    onChange={(event) => setFileContent(event.target.value)}
                    spellCheck={false}
                    disabled={!selectedPath}
                    className="h-full w-full resize-none bg-transparent px-4 py-3 font-mono text-[11px] leading-relaxed text-ivory outline-none disabled:opacity-40"
                  />
                  {diff && (
                    <div className="max-h-44 overflow-auto border-t border-line bg-[#0b0e10]">
                      <div className="flex items-center justify-between px-3 py-1.5">
                        <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                          {diff.path} · {diff.reason} · +{diff.added} / -{diff.removed}
                        </p>
                        <button
                          type="button"
                          onClick={() => setDiff(null)}
                          className="text-[10px] text-quiet hover:text-ivory"
                        >
                          Close diff
                        </button>
                      </div>
                      <div
                        role="group"
                        aria-label="Snapshot diff"
                        className="whitespace-pre px-3 pb-2 font-mono text-[10px] leading-relaxed"
                      >
                        {buildDiffLines(diff.before, diff.after).map((line, index) => (
                          <div
                            key={`${index}-${line.type}`}
                            className={
                              line.type === 'add'
                                ? 'text-jade'
                                : line.type === 'remove'
                                  ? 'text-rust'
                                  : 'text-quiet'
                            }
                          >
                            {line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  '}
                            {line.text || ' '}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section aria-label="Workbench activity" className="border border-line bg-surface/20">
              <div className="border-b border-line px-3 py-2">
                <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                  Run commands
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2 p-3">
                {COMMAND_BUTTONS.map((entry) => {
                  const Icon = entry.icon;
                  return (
                    <button
                      key={entry.command}
                      type="button"
                      onClick={() => void run(entry.command)}
                      disabled={busy || session.status !== 'active'}
                      className="inline-flex items-center gap-1.5 border border-line px-2 py-1.5 text-[10px] text-muted transition-colors hover:border-jade/40 hover:text-jade disabled:opacity-40"
                    >
                      <Icon className="h-3 w-3" aria-hidden="true" />
                      {entry.label}
                    </button>
                  );
                })}
                {runningCommand && (
                  <button
                    type="button"
                    onClick={() => void cancel(runningCommand.command_id)}
                    className="col-span-2 inline-flex items-center justify-center gap-1.5 border border-rust/40 px-2 py-1.5 text-[10px] text-rust"
                  >
                    <Square className="h-3 w-3" aria-hidden="true" />
                    Cancel {runningCommand.command}
                  </button>
                )}
              </div>
              <div className="border-t border-line px-3 py-2">
                <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                  Commands
                </p>
              </div>
              <ul className="max-h-[200px] overflow-auto">
                {commands.slice(0, 20).map((command) => (
                  <li key={command.command_id}>
                    <button
                      type="button"
                      onClick={() => setActiveCommand(command)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[10px] hover:bg-surface/40 ${
                        activeCommand?.command_id === command.command_id
                          ? 'text-jade'
                          : 'text-muted'
                      }`}
                    >
                      <span className="truncate font-mono">{command.command}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${
                          command.isolation === 'isolated_container'
                            ? 'bg-jade/10 text-jade'
                            : 'bg-amber/10 text-amber'
                        }`}
                      >
                        {command.isolation === 'isolated_container' ? 'container' : 'host'}
                      </span>
                      <span
                        className={
                          command.status === 'succeeded'
                            ? 'text-jade'
                            : command.status === 'running'
                              ? 'text-amber'
                              : 'text-rust'
                        }
                      >
                        {command.status}
                      </span>
                    </button>
                  </li>
                ))}
                {commands.length === 0 && (
                  <li className="px-3 py-3 text-[10px] text-quiet">No commands run yet.</li>
                )}
              </ul>
              <div className="border-t border-line px-3 py-2">
                <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                  <Activity className="h-3 w-3" aria-hidden="true" /> Live events
                </p>
              </div>
              <ul className="max-h-[180px] overflow-auto px-3 pb-3">
                {events.slice(0, 30).map((event, index) => (
                  <li key={`${event.created_at}-${index}`} className="py-1 text-[10px] text-muted">
                    <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                      {event.event_type}
                    </span>{' '}
                    {formatTimestamp(event.created_at)}
                  </li>
                ))}
                {events.length === 0 && (
                  <li className="py-1 text-[10px] text-quiet">Waiting for activity…</li>
                )}
              </ul>
            </section>
          </div>

          <section aria-label="Terminal output" className="border border-line bg-[#08090a]">
            <div className="flex items-center justify-between border-b border-line px-3 py-2">
              <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                <Terminal className="h-3 w-3" aria-hidden="true" /> Terminal
                {activeCommand ? ` — ${activeCommand.command}` : ''}
                {activeCommand?.exit_code !== null && activeCommand?.exit_code !== undefined
                  ? ` · exit ${activeCommand.exit_code}`
                  : ''}
              </p>
              <div className="flex items-center gap-2">
                {activeCommand?.status === 'running' && (
                  <Loader2 className="h-3 w-3 animate-spin text-amber" aria-hidden="true" />
                )}
                <button
                  type="button"
                  onClick={() => setActiveCommand(null)}
                  className="text-[10px] text-quiet hover:text-ivory"
                >
                  Clear
                </button>
              </div>
            </div>
            <pre
              ref={terminalRef}
              aria-live="polite"
              className="h-[180px] overflow-auto whitespace-pre-wrap px-4 py-3 font-mono text-[11px] leading-relaxed text-muted"
            >
              {terminalText ||
                'Run a build, test, lint, or typecheck command to see real output here.'}
            </pre>
          </section>
        </>
      )}
    </div>
  );
}
