import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Activity,
  Dna,
  FlaskConical,
  Lightbulb,
  ListChecks,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Target,
  TriangleAlert,
} from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import {
  EvolutionAgentVersionPanel,
  EvolutionCapabilityPanel,
  EvolutionModelPerformancePanel,
} from './EvolutionCapabilityPanels.tsx';
import type {
  ApprovalItem,
  EvolutionApplicationDetailItem,
  EvolutionApplicationItem,
  EvolutionBenchmarkCaseItem,
  EvolutionExperimentCaseResultItem,
  EvolutionExperimentGuardrailItem,
  EvolutionExperimentItem,
  EvolutionExperimentMetricsItem,
  EvolutionFindingItem,
  EvolutionOverviewItem,
  EvolutionProposalItem,
  EvolutionSignalItem,
  EvolutionSignalSeverity,
  EvolutionSignalStatus,
} from '../types/controlPlane.ts';

type EvolutionTab =
  | 'signals'
  | 'findings'
  | 'proposals'
  | 'experiments'
  | 'applications'
  | 'capabilities'
  | 'models'
  | 'agents';
type SignalFilter = 'all' | EvolutionSignalStatus;

const TABS: Array<{ id: EvolutionTab; label: string }> = [
  { id: 'signals', label: 'Signals' },
  { id: 'findings', label: 'Findings' },
  { id: 'proposals', label: 'Proposals' },
  { id: 'experiments', label: 'Experiments' },
  { id: 'applications', label: 'Applications' },
  { id: 'capabilities', label: 'Capabilities' },
  { id: 'models', label: 'Models' },
  { id: 'agents', label: 'Agents' },
];

const FILTERS: Array<{ id: SignalFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'acknowledged', label: 'Acknowledged' },
  { id: 'resolved', label: 'Resolved' },
];

const DEFAULT_CASE_FILES = JSON.stringify(
  [
    {
      path: 'case.test.mjs',
      content:
        "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { value } from './solution.mjs';\ntest('candidate value', () => assert.equal(value, 1));\n",
    },
  ],
  null,
  2,
);

function formatTimestamp(value: string | null): string {
  if (!value) return 'Not yet measured';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function severityClasses(severity: EvolutionSignalSeverity): string {
  if (severity === 'critical') return 'border-rust/50 bg-[#1d1110] text-rust';
  if (severity === 'high') return 'border-amber/50 bg-[#1c1810] text-amber';
  if (severity === 'medium') return 'border-jade/40 bg-[#0f1816] text-jade';
  return 'border-line bg-surface text-muted';
}

function statusClasses(status: string): string {
  if (
    status === 'passed' ||
    status === 'evaluated' ||
    status === 'verified' ||
    status === 'applied' ||
    status === 'approved'
  ) {
    return 'border-jade/40 bg-[#0f1816] text-jade';
  }
  if (
    status === 'failed' ||
    status === 'rejected' ||
    status === 'regressed' ||
    status === 'monitor_failed'
  ) {
    return 'border-rust/40 bg-[#1d1110] text-rust';
  }
  if (
    status === 'experimenting' ||
    status === 'proposed' ||
    status === 'planned' ||
    status === 'awaiting_approval' ||
    status === 'monitoring' ||
    status === 'pending' ||
    status === 'inconclusive'
  ) {
    return 'border-amber/40 bg-[#1c1810] text-amber';
  }
  return 'border-line bg-surface text-muted';
}

function sourceLabel(source: EvolutionSignalItem['source_type']): string {
  if (source === 'agent_run') return 'Agent runs';
  if (source === 'mission_step') return 'Mission steps';
  if (source === 'tool_invocation') return 'Tool calls';
  return 'Model errors';
}

function metricLabel(metric: string): string {
  if (metric === 'agent_failure_rate') return 'Agent failure rate';
  if (metric === 'tool_denial_rate') return 'Tool denial rate';
  if (metric === 'mission_step_failure_count') return 'Mission step failures';
  if (metric === 'model_error_count') return 'Model errors';
  return metric.replaceAll('_', ' ');
}

function metricValue(signal: EvolutionSignalItem): string {
  if (signal.observed_value === null) return 'Not measured';
  if (signal.metric_key.endsWith('_rate')) {
    return `${Math.round(signal.observed_value * 100)}%`;
  }
  return String(signal.observed_value);
}

function percent(value: number | undefined): string {
  return value === undefined ? '—' : `${Math.round(value * 100)}%`;
}

function parseFiles(value: string): Array<{ path: string; content: string }> {
  const parsed = JSON.parse(value) as unknown;
  if (!Array.isArray(parsed)) throw new Error('Files JSON must be an array.');
  return parsed.map((file, index) => {
    if (!file || typeof file !== 'object') {
      throw new Error(`File ${index + 1} must be an object with path and content.`);
    }
    const record = file as Record<string, unknown>;
    if (typeof record.path !== 'string' || typeof record.content !== 'string') {
      throw new Error(`File ${index + 1} must have string path and content.`);
    }
    return { path: record.path, content: record.content };
  });
}

function JsonBlock({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">{label}</p>
      <pre
        aria-label={label}
        className="mt-2 max-h-[260px] overflow-auto border border-line bg-ink p-3 text-[10px] leading-relaxed text-muted"
      >
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[10px] leading-relaxed text-muted">{hint}</span>}
    </label>
  );
}

const inputClass =
  'mt-1 w-full border border-line bg-ink px-2.5 py-2 text-xs text-ivory outline-none focus:border-jade/60';

export function EvolutionView() {
  const [tab, setTab] = useState<EvolutionTab>('signals');
  const [overview, setOverview] = useState<EvolutionOverviewItem | null>(null);
  const [signals, setSignals] = useState<EvolutionSignalItem[]>([]);
  const [findings, setFindings] = useState<EvolutionFindingItem[]>([]);
  const [proposals, setProposals] = useState<EvolutionProposalItem[]>([]);
  const [experiments, setExperiments] = useState<EvolutionExperimentItem[]>([]);
  const [applications, setApplications] = useState<EvolutionApplicationItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [benchmarkCases, setBenchmarkCases] = useState<EvolutionBenchmarkCaseItem[]>([]);
  const [experimentResults, setExperimentResults] = useState<EvolutionExperimentCaseResultItem[]>(
    [],
  );
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [selectedExperimentId, setSelectedExperimentId] = useState<string | null>(null);
  const [selectedApplicationId, setSelectedApplicationId] = useState<string | null>(null);
  const [filter, setFilter] = useState<SignalFilter>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showCaseForm, setShowCaseForm] = useState(false);
  const [showExperimentForm, setShowExperimentForm] = useState(false);
  const [showApplyForm, setShowApplyForm] = useState(false);
  const [showRollbackForm, setShowRollbackForm] = useState(false);
  const [rollbackReason, setRollbackReason] = useState('');
  const [selectedApplicationDetail, setSelectedApplicationDetail] =
    useState<EvolutionApplicationDetailItem | null>(null);
  const [experimentForm, setExperimentForm] = useState({
    benchmark_case_ids: '',
    task_type: 'sandbox_js',
    test_command: 'node --test',
    baseline_files: '[]',
    candidate_files: '[]',
    min_sample_size: '30',
    min_confidence: '0.95',
    timeout_ms: '30000',
  });
  const [applyForm, setApplyForm] = useState({
    rollback_artifact: '{}',
    artifact: '{}',
    artifact_type: 'evolution_change_v1',
    monitor_window_hours: '24',
    auto_rollback_on_regression: false,
  });
  const [caseForm, setCaseForm] = useState({
    name: '',
    task_type: 'sandbox_js',
    test_command: 'node --test',
    files: DEFAULT_CASE_FILES,
    guardrails: '{}',
    acceptance_criteria: 'node --test exits 0',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        overviewRes,
        signalsRes,
        findingsRes,
        proposalsRes,
        experimentsRes,
        casesRes,
        applicationsRes,
        approvalsRes,
      ] = await Promise.all([
        controlPlaneApi.getEvolutionOverview(),
        controlPlaneApi.listEvolutionSignals({ limit: 200 }),
        controlPlaneApi.listEvolutionFindings({ limit: 200 }),
        controlPlaneApi.listEvolutionProposals({ limit: 200 }),
        controlPlaneApi.listEvolutionExperiments(200),
        controlPlaneApi.listEvolutionBenchmarkCases({ limit: 200 }),
        controlPlaneApi.listEvolutionApplications(200),
        controlPlaneApi.listApprovals(),
      ]);
      setOverview(overviewRes.data);
      setSignals(signalsRes.data.signals);
      setFindings(findingsRes.data.findings);
      setProposals(proposalsRes.data.proposals);
      setExperiments(experimentsRes.data.experiments);
      setBenchmarkCases(casesRes.data.cases);
      setApplications(applicationsRes.data.applications);
      setApprovals(approvalsRes.approvals);
      setSelectedSignalId((current) =>
        current && signalsRes.data.signals.some((signal) => signal.signal_id === current)
          ? current
          : signalsRes.data.signals[0]?.signal_id ?? null,
      );
      setSelectedFindingId((current) =>
        current && findingsRes.data.findings.some((finding) => finding.finding_id === current)
          ? current
          : findingsRes.data.findings[0]?.finding_id ?? null,
      );
      setSelectedProposalId((current) =>
        current && proposalsRes.data.proposals.some((proposal) => proposal.proposal_id === current)
          ? current
          : proposalsRes.data.proposals[0]?.proposal_id ?? null,
      );
      setSelectedExperimentId((current) =>
        current && experimentsRes.data.experiments.some((experiment) => experiment.experiment_id === current)
          ? current
          : experimentsRes.data.experiments[0]?.experiment_id ?? null,
      );
      setSelectedApplicationId((current) =>
        current &&
        applicationsRes.data.applications.some((application) => application.application_id === current)
          ? current
          : applicationsRes.data.applications[0]?.application_id ?? null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the evolution workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadExperimentResults = useCallback(async (experimentId: string) => {
    try {
      const response = await controlPlaneApi.getEvolutionExperiment(experimentId);
      setExperimentResults(response.data.results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load experiment results.');
    }
  }, []);

  useEffect(() => {
    if (selectedExperimentId) void loadExperimentResults(selectedExperimentId);
  }, [selectedExperimentId, loadExperimentResults]);

  const loadApplicationDetail = useCallback(async (applicationId: string) => {
    try {
      const response = await controlPlaneApi.getEvolutionApplication(applicationId);
      setSelectedApplicationDetail(response.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load application detail.');
    }
  }, []);

  useEffect(() => {
    if (selectedApplicationId) {
      void loadApplicationDetail(selectedApplicationId);
    } else {
      setSelectedApplicationDetail(null);
    }
  }, [selectedApplicationId, applications, loadApplicationDetail]);

  useEffect(() => {
    setShowRollbackForm(false);
    setRollbackReason('');
  }, [selectedApplicationId]);

  async function runAction(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The evolution action failed.');
    } finally {
      setBusy(null);
    }
  }

  async function runSense() {
    await runAction('sense', async () => {
      const result = await controlPlaneApi.runEvolutionSense({ window_hours: 168 });
      setNotice(
        `Sensing complete: ${result.data.created} new signal${
          result.data.created === 1 ? '' : 's'
        }, ${result.data.updated} updated.`,
      );
      await load();
      if (result.data.signals[0]) setSelectedSignalId(result.data.signals[0].signal_id);
    });
  }

  async function runAnalyze() {
    await runAction('analyze', async () => {
      const result = await controlPlaneApi.analyzeEvolution();
      setNotice(
        `Analysis complete: ${result.data.findings_created} new finding${
          result.data.findings_created === 1 ? '' : 's'
        }, ${result.data.findings_updated} existing.`,
      );
      await load();
      setTab('findings');
      if (result.data.findings[0]) setSelectedFindingId(result.data.findings[0].finding_id);
    });
  }

  async function createProposal(findingId: string) {
    await runAction('proposal', async () => {
      const result = await controlPlaneApi.createEvolutionProposal({ finding_id: findingId });
      applyPlan(result.data.proposal);
      prepareApplyForm(result.data.proposal);
      setNotice('Proposal created. Attach benchmark cases and a candidate overlay to run it.');
      await load();
      setSelectedProposalId(result.data.proposal.proposal_id);
      setTab('proposals');
    });
  }

  function applyPlan(proposal: EvolutionProposalItem) {
    const plan = proposal.experiment_plan;
    const baseline =
      plan.baseline && typeof plan.baseline === 'object'
        ? (plan.baseline as Record<string, unknown>)
        : {};
    const candidate =
      plan.candidate && typeof plan.candidate === 'object'
        ? (plan.candidate as Record<string, unknown>)
        : {};
    setExperimentForm({
      benchmark_case_ids: Array.isArray(plan.benchmark_case_ids)
        ? plan.benchmark_case_ids.join(', ')
        : '',
      task_type: typeof plan.task_type === 'string' ? plan.task_type : 'sandbox_js',
      test_command:
        typeof baseline.test_command === 'string' ? baseline.test_command : 'node --test',
      baseline_files: JSON.stringify(baseline.files ?? [], null, 2),
      candidate_files: JSON.stringify(candidate.files ?? [], null, 2),
      min_sample_size: String(plan.min_sample_size ?? 30),
      min_confidence: String(plan.min_confidence ?? 0.95),
      timeout_ms: '30000',
    });
  }

  async function runExperiment(proposal: EvolutionProposalItem) {
    await runAction('experiment', async () => {
      const body = {
        benchmark_case_ids: experimentForm.benchmark_case_ids
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
        task_type: experimentForm.task_type.trim() || undefined,
        baseline: {
          files: parseFiles(experimentForm.baseline_files),
          test_command: experimentForm.test_command as
            | 'node --test'
            | 'python -m unittest'
            | 'pytest',
        },
        candidate: {
          files: parseFiles(experimentForm.candidate_files),
          test_command: experimentForm.test_command as
            | 'node --test'
            | 'python -m unittest'
            | 'pytest',
        },
        min_sample_size: Number(experimentForm.min_sample_size),
        min_confidence: Number(experimentForm.min_confidence),
        timeout_ms: Number(experimentForm.timeout_ms),
      };
      const result = await controlPlaneApi.runEvolutionExperiment(proposal.proposal_id, body);
      setNotice(
        `Experiment ${result.data.experiment.result}: ${result.data.experiment.detail}`,
      );
      setShowExperimentForm(false);
      await load();
      setSelectedExperimentId(result.data.experiment.experiment_id);
      setTab('experiments');
    });
  }

  function prepareApplyForm(proposal: EvolutionProposalItem) {
    setApplyForm({
      rollback_artifact: JSON.stringify(
        {
          strategy: 'restore_previous_proposal_state',
          proposal_id: proposal.proposal_id,
          previous_status: proposal.status,
        },
        null,
        2,
      ),
      artifact: JSON.stringify({ change: proposal.proposed_change }, null, 2),
      artifact_type: 'evolution_change_v1',
      monitor_window_hours: '24',
      auto_rollback_on_regression: false,
    });
    setShowApplyForm(false);
  }

  async function requestApproval(proposal: EvolutionProposalItem) {
    await runAction('request-approval', async () => {
      const result = await controlPlaneApi.requestEvolutionApproval(proposal.proposal_id, {
        reason: `Owner decision requested for "${proposal.title}".`,
      });
      setNotice(
        `Approval ${result.data.approval.id} is ${result.data.approval.status}. The owner must decide in the Approval inbox; evolution never self-approves.`,
      );
      await load();
      setSelectedProposalId(proposal.proposal_id);
      setTab('proposals');
    });
  }

  async function applyProposal(proposal: EvolutionProposalItem) {
    await runAction('apply', async () => {
      const rollback = JSON.parse(applyForm.rollback_artifact) as unknown;
      if (!rollback || typeof rollback !== 'object' || Array.isArray(rollback)) {
        throw new Error('Rollback artifact must be a JSON object.');
      }
      const artifact = JSON.parse(applyForm.artifact) as unknown;
      if (!artifact || typeof artifact !== 'object' || Array.isArray(artifact)) {
        throw new Error('Change artifact must be a JSON object.');
      }
      const result = await controlPlaneApi.applyEvolutionProposal(proposal.proposal_id, {
        rollback_artifact: rollback as Record<string, unknown>,
        artifact: artifact as Record<string, unknown>,
        artifact_type: applyForm.artifact_type.trim() || undefined,
        monitor_window_hours: Number(applyForm.monitor_window_hours),
        auto_rollback_on_regression: applyForm.auto_rollback_on_regression,
      });
      setNotice(
        `Change applied: ${result.data.application.application_id}. Artifact hash ${result.data.application.artifact_hash}. Monitoring window ${result.data.application.monitor_window_hours}h.`,
      );
      setShowApplyForm(false);
      await load();
      setSelectedApplicationId(result.data.application.application_id);
      setTab('applications');
    });
  }

  async function monitorApplication(application: EvolutionApplicationItem) {
    await runAction('monitor', async () => {
      const result = await controlPlaneApi.monitorEvolutionApplication(application.application_id);
      setNotice(
        result.data.rolled_back
          ? `Regression detected. The pre-approved guardrail policy rolled back ${application.application_id}.`
          : `Monitor check ${result.data.check.status}: ${result.data.check.detail}`,
      );
      await load();
      setSelectedApplicationId(application.application_id);
      setTab('applications');
    });
  }

  async function rollbackApplication(application: EvolutionApplicationItem) {
    await runAction('rollback', async () => {
      const result = await controlPlaneApi.rollbackEvolutionApplication(
        application.application_id,
        { reason: rollbackReason.trim() || undefined },
      );
      setNotice(`Rolled back ${result.data.application.application_id}: ${result.data.reason}`);
      setShowRollbackForm(false);
      await load();
      setSelectedApplicationId(application.application_id);
      setTab('applications');
    });
  }

  async function createBenchmarkCase() {
    await runAction('case', async () => {
      const guardrails = JSON.parse(caseForm.guardrails) as Record<string, unknown>;
      await controlPlaneApi.createEvolutionBenchmarkCase({
        name: caseForm.name,
        task_type: caseForm.task_type,
        input: {
          files: parseFiles(caseForm.files),
          test_command: caseForm.test_command as 'node --test' | 'python -m unittest' | 'pytest',
        },
        guardrails,
        acceptance_criteria: caseForm.acceptance_criteria
          .split('\n')
          .map((value) => value.trim())
          .filter(Boolean),
        source: 'owner',
      });
      setNotice('Benchmark case created.');
      setShowCaseForm(false);
      await load();
    });
  }

  const visibleSignals = useMemo(
    () => (filter === 'all' ? signals : signals.filter((signal) => signal.status === filter)),
    [filter, signals],
  );
  const selectedSignal =
    visibleSignals.find((signal) => signal.signal_id === selectedSignalId) ??
    signals.find((signal) => signal.signal_id === selectedSignalId) ??
    visibleSignals[0] ??
    null;
  const selectedFinding =
    findings.find((finding) => finding.finding_id === selectedFindingId) ?? findings[0] ?? null;
  const selectedProposal =
    proposals.find((proposal) => proposal.proposal_id === selectedProposalId) ??
    proposals[0] ??
    null;
  const selectedExperiment =
    experiments.find((experiment) => experiment.experiment_id === selectedExperimentId) ??
    experiments[0] ??
    null;
  const counts = overview?.counts;
  const proposedCount = proposals.filter((proposal) => proposal.status === 'proposed').length;
  useEffect(() => {
    if (selectedProposal) prepareApplyForm(selectedProposal);
  }, [selectedProposalId]);

  const selectedApplication =
    selectedApplicationDetail?.application.application_id === selectedApplicationId
      ? selectedApplicationDetail.application
      : (applications.find(
          (application) => application.application_id === selectedApplicationId,
        ) ??
        applications[0] ??
        null);
  const proposalApproval = selectedProposal?.approval_id
    ? approvals.find((approval) => approval.id === selectedProposal.approval_id) ?? null
    : null;
  const proposalApplication = selectedProposal
    ? applications.find((application) => application.proposal_id === selectedProposal.proposal_id) ??
      null
    : null;
  const canApply =
    selectedProposal !== null &&
    (selectedProposal.status === 'approved' ||
      (selectedProposal.status === 'awaiting_approval' &&
        proposalApproval?.status === 'approved'));
  const tabCounts: Partial<Record<EvolutionTab, number>> = {
    signals: signals.length,
    findings: findings.length,
    proposals: proposals.length,
    experiments: experiments.length,
    applications: applications.length,
  };

  const actionButton =
    tab === 'signals'
      ? { label: 'Run sensing pass', busy: 'sense', run: runSense }
      : tab === 'findings'
        ? { label: 'Analyze open signals', busy: 'analyze', run: runAnalyze }
        : tab === 'experiments'
          ? {
              label: showCaseForm ? 'Close case form' : 'New benchmark case',
              busy: 'case',
              run: async () => setShowCaseForm((value) => !value),
            }
          : null;

  return (
    <section className="space-y-5" aria-labelledby="evolution-heading">
      <div className="flex flex-col gap-4 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-jade">
            <Dna className="h-4 w-4" aria-hidden="true" />
            <p className="font-mono text-[9px] uppercase tracking-[0.2em]">Self-evolution</p>
          </div>
          <h1 id="evolution-heading" className="mt-2 font-serif text-3xl text-ivory sm:text-4xl">
            Evolution
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Sense real execution records, analyze cited findings, draft proposals, benchmark
            candidates in the isolated sandbox, and record owner-approved changes with rollback
            artifacts. Evolution never self-approves.
          </p>
        </div>
        {actionButton && (
          <button
            type="button"
            onClick={() => void actionButton.run()}
            disabled={busy !== null || loading}
            aria-busy={busy === actionButton.busy}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 border border-jade/50 bg-jade/10 px-4 text-xs font-medium text-jade transition-colors hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${busy === actionButton.busy ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {busy === actionButton.busy ? 'Working…' : actionButton.label}
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="border border-rust/40 bg-[#1d1110] p-3 text-xs leading-relaxed text-rust">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="border border-jade/35 bg-[#0f1816] p-3 text-xs leading-relaxed text-jade">
          {notice}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="border border-line bg-graphite p-4">
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Open signals</p>
          <p className="mt-2 font-serif text-3xl text-ivory">{counts?.open ?? 0}</p>
          <p className="mt-1 text-[11px] text-muted">
            {counts?.critical ?? 0} critical · {counts?.high ?? 0} high
          </p>
        </div>
        <div className="border border-line bg-graphite p-4">
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Findings</p>
          <p className="mt-2 font-serif text-3xl text-ivory">{findings.length}</p>
          <p className="mt-1 text-[11px] text-muted">Deterministic, evidence-cited</p>
        </div>
        <div className="border border-line bg-graphite p-4">
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
            Proposals ready
          </p>
          <p className="mt-2 font-serif text-3xl text-ivory">{proposedCount}</p>
          <p className="mt-1 text-[11px] text-muted">Awaiting sandbox experiment</p>
        </div>
        <div className="border border-line bg-graphite p-4">
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Experiments</p>
          <p className="mt-2 font-serif text-3xl text-ivory">{experiments.length}</p>
          <p className="mt-1 flex items-center gap-1 text-[11px] text-muted">
            <ShieldCheck className="h-3 w-3 text-jade" aria-hidden="true" />
            Sandbox only
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-line pb-3" role="tablist" aria-label="Evolution sections">
        {TABS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={tab === option.id}
            onClick={() => setTab(option.id)}
            className={`min-h-[34px] border px-3 font-mono text-[9px] uppercase tracking-[0.12em] transition-colors ${
              tab === option.id
                ? 'border-jade/50 bg-jade/10 text-jade'
                : 'border-line text-quiet hover:text-ivory'
            }`}
          >
            {option.label}
            {tabCounts[option.id] !== undefined ? ` · ${tabCounts[option.id]}` : ''}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="p-4 text-xs text-muted">Loading the evolution workspace…</p>
      ) : tab === 'signals' ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)]">
          <div className="border border-line bg-graphite" aria-label="Evolution signal ledger">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Ledger</p>
                <h2 className="mt-1 text-sm font-medium text-ivory">Signals</h2>
              </div>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Filter signals">
                {FILTERS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setFilter(option.id)}
                    aria-pressed={filter === option.id}
                    className={`min-h-[32px] border px-2.5 font-mono text-[9px] uppercase tracking-[0.1em] transition-colors ${
                      filter === option.id
                        ? 'border-jade/50 bg-jade/10 text-jade'
                        : 'border-line text-quiet hover:text-ivory'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            {visibleSignals.length === 0 ? (
              <div className="p-5">
                <p className="text-sm font-medium text-ivory">
                  {signals.length > 0 ? 'No signals match this filter.' : 'No measured weaknesses yet.'}
                </p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  {signals.length > 0
                    ? 'Choose another filter or run sensing again.'
                    : 'Run a sensing pass after real agent or mission activity. TEJAURA does not invent scores or placeholder findings.'}
                </p>
              </div>
            ) : (
              <div className="max-h-[620px] overflow-y-auto">
                {visibleSignals.map((signal) => {
                  const active = selectedSignal?.signal_id === signal.signal_id;
                  return (
                    <button
                      key={signal.signal_id}
                      type="button"
                      onClick={() => setSelectedSignalId(signal.signal_id)}
                      aria-pressed={active}
                      className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                        active ? 'bg-surface-2' : 'hover:bg-surface'
                      }`}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-jade" aria-hidden="true" />}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-ivory">{signal.title}</p>
                          <p className="mt-1 text-[11px] text-muted">{signal.detail}</p>
                        </div>
                        <span
                          className={`shrink-0 border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${severityClasses(
                            signal.severity,
                          )}`}
                        >
                          {signal.severity}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                        <span>{metricLabel(signal.metric_key)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{signal.sample_size} samples</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="self-start border border-line bg-graphite xl:sticky xl:top-24" aria-label="Evolution signal detail">
            {selectedSignal ? (
              <div className="space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div className="min-w-0">
                    <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                      {sourceLabel(selectedSignal.source_type)} · {selectedSignal.status}
                    </p>
                    <h2 className="mt-2 font-serif text-2xl text-ivory">{selectedSignal.title}</h2>
                    <p className="mt-2 text-xs leading-relaxed text-muted">{selectedSignal.detail}</p>
                  </div>
                  <span
                    className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${severityClasses(
                      selectedSignal.severity,
                    )}`}
                  >
                    {selectedSignal.severity}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Metric</p>
                    <p className="mt-1 text-xs font-medium text-ivory">{metricLabel(selectedSignal.metric_key)}</p>
                  </div>
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Observed</p>
                    <p className="mt-1 text-xs font-medium text-ivory">{metricValue(selectedSignal)}</p>
                  </div>
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Sample size</p>
                    <p className="mt-1 text-xs font-medium text-ivory">{selectedSignal.sample_size}</p>
                  </div>
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Detected</p>
                    <p className="mt-1 text-xs font-medium text-ivory">{formatTimestamp(selectedSignal.detected_at)}</p>
                  </div>
                </div>
                <JsonBlock label="Evidence" value={selectedSignal.evidence} />
                <p className="flex items-start gap-2 border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
                  <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
                  A signal is measured evidence, not a diagnosis or an approved change.
                </p>
              </div>
            ) : (
              <div className="p-6">
                <p className="font-serif text-xl text-ivory">Select a signal</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  Each signal carries its source record IDs, sample size, and measured value.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'findings' ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)]">
          <div className="border border-line bg-graphite" aria-label="Evolution findings ledger">
            <div className="border-b border-line px-4 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Analysis</p>
              <h2 className="mt-1 text-sm font-medium text-ivory">Findings</h2>
            </div>
            {findings.length === 0 ? (
              <div className="p-5">
                <p className="text-sm font-medium text-ivory">No findings yet.</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  Analyze open signals to create deterministic findings with cited signal IDs.
                </p>
              </div>
            ) : (
              <div className="max-h-[620px] overflow-y-auto">
                {findings.map((finding) => {
                  const active = selectedFinding?.finding_id === finding.finding_id;
                  return (
                    <button
                      key={finding.finding_id}
                      type="button"
                      onClick={() => setSelectedFindingId(finding.finding_id)}
                      aria-pressed={active}
                      className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                        active ? 'bg-surface-2' : 'hover:bg-surface'
                      }`}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-jade" aria-hidden="true" />}
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs font-medium text-ivory">{finding.title}</p>
                        <span className="shrink-0 border border-line bg-surface px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] text-muted">
                          {Math.round(finding.confidence * 100)}%
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-muted">{finding.root_cause}</p>
                      <p className="mt-2 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                        {finding.affected_capability ?? 'cross-cutting'} · {finding.status}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="self-start border border-line bg-graphite xl:sticky xl:top-24" aria-label="Evolution finding detail">
            {selectedFinding ? (
              <div className="space-y-4 p-5">
                <div className="border-b border-line pb-4">
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                    {selectedFinding.affected_capability ?? 'Cross-cutting'} · {selectedFinding.status}
                  </p>
                  <h2 className="mt-2 font-serif text-2xl text-ivory">{selectedFinding.title}</h2>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{selectedFinding.root_cause}</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Confidence</p>
                    <p className="mt-1 text-xs font-medium text-ivory">{Math.round(selectedFinding.confidence * 100)}%</p>
                  </div>
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Cited signal</p>
                    <p className="mt-1 truncate text-xs font-medium text-ivory">{selectedFinding.signal_id}</p>
                  </div>
                </div>
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Recommended investigation</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{selectedFinding.recommended_investigation}</p>
                </div>
                <JsonBlock label="Finding evidence" value={selectedFinding.evidence} />
                <button
                  type="button"
                  onClick={() => void createProposal(selectedFinding.finding_id)}
                  disabled={busy !== null || selectedFinding.status === 'planned'}
                  className="inline-flex min-h-[38px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
                  {selectedFinding.status === 'planned' ? 'Proposal created' : 'Create proposal'}
                </button>
              </div>
            ) : (
              <div className="p-6">
                <p className="font-serif text-xl text-ivory">Select a finding</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  Findings cite the signal and source records that produced them.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'proposals' ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
          <div className="border border-line bg-graphite" aria-label="Evolution proposals ledger">
            <div className="border-b border-line px-4 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Planning</p>
              <h2 className="mt-1 text-sm font-medium text-ivory">Proposals</h2>
            </div>
            {proposals.length === 0 ? (
              <div className="p-5">
                <p className="text-sm font-medium text-ivory">No proposals yet.</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  Create a proposal from a finding. Proposals include benefit, risk, cost, experiment,
                  and rollback plans.
                </p>
              </div>
            ) : (
              <div className="max-h-[620px] overflow-y-auto">
                {proposals.map((proposal) => {
                  const active = selectedProposal?.proposal_id === proposal.proposal_id;
                  return (
                    <button
                      key={proposal.proposal_id}
                      type="button"
                      onClick={() => {
                        setSelectedProposalId(proposal.proposal_id);
                        applyPlan(proposal);
                        prepareApplyForm(proposal);
                        setShowExperimentForm(false);
                      }}
                      aria-pressed={active}
                      className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                        active ? 'bg-surface-2' : 'hover:bg-surface'
                      }`}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-jade" aria-hidden="true" />}
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs font-medium text-ivory">{proposal.title}</p>
                        <span className={`shrink-0 border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(proposal.status)}`}>
                          {proposal.status}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-muted">{proposal.problem}</p>
                      <p className="mt-2 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                        {proposal.risk_level} risk · {proposal.cost_basis ?? 'cost not stated'}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="self-start border border-line bg-graphite xl:sticky xl:top-24" aria-label="Evolution proposal detail">
            {selectedProposal ? (
              <div className="space-y-4 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                      {selectedProposal.status} · {selectedProposal.risk_level} risk
                    </p>
                    <h2 className="mt-2 font-serif text-2xl text-ivory">{selectedProposal.title}</h2>
                    <p className="mt-2 text-xs leading-relaxed text-muted">{selectedProposal.problem}</p>
                  </div>
                  <span className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${statusClasses(selectedProposal.status)}`}>
                    {selectedProposal.status}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Cost basis</p>
                    <p className="mt-1 text-xs font-medium text-ivory">{selectedProposal.cost_basis ?? 'Not stated'}</p>
                  </div>
                  <div className="border border-line bg-surface p-3">
                    <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Finding</p>
                    <p className="mt-1 truncate text-xs font-medium text-ivory">{selectedProposal.finding_id ?? 'None'}</p>
                  </div>
                </div>
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Proposed change</p>
                  <p className="mt-2 text-xs leading-relaxed text-muted">{selectedProposal.proposed_change}</p>
                </div>
                <JsonBlock label="Proposal evidence" value={selectedProposal.evidence} />
                <JsonBlock label="Expected benefit" value={selectedProposal.expected_benefit} />
                <JsonBlock label="Experiment plan" value={selectedProposal.experiment_plan} />
                <JsonBlock label="Rollback plan" value={selectedProposal.rollback_plan} />

                {selectedProposal.status === 'proposed' && (
                  <div className="border-t border-line pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Sandbox experiment</p>
                        <p className="mt-1 text-[11px] leading-relaxed text-muted">
                          At least 30 cases. The baseline and candidate run in the isolated container
                          sandbox with no network.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowExperimentForm((value) => !value)}
                        className="min-h-[34px] border border-line px-3 font-mono text-[9px] uppercase tracking-[0.1em] text-muted hover:text-ivory"
                      >
                        {showExperimentForm ? 'Hide form' : 'Configure experiment'}
                      </button>
                    </div>
                    {showExperimentForm && (
                      <div className="mt-4 space-y-3">
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Task type">
                            <input
                              aria-label="Experiment task type"
                              className={inputClass}
                              value={experimentForm.task_type}
                              onChange={(event) =>
                                setExperimentForm({ ...experimentForm, task_type: event.target.value })
                              }
                            />
                          </Field>
                          <Field label="Benchmark case IDs" hint="Comma-separated. Leave empty to use the task type.">
                            <input
                              aria-label="Benchmark case IDs"
                              className={inputClass}
                              value={experimentForm.benchmark_case_ids}
                              onChange={(event) =>
                                setExperimentForm({
                                  ...experimentForm,
                                  benchmark_case_ids: event.target.value,
                                })
                              }
                            />
                          </Field>
                          <Field label="Test command">
                            <select
                              aria-label="Experiment test command"
                              className={inputClass}
                              value={experimentForm.test_command}
                              onChange={(event) =>
                                setExperimentForm({
                                  ...experimentForm,
                                  test_command: event.target.value,
                                })
                              }
                            >
                              <option value="node --test">node --test</option>
                              <option value="python -m unittest">python -m unittest</option>
                              <option value="pytest">pytest</option>
                            </select>
                          </Field>
                          <Field label="Minimum sample size">
                            <input
                              aria-label="Minimum sample size"
                              type="number"
                              min={30}
                              max={200}
                              className={inputClass}
                              value={experimentForm.min_sample_size}
                              onChange={(event) =>
                                setExperimentForm({
                                  ...experimentForm,
                                  min_sample_size: event.target.value,
                                })
                              }
                            />
                          </Field>
                          <Field label="Minimum confidence">
                            <input
                              aria-label="Minimum confidence"
                              type="number"
                              min={0.95}
                              max={0.999}
                              step={0.001}
                              className={inputClass}
                              value={experimentForm.min_confidence}
                              onChange={(event) =>
                                setExperimentForm({
                                  ...experimentForm,
                                  min_confidence: event.target.value,
                                })
                              }
                            />
                          </Field>
                        </div>
                        <Field label="Baseline files JSON" hint="Path and content overlays applied to every benchmark case.">
                          <textarea
                            aria-label="Baseline files JSON"
                            rows={6}
                            className={inputClass}
                            value={experimentForm.baseline_files}
                            onChange={(event) =>
                              setExperimentForm({
                                ...experimentForm,
                                baseline_files: event.target.value,
                              })
                            }
                          />
                        </Field>
                        <Field label="Candidate files JSON">
                          <textarea
                            aria-label="Candidate files JSON"
                            rows={6}
                            className={inputClass}
                            value={experimentForm.candidate_files}
                            onChange={(event) =>
                              setExperimentForm({
                                ...experimentForm,
                                candidate_files: event.target.value,
                              })
                            }
                          />
                        </Field>
                        <button
                          type="button"
                          onClick={() => void runExperiment(selectedProposal)}
                          disabled={busy !== null}
                          className="inline-flex min-h-[38px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                          {busy === 'experiment' ? 'Running experiment…' : 'Run experiment'}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {selectedProposal.status !== 'proposed' && (
                  <div className="space-y-3 border-t border-line pt-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                          Owner gate
                        </p>
                        <p className="mt-1 max-w-xl text-[11px] leading-relaxed text-muted">
                          {selectedProposal.status === 'awaiting_approval'
                            ? proposalApproval
                              ? proposalApproval.status === 'pending'
                                ? 'Approval is pending. The owner decides in the Approval inbox before any apply.'
                                : proposalApproval.status === 'approved'
                                  ? 'Owner approved. Apply records the immutable artifact and rollback artifact; it does not deploy code.'
                                  : 'The owner rejected or expired this request. Revise the proposal before requesting approval again.'
                              : 'Approval is linked but the approval record was not found.'
                            : selectedProposal.status === 'approved'
                              ? 'Owner approved. Apply records the immutable artifact and rollback artifact; it does not deploy code.'
                              : selectedProposal.status === 'applied'
                                ? 'Applied to the evolution ledger. Monitoring and rollback are Phase 5.'
                                : selectedProposal.status === 'rejected'
                                  ? 'The owner rejected this proposal. The finding is open again for a new proposal.'
                                  : `Proposal is ${selectedProposal.status}.`}
                        </p>
                      </div>
                      {proposalApproval && (
                        <span
                          className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${statusClasses(
                            proposalApproval.status,
                          )}`}
                        >
                          {proposalApproval.status}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {selectedProposal.status === 'evaluated' && (
                        <button
                          type="button"
                          onClick={() => void requestApproval(selectedProposal)}
                          disabled={busy !== null}
                          className="inline-flex min-h-[34px] items-center gap-2 border border-amber/50 bg-amber/10 px-3 font-mono text-[9px] uppercase tracking-[0.1em] text-amber hover:bg-amber/15 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
                          {busy === 'request-approval' ? 'Requesting…' : 'Request owner approval'}
                        </button>
                      )}
                      {canApply && (
                        <button
                          type="button"
                          onClick={() => setShowApplyForm((value) => !value)}
                          disabled={busy !== null}
                          className="inline-flex min-h-[34px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 font-mono text-[9px] uppercase tracking-[0.1em] text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          {showApplyForm ? 'Hide apply form' : 'Apply approved change'}
                        </button>
                      )}
                      {proposalApplication && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedApplicationId(proposalApplication.application_id);
                            setTab('applications');
                          }}
                          className="min-h-[34px] border border-line px-3 font-mono text-[9px] uppercase tracking-[0.1em] text-muted hover:text-ivory"
                        >
                          View application
                        </button>
                      )}
                      {experiments.find(
                        (experiment) => experiment.proposal_id === selectedProposal.proposal_id,
                      ) && (
                        <button
                          type="button"
                          onClick={() => {
                            const experiment = experiments.find(
                              (item) => item.proposal_id === selectedProposal.proposal_id,
                            );
                            if (experiment) {
                              setSelectedExperimentId(experiment.experiment_id);
                              setTab('experiments');
                            }
                          }}
                          className="min-h-[34px] border border-line px-3 font-mono text-[9px] uppercase tracking-[0.1em] text-muted hover:text-ivory"
                        >
                          View experiment
                        </button>
                      )}
                    </div>
                    {selectedProposal.status === 'awaiting_approval' &&
                      proposalApproval?.status === 'pending' && (
                        <p className="border border-amber/30 bg-[#1c1810] p-2.5 text-[10px] leading-relaxed text-amber">
                          Owner decision is external to this page. Evolution never self-approves and
                          an agent cannot consume this approval.
                        </p>
                      )}
                    {canApply && showApplyForm && (
                      <div className="space-y-3 border border-line bg-surface p-3">
                        <p className="text-[11px] leading-relaxed text-muted">
                          Apply is owner-only. The single-use approval is consumed atomically. A
                          non-empty rollback artifact is required and the immutable artifact hash is
                          recorded.
                        </p>
                        <Field
                          label="Rollback artifact JSON"
                          hint="Required. Describe how to restore the previous state."
                        >
                          <textarea
                            aria-label="Rollback artifact JSON"
                            rows={5}
                            className={inputClass}
                            value={applyForm.rollback_artifact}
                            onChange={(event) =>
                              setApplyForm({
                                ...applyForm,
                                rollback_artifact: event.target.value,
                              })
                            }
                          />
                        </Field>
                        <Field
                          label="Change artifact JSON"
                          hint="Optional owner-supplied payload recorded inside the hashed artifact."
                        >
                          <textarea
                            aria-label="Change artifact JSON"
                            rows={4}
                            className={inputClass}
                            value={applyForm.artifact}
                            onChange={(event) =>
                              setApplyForm({ ...applyForm, artifact: event.target.value })
                            }
                          />
                        </Field>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Field label="Artifact type">
                            <input
                              aria-label="Artifact type"
                              className={inputClass}
                              value={applyForm.artifact_type}
                              onChange={(event) =>
                                setApplyForm({ ...applyForm, artifact_type: event.target.value })
                              }
                            />
                          </Field>
                          <Field label="Monitor window (hours)">
                            <input
                              aria-label="Monitor window hours"
                              type="number"
                              min={1}
                              max={720}
                              className={inputClass}
                              value={applyForm.monitor_window_hours}
                              onChange={(event) =>
                                setApplyForm({
                                  ...applyForm,
                                  monitor_window_hours: event.target.value,
                                })
                              }
                            />
                          </Field>
                        </div>
                        <label className="flex items-start gap-2 border border-line bg-ink p-2.5 text-[10px] leading-relaxed text-muted">
                          <input
                            type="checkbox"
                            aria-label="Auto-rollback on regression"
                            className="mt-0.5"
                            checked={applyForm.auto_rollback_on_regression}
                            onChange={(event) =>
                              setApplyForm({
                                ...applyForm,
                                auto_rollback_on_regression: event.target.checked,
                              })
                            }
                          />
                          <span>
                            Auto-rollback on regression. The monitor uses the stored rollback
                            artifact only if post-application checks detect a guardrail breach.
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => void applyProposal(selectedProposal)}
                          disabled={busy !== null}
                          className="inline-flex min-h-[38px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          {busy === 'apply' ? 'Applying…' : 'Apply approved change'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-6">
                <p className="font-serif text-xl text-ivory">Select a proposal</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  Proposals remain in planning until an experiment passes. A passing experiment still
                  does not authorize production.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'experiments' ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
          <div className="space-y-4">
            {showCaseForm && (
              <div className="border border-line bg-graphite p-4" aria-label="New benchmark case">
                <h2 className="text-sm font-medium text-ivory">New benchmark case</h2>
                <div className="mt-3 space-y-3">
                  <Field label="Name">
                    <input
                      aria-label="Benchmark name"
                      className={inputClass}
                      value={caseForm.name}
                      onChange={(event) => setCaseForm({ ...caseForm, name: event.target.value })}
                    />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Task type">
                      <input
                        aria-label="Benchmark task type"
                        className={inputClass}
                        value={caseForm.task_type}
                        onChange={(event) =>
                          setCaseForm({ ...caseForm, task_type: event.target.value })
                        }
                      />
                    </Field>
                    <Field label="Test command">
                      <select
                        aria-label="Benchmark test command"
                        className={inputClass}
                        value={caseForm.test_command}
                        onChange={(event) =>
                          setCaseForm({ ...caseForm, test_command: event.target.value })
                        }
                      >
                        <option value="node --test">node --test</option>
                        <option value="python -m unittest">python -m unittest</option>
                        <option value="pytest">pytest</option>
                      </select>
                    </Field>
                  </div>
                  <Field label="Files JSON">
                    <textarea
                      aria-label="Benchmark files JSON"
                      rows={7}
                      className={inputClass}
                      value={caseForm.files}
                      onChange={(event) => setCaseForm({ ...caseForm, files: event.target.value })}
                    />
                  </Field>
                  <Field label="Guardrails JSON" hint="Optional: max_duration_ms, forbidden_output_patterns.">
                    <textarea
                      aria-label="Benchmark guardrails JSON"
                      rows={3}
                      className={inputClass}
                      value={caseForm.guardrails}
                      onChange={(event) =>
                        setCaseForm({ ...caseForm, guardrails: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="Acceptance criteria" hint="One criterion per line.">
                    <textarea
                      aria-label="Benchmark acceptance criteria"
                      rows={2}
                      className={inputClass}
                      value={caseForm.acceptance_criteria}
                      onChange={(event) =>
                        setCaseForm({ ...caseForm, acceptance_criteria: event.target.value })
                      }
                    />
                  </Field>
                  <button
                    type="button"
                    onClick={() => void createBenchmarkCase()}
                    disabled={busy !== null}
                    className="inline-flex min-h-[38px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                    {busy === 'case' ? 'Creating…' : 'Create benchmark case'}
                  </button>
                </div>
              </div>
            )}
            <div className="border border-line bg-graphite" aria-label="Evolution experiments ledger">
              <div className="border-b border-line px-4 py-3">
                <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Benchmarks</p>
                <h2 className="mt-1 text-sm font-medium text-ivory">Experiments</h2>
              </div>
              {experiments.length === 0 ? (
                <div className="p-5">
                  <p className="text-sm font-medium text-ivory">No experiments yet.</p>
                  <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                    Create benchmark cases, then run a proposal in the sandbox. Baseline and candidate
                    results are recorded per case.
                  </p>
                </div>
              ) : (
                <div className="max-h-[520px] overflow-y-auto">
                  {experiments.map((experiment) => {
                    const active = selectedExperiment?.experiment_id === experiment.experiment_id;
                    const metrics = experiment.metrics as Partial<EvolutionExperimentMetricsItem>;
                    return (
                      <button
                        key={experiment.experiment_id}
                        type="button"
                        onClick={() => setSelectedExperimentId(experiment.experiment_id)}
                        aria-pressed={active}
                        className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                          active ? 'bg-surface-2' : 'hover:bg-surface'
                        }`}
                      >
                        {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-jade" aria-hidden="true" />}
                        <div className="flex items-start justify-between gap-3">
                          <p className="truncate text-xs font-medium text-ivory">{experiment.experiment_id}</p>
                          <span className={`shrink-0 border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(experiment.result)}`}>
                            {experiment.result}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-muted">{experiment.detail}</p>
                        <p className="mt-2 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                          {experiment.sample_size} cases · baseline {percent(metrics.baseline_pass_rate)} · candidate{' '}
                          {percent(metrics.candidate_pass_rate)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="border border-line bg-graphite p-4" aria-label="Benchmark cases">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Registry</p>
              <p className="mt-1 text-sm font-medium text-ivory">
                {benchmarkCases.length} active benchmark case{benchmarkCases.length === 1 ? '' : 's'}
              </p>
              {benchmarkCases.length > 0 ? (
                <ul className="mt-2 space-y-1 text-[11px] text-muted">
                  {benchmarkCases.slice(0, 8).map((benchmarkCase) => (
                    <li key={benchmarkCase.case_id} className="truncate">
                      {benchmarkCase.name} · {benchmarkCase.task_type}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[11px] leading-relaxed text-muted">
                  No cases registered. Use “New benchmark case”.
                </p>
              )}
            </div>
          </div>
          <div className="self-start border border-line bg-graphite xl:sticky xl:top-24" aria-label="Evolution experiment detail">
            {selectedExperiment ? (
              <ExperimentDetail
                experiment={selectedExperiment}
                results={experimentResults}
              />
            ) : (
              <div className="p-6">
                <p className="font-serif text-xl text-ivory">Select an experiment</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  Experiments compare baseline and candidate on the same benchmark cases. A passing
                  result is evidence, not approval.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'applications' ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
          <div className="border border-line bg-graphite" aria-label="Evolution applications ledger">
            <div className="border-b border-line px-4 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                Integration
              </p>
              <h2 className="mt-1 text-sm font-medium text-ivory">Applications</h2>
            </div>
            {applications.length === 0 ? (
              <div className="p-5">
                <p className="text-sm font-medium text-ivory">No applied changes yet.</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  A passing experiment still requires an owner decision. Apply records the approved
                  artifact, its hash, and the rollback artifact. Run a monitor check or roll back the
                  change from the application detail.
                </p>
              </div>
            ) : (
              <div className="max-h-[620px] overflow-y-auto">
                {applications.map((application) => {
                  const active =
                    selectedApplication?.application_id === application.application_id;
                  const proposal = proposals.find(
                    (item) => item.proposal_id === application.proposal_id,
                  );
                  return (
                    <button
                      key={application.application_id}
                      type="button"
                      onClick={() => setSelectedApplicationId(application.application_id)}
                      aria-pressed={active}
                      className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                        active ? 'bg-surface-2' : 'hover:bg-surface'
                      }`}
                    >
                      {active && (
                        <span
                          className="absolute inset-y-0 left-0 w-0.5 bg-jade"
                          aria-hidden="true"
                        />
                      )}
                      <div className="flex items-start justify-between gap-3">
                        <p className="truncate text-xs font-medium text-ivory">
                          {proposal?.title ?? application.proposal_id}
                        </p>
                        <span
                          className={`shrink-0 border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(
                            application.status,
                          )}`}
                        >
                          {application.status}
                        </span>
                      </div>
                      <p className="mt-1 truncate font-mono text-[9px] text-quiet">
                        {application.application_id}
                      </p>
                      <p className="mt-2 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                        {application.artifact_type} · monitor {application.monitor_status}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div
            className="self-start border border-line bg-graphite xl:sticky xl:top-24"
            aria-label="Evolution application detail"
          >
            {selectedApplication ? (
              <ApplicationDetail
                application={selectedApplication}
                proposal={
                  proposals.find(
                    (proposal) => proposal.proposal_id === selectedApplication.proposal_id,
                  ) ?? null
                }
                detail={
                  selectedApplicationDetail?.application.application_id ===
                  selectedApplication.application_id
                    ? selectedApplicationDetail
                    : null
                }
                busy={busy}
                showRollbackForm={showRollbackForm}
                rollbackReason={rollbackReason}
                onToggleRollback={() => setShowRollbackForm((value) => !value)}
                onRollbackReasonChange={setRollbackReason}
                onMonitor={() => void monitorApplication(selectedApplication)}
                onRollback={() => void rollbackApplication(selectedApplication)}
              />
            ) : (
              <div className="p-6">
                <p className="font-serif text-xl text-ivory">Select an application</p>
                <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                  Applications are owner-approved ledger entries. They include the approval id,
                  immutable artifact hash, and rollback artifact.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'capabilities' ? (
        <EvolutionCapabilityPanel />
      ) : tab === 'models' ? (
        <EvolutionModelPerformancePanel />
      ) : (
        <EvolutionAgentVersionPanel />
      )}
    </section>
  );
}

function ApplicationDetail({
  application,
  proposal,
  detail,
  busy,
  showRollbackForm,
  rollbackReason,
  onToggleRollback,
  onRollbackReasonChange,
  onMonitor,
  onRollback,
}: {
  application: EvolutionApplicationItem;
  proposal: EvolutionProposalItem | null;
  detail: EvolutionApplicationDetailItem | null;
  busy: string | null;
  showRollbackForm: boolean;
  rollbackReason: string;
  onToggleRollback: () => void;
  onRollbackReasonChange: (value: string) => void;
  onMonitor: () => void;
  onRollback: () => void;
}) {
  const checks = detail?.monitor_checks ?? [];
  return (
    <div className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div className="min-w-0">
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
            {application.artifact_type} · {formatTimestamp(application.applied_at)}
          </p>
          <h2 className="mt-2 font-serif text-2xl text-ivory">
            {proposal?.title ?? application.proposal_id}
          </h2>
          <p className="mt-2 break-all font-mono text-[10px] text-muted">
            {application.application_id}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${statusClasses(
              application.status,
            )}`}
          >
            {application.status}
          </span>
          <span
            className={`border px-2 py-1 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(
              application.monitor_status,
            )}`}
          >
            monitor {application.monitor_status}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-line pb-4">
        <button
          type="button"
          aria-label="Run monitor check"
          onClick={onMonitor}
          disabled={busy !== null || application.status === 'rolled_back'}
          className="inline-flex min-h-[36px] items-center gap-2 border border-jade/40 bg-jade/10 px-3 font-mono text-[9px] uppercase tracking-[0.1em] text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Activity className="h-3.5 w-3.5" aria-hidden="true" />
          {busy === 'monitor' ? 'Checking…' : 'Run monitor check'}
        </button>
        {application.status === 'applied' && (
          <button
            type="button"
            aria-label={showRollbackForm ? 'Cancel rollback' : 'Roll back application'}
            onClick={onToggleRollback}
            className="inline-flex min-h-[36px] items-center gap-2 border border-rust/40 bg-rust/10 px-3 font-mono text-[9px] uppercase tracking-[0.1em] text-rust hover:bg-rust/15"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {showRollbackForm ? 'Cancel rollback' : 'Roll back application'}
          </button>
        )}
      </div>

      {showRollbackForm && (
        <div className="space-y-3 border border-rust/30 bg-[#1d1110] p-3">
          <p className="text-[11px] leading-relaxed text-muted">
            Rollback is owner-only and uses the stored rollback artifact. It records the rollback
            in the ledger and audit log; it does not deploy code.
          </p>
          <Field label="Rollback reason">
            <textarea
              aria-label="Rollback reason"
              rows={3}
              className={inputClass}
              value={rollbackReason}
              onChange={(event) => onRollbackReasonChange(event.target.value)}
            />
          </Field>
          <button
            type="button"
            aria-label="Confirm rollback"
            onClick={onRollback}
            disabled={busy !== null}
            className="inline-flex min-h-[38px] items-center gap-2 border border-rust/50 bg-rust/10 px-3 text-xs font-medium text-rust hover:bg-rust/15 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {busy === 'rollback' ? 'Rolling back…' : 'Confirm rollback'}
          </button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Approval</p>
          <p className="mt-1 truncate text-xs font-medium text-ivory">
            {application.approval_id}
          </p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">
            Monitor window
          </p>
          <p className="mt-1 text-xs font-medium text-ivory">
            {application.monitor_window_hours}h
          </p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Applied by</p>
          <p className="mt-1 truncate text-xs font-medium text-ivory">
            {application.applied_by}
          </p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Approved by</p>
          <p className="mt-1 truncate text-xs font-medium text-ivory">
            {application.approved_by}
          </p>
        </div>
      </div>

      <div className="border border-line bg-surface p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">
            Monitor checks
          </p>
          <span className="font-mono text-[9px] text-quiet">{checks.length}</span>
        </div>
        {checks.length === 0 ? (
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            No checks yet. Run a monitor check after post-application observations exist.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {checks.map((check) => (
              <div
                key={check.check_id}
                className="border border-line bg-ink p-3"
                aria-label={`Monitor check ${check.check_id}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(
                      check.status,
                    )}`}
                  >
                    {check.status}
                  </span>
                  <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                    {formatTimestamp(check.checked_at)}
                  </span>
                </div>
                <p className="mt-2 font-mono text-[10px] text-ivory">{check.metric_key}</p>
                <p className="mt-1 font-mono text-[9px] text-muted">
                  baseline {check.baseline_value ?? '—'} · observed {check.observed_value ?? '—'} · n=
                  {check.sample_size}
                </p>
                <p className="mt-1 text-[10px] leading-relaxed text-muted">{check.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="border border-line bg-surface p-3">
        <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">
          Immutable artifact hash
        </p>
        <p className="mt-1 break-all font-mono text-[10px] text-jade">
          {application.artifact_hash}
        </p>
      </div>
      <JsonBlock label="Applied artifact" value={application.artifact} />
      <JsonBlock label="Rollback artifact" value={application.rollback_artifact} />
      <div className="flex items-start gap-2 border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-jade" aria-hidden="true" />
        <p>
          Monitor checks compare real post-application signals with the approved baseline. Rollback
          records the stored artifact and audit event; it does not deploy code.
        </p>
      </div>
    </div>
  );
}

function ExperimentDetail({
  experiment,
  results,
}: {
  experiment: EvolutionExperimentItem;
  results: EvolutionExperimentCaseResultItem[];
}) {
  const metrics = experiment.metrics as Partial<EvolutionExperimentMetricsItem>;
  const guardrails = experiment.guardrails as Partial<EvolutionExperimentGuardrailItem>;
  return (
    <div className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
            {experiment.environment} · {formatTimestamp(experiment.started_at)}
          </p>
          <h2 className="mt-2 font-serif text-2xl text-ivory">{experiment.experiment_id}</h2>
          <p className="mt-2 text-xs leading-relaxed text-muted">{experiment.detail}</p>
        </div>
        <span className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${statusClasses(experiment.result)}`}>
          {experiment.result}
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Baseline pass rate</p>
          <p className="mt-1 text-xs font-medium text-ivory">{percent(metrics.baseline_pass_rate)}</p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Candidate pass rate</p>
          <p className="mt-1 text-xs font-medium text-ivory">{percent(metrics.candidate_pass_rate)}</p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Sample size</p>
          <p className="mt-1 text-xs font-medium text-ivory">{experiment.sample_size}</p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Confidence</p>
          <p className="mt-1 text-xs font-medium text-ivory">
            {experiment.confidence === null ? '—' : experiment.confidence.toFixed(4)}
          </p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Wins / losses / ties</p>
          <p className="mt-1 text-xs font-medium text-ivory">
            {metrics.wins ?? 0} / {metrics.losses ?? 0} / {metrics.ties ?? 0}
          </p>
        </div>
        <div className="border border-line bg-surface p-3">
          <p className="font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">Guardrail</p>
          <p className="mt-1 text-xs font-medium text-ivory">
            {guardrails.regression ? 'Regression' : 'Clear'}
          </p>
        </div>
      </div>
      {guardrails.regression && (guardrails.reasons?.length ?? 0) > 0 && (
        <div className="border border-rust/40 bg-[#1d1110] p-3 text-[11px] leading-relaxed text-rust">
          {guardrails.reasons!.join(' · ')}
        </div>
      )}
      <div>
        <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Per-case results</p>
        <div className="mt-2 max-h-[320px] overflow-auto border border-line">
          <table className="w-full text-left text-[10px]">
            <thead className="sticky top-0 bg-surface text-quiet">
              <tr>
                <th scope="col" className="px-2 py-1.5 font-mono text-[8px] uppercase tracking-[0.1em]">Case</th>
                <th scope="col" className="px-2 py-1.5 font-mono text-[8px] uppercase tracking-[0.1em]">Baseline</th>
                <th scope="col" className="px-2 py-1.5 font-mono text-[8px] uppercase tracking-[0.1em]">Candidate</th>
                <th scope="col" className="px-2 py-1.5 font-mono text-[8px] uppercase tracking-[0.1em]">Guardrail</th>
              </tr>
            </thead>
            <tbody>
              {results.map((result) => (
                <tr key={result.result_id} className="border-t border-line">
                  <td className="max-w-[120px] truncate px-2 py-1.5 text-muted">{result.case_id}</td>
                  <td className="px-2 py-1.5 text-muted">{result.baseline_score === 1 ? 'pass' : 'fail'}</td>
                  <td className="px-2 py-1.5 text-muted">{result.candidate_score === 1 ? 'pass' : 'fail'}</td>
                  <td className="px-2 py-1.5 text-muted">{result.guardrail_regression ? 'regressed' : 'clear'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="flex items-start gap-2 border-t border-line pt-4 text-[11px] leading-relaxed text-muted">
        <Target className="mt-0.5 h-3.5 w-3.5 shrink-0 text-jade" aria-hidden="true" />
        <p>
          Artifact hash: {experiment.artifact_hash ?? 'not recorded'}. A passing experiment is
          evidence for owner review, not permission to apply a production change.
        </p>
      </div>
    </div>
  );
}
