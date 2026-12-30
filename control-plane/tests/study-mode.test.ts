import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { SettingsService, SqliteSettingsStore } from "../settings/index.ts";
import { StudyModeService } from "../study-mode/index.ts";

const OWNER = "owner_study";
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_study_owner",
};

const agentCtx = {
  actor: { id: "agent_study", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_study_agent",
};

after(() => {
  for (const cleanup of cleanups) cleanup();
});

function service(): StudyModeService {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-study-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteSettingsStore({ dbPath: path.join(dir, "settings.db") });
  cleanups.push(() => store.close());
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
  const settings = new SettingsService({ store, auditLogger });
  return new StudyModeService({ settings, auditLogger });
}

describe("Phase 17 Study mode", () => {
  it("starts off and only the owner can enable it", () => {
    const study = service();
    assert.equal(study.status(ownerCtx).enabled, false);
    const denied = study.setEnabled(agentCtx, true);
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "OWNER_ONLY");
    const enabled = study.setEnabled(ownerCtx, true);
    assert.equal(enabled.ok, true);
    if (!enabled.ok) return;
    assert.equal(enabled.data.enabled, true);
    assert.equal(enabled.data.draft_only, true);
    assert.equal(enabled.data.approvals_queued, true);
    assert.equal(enabled.data.triggers_paused, true);
    assert.equal(enabled.data.daily_brief_channel, "telegram");
  });

  it("allows reading, drafting, and the daily brief", () => {
    const study = service();
    study.enable(ownerCtx);
    for (const kind of ["read", "draft", "daily_brief"] as const) {
      const decision = study.checkAction(ownerCtx, { kind });
      assert.equal(decision.allowed, true, kind);
    }
  });

  it("blocks publishing, external sends, spending, and destructive tools", () => {
    const study = service();
    study.enable(ownerCtx);
    for (const kind of ["publish", "external_send"] as const) {
      const decision = study.checkAction(ownerCtx, { kind });
      assert.equal(decision.allowed, false);
      assert.equal(decision.code, "STUDY_MODE_DRAFT_ONLY");
    }
    const destructive = study.checkAction(ownerCtx, { kind: "destructive" });
    assert.equal(destructive.code, "STUDY_MODE_DESTRUCTIVE_BLOCKED");
    const spend = study.checkAction(ownerCtx, { kind: "spend", amount_usd: 1 });
    assert.equal(spend.code, "STUDY_MODE_DRAFT_ONLY");
    const overCap = study.checkAction(ownerCtx, { kind: "spend", amount_usd: 50 });
    assert.equal(overCap.code, "STUDY_MODE_BUDGET_CAP");
    const trigger = study.checkAction(ownerCtx, { kind: "scheduled_trigger" });
    assert.equal(trigger.code, "STUDY_MODE_TRIGGERS_PAUSED");
  });

  it("queues approvals instead of executing them", () => {
    const study = service();
    study.enable(ownerCtx);
    const decision = study.checkAction(ownerCtx, { kind: "approval" });
    assert.equal(decision.allowed, false);
    assert.equal(decision.queued, true);
    assert.equal(decision.code, "STUDY_MODE_APPROVAL_QUEUED");
  });

  it("maps risky tool names to the right block", () => {
    const study = service();
    study.enable(ownerCtx);
    assert.equal(
      study.checkToolCall(ownerCtx, { tool_name: "publish_content", destructive: false }).code,
      "STUDY_MODE_DRAFT_ONLY",
    );
    assert.equal(
      study.checkToolCall(ownerCtx, { tool_name: "billing_checkout", destructive: false }).code,
      "STUDY_MODE_DRAFT_ONLY",
    );
    assert.equal(
      study.checkToolCall(ownerCtx, { tool_name: "delete_workspace", destructive: false }).code,
      "STUDY_MODE_DESTRUCTIVE_BLOCKED",
    );
    assert.equal(
      study.checkToolCall(ownerCtx, { tool_name: "read_notes", destructive: false }).allowed,
      true,
    );
  });
});
