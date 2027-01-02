import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Users,
  XCircle,
} from 'lucide-react';

import { controlPlaneApi } from '../../api/client.ts';
import type {
  IntelligenceAgentIdItem,
  IntelligenceArtifactItem,
  IntelligenceCioReportItem,
  IntelligenceDepartmentAgentCardItem,
  IntelligenceDepartmentOverviewItem,
  IntelligenceExecutionLogItem,
  IntelligenceKnowledgeEntryItem,
  IntelligenceLifecycleStateItem,
  IntelligenceOpportunityWeightsItem,
  IntelligencePersistedTaskItem,
} from '../../types/controlPlane.ts';
import { formatTimestamp } from '../formatters.ts';

type SubTab = 'overview' | 'profiles' | 'cio-command';

const PRESET_OBJECTIVE =
  'Research and evaluate commercially viable global free-first digital business opportunities relevant to TEJAURA. Investigate actual demand, public competitors, pricing, feasibility, revenue potential, risks and validation requirements. Keep initial spending at zero. Return evidence-backed recommendations.';

const STATE_CLASS: Record<IntelligenceLifecycleStateItem, string> = {
  registered: 'border-line text-ink-soft',
  configured: 'border-line-strong text-ink-soft',
  available: 'border-jade/40 text-jade',
  assigned: 'border-amber/40 text-amber',
  running: 'border-jade text-jade bg-jade/10',
  waiting: 'border-amber/40 text-amber',
  paused: 'border-amber/50 text-amber bg-amber/10',
  completed: 'border-jade/40 text-jade',
  failed: 'border-rust/45 text-rust',
  disabled: 'border-rust/40 text-rust bg-rust/10',
};

const WEIGHT_LABELS: Array<{ key: keyof IntelligenceOpportunityWeightsItem; label: string }> = [
  { key: 'market_demand', label: 'Market Demand' },
  { key: 'revenue_potential', label: 'Revenue Potential' },
  { key: 'feasibility', label: 'Feasibility' },
  { key: 'competition', label: 'Competition' },
  { key: 'investment_requirements', label: 'Investment Req.' },
  { key: 'scalability', label: 'Scalability' },
  { key: 'customer_problem_severity', label: 'Problem Severity' },
  { key: 'strategic_fit', label: 'Strategic Fit' },
];

export function IntelligenceDepartmentView({
  initialOverview = null,
}: {
  initialOverview?: IntelligenceDepartmentOverviewItem | null;
}) {
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [overview, setOverview] = useState<IntelligenceDepartmentOverviewItem | null>(initialOverview);
  const [knowledge, setKnowledge] = useState<IntelligenceKnowledgeEntryItem[]>([]);
  const [knowledgeFilter, setKnowledgeFilter] = useState<string>('all');
  const [selectedAgentId, setSelectedAgentId] = useState<IntelligenceAgentIdItem>(
    'chief_intelligence_officer',
  );
  const [logAgentFilter, setLogAgentFilter] = useState<string>('all');
  const [agentRecentTasks, setAgentRecentTasks] = useState<
    Array<{
      task_id: string;
      mission_id: string;
      status: string;
      duration_ms: number;
      confidence: number;
      error_code: string | null;
      error_message: string | null;
      started_at: string;
      completed_at: string;
    }>
  >([]);
  const [activeMissionId, setActiveMissionId] = useState<string | null>(null);
  const [activeReport, setActiveReport] = useState<IntelligenceCioReportItem | null>(null);
  const [missionTasks, setMissionTasks] = useState<IntelligencePersistedTaskItem[]>([]);
  const [missionLogs, setMissionLogs] = useState<IntelligenceExecutionLogItem[]>([]);
  const [missionArtifacts, setMissionArtifacts] = useState<IntelligenceArtifactItem[]>([]);
  const [loading, setLoading] = useState(!initialOverview);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // CIO Command form
  const [objective, setObjective] = useState(PRESET_OBJECTIVE);
  const [freeFirst, setFreeFirst] = useState(true);
  const [budgetUsd, setBudgetUsd] = useState('0');
  const [maxConcurrency, setMaxConcurrency] = useState('6');
  const [researchUrlsInput, setResearchUrlsInput] = useState('');
  const [competitorUrlsInput, setCompetitorUrlsInput] = useState('');
  const [requireModel, setRequireModel] = useState(false);
  const [requireLiveResearch, setRequireLiveResearch] = useState(false);

  // Weights editor
  const [weightsDraft, setWeightsDraft] = useState<IntelligenceOpportunityWeightsItem | null>(
    initialOverview?.opportunity_weights ?? null,
  );

  const loadMissionDetail = useCallback(async (missionId: string) => {
    const rep = await controlPlaneApi.getIntelligenceMissionReport(missionId);
    setActiveMissionId(missionId);
    setActiveReport(rep.data.report ?? null);
    setMissionTasks(rep.data.persisted_tasks ?? []);
    setMissionLogs(rep.data.logs ?? []);
    setMissionArtifacts(rep.data.artifacts ?? []);
    return rep.data;
  }, []);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const [ovRes, knowRes] = await Promise.all([
          controlPlaneApi.getIntelligenceDepartmentOverview(),
          controlPlaneApi.listIntelligenceKnowledge(),
        ]);
        setOverview(ovRes.data);
        setWeightsDraft((prev) => prev ?? ovRes.data.opportunity_weights);
        setKnowledge(knowRes.data.entries);

        const targetMissionId =
          activeMissionId ??
          ovRes.data.live_runtime?.active_missions[0]?.mission_id ??
          ovRes.data.recent_missions[0]?.mission_id ??
          null;
        if (targetMissionId) {
          await loadMissionDetail(targetMissionId);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Unable to load Intelligence & Strategy department.',
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [activeMissionId, loadMissionDetail],
  );

  useEffect(() => {
    if (!initialOverview) {
      void loadOverview();
    }
  }, [initialOverview, loadOverview]);

  const inFlightMissions = overview?.live_runtime?.active_missions ?? [];
  const hasActiveRun = inFlightMissions.length > 0;

  // Poll every 1s whenever any mission is actively executing
  useEffect(() => {
    if (initialOverview || !hasActiveRun) return;
    const timer = window.setInterval(() => {
      void loadOverview(true);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveRun, initialOverview, loadOverview]);

  useEffect(() => {
    if (subTab !== 'profiles' || initialOverview) return;
    let active = true;
    void controlPlaneApi
      .getIntelligenceDepartmentAgent(selectedAgentId)
      .then((res) => {
        if (active) setAgentRecentTasks(res.data.recent_tasks);
      })
      .catch(() => {
        if (active) setAgentRecentTasks([]);
      });
    return () => {
      active = false;
    };
  }, [subTab, selectedAgentId, initialOverview]);

  const handleToggleDisabled = async (agent: IntelligenceDepartmentAgentCardItem) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    try {
      await controlPlaneApi.setIntelligenceDepartmentAgentDisabled(
        agent.agent_id,
        !agent.disabled,
      );
      setStatusNote(
        `${agent.agent_code} ${agent.name} ${agent.disabled ? 'enabled' : 'disabled'}.`,
      );
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update agent state.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWeights = async () => {
    if (!weightsDraft) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    try {
      const res = await controlPlaneApi.updateIntelligenceOpportunityWeights(weightsDraft);
      setWeightsDraft(res.data.weights);
      setStatusNote('Opportunity scoring weights updated.');
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update weights.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunCioMission = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setStatusNote(null);
    try {
      const researchUrls = researchUrlsInput
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const competitorUrls = competitorUrlsInput
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      const res = await controlPlaneApi.executeIntelligenceMission({
        objective: objective.trim(),
        free_first: freeFirst,
        budget_usd: Number(budgetUsd) || 0,
        max_concurrency: Number(maxConcurrency) || 6,
        async_mode: true,
        research_urls: researchUrls.length > 0 ? researchUrls : undefined,
        competitor_urls: competitorUrls.length > 0 ? competitorUrls : undefined,
        require_model: requireModel,
        require_live_research: requireLiveResearch,
      });

      const startedId = res.data.mission_id ?? res.data.report?.mission_id ?? null;
      if (startedId) {
        setActiveMissionId(startedId);
        setStatusNote(`CIO mission ${startedId} dispatched in async parallel mode.`);
        await loadMissionDetail(startedId);
      }
      await loadOverview(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'CIO mission execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handlePauseMission = async (missionId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await controlPlaneApi.pauseIntelligenceMission(missionId);
      setStatusNote(`Safe pause requested for ${missionId} (pauses at wave boundary).`);
      await loadOverview(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to pause mission.');
    } finally {
      setBusy(false);
    }
  };

  const handleResumeMission = async (missionId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await controlPlaneApi.resumeIntelligenceMission(missionId);
      setActiveReport(res.data.report);
      setStatusNote(`Resumed mission ${missionId} (${res.data.report.status}).`);
      await loadOverview(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to resume mission.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelMission = async (missionId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await controlPlaneApi.cancelIntelligenceMission(missionId);
      setStatusNote(`Cancelled mission ${missionId}.`);
      await loadOverview(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to cancel mission.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenMission = async (missionId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await loadMissionDetail(missionId);
      setSubTab('cio-command');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load mission report.');
    } finally {
      setBusy(false);
    }
  };

  const selectedAgent =
    overview?.agents.find((a) => a.agent_id === selectedAgentId) ?? overview?.agents[0] ?? null;

  const filteredKnowledge = knowledge.filter(
    (entry) => knowledgeFilter === 'all' || entry.category === knowledgeFilter,
  );

  const displayLogs = useMemo(() => {
    const source = missionLogs.length > 0 ? missionLogs : (overview?.live_runtime?.latest_logs ?? []);
    if (logAgentFilter === 'all') return source;
    return source.filter((l) => l.agent_id === logAgentFilter);
  }, [logAgentFilter, missionLogs, overview?.live_runtime?.latest_logs]);

  const evidenceCollected = useMemo(() => {
    if (!activeReport) return [];
    const seen = new Set<string>();
    const items = [];
    for (const spec of activeReport.specialist_results) {
      for (const ev of spec.evidence) {
        if (seen.has(ev.evidence_id)) continue;
        seen.add(ev.evidence_id);
        items.push({ ...ev, agent_code: spec.agent_code });
      }
    }
    return items;
  }, [activeReport]);

  const weightsSum = weightsDraft
    ? Object.values(weightsDraft).reduce((sum, val) => sum + Number(val || 0), 0)
    : 1;

  const currentControlledMissionId =
    inFlightMissions[0]?.mission_id ??
    (activeReport?.status === 'paused' ? activeReport.mission_id : null) ??
    activeMissionId;
  const currentIsRunning = Boolean(
    currentControlledMissionId &&
      inFlightMissions.some((m) => m.mission_id === currentControlledMissionId),
  );
  const currentIsPaused =
    !currentIsRunning &&
    Boolean(activeReport && activeReport.status === 'paused' && activeReport.mission_id === currentControlledMissionId);

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="border-b border-line pb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-jade">
              Ecosystem / Departments / Department 01
            </p>
            <h1 className="text-2xl font-light tracking-tight text-ivory">
              Intelligence &amp; Strategy Department
            </h1>
            <p className="text-xs leading-relaxed text-ink-soft">
              {overview?.department?.mission ??
                'Strategic intelligence, market research, opportunity discovery, competitive analysis, business intelligence and continuous learning under Human Owner governance.'}
            </p>
            {overview?.identity && (
              <p className="font-mono text-[11px] text-ink-soft">
                Identity: <span className="text-ivory">{overview.identity.productName}</span> v
                {overview.identity.version} · Creator:{' '}
                <span className="text-ivory">{overview.identity.creator}</span> · Governance:{' '}
                <span className="text-ivory">{overview.identity.organisationalModel}</span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="border border-jade/40 bg-jade/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-jade">
              CIO Authority: {overview?.cio_authority_config.authority ?? 'department-plus'}
            </span>
            <span className="border border-line-strong bg-surface px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
              Coordination: {overview?.cio_authority_config.coordination ?? 'parallel-only'}
            </span>
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading || busy}
              className="inline-flex h-8 items-center gap-1.5 border border-line bg-surface-elev px-3 font-mono text-[11px] text-ivory hover:border-line-strong disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Live Active / Paused Mission Controls Bar */}
        {currentControlledMissionId && (currentIsRunning || currentIsPaused) && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-amber/40 bg-surface p-3">
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-amber">
                {currentIsRunning ? 'Active Parallel Execution' : 'Mission Paused At Wave Boundary'} ·{' '}
                {currentControlledMissionId}
              </p>
              <p className="mt-0.5 truncate text-xs text-ivory">
                {inFlightMissions[0]?.objective ?? activeReport?.objective}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {currentIsRunning && (
                <button
                  type="button"
                  onClick={() => void handlePauseMission(currentControlledMissionId)}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-1.5 border border-amber/50 bg-amber/15 px-3 font-mono text-[11px] text-ivory hover:bg-amber/25 disabled:opacity-50"
                >
                  <Pause className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                  <span>
                    {inFlightMissions[0]?.pause_requested ? 'Pause Pending Wave' : 'Pause Mission'}
                  </span>
                </button>
              )}
              {currentIsPaused && (
                <button
                  type="button"
                  onClick={() => void handleResumeMission(currentControlledMissionId)}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-1.5 border border-jade/50 bg-jade/15 px-3 font-mono text-[11px] text-ivory hover:bg-jade/25 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                  <span>Resume Mission</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCancelMission(currentControlledMissionId)}
                disabled={busy}
                className="inline-flex h-8 items-center gap-1.5 border border-rust/50 bg-rust/15 px-3 font-mono text-[11px] text-ivory hover:bg-rust/25 disabled:opacity-50"
              >
                <Square className="h-3.5 w-3.5 text-rust" aria-hidden="true" />
                <span>Cancel Mission</span>
              </button>
            </div>
          </div>
        )}

        {/* KPI Bar */}
        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
              Department Health
            </p>
            <p
              className={`mt-1 font-mono text-lg uppercase tabular-nums ${
                !overview
                  ? loading
                    ? 'text-ink-soft'
                    : 'text-rust'
                  : overview.health.status === 'healthy'
                    ? 'text-jade'
                    : overview.health.status === 'halted'
                      ? 'text-rust'
                      : 'text-amber'
              }`}
            >
              {!overview
                ? loading
                  ? 'loading'
                  : errorMsg?.toLowerCase().includes('auth') || errorMsg?.toLowerCase().includes('session')
                    ? 'auth required'
                    : 'unavailable'
                : overview.health.status}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
              Workforce Roster
            </p>
            <p className="mt-1 font-mono text-lg tabular-nums text-ivory">
              {overview
                ? `${overview.health.available_agents} / ${overview.agents.length} Ready`
                : loading
                  ? 'Loading…'
                  : '—'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
              Local Model Worker
            </p>
            <p
              className={`mt-1 font-mono text-xs uppercase tracking-[0.06em] ${
                !overview
                  ? 'text-ink-soft'
                  : !overview.health.model_worker_attached
                    ? 'text-amber'
                    : overview.health.model_worker_scope === 'external'
                      ? 'text-amber'
                      : 'text-jade'
              }`}
              title={overview?.health.model_worker_id ?? 'No local model worker attached (rules-only deterministic mode)'}
            >
              {!overview
                ? loading
                  ? 'Checking…'
                  : 'Unknown'
                : !overview.health.model_worker_attached
                  ? 'Offline (Rules Only)'
                  : overview.health.model_worker_scope === 'external'
                    ? 'External Adapter'
                    : 'Local Connected'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
              Live Research Mode
            </p>
            <p
              className={`mt-1 font-mono text-xs uppercase tracking-[0.06em] ${
                !overview
                  ? 'text-ink-soft'
                  : overview.health.research_mode === 'live_search_and_fetch'
                    ? 'text-jade'
                    : 'text-amber'
              }`}
            >
              {!overview
                ? 'Checking…'
                : overview.health.research_mode === 'live_search_and_fetch'
                  ? 'Search + HTTPS'
                  : overview.health.research_mode === 'https_fetch_only'
                    ? 'HTTPS URLs Only'
                    : 'Unconfigured'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
              CIO Missions Run
            </p>
            <p className="mt-1 font-mono text-lg tabular-nums text-ivory">
              {overview ? overview.recent_missions.length : '—'}
              {hasActiveRun ? ` (${inFlightMissions.length} live)` : ''}
            </p>
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
              Free-First Cap
            </p>
            <p className="mt-1 font-mono text-lg tabular-nums text-jade">
              {overview?.department ? `$${overview.department.monthly_budget_usd}.00 / mo` : '—'}
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Department sections">
          {(
            [
              { id: 'overview', label: 'Department Overview', icon: Users },
              { id: 'profiles', label: 'Agent Profiles (INT-001 – INT-007)', icon: Cpu },
              { id: 'cio-command', label: 'CIO Command Interface (INT-001)', icon: BrainCircuit },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-2 border px-3.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? 'border-jade/60 bg-jade/10 text-ivory'
                    : 'border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ivory'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-jade' : 'text-ink-soft'}`} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {errorMsg && (
        <div role="alert" className="flex items-start gap-2 border border-rust/50 bg-rust/10 p-3 text-xs text-ivory">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rust" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusNote && (
        <div role="status" className="flex items-center gap-2 border border-jade/40 bg-jade/10 p-3 text-xs text-jade">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{statusNote}</span>
        </div>
      )}

      {/* TAB 1: DEPARTMENT OVERVIEW */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          <section aria-labelledby="agents-grid-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2
                id="agents-grid-heading"
                className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-soft"
              >
                7 Specialised Intelligence Agents — Live Execution Telemetry
              </h2>
              <button
                type="button"
                onClick={() => setSubTab('cio-command')}
                className="inline-flex items-center gap-1.5 border border-jade/50 bg-jade/15 px-3 py-1.5 font-mono text-[11px] text-ivory hover:bg-jade/25"
              >
                <Play className="h-3 w-3 text-jade" aria-hidden="true" />
                <span>Dispatch CIO Mission</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {(overview?.agents ?? []).map((agent) => (
                <article
                  key={agent.agent_id}
                  className="flex flex-col justify-between border border-line bg-surface p-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono text-[10px] tracking-[0.12em] text-jade">
                          {agent.agent_code} · {agent.role}
                        </span>
                        <h3 className="mt-0.5 text-sm font-medium text-ivory">{agent.name}</h3>
                      </div>
                      <span
                        className={`shrink-0 border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] ${STATE_CLASS[agent.lifecycle_state]}`}
                      >
                        {agent.lifecycle_state}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-ink-soft">{agent.mission}</p>

                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-line pt-2.5 font-mono text-[10px]">
                      <div className="truncate">
                        <dt className="inline text-ink-soft">Mission: </dt>
                        <dd className="inline text-ivory tabular-nums">
                          {agent.active_mission_id ?? '—'}
                        </dd>
                      </div>
                      <div className="truncate">
                        <dt className="inline text-ink-soft">Task: </dt>
                        <dd className="inline text-ivory tabular-nums">
                          {agent.last_task_id ?? '—'}
                        </dd>
                      </div>
                      <div className="truncate">
                        <dt className="inline text-ink-soft">Mode: </dt>
                        <dd className="inline text-ivory">
                          {agent.last_execution_mode === 'hybrid_validated'
                            ? agent.last_model_id ?? 'local'
                            : overview?.health.model_worker_attached
                              ? 'hybrid ready'
                              : 'rules only'}
                        </dd>
                      </div>
                      <div className="truncate">
                        <dt className="inline text-ink-soft">Tools: </dt>
                        <dd className="inline text-ivory tabular-nums">
                          {agent.tool_ids.length} bound
                        </dd>
                      </div>
                      <div className="col-span-2 truncate">
                        <dt className="inline text-ink-soft">Heartbeat: </dt>
                        <dd className="inline text-ivory tabular-nums">
                          {agent.last_heartbeat_at ? formatTimestamp(agent.last_heartbeat_at) : 'idle'}
                        </dd>
                      </div>
                      {(agent.last_blocker_code || agent.last_error) && (
                        <div className="col-span-2 truncate text-rust">
                          <dt className="inline">Blocker: </dt>
                          <dd className="inline">
                            {agent.last_blocker_code ?? agent.last_error}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>

                  <div className="mt-3 border-t border-line pt-3">
                    <div className="flex items-center justify-between font-mono text-[10px] text-ink-soft tabular-nums">
                      <span>Runs: {agent.metrics.completed_runs}/{agent.metrics.total_runs}</span>
                      <span>Conf: {agent.metrics.avg_confidence.toFixed(2)}</span>
                      <span>{agent.metrics.avg_duration_ms}ms</span>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAgentId(agent.agent_id);
                          setSubTab('profiles');
                        }}
                        className="border border-line-strong bg-surface-elev px-2.5 py-1 font-mono text-[10px] text-ivory hover:border-jade/50"
                      >
                        Inspect Profile
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleDisabled(agent)}
                        disabled={busy}
                        className={`border px-2.5 py-1 font-mono text-[10px] transition-colors ${
                          agent.disabled
                            ? 'border-jade/40 text-jade hover:bg-jade/10'
                            : 'border-line text-ink-soft hover:border-rust/40 hover:text-ivory'
                        }`}
                      >
                        {agent.disabled ? 'Enable Agent' : 'Disable'}
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Live Execution Logs & Tool Invocations */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <section className="border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-soft">
                  <Activity className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                  <span>Execution Events &amp; Logs ({displayLogs.length})</span>
                </h2>
                <select
                  aria-label="Filter logs by agent"
                  value={logAgentFilter}
                  onChange={(e) => setLogAgentFilter(e.target.value)}
                  className="border border-line bg-surface-elev px-2 py-1 font-mono text-[10px] text-ivory focus:border-jade focus:outline-none"
                >
                  <option value="all">All INT Agents</option>
                  {(overview?.agents ?? []).map((a) => (
                    <option key={a.agent_id} value={a.agent_id}>
                      {a.agent_code} {a.name}
                    </option>
                  ))}
                </select>
              </div>
              {displayLogs.length > 0 ? (
                <ul className="tejaura-scroll mt-3 max-h-64 divide-y divide-line overflow-y-auto">
                  {displayLogs.slice(0, 20).map((log) => (
                    <li key={log.log_id} className="py-2 text-xs">
                      <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                        <span
                          className={
                            log.level === 'error'
                              ? 'text-rust'
                              : log.level === 'warn'
                                ? 'text-amber'
                                : 'text-jade'
                          }
                        >
                          {log.agent_id ?? 'cio'} · {log.event_type}
                        </span>
                        <span className="text-ink-soft tabular-nums">
                          {formatTimestamp(log.created_at)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-ivory">{log.message}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-xs text-ink-soft">
                  No Department 01 execution logs recorded yet. Dispatch a CIO mission to stream real task events.
                </p>
              )}
            </section>

            {/* Recent Tool Invocations */}
            <section className="border border-line bg-surface p-4">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-soft">
                Recent Department Tool Invocations ({overview?.live_runtime?.latest_tool_invocations.length ?? 0})
              </h2>
              {overview?.live_runtime && overview.live_runtime.latest_tool_invocations.length > 0 ? (
                <ul className="tejaura-scroll mt-3 max-h-64 divide-y divide-line overflow-y-auto">
                  {overview.live_runtime.latest_tool_invocations.slice(0, 20).map((inv) => (
                    <li key={inv.invocation_id} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] text-ivory truncate">{inv.tool_name}</p>
                        <p className="font-mono text-[10px] text-ink-soft truncate">
                          {inv.actor_id} · {inv.invocation_id}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 border px-2 py-0.5 font-mono text-[9px] uppercase ${
                          inv.status === 'success'
                            ? 'border-jade/40 text-jade'
                            : inv.status === 'denied' || inv.status === 'failed'
                              ? 'border-rust/40 text-rust'
                              : 'border-amber/40 text-amber'
                        }`}
                      >
                        {inv.status}
                        {inv.duration_ms != null ? ` · ${inv.duration_ms}ms` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-xs text-ink-soft">
                  No Department 01 tool invocations recorded yet. All external actions go through ToolGateway policy checks.
                </p>
              )}
            </section>
          </div>

          {/* Two-column lower overview: Recent Missions + Opportunity Rubric & Knowledge */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Recent Missions */}
            <section className="border border-line bg-surface p-4">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink-soft">
                Recent CIO Missions &amp; Reports
              </h2>
              {overview && overview.recent_missions.length > 0 ? (
                <ul className="mt-3 divide-y divide-line">
                  {overview.recent_missions.map((m) => (
                    <li key={m.mission_id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-ivory truncate">{m.objective}</p>
                        <p className="mt-1 font-mono text-[10px] text-ink-soft tabular-nums">
                          {m.mission_id} · {m.status} · Conf {m.overall_confidence.toFixed(2)} (
                          {m.confidence_label}) · {m.duration_ms}ms · {formatTimestamp(m.completed_at)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleOpenMission(m.mission_id)}
                        className="shrink-0 border border-line-strong px-2.5 py-1 font-mono text-[10px] text-jade hover:bg-jade/10"
                      >
                        Inspect Mission
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-xs text-ink-soft">
                  No CIO missions executed yet. Open the CIO Command Interface to run an intelligence mission.
                </p>
              )}
            </section>

            {/* Configurable Opportunity Weights */}
            <section className="border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-soft">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                  <span>INT-004 Opportunity Scoring Weights</span>
                </h2>
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    Math.abs(weightsSum - 1) <= 0.002 ? 'text-jade' : 'text-rust'
                  }`}
                >
                  Sum: {(weightsSum * 100).toFixed(0)}%
                </span>
              </div>
              {weightsDraft && (
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  {WEIGHT_LABELS.map(({ key, label }) => (
                    <label key={key} className="block text-[11px] text-ink-soft">
                      <span className="block mb-1">{label}</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        max="1"
                        value={weightsDraft[key]}
                        onChange={(e) =>
                          setWeightsDraft({
                            ...weightsDraft,
                            [key]: Number(e.target.value),
                          })
                        }
                        className="w-full border border-line bg-surface-elev px-2 py-1 font-mono text-xs text-ivory tabular-nums focus:border-jade focus:outline-none"
                      />
                    </label>
                  ))}
                </div>
              )}
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleSaveWeights()}
                  disabled={busy || Math.abs(weightsSum - 1) > 0.002}
                  className="border border-jade/50 bg-jade/15 px-3 py-1.5 font-mono text-[11px] text-ivory hover:bg-jade/25 disabled:opacity-40"
                >
                  Save Owner Rubric
                </button>
              </div>
            </section>
          </div>

          {/* 4-Category Knowledge Store */}
          <section className="border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-soft">
                <Database className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                <span>INT-007 Continuous Learning Knowledge Base (4 Categories)</span>
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {(['all', 'working', 'episodic', 'semantic', 'procedural'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setKnowledgeFilter(cat)}
                    className={`border px-2 py-1 font-mono text-[10px] uppercase ${
                      knowledgeFilter === cat
                        ? 'border-jade/50 bg-jade/15 text-ivory'
                        : 'border-line text-ink-soft hover:text-ivory'
                    }`}
                  >
                    {cat}
                    {cat !== 'all' && overview
                      ? ` (${overview.knowledge_counts[cat]})`
                      : ''}
                  </button>
                ))}
              </div>
            </div>
            {filteredKnowledge.length > 0 ? (
              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                {filteredKnowledge.slice(0, 12).map((entry) => (
                  <div key={entry.entry_id} className="border border-line bg-surface-elev p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-jade">
                        {entry.category} · {entry.freshness_status}
                      </span>
                      <span className="font-mono text-[10px] text-ink-soft tabular-nums">
                        Conf {entry.confidence.toFixed(2)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-medium text-ivory">{entry.title}</p>
                    <p className="mt-1 text-[11px] text-ink-soft leading-relaxed">{entry.content}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-ink-soft">
                No curated knowledge entries matching filter. Run a CIO mission to populate Working, Episodic, Semantic, and Procedural memory.
              </p>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: AGENT PROFILES */}
      {subTab === 'profiles' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <aside className="lg:col-span-4 space-y-2">
            {(overview?.agents ?? []).map((agent) => {
              const selected = agent.agent_id === selectedAgent?.agent_id;
              return (
                <button
                  key={agent.agent_id}
                  type="button"
                  onClick={() => setSelectedAgentId(agent.agent_id)}
                  className={`w-full text-left border p-3 transition-colors ${
                    selected
                      ? 'border-jade/60 bg-jade/10 text-ivory'
                      : 'border-line bg-surface text-ink-soft hover:border-line-strong hover:text-ivory'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-jade">{agent.agent_code}</span>
                    <span
                      className={`border px-1.5 py-0.5 font-mono text-[9px] uppercase ${STATE_CLASS[agent.lifecycle_state]}`}
                    >
                      {agent.lifecycle_state}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-ivory">{agent.name}</p>
                </button>
              );
            })}
          </aside>

          {selectedAgent && (
            <section className="lg:col-span-8 border border-line bg-surface p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-jade">
                    {selectedAgent.agent_code} · Reports to {selectedAgent.reports_to_agent_id}
                  </p>
                  <h2 className="mt-1 text-xl font-light text-ivory">{selectedAgent.name}</h2>
                  <p className="mt-1 text-xs text-ink-soft">{selectedAgent.mission}</p>
                </div>
                <span
                  className={`border px-2.5 py-1 font-mono text-[10px] uppercase ${STATE_CLASS[selectedAgent.lifecycle_state]}`}
                >
                  {selectedAgent.lifecycle_state}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 border-b border-line pb-4">
                <div>
                  <p className="font-mono text-[10px] uppercase text-ink-soft">Model Policy</p>
                  <p className="mt-1 font-mono text-xs text-ivory">{selectedAgent.model_policy}</p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-ink-soft">Memory Scope</p>
                  <p className="mt-1 font-mono text-xs text-ivory">{selectedAgent.memory_access}</p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-ink-soft">Total Runs</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-ivory">
                    {selectedAgent.metrics.total_runs} ({selectedAgent.metrics.completed_runs} ok)
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[10px] uppercase text-ink-soft">Latest Heartbeat</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-ivory">
                    {selectedAgent.last_heartbeat_at
                      ? formatTimestamp(selectedAgent.last_heartbeat_at)
                      : 'None recorded'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                    Capabilities
                  </h3>
                  <ul className="mt-2 space-y-1 text-xs text-ivory">
                    {selectedAgent.capabilities.map((cap) => (
                      <li key={cap} className="font-mono text-[11px]">
                        • {cap}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                    Permission Boundaries &amp; Limitations
                  </h3>
                  <ul className="mt-2 space-y-1 text-xs text-amber">
                    {selectedAgent.limitations.map((lim) => (
                      <li key={lim}>• {lim}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 border-t border-line pt-4">
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                    Registered Tools
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {selectedAgent.tool_ids.map((tool) => (
                      <span
                        key={tool}
                        className="border border-line bg-surface-elev px-2 py-0.5 font-mono text-[10px] text-ivory"
                      >
                        {tool}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                    Permission Ceiling
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {selectedAgent.permission_ceiling.map((perm) => (
                      <span
                        key={perm}
                        className="border border-jade/35 bg-jade/5 px-2 py-0.5 font-mono text-[10px] text-jade"
                      >
                        {perm}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="border-t border-line pt-4">
                <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                  Recent Tasks ({agentRecentTasks.length})
                </h3>
                {agentRecentTasks.length > 0 ? (
                  <div className="mt-2 space-y-1.5">
                    {agentRecentTasks.map((t) => (
                      <div
                        key={t.task_id}
                        className="flex items-center justify-between border border-line bg-surface-elev px-3 py-2 font-mono text-[10px]"
                      >
                        <span className="text-ivory">{t.task_id}</span>
                        <span className="text-ink-soft">
                          {t.status} · conf {t.confidence.toFixed(2)} · {t.duration_ms}ms
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-ink-soft">No task executions recorded yet for this agent.</p>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 3: CIO COMMAND INTERFACE */}
      {subTab === 'cio-command' && (
        <div className="space-y-6">
          <form onSubmit={(e) => void handleRunCioMission(e)} className="border border-line bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-medium text-ivory">
                  Submit Intelligence Mission to INT-001 Chief Intelligence Officer
                </h2>
                <p className="text-[11px] text-ink-soft">
                  Authority: department-plus · Coordination: parallel-only · Reports to CEO under L4 Human Owner
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setObjective(PRESET_OBJECTIVE);
                  setFreeFirst(true);
                  setBudgetUsd('0');
                }}
                className="border border-line-strong px-2.5 py-1 font-mono text-[10px] text-jade hover:bg-jade/10"
              >
                Load Global Digital Opportunity Preset
              </button>
            </div>

            <label className="block">
              <span className="block font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft mb-1.5">
                Mission Objective
              </span>
              <textarea
                rows={3}
                value={objective}
                onChange={(e) => setObjective(e.target.value)}
                required
                className="w-full border border-line bg-surface-elev p-3 text-xs text-ivory focus:border-jade focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="block">
                <span className="block font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft mb-1">
                  Public Research URLs (optional, comma/newline separated)
                </span>
                <input
                  type="text"
                  value={researchUrlsInput}
                  onChange={(e) => setResearchUrlsInput(e.target.value)}
                  placeholder="https://example.org/market-report"
                  className="w-full border border-line bg-surface-elev px-2.5 py-1.5 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="block font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft mb-1">
                  Public Competitor URLs (optional, comma/newline separated)
                </span>
                <input
                  type="text"
                  value={competitorUrlsInput}
                  onChange={(e) => setCompetitorUrlsInput(e.target.value)}
                  placeholder="https://competitor.example/pricing"
                  className="w-full border border-line bg-surface-elev px-2.5 py-1.5 font-mono text-xs text-ivory focus:border-jade focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-end gap-4">
              <label className="flex items-center gap-2 text-xs text-ivory">
                <input
                  type="checkbox"
                  checked={freeFirst}
                  onChange={(e) => setFreeFirst(e.target.checked)}
                />
                <span>Free-first ($0 launch)</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-ivory">
                <input
                  type="checkbox"
                  checked={requireModel}
                  onChange={(e) => setRequireModel(e.target.checked)}
                />
                <span>Require local model</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-ivory">
                <input
                  type="checkbox"
                  checked={requireLiveResearch}
                  onChange={(e) => setRequireLiveResearch(e.target.checked)}
                />
                <span>Require live research</span>
              </label>

              <label className="block text-[11px] text-ink-soft">
                <span className="block mb-1 font-mono text-[10px] uppercase">Budget Cap (USD)</span>
                <input
                  type="number"
                  min="0"
                  value={budgetUsd}
                  onChange={(e) => setBudgetUsd(e.target.value)}
                  className="w-24 border border-line bg-surface-elev px-2.5 py-1.5 font-mono text-xs text-ivory tabular-nums"
                />
              </label>

              <label className="block text-[11px] text-ink-soft">
                <span className="block mb-1 font-mono text-[10px] uppercase">Max Parallel</span>
                <input
                  type="number"
                  min="1"
                  max="6"
                  value={maxConcurrency}
                  onChange={(e) => setMaxConcurrency(e.target.value)}
                  className="w-20 border border-line bg-surface-elev px-2.5 py-1.5 font-mono text-xs text-ivory tabular-nums"
                />
              </label>

              <button
                type="submit"
                disabled={busy || objective.trim().length < 6}
                className="ml-auto inline-flex items-center gap-2 border border-jade/60 bg-jade/20 px-4 py-2 font-mono text-xs text-ivory hover:bg-jade/30 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                <span>{hasActiveRun ? 'Run Another Parallel Mission' : 'Execute CIO Mission'}</span>
              </button>
            </div>
          </form>

          {/* Persisted Task Queue & QA Artifacts Table (works live in-flight & after completion) */}
          {(missionTasks.length > 0 || missionArtifacts.length > 0) && (
            <section className="border border-line bg-surface p-5 space-y-4" aria-label="Mission execution timeline">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <h3 className="font-mono text-[11px] uppercase tracking-[0.14em] text-ivory">
                  Persisted Task Execution &amp; Deliverable Validation ({missionTasks.length} tasks · {missionArtifacts.length} artifacts)
                </h3>
                {activeMissionId && (
                  <span className="font-mono text-[10px] text-jade">{activeMissionId}</span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {missionTasks.map((t) => {
                  const art = missionArtifacts.find((a) => a.task_id === t.task_id);
                  return (
                    <div key={t.task_id} className="border border-line bg-surface-elev p-3 font-mono text-[11px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-jade">
                          {t.agent_code} · Wave {t.round}
                        </span>
                        <span
                          className={
                            t.lifecycle_state === 'COMPLETED'
                              ? 'text-jade'
                              : t.lifecycle_state === 'FAILED' || t.lifecycle_state === 'BLOCKED'
                                ? 'text-rust'
                                : 'text-amber'
                          }
                        >
                          {t.lifecycle_state}
                        </span>
                      </div>
                      <p className="text-ivory truncate">{t.task_id}</p>
                      <p className="text-[10px] text-ink-soft tabular-nums">
                        Mode: {t.execution_mode ?? 'pending'}
                        {t.model_id ? ` (${t.model_id})` : ''} · {t.duration_ms}ms · Conf {t.confidence.toFixed(2)}
                      </p>
                      {t.heartbeat_at && (
                        <p className="text-[10px] text-ink-soft tabular-nums">
                          Heartbeat: {formatTimestamp(t.heartbeat_at)}
                        </p>
                      )}
                      {art && (
                        <p className="text-[10px] text-ink-soft truncate">
                          QA: {art.validated ? 'PASSED' : 'FAILED'} · SHA256 {art.sha256.slice(0, 14)}…
                        </p>
                      )}
                      {(t.blocker_code || t.error_code) && (
                        <p className="text-[10px] text-rust">
                          Blocker: {t.blocker_code ?? t.error_code}
                          {t.error_message ? ` — ${t.error_message}` : ''}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {activeReport && (
            <section className="border border-line bg-surface p-5 space-y-5" aria-label="CIO Consolidated Report">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                <div className="max-w-3xl">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-jade">
                    Consolidated CEO Report · {activeReport.mission_id} · Status: {activeReport.status}
                  </p>
                  <h3 className="mt-1 text-base font-medium text-ivory">
                    {activeReport.executive_summary}
                  </h3>
                  <p className="mt-1 font-mono text-[10px] text-ink-soft">
                    Identity Verified: {activeReport.identity_verification.product_name} (Creator:{' '}
                    {activeReport.identity_verification.creator}) · Compliant:{' '}
                    {activeReport.identity_verification.compliant ? 'YES' : 'NO'}
                  </p>
                </div>
                <div className="text-right font-mono">
                  <span className="inline-block border border-jade/45 bg-jade/10 px-2.5 py-1 text-[10px] uppercase text-jade">
                    Confidence {activeReport.overall_confidence.toFixed(2)} (
                    {activeReport.confidence_label})
                  </span>
                  <p className="mt-1 text-[10px] text-ink-soft tabular-nums">
                    Total Duration: {activeReport.duration_ms}ms
                  </p>
                </div>
              </div>

              {/* Parallel Wave Proof */}
              <div>
                <h4 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft mb-2">
                  Parallel Dispatch Waves (parallel-only)
                </h4>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {activeReport.waves.map((wave) => (
                    <div
                      key={wave.round}
                      className="border border-line bg-surface-elev p-3 font-mono text-[11px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-jade">Wave {wave.round}</span>
                        <span className="text-ink-soft tabular-nums">
                          Wall {wave.wall_duration_ms}ms · Sum {wave.sum_task_duration_ms}ms ·{' '}
                          {wave.concurrent_execution_verified ? 'CONCURRENT' : 'SEQUENTIAL'}
                        </span>
                      </div>
                      <p className="mt-1 text-ivory">{wave.agent_ids.join(', ')}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Evidence Collected */}
              <div className="border border-line bg-surface-elev p-3.5">
                <h4 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                  Evidence Collected &amp; Sources ({evidenceCollected.length} cited items · Avg Credibility{' '}
                  {activeReport.evidence_summary.average_credibility.toFixed(2)})
                </h4>
                {evidenceCollected.length > 0 ? (
                  <ul className="mt-2 divide-y divide-line">
                    {evidenceCollected.map((ev) => (
                      <li key={ev.evidence_id} className="py-2 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-ivory">
                            [{ev.agent_code}] {ev.title}
                          </span>
                          <span className="font-mono text-[10px] text-ink-soft tabular-nums">
                            {ev.source_type} · {ev.freshness_status} · cred {ev.credibility_score.toFixed(2)}
                            {ev.data_date ? ` · data ${ev.data_date}` : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-ink-soft">{ev.excerpt}</p>
                        {ev.source_url && (
                          <a
                            href={ev.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[10px] text-jade hover:underline"
                          >
                            <span>{ev.source_url}</span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-ink-soft">
                    No verified primary or public web citations attached for this mission run; intelligence gaps remain explicitly flagged below.
                  </p>
                )}
              </div>

              {/* Conflicts & Escalations */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="border border-line bg-surface-elev p-3.5">
                  <h4 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                    Cross-Agent Conflicts ({activeReport.conflicts.length})
                  </h4>
                  {activeReport.conflicts.length > 0 ? (
                    <ul className="mt-2 space-y-2 text-xs">
                      {activeReport.conflicts.map((c) => (
                        <li key={c.conflict_id} className="border-l-2 border-amber pl-2.5">
                          <p className="font-medium text-amber">
                            [{c.severity.toUpperCase()}] {c.topic}
                          </p>
                          <p className="text-ivory">{c.description}</p>
                          <p className="text-[11px] text-ink-soft">Resolution: {c.resolution_note}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-ink-soft">No cross-agent conflicts detected.</p>
                  )}
                </div>

                <div className="border border-line bg-surface-elev p-3.5">
                  <h4 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                    <span>Escalations Requiring Owner / CEO Approval ({activeReport.escalations.length})</span>
                  </h4>
                  {activeReport.escalations.length > 0 ? (
                    <ul className="mt-2 space-y-2 text-xs">
                      {activeReport.escalations.map((esc) => (
                        <li key={esc.escalation_id} className="border-l-2 border-rust pl-2.5">
                          <p className="font-medium text-ivory">{esc.title}</p>
                          <p className="text-ink-soft">{esc.detail}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-ink-soft">No out-of-authority escalations triggered.</p>
                  )}
                </div>
              </div>

              {/* Specialist Results */}
              <div>
                <h4 className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft mb-2">
                  Specialist Contributions ({activeReport.specialist_results.length})
                </h4>
                <div className="space-y-3">
                  {activeReport.specialist_results.map((spec) => (
                    <div key={spec.task_id} className="border border-line bg-surface-elev p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {spec.status === 'completed' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 text-rust" aria-hidden="true" />
                          )}
                          <span className="font-mono text-[11px] text-jade">{spec.agent_code}</span>
                          <span className="text-xs font-medium text-ivory">{spec.agent_name}</span>
                        </div>
                        <span className="flex items-center gap-2 font-mono text-[10px] text-ink-soft tabular-nums">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          Round {spec.round} · {spec.duration_ms}ms · Conf {spec.confidence.toFixed(2)}
                        </span>
                      </div>
                      <p className="text-xs text-ivory">{spec.summary}</p>
                      {spec.unknowns_and_gaps.length > 0 && (
                        <p className="text-[11px] text-amber">
                          Gaps / Insufficient Info: {spec.unknowns_and_gaps.join(' | ')}
                        </p>
                      )}
                      {spec.recommendations.length > 0 && (
                        <ul className="list-disc pl-4 text-[11px] text-ink-soft space-y-0.5">
                          {spec.recommendations.map((rec) => (
                            <li key={rec}>{rec}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
