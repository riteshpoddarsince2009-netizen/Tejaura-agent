import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  MockSecurityScanner,
  SecurityScopeService,
  SqliteSecurityScopeStore,
} from "../security-testing/index.ts";
import { SqliteWorkforceStore, WorkforceEmployeeService } from "../workforce/index.ts";
import {
  SecurityDivisionService,
  SqliteSecurityDivisionStore,
  type SecurityDivisionContext,
} from "../security-division/index.ts";

const OWNER = "owner_security_division";
const NOW = new Date("2026-11-22T18:00:00.000Z");
const cleanups: Array<() => void> = [];

const ownerCtx: SecurityDivisionContext = {
  actor: {
    id: OWNER,
    type: "owner",
    trusted_autonomy_level: "L4",
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_security_division",
};

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-security-division-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "security-division.db");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => NOW,
  });
  const workforceStore = new SqliteWorkforceStore({ dbPath });
  cleanups.push(() => workforceStore.close());
  const workforce = new WorkforceEmployeeService({
    store: workforceStore,
    auditLogger,
    clock: () => NOW,
  });
  const scopeStore = new SqliteSecurityScopeStore({ dbPath });
  cleanups.push(() => scopeStore.close());
  const securityScope = new SecurityScopeService({
    store: scopeStore,
    scanner: new MockSecurityScanner(),
    auditLogger,
    clock: () => NOW,
  });
  const divisionStore = new SqliteSecurityDivisionStore({ dbPath });
  cleanups.push(() => divisionStore.close());
  const division = new SecurityDivisionService({
    store: divisionStore,
    securityScope,
    workforce,
    auditLogger,
    clock: () => NOW,
  });
  return { division, workforce };
}

function assetInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Owned web application",
    kind: "web_app" as const,
    target: "https://example.com",
    environment: "staging" as const,
    ownership_proof: {
      target: "example.com",
      type: "dns_txt" as const,
      value: "tejaura-verify=security-division",
      verified: true,
    },
    excluded_paths: ["/admin"],
    ...overrides,
  };
}

function engagementInput(assetId: string, overrides: Record<string, unknown> = {}) {
  return {
    asset_ids: [assetId],
    time_window: {
      starts_at: "2026-11-22T17:00:00.000Z",
      ends_at: "2026-11-22T20:00:00.000Z",
    },
    rate_limit: { requests_per_second: 2 },
    excluded_paths: ["/admin"],
    ...overrides,
  };
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 21 security division", () => {
  it("creates five distinct security employees from the catalogue", () => {
    const { division } = harness();
    const staff = division.ensureDivisionStaff(ownerCtx);
    assert.equal(staff.ok, true);
    if (!staff.ok) return;
    assert.deepEqual(
      staff.data.staff.map((entry) => entry.role_id),
      [
        "ethical_hacker",
        "vulnerability_researcher",
        "exploit_validation_specialist",
        "blue_team_defender",
        "security_auditor",
      ],
    );
    assert.equal(new Set(staff.data.staff.map((entry) => entry.employee.employee_id)).size, 5);
    assert.equal(
      staff.data.staff.every((entry) => entry.employee.status === "active"),
      true,
    );
    assert.equal(
      staff.data.staff.every((entry) => entry.employee.tool_allowlist.length > 0),
      true,
    );
    assert.equal(
      staff.data.staff.every((entry) => entry.employee.permission_scopes.length > 0),
      true,
    );
  });

  it("requires verified ownership before an asset is authorized", async () => {
    const { division } = harness();
    const unverified = division.registerAsset(
      ownerCtx,
      assetInput({
        ownership_proof: {
          target: "example.com",
          type: "dns_txt",
          value: "tejaura-verify=unverified",
        },
      }) as never,
    );
    assert.equal(unverified.ok, true);
    if (!unverified.ok) return;
    const denied = await division.authorizeAsset(ownerCtx, unverified.data.asset.asset_id);
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "ASSET_OWNERSHIP_PROOF_INVALID");
  });

  it("requires explicit production approval per engagement and blocks unauthorized assets", async () => {
    const { division } = harness();
    const registered = division.registerAsset(
      ownerCtx,
      assetInput({ environment: "production" }) as never,
    );
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    const authorized = await division.authorizeAsset(ownerCtx, registered.data.asset.asset_id);
    assert.equal(authorized.ok, true);
    if (!authorized.ok) return;

    const denied = await division.createEngagement(
      ownerCtx,
      engagementInput(authorized.data.asset.asset_id) as never,
    );
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "PRODUCTION_APPROVAL_REQUIRED");

    const created = await division.createEngagement(
      ownerCtx,
      engagementInput(authorized.data.asset.asset_id, { production_approved: true }) as never,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.data.engagement.production_approved, true);

    const stopped = division.emergencyStop(
      ownerCtx,
      created.data.engagement.engagement_id,
      "Owner stop",
    );
    assert.equal(stopped.ok, true);
    if (!stopped.ok) return;
    assert.equal(stopped.data.engagement.status, "revoked");
    assert.equal(stopped.data.engagement.emergency_stop_reason, "Owner stop");
  });

  it("rejects a finding without reproduction evidence and completes red, blue, auditor workflow", async () => {
    const { division } = harness();
    const staff = division.ensureDivisionStaff(ownerCtx);
    assert.equal(staff.ok, true);
    if (!staff.ok) return;
    const red = staff.data.staff.find((entry) => entry.role_id === "ethical_hacker")!.employee;
    const blue = staff.data.staff.find((entry) => entry.role_id === "blue_team_defender")!.employee;
    const auditor = staff.data.staff.find(
      (entry) => entry.role_id === "security_auditor",
    )!.employee;

    const registered = division.registerAsset(ownerCtx, assetInput() as never);
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    const authorized = await division.authorizeAsset(ownerCtx, registered.data.asset.asset_id);
    assert.equal(authorized.ok, true);
    if (!authorized.ok) return;
    const created = await division.createEngagement(
      ownerCtx,
      engagementInput(authorized.data.asset.asset_id) as never,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const baseFinding = {
      engagement_id: created.data.engagement.engagement_id,
      asset_id: authorized.data.asset.asset_id,
      employee_id: red.employee_id,
      capability: "dast" as const,
      severity: "high" as const,
      title: "Authorization bypass",
      detail: "An authenticated user can read another tenant record.",
      path: "/api/records/2",
      reproduction: ["Sign in as tenant A", "Request tenant B record"],
      reproduction_evidence: ["HTTP 200 with tenant B record"],
    };
    const rejected = division.recordFinding(ownerCtx, {
      ...baseFinding,
      reproduction_evidence: [],
    });
    assert.equal(rejected.ok, false);
    if (rejected.ok) return;
    assert.equal(rejected.code, "FINDING_REPRODUCTION_REQUIRED");

    const finding = division.recordFinding(ownerCtx, baseFinding);
    assert.equal(finding.ok, true);
    if (!finding.ok) return;
    const findingId = finding.data.finding.finding_id;
    assert.equal(finding.data.finding.status, "validated");

    const wrongBlue = division.assignFix(ownerCtx, findingId, red.employee_id);
    assert.equal(wrongBlue.ok, false);
    if (wrongBlue.ok) return;
    assert.equal(wrongBlue.code, "BLUE_TEAM_ROLE_REQUIRED");

    const assigned = division.assignFix(ownerCtx, findingId, blue.employee_id);
    assert.equal(assigned.ok, true);
    if (!assigned.ok) return;
    assert.equal(assigned.data.finding.status, "fix_in_progress");

    const noFixEvidence = division.markFixed(ownerCtx, findingId, {
      employee_id: blue.employee_id,
      evidence: [],
    });
    assert.equal(noFixEvidence.ok, false);
    if (noFixEvidence.ok) return;
    assert.equal(noFixEvidence.code, "FINDING_FIX_EVIDENCE_REQUIRED");

    const fixed = division.markFixed(ownerCtx, findingId, {
      employee_id: blue.employee_id,
      evidence: ["Commit abc123 adds tenant ownership check", "Regression test passes"],
    });
    assert.equal(fixed.ok, true);
    if (!fixed.ok) return;
    assert.equal(fixed.data.finding.status, "fixed");

    const wrongAuditor = division.retestFinding(ownerCtx, findingId, {
      employee_id: blue.employee_id,
      passed: true,
      evidence: ["blue cannot verify"],
    });
    assert.equal(wrongAuditor.ok, false);
    if (wrongAuditor.ok) return;
    assert.equal(wrongAuditor.code, "AUDITOR_ROLE_REQUIRED");

    const noRetestEvidence = division.retestFinding(ownerCtx, findingId, {
      employee_id: auditor.employee_id,
      passed: true,
      evidence: [],
    });
    assert.equal(noRetestEvidence.ok, false);
    if (noRetestEvidence.ok) return;
    assert.equal(noRetestEvidence.code, "FINDING_RETEST_EVIDENCE_REQUIRED");

    const verified = division.retestFinding(ownerCtx, findingId, {
      employee_id: auditor.employee_id,
      passed: true,
      evidence: ["Replayed the same request; tenant B returned 403"],
    });
    assert.equal(verified.ok, true);
    if (!verified.ok) return;
    assert.equal(verified.data.finding.status, "verified");
    assert.equal(verified.data.finding.retest_result, "passed");

    const closed = division.closeFinding(ownerCtx, findingId, auditor.employee_id);
    assert.equal(closed.ok, true);
    if (!closed.ok) return;
    assert.equal(closed.data.finding.status, "closed");
    assert.ok(closed.data.finding.closed_at);
  });

  it("rejects destructive or real-user activity even inside an authorized engagement", async () => {
    const { division } = harness();
    const staff = division.ensureDivisionStaff(ownerCtx);
    assert.equal(staff.ok, true);
    if (!staff.ok) return;
    const red = staff.data.staff.find((entry) => entry.role_id === "ethical_hacker")!.employee;
    const registered = division.registerAsset(ownerCtx, assetInput() as never);
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    const authorized = await division.authorizeAsset(ownerCtx, registered.data.asset.asset_id);
    assert.equal(authorized.ok, true);
    if (!authorized.ok) return;
    const created = await division.createEngagement(
      ownerCtx,
      engagementInput(authorized.data.asset.asset_id) as never,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const denied = division.recordFinding(ownerCtx, {
      engagement_id: created.data.engagement.engagement_id,
      asset_id: authorized.data.asset.asset_id,
      employee_id: red.employee_id,
      capability: "dast",
      severity: "critical",
      title: "Denial of service against the login endpoint",
      detail: "Flood the endpoint until it stops responding.",
      reproduction: ["Send a sustained flood"],
      reproduction_evidence: ["Endpoint stopped responding"],
    });
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "SECURITY_ACTIVITY_FORBIDDEN");
  });

  it("rejects agent callers even when they present a valid owner id", () => {
    const { division } = harness();
    const agentCtx: SecurityDivisionContext = {
      ...ownerCtx,
      actor: {
        id: "agent_security",
        type: "agent",
        trusted_autonomy_level: "L3",
        trusted_authenticated: true,
      },
    };
    const denied = division.listAssets(agentCtx);
    assert.equal(denied.ok, false);
    if (denied.ok) return;
    assert.equal(denied.code, "SECURITY_OWNER_ONLY");
  });
});
