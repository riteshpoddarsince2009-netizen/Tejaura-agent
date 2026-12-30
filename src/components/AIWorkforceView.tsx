import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { controlPlaneApi } from '../api/client.ts';
import type {
  DelegationMetrics,
  DelegationTaskEventItem,
  DelegationTaskItem,
  DelegationTaskStatus,
  DepartmentAgentItem,
  SandboxCapabilitiesItem,
  Stage46Overview,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';
import { AutonomousCorePanel } from './AutonomousCorePanel.tsx';
import { WorkforceOrgPanel } from './WorkforceOrgPanel.tsx';

interface AIWorkforceViewProps {
  onOpenApprovals?: () => void;
}

const STATUS_STYLES: Record<DelegationTaskStatus, string> = {
  CREATED: 'border-line-strong bg-surface text-muted',
  VALIDATING: 'border-jade/40 bg-[#0f1816] text-jade',
  QUEUED: 'border-jade/40 bg-[#0f1816] text-jade',
  ASSIGNED: 'border-jade/40 bg-[#0f1816] text-jade',
  RUNNING: 'border-jade/50 bg-[#0f1816] text-jade',
  WAITING_FOR_APPROVAL: 'border-amber/40 bg-[#1d1810] text-amber',
  RETRYING: 'border-orange-500/40 bg-orange-950/30 text-orange-200',
  COMPLETED: 'border-jade/40 bg-[#0f1816] text-jade',
  FAILED: 'border-rust/40 bg-[#1d1110] text-rust',
  CANCELLED: 'border-line-strong bg-surface text-muted',
};

const EMPTY_METRICS: DelegationMetrics = {
  counts: {
    CREATED: 0,
    VALIDATING: 0,
    QUEUED: 0,
    ASSIGNED: 0,
    RUNNING: 0,
    WAITING_FOR_APPROVAL: 0,
    RETRYING: 0,
    COMPLETED: 0,
    FAILED: 0,
    CANCELLED: 0,
  },
  active: 0,
  queued: 0,
  waiting_for_approval: 0,
  oldest_queued_age_ms: null,
  total: 0,
};

function statusLabel(status: DelegationTaskStatus): string {
  return status
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function MetricCard({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: string | number;
  tone: string;
  hint?: string;
}) {
  return (
    <div className="min-w-[96px] border-l border-line pl-4 first:border-l-0 first:pl-0">
      <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">{label}</p>
      <p className={`mt-1 text-2xl font-light tabular-nums ${tone}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-quiet">{hint}</p> : null}
    </div>
  );
}

function SandboxBanner({ sandbox }: { sandbox: SandboxCapabilitiesItem | null }) {
  if (!sandbox) {
    return (
      <div className="rounded-sm border border-amber/35 bg-[#1d1810] p-3 text-xs text-amber">
        Sandbox capabilities are unavailable. Delegated engineering work will fail closed.
      </div>
    );
  }
  if (sandbox.available === false) {
    const reasons = sandbox.runtime_capabilities?.reasons ?? [];
    return (
      <div className="flex items-start gap-3 rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">
            {sandbox.selected_provider} is selected but unavailable
          </p>
          <p className="mt-0.5 text-rust/80">
            Engineering execution fails closed until the container runtime and image are ready.
          </p>
          {reasons.length > 0 ? (
            <ul className="mt-1 list-disc pl-4 text-[11px] text-rust/80">
              {reasons.slice(0, 3).map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    );
  }
  if (sandbox.os_isolated) {
    return (
      <div className="flex items-start gap-3 rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div>
          <p className="font-medium">
            Real OS isolation active — {sandbox.selected_provider}
          </p>
          <p className="mt-0.5 text-jade/80">
            {sandbox.isolation_disclaimer ??
              'Engineering tasks run in a non-root, capability-dropped container with network disabled.'}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-3 rounded-sm border border-amber/40 bg-[#1d1810] p-3 text-xs text-amber">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium">Simulated sandbox — development only</p>
        <p className="mt-0.5 break-words text-amber/80">
          {sandbox.selected_provider} does not provide OS isolation. Production requires{' '}
          <span className="font-mono">TEJAURA_SANDBOX_PROVIDER=isolated_container_v1</span>.
        </p>
      </div>
    </div>
  );
}

function AgentCard({ agent }: { agent: DepartmentAgentItem }) {
  const def = agent.definition;
  const state = agent.state;
  const healthTone =
    state?.health === 'healthy'
      ? 'text-jade'
      : state?.health === 'degraded'
        ? 'text-amber'
        : state?.health === 'offline'
          ? 'text-rust'
          : 'text-muted';
  return (
    <div className="rounded-sm border border-line bg-surface p-4 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ivory">{def.name}</p>
          <p className="mt-0.5 text-[11px] uppercase tracking-wide text-jade">
            {def.department}
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-line-strong bg-surface/70 px-2 py-0.5 text-[10px] font-mono text-muted">
          {def.permitted_autonomy_level}
        </span>
      </div>
      <p className="text-xs text-muted leading-relaxed">{def.role}</p>
      <div className="flex flex-wrap gap-1">
        {def.capabilities.slice(0, 4).map((capability) => (
          <span
            key={capability}
            className="rounded-md border border-line bg-ink px-1.5 py-0.5 text-[10px] text-muted"
          >
            {capability.replace(/_/g, ' ')}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2 border-t border-line pt-2 text-[11px]">
        <div>
          <p className="text-quiet">Health</p>
          <p className={`font-medium capitalize ${healthTone}`}>{state?.health ?? 'unknown'}</p>
        </div>
        <div>
          <p className="text-quiet">Done</p>
          <p className="font-medium tabular-nums text-ivory">{state?.tasks_completed ?? 0}</p>
        </div>
        <div>
          <p className="text-quiet">Failed</p>
          <p className="font-medium tabular-nums text-ivory">{state?.tasks_failed ?? 0}</p>
        </div>
      </div>
      <p className="text-[10px] text-quiet">
        {def.allowed_tool_ids.length} tools · depth {def.max_delegation_depth} ·{' '}
        {def.allowed_delegate_ids.length} delegates
      </p>
    </div>
  );
}

export function AIWorkforceView({ onOpenApprovals }: AIWorkforceViewProps) {
  const [overview, setOverview] = useState<Stage46Overview | null>(null);
  const [metrics, setMetrics] = useState<DelegationMetrics>(EMPTY_METRICS);
  const [tasks, setTasks] = useState<DelegationTaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [objective, setObjective] = useState('');
  const [contextText, setContextText] = useState('{}');
  const [environment, setEnvironment] = useState<'sandbox' | 'local' | 'staging'>('local');

  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<DelegationTaskStatus | 'all'>('all');
  const [selectedTask, setSelectedTask] = useState<DelegationTaskItem | null>(null);
  const [selectedEvents, setSelectedEvents] = useState<DelegationTaskEventItem[]>([]);
  const [cancelReason, setCancelReason] = useState('Owner cancelled this task.');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewRes, tasksRes] = await Promise.all([
        controlPlaneApi.getStage46Overview(),
        controlPlaneApi.listStage46Tasks({
          project_id: selectedProjectId === 'all' ? undefined : selectedProjectId,
          status: statusFilter === 'all' ? undefined : statusFilter,
          limit: 100,
        }),
      ]);
      setOverview(overviewRes);
      setMetrics(tasksRes.metrics);
      setTasks(tasksRes.tasks);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load AI workforce state.');
    } finally {
      setLoading(false);
    }
  }, [selectedProjectId, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openTask(taskId: string) {
    try {
      const detail = await controlPlaneApi.getStage46Task(taskId);
      setSelectedTask(detail.task);
      setSelectedEvents(detail.events);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load task detail.');
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let context: Record<string, unknown> = {};
      if (contextText.trim().length > 0) {
        const parsed = JSON.parse(contextText) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error('Context must be a JSON object.');
        }
        context = parsed as Record<string, unknown>;
      }
      const res = await controlPlaneApi.createStage46Project({
        name: name.trim(),
        objective: objective.trim(),
        context,
        environment,
      });
      setNotice(
        res.duplicate
          ? `Objective already exists as project ${res.project.project_id}.`
          : `Objective queued: ${res.project.name}. The CEO agent is ready to plan.`,
      );
      setShowForm(false);
      setName('');
      setObjective('');
      setContextText('{}');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create objective.');
    } finally {
      setBusy(false);
    }
  }

  async function handleProcessQueue() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await controlPlaneApi.processStage46Queue(10);
      setNotice(
        `Processed ${res.summary.processed} task(s): ${res.summary.completed} completed, ${res.summary.failed} failed, ${res.summary.waiting_for_approval} waiting for owner approval.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Queue processing failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!selectedTask) return;
    setBusy(true);
    setError(null);
    try {
      const res = await controlPlaneApi.cancelStage46Task(
        selectedTask.task_id,
        cancelReason.trim(),
      );
      setNotice(`Cancelled ${res.cancelled_count} task(s).`);
      setSelectedTask(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAcknowledge(alertId: string) {
    setBusy(true);
    try {
      await controlPlaneApi.acknowledgeStage46Alert(alertId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to acknowledge alert.');
    } finally {
      setBusy(false);
    }
  }

  const activeAgents = useMemo(
    () =>
      (overview?.agents ?? []).filter(
        (agent) => (agent.state?.status ?? 'active') === 'active',
      ).length,
    [overview],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
            Owner-scoped objectives
          </p>
          <h2 className="mt-2 font-serif text-4xl leading-none tracking-[-0.03em] text-ivory sm:text-5xl">
            Missions
          </h2>
          <p className="mt-3 max-w-2xl text-sm font-light leading-relaxed text-muted">
            Real objectives, real task trees. Department agents plan and execute inside
            sandbox boundaries; every external or irreversible action waits for your decision.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || busy}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs font-medium text-ivory hover:border-line-strong disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleProcessQueue()}
            disabled={
              busy ||
              metrics.counts.CREATED +
                metrics.counts.VALIDATING +
                metrics.counts.QUEUED +
                metrics.counts.RETRYING ===
                0
            }
            className="min-h-[44px] inline-flex items-center gap-2 rounded-sm bg-ivory px-4 text-xs font-medium text-ink hover:bg-white disabled:opacity-50"
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            Run queue
          </button>
          <button
            type="button"
            onClick={() => setShowForm((value) => !value)}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-sm border border-jade/40 bg-[#0f1816] px-3 text-xs font-medium text-jade hover:bg-[#0f1816]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New objective
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade">
          {notice}
        </div>
      ) : null}

      <SandboxBanner sandbox={overview?.sandbox ?? null} />

      <AutonomousCorePanel />

      <WorkforceOrgPanel />

      <div className="flex flex-wrap items-start gap-x-6 gap-y-4 border-y border-line py-5 sm:gap-x-8">
        <MetricCard label="Agents active" value={activeAgents} tone="text-jade" />
        <MetricCard label="Running" value={metrics.active} tone="text-jade" />
        <MetricCard label="Queued" value={metrics.queued} tone="text-jade" />
        <MetricCard
          label="Waiting owner"
          value={metrics.waiting_for_approval}
          tone="text-amber"
          hint="Approval Inbox"
        />
        <MetricCard
          label="Completed"
          value={metrics.counts.COMPLETED}
          tone="text-jade"
        />
        <MetricCard label="Failed" value={metrics.counts.FAILED} tone="text-rust" />
      </div>

      {showForm ? (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-sm border border-jade/35 bg-surface p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ivory">Delegate a new objective</h3>
            <span className="text-[11px] text-quiet">Owner L4 only</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-xs text-muted">
              Project name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                maxLength={160}
                className="mt-1 w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
                placeholder="Q4 launch site"
              />
            </label>
            <label className="block text-xs text-muted">
              Environment
              <select
                value={environment}
                onChange={(e) =>
                  setEnvironment(e.target.value as 'sandbox' | 'local' | 'staging')
                }
                className="mt-1 w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              >
                <option value="sandbox">Sandbox</option>
                <option value="local">Local</option>
                <option value="staging">Staging</option>
              </select>
            </label>
            <label className="block text-xs text-muted">
              Context JSON (optional)
              <input
                value={contextText}
                onChange={(e) => setContextText(e.target.value)}
                className="mt-1 w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
                placeholder='{"brand":"Tejaura"}'
              />
            </label>
          </div>
          <label className="block text-xs text-muted">
            Objective
            <textarea
              value={objective}
              onChange={(e) => setObjective(e.target.value)}
              required
              minLength={8}
              maxLength={4000}
              rows={3}
              className="mt-1 w-full rounded-sm border border-line-strong bg-ink px-3 py-2 text-xs text-ivory focus:border-jade focus:outline-none"
              placeholder="Build the marketing site, prepare SEO and content, run tests, and prepare the launch package for owner approval."
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] rounded-sm bg-ivory px-4 text-xs font-medium text-ink hover:bg-white disabled:opacity-50"
            >
              Create objective
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[44px] rounded-sm border border-line-strong px-4 text-xs text-muted hover:border-line-strong"
            >
              Cancel
            </button>
            <span className="text-[11px] text-quiet">
              Publishing and external actions always require a separate owner approval.
            </span>
          </div>
        </form>
      ) : null}

      <section className="space-y-3">
        <div className="flex items-end justify-between gap-4 border-b border-line pb-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-jade" aria-hidden="true" />
            <h3 className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
              Mission ledger
            </h3>
          </div>
          <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
            {(overview?.projects ?? []).length} objectives
          </span>
        </div>
        <div className="border border-line bg-surface/40">
          <button
            type="button"
            onClick={() => setSelectedProjectId('all')}
            className={`flex w-full items-center justify-between gap-4 border-b border-line border-l-2 px-4 py-3 text-left transition-colors ${
              selectedProjectId === 'all'
                ? 'border-l-jade bg-[#0f1816]'
                : 'border-l-transparent hover:bg-surface'
            }`}
          >
            <span>
              <span className="block text-xs font-medium text-ivory">All objectives</span>
              <span className="mt-1 block text-[11px] text-quiet">
                Every delegated task across projects
              </span>
            </span>
            <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
              All
            </span>
          </button>
          {(overview?.projects ?? []).map((project) => (
            <button
              type="button"
              key={project.project_id}
              onClick={() => setSelectedProjectId(project.project_id)}
              className={`flex w-full items-center justify-between gap-4 border-b border-line border-l-2 px-4 py-3 text-left transition-colors ${
                selectedProjectId === project.project_id
                  ? 'border-l-jade bg-[#0f1816]'
                  : 'border-l-transparent hover:bg-surface'
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-ivory">
                  {project.name}
                </span>
                <span className="mt-1 block truncate text-[11px] text-muted">
                  {project.objective}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-mono text-[9px] uppercase tracking-[0.08em] text-quiet">
                  {formatTimestamp(project.created_at)}
                </span>
                <span className="mt-1 block font-mono text-[9px] text-quiet">
                  {project.project_id.slice(0, 12)}
                </span>
              </span>
            </button>
          ))}
          {(overview?.projects ?? []).length === 0 ? (
            <div className="p-6 text-center text-xs text-quiet">
              No objectives yet. Create one to start the CEO planner.
            </div>
          ) : null}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-jade" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ivory">Delegation pipeline</h3>
          </div>
          <div className="flex items-center gap-2">
            <label className="text-[11px] text-quiet" htmlFor="stage46-status-filter">
              Status
            </label>
            <select
              id="stage46-status-filter"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as DelegationTaskStatus | 'all')
              }
              className="min-h-[40px] rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory"
            >
              <option value="all">All</option>
              {Object.keys(STATUS_STYLES).map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status as DelegationTaskStatus)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto rounded-sm border border-line">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="bg-surface text-[10px] uppercase tracking-wide text-quiet">
              <tr>
                <th className="px-3 py-2 font-medium">Task</th>
                <th className="px-3 py-2 font-medium">Agent</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Depth</th>
                <th className="px-3 py-2 font-medium">Retry</th>
                <th className="px-3 py-2 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {tasks.map((task) => (
                <tr
                  key={task.task_id}
                  onClick={() => void openTask(task.task_id)}
                  className="cursor-pointer bg-ink/40 hover:bg-surface"
                >
                  <td className="px-3 py-2">
                    <p className="font-medium text-ivory">{task.title}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-quiet">
                      {task.task_id}
                    </p>
                  </td>
                  <td className="px-3 py-2">
                    <p className="text-muted">{task.agent_id}</p>
                    <p className="text-[10px] uppercase text-quiet">{task.department}</p>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLES[task.status]}`}
                    >
                      {statusLabel(task.status)}
                    </span>
                    {task.approval_id ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenApprovals?.();
                        }}
                        className="ml-2 text-[10px] text-amber underline underline-offset-2"
                      >
                        Approval
                      </button>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted">
                    {task.depth}/{task.max_depth}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted">
                    {task.retry_count}/{task.max_retries}
                  </td>
                  <td className="px-3 py-2 text-quiet">
                    {formatTimestamp(task.updated_at)}
                  </td>
                </tr>
              ))}
              {tasks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-quiet">
                    No delegated tasks for this filter.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <details className="border-t border-line pt-5">
        <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.18em] text-quiet transition-colors hover:text-ivory">
          Department agents ({overview?.agents?.length ?? 0})
        </summary>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
          {(overview?.agents ?? []).map((agent) => (
            <AgentCard key={agent.definition.id} agent={agent} />
          ))}
        </div>
      </details>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <section className="rounded-sm border border-line bg-surface p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-jade" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ivory">Model workers</h3>
          </div>
          {(overview?.workers ?? []).length === 0 ? (
            <p className="text-xs text-quiet">
              No model worker heartbeat yet. Local planning is deterministic; AirLLM is optional.
            </p>
          ) : (
            (overview?.workers ?? []).map((worker) => (
              <div key={worker.worker_id} className="rounded-sm border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-ivory">{worker.worker_id}</p>
                  <span
                    className={`text-[10px] font-medium ${
                      worker.health === 'healthy' ? 'text-jade' : 'text-rust'
                    }`}
                  >
                    {worker.health}
                  </span>
                </div>
                <p className="mt-1 font-mono text-[10px] text-quiet">{worker.endpoint}</p>
                <p className="mt-1 text-[11px] text-muted">
                  {worker.runtime_type} · latency {worker.latency_ms ?? '—'}ms ·{' '}
                  {worker.models.length} model(s)
                </p>
              </div>
            ))
          )}
        </section>

        <section className="rounded-sm border border-line bg-surface p-4 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-ivory">Execution alerts</h3>
          </div>
          {(overview?.alerts ?? []).length === 0 ? (
            <p className="text-xs text-quiet">No open alerts.</p>
          ) : (
            (overview?.alerts ?? []).map((alert) => (
              <div
                key={alert.alert_id}
                className={`rounded-sm border p-3 ${
                  alert.severity === 'critical'
                    ? 'border-rust/40 bg-[#1d1110]'
                    : alert.severity === 'warning'
                      ? 'border-amber/35 bg-[#1d1810]'
                      : 'border-line'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] font-medium text-ivory">
                    {alert.code} · {alert.severity}
                  </p>
                  {alert.acknowledged_at ? (
                    <span className="text-[10px] text-jade">Acknowledged</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleAcknowledge(alert.alert_id)}
                      disabled={busy}
                      className="text-[10px] text-jade underline underline-offset-2"
                    >
                      Acknowledge
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-muted">{alert.message}</p>
                <p className="mt-1 text-[10px] text-quiet">
                  {formatTimestamp(alert.created_at)}
                </p>
              </div>
            ))
          )}
        </section>
      </div>

      {selectedTask ? (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/70 p-3">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-sm border border-line-strong bg-surface p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-ivory">{selectedTask.title}</p>
                <p className="mt-0.5 font-mono text-[10px] text-quiet">
                  {selectedTask.task_id} · {selectedTask.agent_id} · depth {selectedTask.depth}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                className="rounded-sm border border-line-strong px-2 py-1 text-xs text-muted"
              >
                Close
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLES[selectedTask.status]}`}
              >
                {statusLabel(selectedTask.status)}
              </span>
              {selectedTask.error ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-rust">
                  <XCircle className="h-3 w-3" aria-hidden="true" />
                  {selectedTask.error.code}
                </span>
              ) : null}
              {selectedTask.status === 'COMPLETED' ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-jade">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Completed
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1 text-[11px] text-quiet">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {formatTimestamp(selectedTask.updated_at)}
              </span>
            </div>

            <p className="text-xs text-muted">{selectedTask.description}</p>

            {selectedTask.error ? (
              <div className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-[11px] text-rust">
                {selectedTask.error.message}
              </div>
            ) : null}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <p className="mb-1 text-[11px] font-medium text-muted">Input</p>
                <pre className="max-h-60 overflow-auto rounded-sm border border-line bg-ink p-2 text-[10px] text-muted">
                  {pretty(selectedTask.input)}
                </pre>
              </div>
              <div>
                <p className="mb-1 text-[11px] font-medium text-muted">Output</p>
                <pre className="max-h-60 overflow-auto rounded-sm border border-line bg-ink p-2 text-[10px] text-muted">
                  {pretty(selectedTask.output)}
                </pre>
              </div>
            </div>

            <div>
              <p className="mb-1 text-[11px] font-medium text-muted">Event timeline</p>
              <div className="space-y-1">
                {selectedEvents.map((event) => (
                  <div
                    key={event.event_id}
                    className="rounded-sm border border-line px-2 py-1.5 text-[10px]"
                  >
                    <span className="text-muted">{event.event_type}</span>
                    <span className="text-quiet">
                      {' '}
                      · {event.from_status ?? '—'} → {event.to_status ?? '—'} ·{' '}
                      {event.actor_id} · {formatTimestamp(event.created_at)}
                    </span>
                    {event.message ? (
                      <p className="mt-0.5 text-quiet">{event.message}</p>
                    ) : null}
                  </div>
                ))}
                {selectedEvents.length === 0 ? (
                  <p className="text-[11px] text-quiet">No events recorded.</p>
                ) : null}
              </div>
            </div>

            {['QUEUED', 'CREATED', 'WAITING_FOR_APPROVAL', 'RETRYING'].includes(
              selectedTask.status,
            ) ? (
              <div className="flex flex-col sm:flex-row gap-2 border-t border-line pt-3">
                <input
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="min-h-[44px] flex-1 rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory"
                  placeholder="Cancellation reason"
                />
                <button
                  type="button"
                  onClick={() => void handleCancel()}
                  disabled={busy || cancelReason.trim().length < 2}
                  className="min-h-[44px] rounded-sm border border-rust/40 bg-[#1d1110] px-4 text-xs font-medium text-rust disabled:opacity-50"
                >
                  Cancel task tree
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
