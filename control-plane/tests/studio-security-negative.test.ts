import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { createControlPlaneApp } from "../server/create-control-plane-app.ts";

const OWNER_PASS = "TejauraSec!90210";

const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function startApp(): Promise<{ baseUrl: string; bundle: ReturnType<typeof createControlPlaneApp> }> {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-studio-sec-"));
  const bundle = createControlPlaneApp({
    stateDir,
    dbPath: path.join(stateDir, "studio-sec.sqlite"),
    environment: "development",
  });
  const server = bundle.app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  cleanups.push(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { baseUrl: `http://127.0.0.1:${address.port}`, bundle };
}

async function setupAndLogin(baseUrl: string): Promise<{ cookie: string; ownerId: string }> {
  const ownerId = "owner_studio_sec";
  const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-TEJAURA-CSRF": "1" },
    body: JSON.stringify({
      owner_id: ownerId,
      username: ownerId,
      email: "owner_studio_sec@example.com",
      password: OWNER_PASS,
    }),
  });
  assert.equal(setupRes.status, 201);
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-TEJAURA-CSRF": "1" },
    body: JSON.stringify({ identifier: ownerId, password: OWNER_PASS }),
  });
  assert.equal(loginRes.status, 200);
  const cookie = (loginRes.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
  assert.ok(cookie.length > 0, "expected session cookie");
  return { cookie, ownerId };
}

describe("Studio API negative & positive security matrix", () => {
  it("enforces session, cookie validity, revocation, CSRF, Origin, ID, payload, owner access, and rate limiting", async () => {
    const { baseUrl, bundle } = await startApp();
    const { cookie, ownerId } = await setupAndLogin(baseUrl);

    // 1. No session -> 401
    const noSession = await fetch(`${baseUrl}/api/studio/memories`);
    assert.equal(noSession.status, 401);

    // 2. Invalid cookie -> 401
    const badCookie = await fetch(`${baseUrl}/api/studio/memories`, {
      headers: { Cookie: "tejaura_session=invalid_forged_cookie_value" },
    });
    assert.equal(badCookie.status, 401);

    // 4. Missing CSRF header on mutation -> 403
    const noCsrf = await fetch(`${baseUrl}/api/studio/memories`, {
      method: "POST",
      headers: { "content-type": "application/json", Cookie: cookie },
      body: JSON.stringify({ content: "should fail without CSRF", category: "fact" }),
    });
    assert.equal(noCsrf.status, 403);

    // 5. Invalid Origin header on mutation -> 403
    const badOrigin = await fetch(`${baseUrl}/api/studio/memories`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-TEJAURA-CSRF": "1",
        Origin: "https://evil.example.org",
        Cookie: cookie,
      },
      body: JSON.stringify({ content: "should fail on bad origin", category: "fact" }),
    });
    assert.equal(badOrigin.status, 403);

    // 6. Malformed resource ID -> 400
    const badId = await fetch(`${baseUrl}/api/studio/threads/bad!id%24with%20spaces`, {
      headers: { Cookie: cookie },
    });
    assert.equal(badId.status, 400);

    // 7. Malformed request payload -> 400
    const badPayload = await fetch(`${baseUrl}/api/studio/memories`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
      body: JSON.stringify({ content: "", category: "not_a_real_category" }),
    });
    assert.equal(badPayload.status, 400);

    // 8. Valid authenticated owner session -> 201 create, 200 list, 200 delete
    const created = await fetch(`${baseUrl}/api/studio/memories`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
      body: JSON.stringify({ content: "TEJAURA belongs to Ritesh Poddar.", category: "fact" }),
    });
    assert.ok(created.status === 200 || created.status === 201, `expected 200/201, got ${created.status}`);
    const createdJson = (await created.json()) as { ok: boolean; memory?: { id: string } };
    assert.equal(createdJson.ok, true);
    assert.ok(createdJson.memory?.id);

    const listed = await fetch(`${baseUrl}/api/studio/memories`, {
      headers: { Cookie: cookie },
    });
    assert.equal(listed.status, 200);
    const listedJson = (await listed.json()) as { ok: boolean; memories: Array<{ id: string }> };
    assert.ok(listedJson.memories.some((m) => m.id === createdJson.memory!.id));

    const deleted = await fetch(`${baseUrl}/api/studio/memories/${createdJson.memory!.id}`, {
      method: "DELETE",
      headers: { "X-TEJAURA-CSRF": "1", Cookie: cookie },
    });
    assert.equal(deleted.status, 200);

    // 3. Revoked session after logout -> 401
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { "X-TEJAURA-CSRF": "1", Cookie: cookie },
    });
    assert.equal(logoutRes.status, 200);
    const afterRevoke = await fetch(`${baseUrl}/api/studio/memories`, {
      headers: { Cookie: cookie },
    });
    assert.equal(afterRevoke.status, 401);

    // Direct internal deployProject() must also enforce the production assurance gate
    const projectSave = bundle.management.createOrUpdateProject(
      {
        name: "Assurance Gate Direct Test",
        slug: "assurance-direct-test",
        project_type: "website",
        environment: "staging",
        workspace_path: "sandbox",
      },
      {
        actor: {
          id: ownerId,
          type: "owner",
          trusted_autonomy_level: "L4",
          trusted_authenticated: true,
        },
        correlation_id: "corr_direct_gate_test",
      },
    );
    assert.equal(projectSave.ok, true);
    const directDeploy = bundle.management.deployProject(
      projectSave.data.project_id,
      { target_environment: "production" },
      {
        actor: {
          id: ownerId,
          type: "owner",
          trusted_autonomy_level: "L4",
          trusted_authenticated: true,
        },
        correlation_id: "corr_direct_gate_deploy",
      },
    );
    assert.equal(directDeploy.ok, false);
    assert.equal(directDeploy.code, "ASSURANCE_GATE_REQUIRED");
    assert.equal(directDeploy.http_status, 403);

    // 9. Rate limiter -> 429 with Retry-After after 120 requests in window
    let saw429 = false;
    let retryAfter = "";
    for (let i = 0; i < 130; i += 1) {
      const res = await fetch(`${baseUrl}/api/studio/status`);
      if (res.status === 429) {
        saw429 = true;
        retryAfter = res.headers.get("retry-after") ?? "";
        break;
      }
    }
    assert.equal(saw429, true, "expected Studio API rate limiter to return 429");
    assert.ok(Number(retryAfter) >= 1, `expected numeric Retry-After header, got "${retryAfter}"`);
  });
});
