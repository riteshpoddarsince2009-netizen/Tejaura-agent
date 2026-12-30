import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import { constantTimeEqualStrings } from "../../core/security/index.ts";
import { inspectSensitiveData } from "../../core/privacy/index.ts";
import type {
  ConnectorBindingRecord,
  ConnectorDispatcher,
  ConnectorKind,
  ConnectorStore,
} from "./connector-types.ts";

export interface ConnectorContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" };
  owner_id: string;
  correlation_id: string;
}

export type ConnectorOutcome<T> =
  { ok: true; data: T } | { ok: false; code: string; error: string };

const BINDING_CODE_TTL_MS = 10 * 60 * 1000;
const BINDING_COMMAND = /^\/bind\s+(\S+)$/i;

function hashCode(code: string): string {
  return crypto.createHash("sha256").update(code).digest("hex");
}

function bindingCodeFromText(text: string): string | null {
  const command = text.trim().match(BINDING_COMMAND);
  if (command) return command[1];
  const candidate = text.trim();
  return /^[A-Za-z0-9_-]{16,64}$/.test(candidate) ? candidate : null;
}

export class ConnectorService {
  private readonly store: ConnectorStore;
  private readonly dispatcher: ConnectorDispatcher;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: {
    store: ConnectorStore;
    dispatcher: ConnectorDispatcher;
    auditLogger: AuditLogger;
    clock?: () => Date;
  }) {
    this.store = options.store;
    this.dispatcher = options.dispatcher;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  issueBindingCode(
    ctx: ConnectorContext,
    input: { connector: ConnectorKind; external_chat_id: string },
  ): ConnectorOutcome<{ binding_code: string; expires_note: string }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_EXCLUSIVE_ACTION_DENIED",
        error: "Only the owner can bind a connector.",
      };
    }
    if (!input.external_chat_id.trim()) {
      return { ok: false, code: "INVALID_CHAT_ID", error: "External chat id is required." };
    }
    const code = crypto.randomBytes(12).toString("base64url");
    const now = this.clock().toISOString();
    this.store.createBinding({
      binding_id: `binding_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      connector: input.connector,
      external_chat_id: input.external_chat_id.trim(),
      status: "active",
      binding_code_hash: hashCode(code),
      binding_code_used: false,
      created_at: now,
      updated_at: now,
    });
    return {
      ok: true,
      data: {
        binding_code: code,
        expires_note: "Send this code to the bot within 10 minutes. It is shown once.",
      },
    };
  }

  bind(
    connector: ConnectorKind,
    externalChatId: string,
    code: string,
  ): ConnectorOutcome<{ binding: ConnectorBindingRecord }> {
    const binding = this.store.getBinding(connector, externalChatId);
    if (!binding || binding.status !== "active" || !binding.binding_code_hash) {
      return { ok: false, code: "BINDING_NOT_FOUND", error: "No active binding request exists." };
    }
    if (binding.binding_code_used) {
      return { ok: false, code: "BINDING_ALREADY_USED", error: "Binding code was already used." };
    }
    const issuedAt = Date.parse(binding.updated_at);
    if (!Number.isFinite(issuedAt) || this.clock().getTime() - issuedAt > BINDING_CODE_TTL_MS) {
      return { ok: false, code: "BINDING_EXPIRED", error: "Binding code has expired." };
    }
    if (!constantTimeEqualStrings(hashCode(code), binding.binding_code_hash)) {
      return { ok: false, code: "INVALID_BINDING_CODE", error: "Binding code is invalid." };
    }
    const updated = this.store.createBinding({
      ...binding,
      binding_code_used: true,
      binding_code_hash: null,
      updated_at: this.clock().toISOString(),
    });
    return { ok: true, data: { binding: updated } };
  }

  async handleInbound(input: {
    connector: ConnectorKind;
    external_chat_id: string;
    text: string;
    correlation_id: string;
  }): Promise<ConnectorOutcome<{ reply: string; status: string }>> {
    const binding = this.store.getBinding(input.connector, input.external_chat_id);
    if (!binding || binding.status !== "active" || !binding.binding_code_used) {
      const code = bindingCodeFromText(input.text);
      if (code) {
        const bound = this.bind(input.connector, input.external_chat_id, code);
        if (bound.ok) {
          this.auditLogger.logEvent({
            actor_type: "adapter",
            actor_id: input.connector,
            event_type: "connector.binding.activated",
            resource_type: "conversation",
            resource_id: input.external_chat_id,
            action: "connector:bind",
            outcome: "success",
            metadata: { connector: input.connector, external_chat_id: input.external_chat_id },
            correlation_id: input.correlation_id,
          });
          return {
            ok: true,
            data: { reply: "Connector bound. Send a message to continue.", status: "ok" },
          };
        }
        if (bound.code !== "BINDING_NOT_FOUND") {
          return { ok: false, code: bound.code, error: bound.error };
        }
      }
      return { ok: false, code: "UNBOUND_CONNECTOR", error: "This chat is not bound to an owner." };
    }
    const text = input.text.trim();
    if (!text) return { ok: false, code: "EMPTY_MESSAGE", error: "Message text is required." };
    const privacy = inspectSensitiveData(text);
    if (privacy.blocked) {
      return {
        ok: false,
        code: "SENSITIVE_MESSAGE_BLOCKED",
        error: `Message contains blocked sensitive data: ${privacy.categories.join(", ")}.`,
      };
    }
    const result = await this.dispatcher({
      owner_id: binding.owner_id,
      connector: input.connector,
      external_chat_id: input.external_chat_id,
      text,
      correlation_id: input.correlation_id,
    });
    this.auditLogger.logEvent({
      actor_type: "adapter",
      actor_id: input.connector,
      event_type: "connector.message.handled",
      resource_type: "conversation",
      resource_id: result.run_id ?? input.external_chat_id,
      action: "conversation:message",
      outcome:
        result.status === "ok" ? "success" : result.status === "error" ? "failure" : "pending",
      metadata: { status: result.status, external_chat_id: input.external_chat_id },
      correlation_id: input.correlation_id,
    });
    return { ok: true, data: { reply: result.reply, status: result.status } };
  }

  listBindings(ownerId: string) {
    return this.store.listBindings(ownerId).map((binding) => ({
      ...binding,
      binding_code_hash: null,
    }));
  }

  revoke(connector: ConnectorKind, externalChatId: string): ConnectorOutcome<{ revoked: true }> {
    const updated = this.store.revokeBinding(connector, externalChatId, this.clock().toISOString());
    if (!updated) {
      return { ok: false, code: "BINDING_NOT_FOUND", error: "Binding was not found." };
    }
    return { ok: true, data: { revoked: true } };
  }
}
