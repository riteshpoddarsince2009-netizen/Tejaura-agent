import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  BrainCircuit,
  CheckCircle2,
  CircleDot,
  FlaskConical,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Square,
  XCircle,
} from 'lucide-react';

import { ApiError, controlPlaneApi } from '../api/client.ts';
import type {
  AutonomousTaskDetailItem,
  AutonomousTaskItem,
  AutonomousTaskStatusItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const STATUS_STYLES: Record<AutonomousTaskStatusItem, string> = {
  draft: 'border-line-strong bg-surface text-muted',
  researching: 'border-jade/40 bg-[#0f1816] text-jade',
  planning: 'border-jade/40 bg-[#0f1816] text-jade',
  awaiting_owner_input: 'border-amber/40 bg-[#1d1810] text-amber',
  awaiting_approval: 'border-amber/40 bg-[#1d1810] text-amber',
  queued: 'border-jade/40 bg-[#0f1816] text-jade',
  running: 'border-jade/50 bg-[#0f1816] text-jade',
  verifying: 'border-jade/40 bg-[#0f1816] text-jade',
  completed: 'border-jade/40 bg-[#0f1816] text-jade',
  completed_with_findings: 'border-amber/40 bg-[#1d1810] text-amber',
  failed: 'border-rust/40 bg-[#1d1110] text-rust',
  cancelled: 'border-line-strong bg-surface text-muted',
  recovering: 'border-amber/40 bg-[#1d1810] text-amber',
};

const ACTIVE_STATUSES = new Set<AutonomousTaskStatusItem>([
  'researching',
  'planning',
  'awaiting_approval',
  'queued',
  'running',
  'verifying',
  'recovering',
]);

function statusLabel(status: AutonomousTaskStatusItem): string {
  return status
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function outcomeError(err: unknown): string {
  if (err instanceof ApiError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : 'Autonomous Core request failed.';
}

function researchCount(task: AutonomousTaskItem): number {
  return task.research.evidence.length;
}

export function AutonomousCorePanel() {
  const [tasks, setTasks] = useState<AutonomousTaskItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AutonomousTaskDetailItem | null>(null);
  const [objective, setObjective] = useState('');
  const [researchQuery, setResearchQuery] = useState('');
  const [projectId, setProjectId] = useState('');
  const [maxAttempts, setMaxAttempts] = useState(2);
  const [useModel, setUseModel] = useState(false);
  const [clarifications, setClarifications] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const select = useCallback(async (taskId: string) => {
    setSelectedId(taskId);
    try {
      const result = await controlPlaneApi.getAutonomousTask(taskId);
      setDetail(result.data);
    } catch (err) {
      setError(outcomeError(err));
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const result = await controlPlaneApi.listAutonomousTasks();
      setTasks(result.tasks);
      if (!selectedId && result.tasks[0]) {
        await select(result.tasks[0].task_id);
      }
    } catch (err) {
      setError(outcomeError(err));
    }
  }, [select, selectedId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!tasks.some((task) => ACTIVE_STATUSES.has(task.status))) return;
    const timer = window.setInterval(() => {
      void refresh();
      if (selectedId) void select(selectedId);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refresh, select, selectedId, tasks]);

  async function runAction(action: () => Promise<{ ok: true; data: AutonomousTaskItem }>) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      await refresh();
      await select(result.data.task_id);
    } catch (err) {
      setError(outcomeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function createAndStart(event: FormEvent) {
    event.preventDefault();
    if (objective.trim().length < 20) {
      setError('Objective must be at least 20 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await controlPlaneApi.createAutonomousTask({
        objective: objective.trim(),
        research_query: researchQuery.trim() || null,
        project_id: projectId.trim() || null,
        max_attempts: maxAttempts,
        use_local_model: useModel,
        engineering_model: useModel,
        live_test: useModel,
      });
      const started = await controlPlaneApi.startAutonomousTask(created.data.task_id);
      setObjective('');
      setResearchQuery('');
      await refresh();
      await select(started.data.task_id);
    } catch (err) {
      setError(outcomeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function recoverTasks() {
    setBusy(true);
    setError(null);
    try {
      await controlPlaneApi.recoverAutonomousTasks();
      await refresh();
      if (selectedId) await select(selectedId);
    } catch (err) {
      setError(outcomeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function startTask(task: AutonomousTaskItem) {
    const answers = clarifications
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    await runAction(() =>
      controlPlaneApi.startAutonomousTask(task.task_id, answers),
    );
    setClarifications('');
  }

  const selected = detail?.task ?? tasks.find((task) => task.task_id === selectedId) ?? null;

  return (
    <section className="space-y-4 rounded-sm border border-line bg-surface p-4">
      <header className="flex flex-col gap-2 border-b border-line pb-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-muted">Autonomous Core</p>
          <h2 className="mt-1 flex items-center gap-2 font-display text-xl text-ivory">
            <BrainCircuit className="h-5 w-5 text-jade" />
            Independent research, planning, execution and repair
          </h2>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs text-ivory"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={() => void recoverTasks()}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs text-muted disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5" /> Recover
          </button>
        </div>
      </header>

      {error ? (
        <p className="rounded-sm border border-rust/40 bg-[#1d1110] px-3 py-2 text-xs text-rust" role="alert">
          {error}
        </p>
      ) : null}

      <form onSubmit={(event) => void createAndStart(event)} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[11px] text-muted">
            Objective
            <textarea
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
              rows={3}
              placeholder="Research a market, build a product, verify a backend, or investigate a failure."
              className="mt-1 min-h-[88px] w-full rounded-sm border border-line-strong bg-ink px-2 py-2 text-xs text-ivory"
            />
          </label>
          <div className="space-y-3">
            <label className="block text-[11px] text-muted">
              Research query (optional)
              <input
                value={researchQuery}
                onChange={(event) => setResearchQuery(event.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[11px] text-muted">
                Managed project (optional)
                <input
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                  placeholder="proj_..."
                  className="mt-1 min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-2 font-mono text-[11px] text-ivory"
                />
              </label>
              <label className="block text-[11px] text-muted">
                Max attempts
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={maxAttempts}
                  onChange={(event) => setMaxAttempts(Number(event.target.value))}
                  className="mt-1 min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory"
                />
              </label>
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex items-center gap-2 text-[11px] text-muted">
            <input
              type="checkbox"
              checked={useModel}
              onChange={(event) => setUseModel(event.target.checked)}
              className="h-4 w-4 rounded border-line-strong bg-ink"
            />
            Use the local model when available. Model-assisted engineering plans need owner approval.
          </label>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-sm border border-jade/50 bg-[#0f1816] px-4 text-xs text-jade disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FlaskConical className="h-3.5 w-3.5" />}
            Run autonomous task
          </button>
        </div>
      </form>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div className="space-y-2">
          {tasks.length === 0 ? (
            <p className="text-xs text-muted">No autonomous tasks yet.</p>
          ) : (
            tasks.map((task) => (
              <button
                key={task.task_id}
                type="button"
                onClick={() => void select(task.task_id)}
                className={`w-full rounded-sm border p-3 text-left ${
                  task.task_id === selectedId
                    ? 'border-jade/50 bg-ink'
                    : 'border-line bg-ink/40 hover:border-line-strong'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="line-clamp-2 text-xs text-ivory">{task.objective}</span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${STATUS_STYLES[task.status]}`}>
                    {statusLabel(task.status)}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-muted">
                  <span>attempt {task.attempt}/{task.max_attempts}</span>
                  <span>{researchCount(task)} sources</span>
                  <span>{task.mission_ids.length} mission(s)</span>
                  <span>{formatTimestamp(task.updated_at)}</span>
                </div>
              </button>
            ))
          )}
        </div>

        <div className="rounded-sm border border-line bg-ink/40 p-3">
          {!selected ? (
            <p className="text-xs text-muted">Select a task to inspect its plan, research, events and evidence.</p>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.16em] text-muted">{selected.phase}</p>
                  <h3 className="mt-1 text-sm text-ivory">{selected.objective}</h3>
                </div>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] ${STATUS_STYLES[selected.status]}`}>
                  {statusLabel(selected.status)}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {['draft', 'awaiting_owner_input', 'failed'].includes(selected.status) ? (
                  <button
                    type="button"
                    onClick={() => void startTask(selected)}
                    disabled={busy}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-jade/50 bg-[#0f1816] px-3 text-[11px] text-jade disabled:opacity-50"
                  >
                    <CircleDot className="h-3.5 w-3.5" /> Start
                  </button>
                ) : null}
                {selected.status === 'awaiting_approval' ? (
                  <button
                    type="button"
                    onClick={() => void runAction(() => controlPlaneApi.approveAutonomousPlan(selected.task_id))}
                    disabled={busy}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-amber/50 bg-[#1d1810] px-3 text-[11px] text-amber disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve plan
                  </button>
                ) : null}
                {ACTIVE_STATUSES.has(selected.status) ? (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(() =>
                        controlPlaneApi.cancelAutonomousTask(selected.task_id, 'Owner cancelled from Autonomous Core panel.'),
                      )
                    }
                    disabled={busy}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-sm border border-rust/40 bg-[#1d1110] px-3 text-[11px] text-rust disabled:opacity-50"
                  >
                    <Square className="h-3.5 w-3.5" /> Cancel
                  </button>
                ) : null}
              </div>

              {selected.status === 'awaiting_owner_input' && selected.clarifications.length > 0 ? (
                <div className="space-y-2 rounded-sm border border-amber/40 bg-[#1d1810] p-2">
                  <p className="text-[11px] text-amber">The core needs owner input before it can plan.</p>
                  <ul className="list-disc space-y-1 pl-4 text-[11px] text-muted">
                    {selected.clarifications.map((question) => (
                      <li key={question}>{question}</li>
                    ))}
                  </ul>
                  <textarea
                    value={clarifications}
                    onChange={(event) => setClarifications(event.target.value)}
                    rows={3}
                    placeholder="Answer one question per line."
                    className="w-full rounded-sm border border-line-strong bg-ink px-2 py-2 text-xs text-ivory"
                  />
                </div>
              ) : null}

              {selected.error ? (
                <p className="rounded-sm border border-rust/40 bg-[#1d1110] px-2 py-2 text-[11px] text-rust">
                  <XCircle className="mr-1 inline h-3.5 w-3.5" />
                  {selected.error.code}: {selected.error.message}
                </p>
              ) : null}

              {selected.research.performed ? (
                <div className="space-y-2">
                  <p className="text-[10px] uppercase tracking-[0.16em] text-muted">Research evidence</p>
                  {selected.research.evidence.length === 0 ? (
                    <p className="text-[11px] text-amber">No source passed the privacy and egress guards.</p>
                  ) : (
                    selected.research.evidence.map((entry) => (
                      <a
                        key={entry.evidence_id}
                        href={entry.url}
                        target="_blank"
                        rel="noreferrer"
                        className="block rounded-sm border border-line bg-surface p-2 text-[11px] text-muted hover:border-line-strong"
                      >
                        <span className="block text-ivory">{entry.title}</span>
                        <span className="mt-1 block font-mono text-[10px] text-jade">{entry.domain}</span>
                        <span className="mt-1 block line-clamp-2">{entry.excerpt}</span>
                      </a>
                    ))
                  )}
                  {selected.research.gaps.length > 0 ? (
                    <p className="text-[10px] text-amber">
                      {selected.research.gaps.length} source(s) refused by the guards.
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div>
                <p className="mb-1 text-[10px] uppercase tracking-[0.16em] text-muted">Events</p>
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {(detail?.events ?? []).slice().reverse().map((event) => (
                    <div key={event.event_id} className="flex items-start justify-between gap-2 border-b border-line/60 py-1 text-[10px]">
                      <span className="text-ivory">{event.event_type}</span>
                      <span className="text-muted">{event.outcome} · {formatTimestamp(event.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
