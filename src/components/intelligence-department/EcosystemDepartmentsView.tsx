import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, BrainCircuit, Building2, RefreshCw } from 'lucide-react';

import { controlPlaneApi } from '../../api/client.ts';
import type {
  IntelligenceDepartmentOverviewItem,
  OrganisationOrgViewItem,
} from '../../types/controlPlane.ts';

export function EcosystemDepartmentsView({
  onOpenIntelligenceDepartment,
}: {
  onOpenIntelligenceDepartment: () => void;
}) {
  const [org, setOrg] = useState<OrganisationOrgViewItem | null>(null);
  const [dept01, setDept01] = useState<IntelligenceDepartmentOverviewItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [orgRes, d1Res] = await Promise.allSettled([
        controlPlaneApi.getOrganisation(),
        controlPlaneApi.getIntelligenceDepartmentOverview(),
      ]);
      if (orgRes.status === 'fulfilled') setOrg(orgRes.value.data);
      if (d1Res.status === 'fulfilled') setDept01(d1Res.value.data);
      if (orgRes.status === 'rejected') {
        setError(
          orgRes.reason instanceof Error ? orgRes.reason.message : 'Unable to load ecosystem departments.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ecosystem departments.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const intelDept = org?.departments.find((d) => d.department_id === 'intelligence_strategy') ?? null;

  return (
    <div className="space-y-6">
      <header className="border-b border-line pb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-jade">
            Ecosystem / Departments
          </p>
          <h1 className="mt-1 text-2xl font-light tracking-tight text-ivory">
            TEJAURA Operating Departments
          </h1>
          <p className="mt-1 text-xs text-ink-soft max-w-2xl">
            CEO-led hybrid AI organisation under Human Owner L4 authority. Department 01 (Intelligence &amp; Strategy) operates with 7 specialised parallel-coordinated agents.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-8 items-center gap-1.5 border border-line bg-surface-elev px-3 font-mono text-[11px] text-ivory hover:border-line-strong"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Directory</span>
        </button>
      </header>

      {error && (
        <div role="alert" className="border border-rust/45 bg-rust/10 p-3 text-xs text-ivory">
          {error}
        </div>
      )}

      {/* Featured Operational Department 01 */}
      <section className="border border-jade/50 bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-jade" aria-hidden="true" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-jade">
                Department 01 · 7 Specialised Agents · Parallel-Only CIO
              </span>
            </div>
            <h2 className="text-lg font-medium text-ivory">Intelligence &amp; Strategy</h2>
            <p className="text-xs text-ink-soft">
              {intelDept?.mission ??
                'Produce strategic intelligence, market research, opportunity discovery, competitive analysis, business intelligence and continuous learning.'}
            </p>
            {dept01 && (
              <div className="flex flex-wrap gap-3 font-mono text-[10px] text-ink-soft tabular-nums">
                <span>
                  Health:{' '}
                  <strong className={dept01.health.status === 'healthy' ? 'text-jade' : 'text-amber'}>
                    {dept01.health.status.toUpperCase()}
                  </strong>
                </span>
                <span>
                  Agents Ready: <strong className="text-ivory">{dept01.health.available_agents}/7</strong>
                </span>
                <span>
                  Model:{' '}
                  <strong className={dept01.health.model_worker_attached ? 'text-jade' : 'text-amber'}>
                    {dept01.health.model_worker_attached ? 'Connected' : 'Offline (Rules Only)'}
                  </strong>
                </span>
                <span>
                  Active Missions:{' '}
                  <strong className="text-ivory">{dept01.health.active_missions ?? 0}</strong>
                </span>
              </div>
            )}
            <p className="font-mono text-[10px] text-ink-soft tabular-nums">
              INT-001 Chief Intelligence Officer · INT-002 Strategic Planning · INT-003 Business Intelligence · INT-004 Opportunity Research · INT-005 Market Research · INT-006 Competitive Analysis · INT-007 Continuous Learning
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenIntelligenceDepartment}
            className="inline-flex items-center gap-2 border border-jade/60 bg-jade/15 px-4 py-2 font-mono text-xs text-ivory hover:bg-jade/25"
          >
            <span>Open Intelligence &amp; Strategy</span>
            <ArrowRight className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Full Ecosystem Department Grid */}
      <section>
        <h2 className="mb-3 font-mono text-[11px] uppercase tracking-[0.14em] text-ink-soft">
          All Registered Ecosystem Departments ({org?.departments.length ?? 9})
        </h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(org?.departments ?? []).map((dept) => {
            const isIntel = dept.department_id === 'intelligence_strategy';
            return (
              <article
                key={dept.department_id}
                className={`border p-4 flex flex-col justify-between ${
                  isIntel ? 'border-jade/45 bg-surface' : 'border-line bg-surface/60'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-mono text-[10px] text-ink-soft">
                      <Building2 className="h-3.5 w-3.5 text-ink-soft" aria-hidden="true" />
                      {dept.department_id}
                    </span>
                    <span className="border border-line px-2 py-0.5 font-mono text-[9px] text-ink-soft tabular-nums">
                      {dept.agent_count} agents
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-sm font-medium text-ivory">{dept.name}</h3>
                  <p className="mt-1 text-xs text-ink-soft leading-relaxed">{dept.mission}</p>
                </div>

                <div className="mt-4 border-t border-line pt-3 flex items-center justify-between">
                  <span className="font-mono text-[10px] text-ink-soft">
                    Chief: {dept.chief_agent_id}
                  </span>
                  {isIntel && (
                    <button
                      type="button"
                      onClick={onOpenIntelligenceDepartment}
                      className="font-mono text-[10px] text-jade hover:underline"
                    >
                      Enter Department →
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
