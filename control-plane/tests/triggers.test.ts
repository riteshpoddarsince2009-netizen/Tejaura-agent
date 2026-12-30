import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { SqliteTriggerStore, TriggerService, cronMatches, isValidCron } from "../triggers/index.ts";

const OWNER = "owner_triggers";
const cleanups: Array<() => void> = [];

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-triggers-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteTriggerStore({ dbPath: path.join(dir, "triggers.db") });
  cleanups.push(() => store.close());
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T16:00:00.000Z"),
    idGenerator: (() => {
      let n = 0;
      return () => `evt_trigger_${++n}`;
    })(),
  });
  const calls: Array<Record<string, unknown>> = [];
  const kill = {
    paused: false,
    isPaused() {
      return this.paused;
    },
  };
  const service = new TriggerService({
    store,
    auditLogger,
    handlers: {
      record: async ({ trigger, payload }) => {
        calls.push({ trigger: trigger.name, payload });
        return { outcome: "success", detail: "recorded" };
      },
    },
    killSwitch: kill,
    clock: () => new Date("2026-11-22T16:00:00.000Z"),
  });
  return { service, store, calls, kill };
}

const ctx = {
  actor: { id: "owner_triggers", type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_triggers",
};

describe("Triggers", () => {
  it("parses standard five-field cron expressions", () => {
    assert.equal(isValidCron("*/5 * * * *"), true);
    assert.equal(isValidCron("0 9 * * 1-5"), true);
    assert.equal(isValidCron("0 9 * *"), false);
    const mondayNine = new Date("2026-11-23T09:00:00.000Z");
    assert.equal(cronMatches("0 9 * * 1", mondayNine), true);
    assert.equal(cronMatches("0 10 * * 1", mondayNine), false);
  });

  it("fires a cron trigger once per minute slot", async () => {
    const h = harness();
    const created = h.service.create(ctx, {
      name: "every minute",
      kind: "cron",
      cron_expression: "* * * * *",
      action: { handler: "record" },
    });
    assert.equal(created.ok, true);
    const now = new Date("2026-11-22T16:05:00.000Z");
    const first = await h.service.tick(now);
    const second = await h.service.tick(now);
    assert.equal(first.length, 1);
    assert.equal(second.length, 0);
    assert.equal(h.calls.length, 1);
  });

  it("records a missed cron slot instead of silently skipping it", async () => {
    const h = harness();
    const created = h.service.create(ctx, {
      name: "every five minutes",
      kind: "cron",
      cron_expression: "*/5 * * * *",
      action: { handler: "record" },
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const first = await h.service.tick(new Date("2026-11-22T16:05:00.000Z"));
    assert.equal(first.length, 1);
    assert.equal(first[0]?.outcome, "success");

    const delayed = await h.service.tick(new Date("2026-11-22T16:15:00.000Z"));
    assert.deepEqual(
      delayed.map((fire) => fire.outcome),
      ["missed", "success"],
    );
    assert.equal(delayed[0]?.slot_key, "2026-11-22T16:10");
    assert.equal(h.calls.length, 2);
    const updated = h.store.getTrigger(created.data.trigger.trigger_id, OWNER);
    assert.equal(updated?.missed_count, 1);
    assert.equal(updated?.last_missed_at, "2026-11-22T16:15:00.000Z");
    assert.equal(h.store.listFires(created.data.trigger.trigger_id).length, 3);
  });

  it("lets the owner enable and disable a trigger", () => {
    const h = harness();
    const created = h.service.create(ctx, {
      name: "toggle me",
      kind: "cron",
      cron_expression: "* * * * *",
      action: { handler: "record" },
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const disabled = h.service.setEnabled(ctx, created.data.trigger.trigger_id, false);
    assert.equal(disabled.ok, true);
    if (!disabled.ok) return;
    assert.equal(disabled.data.trigger.enabled, false);
    const enabled = h.service.setEnabled(ctx, created.data.trigger.trigger_id, true);
    assert.equal(enabled.ok, true);
    if (!enabled.ok) return;
    assert.equal(enabled.data.trigger.enabled, true);
  });

  it("does not fire while the owner kill switch is active", async () => {
    const h = harness();
    const created = h.service.create(ctx, {
      name: "every minute",
      kind: "cron",
      cron_expression: "* * * * *",
      action: { handler: "record" },
    });
    assert.equal(created.ok, true);
    h.kill.paused = true;
    const fires = await h.service.tick(new Date("2026-11-22T16:05:00.000Z"));
    assert.equal(fires.length, 0);
    assert.equal(h.calls.length, 0);
  });

  it("fires event triggers only when the filter matches", async () => {
    const h = harness();
    const created = h.service.create(ctx, {
      name: "incident alert",
      kind: "event",
      event_type: "health.incident.opened",
      filter: { severity: "high" },
      action: { handler: "record" },
    });
    assert.equal(created.ok, true);
    const now = new Date("2026-11-22T16:05:00.000Z");
    const low = await h.service.emit("health.incident.opened", { severity: "low" }, now);
    const high = await h.service.emit("health.incident.opened", { severity: "high" }, now);
    assert.equal(low.length, 0);
    assert.equal(high.length, 1);
    assert.equal(h.calls.length, 1);
  });

  it("rejects invalid cron and event definitions", () => {
    const h = harness();
    const badCron = h.service.create(ctx, {
      name: "bad",
      kind: "cron",
      cron_expression: "not a cron",
      action: { handler: "record" },
    });
    assert.equal(badCron.ok, false);
    if (badCron.ok) return;
    assert.equal(badCron.code, "INVALID_CRON");
    const badEvent = h.service.create(ctx, {
      name: "bad event",
      kind: "event",
      event_type: "Bad Event!",
      action: { handler: "record" },
    });
    assert.equal(badEvent.ok, false);
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
