import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import { cronMatches, isValidCron, minuteSlot } from "./cron.ts";
import type {
  TriggerActionHandler,
  TriggerDefinitionRecord,
  TriggerFireRecord,
  TriggerStore,
} from "./trigger-types.ts";

export interface TriggerContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" };
  owner_id: string;
  correlation_id: string;
}

export type TriggerOutcome<T> = { ok: true; data: T } | { ok: false; code: string; error: string };

function matchesFilter(filter: Record<string, unknown>, payload: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, expected]) => payload[key] === expected);
}

const DEFAULT_MAX_MISSED_SLOTS = 1_440;

export class TriggerService {
  private readonly store: TriggerStore;
  private readonly auditLogger: AuditLogger;
  private readonly handlers: Map<string, TriggerActionHandler>;
  private readonly killSwitch?: { isPaused(): boolean };
  private readonly clock: () => Date;
  private readonly maxMissedSlots: number;

  constructor(options: {
    store: TriggerStore;
    auditLogger: AuditLogger;
    handlers: Record<string, TriggerActionHandler>;
    killSwitch?: { isPaused(): boolean };
    clock?: () => Date;
    maxMissedSlots?: number;
  }) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.handlers = new Map(Object.entries(options.handlers));
    this.killSwitch = options.killSwitch;
    this.clock = options.clock ?? (() => new Date());
    this.maxMissedSlots = Math.max(
      1,
      Math.min(options.maxMissedSlots ?? DEFAULT_MAX_MISSED_SLOTS, 10_080),
    );
  }

  create(
    ctx: TriggerContext,
    input: {
      name: string;
      kind: "cron" | "event";
      cron_expression?: string | null;
      event_type?: string | null;
      filter?: Record<string, unknown>;
      action: Record<string, unknown>;
    },
  ): TriggerOutcome<{ trigger: TriggerDefinitionRecord }> {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120) {
      return {
        ok: false,
        code: "INVALID_TRIGGER_NAME",
        error: "Trigger name must be 2-120 characters.",
      };
    }
    if (input.kind === "cron") {
      if (!input.cron_expression || !isValidCron(input.cron_expression)) {
        return {
          ok: false,
          code: "INVALID_CRON",
          error: "Cron expression must have five valid fields.",
        };
      }
    } else if (!input.event_type || !/^[a-z][a-z0-9_.]{2,80}$/.test(input.event_type)) {
      return { ok: false, code: "INVALID_EVENT_TYPE", error: "Event type is invalid." };
    }
    const now = this.clock().toISOString();
    const trigger = this.store.createTrigger({
      trigger_id: `trigger_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      name,
      kind: input.kind,
      cron_expression: input.kind === "cron" ? input.cron_expression! : null,
      event_type: input.kind === "event" ? input.event_type! : null,
      filter: input.filter ?? {},
      action: input.action,
      enabled: true,
      last_fired_at: null,
      last_evaluated_at: null,
      last_missed_at: null,
      missed_count: 0,
      created_at: now,
      updated_at: now,
    });
    return { ok: true, data: { trigger } };
  }

  list(ownerId: string) {
    return this.store.listTriggers(ownerId);
  }

  setEnabled(
    ctx: TriggerContext,
    triggerId: string,
    enabled: boolean,
  ): TriggerOutcome<{ trigger: TriggerDefinitionRecord }> {
    const existing = this.store.getTrigger(triggerId, ctx.owner_id);
    if (!existing) {
      return { ok: false, code: "TRIGGER_NOT_FOUND", error: "Trigger was not found." };
    }
    const trigger = this.store.updateTrigger({
      triggerId,
      ownerId: ctx.owner_id,
      enabled,
      updatedAt: this.clock().toISOString(),
    });
    if (!trigger) {
      return { ok: false, code: "TRIGGER_NOT_FOUND", error: "Trigger was not found." };
    }
    this.auditLogger.logEvent({
      actor_type: "owner",
      actor_id: ctx.actor.id,
      event_type: enabled ? "trigger.enabled" : "trigger.disabled",
      resource_type: "configuration",
      resource_id: triggerId,
      action: "governance:write",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { name: trigger.name, kind: trigger.kind },
    });
    return { ok: true, data: { trigger } };
  }

  fires(triggerId: string) {
    return this.store.listFires(triggerId);
  }

  async tick(now: Date = this.clock()): Promise<TriggerFireRecord[]> {
    const enabled = this.store
      .listEnabledTriggers()
      .filter((trigger) => trigger.kind === "cron" && trigger.cron_expression);
    if (this.killSwitch?.isPaused()) {
      for (const trigger of enabled) {
        this.store.updateTrigger({
          triggerId: trigger.trigger_id,
          ownerId: trigger.owner_id,
          lastEvaluatedAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
      }
      return [];
    }
    const fires: TriggerFireRecord[] = [];
    const slot = minuteSlot(now);
    const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
    for (const trigger of enabled) {
      if (!trigger.cron_expression) continue;
      const lastEvaluatedAt = trigger.last_evaluated_at
        ? Date.parse(trigger.last_evaluated_at)
        : Number.NaN;
      if (Number.isFinite(lastEvaluatedAt)) {
        const firstDueMinute = Math.floor(lastEvaluatedAt / 60_000) * 60_000 + 60_000;
        const lowerBound = Math.max(firstDueMinute, currentMinute - this.maxMissedSlots * 60_000);
        let missedCount = trigger.missed_count;
        for (let at = lowerBound; at < currentMinute; at += 60_000) {
          const missedSlot = minuteSlot(new Date(at));
          if (!cronMatches(trigger.cron_expression, new Date(at))) continue;
          if (this.store.getFire(trigger.trigger_id, missedSlot)) continue;
          fires.push(this.recordMissed(trigger, missedSlot, now, missedCount));
          missedCount += 1;
        }
      }
      if (
        cronMatches(trigger.cron_expression, now) &&
        !this.store.getFire(trigger.trigger_id, slot)
      ) {
        fires.push(await this.fire(trigger, slot, { scheduled_at: now.toISOString() }, now));
      }
      this.store.updateTrigger({
        triggerId: trigger.trigger_id,
        ownerId: trigger.owner_id,
        lastEvaluatedAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    }
    return fires;
  }

  async emit(
    eventType: string,
    payload: Record<string, unknown>,
    now: Date = this.clock(),
  ): Promise<TriggerFireRecord[]> {
    const fires: TriggerFireRecord[] = [];
    const slot = `event:${eventType}:${crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24)}`;
    for (const trigger of this.store.listEnabledTriggers()) {
      if (trigger.kind !== "event" || trigger.event_type !== eventType) continue;
      if (!matchesFilter(trigger.filter, payload)) continue;
      if (this.store.getFire(trigger.trigger_id, slot)) continue;
      fires.push(await this.fire(trigger, slot, payload, now));
    }
    return fires;
  }

  private recordMissed(
    trigger: TriggerDefinitionRecord,
    slot: string,
    now: Date,
    previousMissedCount: number,
  ): TriggerFireRecord {
    const fire = this.store.recordFire({
      fire_id: `fire_${crypto.randomUUID()}`,
      trigger_id: trigger.trigger_id,
      slot_key: slot,
      fired_at: now.toISOString(),
      outcome: "missed",
      detail: "Scheduler did not run for this slot; the slot was not backfilled.",
    });
    this.store.updateTrigger({
      triggerId: trigger.trigger_id,
      ownerId: trigger.owner_id,
      lastMissedAt: now.toISOString(),
      missedCount: previousMissedCount + 1,
      updatedAt: now.toISOString(),
    });
    this.auditLogger.logEvent({
      actor_type: "system",
      actor_id: "trigger_watchdog",
      event_type: "trigger.missed",
      resource_type: "configuration",
      resource_id: trigger.trigger_id,
      action: "agent:plan",
      outcome: "failure",
      metadata: { slot, reason: "scheduler_gap" },
      correlation_id: `corr_${trigger.trigger_id}`,
    });
    return fire;
  }

  private async fire(
    trigger: TriggerDefinitionRecord,
    slot: string,
    payload: Record<string, unknown>,
    now: Date,
  ): Promise<TriggerFireRecord> {
    const handlerName = String(trigger.action.handler ?? "");
    const handler = this.handlers.get(handlerName);
    let outcome: TriggerFireRecord["outcome"] = "failed";
    let detail = `No handler registered for "${handlerName}".`;
    if (handler) {
      try {
        const result = await handler({ trigger, payload, slot_key: slot });
        outcome = result.outcome;
        detail = result.detail;
      } catch (err) {
        detail = err instanceof Error ? err.message : "Trigger handler failed.";
      }
    }
    const fire = this.store.recordFire({
      fire_id: `fire_${crypto.randomUUID()}`,
      trigger_id: trigger.trigger_id,
      slot_key: slot,
      fired_at: now.toISOString(),
      outcome,
      detail,
    });
    this.store.updateTrigger({
      triggerId: trigger.trigger_id,
      ownerId: trigger.owner_id,
      lastFiredAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    this.auditLogger.logEvent({
      actor_type: "system",
      actor_id: "trigger_scheduler",
      event_type: "trigger.fired",
      resource_type: "configuration",
      resource_id: trigger.trigger_id,
      action: "agent:plan",
      outcome: outcome === "success" ? "success" : outcome === "skipped" ? "pending" : "failure",
      metadata: { slot, handler: handlerName, detail },
      correlation_id: `corr_${trigger.trigger_id}`,
    });
    return fire;
  }
}
