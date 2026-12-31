import type { AuditLogger } from "../audit/index.ts";
import type { EncryptedEnvelope } from "../security/index.ts";
import type { EnvSecretProvider } from "./env-secret-provider.ts";

export const AIRLLM_WORKER_TOKEN_ENV_VAR = "TEJAURA_AIRLLM_WORKER_TOKEN";

export type SecretScope =
  | "worker_auth"
  | "external_credential"
  | "encryption_key"
  | "api_credential"
  | "oauth_token"
  | "runtime_token"
  | "general";

export interface SecretMetadata {
  key: string;
  source: "environment" | "encrypted_vault";
  scope: SecretScope | string;
  present: boolean;
  updated_at: string | null;
}

export interface EncryptedVaultEntry {
  key: string;
  scope: SecretScope | string;
  envelope: EncryptedEnvelope;
  created_at: string;
  updated_at: string;
}

export interface EncryptedVaultDocument {
  schemaVersion: "1.0.0";
  entries: Record<string, EncryptedVaultEntry>;
}

export interface EncryptedVaultBackend {
  load(): EncryptedVaultDocument;
  save(doc: EncryptedVaultDocument): void;
}

export type SecretOperationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; error: string };

export interface SecretsManagerOptions {
  masterKeyMaterial: Buffer | string;
  envProvider?: EnvSecretProvider;
  vaultBackend?: EncryptedVaultBackend;
  auditLogger?: AuditLogger;
  clock?: () => Date;
}
