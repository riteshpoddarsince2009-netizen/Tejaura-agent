import type { PolicyActor } from '../../core/policy/index.ts';

export type OperatingModeId =
  | 'business_ops'
  | 'content'
  | 'research'
  | 'study'
  | 'security_audit'
  | 'chill';

export type ModeAction =
  | 'read'
  | 'draft'
  | 'research'
  | 'report'
  | 'brief'
  | 'evidence'
  | 'fetch'
  | 'publish'
  | 'external_send'
  | 'spend'
  | 'schedule'
  | 'scan'
  | 'write'
  | 'destructive'
  | 'approval'
  | 'daily_brief';

export interface OperatingModeDefinition {
  mode_id: OperatingModeId;
  name: string;
  active_packs: string[];
  allowed_actions: ModeAction[];
  blocked_actions: ModeAction[];
  approval_policy: string;
  ui_accent: string;
  kpi_view: string;
}

export interface OperatingModeState {
  owner_id: string;
  mode_id: OperatingModeId;
  activated_at: string;
  updated_at: string;
}

export interface ModeContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export type ModeOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

export interface ModeDecision {
  allowed: boolean;
  requires_approval: boolean;
  code: string | null;
  reason: string;
}

export interface OperatingModeStore {
  close(): void;
  get(ownerId: string): OperatingModeState | null;
  set(state: OperatingModeState): OperatingModeState;
}

export interface ActiveModeView {
  mode: OperatingModeDefinition;
  state: OperatingModeState;
  enabled_packs: string[];
}
