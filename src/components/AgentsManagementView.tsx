import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bot, History, Pause, Play, Plus, Power, Wrench } from 'lucide-react';
import { controlPlaneApi } from '../api/client.ts';
import type {
  AgentDepartment,
  AgentExecutionJobItem,
  AgentExecutionLogItem,
  AgentStatus,
  ManagedAgentItem,
  ModelInventoryItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

interface AgentsManagementViewProps {
  models: ModelInventoryItem[];
  initialAgents?: ManagedAgentItem[];
  onRefresh?: () => Promise<void>;
}

const DEPARTMENTS: Array<{ id: AgentDepartment; label: string }> = [
  { id: 'research', label: 'Research' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'seo', label: 'SEO' },
  { id: 'design', label: 'Design' },
  { id: 'content', label: 'Content' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'customer_support', label: 'Support' },
];

const PAGE_SIZE = 10;

function agentStatusTone(status: AgentStatus) {
  if (status === 'active') return 'border-jade/35 bg-[#0f1816] text-jade';
  if (status === 'paused') return 'border-amber/35 bg-[#1d1810] text-amber';
  return 'border-rust/40 bg-[#1d1110] text-rust';
}

export function AgentsManagementView({
  models,
  initialAgents,
  onRefresh,
}: AgentsManagementViewProps) {
  const [agents, setAgents] = useState<ManagedAgentItem[]>(initialAgents ?? []);
  const [total, setTotal] = useState<number>(initialAgents?.length ?? 0);
  const [departmentFilter, setDepartmentFilter] = useState<AgentDepartment | 'all'>('all');
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(!initialAgents);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [department, setDepartment] = useState<AgentDepartment>('engineering');
  const [role, setRole] = useState('');
  const [description, setDescription] = useState('');
  const [autonomyLevel, setAutonomyLevel] = useState<'L0' | 'L1' | 'L2' | 'L3'>('L2');
  const [preferredModelId, setPreferredModelId] = useState('');
  const [backupModelId, setBackupModelId] = useState('');
  const [toolsCsv, setToolsCsv] = useState('workspace.read, sandbox.inspect');
  const [pathsCsv, setPathsCsv] = useState('sandbox');
  const [maxConcurrent, setMaxConcurrent] = useState('1');
  const [timeoutMs, setTimeoutMs] = useState('30000');
  const [networkMode, setNetworkMode] = useState<'none' | 'allowlisted_endpoints'>('none');

  const [historyAgentId, setHistoryAgentId] = useState<string | null>(null);
  const [historyJobs, setHistoryJobs] = useState<AgentExecutionJobItem[]>([]);
  const [historyLogs, setHistoryLogs] = useState<AgentExecutionLogItem[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedAgent =
    agents.find((agent) => agent.id === selectedId) ?? agents[0] ?? null;

  const loadAgents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await controlPlaneApi.listAgents({
        department: departmentFilter,
        limit: PAGE_SIZE,
        offset,
      });
      setAgents(res.agents);
      setTotal(res.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load agents.');
    } finally {
      setLoading(false);
    }
  }, [departmentFilter, offset]);

  useEffect(() => {
    if (!initialAgents) {
      void loadAgents();
    }
  }, [initialAgents, loadAgents]);

  function openCreateForm() {
    setEditingId(null);
    setName('');
    setDepartment('engineering');
    setRole('Sandboxed Engineer');
    setDescription('');
    setAutonomyLevel('L2');
    setPreferredModelId(models[0]?.model_id ?? '');
    setBackupModelId('');
    setToolsCsv('workspace.read, sandbox.inspect');
    setPathsCsv('sandbox');
    setMaxConcurrent('1');
    setTimeoutMs('30000');
    setNetworkMode('none');
    setShowForm(true);
  }

  function openEditForm(agent: ManagedAgentItem) {
    setEditingId(agent.id);
    setName(agent.name);
    setDepartment(agent.department);
    setRole(agent.role);
    setDescription(agent.description);
    setAutonomyLevel(agent.permitted_autonomy_level);
    setPreferredModelId(agent.preferred_model_ids[0] ?? '');
    setBackupModelId(agent.backup_model_ids[0] ?? '');
    setToolsCsv(agent.allowed_tool_ids.join(', '));
    setPathsCsv(agent.allowed_paths.join(', '));
    setMaxConcurrent(String(agent.max_concurrent_jobs));
    setTimeoutMs(String(agent.timeout_ms));
    setNetworkMode(agent.network_mode);
    setShowForm(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        name: name.trim(),
        department,
        role: role.trim(),
        description: description.trim(),
        permitted_autonomy_level: autonomyLevel,
        allowed_tool_ids: toolsCsv
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        preferred_model_ids: preferredModelId ? [preferredModelId] : [],
        backup_model_ids: backupModelId ? [backupModelId] : [],
        max_concurrent_jobs: Number(maxConcurrent) || 1,
        timeout_ms: Number(timeoutMs) || 30000,
        allowed_paths: pathsCsv
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        network_mode: networkMode,
      };

      if (editingId) {
        const current = agents.find((agent) => agent.id === editingId);
        const res = await controlPlaneApi.updateAgent(editingId, payload, current?.version);
        setNotice(`Updated agent "${res.agent.name}" (${res.agent.permitted_autonomy_level}).`);
      } else {
        const res = await controlPlaneApi.createAgent(payload);
        setNotice(`Created agent "${res.agent.name}" in ${res.agent.department} department.`);
      }
      setShowForm(false);
      await loadAgents();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save agent.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(agent: ManagedAgentItem, status: AgentStatus) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await controlPlaneApi.setAgentStatus(
        agent.id,
        status,
        status === 'active',
        agent.version,
      );
      setNotice(`Agent "${res.agent.name}" is now ${res.agent.status}.`);
      await loadAgents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change agent status.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleHistory(agentId: string) {
    if (historyAgentId === agentId) {
      setHistoryAgentId(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await controlPlaneApi.getAgentHistory(agentId);
      setHistoryAgentId(agentId);
      setHistoryJobs(res.jobs);
      setHistoryLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch agent history.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ivory">
            Agent Management Center
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Department agents, sandboxed execution bounds, model bindings, and L0–L3 autonomy governance (L4 permanently owner-exclusive).
          </p>
        </div>

        <button
          type="button"
          onClick={() => (showForm ? setShowForm(false) : openCreateForm())}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm bg-ivory px-4 text-xs font-medium text-ink hover:bg-white self-start"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{showForm ? 'Close Agent Form' : 'Create Agent'}</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade"
        >
          {notice}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 p-1 rounded-sm bg-surface border border-line">
        <button
          type="button"
          onClick={() => {
            setDepartmentFilter('all');
            setOffset(0);
          }}
          className={`min-h-[40px] px-3 rounded-sm text-xs font-medium transition-colors whitespace-nowrap ${
            departmentFilter === 'all'
              ? 'bg-ivory text-ink'
              : 'text-muted hover:text-ivory'
          }`}
        >
          All Departments
        </button>
        {DEPARTMENTS.map((dept) => (
          <button
            key={dept.id}
            type="button"
            onClick={() => {
              setDepartmentFilter(dept.id);
              setOffset(0);
            }}
            className={`min-h-[40px] px-3 rounded-sm text-xs font-medium transition-colors whitespace-nowrap ${
              departmentFilter === dept.id
                ? 'bg-ivory text-ink'
                : 'text-muted hover:text-ivory'
            }`}
          >
            {dept.label}
          </button>
        ))}
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-sm border border-jade/35 bg-surface p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ivory">
              {editingId ? `Edit Agent (${editingId})` : 'Create Department Agent'}
            </h3>
            <span className="text-xs text-muted">
              Max autonomy: L3 · No self-approval
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label htmlFor="ag-name" className="block text-xs text-muted mb-1">
                Agent Name
              </label>
              <input
                id="ag-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Engineering Code Reviewer"
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ag-dept" className="block text-xs text-muted mb-1">
                Department
              </label>
              <select
                id="ag-dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value as AgentDepartment)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              >
                {DEPARTMENTS.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.label} ({dept.id})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="ag-role" className="block text-xs text-muted mb-1">
                Role Title
              </label>
              <input
                id="ag-role"
                type="text"
                required
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Sandboxed Developer"
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ag-autonomy" className="block text-xs text-muted mb-1">
                Permitted Autonomy (L0–L3 only)
              </label>
              <select
                id="ag-autonomy"
                value={autonomyLevel}
                onChange={(e) =>
                  setAutonomyLevel(e.target.value as 'L0' | 'L1' | 'L2' | 'L3')
                }
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              >
                <option value="L0">L0 · Observe only</option>
                <option value="L1">L1 · Propose drafts</option>
                <option value="L2">L2 · Bounded sandbox</option>
                <option value="L3">L3 · Owner-approved supervised</option>
              </select>
            </div>

            <div>
              <label htmlFor="ag-primary-model" className="block text-xs text-muted mb-1">
                Primary Assigned Model
              </label>
              <select
                id="ag-primary-model"
                value={preferredModelId}
                onChange={(e) => setPreferredModelId(e.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              >
                <option value="">None assigned</option>
                {models.map((m) => (
                  <option key={m.model_id} value={m.model_id}>
                    {m.model_name} ({m.runtime_type})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="ag-backup-model" className="block text-xs text-muted mb-1">
                Backup Model
              </label>
              <select
                id="ag-backup-model"
                value={backupModelId}
                onChange={(e) => setBackupModelId(e.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              >
                <option value="">None</option>
                {models.map((m) => (
                  <option key={m.model_id} value={m.model_id}>
                    {m.model_name} ({m.runtime_type})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="ag-tools" className="block text-xs text-muted mb-1">
                Allowed Tools (comma-separated)
              </label>
              <input
                id="ag-tools"
                type="text"
                value={toolsCsv}
                onChange={(e) => setToolsCsv(e.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ag-paths" className="block text-xs text-muted mb-1">
                Allowed Relative Workspace Paths
              </label>
              <input
                id="ag-paths"
                type="text"
                value={pathsCsv}
                onChange={(e) => setPathsCsv(e.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ag-network" className="block text-xs text-muted mb-1">
                Network Access & Concurrency
              </label>
              <div className="grid grid-cols-3 gap-2">
                <select
                  id="ag-network"
                  value={networkMode}
                  onChange={(e) =>
                    setNetworkMode(
                      e.target.value as 'none' | 'allowlisted_endpoints',
                    )
                  }
                  className="col-span-2 min-h-[44px] rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory focus:border-jade focus:outline-none"
                >
                  <option value="none">No network (Isolated)</option>
                  <option value="allowlisted_endpoints">Allowlisted only</option>
                </select>
                <input
                  type="number"
                  aria-label="Max concurrent jobs"
                  min={1}
                  max={10}
                  value={maxConcurrent}
                  onChange={(e) => setMaxConcurrent(e.target.value)}
                  className="min-h-[44px] rounded-sm border border-line-strong bg-ink px-2 font-mono text-xs tabular-nums text-ivory focus:border-jade focus:outline-none"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="ag-desc" className="block text-xs text-muted mb-1">
                Responsibility Description
              </label>
              <input
                id="ag-desc"
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Runs sandboxed code reviews and generates staging patches for owner approval."
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="ag-timeout" className="block text-xs text-muted mb-1">
                Execution Timeout (ms)
              </label>
              <input
                id="ag-timeout"
                type="number"
                min={500}
                max={300000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(e.target.value)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs tabular-nums text-ivory focus:border-jade focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="min-h-[44px] px-4 rounded-sm border border-line-strong text-xs font-medium text-muted hover:bg-surface-2"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 rounded-sm bg-ivory text-xs font-medium text-ink hover:bg-white disabled:opacity-50"
            >
              {busy ? 'Saving…' : editingId ? 'Save Agent Changes' : 'Create Agent'}
            </button>
          </div>
        </form>
      )}

      {loading && agents.length === 0 ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="h-64 rounded-sm border border-line bg-surface animate-pulse" />
          <div className="h-64 rounded-sm border border-line bg-surface animate-pulse" />
        </div>
      ) : agents.length === 0 ? (
        <div className="rounded-sm border border-line bg-surface p-6 text-center space-y-3">
          <p className="text-sm text-muted">
            No agents registered in this department view yet.
          </p>
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[44px] px-4 rounded-sm bg-ivory text-xs font-medium text-ink hover:bg-white"
          >
            Create First Agent
          </button>
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-3">
            <div className="overflow-hidden rounded-sm border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                  Managed agents
                </p>
                <p className="font-mono text-[10px] text-muted tabular-nums">
                  {agents.length} of {total}
                </p>
              </div>
              <div className="divide-y divide-line">
                {agents.map((agent) => {
                  const active = selectedAgent?.id === agent.id;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => setSelectedId(agent.id)}
                      aria-pressed={active}
                      className={`flex min-h-[64px] w-full flex-col gap-2 border-l-2 px-4 py-3 text-left transition-colors sm:flex-row sm:items-center sm:justify-between ${
                        active
                          ? 'border-jade bg-surface-2 ring-1 ring-inset ring-jade/25'
                          : 'border-transparent hover:bg-surface-2/60'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <Bot
                          className={`h-4 w-4 shrink-0 ${active ? 'text-jade' : 'text-quiet'}`}
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="flex items-baseline gap-2">
                            <span className="truncate text-sm font-medium text-ivory">
                              {agent.name}
                            </span>
                            <span className="font-mono text-[10px] text-quiet">{agent.id}</span>
                          </span>
                          <span className="mt-0.5 block font-mono text-[10px] text-muted">
                            {agent.department} · {agent.role} · {agent.permitted_autonomy_level}
                          </span>
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2 pl-7 sm:pl-0">
                        <span
                          className={`rounded-sm border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] ${agentStatusTone(agent.status)}`}
                        >
                          {agent.status}
                        </span>
                        <span className="font-mono text-[9px] text-quiet">
                          {agent.preferred_model_ids[0] ?? 'default'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {total > PAGE_SIZE && (
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  disabled={offset === 0}
                  onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
                  className="min-h-[44px] px-4 rounded-sm border border-line-strong text-xs font-medium text-ivory disabled:opacity-40"
                >
                  Previous Page
                </button>
                <span className="text-xs font-mono text-muted tabular-nums">
                  Offset {offset} · Page size {PAGE_SIZE}
                </span>
                <button
                  type="button"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset((o) => o + PAGE_SIZE)}
                  className="min-h-[44px] px-4 rounded-sm border border-line-strong text-xs font-medium text-ivory disabled:opacity-40"
                >
                  Next Page
                </button>
              </div>
            )}
          </div>

          {selectedAgent && (
            <aside
              aria-label="Agent detail"
              className="rounded-sm border border-line bg-surface p-4 xl:sticky xl:top-24 xl:self-start"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                    Agent detail
                  </p>
                  <h3 className="mt-1 truncate text-lg font-semibold text-ivory">
                    {selectedAgent.name}
                  </h3>
                  <p className="mt-0.5 font-mono text-[10px] text-muted">
                    {selectedAgent.id} · {selectedAgent.department}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-sm border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] ${agentStatusTone(selectedAgent.status)}`}
                >
                  {selectedAgent.status}
                </span>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-muted">
                {selectedAgent.description || 'No description recorded.'}
              </p>

              <dl className="mt-4 space-y-3 border-t border-line pt-4 text-xs">
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Role
                  </dt>
                  <dd className="mt-0.5 text-ivory">{selectedAgent.role}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Autonomy ceiling
                  </dt>
                  <dd className="mt-0.5 font-mono text-jade">
                    {selectedAgent.permitted_autonomy_level}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Model bindings
                  </dt>
                  <dd className="mt-0.5 break-words font-mono text-ivory">
                    Primary: {selectedAgent.preferred_model_ids[0] ?? 'Default'} · Backup:{' '}
                    {selectedAgent.backup_model_ids[0] ?? 'None'}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Tools & workspace
                  </dt>
                  <dd className="mt-0.5 break-words font-mono text-ivory">
                    {selectedAgent.allowed_tool_ids.join(', ') || 'No tools'} (
                    {selectedAgent.allowed_paths.join(', ') || 'No paths'})
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Execution bounds
                  </dt>
                  <dd className="mt-0.5 font-mono text-ivory">
                    Max {selectedAgent.max_concurrent_jobs} job(s) · {selectedAgent.timeout_ms}ms ·
                    Net: {selectedAgent.network_mode}
                  </dd>
                </div>
              </dl>

              <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openEditForm(selectedAgent)}
                  className="min-h-[44px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-line-strong bg-ink px-3 text-xs font-medium text-ivory hover:bg-surface-2"
                >
                  <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit</span>
                </button>
                {selectedAgent.status !== 'active' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStatusChange(selectedAgent, 'active')}
                    className="min-h-[44px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-jade/40 bg-[#0f1816] px-3 text-xs font-medium text-jade hover:bg-jade/10"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Activate</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStatusChange(selectedAgent, 'paused')}
                    className="min-h-[44px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-amber/40 bg-[#1d1810] px-3 text-xs font-medium text-amber hover:bg-amber/10"
                  >
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Pause</span>
                  </button>
                )}
                {selectedAgent.status !== 'disabled' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleStatusChange(selectedAgent, 'disabled')}
                    className="min-h-[44px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-rust/40 bg-[#1d1110] px-3 text-xs font-medium text-rust hover:bg-[#1d1110]"
                  >
                    <Power className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Disable</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleHistory(selectedAgent.id)}
                  className="min-h-[44px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm border border-line-strong bg-ink px-3 text-xs font-medium text-ivory hover:bg-surface-2"
                >
                  <History className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                  <span>{historyAgentId === selectedAgent.id ? 'Hide History' : 'History'}</span>
                </button>
              </div>

              {historyAgentId === selectedAgent.id && (
                <div className="mt-3 space-y-2 border-t border-line pt-3 text-xs">
                  <p className="font-semibold text-ivory tabular-nums">
                    Execution history ({historyJobs.length} job(s), {historyLogs.length} log(s))
                  </p>
                  {historyJobs.length === 0 && historyLogs.length === 0 ? (
                    <p className="text-muted">
                      No sandboxed execution jobs recorded for this agent yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-line rounded-sm border border-line bg-ink">
                      {historyJobs.slice(0, 8).map((job) => (
                        <div
                          key={job.job_id}
                          className="flex flex-wrap justify-between gap-2 p-2.5 font-mono"
                        >
                          <span className="text-ivory">
                            {job.job_id} · {job.adapter_id} · {job.environment}
                          </span>
                          <span className="text-jade">
                            {job.status} · {formatTimestamp(job.created_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
