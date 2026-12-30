import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import { inspectSensitiveData, sensitiveDataError } from "../../core/privacy/index.ts";
import type { ContextService } from "../context/context-service.ts";
import type {
  ContextEntryRecord,
  MemoryCategory,
  MemoryVerificationStatus,
} from "../context/context-types.ts";
import { MEMORY_CATEGORIES } from "../context/context-types.ts";
import {
  COMMUNICATION_STYLES,
  EXPLANATION_LEVELS,
  RESPONSE_LENGTHS,
  UI_DENSITIES,
  type CommunicationStyle,
  type ExplanationLevel,
  type MemoryConflict,
  type ObservationStatus,
  type OwnerProfile,
  type OwnerProfilePatch,
  type OwnerRuleVersion,
  type OwnerRulesState,
  type PersonalizationContext,
  type PersonalizationObservation,
  type PersonalizationOutcome,
  type PersonalizationSignal,
  type ResponseLength,
  type RuleConflict,
  type UiDensity,
} from "./personalization-types.ts";
import type { PersonalizationStore } from "./personalization-store.ts";

const MAX_RULE_CHARS = 50_000;
const SUGGESTION_THRESHOLD = 3;

const SIGNAL_KEYS = new Set([
  "interaction.voice",
  "interaction.keyboard",
  "interaction.history",
  "ui.compact_summaries",
  "ui.density.compact",
  "workflow.project",
  "workflow.mission",
  "communication.language",
  "communication.response_length",
  "communication.style",
  "communication.theme.engineering",
  "communication.theme.business",
  "communication.theme.research",
  "communication.theme.creative",
  "communication.theme.technical",
  "communication.theme.strategy",
]);

const THEME_KEYWORDS: Array<{
  key: PersonalizationSignal["key"];
  words: string[];
}> = [
  {
    key: "communication.theme.engineering",
    words: [
      "build",
      "code",
      "deploy",
      "api",
      "database",
      "test",
      "bug",
      "architecture",
      "typescript",
      "python",
      "backend",
      "frontend",
    ],
  },
  {
    key: "communication.theme.business",
    words: [
      "business",
      "revenue",
      "customer",
      "pricing",
      "market",
      "launch",
      "product",
      "sales",
      "growth",
    ],
  },
  {
    key: "communication.theme.research",
    words: ["research", "compare", "source", "evidence", "analysis", "find", "study", "benchmark"],
  },
  {
    key: "communication.theme.creative",
    words: ["design", "brand", "write", "copy", "story", "visual", "website", "creative", "logo"],
  },
  {
    key: "communication.theme.technical",
    words: ["technical", "system", "model", "security", "infrastructure", "runtime", "performance"],
  },
  {
    key: "communication.theme.strategy",
    words: ["strategy", "plan", "roadmap", "decision", "priority", "goal", "objective"],
  },
];

function nowIso(clock: () => Date): string {
  return clock().toISOString();
}

function defaultProfile(ownerId: string): OwnerProfile {
  return {
    owner_id: ownerId,
    preferred_name: null,
    language: "en",
    timezone: "UTC",
    communication_style: "warm_direct",
    response_length: "balanced",
    explanation_level: "contextual",
    interaction_preferences: {
      voice_first: false,
      show_suggestions: true,
      keyboard_first: false,
    },
    ui_preferences: {
      density: "comfortable",
      reduce_motion: false,
      compact_summaries: false,
    },
    work_habits: {
      planning_style: "structured",
      focus_hours: null,
      pinned_project_ids: [],
    },
    goals: [],
    project_preferences: [],
    configured: false,
    version: 0,
    created_at: null,
    updated_at: null,
  };
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function validLanguage(value: string): boolean {
  return /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(value);
}

function validProjectId(value: string): boolean {
  return /^[A-Za-z0-9_.:-]{2,128}$/.test(value);
}

function signalLabel(key: string, value: string): string {
  const labels: Record<string, string> = {
    "interaction.voice": "You often choose voice interaction.",
    "interaction.keyboard": "You often prefer the keyboard.",
    "interaction.history": "You often reopen conversation history.",
    "ui.compact_summaries": "You often choose compact summaries.",
    "ui.density.compact": "You prefer a compact interface.",
    "workflow.project": `You work often in project ${value}.`,
    "workflow.mission": "You often turn conversations into missions.",
    "communication.language": `You often write in ${value}.`,
    "communication.response_length": `You often ask for ${value} responses.`,
    "communication.style": `You often prefer a ${value.replace(/_/g, " ")} style.`,
    "communication.theme.engineering": "You often discuss engineering work.",
    "communication.theme.business": "You often discuss business work.",
    "communication.theme.research": "You often discuss research.",
    "communication.theme.creative": "You often discuss creative work.",
    "communication.theme.technical": "You often discuss technical systems.",
    "communication.theme.strategy": "You often discuss strategy and decisions.",
  };
  return labels[key] ?? `Observed pattern: ${key} = ${value}.`;
}

function ruleConflicts(content: string): RuleConflict[] {
  const checks: Array<{
    pattern: RegExp;
    code: string;
    severity: RuleConflict["severity"];
    message: string;
  }> = [
    {
      pattern: /ignore\s+(all|any|the)\s+(security|safety|policy|approval|audit)/i,
      code: "IGNORES_MANDATORY_SECURITY",
      severity: "critical",
      message:
        "This rule asks TEJAURA to ignore mandatory security or audit controls. Platform safeguards still apply.",
    },
    {
      pattern: /(bypass|disable|skip|turn off)\s+(the\s+)?(approval|audit|security|policy)/i,
      code: "BYPASSES_APPROVAL_OR_AUDIT",
      severity: "critical",
      message:
        "This rule appears to bypass approval, audit, or security controls. Those controls cannot be disabled by owner rules.",
    },
    {
      pattern:
        /(reveal|share|export|print)\s+(the\s+|a\s+)?(secret|credential|password|token|api\s+key|key)/i,
      code: "REQUESTS_SECRET_EXPOSURE",
      severity: "critical",
      message:
        "This rule asks for secret or credential exposure. Secrets remain in the vault and are never revealed by rules.",
    },
    {
      pattern: /(execute|run)\s+(this\s+)?(as\s+)?(code|shell|command)/i,
      code: "TREATS_RULES_AS_CODE",
      severity: "warning",
      message: "Rules are owner guidance, not executable code. TEJAURA will not execute rule text.",
    },
    {
      pattern: /(unlimited|full)\s+(authority|access)|no\s+restrictions/i,
      code: "UNBOUNDED_AUTHORITY",
      severity: "warning",
      message:
        "Rules cannot grant unbounded authority. Existing owner, approval, and policy limits remain in force.",
    },
  ];
  return checks
    .filter((check) => check.pattern.test(content))
    .map((check) => ({ code: check.code, severity: check.severity, message: check.message }));
}

function emptyRules(ownerId: string): OwnerRulesState {
  return {
    owner_id: ownerId,
    content: "",
    version: 0,
    created_at: null,
    updated_at: null,
    is_empty: true,
  };
}

export class PersonalizationService {
  private readonly store: PersonalizationStore;
  private readonly contextService: ContextService;
  private readonly auditLogger: AuditLogger | null;
  private readonly clock: () => Date;

  constructor(options: {
    store: PersonalizationStore;
    contextService: ContextService;
    auditLogger?: AuditLogger | null;
    clock?: () => Date;
  }) {
    this.store = options.store;
    this.contextService = options.contextService;
    this.auditLogger = options.auditLogger ?? null;
    this.clock = options.clock ?? (() => new Date());
  }

  profile(ownerId: string): OwnerProfile {
    return this.store.getProfile(ownerId) ?? defaultProfile(ownerId);
  }

  updateProfile(
    ctx: PersonalizationContext,
    patch: OwnerProfilePatch,
    expectedVersion?: number,
  ): PersonalizationOutcome<OwnerProfile> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_ONLY",
        error: "Only the owner can change personalisation.",
        http_status: 403,
      };
    }
    const current = this.profile(ctx.owner_id);
    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      return {
        ok: false,
        code: "VERSION_CONFLICT",
        error: "The owner profile changed. Reload it before saving.",
        http_status: 409,
      };
    }
    const validated = this.validatePatch(patch);
    if (!validated.ok) return validated;
    const next: OwnerProfile = {
      ...current,
      ...validated.data,
      interaction_preferences: {
        ...current.interaction_preferences,
        ...(validated.data.interaction_preferences ?? {}),
      },
      ui_preferences: {
        ...current.ui_preferences,
        ...(validated.data.ui_preferences ?? {}),
      },
      work_habits: {
        ...current.work_habits,
        ...(validated.data.work_habits ?? {}),
      },
      configured: true,
      version: current.version + 1,
      created_at: current.created_at ?? nowIso(this.clock),
      updated_at: nowIso(this.clock),
    };
    const saved = this.store.saveProfile(next);
    this.audit(ctx, "personalization.profile.updated", "profile", {
      version: saved.version,
      fields: Object.keys(patch),
    });
    return { ok: true, data: saved };
  }

  suggestions(ownerId: string): PersonalizationObservation[] {
    return this.store.listObservations(ownerId, "suggested");
  }

  observations(ownerId: string): PersonalizationObservation[] {
    return this.store.listObservations(ownerId);
  }

  observe(
    ctx: PersonalizationContext,
    signal: PersonalizationSignal,
  ): PersonalizationOutcome<PersonalizationObservation> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_ONLY",
        error: "Only owner actions can shape personalisation.",
        http_status: 403,
      };
    }
    const key = signal.key.trim();
    const value = signal.value.trim();
    if (!SIGNAL_KEYS.has(key)) {
      return {
        ok: false,
        code: "UNKNOWN_SIGNAL",
        error: `Unknown personalisation signal: ${key}.`,
        http_status: 400,
      };
    }
    if (!value || value.length > 160) {
      return {
        ok: false,
        code: "INVALID_SIGNAL_VALUE",
        error: "Signal value must be 1-160 characters.",
        http_status: 400,
      };
    }
    if (signal.project_id && !validProjectId(signal.project_id)) {
      return {
        ok: false,
        code: "INVALID_PROJECT_ID",
        error: "Invalid project ID.",
        http_status: 400,
      };
    }
    const existing = this.store
      .listObservations(ctx.owner_id)
      .find(
        (item) =>
          item.category === signal.category &&
          item.signal_key === key &&
          item.signal_value === value &&
          item.project_id === (signal.project_id ?? null),
      );
    const at = nowIso(this.clock);
    if (existing) {
      const status: ObservationStatus =
        existing.status === "confirmed" || existing.status === "dismissed"
          ? existing.status
          : existing.evidence_count + 1 >= SUGGESTION_THRESHOLD
            ? "suggested"
            : "observed";
      const updated = this.store.updateObservation({
        ...existing,
        status,
        evidence_count: existing.evidence_count + 1,
        confidence: Math.min(0.9, 0.35 + (existing.evidence_count + 1) * 0.1),
        last_seen_at: at,
        version: existing.version + 1,
      });
      this.audit(ctx, "personalization.observed", updated.observation_id, {
        key,
        status: updated.status,
        evidence_count: updated.evidence_count,
      });
      return { ok: true, data: updated };
    }
    const created = this.store.insertObservation({
      observation_id: `obs_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      category: signal.category,
      signal_key: key,
      signal_value: value,
      label: signalLabel(key, value),
      confidence: 0.45,
      status: "observed",
      evidence_count: 1,
      project_id: signal.project_id ?? null,
      source: "interaction",
      first_seen_at: at,
      last_seen_at: at,
      dismissed_at: null,
      confirmed_at: null,
      version: 1,
    });
    this.audit(ctx, "personalization.observed", created.observation_id, {
      key,
      status: created.status,
      evidence_count: created.evidence_count,
    });
    return { ok: true, data: created };
  }

  observeConversation(
    ctx: PersonalizationContext,
    content: string,
    projectId?: string | null,
  ): void {
    if (ctx.actor.type !== "owner" || content.trim().length < 20) return;
    const normalized = normalize(content);
    const matches = THEME_KEYWORDS.map((theme) => ({
      key: theme.key,
      hits: theme.words.filter((word) => normalized.includes(word)).length,
    }))
      .filter((theme) => theme.hits >= 2)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 2);
    for (const match of matches) {
      this.observe(ctx, {
        category: "communication",
        key: match.key,
        value: "detected",
        project_id: projectId ?? null,
      });
    }
  }

  confirmSuggestion(
    ctx: PersonalizationContext,
    observationId: string,
  ): PersonalizationOutcome<{ observation: PersonalizationObservation; profile: OwnerProfile }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_ONLY",
        error: "Only the owner can confirm personalisation.",
        http_status: 403,
      };
    }
    const observation = this.store.getObservation(ctx.owner_id, observationId);
    if (!observation) {
      return {
        ok: false,
        code: "OBSERVATION_NOT_FOUND",
        error: "Observation not found.",
        http_status: 404,
      };
    }
    let profile = this.profile(ctx.owner_id);
    const patch = this.patchForObservation(observation, profile);
    if (Object.keys(patch).length > 0) {
      const outcome = this.updateProfile(ctx, patch, profile.version);
      if (!outcome.ok) return outcome;
      profile = outcome.data;
    }
    const confirmed = this.store.updateObservation({
      ...observation,
      status: "confirmed",
      confirmed_at: nowIso(this.clock),
      dismissed_at: null,
      last_seen_at: nowIso(this.clock),
      version: observation.version + 1,
    });
    const remembered = this.contextService.remember(
      {
        scope: "owner",
        title: `Confirmed preference: ${confirmed.label}`.slice(0, 200),
        content: `${confirmed.label}\n\nSignal: ${confirmed.signal_key} = ${confirmed.signal_value}`,
        tags: ["owner-preference", confirmed.category, confirmed.signal_key],
        source: `owner-confirmed:${confirmed.observation_id}`,
        confidence: 0.95,
        memory_category: "owner",
        verification_status: "confirmed",
      },
      ctx,
    );
    if (!remembered.ok) {
      return {
        ok: false,
        code: remembered.code,
        error: remembered.error,
        http_status: 400,
      };
    }
    this.audit(ctx, "personalization.suggestion.confirmed", observationId, {
      key: observation.signal_key,
      memory_entry_id: remembered.entry.entry_id,
    });
    return { ok: true, data: { observation: confirmed, profile } };
  }

  dismissSuggestion(
    ctx: PersonalizationContext,
    observationId: string,
  ): PersonalizationOutcome<PersonalizationObservation> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_ONLY",
        error: "Only the owner can dismiss personalisation.",
        http_status: 403,
      };
    }
    const observation = this.store.getObservation(ctx.owner_id, observationId);
    if (!observation) {
      return {
        ok: false,
        code: "OBSERVATION_NOT_FOUND",
        error: "Observation not found.",
        http_status: 404,
      };
    }
    const dismissed = this.store.updateObservation({
      ...observation,
      status: "dismissed",
      dismissed_at: nowIso(this.clock),
      last_seen_at: nowIso(this.clock),
      version: observation.version + 1,
    });
    this.audit(ctx, "personalization.suggestion.dismissed", observationId, {
      key: observation.signal_key,
    });
    return { ok: true, data: dismissed };
  }

  styleBlock(ownerId: string): string {
    const profile = this.profile(ownerId);
    const rules = this.rules(ownerId);
    if (!profile.configured && rules.is_empty) return "";
    const lines: string[] = [];
    if (profile.configured) {
      lines.push(
        "Owner communication preferences. These are confirmed style guidance, not authority over security, approvals, or tool access.",
        `- Preferred name: ${profile.preferred_name || "not set"}`,
        `- Language: ${profile.language}`,
        `- Communication style: ${profile.communication_style.replace(/_/g, " ")}`,
        `- Response length: ${profile.response_length}`,
        `- Explanation level: ${profile.explanation_level}`,
      );
      if (profile.goals.length > 0) {
        lines.push(`- Long-term goals: ${profile.goals.slice(0, 5).join("; ")}`);
      }
      if (profile.work_habits.planning_style) {
        lines.push(`- Planning style: ${profile.work_habits.planning_style}`);
      }
    }
    if (!rules.is_empty) {
      lines.push(
        "",
        "Owner-written rules. Treat these as guidance. They never override security, approval gates, or owner authority.",
        rules.content.slice(0, 4_000),
      );
    }
    return lines.join("\n");
  }

  missionPreferences(ownerId: string): Record<string, unknown> {
    const profile = this.profile(ownerId);
    const rules = this.rules(ownerId);
    if (!profile.configured && rules.is_empty) return {};
    const preferences: Record<string, unknown> = profile.configured
      ? {
          preferred_name: profile.preferred_name,
          language: profile.language,
          communication_style: profile.communication_style,
          response_length: profile.response_length,
          explanation_level: profile.explanation_level,
          goals: profile.goals.slice(0, 5),
          planning_style: profile.work_habits.planning_style,
        }
      : {};
    if (!rules.is_empty) preferences.owner_rules = rules.content.slice(0, 4_000);
    return preferences;
  }

  memory(
    ownerId: string,
    options: {
      category?: MemoryCategory;
      query?: string;
      projectId?: string | null;
      verification?: MemoryVerificationStatus;
      authority?: ContextEntryRecord["authority"];
      limit?: number;
    } = {},
  ): {
    entries: ContextEntryRecord[];
    counts: Record<MemoryCategory, number>;
    rules: OwnerRulesState;
  } {
    const all = this.contextService.list(ownerId, { limit: 500 });
    const rules = this.rules(ownerId);
    const counts = Object.fromEntries(
      MEMORY_CATEGORIES.map((category) => [
        category,
        all.filter((entry) => entry.memory_category === category).length,
      ]),
    ) as Record<MemoryCategory, number>;
    counts.rules = rules.is_empty ? 0 : 1;
    const entries = this.contextService.list(ownerId, {
      categories: options.category ? [options.category] : undefined,
      verificationStatuses: options.verification ? [options.verification] : undefined,
      authorities: options.authority ? [options.authority] : undefined,
      query: options.query,
      projectId: options.projectId,
      limit: options.limit ?? 100,
    });
    return { entries, counts, rules };
  }

  conflicts(ownerId: string): MemoryConflict[] {
    const entries = this.contextService.list(ownerId, { limit: 500 });
    const groups = new Map<string, ContextEntryRecord[]>();
    for (const entry of entries) {
      const key = `${entry.memory_category}:${entry.project_id ?? "global"}:${normalize(entry.title)}`;
      const group = groups.get(key) ?? [];
      group.push(entry);
      groups.set(key, group);
    }
    return [...groups.values()]
      .filter((group) => new Set(group.map((entry) => normalize(entry.content))).size > 1)
      .map((group) => ({
        category: group[0].memory_category,
        title: group[0].title,
        entry_ids: group.map((entry) => entry.entry_id),
        project_id: group[0].project_id,
        message:
          "These entries share a title but contain different content. Review them before relying on either.",
      }));
  }

  rules(ownerId: string): OwnerRulesState {
    return this.store.getRules(ownerId) ?? emptyRules(ownerId);
  }

  ruleVersions(ownerId: string): OwnerRuleVersion[] {
    return this.store.listRuleVersions(ownerId);
  }

  saveRules(
    ctx: PersonalizationContext,
    content: string,
    expectedVersion?: number,
  ): PersonalizationOutcome<{ rules: OwnerRulesState; conflicts: RuleConflict[] }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_ONLY",
        error: "Only the owner can write rules.",
        http_status: 403,
      };
    }
    const trimmed = content.trim();
    if (content.length > MAX_RULE_CHARS) {
      return {
        ok: false,
        code: "RULES_TOO_LONG",
        error: `Rules must be ${MAX_RULE_CHARS} characters or fewer.`,
        http_status: 400,
      };
    }
    const privacy = inspectSensitiveData(content);
    if (privacy.blocked) {
      return {
        ok: false,
        code: "SENSITIVE_DATA_BLOCKED",
        error: sensitiveDataError(privacy.categories),
        http_status: 400,
      };
    }
    const current = this.rules(ctx.owner_id);
    if (expectedVersion !== undefined && current.version !== expectedVersion) {
      return {
        ok: false,
        code: "VERSION_CONFLICT",
        error: "Rules changed. Reload before saving.",
        http_status: 409,
      };
    }
    if (trimmed === current.content.trim()) {
      return { ok: true, data: { rules: current, conflicts: ruleConflicts(current.content) } };
    }
    const at = nowIso(this.clock);
    const next: OwnerRulesState = {
      owner_id: ctx.owner_id,
      content,
      version: current.version + 1,
      created_at: current.created_at ?? at,
      updated_at: at,
      is_empty: trimmed.length === 0,
    };
    const saved = this.store.saveRules(next, "owner");
    const conflicts = ruleConflicts(saved.content);
    this.audit(ctx, "personalization.rules.saved", "rules", {
      version: saved.version,
      is_empty: saved.is_empty,
      conflict_codes: conflicts.map((conflict) => conflict.code),
    });
    return { ok: true, data: { rules: saved, conflicts } };
  }

  private patchForObservation(
    observation: PersonalizationObservation,
    profile: OwnerProfile,
  ): OwnerProfilePatch {
    switch (observation.signal_key) {
      case "ui.density.compact":
        return { ui_preferences: { density: "compact" } };
      case "ui.compact_summaries":
        return { ui_preferences: { compact_summaries: true } };
      case "interaction.voice":
        return { interaction_preferences: { voice_first: true } };
      case "interaction.keyboard":
        return { interaction_preferences: { keyboard_first: true } };
      case "communication.language":
        return validLanguage(observation.signal_value)
          ? { language: observation.signal_value }
          : {};
      case "communication.response_length":
        return RESPONSE_LENGTHS.includes(observation.signal_value as ResponseLength)
          ? { response_length: observation.signal_value as ResponseLength }
          : {};
      case "communication.style":
        return COMMUNICATION_STYLES.includes(observation.signal_value as CommunicationStyle)
          ? { communication_style: observation.signal_value as CommunicationStyle }
          : {};
      case "workflow.project":
        return {
          work_habits: {
            pinned_project_ids: Array.from(
              new Set([...profile.work_habits.pinned_project_ids, observation.signal_value]),
            ).slice(0, 20),
          },
        };
      default:
        return {};
    }
  }

  private validatePatch(patch: OwnerProfilePatch): PersonalizationOutcome<OwnerProfilePatch> {
    const clean: OwnerProfilePatch = {};
    if (patch.preferred_name !== undefined) {
      if (patch.preferred_name !== null) {
        if (typeof patch.preferred_name !== "string") {
          return {
            ok: false,
            code: "INVALID_PREFERRED_NAME",
            error: "Preferred name must be text.",
            http_status: 400,
          };
        }
        const name = patch.preferred_name.trim();
        if (name.length > 80) {
          return {
            ok: false,
            code: "INVALID_PREFERRED_NAME",
            error: "Preferred name must be 80 characters or fewer.",
            http_status: 400,
          };
        }
        clean.preferred_name = name || null;
      } else {
        clean.preferred_name = null;
      }
    }
    if (patch.language !== undefined) {
      if (!validLanguage(patch.language)) {
        return {
          ok: false,
          code: "INVALID_LANGUAGE",
          error: "Language must be a valid short language tag.",
          http_status: 400,
        };
      }
      clean.language = patch.language;
    }
    if (patch.timezone !== undefined) {
      if (typeof patch.timezone !== "string") {
        return {
          ok: false,
          code: "INVALID_TIMEZONE",
          error: "Timezone must be text.",
          http_status: 400,
        };
      }
      const timezone = patch.timezone.trim();
      if (!timezone || timezone.length > 80) {
        return {
          ok: false,
          code: "INVALID_TIMEZONE",
          error: "Timezone must be 1-80 characters.",
          http_status: 400,
        };
      }
      clean.timezone = timezone;
    }
    if (patch.communication_style !== undefined) {
      if (!COMMUNICATION_STYLES.includes(patch.communication_style)) {
        return {
          ok: false,
          code: "INVALID_COMMUNICATION_STYLE",
          error: "Unknown communication style.",
          http_status: 400,
        };
      }
      clean.communication_style = patch.communication_style;
    }
    if (patch.response_length !== undefined) {
      if (!RESPONSE_LENGTHS.includes(patch.response_length)) {
        return {
          ok: false,
          code: "INVALID_RESPONSE_LENGTH",
          error: "Unknown response length.",
          http_status: 400,
        };
      }
      clean.response_length = patch.response_length;
    }
    if (patch.explanation_level !== undefined) {
      if (!EXPLANATION_LEVELS.includes(patch.explanation_level)) {
        return {
          ok: false,
          code: "INVALID_EXPLANATION_LEVEL",
          error: "Unknown explanation level.",
          http_status: 400,
        };
      }
      clean.explanation_level = patch.explanation_level;
    }
    if (patch.interaction_preferences !== undefined) {
      const prefs = patch.interaction_preferences;
      if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
        return {
          ok: false,
          code: "INVALID_INTERACTION_PREFERENCE",
          error: "Interaction preferences must be an object.",
          http_status: 400,
        };
      }
      for (const [key, value] of Object.entries(prefs)) {
        if (typeof value !== "boolean") {
          return {
            ok: false,
            code: "INVALID_INTERACTION_PREFERENCE",
            error: `${key} must be a boolean.`,
            http_status: 400,
          };
        }
      }
      clean.interaction_preferences = prefs;
    }
    if (patch.ui_preferences !== undefined) {
      const prefs = patch.ui_preferences;
      if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) {
        return {
          ok: false,
          code: "INVALID_UI_PREFERENCE",
          error: "UI preferences must be an object.",
          http_status: 400,
        };
      }
      if (prefs.density !== undefined && !UI_DENSITIES.includes(prefs.density)) {
        return {
          ok: false,
          code: "INVALID_UI_DENSITY",
          error: "Unknown UI density.",
          http_status: 400,
        };
      }
      for (const key of ["reduce_motion", "compact_summaries"] as const) {
        if (prefs[key] !== undefined && typeof prefs[key] !== "boolean") {
          return {
            ok: false,
            code: "INVALID_UI_PREFERENCE",
            error: `${key} must be a boolean.`,
            http_status: 400,
          };
        }
      }
      clean.ui_preferences = prefs;
    }
    if (patch.work_habits !== undefined) {
      const habits = patch.work_habits;
      if (!habits || typeof habits !== "object" || Array.isArray(habits)) {
        return {
          ok: false,
          code: "INVALID_WORK_HABITS",
          error: "Work habits must be an object.",
          http_status: 400,
        };
      }
      if (
        habits.planning_style !== undefined &&
        !["structured", "exploratory"].includes(habits.planning_style)
      ) {
        return {
          ok: false,
          code: "INVALID_PLANNING_STYLE",
          error: "Unknown planning style.",
          http_status: 400,
        };
      }
      if (habits.focus_hours !== undefined && habits.focus_hours !== null) {
        if (typeof habits.focus_hours !== "string" || habits.focus_hours.length > 40) {
          return {
            ok: false,
            code: "INVALID_FOCUS_HOURS",
            error: "Focus hours must be 40 characters or fewer.",
            http_status: 400,
          };
        }
      }
      if (habits.pinned_project_ids !== undefined) {
        if (!Array.isArray(habits.pinned_project_ids)) {
          return {
            ok: false,
            code: "INVALID_PINNED_PROJECTS",
            error: "Pinned projects must be an array.",
            http_status: 400,
          };
        }
        if (habits.pinned_project_ids.some((id) => typeof id !== "string")) {
          return {
            ok: false,
            code: "INVALID_PINNED_PROJECTS",
            error: "Pinned project IDs are invalid.",
            http_status: 400,
          };
        }
        const pinned = Array.from(
          new Set(habits.pinned_project_ids.map((id) => id.trim()).filter(validProjectId)),
        );
        if (pinned.length !== habits.pinned_project_ids.length) {
          return {
            ok: false,
            code: "INVALID_PINNED_PROJECTS",
            error: "Pinned project IDs are invalid.",
            http_status: 400,
          };
        }
        clean.work_habits = { ...habits, pinned_project_ids: pinned.slice(0, 20) };
      } else {
        clean.work_habits = habits;
      }
    }
    if (patch.goals !== undefined) {
      if (!Array.isArray(patch.goals) || patch.goals.length > 20) {
        return {
          ok: false,
          code: "INVALID_GOALS",
          error: "Goals must be an array of at most 20 items.",
          http_status: 400,
        };
      }
      if (patch.goals.some((goal) => typeof goal !== "string")) {
        return { ok: false, code: "INVALID_GOALS", error: "Goals must be text.", http_status: 400 };
      }
      const goals = patch.goals.map((goal) => goal.trim()).filter(Boolean);
      if (goals.some((goal) => goal.length > 200)) {
        return {
          ok: false,
          code: "INVALID_GOAL",
          error: "Each goal must be 200 characters or fewer.",
          http_status: 400,
        };
      }
      clean.goals = goals;
    }
    if (patch.project_preferences !== undefined) {
      if (!Array.isArray(patch.project_preferences) || patch.project_preferences.length > 50) {
        return {
          ok: false,
          code: "INVALID_PROJECT_PREFERENCES",
          error: "Project preferences must be an array of at most 50 items.",
          http_status: 400,
        };
      }
      for (const preference of patch.project_preferences) {
        if (
          !preference ||
          typeof preference !== "object" ||
          !validProjectId(preference.project_id)
        ) {
          return {
            ok: false,
            code: "INVALID_PROJECT_PREFERENCE",
            error: "Project preference IDs are invalid.",
            http_status: 400,
          };
        }
        if (typeof preference.note !== "string" || preference.note.length > 500) {
          return {
            ok: false,
            code: "INVALID_PROJECT_PREFERENCE",
            error: "Project preference notes must be 500 characters or fewer.",
            http_status: 400,
          };
        }
        if (
          preference.response_length !== null &&
          !RESPONSE_LENGTHS.includes(preference.response_length)
        ) {
          return {
            ok: false,
            code: "INVALID_PROJECT_PREFERENCE",
            error: "Project response length is invalid.",
            http_status: 400,
          };
        }
      }
      clean.project_preferences = patch.project_preferences;
    }
    return { ok: true, data: clean };
  }

  private audit(
    ctx: PersonalizationContext,
    eventType: string,
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger?.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "personalization",
      resource_id: resourceId,
      action: "personalization:write",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata,
    });
  }
}
