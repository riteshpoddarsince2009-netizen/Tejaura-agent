export type SettingValue = string | number | boolean | null;

export interface SettingDefinition {
  key: string;
  type: "string" | "number" | "boolean" | "enum";
  default: SettingValue;
  enum_values?: string[];
  min?: number;
  max?: number;
  description: string;
}

export const SETTING_DEFINITIONS: Record<string, SettingDefinition> = {
  "runtime.mode": {
    key: "runtime.mode",
    type: "enum",
    default: "local",
    enum_values: ["local", "hybrid"],
    description: "Local-only or hybrid runtime mode.",
  },
  "operator.timezone": {
    key: "operator.timezone",
    type: "string",
    default: "UTC",
    description: "IANA timezone used in briefs and schedules.",
  },
  "notifications.channel": {
    key: "notifications.channel",
    type: "enum",
    default: "none",
    enum_values: ["none", "telegram", "discord", "email"],
    description: "Default notification channel.",
  },
  "security.external_builder_allowed": {
    key: "security.external_builder_allowed",
    type: "boolean",
    default: false,
    description: "Owner decision for the external builder exception.",
  },
  "browser.allow_actions": {
    key: "browser.allow_actions",
    type: "boolean",
    default: false,
    description: "Allow browser actions beyond read-only inspection.",
  },
  "models.default_provider": {
    key: "models.default_provider",
    type: "enum",
    default: "ollama",
    enum_values: ["ollama", "local_openai", "groq", "gemini"],
    description: "Default model provider.",
  },
  "models.local_first": {
    key: "models.local_first",
    type: "boolean",
    default: true,
    description: "Prefer the local provider before an external fallback.",
  },
  "models.external_fallback": {
    key: "models.external_fallback",
    type: "boolean",
    default: false,
    description: "Allow an external fallback when the local provider is unavailable.",
  },
  "study.mode": {
    key: "study.mode",
    type: "boolean",
    default: false,
    description:
      "Draft-only study mode. Blocks publishing, external sends, spending, and destructive tools.",
  },
  "study.budget_cap_usd": {
    key: "study.budget_cap_usd",
    type: "number",
    default: 5,
    min: 0,
    max: 100,
    description: "Hard spend cap while study mode is enabled.",
  },
};

export interface SettingsContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" };
  owner_id: string;
  correlation_id: string;
}

export type SettingsOutcome<T> = { ok: true; data: T } | { ok: false; code: string; error: string };

export interface SettingRecord {
  key: string;
  value: SettingValue;
  version: number;
  updated_at: string;
}

export interface SettingsStore {
  close(): void;
  list(ownerId: string): SettingRecord[];
  get(ownerId: string, key: string): SettingRecord | null;
  set(input: {
    ownerId: string;
    key: string;
    value: SettingValue;
    updatedAt: string;
  }): SettingRecord;
  reset(ownerId: string, key: string): boolean;
}
