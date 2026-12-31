import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Play,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';

import { controlPlaneApi } from '../../api/client.ts';
import type {
  IntelligenceAgentIdItem,
  IntelligenceCioReportItem,
  IntelligenceDepartmentAgentCardItem,
  IntelligenceDepartmentOverviewItem,
  IntelligenceKnowledgeEntryItem,
  IntelligenceLifecycleStateItem,
  IntelligenceOpportunityWeightsItem,
} from '../../types/controlPlane.ts';
import { formatTimestamp } from '../formatters.ts';

type SubTab = 'overview' | 'profiles' | 'cio-command';

const PRESET_OBJECTIVE =
  'Find a commercially viable global digital business opportunity for TEJAURA. Prefer a free-first launch approach. Evaluate actual demand, competition, revenue potential, feasibility and risks. Return evidence-backed recommendations.';

const STATE_CLASS: Record<IntelligenceLifecycleStateItem, string> = {
  registered: 'border-line text-quiet',
  configured: 'border-line-strong text-muted',
  available: 'border-jade/40 text-jade',
  assigned: 'border-amber/40 text-amber',
  running: 'border-jade text-jade bg-jade/10',
  waiting: 'border-amber/40 text-amber',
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
  const [activeReport, setActiveReport] = useState<IntelligenceCioReportItem | null>(null);
  const [loading, setLoading] = useState(!initialOverview);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // CIO Command form
  const [objective, setObjective] = useState(PRESET_OBJECTIVE);
  const [freeFirst, setFreeFirst] = useState(true);
  const [budgetUsd, setBudgetUsd] = useState('0');
  const [maxConcurrency, setMaxConcurrency] = useState('6');

  // Weights editor
  const [weightsDraft, setWeightsDraft] = useState<IntelligenceOpportunityWeightsItem | null>(
    initialOverview?.opportunity_weights ?? null,
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [ovRes, knowRes] = await Promise.all([
        controlPlaneApi.getIntelligenceDepartmentOverview(),
        controlPlaneApi.listIntelligenceKnowledge(),
      ]);
      setOverview(ovRes.data);
      setWeightsDraft(ovRes.data.opportunity_weights);
      setKnowledge(knowRes.data.entries);
      if (ovRes.data.recent_missions.length > 0 && !activeReport) {
        const latestId = ovRes.data.recent_missions[0].mission_id;
        const rep = await controlPlaneApi.getIntelligenceMissionReport(latestId);
        setActiveReport(rep.data.report);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to load Intelligence & Strategy department.',
      );
    } finally {
      setLoading(false);
    }
  }, [activeReport]);

  useEffect(() => {
    if (!initialOverview) {
      void loadOverview();
    }
  }, [initialOverview, loadOverview]);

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
      const res = await controlPlaneApi.executeIntelligenceMission({
        objective: objective.trim(),
        free_first: freeFirst,
        budget_usd: Number(budgetUsd) || 0,
        max_concurrency: Number(maxConcurrency) || 6,
      });
      setActiveReport(res.data.report);
      setStatusNote(`CIO mission ${res.data.report.mission_id} completed (${res.data.report.status}).`);
      await loadOverview();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'CIO mission execution failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenMission = async (missionId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await controlPlaneApi.getIntelligenceMissionReport(missionId);
      setActiveReport(res.data.report);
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

  const weightsSum = weightsDraft
    ? Object.values(weightsDraft).reduce((sum, val) => sum + Number(val || 0), 0)
    : 1;

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="border-b border-line pb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-jade">
              Ecosystem / Departments / Department 01
            </p>
            <h1 className="text-2xl font-light tracking-tight text-ivory">
              Intelligence &amp; Strategy Department
            </h1>
            <p className="text-xs leading-relaxed text-muted">
              {overview?.department?.mission ??
                'Strategic intelligence, market research, opportunity discovery, competitive analysis, business intelligence and continuous learning under Human Owner governance.'}
            </p>
            {overview?.identity && (
              <p className="font-mono text-[11px] text-quiet">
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
              className="inline-flex h-8 items-center gap-1.5 border border-line bg-surface-elev px-3 font-mono text-[11px] text-ink-soft hover:border-line-strong hover:text-ivory disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* KPI Bar */}
        <div className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-6">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
              Department Health
            </p>
            <p
              className={`mt-1 font-mono text-lg uppercase tabular-nums ${
                !overview
                  ? loading
                    ? 'text-quiet'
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
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
              Workforce Roster
            </p>
            <p className="mt-1 font-mono text-lg tabular-nums text-ivory">
              {overview
                ? `${overview.health.available_agents} / ${overview.agents.length} Available`
                : loading
                  ? 'Loading…'
                  : '—'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
              Model Runtime
            </p>
            <p
              className={`mt-1 font-mono text-xs uppercase tracking-[0.06em] ${
                !overview
                  ? 'text-quiet'
                  : !overview.health.model_worker_attached
                    ? 'text-amber'
                    : overview.health.model_worker_scope === 'external'
                      ? 'text-amber'
                      : 'text-jade'
              }`}
              title={overview?.health.model_worker_id ?? 'No model worker attached (deterministic mode)'}
            >
              {!overview
                ? loading
                  ? 'Checking…'
                  : 'Unknown'
                : !overview.health.model_worker_attached
                  ? 'Offline (Rules Only)'
                  : overview.health.model_worker_scope === 'external'
                    ? 'External Adapter'
                    : 'Local Worker'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
              CIO Missions Run
            </p>
            <p className="mt-1 font-mono text-lg tabular-nums text-ivory">
              {overview ? overview.recent_missions.length : '—'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
              Curated Knowledge
            </p>
            <p className="mt-1 font-mono text-lg tabular-nums text-ivory">
              {overview
                ? overview.knowledge_counts.working +
                  overview.knowledge_counts.episodic +
                  overview.knowledge_counts.semantic +
                  overview.knowledge_counts.procedural
                : '—'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
              Budget Cap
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
                    : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ivory'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-jade' : 'text-quiet'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {errorMsg && (
        <div className="flex items-start gap-2 border border-rust/50 bg-rust/10 p-3 text-xs text-rust">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusNote && (
        <div className="flex items-center gap-2 border border-jade/40 bg-jade/10 p-3 text-xs text-jade">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusNote}</span>
        </div>
      )}

      {/* TAB 1: DEPARTMENT OVERVIEW */}
      {subTab === 'overview' && (
        <div className="space-y-6">
          <section aria-labelledby="agents-grid-heading">
            <div className="mb-3 flex items-center justify-between">
              <h2
                id="agents-grid-heading"
                className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted"
              >
                7 Specialised Intelligence Agents
              </h2>
              <button
                type="button"
                onClick={() => setSubTab('cio-command')}
                className="inline-flex items-center gap-1.5 border border-jade/50 bg-jade/15 px-3 py-1.5 font-mono text-[11px] text-ivory hover:bg-jade/25"
              >
                <Play className="h-3 w-3 text-jade" />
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
                      <div>
                        <span className="font-mono text-[10px] tracking-[0.12em] text-jade">
                          {agent.agent_code}
                        </span>
                        <h3 className="mt-0.5 text-sm font-medium text-ivory">{agent.name}</h3>
                      </div>
                      <span
                        className={`border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] ${STATE_CLASS[agent.lifecycle_state]}`}
                      >
                        {agent.lifecycle_state}
                      </span>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-muted">{agent.mission}</p>
                  </div>

                  <div className="mt-4 border-t border-line pt-3">
                    <div className="flex items-center justify-between font-mono text-[10px] text-quiet tabular-nums">
                      <span>Runs: {agent.metrics.total_runs}</span>
                      <span>Avg Conf: {agent.metrics.avg_confidence.toFixed(2)}</span>
                      <span>{agent.metrics.avg_duration_ms}ms</span>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAgentId(agent.agent_id);
                          setSubTab('profiles');
                        }}
                        className="border border-line-strong bg-surface-elev px-2.5 py-1 font-mono text-[10px] text-ink-soft hover:text-ivory"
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
                            : 'border-line text-muted hover:border-rust/40 hover:text-rust'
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

          {/* Two-column lower overview: Recent Missions + Opportunity Rubric & Knowledge */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Recent Missions */}
            <section className="border border-line bg-surface p-4">
              <h2 className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                Recent CIO Missions &amp; Activity
              </h2>
              {overview && overview.recent_missions.length > 0 ? (
                <ul className="mt-3 divide-y divide-line">
                  {overview.recent_missions.map((m) => (
                    <li key={m.mission_id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-ivory truncate">{m.objective}</p>
                        <p className="mt-1 font-mono text-[10px] text-quiet tabular-nums">
                          {m.mission_id} · {m.status} · Conf {m.overall_confidence.toFixed(2)} (
                          {m.confidence_label}) · {m.duration_ms}ms · {formatTimestamp(m.completed_at)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleOpenMission(m.mission_id)}
                        className="shrink-0 border border-line-strong px-2.5 py-1 font-mono text-[10px] text-jade hover:bg-jade/10"
                      >
                        Open Report
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-xs text-quiet">
                  No CIO missions executed yet. Open the CIO Command Interface to run an intelligence mission.
                </p>
              )}
            </section>

            {/* Configurable Opportunity Weights */}
            <section className="border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-jade" />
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
                    <label key={key} className="block text-[11px] text-muted">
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
              <h2 className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                <Database className="h-3.5 w-3.5 text-jade" />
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
                        : 'border-line text-muted hover:text-ivory'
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
                      <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-jade">
                        {entry.category} · {entry.freshness_status}
                      </span>
                      <span className="font-mono text-[9px] text-quiet tabular-nums">
                        Conf {entry.confidence.toFixed(2)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-medium text-ivory">{entry.title}</p>
                    <p className="mt-1 text-[11px] text-muted leading-relaxed">{entry.content}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-quiet">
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
                      : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ivory'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-jade">{agent.agent_code}</span>
                    <span
                      className={`border px-1.5 py-0.5 font-mono text-[8px] uppercase ${STATE_CLASS[agent.lifecycle_state]}`}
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
                  <p className="mt-1 text-xs text-muted">{selectedAgent.mission}</p>
                </div>
                <span
                  className={`border px-2.5 py-1 font-mono text-[10px] uppercase ${STATE_CLASS[selectedAgent.lifecycle_state]}`}
                >
                  {selectedAgent.lifecycle_state}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 border-b border-line pb-4">
                <div>
                  <p className="font-mono text-[9px] uppercase text-quiet">Model Policy</p>
                  <p className="mt-1 font-mono text-xs text-ivory">{selectedAgent.model_policy}</p>
                </div>
                <div>
                  <p className="font-mono text-[9px] uppercase text-quiet">Memory Scope</p>
                  <p className="mt-1 font-mono text-xs text-ivory">{selectedAgent.memory_access}</p>
                </div>
                <div>
                  <p className="font-mono text-[9px] uppercase text-quiet">Total Runs</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-ivory">
                    {selectedAgent.metrics.total_runs} ({selectedAgent.metrics.completed_runs} ok)
                  </p>
                </div>
                <div>
                  <p className="font-mono text-[9px] uppercase text-quiet">Avg Latency</p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-ivory">
                    {selectedAgent.metrics.avg_duration_ms}ms
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                    Capabilities
                  </h3>
                  <ul className="mt-2 space-y-1 text-xs text-ink-soft">
                    {selectedAgent.capabilities.map((cap) => (
                      <li key={cap} className="font-mono text-[11px]">
                        • {cap}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                    Permission Boundaries &amp; Limitations
                  </h3>
                  <ul className="mt-2 space-y-1 text-xs text-amber/90">
                    {selectedAgent.limitations.map((lim) => (
                      <li key={lim}>• {lim}</li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 border-t border-line pt-4">
                <div>
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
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
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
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
                <h3 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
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
                        <span className="text-muted">
                          {t.status} · conf {t.confidence.toFixed(2)} · {t.duration_ms}ms
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-quiet">No task executions recorded yet for this agent.</p>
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
                <p className="text-[11px] text-muted">
                  Authority: department-plus · Coordination: parallel-only · Reports to CEO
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
              <span className="block font-mono text-[10px] uppercase tracking-[0.12em] text-muted mb-1.5">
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

            <div className="flex flex-wrap items-end gap-4">
              <label className="flex items-center gap-2 text-xs text-ivory">
                <input
                  type="checkbox"
                  checked={freeFirst}
                  onChange={(e) => setFreeFirst(e.target.checked)}
                />
                <span>Prefer free-first ($0 launch)</span>
              </label>

              <label className="block text-[11px] text-muted">
                <span className="block mb-1 font-mono text-[10px] uppercase">Budget Cap (USD)</span>
                <input
                  type="number"
                  min="0"
                  value={budgetUsd}
                  onChange={(e) => setBudgetUsd(e.target.value)}
                  className="w-28 border border-line bg-surface-elev px-2.5 py-1.5 font-mono text-xs text-ivory tabular-nums"
                />
              </label>

              <label className="block text-[11px] text-muted">
                <span className="block mb-1 font-mono text-[10px] uppercase">Max Parallel Agents</span>
                <input
                  type="number"
                  min="1"
                  max="6"
                  value={maxConcurrency}
                  onChange={(e) => setMaxConcurrency(e.target.value)}
                  className="w-28 border border-line bg-surface-elev px-2.5 py-1.5 font-mono text-xs text-ivory tabular-nums"
                />
              </label>

              <button
                type="submit"
                disabled={busy || objective.trim().length < 6}
                className="ml-auto inline-flex items-center gap-2 border border-jade/60 bg-jade/20 px-4 py-2 font-mono text-xs text-ivory hover:bg-jade/30 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5 text-jade" />
                <span>{busy ? 'Executing Parallel Specialists...' : 'Execute CIO Mission'}</span>
              </button>
            </div>
          </form>

          {activeReport && (
            <section className="border border-line bg-surface p-5 space-y-5" aria-label="CIO Consolidated Report">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-jade">
                    Consolidated CEO Report · {activeReport.mission_id}
                  </p>
                  <h3 className="mt-1 text-base font-medium text-ivory">
                    {activeReport.executive_summary}
                  </h3>
                  <p className="mt-1 font-mono text-[10px] text-quiet">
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
                  <p className="mt-1 text-[10px] text-quiet tabular-nums">
                    Total Duration: {activeReport.duration_ms}ms
                  </p>
                </div>
              </div>

              {/* Parallel Wave Proof */}
              <div>
                <h4 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted mb-2">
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
                        <span className="text-quiet tabular-nums">
                          Wall {wave.wall_duration_ms}ms · Sum {wave.sum_task_duration_ms}ms ·{' '}
                          {wave.concurrent_execution_verified ? 'CONCURRENT' : 'SEQUENTIAL'}
                        </span>
                      </div>
                      <p className="mt-1 text-ink-soft">{wave.agent_ids.join(', ')}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Evidence & Conflicts & Escalations */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="border border-line bg-surface-elev p-3.5">
                  <h4 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                    Cross-Agent Conflicts ({activeReport.conflicts.length})
                  </h4>
                  {activeReport.conflicts.length > 0 ? (
                    <ul className="mt-2 space-y-2 text-xs">
                      {activeReport.conflicts.map((c) => (
                        <li key={c.conflict_id} className="border-l-2 border-amber pl-2.5">
                          <p className="font-medium text-amber">
                            [{c.severity.toUpperCase()}] {c.topic}
                          </p>
                          <p className="text-muted">{c.description}</p>
                          <p className="text-[11px] text-quiet">Resolution: {c.resolution_note}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-quiet">No cross-agent conflicts detected.</p>
                  )}
                </div>

                <div className="border border-line bg-surface-elev p-3.5">
                  <h4 className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                    <ShieldAlert className="h-3.5 w-3.5 text-amber" />
                    <span>Escalations Requiring Owner / CEO Approval ({activeReport.escalations.length})</span>
                  </h4>
                  {activeReport.escalations.length > 0 ? (
                    <ul className="mt-2 space-y-2 text-xs">
                      {activeReport.escalations.map((esc) => (
                        <li key={esc.escalation_id} className="border-l-2 border-rust pl-2.5">
                          <p className="font-medium text-ivory">{esc.title}</p>
                          <p className="text-muted">{esc.detail}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs text-quiet">No out-of-authority escalations triggered.</p>
                  )}
                </div>
              </div>

              {/* Specialist Results */}
              <div>
                <h4 className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted mb-2">
                  Specialist Contributions ({activeReport.specialist_results.length})
                </h4>
                <div className="space-y-3">
                  {activeReport.specialist_results.map((spec) => (
                    <div key={spec.task_id} className="border border-line bg-surface-elev p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {spec.status === 'completed' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-jade" />
                          ) : (
                            <XCircle className="h-3.5 w-3.5 text-rust" />
                          )}
                          <span className="font-mono text-[11px] text-jade">{spec.agent_code}</span>
                          <span className="text-xs font-medium text-ivory">{spec.agent_name}</span>
                        </div>
                        <span className="flex items-center gap-2 font-mono text-[10px] text-quiet tabular-nums">
                          <Clock className="h-3 w-3" />
                          Round {spec.round} · {spec.duration_ms}ms · Conf {spec.confidence.toFixed(2)}
                        </span>
                      </div>
                      <p className="text-xs text-ink-soft">{spec.summary}</p>
                      {spec.unknowns_and_gaps.length > 0 && (
                        <p className="text-[11px] text-amber">
                          Gaps / Insufficient Info: {spec.unknowns_and_gaps.join(' | ')}
                        </p>
                      )}
                      {spec.recommendations.length > 0 && (
                        <ul className="list-disc pl-4 text-[11px] text-muted space-y-0.5">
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
