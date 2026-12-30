import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import securityConfigDefault from "../../core/security/security-config.example.json" with { type: "json" };
import type { SecurityConfig } from "../../core/security/index.ts";
import { createControlPlaneApp } from "../server/create-control-plane-app.ts";

const OWNER_PASS = "TejauraOwnerPass!987654";

async function startHarness() {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-instinct-"));
  const securityConfig: SecurityConfig = {
    ...(securityConfigDefault as SecurityConfig),
    argon2id: {
      ...(securityConfigDefault as SecurityConfig).argon2id,
      memoryCostKiB: 19456,
      timeCost: 2,
      parallelism: 1,
    },
  };
  let now = new Date("2026-12-24T08:00:00.000Z");
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: "synthetic-instinct-master-key-32",
    securityConfig,
    environment: "development",
    clock: () => now,
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind test server");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    bundle,
    setNow: (nextIso: string) => {
      now = new Date(nextIso);
    },
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      bundle.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

describe("ECC Learned Instinct Engine", () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it("records, reinforces, rejects secrets/missing-evidence, decays, and supports owner review via HTTP API", async () => {
    const h = await startHarness();
    cleanups.push(h.close);

    // Unauthenticated request fails closed
    const unauth = await fetch(`${h.baseUrl}/api/v1/instincts`);
    assert.equal(unauth.status, 401);

    // Setup and sign in owner
    const setupRes = await fetch(`${h.baseUrl}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1" },
      body: JSON.stringify({
        owner_id: "owner_instinct",
        username: "owner_instinct",
        email: "owner_instinct@example.com",
        password: OWNER_PASS,
      }),
    });
    assert.equal(setupRes.status, 201);

    const loginRes = await fetch(`${h.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1" },
      body: JSON.stringify({ identifier: "owner_instinct", password: OWNER_PASS }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";

    // Rejects missing evidence
    const noEvidence = await fetch(`${h.baseUrl}/api/v1/instincts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
      body: JSON.stringify({
        scope: "domain",
        domain: "testing",
        pattern: "Always run typecheck before build",
        action: "Run tsc --noEmit first",
        evidence_refs: [],
      }),
    });
    assert.equal(noEvidence.status, 400);

    // Rejects secret-like patterns
    const secretAttempt = await fetch(`${h.baseUrl}/api/v1/instincts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
      body: JSON.stringify({
        scope: "global",
        domain: "security",
        pattern: "Use token ghp_1234567890abcdefghijklmnop",
        action: "Never store tokens",
        evidence_refs: ["run_1"],
      }),
    });
    assert.equal(secretAttempt.status, 400);

    // Record instinct
    const createRes = await fetch(`${h.baseUrl}/api/v1/instincts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
      body: JSON.stringify({
        scope: "domain",
        domain: "testing",
        pattern: "Run tsc --noEmit before vite build",
        action: "Execute typecheck before production build",
        evidence_refs: ["msn_1"],
        initial_confidence: 0.5,
        decay_rate: 0.05,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      ok: boolean;
      reinforced: boolean;
      instinct: { instinct_id: string; confidence: number; reinforcement_count: number };
    };
    assert.equal(created.reinforced, false);
    assert.equal(created.instinct.confidence, 0.5);

    // Reinforce instinct
    const reinforceRes = await fetch(`${h.baseUrl}/api/v1/instincts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
      body: JSON.stringify({
        scope: "domain",
        domain: "testing",
        pattern: "Run tsc --noEmit before vite build",
        action: "Execute typecheck before production build",
        evidence_refs: ["msn_2"],
      }),
    });
    assert.equal(reinforceRes.status, 200);
    const reinforced = (await reinforceRes.json()) as {
      reinforced: boolean;
      instinct: { confidence: number; reinforcement_count: number; evidence_refs: string[] };
    };
    assert.equal(reinforced.reinforced, true);
    assert.equal(reinforced.instinct.reinforcement_count, 2);
    assert.equal(reinforced.instinct.confidence, 0.6);
    assert.deepEqual(reinforced.instinct.evidence_refs, ["msn_1", "msn_2"]);

    // Owner approves instinct
    const reviewRes = await fetch(
      `${h.baseUrl}/api/v1/instincts/${created.instinct.instinct_id}/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
        body: JSON.stringify({
          decision: "approved",
          reason: "Verified across two missions.",
        }),
      },
    );
    assert.equal(reviewRes.status, 200);
    const reviewed = (await reviewRes.json()) as {
      instinct: { review_status: string; confidence: number };
    };
    assert.equal(reviewed.instinct.review_status, "approved");
    assert.ok(reviewed.instinct.confidence >= 0.8);

    // Advance time 20 days and apply decay (0.8 - 20 * 0.05 = -0.2 -> clamped 0.1 -> decayed)
    const decayRes = await fetch(`${h.baseUrl}/api/v1/instincts/decay`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1", Cookie: cookie },
      body: JSON.stringify({ now_iso: "2027-01-13T08:00:00.000Z" }),
    });
    assert.equal(decayRes.status, 200);
    const decayBody = (await decayRes.json()) as {
      report: { decayed: number; marked_decayed: number };
    };
    assert.equal(decayBody.report.decayed, 1);
    assert.equal(decayBody.report.marked_decayed, 1);
  });
});
