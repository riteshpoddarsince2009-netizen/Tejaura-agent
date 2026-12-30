import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  LifecycleHookRegistry,
  createDefaultLifecycleHookRegistry,
  detectSecretPatterns,
} from "../hooks/index.ts";

describe("Deterministic Lifecycle Hooks", () => {
  it("blocks tool arguments containing secret patterns in pre_tool_use", () => {
    const registry = createDefaultLifecycleHookRegistry();
    const evalResult = registry.evaluate({
      point: "pre_tool_use",
      toolId: "repo_inspector",
      payload: { token: "ghp_1234567890abcdefghijklmnop" },
    });

    assert.equal(evalResult.allow, false);
    assert.equal(evalResult.blocked_by, "secret_leak_guard_pre_tool");
    assert.match(evalResult.reason ?? "", /SECRET_PATTERN_DETECTED/);
  });

  it("allows clean tool payloads and blocks unverified mission verification", () => {
    const registry = createDefaultLifecycleHookRegistry();
    const clean = registry.evaluate({
      point: "pre_tool_use",
      toolId: "repo_inspector",
      payload: { path: "src/App.tsx" },
    });
    assert.equal(clean.allow, true);

    const blockedVerify = registry.evaluate({
      point: "post_mission_verify",
      missionId: "msn_1",
      payload: { ready_for_release: false, overall_status: "blocked" },
    });
    assert.equal(blockedVerify.allow, false);
    assert.equal(blockedVerify.blocked_by, "mission_verification_guard");
  });

  it("fails closed when a registered hook throws an exception", () => {
    const registry = new LifecycleHookRegistry();
    registry.register({
      id: "throwing_hook",
      point: "session_start",
      description: "Throws",
      critical: true,
      run: () => {
        throw new Error("boom");
      },
    });
    const res = registry.evaluate({ point: "session_start" });
    assert.equal(res.allow, false);
    assert.equal(res.blocked_by, "throwing_hook");
    assert.deepEqual(detectSecretPatterns("clean string"), []);
  });
});
