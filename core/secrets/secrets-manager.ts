import type { AuditLogger } from "../audit/index.ts";
import { authorizeRbac, type RbacPrincipal } from "../rbac/index.ts";
import {
  constantTimeEqualStrings,
  decryptAes256Gcm,
  deriveAes256Key,
  encryptAes256Gcm,
} from "../security/index.ts";
import { EnvSecretProvider } from "./env-secret-provider.ts";
import {
  AIRLLM_WORKER_TOKEN_ENV_VAR,
  type EncryptedVaultBackend,
  type SecretMetadata,
  type SecretOperationResult,
  type SecretScope,
  type SecretsManagerOptions,
} from "./secret-types.ts";
import { InMemoryEncryptedVaultBackend } from "./vault-backends.ts";

const SECRET_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/;

/**
 * RBAC-enforced secrets manager with AES-256-GCM encrypted vault persistence,
 * environment isolation for runtime worker tokens, and value-free audit logs.
 */
export class SecretsManager {
  private readonly encryptionKey: Buffer;
  private readonly envProvider: EnvSecretProvider;
  private readonly vaultBackend: EncryptedVaultBackend;
  private readonly auditLogger?: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: SecretsManagerOptions) {
    this.encryptionKey = deriveAes256Key(options.masterKeyMaterial, "tejaura-secrets-vault-v1");
    this.envProvider = options.envProvider ?? new EnvSecretProvider();
    this.vaultBackend = options.vaultBackend ?? new InMemoryEncryptedVaultBackend();
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  private audit(params: {
    principal?: RbacPrincipal;
    key: string;
    event_type:
      | "secret.accessed"
      | "secret.stored"
      | "secret.rotated"
      | "secret.deleted"
      | "secret.access_denied";
    action: string;
    outcome: "success" | "denied" | "failure";
    correlation_id: string;
    metadata?: Record<string, unknown>;
  }): void {
    if (!this.auditLogger) return;
    this.auditLogger.logSecretAccess({
      actor_type: params.principal?.actor_type ?? "system",
      actor_id: params.principal?.actor_id || "unknown_actor",
      secret_key_name: params.key,
      event_type: params.event_type,
      action: params.action,
      outcome: params.outcome,
      correlation_id: params.correlation_id,
      metadata: params.metadata,
    });
  }

  assertPasswordDistinctFromWorkerToken(
    password: string,
  ): { ok: true } | { ok: false; code: string; error: string } {
    const workerToken = this.envProvider.get(AIRLLM_WORKER_TOKEN_ENV_VAR);
    if (workerToken && typeof password === "string" && constantTimeEqualStrings(password, workerToken)) {
      return {
        ok: false,
        code: "WORKER_TOKEN_PASSWORD_CONFLICT",
        error: "Owner password must not match the AirLLM runtime worker token.",
      };
    }
    return { ok: true };
  }

  getAirLlmWorkerToken(params: {
    principal: RbacPrincipal;
    correlation_id: string;
  }): SecretOperationResult<string> {
    const rbac = authorizeRbac({
      principal: params.principal,
      permission: "worker:airllm:token",
      resource_id: `secret:${AIRLLM_WORKER_TOKEN_ENV_VAR}`,
      correlation_id: params.correlation_id,
      auditLogger: this.auditLogger,
    });

    if (!rbac.allowed) {
      this.audit({
        principal: params.principal,
        key: AIRLLM_WORKER_TOKEN_ENV_VAR,
        event_type: "secret.access_denied",
        action: "worker:airllm:token",
        outcome: "denied",
        correlation_id: params.correlation_id,
        metadata: { reason_code: rbac.reason_code },
      });
      return { ok: false, code: rbac.reason_code, error: rbac.reason };
    }

    const token = this.envProvider.get(AIRLLM_WORKER_TOKEN_ENV_VAR);
    if (!token) {
      return {
        ok: false,
        code: "SECRET_NOT_FOUND",
        error: `Environment secret "${AIRLLM_WORKER_TOKEN_ENV_VAR}" is not configured.`,
      };
    }

    this.audit({
      principal: params.principal,
      key: AIRLLM_WORKER_TOKEN_ENV_VAR,
      event_type: "secret.accessed",
      action: "worker:airllm:token",
      outcome: "success",
      correlation_id: params.correlation_id,
      metadata: { source: "environment" },
    });

    return { ok: true, value: token };
  }

  setSecret(params: {
    principal: RbacPrincipal;
    key: string;
    value: string;
    scope?: SecretScope | string;
    correlation_id: string;
  }): SecretOperationResult<SecretMetadata> {
    const rbac = authorizeRbac({
      principal: params.principal,
      permission: "secrets:write",
      resource_id: `secret:${params.key}`,
      correlation_id: params.correlation_id,
      auditLogger: this.auditLogger,
    });

    if (!rbac.allowed) {
      this.audit({
        principal: params.principal,
        key: params.key,
        event_type: "secret.access_denied",
        action: "secrets:write",
        outcome: "denied",
        correlation_id: params.correlation_id,
        metadata: { reason_code: rbac.reason_code },
      });
      return { ok: false, code: rbac.reason_code, error: rbac.reason };
    }

    if (typeof params.key !== "string" || !SECRET_KEY_PATTERN.test(params.key)) {
      return {
        ok: false,
        code: "INVALID_SECRET_KEY",
        error: "Secret key name must match alphanumeric/dot/underscore/colon/hyphen format.",
      };
    }

    if (typeof params.value !== "string" || params.value.length === 0) {
      return {
        ok: false,
        code: "INVALID_SECRET_VALUE",
        error: "Secret value must be a non-empty string.",
      };
    }

    const nowIso = this.clock().toISOString();
    const doc = this.vaultBackend.load();
    const existing = doc.entries[params.key];
    const scope = params.scope ?? existing?.scope ?? "general";
    const envelope = encryptAes256Gcm(params.value, this.encryptionKey, `secret:${params.key}`);

    doc.entries[params.key] = {
      key: params.key,
      scope,
      envelope,
      created_at: existing?.created_at ?? nowIso,
      updated_at: nowIso,
    };
    this.vaultBackend.save(doc);

    this.audit({
      principal: params.principal,
      key: params.key,
      event_type: existing ? "secret.rotated" : "secret.stored",
      action: existing ? "secrets:rotate" : "secrets:write",
      outcome: "success",
      correlation_id: params.correlation_id,
      metadata: { scope, source: "encrypted_vault" },
    });

    return {
      ok: true,
      value: {
        key: params.key,
        source: "encrypted_vault",
        scope,
        present: true,
        updated_at: nowIso,
      },
    };
  }

  getSecret(params: {
    principal: RbacPrincipal;
    key: string;
    correlation_id: string;
  }): SecretOperationResult<string> {
    const rbac = authorizeRbac({
      principal: params.principal,
      permission: "secrets:read",
      resource_id: `secret:${params.key}`,
      correlation_id: params.correlation_id,
      auditLogger: this.auditLogger,
    });

    if (!rbac.allowed) {
      this.audit({
        principal: params.principal,
        key: params.key,
        event_type: "secret.access_denied",
        action: "secrets:read",
        outcome: "denied",
        correlation_id: params.correlation_id,
        metadata: { reason_code: rbac.reason_code },
      });
      return { ok: false, code: rbac.reason_code, error: rbac.reason };
    }

    const doc = this.vaultBackend.load();
    const entry = doc.entries[params.key];
    if (!entry) {
      return {
        ok: false,
        code: "SECRET_NOT_FOUND",
        error: `Secret "${params.key}" was not found in the encrypted vault.`,
      };
    }

    try {
      const value = decryptAes256Gcm(
        entry.envelope,
        this.encryptionKey,
        `secret:${params.key}`,
      );
      this.audit({
        principal: params.principal,
        key: params.key,
        event_type: "secret.accessed",
        action: "secrets:read",
        outcome: "success",
        correlation_id: params.correlation_id,
        metadata: { scope: entry.scope, source: "encrypted_vault" },
      });
      return { ok: true, value };
    } catch {
      this.audit({
        principal: params.principal,
        key: params.key,
        event_type: "secret.access_denied",
        action: "secrets:read",
        outcome: "failure",
        correlation_id: params.correlation_id,
        metadata: { reason_code: "SECRET_DECRYPTION_FAILED" },
      });
      return {
        ok: false,
        code: "SECRET_DECRYPTION_FAILED",
        error: "Encrypted secret could not be decrypted.",
      };
    }
  }

  deleteSecret(params: {
    principal: RbacPrincipal;
    key: string;
    correlation_id: string;
  }): SecretOperationResult<{ deleted: boolean }> {
    const rbac = authorizeRbac({
      principal: params.principal,
      permission: "secrets:write",
      resource_id: `secret:${params.key}`,
      correlation_id: params.correlation_id,
      auditLogger: this.auditLogger,
    });

    if (!rbac.allowed) {
      this.audit({
        principal: params.principal,
        key: params.key,
        event_type: "secret.access_denied",
        action: "secrets:write",
        outcome: "denied",
        correlation_id: params.correlation_id,
        metadata: { reason_code: rbac.reason_code },
      });
      return { ok: false, code: rbac.reason_code, error: rbac.reason };
    }

    const doc = this.vaultBackend.load();
    const existed = Object.prototype.hasOwnProperty.call(doc.entries, params.key);
    if (existed) {
      delete doc.entries[params.key];
      this.vaultBackend.save(doc);
      this.audit({
        principal: params.principal,
        key: params.key,
        event_type: "secret.deleted",
        action: "secrets:write",
        outcome: "success",
        correlation_id: params.correlation_id,
      });
    }

    return { ok: true, value: { deleted: existed } };
  }

  listMetadata(params: {
    principal: RbacPrincipal;
    correlation_id: string;
  }): SecretOperationResult<SecretMetadata[]> {
    const rbac = authorizeRbac({
      principal: params.principal,
      permission: "secrets:inventory",
      resource_id: "secrets:inventory",
      correlation_id: params.correlation_id,
      auditLogger: this.auditLogger,
    });

    if (!rbac.allowed) {
      return { ok: false, code: rbac.reason_code, error: rbac.reason };
    }

    const items: SecretMetadata[] = [
      {
        key: AIRLLM_WORKER_TOKEN_ENV_VAR,
        source: "environment",
        scope: "runtime:airllm",
        present: this.envProvider.has(AIRLLM_WORKER_TOKEN_ENV_VAR),
        updated_at: null,
      },
    ];

    const doc = this.vaultBackend.load();
    for (const entry of Object.values(doc.entries)) {
      items.push({
        key: entry.key,
        source: "encrypted_vault",
        scope: entry.scope,
        present: true,
        updated_at: entry.updated_at,
      });
    }

    return { ok: true, value: items };
  }
}
