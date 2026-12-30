import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { OperationalKillSwitch } from "../operations/index.ts";

describe("Operational kill switch", () => {
  it("defaults to unpaused and persists pause/resume state", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-kill-switch-"));
    const filePath = path.join(dir, "kill-switch.json");
    const clock = () => new Date("2026-11-22T21:00:00.000Z");
    const killSwitch = new OperationalKillSwitch({ filePath, clock });

    assert.equal(killSwitch.isPaused(), false);
    const paused = killSwitch.pause({
      reason: "Owner paused all outbound actions.",
      actor_id: "owner_1",
    });
    assert.equal(paused.paused, true);
    assert.equal(paused.updated_by, "owner_1");
    assert.equal(killSwitch.isPaused(), true);
    assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);

    const resumed = killSwitch.resume({ actor_id: "owner_1" });
    assert.equal(resumed.paused, false);
    assert.equal(killSwitch.isPaused(), false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("fails closed when the state file is malformed", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-kill-switch-"));
    const filePath = path.join(dir, "kill-switch.json");
    fs.writeFileSync(filePath, "{not-json", "utf8");
    const killSwitch = new OperationalKillSwitch({ filePath });
    assert.equal(killSwitch.isPaused(), true);
    assert.match(killSwitch.read().reason ?? "", /fail closed/i);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("rejects an empty pause reason", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-kill-switch-"));
    const killSwitch = new OperationalKillSwitch({ filePath: path.join(dir, "kill-switch.json") });
    assert.throws(() => killSwitch.pause({ reason: "", actor_id: "owner_1" }), /3-500/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
