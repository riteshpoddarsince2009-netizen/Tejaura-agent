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
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-personalization-api-"));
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
    masterKeyMaterial: "synthetic-personalization-master-key-32",
    securityConfig,
    environment: "development",
    clock: () => new Date("2026-11-22T12:00:00.000Z"),
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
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

describe("Personalisation HTTP contract", () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it("keeps profile and rules empty, persists choices, and requires owner confirmation", async () => {
    const harness = await startHarness();
    cleanups.push(harness.close);

    const setup = await fetch(`${harness.baseUrl}/api/auth/setup`, {
      method: "POST",
      headers: headers(undefined, true),
      body: JSON.stringify({
        owner_id: "owner_personalization_api",
        username: "owner_personalization_api",
        email: "owner_personalization_api@example.com",
        password: OWNER_PASS,
      }),
    });
    assert.equal(setup.status, 201);
    const login = await fetch(`${harness.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: headers(undefined, true),
      body: JSON.stringify({ identifier: "owner_personalization_api", password: OWNER_PASS }),
    });
    assert.equal(login.status, 200);
    const cookie = (login.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
    assert.ok(cookie.length > 0);

    const overview = await fetch(`${harness.baseUrl}/api/v1/personalization/overview`, {
      headers: headers(cookie),
    });
    assert.equal(overview.status, 200);
    const overviewJson = (await overview.json()) as {
      data: {
        profile: { configured: boolean; version: number; preferred_name: string | null };
        suggestions: unknown[];
        rules: { content: string; version: number; is_empty: boolean };
        memory_counts: Record<string, number>;
      };
    };
    assert.equal(overviewJson.data.profile.configured, false);
    assert.equal(overviewJson.data.profile.version, 0);
    assert.equal(overviewJson.data.profile.preferred_name, null);
    assert.deepEqual(overviewJson.data.suggestions, []);
    assert.equal(overviewJson.data.rules.content, "");
    assert.equal(overviewJson.data.rules.version, 0);
    assert.equal(overviewJson.data.rules.is_empty, true);

    const profile = await fetch(`${harness.baseUrl}/api/v1/personalization/profile`, {
      method: "PUT",
      headers: headers(cookie, true),
      body: JSON.stringify({
        preferred_name: "Aarav",
        language: "en",
        timezone: "Asia/Kolkata",
        communication_style: "concise",
        response_length: "brief",
        explanation_level: "minimal",
        goals: ["Build a durable studio"],
        ui_preferences: { density: "compact" },
        expected_version: 0,
      }),
    });
    assert.equal(profile.status, 200);
    const profileJson = (await profile.json()) as {
      data: { version: number; preferred_name: string; ui_preferences: { density: string } };
    };
    assert.equal(profileJson.data.version, 1);
    assert.equal(profileJson.data.preferred_name, "Aarav");
    assert.equal(profileJson.data.ui_preferences.density, "compact");

    const rules = await fetch(`${harness.baseUrl}/api/v1/personalization/rules`, {
      method: "PUT",
      headers: headers(cookie, true),
      body: JSON.stringify({ content: "Keep responses direct.", expected_version: 0 }),
    });
    assert.equal(rules.status, 200);
    const rulesJson = (await rules.json()) as {
      data: { rules: { content: string; version: number }; conflicts: unknown[] };
    };
    assert.equal(rulesJson.data.rules.version, 1);
    assert.equal(rulesJson.data.rules.content, "Keep responses direct.");
    assert.equal(rulesJson.data.conflicts.length, 0);

    const repeated = [];
    for (let index = 0; index < 3; index += 1) {
      const response = await fetch(`${harness.baseUrl}/api/v1/personalization/observations`, {
        method: "POST",
        headers: headers(cookie, true),
        body: JSON.stringify({
          category: "ui",
          key: "ui.density.compact",
          value: "selected",
        }),
      });
      assert.equal(response.status, 201);
      repeated.push(
        (await response.json()) as { data: { status: string; observation_id: string } },
      );
    }
    assert.equal(repeated[1].data.status, "observed");
    assert.equal(repeated[2].data.status, "suggested");

    const suggestions = await fetch(`${harness.baseUrl}/api/v1/personalization/suggestions`, {
      headers: headers(cookie),
    });
    const suggestionsJson = (await suggestions.json()) as {
      data: { suggestions: Array<{ observation_id: string }> };
    };
    assert.equal(suggestionsJson.data.suggestions.length, 1);
    const confirmed = await fetch(
      `${harness.baseUrl}/api/v1/personalization/suggestions/${suggestionsJson.data.suggestions[0].observation_id}/confirm`,
      { method: "POST", headers: headers(cookie, true), body: "{}" },
    );
    assert.equal(confirmed.status, 200);
    const confirmedJson = (await confirmed.json()) as {
      data: { profile: { ui_preferences: { density: string } } };
    };
    assert.equal(confirmedJson.data.profile.ui_preferences.density, "compact");

    const memory = await fetch(`${harness.baseUrl}/api/v1/personalization/memory?category=owner`, {
      headers: headers(cookie),
    });
    assert.equal(memory.status, 200);
    const memoryJson = (await memory.json()) as {
      data: {
        entries: Array<{ title: string; verification_status: string }>;
        counts: Record<string, number>;
      };
    };
    assert.equal(memoryJson.data.entries.length, 1);
    assert.equal(memoryJson.data.entries[0].verification_status, "confirmed");
    assert.equal(memoryJson.data.counts.owner, 1);

    const conversation = await fetch(`${harness.baseUrl}/api/v1/conversations`, {
      method: "POST",
      headers: { ...headers(cookie, true), "Idempotency-Key": "personalization-conv-0001" },
      body: JSON.stringify({ title: "Continuity check" }),
    });
    assert.equal(conversation.status, 201);
    const conversationJson = (await conversation.json()) as {
      conversation: { conversation_id: string };
    };
    const summary = await fetch(
      `${harness.baseUrl}/api/v1/conversations/${conversationJson.conversation.conversation_id}/summary`,
      { headers: headers(cookie) },
    );
    assert.equal(summary.status, 200);
    const summaryJson = (await summary.json()) as {
      data: { summary: { title: string; message_count: number; has_unresolved_turn: boolean } };
    };
    assert.equal(summaryJson.data.summary.title, "Continuity check");
    assert.equal(summaryJson.data.summary.message_count, 0);
    assert.equal(summaryJson.data.summary.has_unresolved_turn, false);
  });
});

describe("Context retrieval HTTP contract", () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    while (cleanups.length > 0) await cleanups.pop()!();
  });

  it("retrieves project memory without a project filter and honours authority filters", async () => {
    const harness = await startHarness();
    cleanups.push(harness.close);

    const setup = await fetch(`${harness.baseUrl}/api/auth/setup`, {
      method: "POST",
      headers: headers(undefined, true),
      body: JSON.stringify({
        owner_id: "owner_context_api",
        username: "owner_context_api",
        email: "owner_context_api@example.com",
        password: OWNER_PASS,
      }),
    });
    assert.equal(setup.status, 201);
    const login = await fetch(`${harness.baseUrl}/api/auth/login`, {
      method: "POST",
      headers: headers(undefined, true),
      body: JSON.stringify({ identifier: "owner_context_api", password: OWNER_PASS }),
    });
    assert.equal(login.status, 200);
    const cookie = (login.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
    assert.ok(cookie.length > 0);

    const write = await fetch(`${harness.baseUrl}/api/context`, {
      method: "POST",
      headers: headers(cookie, true),
      body: JSON.stringify({
        scope: "project",
        project_id: "proj_retrieve",
        title: "Launch readiness",
        content: "The launch checklist is ready for owner review.",
        source: "experiment:bench-1",
        authority: "experimentally_verified",
        source_reference: "experiment://bench-1",
      }),
    });
    assert.equal(write.status, 201);
    const writeJson = (await write.json()) as { entry: { entry_id: string } };
    const entryId = writeJson.entry.entry_id;

    const allProjects = await fetch(
      `${harness.baseUrl}/api/context/retrieve?q=launch&strategy=keyword`,
      { headers: headers(cookie) },
    );
    assert.equal(allProjects.status, 200);
    const allJson = (await allProjects.json()) as {
      selection: { entries: Array<{ entry_id: string }> };
    };
    assert.ok(allJson.selection.entries.some((entry) => entry.entry_id === entryId));

    const ownerConfirmedOnly = await fetch(
      `${harness.baseUrl}/api/context/retrieve?q=launch&authority=owner_confirmed`,
      { headers: headers(cookie) },
    );
    assert.equal(ownerConfirmedOnly.status, 200);
    const filtered = (await ownerConfirmedOnly.json()) as {
      selection: { entries: Array<{ entry_id: string }> };
    };
    assert.equal(
      filtered.selection.entries.some((entry) => entry.entry_id === entryId),
      false,
    );

    const history = await fetch(`${harness.baseUrl}/api/context/${entryId}/history`, {
      headers: headers(cookie),
    });
    assert.equal(history.status, 200);
    const historyJson = (await history.json()) as {
      versions: Array<{ change_type: string; authority: string }>;
    };
    assert.ok(historyJson.versions.some((version) => version.change_type === "created"));
    assert.equal(historyJson.versions[0]?.authority, "experimentally_verified");
  });
});
