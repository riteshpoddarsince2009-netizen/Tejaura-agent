export const TRIGGER_EVENT_TYPES = [
  'support.message.received',
  'research.evidence.recorded',
  'mission.failed',
  'approval.decided',
  'publishing.content.failed',
] as const;

export type TriggerEventType = (typeof TRIGGER_EVENT_TYPES)[number];

export interface TriggerDefinitionRecord {
  trigger_id: string;
  owner_id: string;
  name: string;
  kind: 'cron' | 'event';
  cron_expression: string | null;
  event_type: string | null;
  filter: Record<string, unknown>;
  action: Record<string, unknown>;
  enabled: boolean;
  last_fired_at: string | null;
  last_evaluated_at: string | null;
  last_missed_at: string | null;
  missed_count: number;
  created_at: string;
  updated_at: string;
}

export interface TriggerFireRecord {
  fire_id: string;
  trigger_id: string;
  slot_key: string;
  fired_at: string;
  outcome: string;
  detail: string;
}

export interface TriggerStore {
  close(): void;
  createTrigger(trigger: TriggerDefinitionRecord): TriggerDefinitionRecord;
  getTrigger(triggerId: string, ownerId: string): TriggerDefinitionRecord | null;
  listTriggers(ownerId: string): TriggerDefinitionRecord[];
  listEnabledTriggers(): TriggerDefinitionRecord[];
  updateTrigger(params: {
    triggerId: string;
    ownerId: string;
    enabled?: boolean;
    lastFiredAt?: string | null;
    lastEvaluatedAt?: string | null;
    lastMissedAt?: string | null;
    missedCount?: number;
    updatedAt: string;
  }): TriggerDefinitionRecord | null;
  getFire(triggerId: string, slotKey: string): TriggerFireRecord | null;
  recordFire(fire: TriggerFireRecord): TriggerFireRecord;
  listFires(triggerId: string, limit?: number): TriggerFireRecord[];
}

export interface TriggerActionHandlerInput {
  trigger: TriggerDefinitionRecord;
  payload: Record<string, unknown>;
  slot_key: string;
}

export type TriggerActionHandler = (
  input: TriggerActionHandlerInput,
) => Promise<{ outcome: 'success' | 'failed' | 'skipped'; detail: string }>;
