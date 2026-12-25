import type { DeviceRecord } from '../devices/device-types.ts';

export type PhoneActionType =
  | 'open_app'
  | 'navigate_ui'
  | 'read_notification'
  | 'fill_form'
  | 'capture_screenshot'
  | 'run_routine';

export type PhoneRisk = 'safe' | 'confirm';

export type PhoneActionStatus =
  | 'pending_owner'
  | 'approved'
  | 'denied'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired';

export type PhoneAgentStatus = 'active' | 'disabled' | 'revoked';
export type PhoneHealthStatus = 'healthy' | 'degraded' | 'unavailable';
export type PhoneRoutineStatus = 'draft' | 'approved' | 'disabled';

export interface PhoneContext {
  actor: { id: string; type: 'owner' | 'agent' | 'system' | 'adapter' };
  owner_id: string;
  correlation_id: string;
}

export interface PhoneDeviceContext extends PhoneContext {
  device_id: string;
  device: DeviceRecord;
}

export type PhoneOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface PhoneAgentRecord {
  device_id: string;
  owner_id: string;
  status: PhoneAgentStatus;
  app_version: string | null;
  android_version: string | null;
  accessibility_enabled: boolean;
  notification_access: boolean;
  screenshot_capable: boolean;
  safe_actions: string[];
  last_health_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PhonePreview {
  text: string;
  app_package: string | null;
  steps: string[];
  screenshot_required: boolean;
  risk: PhoneRisk;
  requires_confirmation: boolean;
  safe_action: boolean;
}

export interface PhoneEvidenceRecord {
  evidence_id: string;
  action_id: string;
  kind: 'screenshot';
  sha256: string;
  storage_ref: string;
  captured_at: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface PhoneActionRecord {
  action_id: string;
  owner_id: string;
  device_id: string;
  action_type: PhoneActionType;
  app_package: string | null;
  title: string;
  preview: PhonePreview;
  payload: Record<string, unknown>;
  risk: PhoneRisk;
  status: PhoneActionStatus;
  requires_confirmation: boolean;
  safe_action: boolean;
  routine_id: string | null;
  requested_by: string;
  requested_at: string;
  approved_by: string | null;
  approved_at: string | null;
  denied_reason: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  result: Record<string, unknown> | null;
  failure_code: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  evidence: PhoneEvidenceRecord[];
}

export interface PhoneActionInput {
  action_type: PhoneActionType;
  app_package?: string | null;
  title: string;
  payload?: Record<string, unknown>;
  expires_in_ms?: number;
}

export interface PhoneRoutineStep {
  action_type: Exclude<PhoneActionType, 'run_routine'>;
  app_package?: string | null;
  title: string;
  payload?: Record<string, unknown>;
}

export interface PhoneRoutineRecord {
  routine_id: string;
  owner_id: string;
  name: string;
  description: string;
  steps: PhoneRoutineStep[];
  status: PhoneRoutineStatus;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PhoneRoutineRunRecord {
  run_id: string;
  routine_id: string;
  action_id: string;
  device_id: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  started_at: string | null;
  completed_at: string | null;
  result: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface PhoneHealthRecord {
  check_id: string;
  device_id: string;
  owner_id: string;
  status: PhoneHealthStatus;
  accessibility_enabled: boolean;
  notification_access: boolean;
  screenshot_capable: boolean;
  app_version: string | null;
  android_version: string | null;
  details: Record<string, unknown>;
  checked_at: string;
}

export interface PhoneHealthInput {
  app_version?: string;
  android_version?: string;
  accessibility_enabled: boolean;
  notification_access: boolean;
  screenshot_capable: boolean;
  details?: Record<string, unknown>;
}

export interface PhoneActionResultInput {
  status: 'completed' | 'failed';
  failure_code?: string;
  result?: Record<string, unknown>;
  screenshot: {
    sha256: string;
    storage_ref: string;
    captured_at: string;
  };
}

export interface PhoneActionFilters {
  status?: PhoneActionStatus;
  device_id?: string;
  routine_id?: string;
  limit?: number;
}

export interface PhoneStore {
  close(): void;

  upsertAgent(record: PhoneAgentRecord): PhoneAgentRecord;
  getAgent(deviceId: string, ownerId: string): PhoneAgentRecord | null;
  listAgents(ownerId: string): PhoneAgentRecord[];
  setAgentStatus(
    deviceId: string,
    ownerId: string,
    status: PhoneAgentStatus,
    updatedAt: string,
  ): PhoneAgentRecord | null;
  setSafeActions(
    deviceId: string,
    ownerId: string,
    actions: string[],
    updatedAt: string,
  ): PhoneAgentRecord | null;

  createAction(record: PhoneActionRecord): PhoneActionRecord;
  getAction(actionId: string, ownerId: string): PhoneActionRecord | null;
  listActions(ownerId: string, filters: PhoneActionFilters): PhoneActionRecord[];
  expireActions(ownerId: string, now: string): number;
  updateAction(
    actionId: string,
    ownerId: string,
    patch: Partial<
      Pick<
        PhoneActionRecord,
        | 'status'
        | 'approved_by'
        | 'approved_at'
        | 'denied_reason'
        | 'dispatched_at'
        | 'completed_at'
        | 'result'
        | 'failure_code'
        | 'expires_at'
      >
    >,
    updatedAt: string,
  ): PhoneActionRecord | null;
  claimNextAction(
    deviceId: string,
    ownerId: string,
    dispatchedAt: string,
  ): PhoneActionRecord | null;

  addEvidence(record: PhoneEvidenceRecord): PhoneEvidenceRecord;
  listEvidence(actionId: string): PhoneEvidenceRecord[];

  createRoutine(record: PhoneRoutineRecord): PhoneRoutineRecord;
  getRoutine(routineId: string, ownerId: string): PhoneRoutineRecord | null;
  listRoutines(ownerId: string): PhoneRoutineRecord[];
  approveRoutine(
    routineId: string,
    ownerId: string,
    approvedBy: string,
    approvedAt: string,
  ): PhoneRoutineRecord | null;
  setRoutineStatus(
    routineId: string,
    ownerId: string,
    status: PhoneRoutineStatus,
    updatedAt: string,
  ): PhoneRoutineRecord | null;

  createRoutineRun(record: PhoneRoutineRunRecord): PhoneRoutineRunRecord;
  getRoutineRunByAction(actionId: string): PhoneRoutineRunRecord | null;
  updateRoutineRun(
    runId: string,
    patch: Partial<
      Pick<PhoneRoutineRunRecord, 'status' | 'started_at' | 'completed_at' | 'result'>
    >,
    updatedAt: string,
  ): PhoneRoutineRunRecord | null;

  createHealthCheck(record: PhoneHealthRecord): PhoneHealthRecord;
  listHealthChecks(deviceId: string, ownerId: string, limit?: number): PhoneHealthRecord[];
}
