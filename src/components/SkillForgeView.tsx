import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Check, ChevronRight, CircleHelp, Code2, GitBranch, Plus, RefreshCw, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { ApiError, controlPlaneApi } from '../api/client.ts';
import type { ManagedAgentItem, SkillDetailsItem, SkillItem } from '../types/controlPlane.ts';

const inputClass = 'w-full min-h-[42px] rounded-xl border border-line-strong bg-ink px-3 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none';
const buttonClass = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-line-strong px-3.5 text-xs font-medium text-ivory transition-colors hover:border-jade/60 hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50';
const primaryClass = 'inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-jade/40 bg-jade/10 px-3.5 text-xs font-medium text-ivory transition-colors hover:bg-jade/20 disabled:cursor-not-allowed disabled:opacity-50';

function statusTone(status: string): string {
  if (['healthy', 'enabled', 'approved', 'passed', 'valid'].includes(status)) return 'border-jade/35 bg-jade/10 text-jade';
  if (['unhealthy', 'failed', 'invalid', 'quarantined', 'denied', 'revoked'].includes(status)) return 'border-rust/35 bg-rust/10 text-rust';
  if (['draft', 'pending', 'requested', 'tested', 'validated'].includes(status)) return 'border-amber/35 bg-amber/10 text-amber';
  return 'border-line bg-surface text-muted';
}

function Status({ value }: { value: string }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] capitalize ${statusTone(value)}`}>{value.replaceAll('_', ' ')}</span>;
}

function prettyDate(value?: string | null): string {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function parseJsonField<T>(value: string, label: string): T {
  try { return JSON.parse(value) as T; }
  catch { throw new Error(`${label} must contain valid JSON.`); }
}

export function SkillForgeView({ agents }: { agents: ManagedAgentItem[] }) {
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<SkillDetailsItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showVersion, setShowVersion] = useState(false);
  const [assignmentAgent, setAssignmentAgent] = useState('');
  const [benchmarkCases, setBenchmarkCases] = useState('[\n  { \"case_id\": \"baseline\", \"input\": {} }\n]');
  const [createForm, setCreateForm] = useState({ name: '', description: '', category: 'general', risk_level: 'low', min_autonomy: 'L1', supported_tasks: '', required_tools: '', required_models: '', required_permissions: '', compatible_agents: '', compatible_departments: '' });
  const [versionForm, setVersionForm] = useState({
    input_schema: '{\n  "type": "object",\n  "properties": {},\n  "additionalProperties": false\n}',
    steps: '[\n  { "tool": "registered_tool_id", "args": {} }\n]',
    assertions: '[]',
    replay_input: '{}',
    change_record: 'Initial TEJAURA skill version',
  });


  const refresh = useCallback(async (preferredId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await controlPlaneApi.listSkills();
      setSkills(result.data.skills);
      const nextId = preferredId ?? selectedId;
      const resolvedId = result.data.skills.some((skill) => skill.skill_id === nextId)
        ? nextId
        : result.data.skills[0]?.skill_id ?? '';
      setSelectedId(resolvedId);
      if (resolvedId) {
        const details = await controlPlaneApi.getSkill(resolvedId);
        setDetail(details.data);
      } else setDetail(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the skill library.');
    } finally { setLoading(false); }
  }, [selectedId]);

  useEffect(() => { void refresh(); }, []);

  const refreshDetail = useCallback(async (skillId = selectedId) => {
    if (!skillId) return;
    const [listResult, detailResult] = await Promise.all([
      controlPlaneApi.listSkills(),
      controlPlaneApi.getSkill(skillId),
    ]);
    setSkills(listResult.data.skills);
    setDetail(detailResult.data);
    setSelectedId(skillId);
  }, [selectedId]);

  async function perform(label: string, action: () => Promise<unknown>, success: string) {
    setBusy(label); setError(null); setNotice(null);
    try {
      await action();
      await refreshDetail();
      setNotice(success);
    } catch (err) {
      const prefix = err instanceof ApiError ? `${err.code}: ` : '';
      setError(`${prefix}${err instanceof Error ? err.message : 'The action failed.'}`);
    } finally { setBusy(null); }
  }

  async function createSkill(event: FormEvent) {
    event.preventDefault(); setBusy('create'); setError(null); setNotice(null);
    try {
      const result = await controlPlaneApi.createSkill({
        name: createForm.name,
        description: createForm.description,
        category: createForm.category,
        risk_level: createForm.risk_level,
        supported_tasks: createForm.supported_tasks.split(/[\n,]/).map((item) => item.trim()).filter(Boolean),
        required_tools: createForm.required_tools.split(/[\n,]/).map((item) => item.trim()).filter(Boolean),
        required_models: createForm.required_models.split(/[\n,]/).map((item) => item.trim()).filter(Boolean),
        required_permissions: createForm.required_permissions.split(/[\n,]/).map((item) => item.trim()).filter(Boolean),
        compatible_agents: createForm.compatible_agents.split(/[\n,]/).map((item) => item.trim()).filter(Boolean),
        compatible_departments: createForm.compatible_departments.split(/[\n,]/).map((item) => item.trim()).filter(Boolean),
        min_autonomy: createForm.min_autonomy,
        source: 'owner',
      });
      setShowCreate(false);
      setCreateForm({ name: '', description: '', category: 'general', risk_level: 'low', min_autonomy: 'L1', supported_tasks: '', required_tools: '', required_models: '', required_permissions: '', compatible_agents: '', compatible_departments: '' });
      await refresh(result.data.skill.skill_id);
      setNotice('Skill registered as a draft. Publish and test a version before approving or enabling it.');
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Could not register skill.');
    } finally { setBusy(null); }
  }

  async function publishVersion(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    setBusy('publish'); setError(null); setNotice(null);
    try {
      const inputSchema = parseJsonField<Record<string, unknown>>(versionForm.input_schema, 'Input schema');
      const steps = parseJsonField<Array<{ tool: string; args: Record<string, unknown> }>>(versionForm.steps, 'Steps');
      const assertions = parseJsonField<Array<Record<string, unknown>>>(versionForm.assertions, 'Assertions');
      const replayInput = parseJsonField<Record<string, unknown>>(versionForm.replay_input, 'Replay input');
      await controlPlaneApi.publishSkillVersion(selectedId, {
        input_schema: inputSchema,
        steps,
        assertions,
        replay_input: replayInput,
        change_record: versionForm.change_record,
      });
      setShowVersion(false);
      await refreshDetail();
      setNotice('Immutable version published. Run validation and replay before owner approval.');
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Could not publish version.');
    } finally { setBusy(null); }
  }

  async function validateAndReplay() {
    if (!detail) return;
    const latest = detail.versions[0];
    if (!latest) return;
    setBusy('checks'); setError(null); setNotice(null);
    try {
      await controlPlaneApi.validateSkill(detail.skill.skill_id, latest.version);
      await controlPlaneApi.replaySkillVersion(detail.skill.skill_id, latest.version, latest.replay_input ?? {});
      await refreshDetail();
      setNotice('Validation and replay completed. Review the recorded results before approving.');
    } catch (err) {
      await refreshDetail().catch(() => undefined);
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Skill checks failed.');
    } finally { setBusy(null); }
  }

  async function runBenchmark() {
    if (!detail?.versions[0]) return;
    setBusy('benchmark'); setError(null); setNotice(null);
    try {
      const cases = parseJsonField<Array<{ case_id: string; input: Record<string, unknown>; expect_success?: boolean; assertions?: Array<Record<string, unknown>> }>>(benchmarkCases, 'Benchmark cases');
      await controlPlaneApi.benchmarkSkill(detail.skill.skill_id, detail.versions[0].version, cases);
      await refreshDetail();
      setNotice('Benchmark completed. Review its recorded case evidence.');
    } catch (err) {
      await refreshDetail().catch(() => undefined);
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : 'Benchmark failed.');
    } finally { setBusy(null); }
  }

  async function requestAssignment(event: FormEvent) {
    event.preventDefault();
    if (!detail || !assignmentAgent) return;
    await perform('assign', () => controlPlaneApi.requestSkillAssignment(detail.skill.skill_id, assignmentAgent), 'Assignment request created. Approve it below to grant the skill to that agent.');
    setAssignmentAgent('');
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.18em] text-jade"><Sparkles className="h-3.5 w-3.5" /> TEJAURA / FORGE</div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ivory sm:text-3xl">Skill Forge</h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">Build reusable capabilities once, test them, then assign them to the agents you approve.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className={buttonClass} onClick={() => void refresh()} disabled={loading || busy !== null}><RefreshCw className="h-3.5 w-3.5" /> Refresh</button>
          <button type="button" className={primaryClass} onClick={() => setShowCreate((value) => !value)}><Plus className="h-3.5 w-3.5" /> New skill</button>
        </div>
      </header>

      {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-rust/35 bg-rust/5 p-3 text-sm text-rust"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div>}
      {notice && <div role="status" className="flex items-start gap-2 rounded-xl border border-jade/35 bg-jade/5 p-3 text-sm text-jade"><Check className="mt-0.5 h-4 w-4 shrink-0" /><span>{notice}</span></div>}

      {showCreate && <form onSubmit={(event) => void createSkill(event)} className="rounded-2xl border border-line bg-surface/50 p-4 sm:p-5">
        <div className="mb-4"><h2 className="font-medium text-ivory">Create a skill</h2><p className="mt-1 text-xs leading-5 text-muted">This only registers a draft. It does not give an agent permission to execute anything.</p></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">Skill name (lowercase slug)<input className={`${inputClass} mt-1.5`} value={createForm.name} onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })} placeholder="market-research" required minLength={2} maxLength={64} /></label>
          <label className="text-xs text-muted">Category<select className={`${inputClass} mt-1.5`} value={createForm.category} onChange={(event) => setCreateForm({ ...createForm, category: event.target.value })}>{['research','content','engineering','design','analytics','support','security','operations','general'].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="text-xs text-muted sm:col-span-2">Description<input className={`${inputClass} mt-1.5`} value={createForm.description} onChange={(event) => setCreateForm({ ...createForm, description: event.target.value })} placeholder="What this capability should do" maxLength={500} /></label>
          <label className="text-xs text-muted">Risk level<select className={`${inputClass} mt-1.5`} value={createForm.risk_level} onChange={(event) => setCreateForm({ ...createForm, risk_level: event.target.value })}>{['low','medium','high','critical'].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="text-xs text-muted">Minimum autonomy<select className={`${inputClass} mt-1.5`} value={createForm.min_autonomy} onChange={(event) => setCreateForm({ ...createForm, min_autonomy: event.target.value })}>{['L0','L1','L2','L3'].map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className="text-xs text-muted">Supported task types<input className={`${inputClass} mt-1.5`} value={createForm.supported_tasks} onChange={(event) => setCreateForm({ ...createForm, supported_tasks: event.target.value })} placeholder="research, summarise" /></label>
          <label className="text-xs text-muted">Required tool IDs<input className={`${inputClass} mt-1.5`} value={createForm.required_tools} onChange={(event) => setCreateForm({ ...createForm, required_tools: event.target.value })} placeholder="registered_tool_id, another_tool" /></label>
          <label className="text-xs text-muted">Required model IDs<input className={`${inputClass} mt-1.5`} value={createForm.required_models} onChange={(event) => setCreateForm({ ...createForm, required_models: event.target.value })} placeholder="local-model-id" /></label>
          <label className="text-xs text-muted">Required permissions<input className={`${inputClass} mt-1.5`} value={createForm.required_permissions} onChange={(event) => setCreateForm({ ...createForm, required_permissions: event.target.value })} placeholder="agent:plan" /></label>
          <label className="text-xs text-muted">Compatible agent IDs<input className={`${inputClass} mt-1.5`} value={createForm.compatible_agents} onChange={(event) => setCreateForm({ ...createForm, compatible_agents: event.target.value })} placeholder="Leave blank for compatibility checks only" /></label>
          <label className="text-xs text-muted">Compatible department IDs<input className={`${inputClass} mt-1.5`} value={createForm.compatible_departments} onChange={(event) => setCreateForm({ ...createForm, compatible_departments: event.target.value })} placeholder="engineering, research" /></label>
          <p className="text-[11px] leading-5 text-muted sm:col-span-2">Enter comma-separated or one-per-line IDs. TEJAURA still checks each agent’s actual tool allowlist, permission ceiling, model availability and autonomy limit before assigning or executing a skill.</p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy !== null}>{busy === 'create' ? 'Creating…' : 'Register draft'}</button><button type="button" className={buttonClass} onClick={() => setShowCreate(false)}>Cancel</button></div>
      </form>}

      <div className="grid gap-4 lg:grid-cols-[minmax(240px,0.75fr)_minmax(0,1.7fr)]">
        <section className="rounded-2xl border border-line bg-surface/35 p-3 sm:p-4">
          <div className="flex items-center justify-between px-1 pb-3"><div><h2 className="text-sm font-medium text-ivory">Your skills</h2><p className="mt-0.5 text-[11px] text-muted">{skills.length} registered</p></div><Code2 className="h-4 w-4 text-quiet" /></div>
          {loading ? <p className="px-1 py-4 text-xs text-muted">Loading skills…</p> : skills.length === 0 ? <div className="rounded-xl border border-dashed border-line p-4"><p className="text-sm text-ivory">No skills yet</p><p className="mt-1 text-xs leading-5 text-muted">Register a reusable capability to begin building the TEJAURA skill library.</p></div> : <div className="space-y-1">{skills.map((skill) => <button type="button" key={skill.skill_id} onClick={() => { setSelectedId(skill.skill_id); void refreshDetail(skill.skill_id).catch((err) => setError(err instanceof Error ? err.message : 'Could not open skill.')); }} className={`w-full rounded-xl p-3 text-left transition-colors ${selectedId === skill.skill_id ? 'bg-jade/10 ring-1 ring-jade/30' : 'hover:bg-surface'}`}>
            <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-medium text-ivory">{skill.name}</span><ChevronRight className="h-3.5 w-3.5 shrink-0 text-quiet" /></div><p className="mt-1 line-clamp-2 text-xs leading-5 text-muted">{skill.description || 'No description'}</p><div className="mt-2 flex flex-wrap items-center gap-2"><Status value={skill.lifecycle_state ?? skill.status} /><span className="text-[10px] text-quiet">{skill.category ?? 'general'}</span></div>
          </button>)}</div>}
        </section>

        <section className="min-w-0 rounded-2xl border border-line bg-surface/35 p-4 sm:p-5">
          {!detail ? <div className="grid min-h-64 place-items-center text-center"><div><CircleHelp className="mx-auto h-7 w-7 text-quiet" /><p className="mt-3 text-sm text-ivory">Select a skill to inspect it</p><p className="mt-1 text-xs text-muted">Its version history, checks and agent access will appear here.</p></div></div> : <>
            <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="break-words text-lg font-semibold text-ivory">{detail.skill.name}</h2><p className="mt-1 max-w-xl text-xs leading-5 text-muted">{detail.skill.description || 'No description supplied.'}</p><div className="mt-3 flex flex-wrap gap-2"><Status value={detail.skill.lifecycle_state} /><Status value={detail.skill.validation_status} /><Status value={detail.skill.benchmark_status} /></div></div><div className="flex flex-wrap gap-2">{!['deprecated', 'archived'].includes(detail.skill.lifecycle_state) ? <button type="button" className={primaryClass} onClick={() => setShowVersion((value) => !value)}><Plus className="h-3.5 w-3.5" /> Publish version</button> : null}
              {detail.versions[0] && (detail.versions[0].replay_status !== 'passed' || detail.versions[0].validation_status !== 'valid') && <button type="button" className={buttonClass} onClick={() => void validateAndReplay()} disabled={busy !== null}>{busy === 'checks' ? 'Checking…' : 'Validate & replay'}</button>}
              {detail.versions[0]?.replay_status === 'passed' && detail.versions[0]?.validation_status === 'valid' && detail.skill.active_version !== detail.versions[0].version ? <button type="button" className={primaryClass} onClick={() => void perform('approve', () => controlPlaneApi.approveSkill(detail.skill.skill_id, detail.versions[0].version), `Version ${detail.versions[0].version} approved by the owner.`)} disabled={busy !== null}>Approve version</button> : null}
              {detail.skill.lifecycle_state === 'approved' ? <button type="button" className={primaryClass} onClick={() => void perform('enable', () => controlPlaneApi.enableSkill(detail.skill.skill_id), 'Skill enabled.')} disabled={busy !== null}>Enable</button> : null}
              {detail.skill.lifecycle_state === 'enabled' ? <button type="button" className={buttonClass} onClick={() => void perform('disable', () => controlPlaneApi.disableSkill(detail.skill.skill_id, 'Disabled from Skill Forge by owner.'), 'Skill disabled.')} disabled={busy !== null}>Disable</button> : null}
            </div></div>

            {showVersion && <form onSubmit={(event) => void publishVersion(event)} className="mt-5 rounded-xl border border-line bg-ink/60 p-3 sm:p-4"><div className="mb-3"><h3 className="text-sm font-medium text-ivory">Publish immutable version</h3><p className="mt-1 text-xs leading-5 text-muted">Add a registered tool step and safe replay input. The version remains non-runnable until checks and owner approval pass.</p></div><div className="grid gap-3 md:grid-cols-2">
              <label className="text-xs text-muted">Input schema (JSON)<textarea className={`${inputClass} mt-1.5 min-h-32 rounded-lg py-2 font-mono text-[11px]`} value={versionForm.input_schema} onChange={(event) => setVersionForm({ ...versionForm, input_schema: event.target.value })} /></label>
              <label className="text-xs text-muted">Steps (JSON)<textarea className={`${inputClass} mt-1.5 min-h-32 rounded-lg py-2 font-mono text-[11px]`} value={versionForm.steps} onChange={(event) => setVersionForm({ ...versionForm, steps: event.target.value })} /></label>
              <label className="text-xs text-muted">Replay input (JSON)<textarea className={`${inputClass} mt-1.5 min-h-24 rounded-lg py-2 font-mono text-[11px]`} value={versionForm.replay_input} onChange={(event) => setVersionForm({ ...versionForm, replay_input: event.target.value })} /></label>
              <label className="text-xs text-muted">Assertions (JSON)<textarea className={`${inputClass} mt-1.5 min-h-24 rounded-lg py-2 font-mono text-[11px]`} value={versionForm.assertions} onChange={(event) => setVersionForm({ ...versionForm, assertions: event.target.value })} /></label>
              <label className="text-xs text-muted md:col-span-2">Change note<input className={`${inputClass} mt-1.5`} value={versionForm.change_record} onChange={(event) => setVersionForm({ ...versionForm, change_record: event.target.value })} maxLength={1000} /></label>
            </div><div className="mt-3 flex flex-wrap gap-2"><button type="submit" className={primaryClass} disabled={busy !== null}>{busy === 'publish' ? 'Publishing…' : 'Publish version'}</button><button type="button" className={buttonClass} onClick={() => setShowVersion(false)}>Cancel</button></div></form>}

            <div className="mt-5 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-line p-3"><p className="text-[10px] uppercase tracking-wider text-quiet">Active version</p><p className="mt-1 text-lg font-semibold text-ivory">{detail.skill.active_version ? `v${detail.skill.active_version}` : '—'}</p></div><div className="rounded-xl border border-line p-3"><p className="text-[10px] uppercase tracking-wider text-quiet">Versions</p><p className="mt-1 text-lg font-semibold text-ivory">{detail.versions.length}</p></div><div className="rounded-xl border border-line p-3"><p className="text-[10px] uppercase tracking-wider text-quiet">Agent assignments</p><p className="mt-1 text-lg font-semibold text-ivory">{detail.assignments.filter((item) => item.status === 'approved').length}</p></div></div>

            <div className="mt-5"><div className="mb-2 flex items-center gap-2"><GitBranch className="h-4 w-4 text-quiet" /><h3 className="text-sm font-medium text-ivory">Version history</h3></div>{detail.versions.length === 0 ? <p className="rounded-xl border border-dashed border-line p-3 text-xs text-muted">No versions published yet.</p> : <div className="space-y-2">{detail.versions.map((version) => <div key={version.version_id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3"><div><p className="text-xs font-medium text-ivory">Version {version.version}</p><p className="mt-1 text-[10px] text-quiet">{prettyDate(version.created_at)}</p></div><div className="flex flex-wrap gap-1.5"><Status value={version.validation_status} /><Status value={version.replay_status} /></div></div>)}</div>}</div>

            {['high', 'critical'].includes(detail.skill.risk_level) && detail.versions[0]?.replay_status === 'passed' && detail.versions[0]?.benchmark_status !== 'passed' && <div className="mt-5 rounded-xl border border-amber/30 bg-amber/5 p-3"><h3 className="text-sm font-medium text-ivory">Risk benchmark required</h3><p className="mt-1 text-xs leading-5 text-muted">High and critical risk skills need passing benchmark cases before owner approval. Use realistic, non-production test inputs.</p><label className="mt-3 block text-xs text-muted">Benchmark cases (JSON)<textarea className={`${inputClass} mt-1.5 min-h-28 rounded-lg py-2 font-mono text-[11px]`} value={benchmarkCases} onChange={(event) => setBenchmarkCases(event.target.value)} /></label><button type="button" className={`${primaryClass} mt-3`} onClick={() => void runBenchmark()} disabled={busy !== null}>{busy === 'benchmark' ? 'Benchmarking…' : 'Run benchmark'}</button></div>}

            <div className="mt-5"><h3 className="mb-2 text-sm font-medium text-ivory">Benchmark evidence</h3>{detail.benchmarks.length === 0 ? <p className="rounded-xl border border-dashed border-line p-3 text-xs text-muted">No benchmark evidence recorded.</p> : <div className="space-y-2">{detail.benchmarks.slice(0, 8).map((benchmark, index) => <div key={String(benchmark.result_id ?? index)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2"><div><p className="text-xs text-ivory">{String(benchmark.case_id ?? `Case ${index + 1}`)}</p><p className="mt-1 text-[10px] text-quiet">Version {String(benchmark.version ?? '—')} · {prettyDate(typeof benchmark.created_at === 'string' ? benchmark.created_at : null)}</p></div><Status value={benchmark.passed === true ? 'passed' : 'failed'} /></div>)}</div>}</div>

            <div className="mt-5 rounded-xl border border-line p-3"><div className="mb-3 flex items-center gap-2"><Users className="h-4 w-4 text-quiet" /><h3 className="text-sm font-medium text-ivory">Agent access</h3></div>{['approved', 'enabled'].includes(detail.skill.lifecycle_state) ? <form onSubmit={(event) => void requestAssignment(event)} className="flex flex-col gap-2 sm:flex-row"><select className={inputClass} value={assignmentAgent} onChange={(event) => setAssignmentAgent(event.target.value)} required><option value="">Choose an agent</option>{agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {agent.id}</option>)}</select><button className={buttonClass} type="submit" disabled={!assignmentAgent || busy !== null}>Request assignment</button></form> : <p className="rounded-lg bg-ink/50 p-2 text-[11px] text-muted">Approve the skill before requesting agent assignments.</p>}{detail.assignments.length === 0 ? <p className="mt-3 text-xs text-muted">No agent access requests.</p> : <div className="mt-3 space-y-2">{detail.assignments.map((assignment) => <div key={assignment.assignment_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink/50 px-3 py-2"><div className="min-w-0"><p className="truncate text-xs text-ivory">{agents.find((agent) => agent.id === assignment.agent_id)?.name ?? assignment.agent_id}</p><p className="text-[10px] text-quiet">{assignment.agent_id}</p></div><div className="flex items-center gap-2"><Status value={assignment.status} />{assignment.status === 'approved' && <button type="button" className="text-[10px] text-rust hover:underline" onClick={() => void perform('assignment', () => controlPlaneApi.decideSkillAssignment(assignment.assignment_id, 'revoked'), 'Agent assignment revoked.')} disabled={busy !== null}>Revoke</button>}{assignment.status === 'requested' && <><button type="button" className="text-[10px] text-jade hover:underline" onClick={() => void perform('assignment', () => controlPlaneApi.decideSkillAssignment(assignment.assignment_id, 'approved'), 'Agent assignment approved.')} disabled={busy !== null}>Approve</button><button type="button" className="text-[10px] text-rust hover:underline" onClick={() => void perform('assignment', () => controlPlaneApi.decideSkillAssignment(assignment.assignment_id, 'denied'), 'Agent assignment denied.')} disabled={busy !== null}>Deny</button></>}</div></div>)}</div>}</div>

            <div className="mt-5 grid gap-4 md:grid-cols-2"><div><h3 className="mb-2 text-sm font-medium text-ivory">Recent runs</h3>{detail.runs.slice(0, 5).length === 0 ? <p className="text-xs text-muted">No run evidence recorded.</p> : detail.runs.slice(0, 5).map((run) => <div key={run.run_id} className="border-b border-line py-2 text-xs"><div className="flex justify-between gap-2"><span className="text-ivory">{run.detail}</span><Status value={run.status} /></div><p className="mt-1 text-[10px] text-quiet">{prettyDate(run.created_at)}</p></div>)}</div><div><h3 className="mb-2 text-sm font-medium text-ivory">Change history</h3>{detail.changes.slice(0, 5).length === 0 ? <p className="text-xs text-muted">No changes recorded.</p> : detail.changes.slice(0, 5).map((change) => <div key={change.change_id} className="border-b border-line py-2 text-xs"><p className="text-ivory">{change.change_record}</p><p className="mt-1 text-[10px] text-quiet">{change.change_type} · {prettyDate(change.created_at)}</p></div>)}</div></div>

            <div className="mt-5 flex items-start gap-2 rounded-xl border border-line bg-ink/40 p-3 text-[11px] leading-5 text-muted"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-jade" /><p>Owner approval remains mandatory. Skill enablement does not bypass agent permissions, tool allowlists, model availability, autonomy limits or project scope. High and critical risk skills also require passing benchmark evidence.</p></div>
            <p className="mt-3 text-[10px] text-quiet">Created {prettyDate(detail.skill.created_at)} · Last updated {prettyDate(detail.skill.updated_at)}</p>
          </>}
        </section>
      </div>
    </div>
  );
}
