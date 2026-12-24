import { useState } from 'react';
import { CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { controlPlaneApi } from '../api/client.ts';
import type { ApprovalItem } from '../types/controlPlane.ts';
import {
  formatTimestamp,
  getApprovalStatusTextClass,
} from './formatters.ts';

interface ApprovalInboxViewProps {
  approvals: ApprovalItem[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSelectTask: (taskId: string) => void;
}

export function ApprovalInboxView({
  approvals,
  loading,
  onRefresh,
  onSelectTask,
}: ApprovalInboxViewProps) {
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<{
    approvalId: string;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pending = approvals.filter((a) => a.status === 'pending');
  const resolved = approvals.filter((a) => a.status !== 'pending');

  async function submitDecision(
    approvalId: string,
    decision: 'approved' | 'rejected',
  ) {
    const reason = (reasons[approvalId] ?? '').trim();
    if (reason.length < 3) {
      setError('Enter an explicit owner decision reason (at least 3 characters).');
      return;
    }

    setBusyId(approvalId);
    setError(null);
    try {
      const approval = approvals.find((entry) => entry.id === approvalId);
      await controlPlaneApi.decideApproval(
        approvalId,
        decision,
        reason,
        approval?.version,
      );
      setConfirming(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval decision failed.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
            Owner decisions
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight text-ivory">
            Approval Inbox
          </h2>
          <p className="mt-2 max-w-2xl text-sm font-light leading-relaxed text-muted">
            Human-only sign-off for supervised L3 and owner-exclusive L4 operations. Agents
            cannot approve their own requests.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs font-medium text-ivory hover:border-jade/50 disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Pull all requests
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-sm text-rust"
        >
          {error}
        </div>
      )}

      {loading && approvals.length === 0 ? (
        <div className="h-36 rounded-sm border border-line bg-surface animate-pulse" />
      ) : (
        <>
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-ivory tabular-nums">
              Pending Requests ({pending.length})
            </h3>

            {pending.length === 0 ? (
              <div className="rounded-sm border border-line bg-surface p-6 text-center text-sm text-muted">
                No pending L3/L4 approvals right now.
              </div>
            ) : (
              <div className="space-y-3">
                {pending.map((item) => {
                  const isConfirming = confirming?.approvalId === item.id;
                  const reasonValue = reasons[item.id] ?? '';
                  return (
                    <article
                      key={item.id}
                      className="rounded-sm border border-line bg-surface p-4 sm:p-5 space-y-3.5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                        <div className="space-y-1">
                          <div className="text-sm font-semibold text-ivory font-mono">
                            {item.action}
                          </div>
                          <div className="text-xs text-muted font-mono tabular-nums">
                            {item.id} · Requested by {item.requested_by} · Env: {item.environment} ·{' '}
                            {formatTimestamp(item.requested_at)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectTask(item.task_id)}
                          className="text-xs text-jade hover:text-jade font-mono self-start"
                        >
                          {item.task_id.startsWith('proj_') ? 'Project ' : 'Task '}
                          {item.task_id.slice(0, 14)}…
                        </button>
                      </div>

                      <p className="text-sm text-ivory">{item.reason}</p>

                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs pt-2 border-t border-line">
                        <div>
                          <dt className="text-muted">Target Resources</dt>
                          <dd className="text-ivory font-mono mt-0.5 break-all">
                            {item.scope.resources.join(', ')}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Declared Permissions</dt>
                          <dd className="text-ivory font-mono mt-0.5 break-all">
                            {item.scope.permissions.join(', ')}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Impact & Replay Guard</dt>
                          <dd className="text-muted mt-0.5">
                            {item.scope.single_use ? 'Single-use approval' : 'Multi-use'} · Bound to {item.environment}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Expires At</dt>
                          <dd className="text-muted font-mono tabular-nums mt-0.5">
                            {formatTimestamp(item.scope.expires_at)}
                          </dd>
                        </div>
                      </dl>

                      <div className="space-y-2.5 pt-2 border-t border-line">
                        <label
                          htmlFor={`reason-${item.id}`}
                          className="block text-xs font-medium text-muted"
                        >
                          Owner Decision Reason (Required)
                        </label>
                        <input
                          id={`reason-${item.id}`}
                          type="text"
                          value={reasonValue}
                          onChange={(e) =>
                            setReasons((prev) => ({
                              ...prev,
                              [item.id]: e.target.value,
                            }))
                          }
                          placeholder="Verified target resource and authorized supervised execution"
                          className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3.5 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
                        />

                        {isConfirming ? (
                          <div className="rounded-sm border border-jade/40 bg-[#0f1816] p-3 space-y-2.5">
                            <p className="text-xs text-ivory">
                              Confirm <span className="font-semibold">{confirming.decision}</span> decision for{' '}
                              <span className="font-mono">{item.action}</span> on{' '}
                              <span className="font-mono">{item.environment}</span>?
                            </p>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() =>
                                  submitDecision(item.id, confirming.decision)
                                }
                                className={`min-h-[44px] flex-1 rounded-sm px-4 text-xs font-medium text-ink disabled:opacity-50 ${
                                  confirming.decision === 'approved'
                                    ? 'bg-ivory hover:bg-white'
                                    : 'bg-rust hover:bg-rust/85'
                                }`}
                              >
                                {busyId === item.id
                                  ? 'Submitting…'
                                  : `Confirm ${confirming.decision === 'approved' ? 'Approve & Queue' : 'Reject & Cancel'}`}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => setConfirming(null)}
                                className="min-h-[44px] px-4 rounded-sm border border-line-strong text-xs font-medium text-muted hover:bg-surface-2"
                              >
                                Back
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col sm:flex-row gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (reasonValue.trim().length < 3) {
                                  setError(
                                    'Enter a meaningful decision reason before confirming.',
                                  );
                                  return;
                                }
                                setError(null);
                                setConfirming({
                                  approvalId: item.id,
                                  decision: 'approved',
                                });
                              }}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-sm bg-ivory px-4 text-xs font-medium text-ink hover:bg-white"
                            >
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              <span>Approve Request</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (reasonValue.trim().length < 3) {
                                  setError(
                                    'Enter a meaningful rejection reason before confirming.',
                                  );
                                  return;
                                }
                                setError(null);
                                setConfirming({
                                  approvalId: item.id,
                                  decision: 'rejected',
                                });
                              }}
                              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-sm border border-rust/40 bg-[#1d1110] px-4 text-xs font-medium text-rust hover:bg-[#1d1110]"
                            >
                              <XCircle className="h-4 w-4" aria-hidden="true" />
                              <span>Reject Request</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-ivory tabular-nums">
              Decision History ({resolved.length})
            </h3>
            {resolved.length === 0 ? (
              <p className="text-xs text-quiet">No historical approval decisions yet.</p>
            ) : (
              <div className="rounded-sm border border-line bg-surface divide-y divide-line">
                {resolved.map((item) => (
                  <div
                    key={item.id}
                    className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-medium text-ivory font-mono">
                        {item.action} · {item.environment}
                      </div>
                      <div className="text-xs text-muted">
                        {item.reason}
                      </div>
                      {item.decision_reason && item.decision_reason !== item.reason && (
                        <div className="text-xs text-muted">
                          Decision: {item.decision_reason}
                        </div>
                      )}
                      <div className="text-xs text-quiet font-mono tabular-nums">
                        Reviewed by {item.reviewed_by ?? 'n/a'} · {formatTimestamp(item.reviewed_at)}
                        {item.consumed_at ? ` · Consumed ${formatTimestamp(item.consumed_at)}` : ''}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-medium capitalize shrink-0 ${getApprovalStatusTextClass(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
