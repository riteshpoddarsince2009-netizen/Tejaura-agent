import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Monitor,
  Play,
  RefreshCw,
  Square,
  Volume2,
} from 'lucide-react';

import { ApiError, controlPlaneApi } from '../api/client.ts';
import type {
  DesktopActionItem,
  DesktopHudItem,
  DesktopPreviewItem,
  DesktopSessionItem,
  DesktopToolItem,
  PairedDeviceItem,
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
  if (['active', 'approved', 'completed', 'low'].includes(status)) {
    return 'border-jade/40 bg-[#0f1816] text-jade';
  }
  if (['destructive', 'high', 'failed', 'denied', 'stopped', 'expired'].includes(status)) {
    return 'border-rust/40 bg-[#1d1110] text-rust';
  }
  if (['pending_owner', 'pending_confirm', 'medium', 'dispatched'].includes(status)) {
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

function parseArgs(value: string): Record<string, unknown> {
  if (!value.trim()) return {};
  const parsed = JSON.parse(value) as unknown;
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Arguments must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

export function DesktopCompanionView() {
  const [devices, setDevices] = useState<PairedDeviceItem[]>([]);
  const [tools, setTools] = useState<DesktopToolItem[]>([]);
  const [sessions, setSessions] = useState<DesktopSessionItem[]>([]);
  const [actions, setActions] = useState<DesktopActionItem[]>([]);
  const [hud, setHud] = useState<DesktopHudItem | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<DesktopPreviewItem | null>(null);
  const [reason, setReason] = useState('Owner reviewed the desktop action');
  const [sessionForm, setSessionForm] = useState({
    device_id: '',
    mode: 'companion',
    current_task: '',
    steps: '',
    visible: true,
    recording: true,
    gesture_enabled: false,
  });
  const [actionForm, setActionForm] = useState({
    tool_name: 'desktop_media_control',
    title: '',
    args: '{"action":"play_pause"}',
  });

  const loadSession = useCallback(async (sessionId: string) => {
    try {
      const [hudResponse, actionsResponse] = await Promise.all([
        controlPlaneApi.getDesktopHud(sessionId),
        controlPlaneApi.listDesktopActions({ session_id: sessionId, limit: 100 }),
      ]);
      setHud(hudResponse.data.hud);
      setActions(actionsResponse.data.actions);
      if (!selectedActionId && actionsResponse.data.actions[0]) {
        setSelectedActionId(actionsResponse.data.actions[0].action_id);
      }
    } catch (err) {
      setMessage(describeError(err));
    }
  }, [selectedActionId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [devicesResponse, toolsResponse, sessionsResponse] = await Promise.all([
        controlPlaneApi.listDesktopDevices(),
        controlPlaneApi.listDesktopTools(),
        controlPlaneApi.listDesktopSessions(),
      ]);
      setDevices(devicesResponse.data.devices);
      setTools(toolsResponse.data.tools);
      setSessions(sessionsResponse.data.sessions);
      const active = sessionsResponse.data.sessions.find((session) => session.status === 'active');
      const nextSessionId = active?.session_id ?? sessionsResponse.data.sessions[0]?.session_id ?? null;
      setSelectedSessionId(nextSessionId);
      if (!sessionForm.device_id && devicesResponse.data.devices[0]) {
        setSessionForm((current) => ({
          ...current,
          device_id: devicesResponse.data.devices[0].device_id,
        }));
      }
      if (nextSessionId) await loadSession(nextSessionId);
      else {
        setHud(null);
        setActions([]);
      }
      setMessage(null);
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [loadSession, sessionForm.device_id]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (label: string, action: () => Promise<unknown>) => {
    setBusy(label);
    setMessage(null);
    try {
      await action();
      await load();
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setBusy(null);
    }
  };

  const selectSession = async (sessionId: string) => {
    setSelectedSessionId(sessionId);
    setSelectedActionId(null);
    setPreview(null);
    await loadSession(sessionId);
  };

  const startSession = async (event: FormEvent) => {
    event.preventDefault();
    await run('start-session', async () => {
      const response = await controlPlaneApi.startDesktopSession({
        device_id: sessionForm.device_id,
        mode: sessionForm.mode,
        visible: sessionForm.visible,
        recording: sessionForm.recording,
        gesture_enabled: sessionForm.gesture_enabled,
        current_task: sessionForm.current_task || undefined,
        steps: sessionForm.steps
          .split('\n')
          .map((step) => step.trim())
          .filter(Boolean),
      });
      setSelectedSessionId(response.data.session.session_id);
    });
  };

  const previewAction = async () => {
    if (!selectedSessionId) return;
    setBusy('preview');
    setMessage(null);
    try {
      const response = await controlPlaneApi.previewDesktopAction(selectedSessionId, {
        tool_name: actionForm.tool_name,
        title: actionForm.title,
        args: parseArgs(actionForm.args),
      });
      setPreview(response.data.preview);
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setBusy(null);
    }
  };

  const requestAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedSessionId) return;
    await run('request-action', async () => {
      const response = await controlPlaneApi.requestDesktopAction(selectedSessionId, {
        tool_name: actionForm.tool_name,
        title: actionForm.title,
        args: parseArgs(actionForm.args),
      });
      setSelectedActionId(response.data.action.action_id);
      setPreview(null);
    });
  };

  const selectedAction = actions.find((action) => action.action_id === selectedActionId) ?? null;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.24em] text-quiet">Authorized desktop client</p>
          <h2 className="mt-1 font-display text-3xl text-ivory">Desktop companion</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Developed by Ritesh Poddar. The desktop is a client, never a second brain. Fifteen
            risk-classed tools run only after owner approval; irreversible actions also need an
            on-screen confirmation.
          </p>
        </div>
        <button
          type="button"
          className={quietButtonClass}
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} />
          Refresh
        </button>
      </header>

      {message && (
        <p className="rounded-sm border border-rust/40 bg-[#1d1110] px-3 py-2 text-xs text-rust">
          {message}
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-sm border border-line bg-[#070D1B] p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ivory">
            <Monitor size={15} className="text-jade" />
            Pair and start a visible session
          </h3>
          <p className="mt-1 text-xs text-muted">
            Pairing uses the Phase 16 device signature flow. The desktop client never receives an
            owner session cookie.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={quietButtonClass}
              onClick={() =>
                void run('pairing-code', async () => {
                  const response = await controlPlaneApi.createDesktopPairingCode();
                  setPairingCode(response.data.code);
                })
              }
              disabled={busy !== null}
            >
              Create pairing code
            </button>
            {pairingCode && (
              <code className="break-all rounded-sm border border-line bg-ink px-2 py-1 text-xs text-jade">
                {pairingCode}
              </code>
            )}
          </div>
          <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={startSession}>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet sm:col-span-2">
              Paired device
              <select
                className={inputClass}
                value={sessionForm.device_id}
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, device_id: event.target.value }))
                }
                required
              >
                <option value="">Select a paired device</option>
                {devices.map((device) => (
                  <option key={device.device_id} value={device.device_id}>
                    {device.device_name} ({device.status})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Mode
              <input
                className={inputClass}
                value={sessionForm.mode}
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, mode: event.target.value }))
                }
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
              Current task
              <input
                className={inputClass}
                value={sessionForm.current_task}
                placeholder="Prepare the weekly brief"
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, current_task: event.target.value }))
                }
              />
            </label>
            <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet sm:col-span-2">
              Step timeline (one per line)
              <textarea
                className={`${inputClass} min-h-[84px]`}
                value={sessionForm.steps}
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, steps: event.target.value }))
                }
              />
            </label>
            <label className="flex min-h-[42px] items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={sessionForm.visible}
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, visible: event.target.checked }))
                }
              />
              Visible session
            </label>
            <label className="flex min-h-[42px] items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={sessionForm.recording}
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, recording: event.target.checked }))
                }
              />
              Record actions
            </label>
            <label className="flex min-h-[42px] items-center gap-2 text-xs text-muted sm:col-span-2">
              <input
                type="checkbox"
                checked={sessionForm.gesture_enabled}
                onChange={(event) =>
                  setSessionForm((current) => ({ ...current, gesture_enabled: event.target.checked }))
                }
              />
              Enable optional gesture input
            </label>
            <button type="submit" className={buttonClass} disabled={busy !== null || !sessionForm.device_id}>
              <Play size={14} />
              Start session
            </button>
          </form>
        </section>

        <section className="rounded-sm border border-line bg-[#070D1B] p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ivory">
            <CheckCircle2 size={15} className="text-jade" />
            Live HUD
          </h3>
          {hud ? (
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap gap-2">
                <StatusPill value={hud.session.status} />
                <StatusPill value={hud.mode} />
                <StatusPill value={hud.visible ? 'visible' : 'hidden'} />
                <StatusPill value={hud.recording ? 'recording' : 'not_recording'} />
              </div>
              <p className="text-base text-ivory">{hud.current_task ?? 'No active task.'}</p>
              <ol className="space-y-1 text-xs text-muted">
                {hud.steps.map((step, index) => (
                  <li key={`${step}-${index}`}>
                    {index + 1}. {step}
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted">
                Emergency stop: <span className="text-ivory">{hud.emergency_stop_hotkey}</span>
              </p>
              <p className="text-xs text-muted">
                {hud.pending_actions > 0
                  ? `${hud.pending_actions} action(s) waiting for owner approval.`
                  : 'No pending approvals.'}
              </p>
              <div className="space-y-1">
                {hud.recent_events.slice(0, 6).map((event) => (
                  <p key={event.event_id} className="text-[11px] text-quiet">
                    {formatTimestamp(event.created_at)} · {event.event_type.replaceAll('_', ' ')}
                  </p>
                ))}
              </div>
              <button
                type="button"
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm border border-rust/50 bg-[#1d1110] px-3.5 text-xs font-medium text-rust"
                onClick={() =>
                  void run('stop-session', () =>
                    controlPlaneApi.stopDesktopSession(
                      hud.session.session_id,
                      'Owner pressed emergency stop in the dashboard.',
                    ),
                  )
                }
                disabled={busy !== null}
              >
                <Square size={14} />
                Emergency stop
              </button>
            </div>
          ) : (
            <p className="mt-3 text-xs text-muted">
              No desktop sessions yet. Pair a client, then start a visible session.
            </p>
          )}
        </section>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-sm border border-line bg-[#070D1B] p-4">
          <h3 className="text-sm font-semibold text-ivory">Desktop sessions</h3>
          <div className="mt-3 space-y-2">
            {sessions.length === 0 && (
              <p className="text-xs text-muted">No desktop sessions yet.</p>
            )}
            {sessions.map((session) => (
              <button
                key={session.session_id}
                type="button"
                onClick={() => void selectSession(session.session_id)}
                className={`w-full rounded-sm border px-3 py-2 text-left ${
                  selectedSessionId === session.session_id
                    ? 'border-jade/50 bg-jade/10'
                    : 'border-line bg-ink hover:border-line-strong'
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm text-ivory">{session.current_task ?? 'Desktop session'}</span>
                  <StatusPill value={session.status} />
                </span>
                <span className="mt-1 block text-[11px] text-quiet">
                  {session.mode} · {session.recording ? 'recording' : 'not recording'} ·{' '}
                  {formatTimestamp(session.started_at)}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="rounded-sm border border-line bg-[#070D1B] p-4">
          <h3 className="text-sm font-semibold text-ivory">15 risk-classed tools</h3>
          <div className="mt-3 max-h-[320px] space-y-2 overflow-y-auto pr-1">
            {tools.map((tool) => (
              <div key={tool.name} className="rounded-sm border border-line bg-ink px-3 py-2">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ivory">{tool.title}</span>
                  <StatusPill value={tool.risk} />
                </span>
                <span className="mt-1 block text-[11px] text-quiet">{tool.description}</span>
                <span className="mt-1 block text-[10px] text-muted">
                  {tool.requires_approval ? 'owner approval' : 'read-only'}
                  {tool.requires_on_screen_confirm ? ' · on-screen confirm' : ''}
                  {tool.gesture_required ? ' · gesture opt-in' : ''}
                </span>
              </div>
            ))}
            {tools.length === 0 && <p className="text-xs text-muted">Tool catalogue is loading.</p>}
          </div>
        </section>
      </div>

      <section className="rounded-sm border border-line bg-[#070D1B] p-4">
        <h3 className="text-sm font-semibold text-ivory">Request an approved desktop action</h3>
        <p className="mt-1 text-xs text-muted">
          Credential, banking, password-manager, webcam, Bluetooth/RF, and unattended input paths
          are rejected before persistence.
        </p>
        <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={requestAction}>
          <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
            Tool
            <select
              className={inputClass}
              value={actionForm.tool_name}
              onChange={(event) =>
                setActionForm((current) => ({ ...current, tool_name: event.target.value }))
              }
            >
              {tools.map((tool) => (
                <option key={tool.name} value={tool.name}>
                  {tool.title} ({tool.risk})
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
            Title
            <input
              className={inputClass}
              value={actionForm.title}
              placeholder="Pause the current track"
              onChange={(event) =>
                setActionForm((current) => ({ ...current, title: event.target.value }))
              }
              required
            />
          </label>
          <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet sm:col-span-2">
            Arguments (JSON object)
            <textarea
              className={`${inputClass} min-h-[84px] font-mono text-xs`}
              value={actionForm.args}
              onChange={(event) =>
                setActionForm((current) => ({ ...current, args: event.target.value }))
              }
            />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button
              type="button"
              className={quietButtonClass}
              onClick={() => void previewAction()}
              disabled={busy !== null || !selectedSessionId}
            >
              Preview
            </button>
            <button type="submit" className={buttonClass} disabled={busy !== null || !selectedSessionId}>
              Request action
            </button>
          </div>
        </form>
        {preview && (
          <div className="mt-4 rounded-sm border border-line bg-ink p-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill value={preview.risk} />
              <span className="text-xs text-ivory">{preview.summary}</span>
            </div>
            <ol className="mt-2 space-y-1 text-[11px] text-muted">
              {preview.steps.map((step, index) => (
                <li key={`${step}-${index}`}>{step}</li>
              ))}
            </ol>
            {preview.blocked && (
              <p className="mt-2 text-xs text-rust">{preview.blocked_reason}</p>
            )}
          </div>
        )}
      </section>

      <section className="rounded-sm border border-line bg-[#070D1B] p-4">
        <h3 className="text-sm font-semibold text-ivory">Action ledger and owner decision</h3>
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
            {actions.length === 0 && <p className="text-xs text-muted">No desktop actions yet.</p>}
            {actions.map((action) => (
              <button
                key={action.action_id}
                type="button"
                onClick={() => setSelectedActionId(action.action_id)}
                className={`w-full rounded-sm border px-3 py-2 text-left ${
                  selectedActionId === action.action_id
                    ? 'border-jade/50 bg-jade/10'
                    : 'border-line bg-ink hover:border-line-strong'
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-xs text-ivory">{action.title}</span>
                  <StatusPill value={action.status} />
                </span>
                <span className="mt-1 block text-[11px] text-quiet">
                  {action.tool_name} · {action.risk} · {formatTimestamp(action.requested_at)}
                </span>
              </button>
            ))}
          </div>
          <div className="rounded-sm border border-line bg-ink p-3">
            {selectedAction ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill value={selectedAction.risk} />
                  <StatusPill value={selectedAction.status} />
                  {selectedAction.approval_id && (
                    <span className="text-[10px] text-quiet">approval {selectedAction.approval_id}</span>
                  )}
                </div>
                <p className="text-sm text-ivory">{selectedAction.title}</p>
                <pre className="max-h-[120px] overflow-auto rounded-sm border border-line bg-surface p-2 text-[11px] text-muted">
                  {JSON.stringify(selectedAction.args, null, 2)}
                </pre>
                {selectedAction.requires_on_screen_confirm && (
                  <p className="flex items-center gap-1 text-[11px] text-amber">
                    <AlertTriangle size={12} />
                    Irreversible action. Owner approval and an on-screen confirmation are both required.
                  </p>
                )}
                {selectedAction.evidence.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] uppercase tracking-wide text-quiet">Evidence</p>
                    {selectedAction.evidence.map((entry, index) => (
                      <p key={`${entry}-${index}`} className="text-[11px] text-muted">
                        {entry}
                      </p>
                    ))}
                  </div>
                )}
                {selectedAction.result && (
                  <pre className="max-h-[120px] overflow-auto rounded-sm border border-line bg-surface p-2 text-[11px] text-muted">
                    {JSON.stringify(selectedAction.result, null, 2)}
                  </pre>
                )}
                <label className="space-y-1 text-[10px] uppercase tracking-wide text-quiet">
                  Decision reason
                  <input
                    className={inputClass}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  {selectedAction.status === 'pending_owner' && (
                    <>
                      <button
                        type="button"
                        className={buttonClass}
                        disabled={busy !== null}
                        onClick={() =>
                          void run('approve-action', () =>
                            controlPlaneApi.approveDesktopAction(selectedAction.action_id, reason),
                          )
                        }
                      >
                        <CheckCircle2 size={14} />
                        Approve
                      </button>
                      <button
                        type="button"
                        className={quietButtonClass}
                        disabled={busy !== null}
                        onClick={() =>
                          void run('deny-action', () =>
                            controlPlaneApi.denyDesktopAction(selectedAction.action_id, reason),
                          )
                        }
                      >
                        Deny
                      </button>
                    </>
                  )}
                  {selectedAction.status === 'pending_confirm' && (
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy !== null}
                      onClick={() =>
                        void run('confirm-action', () =>
                          controlPlaneApi.confirmDesktopAction(selectedAction.action_id, [
                            'Owner confirmed in the visible desktop HUD.',
                          ]),
                        )
                      }
                    >
                      <CheckCircle2 size={14} />
                      On-screen confirm
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted">Select an action to review evidence and decide.</p>
            )}
          </div>
        </div>
      </section>

      <p className="flex items-center gap-2 text-[11px] text-quiet">
        <Volume2 size={12} />
        Voice stays local through the existing voice worker. Gesture input is off by default.
      </p>
    </div>
  );
}
