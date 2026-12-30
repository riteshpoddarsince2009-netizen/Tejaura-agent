import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import express from "express";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  SqliteWorkforceStore,
  WorkforceAssignmentService,
  WorkforceDepartmentService,
  WorkforceEmployeeService,
  WorkforceReviewService,
} from "../workforce/index.ts";
import { registerWorkforceRoutes } from "../server/workforce-routes.ts";

const OWNER = "owner_workforce_routes";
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-workforce-routes-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "workforce-routes.db");
  const store = new SqliteWorkforceStore({ dbPath });
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T21:00:00.000Z"),
  });
  const employees = new WorkforceEmployeeService({ store, auditLogger });
  const assignments = new WorkforceAssignmentService({ store, auditLogger });
  const reviews = new WorkforceReviewService({ store, auditLogger });
  const departments = new WorkforceDepartmentService({
    store,
    employees,
    assignments,
    auditLogger,
  });
  cleanups.push(() => store.close());

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { tejauraSession: unknown }).tejauraSession = {
      session_id: "sess_workforce_routes",
      owner_id: OWNER,
      toPolicyActor: () => ({ id: OWNER, type: "owner", trusted_autonomy_level: "L4" }),
    };
    (req as unknown as { tejauraCorrelationId: string }).tejauraCorrelationId =
      "corr_workforce_routes";
    next();
  });
  registerWorkforceRoutes({
    app,
    requireOwnerAuth: () => (_req, _res, next) => next(),
    employees,
    assignments,
    reviews,
    departments,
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

describe("Phase 20 workforce routes", () => {
  it("returns the seeded org chart and role catalogue", async () => {
    const org = await call("GET", "/api/v1/workforce/org");
    assert.equal(org.status, 200);
    const data = org.json.data as Record<string, unknown>;
    assert.equal((data.departments as unknown[]).length, 9);
    assert.equal((data.employees as unknown[]).length, 10);
    assert.equal((data.roles as unknown[]).length, 61);

    const roles = await call("GET", "/api/v1/workforce/roles?department_id=marketing");
    assert.equal(roles.status, 200);
    assert.equal(((roles.json.data as Record<string, unknown>).roles as unknown[]).length, 9);
  });

  it("instantiates, activates, and assigns work through the API", async () => {
    const created = await call("POST", "/api/v1/workforce/employees", {
      role_id: "frontend_engineer",
      display_name: "Frontend Specialist",
    });
    assert.equal(created.status, 201);
    const employee = (created.json.data as Record<string, unknown>).employee as Record<
      string,
      unknown
    >;
    const employeeId = String(employee.employee_id);
    assert.equal(employee.status, "idle");

    const activated = await call("POST", `/api/v1/workforce/employees/${employeeId}/activate`);
    assert.equal(activated.status, 200);

    const assigned = await call("POST", "/api/v1/workforce/assignments", {
      employee_id: employeeId,
      title: "Build accessible settings",
    });
    assert.equal(assigned.status, 201);
    const assignment = (assigned.json.data as Record<string, unknown>).assignment as Record<
      string,
      unknown
    >;
    const assignmentId = String(assignment.assignment_id);

    const missingEvidence = await call(
      "POST",
      `/api/v1/workforce/assignments/${assignmentId}/complete`,
      { evidence_refs: [] },
    );
    assert.equal(missingEvidence.status, 400);

    const completed = await call("POST", `/api/v1/workforce/assignments/${assignmentId}/complete`, {
      evidence_refs: ["evidence/settings.png"],
    });
    assert.equal(completed.status, 200);
  });

  it("runs a department cycle and returns a provisional report", async () => {
    const cycle = await call("POST", "/api/v1/workforce/departments/engineering/cycle", {
      objective: "Ship the settings page with tests and evidence.",
    });
    assert.equal(cycle.status, 201);
    const report = (cycle.json.data as Record<string, unknown>).cycle as Record<string, unknown>;
    assert.equal(report.department_id, "engineering");
    assert.equal(report.verified, false);
    assert.ok((report.assignments as unknown[]).length > 0);
  });
});
