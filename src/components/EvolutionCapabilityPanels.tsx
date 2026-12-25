import { useEffect, useState } from 'react';
import { Activity, FlaskConical, Plus, RotateCcw, ShieldCheck } from 'lucide-react';

import { controlPlaneApi } from '../api/client';
import type {
  EvolutionAgentVersionItem,
  EvolutionCapabilityCategoryItem,
  EvolutionCapabilityDetailItem,
  EvolutionCapabilityItem,
  EvolutionCapabilityVersionItem,
  EvolutionModelPerformanceItem,
} from '../types/controlPlane';

const inputClass =
  'min-h-[36px] w-full border border-line bg-surface px-3 py-2 text-xs text-ivory outline-none placeholder:text-quiet focus:border-jade/60';

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">{label}</span>
      <span className="mt-1 block">{children}</span>
      {hint && <span className="mt-1 block text-[10px] leading-relaxed text-quiet">{hint}</span>}
    </label>
  );
}

function statusClasses(status: string): string {
  if (status === 'active' || status === 'healthy' || status === 'benchmarked') {
    return 'border-jade/40 bg-[#0f1816] text-jade';
  }
  if (status === 'failing' || status === 'retired') {
    return 'border-rust/40 bg-[#1d1110] text-rust';
  }
  if (
    status === 'proposed' ||
    status === 'experimental' ||
    status === 'degraded' ||
    status === 'draft' ||
    status === 'approved'
  ) {
    return 'border-amber/40 bg-[#1c1810] text-amber';
  }
  return 'border-line bg-surface text-muted';
}

function percent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'unknown';
  return `${Math.round(value * 1000) / 10}%`;
}

function parseObject(value: string): Record<string, unknown> {
  const parsed = JSON.parse(value) as unknown;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Definition must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'The request failed.';
}

function CapabilityDetail({
  detail,
  busy,
  versionDefinition,
  benchmarkScore,
  benchmarkSampleSize,
  onVersionDefinition,
  onBenchmarkScore,
  onBenchmarkSampleSize,
  onAddVersion,
  onPromote,
}: {
  detail: EvolutionCapabilityDetailItem;
  busy: string | null;
  versionDefinition: string;
  benchmarkScore: string;
  benchmarkSampleSize: string;
  onVersionDefinition: (value: string) => void;
  onBenchmarkScore: (value: string) => void;
  onBenchmarkSampleSize: (value: string) => void;
  onAddVersion: () => void;
  onPromote: (version: EvolutionCapabilityVersionItem) => void;
}) {
  const { capability, versions } = detail;
  return (
    <div className="border border-line bg-graphite" aria-label="Capability detail">
      <div className="border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
              {capability.category}
            </p>
            <h2 className="mt-1 text-sm font-medium text-ivory">{capability.name}</h2>
            <p className="mt-1 font-mono text-[9px] text-quiet">{capability.key}</p>
          </div>
          <span className={`border px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(capability.status)}`}>
            {capability.status}
          </span>
        </div>
      </div>
      <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2">
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Health</p>
          <p className={`mt-1 inline-flex border px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(capability.health)}`}>
            {capability.health}
          </p>
        </div>
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Active version</p>
          <p className="mt-1 text-xs text-ivory">v{capability.version}</p>
        </div>
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Reliability</p>
          <p className="mt-1 text-xs text-ivory">{percent(capability.reliability)}</p>
        </div>
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Last verified</p>
          <p className="mt-1 text-xs text-ivory">{capability.last_verified_at ?? 'not measured'}</p>
        </div>
        <div className="sm:col-span-2">
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Permissions</p>
          <p className="mt-1 text-xs text-muted">
            {capability.permissions.length > 0 ? capability.permissions.join(', ') : 'none declared'}
          </p>
        </div>
      </div>
      <div className="border-b border-line p-4">
        <h3 className="text-sm font-medium text-ivory">Versions</h3>
        <div className="mt-3 space-y-2">
          {versions.map((version) => (
            <div key={version.version_id} className="border border-line bg-surface p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] text-ivory">v{version.version}</span>
                  <span className={`border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(version.status)}`}>
                    {version.status}
                  </span>
                </div>
                {(version.status === 'benchmarked' || version.status === 'approved') && (
                  <button
                    type="button"
                    onClick={() => onPromote(version)}
                    disabled={busy !== null}
                    className="inline-flex min-h-[30px] items-center gap-1.5 border border-jade/50 bg-jade/10 px-2 text-[10px] font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    Promote
                  </button>
                )}
              </div>
              <p className="mt-1 font-mono text-[9px] text-quiet">
                score {percent(version.benchmark_score)} · samples {version.benchmark_sample_size ?? 'none'}
                {version.benchmark_measured_at ? ` · ${version.benchmark_measured_at}` : ''}
              </p>
              <pre className="mt-2 max-h-40 overflow-auto border border-line bg-graphite p-2 text-[10px] leading-relaxed text-muted">
                {JSON.stringify(version.definition, null, 2)}
              </pre>
            </div>
          ))}
        </div>
      </div>
      <div className="p-4" aria-label="New capability version">
        <h3 className="text-sm font-medium text-ivory">New version</h3>
        <p className="mt-1 text-[10px] leading-relaxed text-muted">
          Promotion requires a measured benchmark score of at least 0.8 and at least 3 samples.
        </p>
        <div className="mt-3 space-y-3">
          <Field label="Definition JSON">
            <textarea
              aria-label="Capability version definition"
              rows={4}
              className={inputClass}
              value={versionDefinition}
              onChange={(event) => onVersionDefinition(event.target.value)}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Benchmark score" hint="0 to 1. Leave blank for a draft.">
              <input
                aria-label="Capability benchmark score"
                className={inputClass}
                value={benchmarkScore}
                onChange={(event) => onBenchmarkScore(event.target.value)}
              />
            </Field>
            <Field label="Benchmark samples" hint="Required when a score is present.">
              <input
                aria-label="Capability benchmark samples"
                className={inputClass}
                value={benchmarkSampleSize}
                onChange={(event) => onBenchmarkSampleSize(event.target.value)}
              />
            </Field>
          </div>
          <button
            type="button"
            onClick={onAddVersion}
            disabled={busy !== null}
            className="inline-flex min-h-[36px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            {busy === 'version' ? 'Adding…' : 'Add version'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EvolutionCapabilityPanel() {
  const [capabilities, setCapabilities] = useState<EvolutionCapabilityItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EvolutionCapabilityDetailItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    key: '',
    name: '',
    category: 'workflow' as EvolutionCapabilityCategoryItem,
    permissions: '',
    cost_basis: '',
    definition: '{}',
  });
  const [versionDefinition, setVersionDefinition] = useState('{}');
  const [benchmarkScore, setBenchmarkScore] = useState('');
  const [benchmarkSampleSize, setBenchmarkSampleSize] = useState('');

  async function refresh(preferredId?: string) {
    setLoading(true);
    setError(null);
    try {
      const response = await controlPlaneApi.listEvolutionCapabilities();
      setCapabilities(response.data.capabilities);
      const nextId =
        preferredId ??
        selectedId ??
        response.data.capabilities[0]?.capability_id ??
        null;
      setSelectedId(nextId);
      if (nextId) {
        const nextDetail = await controlPlaneApi.getEvolutionCapability(nextId);
        setDetail(nextDetail.data);
      } else {
        setDetail(null);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // The initial load intentionally runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function selectCapability(capabilityId: string) {
    setSelectedId(capabilityId);
    setError(null);
    try {
      const response = await controlPlaneApi.getEvolutionCapability(capabilityId);
      setDetail(response.data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function registerCapability() {
    setBusy('register');
    setError(null);
    try {
      const definition = parseObject(form.definition);
      const response = await controlPlaneApi.registerEvolutionCapability({
        key: form.key,
        name: form.name,
        category: form.category,
        permissions: form.permissions
          .split(',')
          .map((permission) => permission.trim())
          .filter(Boolean),
        cost_basis: form.cost_basis || undefined,
        definition,
      });
      setShowForm(false);
      setForm({
        key: '',
        name: '',
        category: 'workflow',
        permissions: '',
        cost_basis: '',
        definition: '{}',
      });
      await refresh(response.data.capability.capability_id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function addVersion() {
    if (!detail) return;
    setBusy('version');
    setError(null);
    try {
      const definition = parseObject(versionDefinition);
      const score = benchmarkScore.trim() === '' ? undefined : Number(benchmarkScore);
      const samples =
        benchmarkSampleSize.trim() === '' ? undefined : Number(benchmarkSampleSize);
      if (score !== undefined && !Number.isFinite(score)) {
        throw new Error('Benchmark score must be a number.');
      }
      if (samples !== undefined && !Number.isInteger(samples)) {
        throw new Error('Benchmark samples must be an integer.');
      }
      const response = await controlPlaneApi.addEvolutionCapabilityVersion(
        detail.capability.capability_id,
        {
          definition,
          benchmark_score: score,
          benchmark_sample_size: samples,
        },
      );
      setVersionDefinition('{}');
      setBenchmarkScore('');
      setBenchmarkSampleSize('');
      await refresh(response.data.capability.capability_id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function promote(version: EvolutionCapabilityVersionItem) {
    if (!detail) return;
    setBusy(`promote:${version.version_id}`);
    setError(null);
    try {
      await controlPlaneApi.promoteEvolutionCapabilityVersion(
        detail.capability.capability_id,
        version.version_id,
      );
      await refresh(detail.capability.capability_id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <p className="border border-rust/40 bg-rust/10 px-4 py-3 text-xs text-rust" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
        <div className="space-y-4">
          <div className="border border-line bg-graphite" aria-label="Capability registry">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Registry</p>
                <h2 className="mt-1 text-sm font-medium text-ivory">Capabilities</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowForm((value) => !value)}
                className="inline-flex min-h-[30px] items-center gap-1.5 border border-line px-2 text-[10px] text-muted hover:text-ivory"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                {showForm ? 'Close form' : 'New capability'}
              </button>
            </div>
            {showForm && (
              <div className="space-y-3 border-b border-line p-4" aria-label="New capability">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Key">
                    <input
                      aria-label="Capability key"
                      className={inputClass}
                      value={form.key}
                      onChange={(event) => setForm({ ...form, key: event.target.value })}
                    />
                  </Field>
                  <Field label="Name">
                    <input
                      aria-label="Capability name"
                      className={inputClass}
                      value={form.name}
                      onChange={(event) => setForm({ ...form, name: event.target.value })}
                    />
                  </Field>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Category">
                    <select
                      aria-label="Capability category"
                      className={inputClass}
                      value={form.category}
                      onChange={(event) =>
                        setForm({
                          ...form,
                          category: event.target.value as EvolutionCapabilityCategoryItem,
                        })
                      }
                    >
                      {['reasoning', 'tool', 'integration', 'agent', 'workflow'].map((category) => (
                        <option key={category} value={category}>
                          {category}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Cost basis">
                    <input
                      aria-label="Capability cost basis"
                      className={inputClass}
                      value={form.cost_basis}
                      onChange={(event) => setForm({ ...form, cost_basis: event.target.value })}
                    />
                  </Field>
                </div>
                <Field label="Permissions" hint="Comma-separated.">
                  <input
                    aria-label="Capability permissions"
                    className={inputClass}
                    value={form.permissions}
                    onChange={(event) => setForm({ ...form, permissions: event.target.value })}
                  />
                </Field>
                <Field label="Definition JSON">
                  <textarea
                    aria-label="Capability definition"
                    rows={4}
                    className={inputClass}
                    value={form.definition}
                    onChange={(event) => setForm({ ...form, definition: event.target.value })}
                  />
                </Field>
                <button
                  type="button"
                  onClick={() => void registerCapability()}
                  disabled={busy !== null}
                  className="inline-flex min-h-[36px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {busy === 'register' ? 'Registering…' : 'Register capability'}
                </button>
              </div>
            )}
            {loading ? (
              <p className="p-5 text-xs text-muted">Loading capabilities…</p>
            ) : capabilities.length === 0 ? (
              <div className="p-5">
                <p className="text-sm font-medium text-ivory">No capabilities registered.</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  Register a capability, add a benchmarked version, then promote it. Health and
                  reliability come from the active version's measured score.
                </p>
              </div>
            ) : (
              <div className="max-h-[620px] overflow-y-auto">
                {capabilities.map((capability) => {
                  const active = selectedId === capability.capability_id;
                  return (
                    <button
                      key={capability.capability_id}
                      type="button"
                      onClick={() => void selectCapability(capability.capability_id)}
                      aria-pressed={active}
                      className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                        active ? 'bg-surface-2' : 'hover:bg-surface'
                      }`}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-jade" aria-hidden="true" />}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-ivory">{capability.name}</p>
                          <p className="mt-0.5 truncate font-mono text-[9px] text-quiet">
                            {capability.key} · v{capability.version}
                          </p>
                        </div>
                        <span className={`shrink-0 border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(capability.health)}`}>
                          {capability.health}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        {capability.category} · reliability {percent(capability.reliability)}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <div className="self-start xl:sticky xl:top-24">
          {detail ? (
            <CapabilityDetail
              detail={detail}
              busy={busy}
              versionDefinition={versionDefinition}
              benchmarkScore={benchmarkScore}
              benchmarkSampleSize={benchmarkSampleSize}
              onVersionDefinition={setVersionDefinition}
              onBenchmarkScore={setBenchmarkScore}
              onBenchmarkSampleSize={setBenchmarkSampleSize}
              onAddVersion={() => void addVersion()}
              onPromote={(version) => void promote(version)}
            />
          ) : (
            <div className="border border-line bg-graphite p-6">
              <p className="font-serif text-xl text-ivory">Select a capability</p>
              <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                Capability health is measured, not decorative. Unknown stays unknown until a
                benchmarked version is promoted.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function EvolutionModelPerformancePanel() {
  const [performance, setPerformance] = useState<EvolutionModelPerformanceItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    model_id: '',
    task_type: '',
    sample_size: '',
    success_count: '',
    failure_count: '',
    quality_score: '',
    avg_latency_ms: '',
  });

  async function refresh(preferredId?: string) {
    setLoading(true);
    setError(null);
    try {
      const response = await controlPlaneApi.listEvolutionModelPerformance();
      setPerformance(response.data.performance);
      setSelectedId(
        preferredId ??
          selectedId ??
          response.data.performance[0]?.performance_id ??
          null,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function record() {
    setBusy(true);
    setError(null);
    try {
      const sampleSize = Number(form.sample_size);
      const successCount = Number(form.success_count);
      const failureCount = Number(form.failure_count);
      if (!Number.isInteger(sampleSize) || !Number.isInteger(successCount) || !Number.isInteger(failureCount)) {
        throw new Error('Sample and count fields must be integers.');
      }
      const quality = form.quality_score.trim() === '' ? undefined : Number(form.quality_score);
      const latency = form.avg_latency_ms.trim() === '' ? undefined : Number(form.avg_latency_ms);
      if (quality !== undefined && !Number.isFinite(quality)) {
        throw new Error('Quality score must be a number.');
      }
      if (latency !== undefined && !Number.isFinite(latency)) {
        throw new Error('Average latency must be a number.');
      }
      const response = await controlPlaneApi.recordEvolutionModelPerformance({
        model_id: form.model_id,
        task_type: form.task_type,
        sample_size: sampleSize,
        success_count: successCount,
        failure_count: failureCount,
        quality_score: quality,
        avg_latency_ms: latency,
      });
      setForm({
        model_id: '',
        task_type: '',
        sample_size: '',
        success_count: '',
        failure_count: '',
        quality_score: '',
        avg_latency_ms: '',
      });
      await refresh(response.data.performance.performance_id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const selected = performance.find((item) => item.performance_id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      {error && (
        <p className="border border-rust/40 bg-rust/10 px-4 py-3 text-xs text-rust" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
        <div className="space-y-4">
          <div className="border border-line bg-graphite p-4" aria-label="Record model performance">
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Measurement</p>
            <h2 className="mt-1 text-sm font-medium text-ivory">Record model performance</h2>
            <p className="mt-1 text-[10px] leading-relaxed text-muted">
              Record real task outcomes. The router uses measured quality only after at least 3
              samples, and only as a bounded tie-breaker after eligibility and hardware checks.
            </p>
            <div className="mt-3 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Model ID">
                  <input
                    aria-label="Model ID"
                    className={inputClass}
                    value={form.model_id}
                    onChange={(event) => setForm({ ...form, model_id: event.target.value })}
                  />
                </Field>
                <Field label="Task type">
                  <input
                    aria-label="Task type"
                    className={inputClass}
                    value={form.task_type}
                    onChange={(event) => setForm({ ...form, task_type: event.target.value })}
                  />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Samples">
                  <input
                    aria-label="Performance sample size"
                    className={inputClass}
                    value={form.sample_size}
                    onChange={(event) => setForm({ ...form, sample_size: event.target.value })}
                  />
                </Field>
                <Field label="Successes">
                  <input
                    aria-label="Success count"
                    className={inputClass}
                    value={form.success_count}
                    onChange={(event) => setForm({ ...form, success_count: event.target.value })}
                  />
                </Field>
                <Field label="Failures">
                  <input
                    aria-label="Failure count"
                    className={inputClass}
                    value={form.failure_count}
                    onChange={(event) => setForm({ ...form, failure_count: event.target.value })}
                  />
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Quality score" hint="Optional, 0 to 1.">
                  <input
                    aria-label="Quality score"
                    className={inputClass}
                    value={form.quality_score}
                    onChange={(event) => setForm({ ...form, quality_score: event.target.value })}
                  />
                </Field>
                <Field label="Average latency (ms)">
                  <input
                    aria-label="Average latency"
                    className={inputClass}
                    value={form.avg_latency_ms}
                    onChange={(event) => setForm({ ...form, avg_latency_ms: event.target.value })}
                  />
                </Field>
              </div>
              <button
                type="button"
                onClick={() => void record()}
                disabled={busy}
                className="inline-flex min-h-[36px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                {busy ? 'Recording…' : 'Record performance'}
              </button>
            </div>
          </div>
          <div className="border border-line bg-graphite" aria-label="Measured model performance">
            <div className="border-b border-line px-4 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Measured</p>
              <h2 className="mt-1 text-sm font-medium text-ivory">Model performance by task</h2>
            </div>
            {loading ? (
              <p className="p-5 text-xs text-muted">Loading measurements…</p>
            ) : performance.length === 0 ? (
              <div className="p-5">
                <p className="text-sm font-medium text-ivory">No measured performance yet.</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  Record real outcomes to give routing a measured signal. Empty data never becomes
                  a placeholder score.
                </p>
              </div>
            ) : (
              <div className="max-h-[520px] overflow-y-auto">
                {performance.map((item) => {
                  const active = item.performance_id === selectedId;
                  return (
                    <button
                      key={item.performance_id}
                      type="button"
                      onClick={() => setSelectedId(item.performance_id)}
                      aria-pressed={active}
                      className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                        active ? 'bg-surface-2' : 'hover:bg-surface'
                      }`}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-jade" aria-hidden="true" />}
                      <div className="flex items-start justify-between gap-3">
                        <p className="truncate text-xs font-medium text-ivory">{item.model_id}</p>
                        <span className="shrink-0 border border-line bg-surface px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] text-muted">
                          {item.task_type}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        {item.sample_size} samples · success {percent(item.success_rate)} · quality{' '}
                        {percent(item.quality_score)}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <div className="self-start border border-line bg-graphite xl:sticky xl:top-24" aria-label="Model performance detail">
          {selected ? (
            <div>
              <div className="border-b border-line px-4 py-3">
                <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                  {selected.task_type}
                </p>
                <h2 className="mt-1 text-sm font-medium text-ivory">{selected.model_id}</h2>
              </div>
              <div className="grid gap-3 p-4 sm:grid-cols-2">
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Samples</p>
                  <p className="mt-1 text-xs text-ivory">{selected.sample_size}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Success rate</p>
                  <p className="mt-1 text-xs text-ivory">{percent(selected.success_rate)}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Successes</p>
                  <p className="mt-1 text-xs text-ivory">{selected.success_count}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Failures</p>
                  <p className="mt-1 text-xs text-ivory">{selected.failure_count}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Quality</p>
                  <p className="mt-1 text-xs text-ivory">{percent(selected.quality_score)}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Latency</p>
                  <p className="mt-1 text-xs text-ivory">
                    {selected.avg_latency_ms === null ? 'unknown' : `${selected.avg_latency_ms} ms`}
                  </p>
                </div>
                <div className="sm:col-span-2">
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Last evaluated</p>
                  <p className="mt-1 text-xs text-ivory">{selected.last_evaluated_at}</p>
                </div>
              </div>
              <p className="border-t border-line px-4 py-3 text-[10px] leading-relaxed text-muted">
                Routing eligibility, capability verification, context length, hardware fit, and
                queue capacity are checked first. Measured performance can only break near-ties.
              </p>
            </div>
          ) : (
            <div className="p-6">
              <p className="font-serif text-xl text-ivory">Select a measurement</p>
              <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                Every metric shows its sample size and source. No measured data means no routing
                adjustment.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function EvolutionAgentVersionPanel() {
  const [versions, setVersions] = useState<EvolutionAgentVersionItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ agent_id: '', definition: '{}' });
  const [benchmarkScore, setBenchmarkScore] = useState('');
  const [benchmarkSamples, setBenchmarkSamples] = useState('');

  async function refresh(preferredId?: string) {
    setLoading(true);
    setError(null);
    try {
      const response = await controlPlaneApi.listEvolutionAgentVersions();
      setVersions(response.data.agent_versions);
      setSelectedId(
        preferredId ??
          selectedId ??
          response.data.agent_versions[0]?.agent_version_id ??
          null,
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function registerVersion() {
    setBusy('register');
    setError(null);
    try {
      const definition = parseObject(form.definition);
      const response = await controlPlaneApi.registerEvolutionAgentVersion({
        agent_id: form.agent_id,
        definition,
      });
      setForm({ agent_id: '', definition: '{}' });
      await refresh(response.data.agent_version.agent_version_id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function benchmarkVersion() {
    if (!selected) return;
    setBusy('benchmark');
    setError(null);
    try {
      const score = Number(benchmarkScore);
      const samples = Number(benchmarkSamples);
      if (!Number.isFinite(score)) throw new Error('Benchmark score must be a number.');
      if (!Number.isInteger(samples)) throw new Error('Benchmark samples must be an integer.');
      const response = await controlPlaneApi.benchmarkEvolutionAgentVersion(
        selected.agent_version_id,
        { benchmark_score: score, sample_size: samples },
      );
      setBenchmarkScore('');
      setBenchmarkSamples('');
      await refresh(response.data.agent_version.agent_version_id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function promoteVersion() {
    if (!selected) return;
    setBusy('promote');
    setError(null);
    try {
      await controlPlaneApi.promoteEvolutionAgentVersion(selected.agent_version_id);
      await refresh(selected.agent_version_id);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const selected = versions.find((version) => version.agent_version_id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      {error && (
        <p className="border border-rust/40 bg-rust/10 px-4 py-3 text-xs text-rust" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
        <div className="space-y-4">
          <div className="border border-line bg-graphite p-4" aria-label="New agent version">
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Versioning</p>
            <h2 className="mt-1 text-sm font-medium text-ivory">Register agent version</h2>
            <p className="mt-1 text-[10px] leading-relaxed text-muted">
              New versions start as drafts. A benchmark score of at least 0.8 with at least 3
              samples is required before owner promotion.
            </p>
            <div className="mt-3 space-y-3">
              <Field label="Agent ID">
                <input
                  aria-label="Agent ID"
                  className={inputClass}
                  value={form.agent_id}
                  onChange={(event) => setForm({ ...form, agent_id: event.target.value })}
                />
              </Field>
              <Field label="Definition JSON">
                <textarea
                  aria-label="Agent definition"
                  rows={4}
                  className={inputClass}
                  value={form.definition}
                  onChange={(event) => setForm({ ...form, definition: event.target.value })}
                />
              </Field>
              <button
                type="button"
                onClick={() => void registerVersion()}
                disabled={busy !== null}
                className="inline-flex min-h-[36px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {busy === 'register' ? 'Registering…' : 'Register version'}
              </button>
            </div>
          </div>
          <div className="border border-line bg-graphite" aria-label="Agent versions ledger">
            <div className="border-b border-line px-4 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">Registry</p>
              <h2 className="mt-1 text-sm font-medium text-ivory">Agent versions</h2>
            </div>
            {loading ? (
              <p className="p-5 text-xs text-muted">Loading agent versions…</p>
            ) : versions.length === 0 ? (
              <div className="p-5">
                <p className="text-sm font-medium text-ivory">No agent versions yet.</p>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  Register a draft, record a measured benchmark, then promote it. Only one version
                  per agent can be active.
                </p>
              </div>
            ) : (
              <div className="max-h-[520px] overflow-y-auto">
                {versions.map((version) => {
                  const active = version.agent_version_id === selectedId;
                  return (
                    <button
                      key={version.agent_version_id}
                      type="button"
                      onClick={() => setSelectedId(version.agent_version_id)}
                      aria-pressed={active}
                      className={`relative block w-full border-b border-line px-4 py-3 text-left transition-colors last:border-b-0 ${
                        active ? 'bg-surface-2' : 'hover:bg-surface'
                      }`}
                    >
                      {active && <span className="absolute inset-y-0 left-0 w-0.5 bg-jade" aria-hidden="true" />}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-ivory">{version.agent_id}</p>
                          <p className="mt-0.5 font-mono text-[9px] text-quiet">v{version.version}</p>
                        </div>
                        <span className={`shrink-0 border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(version.status)}`}>
                          {version.status}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        score {percent(version.benchmark_score)} · samples{' '}
                        {version.benchmark_sample_size ?? 'none'}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
        <div className="self-start border border-line bg-graphite xl:sticky xl:top-24" aria-label="Agent version detail">
          {selected ? (
            <div>
              <div className="border-b border-line px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                      {selected.agent_id}
                    </p>
                    <h2 className="mt-1 text-sm font-medium text-ivory">Version {selected.version}</h2>
                  </div>
                  <span className={`border px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${statusClasses(selected.status)}`}>
                    {selected.status}
                  </span>
                </div>
              </div>
              <div className="grid gap-3 border-b border-line p-4 sm:grid-cols-2">
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Benchmark</p>
                  <p className="mt-1 text-xs text-ivory">{percent(selected.benchmark_score)}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Samples</p>
                  <p className="mt-1 text-xs text-ivory">{selected.benchmark_sample_size ?? 'none'}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Approved by</p>
                  <p className="mt-1 text-xs text-ivory">{selected.approved_by ?? 'not approved'}</p>
                </div>
                <div>
                  <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Measured at</p>
                  <p className="mt-1 text-xs text-ivory">{selected.benchmark_measured_at ?? 'not measured'}</p>
                </div>
              </div>
              <div className="border-b border-line p-4">
                <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">Definition</p>
                <pre className="mt-2 max-h-56 overflow-auto border border-line bg-surface p-2 text-[10px] leading-relaxed text-muted">
                  {JSON.stringify(selected.definition, null, 2)}
                </pre>
              </div>
              <div className="space-y-3 p-4" aria-label="Agent version benchmark">
                <h3 className="text-sm font-medium text-ivory">Benchmark evidence</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Score" hint="0 to 1.">
                    <input
                      aria-label="Agent benchmark score"
                      className={inputClass}
                      value={benchmarkScore}
                      onChange={(event) => setBenchmarkScore(event.target.value)}
                    />
                  </Field>
                  <Field label="Samples" hint="At least 3.">
                    <input
                      aria-label="Agent benchmark samples"
                      className={inputClass}
                      value={benchmarkSamples}
                      onChange={(event) => setBenchmarkSamples(event.target.value)}
                    />
                  </Field>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void benchmarkVersion()}
                    disabled={busy !== null || selected.status === 'active' || selected.status === 'retired'}
                    className="inline-flex min-h-[34px] items-center gap-2 border border-line px-3 text-xs text-ivory hover:border-jade/50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                    {busy === 'benchmark' ? 'Recording…' : 'Record benchmark'}
                  </button>
                  {(selected.status === 'benchmarked' || selected.status === 'approved') && (
                    <button
                      type="button"
                      onClick={() => void promoteVersion()}
                      disabled={busy !== null}
                      className="inline-flex min-h-[34px] items-center gap-2 border border-jade/50 bg-jade/10 px-3 text-xs font-medium text-jade hover:bg-jade/15 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      {busy === 'promote' ? 'Promoting…' : 'Promote version'}
                    </button>
                  )}
                </div>
                {selected.status === 'active' && (
                  <p className="flex items-center gap-2 text-[10px] text-jade">
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Active version. Promoting another version retires this one.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="p-6">
              <p className="font-serif text-xl text-ivory">Select an agent version</p>
              <p className="mt-2 max-w-md text-xs leading-relaxed text-muted">
                Drafts stay inactive. Benchmark evidence and owner promotion are both required.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
