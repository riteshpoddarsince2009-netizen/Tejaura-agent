import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  ComputerUseService,
  MockComputerUseAdapter,
  SqliteComputerUseStore,
  type ComputerUseApprovalVerifier,
} from "../computer-use/index.ts";

const OWNER = "owner_computer_use";
const cleanups: Array<() => void> = [];

function harness(options: { display_available?: boolean; approval?: "approve" | "reject" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-computer-use-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteComputerUseStore({ dbPath: path.join(dir, "computer-use.db") });
  cleanups.push(() => store.close());
  const adapter = new MockComputerUseAdapter({
    display_available: options.display_available ?? true,
  });
  const approvalVerifier: ComputerUseApprovalVerifier = {
    verify: () =>
      options.approval === "reject"
        ? { ok: false, code: "APPROVAL_NOT_APPROVED", error: "Approval was not granted." }
        : { ok: true },
  };
  const service = new ComputerUseService({
    store,
    adapter,
    approvalVerifier,
    recordingDir: path.join(dir, "recordings"),
    auditLogger: new AuditLogger({
      storage: new InMemoryAuditStorage(),
      clock: () => new Date("2026-11-22T18:00:00.000Z"),
    }),
    clock: () => new Date("2026-11-22T18:00:00.000Z"),
  });
  return { service, store, adapter, dir };
}

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_computer_use_owner",
};

const agentCtx = {
  actor: { id: "agent_computer_use", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_computer_use_agent",
};

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Computer-use sessions", () => {
  it("refuses to start without a display", async () => {
    const h = harness();
    const started = await h.service.startSession(ownerCtx, { display: " " });
    assert.equal(started.ok, false);
    if (started.ok) return;
    assert.equal(started.code, "DISPLAY_UNAVAILABLE");
    assert.equal(h.service.listSessions(OWNER).length, 0);
  });

  it("refuses to start when the display adapter is unavailable", async () => {
    const h = harness({ display_available: false });
    const started = await h.service.startSession(ownerCtx, { display: ":99" });
    assert.equal(started.ok, false);
    if (started.ok) return;
    assert.equal(started.code, "DISPLAY_UNAVAILABLE");
    assert.equal(h.service.listSessions(OWNER).length, 0);
  });

  it("starts a session with a recording and captures screenshots", async () => {
    const h = harness();
    const started = await h.service.startSession(ownerCtx, {
      display: ":99",
      label: "Inspect the dashboard",
    });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(started.data.session.status, "active");
    assert.ok(fs.existsSync(started.data.recording_path));

    const captured = await h.service.performAction(ownerCtx, started.data.session.session_id, {
      kind: "screenshot",
    });
    assert.equal(captured.ok, true);
    if (!captured.ok) return;
    assert.equal(captured.data.screenshot.mime_type, "image/png");
    assert.ok(captured.data.action.screenshot_path);
    assert.ok(fs.existsSync(captured.data.action.screenshot_path));

    const recording = fs.readFileSync(started.data.recording_path, "utf8");
    assert.match(recording, /session.started/);
    assert.match(recording, /"kind":"screenshot"/);

    const stopped = h.service.stopSession(ownerCtx, started.data.session.session_id);
    assert.equal(stopped.ok, true);
    if (!stopped.ok) return;
    assert.equal(stopped.data.session.status, "stopped");
  });

  it("requires an approved owner approval before a destructive click", async () => {
    const h = harness();
    const started = await h.service.startSession(ownerCtx, { display: ":99" });
    assert.equal(started.ok, true);
    if (!started.ok) return;

    const denied = await h.service.performAction(ownerCtx, started.data.session.session_id, {
      kind: "click",
      x: 12,
      y: 34,
      destructive: true,
    });
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "APPROVAL_REQUIRED");
    assert.equal(
      h.adapter.calls.some((call) => call.method === "click"),
      false,
    );
    const actions = h.service.getSession(ownerCtx, started.data.session.session_id);
    assert.equal(actions.ok, true);
    if (!actions.ok) return;
    assert.equal(actions.data.actions[0].status, "denied");

    const approved = await h.service.performAction(ownerCtx, started.data.session.session_id, {
      kind: "click",
      x: 12,
      y: 34,
      destructive: true,
      approval_id: "approval_destructive_click",
    });
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.data.action.status, "executed");
    assert.equal(
      h.adapter.calls.some((call) => call.method === "click"),
      true,
    );
  });

  it("infers destructive intent from a labelled target", async () => {
    const h = harness();
    const started = await h.service.startSession(ownerCtx, { display: ":99" });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const denied = await h.service.performAction(ownerCtx, started.data.session.session_id, {
      kind: "click",
      x: 3,
      y: 4,
      target: "Delete project",
    });
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "APPROVAL_REQUIRED");
  });

  it("rejects a destructive click when approval verification fails", async () => {
    const h = harness({ approval: "reject" });
    const started = await h.service.startSession(ownerCtx, { display: ":99" });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const denied = await h.service.performAction(ownerCtx, started.data.session.session_id, {
      kind: "click",
      x: 1,
      y: 2,
      destructive: true,
      approval_id: "approval_rejected",
    });
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "APPROVAL_NOT_APPROVED");
    assert.equal(
      h.adapter.calls.some((call) => call.method === "click"),
      false,
    );
  });

  it("rejects non-owner sessions and stops recording on stop", async () => {
    const h = harness();
    const started = await h.service.startSession(ownerCtx, { display: ":99" });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const missing = await h.service.performAction(agentCtx, started.data.session.session_id, {
      kind: "screenshot",
    });
    assert.equal(missing.ok, false);
    if (missing.ok) return;
    assert.equal(missing.code, "SESSION_NOT_FOUND");

    const stopped = h.service.stopSession(ownerCtx, started.data.session.session_id);
    assert.equal(stopped.ok, true);
    const afterStop = await h.service.performAction(ownerCtx, started.data.session.session_id, {
      kind: "screenshot",
    });
    assert.equal(afterStop.ok, false);
    if (afterStop.ok) return;
    assert.equal(afterStop.code, "SESSION_NOT_ACTIVE");
  });
});
