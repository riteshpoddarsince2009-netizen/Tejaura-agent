import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { OperatingModeService, SqliteOperatingModeStore } from "../modes/index.ts";

const OWNER = "owner_modes";
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const, trusted_autonomy_level: "L4" as const },
  owner_id: OWNER,
  correlation_id: "corr_modes_owner",
};
const agentCtx = {
  actor: { id: "agent_modes", type: "agent" as const, trusted_autonomy_level: "L3" as const },
  owner_id: OWNER,
  correlation_id: "corr_modes_agent",
};

after(() => {
  for (const cleanup of cleanups) cleanup();
});

function service(
  options: { studyEnabled?: boolean; enabledPacks?: string[] } = {},
): OperatingModeService {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-modes-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteOperatingModeStore({ dbPath: path.join(dir, "modes.db") });
  cleanups.push(() => store.close());
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
  return new OperatingModeService({
    store,
    auditLogger,
    studyMode: { isEnabled: () => options.studyEnabled === true },
    domains: { enabledPackIds: () => options.enabledPacks ?? [] },
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
}

describe("Phase 18 operating modes", () => {
  it("lists all six modes and defaults to business operations", () => {
    const modes = service();
    assert.deepEqual(
      modes.list().map((mode) => mode.mode_id),
      ["business_ops", "content", "research", "study", "security_audit", "chill"],
    );
    assert.equal(modes.active(ownerCtx).mode.mode_id, "business_ops");
  });

  it("only the owner can change mode and the change is visible", () => {
    const modes = service({ enabledPacks: ["marketing"] });
    const denied = modes.activate(agentCtx, "content");
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, "OWNER_ONLY");
    const activated = modes.activate(ownerCtx, "content");
    assert.equal(activated.ok, true, JSON.stringify(activated));
    if (!activated.ok) return;
    assert.equal(activated.data.mode.mode_id, "content");
    assert.deepEqual(activated.data.enabled_packs, ["marketing"]);
    assert.equal(modes.active(ownerCtx).mode.mode_id, "content");
  });

  it("study mode blocks every write and external send", () => {
    const modes = service();
    modes.activate(ownerCtx, "study");
    assert.equal(modes.canAct(ownerCtx, "read").allowed, true);
    assert.equal(modes.canAct(ownerCtx, "daily_brief").allowed, true);
    for (const action of [
      "draft",
      "publish",
      "external_send",
      "spend",
      "write",
      "schedule",
      "approval",
    ] as const) {
      const decision = modes.canAct(ownerCtx, action);
      assert.equal(decision.allowed, false, action);
      assert.equal(decision.code, "MODE_STUDY_READ_ONLY", action);
    }
  });

  it("business operations gates publishing on approval", () => {
    const modes = service();
    const decision = modes.canAct(ownerCtx, "publish");
    assert.equal(decision.allowed, false);
    assert.equal(decision.requires_approval, true);
    assert.equal(decision.code, "MODE_APPROVAL_REQUIRED");
    assert.equal(modes.canAct(ownerCtx, "draft").allowed, true);
    assert.equal(modes.canAct(ownerCtx, "spend").allowed, false);
  });

  it("content blocks spending and research blocks publishing", () => {
    const modes = service();
    modes.activate(ownerCtx, "content");
    assert.equal(modes.canAct(ownerCtx, "spend").allowed, false);
    assert.equal(modes.canAct(ownerCtx, "schedule").allowed, true);
    modes.activate(ownerCtx, "research");
    assert.equal(modes.canAct(ownerCtx, "publish").allowed, false);
    assert.equal(modes.canAct(ownerCtx, "fetch").allowed, true);
    assert.equal(modes.canAct(ownerCtx, "spend").allowed, false);
  });

  it("security audit allows only scoped scans and chill is read-only", () => {
    const modes = service();
    modes.activate(ownerCtx, "security_audit");
    assert.equal(modes.canAct(ownerCtx, "scan").allowed, true);
    assert.equal(modes.canAct(ownerCtx, "publish").allowed, false);
    modes.activate(ownerCtx, "chill");
    assert.equal(modes.canAct(ownerCtx, "read").allowed, true);
    assert.equal(modes.canAct(ownerCtx, "draft").allowed, false);
  });

  it("the Phase 17 Study switch overrides a permissive mode", () => {
    const modes = service({ studyEnabled: true });
    const decision = modes.canAct(ownerCtx, "draft");
    assert.equal(decision.allowed, false);
    assert.equal(decision.code, "MODE_STUDY_READ_ONLY");
    assert.equal(modes.canAct(ownerCtx, "read").allowed, true);
  });
});
