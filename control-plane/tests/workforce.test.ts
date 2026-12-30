import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  loadRoleCatalogue,
  toDepartmentAgentDefinitions,
  validateRoleCatalogue,
} from "../../agents/role-catalogue.ts";
import {
  SqliteWorkforceStore,
  WorkforceAssignmentService,
  WorkforceDepartmentService,
  WorkforceEmployeeService,
  WorkforceReviewService,
} from "../workforce/index.ts";

const OWNER = "owner_workforce";
const cleanups: Array<() => void> = [];

function tempDb(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tejaura-${name}-`));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, `${name}.db`);
}

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const, trusted_autonomy_level: "L4" as const },
  owner_id: OWNER,
  correlation_id: "corr_workforce_owner",
};

const agentCtx = {
  actor: { id: "emp_agent_self", type: "agent" as const, trusted_autonomy_level: "L1" as const },
  owner_id: OWNER,
  correlation_id: "corr_workforce_agent",
};

function makeHarness() {
  const dbPath = tempDb("workforce");
  const store = new SqliteWorkforceStore({ dbPath });
  const storage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage,
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  const employees = new WorkforceEmployeeService({
    store,
    auditLogger,
    maxActiveSpecialists: 1,
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  const assignments = new WorkforceAssignmentService({
    store,
    auditLogger,
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  const reviews = new WorkforceReviewService({
    store,
    auditLogger,
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  const departments = new WorkforceDepartmentService({
    store,
    employees,
    assignments,
    auditLogger,
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  cleanups.push(() => store.close());
  return { store, storage, employees, assignments, reviews, departments };
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Phase 20 workforce registry", () => {
  it("loads exactly 61 roles across 9 departments", () => {
    const catalogue = loadRoleCatalogue();
    assert.equal(catalogue.roles.length, 61);
    assert.equal(catalogue.departments.length, 9);
    assert.equal(validateRoleCatalogue(catalogue).valid, true);
    const counts = new Map<string, number>();
    for (const role of catalogue.roles) {
      counts.set(role.department_id, (counts.get(role.department_id) ?? 0) + 1);
      assert.notEqual(role.permitted_autonomy_level, "L4");
      assert.ok(role.permission_ceiling.length > 0);
    }
    assert.deepEqual(Object.fromEntries(counts), {
      executive: 5,
      security: 7,
      engineering: 8,
      business: 7,
      operations: 6,
      design: 7,
      quality: 6,
      research: 6,
      marketing: 9,
    });
  });

  it("maps legacy department targets to policy actions", () => {
    const definitions = toDepartmentAgentDefinitions();
    const expected: Record<string, string> = {
      design: "agent:design",
      engineering: "agent:write_code",
      seo: "agent:seo_analyze",
      content_social: "agent:draft_content",
      research: "agent:research",
      analytics: "agent:analyze",
      security: "agent:security_review",
      qa_reviewer: "agent:review",
    };
    for (const [agentId, action] of Object.entries(expected)) {
      const definition = definitions.find((candidate) => candidate.id === agentId);
      assert.ok(definition, `${agentId} must exist`);
      assert.ok(definition!.allowed_actions.includes(action), `${agentId} must allow ${action}`);
    }
  });

  it("seeds the CEO and nine directors without activating specialists", () => {
    const h = makeHarness();
    const org = h.employees.getOrg(ownerCtx);
    assert.equal(org.ok, true);
    if (!org.ok) return;
    assert.equal(org.data.departments.length, 9);
    assert.equal(org.data.employees.length, 10);
    assert.equal(org.data.active_specialists, 0);
    assert.equal(org.data.employees.filter((employee) => employee.status === "active").length, 10);
    assert.equal(org.data.roles.length, 61);
  });

  it("enforces the activation cap for specialists", () => {
    const h = makeHarness();
    const first = h.employees.instantiateEmployee(ownerCtx, { role_id: "frontend_engineer" });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const second = h.employees.instantiateEmployee(ownerCtx, { role_id: "backend_engineer" });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(h.employees.activateEmployee(ownerCtx, first.data.employee.employee_id).ok, true);
    const capped = h.employees.activateEmployee(ownerCtx, second.data.employee.employee_id);
    assert.equal(capped.ok, false);
    if (capped.ok) return;
    assert.equal(capped.code, "WORKFORCE_ACTIVATION_CAP");
  });

  it("rejects self-edits and policy widening", () => {
    const h = makeHarness();
    const created = h.employees.instantiateEmployee(ownerCtx, { role_id: "frontend_engineer" });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const selfEdit = h.employees.updateEmployeePolicy(
      { ...agentCtx, actor: { ...agentCtx.actor, id: created.data.employee.employee_id } },
      created.data.employee.employee_id,
      { model_policy: "local_security" },
    );
    assert.equal(selfEdit.ok, false);
    if (selfEdit.ok) return;
    assert.equal(selfEdit.code, "WORKFORCE_SELF_EDIT_FORBIDDEN");

    const widened = h.employees.updateEmployeePolicy(ownerCtx, created.data.employee.employee_id, {
      permission_scopes: ["secrets:read"],
    });
    assert.equal(widened.ok, false);
    if (widened.ok) return;
    assert.equal(widened.code, "WORKFORCE_POLICY_WIDENING");
  });

  it("rejects self-review and a director approving its own department security fix", () => {
    const h = makeHarness();
    const employee = h.employees.instantiateEmployee(ownerCtx, { role_id: "security" });
    assert.equal(employee.ok, true);
    if (!employee.ok) return;
    const selfReview = h.reviews.createReview(ownerCtx, {
      employee_id: employee.data.employee.employee_id,
      reviewer_employee_id: employee.data.employee.employee_id,
      period_start: "2026-11-01T00:00:00.000Z",
      period_end: "2026-11-22T00:00:00.000Z",
      on_time: true,
      first_pass: true,
      verdict: "pass",
      summary: "Self review should be rejected.",
    });
    assert.equal(selfReview.ok, false);
    if (selfReview.ok) return;
    assert.equal(selfReview.code, "WORKFORCE_SELF_REVIEW_FORBIDDEN");

    const director = h.store.findEmployeeByRole(OWNER, "security_director");
    assert.ok(director);
    const sameDepartment = h.reviews.createReview(ownerCtx, {
      employee_id: employee.data.employee.employee_id,
      reviewer_employee_id: director!.employee_id,
      period_start: "2026-11-01T00:00:00.000Z",
      period_end: "2026-11-22T00:00:00.000Z",
      on_time: true,
      first_pass: true,
      verdict: "pass",
      summary: "Director must not approve its own department security fix.",
      security_fix: true,
    });
    assert.equal(sameDepartment.ok, false);
    if (sameDepartment.ok) return;
    assert.equal(sameDepartment.code, "WORKFORCE_SELF_DEPARTMENT_APPROVAL");
  });

  it("tracks assignment evidence and department cycle work", () => {
    const h = makeHarness();
    const employee = h.employees.instantiateEmployee(ownerCtx, { role_id: "frontend_engineer" });
    assert.equal(employee.ok, true);
    if (!employee.ok) return;
    assert.equal(
      h.employees.activateEmployee(ownerCtx, employee.data.employee.employee_id).ok,
      true,
    );

    const assigned = h.assignments.assign(ownerCtx, {
      employee_id: employee.data.employee.employee_id,
      title: "Build the settings page",
      description: "Implement the accessible settings screen.",
    });
    assert.equal(assigned.ok, true);
    if (!assigned.ok) return;
    assert.equal(assigned.data.assignment.status, "assigned");

    const noEvidence = h.assignments.complete(ownerCtx, assigned.data.assignment.assignment_id, []);
    assert.equal(noEvidence.ok, false);
    if (noEvidence.ok) return;
    assert.equal(noEvidence.code, "WORKFORCE_EVIDENCE_REQUIRED");

    const completed = h.assignments.complete(ownerCtx, assigned.data.assignment.assignment_id, [
      "evidence/settings-test.png",
    ]);
    assert.equal(completed.ok, true);
    if (!completed.ok) return;
    assert.equal(completed.data.assignment.status, "completed");

    const cycle = h.departments.runCycle(ownerCtx, "engineering", {
      objective: "Ship the settings page with tests and evidence.",
    });
    assert.equal(cycle.ok, true);
    if (!cycle.ok) return;
    assert.equal(cycle.data.cycle.department_id, "engineering");
    assert.ok(cycle.data.cycle.assignments.length > 0);
    assert.equal(cycle.data.cycle.verified, false);
  });
});
