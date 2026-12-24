import { AlertTriangle, Database, Play, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import type {
  ComputeNodeItem,
  ModelInventoryItem,
  OperationalFindingItem,
  OperationalIntelligenceResponse,
  OrchestratedTask,
  SystemOverviewResponse,
} from '../types/controlPlane.ts';
import {
  formatTaskStatusLabel,
  formatTimestamp,
  getTaskStatusTextClass,
} from './formatters.ts';

interface OverviewViewProps {
  overview: SystemOverviewResponse | null;
  tasks: OrchestratedTask[];
  models: ModelInventoryItem[];
  computeNodes: ComputeNodeItem[];
  loading: boolean;
  tickBusy: boolean;
  operations: OperationalIntelligenceResponse | null;
  opsBusy: boolean;
  onRefresh: () => void;
  onRefreshOperations: () => void;
  onEvaluateOperations: () => void;
  onAcknowledgeFinding: (findingId: string) => void;
  onResolveFinding: (findingId: string) => void;
  onCreateBackup: () => void;
  onVerifyLatestBackup: () => void;
  onRunRecovery: (kind: 'health_recheck' | 'task_reconciliation' | 'mission_reconciliation') => void;
  onRunWorkerTick: () => void;
  onOpenNewTask: () => void;
  onSelectTask: (taskId: string) => void;
  onNavigateTab: (
    dest: 'tasks' | 'approvals' | 'models' | 'schedules' | 'policy' | 'audit' | 'security',
  ) => void;
}

export function OverviewView({
  overview,
  tasks,
  models,
  computeNodes,
  loading,
  tickBusy,
  operations,
  opsBusy,
  onRefresh,
  onRunWorkerTick,
  onRefreshOperations,
  onEvaluateOperations,
  onAcknowledgeFinding,
  onResolveFinding,
  onCreateBackup,
  onVerifyLatestBackup,
  onRunRecovery,
  onOpenNewTask,
  onSelectTask,
  onNavigateTab,
}: OverviewViewProps) {
  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 rounded-sm border border-line bg-surface animate-pulse"
            />
          ))}
        </div>
        <div className="h-44 rounded-sm border border-line bg-surface animate-pulse" />
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="rounded-sm border border-rust/40 bg-[#1d1110] p-5 text-sm text-rust flex items-center justify-between gap-4">
        <span>System overview data is currently unavailable.</span>
        <button
          type="button"
          onClick={onRefresh}
          className="min-h-[44px] px-4 rounded-sm border border-rust/40 text-xs font-medium hover:bg-rust/10 whitespace-nowrap"
        >
          Retry
        </button>
      </div>
    );
  }

  const queuedPlusRunning =
    (overview.counts.tasks_by_status.queued ?? 0) +
    (overview.counts.tasks_by_status.running ?? 0);
  const recentTasks = tasks.slice(0, 5);
  const latestMigration =
    overview.persistence.migrations_applied[
      overview.persistence.migrations_applied.length - 1
    ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ivory">
            System Overview
          </h2>
          <p className="text-xs text-muted mt-0.5 tabular-nums">
            Signed in as {overview.owner.username} ({overview.owner.owner_id}) · Primary runtime: {overview.worker.primary_runtime}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRunWorkerTick}
            disabled={tickBusy}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm border border-line-strong bg-surface px-3.5 text-xs font-medium text-ivory hover:bg-surface-2 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
            <span>{tickBusy ? 'Running Tick…' : 'Run Worker Tick'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenNewTask}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm bg-ivory px-4 text-xs font-medium text-ink hover:bg-white whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New Task</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh overview"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-sm border border-line bg-surface text-muted hover:text-ivory hover:bg-surface-2"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {overview.counts.pending_approvals > 0 && (
        <div className="rounded-sm border border-amber/40 bg-[#1d1810] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-amber tabular-nums">
              {overview.counts.pending_approvals} approval request
              {overview.counts.pending_approvals === 1 ? '' : 's'} waiting for owner sign-off
            </p>
            <p className="text-xs text-amber/80 mt-0.5">
              Supervised L3/L4 tasks remain paused until explicitly approved or rejected.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('approvals')}
            className="min-h-[44px] px-4 rounded-sm bg-amber/10 border border-amber/40 text-xs font-medium text-amber hover:bg-amber/20 whitespace-nowrap shrink-0"
          >
            Review Inbox
          </button>
        </div>
      )}

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-jade" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-ivory">Operational Intelligence</h3>
              <p className="text-xs text-muted mt-0.5">
                Evidence-based findings, resource pressure, backups, and deployment readiness.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onEvaluateOperations}
              disabled={opsBusy}
              className="min-h-[44px] px-3.5 rounded-sm border border-line-strong bg-surface-2 text-xs font-medium text-ivory hover:bg-surface disabled:opacity-50 whitespace-nowrap"
            >
              {opsBusy ? 'Checking…' : 'Run Operational Check'}
            </button>
            <button
              type="button"
              onClick={onRefreshOperations}
              aria-label="Refresh operational intelligence"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-sm border border-line bg-surface text-muted hover:text-ivory hover:bg-surface-2"
            >
              <RefreshCw className={`h-4 w-4 ${opsBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
            </button>
          </div>
        </div>

        {!operations ? (
          <p className="text-xs text-muted">Operational intelligence has not been loaded yet.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-sm border border-line bg-ink/30 p-3">
                <div className="text-xs text-muted">Status</div>
                <div className={`mt-1 text-sm font-semibold capitalize ${
                  operations.summary.status === 'critical'
                    ? 'text-rust'
                    : operations.summary.status === 'degraded'
                      ? 'text-amber'
                      : operations.summary.status === 'attention'
                        ? 'text-amber'
                        : 'text-jade'
                }`}>
                  {operations.summary.status}
                </div>
                <div className="text-xs text-muted mt-0.5 tabular-nums">
                  {operations.summary.confirmed} confirmed · {operations.summary.suspected} suspected
                </div>
              </div>
              <div className="rounded-sm border border-line bg-ink/30 p-3">
                <div className="text-xs text-muted">Resources</div>
                <div className="mt-1 text-sm font-semibold text-ivory font-mono tabular-nums">
                  CPU {operations.resources.cpu_percent === null ? 'n/a' : `${operations.resources.cpu_percent.toFixed(1)}%`}
                </div>
                <div className="text-xs text-muted mt-0.5 font-mono tabular-nums">
                  RAM {operations.resources.memory_percent === null ? 'n/a' : `${operations.resources.memory_percent.toFixed(1)}%`} · Disk {operations.resources.disk_percent === null ? 'n/a' : `${operations.resources.disk_percent.toFixed(1)}%`}
                </div>
              </div>
              <div className="rounded-sm border border-line bg-ink/30 p-3">
                <div className="text-xs text-muted">Database</div>
                <div className={`mt-1 text-sm font-semibold font-mono ${
                  operations.storage.integrity === 'ok' ? 'text-jade' : 'text-rust'
                }`}>
                  {operations.storage.integrity}
                </div>
                <div className="text-xs text-muted mt-0.5 font-mono tabular-nums">
                  {(operations.storage.db_bytes / 1024 / 1024).toFixed(2)} MB
                </div>
              </div>
              <div className="rounded-sm border border-line bg-ink/30 p-3">
                <div className="text-xs text-muted">Deployment</div>
                <div className="mt-1 text-sm font-semibold text-amber">
                  {operations.deployment_readiness.production_decision}
                </div>
                <div className="text-xs text-muted mt-0.5">
                  {operations.deployment_readiness.overall} · owner approval required
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-ivory">Active Findings</h4>
                  <span className="text-xs text-muted tabular-nums">
                    {operations.findings.filter((finding) => finding.status !== 'resolved').length} open
                  </span>
                </div>
                {operations.findings.filter((finding) => finding.status !== 'resolved').length === 0 ? (
                  <p className="text-xs text-muted">No active findings. Run a check to evaluate current signals.</p>
                ) : (
                  <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                    {operations.findings
                      .filter((finding) => finding.status !== 'resolved')
                      .slice(0, 6)
                      .map((finding: OperationalFindingItem) => (
                        <div key={finding.finding_id} className="rounded-sm border border-line bg-ink/30 p-3 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`text-[10px] uppercase tracking-wide font-semibold ${
                                  finding.severity === 'critical' || finding.severity === 'high'
                                    ? 'text-rust'
                                    : finding.severity === 'medium'
                                      ? 'text-amber'
                                      : 'text-muted'
                                }`}>
                                  {finding.severity}
                                </span>
                                <span className="text-[10px] uppercase tracking-wide text-muted">
                                  {finding.classification} · {Math.round(finding.confidence * 100)}%
                                </span>
                                <span className="text-[10px] text-muted">×{finding.occurrences}</span>
                              </div>
                              <p className="text-xs font-medium text-ivory mt-0.5">{finding.title}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => onAcknowledgeFinding(finding.finding_id)}
                              className="text-[10px] px-2 py-1 rounded-sm border border-line text-muted hover:text-ivory hover:bg-surface-2 whitespace-nowrap"
                            >
                              Acknowledge
                            </button>
                          </div>
                          <p className="text-xs text-muted">{finding.detail}</p>
                          <p className="text-xs text-jade/90">{finding.recommendation}</p>
                          {finding.evidence.length > 0 && (
                            <details className="text-[11px] text-muted">
                              <summary className="cursor-pointer hover:text-ivory">Evidence ({finding.evidence.length})</summary>
                              <ul className="mt-1 space-y-0.5 font-mono break-all">
                                {finding.evidence.slice(0, 5).map((item, index) => (
                                  <li key={index}>{item}</li>
                                ))}
                              </ul>
                            </details>
                          )}
                          {finding.status === 'acknowledged' && (
                            <button
                              type="button"
                              onClick={() => onResolveFinding(finding.finding_id)}
                              className="text-[10px] px-2 py-1 rounded-sm border border-jade/40 text-jade hover:bg-jade/10"
                            >
                              Mark resolved
                            </button>
                          )}
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-ivory">Recovery & Backup</h4>
                <div className="rounded-sm border border-line bg-ink/30 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Latest backup</span>
                    <span className="text-ivory font-mono text-[11px] truncate">
                      {operations.latest_backup ? `${operations.latest_backup.status} · ${operations.latest_backup.backup_id.slice(0, 24)}` : 'none'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">Scheduler</span>
                    <span className="text-ivory font-mono text-[11px]">
                      {operations.scheduler.last_tick_at ? formatTimestamp(operations.scheduler.last_tick_at) : 'no tick trace'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button type="button" onClick={onCreateBackup} disabled={opsBusy} className="min-h-[36px] px-2.5 rounded-sm border border-line-strong text-[11px] text-ivory hover:bg-surface-2 disabled:opacity-50">
                      Create Backup
                    </button>
                    <button type="button" onClick={onVerifyLatestBackup} disabled={opsBusy || !operations.latest_backup} className="min-h-[36px] px-2.5 rounded-sm border border-line-strong text-[11px] text-ivory hover:bg-surface-2 disabled:opacity-50">
                      Verify Latest
                    </button>
                    <button type="button" onClick={() => onRunRecovery('health_recheck')} disabled={opsBusy} className="min-h-[36px] px-2.5 rounded-sm border border-line-strong text-[11px] text-ivory hover:bg-surface-2 disabled:opacity-50">
                      Recheck Health
                    </button>
                    <button type="button" onClick={() => onRunRecovery('task_reconciliation')} disabled={opsBusy} className="min-h-[36px] px-2.5 rounded-sm border border-line-strong text-[11px] text-ivory hover:bg-surface-2 disabled:opacity-50">
                      Reconcile Tasks
                    </button>
                    <button type="button" onClick={() => onRunRecovery('mission_reconciliation')} disabled={opsBusy} className="min-h-[36px] px-2.5 rounded-sm border border-line-strong text-[11px] text-ivory hover:bg-surface-2 disabled:opacity-50">
                      Reconcile Missions
                    </button>
                  </div>
                  {operations.recovery_actions.length > 0 && (
                    <div className="pt-1 border-t border-line space-y-1">
                      {operations.recovery_actions.slice(0, 3).map((action) => (
                        <div key={action.action_id} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-muted truncate">{action.kind}</span>
                          <span className={action.status === 'failed' ? 'text-rust' : 'text-jade'}>{action.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="rounded-sm border border-line bg-ink/30 p-3 space-y-1 text-xs">
                  <div className="flex items-center gap-1.5 text-muted">
                    {operations.deployment_readiness.overall === 'not-ready' ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-rust" aria-hidden="true" />
                    ) : (
                      <Database className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                    )}
                    <span>Deployment readiness: {operations.deployment_readiness.overall}</span>
                  </div>
                  {operations.deployment_readiness.checks
                    .filter((check) => check.status === 'fail' || check.status === 'warn')
                    .slice(0, 4)
                    .map((check) => (
                      <div key={check.check_id} className="text-[11px] text-muted">
                        <span className={check.status === 'fail' ? 'text-rust' : 'text-amber'}>{check.label}</span>
                        {' — '}{check.detail}
                      </div>
                    ))}
                  <p className="text-[11px] text-amber pt-1">
                    Production decision: {operations.deployment_readiness.production_decision}. Owner approval is required.
                  </p>
                </div>
              </div>
            </div>
          </>
        )}
      </section>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-sm border border-line bg-surface p-4">
          <div className="text-xs text-muted">Queued & Running</div>
          <div className="mt-1.5 text-2xl font-semibold text-ivory font-mono tabular-nums">
            {queuedPlusRunning}
          </div>
          <div className="mt-1 text-xs text-muted tabular-nums">
            {overview.counts.tasks_by_status.succeeded ?? 0} succeeded ·{' '}
            {overview.counts.tasks_by_status.failed ?? 0} failed
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('approvals')}
          className="text-left rounded-sm border border-line bg-surface p-4 hover:border-jade/50 transition-colors"
        >
          <div className="text-xs text-muted">Pending Approvals</div>
          <div
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              overview.counts.pending_approvals > 0
                ? 'text-amber'
                : 'text-ivory'
            }`}
          >
            {overview.counts.pending_approvals}
          </div>
          <div className="mt-1 text-xs text-muted">
            Owner-only approval gate
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('models')}
          className="text-left rounded-sm border border-line bg-surface p-4 hover:border-jade/50 transition-colors"
        >
          <div className="text-xs text-muted">Verified Models</div>
          <div className="mt-1.5 text-2xl font-semibold text-jade font-mono tabular-nums">
            {overview.counts.verified_enabled_models} / {overview.counts.registered_models}
          </div>
          <div className="mt-1 text-xs text-muted tabular-nums">
            {overview.counts.online_compute_nodes} compute node online
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('schedules')}
          className="text-left rounded-sm border border-line bg-surface p-4 hover:border-jade/50 transition-colors"
        >
          <div className="text-xs text-muted">Active Schedules</div>
          <div className="mt-1.5 text-2xl font-semibold text-ivory font-mono tabular-nums">
            {overview.counts.active_schedules} / {overview.counts.total_schedules}
          </div>
          <div className="mt-1 text-xs text-muted tabular-nums">
            {overview.worker.active_leases} active worker lease
          </div>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-semibold text-ivory">
            Control Plane Health & Persistence
          </h3>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div>
              <dt className="text-muted">Database Engine</dt>
              <dd className="text-ivory font-mono mt-0.5">
                {overview.persistence.engine} (v{latestMigration?.version ?? 0})
              </dd>
            </div>
            <div>
              <dt className="text-muted">Worker ID</dt>
              <dd className="text-ivory font-mono mt-0.5 truncate">
                {overview.worker.worker_id}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Primary Runtime</dt>
              <dd className="text-jade font-mono mt-0.5">
                {overview.worker.primary_runtime}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Paid API Fallback</dt>
              <dd className="text-jade font-mono mt-0.5">
                {overview.worker.paid_api_fallback_enabled ? 'Enabled' : 'Disabled'}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Trusted Endpoints</dt>
              <dd className="text-ivory font-mono tabular-nums mt-0.5">
                {overview.counts.trusted_endpoints}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Session Expires</dt>
              <dd className="text-ivory font-mono tabular-nums mt-0.5">
                {formatTimestamp(overview.owner.expires_at)}
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ivory">
              Compute Nodes & Model Summary
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('models')}
              className="text-xs text-jade hover:text-jade font-medium"
            >
              Inspect Runtimes
            </button>
          </div>
          {computeNodes.length === 0 ? (
            <p className="text-xs text-muted">No compute nodes registered.</p>
          ) : (
            <div className="divide-y divide-line">
              {computeNodes.map((node) => (
                <div key={node.node_id} className="py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-ivory truncate">
                      {node.name}
                    </span>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        node.online ? 'text-jade' : 'text-rust'
                      }`}
                    >
                      {node.online ? 'Online' : 'Offline'}
                    </span>
                  </div>
                  <div className="text-xs text-muted mt-0.5 font-mono tabular-nums">
                    {node.node_id} · {node.available_ram_mb}/{node.total_ram_mb} MB RAM · {node.supported_runtimes.join(', ')}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="pt-1 border-t border-line text-xs text-muted tabular-nums">
            {models.length === 0
              ? 'No open-weight models registered in local-models.json yet.'
              : `${models.length} local model(s) registered · ${models.filter((m) => m.runtime_type === 'airllm').length} targeting AirLLM.`}
          </div>
        </section>
      </div>

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-ivory">
            Recent Task Activity
          </h3>
          <button
            type="button"
            onClick={() => onNavigateTab('tasks')}
            className="text-xs text-jade hover:text-jade font-medium"
          >
            View All Tasks
          </button>
        </div>

        {recentTasks.length === 0 ? (
          <div className="py-6 text-center space-y-3">
            <p className="text-sm text-muted">
              No tasks have been queued yet.
            </p>
            <button
              type="button"
              onClick={onOpenNewTask}
              className="min-h-[44px] inline-flex items-center gap-2 rounded-sm bg-ivory px-4 text-xs font-medium text-ink hover:bg-white"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create First Governed Task</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-line">
            {recentTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task.id)}
                className="w-full min-h-[52px] py-3 text-left flex items-center justify-between gap-3 hover:bg-surface/50 rounded-sm px-2 -mx-2 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-ivory truncate">
                    {task.title}
                  </div>
                  <div className="text-xs text-muted font-mono tabular-nums mt-0.5 truncate">
                    {task.action} · {task.autonomy_level} · {task.environment} ·{' '}
                    {formatTimestamp(task.updated_at)}
                  </div>
                </div>
                <span
                  className={`text-xs font-medium whitespace-nowrap shrink-0 ${getTaskStatusTextClass(task.status)}`}
                >
                  {formatTaskStatusLabel(task.status)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
