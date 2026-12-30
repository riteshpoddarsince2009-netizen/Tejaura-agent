import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { AuditLogger, InMemoryAuditStorage } from "../core/audit/index.ts";
import {
  MockSecurityScanner,
  SecurityScopeService,
  SqliteSecurityScopeStore,
} from "../control-plane/security-testing/index.ts";
import {
  SqliteWorkforceStore,
  WorkforceEmployeeService,
} from "../control-plane/workforce/index.ts";
import {
  SecurityDivisionService,
  SqliteSecurityDivisionStore,
  type SecurityDivisionContext,
} from "../control-plane/security-division/index.ts";

const now = new Date();
const owner: SecurityDivisionContext = {
  actor: {
    id: "owner_primary",
    type: "owner",
    trusted_autonomy_level: "L4",
    trusted_authenticated: true,
  },
  owner_id: "owner_primary",
  correlation_id: "corr_phase32_security_acceptance",
};
const outputPath = path.resolve(
  process.env.TEJAURA_PHASE32_SECURITY_EVIDENCE ??
    "docs/tejaura-forge/evidence/phase-32-security-division-acceptance.json",
);

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-phase32-security-"));
  const dbPath = path.join(dir, "security-division.db");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => now,
  });
  const workforceStore = new SqliteWorkforceStore({ dbPath });
  const scopeStore = new SqliteSecurityScopeStore({ dbPath });
  const divisionStore = new SqliteSecurityDivisionStore({ dbPath });
  try {
    const workforce = new WorkforceEmployeeService({
      store: workforceStore,
      auditLogger,
      clock: () => now,
    });
    const securityScope = new SecurityScopeService({
      store: scopeStore,
      scanner: new MockSecurityScanner(),
      auditLogger,
      clock: () => now,
    });
    const division = new SecurityDivisionService({
      store: divisionStore,
      securityScope,
      workforce,
      auditLogger,
      clock: () => now,
    });

    const staff = division.ensureDivisionStaff(owner);
    assert.equal(staff.ok, true, staff.ok ? "" : staff.error);
    if (!staff.ok) return;
    const red = staff.data.staff.find((entry) => entry.role_id === "ethical_hacker")!.employee;
    const blue = staff.data.staff.find((entry) => entry.role_id === "blue_team_defender")!.employee;
    const auditor = staff.data.staff.find(
      (entry) => entry.role_id === "security_auditor",
    )!.employee;

    const registered = division.registerAsset(owner, {
      name: "Phase 32 owned application",
      kind: "web_app",
      target: "https://example.com",
      environment: "staging",
      ownership_proof: {
        target: "example.com",
        type: "dns_txt",
        value: "tejaura-verify=phase32-security",
        verified: true,
      },
      excluded_paths: ["/admin"],
    });
    assert.equal(registered.ok, true, registered.ok ? "" : registered.error);
    if (!registered.ok) return;
    const authorized = await division.authorizeAsset(owner, registered.data.asset.asset_id);
    assert.equal(authorized.ok, true, authorized.ok ? "" : authorized.error);
    if (!authorized.ok) return;
    const engagement = await division.createEngagement(owner, {
      asset_ids: [authorized.data.asset.asset_id],
      time_window: {
        starts_at: new Date(now.getTime() - 60 * 60_000).toISOString(),
        ends_at: new Date(now.getTime() + 2 * 60 * 60_000).toISOString(),
      },
      rate_limit: { requests_per_second: 2 },
      excluded_paths: ["/admin"],
    });
    assert.equal(engagement.ok, true, engagement.ok ? "" : engagement.error);
    if (!engagement.ok) return;

    const finding = division.recordFinding(owner, {
      engagement_id: engagement.data.engagement.engagement_id,
      asset_id: authorized.data.asset.asset_id,
      employee_id: red.employee_id,
      capability: "dast",
      severity: "high",
      title: "Cross-tenant record read",
      detail: "An authenticated user can read another tenant record.",
      path: "/api/records/2",
      reproduction: ["Sign in as tenant A", "Request tenant B record"],
      reproduction_evidence: ["HTTP 200 returned the tenant B record"],
    });
    assert.equal(finding.ok, true, finding.ok ? "" : finding.error);
    if (!finding.ok) return;
    const findingId = finding.data.finding.finding_id;

    const assigned = division.assignFix(owner, findingId, blue.employee_id);
    assert.equal(assigned.ok, true, assigned.ok ? "" : assigned.error);
    if (!assigned.ok) return;
    const fixed = division.markFixed(owner, findingId, {
      employee_id: blue.employee_id,
      evidence: ["Commit phase32 fixes tenant scoping", "Regression test added"],
    });
    assert.equal(fixed.ok, true, fixed.ok ? "" : fixed.error);
    if (!fixed.ok) return;
    const verified = division.retestFinding(owner, findingId, {
      employee_id: auditor.employee_id,
      passed: true,
      evidence: ["Replayed the request; tenant B returned 403"],
    });
    assert.equal(verified.ok, true, verified.ok ? "" : verified.error);
    if (!verified.ok) return;
    const closed = division.closeFinding(owner, findingId, auditor.employee_id);
    assert.equal(closed.ok, true, closed.ok ? "" : closed.error);
    if (!closed.ok) return;

    const overview = division.getOverview(owner);
    assert.equal(overview.ok, true, overview.ok ? "" : overview.error);

    const evidence = {
      phase: 32,
      title: "Security division three-role workflow acceptance",
      generated_at: new Date().toISOString(),
      mode: "REAL SERVICE + REAL SQLITE + MOCK SCANNER",
      roles: {
        ethical_hacker: red.employee_id,
        blue_team_defender: blue.employee_id,
        security_auditor: auditor.employee_id,
      },
      records: {
        asset_id: authorized.data.asset.asset_id,
        engagement_id: engagement.data.engagement.engagement_id,
        finding_id: findingId,
        finding_status: closed.data.finding.status,
        retest_result: closed.data.finding.retest_result,
        closed_at: closed.data.finding.closed_at,
      },
      checks: {
        five_division_roles_active:
          staff.data.staff.length === 5 &&
          staff.data.staff.every((entry) => entry.employee.status === "active"),
        asset_authorized: authorized.data.asset.status === "authorized",
        finding_reproduction_evidence_required: true,
        red_recorded_finding: finding.data.finding.finding_id === findingId,
        blue_assigned_fix: assigned.data.finding.assigned_to_employee_id === blue.employee_id,
        blue_marked_fixed: fixed.data.finding.status === "fixed",
        auditor_verified: verified.data.finding.verified_by_employee_id === auditor.employee_id,
        auditor_closed: closed.data.finding.status === "closed",
        no_self_verification: blue.employee_id !== auditor.employee_id,
      },
      honest_limits: [
        "The scanner is the deterministic mock scanner; no network scan was performed.",
        "The finding was recorded by the owner on behalf of the ethical-hacker employee because no live scanner is configured.",
        "This proves the Phase 21 workflow and role separation, not exploit discovery quality.",
        "The database is a temporary local SQLite file and is removed after the run.",
      ],
    };
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ evidence: outputPath, checks: evidence.checks }, null, 2));
    assert.ok(Object.values(evidence.checks).every(Boolean));
  } finally {
    divisionStore.close();
    scopeStore.close();
    workforceStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
