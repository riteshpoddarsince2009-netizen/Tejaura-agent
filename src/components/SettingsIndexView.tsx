import {
  ArrowUpRight,
  Brain,
  Cpu,
  LockKeyhole,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type { SystemOverviewResponse } from '../types/controlPlane.ts';

type SettingsSection =
  | 'personalization'
  | 'memory'
  | 'rules'
  | 'models'
  | 'policy'
  | 'security'
  | 'admin';

interface SettingsIndexViewProps {
  overview: SystemOverviewResponse | null;
  loading: boolean;
  onOpenTab: (tab: SettingsSection) => void;
}

export function SettingsIndexView({
  overview,
  loading,
  onOpenTab,
}: SettingsIndexViewProps) {
  const counts = overview?.counts;
  const governance = overview?.system_governance?.governance;
  const auth = overview?.auth_posture;
  const worker = overview?.worker;

  const rows = [
    {
      id: 'personalization' as SettingsSection,
      title: 'Personalisation',
      icon: Sparkles,
      description: 'How TEJAURA speaks, remembers, and fits your daily work.',
      meta: 'Confirmed preferences only · owner review required',
      status: 'Owner controlled',
      tone: 'ok',
    },
    {
      id: 'memory' as SettingsSection,
      title: 'Memory',
      icon: Brain,
      description: 'Owner, project, business, conversation, operational, and rules memory.',
      meta: 'Observed vs confirmed · project-isolated',
      status: 'Owner controlled',
      tone: 'ok',
    },
    {
      id: 'rules' as SettingsSection,
      title: 'Rules & Regulations',
      icon: ScrollText,
      description: 'Your written rules and regulations, versioned separately from code.',
      meta: 'Versioned · never executable',
      status: 'Owner controlled',
      tone: 'ok',
    },
    {
      id: 'models' as SettingsSection,
      title: 'Models & Runtimes',
      icon: Cpu,
      description: 'Local model inventory, compute nodes, and trusted endpoints.',
      meta: counts
        ? `${counts.registered_models} registered · ${counts.verified_enabled_models} verified · ${counts.online_compute_nodes} nodes online`
        : 'No runtime snapshot loaded.',
      status: worker?.paid_api_fallback_enabled ? 'Fallback on' : 'Local only',
      tone: worker?.paid_api_fallback_enabled ? 'warn' : 'ok',
    },
    {
      id: 'policy' as SettingsSection,
      title: 'Policy & Autonomy',
      icon: SlidersHorizontal,
      description: 'Approval gates, autonomy ceiling, and fail-closed behavior.',
      meta: governance
        ? `Ceiling ${governance.maxAutonomousLevel ?? 'L4'} · ${
            governance.failClosedOnPolicyError ? 'fail-closed' : 'fail-open'
          }`
        : 'Policy snapshot unavailable.',
      status: governance?.humanOwnerControl === false ? 'Review' : 'Owner controlled',
      tone: governance?.humanOwnerControl === false ? 'warn' : 'ok',
    },
    {
      id: 'security' as SettingsSection,
      title: 'Profile & Security',
      icon: LockKeyhole,
      description: 'Owner profile, password, sessions, MFA, and recovery codes.',
      meta: auth
        ? `${auth.mfa_enrolled_count} MFA factor${
            auth.mfa_enrolled_count === 1 ? '' : 's'
          } · ${auth.active_sessions_count} active session${
            auth.active_sessions_count === 1 ? '' : 's'
          }`
        : 'Account posture unavailable.',
      status: auth && auth.mfa_enrolled_count > 0 ? 'MFA on' : 'MFA off',
      tone: auth && auth.mfa_enrolled_count > 0 ? 'ok' : 'warn',
    },
    {
      id: 'admin' as SettingsSection,
      title: 'Administration',
      icon: Wrench,
      description: 'Worker state, persistence, and owner-only maintenance actions.',
      meta: worker
        ? `${worker.worker_id} · ${counts?.total_tasks ?? 0} tasks · ${
            overview?.persistence.engine ?? 'unknown engine'
          }`
        : 'Worker snapshot unavailable.',
      status: worker?.lifecycle.open_circuits.length ? 'Circuit open' : 'System clear',
      tone: worker?.lifecycle.open_circuits.length ? 'warn' : 'ok',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-line pb-5">
        <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
          Owner controls
        </p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-ivory sm:text-3xl">
          Settings
        </h2>
        <p className="mt-2 max-w-2xl text-sm font-light leading-relaxed text-muted">
          Every control is owner-scoped. Open a section to inspect or change it; nothing here
          expands agent authority.
        </p>
      </div>

      {loading && !overview ? (
        <div className="h-56 animate-pulse border border-line bg-surface" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <section aria-label="Settings sections" className="border border-line bg-surface/40">
            <div className="divide-y divide-line">
              {rows.map((row) => {
                const Icon = row.icon;
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => onOpenTab(row.id)}
                    className="group flex w-full items-start gap-4 px-4 py-4 text-left transition-colors hover:bg-surface sm:px-5"
                  >
                    <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center border border-line text-jade">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-ivory">{row.title}</span>
                        <span
                          className={`border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em] ${
                            row.tone === 'ok'
                              ? 'border-jade/30 text-jade'
                              : 'border-amber/35 text-amber'
                          }`}
                        >
                          {row.status}
                        </span>
                      </span>
                      <span className="mt-1 block text-xs font-light leading-relaxed text-muted">
                        {row.description}
                      </span>
                      <span className="mt-2 block font-mono text-[9px] uppercase tracking-[0.08em] text-quiet">
                        {row.meta}
                      </span>
                    </span>
                    <ArrowUpRight
                      className="mt-1 h-4 w-4 shrink-0 text-quiet transition-colors group-hover:text-ivory"
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          </section>

          <aside className="space-y-3">
            <section className="border border-line bg-surface/40 p-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-jade" aria-hidden="true" />
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                  Owner authority
                </p>
              </div>
              <p className="mt-3 text-xs font-light leading-relaxed text-muted">
                You remain the final authority. Agents are capped at L3, and publishing,
                deployment, payments, connector binding, and MCP tool calls require explicit
                owner approval.
              </p>
            </section>
            <section className="border border-line bg-surface/40 p-4">
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                Session posture
              </p>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">MFA factors</dt>
                  <dd className="font-mono text-ivory">{auth?.mfa_enrolled_count ?? '—'}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Active sessions</dt>
                  <dd className="font-mono text-ivory">{auth?.active_sessions_count ?? '—'}</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">Secure cookie</dt>
                  <dd className="font-mono text-ivory">
                    {auth ? (auth.secure_cookie ? 'yes' : 'no') : '—'}
                  </dd>
                </div>
              </dl>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
