import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FolderGit2, Plus, Rocket, Trash2, Wrench } from 'lucide-react';
import { controlPlaneApi } from '../api/client.ts';
import type {
  ExecutionEnvironment,
  ManagedAgentItem,
  ManagedProjectItem,
  ManagedProjectType,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

interface ProjectsManagementViewProps {
  agents: ManagedAgentItem[];
  initialProjects?: ManagedProjectItem[];
  onRefresh?: () => Promise<void>;
  onOpenApprovals?: () => void;
}

const ENVIRONMENTS: ExecutionEnvironment[] = ['sandbox', 'local', 'staging', 'production'];
const PROJECT_TYPES: Array<{ id: ManagedProjectType; label: string }> = [
  { id: 'website', label: 'Website' },
  { id: 'web_app', label: 'Web Application' },
  { id: 'api_service', label: 'API Service' },
  { id: 'automation', label: 'Automation Workflow' },
];

function statusTone(status: string) {
  if (['deployed', 'healthy'].includes(status)) {
    return 'border-jade/35 bg-[#0f1816] text-jade';
  }
  if (['pending_approval', 'degraded'].includes(status)) {
    return 'border-amber/35 bg-[#1d1810] text-amber';
  }
  if (['failed', 'down'].includes(status)) {
    return 'border-rust/40 bg-[#1d1110] text-rust';
  }
  return 'border-line bg-ink text-muted';
}

export function ProjectsManagementView({
  agents,
  initialProjects,
  onRefresh,
  onOpenApprovals,
}: ProjectsManagementViewProps) {
  const [projects, setProjects] = useState<ManagedProjectItem[]>(initialProjects ?? []);
  const [envFilter, setEnvFilter] = useState<ExecutionEnvironment | 'all'>('all');
  const [loading, setLoading] = useState(!initialProjects);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingVersion, setEditingVersion] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [projectType, setProjectType] = useState<ManagedProjectType>('website');
  const [environment, setEnvironment] = useState<ExecutionEnvironment>('staging');
  const [workspacePath, setWorkspacePath] = useState('');
  const [domainUrl, setDomainUrl] = useState('');
  const [description, setDescription] = useState('');
  const [selectedAgents, setSelectedAgents] = useState<string[]>([]);

  const [deployTargets, setDeployTargets] = useState<Record<string, ExecutionEnvironment>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedProject =
    projects.find((project) => project.project_id === selectedId) ?? projects[0] ?? null;

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const res = await controlPlaneApi.listProjects({ environment: envFilter });
      setProjects(res.projects);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects.');
    } finally {
      setLoading(false);
    }
  }, [envFilter]);

  useEffect(() => {
    if (!initialProjects) {
      void loadProjects();
    }
  }, [initialProjects, loadProjects]);

  function openCreateForm() {
    setEditingId(null);
    setEditingVersion(null);
    setName('');
    setSlug('');
    setProjectType('website');
    setEnvironment('staging');
    setWorkspacePath('');
    setDomainUrl('');
    setDescription('');
    setSelectedAgents([]);
    setShowForm(true);
  }

  function openEditForm(project: ManagedProjectItem) {
    setEditingId(project.project_id);
    setEditingVersion(project.version ?? null);
    setName(project.name);
    setSlug(project.slug);
    setProjectType(project.project_type);
    setEnvironment(project.environment);
    setWorkspacePath(project.workspace_path);
    setDomainUrl(project.domain_url ?? '');
    setDescription(project.description);
    setSelectedAgents(project.assigned_agent_ids);
    setShowForm(true);
  }

  function toggleAgentSelection(agentId: string) {
    setSelectedAgents((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId],
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        name: name.trim(),
        slug: slug.trim() || undefined,
        project_type: projectType,
        environment,
        workspace_path: workspacePath.trim() || undefined,
        domain_url: domainUrl.trim() || null,
        description: description.trim(),
        assigned_agent_ids: selectedAgents,
      };
      if (editingId) {
        const res = await controlPlaneApi.updateProject(
          editingId,
          payload,
          editingVersion ?? undefined,
        );
        setNotice(`Updated project "${res.project.name}".`);
      } else {
        const res = await controlPlaneApi.createProject(payload);
        setNotice(`Registered project "${res.project.name}" (${res.project.environment}).`);
      }
      setShowForm(false);
      await loadProjects();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeploy(project: ManagedProjectItem) {
    const targetEnv = deployTargets[project.project_id] ?? project.environment;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await controlPlaneApi.deployProject(
        project.project_id,
        { target_environment: targetEnv },
        project.version,
      );
      if (res.requires_approval && res.approval) {
        setNotice(
          `${targetEnv} deployment for "${res.project.name}" requires explicit owner approval (${res.approval.id}). Review & approve in Approval Inbox.`,
        );
      } else {
        setNotice(`Project "${res.project.name}" deployed to ${res.project.environment}.`);
      }
      await loadProjects();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Project deployment request failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(projectId: string, version?: number) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await controlPlaneApi.deleteProject(projectId, version);
      setNotice(`Deleted project "${projectId}".`);
      await loadProjects();
      if (onRefresh) await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ivory">
            Projects & Websites
          </h2>
          <p className="text-xs text-muted mt-0.5">
            Track managed sites/services, assigned department agents, environment readiness, and mandatory L4 owner approval gates for production deploys.
          </p>
        </div>

        <button
          type="button"
          onClick={() => (showForm ? setShowForm(false) : openCreateForm())}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm bg-ivory px-4 text-xs font-medium text-ink hover:bg-white self-start"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{showForm ? 'Close Project Form' : 'Create Project'}</span>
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
          className="rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
        >
          <span>{notice}</span>
          {onOpenApprovals && notice.includes('Approval Inbox') && (
            <button
              type="button"
              onClick={onOpenApprovals}
              className="min-h-[40px] px-3 rounded-sm bg-ivory text-xs font-medium text-ink hover:bg-white shrink-0"
            >
              Open Approval Inbox
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 p-1 rounded-sm bg-surface border border-line">
        <button
          type="button"
          onClick={() => setEnvFilter('all')}
          className={`min-h-[40px] px-3 rounded-sm text-xs font-medium transition-colors whitespace-nowrap ${
            envFilter === 'all'
              ? 'bg-ivory text-ink'
              : 'text-muted hover:text-ivory'
          }`}
        >
          All Environments
        </button>
        {ENVIRONMENTS.map((env) => (
          <button
            key={env}
            type="button"
            onClick={() => setEnvFilter(env)}
            className={`min-h-[40px] px-3 rounded-sm text-xs font-medium capitalize transition-colors whitespace-nowrap ${
              envFilter === env
                ? 'bg-ivory text-ink'
                : 'text-muted hover:text-ivory'
            }`}
          >
            {env}
          </button>
        ))}
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-sm border border-jade/35 bg-surface p-4 sm:p-5 space-y-4"
        >
          <h3 className="text-sm font-semibold text-ivory">
            {editingId ? `Edit Project (${editingId})` : 'Register Managed Project'}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label htmlFor="p-name" className="block text-xs text-muted mb-1">
                Project Name
              </label>
              <input
                id="p-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="TEJAURA Docs Portal"
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="p-slug" className="block text-xs text-muted mb-1">
                URL Slug (Optional)
              </label>
              <input
                id="p-slug"
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                placeholder="tejaura-docs"
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="p-type" className="block text-xs text-muted mb-1">
                Project Type
              </label>
              <select
                id="p-type"
                value={projectType}
                onChange={(e) => setProjectType(e.target.value as ManagedProjectType)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              >
                {PROJECT_TYPES.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="p-env" className="block text-xs text-muted mb-1">
                Target Environment
              </label>
              <select
                id="p-env"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value as ExecutionEnvironment)}
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              >
                {ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="p-path" className="block text-xs text-muted mb-1">
                Relative Workspace Path
              </label>
              <input
                id="p-path"
                type="text"
                value={workspacePath}
                onChange={(e) => setWorkspacePath(e.target.value)}
                placeholder="projects/tejaura-docs"
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="p-url" className="block text-xs text-muted mb-1">
                Domain / Preview URL (Optional)
              </label>
              <input
                id="p-url"
                type="url"
                value={domainUrl}
                onChange={(e) => setDomainUrl(e.target.value)}
                placeholder="https://staging.example.com"
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="p-desc" className="block text-xs text-muted mb-1">
                Description
              </label>
              <input
                id="p-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Customer-facing documentation and landing portal."
                className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">
              Assign Active Agents ({selectedAgents.length} selected)
            </div>
            {agents.length === 0 ? (
              <p className="text-xs text-quiet">
                No managed agents exist yet. Create agents in Agent Management to assign them here.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {agents
                  .filter((a) => a.status !== 'retired')
                  .map((agent) => (
                    <label
                      key={agent.id}
                      className="min-h-[44px] flex items-center gap-2 rounded-sm border border-line bg-ink px-3 py-2 text-xs text-ivory cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedAgents.includes(agent.id)}
                        onChange={() => toggleAgentSelection(agent.id)}
                        className="h-4 w-4 rounded border-line-strong"
                      />
                      <span className="truncate">
                        {agent.name} ({agent.department})
                      </span>
                    </label>
                  ))}
              </div>
            )}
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
              {busy ? 'Saving…' : editingId ? 'Save Project' : 'Create Project'}
            </button>
          </div>
        </form>
      )}

      {loading && projects.length === 0 ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="h-64 rounded-sm border border-line bg-surface animate-pulse" />
          <div className="h-64 rounded-sm border border-line bg-surface animate-pulse" />
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-sm border border-line bg-surface p-6 text-center space-y-3">
          <p className="text-sm text-muted">No managed projects in this environment.</p>
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[44px] px-4 rounded-sm bg-ivory text-xs font-medium text-ink hover:bg-white"
          >
            Create First Project
          </button>
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="overflow-hidden rounded-sm border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                Managed projects
              </p>
              <p className="font-mono text-[10px] text-muted">{projects.length} total</p>
            </div>
            <div className="divide-y divide-line">
              {projects.map((project) => {
                const active = selectedProject?.project_id === project.project_id;
                return (
                  <button
                    key={project.project_id}
                    type="button"
                    onClick={() => setSelectedId(project.project_id)}
                    aria-pressed={active}
                    className={`flex min-h-[64px] w-full flex-col gap-2 border-l-2 px-4 py-3 text-left transition-colors sm:flex-row sm:items-center sm:justify-between ${
                      active
                        ? 'border-jade bg-surface-2 ring-1 ring-inset ring-jade/25'
                        : 'border-transparent hover:bg-surface-2/60'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <FolderGit2
                        className={`h-4 w-4 shrink-0 ${active ? 'text-jade' : 'text-quiet'}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span className="flex items-baseline gap-2">
                          <span className="truncate text-sm font-medium text-ivory">
                            {project.name}
                          </span>
                          <span className="font-mono text-[10px] text-quiet">{project.slug}</span>
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] text-muted">
                          {project.project_type} · {project.environment} ·{' '}
                          {project.assigned_agent_ids.length}{' '}
                          {project.assigned_agent_ids.length === 1 ? 'agent' : 'agents'}
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2 pl-7 sm:pl-0">
                      <span
                        className={`rounded-sm border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] ${statusTone(project.deployment_status)}`}
                      >
                        {project.deployment_status.replaceAll('_', ' ')}
                      </span>
                      <span
                        className={`rounded-sm border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] ${statusTone(project.health_status)}`}
                      >
                        {project.health_status}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {selectedProject && (
            <aside
              aria-label="Project detail"
              className="rounded-sm border border-line bg-surface p-4 xl:sticky xl:top-24 xl:self-start"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                    Project detail
                  </p>
                  <h3 className="mt-1 truncate text-lg font-semibold text-ivory">
                    {selectedProject.name}
                  </h3>
                  <p className="mt-0.5 font-mono text-[10px] text-muted">
                    {selectedProject.slug} · v{selectedProject.version ?? '—'}
                  </p>
                </div>
                <FolderGit2 className="h-5 w-5 shrink-0 text-jade" aria-hidden="true" />
              </div>

              <p className="mt-3 text-xs leading-relaxed text-muted">
                {selectedProject.description || 'No description recorded.'}
              </p>

              <dl className="mt-4 space-y-3 border-t border-line pt-4 text-xs">
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Canonical project
                  </dt>
                  <dd className="mt-0.5 break-all font-mono text-ivory">
                    {selectedProject.canonical_project_id ?? 'Not materialized'}
                    {selectedProject.canonical_status
                      ? ` · ${selectedProject.canonical_status}`
                      : ''}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Environment
                  </dt>
                  <dd className="mt-0.5 font-mono text-ivory">{selectedProject.environment}</dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Workspace
                  </dt>
                  <dd className="mt-0.5 break-all font-mono text-ivory">
                    {selectedProject.workspace_path}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Domain / Preview
                  </dt>
                  <dd className="mt-0.5 break-all font-mono text-ivory">
                    {selectedProject.domain_url ?? 'Not configured'}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Assigned agents
                  </dt>
                  <dd className="mt-0.5 break-words font-mono text-ivory">
                    {selectedProject.assigned_agent_ids.length > 0
                      ? selectedProject.assigned_agent_ids.join(', ')
                      : 'Unassigned'}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Last deployment
                  </dt>
                  <dd className="mt-0.5 font-mono text-ivory">
                    {formatTimestamp(selectedProject.last_deployed_at)}
                  </dd>
                </div>
              </dl>

              <div className="mt-4 space-y-2 border-t border-line pt-4">
                <label
                  htmlFor={`deploy-target-${selectedProject.project_id}`}
                  className="block font-mono text-[9px] uppercase tracking-[0.12em] text-quiet"
                >
                  Deploy target
                </label>
                <select
                  id={`deploy-target-${selectedProject.project_id}`}
                  value={deployTargets[selectedProject.project_id] ?? selectedProject.environment}
                  onChange={(event) =>
                    setDeployTargets((prev) => ({
                      ...prev,
                      [selectedProject.project_id]: event.target.value as ExecutionEnvironment,
                    }))
                  }
                  className="min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
                >
                  {ENVIRONMENTS.map((env) => (
                    <option key={env} value={env}>
                      Deploy → {env}
                    </option>
                  ))}
                </select>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeploy(selectedProject)}
                    className="min-h-[44px] inline-flex flex-1 items-center justify-center gap-1.5 rounded-sm bg-ivory px-3.5 text-xs font-medium text-ink hover:bg-white disabled:opacity-50"
                  >
                    <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {(deployTargets[selectedProject.project_id] ??
                        selectedProject.environment) === 'production'
                        ? 'Request Prod Approval'
                        : 'Deploy'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openEditForm(selectedProject)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 rounded-sm border border-line-strong bg-ink px-3 text-xs font-medium text-ivory hover:bg-surface-2"
                  >
                    <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Delete project ${selectedProject.name}`}
                    onClick={() =>
                      void handleDelete(selectedProject.project_id, selectedProject.version)
                    }
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-sm border border-rust/40 bg-[#1d1110] px-3 text-rust hover:bg-[#1d1110] disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {selectedProject.pending_approval_id && (
                <div className="mt-3 rounded-sm border border-amber/35 bg-[#1d1810] p-2.5 text-xs text-amber">
                  <p>
                    Pending owner production approval:{' '}
                    <span className="font-mono">{selectedProject.pending_approval_id}</span>
                  </p>
                  {onOpenApprovals && (
                    <button
                      type="button"
                      onClick={onOpenApprovals}
                      className="mt-2 min-h-[36px] text-jade hover:text-ivory font-medium"
                    >
                      Review in Approvals
                    </button>
                  )}
                </div>
              )}

              {selectedProject.recent_changes.length > 0 && (
                <div className="mt-3 border-t border-line pt-3 text-xs text-muted">
                  <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Latest change
                  </p>
                  <p className="mt-1">
                    {selectedProject.recent_changes[0]!.summary} (
                    {formatTimestamp(selectedProject.recent_changes[0]!.created_at)})
                  </p>
                </div>
              )}

              {selectedProject.recent_errors.length > 0 && (
                <div className="mt-3 border-t border-line pt-3 text-xs text-rust">
                  <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Latest notice
                  </p>
                  <p className="mt-1">{selectedProject.recent_errors[0]!.message}</p>
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
