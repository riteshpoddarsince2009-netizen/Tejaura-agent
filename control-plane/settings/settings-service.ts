import type { AuditLogger } from "../../core/audit/index.ts";
import type {
  SettingDefinition,
  SettingRecord,
  SettingsContext,
  SettingsOutcome,
  SettingsStore,
  SettingValue,
} from "./settings-types.ts";
import { SETTING_DEFINITIONS } from "./settings-types.ts";

const SECRET_KEY_PATTERN = /(secret|token|password|api[_-]?key|credential)/i;

export function validateSettingValue(
  definition: SettingDefinition,
  value: unknown,
): SettingsOutcome<SettingValue> {
  if (definition.type === "boolean") {
    if (typeof value !== "boolean") {
      return { ok: false, code: "INVALID_SETTING", error: `${definition.key} must be a boolean.` };
    }
    return { ok: true, data: value };
  }
  if (definition.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return { ok: false, code: "INVALID_SETTING", error: `${definition.key} must be a number.` };
    }
    if (definition.min !== undefined && value < definition.min) {
      return {
        ok: false,
        code: "INVALID_SETTING",
        error: `${definition.key} is below the minimum.`,
      };
    }
    if (definition.max !== undefined && value > definition.max) {
      return {
        ok: false,
        code: "INVALID_SETTING",
        error: `${definition.key} is above the maximum.`,
      };
    }
    return { ok: true, data: value };
  }
  if (definition.type === "enum") {
    if (typeof value !== "string" || !definition.enum_values?.includes(value)) {
      return {
        ok: false,
        code: "INVALID_SETTING",
        error: `${definition.key} must be one of: ${(definition.enum_values ?? []).join(", ")}.`,
      };
    }
    return { ok: true, data: value };
  }
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 200) {
    return {
      ok: false,
      code: "INVALID_SETTING",
      error: `${definition.key} must be a non-empty string.`,
    };
  }
  return { ok: true, data: value.trim() };
}

export interface SettingsServiceOptions {
  store: SettingsStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

export class SettingsService {
  private readonly store: SettingsStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: SettingsServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  definitions(): SettingDefinition[] {
    return Object.values(SETTING_DEFINITIONS);
  }

  list(ctx: SettingsContext): SettingRecord[] {
    const stored = new Map(this.store.list(ctx.owner_id).map((record) => [record.key, record]));
    return Object.values(SETTING_DEFINITIONS).map((definition) => {
      const record = stored.get(definition.key);
      return (
        record ?? {
          key: definition.key,
          value: definition.default,
          version: 0,
          updated_at: "",
        }
      );
    });
  }

  get(ctx: SettingsContext, key: string): SettingsOutcome<{ setting: SettingRecord }> {
    const definition = SETTING_DEFINITIONS[key];
    if (!definition) {
      return { ok: false, code: "UNKNOWN_SETTING", error: `Unknown setting: ${key}.` };
    }
    const record = this.store.get(ctx.owner_id, key);
    return {
      ok: true,
      data: {
        setting: record ?? { key, value: definition.default, version: 0, updated_at: "" },
      },
    };
  }

  set(
    ctx: SettingsContext,
    key: string,
    value: unknown,
  ): SettingsOutcome<{ setting: SettingRecord }> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "OWNER_ONLY", error: "Only the owner can change settings." };
    }
    if (SECRET_KEY_PATTERN.test(key)) {
      return {
        ok: false,
        code: "SECRET_SETTING_DENIED",
        error: "Secrets belong in the vault, not in settings.",
      };
    }
    const definition = SETTING_DEFINITIONS[key];
    if (!definition) {
      return { ok: false, code: "UNKNOWN_SETTING", error: `Unknown setting: ${key}.` };
    }
    const validated = validateSettingValue(definition, value);
    if (!validated.ok) return validated;
    const record = this.store.set({
      ownerId: ctx.owner_id,
      key,
      value: validated.data,
      updatedAt: this.clock().toISOString(),
    });
    this.audit(ctx, "settings.updated", key, { value: validated.data });
    return { ok: true, data: { setting: record } };
  }

  reset(ctx: SettingsContext, key: string): SettingsOutcome<{ reset: boolean }> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "OWNER_ONLY", error: "Only the owner can reset settings." };
    }
    if (!SETTING_DEFINITIONS[key]) {
      return { ok: false, code: "UNKNOWN_SETTING", error: `Unknown setting: ${key}.` };
    }
    const reset = this.store.reset(ctx.owner_id, key);
    this.audit(ctx, "settings.reset", key, { reset });
    return { ok: true, data: { reset } };
  }

  getAll(ctx: SettingsContext): SettingRecord[] {
    return this.list(ctx);
  }

  getSetting(ctx: SettingsContext, key: string): SettingsOutcome<{ setting: SettingRecord }> {
    return this.get(ctx, key);
  }

  update(
    ctx: SettingsContext,
    key: string,
    value: unknown,
  ): SettingsOutcome<{ setting: SettingRecord }> {
    return this.set(ctx, key, value);
  }

  private audit(
    ctx: SettingsContext,
    eventType: string,
    key: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "settings",
      resource_id: key,
      action: "settings:update",
      outcome: "success",
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
