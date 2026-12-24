import type { PolicyActor } from '../../core/policy/index.ts';

export const AGENT_MESSAGE_CONTRACT_VERSION = '1.0' as const;

export const AGENT_MESSAGE_TYPES = [
  'task_request',
  'delegation',
  'progress_update',
  'result',
  'error',
  'cancellation',
  'approval_request',
  'review_request',
  'review_feedback',
  'handoff',
] as const;
export type AgentMessageType = (typeof AGENT_MESSAGE_TYPES)[number];

export const AGENT_MESSAGE_PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;
export type AgentMessagePriority = (typeof AGENT_MESSAGE_PRIORITIES)[number];

export const AGENT_MESSAGE_DELIVERY_STATUSES = [
  'queued',
  'processing',
  'delivered',
  'completed',
  'blocked',
  'failed',
  'expired',
  'cancelled',
  'rejected',
] as const;
export type AgentMessageDeliveryStatus = (typeof AGENT_MESSAGE_DELIVERY_STATUSES)[number];

export const AGENT_MESSAGE_ACK_STATUSES = ['pending', 'acknowledged', 'rejected'] as const;
export type AgentMessageAckStatus = (typeof AGENT_MESSAGE_ACK_STATUSES)[number];

export interface AgentMessageRecord {
  message_id: string;
  contract_version: typeof AGENT_MESSAGE_CONTRACT_VERSION;
  correlation_id: string;
  causation_id: string | null;
  parent_message_id: string | null;
  owner_id: string;
  sender_agent_id: string;
  sender_department_id: string;
  recipient_agent_id: string;
  recipient_department_id: string;
  mission_id: string | null;
  task_id: string | null;
  project_id: string | null;
  message_type: AgentMessageType;
  priority: AgentMessagePriority;
  payload_schema: string;
  payload: Record<string, unknown>;
  required_permissions: string[];
  created_at: string;
  expires_at: string;
  acknowledged_at: string | null;
  delivered_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  acknowledgement_status: AgentMessageAckStatus;
  delivery_status: AgentMessageDeliveryStatus;
  delivery_attempts: number;
  max_attempts: number;
  next_attempt_at: string | null;
  timeout_ms: number;
  last_error: string | null;
  result: Record<string, unknown> | null;
  approval_id: string | null;
  linked_task_id: string | null;
  idempotency_key: string | null;
  fingerprint: string;
  depth: number;
  max_depth: number;
  recovery_count: number;
  updated_at: string;
}

export interface AgentMessageEventRecord {
  event_id: number;
  message_id: string;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  actor_id: string;
  detail: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AgentMessagePatch {
  acknowledgement_status?: AgentMessageAckStatus;
  delivery_status?: AgentMessageDeliveryStatus;
  acknowledged_at?: string | null;
  delivered_at?: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  next_attempt_at?: string | null;
  last_error?: string | null;
  result?: Record<string, unknown> | null;
  approval_id?: string | null;
  linked_task_id?: string | null;
  recovery_count?: number;
  updated_at?: string;
}

export interface AgentMessageFilter {
  since?: string;
  agent_id?: string;
  sender_agent_id?: string;
  recipient_agent_id?: string;
  project_id?: string;
  mission_id?: string;
  task_id?: string;
  correlation_id?: string;
  message_type?: AgentMessageType;
  delivery_status?: AgentMessageDeliveryStatus;
  acknowledgement_status?: AgentMessageAckStatus;
  limit?: number;
}

export interface AgentMessageStore {
  createMessage(
    message: AgentMessageRecord,
    event: Omit<AgentMessageEventRecord, 'event_id'>,
  ): { created: boolean; message: AgentMessageRecord };
  getMessage(ownerId: string, messageId: string): AgentMessageRecord | null;
  findByIdempotencyKey(ownerId: string, key: string): AgentMessageRecord | null;
  findByFingerprint(
    ownerId: string,
    fingerprint: string,
    sinceIso: string,
  ): AgentMessageRecord | null;
  listMessages(ownerId: string, filter?: AgentMessageFilter): AgentMessageRecord[];
  listEvents(messageId: string): AgentMessageEventRecord[];
  claimDueMessages(
    nowIso: string,
    limit: number,
    ownerId?: string,
  ): AgentMessageRecord[];
  updateMessage(
    messageId: string,
    patch: AgentMessagePatch,
    event: Omit<AgentMessageEventRecord, 'event_id'>,
  ): AgentMessageRecord | null;
  expireMessages(nowIso: string, ownerId?: string): AgentMessageRecord[];
  recoverProcessing(olderThanIso: string, nowIso: string): AgentMessageRecord[];
  countMessages(
    ownerId: string,
    filter: Omit<AgentMessageFilter, 'limit'>,
  ): number;
  stats(ownerId: string, projectId?: string | null): {
    total: number;
    by_delivery_status: Record<string, number>;
    by_message_type: Record<string, number>;
    pending_acknowledgement: number;
    duplicate_risk: number;
  };
}

export interface SendAgentMessageInput {
  sender_agent_id: string;
  recipient_agent_id: string;
  message_type: AgentMessageType;
  priority?: AgentMessagePriority;
  correlation_id?: string;
  causation_id?: string | null;
  parent_message_id?: string | null;
  mission_id?: string | null;
  task_id?: string | null;
  project_id?: string | null;
  payload_schema: string;
  payload: Record<string, unknown>;
  required_permissions?: string[];
  expires_at?: string | null;
  timeout_ms?: number;
  max_attempts?: number;
  idempotency_key?: string | null;
  origin?: 'internal' | 'external';
}

export interface AgentMessageContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export interface AgentMessageExecutionResult {
  status: 'completed' | 'failed' | 'blocked' | 'needs_approval';
  result?: Record<string, unknown>;
  error?: { code: string; message: string; retryable?: boolean };
  task_id?: string;
  approval_id?: string;
}

export type AgentMessageExecutor = (
  message: AgentMessageRecord,
  signal: AbortSignal,
) => Promise<AgentMessageExecutionResult>;

export interface AgentMessageOutcome<T> {
  ok: boolean;
  data?: T;
  code?: string;
  error?: string;
  duplicate?: boolean;
  duplicate_reason?: string;
}

export interface AgentMessageDeliverySummary {
  claimed: number;
  completed: number;
  delivered: number;
  blocked: number;
  failed: number;
  retried: number;
  expired: number;
  cancelled: number;
  skipped: number;
}
