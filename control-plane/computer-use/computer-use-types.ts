export const COMPUTER_USE_ACTION_KINDS = [
  'screenshot',
  'click',
  'double_click',
  'type',
  'key',
  'scroll',
  'move',
  'wait',
] as const;

export type ComputerUseActionKind = (typeof COMPUTER_USE_ACTION_KINDS)[number];
export type ComputerUseSessionStatus = 'active' | 'stopped';
export type ComputerUseActionStatus = 'pending' | 'executed' | 'denied' | 'failed';

export interface ComputerUseSessionRecord {
  session_id: string;
  owner_id: string;
  created_by: string;
  label: string;
  display: string;
  provider_id: string;
  status: ComputerUseSessionStatus;
  recording_path: string | null;
  created_at: string;
  updated_at: string;
  stopped_at: string | null;
}

export interface ComputerUseActionRecord {
  action_id: string;
  session_id: string;
  owner_id: string;
  kind: ComputerUseActionKind;
  x: number | null;
  y: number | null;
  button: string | null;
  text: string | null;
  key: string | null;
  scroll_amount: number | null;
  destructive: boolean;
  approval_id: string | null;
  status: ComputerUseActionStatus;
  detail: string;
  screenshot_path: string | null;
  created_at: string;
  executed_at: string | null;
}

export interface ComputerUseStore {
  close(): void;
  createSession(session: ComputerUseSessionRecord): ComputerUseSessionRecord;
  getSession(sessionId: string, ownerId: string): ComputerUseSessionRecord | null;
  listSessions(ownerId: string, limit?: number): ComputerUseSessionRecord[];
  updateSessionStatus(input: {
    sessionId: string;
    ownerId: string;
    status: ComputerUseSessionStatus;
    updatedAt: string;
    stoppedAt: string | null;
    recordingPath?: string | null;
  }): ComputerUseSessionRecord | null;
  createAction(action: ComputerUseActionRecord): ComputerUseActionRecord;
  updateAction(input: {
    actionId: string;
    ownerId: string;
    status: ComputerUseActionStatus;
    detail?: string;
    screenshotPath?: string | null;
    executedAt?: string | null;
  }): ComputerUseActionRecord | null;
  listActions(sessionId: string, ownerId: string): ComputerUseActionRecord[];
}

export interface ComputerUseScreenshot {
  image_base64: string;
  mime_type: string;
  width: number;
  height: number;
}

export interface ComputerUseActionInput {
  kind?: ComputerUseActionKind;
  type?: ComputerUseActionKind;
  x?: number;
  y?: number;
  button?: 'left' | 'middle' | 'right';
  text?: string;
  key?: string;
  scroll_amount?: number;
  destructive?: boolean;
  approval_required?: boolean;
  target?: string;
  approval_id?: string;
}

export interface ComputerUseAdapter {
  readonly providerId: string;
  readonly isolation: 'host_display' | 'isolated_container' | 'mock' | 'unavailable';
  isDisplayAvailable(display: string): Promise<boolean>;
  captureScreenshot(display: string): Promise<ComputerUseScreenshot>;
  click(input: {
    display: string;
    x: number;
    y: number;
    button: 'left' | 'middle' | 'right';
    count: number;
  }): Promise<Record<string, unknown>>;
  typeText(input: { display: string; text: string }): Promise<Record<string, unknown>>;
  pressKey(input: { display: string; key: string }): Promise<Record<string, unknown>>;
  scroll(input: {
    display: string;
    x: number;
    y: number;
    amount: number;
  }): Promise<Record<string, unknown>>;
  move(input: { display: string; x: number; y: number }): Promise<Record<string, unknown>>;
}

export interface ComputerUseApprovalVerifier {
  verify(input: {
    approval_id: string;
    session_id: string;
    actor_id: string;
    correlation_id: string;
  }): { ok: true } | { ok: false; code: string; error: string };
}

export interface ComputerUseContext {
  actor: { id: string; type: 'owner' | 'agent' | 'system' | 'adapter' };
  owner_id: string;
  correlation_id: string;
}

export type ComputerUseOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface ComputerUseRecordingEvent {
  at: string;
  session_id: string;
  action_id: string;
  kind: ComputerUseActionKind;
  status: ComputerUseActionStatus;
  detail: string;
  screenshot_path: string | null;
}
