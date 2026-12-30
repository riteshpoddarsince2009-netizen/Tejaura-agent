import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { DeviceService, SqliteDeviceStore } from "../devices/index.ts";
import { PhoneAgentService, SqlitePhoneStore } from "../phone/index.ts";
import type { PhoneDeviceContext } from "../phone/index.ts";

const OWNER = "owner_phone_agent";
const cleanups: Array<() => void> = [];

function tempDb(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tejaura-${name}-`));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, `${name}.db`);
}

function audit(clock = () => new Date("2026-11-22T21:00:00.000Z")): {
  logger: AuditLogger;
  storage: InMemoryAuditStorage;
} {
  const storage = new InMemoryAuditStorage();
  return {
    storage,
    logger: new AuditLogger({ storage, clock }),
  };
}

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_phone_owner",
};

const agentCtx = {
  actor: { id: "agent_phone_operator", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_phone_agent",
};

function makeHarness(clock = () => new Date("2026-11-22T21:00:00.000Z")) {
  const dbPath = tempDb("phone-agent");
  const deviceStore = new SqliteDeviceStore({ dbPath });
  const phoneStore = new SqlitePhoneStore({ dbPath });
  const auditHarness = audit(clock);
  const devices = new DeviceService({ store: deviceStore, auditLogger: auditHarness.logger });
  const phone = new PhoneAgentService({
    store: phoneStore,
    auditLogger: auditHarness.logger,
    deviceLookup: (deviceId, ownerId) => deviceStore.getDevice(deviceId, ownerId),
    clock,
  });
  cleanups.push(
    () => phoneStore.close(),
    () => deviceStore.close(),
  );

  const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pairing = devices.createPairingCode(ownerCtx);
  if (!pairing.ok) throw new Error(pairing.error);
  const paired = devices.pairDevice(ownerCtx, {
    code: pairing.data.code,
    device_name: "Owner Pixel",
    public_key: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
  });
  if (!paired.ok) throw new Error(paired.error);
  const device = paired.data.device;
  const deviceCtx: PhoneDeviceContext = {
    actor: { id: device.device_id, type: "adapter" },
    owner_id: OWNER,
    device_id: device.device_id,
    device,
    correlation_id: "corr_phone_device",
  };
  return { phone, devices, phoneStore, deviceStore, device, deviceCtx, auditHarness };
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 19 phone device agent", () => {
  it("rejects permanently forbidden actions before persistence", () => {
    const h = makeHarness();
    const otp = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "read_notification",
      title: "Read the OTP code",
      payload: { text: "Your code is 123456" },
    });
    assert.equal(otp.ok, false);
    if (otp.ok) return;
    assert.equal(otp.code, "PHONE_OTP_FORBIDDEN");

    const bank = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.bank",
      title: "Open account",
    });
    assert.equal(bank.ok, false);
    if (bank.ok) return;
    assert.equal(bank.code, "PHONE_PACKAGE_FORBIDDEN");

    const smsNotification = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "read_notification",
      title: "Read a message notification",
      payload: { package: "com.android.mms" },
    });
    assert.equal(smsNotification.ok, false);
    if (smsNotification.ok) return;
    assert.equal(smsNotification.code, "PHONE_PACKAGE_FORBIDDEN");

    const form = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "fill_form",
      app_package: "com.example.notes",
      title: "Fill the form",
      payload: { fields: [{ name: "password", value: "not-stored" }] },
    });
    assert.equal(form.ok, false);
    if (form.ok) return;
    assert.equal(form.code, "PHONE_SENSITIVE_FIELD_FORBIDDEN");

    const screenshot = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "capture_screenshot",
      app_package: "com.example.notes",
      title: "Capture the screen",
      payload: { sensitive: true },
    });
    assert.equal(screenshot.ok, false);
    if (screenshot.ok) return;
    assert.equal(screenshot.code, "PHONE_SENSITIVE_SCREEN_FORBIDDEN");

    assert.equal(h.phone.listActions(ownerCtx).length, 0);
    assert.ok(
      h.auditHarness.storage
        .getEvents()
        .some((event) => event.event_type === "phone.action.denied"),
    );
  });

  it("requires owner confirmation unless the action is on the safe allowlist", () => {
    const h = makeHarness();
    const pending = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.notes",
      title: "Open notes",
    });
    assert.equal(pending.ok, true);
    if (!pending.ok) return;
    assert.equal(pending.data.action.status, "pending_owner");
    assert.equal(pending.data.action.requires_confirmation, true);

    const invalidGrant = h.phone.setSafeActions(ownerCtx, h.device.device_id, ["navigate_ui"]);
    assert.equal(invalidGrant.ok, false);
    if (invalidGrant.ok) return;
    assert.equal(invalidGrant.code, "PHONE_SAFE_ACTION_INVALID");

    const granted = h.phone.setSafeActions(ownerCtx, h.device.device_id, ["open_app"]);
    assert.equal(granted.ok, true);

    const safe = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.notes",
      title: "Open notes again",
    });
    assert.equal(safe.ok, true);
    if (!safe.ok) return;
    assert.equal(safe.data.action.status, "approved");
    assert.equal(safe.data.action.safe_action, true);
    assert.equal(safe.data.action.approved_by, "system:safe_allowlist");
  });

  it("allows only the owner to approve, and only once", () => {
    const h = makeHarness();
    const requested = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "navigate_ui",
      app_package: "com.example.notes",
      title: "Tap search",
    });
    assert.equal(requested.ok, true);
    if (!requested.ok) return;
    const id = requested.data.action.action_id;

    const agentAttempt = h.phone.approveAction(agentCtx, id, "agent says yes");
    assert.equal(agentAttempt.ok, false);
    if (agentAttempt.ok) return;
    assert.equal(agentAttempt.code, "PHONE_OWNER_ONLY");

    const approved = h.phone.approveAction(ownerCtx, id, "Owner approved after preview");
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.data.action.status, "approved");
    assert.equal(approved.data.action.approved_by, OWNER);

    const again = h.phone.approveAction(ownerCtx, id, "Second approval");
    assert.equal(again.ok, false);
    if (again.ok) return;
    assert.equal(again.code, "PHONE_ACTION_NOT_PENDING");
  });

  it("dispatches an approved action and records screenshot evidence", () => {
    const h = makeHarness();
    h.phone.setSafeActions(ownerCtx, h.device.device_id, ["open_app"]);
    const requested = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.notes",
      title: "Open notes",
    });
    assert.equal(requested.ok, true);
    if (!requested.ok) return;
    const id = requested.data.action.action_id;

    const claimed = h.phone.claimNextAction(h.deviceCtx);
    assert.equal(claimed.ok, true);
    if (!claimed.ok) return;
    assert.equal(claimed.data.action?.status, "dispatched");

    const missingEvidence = h.phone.reportResult(h.deviceCtx, id, { status: "completed" });
    assert.equal(missingEvidence.ok, false);
    if (missingEvidence.ok) return;
    assert.equal(missingEvidence.code, "PHONE_SCREENSHOT_EVIDENCE_REQUIRED");

    const missingFailureCode = h.phone.reportResult(h.deviceCtx, id, { status: "failed" });
    assert.equal(missingFailureCode.ok, false);
    if (missingFailureCode.ok) return;
    assert.equal(missingFailureCode.code, "PHONE_INVALID_RESULT");

    const sha256 = "a".repeat(64);
    const completed = h.phone.reportResult(h.deviceCtx, id, {
      status: "completed",
      result: { foreground_package: "com.example.notes" },
      screenshot: {
        sha256,
        storage_ref: "phone-evidence/dev_pixel/action.png",
        captured_at: "2026-11-22T21:00:02.000Z",
      },
    });
    assert.equal(completed.ok, true, completed.ok ? "" : completed.error);
    if (!completed.ok) return;
    assert.equal(completed.data.action.status, "completed");
    assert.equal(completed.data.action.evidence.length, 1);
    assert.equal(completed.data.action.evidence[0]!.sha256, sha256);

    const again = h.phone.reportResult(h.deviceCtx, id, { status: "completed" });
    assert.equal(again.ok, false);
    if (again.ok) return;
    assert.equal(again.code, "PHONE_ACTION_NOT_DISPATCHED");
  });

  it("rejects sensitive action results before storing them", () => {
    const h = makeHarness();
    h.phone.setSafeActions(ownerCtx, h.device.device_id, ["open_app"]);
    const requested = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.notes",
      title: "Open notes",
    });
    assert.equal(requested.ok, true);
    if (!requested.ok) return;
    const claimed = h.phone.claimNextAction(h.deviceCtx);
    assert.equal(claimed.ok, true);
    if (!claimed.ok || !claimed.data.action) return;

    const rejected = h.phone.reportResult(h.deviceCtx, claimed.data.action.action_id, {
      status: "completed",
      result: { notification_text: "Your verification code is 123456" },
      screenshot: {
        sha256: "c".repeat(64),
        storage_ref: "phone-evidence/dev_pixel/sensitive.png",
        captured_at: "2026-11-22T21:00:04.000Z",
      },
    });
    assert.equal(rejected.ok, false);
    if (rejected.ok) return;
    assert.equal(rejected.code, "PHONE_OTP_FORBIDDEN");

    const action = h.phone.getAction(ownerCtx, claimed.data.action.action_id);
    assert.equal(action.ok, true);
    if (!action.ok) return;
    assert.equal(action.data.action.status, "dispatched");
    assert.equal(action.data.action.evidence.length, 0);
  });

  it("disabling a routine cancels its pending run actions", () => {
    const h = makeHarness();
    const routine = h.phone.createRoutine(ownerCtx, {
      name: "Bounded check",
      steps: [
        { action_type: "open_app", app_package: "com.example.store", title: "Open the store app" },
      ],
    });
    assert.equal(routine.ok, true);
    if (!routine.ok) return;
    assert.equal(h.phone.approveRoutine(ownerCtx, routine.data.routine.routine_id).ok, true);
    const run = h.phone.requestRoutineRun(
      ownerCtx,
      h.device.device_id,
      routine.data.routine.routine_id,
    );
    assert.equal(run.ok, true);
    if (!run.ok) return;

    const disabled = h.phone.disableRoutine(ownerCtx, routine.data.routine.routine_id);
    assert.equal(disabled.ok, true);
    if (!disabled.ok) return;
    assert.equal(disabled.data.routine.status, "disabled");
    const action = h.phone.getAction(ownerCtx, run.data.action.action_id);
    assert.equal(action.ok, true);
    if (!action.ok) return;
    assert.equal(action.data.action.status, "cancelled");
  });

  it("expires pending actions instead of leaving them approved forever", () => {
    let now = new Date("2026-11-22T21:00:00.000Z");
    const h = makeHarness(() => now);
    const requested = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "navigate_ui",
      app_package: "com.example.notes",
      title: "Tap search",
      expires_in_ms: 30_000,
    });
    assert.equal(requested.ok, true);
    if (!requested.ok) return;

    now = new Date("2026-11-22T21:01:00.000Z");
    const listed = h.phone.listActions(ownerCtx);
    assert.equal(listed.length, 1);
    assert.equal(listed[0]!.status, "expired");
    const approve = h.phone.approveAction(ownerCtx, requested.data.action.action_id, "Too late");
    assert.equal(approve.ok, false);
    if (approve.ok) return;
    assert.equal(approve.code, "PHONE_ACTION_EXPIRED");
  });

  it("disables the agent and cancels pending actions", () => {
    const h = makeHarness();
    const requested = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "navigate_ui",
      app_package: "com.example.notes",
      title: "Tap search",
    });
    assert.equal(requested.ok, true);
    if (!requested.ok) return;

    const disabled = h.phone.setAgentStatus(ownerCtx, h.device.device_id, "disabled");
    assert.equal(disabled.ok, true);
    const action = h.phone.getAction(ownerCtx, requested.data.action.action_id);
    assert.equal(action.ok, true);
    if (!action.ok) return;
    assert.equal(action.data.action.status, "cancelled");

    const blocked = h.phone.requestAction(ownerCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.notes",
      title: "Open notes",
    });
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, "PHONE_AGENT_DISABLED");
  });

  it("runs only owner-approved routines and rejects forbidden steps", () => {
    const h = makeHarness();
    const routine = h.phone.createRoutine(ownerCtx, {
      name: "Check order status",
      steps: [
        { action_type: "open_app", app_package: "com.example.store", title: "Open the store app" },
        { action_type: "read_notification", title: "Read order notification" },
      ],
    });
    assert.equal(routine.ok, true, routine.ok ? "" : routine.error);
    if (!routine.ok) return;
    assert.equal(routine.data.routine.status, "draft");

    const beforeApproval = h.phone.requestRoutineRun(
      ownerCtx,
      h.device.device_id,
      routine.data.routine.routine_id,
    );
    assert.equal(beforeApproval.ok, false);
    if (beforeApproval.ok) return;
    assert.equal(beforeApproval.code, "PHONE_ROUTINE_NOT_APPROVED");

    const approved = h.phone.approveRoutine(ownerCtx, routine.data.routine.routine_id);
    assert.equal(approved.ok, true);
    const run = h.phone.requestRoutineRun(
      ownerCtx,
      h.device.device_id,
      routine.data.routine.routine_id,
    );
    assert.equal(run.ok, true, run.ok ? "" : run.error);
    if (!run.ok) return;
    assert.equal(run.data.action.status, "pending_owner");

    const approvedRun = h.phone.approveAction(
      ownerCtx,
      run.data.action.action_id,
      "Owner approved routine",
    );
    assert.equal(approvedRun.ok, true);
    const claimed = h.phone.claimNextAction(h.deviceCtx);
    assert.equal(claimed.ok, true);
    if (!claimed.ok || !claimed.data.action) return;
    const reported = h.phone.reportResult(h.deviceCtx, claimed.data.action.action_id, {
      status: "completed",
      screenshot: {
        sha256: "b".repeat(64),
        storage_ref: "phone-evidence/dev_pixel/routine.png",
        captured_at: "2026-11-22T21:00:03.000Z",
      },
    });
    assert.equal(reported.ok, true);
    const runRecord = h.phone.getRoutineRun(ownerCtx, claimed.data.action.action_id);
    assert.equal(runRecord.ok, true);
    if (!runRecord.ok) return;
    assert.equal(runRecord.data.run?.status, "completed");

    const forbidden = h.phone.createRoutine(ownerCtx, {
      name: "Bad routine",
      steps: [{ action_type: "read_notification", title: "Read OTP code" }],
    });
    assert.equal(forbidden.ok, false);
    if (forbidden.ok) return;
    assert.ok(forbidden.code.includes("PHONE_OTP_FORBIDDEN"));

    const nested = h.phone.createRoutine(ownerCtx, {
      name: "Nested routine",
      steps: [{ action_type: "run_routine", title: "Run another routine" } as never],
    });
    assert.equal(nested.ok, false);
    if (nested.ok) return;
    assert.equal(nested.code, "PHONE_ROUTINE_NESTED");

    const metadata = h.phone.createRoutine(ownerCtx, {
      name: "Read OTP routine",
      steps: [
        { action_type: "open_app", app_package: "com.example.store", title: "Open the store app" },
      ],
    });
    assert.equal(metadata.ok, false);
    if (metadata.ok) return;
    assert.equal(metadata.code, "PHONE_OTP_FORBIDDEN");
  });

  it("pairs a device with a one-time code without an owner session", () => {
    const h = makeHarness();
    const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pairing = h.devices.createPairingCode(ownerCtx);
    if (!pairing.ok) throw new Error(pairing.error);
    const paired = h.devices.pairDeviceWithCode({
      code: pairing.data.code,
      device_name: "Second Pixel",
      public_key: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    assert.equal(paired.ok, true, paired.ok ? "" : paired.error);
    if (!paired.ok) return;
    assert.equal(paired.data.device.owner_id, OWNER);
    assert.equal(paired.data.device.status, "active");
    assert.equal(h.devices.listDevices(ownerCtx).length, 2);

    const replay = h.devices.pairDeviceWithCode({
      code: pairing.data.code,
      device_name: "Replay Pixel",
      public_key: keys.publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    assert.equal(replay.ok, false);
    if (replay.ok) return;
    assert.equal(replay.code, "PAIRING_CODE_CONSUMED");
  });

  it("reports degraded health honestly and audits it", () => {
    const h = makeHarness();
    const health = h.phone.reportHealth(h.deviceCtx, {
      app_version: "1.0.0",
      android_version: "15",
      accessibility_enabled: false,
      notification_access: true,
      screenshot_capable: true,
      details: { battery_optimization_ignored: true },
    });
    assert.equal(health.ok, true, health.ok ? "" : health.error);
    if (!health.ok) return;
    assert.equal(health.data.health.status, "degraded");
    assert.equal(health.data.agent.accessibility_enabled, false);

    const history = h.phone.listHealth(ownerCtx, h.device.device_id);
    assert.equal(history.ok, true);
    if (!history.ok) return;
    assert.equal(history.data.health.length, 1);
    assert.ok(
      h.auditHarness.storage
        .getEvents()
        .some(
          (event) =>
            event.event_type === "phone.health.reported" && event.resource_type === "phone",
        ),
    );
  });
  it("keeps phone reads and action requests owner-only", () => {
    const h = makeHarness();
    const requested = h.phone.requestAction(agentCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.notes",
      title: "Open notes",
    });
    assert.equal(requested.ok, false);
    if (requested.ok) return;
    assert.equal(requested.code, "PHONE_OWNER_ONLY");

    const preview = h.phone.previewAction(agentCtx, h.device.device_id, {
      action_type: "open_app",
      app_package: "com.example.notes",
      title: "Open notes",
    });
    assert.equal(preview.ok, false);
    if (preview.ok) return;
    assert.equal(preview.code, "PHONE_OWNER_ONLY");

    assert.deepEqual(h.phone.listAgents(agentCtx), []);
    assert.deepEqual(h.phone.listActions(agentCtx), []);
    assert.deepEqual(h.phone.listRoutines(agentCtx), []);
    assert.equal(h.phone.getAgent(agentCtx, h.device.device_id).ok, false);
    assert.equal(h.phone.getAction(agentCtx, "phact_missing").ok, false);
    assert.equal(h.phone.listHealth(agentCtx, h.device.device_id).ok, false);
    assert.equal(h.phone.getRoutineRun(agentCtx, "phact_missing").ok, false);
    assert.equal(
      h.phone.requestRoutineRun(agentCtx, h.device.device_id, "phrou_missing").ok,
      false,
    );
  });

  it("rejects malformed health versions and clamps long routine previews", () => {
    const h = makeHarness();
    const malformed = h.phone.reportHealth(h.deviceCtx, {
      app_version: 123 as unknown as string,
      accessibility_enabled: true,
      notification_access: true,
      screenshot_capable: true,
    });
    assert.equal(malformed.ok, false);
    if (malformed.ok) return;
    assert.equal(malformed.code, "PHONE_HEALTH_INVALID");

    const tooLong = h.phone.reportHealth(h.deviceCtx, {
      app_version: "x".repeat(101),
      accessibility_enabled: true,
      notification_access: true,
      screenshot_capable: true,
    });
    assert.equal(tooLong.ok, false);
    if (tooLong.ok) return;
    assert.equal(tooLong.code, "PHONE_HEALTH_INVALID");

    const steps = Array.from({ length: 20 }, (_, index) => ({
      action_type: "open_app" as const,
      app_package: "com.example.notes",
      title: `Open notes ${index} ${"x".repeat(150)}`,
    }));
    const created = h.phone.createRoutine(ownerCtx, { name: "Long routine", steps });
    assert.equal(created.ok, true, created.ok ? "" : created.error);
    if (!created.ok) return;
    const approved = h.phone.approveRoutine(ownerCtx, created.data.routine.routine_id);
    assert.equal(approved.ok, true);

    const run = h.phone.requestRoutineRun(
      ownerCtx,
      h.device.device_id,
      created.data.routine.routine_id,
    );
    assert.equal(run.ok, true, run.ok ? "" : run.error);
    if (!run.ok) return;
    assert.ok(run.data.action.preview.text.length <= 2_000);
    assert.ok(run.data.action.preview.steps.every((step) => step.length <= 300));
  });
});
