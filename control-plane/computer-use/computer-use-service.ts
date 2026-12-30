import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { AuditLogger } from "../../core/audit/index.ts";
import { UnavailableComputerUseAdapter } from "./computer-use-adapters.ts";
import { SqliteComputerUseStore } from "./sqlite-computer-use-store.ts";
import {
  COMPUTER_USE_ACTION_KINDS,
  type ComputerUseActionInput,
  type ComputerUseActionKind,
  type ComputerUseActionRecord,
  type ComputerUseAdapter,
  type ComputerUseApprovalVerifier,
  type ComputerUseContext,
  type ComputerUseOutcome,
  type ComputerUseRecordingEvent,
  type ComputerUseSessionRecord,
  type ComputerUseStore,
} from "./computer-use-types.ts";

const MAX_ACTIVE_SESSIONS = 2;
const MAX_TEXT_LENGTH = 10_000;

function isFiniteCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100_000;
}

function actionKind(value: unknown): ComputerUseActionKind | null {
  return typeof value === "string" &&
    (COMPUTER_USE_ACTION_KINDS as readonly string[]).includes(value)
    ? (value as ComputerUseActionKind)
    : null;
}

export class ComputerUseService {
  private readonly store: ComputerUseStore;
  private readonly adapter: ComputerUseAdapter;
  private readonly auditLogger: AuditLogger;
  private readonly approvalVerifier: ComputerUseApprovalVerifier | null;
  private readonly recordingDir: string;
  private readonly clock: () => Date;

  constructor(options: {
    store?: ComputerUseStore;
    dbPath?: string;
    auditLogger: AuditLogger;
    adapter?: ComputerUseAdapter;
    approvalVerifier?: ComputerUseApprovalVerifier;
    recordingDir?: string;
    clock?: () => Date;
  }) {
    if (options.store) {
      this.store = options.store;
    } else if (options.dbPath) {
      this.store = new SqliteComputerUseStore({ dbPath: options.dbPath });
    } else {
      throw new Error("ComputerUseService requires a store or dbPath.");
    }
    this.adapter = options.adapter ?? new UnavailableComputerUseAdapter();
    this.auditLogger = options.auditLogger;
    this.approvalVerifier = options.approvalVerifier ?? null;
    this.recordingDir =
      options.recordingDir ?? path.join(process.cwd(), ".tejaura-state", "computer-use-recordings");
    this.clock = options.clock ?? (() => new Date());
  }

  close(): void {
    this.store.close();
  }

  getStatus(): Record<string, unknown> {
    return this.status();
  }

  status(): Record<string, unknown> {
    return {
      provider_id: this.adapter.providerId,
      isolation: this.adapter.isolation,
      display_configured: Boolean(process.env.DISPLAY?.trim()),
      recording_dir: this.recordingDir,
    };
  }

  async startSession(
    ctx: ComputerUseContext,
    input: { display?: string; label?: string } = {},
  ): Promise<
    ComputerUseOutcome<{
      session: ComputerUseSessionRecord;
      recording_path: string;
      recording: { path: string };
    }>
  > {
    const display = (input.display ?? process.env.DISPLAY ?? "").trim();
    if (!display) {
      return {
        ok: false,
        code: "DISPLAY_UNAVAILABLE",
        error: "No display is available for a computer-use session.",
      };
    }
    if (this.adapter.isolation === "unavailable") {
      return {
        ok: false,
        code: "COMPUTER_USE_NOT_CONFIGURED",
        error: "No computer-use adapter is configured.",
      };
    }
    if (!(await this.adapter.isDisplayAvailable(display))) {
      return {
        ok: false,
        code: "DISPLAY_UNAVAILABLE",
        error: "The configured display is not reachable.",
      };
    }
    const active = this.store
      .listSessions(ctx.owner_id, 200)
      .filter((session) => session.status === "active");
    if (active.length >= MAX_ACTIVE_SESSIONS) {
      return {
        ok: false,
        code: "SESSION_LIMIT_REACHED",
        error: `At most ${MAX_ACTIVE_SESSIONS} computer-use sessions may be active.`,
      };
    }

    const now = this.clock().toISOString();
    const sessionId = `cu_session_${crypto.randomUUID()}`;
    const label =
      typeof input.label === "string" && input.label.trim()
        ? input.label.trim().slice(0, 120)
        : "Computer-use session";
    let recordingPath: string;
    try {
      fs.mkdirSync(this.recordingDir, { recursive: true, mode: 0o700 });
      recordingPath = path.join(this.recordingDir, `${sessionId}.jsonl`);
      fs.writeFileSync(
        recordingPath,
        `${JSON.stringify({
          at: now,
          event: "session.started",
          session_id: sessionId,
          owner_id: ctx.owner_id,
          display,
          provider_id: this.adapter.providerId,
        })}\n`,
        { mode: 0o600 },
      );
    } catch {
      return {
        ok: false,
        code: "RECORDING_UNAVAILABLE",
        error: "The session recording could not be created.",
      };
    }

    const session = this.store.createSession({
      session_id: sessionId,
      owner_id: ctx.owner_id,
      created_by: ctx.actor.id,
      label,
      display,
      provider_id: this.adapter.providerId,
      status: "active",
      recording_path: recordingPath,
      created_at: now,
      updated_at: now,
      stopped_at: null,
    });
    this.audit(ctx, "computer_use.session.started", "success", {
      session_id: sessionId,
      display,
      provider_id: this.adapter.providerId,
    });
    return {
      ok: true,
      data: { session, recording_path: recordingPath, recording: { path: recordingPath } },
    };
  }

  createSession(
    ctx: ComputerUseContext,
    input: { display?: string; label?: string } = {},
  ): ReturnType<ComputerUseService["startSession"]> {
    return this.startSession(ctx, input);
  }

  listSessions(ownerId: string, limit = 50): ComputerUseSessionRecord[] {
    return this.store.listSessions(ownerId, limit);
  }

  getSession(
    ctx: ComputerUseContext,
    sessionId: string,
  ): ComputerUseOutcome<{
    session: ComputerUseSessionRecord;
    actions: ComputerUseActionRecord[];
  }> {
    const session = this.store.getSession(sessionId, ctx.owner_id);
    if (!session || !this.canAccessSession(ctx, session)) return this.notFoundSession();
    return {
      ok: true,
      data: { session, actions: this.store.listActions(sessionId, ctx.owner_id) },
    };
  }

  listActions(
    ctx: ComputerUseContext,
    sessionId: string,
  ): ComputerUseOutcome<{ actions: ComputerUseActionRecord[] }> {
    const session = this.store.getSession(sessionId, ctx.owner_id);
    if (!session || !this.canAccessSession(ctx, session)) return this.notFoundSession();
    return { ok: true, data: { actions: this.store.listActions(sessionId, ctx.owner_id) } };
  }

  endSession(
    ctx: ComputerUseContext,
    sessionId: string,
  ): ComputerUseOutcome<{ session: ComputerUseSessionRecord }> {
    return this.stopSession(ctx, sessionId);
  }

  stopSession(
    ctx: ComputerUseContext,
    sessionId: string,
  ): ComputerUseOutcome<{ session: ComputerUseSessionRecord }> {
    const session = this.store.getSession(sessionId, ctx.owner_id);
    if (!session || !this.canAccessSession(ctx, session)) return this.notFoundSession();
    if (session.status === "stopped") return { ok: true, data: { session } };
    const now = this.clock().toISOString();
    const updated = this.store.updateSessionStatus({
      sessionId,
      ownerId: ctx.owner_id,
      status: "stopped",
      updatedAt: now,
      stoppedAt: now,
    });
    if (!updated) return this.notFoundSession();
    this.appendRecording(updated, {
      at: now,
      session_id: sessionId,
      action_id: "session",
      kind: "wait",
      status: "executed",
      detail: "session.stopped",
      screenshot_path: null,
    });
    this.audit(ctx, "computer_use.session.stopped", "success", { session_id: sessionId });
    return { ok: true, data: { session: updated } };
  }

  executeAction(
    ctx: ComputerUseContext,
    sessionId: string,
    input: ComputerUseActionInput,
  ): ReturnType<ComputerUseService["performAction"]> {
    return this.performAction(ctx, sessionId, input);
  }

  async performAction(
    ctx: ComputerUseContext,
    sessionId: string,
    input: ComputerUseActionInput,
  ): Promise<
    ComputerUseOutcome<{
      action: ComputerUseActionRecord;
      screenshot: { mime_type: string; width: number; height: number };
    }>
  > {
    const session = this.store.getSession(sessionId, ctx.owner_id);
    if (!session || !this.canAccessSession(ctx, session)) return this.notFoundSession();
    if (session.status !== "active") {
      return {
        ok: false,
        code: "SESSION_NOT_ACTIVE",
        error: "The computer-use session is stopped.",
      };
    }
    const kind = actionKind(input.kind ?? input.type);
    if (!kind) {
      return { ok: false, code: "INVALID_ACTION", error: "Unsupported computer-use action." };
    }
    const validation = this.validateAction(kind, input);
    if (!validation.ok) return validation;
    const destructive =
      input.destructive === true ||
      input.approval_required === true ||
      ((kind === "click" || kind === "double_click") &&
        typeof input.target === "string" &&
        /\b(delete|remove|destroy|pay|purchase|send|publish|confirm|submit|transfer|withdraw)\b/i.test(
          input.target,
        ));

    const now = this.clock().toISOString();
    const actionId = `cu_action_${crypto.randomUUID()}`;
    const pending = this.store.createAction({
      action_id: actionId,
      session_id: sessionId,
      owner_id: ctx.owner_id,
      kind,
      x: input.x ?? null,
      y: input.y ?? null,
      button: input.button ?? null,
      text: input.text ? "[redacted]" : null,
      key: input.key ?? null,
      scroll_amount: input.scroll_amount ?? null,
      destructive,
      approval_id: input.approval_id ?? null,
      status: "pending",
      detail: "",
      screenshot_path: null,
      created_at: now,
      executed_at: null,
    });

    if (destructive) {
      const approvalError = this.checkApproval(ctx, sessionId, input.approval_id);
      if (approvalError) {
        const denied =
          this.store.updateAction({
            actionId,
            ownerId: ctx.owner_id,
            status: "denied",
            detail: approvalError.code,
          }) ?? pending;
        this.appendRecording(session, {
          at: now,
          session_id: sessionId,
          action_id: actionId,
          kind,
          status: "denied",
          detail: approvalError.code,
          screenshot_path: null,
        });
        this.audit(ctx, "computer_use.action.denied", "denied", {
          session_id: sessionId,
          action_id: actionId,
          code: approvalError.code,
        });
        return { ok: false, code: approvalError.code, error: approvalError.error };
      }
    }

    try {
      const result = await this.dispatchAction(session.display, kind, input);
      const screenshot = await this.adapter.captureScreenshot(session.display);
      const screenshotPath = this.saveScreenshot(sessionId, actionId, screenshot);
      const executedAt = this.clock().toISOString();
      const executed =
        this.store.updateAction({
          actionId,
          ownerId: ctx.owner_id,
          status: "executed",
          detail: JSON.stringify(result),
          screenshotPath,
          executedAt,
        }) ?? pending;
      this.appendRecording(session, {
        at: executedAt,
        session_id: sessionId,
        action_id: actionId,
        kind,
        status: "executed",
        detail: JSON.stringify(result),
        screenshot_path: screenshotPath,
      });
      this.audit(ctx, "computer_use.action.executed", "success", {
        session_id: sessionId,
        action_id: actionId,
        kind,
        destructive,
        screenshot_path: screenshotPath,
      });
      return {
        ok: true,
        data: {
          action: executed,
          screenshot: {
            mime_type: screenshot.mime_type,
            width: screenshot.width,
            height: screenshot.height,
          },
        },
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Computer-use action failed.";
      const failed =
        this.store.updateAction({
          actionId,
          ownerId: ctx.owner_id,
          status: "failed",
          detail,
        }) ?? pending;
      this.appendRecording(session, {
        at: this.clock().toISOString(),
        session_id: sessionId,
        action_id: actionId,
        kind,
        status: "failed",
        detail,
        screenshot_path: null,
      });
      this.audit(ctx, "computer_use.action.failed", "failure", {
        session_id: sessionId,
        action_id: actionId,
        kind,
        detail: detail.slice(0, 300),
      });
      return { ok: false, code: "ACTION_FAILED", error: detail };
    }
  }

  private validateAction(
    kind: ComputerUseActionKind,
    input: ComputerUseActionInput,
  ): { ok: true } | { ok: false; code: string; error: string } {
    if (kind === "click" || kind === "double_click" || kind === "move") {
      if (!isFiniteCoordinate(input.x) || !isFiniteCoordinate(input.y)) {
        return { ok: false, code: "INVALID_ACTION", error: "x and y coordinates are required." };
      }
    }
    if (kind === "scroll") {
      if (!isFiniteCoordinate(input.x) || !isFiniteCoordinate(input.y)) {
        return { ok: false, code: "INVALID_ACTION", error: "x and y coordinates are required." };
      }
      if (
        typeof input.scroll_amount !== "number" ||
        !Number.isFinite(input.scroll_amount) ||
        input.scroll_amount === 0 ||
        Math.abs(input.scroll_amount) > 50
      ) {
        return {
          ok: false,
          code: "INVALID_ACTION",
          error: "scroll_amount must be between -50 and 50.",
        };
      }
    }
    if (kind === "type") {
      if (typeof input.text !== "string" || !input.text || input.text.length > MAX_TEXT_LENGTH) {
        return {
          ok: false,
          code: "INVALID_ACTION",
          error: `text must be 1-${MAX_TEXT_LENGTH} characters.`,
        };
      }
    }
    if (kind === "key") {
      if (typeof input.key !== "string" || !input.key.trim() || input.key.length > 100) {
        return { ok: false, code: "INVALID_ACTION", error: "key must be 1-100 characters." };
      }
    }
    return { ok: true };
  }

  private checkApproval(
    ctx: ComputerUseContext,
    sessionId: string,
    approvalId: string | undefined,
  ): { code: string; error: string } | null {
    if (!approvalId) {
      return {
        code: "APPROVAL_REQUIRED",
        error: "A destructive click requires an approved single-use owner approval.",
      };
    }
    if (!this.approvalVerifier) {
      return {
        code: "APPROVAL_VERIFICATION_UNAVAILABLE",
        error: "Approval verification is not configured; the action was denied.",
      };
    }
    const verified = this.approvalVerifier.verify({
      approval_id: approvalId,
      session_id: sessionId,
      actor_id: ctx.actor.id,
      correlation_id: ctx.correlation_id,
    });
    return verified.ok ? null : { code: verified.code, error: verified.error };
  }

  private async dispatchAction(
    display: string,
    kind: ComputerUseActionKind,
    input: ComputerUseActionInput,
  ): Promise<Record<string, unknown>> {
    switch (kind) {
      case "screenshot":
        return { screenshot: true };
      case "click":
      case "double_click":
        return this.adapter.click({
          display,
          x: input.x!,
          y: input.y!,
          button: input.button ?? "left",
          count: kind === "double_click" ? 2 : 1,
        });
      case "type":
        return this.adapter.typeText({ display, text: input.text! });
      case "key":
        return this.adapter.pressKey({ display, key: input.key! });
      case "scroll":
        return this.adapter.scroll({
          display,
          x: input.x!,
          y: input.y!,
          amount: input.scroll_amount!,
        });
      case "move":
        return this.adapter.move({ display, x: input.x!, y: input.y! });
      case "wait":
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(1_000, input.scroll_amount ?? 0)),
        );
        return { waited: true };
    }
  }

  private saveScreenshot(
    sessionId: string,
    actionId: string,
    screenshot: { image_base64: string; mime_type: string },
  ): string {
    const extension = screenshot.mime_type === "image/jpeg" ? "jpg" : "png";
    const filePath = path.join(this.recordingDir, sessionId, `${actionId}.${extension}`);
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(filePath, Buffer.from(screenshot.image_base64, "base64"), { mode: 0o600 });
    return filePath;
  }

  private appendRecording(
    session: ComputerUseSessionRecord,
    event: ComputerUseRecordingEvent,
  ): void {
    if (!session.recording_path) return;
    try {
      fs.appendFileSync(session.recording_path, `${JSON.stringify(event)}\n`, { mode: 0o600 });
    } catch {
      // Recording failure must not hide an otherwise completed action.
    }
  }

  private canAccessSession(ctx: ComputerUseContext, session: ComputerUseSessionRecord): boolean {
    return ctx.actor.type === "owner" || session.created_by === ctx.actor.id;
  }

  private notFoundSession(): { ok: false; code: string; error: string } {
    return { ok: false, code: "SESSION_NOT_FOUND", error: "Computer-use session was not found." };
  }

  private audit(
    ctx: ComputerUseContext,
    eventType: string,
    outcome: "success" | "failure" | "denied",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "computer_use",
      resource_id: String(metadata.session_id ?? "computer_use"),
      action: "computer_use:act",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
