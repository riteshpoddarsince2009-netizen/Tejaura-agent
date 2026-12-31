import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { createControlPlaneApp } from "../server/create-control-plane-app.ts";

const cleanups: Array<() => void> = [];
after(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

async function startApp(): Promise<string> {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-route-auth-"));
  const bundle = createControlPlaneApp({
    stateDir,
    dbPath: path.join(stateDir, "route-auth.sqlite"),
    environment: "development",
  });
  const server = bundle.app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  cleanups.push(() => {
    server.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

describe("owner route authentication probe", () => {
  it("keeps every sensitive surface closed without an owner session", async () => {
    const base = await startApp();
    const ownerGets = [
      "/api/v1/workbench/sessions",
      "/api/v1/ecc/status",
      "/api/v1/assurance/releases",
      "/api/v1/decisions",
      "/api/v1/security/division/overview",
      "/api/v1/desktop/actions",
      "/api/v1/phone/actions",
      "/api/v1/organisation/org",
      "/api/v1/organisation/workforce",
      "/api/v1/workforce/org",
      "/api/v1/intelligence-department/overview",
      "/api/v1/intelligence-department/identity",
      "/api/v1/intelligence-department/agents/INT-001",
      "/api/v1/intelligence-department/knowledge",
      "/api/evolution/overview",
      "/api/skills",
      "/api/triggers",
      "/api/improvements",
      "/api/mcp/servers",
      "/api/billing/intents",
      "/api/v1/workbench/sessions/wbs_missing/preview/index.html",
      "/api/studio/threads",
      "/api/studio/threads/thr_missing",
      "/api/studio/memories",
      "/api/studio/notes",
      "/api/studio/skills",
      "/api/studio/traces",
    ];
    for (const route of ownerGets) {
      const response = await fetch(`${base}${route}`);
      assert.equal(response.status, 401, `${route} must require an owner session`);
    }

    const ownerPosts = [
      "/api/v1/workbench/projects",
      "/api/billing/intents",
      "/api/improvements/detect",
      "/api/triggers/tick",
      "/api/v1/decisions",
      "/api/v1/phone/actions/preview",
      "/api/v1/desktop/pairing-code",
      "/api/v1/organisation/route",
      "/api/v1/organisation/analyze",
      "/api/v1/organisation/plans/plan_missing/clarifications",
      "/api/v1/organisation/plans/plan_missing/approve",
      "/api/v1/organisation/dispatches/dispatch_missing/cancel",
      "/api/v1/organisation/dispatches/dispatch_missing/recovery-actions",
      "/api/v1/intelligence-department/missions",
      "/api/v1/intelligence-department/weights",
      "/api/v1/intelligence-department/agents/strategic_planning/disabled",
      "/api/studio/threads",
      "/api/studio/memories",
      "/api/studio/notes",
      "/api/studio/skills",
      "/api/studio/traces/tr_missing/feedback",
      "/api/studio/briefing",
      "/api/studio/transcribe",
      "/api/studio/tts",
      "/api/studio/chat",
    ];
    for (const route of ownerPosts) {
      const response = await fetch(`${base}${route}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-TEJAURA-CSRF": "1",
        },
        body: JSON.stringify({}),
      });
      assert.equal(response.status, 401, `${route} must require an owner session`);
    }

    const studioNoCsrf = await fetch(`${base}/api/studio/memories`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "unauthorized" }),
    });
    assert.equal(studioNoCsrf.status, 403, "/api/studio/memories POST must enforce CSRF header");

    const studioStatus = await fetch(`${base}/api/studio/status`);
    assert.equal(studioStatus.status, 200);
    const studioStatusJson = (await studioStatus.json()) as {
      ok: boolean;
      auth_required?: boolean;
      identity?: { product_name: string; creator: string };
    };
    assert.equal(studioStatusJson.ok, true);
    assert.equal(studioStatusJson.auth_required, true);
    assert.equal(studioStatusJson.identity?.product_name, "TEJAURA");
    assert.equal(studioStatusJson.identity?.creator, "Ritesh Poddar");

    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    const status = await fetch(`${base}/api/auth/status`);
    assert.equal(status.status, 200);
    const telegram = await fetch(`${base}/api/webhooks/telegram`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.ok(
      telegram.status >= 400,
      `telegram webhook must fail closed without its secret, got ${telegram.status}`,
    );
  });
});
