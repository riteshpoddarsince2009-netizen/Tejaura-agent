import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Activity,
  Bot,
  Briefcase,
  CheckCircle2,
  Megaphone,
  PauseCircle,
  ServerCog,
  PlayCircle,
  PlugZap,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Wallet,
  Zap,
} from 'lucide-react';

import { ApiError, controlPlaneApi } from '../api/client.ts';
import type {
  AgentRunSummary,
  BillingIntentItem,
  ConnectorBindingItem,
  ContentChannelItem,
  ContentItem,
  DailyBriefItem,
  HealthCheckItem,
  HealthIncidentItem,
  ImprovementChangeClass,
  ImprovementProposalItem,
  KillSwitchState,
  McpServerItem,
  MetricSummaryItem,
  SkillItem,
  SupportThreadItem,
  TriggerItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

export type OpsTab = 'overview' | 'publishing' | 'support' | 'billing' | 'automation' | 'agent';

export const OPS_TAB_IDS: OpsTab[] = [
  'overview',
  'publishing',
  'support',
  'billing',
  'automation',
  'agent',
];

const OPS_TABS: Array<{ id: OpsTab; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'publishing', label: 'Publishing', icon: Megaphone },
  { id: 'support', label: 'Support', icon: Send },
  { id: 'billing', label: 'Billing', icon: Wallet },
  { id: 'automation', label: 'Automation', icon: Zap },
  { id: 'agent', label: 'Agent Runs', icon: Bot },
];

function describeError(err: unknown): string {
  if (err instanceof ApiError) {
    const approval = err.approvalId ? ` Approval: ${err.approvalId}` : '';
    return `${err.code}: ${err.message}${approval}`;
  }
  return err instanceof Error ? err.message : 'Request failed.';
}

function statusClass(status: string): string {
  if (['healthy', 'approved', 'published', 'resolved', 'active', 'succeeded', 'done'].includes(status)) {
    return 'border-jade/40 bg-[#0f1816] text-jade';
  }
  if (['unhealthy', 'failed', 'escalated', 'revoked', 'blocked'].includes(status)) {
    return 'border-rust/40 bg-[#1d1110] text-rust';
  }
  if (['degraded', 'pending_approval', 'draft', 'unknown', 'not-connected'].includes(status)) {
    return 'border-amber/40 bg-[#1d1810] text-amber';
  }
  return 'border-line-strong bg-surface text-muted';
}

function StatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusClass(status)}`}>
      {status.replaceAll('_', ' ')}
    </span>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-sm border border-line bg-[#070D1B] p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-ivory">{title}</h3>
      <p className="mt-1 text-xs text-muted">{description}</p>
      <div className="mt-4 space-y-3">{children}</div>
    </section>
  );
}

const inputClass =
  'w-full min-h-[42px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none';
const buttonClass =
  'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm border border-jade/40 bg-jade/10 px-3.5 text-xs font-medium text-ivory hover:bg-ivory/30 disabled:cursor-not-allowed disabled:opacity-50';

interface BusinessOpsViewProps {
  initialTab?: OpsTab;
  onTabChange?: (tab: OpsTab) => void;
}

export function BusinessOpsView({
  initialTab = 'overview',
  onTabChange,
}: BusinessOpsViewProps) {
  const [tab, setTab] = useState<OpsTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  function selectTab(next: OpsTab) {
    setTab(next);
    onTabChange?.(next);
  }

  const [killSwitch, setKillSwitch] = useState<KillSwitchState | null>(null);
  const [metrics, setMetrics] = useState<MetricSummaryItem[]>([]);
  const [brief, setBrief] = useState<DailyBriefItem | null>(null);
  const [healthChecks, setHealthChecks] = useState<HealthCheckItem[]>([]);
  const [incidents, setIncidents] = useState<HealthIncidentItem[]>([]);

  const [channels, setChannels] = useState<ContentChannelItem[]>([]);
  const [content, setContent] = useState<ContentItem[]>([]);
  const [threads, setThreads] = useState<SupportThreadItem[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [triggers, setTriggers] = useState<TriggerItem[]>([]);
  const [proposals, setProposals] = useState<ImprovementProposalItem[]>([]);
  const [bindings, setBindings] = useState<ConnectorBindingItem[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [runs, setRuns] = useState<AgentRunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const selectedRun =
    runs.find((run) => run.run_id === selectedRunId) ?? runs[0] ?? null;
  const [billingIntents, setBillingIntents] = useState<BillingIntentItem[]>([]);
  const [selectedBillingId, setSelectedBillingId] = useState<string | null>(null);
  const selectedBillingIntent =
    billingIntents.find((intent) => intent.intent_id === selectedBillingId) ??
    billingIntents[0] ??
    null;
  const [publishApprovals, setPublishApprovals] = useState<Record<string, string>>({});

  const [metricForm, setMetricForm] = useState({ key: '', value: '', source: '', quality: 'measured' });
  const [channelForm, setChannelForm] = useState({
    platform: 'x' as 'x' | 'youtube' | 'instagram',
    display_name: '',
    secret_key: '',
    daily_cap: '5',
  });
  const [contentForm, setContentForm] = useState({ title: '', body: '', channel_id: '' });
  const [supportForm, setSupportForm] = useState({
    channel: 'manual' as 'email' | 'x_dm' | 'instagram_dm' | 'manual',
    external_thread_id: '',
    customer_ref: '',
    subject: '',
    body: '',
  });
  const [skillForm, setSkillForm] = useState({ name: '', description: '' });
  const [triggerForm, setTriggerForm] = useState({
    name: '',
    kind: 'cron' as 'cron' | 'event',
    expression: '0 8 * * *',
    event_type: 'support.message.received',
    handler: 'generate_daily_brief' as
      | 'generate_daily_brief'
      | 'run_agent'
      | 'detect_improvements',
    objective: '',
  });
  const [improvementForm, setImprovementForm] = useState({
    title: '',
    problem: '',
    proposed_change: '',
    risk_level: 'low' as 'low' | 'medium' | 'high',
    change_class: 'workflow' as ImprovementChangeClass,
    evidence: '[]',
  });
  const [connectorForm, setConnectorForm] = useState({
    connector: 'telegram' as 'telegram' | 'discord' | 'voice',
    external_chat_id: '',
  });
  const [mcpForm, setMcpForm] = useState({ name: '', url: '', auth_secret_key: '' });
  const [billingForm, setBillingForm] = useState({
    amount: '',
    currency: 'INR' as 'INR' | 'USD',
    vendor: '',
    purpose: '',
    confirm: false,
  });
  const [agentForm, setAgentForm] = useState({ agent_id: 'agent_operations', objective: '' });

  const loadOverview = useCallback(async () => {
    const [metricRes, briefRes, healthRes, killRes] = await Promise.all([
      controlPlaneApi.getOperationsMetrics(),
      controlPlaneApi.getLatestDailyBrief(),
      controlPlaneApi.getHealthSnapshot(),
      controlPlaneApi.getKillSwitch(),
    ]);
    setMetrics(metricRes.data.metrics);
    setBrief(briefRes.data.brief);
    setHealthChecks(healthRes.data.checks);
    setIncidents(healthRes.data.open_incidents);
    setKillSwitch(killRes.data.kill_switch);
    setMetricForm((current) => ({
      ...current,
      key: current.key || metricRes.data.metrics[0]?.definition.key || '',
    }));
  }, []);

  const loadPublishing = useCallback(async () => {
    const [channelRes, contentRes] = await Promise.all([
      controlPlaneApi.listPublishingChannels(),
      controlPlaneApi.listContent(),
    ]);
    setChannels(channelRes.data.channels);
    setContent(contentRes.data.content);
    setContentForm((current) => ({
      ...current,
      channel_id: current.channel_id || channelRes.data.channels[0]?.channel_id || '',
    }));
  }, []);

  const loadSupport = useCallback(async () => {
    const res = await controlPlaneApi.listSupportThreads();
    setThreads(res.data.threads);
  }, []);

  const loadAutomation = useCallback(async () => {
    const [skillRes, triggerRes, improvementRes, bindingRes, mcpRes] = await Promise.all([
      controlPlaneApi.listSkills(),
      controlPlaneApi.listTriggers(),
      controlPlaneApi.listImprovements(),
      controlPlaneApi.listConnectorBindings(),
      controlPlaneApi.listMcpServers(),
    ]);
    setSkills(skillRes.data.skills);
    setTriggers(triggerRes.data.triggers);
    setProposals(improvementRes.data.proposals);
    setBindings(bindingRes.data.bindings);
    setMcpServers(mcpRes.data.servers);
  }, []);

  const loadRuns = useCallback(async () => {
    const res = await controlPlaneApi.listAgentRuns();
    setRuns(res.data.runs);
  }, []);

  const loadBilling = useCallback(async () => {
    const res = await controlPlaneApi.listBillingIntents();
    setBillingIntents(res.data.intents);
  }, []);

  const loadTab = useCallback(
    async (next: OpsTab) => {
      setLoading(true);
      setError(null);
      try {
        if (next === 'overview') await loadOverview();
        if (next === 'publishing') await loadPublishing();
        if (next === 'support') await loadSupport();
        if (next === 'billing') await loadBilling();
        if (next === 'automation') await loadAutomation();
        if (next === 'agent') await loadRuns();
      } catch (err) {
        setError(describeError(err));
      } finally {
        setLoading(false);
      }
    },
    [loadAutomation, loadBilling, loadOverview, loadPublishing, loadRuns, loadSupport],
  );

  useEffect(() => {
    void loadTab(tab);
  }, [loadTab, tab]);

  const runAction = useCallback(
    async (label: string, action: () => Promise<void>) => {
      setBusy(label);
      setError(null);
      setNotice(null);
      try {
        await action();
      } catch (err) {
        setError(describeError(err));
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  async function toggleKillSwitch() {
    if (!killSwitch) return;
    await runAction('kill-switch', async () => {
      const next = await controlPlaneApi.setKillSwitch(
        killSwitch.paused
          ? { paused: false }
          : { paused: true, reason: 'Owner paused outbound operations from the dashboard.' },
      );
      setKillSwitch(next.data.kill_switch);
      setNotice(next.data.kill_switch.paused ? 'Outbound operations paused.' : 'Outbound operations resumed.');
    });
  }

  async function recordMetric(event: FormEvent) {
    event.preventDefault();
    await runAction('metric', async () => {
      await controlPlaneApi.recordMetric({
        key: metricForm.key,
        value: Number(metricForm.value),
        source: metricForm.source,
        quality: metricForm.quality as 'measured' | 'estimated' | 'unknown' | 'not-connected',
      });
      setNotice('Metric sample recorded.');
      await loadOverview();
    });
  }

  async function generateBrief() {
    await runAction('brief', async () => {
      const result = await controlPlaneApi.generateDailyBrief();
      setBrief(result.data.brief);
      setNotice('Daily brief generated.');
    });
  }

  async function connectChannel(event: FormEvent) {
    event.preventDefault();
    await runAction('channel', async () => {
      await controlPlaneApi.createPublishingChannel({
        platform: channelForm.platform,
        display_name: channelForm.display_name,
        secret_key: channelForm.secret_key,
        daily_cap: Number(channelForm.daily_cap) || 5,
      });
      setChannelForm({ ...channelForm, display_name: '', secret_key: '' });
      setNotice('Channel connected. The secret is stored by reference only.');
      await loadPublishing();
    });
  }

  async function createContent(event: FormEvent) {
    event.preventDefault();
    await runAction('content', async () => {
      await controlPlaneApi.createContent({
        title: contentForm.title,
        body: contentForm.body,
        channel_id: contentForm.channel_id || null,
      });
      setContentForm({ ...contentForm, title: '', body: '' });
      setNotice('Content draft created. It still needs approval before publishing.');
      await loadPublishing();
    });
  }

  async function approveContent(item: ContentItem) {
    await runAction(`approve-${item.content_id}`, async () => {
      await controlPlaneApi.approveContent(item.content_id);
      setNotice('Content approved.');
      await loadPublishing();
    });
  }

  async function publishContent(item: ContentItem) {
    await runAction(`publish-${item.content_id}`, async () => {
      try {
        const result = await controlPlaneApi.publishContent(
          item.content_id,
          publishApprovals[item.content_id] ?? null,
        );
        setPublishApprovals((current) => {
          const next = { ...current };
          delete next[item.content_id];
          return next;
        });
        setNotice(`Published. External post: ${result.data.external_post_id}`);
      } catch (err) {
        if (err instanceof ApiError && err.approvalId) {
          setPublishApprovals((current) => ({ ...current, [item.content_id]: err.approvalId! }));
          setNotice('Owner approval required. Approve it in the Approval Inbox, then publish again.');
        } else {
          throw err;
        }
      }
      await loadPublishing();
    });
  }

  async function ingestSupport(event: FormEvent) {
    event.preventDefault();
    await runAction('support', async () => {
      const result = await controlPlaneApi.ingestSupportMessage({
        channel: supportForm.channel,
        external_thread_id: supportForm.external_thread_id,
        customer_ref: supportForm.customer_ref,
        subject: supportForm.subject,
        body: supportForm.body,
      });
      setSupportForm({ ...supportForm, external_thread_id: '', customer_ref: '', subject: '', body: '' });
      setNotice(
        result.data.thread.status === 'escalated'
          ? 'Thread escalated. No reply was drafted.'
          : 'Thread ingested and drafted where policy allowed.',
      );
      await loadSupport();
    });
  }

  async function createSkill(event: FormEvent) {
    event.preventDefault();
    await runAction('skill', async () => {
      await controlPlaneApi.createSkill(skillForm);
      setSkillForm({ name: '', description: '' });
      setNotice('Skill created as a new immutable version.');
      await loadAutomation();
    });
  }

  async function createTrigger(event: FormEvent) {
    event.preventDefault();
    await runAction('trigger', async () => {
      await controlPlaneApi.createTrigger({
        name: triggerForm.name,
        kind: triggerForm.kind,
        cron_expression: triggerForm.kind === 'cron' ? triggerForm.expression : null,
        event_type: triggerForm.kind === 'event' ? triggerForm.event_type : null,
        action:
          triggerForm.handler === 'run_agent'
            ? { handler: 'run_agent', objective: triggerForm.objective }
            : triggerForm.handler === 'detect_improvements'
              ? { handler: 'detect_improvements', window_hours: 168, limit: 50 }
              : { handler: 'generate_daily_brief' },
      });
      setTriggerForm({ ...triggerForm, name: '' });
      setNotice('Trigger created.');
      await loadAutomation();
    });
  }

  async function toggleTrigger(trigger: TriggerItem) {
    await runAction(`trigger-${trigger.trigger_id}`, async () => {
      await controlPlaneApi.setTriggerEnabled(trigger.trigger_id, !trigger.enabled);
      setNotice(trigger.enabled ? 'Trigger paused.' : 'Trigger resumed.');
      await loadAutomation();
    });
  }

  async function tickTriggers() {
    await runAction('tick', async () => {
      const result = await controlPlaneApi.tickTriggers();
      setNotice(`${result.data.fires.length} trigger(s) fired.`);
      await loadAutomation();
    });
  }

  async function proposeImprovement(event: FormEvent) {
    event.preventDefault();
    await runAction('improvement', async () => {
      let evidence: Array<Record<string, unknown>> = [];
      try {
        const parsed = JSON.parse(improvementForm.evidence) as unknown;
        if (Array.isArray(parsed)) evidence = parsed as Array<Record<string, unknown>>;
      } catch {
        throw new Error('Evidence must be a JSON array.');
      }
      await controlPlaneApi.proposeImprovement({
        title: improvementForm.title,
        problem: improvementForm.problem,
        proposed_change: improvementForm.proposed_change,
        risk_level: improvementForm.risk_level,
        change_class: improvementForm.change_class,
        evidence,
      });
      setImprovementForm({ ...improvementForm, title: '', problem: '', proposed_change: '' });
      setNotice('Improvement proposal recorded. Nothing was changed.');
      await loadAutomation();
    });
  }

  async function detectImprovements() {
    await runAction('detect-improvements', async () => {
      const result = await controlPlaneApi.detectImprovements({ window_hours: 168, limit: 50 });
      setNotice(
        `Scanned ${result.data.scanned} signals: ${result.data.created} new, ${result.data.deduplicated} already proposed.`,
      );
      await loadAutomation();
    });
  }

  async function issueBinding(event: FormEvent) {
    event.preventDefault();
    await runAction('binding', async () => {
      const result = await controlPlaneApi.issueConnectorBinding(connectorForm);
      setNotice(`One-time binding code: ${result.data.binding_code}`);
      await loadAutomation();
    });
  }

  async function registerMcp(event: FormEvent) {
    event.preventDefault();
    await runAction('mcp', async () => {
      await controlPlaneApi.registerMcpServer({
        name: mcpForm.name,
        url: mcpForm.url,
        auth_secret_key: mcpForm.auth_secret_key || null,
      });
      setMcpForm({ name: '', url: '', auth_secret_key: '' });
      setNotice('MCP server registered. Its tools require owner approval on every call.');
      await loadAutomation();
    });
  }

  async function refreshMcp(serverId: string) {
    await runAction(`mcp-refresh-${serverId}`, async () => {
      await controlPlaneApi.refreshMcpServer(serverId);
      setNotice('MCP tools refreshed.');
      await loadAutomation();
    });
  }

  async function removeMcp(serverId: string) {
    await runAction(`mcp-remove-${serverId}`, async () => {
      await controlPlaneApi.removeMcpServer(serverId);
      setNotice('MCP server removed and its tools disabled.');
      await loadAutomation();
    });
  }

  async function createBillingIntent(event: FormEvent) {
    event.preventDefault();
    await runAction('billing', async () => {
      if (!billingForm.confirm) {
        throw new Error('Tick the L4 owner confirmation before recording a billing intent.');
      }
      const amount = Number(billingForm.amount);
      const amountMinor = Math.round(amount * 100);
      if (!Number.isFinite(amount) || amountMinor <= 0) {
        throw new Error('Enter a valid amount greater than zero.');
      }
      const result = await controlPlaneApi.createBillingIntent({
        amount_minor: amountMinor,
        currency: billingForm.currency,
        vendor: billingForm.vendor,
        purpose: billingForm.purpose,
      });
      setBillingForm({
        amount: '',
        currency: billingForm.currency,
        vendor: '',
        purpose: '',
        confirm: false,
      });
      setNotice(
        `Billing intent ${result.data.intent.intent_id} recorded as owner-authorized. No external payment was executed.`,
      );
      await loadBilling();
    });
  }

  async function cancelBillingIntent(intentId: string) {
    await runAction(`billing-cancel-${intentId}`, async () => {
      await controlPlaneApi.cancelBillingIntent(intentId);
      setNotice('Billing intent cancelled. No external payment was executed.');
      await loadBilling();
    });
  }

  async function startRun(event: FormEvent) {
    event.preventDefault();
    await runAction('run', async () => {
      const result = await controlPlaneApi.startAgentRun({
        agent_id: agentForm.agent_id,
        objective: agentForm.objective,
      });
      setAgentForm({ ...agentForm, objective: '' });
      setNotice(`Run ${result.data.run_id} started with status ${result.data.status}.`);
      await loadRuns();
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-ivory">Business Operations</h2>
          <p className="mt-1 max-w-2xl text-xs text-muted">
            Run the business from one place: grounded metrics, approved publishing, customer support,
            automation, and governed agent runs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTab(tab)}
          disabled={loading || busy !== null}
          className={buttonClass}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {killSwitch?.paused && (
        <div className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">
          <div className="flex items-center gap-2 font-medium">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            Outbound operations are paused
          </div>
          <p className="mt-1 text-rust/80">{killSwitch.reason ?? 'Owner pause is active.'}</p>
        </div>
      )}

      <div
        aria-label="Business operations sections"
        className="flex gap-1 overflow-x-auto rounded-sm border border-line bg-graphite p-1"
      >
        {OPS_TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
              className={`flex min-h-[40px] shrink-0 items-center gap-2 rounded-sm px-3 text-xs font-medium ${
                tab === item.id
                  ? 'bg-jade/10 text-ivory'
                  : 'text-muted hover:bg-surface hover:text-ivory'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-sm border border-jade/40 bg-[#0f1816] p-3 text-xs text-jade">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="rounded-sm border border-line bg-[#070D1B] p-8 text-center text-xs text-muted">
          Loading business operations…
        </div>
      ) : tab === 'overview' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="Owner kill switch" description="One action pauses publishing, support sending, and scheduled triggers.">
            <div className="flex items-center justify-between gap-3 rounded-sm border border-line bg-ink p-3">
              <div>
                <div className="text-xs font-medium text-ivory">
                  {killSwitch?.paused ? 'Paused' : 'Running'}
                </div>
                <div className="mt-0.5 text-[11px] text-quiet">
                  Last change: {formatTimestamp(killSwitch?.updated_at)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void toggleKillSwitch()}
                disabled={busy !== null}
                className={`${buttonClass} ${
                  killSwitch?.paused
                    ? 'border-jade/40 bg-jade/20 text-jade'
                    : 'border-rust/40 bg-rust/20 text-rust'
                }`}
              >
                {killSwitch?.paused ? (
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PauseCircle className="h-4 w-4" aria-hidden="true" />
                )}
                {killSwitch?.paused ? 'Resume' : 'Pause all'}
              </button>
            </div>
          </Section>

          <Section title="Daily brief" description="What happened, what needs a decision, and what data is missing.">
            {brief ? (
              <div className="rounded-sm border border-line bg-ink p-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-medium text-ivory">{brief.brief_date}</div>
                  <StatusPill status="measured" />
                </div>
                <p className="mt-2 whitespace-pre-wrap text-xs text-muted">{brief.summary}</p>
                {brief.missing_data.length > 0 && (
                  <p className="mt-2 text-[11px] text-amber">
                    Missing data: {brief.missing_data.join(', ')}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted">No daily brief has been generated yet.</p>
            )}
            <button type="button" onClick={() => void generateBrief()} disabled={busy !== null} className={buttonClass}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              Generate brief
            </button>
          </Section>

          <Section title="Metrics" description="Every number carries a source, window, and quality state.">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[10px] uppercase tracking-wide text-quiet">
                  <tr>
                    <th className="pb-2 pr-3">Metric</th>
                    <th className="pb-2 pr-3">Latest</th>
                    <th className="pb-2 pr-3">Quality</th>
                    <th className="pb-2">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {metrics.map((metric) => (
                    <tr key={metric.definition.metric_id}>
                      <td className="py-2 pr-3">
                        <div className="font-medium text-ivory">{metric.definition.name}</div>
                        <div className="font-mono text-[10px] text-quiet">{metric.definition.key}</div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-ivory">
                        {metric.latest ? `${metric.latest.value} ${metric.definition.unit}` : '—'}
                      </td>
                      <td className="py-2 pr-3">
                        <StatusPill status={metric.status} />
                      </td>
                      <td className="py-2 text-muted">{metric.latest?.source ?? 'No sample'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form onSubmit={(event) => void recordMetric(event)} className="grid gap-2 sm:grid-cols-2">
              <input
                aria-label="Metric key"
                className={inputClass}
                placeholder="Metric key"
                value={metricForm.key}
                onChange={(event) => setMetricForm({ ...metricForm, key: event.target.value })}
                required
              />
              <input
                aria-label="Metric value"
                className={inputClass}
                placeholder="Value"
                type="number"
                step="any"
                value={metricForm.value}
                onChange={(event) => setMetricForm({ ...metricForm, value: event.target.value })}
                required
              />
              <input
                aria-label="Metric source"
                className={inputClass}
                placeholder="Source (required)"
                value={metricForm.source}
                onChange={(event) => setMetricForm({ ...metricForm, source: event.target.value })}
                required
              />
              <select
                aria-label="Metric quality"
                className={inputClass}
                value={metricForm.quality}
                onChange={(event) => setMetricForm({ ...metricForm, quality: event.target.value })}
              >
                <option value="measured">measured</option>
                <option value="estimated">estimated</option>
                <option value="unknown">unknown</option>
                <option value="not-connected">not-connected</option>
              </select>
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Record sample
              </button>
            </form>
          </Section>

          <Section title="Health" description="Unknown and not-connected are never reported as healthy.">
            <div className="space-y-2">
              {healthChecks.map((check) => (
                <div key={check.check_id} className="flex items-center justify-between gap-3 rounded-sm border border-line bg-ink px-3 py-2">
                  <div>
                    <div className="text-xs text-ivory">{check.component}</div>
                    <div className="text-[10px] text-quiet">{check.detail}</div>
                  </div>
                  <StatusPill status={check.status} />
                </div>
              ))}
              {healthChecks.length === 0 && <p className="text-xs text-muted">No health checks recorded.</p>}
              {incidents.length > 0 && (
                <p className="text-[11px] text-rust">{incidents.length} open incident(s).</p>
              )}
            </div>
          </Section>
        </div>
      ) : tab === 'publishing' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="Channels" description="Secrets are stored by vault reference and never shown.">
            <div className="space-y-2">
              {channels.map((channel) => (
                <div key={channel.channel_id} className="flex items-center justify-between gap-3 rounded-sm border border-line bg-ink px-3 py-2">
                  <div>
                    <div className="text-xs text-ivory">{channel.display_name}</div>
                    <div className="text-[10px] text-quiet">
                      {channel.platform} · daily cap {channel.daily_cap}
                    </div>
                  </div>
                  <StatusPill status={channel.status} />
                </div>
              ))}
              {channels.length === 0 && <p className="text-xs text-muted">No channels connected.</p>}
            </div>
            <form onSubmit={(event) => void connectChannel(event)} className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label="Channel platform"
                className={inputClass}
                value={channelForm.platform}
                onChange={(event) =>
                  setChannelForm({ ...channelForm, platform: event.target.value as 'x' | 'youtube' | 'instagram' })
                }
              >
                <option value="x">X</option>
                <option value="youtube">YouTube</option>
                <option value="instagram">Instagram</option>
              </select>
              <input
                aria-label="Channel display name"
                className={inputClass}
                placeholder="Display name"
                value={channelForm.display_name}
                onChange={(event) => setChannelForm({ ...channelForm, display_name: event.target.value })}
                required
              />
              <input
                aria-label="Channel secret key"
                className={inputClass}
                placeholder="Vault secret key"
                value={channelForm.secret_key}
                onChange={(event) => setChannelForm({ ...channelForm, secret_key: event.target.value })}
                required
              />
              <input
                aria-label="Daily cap"
                className={inputClass}
                type="number"
                min="1"
                value={channelForm.daily_cap}
                onChange={(event) => setChannelForm({ ...channelForm, daily_cap: event.target.value })}
              />
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <PlugZap className="h-4 w-4" aria-hidden="true" />
                Connect channel
              </button>
            </form>
          </Section>

          <Section title="Content queue" description="Drafts need approval before any external post.">
            <form onSubmit={(event) => void createContent(event)} className="space-y-2">
              <input
                aria-label="Content title"
                className={inputClass}
                placeholder="Title"
                value={contentForm.title}
                onChange={(event) => setContentForm({ ...contentForm, title: event.target.value })}
                required
              />
              <textarea
                aria-label="Content body"
                className={`${inputClass} min-h-[90px] py-2`}
                placeholder="Post body"
                value={contentForm.body}
                onChange={(event) => setContentForm({ ...contentForm, body: event.target.value })}
                required
              />
              <select
                aria-label="Content channel"
                className={inputClass}
                value={contentForm.channel_id}
                onChange={(event) => setContentForm({ ...contentForm, channel_id: event.target.value })}
              >
                <option value="">No channel</option>
                {channels.map((channel) => (
                  <option key={channel.channel_id} value={channel.channel_id}>
                    {channel.display_name}
                  </option>
                ))}
              </select>
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <Briefcase className="h-4 w-4" aria-hidden="true" />
                Create draft
              </button>
            </form>
            <div className="space-y-2">
              {content.map((item) => (
                <div key={item.content_id} className="rounded-sm border border-line bg-ink p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-ivory">{item.title}</div>
                      <div className="mt-1 line-clamp-2 text-[11px] text-muted">{item.body}</div>
                    </div>
                    <StatusPill status={item.status} />
                  </div>
                  <div className="mt-2 flex gap-2">
                    {item.status === 'draft' && (
                      <button
                        type="button"
                        onClick={() => void approveContent(item)}
                        disabled={busy !== null}
                        className={buttonClass}
                      >
                        Approve
                      </button>
                    )}
                    {item.status === 'approved' && (
                      <button
                        type="button"
                        onClick={() => void publishContent(item)}
                        disabled={busy !== null}
                        className={buttonClass}
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        Publish
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {content.length === 0 && <p className="text-xs text-muted">No content yet.</p>}
            </div>
          </Section>
        </div>
      ) : tab === 'support' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="Ingest a message" description="Refunds, legal, threats, and angry customers always escalate.">
            <form onSubmit={(event) => void ingestSupport(event)} className="space-y-2">
              <select
                aria-label="Support channel"
                className={inputClass}
                value={supportForm.channel}
                onChange={(event) =>
                  setSupportForm({
                    ...supportForm,
                    channel: event.target.value as 'email' | 'x_dm' | 'instagram_dm' | 'manual',
                  })
                }
              >
                <option value="manual">Manual paste-in</option>
                <option value="email">Email</option>
                <option value="x_dm">X DM</option>
                <option value="instagram_dm">Instagram DM</option>
              </select>
              <input
                aria-label="External thread id"
                className={inputClass}
                placeholder="External thread id"
                value={supportForm.external_thread_id}
                onChange={(event) => setSupportForm({ ...supportForm, external_thread_id: event.target.value })}
                required
              />
              <input
                aria-label="Customer reference"
                className={inputClass}
                placeholder="Customer reference"
                value={supportForm.customer_ref}
                onChange={(event) => setSupportForm({ ...supportForm, customer_ref: event.target.value })}
                required
              />
              <input
                aria-label="Subject"
                className={inputClass}
                placeholder="Subject"
                value={supportForm.subject}
                onChange={(event) => setSupportForm({ ...supportForm, subject: event.target.value })}
              />
              <textarea
                aria-label="Customer message"
                className={`${inputClass} min-h-[90px] py-2`}
                placeholder="Customer message"
                value={supportForm.body}
                onChange={(event) => setSupportForm({ ...supportForm, body: event.target.value })}
                required
              />
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <Send className="h-4 w-4" aria-hidden="true" />
                Ingest message
              </button>
            </form>
          </Section>
          <Section title="Threads" description="Drafts are created only when the approved brief answers the question.">
            <div className="space-y-2">
              {threads.map((thread) => (
                <div key={thread.thread_id} className="rounded-sm border border-line bg-ink p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-ivory">{thread.subject}</div>
                      <div className="text-[10px] text-quiet">
                        {thread.channel} · {thread.customer_ref} · intent {thread.intent}
                      </div>
                    </div>
                    <StatusPill status={thread.status} />
                  </div>
                  {thread.sla_due_at && (
                    <div className="mt-1 text-[10px] text-quiet">SLA due {formatTimestamp(thread.sla_due_at)}</div>
                  )}
                </div>
              ))}
              {threads.length === 0 && <p className="text-xs text-muted">No support threads yet.</p>}
            </div>
          </Section>
        </div>
      ) : tab === 'billing' ? (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <Section
              title="Billing intents"
              description="L4 owner-exclusive records. No payment provider is connected and no external charge is executed."
            >
              <div className="overflow-hidden rounded-sm border border-line bg-ink">
                <div className="divide-y divide-line">
                  {billingIntents.map((intent) => {
                    const active = selectedBillingIntent?.intent_id === intent.intent_id;
                    return (
                      <button
                        key={intent.intent_id}
                        type="button"
                        onClick={() => setSelectedBillingId(intent.intent_id)}
                        aria-pressed={active}
                        className={`flex w-full items-start justify-between gap-3 border-l-2 px-3 py-2.5 text-left transition-colors ${
                          active
                            ? 'border-jade bg-surface-2 ring-1 ring-inset ring-jade/25'
                            : 'border-transparent hover:bg-surface-2/60'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block text-xs font-medium text-ivory">
                            {(intent.amount_minor / 100).toFixed(2)} {intent.currency} ·{' '}
                            {intent.vendor}
                          </span>
                          <span className="mt-0.5 block truncate text-[10px] text-muted">
                            {intent.purpose}
                          </span>
                          <span className="mt-1 block font-mono text-[10px] text-quiet">
                            {intent.intent_id} · {formatTimestamp(intent.created_at)}
                          </span>
                        </span>
                        <span className="shrink-0">
                          <StatusPill status={intent.status} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {billingIntents.length === 0 && (
                <p className="text-xs text-muted">No billing intents recorded.</p>
              )}
            </Section>

            {selectedBillingIntent && (
              <aside
                aria-label="Billing intent detail"
                className="rounded-sm border border-line bg-[#070D1B] p-4 sm:p-5 xl:sticky xl:top-24 xl:self-start"
              >
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                  Billing intent detail
                </p>
                <h3 className="mt-1 text-lg font-semibold text-ivory">
                  {(selectedBillingIntent.amount_minor / 100).toFixed(2)}{' '}
                  {selectedBillingIntent.currency}
                </h3>
                <p className="mt-0.5 text-xs text-muted">{selectedBillingIntent.vendor}</p>
                <div className="mt-2">
                  <StatusPill status={selectedBillingIntent.status} />
                </div>

                <dl className="mt-4 space-y-3 border-t border-line pt-4 text-xs">
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Purpose
                    </dt>
                    <dd className="mt-0.5 text-ivory">{selectedBillingIntent.purpose}</dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Intent ID
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-ivory">
                      {selectedBillingIntent.intent_id}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Approval ID
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-ivory">
                      {selectedBillingIntent.approval_id ?? 'Not linked'}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Client request
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-ivory">
                      {selectedBillingIntent.client_request_id ?? 'None'}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Recorded
                    </dt>
                    <dd className="mt-0.5 font-mono text-ivory">
                      {formatTimestamp(selectedBillingIntent.created_at)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Metadata
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-muted">
                      {Object.keys(selectedBillingIntent.metadata).length > 0
                        ? Object.entries(selectedBillingIntent.metadata)
                            .map(([key, value]) => `${key}: ${String(value)}`)
                            .join(' · ')
                        : 'No metadata'}
                    </dd>
                  </div>
                </dl>

                {selectedBillingIntent.status === 'owner_authorized' && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void cancelBillingIntent(selectedBillingIntent.intent_id)}
                    className="mt-4 min-h-[44px] w-full rounded-sm border border-rust/40 bg-[#1d1110] px-3 text-xs font-medium text-rust hover:bg-[#1d1110] disabled:opacity-50"
                  >
                    Cancel intent
                  </button>
                )}
              </aside>
            )}
          </div>

          <Section
            title="Record an owner-authorized intent"
            description="This records intent only. Payment execution stays disabled until the owner binds a provider and passes the L4 gate."
          >
            <form onSubmit={(event) => void createBillingIntent(event)} className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  aria-label="Billing amount"
                  className={inputClass}
                  placeholder="Amount"
                  inputMode="decimal"
                  value={billingForm.amount}
                  onChange={(event) =>
                    setBillingForm({ ...billingForm, amount: event.target.value })
                  }
                  required
                />
                <select
                  aria-label="Billing currency"
                  className={inputClass}
                  value={billingForm.currency}
                  onChange={(event) =>
                    setBillingForm({
                      ...billingForm,
                      currency: event.target.value as 'INR' | 'USD',
                    })
                  }
                >
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                </select>
              </div>
              <input
                aria-label="Billing vendor"
                className={inputClass}
                placeholder="Vendor"
                value={billingForm.vendor}
                onChange={(event) =>
                  setBillingForm({ ...billingForm, vendor: event.target.value })
                }
                required
              />
              <textarea
                aria-label="Billing purpose"
                className={`${inputClass} min-h-[80px] py-2`}
                placeholder="Purpose"
                value={billingForm.purpose}
                onChange={(event) =>
                  setBillingForm({ ...billingForm, purpose: event.target.value })
                }
                required
              />
              <label className="flex items-start gap-2 rounded-sm border border-amber/30 bg-[#1d1810] p-3 text-[11px] text-amber">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={billingForm.confirm}
                  onChange={(event) =>
                    setBillingForm({ ...billingForm, confirm: event.target.checked })
                  }
                />
                <span>
                  I am the authenticated owner and I explicitly confirm this L4 billing intent.
                  No agent can approve it.
                </span>
              </label>
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <Wallet className="h-4 w-4" aria-hidden="true" />
                Record owner-authorized intent
              </button>
            </form>
          </Section>
        </div>
      ) : tab === 'automation' ? (
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="Skills" description="Every learned task becomes an immutable, replay-tested version.">
            <div className="space-y-2">
              {skills.map((skill) => (
                <div key={skill.skill_id} className="flex items-center justify-between gap-2 rounded-sm border border-line bg-ink px-3 py-2">
                  <div>
                    <div className="text-xs text-ivory">{skill.name}</div>
                    <div className="text-[10px] text-quiet">{skill.description}</div>
                  </div>
                  <StatusPill status={skill.status} />
                </div>
              ))}
              {skills.length === 0 && <p className="text-xs text-muted">No skills yet.</p>}
            </div>
            <form onSubmit={(event) => void createSkill(event)} className="grid gap-2 sm:grid-cols-2">
              <input
                aria-label="Skill name"
                className={inputClass}
                placeholder="Skill name"
                value={skillForm.name}
                onChange={(event) => setSkillForm({ ...skillForm, name: event.target.value })}
                required
              />
              <input
                aria-label="Skill description"
                className={inputClass}
                placeholder="Description"
                value={skillForm.description}
                onChange={(event) => setSkillForm({ ...skillForm, description: event.target.value })}
                required
              />
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Create skill
              </button>
            </form>
          </Section>

          <Section title="Triggers" description="Cron and event triggers run while the host is up; the kill switch pauses them.">
            <div className="space-y-2">
              {triggers.map((trigger) => (
                <div key={trigger.trigger_id} className="flex items-center justify-between gap-2 rounded-sm border border-line bg-ink px-3 py-2">
                  <div>
                    <div className="text-xs text-ivory">{trigger.name}</div>
                    <div className="font-mono text-[10px] text-quiet">
                      {trigger.kind === 'cron' ? trigger.cron_expression : trigger.event_type}
                    </div>
                    {trigger.missed_count > 0 && (
                      <div className="text-[10px] text-amber">
                        {trigger.missed_count} missed slot(s)
                        {trigger.last_missed_at ? ` · last ${trigger.last_missed_at}` : ''}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={trigger.enabled ? 'active' : 'revoked'} />
                    <button
                      type="button"
                      onClick={() => void toggleTrigger(trigger)}
                      disabled={busy !== null}
                      className={buttonClass}
                    >
                      {trigger.enabled ? 'Pause' : 'Resume'}
                    </button>
                  </div>
                </div>
              ))}
              {triggers.length === 0 && <p className="text-xs text-muted">No triggers yet.</p>}
            </div>
            <form onSubmit={(event) => void createTrigger(event)} className="space-y-2">
              <input
                aria-label="Trigger name"
                className={inputClass}
                placeholder="Trigger name"
                value={triggerForm.name}
                onChange={(event) => setTriggerForm({ ...triggerForm, name: event.target.value })}
                required
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <select
                  aria-label="Trigger kind"
                  className={inputClass}
                  value={triggerForm.kind}
                  onChange={(event) =>
                    setTriggerForm({ ...triggerForm, kind: event.target.value as 'cron' | 'event' })
                  }
                >
                  <option value="cron">Cron</option>
                  <option value="event">Event</option>
                </select>
                <input
                  aria-label="Cron or event value"
                  className={inputClass}
                  value={triggerForm.kind === 'cron' ? triggerForm.expression : triggerForm.event_type}
                  onChange={(event) =>
                    setTriggerForm(
                      triggerForm.kind === 'cron'
                        ? { ...triggerForm, expression: event.target.value }
                        : { ...triggerForm, event_type: event.target.value },
                    )
                  }
                  required
                />
              </div>
              <select
                aria-label="Trigger action"
                className={inputClass}
                value={triggerForm.handler}
                onChange={(event) =>
                  setTriggerForm({
                    ...triggerForm,
                    handler: event.target.value as
                      | 'generate_daily_brief'
                      | 'run_agent'
                      | 'detect_improvements',
                  })
                }
              >
                <option value="generate_daily_brief">Generate daily brief</option>
                <option value="run_agent">Run agent</option>
                <option value="detect_improvements">Run failure detector</option>
              </select>
              {triggerForm.handler === 'run_agent' && (
                <input
                  aria-label="Trigger agent objective"
                  className={inputClass}
                  placeholder="Agent objective (8-8,000 characters)"
                  minLength={8}
                  maxLength={8000}
                  value={triggerForm.objective}
                  onChange={(event) =>
                    setTriggerForm({ ...triggerForm, objective: event.target.value })
                  }
                  required
                />
              )}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={busy !== null} className={buttonClass}>
                  <Zap className="h-4 w-4" aria-hidden="true" />
                  Create trigger
                </button>
                <button type="button" onClick={() => void tickTriggers()} disabled={busy !== null} className={buttonClass}>
                  Run tick now
                </button>
              </div>
            </form>
          </Section>

          <Section title="Improvements" description="The detector proposes; it never applies a change by itself.">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void detectImprovements()}
                disabled={busy !== null}
                className={buttonClass}
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Run failure detector
              </button>
              <span className="text-[10px] text-quiet">
                Scans failures, retries, rejected approvals, SLA breaches, and failed content.
              </span>
            </div>
            <div className="space-y-2">
              {proposals.map((proposal) => (
                <div key={proposal.proposal_id} className="rounded-sm border border-line bg-ink p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-medium text-ivory">{proposal.title}</div>
                    <StatusPill status={proposal.status} />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">{proposal.problem}</p>
                  <div className="mt-2 flex flex-wrap gap-2 text-[10px] text-quiet">
                    <span className="font-mono">{proposal.change_class}</span>
                    <span>{proposal.risk_level} risk</span>
                    <span>from {proposal.source}</span>
                  </div>
                </div>
              ))}
              {proposals.length === 0 && <p className="text-xs text-muted">No proposals yet.</p>}
            </div>
            <form onSubmit={(event) => void proposeImprovement(event)} className="space-y-2">
              <input
                aria-label="Improvement title"
                className={inputClass}
                placeholder="Title"
                value={improvementForm.title}
                onChange={(event) => setImprovementForm({ ...improvementForm, title: event.target.value })}
                required
              />
              <input
                aria-label="Improvement problem"
                className={inputClass}
                placeholder="Problem"
                value={improvementForm.problem}
                onChange={(event) => setImprovementForm({ ...improvementForm, problem: event.target.value })}
                required
              />
              <input
                aria-label="Proposed change"
                className={inputClass}
                placeholder="Proposed change"
                value={improvementForm.proposed_change}
                onChange={(event) => setImprovementForm({ ...improvementForm, proposed_change: event.target.value })}
                required
              />
              <div className="grid gap-2 sm:grid-cols-3">
                <select
                  aria-label="Improvement risk"
                  className={inputClass}
                  value={improvementForm.risk_level}
                  onChange={(event) =>
                    setImprovementForm({
                      ...improvementForm,
                      risk_level: event.target.value as 'low' | 'medium' | 'high',
                    })
                  }
                >
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                </select>
                <select
                  aria-label="Improvement change class"
                  className={inputClass}
                  value={improvementForm.change_class}
                  onChange={(event) =>
                    setImprovementForm({
                      ...improvementForm,
                      change_class: event.target.value as ImprovementChangeClass,
                    })
                  }
                >
                  {[
                    'prompt',
                    'skill',
                    'cadence',
                    'config',
                    'workflow',
                    'code',
                    'production',
                    'publishing',
                    'money',
                    'credentials',
                    'governance',
                  ].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Improvement evidence"
                  className={inputClass}
                  value={improvementForm.evidence}
                  onChange={(event) => setImprovementForm({ ...improvementForm, evidence: event.target.value })}
                />
              </div>
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                Propose
              </button>
            </form>
          </Section>

          <Section title="MCP servers" description="Owner-registered MCP tools enter the same gateway, policy, approval, and audit path.">
            <div className="space-y-2">
              {mcpServers.map((server) => (
                <div key={server.server_id} className="rounded-sm border border-line bg-ink p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-ivory">{server.name}</div>
                      <div className="truncate font-mono text-[10px] text-quiet">{server.url}</div>
                      <div className="mt-1 text-[10px] text-quiet">
                        {server.tool_count} tool(s){server.has_auth ? ' · vault auth' : ' · no auth'}
                      </div>
                    </div>
                    <StatusPill status={server.enabled ? 'active' : 'revoked'} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void refreshMcp(server.server_id)}
                      disabled={busy !== null}
                      className={buttonClass}
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeMcp(server.server_id)}
                      disabled={busy !== null}
                      className={buttonClass}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
              {mcpServers.length === 0 && <p className="text-xs text-muted">No MCP servers registered.</p>}
            </div>
            <form onSubmit={(event) => void registerMcp(event)} className="space-y-2">
              <input
                aria-label="MCP server name"
                className={inputClass}
                placeholder="Server name"
                value={mcpForm.name}
                onChange={(event) => setMcpForm({ ...mcpForm, name: event.target.value })}
                required
              />
              <input
                aria-label="MCP server URL"
                className={inputClass}
                placeholder="https://mcp.example.com/rpc"
                value={mcpForm.url}
                onChange={(event) => setMcpForm({ ...mcpForm, url: event.target.value })}
                required
              />
              <input
                aria-label="MCP auth secret key"
                className={inputClass}
                placeholder="Vault secret key (optional)"
                value={mcpForm.auth_secret_key}
                onChange={(event) => setMcpForm({ ...mcpForm, auth_secret_key: event.target.value })}
              />
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <ServerCog className="h-4 w-4" aria-hidden="true" />
                Register MCP server
              </button>
            </form>
          </Section>

          <Section title="Connectors" description="Owner chat binding uses a single-use code. Unbound chats are denied.">
            <div className="space-y-2">
              {bindings.map((binding) => (
                <div key={binding.binding_id} className="flex items-center justify-between gap-2 rounded-sm border border-line bg-ink px-3 py-2">
                  <div>
                    <div className="text-xs text-ivory">{binding.connector}</div>
                    <div className="font-mono text-[10px] text-quiet">{binding.external_chat_id}</div>
                  </div>
                  <StatusPill status={binding.status} />
                </div>
              ))}
              {bindings.length === 0 && <p className="text-xs text-muted">No connector bindings yet.</p>}
            </div>
            <form onSubmit={(event) => void issueBinding(event)} className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label="Connector"
                className={inputClass}
                value={connectorForm.connector}
                onChange={(event) =>
                  setConnectorForm({
                    ...connectorForm,
                    connector: event.target.value as 'telegram' | 'discord' | 'voice',
                  })
                }
              >
                <option value="telegram">Telegram</option>
                <option value="discord">Discord</option>
                <option value="voice">Voice</option>
              </select>
              <input
                aria-label="External chat id"
                className={inputClass}
                placeholder="External chat id"
                value={connectorForm.external_chat_id}
                onChange={(event) => setConnectorForm({ ...connectorForm, external_chat_id: event.target.value })}
                required
              />
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <PlugZap className="h-4 w-4" aria-hidden="true" />
                Issue binding code
              </button>
            </form>
          </Section>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
            <Section title="Recent runs" description="Status, step budget, result, and failure reason.">
              <div className="overflow-hidden rounded-sm border border-line bg-ink">
                <div className="divide-y divide-line">
                  {runs.map((run) => {
                    const active = selectedRun?.run_id === run.run_id;
                    return (
                      <button
                        key={run.run_id}
                        type="button"
                        onClick={() => setSelectedRunId(run.run_id)}
                        aria-pressed={active}
                        className={`flex w-full items-start justify-between gap-3 border-l-2 px-3 py-2.5 text-left transition-colors ${
                          active
                            ? 'border-jade bg-surface-2 ring-1 ring-inset ring-jade/25'
                            : 'border-transparent hover:bg-surface-2/60'
                        }`}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-medium text-ivory">
                            {run.objective}
                          </span>
                          <span className="mt-0.5 block font-mono text-[10px] text-muted">
                            {run.agent_id} · {run.current_step}/{run.max_steps} steps
                          </span>
                          <span className="mt-1 block font-mono text-[10px] text-quiet">
                            {run.run_id} · {formatTimestamp(run.created_at)}
                          </span>
                        </span>
                        <span className="shrink-0">
                          <StatusPill status={run.status} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {runs.length === 0 && <p className="text-xs text-muted">No agent runs yet.</p>}
            </Section>

            {selectedRun && (
              <aside
                aria-label="Agent run detail"
                className="rounded-sm border border-line bg-[#070D1B] p-4 sm:p-5 xl:sticky xl:top-24 xl:self-start"
              >
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                  Agent run detail
                </p>
                <h3 className="mt-1 break-words text-lg font-semibold text-ivory">
                  {selectedRun.agent_id}
                </h3>
                <div className="mt-2">
                  <StatusPill status={selectedRun.status} />
                </div>

                <dl className="mt-4 space-y-3 border-t border-line pt-4 text-xs">
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Objective
                    </dt>
                    <dd className="mt-0.5 break-words text-ivory">{selectedRun.objective}</dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Run ID
                    </dt>
                    <dd className="mt-0.5 break-all font-mono text-ivory">{selectedRun.run_id}</dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Step budget
                    </dt>
                    <dd className="mt-0.5 font-mono text-ivory">
                      {selectedRun.current_step}/{selectedRun.max_steps}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Created
                    </dt>
                    <dd className="mt-0.5 font-mono text-ivory">
                      {formatTimestamp(selectedRun.created_at)}
                    </dd>
                  </div>
                </dl>

                {selectedRun.error && (
                  <div className="mt-3 rounded-sm border border-rust/40 bg-[#1d1110] p-2.5 text-xs text-rust">
                    <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-rust/70">
                      {selectedRun.error.code}
                    </p>
                    <p className="mt-1">{selectedRun.error.message}</p>
                  </div>
                )}

                <div className="mt-3 border-t border-line pt-3">
                  <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Result
                  </p>
                  <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-sm border border-line bg-ink p-2.5 font-mono text-[10px] text-muted">
                    {selectedRun.result
                      ? JSON.stringify(selectedRun.result, null, 2)
                      : 'No result recorded.'}
                  </pre>
                </div>
              </aside>
            )}
          </div>

          <Section title="Start an agent run" description="Bounded ReAct run through the tool gateway, policy, and audit.">
            <form onSubmit={(event) => void startRun(event)} className="space-y-2">
              <input
                aria-label="Agent id"
                className={inputClass}
                placeholder="Agent id"
                value={agentForm.agent_id}
                onChange={(event) => setAgentForm({ ...agentForm, agent_id: event.target.value })}
                required
              />
              <textarea
                aria-label="Agent objective"
                className={`${inputClass} min-h-[100px] py-2`}
                placeholder="What should the agent accomplish?"
                value={agentForm.objective}
                onChange={(event) => setAgentForm({ ...agentForm, objective: event.target.value })}
                required
              />
              <button type="submit" disabled={busy !== null} className={buttonClass}>
                <Bot className="h-4 w-4" aria-hidden="true" />
                Start run
              </button>
            </form>
          </Section>
        </div>
      )}
    </div>
  );
}
