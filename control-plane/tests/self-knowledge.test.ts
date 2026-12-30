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
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-self-knowledge-"));
  const securityConfig: SecurityConfig = {
    ...(securityConfigDefault as SecurityConfig),
    argon2id: {
      ...(securityConfigDefault as SecurityConfig).argon2id,
      memoryCostKiB: 19456,
      timeCost: 2,
      parallelism: 1,
    },
  };
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: "synthetic-self-knowledge-master-key",
    securityConfig,
    environment: "development",
    clock: () => new Date("2026-12-25T09:00:00.000Z"),
    missionRuntimeIntervalMs: 60_000,
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind test server");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    bundle,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      bundle.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

function headers(cookie?: string, csrf = false): Record<string, string> {
  const value: Record<string, string> = {};
  if (cookie) value.Cookie = cookie;
  if (csrf) {
    value["Content-Type"] = "application/json";
    value["X-TEJAURA-CSRF"] = "1";
  }
  return value;
}

async function login(baseUrl: string): Promise<string> {
  const setup = await fetch(`${baseUrl}/api/auth/setup`, {
    method: "POST",
    headers: headers(undefined, true),
    body: JSON.stringify({
      owner_id: "owner_self",
      username: "owner_self",
      email: "owner_self@example.com",
      password: OWNER_PASS,
    }),
  });
  assert.equal(setup.status, 201);
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: headers(undefined, true),
    body: JSON.stringify({ identifier: "owner_self", password: OWNER_PASS }),
  });
  assert.equal(loginResponse.status, 200);
  return (loginResponse.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
}

describe("TEJAURA self-knowledge and identity control", () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it("serves owner-only identity, honest capability state, immutable verification snapshots and governed amendments", async () => {
    const harness = await startHarness();
    cleanups.push(harness.close);

    const unauth = await fetch(`${harness.baseUrl}/api/v1/self-knowledge/overview`);
    assert.equal(unauth.status, 401);

    const cookie = await login(harness.baseUrl);

    const overviewResponse = await fetch(`${harness.baseUrl}/api/v1/self-knowledge/overview`, {
      headers: headers(cookie),
    });
    assert.equal(overviewResponse.status, 200);
    const overviewBody = (await overviewResponse.json()) as {
      ok: boolean;
      data: {
        overview: {
          overall_status: string;
          identity: { version: number; owner: string };
          constitution: { version: number };
          components: Array<{ component_id: string; status: string }>;
          models: { paid_api_fallback_enabled: boolean; models: Array<{ model_id: string }> };
          file_support: Array<{ family: string; status: string }>;
          capabilities: Array<{ capability_id: string; status: string }>;
          workforce: { roles: number; departments: number };
          security: { owner_initialized: boolean };
          patterns?: unknown;
        };
      };
    };
    assert.equal(overviewBody.ok, true);
    const overview = overviewBody.data.overview;
    assert.equal(overview.identity.owner, "Ritesh Poddar");
    assert.ok(overview.identity.version >= 1);
    assert.ok(overview.constitution.version >= 1);
    assert.equal(overview.models.paid_api_fallback_enabled, false);
    assert.equal(overview.workforce.roles, 61);
    assert.equal(overview.workforce.departments, 9);
    assert.equal(overview.security.owner_initialized, true);
    const componentIds = overview.components.map((component) => component.component_id);
    assert.ok(componentIds.includes("identity_constitution"));
    assert.ok(componentIds.includes("model_routing"));
    assert.ok(componentIds.includes("file_media"));
    assert.equal(
      overview.components.find((component) => component.component_id === "file_media")?.status,
      "PARTIALLY OPERATIONAL",
    );
    assert.equal(
      overview.capabilities.find((capability) => capability.capability_id === "document_ingestion")
        ?.status,
      "VERIFIED OPERATIONAL",
    );
    assert.ok(
      overview.file_support.some(
        (row) => row.family === "PDF and office documents" && row.status === "VERIFIED OPERATIONAL",
      ),
    );
    assert.ok(
      overview.file_support.some(
        (row) => row.family === "Images" && row.status === "PARTIALLY OPERATIONAL",
      ),
    );

    const verifyResponse = await fetch(`${harness.baseUrl}/api/v1/self-knowledge/verify`, {
      method: "POST",
      headers: headers(cookie, true),
      body: JSON.stringify({ trigger: "test_suite" }),
    });
    assert.equal(verifyResponse.status, 201);
    const verifyBody = (await verifyResponse.json()) as {
      ok: boolean;
      data: { snapshot: { snapshot_id: string; snapshot_hash: string } };
    };
    assert.equal(verifyBody.ok, true);
    assert.match(verifyBody.data.snapshot.snapshot_hash, /^[a-f0-9]{64}$/);

    const identityResponse = await fetch(`${harness.baseUrl}/api/v1/self-knowledge/identity`, {
      headers: headers(cookie),
    });
    assert.equal(identityResponse.status, 200);
    const identityBody = (await identityResponse.json()) as {
      ok: boolean;
      data: { active: { version: number; content_hash: string }; documents: unknown[] };
    };
    assert.equal(identityBody.data.active.content_hash.length, 64);

    const tooShort = await fetch(`${harness.baseUrl}/api/v1/self-knowledge/identity/drafts`, {
      method: "POST",
      headers: headers(cookie, true),
      body: JSON.stringify({ content_md: "too short", change_reason: "test" }),
    });
    assert.equal(tooShort.status, 400);

    const draftContent = `# TEJAURA Test Identity\n\n**Creator:** Ritesh Poddar\n**Human Owner:** Ritesh Poddar\n\nOwner-approved test amendment. The owner remains sovereign, agents remain capped at L3, and sensitive actions still require owner approval. This text exists only for the integration test.\n`;
    const draftResponse = await fetch(`${harness.baseUrl}/api/v1/self-knowledge/identity/drafts`, {
      method: "POST",
      headers: headers(cookie, true),
      body: JSON.stringify({
        content_md: draftContent,
        change_reason: "Integration test amendment.",
      }),
    });
    assert.equal(draftResponse.status, 201);
    const draftBody = (await draftResponse.json()) as {
      data: { document: { version: number; content_hash: string } };
    };
    assert.match(draftBody.data.document.content_hash, /^[a-f0-9]{64}$/);

    const activateResponse = await fetch(
      `${harness.baseUrl}/api/v1/self-knowledge/identity/${draftBody.data.document.version}/activate`,
      { method: "POST", headers: headers(cookie, true) },
    );
    assert.equal(activateResponse.status, 200);
    const activateBody = (await activateResponse.json()) as {
      data: { document: { status: string; version: number } };
    };
    assert.equal(activateBody.data.document.status, "active");
    assert.equal(activateBody.data.document.version, identityBody.data.active.version + 1);

    const context = harness.bundle.selfKnowledge.controlContext();
    assert.match(context, /OWNER-CONTROLLED SYSTEM IDENTITY/);
    assert.match(context, /Owner-approved test amendment/);

    const compiled = await fetch(`${harness.baseUrl}/api/missions/compile`, {
      method: "POST",
      headers: headers(cookie, true),
      body: JSON.stringify({
        instruction:
          "Research the local AI engineering tool market and prepare a short evidence-based brief.",
        idempotency_key: "self-knowledge-context-test",
        require_plan_approval: true,
        use_local_model: false,
      }),
    });
    assert.equal(compiled.status, 201);
    const missionBody = (await compiled.json()) as {
      mission: {
        plan: {
          context_snapshot: { entries: Array<{ entry_id: string; content: string }> };
          delegation_requests: Array<{
            input: { context_entries?: Array<{ entry_id: string; content: string }> };
          }>;
        };
        context_snapshot: { entries: Array<{ entry_id: string }> };
      };
    };
    const identityEntry = missionBody.mission.plan.context_snapshot.entries.find(
      (entry) => entry.entry_id === "self_context_owner_identity",
    );
    assert.ok(identityEntry);
    assert.match(identityEntry.content, /OWNER-CONTROLLED SYSTEM IDENTITY/);
    assert.ok(missionBody.mission.plan.delegation_requests.length > 0);
    assert.ok(
      missionBody.mission.plan.delegation_requests.every((request) =>
        request.input.context_entries?.some(
          (entry) =>
            entry.entry_id === "self_context_owner_identity" &&
            entry.content.includes("OWNER-CONTROLLED SYSTEM IDENTITY"),
        ),
      ),
    );

    const evidenceHash = await fetch(`${harness.baseUrl}/api/v1/self-knowledge/overview`, {
      headers: headers(cookie),
    });
    assert.equal(evidenceHash.status, 200);
    const refreshed = (await evidenceHash.json()) as {
      data: {
        overview: {
          recent_verifications: Array<{ snapshot_id: string }>;
          identity: { version: number };
        };
      };
    };
    assert.equal(refreshed.data.overview.identity.version, activateBody.data.document.version);
    assert.ok(refreshed.data.overview.recent_verifications.length >= 1);
  });
});
