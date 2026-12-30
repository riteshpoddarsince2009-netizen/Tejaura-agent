import type { AuditLogger } from "../../core/audit/index.ts";
import type { StudyModeService } from "../study-mode/index.ts";
import type {
  ActiveModeView,
  ModeAction,
  ModeContext,
  ModeDecision,
  ModeOutcome,
  OperatingModeDefinition,
  OperatingModeId,
  OperatingModeState,
  OperatingModeStore,
} from "./mode-types.ts";

export const OPERATING_MODES: Record<OperatingModeId, OperatingModeDefinition> = {
  business_ops: {
    mode_id: "business_ops",
    name: "Business operations",
    active_packs: ["strategy", "support", "analytics"],
    allowed_actions: [
      "read",
      "draft",
      "research",
      "report",
      "brief",
      "evidence",
      "fetch",
      "approval",
    ],
    blocked_actions: ["spend", "destructive"],
    approval_policy: "Publishing and external sends require owner approval.",
    ui_accent: "jade",
    kpi_view: "operations-overview",
  },
  content: {
    mode_id: "content",
    name: "Content",
    active_packs: ["marketing"],
    allowed_actions: ["read", "draft", "schedule", "evidence", "report", "brief"],
    blocked_actions: ["spend", "destructive", "scan"],
    approval_policy: "Publishing requires owner approval.",
    ui_accent: "amber",
    kpi_view: "marketing-overview",
  },
  research: {
    mode_id: "research",
    name: "Research",
    active_packs: ["strategy"],
    allowed_actions: ["read", "fetch", "evidence", "report", "brief", "research"],
    blocked_actions: ["publish", "external_send", "spend", "destructive", "schedule"],
    approval_policy: "Publishing and spending are blocked.",
    ui_accent: "slate",
    kpi_view: "research-evidence",
  },
  study: {
    mode_id: "study",
    name: "Study",
    active_packs: [],
    allowed_actions: ["read", "daily_brief"],
    blocked_actions: [
      "draft",
      "research",
      "report",
      "brief",
      "evidence",
      "fetch",
      "publish",
      "external_send",
      "spend",
      "schedule",
      "scan",
      "write",
      "destructive",
      "approval",
    ],
    approval_policy: "Read-only. Every write and external send is blocked.",
    ui_accent: "indigo",
    kpi_view: "daily-brief",
  },
  security_audit: {
    mode_id: "security_audit",
    name: "Security audit",
    active_packs: ["security"],
    allowed_actions: ["read", "scan"],
    blocked_actions: [
      "draft",
      "research",
      "report",
      "brief",
      "publish",
      "external_send",
      "spend",
      "schedule",
      "write",
      "destructive",
      "approval",
    ],
    approval_policy: "Only scoped scans inside the active engagement.",
    ui_accent: "red",
    kpi_view: "security-findings",
  },
  chill: {
    mode_id: "chill",
    name: "Chill",
    active_packs: [],
    allowed_actions: ["read"],
    blocked_actions: [
      "draft",
      "research",
      "report",
      "brief",
      "evidence",
      "fetch",
      "publish",
      "external_send",
      "spend",
      "schedule",
      "scan",
      "write",
      "destructive",
      "approval",
      "daily_brief",
    ],
    approval_policy: "Read-only.",
    ui_accent: "quiet",
    kpi_view: "overview",
  },
};

const APPROVAL_GATED: Partial<Record<OperatingModeId, ModeAction[]>> = {
  business_ops: ["publish", "external_send"],
  content: ["publish", "external_send"],
};

export interface OperatingModeServiceOptions {
  store: OperatingModeStore;
  auditLogger: AuditLogger;
  studyMode?: Pick<StudyModeService, "isEnabled">;
  domains?: { enabledPackIds(ctx: ModeContext): string[] };
  clock?: () => Date;
}

export class OperatingModeService {
  private readonly store: OperatingModeStore;
  private readonly auditLogger: AuditLogger;
  private readonly studyMode?: OperatingModeServiceOptions["studyMode"];
  private readonly domains?: OperatingModeServiceOptions["domains"];
  private readonly clock: () => Date;

  constructor(options: OperatingModeServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.studyMode = options.studyMode;
    this.domains = options.domains;
    this.clock = options.clock ?? (() => new Date());
  }

  list(): OperatingModeDefinition[] {
    return Object.values(OPERATING_MODES);
  }

  active(ctx: ModeContext): ActiveModeView {
    const state = this.store.get(ctx.owner_id) ?? {
      owner_id: ctx.owner_id,
      mode_id: "business_ops" as OperatingModeId,
      activated_at: "",
      updated_at: "",
    };
    const mode = OPERATING_MODES[state.mode_id] ?? OPERATING_MODES.business_ops;
    return {
      mode,
      state,
      enabled_packs: this.domains?.enabledPackIds(ctx) ?? [],
    };
  }

  activate(ctx: ModeContext, modeId: string): ModeOutcome<ActiveModeView> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_ONLY",
        error: "Only the owner can change the operating mode.",
      };
    }
    const definition = OPERATING_MODES[modeId as OperatingModeId];
    if (!definition) {
      return { ok: false, code: "MODE_UNKNOWN", error: `Unknown operating mode: ${modeId}.` };
    }
    const now = this.clock().toISOString();
    const state: OperatingModeState = {
      owner_id: ctx.owner_id,
      mode_id: definition.mode_id,
      activated_at: now,
      updated_at: now,
    };
    const previousMode = this.store.get(ctx.owner_id)?.mode_id ?? null;
    this.store.set(state);
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "operating_mode.activated",
      resource_type: "operating_mode",
      resource_id: definition.mode_id,
      action: "operating_mode:activate",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { previous_mode: previousMode },
    });
    return { ok: true, data: this.active(ctx) };
  }

  canAct(ctx: ModeContext, action: ModeAction): ModeDecision {
    const active = this.active(ctx);
    const mode = active.mode;
    if (this.studyMode?.isEnabled(ctx)) {
      if (action === "read" || action === "daily_brief") {
        return {
          allowed: true,
          requires_approval: false,
          code: null,
          reason: "Study mode allows reads.",
        };
      }
      return {
        allowed: false,
        requires_approval: false,
        code: "MODE_STUDY_READ_ONLY",
        reason: "Study mode blocks every write and external send.",
      };
    }
    if (APPROVAL_GATED[mode.mode_id]?.includes(action)) {
      return {
        allowed: false,
        requires_approval: true,
        code: "MODE_APPROVAL_REQUIRED",
        reason: `${mode.name} requires owner approval for ${action}.`,
      };
    }
    if (mode.blocked_actions.includes(action) || !mode.allowed_actions.includes(action)) {
      return {
        allowed: false,
        requires_approval: false,
        code: mode.mode_id === "study" ? "MODE_STUDY_READ_ONLY" : "MODE_ACTION_BLOCKED",
        reason: `${action} is blocked in ${mode.name}.`,
      };
    }
    return { allowed: true, requires_approval: false, code: null, reason: `${action} is allowed.` };
  }

  require(ctx: ModeContext, action: ModeAction): ModeOutcome<true> {
    const decision = this.canAct(ctx, action);
    if (!decision.allowed) {
      return {
        ok: false,
        code: decision.code ?? "MODE_ACTION_BLOCKED",
        error: decision.reason,
      };
    }
    return { ok: true, data: true };
  }
}
