import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Square,
  XCircle,
} from 'lucide-react';

import { ApiError, controlPlaneApi } from '../api/client.ts';
import type {
  SecurityAssetItem,
  SecurityDivisionFindingItem,
  SecurityDivisionOverviewItem,
  SecurityDivisionStaffItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const inputClass =
  'w-full min-h-[42px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none';
const buttonClass =
  'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm border border-jade/40 bg-jade/10 px-3.5 text-xs font-medium text-ivory hover:bg-ivory/30 disabled:cursor-not-allowed disabled:opacity-50';
const quietButtonClass =
  'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs font-medium text-muted hover:text-ivory disabled:cursor-not-allowed disabled:opacity-50';

function describeError(err: unknown): string {
  if (err instanceof ApiError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : 'Request failed.';
}

function statusClass(status: string): string {
  if (['active', 'authorized', 'closed', 'verified', 'passed'].includes(status)) {
    return 'border-jade/40 bg-[#0f1816] text-jade';
  }
  if (['revoked', 'failed', 'rejected', 'critical', 'high'].includes(status)) {
    return 'border-rust/40 bg-[#1d1110] text-rust';
  }
  if (['pending', 'fixed', 'fix_in_progress', 'medium'].includes(status)) {
    return 'border-amber/40 bg-[#1d1810] text-amber';
  }
  return 'border-line-strong bg-surface text-muted';
}

function StatusPill({ value }: { value: string }) {
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusClass(value)}`}>
      {value.replaceAll('_', ' ')}
    </span>
  );
}

function firstEmployee(staff: SecurityDivisionStaffItem[], roleId: string): string {
  return staff.find((entry) => entry.role_id === roleId)?.employee.employee_id ?? '';
}

function toIso(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

function defaultWindow(): { starts_at: string; ends_at: string } {
  const start = new Date();
  const end = new Date(start.getTime() + 2 * 60 * 60 * 1000);
  return { starts_at: start.toISOString(), ends_at: end.toISOString() };
}

export function SecurityDivisionView() {
  const [overview, setOverview] = useState<SecurityDivisionOverviewItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [workflowEvidence, setWorkflowEvidence] = useState('');
  const [stopReason, setStopReason] = useState('Owner emergency stop');
  const [window, setWindow] = useState(defaultWindow);
  const [assetForm, setAssetForm] = useState({
    name: '',
    kind: 'web_app',
    target: '',
    environment: 'staging',
    proof_type: 'dns_txt',
    proof_value: '',
    proof_verified: true,
    excluded_paths: '/admin',
  });
  const [engagementForm, setEngagementForm] = useState({
    asset_id: '',
    requests_per_second: '2',
    excluded_paths: '/admin',
    production_approved: false,
    lab_mode: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await controlPlaneApi.getSecurityDivisionOverview();
      setOverview(response.data);
      setMessage(null);
      if (!selectedFindingId && response.data.findings[0]) {
        setSelectedFindingId(response.data.findings[0].finding_id);
      }
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [selectedFindingId]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (label: string, action: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await action();
      await load();
      setMessage(null);
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setBusy(null);
    }
  };

  const registerAsset = (event: FormEvent) => {
    event.preventDefault();
    const target = assetForm.target.trim();
    if (!target) {
      setMessage('A target is required.');
      return;
    }
    void run('asset', async () => {
      await controlPlaneApi.registerSecurityAsset({
        name: assetForm.name.trim() || target,
        kind: assetForm.kind,
        target,
        environment: assetForm.environment,
        ownership_proof: {
          target,
          type: assetForm.proof_type as 'dns_txt' | 'file' | 'registrar',
          value: assetForm.proof_value.trim(),
          verified: assetForm.proof_verified,
        },
        excluded_paths: assetForm.excluded_paths
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      });
      setAssetForm((current) => ({ ...current, name: '', target: '', proof_value: '' }));
    });
  };

  const createEngagement = (event: FormEvent) => {
    event.preventDefault();
    if (!engagementForm.asset_id) {
      setMessage('Select an authorized asset.');
      return;
    }
    void run('engagement', async () => {
      await controlPlaneApi.createSecurityEngagement({
        asset_ids: [engagementForm.asset_id],
        time_window: {
          starts_at: toIso(window.starts_at),
          ends_at: toIso(window.ends_at),
        },
        rate_limit: {
          requests_per_second: Math.max(1, Number(engagementForm.requests_per_second) || 1),
        },
        excluded_paths: engagementForm.excluded_paths
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        production_approved: engagementForm.production_approved,
        lab_mode: engagementForm.lab_mode,
        ...(engagementForm.lab_mode
          ? { lab_network: { isolated: true, public_egress: false } }
          : {}),
      });
    });
  };

  const selectedFinding: SecurityDivisionFindingItem | null =
    overview?.findings.find((finding) => finding.finding_id === selectedFindingId) ?? null;
  const staff = overview?.staff ?? [];
  const authorizedAssets = (overview?.assets ?? []).filter((asset) => asset.status === 'authorized');
  const evidence = workflowEvidence
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.24em] text-quiet">Authorized security testing</p>
          <h2 className="mt-1 font-display text-3xl text-ivory">Security division</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Red identifies and validates, Blue fixes, Auditor independently verifies. The owner owns
            the assets and can stop any engagement immediately.
          </p>
        </div>
        <button type="button" className={quietButtonClass} onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          Refresh
        </button>
      </header>

      {message && (
        <p role="alert" className="rounded-sm border border-rust/40 bg-[#1d1110] px-3 py-2 text-xs text-rust">
          {message}
        </p>
      )}

      <section className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {staff.map((entry) => (
          <article key={entry.employee.employee_id} className="rounded-sm border border-line bg-[#070D1B] p-3">
            <div className="flex items-center justify-between gap-2">
              <Shield size={14} className="text-jade" aria-hidden="true" />
              <StatusPill value={entry.employee.status} />
            </div>
            <p className="mt-2 text-xs font-semibold text-ivory">{entry.employee.display_name}</p>
            <p className="mt-0.5 font-mono text-[10px] text-quiet">{entry.role_id}</p>
            <p className="mt-1 text-[10px] text-muted">{entry.employee.model_policy}</p>
          </article>
        ))}
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-sm border border-line bg-[#070D1B] p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ivory">
            <ShieldCheck size={15} className="text-jade" aria-hidden="true" />
            Asset and scope registry
          </h3>
          <p className="mt-1 text-xs text-muted">No engagement starts without an authorized, owner-proven asset.</p>
          <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={registerAsset}>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Name
              <input
                className={inputClass}
                value={assetForm.name}
                onChange={(event) => setAssetForm({ ...assetForm, name: event.target.value })}
                placeholder="Owned API"
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Target
              <input
                className={inputClass}
                value={assetForm.target}
                onChange={(event) => setAssetForm({ ...assetForm, target: event.target.value })}
                placeholder="https://api.example.com"
                required
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Kind
              <select
                className={inputClass}
                value={assetForm.kind}
                onChange={(event) => setAssetForm({ ...assetForm, kind: event.target.value })}
              >
                {['web_app', 'api', 'domain', 'container', 'repository', 'lab'].map((kind) => (
                  <option key={kind} value={kind}>{kind.replaceAll('_', ' ')}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Environment
              <select
                className={inputClass}
                value={assetForm.environment}
                onChange={(event) => setAssetForm({ ...assetForm, environment: event.target.value })}
              >
                {['lab', 'staging', 'production'].map((environment) => (
                  <option key={environment} value={environment}>{environment}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Proof type
              <select
                className={inputClass}
                value={assetForm.proof_type}
                onChange={(event) => setAssetForm({ ...assetForm, proof_type: event.target.value })}
              >
                <option value="dns_txt">DNS TXT</option>
                <option value="file">File on host</option>
                <option value="registrar">Registrar record</option>
              </select>
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Proof value
              <input
                className={inputClass}
                value={assetForm.proof_value}
                onChange={(event) => setAssetForm({ ...assetForm, proof_value: event.target.value })}
                placeholder="tejaura-verify=..."
                required
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet sm:col-span-2">
              Excluded paths (comma separated)
              <input
                className={inputClass}
                value={assetForm.excluded_paths}
                onChange={(event) => setAssetForm({ ...assetForm, excluded_paths: event.target.value })}
              />
            </label>
            <label className="flex min-h-[42px] items-center gap-2 text-xs text-muted sm:col-span-2">
              <input
                type="checkbox"
                checked={assetForm.proof_verified}
                onChange={(event) => setAssetForm({ ...assetForm, proof_verified: event.target.checked })}
              />
              I verified this ownership proof.
            </label>
            <button type="submit" className={buttonClass} disabled={busy === 'asset'}>
              <Plus size={14} aria-hidden="true" />
              Register asset
            </button>
          </form>

          <div className="mt-4 space-y-2">
            {(overview?.assets ?? []).map((asset) => (
              <AssetRow
                key={asset.asset_id}
                asset={asset}
                busy={busy}
                onAuthorize={() => void run('authorize', () => controlPlaneApi.authorizeSecurityAsset(asset.asset_id))}
                onRevoke={() => void run('revoke', () => controlPlaneApi.revokeSecurityAsset(asset.asset_id))}
              />
            ))}
            {!loading && (overview?.assets ?? []).length === 0 && (
              <p className="text-xs text-muted">No assets registered yet.</p>
            )}
          </div>
        </section>

        <section className="rounded-sm border border-line bg-[#070D1B] p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ivory">
            <Play size={15} className="text-jade" aria-hidden="true" />
            Engagements
          </h3>
          <p className="mt-1 text-xs text-muted">A time window, rate limit and exclusions are mandatory.</p>
          <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={createEngagement}>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet sm:col-span-2">
              Authorized asset
              <select
                className={inputClass}
                value={engagementForm.asset_id}
                onChange={(event) => setEngagementForm({ ...engagementForm, asset_id: event.target.value })}
                required
              >
                <option value="">Select an authorized asset</option>
                {authorizedAssets.map((asset) => (
                  <option key={asset.asset_id} value={asset.asset_id}>
                    {asset.name} · {asset.target} · {asset.environment}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Starts
              <input
                type="datetime-local"
                className={inputClass}
                value={window.starts_at.slice(0, 16)}
                onChange={(event) => setWindow({ ...window, starts_at: toIso(event.target.value) })}
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Ends
              <input
                type="datetime-local"
                className={inputClass}
                value={window.ends_at.slice(0, 16)}
                onChange={(event) => setWindow({ ...window, ends_at: toIso(event.target.value) })}
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Requests / second
              <input
                type="number"
                min={1}
                max={10}
                className={inputClass}
                value={engagementForm.requests_per_second}
                onChange={(event) => setEngagementForm({ ...engagementForm, requests_per_second: event.target.value })}
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Excluded paths
              <input
                className={inputClass}
                value={engagementForm.excluded_paths}
                onChange={(event) => setEngagementForm({ ...engagementForm, excluded_paths: event.target.value })}
              />
            </label>
            <label className="flex min-h-[42px] items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={engagementForm.production_approved}
                onChange={(event) => setEngagementForm({ ...engagementForm, production_approved: event.target.checked })}
              />
              Owner approves production testing
            </label>
            <label className="flex min-h-[42px] items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={engagementForm.lab_mode}
                onChange={(event) => setEngagementForm({ ...engagementForm, lab_mode: event.target.checked })}
              />
              Isolated lab mode
            </label>
            <button type="submit" className={buttonClass} disabled={busy === 'engagement'}>
              <Play size={14} aria-hidden="true" />
              Start engagement
            </button>
          </form>

          <div className="mt-4 space-y-2">
            {(overview?.engagements ?? []).map((engagement) => (
              <article key={engagement.engagement_id} className="rounded-sm border border-line bg-ink p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-[10px] text-muted">{engagement.engagement_id}</p>
                  <StatusPill value={engagement.status} />
                </div>
                <p className="mt-1 text-xs text-muted">
                  {engagement.asset_ids.length} asset(s) · expires {engagement.expires_at ? formatTimestamp(engagement.expires_at) : 'n/a'}
                  {engagement.production_approved ? ' · production approved' : ''}
                </p>
                {engagement.status === 'active' && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <input
                      className={inputClass}
                      value={stopReason}
                      onChange={(event) => setStopReason(event.target.value)}
                      aria-label="Emergency stop reason"
                    />
                    <button
                      type="button"
                      className={quietButtonClass}
                      disabled={busy === `stop-${engagement.engagement_id}`}
                      onClick={() =>
                        void run(`stop-${engagement.engagement_id}`, () =>
                          controlPlaneApi.emergencyStopSecurityEngagement(
                            engagement.engagement_id,
                            stopReason,
                          ),
                        )
                      }
                    >
                      <Square size={14} aria-hidden="true" />
                      Stop
                    </button>
                  </div>
                )}
              </article>
            ))}
            {!loading && (overview?.engagements ?? []).length === 0 && (
              <p className="text-xs text-muted">No engagements yet.</p>
            )}
          </div>
        </section>
      </div>

      <section className="rounded-sm border border-line bg-[#070D1B] p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ivory">
          <ShieldAlert size={15} className="text-rust" aria-hidden="true" />
          Findings: Red → Blue → Auditor
        </h3>
        <p className="mt-1 text-xs text-muted">
          A finding without reproduction evidence is rejected. The implementer cannot verify the fix.
        </p>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="space-y-2">
            {(overview?.findings ?? []).map((finding) => (
              <button
                key={finding.finding_id}
                type="button"
                onClick={() => setSelectedFindingId(finding.finding_id)}
                className={`w-full rounded-sm border p-3 text-left transition ${
                  finding.finding_id === selectedFindingId
                    ? 'border-jade/60 bg-jade/10'
                    : 'border-line bg-ink hover:border-line-strong'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ivory">{finding.title}</span>
                  <StatusPill value={finding.status} />
                </div>
                <p className="mt-1 font-mono text-[10px] text-quiet">
                  {finding.severity} · {finding.capability} · {finding.target}
                  {finding.path}
                </p>
              </button>
            ))}
            {!loading && (overview?.findings ?? []).length === 0 && (
              <p className="text-xs text-muted">No findings yet. Run an authorized engagement.</p>
            )}
          </div>

          <div className="rounded-sm border border-line bg-ink p-3">
            {selectedFinding ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-ivory">{selectedFinding.title}</h4>
                  <StatusPill value={selectedFinding.status} />
                </div>
                <p className="text-xs text-muted">{selectedFinding.detail}</p>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-quiet">Reproduction steps</p>
                  <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-xs text-muted">
                    {selectedFinding.reproduction.map((step) => <li key={step}>{step}</li>)}
                  </ol>
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-wide text-quiet">Reproduction evidence</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted">
                    {selectedFinding.reproduction_evidence.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
                {selectedFinding.evidence.length > 0 && (
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-quiet">Fix evidence</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-muted">
                      {selectedFinding.evidence.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  </div>
                )}
                <label className="block space-y-1 text-[10px] uppercase tracking-wide text-quiet">
                  Evidence for the next step (one per line)
                  <textarea
                    className={`${inputClass} min-h-[80px] py-2`}
                    value={workflowEvidence}
                    onChange={(event) => setWorkflowEvidence(event.target.value)}
                    placeholder="Commit abc123; regression test output; replay result"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {selectedFinding.status === 'open' && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy === 'validate' || evidence.length === 0}
                      onClick={() =>
                        void run('validate', () =>
                          controlPlaneApi.validateSecurityFinding(selectedFinding.finding_id, {
                            employee_id: firstEmployee(staff, 'ethical_hacker'),
                            reproduction_evidence: evidence,
                            evidence,
                          }),
                        )
                      }
                    >
                      <ShieldCheck size={14} aria-hidden="true" />
                      Validate finding
                    </button>
                  )}
                  {selectedFinding.status === 'validated' && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy === 'assign'}
                      onClick={() =>
                        void run('assign', () =>
                          controlPlaneApi.assignSecurityFindingFix(
                            selectedFinding.finding_id,
                            firstEmployee(staff, 'blue_team_defender'),
                          ),
                        )
                      }
                    >
                      <Play size={14} aria-hidden="true" />
                      Assign Blue fix
                    </button>
                  )}
                  {selectedFinding.status === 'fix_in_progress' && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy === 'fix' || evidence.length === 0}
                      onClick={() =>
                        void run('fix', () =>
                          controlPlaneApi.markSecurityFindingFixed(selectedFinding.finding_id, {
                            employee_id: firstEmployee(staff, 'blue_team_defender'),
                            evidence,
                          }),
                        )
                      }
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      Mark fixed
                    </button>
                  )}
                  {selectedFinding.status === 'fixed' && (
                    <>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy === 'retest' || evidence.length === 0}
                        onClick={() =>
                          void run('retest', () =>
                            controlPlaneApi.retestSecurityFinding(selectedFinding.finding_id, {
                              employee_id: firstEmployee(staff, 'security_auditor'),
                              passed: true,
                              evidence,
                            }),
                          )
                        }
                      >
                        <CheckCircle2 size={14} aria-hidden="true" />
                        Auditor passes
                      </button>
                      <button
                        type="button"
                        className={quietButtonClass}
                        disabled={busy === 'retest-fail' || evidence.length === 0}
                        onClick={() =>
                          void run('retest-fail', () =>
                            controlPlaneApi.retestSecurityFinding(selectedFinding.finding_id, {
                              employee_id: firstEmployee(staff, 'security_auditor'),
                              passed: false,
                              evidence,
                            }),
                          )
                        }
                      >
                        <XCircle size={14} aria-hidden="true" />
                        Auditor fails
                      </button>
                    </>
                  )}
                  {selectedFinding.status === 'verified' && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy === 'close'}
                      onClick={() =>
                        void run('close', () =>
                          controlPlaneApi.closeSecurityFinding(
                            selectedFinding.finding_id,
                            firstEmployee(staff, 'security_auditor'),
                          ),
                        )
                      }
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      Close finding
                    </button>
                  )}
                </div>
                {selectedFinding.retest_result && (
                  <p className="text-xs text-muted">Retest result: {selectedFinding.retest_result}</p>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted">Select a finding to review the evidence and workflow.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

function AssetRow({
  asset,
  busy,
  onAuthorize,
  onRevoke,
}: {
  asset: SecurityAssetItem;
  busy: string | null;
  onAuthorize: () => void;
  onRevoke: () => void;
}) {
  return (
    <article className="rounded-sm border border-line bg-ink p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-ivory">{asset.name}</p>
        <StatusPill value={asset.status} />
      </div>
      <p className="mt-1 font-mono text-[10px] text-quiet">{asset.target} · {asset.environment} · {asset.kind}</p>
      <p className="mt-1 text-[10px] text-muted">
        Proof: {asset.ownership_proof.type} · {asset.ownership_proof.verified ? 'verified' : 'unverified'}
      </p>
      <div className="mt-2 flex gap-2">
        {asset.status !== 'authorized' && asset.status !== 'revoked' && (
          <button type="button" className={buttonClass} onClick={onAuthorize} disabled={busy === 'authorize'}>
            Authorize
          </button>
        )}
        {asset.status !== 'revoked' && (
          <button type="button" className={quietButtonClass} onClick={onRevoke} disabled={busy === 'revoke'}>
            Revoke
          </button>
        )}
      </div>
    </article>
  );
}
