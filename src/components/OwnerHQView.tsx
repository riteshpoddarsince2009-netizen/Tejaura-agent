import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  Loader2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  UsersRound,
  XCircle,
} from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import type {
  ApprovalItem,
  EvolutionOverviewItem,
  KillSwitchState,
  ManagedProjectItem,
  MissionDetailItem,
  MissionItem,
  MissionMetricsItem,
  MissionPlanApprovalItem,
  MissionReportItem,
  WorkforceOrgItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';
import { ApprovalInboxView } from './ApprovalInboxView.tsx';
import { EvolutionView } from './EvolutionView.tsx';
import { MemoryView } from './MemoryView.tsx';
import { SelfKnowledgeView } from './SelfKnowledgeView.tsx';
import { WorkforceOrgPanel } from './WorkforceOrgPanel.tsx';

type HqTab =
  | 'overview'
  | 'missions'
  | 'approvals'
  | 'workforce'
  | 'memory'
  | 'self-knowledge'
  | 'evolution'
  | 'reports'
  | 'controls';

const TABS: Array<{ id: HqTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'missions', label: 'Missions' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'workforce', label: 'Workforce' },
  { id: 'memory', label: 'Memory' },
  { id: 'self-knowledge', label: 'Self-knowledge' },
  { id: 'evolution', label: 'Evolution' },
  { id: 'reports', label: 'Reports' },
  { id: 'controls', label: 'Controls' },
];

const STATUS_TONE: Record<string, string> = {
  completed: 'border-jade/40 bg-[#0f1816] text-jade',
  succeeded: 'border-jade/40 bg-[#0f1816] text-jade',
  running: 'border-amber/40 bg-[#1d1810] text-amber',
  waiting_for_approval: 'border-amber/40 bg-[#1d1810] text-amber',
  compiled: 'border-line-strong bg-surface text-muted',
  needs_clarification: 'border-amber/40 bg-[#1d1810] text-amber',
  failed: 'border-rust/40 bg-[#1d1110] text-rust',
  cancelled: 'border-rust/40 bg-[#1d1110] text-rust',
  paused: 'border-line-strong bg-surface text-muted',
  queued: 'border-line-strong bg-surface text-muted',
  planned: 'border-line-strong bg-surface text-muted',
  blocked: 'border-rust/40 bg-[#1d1110] text-rust',
};

function planApproval(mission: MissionItem | null): MissionPlanApprovalItem | null {
  const raw = mission?.checkpoint?.plan_approval;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  return raw as MissionPlanApprovalItem;
}

function statusTone(status: string): string {
  return STATUS_TONE[status] ?? 'border-line-strong bg-surface text-muted';
}

function resultSummary(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of ['summary', 'verdict', 'status', 'message']) {
    if (typeof record[key] === 'string' && record[key].trim().length > 0) {
      return String(record[key]).slice(0, 500);
    }
  }
  return null;
}

function percent(value: number): string {
  return `${Math.max(0, Math.min(100, Math.round(value)))}%`;
}

export function OwnerHQView({
  pendingApprovals = 0,
  approvals = [],
  approvalsLoading = false,
  onRefreshApprovals,
  onOpenApprovals,
  onOpenMissions,
  onOpenRules,
  onOpenHistory,
}: {
  pendingApprovals?: number;
  approvals?: ApprovalItem[];
  approvalsLoading?: boolean;
  onRefreshApprovals?: () => Promise<void>;
  onOpenApprovals?: () => void;
  onOpenMissions?: () => void;
  onOpenRules?: () => void;
  onOpenHistory?: () => void;
}) {
  const [tab, setTab] = useState<HqTab>('overview');
  const [missions, setMissions] = useState<MissionItem[]>([]);
  const [metrics, setMetrics] = useState<MissionMetricsItem | null>(null);
  const [projects, setProjects] = useState<ManagedProjectItem[]>([]);
  const [org, setOrg] = useState<WorkforceOrgItem | null>(null);
  const [evolution, setEvolution] = useState<EvolutionOverviewItem | null>(null);
  const [runtime, setRuntime] = useState<{
    running: boolean;
    paused: boolean;
    pause_reason: string | null;
    tick_count: number;
    last_tick_at: string | null;
  } | null>(null);
  const [killSwitch, setKillSwitch] = useState<KillSwitchState | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MissionDetailItem | null>(null);
  const [report, setReport] = useState<MissionReportItem | null>(null);
  const [instruction, setInstruction] = useState('');
  const [useLocalModel, setUseLocalModel] = useState(true);
  const [projectId, setProjectId] = useState('');
  const [testCommand, setTestCommand] = useState('');
  const [workspaceFiles, setWorkspaceFiles] = useState<Array<{ path: string; content: string }>>([]);
  const [clarificationAnswers, setClarificationAnswers] = useState<Record<number, string>>({});
  const [rejectionReason, setRejectionReason] = useState('');
  const [cancelReason, setCancelReason] = useState('Owner cancelled from Owner HQ.');
  const [killReason, setKillReason] = useState('Owner paused autonomy from Owner HQ.');
  const [emergencyConfirm, setEmergencyConfirm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const [metricsRes, missionsRes, projectsRes, orgRes, evolutionRes, runtimeRes, killRes] =
        await Promise.all([
          controlPlaneApi.getMissionMetrics().catch(() => null),
          controlPlaneApi.listMissions().catch(() => null),
          controlPlaneApi.listProjects({ limit: 50 }).catch(() => null),
          controlPlaneApi.getWorkforceOrg().catch(() => null),
          controlPlaneApi.getEvolutionOverview().catch(() => null),
          controlPlaneApi.getMissionRuntimeStatus().catch(() => null),
          controlPlaneApi.getKillSwitch().catch(() => null),
        ]);
      if (metricsRes) setMetrics(metricsRes.metrics);
      if (missionsRes) setMissions(missionsRes.missions);
      if (projectsRes) setProjects(projectsRes.projects);
      if (orgRes) setOrg(orgRes.data);
      if (evolutionRes) setEvolution(evolutionRes.data);
      if (runtimeRes) setRuntime(runtimeRes.runtime);
      if (killRes) setKillSwitch(killRes.data.kill_switch);
      setSelectedId((current) => {
        if (current && missionsRes?.missions.some((mission) => mission.mission_id === current)) {
          return current;
        }
        return missionsRes?.missions[0]?.mission_id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Owner HQ state.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMission = useCallback(async (missionId: string) => {
    try {
      const result = await controlPlaneApi.getMission(missionId);
      setDetail(result);
      setClarificationAnswers({});
      setReport(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the mission.');
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    void loadMission(selectedId);
  }, [selectedId, loadMission]);

  useEffect(() => {
    if (tab !== 'overview' && tab !== 'missions') return;
    const timer = window.setInterval(() => {
      void loadSummary();
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [tab, loadSummary]);

  const selectedMission = useMemo(
    () => missions.find((mission) => mission.mission_id === selectedId) ?? detail?.mission ?? null,
    [missions, selectedId, detail?.mission],
  );
  const selectedProject = projects.find((project) => project.project_id === projectId) ?? null;
  const approval = planApproval(selectedMission);
  const activeMissions = missions.filter((mission) =>
    ['running', 'waiting_for_approval', 'paused'].includes(mission.status),
  );
  const plannedMissions = missions.filter((mission) =>
    ['compiled', 'needs_clarification'].includes(mission.status),
  );

  async function runAction(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The owner action failed.');
    } finally {
      setBusy(null);
    }
  }

  async function activateProject() {
    if (!selectedProject) return;
    await runAction('activate-project', async () => {
      await controlPlaneApi.updateProject(
        selectedProject.project_id,
        { canonical_status: 'active' },
        selectedProject.version,
      );
      await loadSummary();
      setNotice(`Project "${selectedProject.name}" is active and can start missions.`);
    });
  }

  async function compileMission() {
    if (instruction.trim().length < 8) {
      setError('Describe the mission in at least 8 characters.');
      return;
    }
    await runAction('compile', async () => {
      const result = await controlPlaneApi.compileMission({
        instruction: instruction.trim(),
        project_id: projectId || null,
        environment: 'local',
        test_command: testCommand.trim() || null,
        workspace_files: workspaceFiles,
        require_plan_approval: true,
        use_local_model: useLocalModel,
        idempotency_key: `hq:${Date.now()}`,
      });
      setInstruction('');
      setNotice(
        result.clarification_questions.length > 0
          ? 'Mission compiled with clarification questions. Answer them before execution.'
          : 'Mission plan compiled. Review and approve it before execution.',
      );
      await loadSummary();
      setSelectedId(result.mission.mission_id);
      setTab('missions');
    });
  }

  async function submitClarifications() {
    if (!selectedMission) return;
    const questions = selectedMission.clarification_questions;
    const answers = questions
      .map((question, index) => ({
        question,
        answer: (clarificationAnswers[index] ?? '').trim(),
      }))
      .filter((entry) => entry.answer.length > 0);
    if (answers.length === 0) {
      setError('Answer at least one clarification question.');
      return;
    }
    await runAction('clarify', async () => {
      const result = await controlPlaneApi.clarifyMission(selectedMission.mission_id, answers);
      setNotice('Clarification answers recorded as owner-confirmed mission memory.');
      await loadSummary();
      setSelectedId(result.mission.mission_id);
    });
  }

  async function approvePlan(startAfterApproval: boolean) {
    if (!selectedMission) return;
    await runAction(startAfterApproval ? 'approve-start' : 'approve', async () => {
      const approved = await controlPlaneApi.approveMissionPlan(
        selectedMission.mission_id,
        selectedMission.version,
        'Owner approved the plan in Owner HQ.',
      );
      if (startAfterApproval) {
        await controlPlaneApi.startMission(approved.mission.mission_id, approved.mission.version);
        setNotice('Plan approved and mission started.');
      } else {
        setNotice('Plan approved. Start the mission when ready.');
      }
      await loadSummary();
      await loadMission(approved.mission.mission_id);
    });
  }

  async function rejectPlan() {
    if (!selectedMission) return;
    if (rejectionReason.trim().length < 3) {
      setError('Enter a rejection reason of at least 3 characters.');
      return;
    }
    await runAction('reject', async () => {
      await controlPlaneApi.rejectMissionPlan(
        selectedMission.mission_id,
        rejectionReason.trim(),
        selectedMission.version,
      );
      setRejectionReason('');
      setNotice('Plan rejected. Revise the instruction and compile a corrected mission.');
      await loadSummary();
      await loadMission(selectedMission.mission_id);
    });
  }

  async function startMission() {
    if (!selectedMission) return;
    await runAction('start', async () => {
      await controlPlaneApi.startMission(selectedMission.mission_id, selectedMission.version);
      setNotice('Mission started. Runtime ticks execute the plan.');
      await loadSummary();
      await loadMission(selectedMission.mission_id);
    });
  }

  async function cancelMission() {
    if (!selectedMission) return;
    if (cancelReason.trim().length < 2) {
      setError('Enter a cancellation reason.');
      return;
    }
    await runAction('cancel', async () => {
      await controlPlaneApi.cancelMission(selectedMission.mission_id, cancelReason.trim());
      setNotice('Mission cancelled.');
      await loadSummary();
      await loadMission(selectedMission.mission_id);
    });
  }

  async function toggleRuntime(pause: boolean) {
    await runAction(pause ? 'pause-runtime' : 'resume-runtime', async () => {
      if (pause) await controlPlaneApi.pauseMissionRuntime(killReason.trim() || 'Owner paused autonomy.');
      else await controlPlaneApi.resumeMissionRuntime();
      setNotice(pause ? 'Mission runtime paused.' : 'Mission runtime resumed.');
      await loadSummary();
    });
  }

  async function toggleKillSwitch(pause: boolean) {
    await runAction(pause ? 'kill-switch' : 'kill-switch', async () => {
      await controlPlaneApi.setKillSwitch({
        paused: pause,
        reason: pause ? killReason.trim() || 'Owner paused autonomy.' : undefined,
      });
      setNotice(pause ? 'Kill switch engaged. External side effects are blocked.' : 'Kill switch released.');
      await loadSummary();
    });
  }

  async function emergencyStop() {
    await runAction('emergency', async () => {
      await controlPlaneApi.setKillSwitch({
        paused: true,
        reason: 'Owner emergency stop from Owner HQ.',
      });
      const cancelled: string[] = [];
      for (const mission of activeMissions) {
        try {
          await controlPlaneApi.cancelMission(
            mission.mission_id,
            'Owner emergency stop from Owner HQ.',
          );
          cancelled.push(mission.mission_id);
        } catch {
          // Continue cancelling the remaining active missions.
        }
      }
      setEmergencyConfirm(false);
      setNotice(
        `Emergency stop engaged. ${cancelled.length} active mission(s) cancelled; external side effects blocked.`,
      );
      await loadSummary();
      if (selectedId) await loadMission(selectedId);
    });
  }

  async function loadReport(missionId: string) {
    await runAction('report', async () => {
      const result = await controlPlaneApi.getMissionReport(missionId);
      setReport(result.report);
    });
  }

  async function copyReport() {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.markdown);
      setNotice('Mission report copied.');
    } catch {
      setError('Clipboard access was denied. Select the report text and copy it manually.');
    }
  }

  function downloadReport() {
    if (!report) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${report.mission_id}-report.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const detailSteps = detail?.steps ?? [];
  const progress = detail?.progress ?? null;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 border-b border-line pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
            Owner HQ · supervised autonomy
          </p>
          <h1 className="mt-2 font-serif text-3xl tracking-[-0.03em] text-ivory sm:text-4xl">
            Command, inspect, decide.
          </h1>
          <p className="mt-2 max-w-2xl text-sm font-light leading-relaxed text-muted">
            One owner surface for missions, approvals, the workforce, memory, evolution, reports,
            and emergency controls. TEJAURA acts only from persisted evidence.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 border border-line px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-muted">
            <span className={`h-1.5 w-1.5 rounded-full ${runtime?.paused ? 'bg-amber' : 'bg-jade'}`} />
            Runtime {runtime?.paused ? 'paused' : runtime?.running ? 'running' : 'idle'}
          </span>
          <span className="inline-flex items-center gap-2 border border-line px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-jade" />
            {pendingApprovals} pending
          </span>
          <button
            type="button"
            onClick={() => void loadSummary()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ivory disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </header>

      <nav aria-label="Owner HQ sections" className="tejaura-scroll flex gap-5 overflow-x-auto border-b border-line">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setTab(entry.id)}
            aria-current={tab === entry.id ? 'page' : undefined}
            className={`relative min-h-[42px] whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.14em] transition-colors ${
              tab === entry.id ? 'text-ivory' : 'text-quiet hover:text-ivory'
            }`}
          >
            {entry.label}
            {tab === entry.id && <span className="absolute inset-x-0 bottom-0 h-px bg-jade" />}
          </button>
        ))}
      </nav>

      {error && (
        <div role="alert" className="border border-rust/40 bg-[#1d1110] p-3 text-xs leading-relaxed text-rust">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="flex items-center justify-between gap-3 border border-jade/35 bg-[#0f1816] p-3 text-xs leading-relaxed text-jade">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 text-[10px] text-jade hover:text-ivory">
            Dismiss
          </button>
        </div>
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          <section className="border border-line bg-surface/50 p-5 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-jade">Command</p>
                <h2 className="mt-2 text-xl font-semibold tracking-tight text-ivory">
                  Give TEJAURA a mission
                </h2>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
                  The CEO compiles a plan first. Review it, answer clarifications, approve or reject,
                  then start. Nothing executes before owner plan approval in Owner HQ.
                </p>
              </div>
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Plan → approve → execute
              </span>
            </div>
            <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_220px]">
              <textarea
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    void compileMission();
                  }
                }}
                rows={4}
                aria-label="Mission instruction"
                placeholder="Build a responsive landing page for the new product and verify it with tests."
                className="w-full resize-y border border-line bg-ink px-3 py-3 text-sm leading-6 text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
              />
              <div className="space-y-2">
                <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-muted" htmlFor="hq-project">
                  Project (engineering)
                </label>
                <select
                  id="hq-project"
                  value={projectId}
                  onChange={(event) => setProjectId(event.target.value)}
                  className="w-full border border-line bg-ink px-3 py-2 text-xs text-ivory focus:border-jade focus:outline-none"
                >
                  <option value="">No project</option>
                  {projects.map((project) => (
                    <option key={project.project_id} value={project.project_id}>
                      {project.name}
                    </option>
                  ))}
                </select>
                {selectedProject && (
                  <div className="flex items-center justify-between gap-2 border border-line bg-ink px-2 py-1.5">
                    <span className="text-[10px] uppercase tracking-[0.1em] text-muted">
                      Project status:{' '}
                      <span className="text-ivory">{selectedProject.canonical_status ?? 'draft'}</span>
                    </span>
                    {selectedProject.canonical_status !== 'active' && (
                      <button
                        type="button"
                        onClick={() => void activateProject()}
                        disabled={busy === 'activate-project'}
                        className="text-[10px] font-medium uppercase tracking-[0.08em] text-jade hover:text-ivory disabled:opacity-50"
                      >
                        Activate
                      </button>
                    )}
                  </div>
                )}
                <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-muted" htmlFor="hq-test-command">
                  Test command (optional)
                </label>
                <input
                  id="hq-test-command"
                  value={testCommand}
                  onChange={(event) => setTestCommand(event.target.value)}
                  placeholder="npm test"
                  className="w-full border border-line bg-ink px-3 py-2 text-xs text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
                />
                <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-muted" htmlFor="hq-files">
                  Attach workspace files
                </label>
                <input
                  id="hq-files"
                  type="file"
                  multiple
                  accept=".txt,.md,.json,.js,.ts,.tsx,.jsx,.css,.html"
                  onChange={async (event) => {
                    const files = Array.from(event.target.files ?? []);
                    const next: Array<{ path: string; content: string }> = [];
                    for (const file of files) {
                      if (file.size > 200_000) {
                        setError(`"${file.name}" is larger than the 200 KB attachment limit.`);
                        continue;
                      }
                      next.push({ path: file.name, content: await file.text() });
                    }
                    if (next.length > 0) {
                      setWorkspaceFiles((current) => [
                        ...current.filter(
                          (item) => !next.some((candidate) => candidate.path === item.path),
                        ),
                        ...next,
                      ]);
                    }
                    event.target.value = '';
                  }}
                  className="block w-full text-[10px] text-muted file:mr-2 file:border file:border-line file:bg-surface file:px-2 file:py-1.5 file:text-[10px] file:text-ivory"
                />
                {workspaceFiles.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {workspaceFiles.map((file) => (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() =>
                          setWorkspaceFiles((current) =>
                            current.filter((item) => item.path !== file.path),
                          )
                        }
                        className="border border-line px-1.5 py-0.5 font-mono text-[8px] text-muted hover:border-rust/40 hover:text-rust"
                        title="Remove attachment"
                      >
                        {file.path} ×
                      </button>
                    ))}
                  </div>
                )}
                <label className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                  <input
                    type="checkbox"
                    checked={useLocalModel}
                    onChange={(event) => setUseLocalModel(event.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-jade"
                  />
                  <span>Use the verified local model when this host exposes one</span>
                </label>
                <button
                  type="button"
                  onClick={() => void compileMission()}
                  disabled={busy === 'compile' || instruction.trim().length < 8}
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 bg-ivory px-4 text-[11px] font-medium text-ink transition-colors hover:bg-white disabled:opacity-50"
                >
                  {busy === 'compile' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  Compile plan
                </button>
              </div>
            </div>
          </section>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Active missions', value: activeMissions.length, icon: Target },
              { label: 'Plans waiting', value: plannedMissions.length, icon: ClipboardList },
              { label: 'Owner approvals', value: pendingApprovals, icon: ShieldCheck },
              {
                label: 'Active employees',
                value: org ? `${org.active_specialists}/${org.max_active_specialists}` : '—',
                icon: UsersRound,
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <section key={card.label} className="border border-line bg-surface/50 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">{card.label}</p>
                    <Icon className="h-4 w-4 text-jade" aria-hidden="true" />
                  </div>
                  <p className="mt-3 font-serif text-3xl text-ivory">{card.value}</p>
                </section>
              );
            })}
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <section className="border border-line bg-surface/50 p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-ivory">Active missions</h2>
                <button type="button" onClick={() => setTab('missions')} className="text-[10px] font-medium text-muted hover:text-ivory">
                  All missions <ArrowUpRight className="inline h-3 w-3" />
                </button>
              </div>
              {activeMissions.length === 0 ? (
                <p className="mt-4 text-xs font-light text-muted">
                  No mission is executing. Compile a plan to begin.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-line">
                  {activeMissions.slice(0, 5).map((mission) => (
                    <button
                      key={mission.mission_id}
                      type="button"
                      onClick={() => {
                        setSelectedId(mission.mission_id);
                        setTab('missions');
                      }}
                      className="flex w-full items-center justify-between gap-3 py-3 text-left"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-medium text-ivory">{mission.objective}</span>
                        <span className="mt-1 block font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                          {mission.mission_type} · {mission.status} · {mission.plan.execution_steps.length} steps
                        </span>
                      </span>
                      <span className={`shrink-0 border px-2 py-1 font-mono text-[8px] uppercase tracking-[0.1em] ${statusTone(mission.status)}`}>
                        {mission.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="border border-line bg-surface/50 p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-ivory">Owner attention</h2>
                <button type="button" onClick={() => setTab('approvals')} className="text-[10px] font-medium text-muted hover:text-ivory">
                  Approvals <ArrowUpRight className="inline h-3 w-3" />
                </button>
              </div>
              <div className="mt-4 space-y-3">
                <div className="flex items-center justify-between border border-line px-3 py-2">
                  <span className="text-xs text-muted">Pending decisions</span>
                  <span className="font-mono text-sm text-amber">{pendingApprovals}</span>
                </div>
                <div className="flex items-center justify-between border border-line px-3 py-2">
                  <span className="text-xs text-muted">Evolution signals</span>
                  <span className="font-mono text-sm text-ivory">{evolution?.counts.open ?? 0} open</span>
                </div>
                <div className="flex items-center justify-between border border-line px-3 py-2">
                  <span className="text-xs text-muted">Kill switch</span>
                  <span className={`font-mono text-[10px] uppercase ${killSwitch?.paused ? 'text-rust' : 'text-jade'}`}>
                    {killSwitch?.paused ? 'Engaged' : 'Released'}
                  </span>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {tab === 'missions' && (
        <div className="grid gap-4 xl:grid-cols-[330px_minmax(0,1fr)]">
          <aside className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ivory">Mission ledger</h2>
              <span className="font-mono text-[9px] text-quiet">{missions.length}</span>
            </div>
            <div className="tejaura-scroll max-h-[70vh] space-y-2 overflow-y-auto pr-1">
              {missions.length === 0 ? (
                <p className="border border-line bg-surface/40 p-4 text-xs text-muted">No missions yet.</p>
              ) : (
                missions.map((mission) => (
                  <button
                    key={mission.mission_id}
                    type="button"
                    onClick={() => setSelectedId(mission.mission_id)}
                    className={`w-full border p-3 text-left transition-colors ${
                      selectedId === mission.mission_id
                        ? 'border-jade/50 bg-[#0f1816]'
                        : 'border-line bg-surface/40 hover:border-line-strong'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-xs font-medium text-ivory">{mission.objective}</span>
                      <span className={`shrink-0 border px-1.5 py-0.5 font-mono text-[7px] uppercase tracking-[0.08em] ${statusTone(mission.status)}`}>
                        {mission.status.replaceAll('_', ' ')}
                      </span>
                    </div>
                    <p className="mt-2 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                      {mission.mission_type} · {formatTimestamp(mission.updated_at)}
                    </p>
                  </button>
                ))
              )}
            </div>
          </aside>

          <section className="min-w-0 border border-line bg-surface/40 p-5">
            {!selectedMission ? (
              <p className="text-sm text-muted">Select a mission to inspect its plan and evidence.</p>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-jade">
                      {selectedMission.mission_type} · {selectedMission.environment} · {selectedMission.autonomy_level}
                    </p>
                    <h2 className="mt-2 text-xl font-semibold tracking-tight text-ivory">{selectedMission.objective}</h2>
                    <p className="mt-1 font-mono text-[9px] text-quiet">
                      {selectedMission.mission_id} · version {selectedMission.version} · confidence{' '}
                      {percent(selectedMission.confidence * 100)}
                    </p>
                  </div>
                  <span className={`self-start border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${statusTone(selectedMission.status)}`}>
                    {selectedMission.status.replaceAll('_', ' ')}
                  </span>
                </div>

                {selectedMission.clarification_questions.length > 0 && (
                  <div className="border border-amber/35 bg-[#1d1810] p-4">
                    <p className="flex items-center gap-2 text-xs font-semibold text-amber">
                      <AlertTriangle className="h-4 w-4" /> Clarification required
                    </p>
                    <div className="mt-3 space-y-3">
                      {selectedMission.clarification_questions.map((question, index) => (
                        <label key={question} className="block text-xs text-ivory">
                          <span className="block leading-relaxed">{question}</span>
                          <textarea
                            value={clarificationAnswers[index] ?? ''}
                            onChange={(event) =>
                              setClarificationAnswers((current) => ({ ...current, [index]: event.target.value }))
                            }
                            rows={2}
                            className="mt-2 w-full border border-line bg-ink px-3 py-2 text-xs text-ivory focus:border-jade focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void submitClarifications()}
                      disabled={busy === 'clarify'}
                      className="mt-3 inline-flex min-h-[38px] items-center gap-2 bg-ivory px-3 text-[10px] font-medium text-ink disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" /> Send answers
                    </button>
                  </div>
                )}

                {progress && (
                  <div>
                    <div className="flex items-center justify-between text-[10px] text-muted">
                      <span>{progress.succeeded}/{progress.total_steps} steps succeeded</span>
                      <span>{percent(progress.percent_complete)}</span>
                    </div>
                    <div className="mt-2 h-1.5 w-full bg-line">
                      <div className="h-1.5 bg-jade" style={{ width: percent(progress.percent_complete) }} />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 font-mono text-[8px] uppercase tracking-[0.08em] text-quiet">
                      <span>running {progress.running}</span>
                      <span>queued {progress.queued}</span>
                      <span>waiting {progress.waiting_for_approval}</span>
                      <span>failed {progress.failed}</span>
                      <span>blocked {progress.blocked}</span>
                    </div>
                  </div>
                )}

                {selectedMission.status === 'compiled' && (
                  <div className="border border-line bg-ink/60 p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div>
                        <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-jade">Plan approval</p>
                        <p className="mt-1 text-xs text-muted">
                          {approval
                            ? `Status: ${approval.status}${approval.rejection_reason ? ` · ${approval.rejection_reason}` : ''}`
                            : 'This plan does not require a separate approval gate.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void approvePlan(false)}
                          disabled={busy === 'approve'}
                          className="inline-flex min-h-[36px] items-center gap-2 border border-jade/50 px-3 text-[10px] font-medium text-jade disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve plan
                        </button>
                        <button
                          type="button"
                          onClick={() => void approvePlan(true)}
                          disabled={busy === 'approve-start'}
                          className="inline-flex min-h-[36px] items-center gap-2 bg-ivory px-3 text-[10px] font-medium text-ink disabled:opacity-50"
                        >
                          <PlayCircle className="h-3.5 w-3.5" /> Approve & start
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <input
                        value={rejectionReason}
                        onChange={(event) => setRejectionReason(event.target.value)}
                        placeholder="Rejection reason (required to reject)"
                        className="min-w-0 flex-1 border border-line bg-ink px-3 py-2 text-xs text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void rejectPlan()}
                        disabled={busy === 'reject'}
                        className="inline-flex min-h-[36px] items-center justify-center gap-2 border border-rust/50 px-3 text-[10px] font-medium text-rust disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                )}

                {['running', 'waiting_for_approval', 'paused'].includes(selectedMission.status) && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startMission()}
                      disabled={busy === 'start'}
                      className="inline-flex min-h-[38px] items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted hover:text-ivory disabled:opacity-50"
                    >
                      <PlayCircle className="h-3.5 w-3.5" /> Resume/reconcile
                    </button>
                    <input
                      value={cancelReason}
                      onChange={(event) => setCancelReason(event.target.value)}
                      aria-label="Cancellation reason"
                      className="min-w-[180px] flex-1 border border-line bg-ink px-3 py-2 text-xs text-ivory focus:border-jade focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void cancelMission()}
                      disabled={busy === 'cancel'}
                      className="inline-flex min-h-[38px] items-center gap-2 border border-rust/50 px-3 text-[10px] font-medium text-rust disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Cancel mission
                    </button>
                  </div>
                )}

                <details className="border border-line bg-ink/40 p-4" open>
                  <summary className="cursor-pointer text-xs font-semibold text-ivory">Plan and acceptance criteria</summary>
                  <div className="mt-3 grid gap-3 text-xs text-muted sm:grid-cols-2">
                    <div>
                      <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Capabilities</p>
                      <p className="mt-1 leading-relaxed">{selectedMission.plan.required_capabilities.join(', ') || 'none'}</p>
                    </div>
                    <div>
                      <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Tools</p>
                      <p className="mt-1 leading-relaxed">{selectedMission.plan.selected_tools.join(', ') || 'none'}</p>
                    </div>
                    <div>
                      <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Expected outputs</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4">
                        {selectedMission.plan.expected_outputs.map((item) => <li key={item}>{item}</li>)}
                      </ul>
                    </div>
                    <div>
                      <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Approval checkpoints</p>
                      <ul className="mt-1 list-disc space-y-1 pl-4">
                        {selectedMission.plan.approval_checkpoints.length > 0
                          ? selectedMission.plan.approval_checkpoints.map((item) => <li key={item}>{item}</li>)
                          : <li>None</li>}
                      </ul>
                    </div>
                  </div>
                  <div className="mt-4">
                    <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Acceptance criteria</p>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted">
                      {selectedMission.plan.acceptance_criteria.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  </div>
                </details>

                <div>
                  <h3 className="text-xs font-semibold text-ivory">Execution steps</h3>
                  <div className="mt-2 space-y-2">
                    {detailSteps.map((step) => (
                      <div key={step.step_id} className="border border-line bg-ink/40 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-ivory">
                            {step.sequence}. {step.title}
                          </span>
                          <span className={`border px-1.5 py-0.5 font-mono text-[7px] uppercase tracking-[0.08em] ${statusTone(step.status)}`}>
                            {step.status.replaceAll('_', ' ')}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.08em] text-quiet">
                          {step.department} · {step.agent_id} · {step.action}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted">{step.description}</p>
                        {resultSummary(step.result) && (
                          <p className="mt-2 border-l border-jade/40 pl-2 text-[11px] leading-relaxed text-jade/90">
                            {resultSummary(step.result)}
                          </p>
                        )}
                        {step.error && (
                          <p className="mt-2 text-[11px] leading-relaxed text-rust">
                            {step.error.code}: {step.error.message}
                          </p>
                        )}
                      </div>
                    ))}
                    {detailSteps.length === 0 && <p className="text-xs text-muted">No steps loaded.</p>}
                  </div>
                </div>

                <details className="border border-line bg-ink/40 p-4">
                  <summary className="cursor-pointer text-xs font-semibold text-ivory">
                    Activity ledger ({detail?.events.length ?? 0})
                  </summary>
                  <div className="mt-3 space-y-2">
                    {(detail?.events ?? []).slice(-20).reverse().map((event) => (
                      <div key={event.event_id} className="flex items-start justify-between gap-3 border-b border-line/60 pb-2 text-[11px]">
                        <span className="text-muted">{event.event_type}</span>
                        <span className="shrink-0 font-mono text-[8px] text-quiet">{formatTimestamp(event.created_at)}</span>
                      </div>
                    ))}
                    {(detail?.events.length ?? 0) === 0 && <p className="text-xs text-muted">No events recorded.</p>}
                  </div>
                </details>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'approvals' && (
        <ApprovalInboxView
          approvals={approvals}
          loading={approvalsLoading}
          onRefresh={onRefreshApprovals ?? (async () => undefined)}
          onSelectTask={() => {
            onOpenMissions?.();
          }}
        />
      )}

      {tab === 'workforce' && <WorkforceOrgPanel />}

      {tab === 'memory' && (
        <MemoryView
          onOpenRules={onOpenRules ?? (() => undefined)}
          onOpenHistory={onOpenHistory ?? (() => undefined)}
        />
      )}

      {tab === 'self-knowledge' && <SelfKnowledgeView />}

      {tab === 'evolution' && <EvolutionView />}

      {tab === 'reports' && (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          <aside className="space-y-2">
            <h2 className="text-sm font-semibold text-ivory">Mission reports</h2>
            <p className="text-xs text-muted">
              Reports are built from persisted mission state. Missing tests, commits, or files are
              reported as missing, not inferred.
            </p>
            <div className="tejaura-scroll max-h-[65vh] space-y-2 overflow-y-auto pr-1">
              {missions.map((mission) => (
                <button
                  key={mission.mission_id}
                  type="button"
                  onClick={() => {
                    setSelectedId(mission.mission_id);
                    void loadReport(mission.mission_id);
                  }}
                  className={`w-full border p-3 text-left ${
                    selectedId === mission.mission_id ? 'border-jade/50 bg-[#0f1816]' : 'border-line bg-surface/40'
                  }`}
                >
                  <span className="block truncate text-xs font-medium text-ivory">{mission.objective}</span>
                  <span className="mt-1 block font-mono text-[8px] uppercase tracking-[0.08em] text-quiet">
                    {mission.status} · {mission.mission_id.slice(0, 18)}…
                  </span>
                </button>
              ))}
            </div>
          </aside>
          <section className="min-w-0 border border-line bg-surface/40 p-5">
            {!report ? (
              <div className="space-y-2">
                <p className="text-sm text-muted">Select a mission to generate its evidence report.</p>
                {selectedMission && (
                  <button
                    type="button"
                    onClick={() => void loadReport(selectedMission.mission_id)}
                    disabled={busy === 'report'}
                    className="inline-flex min-h-[38px] items-center gap-2 bg-ivory px-3 text-[10px] font-medium text-ink disabled:opacity-50"
                  >
                    <ClipboardList className="h-3.5 w-3.5" /> Generate report
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-ivory">{report.objective}</h2>
                    <p className="font-mono text-[9px] text-quiet">
                      {report.mission_id} · {report.status} · {formatTimestamp(report.generated_at)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void copyReport()} className="inline-flex min-h-[34px] items-center gap-1.5 border border-line px-2.5 text-[10px] text-muted hover:text-ivory">
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </button>
                    <button type="button" onClick={downloadReport} className="inline-flex min-h-[34px] items-center gap-1.5 border border-line px-2.5 text-[10px] text-muted hover:text-ivory">
                      <Download className="h-3.5 w-3.5" /> Download
                    </button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="border border-line bg-ink/40 p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Git commit</p>
                    <p className="mt-1 break-all text-xs text-ivory">{report.git_commit ?? 'not recorded'}</p>
                  </div>
                  <div className="border border-line bg-ink/40 p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Tests / changed files</p>
                    <p className="mt-1 text-xs text-ivory">
                      {report.test_results.length} test evidence · {report.changed_files.length} changed files
                    </p>
                  </div>
                </div>
                <pre className="tejaura-scroll max-h-[60vh] overflow-auto whitespace-pre-wrap border border-line bg-ink/70 p-4 text-[11px] leading-6 text-muted">
                  {report.markdown}
                </pre>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'controls' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="border border-line bg-surface/50 p-5">
              <h2 className="text-sm font-semibold text-ivory">Mission runtime</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Pause stops all mission ticks. In-flight delegation work may still finish; the runtime
                does not start new work while paused.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className={`border px-2 py-1 font-mono text-[9px] uppercase ${runtime?.paused ? 'border-amber/40 text-amber' : 'border-jade/40 text-jade'}`}>
                  {runtime?.paused ? 'Paused' : runtime?.running ? 'Running' : 'Idle'}
                </span>
                <span className="font-mono text-[9px] text-quiet">
                  ticks {runtime?.tick_count ?? 0} · last {formatTimestamp(runtime?.last_tick_at ?? null)}
                </span>
              </div>
              {runtime?.pause_reason && <p className="mt-2 text-xs text-amber">{runtime.pause_reason}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void toggleRuntime(true)}
                  disabled={busy === 'pause-runtime' || runtime?.paused === true}
                  className="inline-flex min-h-[38px] items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted hover:text-ivory disabled:opacity-50"
                >
                  <PauseCircle className="h-3.5 w-3.5" /> Pause runtime
                </button>
                <button
                  type="button"
                  onClick={() => void toggleRuntime(false)}
                  disabled={busy === 'resume-runtime' || runtime?.paused === false}
                  className="inline-flex min-h-[38px] items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted hover:text-ivory disabled:opacity-50"
                >
                  <PlayCircle className="h-3.5 w-3.5" /> Resume runtime
                </button>
                <button
                  type="button"
                  onClick={() => void runAction('tick', async () => {
                    await controlPlaneApi.runMissionRuntimeTick();
                    setNotice('Runtime tick completed.');
                    await loadSummary();
                  })}
                  disabled={busy === 'tick'}
                  className="inline-flex min-h-[38px] items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted hover:text-ivory disabled:opacity-50"
                >
                  <Activity className="h-3.5 w-3.5" /> Run one tick
                </button>
              </div>
            </section>

            <section className="border border-line bg-surface/50 p-5">
              <h2 className="text-sm font-semibold text-ivory">Kill switch</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Blocks publishing, support sends, spending, and scheduled triggers. Read-only work
                and drafting remain available.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className={`border px-2 py-1 font-mono text-[9px] uppercase ${killSwitch?.paused ? 'border-rust/40 text-rust' : 'border-jade/40 text-jade'}`}>
                  {killSwitch?.paused ? 'Engaged' : 'Released'}
                </span>
                <span className="font-mono text-[9px] text-quiet">
                  {killSwitch?.updated_at ? formatTimestamp(killSwitch.updated_at) : 'never changed'}
                </span>
              </div>
              {killSwitch?.reason && <p className="mt-2 text-xs text-amber">{killSwitch.reason}</p>}
              <input
                value={killReason}
                onChange={(event) => setKillReason(event.target.value)}
                aria-label="Kill switch reason"
                className="mt-4 w-full border border-line bg-ink px-3 py-2 text-xs text-ivory focus:border-jade focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void toggleKillSwitch(true)}
                  disabled={busy === 'kill-switch' || killSwitch?.paused === true}
                  className="inline-flex min-h-[38px] items-center gap-2 border border-rust/50 px-3 text-[10px] font-medium text-rust disabled:opacity-50"
                >
                  <PauseCircle className="h-3.5 w-3.5" /> Engage
                </button>
                <button
                  type="button"
                  onClick={() => void toggleKillSwitch(false)}
                  disabled={busy === 'kill-switch' || killSwitch?.paused === false}
                  className="inline-flex min-h-[38px] items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted hover:text-ivory disabled:opacity-50"
                >
                  <PlayCircle className="h-3.5 w-3.5" /> Release
                </button>
              </div>
            </section>
          </div>

          <section className="border border-rust/40 bg-[#1d1110] p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-rust">
              <AlertTriangle className="h-4 w-4" /> Emergency stop
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-rust/80">
              Engages the kill switch and cancels every active mission. This does not delete evidence
              or memory. Use it when autonomous work must stop immediately.
            </p>
            {!emergencyConfirm ? (
              <button
                type="button"
                onClick={() => setEmergencyConfirm(true)}
                className="mt-4 inline-flex min-h-[38px] items-center gap-2 bg-rust px-3 text-[10px] font-medium text-ink"
              >
                Prepare emergency stop
              </button>
            ) : (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-xs text-rust">Confirm: engage kill switch and cancel {activeMissions.length} active mission(s).</span>
                <button
                  type="button"
                  onClick={() => void emergencyStop()}
                  disabled={busy === 'emergency'}
                  className="inline-flex min-h-[38px] items-center gap-2 bg-rust px-3 text-[10px] font-medium text-ink disabled:opacity-50"
                >
                  {busy === 'emergency' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                  Confirm emergency stop
                </button>
                <button
                  type="button"
                  onClick={() => setEmergencyConfirm(false)}
                  className="inline-flex min-h-[38px] items-center border border-rust/40 px-3 text-[10px] text-rust"
                >
                  Keep running
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
