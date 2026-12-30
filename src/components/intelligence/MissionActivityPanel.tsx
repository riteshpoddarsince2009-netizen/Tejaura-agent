import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CheckCircle2, CircleDashed, Loader2, OctagonX, ShieldAlert } from 'lucide-react';

import { controlPlaneApi } from '../../api/client.ts';
import type { DelegationTaskItem } from '../../types/controlPlane.ts';
const TERMINAL = new Set(['COMPLETED', 'FAILED', 'CANCELLED']);

function humanStatus(status: string): string {
  return status
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function statusTone(status: string): string {
  if (status === 'COMPLETED') return 'text-jade';
  if (status === 'FAILED') return 'text-rust';
  if (status === 'WAITING_FOR_APPROVAL') return 'text-amber';
  if (status === 'RUNNING') return 'text-ivory';
  return 'text-quiet';
}

function StatusIcon({ status }: { status: string }) {
  if (status === 'COMPLETED') return <CheckCircle2 className="h-4 w-4 text-jade" aria-hidden="true" />;
  if (status === 'FAILED') return <OctagonX className="h-4 w-4 text-rust" aria-hidden="true" />;
  if (status === 'WAITING_FOR_APPROVAL') return <ShieldAlert className="h-4 w-4 text-amber" aria-hidden="true" />;
  if (status === 'RUNNING') return <Loader2 className="h-4 w-4 animate-spin text-ivory" aria-hidden="true" />;
  return <CircleDashed className="h-4 w-4 text-quiet" aria-hidden="true" />;
}

function agentLabel(agentId: string): string {
  return agentId
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function MissionActivityPanel({
  projectId,
  projectName,
  onOpenMission,
}: {
  projectId: string;
  projectName: string;
  onOpenMission?: () => void;
}) {
  const [tasks, setTasks] = useState<DelegationTaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await controlPlaneApi.listStage46Tasks({ project_id: projectId, limit: 50 });
      setTasks(result.tasks);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load mission activity.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 3_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const summary = useMemo(() => {
    const completed = tasks.filter((task) => task.status === 'COMPLETED').length;
    const failed = tasks.filter((task) => task.status === 'FAILED').length;
    const waiting = tasks.filter((task) => task.status === 'WAITING_FOR_APPROVAL').length;
    return { completed, failed, waiting, total: tasks.length };
  }, [tasks]);

  async function cancelTask(task: DelegationTaskItem) {
    setCancelling(task.task_id);
    try {
      await controlPlaneApi.cancelStage46Task(task.task_id, 'Cancelled by owner from the conversation.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel the task.');
    } finally {
      setCancelling(null);
    }
  }

  const progress = summary.total === 0 ? 0 : Math.round((summary.completed / summary.total) * 100);

  return (
    <section
      aria-label={`Mission activity for ${projectName}`}
      className="mt-4 overflow-hidden rounded-2xl border border-line bg-surface/40"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-jade">
            Mission activity · real execution
          </p>
          <h3 className="mt-1 truncate text-sm font-medium text-ivory">{projectName}</h3>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-muted" aria-live="polite">
            {summary.total === 0
              ? 'Waiting for planner'
              : `${summary.completed}/${summary.total} complete${summary.waiting ? ` · ${summary.waiting} approval` : ''}${summary.failed ? ` · ${summary.failed} failed` : ''}`}
          </span>
          {onOpenMission && (
            <button
              type="button"
              onClick={onOpenMission}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[10px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ivory"
            >
              Open
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="h-1 bg-line/40" aria-hidden="true">
        <div className="h-1 bg-jade transition-all" style={{ width: `${progress}%` }} />
      </div>

      <div className="max-h-80 overflow-y-auto px-4 py-3">
        {loading && tasks.length === 0 && <p className="text-xs text-muted">Loading activity…</p>}
        {error && (
          <p role="alert" className="text-xs leading-relaxed text-rust">
            {error}
          </p>
        )}
        {!loading && tasks.length === 0 && !error && (
          <p className="text-xs leading-relaxed text-muted">
            The planner has not produced tasks yet. This panel updates from the real mission ledger.
          </p>
        )}
        {tasks.length > 0 && (
          <ol className="space-y-3">
            {tasks.map((task) => {
              const terminal = TERMINAL.has(task.status);
              return (
                <li key={task.task_id} className="flex items-start gap-3">
                  <span className="mt-0.5 shrink-0">
                    <StatusIcon status={task.status} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <p className="text-xs font-medium text-ivory">{task.title}</p>
                      <span className={`font-mono text-[9px] uppercase tracking-[0.12em] ${statusTone(task.status)}`}>
                        {humanStatus(task.status)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-quiet">
                      {agentLabel(task.agent_id)} · {task.department}
                    </p>
                    {task.error && (
                      <p className="mt-1 text-[11px] leading-relaxed text-rust">
                        {task.error.code}: {task.error.message}
                      </p>
                    )}
                  </div>
                  {!terminal && (
                    <button
                      type="button"
                      onClick={() => void cancelTask(task)}
                      disabled={cancelling === task.task_id}
                      className="shrink-0 rounded-md px-2 py-1 text-[10px] text-quiet transition-colors hover:bg-surface-2 hover:text-rust disabled:opacity-50"
                    >
                      {cancelling === task.task_id ? 'Cancelling…' : 'Cancel'}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <p className="border-t border-line px-4 py-2 text-[10px] text-quiet">
        Updates every 3 seconds from persisted mission tasks. No simulated activity is shown.
      </p>
    </section>
  );
}
