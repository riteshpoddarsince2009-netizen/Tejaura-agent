import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  SupportChannel,
  SupportDraftRecord,
  SupportIntentRecord,
  SupportMessageRecord,
  SupportSlaRecord,
  SupportStore,
  SupportThreadRecord,
} from "./support-types.ts";

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Support store requires a safe database path.");
  }
  return dbPath;
}

function toThread(row: Record<string, unknown>): SupportThreadRecord {
  return {
    thread_id: String(row.thread_id),
    owner_id: String(row.owner_id),
    channel: row.channel as SupportChannel,
    external_thread_id: row.external_thread_id === null ? null : String(row.external_thread_id),
    customer_ref: String(row.customer_ref),
    subject: String(row.subject),
    status: row.status as SupportThreadRecord["status"],
    intent: String(row.intent),
    sla_due_at: row.sla_due_at === null ? null : String(row.sla_due_at),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toMessage(row: Record<string, unknown>): SupportMessageRecord {
  return {
    message_id: String(row.message_id),
    thread_id: String(row.thread_id),
    direction: row.direction as SupportMessageRecord["direction"],
    body: String(row.body),
    actor_id: String(row.actor_id),
    created_at: String(row.created_at),
  };
}

function toDraft(row: Record<string, unknown>): SupportDraftRecord {
  return {
    draft_id: String(row.draft_id),
    thread_id: String(row.thread_id),
    body: String(row.body),
    policy_citation: String(row.policy_citation),
    status: row.status as SupportDraftRecord["status"],
    approval_id: row.approval_id === null ? null : String(row.approval_id),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteSupportStore implements SupportStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  findThread(params: {
    ownerId: string;
    channel: SupportChannel;
    externalThreadId: string;
  }): SupportThreadRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM support_threads WHERE owner_id = ? AND channel = ? AND external_thread_id = ?",
      )
      .get(params.ownerId, params.channel, params.externalThreadId) as
      Record<string, unknown> | undefined;
    return row ? toThread(row) : null;
  }

  createThread(thread: SupportThreadRecord): SupportThreadRecord {
    this.db
      .prepare(
        `INSERT INTO support_threads (
          thread_id, owner_id, channel, external_thread_id, customer_ref, subject,
          status, intent, sla_due_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        thread.thread_id,
        thread.owner_id,
        thread.channel,
        thread.external_thread_id,
        thread.customer_ref,
        thread.subject,
        thread.status,
        thread.intent,
        thread.sla_due_at,
        thread.created_at,
        thread.updated_at,
      );
    return thread;
  }

  getThread(threadId: string, ownerId: string): SupportThreadRecord | null {
    const row = this.db
      .prepare("SELECT * FROM support_threads WHERE thread_id = ? AND owner_id = ?")
      .get(threadId, ownerId) as Record<string, unknown> | undefined;
    return row ? toThread(row) : null;
  }

  updateThread(params: {
    threadId: string;
    ownerId: string;
    status?: SupportThreadRecord["status"];
    intent?: string;
    slaDueAt?: string | null;
    updatedAt: string;
  }): SupportThreadRecord | null {
    const existing = this.getThread(params.threadId, params.ownerId);
    if (!existing) return null;
    this.db
      .prepare(
        "UPDATE support_threads SET status = ?, intent = ?, sla_due_at = ?, updated_at = ? WHERE thread_id = ? AND owner_id = ?",
      )
      .run(
        params.status ?? existing.status,
        params.intent ?? existing.intent,
        params.slaDueAt === undefined ? existing.sla_due_at : params.slaDueAt,
        params.updatedAt,
        params.threadId,
        params.ownerId,
      );
    return this.getThread(params.threadId, params.ownerId);
  }

  listThreads(
    ownerId: string,
    status?: SupportThreadRecord["status"],
    limit = 100,
  ): SupportThreadRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM support_threads
         WHERE owner_id = ? AND (? IS NULL OR status = ?)
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(ownerId, status ?? null, status ?? null, Math.min(Math.max(limit, 1), 500)) as Record<
      string,
      unknown
    >[];
    return rows.map(toThread);
  }

  addMessage(message: SupportMessageRecord): SupportMessageRecord {
    this.db
      .prepare(
        "INSERT INTO support_messages (message_id, thread_id, direction, body, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        message.message_id,
        message.thread_id,
        message.direction,
        message.body,
        message.actor_id,
        message.created_at,
      );
    return message;
  }

  listMessages(threadId: string): SupportMessageRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM support_messages WHERE thread_id = ? ORDER BY created_at ASC")
      .all(threadId) as Record<string, unknown>[];
    return rows.map(toMessage);
  }

  createDraft(draft: SupportDraftRecord): SupportDraftRecord {
    this.db
      .prepare(
        `INSERT INTO support_drafts (
          draft_id, thread_id, body, policy_citation, status, approval_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        draft.draft_id,
        draft.thread_id,
        draft.body,
        draft.policy_citation,
        draft.status,
        draft.approval_id,
        draft.created_at,
        draft.updated_at,
      );
    return draft;
  }

  getDraft(draftId: string, ownerId: string): SupportDraftRecord | null {
    const row = this.db
      .prepare(
        `SELECT d.* FROM support_drafts d
         JOIN support_threads t ON t.thread_id = d.thread_id
         WHERE d.draft_id = ? AND t.owner_id = ?`,
      )
      .get(draftId, ownerId) as Record<string, unknown> | undefined;
    return row ? toDraft(row) : null;
  }

  listDrafts(threadId: string): SupportDraftRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM support_drafts WHERE thread_id = ? ORDER BY created_at DESC")
      .all(threadId) as Record<string, unknown>[];
    return rows.map(toDraft);
  }

  updateDraft(params: {
    draftId: string;
    ownerId: string;
    status: SupportDraftRecord["status"];
    approvalId?: string | null;
    body?: string;
    updatedAt: string;
  }): SupportDraftRecord | null {
    const existing = this.getDraft(params.draftId, params.ownerId);
    if (!existing) return null;
    this.db
      .prepare(
        "UPDATE support_drafts SET status = ?, approval_id = ?, body = ?, updated_at = ? WHERE draft_id = ?",
      )
      .run(
        params.status,
        params.approvalId === undefined ? existing.approval_id : params.approvalId,
        params.body === undefined ? existing.body : params.body,
        params.updatedAt,
        params.draftId,
      );
    return this.getDraft(params.draftId, params.ownerId);
  }

  upsertIntent(intent: SupportIntentRecord): SupportIntentRecord {
    this.db
      .prepare(
        `INSERT INTO support_intents (
          intent_id, owner_id, name, auto_send, requires_escalation, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, name) DO UPDATE SET
          auto_send = excluded.auto_send,
          requires_escalation = excluded.requires_escalation`,
      )
      .run(
        intent.intent_id,
        intent.owner_id,
        intent.name,
        intent.auto_send ? 1 : 0,
        intent.requires_escalation ? 1 : 0,
        intent.created_at,
      );
    return this.getIntent(intent.owner_id, intent.name)!;
  }

  getIntent(ownerId: string, name: string): SupportIntentRecord | null {
    const row = this.db
      .prepare("SELECT * FROM support_intents WHERE owner_id = ? AND name = ?")
      .get(ownerId, name) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      intent_id: String(row.intent_id),
      owner_id: String(row.owner_id),
      name: String(row.name),
      auto_send: Number(row.auto_send) === 1,
      requires_escalation: Number(row.requires_escalation) === 1,
      created_at: String(row.created_at),
    };
  }

  upsertSla(sla: SupportSlaRecord): SupportSlaRecord {
    this.db
      .prepare(
        `INSERT INTO support_sla (
          sla_id, owner_id, intent, response_minutes, escalation_minutes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        sla.sla_id,
        sla.owner_id,
        sla.intent,
        sla.response_minutes,
        sla.escalation_minutes,
        sla.created_at,
      );
    return sla;
  }

  getSla(ownerId: string, intent: string): SupportSlaRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM support_sla WHERE owner_id = ? AND intent = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(ownerId, intent) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      sla_id: String(row.sla_id),
      owner_id: String(row.owner_id),
      intent: String(row.intent),
      response_minutes: Number(row.response_minutes),
      escalation_minutes: Number(row.escalation_minutes),
      created_at: String(row.created_at),
    };
  }
}
