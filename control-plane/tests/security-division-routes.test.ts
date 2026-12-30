import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import express from "express";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  SecurityScopeService,
  SqliteSecurityScopeStore,
  MockSecurityScanner,
} from "../security-testing/index.ts";
import { SqliteWorkforceStore, WorkforceEmployeeService } from "../workforce/index.ts";
import {
  SecurityDivisionService,
  SqliteSecurityDivisionStore,
} from "../security-division/index.ts";
import { registerSecurityDivisionRoutes } from "../server/security-division-routes.ts";

const OWNER = "owner_security_division_routes";
const NOW = new Date("2026-11-22T18:00:00.000Z");
const cleanups: Array<() => void> = [];
let baseUrl = "";

async function call(method: string, url: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-security-division-routes-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "security-division-routes.db");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => NOW,
  });
  const workforceStore = new SqliteWorkforceStore({ dbPath });
  const workforce = new WorkforceEmployeeService({
    store: workforceStore,
    auditLogger,
    clock: () => NOW,
  });
  const scopeStore = new SqliteSecurityScopeStore({ dbPath });
  const securityScope = new SecurityScopeService({
    store: scopeStore,
    scanner: new MockSecurityScanner(),
    auditLogger,
    clock: () => NOW,
  });
  const divisionStore = new SqliteSecurityDivisionStore({ dbPath });
  const securityDivision = new SecurityDivisionService({
    store: divisionStore,
    securityScope,
    workforce,
    auditLogger,
    clock: () => NOW,
  });
  cleanups.push(() => workforceStore.close());
  cleanups.push(() => scopeStore.close());
  cleanups.push(() => divisionStore.close());

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { tejauraSession: unknown }).tejauraSession = {
      session_id: "sess_security_division_routes",
      owner_id: OWNER,
      toPolicyActor: () => ({
        id: OWNER,
        type: "owner",
        trusted_autonomy_level: "L4",
        trusted_authenticated: true,
      }),
    };
    (req as unknown as { tejauraCorrelationId: string }).tejauraCorrelationId =
      "corr_security_division_routes";
    next();
  });
  registerSecurityDivisionRoutes({
    app,
    requireOwnerAuth: () => (_req, _res, next) => next(),
    securityDivision,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port.");
  baseUrl = `http://127.0.0.1:${address.port}`;
  cleanups.push(() => server.close());
});

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 21 security division routes", () => {
  it("runs the owner asset, engagement, red/blue/auditor and emergency-stop flow", async () => {
    const overview = await call("GET", "/api/v1/security/division/overview");
    assert.equal(overview.status, 200);
    const staff = (overview.json.data as Record<string, unknown>).staff as Array<
      Record<string, unknown>
    >;
    assert.equal(staff.length, 5);
    const employeeId = (role: string) =>
      String(
        (staff.find((entry) => entry.role_id === role)!.employee as Record<string, unknown>)
          .employee_id,
      );

    const asset = await call("POST", "/api/v1/security/assets", {
      name: "Owned API",
      kind: "api",
      target: "https://api.example.com",
      environment: "staging",
      ownership_proof: {
        target: "example.com",
        type: "dns_txt",
        value: "tejaura-verify=routes",
        verified: true,
      },
    });
    assert.equal(asset.status, 201);
    const assetId = String(
      (asset.json.data as Record<string, unknown>).asset
        ? ((asset.json.data as Record<string, unknown>).asset as Record<string, unknown>).asset_id
        : "",
    );

    const authorized = await call("POST", `/api/v1/security/assets/${assetId}/authorize`);
    assert.equal(authorized.status, 200);

    const engagement = await call("POST", "/api/v1/security/engagements", {
      asset_ids: [assetId],
      time_window: {
        starts_at: "2026-11-22T17:00:00.000Z",
        ends_at: "2026-11-22T20:00:00.000Z",
      },
      rate_limit: { requests_per_second: 2 },
      excluded_paths: ["/admin"],
    });
    assert.equal(engagement.status, 201);
    const engagementId = String(
      ((engagement.json.data as Record<string, unknown>).engagement as Record<string, unknown>)
        .engagement_id,
    );

    const finding = await call("POST", "/api/v1/security/findings", {
      engagement_id: engagementId,
      asset_id: assetId,
      employee_id: employeeId("ethical_hacker"),
      capability: "dast",
      severity: "high",
      title: "Broken object authorization",
      detail: "A tenant can read another tenant record.",
      path: "/v1/records/2",
      reproduction: ["Authenticate as tenant A", "Request tenant B record"],
      reproduction_evidence: ["HTTP 200 contains tenant B data"],
    });
    assert.equal(finding.status, 201);
    const findingId = String(
      ((finding.json.data as Record<string, unknown>).finding as Record<string, unknown>)
        .finding_id,
    );

    const assigned = await call("POST", `/api/v1/security/findings/${findingId}/assign-fix`, {
      employee_id: employeeId("blue_team_defender"),
    });
    assert.equal(assigned.status, 200);

    const fixed = await call("POST", `/api/v1/security/findings/${findingId}/fix`, {
      employee_id: employeeId("blue_team_defender"),
      evidence: ["Commit abc123 enforces tenant ownership"],
    });
    assert.equal(fixed.status, 200);

    const retested = await call("POST", `/api/v1/security/findings/${findingId}/retest`, {
      employee_id: employeeId("security_auditor"),
      passed: true,
      evidence: ["Replay returns 403"],
    });
    assert.equal(retested.status, 200);

    const closed = await call("POST", `/api/v1/security/findings/${findingId}/close`, {
      employee_id: employeeId("security_auditor"),
    });
    assert.equal(closed.status, 200);
    assert.equal(
      ((closed.json.data as Record<string, unknown>).finding as Record<string, unknown>).status,
      "closed",
    );

    const stopped = await call(
      "POST",
      `/api/v1/security/engagements/${engagementId}/emergency-stop`,
      { reason: "Owner stopped the engagement" },
    );
    assert.equal(stopped.status, 200);

    const refreshed = await call("GET", "/api/v1/security/division/overview");
    assert.equal(refreshed.status, 200);
    const data = refreshed.json.data as Record<string, unknown>;
    assert.equal((data.assets as unknown[]).length, 1);
    assert.equal((data.findings as unknown[]).length, 1);
    assert.equal((data.retests as unknown[]).length, 1);
  });
});
