import type { PolicyActor } from '../../core/policy/index.ts';
import type { MemoryCategory } from '../context/context-types.ts';

export const COMMUNICATION_STYLES = [
  'warm_direct',
  'concise',
  'analytical',
  'creative',
  'collaborative',
] as const;
export type CommunicationStyle = (typeof COMMUNICATION_STYLES)[number];

export const RESPONSE_LENGTHS = ['brief', 'balanced', 'detailed'] as const;
export type ResponseLength = (typeof RESPONSE_LENGTHS)[number];

export const EXPLANATION_LEVELS = ['minimal', 'contextual', 'thorough'] as const;
export type ExplanationLevel = (typeof EXPLANATION_LEVELS)[number];

export const UI_DENSITIES = ['comfortable', 'compact'] as const;
export type UiDensity = (typeof UI_DENSITIES)[number];

export const OBSERVATION_STATUSES = [
  'observed',
  'suggested',
  'confirmed',
  'dismissed',
] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];

export interface InteractionPreferences {
  voice_first: boolean;
  show_suggestions: boolean;
  keyboard_first: boolean;
}

export interface UiPreferences {
  density: UiDensity;
  reduce_motion: boolean;
  compact_summaries: boolean;
}

export interface WorkHabits {
  planning_style: 'structured' | 'exploratory';
  focus_hours: string | null;
  pinned_project_ids: string[];
}

export interface ProjectPreference {
  project_id: string;
  note: string;
  response_length: ResponseLength | null;
  updated_at: string;
}

export interface OwnerProfile {
  owner_id: string;
  preferred_name: string | null;
  language: string;
  timezone: string;
  communication_style: CommunicationStyle;
  response_length: ResponseLength;
  explanation_level: ExplanationLevel;
  interaction_preferences: InteractionPreferences;
  ui_preferences: UiPreferences;
  work_habits: WorkHabits;
  goals: string[];
  project_preferences: ProjectPreference[];
  configured: boolean;
  version: number;
  created_at: string | null;
  updated_at: string | null;
}

export interface OwnerProfilePatch {
  preferred_name?: string | null;
  language?: string;
  timezone?: string;
  communication_style?: CommunicationStyle;
  response_length?: ResponseLength;
  explanation_level?: ExplanationLevel;
  interaction_preferences?: Partial<InteractionPreferences>;
  ui_preferences?: Partial<UiPreferences>;
  work_habits?: Partial<WorkHabits>;
  goals?: string[];
  project_preferences?: ProjectPreference[];
}

export interface PersonalizationObservation {
  observation_id: string;
  owner_id: string;
  category: 'interaction' | 'communication' | 'workflow' | 'ui' | 'project';
  signal_key: string;
  signal_value: string;
  label: string;
  confidence: number;
  status: ObservationStatus;
  evidence_count: number;
  project_id: string | null;
  source: string;
  first_seen_at: string;
  last_seen_at: string;
  dismissed_at: string | null;
  confirmed_at: string | null;
  version: number;
}

export interface PersonalizationSignal {
  category: PersonalizationObservation['category'];
  key: string;
  value: string;
  project_id?: string | null;
}

export interface PersonalizationContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export interface OwnerRulesState {
  owner_id: string;
  content: string;
  version: number;
  created_at: string | null;
  updated_at: string | null;
  is_empty: boolean;
}

export interface OwnerRuleVersion {
  version_id: string;
  owner_id: string;
  version: number;
  content: string;
  created_at: string;
  source: string;
}

export interface RuleConflict {
  code: string;
  message: string;
  severity: 'warning' | 'critical';
}

export interface MemoryConflict {
  category: MemoryCategory;
  title: string;
  entry_ids: string[];
  project_id: string | null;
  message: string;
}

export type PersonalizationOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; http_status: number };
