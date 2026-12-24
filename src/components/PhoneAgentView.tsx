import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Copy, RefreshCw, ShieldAlert, Smartphone, XCircle } from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import type {
  PairedDeviceItem,
  PhoneActionItem,
  PhoneActionTypeItem,
  PhoneAgentItem,
  PhoneHealthItem,
  PhonePreviewItem,
  PhoneRoutineItem,
  PhoneRoutineStepItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const ACTION_TYPES: Array<{ value: PhoneActionTypeItem; label: string; packageRequired: boolean }> = [
  { value: 'open_app', label: 'Open app', packageRequired: true },
  { value: 'navigate_ui', label: 'Navigate visible UI', packageRequired: true },
  { value: 'read_notification', label: 'Read notification', packageRequired: false },
  { value: 'fill_form', label: 'Fill non-sensitive form', packageRequired: true },
  { value: 'capture_screenshot', label: 'Capture screenshot', packageRequired: true },
];

const SAFE_ACTIONS = ['open_app', 'read_notification'];

function statusTone(status: string): string {
  if (status === 'completed' || status === 'active' || status === 'approved' || status === 'healthy') {
    return 'border-jade/40 bg-[#0f1816] text-jade';
  }
  if (status === 'failed' || status === 'denied' || status === 'disabled' || status === 'unavailable') {
    return 'border-rust/40 bg-[#1d1110] text-rust';
  }
  return 'border-line-strong bg-surface-2 text-muted';
}

export function PhoneAgentView() {
  const [devices, setDevices] = useState<PairedDeviceItem[]>([]);
  const [agents, setAgents] = useState<PhoneAgentItem[]>([]);
  const [actions, setActions] = useState<PhoneActionItem[]>([]);
  const [routines, setRoutines] = useState<PhoneRoutineItem[]>([]);
  const [health, setHealth] = useState<Record<string, PhoneHealthItem>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pairingCode, setPairingCode] = useState<{ code: string; expires_at: string } | null>(null);

  const [selectedDevice, setSelectedDevice] = useState('');
  const [actionType, setActionType] = useState<PhoneActionTypeItem>('open_app');
  const [appPackage, setAppPackage] = useState('');
  const [title, setTitle] = useState('');
  const [payloadText, setPayloadText] = useState('{}');
  const [preview, setPreview] = useState<PhonePreviewItem | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const [routineName, setRoutineName] = useState('');
  const [routineStepsText, setRoutineStepsText] = useState(
    '[\n  { "action_type": "open_app", "app_package": "com.example.app", "title": "Open the app" }\n]',
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [deviceRes, agentRes, actionRes, routineRes] = await Promise.all([
        controlPlaneApi.listPairedDevices(),
        controlPlaneApi.listPhoneAgents(),
        controlPlaneApi.listPhoneActions({ limit: 200 }),
        controlPlaneApi.listPhoneRoutines(),
      ]);
      const nextAgents = agentRes.data.agents;
      setDevices(deviceRes.data.devices);
      setAgents(nextAgents);
      setActions(actionRes.data.actions);
      setRoutines(routineRes.data.routines);
      const healthEntries = await Promise.all(
        nextAgents.map(async (agent) => {
          try {
            const result = await controlPlaneApi.listPhoneHealth(agent.device_id);
            return [agent.device_id, result.data.health[0] ?? null] as const;
          } catch {
            return [agent.device_id, null] as const;
          }
        }),
      );
      setHealth(
        Object.fromEntries(
          healthEntries.filter((entry): entry is readonly [string, PhoneHealthItem] => entry[1] !== null),
        ),
      );
      setSelectedDevice((current) => current || nextAgents[0]?.device_id || deviceRes.data.devices[0]?.device_id || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Phone agent data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const activeDevices = useMemo(
    () => devices.filter((device) => device.status === 'active'),
    [devices],
  );

  function parsePayload(): Record<string, unknown> | null {
    try {
      const parsed = JSON.parse(payloadText || '{}') as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        setError('Payload must be a JSON object.');
        return null;
      }
      return parsed as Record<string, unknown>;
    } catch {
      setError('Payload must be valid JSON.');
      return null;
    }
  }

  async function run<T>(work: () => Promise<T>, success: string): Promise<T | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await work();
      setNotice(success);
      await refresh();
      return result;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Phone agent request failed.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createPairingCode() {
    const result = await run(
      () => controlPlaneApi.createDevicePairingCode(),
      'Pairing code created. It is single-use and expires in ten minutes.',
    );
    if (result) setPairingCode(result.data);
  }

  async function previewAction() {
    if (!selectedDevice) {
      setError('Pair a phone first.');
      return;
    }
    const payload = parsePayload();
    if (payload === null) return;
    setBusy(true);
    setError(null);
    try {
      const result = await controlPlaneApi.previewPhoneAction(selectedDevice, {
        action_type: actionType,
        app_package: appPackage.trim() || null,
        title: title.trim(),
        payload,
      });
      setPreview(result.data.preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setBusy(false);
    }
  }

  async function createAction() {
    if (!selectedDevice) {
      setError('Pair a phone first.');
      return;
    }
    const payload = parsePayload();
    if (payload === null) return;
    const result = await run(
      () =>
        controlPlaneApi.createPhoneAction(selectedDevice, {
          action_type: actionType,
          app_package: appPackage.trim() || null,
          title: title.trim(),
          payload,
        }),
      'Action request created. It will execute only after owner approval.',
    );
    if (result) {
      setPreview(result.data.action.preview);
      setTitle('');
    }
  }

  async function decide(action: PhoneActionItem, decision: 'approve' | 'deny') {
    const reason = (reasons[action.action_id] ?? '').trim();
    if (reason.length < 3 || reason.length > 500) {
      setError('Enter an explicit owner reason (3-500 characters).');
      return;
    }
    await run(
      () =>
        decision === 'approve'
          ? controlPlaneApi.approvePhoneAction(action.action_id, reason)
          : controlPlaneApi.denyPhoneAction(action.action_id, reason),
      decision === 'approve' ? 'Action approved for the phone.' : 'Action denied.',
    );
  }

  async function toggleSafeAction(agent: PhoneAgentItem, action: string) {
    const next = agent.safe_actions.includes(action)
      ? agent.safe_actions.filter((entry) => entry !== action)
      : [...agent.safe_actions, action];
    await run(
      () => controlPlaneApi.setPhoneSafeActions(agent.device_id, next),
      'Safe-action allowlist updated.',
    );
  }

  async function toggleAgent(agent: PhoneAgentItem) {
    await run(
      () =>
        controlPlaneApi.setPhoneAgentStatus(
          agent.device_id,
          agent.status === 'active' ? 'disabled' : 'active',
        ),
      agent.status === 'active' ? 'Phone agent disabled.' : 'Phone agent enabled.',
    );
  }

  async function createRoutine() {
    let steps: unknown;
    try {
      steps = JSON.parse(routineStepsText);
    } catch {
      setError('Routine steps must be valid JSON.');
      return;
    }
    if (!Array.isArray(steps)) {
      setError('Routine steps must be a JSON array.');
      return;
    }
    await run(
      () =>
        controlPlaneApi.createPhoneRoutine({
          name: routineName.trim(),
          steps: steps as PhoneRoutineStepItem[],
        }),
      'Routine created. Approve it before it can run.',
    );
    setRoutineName('');
  }

  async function approveRoutine(routine: PhoneRoutineItem) {
    await run(
      () => controlPlaneApi.approvePhoneRoutine(routine.routine_id),
      'Routine approved.',
    );
  }

  async function disableRoutine(routine: PhoneRoutineItem) {
    await run(
      () => controlPlaneApi.disablePhoneRoutine(routine.routine_id),
      'Routine disabled. Pending actions from this routine were cancelled.',
    );
  }

  async function runRoutine(routine: PhoneRoutineItem) {
    if (!selectedDevice) {
      setError('Select a phone first.');
      return;
    }
    await run(
      () => controlPlaneApi.runPhoneRoutine(routine.routine_id, selectedDevice),
      'Routine run requested. Approve the generated action before it executes.',
    );
  }

  const pending = actions.filter((action) => action.status === 'pending_owner');
  const recent = actions.filter((action) => action.status !== 'pending_owner').slice(0, 20);
  const selectedAgent = agents.find((agent) => agent.device_id === selectedDevice) ?? null;
  const packageRequired = ACTION_TYPES.find((option) => option.value === actionType)?.packageRequired ?? false;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-line pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">Device agent</p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight text-ivory">Phone Agent</h2>
          <p className="mt-2 max-w-3xl text-sm font-light leading-relaxed text-muted">
            The phone is a bounded device, not the worker. It can open apps, navigate visible UI,
            read notifications, fill non-sensitive forms, and capture screenshot evidence. Money,
            OTPs, passwords, SMS, contacts, the gallery, and banking apps are permanently blocked.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs font-medium text-ivory hover:border-jade/50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh phone state
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-sm text-rust">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-sm text-jade">
          {notice}
        </div>
      )}

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-ivory">Pairing and device health</h3>
            <p className="mt-1 text-xs text-muted">
              Generate a one-time code, then enter it in the signed Android app with the control-plane
              HTTPS URL.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void createPairingCode()}
            disabled={busy}
            className="min-h-[44px] rounded-sm bg-ivory px-4 text-xs font-medium text-ink disabled:opacity-50"
          >
            Create pairing code
          </button>
        </div>
        {pairingCode && (
          <div className="mt-3 rounded-sm border border-jade/30 bg-[#0f1816] p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-jade">Single-use code</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <code className="break-all font-mono text-sm text-ivory">{pairingCode.code}</code>
              <button
                type="button"
                onClick={() => void navigator.clipboard?.writeText(pairingCode.code)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-sm border border-line-strong px-2 text-[11px] text-muted"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copy
              </button>
            </div>
            <p className="mt-1 text-[11px] text-muted">Expires {formatTimestamp(pairingCode.expires_at)}.</p>
          </div>
        )}

        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {devices.length === 0 && (
            <div className="rounded-sm border border-line bg-ink p-4 text-sm text-muted">
              No paired phone yet. Generate a pairing code above.
            </div>
          )}
          {devices.map((device) => {
            const agent = agents.find((entry) => entry.device_id === device.device_id) ?? null;
            const latestHealth = health[device.device_id];
            return (
              <article key={device.device_id} className="rounded-sm border border-line bg-ink p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <Smartphone className="mt-0.5 h-4 w-4 text-jade" aria-hidden="true" />
                    <div>
                      <h4 className="text-sm font-semibold text-ivory">{device.device_name}</h4>
                      <p className="mt-0.5 break-all font-mono text-[10px] text-muted">{device.device_id}</p>
                    </div>
                  </div>
                  <span className={`rounded-sm border px-2 py-0.5 text-[10px] ${statusTone(agent?.status ?? device.status)}`}>
                    {agent?.status ?? device.status}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-muted">
                  <div><dt>Accessibility</dt><dd className="text-ivory">{agent?.accessibility_enabled ? 'on' : 'off'}</dd></div>
                  <div><dt>Notifications</dt><dd className="text-ivory">{agent?.notification_access ? 'on' : 'off'}</dd></div>
                  <div><dt>Screenshots</dt><dd className="text-ivory">{agent?.screenshot_capable ? 'on' : 'off'}</dd></div>
                  <div><dt>Health</dt><dd className="text-ivory">{latestHealth?.status ?? 'not reported'}</dd></div>
                </dl>
                {agent && (
                  <>
                    <div className="mt-3 flex flex-wrap gap-3">
                      {SAFE_ACTIONS.map((action) => (
                        <label key={action} className="inline-flex min-h-[32px] items-center gap-2 text-[11px] text-muted">
                          <input
                            type="checkbox"
                            checked={agent.safe_actions.includes(action)}
                            onChange={() => void toggleSafeAction(agent, action)}
                            disabled={busy}
                          />
                          Allow safe action: {action}
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleAgent(agent)}
                      disabled={busy}
                      className="mt-3 min-h-[36px] rounded-sm border border-line-strong px-3 text-[11px] text-ivory disabled:opacity-50"
                    >
                      {agent.status === 'active' ? 'Disable phone agent' : 'Enable phone agent'}
                    </button>
                  </>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-ivory">Request an action</h3>
        <p className="mt-1 text-xs text-muted">
          Every request shows a preview. It stays pending until the owner approves it unless it is on
          the safe-action allowlist.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-xs text-muted">
            Phone
            <select
              value={selectedDevice}
              onChange={(event) => setSelectedDevice(event.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory"
            >
              <option value="">Select a paired phone</option>
              {activeDevices.map((device) => (
                <option key={device.device_id} value={device.device_id}>{device.device_name}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Action
            <select
              value={actionType}
              onChange={(event) => setActionType(event.target.value as PhoneActionTypeItem)}
              className="mt-1 min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory"
            >
              {ACTION_TYPES.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="text-xs text-muted">
            Android package {packageRequired ? '(required)' : '(optional)'}
            <input
              value={appPackage}
              onChange={(event) => setAppPackage(event.target.value)}
              placeholder="com.example.app"
              className="mt-1 min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory"
            />
          </label>
          <label className="text-xs text-muted">
            Action title
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Open the notes app"
              className="mt-1 min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory"
            />
          </label>
          <label className="text-xs text-muted sm:col-span-2">
            Payload JSON (non-sensitive only)
            <textarea
              value={payloadText}
              onChange={(event) => setPayloadText(event.target.value)}
              rows={4}
              className="mt-1 w-full rounded-sm border border-line-strong bg-ink px-3 py-2 font-mono text-xs text-ivory"
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void previewAction()}
            disabled={busy}
            className="min-h-[44px] rounded-sm border border-line-strong bg-surface-2 px-4 text-xs font-medium text-ivory disabled:opacity-50"
          >
            Preview action
          </button>
          <button
            type="button"
            onClick={() => void createAction()}
            disabled={busy}
            className="min-h-[44px] rounded-sm bg-ivory px-4 text-xs font-medium text-ink disabled:opacity-50"
          >
            Request owner decision
          </button>
        </div>
        {preview && (
          <div className="mt-3 rounded-sm border border-line-strong bg-ink p-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-jade" aria-hidden="true" />
              <span className="text-xs font-semibold text-ivory">Preview</span>
              <span className={`rounded-sm border px-2 py-0.5 text-[10px] ${statusTone(preview.risk)}`}>{preview.risk}</span>
            </div>
            <p className="mt-2 text-sm text-ivory">{preview.text}</p>
            <p className="mt-1 text-[11px] text-muted">
              {preview.requires_confirmation ? 'Owner confirmation required.' : 'Safe-action allowlist applies.'}{' '}
              Screenshot evidence required: {preview.screenshot_required ? 'yes' : 'no'}.
            </p>
            {selectedAgent && preview.requires_confirmation && (
              <p className="mt-1 text-[11px] text-muted">
                This will stay pending until you approve it below.
              </p>
            )}
          </div>
        )}
      </section>

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-ivory tabular-nums">Owner decision inbox ({pending.length})</h3>
        {pending.length === 0 ? (
          <p className="mt-2 rounded-sm border border-line bg-ink p-4 text-sm text-muted">
            No phone action is waiting for owner confirmation.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {pending.map((action) => (
              <article key={action.action_id} className="rounded-sm border border-line bg-ink p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-ivory">{action.title}</h4>
                    <p className="mt-1 text-xs text-muted">{action.preview.text}</p>
                    <p className="mt-1 break-all font-mono text-[10px] text-muted">
                      {action.device_id} · {action.action_type} · {action.action_id}
                    </p>
                  </div>
                  <span className={`rounded-sm border px-2 py-0.5 text-[10px] ${statusTone(action.status)}`}>{action.status}</span>
                </div>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <input
                    value={reasons[action.action_id] ?? ''}
                    maxLength={500}
                    onChange={(event) => setReasons((current) => ({ ...current, [action.action_id]: event.target.value }))}
                    placeholder="Owner reason (required)"
                    className="min-h-[44px] flex-1 rounded-sm border border-line-strong bg-surface px-3 text-sm text-ivory"
                  />
                  <button
                    type="button"
                    onClick={() => void decide(action, 'approve')}
                    disabled={busy}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-sm border border-jade/40 bg-[#0f1816] px-3 text-xs font-medium text-jade disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void decide(action, 'deny')}
                    disabled={busy}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-sm border border-rust/40 bg-[#1d1110] px-3 text-xs font-medium text-rust disabled:opacity-50"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" /> Deny
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-ivory">Recent phone actions</h3>
        {recent.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No resolved actions yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {recent.map((action) => (
              <li key={action.action_id} className="py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-ivory">{action.title}</span>
                  <span className={`rounded-sm border px-2 py-0.5 text-[10px] ${statusTone(action.status)}`}>{action.status}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted">
                  {action.preview.text} · requested {formatTimestamp(action.requested_at)}
                  {action.failure_code ? ` · failed: ${action.failure_code}` : ''}
                </p>
                {action.evidence.length > 0 && (
                  <p className="mt-0.5 break-all font-mono text-[10px] text-muted">
                    evidence {action.evidence[0]!.storage_ref} · sha256 {action.evidence[0]!.sha256.slice(0, 16)}…
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-sm border border-line bg-surface p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-ivory">Routines</h3>
        <p className="mt-1 text-xs text-muted">
          A routine is a bounded list of steps. It still creates a normal action that needs owner
          approval before the phone executes it.
        </p>
        <div className="mt-3 grid gap-2">
          <input
            value={routineName}
            onChange={(event) => setRoutineName(event.target.value)}
            placeholder="Routine name"
            className="min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory"
          />
          <textarea
            value={routineStepsText}
            onChange={(event) => setRoutineStepsText(event.target.value)}
            rows={4}
            aria-label="Routine steps JSON"
            className="w-full rounded-sm border border-line-strong bg-ink px-3 py-2 font-mono text-xs text-ivory"
          />
          <button
            type="button"
            onClick={() => void createRoutine()}
            disabled={busy}
            className="min-h-[44px] justify-self-start rounded-sm bg-ivory px-4 text-xs font-medium text-ink disabled:opacity-50"
          >
            Create routine
          </button>
        </div>
        {routines.length === 0 ? (
          <p className="mt-3 text-sm text-muted">No routines yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-line">
            {routines.map((routine) => (
              <li key={routine.routine_id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ivory">{routine.name}</span>
                  <span className={`rounded-sm border px-2 py-0.5 text-[10px] ${statusTone(routine.status)}`}>{routine.status}</span>
                </div>
                <p className="mt-1 text-[11px] text-muted">
                  {routine.steps.length} step{routine.steps.length === 1 ? '' : 's'} · {routine.steps.map((step) => step.title).join(' → ')}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {routine.status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => void approveRoutine(routine)}
                      disabled={busy}
                      className="min-h-[36px] rounded-sm border border-jade/40 px-3 text-[11px] text-jade disabled:opacity-50"
                    >
                      Approve routine
                    </button>
                  )}
                  {routine.status === 'approved' && (
                    <button
                      type="button"
                      onClick={() => void runRoutine(routine)}
                      disabled={busy || !selectedDevice}
                      className="min-h-[36px] rounded-sm border border-line-strong px-3 text-[11px] text-ivory disabled:opacity-50"
                    >
                      Request run on selected phone
                    </button>
                  )}
                  {routine.status !== 'disabled' && (
                    <button
                      type="button"
                      onClick={() => void disableRoutine(routine)}
                      disabled={busy}
                      className="min-h-[36px] rounded-sm border border-line-strong px-3 text-[11px] text-muted disabled:opacity-50"
                    >
                      Disable routine
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
