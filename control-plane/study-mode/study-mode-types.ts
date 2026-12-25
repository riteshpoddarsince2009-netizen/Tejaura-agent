import type { SettingsContext } from '../settings/index.ts';

export type StudyActionKind =
  | 'read'
  | 'draft'
  | 'approval'
  | 'publish'
  | 'external_send'
  | 'spend'
  | 'destructive'
  | 'daily_brief'
  | 'scheduled_trigger';

export interface StudyModeContext {
  actor: SettingsContext['actor'];
  owner_id: string;
  correlation_id: string;
}

export interface StudyModeAction {
  kind: StudyActionKind;
  amount_usd?: number;
  tool_name?: string;
}

export type StudyModeCode =
  | 'STUDY_MODE_DRAFT_ONLY'
  | 'STUDY_MODE_DESTRUCTIVE_BLOCKED'
  | 'STUDY_MODE_APPROVAL_QUEUED'
  | 'STUDY_MODE_TRIGGERS_PAUSED'
  | 'STUDY_MODE_BUDGET_CAP'
  | 'OWNER_ONLY'
  | 'INVALID_SETTING';

export interface StudyModeDecision {
  allowed: boolean;
  queued: boolean;
  code: StudyModeCode | null;
  reason: string;
}

export type StudyModeOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: StudyModeCode; error: string };

export interface StudyModeStatus {
  enabled: boolean;
  budget_cap_usd: number;
  draft_only: boolean;
  approvals_queued: boolean;
  triggers_paused: boolean;
  daily_brief_channel: 'telegram';
  blocked_actions: StudyActionKind[];
  updated_at: string;
}
