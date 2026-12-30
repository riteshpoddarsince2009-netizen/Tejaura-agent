export const SUPPORT_CHANNELS = ["email", "x_dm", "instagram_dm", "manual"] as const;
export type SupportChannel = (typeof SUPPORT_CHANNELS)[number];

export interface SupportThreadRecord {
  thread_id: string;
  owner_id: string;
  channel: SupportChannel;
  external_thread_id: string | null;
  customer_ref: string;
  subject: string;
  status: "open" | "pending_approval" | "resolved" | "escalated" | "closed";
  intent: string;
  sla_due_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportMessageRecord {
  message_id: string;
  thread_id: string;
  direction: "inbound" | "outbound";
  body: string;
  actor_id: string;
  created_at: string;
}

export interface SupportDraftRecord {
  draft_id: string;
  thread_id: string;
  body: string;
  policy_citation: string;
  status: "pending_approval" | "approved" | "sent" | "rejected" | "escalated";
  approval_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportIntentRecord {
  intent_id: string;
  owner_id: string;
  name: string;
  auto_send: boolean;
  requires_escalation: boolean;
  created_at: string;
}

export interface SupportSlaRecord {
  sla_id: string;
  owner_id: string;
  intent: string;
  response_minutes: number;
  escalation_minutes: number;
  created_at: string;
}

export interface SupportStore {
  close(): void;
  findThread(params: {
    ownerId: string;
    channel: SupportChannel;
    externalThreadId: string;
  }): SupportThreadRecord | null;
  createThread(thread: SupportThreadRecord): SupportThreadRecord;
  getThread(threadId: string, ownerId: string): SupportThreadRecord | null;
  updateThread(params: {
    threadId: string;
    ownerId: string;
    status?: SupportThreadRecord["status"];
    intent?: string;
    slaDueAt?: string | null;
    updatedAt: string;
  }): SupportThreadRecord | null;
  listThreads(
    ownerId: string,
    status?: SupportThreadRecord["status"],
    limit?: number,
  ): SupportThreadRecord[];
  addMessage(message: SupportMessageRecord): SupportMessageRecord;
  listMessages(threadId: string): SupportMessageRecord[];
  createDraft(draft: SupportDraftRecord): SupportDraftRecord;
  getDraft(draftId: string, ownerId: string): SupportDraftRecord | null;
  listDrafts(threadId: string): SupportDraftRecord[];
  updateDraft(params: {
    draftId: string;
    ownerId: string;
    status: SupportDraftRecord["status"];
    approvalId?: string | null;
    body?: string;
    updatedAt: string;
  }): SupportDraftRecord | null;
  upsertIntent(intent: SupportIntentRecord): SupportIntentRecord;
  getIntent(ownerId: string, name: string): SupportIntentRecord | null;
  upsertSla(sla: SupportSlaRecord): SupportSlaRecord;
  getSla(ownerId: string, intent: string): SupportSlaRecord | null;
}

export interface SupportSender {
  send(input: {
    thread: SupportThreadRecord;
    draft: SupportDraftRecord;
  }): Promise<{ external_message_id: string }>;
}

export interface SupportBriefProvider {
  getApprovedBrief(ownerId: string): {
    version: number;
    pricing: string;
    refund_policy: string;
    shipping_policy: string;
    escalation_rules: string;
    legal_policy: string;
  } | null;
}
