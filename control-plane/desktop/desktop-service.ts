import crypto from "node:crypto";

import type { ApprovalService } from "../../core/approvals/index.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import type { DeviceRecord } from "../devices/device-types.ts";
import { desktopTool, DESKTOP_TOOL_DEFINITIONS } from "./desktop-tool-catalogue.ts";
import type {
  DesktopActionEventRecord,
  DesktopActionFilters,
  DesktopActionRecord,
  DesktopContext,
  DesktopDeviceContext,
  DesktopHud,
  DesktopOutcome,
  DesktopPreview,
  DesktopSessionRecord,
  DesktopStore,
  DesktopToolDefinition,
} from "./desktop-types.ts";

export interface DesktopServiceOptions {
  store: DesktopStore;
  auditLogger: AuditLogger;
  approvals?: ApprovalService;
  deviceLookup?: (deviceId: string, ownerId: string) => DeviceRecord | null;
  clock?: () => Date;
  actionTtlMs?: number;
  sessionTtlMs?: number;
}

export interface StartDesktopSessionInput {
  device_id: string;
  mode?: string;
  visible?: boolean;
  recording?: boolean;
  gesture_enabled?: boolean;
  voice_enabled?: boolean;
  wake_word?: string;
  emergency_stop_hotkey?: string;
  current_task?: string;
  steps?: string[];
}

export interface DesktopActionInput {
  tool_name: string;
  title: string;
  args?: Record<string, unknown>;
  expires_in_ms?: number;
}

export interface DesktopResultInput {
  status: "completed" | "failed";
  result?: Record<string, unknown>;
  evidence?: string[];
  failure_code?: string;
}

const DEFAULT_MODE = "companion";
const DEFAULT_WAKE_WORD = "tejaura";
const DEFAULT_HOTKEY = "Ctrl+Shift+Escape";
const ALLOWED_TERMINAL = new Set(["ls", "cat", "grep", "date", "whoami", "pwd"]);
const FORBIDDEN_TARGET_TERMS = [
  "bank",
  "banking",
  "credential",
  "password manager",
  "1password",
  "bitwarden",
  "keychain",
  "wallet",
  "payment card",
  "credit card",
  "webcam",
  "camera recording",
  "bluetooth",
  "ble scan",
  "rf scan",
];
const SENSITIVE_PATH_TERMS = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".env",
  "keychain",
  "passwords",
  "wallet",
  "credentials",
  "bank",
];
const SHELL_META = /[;&|`$<>\n\r]/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return null;
  return trimmed;
}

function stringList(value: unknown, max = 20): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .slice(0, max);
}

function containsForbiddenTerm(value: string): string | null {
  const normalized = value.toLowerCase();
  return FORBIDDEN_TARGET_TERMS.find((term) => normalized.includes(term)) ?? null;
}

function containsSensitivePath(value: string): string | null {
  const normalized = value.toLowerCase();
  return SENSITIVE_PATH_TERMS.find((term) => normalized.includes(term)) ?? null;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class DesktopCompanionService {
  private readonly store: DesktopStore;
  private readonly auditLogger: AuditLogger;
  private readonly approvals?: ApprovalService;
  private readonly deviceLookup?: DesktopServiceOptions["deviceLookup"];
  private readonly clock: () => Date;
  private readonly actionTtlMs: number;
  private readonly sessionTtlMs: number;

  constructor(options: DesktopServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.approvals = options.approvals;
    this.deviceLookup = options.deviceLookup;
    this.clock = options.clock ?? (() => new Date());
    this.actionTtlMs = options.actionTtlMs ?? 10 * 60_000;
    this.sessionTtlMs = options.sessionTtlMs ?? 8 * 60 * 60_000;
  }

  listTools(ctx: DesktopContext): DesktopOutcome<{ tools: DesktopToolDefinition[] }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    return { ok: true, data: { tools: DESKTOP_TOOL_DEFINITIONS.map(clone) } };
  }

  startSession(
    ctx: DesktopContext,
    input: StartDesktopSessionInput,
  ): DesktopOutcome<{ session: DesktopSessionRecord }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const deviceId = text(input?.device_id, 3, 200);
    if (!deviceId) return this.fail("DESKTOP_DEVICE_REQUIRED", "A paired device_id is required.");
    if (this.deviceLookup) {
      const device = this.deviceLookup(deviceId, ctx.owner_id);
      if (!device || device.status !== "active") {
        return this.fail(
          "DESKTOP_DEVICE_NOT_ACTIVE",
          "The desktop client is not paired or is revoked.",
        );
      }
    }
    const mode = text(input.mode, 2, 40) ?? DEFAULT_MODE;
    const wakeWord = text(input.wake_word, 2, 40) ?? DEFAULT_WAKE_WORD;
    const hotkey = text(input.emergency_stop_hotkey, 4, 80) ?? DEFAULT_HOTKEY;
    const now = this.clock();
    const nowIso = now.toISOString();
    const existing = this.store.getActiveSessionForDevice(deviceId, ctx.owner_id);
    if (existing) {
      this.stopSessionInternal(
        existing,
        ctx,
        "Superseded by a new desktop session.",
        nowIso,
        false,
      );
    }
    const session = this.store.createSession({
      session_id: `dsk_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      device_id: deviceId,
      status: "active",
      mode,
      visible: input.visible !== false,
      recording: input.recording !== false,
      gesture_enabled: input.gesture_enabled === true,
      voice_enabled: input.voice_enabled !== false,
      wake_word: wakeWord,
      emergency_stop_hotkey: hotkey,
      current_task: text(input.current_task, 0, 300),
      steps: stringList(input.steps, 50),
      last_heartbeat_at: nowIso,
      started_at: nowIso,
      updated_at: nowIso,
      stopped_at: null,
      stop_reason: null,
      emergency_stopped_at: null,
      expires_at: new Date(now.getTime() + this.sessionTtlMs).toISOString(),
    });
    this.recordEvent(session.session_id, null, ctx.owner_id, "session.started", {
      device_id: deviceId,
      mode,
      visible: session.visible,
      recording: session.recording,
      gesture_enabled: session.gesture_enabled,
      wake_word: wakeWord,
      emergency_stop_hotkey: hotkey,
    });
    this.audit(ctx, "desktop.session.started", "success", session.session_id, {
      device_id: deviceId,
      mode,
      visible: session.visible,
      recording: session.recording,
    });
    return { ok: true, data: { session: clone(session) } };
  }

  listSessions(ctx: DesktopContext, limit = 50): DesktopSessionRecord[] {
    if (ctx.actor.type !== "owner") return [];
    return this.store.listSessions(ctx.owner_id, limit).map(clone);
  }

  getSession(
    ctx: DesktopContext,
    sessionId: string,
  ): DesktopOutcome<{ session: DesktopSessionRecord }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const session = this.store.getSession(sessionId, ctx.owner_id);
    if (!session) return this.notFound("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    if (this.expireSessionIfNeeded(session)) {
      return this.fail("DESKTOP_SESSION_EXPIRED", "Desktop session expired.");
    }
    return { ok: true, data: { session: clone(session) } };
  }

  updateSession(
    ctx: DesktopContext,
    sessionId: string,
    input: { current_task?: string | null; steps?: string[] },
  ): DesktopOutcome<{ session: DesktopSessionRecord }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const active = this.requireActiveSession(ctx, sessionId);
    if (!active.ok) return active;
    const patch: Parameters<DesktopStore["updateSession"]>[2] = {
      updated_at: this.clock().toISOString(),
    };
    if (input.current_task !== undefined) {
      patch.current_task = input.current_task === null ? null : text(input.current_task, 0, 300);
    }
    if (input.steps !== undefined) patch.steps = stringList(input.steps, 50);
    const session = this.store.updateSession(
      sessionId,
      ctx.owner_id,
      patch,
      this.clock().toISOString(),
    );
    if (!session) return this.notFound("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    this.recordEvent(sessionId, null, ctx.owner_id, "session.updated", {
      current_task: session.current_task,
      steps: session.steps,
    });
    return { ok: true, data: { session: clone(session) } };
  }

  hud(ctx: DesktopContext, sessionId: string): DesktopOutcome<{ hud: DesktopHud }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const active = this.requireActiveSession(ctx, sessionId);
    if (!active.ok) return active;
    const pending = this.store
      .listActions(ctx.owner_id, { session_id: sessionId, limit: 200 })
      .filter((action) => action.status === "pending_owner" || action.status === "pending_confirm");
    return {
      ok: true,
      data: {
        hud: {
          session: clone(active.data.session),
          current_task: active.data.session.current_task,
          steps: [...active.data.session.steps],
          mode: active.data.session.mode,
          recording: active.data.session.recording,
          visible: active.data.session.visible,
          emergency_stop_hotkey: active.data.session.emergency_stop_hotkey,
          pending_actions: pending.length,
          recent_events: this.store
            .listEvents(ctx.owner_id, { session_id: sessionId, limit: 20 })
            .map(clone),
        },
      },
    };
  }

  activeSessionForDevice(
    deviceCtx: DesktopDeviceContext,
  ): DesktopOutcome<{ session: DesktopSessionRecord | null }> {
    if (deviceCtx.actor.type !== "adapter") {
      return this.fail("DESKTOP_DEVICE_AUTH_REQUIRED", "A paired desktop client is required.");
    }
    const session = this.store.getActiveSessionForDevice(deviceCtx.device_id, deviceCtx.owner_id);
    if (!session) return { ok: true, data: { session: null } };
    if (this.expireSessionIfNeeded(session)) {
      return { ok: true, data: { session: null } };
    }
    return { ok: true, data: { session: clone(session) } };
  }

  deviceHud(
    deviceCtx: DesktopDeviceContext,
    sessionId: string,
  ): DesktopOutcome<{ hud: DesktopHud }> {
    if (deviceCtx.actor.type !== "adapter") {
      return this.fail("DESKTOP_DEVICE_AUTH_REQUIRED", "A paired desktop client is required.");
    }
    const session = this.store.getSession(sessionId, deviceCtx.owner_id);
    if (!session) return this.notFound("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    if (session.device_id !== deviceCtx.device_id) {
      return this.fail("DESKTOP_DEVICE_MISMATCH", "Session belongs to another desktop client.");
    }
    if (session.status !== "active") {
      return this.fail("DESKTOP_SESSION_INACTIVE", "Desktop session is not active.");
    }
    if (this.expireSessionIfNeeded(session)) {
      return this.fail("DESKTOP_SESSION_EXPIRED", "Desktop session expired.");
    }
    const pending = this.store
      .listActions(deviceCtx.owner_id, { session_id: sessionId, limit: 200 })
      .filter((action) => action.status === "pending_owner" || action.status === "pending_confirm");
    return {
      ok: true,
      data: {
        hud: {
          session: clone(session),
          current_task: session.current_task,
          steps: [...session.steps],
          mode: session.mode,
          recording: session.recording,
          visible: session.visible,
          emergency_stop_hotkey: session.emergency_stop_hotkey,
          pending_actions: pending.length,
          recent_events: this.store
            .listEvents(deviceCtx.owner_id, { session_id: sessionId, limit: 20 })
            .map(clone),
        },
      },
    };
  }

  previewAction(
    ctx: DesktopContext,
    sessionId: string,
    input: DesktopActionInput,
  ): DesktopOutcome<{ preview: DesktopPreview }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const active = this.requireActiveSession(ctx, sessionId);
    if (!active.ok) return active;
    return { ok: true, data: { preview: this.buildPreview(active.data.session, input) } };
  }

  requestAction(
    ctx: DesktopContext,
    sessionId: string,
    input: DesktopActionInput,
  ): DesktopOutcome<{ action: DesktopActionRecord }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const active = this.requireActiveSession(ctx, sessionId);
    if (!active.ok) return active;
    const session = active.data.session;
    const preview = this.buildPreview(session, input);
    if (preview.blocked) {
      this.audit(ctx, "desktop.action.denied", "denied", sessionId, {
        tool_name: input?.tool_name,
        code: preview.blocked_reason,
      });
      return this.fail(
        preview.blocked_reason ?? "DESKTOP_ACTION_BLOCKED",
        preview.blocked_reason ?? "Desktop action blocked.",
      );
    }
    const tool = desktopTool(preview.tool_name);
    if (!tool) return this.fail("DESKTOP_TOOL_NOT_FOUND", "Desktop tool is not registered.");
    const title = text(input.title, 2, 200);
    if (!title)
      return this.fail(
        "DESKTOP_TITLE_REQUIRED",
        "An action title of 2-200 characters is required.",
      );
    const args = isPlainObject(input.args) ? input.args : {};
    const now = this.clock();
    const nowIso = now.toISOString();
    const requestedTtl = Number.isFinite(input.expires_in_ms)
      ? Number(input.expires_in_ms)
      : this.actionTtlMs;
    const ttl = Math.min(Math.max(requestedTtl, 30_000), 60 * 60_000);
    const actionId = `dska_${crypto.randomUUID()}`;
    let approvalId: string | null = null;
    if (tool.requires_approval && this.approvals) {
      const created = this.approvals.requestApproval({
        task_id: `desktop:${actionId}`,
        action: "desktop:execute",
        requested_by: "agent_desktop",
        environment: "local",
        reason: `Desktop tool "${tool.name}" requires owner approval.`,
        scope: {
          resources: [actionId],
          permissions: ["desktop:execute"],
          single_use: true,
          expires_at: new Date(now.getTime() + ttl).toISOString(),
        },
        correlation_id: ctx.correlation_id,
      });
      if (!created.ok) {
        return this.fail("DESKTOP_APPROVAL_CREATION_FAILED", created.error);
      }
      approvalId = created.record.id;
    }
    const autoApproved = !tool.requires_approval;
    const action = this.store.createAction({
      action_id: actionId,
      session_id: sessionId,
      owner_id: ctx.owner_id,
      device_id: session.device_id,
      tool_name: tool.name,
      title,
      args,
      risk: tool.risk,
      status: autoApproved ? "approved" : "pending_owner",
      requires_approval: tool.requires_approval,
      requires_on_screen_confirm: tool.requires_on_screen_confirm,
      visible_session_required: tool.visible_session_required,
      approval_id: approvalId,
      requested_at: nowIso,
      approved_by: autoApproved ? "system:read_only" : null,
      approved_at: autoApproved ? nowIso : null,
      confirmed_at: null,
      denied_reason: null,
      dispatched_at: null,
      completed_at: null,
      result: null,
      evidence: [],
      failure_code: null,
      expires_at: new Date(now.getTime() + ttl).toISOString(),
      created_at: nowIso,
      updated_at: nowIso,
    });
    this.recordEvent(sessionId, actionId, ctx.owner_id, "action.requested", {
      tool_name: tool.name,
      title,
      risk: tool.risk,
      status: action.status,
      requires_approval: tool.requires_approval,
      requires_on_screen_confirm: tool.requires_on_screen_confirm,
    });
    this.audit(ctx, "desktop.action.requested", autoApproved ? "success" : "pending", actionId, {
      session_id: sessionId,
      tool_name: tool.name,
      risk: tool.risk,
      auto_approved: autoApproved,
    });
    return { ok: true, data: { action: clone(action) } };
  }

  listActions(ctx: DesktopContext, filters: DesktopActionFilters = {}): DesktopActionRecord[] {
    if (ctx.actor.type !== "owner") return [];
    this.store.expireActions(ctx.owner_id, this.clock().toISOString());
    return this.store.listActions(ctx.owner_id, filters).map(clone);
  }

  getAction(
    ctx: DesktopContext,
    actionId: string,
  ): DesktopOutcome<{ action: DesktopActionRecord }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const action = this.store.getAction(actionId, ctx.owner_id);
    if (!action) return this.notFound("DESKTOP_ACTION_NOT_FOUND", "Desktop action not found.");
    return { ok: true, data: { action: clone(action) } };
  }

  approveAction(
    ctx: DesktopContext,
    actionId: string,
    reason: string,
  ): DesktopOutcome<{ action: DesktopActionRecord }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const decisionReason = text(reason, 3, 500);
    if (!decisionReason) {
      return this.fail(
        "DESKTOP_REASON_REQUIRED",
        "An explicit owner reason of 3-500 characters is required.",
      );
    }
    const existing = this.store.getAction(actionId, ctx.owner_id);
    if (!existing) return this.notFound("DESKTOP_ACTION_NOT_FOUND", "Desktop action not found.");
    if (this.isExpired(existing)) {
      this.store.updateAction(
        actionId,
        ctx.owner_id,
        { status: "expired" },
        this.clock().toISOString(),
      );
      return this.fail("DESKTOP_ACTION_EXPIRED", "Desktop action expired.");
    }
    if (existing.status !== "pending_owner") {
      return this.fail(
        "DESKTOP_ACTION_NOT_PENDING",
        "Desktop action is not awaiting owner approval.",
      );
    }
    if (existing.approval_id && this.approvals) {
      const decided = this.approvals.decideApproval({
        approval_id: existing.approval_id,
        decision: "approved",
        reviewer: {
          actor_id: ctx.actor.id,
          actor_type: "owner",
          authenticated: true,
          auth_source: "owner_session",
        },
        reason: decisionReason,
        decision_reason: decisionReason,
        correlation_id: ctx.correlation_id,
      });
      if (!decided.ok) return this.fail(decided.code, decided.error);
    }
    const now = this.clock().toISOString();
    const nextStatus = existing.requires_on_screen_confirm ? "pending_confirm" : "approved";
    const action = this.store.updateAction(
      actionId,
      ctx.owner_id,
      { status: nextStatus, approved_by: ctx.actor.id, approved_at: now, updated_at: now },
      now,
    );
    if (!action)
      return this.fail("DESKTOP_ACTION_CHANGED", "Desktop action changed before approval.");
    this.recordEvent(action.session_id, actionId, ctx.owner_id, "action.approved", {
      reason: decisionReason,
      next_status: nextStatus,
    });
    this.audit(ctx, "desktop.action.approved", "success", actionId, {
      session_id: action.session_id,
      tool_name: action.tool_name,
      requires_on_screen_confirm: action.requires_on_screen_confirm,
    });
    return { ok: true, data: { action: clone(action) } };
  }

  confirmAction(
    ctx: DesktopContext | DesktopDeviceContext,
    actionId: string,
    input: { confirmed: boolean; evidence?: string[] },
  ): DesktopOutcome<{ action: DesktopActionRecord }> {
    if (ctx.actor.type !== "owner" && ctx.actor.type !== "adapter") {
      return this.ownerOnly();
    }
    if (input?.confirmed !== true) {
      return this.fail("DESKTOP_CONFIRMATION_REQUIRED", "On-screen confirmation is required.");
    }
    const action = this.store.getAction(actionId, ctx.owner_id);
    if (!action) return this.notFound("DESKTOP_ACTION_NOT_FOUND", "Desktop action not found.");
    if (ctx.actor.type === "adapter" && "device_id" in ctx && ctx.device_id !== action.device_id) {
      return this.fail("DESKTOP_DEVICE_MISMATCH", "Action belongs to another desktop client.");
    }
    if (action.status !== "pending_confirm") {
      return this.fail(
        "DESKTOP_ACTION_NOT_PENDING_CONFIRM",
        "Desktop action is not awaiting confirmation.",
      );
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateAction(
      actionId,
      ctx.owner_id,
      {
        status: "approved",
        confirmed_at: now,
        approved_by: action.approved_by ?? ctx.actor.id,
        approved_at: action.approved_at ?? now,
        evidence: stringList(input.evidence, 20),
        updated_at: now,
      },
      now,
    );
    if (!updated)
      return this.fail("DESKTOP_ACTION_CHANGED", "Desktop action changed before confirmation.");
    this.recordEvent(action.session_id, actionId, ctx.owner_id, "action.confirmed", {
      on_screen: true,
      evidence: updated.evidence,
    });
    this.audit(ctx, "desktop.action.confirmed", "success", actionId, {
      session_id: action.session_id,
      tool_name: action.tool_name,
      on_screen: true,
    });
    return { ok: true, data: { action: clone(updated) } };
  }

  denyAction(
    ctx: DesktopContext,
    actionId: string,
    reason: string,
  ): DesktopOutcome<{ action: DesktopActionRecord }> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const decisionReason = text(reason, 3, 500);
    if (!decisionReason) {
      return this.fail(
        "DESKTOP_REASON_REQUIRED",
        "An explicit owner reason of 3-500 characters is required.",
      );
    }
    const existing = this.store.getAction(actionId, ctx.owner_id);
    if (!existing) return this.notFound("DESKTOP_ACTION_NOT_FOUND", "Desktop action not found.");
    if (existing.status !== "pending_owner" && existing.status !== "pending_confirm") {
      return this.fail(
        "DESKTOP_ACTION_NOT_PENDING",
        "Desktop action is not awaiting an owner decision.",
      );
    }
    if (existing.approval_id && this.approvals) {
      const decided = this.approvals.decideApproval({
        approval_id: existing.approval_id,
        decision: "rejected",
        reviewer: {
          actor_id: ctx.actor.id,
          actor_type: "owner",
          authenticated: true,
          auth_source: "owner_session",
        },
        reason: decisionReason,
        decision_reason: decisionReason,
        correlation_id: ctx.correlation_id,
      });
      if (!decided.ok) return this.fail(decided.code, decided.error);
    }
    const now = this.clock().toISOString();
    const action = this.store.updateAction(
      actionId,
      ctx.owner_id,
      { status: "denied", denied_reason: decisionReason, updated_at: now },
      now,
    );
    if (!action)
      return this.fail("DESKTOP_ACTION_CHANGED", "Desktop action changed before denial.");
    this.recordEvent(action.session_id, actionId, ctx.owner_id, "action.denied", {
      reason: decisionReason,
    });
    this.audit(ctx, "desktop.action.denied", "denied", actionId, {
      session_id: action.session_id,
      tool_name: action.tool_name,
    });
    return { ok: true, data: { action: clone(action) } };
  }

  claimNextAction(
    deviceCtx: DesktopDeviceContext,
  ): DesktopOutcome<{ action: DesktopActionRecord | null }> {
    if (deviceCtx.actor.type !== "adapter") {
      return this.fail("DESKTOP_DEVICE_AUTH_REQUIRED", "A paired desktop client is required.");
    }
    const session = this.store.getActiveSessionForDevice(deviceCtx.device_id, deviceCtx.owner_id);
    if (!session) {
      return this.fail("DESKTOP_SESSION_INACTIVE", "No active desktop session for this client.");
    }
    if (this.expireSessionIfNeeded(session)) {
      return this.fail("DESKTOP_SESSION_EXPIRED", "Desktop session expired.");
    }
    const action = this.store.claimNextAction(
      deviceCtx.device_id,
      deviceCtx.owner_id,
      this.clock().toISOString(),
    );
    if (action) {
      this.recordEvent(action.session_id, action.action_id, action.owner_id, "action.dispatched", {
        tool_name: action.tool_name,
      });
    }
    return { ok: true, data: { action: action ? clone(action) : null } };
  }

  reportResult(
    deviceCtx: DesktopDeviceContext,
    actionId: string,
    input: DesktopResultInput,
  ): DesktopOutcome<{ action: DesktopActionRecord }> {
    if (deviceCtx.actor.type !== "adapter") {
      return this.fail("DESKTOP_DEVICE_AUTH_REQUIRED", "A paired desktop client is required.");
    }
    const action = this.store.getActionForDevice(actionId, deviceCtx.device_id);
    if (!action) return this.notFound("DESKTOP_ACTION_NOT_FOUND", "Desktop action not found.");
    if (action.owner_id !== deviceCtx.owner_id) {
      return this.fail("DESKTOP_DEVICE_MISMATCH", "Action belongs to another owner.");
    }
    if (action.status !== "dispatched") {
      return this.fail("DESKTOP_ACTION_NOT_DISPATCHED", "Desktop action was not dispatched.");
    }
    if (input.status !== "completed" && input.status !== "failed") {
      return this.fail("DESKTOP_RESULT_INVALID", "status must be completed or failed.");
    }
    const evidence = stringList(input.evidence, 20);
    if (input.status === "completed" && action.risk === "destructive" && evidence.length === 0) {
      return this.fail(
        "DESKTOP_EVIDENCE_REQUIRED",
        "A destructive action requires recorded evidence.",
      );
    }
    const failureCode = text(input.failure_code, 2, 120);
    if (input.status === "failed" && !failureCode) {
      return this.fail("DESKTOP_FAILURE_CODE_REQUIRED", "A failed action requires a failure code.");
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateAction(
      actionId,
      action.owner_id,
      {
        status: input.status,
        result: isPlainObject(input.result) ? input.result : null,
        evidence,
        failure_code: input.status === "failed" ? failureCode : null,
        completed_at: now,
        updated_at: now,
      },
      now,
    );
    if (!updated)
      return this.fail("DESKTOP_ACTION_CHANGED", "Desktop action changed before result.");
    this.recordEvent(action.session_id, actionId, action.owner_id, "action.result", {
      status: input.status,
      evidence_count: evidence.length,
      failure_code: updated.failure_code,
    });
    this.audit(
      deviceCtx,
      "desktop.action.result",
      input.status === "completed" ? "success" : "failure",
      actionId,
      {
        session_id: action.session_id,
        tool_name: action.tool_name,
        status: input.status,
      },
    );
    return { ok: true, data: { action: clone(updated) } };
  }

  heartbeat(
    deviceCtx: DesktopDeviceContext,
    sessionId: string,
  ): DesktopOutcome<{ session: DesktopSessionRecord }> {
    if (deviceCtx.actor.type !== "adapter") {
      return this.fail("DESKTOP_DEVICE_AUTH_REQUIRED", "A paired desktop client is required.");
    }
    const session = this.store.getSession(sessionId, deviceCtx.owner_id);
    if (!session) return this.notFound("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    if (session.device_id !== deviceCtx.device_id) {
      return this.fail("DESKTOP_DEVICE_MISMATCH", "Session belongs to another desktop client.");
    }
    if (session.status !== "active") {
      return this.fail("DESKTOP_SESSION_INACTIVE", "Desktop session is not active.");
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateSession(
      sessionId,
      deviceCtx.owner_id,
      { last_heartbeat_at: now, updated_at: now },
      now,
    );
    if (!updated) return this.fail("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    return { ok: true, data: { session: clone(updated) } };
  }

  emergencyStop(
    ctx: DesktopContext | DesktopDeviceContext,
    sessionId: string,
    reason: string,
  ): DesktopOutcome<{ session: DesktopSessionRecord }> {
    if (ctx.actor.type !== "owner" && ctx.actor.type !== "adapter") return this.ownerOnly();
    const session = this.store.getSession(sessionId, ctx.owner_id);
    if (!session) return this.notFound("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    if (ctx.actor.type === "adapter" && "device_id" in ctx && ctx.device_id !== session.device_id) {
      return this.fail("DESKTOP_DEVICE_MISMATCH", "Session belongs to another desktop client.");
    }
    const stopReason = text(reason, 3, 500) ?? "Desktop emergency stop hotkey.";
    const now = this.clock().toISOString();
    this.stopSessionInternal(session, ctx, stopReason, now, true);
    const stopped = this.store.getSession(sessionId, ctx.owner_id);
    if (!stopped) return this.fail("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    return { ok: true, data: { session: clone(stopped) } };
  }

  private stopSessionInternal(
    session: DesktopSessionRecord,
    ctx: DesktopContext,
    reason: string,
    now: string,
    emergency: boolean,
  ): void {
    this.store.updateSession(
      session.session_id,
      session.owner_id,
      {
        status: "stopped",
        stopped_at: now,
        stop_reason: reason,
        emergency_stopped_at: emergency ? now : session.emergency_stopped_at,
        updated_at: now,
      },
      now,
    );
    const stoppedActions = this.store.stopPendingActions(session.owner_id, session.session_id, now);
    this.recordEvent(
      session.session_id,
      null,
      session.owner_id,
      emergency ? "session.emergency_stopped" : "session.stopped",
      {
        reason,
        stopped_actions: stoppedActions,
      },
    );
    this.audit(
      ctx,
      emergency ? "desktop.session.emergency_stopped" : "desktop.session.stopped",
      "success",
      session.session_id,
      {
        reason,
        stopped_actions: stoppedActions,
      },
    );
  }

  private requireActiveSession(
    ctx: DesktopContext,
    sessionId: string,
  ): DesktopOutcome<{ session: DesktopSessionRecord }> {
    const session = this.store.getSession(sessionId, ctx.owner_id);
    if (!session) return this.notFound("DESKTOP_SESSION_NOT_FOUND", "Desktop session not found.");
    if (session.status !== "active") {
      return this.fail("DESKTOP_SESSION_INACTIVE", "Desktop session is not active.");
    }
    if (this.expireSessionIfNeeded(session)) {
      return this.fail("DESKTOP_SESSION_EXPIRED", "Desktop session expired.");
    }
    return { ok: true, data: { session: clone(session) } };
  }

  private expireSessionIfNeeded(session: DesktopSessionRecord): boolean {
    if (session.status !== "active") return false;
    if (session.expires_at > this.clock().toISOString()) return false;
    const now = this.clock().toISOString();
    this.store.updateSession(
      session.session_id,
      session.owner_id,
      { status: "expired", stopped_at: now, stop_reason: "Session expired.", updated_at: now },
      now,
    );
    this.store.stopPendingActions(session.owner_id, session.session_id, now);
    this.recordEvent(session.session_id, null, session.owner_id, "session.expired", {});
    return true;
  }

  private buildPreview(session: DesktopSessionRecord, input: DesktopActionInput): DesktopPreview {
    const rawName = typeof input?.tool_name === "string" ? input.tool_name : "";
    const tool = desktopTool(rawName);
    const title = typeof input?.title === "string" ? input.title.trim() : rawName;
    const args = isPlainObject(input?.args) ? input.args : {};
    const blockedReason = this.blockedReason(tool, session, title, args, rawName);
    return {
      session_id: session.session_id,
      device_id: session.device_id,
      tool_name: rawName,
      title,
      summary: tool ? `${tool.title}: ${title}` : title,
      risk: tool?.risk ?? "destructive",
      requires_approval: tool?.requires_approval ?? true,
      requires_on_screen_confirm: tool?.requires_on_screen_confirm ?? true,
      blocked: blockedReason !== null,
      blocked_reason: blockedReason,
      steps: tool
        ? [
            `Preview ${tool.title.toLowerCase()}`,
            tool.requires_approval ? "Owner approval required" : "Read-only, runs automatically",
            tool.requires_on_screen_confirm
              ? "On-screen confirmation required"
              : "No on-screen confirmation",
          ]
        : ["Unknown desktop tool"],
    };
  }

  private blockedReason(
    tool: DesktopToolDefinition | null,
    session: DesktopSessionRecord,
    title: string,
    args: Record<string, unknown>,
    rawName = "",
  ): string | null {
    if (!tool) {
      const normalized =
        `${rawName} ${title} ${String(args.app_name ?? "")} ${String(args.window_title ?? "")}`.toLowerCase();
      return /webcam|camera|bluetooth|\bble\b|rf scan|credential|password|bank|wallet/.test(
        normalized,
      )
        ? "DESKTOP_TOOL_FORBIDDEN"
        : "DESKTOP_TOOL_NOT_FOUND";
    }
    const lowerName = tool.name.toLowerCase();
    if (
      lowerName.includes("webcam") ||
      lowerName.includes("bluetooth") ||
      lowerName.includes("ble")
    ) {
      return "DESKTOP_TOOL_FORBIDDEN";
    }
    if (tool.gesture_required && !session.gesture_enabled) {
      return "DESKTOP_GESTURE_DISABLED";
    }
    if (tool.visible_session_required && (!session.visible || session.status !== "active")) {
      return "DESKTOP_VISIBLE_SESSION_REQUIRED";
    }
    if (tool.name === "desktop_input_control" && !session.emergency_stop_hotkey) {
      return "DESKTOP_EMERGENCY_STOP_REQUIRED";
    }
    const targetText = [
      title,
      typeof args.app_name === "string" ? args.app_name : "",
      typeof args.window_title === "string" ? args.window_title : "",
      typeof args.path === "string" ? args.path : "",
      typeof args.text === "string" && tool.name !== "desktop_file_write" ? args.text : "",
    ].join(" ");
    const term = containsForbiddenTerm(targetText);
    if (term) return `DESKTOP_SENSITIVE_TARGET:${term}`;
    if (tool.name === "desktop_open_app") {
      const appName = typeof args.app_name === "string" ? args.app_name : "";
      if (/[:/\\]/.test(appName)) return "DESKTOP_APP_NAME_INVALID";
    }
    if (typeof args.path === "string") {
      const sensitivePath = containsSensitivePath(args.path);
      if (sensitivePath) return `DESKTOP_SENSITIVE_PATH:${sensitivePath}`;
      if (args.path.includes("..") || args.path.startsWith("/")) return "DESKTOP_PATH_INVALID";
    }
    if (tool.name === "desktop_terminal") {
      const command = typeof args.command === "string" ? args.command : "";
      if (!ALLOWED_TERMINAL.has(command)) return "DESKTOP_COMMAND_NOT_ALLOWED";
      const commandArgs = Array.isArray(args.args) ? args.args.map(String) : [];
      if (commandArgs.some((arg) => SHELL_META.test(arg))) return "DESKTOP_COMMAND_INVALID";
      if (commandArgs.some((arg) => containsSensitivePath(arg))) return "DESKTOP_SENSITIVE_PATH";
    }
    return null;
  }

  private isExpired(action: DesktopActionRecord): boolean {
    return action.expires_at <= this.clock().toISOString();
  }

  private recordEvent(
    sessionId: string,
    actionId: string | null,
    ownerId: string,
    eventType: string,
    detail: Record<string, unknown>,
  ): DesktopActionEventRecord {
    return this.store.recordEvent({
      event_id: `dske_${crypto.randomUUID()}`,
      action_id: actionId,
      session_id: sessionId,
      owner_id: ownerId,
      event_type: eventType,
      detail,
      created_at: this.clock().toISOString(),
    });
  }

  private audit(
    ctx: DesktopContext,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending",
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "desktop",
      resource_id: resourceId,
      action: "desktop:control",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }

  private ownerOnly<T>(): DesktopOutcome<T> {
    return {
      ok: false,
      code: "DESKTOP_OWNER_ONLY",
      error: "Only the owner can control the desktop companion.",
    };
  }

  private notFound<T>(code: string, error: string): DesktopOutcome<T> {
    return { ok: false, code, error };
  }

  private fail<T>(code: string, error: string): DesktopOutcome<T> {
    return { ok: false, code, error };
  }
}
