import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type { HealthProber } from "./health-probe.ts";
import { HttpHealthProber } from "./health-probe.ts";
import type {
  ConnectionBlockedReason,
  ConnectionContext,
  ConnectionCredentialWriter,
  ConnectionInput,
  ConnectionOutcome,
  ConnectionRecord,
  ConnectionScopeDiff,
  ConnectionStore,
  DataClass,
  ServiceProfile,
} from "./connection-types.ts";
import { SERVICE_CATALOG } from "./connection-types.ts";

export interface ConnectionServiceOptions {
  store: ConnectionStore;
  auditLogger: AuditLogger;
  credentialWriter?: ConnectionCredentialWriter;
  credentialReader?: (secretRef: string) => string | null | Promise<string | null>;
  healthProber?: HealthProber;
  clock?: () => Date;
}

export class ConnectionService {
  private readonly store: ConnectionStore;
  private readonly auditLogger: AuditLogger;
  private readonly credentialWriter?: ConnectionCredentialWriter;
  private readonly credentialReader?: (secretRef: string) => string | null | Promise<string | null>;
  private readonly healthProber: HealthProber;
  private readonly clock: () => Date;

  constructor(options: ConnectionServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.credentialWriter = options.credentialWriter;
    this.credentialReader = options.credentialReader;
    this.healthProber = options.healthProber ?? new HttpHealthProber();
    this.clock = options.clock ?? (() => new Date());
  }

  catalog(): ServiceProfile[] {
    return Object.values(SERVICE_CATALOG);
  }

  async createConnection(
    ctx: ConnectionContext,
    input: ConnectionInput,
  ): Promise<ConnectionOutcome<{ connection: ConnectionRecord }>> {
    if (ctx.actor.type !== "owner") {
      return this.fail("OWNER_APPROVAL_REQUIRED", "Only the owner can add a connection.");
    }
    const profile = SERVICE_CATALOG[input.service_id];
    if (!profile) {
      return this.fail("UNKNOWN_SERVICE", "Unknown service_id.", "unknown_service");
    }
    const displayName = typeof input.display_name === "string" ? input.display_name.trim() : "";
    if (displayName.length < 2 || displayName.length > 120) {
      return this.fail("INVALID_DISPLAY_NAME", "display_name must be 2-120 characters.");
    }
    const requestedScopes = Array.isArray(input.scopes) ? input.scopes : profile.scopes;
    const unknownScope = requestedScopes.find((scope) => !profile.scopes.includes(scope));
    if (unknownScope) {
      return this.fail(
        "UNKNOWN_SCOPE",
        `Scope "${unknownScope}" is not supported by ${profile.service_id}.`,
      );
    }
    const now = this.clock().toISOString();
    const connectionId = `conn_${crypto.randomUUID()}`;
    let secretRef = typeof input.secret_ref === "string" ? input.secret_ref.trim() : "";
    if (!secretRef && typeof input.credential === "string" && input.credential.trim()) {
      if (!this.credentialWriter) {
        return this.fail(
          "VAULT_NOT_CONFIGURED",
          "A credential writer is required to store credentials.",
        );
      }
      secretRef = `TEJAURA_CONN_${profile.service_id.toUpperCase()}_${crypto
        .randomUUID()
        .replaceAll("-", "")
        .slice(0, 16)
        .toUpperCase()}`;
      await this.credentialWriter.write({
        key: secretRef,
        value: input.credential,
        scope: "external_credential",
      });
    }
    if (!secretRef) {
      if (profile.auth === "local") {
        secretRef = `LOCAL_${profile.service_id.toUpperCase()}`;
      } else {
        return this.fail(
          "MISSING_CREDENTIAL",
          "A vault secret_ref or credential is required.",
          "missing_credential",
        );
      }
    }
    const record: ConnectionRecord = {
      connection_id: connectionId,
      owner_id: ctx.owner_id,
      service_id: profile.service_id,
      display_name: displayName,
      endpoint: input.endpoint?.trim() || profile.default_endpoint || null,
      secret_ref: secretRef,
      status: "active",
      health: "unknown",
      scopes: requestedScopes,
      owner_notes: input.owner_notes?.trim() || null,
      version: 1,
      created_at: now,
      updated_at: now,
      last_validated_at: null,
    };
    this.store.createConnection(record);
    this.audit(ctx, "connection.created", "success", connectionId, {
      service_id: record.service_id,
      scopes: record.scopes,
    });
    return { ok: true, data: { connection: record } };
  }

  listConnections(ctx: ConnectionContext, limit = 50): ConnectionRecord[] {
    return this.store.listConnections(ctx.owner_id, limit);
  }

  getConnection(
    ctx: ConnectionContext,
    connectionId: string,
  ): ConnectionOutcome<{ connection: ConnectionRecord }> {
    const connection = this.store.getConnection(connectionId, ctx.owner_id);
    if (!connection) {
      return this.fail("CONNECTION_NOT_FOUND", "Connection not found.");
    }
    return { ok: true, data: { connection } };
  }

  diffScopes(connection: ConnectionRecord, requestedScopes: string[]): ConnectionScopeDiff {
    const current = new Set(connection.scopes);
    const requested = new Set(requestedScopes);
    return {
      added: [...requested].filter((scope) => !current.has(scope)),
      removed: [...current].filter((scope) => !requested.has(scope)),
    };
  }

  approveScopes(
    ctx: ConnectionContext,
    connectionId: string,
    scopes: string[],
  ): ConnectionOutcome<{ connection: ConnectionRecord; diff: ConnectionScopeDiff }> {
    if (ctx.actor.type !== "owner") {
      return this.fail("OWNER_APPROVAL_REQUIRED", "Only the owner can approve scopes.");
    }
    const connection = this.store.getConnection(connectionId, ctx.owner_id);
    if (!connection) return this.fail("CONNECTION_NOT_FOUND", "Connection not found.");
    const profile = SERVICE_CATALOG[connection.service_id];
    const unknownScope = scopes.find((scope) => !profile?.scopes.includes(scope));
    if (unknownScope) {
      return this.fail("UNKNOWN_SCOPE", `Scope "${unknownScope}" is not supported.`);
    }
    const diff = this.diffScopes(connection, scopes);
    const updated = this.store.updateConnection({
      connectionId,
      ownerId: ctx.owner_id,
      scopes,
      updatedAt: this.clock().toISOString(),
    });
    this.audit(ctx, "connection.scopes.approved", "success", connectionId, {
      added: diff.added,
      removed: diff.removed,
    });
    return { ok: true, data: { connection: updated!, diff } };
  }

  disableConnection(
    ctx: ConnectionContext,
    connectionId: string,
  ): ConnectionOutcome<{ connection: ConnectionRecord }> {
    return this.setStatus(ctx, connectionId, "disabled", "connection.disabled");
  }

  revokeConnection(
    ctx: ConnectionContext,
    connectionId: string,
  ): ConnectionOutcome<{ connection: ConnectionRecord }> {
    return this.setStatus(ctx, connectionId, "disabled", "connection.revoked");
  }

  async healthCheck(
    ctx: ConnectionContext,
    connectionId: string,
  ): Promise<ConnectionOutcome<{ connection: ConnectionRecord }>> {
    const connection = this.store.getConnection(connectionId, ctx.owner_id);
    if (!connection) return this.fail("CONNECTION_NOT_FOUND", "Connection not found.");
    if (!connection.endpoint) {
      return this.fail("ENDPOINT_NOT_CONFIGURED", "Connection has no endpoint to probe.");
    }
    const token = this.credentialReader ? await this.credentialReader(connection.secret_ref) : null;
    const result = await this.healthProber.probe({ endpoint: connection.endpoint, token });
    const updated = this.store.updateConnection({
      connectionId,
      ownerId: ctx.owner_id,
      health: result.health,
      lastValidatedAt: this.clock().toISOString(),
      updatedAt: this.clock().toISOString(),
    });
    this.audit(ctx, "connection.health.checked", "success", connectionId, {
      health: result.health,
      detail: result.detail,
    });
    return { ok: true, data: { connection: updated! } };
  }

  resolveForCall(
    ctx: ConnectionContext,
    serviceId: string,
    requiredScopes: string[] = [],
    dataClass: DataClass = "B",
  ): ConnectionOutcome<{ connection: ConnectionRecord }> {
    const profile = SERVICE_CATALOG[serviceId];
    if (!profile) {
      return this.fail("UNKNOWN_SERVICE", "Unknown service_id.", "missing_credential");
    }
    const connection = this.store.getByService(serviceId, ctx.owner_id);
    if (!connection) {
      return this.fail(
        "MISSING_CREDENTIAL",
        "No active connection is available.",
        "missing_credential",
      );
    }
    if (connection.health === "invalid" || connection.health === "unreachable") {
      return this.fail(
        "MISSING_CREDENTIAL",
        "The connection credential is not usable.",
        "missing_credential",
      );
    }
    const missing = requiredScopes.filter((scope) => !connection.scopes.includes(scope));
    if (missing.length > 0) {
      return this.fail(
        "MISSING_API_ACCESS",
        `Missing scopes: ${missing.join(", ")}.`,
        "missing_api_access",
      );
    }
    if (profile.model_provider && profile.external && (dataClass === "C" || dataClass === "D")) {
      return this.fail(
        "DATA_CLASS_BLOCKED",
        "Class C and D data must stay on a local model provider.",
        "data_class_blocked",
      );
    }
    return { ok: true, data: { connection } };
  }

  resolveModelProvider(
    ctx: ConnectionContext,
    serviceId: string,
    dataClass: DataClass,
  ): ConnectionOutcome<{ connection: ConnectionRecord }> {
    return this.resolveForCall(ctx, serviceId, ["model:chat"], dataClass);
  }

  registerConnection(
    ctx: ConnectionContext,
    input: ConnectionInput,
  ): Promise<ConnectionOutcome<{ connection: ConnectionRecord }>> {
    return this.createConnection(ctx, input);
  }

  resolveConnection(
    ctx: ConnectionContext,
    serviceId: string,
    requiredScopes: string[] = [],
    dataClass: DataClass = "B",
  ): ConnectionOutcome<{ connection: ConnectionRecord }> {
    return this.resolveForCall(ctx, serviceId, requiredScopes, dataClass);
  }

  checkHealth(
    ctx: ConnectionContext,
    connectionId: string,
  ): Promise<ConnectionOutcome<{ connection: ConnectionRecord }>> {
    return this.healthCheck(ctx, connectionId);
  }

  approveConnectionScopes(
    ctx: ConnectionContext,
    connectionId: string,
    scopes: string[],
  ): ConnectionOutcome<{ connection: ConnectionRecord; diff: ConnectionScopeDiff }> {
    return this.approveScopes(ctx, connectionId, scopes);
  }

  private setStatus(
    ctx: ConnectionContext,
    connectionId: string,
    status: "disabled",
    eventType: string,
  ): ConnectionOutcome<{ connection: ConnectionRecord }> {
    if (ctx.actor.type !== "owner") {
      return this.fail("OWNER_APPROVAL_REQUIRED", "Only the owner can change a connection.");
    }
    const updated = this.store.updateConnection({
      connectionId,
      ownerId: ctx.owner_id,
      status,
      updatedAt: this.clock().toISOString(),
    });
    if (!updated) return this.fail("CONNECTION_NOT_FOUND", "Connection not found.");
    this.audit(ctx, eventType, "success", connectionId, { status });
    return { ok: true, data: { connection: updated } };
  }

  private fail(
    code: string,
    error: string,
    blockedReason?: ConnectionBlockedReason,
  ): ConnectionOutcome<never> {
    return {
      ok: false,
      code,
      error,
      ...(blockedReason ? { blocked_reason: blockedReason } : {}),
    };
  }

  private audit(
    ctx: ConnectionContext,
    eventType: string,
    outcome: "success" | "failure" | "denied",
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "connection",
      resource_id: resourceId,
      action: "connection:manage",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
