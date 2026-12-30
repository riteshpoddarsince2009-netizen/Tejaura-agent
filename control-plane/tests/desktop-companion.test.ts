import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { DesktopCompanionService, SqliteDesktopStore } from "../desktop/index.ts";
import { DeviceService, SqliteDeviceStore } from "../devices/index.ts";
import type { DesktopDeviceContext } from "../desktop/index.ts";

const OWNER = "owner_desktop_companion";
const cleanups: Array<() => void> = [];

function tempDb(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tejaura-${name}-`));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, `${name}.db`);
}

const clock = () => new Date("2026-11-22T22:00:00.000Z");

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_desktop_owner",
};

const agentCtx = {
  actor: { id: "agent_desktop_operator", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_desktop_agent",
};

function makeHarness() {
  const dbPath = tempDb("desktop-companion");
  const deviceStore = new SqliteDeviceStore({ dbPath });
  const desktopStore = new SqliteDesktopStore({ dbPath });
  const storage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({ storage, clock });
  const approvals = new ApprovalService({ designatedOwnerId: OWNER, clock });
  const devices = new DeviceService({ store: deviceStore, auditLogger, clock });
  const desktop = new DesktopCompanionService({
    store: desktopStore,
    auditLogger,
    approvals,
    deviceLookup: (deviceId, ownerId) => deviceStore.getDevice(deviceId, ownerId),
    clock,
  });
  cleanups.push(
    () => desktopStore.close(),
    () => deviceStore.close(),
  );

  const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pairing = devices.createPairingCode(ownerCtx);
  if (!pairing.ok) throw new Error(pairing.error);
  const paired = devices.pairDevice(ownerCtx, {
    code: pairing.data.code,
    device_name: "Owner MacBook",
    public_key: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  });
  if (!paired.ok) throw new Error(paired.error);
  const device = paired.data.device;
  const deviceCtx: DesktopDeviceContext = {
    actor: { id: device.device_id, type: "adapter" },
    owner_id: OWNER,
    device_id: device.device_id,
    device,
    correlation_id: "corr_desktop_device",
  };
  return { desktop, desktopStore, devices, deviceStore, device, deviceCtx, storage };
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 22 desktop companion", () => {
  it("denies an unpaired client and requires an owner-visible session", () => {
    const h = makeHarness();
    const unpaired = h.desktop.startSession(ownerCtx, { device_id: "dev_not_paired" });
    assert.equal(unpaired.ok, false);
    if (unpaired.ok) return;
    assert.equal(unpaired.code, "DESKTOP_DEVICE_NOT_ACTIVE");

    const started = h.desktop.startSession(ownerCtx, {
      device_id: h.device.device_id,
      current_task: "Prepare the weekly brief",
      steps: ["Read source notes", "Draft brief"],
    });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    assert.equal(started.data.session.visible, true);
    assert.equal(started.data.session.recording, true);
    assert.equal(started.data.session.gesture_enabled, false);
    assert.equal(started.data.session.emergency_stop_hotkey, "Ctrl+Shift+Escape");

    const hud = h.desktop.hud(ownerCtx, started.data.session.session_id);
    assert.equal(hud.ok, true);
    if (!hud.ok) return;
    assert.equal(hud.data.hud.current_task, "Prepare the weekly brief");
    assert.deepEqual(hud.data.hud.steps, ["Read source notes", "Draft brief"]);
    assert.equal(hud.data.hud.recording, true);
    assert.ok(hud.data.hud.recent_events.some((event) => event.event_type === "session.started"));
  });

  it("runs read-only tools automatically and requires approval plus confirmation for writes", () => {
    const h = makeHarness();
    const started = h.desktop.startSession(ownerCtx, { device_id: h.device.device_id });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const sessionId = started.data.session.session_id;

    const readOnly = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_media_control",
      title: "Pause the current track",
      args: { action: "play_pause" },
    });
    assert.equal(readOnly.ok, true);
    if (!readOnly.ok) return;
    assert.equal(readOnly.data.action.status, "approved");
    assert.equal(readOnly.data.action.approved_by, "system:read_only");

    const write = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_file_write",
      title: "Write the owner note",
      args: { path: "notes/today.txt", content: "Owner note" },
    });
    assert.equal(write.ok, true, write.ok ? "" : `${write.code}: ${write.error}`);
    if (!write.ok) return;
    assert.equal(write.data.action.status, "pending_owner");
    assert.equal(write.data.action.requires_approval, true);
    assert.equal(write.data.action.requires_on_screen_confirm, true);

    const earlyClaim = h.desktop.claimNextAction(h.deviceCtx);
    assert.equal(earlyClaim.ok, true);
    if (!earlyClaim.ok) return;
    assert.equal(earlyClaim.data.action?.action_id, readOnly.data.action.action_id);

    const agentApproval = h.desktop.approveAction(
      agentCtx,
      write.data.action.action_id,
      "agent says yes",
    );
    assert.equal(agentApproval.ok, false);
    if (agentApproval.ok) return;
    assert.equal(agentApproval.code, "DESKTOP_OWNER_ONLY");

    const approved = h.desktop.approveAction(
      ownerCtx,
      write.data.action.action_id,
      "Owner reviewed the preview",
    );
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.data.action.status, "pending_confirm");

    const noConfirmClaim = h.desktop.claimNextAction(h.deviceCtx);
    assert.equal(noConfirmClaim.ok, true);
    if (!noConfirmClaim.ok) return;
    assert.equal(noConfirmClaim.data.action, null);

    const confirmed = h.desktop.confirmAction(ownerCtx, write.data.action.action_id, {
      confirmed: true,
      evidence: ["Owner clicked confirm in the visible HUD"],
    });
    assert.equal(confirmed.ok, true);
    if (!confirmed.ok) return;
    assert.equal(confirmed.data.action.status, "approved");

    const claimed = h.desktop.claimNextAction(h.deviceCtx);
    assert.equal(claimed.ok, true);
    if (!claimed.ok) return;
    assert.equal(claimed.data.action?.status, "dispatched");

    const completed = h.desktop.reportResult(h.deviceCtx, write.data.action.action_id, {
      status: "completed",
      result: { bytes: 10 },
      evidence: ["notes/today.txt written"],
    });
    assert.equal(completed.ok, true);
    if (!completed.ok) return;
    assert.equal(completed.data.action.status, "completed");
  });

  it("requires approval and on-screen confirmation for destructive input control", () => {
    const h = makeHarness();
    const hidden = h.desktop.startSession(ownerCtx, {
      device_id: h.device.device_id,
      visible: false,
    });
    assert.equal(hidden.ok, true);
    if (!hidden.ok) return;
    const hiddenInput = h.desktop.requestAction(ownerCtx, hidden.data.session.session_id, {
      tool_name: "desktop_input_control",
      title: "Click the editor",
      args: { action: "click", x: 20, y: 20 },
    });
    assert.equal(hiddenInput.ok, false);
    if (hiddenInput.ok) return;
    assert.equal(hiddenInput.code, "DESKTOP_VISIBLE_SESSION_REQUIRED");

    const visible = h.desktop.startSession(ownerCtx, { device_id: h.device.device_id });
    assert.equal(visible.ok, true);
    if (!visible.ok) return;
    const sessionId = visible.data.session.session_id;

    const input = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_input_control",
      title: "Click the editor",
      args: { action: "click", x: 20, y: 20 },
    });
    assert.equal(input.ok, true, input.ok ? "" : `${input.code}: ${input.error}`);
    if (!input.ok) return;
    assert.equal(input.data.action.risk, "destructive");
    assert.equal(input.data.action.status, "pending_owner");
    assert.equal(input.data.action.requires_on_screen_confirm, true);

    const approved = h.desktop.approveAction(
      ownerCtx,
      input.data.action.action_id,
      "Owner approved click",
    );
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.data.action.status, "pending_confirm");

    const claimedBeforeConfirm = h.desktop.claimNextAction(h.deviceCtx);
    assert.equal(claimedBeforeConfirm.ok, true);
    if (!claimedBeforeConfirm.ok) return;
    assert.equal(claimedBeforeConfirm.data.action, null);

    const confirmed = h.desktop.confirmAction(ownerCtx, input.data.action.action_id, {
      confirmed: true,
    });
    assert.equal(confirmed.ok, true);
    if (!confirmed.ok) return;
    assert.equal(confirmed.data.action.status, "approved");
  });

  it("blocks credential, banking, webcam, and unsafe terminal activity", () => {
    const h = makeHarness();
    const started = h.desktop.startSession(ownerCtx, { device_id: h.device.device_id });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const sessionId = started.data.session.session_id;

    const passwordManager = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_open_app",
      title: "Open the vault",
      args: { app_name: "1Password" },
    });
    assert.equal(passwordManager.ok, false);
    if (passwordManager.ok) return;
    assert.match(passwordManager.code, /^DESKTOP_SENSITIVE_TARGET/);

    const bankWindow = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_screenshot",
      title: "Capture the bank window",
      args: { window_title: "Chase Bank account" },
    });
    assert.equal(bankWindow.ok, false);
    if (bankWindow.ok) return;
    assert.match(bankWindow.code, /^DESKTOP_SENSITIVE_TARGET/);

    const sshKey = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_file_read",
      title: "Read a key",
      args: { path: ".ssh/id_rsa" },
    });
    assert.equal(sshKey.ok, false);
    if (sshKey.ok) return;
    assert.match(sshKey.code, /^DESKTOP_SENSITIVE_PATH/);

    const terminal = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_terminal",
      title: "Fetch a remote file",
      args: { command: "curl", args: ["https://example.com"] },
    });
    assert.equal(terminal.ok, false);
    if (terminal.ok) return;
    assert.equal(terminal.code, "DESKTOP_COMMAND_NOT_ALLOWED");

    const webcam = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_webcam_record",
      title: "Record the room",
      args: {},
    });
    assert.equal(webcam.ok, false);
    if (webcam.ok) return;
    assert.equal(webcam.code, "DESKTOP_TOOL_FORBIDDEN");

    const gesture = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_gesture",
      title: "Swipe left",
      args: { gesture: "swipe_left" },
    });
    assert.equal(gesture.ok, false);
    if (gesture.ok) return;
    assert.equal(gesture.code, "DESKTOP_GESTURE_DISABLED");

    const unknown = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_unknown_tool",
      title: "Run an unknown tool",
      args: {},
    });
    assert.equal(unknown.ok, false);
    if (unknown.ok) return;
    assert.equal(unknown.code, "DESKTOP_TOOL_NOT_FOUND");

    const urlApp = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_open_app",
      title: "Open a URL as an app",
      args: { app_name: "https://example.com" },
    });
    assert.equal(urlApp.ok, false);
    if (urlApp.ok) return;
    assert.equal(urlApp.code, "DESKTOP_APP_NAME_INVALID");
  });

  it("emergency stop halts the session, cancels pending work, and preserves the recording", () => {
    const h = makeHarness();
    const started = h.desktop.startSession(ownerCtx, { device_id: h.device.device_id });
    assert.equal(started.ok, true);
    if (!started.ok) return;
    const sessionId = started.data.session.session_id;

    const pending = h.desktop.requestAction(ownerCtx, sessionId, {
      tool_name: "desktop_file_write",
      title: "Write a note",
      args: { path: "notes/stop.txt", content: "stop" },
    });
    assert.equal(pending.ok, true, pending.ok ? "" : `${pending.code}: ${pending.error}`);
    if (!pending.ok) return;

    const stopped = h.desktop.emergencyStop(
      ownerCtx,
      sessionId,
      "Owner pressed the emergency stop hotkey",
    );
    assert.equal(stopped.ok, true);
    if (!stopped.ok) return;
    assert.equal(stopped.data.session.status, "stopped");
    assert.ok(stopped.data.session.emergency_stopped_at);

    const after = h.desktop.getAction(ownerCtx, pending.data.action.action_id);
    assert.equal(after.ok, true);
    if (!after.ok) return;
    assert.equal(after.data.action.status, "stopped");

    const claim = h.desktop.claimNextAction(h.deviceCtx);
    assert.equal(claim.ok, false);
    if (claim.ok) return;
    assert.equal(claim.code, "DESKTOP_SESSION_INACTIVE");

    const events = h.desktopStore.listEvents(OWNER, { session_id: sessionId, limit: 50 });
    assert.ok(events.some((event) => event.event_type === "session.emergency_stopped"));
    assert.ok(events.some((event) => event.event_type === "action.requested"));
    assert.ok(
      h.storage
        .getEvents()
        .some((event) => event.event_type === "desktop.session.emergency_stopped"),
    );
  });

  it("exposes exactly fifteen risk-classed desktop tools and rejects agent callers", () => {
    const h = makeHarness();
    const tools = h.desktop.listTools(ownerCtx);
    assert.equal(tools.ok, true);
    if (!tools.ok) return;
    assert.equal(tools.data.tools.length, 15);
    assert.equal(tools.data.tools.filter((tool) => tool.risk === "low").length, 6);
    assert.equal(tools.data.tools.filter((tool) => tool.risk === "destructive").length, 1);
    assert.ok(
      tools.data.tools.every((tool) => tool.requires_on_screen_confirm === tool.irreversible),
    );

    const denied = h.desktop.startSession(agentCtx, { device_id: h.device.device_id });
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "DESKTOP_OWNER_ONLY");
  });
});
