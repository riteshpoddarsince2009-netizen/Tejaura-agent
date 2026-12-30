import type { AuditLogger } from "../../core/audit/index.ts";
import type { SettingsService } from "../settings/index.ts";
import type {
  StudyModeAction,
  StudyModeContext,
  StudyModeDecision,
  StudyModeOutcome,
  StudyModeStatus,
} from "./study-mode-types.ts";

const EXTERNAL_SEND_PATTERN = /(publish|post|send|email|tweet|telegram|discord|webhook)/i;
const SPEND_PATTERN = /(pay|payment|billing|purchase|checkout|spend|invoice)/i;
const DESTRUCTIVE_PATTERN = /(delete|drop|truncate|destroy|remove|uninstall|overwrite)/i;

export interface StudyModeServiceOptions {
  settings: SettingsService;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

export class StudyModeService {
  private readonly settings: SettingsService;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: StudyModeServiceOptions) {
    this.settings = options.settings;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  isEnabled(ctx: StudyModeContext): boolean {
    const result = this.settings.get(ctx, "study.mode");
    return result.ok && result.data.setting.value === true;
  }

  isDraftOnly(ctx: StudyModeContext): boolean {
    return this.isEnabled(ctx);
  }

  shouldQueueApprovals(ctx: StudyModeContext): boolean {
    return this.isEnabled(ctx);
  }

  getStatus(ctx: StudyModeContext): StudyModeStatus {
    return this.status(ctx);
  }

  status(ctx: StudyModeContext): StudyModeStatus {
    const enabled = this.isEnabled(ctx);
    const budget = this.settings.get(ctx, "study.budget_cap_usd");
    const mode = this.settings.get(ctx, "study.mode");
    return {
      enabled,
      budget_cap_usd:
        budget.ok && typeof budget.data.setting.value === "number" ? budget.data.setting.value : 5,
      draft_only: enabled,
      approvals_queued: enabled,
      triggers_paused: enabled,
      daily_brief_channel: "telegram",
      blocked_actions: enabled
        ? ["publish", "external_send", "spend", "destructive", "scheduled_trigger"]
        : [],
      updated_at: mode.ok ? mode.data.setting.updated_at : "",
    };
  }

  setEnabled(ctx: StudyModeContext, enabled: boolean): StudyModeOutcome<StudyModeStatus> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "OWNER_ONLY", error: "Only the owner can change Study mode." };
    }
    const updated = this.settings.set(ctx, "study.mode", enabled);
    if (!updated.ok) {
      return {
        ok: false,
        code: updated.code === "INVALID_SETTING" ? "INVALID_SETTING" : "OWNER_ONLY",
        error: updated.error,
      };
    }
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: enabled ? "study_mode.enabled" : "study_mode.disabled",
      resource_type: "settings",
      resource_id: "study.mode",
      action: "settings:update",
      outcome: "success",
      metadata: { enabled },
      correlation_id: ctx.correlation_id,
    });
    return { ok: true, data: this.status(ctx) };
  }

  enable(ctx: StudyModeContext): StudyModeOutcome<StudyModeStatus> {
    return this.setEnabled(ctx, true);
  }

  disable(ctx: StudyModeContext): StudyModeOutcome<StudyModeStatus> {
    return this.setEnabled(ctx, false);
  }

  checkAction(ctx: StudyModeContext, action: StudyModeAction): StudyModeDecision {
    if (!this.isEnabled(ctx)) {
      return { allowed: true, queued: false, code: null, reason: "Study mode is off." };
    }
    if (action.kind === "read" || action.kind === "draft" || action.kind === "daily_brief") {
      return {
        allowed: true,
        queued: false,
        code: null,
        reason: "Read and draft work is allowed.",
      };
    }
    if (action.kind === "approval") {
      return {
        allowed: false,
        queued: true,
        code: "STUDY_MODE_APPROVAL_QUEUED",
        reason: "Approvals need connectivity and wait until Study mode is off.",
      };
    }
    if (action.kind === "scheduled_trigger") {
      return {
        allowed: false,
        queued: false,
        code: "STUDY_MODE_TRIGGERS_PAUSED",
        reason: "Scheduled triggers are paused while Study mode is on.",
      };
    }
    if (action.kind === "destructive") {
      return {
        allowed: false,
        queued: false,
        code: "STUDY_MODE_DESTRUCTIVE_BLOCKED",
        reason: "Destructive tools are blocked while Study mode is on.",
      };
    }
    if (action.kind === "spend") {
      const cap = this.status(ctx).budget_cap_usd;
      if (typeof action.amount_usd === "number" && action.amount_usd > cap) {
        return {
          allowed: false,
          queued: false,
          code: "STUDY_MODE_BUDGET_CAP",
          reason: `Spending above the $${cap} Study mode cap is blocked.`,
        };
      }
      return {
        allowed: false,
        queued: false,
        code: "STUDY_MODE_DRAFT_ONLY",
        reason: "Spending is blocked while Study mode is on.",
      };
    }
    return {
      allowed: false,
      queued: false,
      code: "STUDY_MODE_DRAFT_ONLY",
      reason: "Publishing and external sends are blocked while Study mode is on.",
    };
  }

  guard(ctx: StudyModeContext, action: StudyModeAction): StudyModeDecision {
    return this.checkAction(ctx, action);
  }

  checkToolCall(
    ctx: StudyModeContext,
    input: { tool_name: string; destructive: boolean },
  ): StudyModeDecision {
    if (!this.isEnabled(ctx)) {
      return { allowed: true, queued: false, code: null, reason: "Study mode is off." };
    }
    if (input.destructive || DESTRUCTIVE_PATTERN.test(input.tool_name)) {
      return this.checkAction(ctx, { kind: "destructive", tool_name: input.tool_name });
    }
    if (SPEND_PATTERN.test(input.tool_name)) {
      return this.checkAction(ctx, { kind: "spend", tool_name: input.tool_name });
    }
    if (EXTERNAL_SEND_PATTERN.test(input.tool_name)) {
      return this.checkAction(ctx, { kind: "external_send", tool_name: input.tool_name });
    }
    return { allowed: true, queued: false, code: null, reason: "Tool is draft-safe." };
  }
}
