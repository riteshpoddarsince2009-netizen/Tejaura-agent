import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type { DeviceRecord } from "../devices/device-types.ts";
import {
  DEFAULT_SAFE_ACTIONS,
  SAFE_ELIGIBLE_ACTIONS,
  buildPhonePreview,
  buildRoutinePreview,
  inspectPhoneResult,
  validateScreenshotEvidence,
} from "./phone-policy.ts";
import type {
  PhoneActionFilters,
  PhoneActionInput,
  PhoneActionRecord,
  PhoneAgentRecord,
  PhoneAgentStatus,
  PhoneContext,
  PhoneDeviceContext,
  PhoneHealthInput,
  PhoneHealthRecord,
  PhoneOutcome,
  PhonePreview,
  PhoneRoutineRecord,
  PhoneRoutineRunRecord,
  PhoneRoutineStep,
  PhoneStore,
} from "./phone-types.ts";

export interface PhoneServiceOptions {
  store: PhoneStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  actionTtlMs?: number;
  defaultSafeActions?: string[];
  deviceLookup?: (deviceId: string, ownerId: string) => DeviceRecord | null;
}

export interface CreatePhoneRoutineInput {
  name: string;
  description?: string;
  steps: PhoneRoutineStep[];
}

export interface PhoneResultInput {
  status: "completed" | "failed";
  failure_code?: string;
  result?: Record<string, unknown>;
  screenshot?: {
    sha256?: string;
    storage_ref?: string;
    captured_at?: string;
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class PhoneAgentService {
  private readonly store: PhoneStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly actionTtlMs: number;
  private readonly defaultSafeActions: string[];
  private readonly deviceLookup?: PhoneServiceOptions["deviceLookup"];

  constructor(options: PhoneServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.actionTtlMs = options.actionTtlMs ?? 10 * 60_000;
    this.defaultSafeActions = options.defaultSafeActions ?? DEFAULT_SAFE_ACTIONS;
    this.deviceLookup = options.deviceLookup;
  }

  listAgents(ctx: PhoneContext): PhoneAgentRecord[] {
    if (ctx.actor.type !== "owner") return [];
    return this.store.listAgents(ctx.owner_id).map(clone);
  }

  getAgent(ctx: PhoneContext, deviceId: string): PhoneOutcome<{ agent: PhoneAgentRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can read phone agents.",
      };
    }
    const agent = this.store.getAgent(deviceId, ctx.owner_id);
    if (!agent)
      return { ok: false, code: "PHONE_AGENT_NOT_FOUND", error: "Phone agent not found." };
    return { ok: true, data: { agent: clone(agent) } };
  }

  setAgentStatus(
    ctx: PhoneContext,
    deviceId: string,
    status: "active" | "disabled",
  ): PhoneOutcome<{ agent: PhoneAgentRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can change the phone agent.",
      };
    }
    const agent = this.store.setAgentStatus(deviceId, ctx.owner_id, status, this.now());
    if (!agent)
      return { ok: false, code: "PHONE_AGENT_NOT_FOUND", error: "Phone agent not found." };
    if (status === "disabled") {
      for (const action of this.store.listActions(ctx.owner_id, {
        device_id: deviceId,
        limit: 200,
      })) {
        if (action.status === "pending_owner" || action.status === "approved") {
          this.store.updateAction(
            action.action_id,
            ctx.owner_id,
            { status: "cancelled" },
            this.now(),
          );
        }
      }
    }
    this.audit(
      ctx,
      `phone.agent.${status === "active" ? "enabled" : "disabled"}`,
      "success",
      deviceId,
      {
        status,
      },
    );
    return { ok: true, data: { agent: clone(agent) } };
  }

  setSafeActions(
    ctx: PhoneContext,
    deviceId: string,
    actions: string[],
  ): PhoneOutcome<{ agent: PhoneAgentRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can grant safe actions.",
      };
    }
    if (!Array.isArray(actions) || actions.some((action) => typeof action !== "string")) {
      return {
        ok: false,
        code: "PHONE_SAFE_ACTION_INVALID",
        error: "safe_actions must be a string array.",
      };
    }
    const unique = [...new Set(actions)];
    for (const action of unique) {
      if (!SAFE_ELIGIBLE_ACTIONS.has(action)) {
        return {
          ok: false,
          code: "PHONE_SAFE_ACTION_INVALID",
          error: `"${action}" is not eligible for the safe-action allowlist.`,
        };
      }
    }
    const ensured = this.ensureActiveAgent(ctx, deviceId);
    if (!ensured.ok) return ensured;
    const agent = this.store.setSafeActions(deviceId, ctx.owner_id, unique, this.now());
    if (!agent)
      return { ok: false, code: "PHONE_AGENT_NOT_FOUND", error: "Active phone agent not found." };
    this.audit(ctx, "phone.agent.safe_actions_changed", "success", deviceId, {
      safe_actions: unique,
    });
    return { ok: true, data: { agent: clone(agent) } };
  }

  requestAction(
    ctx: PhoneContext,
    deviceId: string,
    input: PhoneActionInput,
  ): PhoneOutcome<{ action: PhoneActionRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can request a phone action.",
      };
    }
    const agentOutcome = this.ensureActiveAgent(ctx, deviceId);
    if (!agentOutcome.ok) return agentOutcome;
    const built = buildPhonePreview(input, agentOutcome.data.agent.safe_actions);
    if (!built.ok) {
      this.audit(ctx, "phone.action.denied", "denied", deviceId, {
        action_type: input.action_type,
        code: built.code,
      });
      return built;
    }
    const payload =
      input.payload && typeof input.payload === "object" && !Array.isArray(input.payload)
        ? input.payload
        : {};
    const now = this.clock();
    const nowIso = now.toISOString();
    const requestedTtl = Number.isFinite(input.expires_in_ms)
      ? input.expires_in_ms!
      : this.actionTtlMs;
    const actionTtl = Math.min(Math.max(requestedTtl, 30_000), 60 * 60_000);
    const action = this.store.createAction({
      action_id: `phact_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      device_id: deviceId,
      action_type: input.action_type,
      app_package: input.app_package ?? null,
      title: input.title.trim(),
      preview: built.preview,
      payload,
      risk: built.preview.risk,
      status: built.preview.requires_confirmation ? "pending_owner" : "approved",
      requires_confirmation: built.preview.requires_confirmation,
      safe_action: built.preview.safe_action,
      routine_id: null,
      requested_by: ctx.actor.id,
      requested_at: nowIso,
      approved_by: built.preview.safe_action ? "system:safe_allowlist" : null,
      approved_at: built.preview.safe_action ? nowIso : null,
      denied_reason: null,
      dispatched_at: null,
      completed_at: null,
      result: null,
      failure_code: null,
      expires_at: new Date(now.getTime() + actionTtl).toISOString(),
      created_at: nowIso,
      updated_at: nowIso,
      evidence: [],
    });
    this.audit(
      ctx,
      "phone.action.requested",
      built.preview.safe_action ? "success" : "pending",
      action.action_id,
      {
        device_id: deviceId,
        action_type: action.action_type,
        app_package: action.app_package,
        risk: action.risk,
        safe_action: action.safe_action,
        requires_confirmation: action.requires_confirmation,
      },
    );
    return { ok: true, data: { action: clone(action) } };
  }

  previewAction(
    ctx: PhoneContext,
    deviceId: string,
    input: PhoneActionInput,
  ): PhoneOutcome<{ preview: PhonePreview }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can preview phone actions.",
      };
    }
    const agentOutcome = this.ensureActiveAgent(ctx, deviceId);
    if (!agentOutcome.ok) return agentOutcome;
    const built = buildPhonePreview(input, agentOutcome.data.agent.safe_actions);
    if (!built.ok) return built;
    return { ok: true, data: { preview: built.preview } };
  }

  listActions(ctx: PhoneContext, filters: PhoneActionFilters = {}): PhoneActionRecord[] {
    if (ctx.actor.type !== "owner") return [];
    this.store.expireActions(ctx.owner_id, this.now());
    return this.store.listActions(ctx.owner_id, filters).map(clone);
  }

  getAction(ctx: PhoneContext, actionId: string): PhoneOutcome<{ action: PhoneActionRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can read phone actions.",
      };
    }
    const action = this.store.getAction(actionId, ctx.owner_id);
    if (!action)
      return { ok: false, code: "PHONE_ACTION_NOT_FOUND", error: "Phone action not found." };
    return { ok: true, data: { action: clone(action) } };
  }

  approveAction(
    ctx: PhoneContext,
    actionId: string,
    reason: string,
  ): PhoneOutcome<{ action: PhoneActionRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can approve a phone action.",
      };
    }
    const decisionReason = typeof reason === "string" ? reason.trim() : "";
    if (decisionReason.length < 3 || decisionReason.length > 500) {
      return {
        ok: false,
        code: "PHONE_REASON_REQUIRED",
        error: "An explicit owner reason of 3-500 characters is required.",
      };
    }
    const existing = this.store.getAction(actionId, ctx.owner_id);
    if (!existing)
      return { ok: false, code: "PHONE_ACTION_NOT_FOUND", error: "Phone action not found." };
    if (existing.status === "expired" || this.isExpired(existing)) {
      this.store.updateAction(actionId, ctx.owner_id, { status: "expired" }, this.now());
      return { ok: false, code: "PHONE_ACTION_EXPIRED", error: "Phone action expired." };
    }
    if (existing.status !== "pending_owner") {
      return {
        ok: false,
        code: "PHONE_ACTION_NOT_PENDING",
        error: "Phone action is not awaiting owner confirmation.",
      };
    }
    const action = this.store.updateAction(
      actionId,
      ctx.owner_id,
      { status: "approved", approved_by: ctx.actor.id, approved_at: this.now() },
      this.now(),
    );
    if (!action) {
      return {
        ok: false,
        code: "PHONE_ACTION_NOT_PENDING",
        error: "Phone action changed before approval.",
      };
    }
    this.audit(ctx, "phone.action.approved", "success", actionId, {
      reason: decisionReason,
      device_id: action.device_id,
      action_type: action.action_type,
    });
    return { ok: true, data: { action: clone(action) } };
  }

  denyAction(
    ctx: PhoneContext,
    actionId: string,
    reason: string,
  ): PhoneOutcome<{ action: PhoneActionRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can deny a phone action.",
      };
    }
    const decisionReason = typeof reason === "string" ? reason.trim() : "";
    if (decisionReason.length < 3 || decisionReason.length > 500) {
      return {
        ok: false,
        code: "PHONE_REASON_REQUIRED",
        error: "An explicit owner reason of 3-500 characters is required.",
      };
    }
    const existing = this.store.getAction(actionId, ctx.owner_id);
    if (!existing)
      return { ok: false, code: "PHONE_ACTION_NOT_FOUND", error: "Phone action not found." };
    if (existing.status !== "pending_owner") {
      return {
        ok: false,
        code: "PHONE_ACTION_NOT_PENDING",
        error: "Phone action is not awaiting owner confirmation.",
      };
    }
    const action = this.store.updateAction(
      actionId,
      ctx.owner_id,
      {
        status: "denied",
        denied_reason: decisionReason,
        approved_by: ctx.actor.id,
        approved_at: this.now(),
      },
      this.now(),
    );
    if (!action) {
      return {
        ok: false,
        code: "PHONE_ACTION_NOT_PENDING",
        error: "Phone action changed before denial.",
      };
    }
    this.audit(ctx, "phone.action.denied", "denied", actionId, {
      reason: decisionReason,
      device_id: action.device_id,
      action_type: action.action_type,
    });
    return { ok: true, data: { action: clone(action) } };
  }

  claimNextAction(
    deviceCtx: PhoneDeviceContext,
  ): PhoneOutcome<{ action: PhoneActionRecord | null }> {
    const agent = this.store.getAgent(deviceCtx.device_id, deviceCtx.owner_id);
    if (!agent)
      return { ok: false, code: "PHONE_AGENT_NOT_FOUND", error: "Phone agent is not registered." };
    if (agent.status !== "active") {
      return { ok: false, code: "PHONE_AGENT_DISABLED", error: "Phone agent is not active." };
    }
    this.store.expireActions(deviceCtx.owner_id, this.now());
    const action = this.store.claimNextAction(deviceCtx.device_id, deviceCtx.owner_id, this.now());
    if (!action) return { ok: true, data: { action: null } };
    if (action.routine_id) {
      this.store.createRoutineRun({
        run_id: `phrun_${crypto.randomUUID()}`,
        routine_id: action.routine_id,
        action_id: action.action_id,
        device_id: deviceCtx.device_id,
        status: "running",
        started_at: this.now(),
        completed_at: null,
        result: null,
        created_at: this.now(),
        updated_at: this.now(),
      });
    }
    this.audit(deviceCtx, "phone.action.dispatched", "success", action.action_id, {
      device_id: deviceCtx.device_id,
      action_type: action.action_type,
      routine_id: action.routine_id,
    });
    return { ok: true, data: { action: clone(action) } };
  }

  reportResult(
    deviceCtx: PhoneDeviceContext,
    actionId: string,
    input: PhoneResultInput,
  ): PhoneOutcome<{ action: PhoneActionRecord }> {
    const existing = this.store.getAction(actionId, deviceCtx.owner_id);
    if (!existing)
      return { ok: false, code: "PHONE_ACTION_NOT_FOUND", error: "Phone action not found." };
    if (existing.device_id !== deviceCtx.device_id) {
      return {
        ok: false,
        code: "PHONE_DEVICE_MISMATCH",
        error: "Action belongs to another device.",
      };
    }
    if (existing.status !== "dispatched") {
      return {
        ok: false,
        code: "PHONE_ACTION_NOT_DISPATCHED",
        error: "Phone action was not dispatched.",
      };
    }
    if (input.status !== "completed" && input.status !== "failed") {
      return {
        ok: false,
        code: "PHONE_INVALID_RESULT",
        error: "Result status must be completed or failed.",
      };
    }
    if (input.status === "failed" && !input.failure_code) {
      return {
        ok: false,
        code: "PHONE_INVALID_RESULT",
        error: "Failed results need a failure_code.",
      };
    }
    if (
      input.result !== undefined &&
      input.result !== null &&
      (typeof input.result !== "object" || Array.isArray(input.result))
    ) {
      return { ok: false, code: "PHONE_INVALID_RESULT", error: "result must be a JSON object." };
    }
    const resultIssue = inspectPhoneResult(input.result ?? null);
    if (resultIssue) {
      return {
        ok: false,
        code: resultIssue.code,
        error: "Phone results cannot contain sensitive or forbidden content.",
      };
    }
    if (
      input.failure_code !== undefined &&
      input.failure_code !== null &&
      !/^[A-Z0-9_]{2,64}$/.test(input.failure_code)
    ) {
      return { ok: false, code: "PHONE_INVALID_RESULT", error: "failure_code is invalid." };
    }
    const screenshot = input.screenshot;
    if (input.status === "completed" && !screenshot) {
      return {
        ok: false,
        code: "PHONE_SCREENSHOT_EVIDENCE_REQUIRED",
        error: "A completed phone action needs screenshot evidence.",
      };
    }
    let validatedScreenshot: { sha256: string; storage_ref: string; captured_at: string } | null =
      null;
    if (screenshot) {
      const validated = validateScreenshotEvidence(screenshot);
      if (!validated.ok) return validated;
      validatedScreenshot = validated;
    }
    const now = this.now();
    if (validatedScreenshot) {
      this.store.addEvidence({
        evidence_id: `phev_${crypto.randomUUID()}`,
        action_id: actionId,
        kind: "screenshot",
        sha256: validatedScreenshot.sha256,
        storage_ref: validatedScreenshot.storage_ref,
        captured_at: validatedScreenshot.captured_at,
        metadata: { device_id: deviceCtx.device_id },
        created_at: now,
      });
    }
    const action = this.store.updateAction(
      actionId,
      deviceCtx.owner_id,
      {
        status: input.status,
        completed_at: now,
        result: input.result ?? {},
        failure_code: input.failure_code ?? null,
      },
      now,
    );
    if (!action) {
      return {
        ok: false,
        code: "PHONE_ACTION_NOT_DISPATCHED",
        error: "Phone action changed before the result arrived.",
      };
    }
    if (action.routine_id) {
      const run = this.store.getRoutineRunByAction(actionId);
      if (run) {
        this.store.updateRoutineRun(
          run.run_id,
          {
            status: input.status === "completed" ? "completed" : "failed",
            completed_at: now,
            result: input.result ?? {},
          },
          now,
        );
      }
    }
    this.audit(
      deviceCtx,
      input.status === "completed" ? "phone.action.completed" : "phone.action.failed",
      input.status === "completed" ? "success" : "failure",
      actionId,
      {
        device_id: deviceCtx.device_id,
        action_type: action.action_type,
        failure_code: input.failure_code ?? null,
        screenshot_sha256: validatedScreenshot?.sha256 ?? null,
        screenshot_ref: validatedScreenshot?.storage_ref ?? null,
      },
    );
    return { ok: true, data: { action: clone(action) } };
  }

  reportHealth(
    deviceCtx: PhoneDeviceContext,
    input: PhoneHealthInput,
  ): PhoneOutcome<{ agent: PhoneAgentRecord; health: PhoneHealthRecord }> {
    if (
      typeof input?.accessibility_enabled !== "boolean" ||
      typeof input?.notification_access !== "boolean" ||
      typeof input?.screenshot_capable !== "boolean"
    ) {
      return { ok: false, code: "PHONE_HEALTH_INVALID", error: "Health booleans are required." };
    }
    for (const field of ["app_version", "android_version"] as const) {
      const value = input[field];
      if (
        value !== undefined &&
        value !== null &&
        (typeof value !== "string" || value.length > 100)
      ) {
        return {
          ok: false,
          code: "PHONE_HEALTH_INVALID",
          error: `${field} must be a short string.`,
        };
      }
    }
    if (
      input.details !== undefined &&
      input.details !== null &&
      (typeof input.details !== "object" || Array.isArray(input.details))
    ) {
      return { ok: false, code: "PHONE_HEALTH_INVALID", error: "details must be a JSON object." };
    }
    const detailsIssue = inspectPhoneResult(input.details ?? null);
    if (detailsIssue) {
      return {
        ok: false,
        code: detailsIssue.code,
        error: "Phone health details cannot contain sensitive or forbidden content.",
      };
    }
    const now = this.now();
    const existing = this.store.getAgent(deviceCtx.device_id, deviceCtx.owner_id);
    if (existing && existing.status !== "active") {
      return { ok: false, code: "PHONE_AGENT_DISABLED", error: "Phone agent is not active." };
    }
    const status = input.accessibility_enabled
      ? input.screenshot_capable
        ? "healthy"
        : "degraded"
      : "degraded";
    const agent = this.store.upsertAgent({
      device_id: deviceCtx.device_id,
      owner_id: deviceCtx.owner_id,
      status: existing?.status ?? "active",
      app_version: input.app_version ?? null,
      android_version: input.android_version ?? null,
      accessibility_enabled: input.accessibility_enabled,
      notification_access: input.notification_access,
      screenshot_capable: input.screenshot_capable,
      safe_actions: existing?.safe_actions ?? this.defaultSafeActions,
      last_health_at: now,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    });
    const health = this.store.createHealthCheck({
      check_id: `phhc_${crypto.randomUUID()}`,
      device_id: deviceCtx.device_id,
      owner_id: deviceCtx.owner_id,
      status,
      accessibility_enabled: input.accessibility_enabled,
      notification_access: input.notification_access,
      screenshot_capable: input.screenshot_capable,
      app_version: input.app_version ?? null,
      android_version: input.android_version ?? null,
      details: input.details ?? {},
      checked_at: now,
    });
    this.audit(
      deviceCtx,
      "phone.health.reported",
      status === "healthy" ? "success" : "failure",
      deviceCtx.device_id,
      {
        status,
        accessibility_enabled: input.accessibility_enabled,
        notification_access: input.notification_access,
        screenshot_capable: input.screenshot_capable,
        app_version: input.app_version ?? null,
      },
    );
    return { ok: true, data: { agent: clone(agent), health: clone(health) } };
  }

  listHealth(
    ctx: PhoneContext,
    deviceId: string,
    limit = 20,
  ): PhoneOutcome<{ health: PhoneHealthRecord[] }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can read phone health.",
      };
    }
    const agent = this.store.getAgent(deviceId, ctx.owner_id);
    if (!agent)
      return { ok: false, code: "PHONE_AGENT_NOT_FOUND", error: "Phone agent not found." };
    return {
      ok: true,
      data: { health: this.store.listHealthChecks(deviceId, ctx.owner_id, limit).map(clone) },
    };
  }

  createRoutine(
    ctx: PhoneContext,
    input: CreatePhoneRoutineInput,
  ): PhoneOutcome<{ routine: PhoneRoutineRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can create a phone routine.",
      };
    }
    const name = typeof input?.name === "string" ? input.name.trim() : "";
    if (name.length < 2 || name.length > 120) {
      return {
        ok: false,
        code: "PHONE_INVALID_ROUTINE",
        error: "Routine name must be 2-120 characters.",
      };
    }
    const description =
      typeof input.description === "string" ? input.description.trim().slice(0, 1000) : "";
    const metadataIssue = inspectPhoneResult({ name, description });
    if (metadataIssue) {
      return {
        ok: false,
        code: metadataIssue.code,
        error: "Routine metadata cannot contain sensitive or forbidden content.",
      };
    }
    const built = buildRoutinePreview(name, input.steps, []);
    if (!built.ok) return built;
    const now = this.now();
    const routine = this.store.createRoutine({
      routine_id: `phrou_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      name,
      description,
      steps: input.steps,
      status: "draft",
      approved_by: null,
      approved_at: null,
      created_at: now,
      updated_at: now,
    });
    this.audit(ctx, "phone.routine.created", "pending", routine.routine_id, {
      name: routine.name,
      steps: routine.steps.length,
    });
    return { ok: true, data: { routine: clone(routine) } };
  }

  listRoutines(ctx: PhoneContext): PhoneRoutineRecord[] {
    if (ctx.actor.type !== "owner") return [];
    return this.store.listRoutines(ctx.owner_id).map(clone);
  }

  getRoutine(ctx: PhoneContext, routineId: string): PhoneOutcome<{ routine: PhoneRoutineRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can read phone routines.",
      };
    }
    const routine = this.store.getRoutine(routineId, ctx.owner_id);
    if (!routine)
      return { ok: false, code: "PHONE_ROUTINE_NOT_FOUND", error: "Phone routine not found." };
    return { ok: true, data: { routine: clone(routine) } };
  }

  approveRoutine(
    ctx: PhoneContext,
    routineId: string,
  ): PhoneOutcome<{ routine: PhoneRoutineRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can approve a phone routine.",
      };
    }
    const existing = this.store.getRoutine(routineId, ctx.owner_id);
    if (!existing)
      return { ok: false, code: "PHONE_ROUTINE_NOT_FOUND", error: "Phone routine not found." };
    if (existing.status === "disabled") {
      return { ok: false, code: "PHONE_ROUTINE_DISABLED", error: "Phone routine is disabled." };
    }
    const routine = this.store.approveRoutine(routineId, ctx.owner_id, ctx.actor.id, this.now());
    if (!routine) {
      return {
        ok: false,
        code: "PHONE_ROUTINE_NOT_FOUND",
        error: "Phone routine changed before approval.",
      };
    }
    this.audit(ctx, "phone.routine.approved", "success", routineId, { name: routine.name });
    return { ok: true, data: { routine: clone(routine) } };
  }

  disableRoutine(
    ctx: PhoneContext,
    routineId: string,
  ): PhoneOutcome<{ routine: PhoneRoutineRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can disable a phone routine.",
      };
    }
    const routine = this.store.setRoutineStatus(routineId, ctx.owner_id, "disabled", this.now());
    if (!routine)
      return { ok: false, code: "PHONE_ROUTINE_NOT_FOUND", error: "Phone routine not found." };
    const pending = this.store.listActions(ctx.owner_id, { routine_id: routineId, limit: 200 });
    for (const action of pending) {
      if (action.status !== "pending_owner" && action.status !== "approved") continue;
      this.store.updateAction(
        action.action_id,
        ctx.owner_id,
        { status: "cancelled", denied_reason: "Phone routine was disabled by the owner." },
        this.now(),
      );
      this.audit(ctx, "phone.action.cancelled", "success", action.action_id, {
        routine_id: routineId,
        reason: "routine_disabled",
      });
    }
    this.audit(ctx, "phone.routine.disabled", "success", routineId, {
      name: routine.name,
      cancelled_actions: pending.filter(
        (action) => action.status === "pending_owner" || action.status === "approved",
      ).length,
    });
    return { ok: true, data: { routine: clone(routine) } };
  }

  requestRoutineRun(
    ctx: PhoneContext,
    deviceId: string,
    routineId: string,
  ): PhoneOutcome<{ action: PhoneActionRecord }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can request a phone routine run.",
      };
    }
    const agentOutcome = this.ensureActiveAgent(ctx, deviceId);
    if (!agentOutcome.ok) return agentOutcome;
    const routine = this.store.getRoutine(routineId, ctx.owner_id);
    if (!routine)
      return { ok: false, code: "PHONE_ROUTINE_NOT_FOUND", error: "Phone routine not found." };
    if (routine.status !== "approved") {
      return {
        ok: false,
        code: "PHONE_ROUTINE_NOT_APPROVED",
        error: "Phone routine is not approved.",
      };
    }
    const built = buildRoutinePreview(
      routine.name,
      routine.steps,
      agentOutcome.data.agent.safe_actions,
    );
    if (!built.ok) return built;
    const now = this.clock();
    const nowIso = now.toISOString();
    const action = this.store.createAction({
      action_id: `phact_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      device_id: deviceId,
      action_type: "run_routine",
      app_package: null,
      title: `Run routine: ${routine.name}`,
      preview: built.preview,
      payload: { routine_id: routine.routine_id, steps: routine.steps },
      risk: "confirm",
      status: "pending_owner",
      requires_confirmation: true,
      safe_action: false,
      routine_id: routine.routine_id,
      requested_by: ctx.actor.id,
      requested_at: nowIso,
      approved_by: null,
      approved_at: null,
      denied_reason: null,
      dispatched_at: null,
      completed_at: null,
      result: null,
      failure_code: null,
      expires_at: new Date(now.getTime() + this.actionTtlMs).toISOString(),
      created_at: nowIso,
      updated_at: nowIso,
      evidence: [],
    });
    this.audit(ctx, "phone.routine.run_requested", "pending", action.action_id, {
      device_id: deviceId,
      routine_id: routine.routine_id,
    });
    return { ok: true, data: { action: clone(action) } };
  }

  getRoutineRun(
    ctx: PhoneContext,
    actionId: string,
  ): PhoneOutcome<{ run: PhoneRoutineRunRecord | null }> {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "PHONE_OWNER_ONLY",
        error: "Only the owner can read phone routine runs.",
      };
    }
    const action = this.store.getAction(actionId, ctx.owner_id);
    if (!action)
      return { ok: false, code: "PHONE_ACTION_NOT_FOUND", error: "Phone action not found." };
    return { ok: true, data: { run: this.store.getRoutineRunByAction(actionId) } };
  }

  private ensureActiveAgent(
    ctx: PhoneContext,
    deviceId: string,
  ): PhoneOutcome<{ agent: PhoneAgentRecord }> {
    if (this.deviceLookup) {
      const device = this.deviceLookup(deviceId, ctx.owner_id);
      if (!device) {
        return { ok: false, code: "PHONE_DEVICE_NOT_FOUND", error: "Paired device not found." };
      }
      if (device.status !== "active") {
        return {
          ok: false,
          code: "PHONE_DEVICE_NOT_ACTIVE",
          error: "Paired device is not active.",
        };
      }
    }
    const existing = this.store.getAgent(deviceId, ctx.owner_id);
    if (existing) {
      if (existing.status === "revoked") {
        return { ok: false, code: "PHONE_AGENT_REVOKED", error: "Phone agent was revoked." };
      }
      if (existing.status === "disabled") {
        return { ok: false, code: "PHONE_AGENT_DISABLED", error: "Phone agent is disabled." };
      }
      return { ok: true, data: { agent: clone(existing) } };
    }
    const now = this.now();
    const agent = this.store.upsertAgent({
      device_id: deviceId,
      owner_id: ctx.owner_id,
      status: "active",
      app_version: null,
      android_version: null,
      accessibility_enabled: false,
      notification_access: false,
      screenshot_capable: false,
      safe_actions: this.defaultSafeActions,
      last_health_at: null,
      created_at: now,
      updated_at: now,
    });
    return { ok: true, data: { agent: clone(agent) } };
  }

  private isExpired(action: PhoneActionRecord): boolean {
    return (
      typeof action.expires_at === "string" &&
      Date.parse(action.expires_at) <= this.clock().getTime()
    );
  }

  private now(): string {
    return this.clock().toISOString();
  }

  private audit(
    ctx: PhoneContext,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending" | "cancelled",
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "phone",
      resource_id: resourceId,
      action: "phone:manage",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
