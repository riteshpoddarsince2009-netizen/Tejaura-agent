import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import type {
  SelfKnowledgeDocumentItem,
  SelfKnowledgeOverviewItem,
  SelfKnowledgeStatus,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const STATUS_TONE: Record<SelfKnowledgeStatus, string> = {
  'VERIFIED OPERATIONAL': 'border-jade/40 bg-[#0f1816] text-jade',
  'PARTIALLY OPERATIONAL': 'border-amber/40 bg-[#1d1810] text-amber',
  'IMPLEMENTED BUT NOT VERIFIED': 'border-line-strong bg-surface text-muted',
  'NOT IMPLEMENTED': 'border-rust/40 bg-[#1d1110] text-rust',
  BLOCKED: 'border-rust/50 bg-[#1d1110] text-rust',
};

function statusTone(status: SelfKnowledgeStatus): string {
  return STATUS_TONE[status] ?? 'border-line-strong bg-surface text-muted';
}

function YesNo({ value }: { value: boolean }) {
  return <span className={value ? 'text-jade' : 'text-rust'}>{value ? 'Yes' : 'No'}</span>;
}

function Metric({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="border border-line bg-surface/40 p-4">
      <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">{label}</p>
      <p className="mt-2 font-serif text-2xl text-ivory">{value}</p>
      {detail && <p className="mt-1 text-[11px] leading-relaxed text-muted">{detail}</p>}
    </div>
  );
}

function AmendmentPanel() {
  const [documentType, setDocumentType] = useState<'identity' | 'constitution'>('identity');
  const [active, setActive] = useState<{ document: SelfKnowledgeDocumentItem; content_md: string } | null>(null);
  const [documents, setDocuments] = useState<SelfKnowledgeDocumentItem[]>([]);
  const [content, setContent] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (type: 'identity' | 'constitution') => {
    setError(null);
    try {
      const [activeResponse, documentsResponse] = await Promise.all([
        controlPlaneApi.getSelfKnowledgeActive(type),
        controlPlaneApi.getSelfKnowledgeDocuments(type),
      ]);
      setActive(activeResponse.data);
      setDocuments(documentsResponse.data.documents);
      setContent(activeResponse.data.content_md);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the active document.');
    }
  }, []);

  useEffect(() => {
    void load(documentType);
  }, [documentType, load]);

  async function saveDraft() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const response = await controlPlaneApi.createSelfKnowledgeDraft(documentType, {
        content_md: content,
        change_reason: reason,
      });
      setMessage(`Draft v${response.data.document.version} saved. Activation remains a separate owner action.`);
      setReason('');
      await load(documentType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the draft.');
    } finally {
      setBusy(false);
    }
  }

  async function activate(version: number) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await controlPlaneApi.activateSelfKnowledgeVersion(documentType, version);
      setMessage(`Version ${version} is now the active ${documentType}.`);
      await load(documentType);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not activate the version.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="border border-line bg-surface/40 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-ivory">Owner-governed amendments</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
              Drafts do not change agent behaviour. Activation is a separate owner-only action, and
              every version is SHA-256 bound before it can become active.
            </p>
          </div>
          <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted">
            Document
            <select
              value={documentType}
              onChange={(event) => setDocumentType(event.target.value as 'identity' | 'constitution')}
              className="mt-1 block w-full border border-line bg-ink px-3 py-2 text-xs text-ivory focus:border-jade focus:outline-none"
            >
              <option value="identity">Identity</option>
              <option value="constitution">Constitution</option>
            </select>
          </label>
        </div>
        {active && (
          <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
            Active v{active.document.version} · {active.document.content_hash.slice(0, 16)} ·{' '}
            {active.document.activated_at ? formatTimestamp(active.document.activated_at) : 'bootstrap'}
          </p>
        )}
      </section>

      {error && <div role="alert" className="border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">{error}</div>}
      {message && <div role="status" className="border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade">{message}</div>}

      <section className="border border-line bg-surface/40 p-5">
        <label htmlFor="self-knowledge-content" className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted">
          Proposed {documentType} content
        </label>
        <textarea
          id="self-knowledge-content"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          rows={16}
          className="mt-2 w-full resize-y border border-line bg-ink px-3 py-3 font-mono text-xs leading-6 text-ivory focus:border-jade focus:outline-none"
        />
        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
          <label htmlFor="self-knowledge-reason" className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted">
            Change reason
            <input
              id="self-knowledge-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Why this amendment is needed"
              className="mt-1 block w-full border border-line bg-ink px-3 py-2 text-xs text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={() => void saveDraft()}
            disabled={busy || reason.trim().length < 3 || content.trim().length < 80}
            className="mt-5 inline-flex min-h-[40px] items-center justify-center gap-2 border border-jade/40 bg-[#0f1816] px-4 text-[10px] font-medium text-jade transition-colors hover:border-jade disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
            Save draft
          </button>
        </div>
      </section>

      <section className="border border-line bg-surface/40 p-5">
        <h3 className="text-sm font-semibold text-ivory">Version history</h3>
        <div className="mt-3 space-y-2">
          {documents.map((document) => (
            <div key={document.document_id} className="flex flex-col gap-3 border border-line px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ivory">
                  v{document.version} · {document.status}
                </p>
                <p className="mt-1 text-[11px] text-muted">{document.change_reason}</p>
                <p className="mt-1 font-mono text-[9px] text-quiet">{document.content_hash}</p>
              </div>
              {document.status === 'draft' && (
                <button
                  type="button"
                  onClick={() => void activate(document.version)}
                  disabled={busy}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-2 border border-amber/40 bg-[#1d1810] px-3 text-[10px] text-amber disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Activate v{document.version}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function SelfKnowledgeView() {
  const [overview, setOverview] = useState<SelfKnowledgeOverviewItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [section, setSection] = useState<'map' | 'capabilities' | 'files' | 'amendments'>('map');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await controlPlaneApi.getSelfKnowledgeOverview();
      setOverview(response.data.overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load self-knowledge.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function verify() {
    setVerifying(true);
    setError(null);
    setNotice(null);
    try {
      const response = await controlPlaneApi.verifySelfKnowledge('owner_hq_ui');
      setOverview(response.data.overview);
      setNotice(`Verification recorded: ${response.data.snapshot.snapshot_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record verification.');
    } finally {
      setVerifying(false);
    }
  }

  if (loading && !overview) {
    return (
      <div className="flex items-center gap-2 border border-line bg-surface/40 p-5 text-xs text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading verified system state…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 border-b border-line pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">Self-knowledge</p>
          <h1 className="mt-2 font-serif text-3xl tracking-[-0.03em] text-ivory">
            What TEJAURA is, and what it can prove.
          </h1>
          <p className="mt-2 max-w-3xl text-sm font-light leading-relaxed text-muted">
            Active identity and constitution, architecture, capabilities, limitations, models,
            memory, workforce, governance, and file support. Status comes from inspected runtime
            evidence, not from a feature name or a configuration file.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {overview && (
            <span className={`border px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] ${statusTone(overview.overall_status)}`}>
              {overview.overall_status}
            </span>
          )}
          <button
            type="button"
            onClick={() => void verify()}
            disabled={verifying}
            className="inline-flex min-h-[40px] items-center gap-2 border border-jade/40 bg-[#0f1816] px-3 text-[10px] text-jade disabled:opacity-50"
          >
            {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            Record verification
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-2 border border-line px-3 text-[10px] text-muted hover:border-line-strong hover:text-ivory disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </header>

      {error && <div role="alert" className="border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">{error}</div>}
      {notice && <div role="status" className="border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade">{notice}</div>}

      {overview && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Identity" value={`v${overview.identity.version}`} detail={`${overview.system.creator} · ${overview.identity.content_hash.slice(0, 12)}`} />
            <Metric
              label="Departments / roles"
              value={`${overview.workforce.departments} / ${overview.workforce.roles}`}
              detail={`${overview.workforce.active_employees} active employees · ${overview.workforce.execution_bridged_chiefs} bridged agents`}
            />
            <Metric
              label="Models verified"
              value={`${overview.models.verified_count} / ${overview.models.registry_count}`}
              detail={overview.models.models[0] ? `${overview.models.models[0].model_name} · ${overview.models.models[0].runtime_type}` : 'No model registered'}
            />
            <Metric label="Memory entries" value={String(overview.memory.entries)} detail={`${overview.memory.fts_rows} FTS rows · ${overview.memory.versions} versions`} />
          </section>

          <section className="border border-line bg-surface/40 p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-ivory">{overview.system.name}</h2>
                <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">{overview.system.nature}</p>
                <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                  {overview.system.environment} · {overview.system.version}
                  {overview.system.commit ? ` · ${overview.system.commit.slice(0, 12)}` : ''}
                  {' · '}audit {overview.security.audit_ready ? 'ready' : 'unverified'}
                  {' · '}policy {overview.security.policy_engine}
                </p>
              </div>
              <span className="border border-line px-3 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-muted">
                paid fallback {overview.models.paid_api_fallback_enabled ? 'enabled' : 'disabled'}
              </span>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div className="border border-line p-3">
                <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">Autonomy</p>
                <p className="mt-1 text-xs text-ivory">Default {overview.autonomy.default_level} · max autonomous {overview.autonomy.max_autonomous_level}</p>
                <p className="mt-1 text-[11px] text-muted">External effects: {overview.autonomy.external_side_effects.replaceAll('_', ' ')}</p>
              </div>
              <div className="border border-line p-3">
                <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">Tools</p>
                <p className="mt-1 text-xs text-ivory">{overview.tools.enabled}/{overview.tools.total} enabled</p>
                <p className="mt-1 text-[11px] text-muted">{overview.tools.high_risk} high · {overview.tools.destructive} destructive · {overview.tools.approval_required} approval-required</p>
              </div>
              <div className="border border-line p-3">
                <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">Sandbox</p>
                <p className="mt-1 text-xs text-ivory">{overview.security.sandbox_provider}</p>
                <p className="mt-1 text-[11px] text-muted">Kill switch {overview.security.kill_switch_paused ? 'paused' : 'running'}</p>
              </div>
            </div>
          </section>

          <nav aria-label="Self-knowledge sections" className="tejaura-scroll flex gap-5 overflow-x-auto border-b border-line">
            {([
              ['map', 'Architecture map'],
              ['capabilities', 'Capabilities'],
              ['files', 'File support'],
              ['amendments', 'Identity'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                aria-current={section === id ? 'page' : undefined}
                className={`relative min-h-[40px] whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.14em] ${section === id ? 'text-ivory' : 'text-quiet hover:text-ivory'}`}
              >
                {label}
                {section === id && <span className="absolute inset-x-0 bottom-0 h-px bg-jade" />}
              </button>
            ))}
          </nav>

          {section === 'map' && (
            <div className="space-y-3">
              {overview.components.map((component) => (
                <section key={component.component_id} className="border border-line bg-surface/40 p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-ivory">{component.name}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-muted">{component.purpose}</p>
                    </div>
                    <span className={`shrink-0 border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.1em] ${statusTone(component.status)}`}>{component.status}</span>
                  </div>
                  <div className="mt-3 grid gap-2 text-[11px] text-muted md:grid-cols-3">
                    <p><span className="text-quiet">Implementation:</span> {component.implementation_status}</p>
                    <p><span className="text-quiet">Verification:</span> {component.verification_status}</p>
                    <p><span className="text-quiet">Health:</span> {component.health}</p>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-muted"><span className="text-quiet">Interfaces:</span> {component.interfaces.join(', ') || 'none'}</p>
                  <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted">
                    {component.limitations.map((limitation) => (
                      <li key={limitation} className="flex gap-2"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber" /><span>{limitation}</span></li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {section === 'capabilities' && (
            <div className="grid gap-3 lg:grid-cols-2">
              {overview.capabilities.map((capability) => (
                <section key={capability.capability_id} className="border border-line bg-surface/40 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-ivory">{capability.name}</h3>
                      <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">{capability.category} · {capability.provider ?? 'no provider'}</p>
                    </div>
                    <span className={`shrink-0 border px-2 py-1 font-mono text-[9px] uppercase ${statusTone(capability.status)}`}>{capability.status}</span>
                  </div>
                  <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted">
                    {capability.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {section === 'files' && (
            <div className="overflow-x-auto border border-line">
              <table className="min-w-full text-left text-xs">
                <thead className="border-b border-line bg-surface/60 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                  <tr>
                    <th className="px-3 py-3">Family</th><th className="px-3 py-3">Formats</th><th className="px-3 py-3">Upload</th>
                    <th className="px-3 py-3">Extract</th><th className="px-3 py-3">Preview</th><th className="px-3 py-3">Analyze</th>
                    <th className="px-3 py-3">Export</th><th className="px-3 py-3">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.file_support.map((row) => (
                    <tr key={row.family} className="border-b border-line/70 align-top">
                      <td className="px-3 py-3 text-ivory">{row.family}<p className="mt-1 max-w-xs text-[10px] text-muted">{row.limitation}</p></td>
                      <td className="px-3 py-3 text-[11px] text-muted">{row.formats.join(', ')}</td>
                      <td className="px-3 py-3"><YesNo value={row.upload} /></td>
                      <td className="px-3 py-3"><YesNo value={row.extraction} /></td>
                      <td className="px-3 py-3"><YesNo value={row.preview} /></td>
                      <td className="px-3 py-3"><YesNo value={row.analysis} /></td>
                      <td className="px-3 py-3"><YesNo value={row.export} /></td>
                      <td className="px-3 py-3"><span className={`inline-block border px-2 py-1 font-mono text-[9px] uppercase ${statusTone(row.status)}`}>{row.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {section === 'amendments' && <AmendmentPanel />}

          <section className="border border-line bg-surface/40 p-5">
            <div className="flex items-center gap-2"><BookOpen className="h-4 w-4 text-jade" /><h2 className="text-sm font-semibold text-ivory">Known limitations</h2></div>
            <ul className="mt-3 space-y-2 text-[11px] leading-relaxed text-muted">
              {overview.limitations.map((limitation) => (
                <li key={limitation} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-quiet" /><span>{limitation}</span></li>
              ))}
            </ul>
            <p className="mt-3 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">{overview.recent_verifications.length} recorded verification snapshot(s)</p>
          </section>
        </>
      )}
    </div>
  );
}
