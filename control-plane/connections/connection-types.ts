export const CONNECTION_STATUSES = ["draft", "active", "disabled", "deleted"] as const;
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

export const CONNECTION_HEALTH = [
  "unknown",
  "healthy",
  "degraded",
  "invalid",
  "unreachable",
] as const;
export type ConnectionHealth = (typeof CONNECTION_HEALTH)[number];

export { DATA_CLASSES } from "../../core/privacy/data-class.ts";
export type { DataClass } from "../../core/privacy/data-class.ts";

export interface ServiceProfile {
  service_id: string;
  label: string;
  category: "code" | "productivity" | "social" | "messaging" | "browser" | "model";
  auth: "oauth2" | "api_key" | "device" | "local";
  external: boolean;
  model_provider: boolean;
  scopes: string[];
  default_endpoint?: string;
}

export const SERVICE_CATALOG: Record<string, ServiceProfile> = {
  github: {
    service_id: "github",
    label: "GitHub",
    category: "code",
    auth: "oauth2",
    external: true,
    model_provider: false,
    scopes: ["repo:read", "repo:write", "issues:write", "pull_requests:write"],
    default_endpoint: "https://api.github.com",
  },
  google: {
    service_id: "google",
    label: "Google",
    category: "productivity",
    auth: "oauth2",
    external: true,
    model_provider: false,
    scopes: ["gmail.readonly", "drive.file", "calendar", "youtube.readonly"],
  },
  x: {
    service_id: "x",
    label: "X",
    category: "social",
    auth: "oauth2",
    external: true,
    model_provider: false,
    scopes: ["tweet.read", "tweet.write", "users.read"],
  },
  meta: {
    service_id: "meta",
    label: "Meta",
    category: "social",
    auth: "oauth2",
    external: true,
    model_provider: false,
    scopes: ["pages.read", "pages.manage", "instagram.basic"],
  },
  telegram: {
    service_id: "telegram",
    label: "Telegram",
    category: "messaging",
    auth: "api_key",
    external: true,
    model_provider: false,
    scopes: ["bot:send", "bot:read"],
  },
  discord: {
    service_id: "discord",
    label: "Discord",
    category: "messaging",
    auth: "api_key",
    external: true,
    model_provider: false,
    scopes: ["bot:send", "bot:read"],
  },
  browser: {
    service_id: "browser",
    label: "Browser",
    category: "browser",
    auth: "local",
    external: false,
    model_provider: false,
    scopes: ["browser:read", "browser:act"],
  },
  ollama: {
    service_id: "ollama",
    label: "Ollama",
    category: "model",
    auth: "local",
    external: false,
    model_provider: true,
    scopes: ["model:chat"],
    default_endpoint: "http://127.0.0.1:11434",
  },
  local_openai: {
    service_id: "local_openai",
    label: "Local OpenAI-compatible",
    category: "model",
    auth: "local",
    external: false,
    model_provider: true,
    scopes: ["model:chat"],
    default_endpoint: "http://127.0.0.1:8080/v1",
  },
  groq: {
    service_id: "groq",
    label: "Groq",
    category: "model",
    auth: "api_key",
    external: true,
    model_provider: true,
    scopes: ["model:chat"],
    default_endpoint: "https://api.groq.com/openai/v1",
  },
  gemini: {
    service_id: "gemini",
    label: "Gemini",
    category: "model",
    auth: "api_key",
    external: true,
    model_provider: true,
    scopes: ["model:chat"],
    default_endpoint: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
};

export interface ConnectionRecord {
  connection_id: string;
  owner_id: string;
  service_id: string;
  display_name: string;
  endpoint: string | null;
  secret_ref: string;
  status: ConnectionStatus;
  health: ConnectionHealth;
  scopes: string[];
  owner_notes: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  last_validated_at: string | null;
}

export interface ConnectionInput {
  service_id: string;
  display_name: string;
  scopes?: string[];
  endpoint?: string;
  secret_ref?: string;
  credential?: string;
  owner_notes?: string;
}

export interface ConnectionScopeDiff {
  added: string[];
  removed: string[];
}

export interface ConnectionContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" };
  owner_id: string;
  correlation_id: string;
}

export type ConnectionBlockedReason =
  "missing_credential" | "missing_api_access" | "data_class_blocked" | "unknown_service";

export type ConnectionOutcome<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      error: string;
      blocked_reason?: ConnectionBlockedReason;
    };

export interface ConnectionCredentialWriter {
  write(input: { key: string; value: string; scope: "external_credential" }): void | Promise<void>;
}

export interface ConnectionStore {
  close(): void;
  createConnection(record: ConnectionRecord): ConnectionRecord;
  getConnection(connectionId: string, ownerId: string): ConnectionRecord | null;
  getByService(serviceId: string, ownerId: string): ConnectionRecord | null;
  listConnections(ownerId: string, limit?: number): ConnectionRecord[];
  updateConnection(input: {
    connectionId: string;
    ownerId: string;
    status?: ConnectionStatus;
    health?: ConnectionHealth;
    scopes?: string[];
    endpoint?: string | null;
    ownerNotes?: string | null;
    lastValidatedAt?: string | null;
    updatedAt: string;
  }): ConnectionRecord | null;
  deleteConnection(connectionId: string, ownerId: string, updatedAt: string): boolean;
}
