import type { SystemOverviewResponse } from '../types/controlPlane.ts';

interface PolicyInspectorViewProps {
  overview: SystemOverviewResponse | null;
}

export function PolicyInspectorView({ overview }: PolicyInspectorViewProps) {
  if (!overview) {
    return (
      <div className="rounded-sm border border-line bg-surface p-5 text-sm text-muted">
        System policy configuration is unavailable.
      </div>
    );
  }

  const gov = overview.system_governance?.governance;
  const levels = gov?.autonomyLevels;
  const gates = overview.system_governance?.approval_gates;
  const rbacRoles = overview.rbac_roles ?? {};

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-ivory">
          System & Policy Inspector
        </h2>
        <p className="text-xs text-muted mt-0.5">
          Read-only view of constitutional autonomy boundaries, approval gates, RBAC permissions, and closed policy actions. Governance rules cannot be modified from UI controls.
        </p>
      </div>

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-semibold text-ivory">
          Constitutional Governance Flags
        </h3>
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <dt className="text-muted">Human Owner Control</dt>
            <dd className="text-jade font-mono mt-0.5">
              {String(gov?.humanOwnerControl ?? true)}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Agent Self-Permission</dt>
            <dd className="text-jade font-mono mt-0.5">
              {String(gov?.allowAgentSelfPermission ?? false)} (forbidden)
            </dd>
          </div>
          <div>
            <dt className="text-muted">Agent Self-Approval</dt>
            <dd className="text-jade font-mono mt-0.5">
              {String(gov?.allowAgentSelfApproval ?? false)} (forbidden)
            </dd>
          </div>
          <div>
            <dt className="text-muted">Max Autonomous Level</dt>
            <dd className="text-jade font-mono mt-0.5">
              {gov?.maxAutonomousLevel ?? 'L2'}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Default Autonomy Level</dt>
            <dd className="text-ivory font-mono mt-0.5">
              {gov?.defaultAutonomyLevel ?? 'L1'}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Fail Closed on Policy Error</dt>
            <dd className="text-jade font-mono mt-0.5">
              {String(gov?.failClosedOnPolicyError ?? true)}
            </dd>
          </div>
        </dl>
      </section>

      {levels && (
        <section className="space-y-2.5">
          <h3 className="text-sm font-semibold text-ivory">
            Autonomy Levels (L0–L4)
          </h3>
          <div className="rounded-sm border border-line bg-surface divide-y divide-line">
            {(['L0', 'L1', 'L2', 'L3', 'L4'] as const).map((lvl) => {
              const info = levels[lvl];
              if (!info) return null;
              return (
                <div key={lvl} className="p-3.5 text-xs space-y-0.5">
                  <div className="font-mono font-semibold text-jade">
                    {lvl} · {info.id}
                  </div>
                  <div className="text-muted">{info.description}</div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {gates && (
        <section className="space-y-2.5">
          <h3 className="text-sm font-semibold text-ivory">
            Mandatory Owner Approval Gates
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Object.entries(gates).map(([gateName, gate]) => (
              <div
                key={gateName}
                className="rounded-sm border border-line bg-surface p-3.5 text-xs space-y-1"
              >
                <div className="font-mono font-medium text-ivory">
                  {gateName}
                </div>
                <div className="text-muted font-mono">
                  Level: {gate.autonomyLevel} · Required: {String(gate.required)} · Auto-approve:{' '}
                  {String(gate.allowAutoApprove)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2.5">
        <h3 className="text-sm font-semibold text-ivory">
          RBAC Role Permission Boundaries
        </h3>
        <div className="rounded-sm border border-line bg-surface divide-y divide-line">
          {Object.entries(rbacRoles).map(([role, perms]) => (
            <div key={role} className="p-3.5 text-xs space-y-1">
              <div className="font-mono font-semibold text-jade">{role}</div>
              <div className="font-mono text-muted break-words">
                {perms.join(', ')}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-2.5">
        <h3 className="text-sm font-semibold text-ivory tabular-nums">
          Closed Policy Action Catalog ({overview.action_catalog.length})
        </h3>
        <div className="rounded-sm border border-line bg-surface divide-y divide-line">
          {overview.action_catalog.map((spec) => (
            <div key={spec.action} className="p-3.5 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2 font-mono">
                <span className="text-ivory font-medium">{spec.action}</span>
                <span className="text-jade">
                  {spec.required_autonomy}
                  {spec.owner_exclusive ? ' · owner-exclusive' : ''}
                </span>
              </div>
              <div className="text-muted">{spec.description}</div>
              <div className="text-quiet font-mono">
                Scope: {spec.required_scope} · Envs: {spec.allowed_environments.join(', ')}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
