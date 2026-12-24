import type { DeviceRecord } from '../devices/device-types.ts';

export type DesktopRisk = 'low' | 'medium' | 'high' | 'destructive';
export type DesktopSessionStatus = 'active' | 'stopped' | 'expired';
export type DesktopActionStatus =
  | 'pending_owner'
  | 'pending_confirm'
  | 'approved'
  | 'denied'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'expired'
  | 'stopped';

export interface DesktopContext {
  actor: { id: string; type: 'owner' | 'agent' | 'system' | 'adapter' };
  owner_id: string;
  correlation_id: string;
}

export interface DesktopDeviceContext extends DesktopContext {
  device_id: string;
  device: DeviceRecord;
}

export interface DesktopToolDefinition {
  name: string;
  title: string;
  description: string;
  risk: DesktopRisk;
  permission_scope: string;
  policy_action: string;
  requires_approval: boolean;
  irreversible: boolean;
  requires_on_screen_confirm: boolean;
  visible_session_required: boolean;
  gesture_required: boolean;
  input_schema: Record<string, unknown>;
}

export interface DesktopSessionRecord {
  session_id: string;
  owner_id: string;
  device_id: string;
  status: DesktopSessionStatus;
  mode: string;
  visible: boolean;
  recording: boolean;
  gesture_enabled: boolean;
  voice_enabled: boolean;
  wake_word: string;
  emergency_stop_hotkey: string;
  current_task: string | null;
  steps: string[];
  last_heartbeat_at: string | null;
  started_at: string;
  updated_at: string;
  stopped_at: string | null;
  stop_reason: string | null;
  emergency_stopped_at: string | null;
  expires_at: string;
}

export interface DesktopActionRecord {
  action_id: string;
  session_id: string;
  owner_id: string;
  device_id: string;
  tool_name: string;
  title: string;
  args: Record<string, unknown>;
  risk: DesktopRisk;
  status: DesktopActionStatus;
  requires_approval: boolean;
  requires_on_screen_confirm: boolean;
  visible_session_required: boolean;
  approval_id: string | null;
  requested_at: string;
  approved_by: string | null;
  approved_at: string | null;
  confirmed_at: string | null;
  denied_reason: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  result: Record<string, unknown> | null;
  evidence: string[];
  failure_code: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface DesktopActionEventRecord {
  event_id: string;
  action_id: string | null;
  session_id: string;
  owner_id: string;
  event_type: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface DesktopPreview {
  session_id: string;
  device_id: string;
  tool_name: string;
  title: string;
  summary: string;
  risk: DesktopRisk;
  requires_approval: boolean;
  requires_on_screen_confirm: boolean;
  blocked: boolean;
  blocked_reason: string | null;
  steps: string[];
}

export interface DesktopHud {
  session: DesktopSessionRecord;
  current_task: string | null;
  steps: string[];
  mode: string;
  recording: boolean;
  visible: boolean;
  emergency_stop_hotkey: string;
  pending_actions: number;
  recent_events: DesktopActionEventRecord[];
}

export interface DesktopActionFilters {
  session_id?: string;
  status?: DesktopActionStatus;
  limit?: number;
}

export type DesktopOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface DesktopStore {
  close(): void;
  createSession(record: DesktopSessionRecord): DesktopSessionRecord;
  getSession(sessionId: string, ownerId: string): DesktopSessionRecord | null;
  getActiveSessionForDevice(deviceId: string, ownerId: string): DesktopSessionRecord | null;
  listSessions(ownerId: string, limit?: number): DesktopSessionRecord[];
  updateSession(
    sessionId: string,
    ownerId: string,
    patch: Partial<
      Pick<
        DesktopSessionRecord,
        | 'status'
        | 'current_task'
        | 'steps'
        | 'last_heartbeat_at'
        | 'updated_at'
        | 'stopped_at'
        | 'stop_reason'
        | 'emergency_stopped_at'
      >
    >,
    now: string,
  ): DesktopSessionRecord | null;
  createAction(record: DesktopActionRecord): DesktopActionRecord;
  getAction(actionId: string, ownerId: string): DesktopActionRecord | null;
  getActionForDevice(actionId: string, deviceId: string): DesktopActionRecord | null;
  listActions(ownerId: string, filters?: DesktopActionFilters): DesktopActionRecord[];
  updateAction(
    actionId: string,
    ownerId: string,
    patch: Partial<
      Pick<
        DesktopActionRecord,
        | 'status'
        | 'approval_id'
        | 'approved_by'
        | 'approved_at'
        | 'confirmed_at'
        | 'denied_reason'
        | 'dispatched_at'
        | 'completed_at'
        | 'result'
        | 'evidence'
        | 'failure_code'
        | 'updated_at'
      >
    >,
    now: string,
  ): DesktopActionRecord | null;
  claimNextAction(deviceId: string, ownerId: string, now: string): DesktopActionRecord | null;
  expireActions(ownerId: string, now: string): number;
  stopPendingActions(ownerId: string, sessionId: string, now: string): number;
  recordEvent(record: DesktopActionEventRecord): DesktopActionEventRecord;
  listEvents(
    ownerId: string,
    filters?: { session_id?: string; action_id?: string; limit?: number },
  ): DesktopActionEventRecord[];
}
