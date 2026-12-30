import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { PolicyActor } from "../core/policy/index.ts";
import { createControlPlaneApp } from "../control-plane/server/create-control-plane-app.ts";

const OWNER_ID = "owner_primary";
const actor: PolicyActor = {
  id: OWNER_ID,
  type: "owner",
  trusted_authenticated: true,
  trusted_autonomy_level: "L4",
};

const workspaceFiles = [
  {
    path: "src/sum.js",
    content: [
      "function sum(values) {",
      "  return values.reduce((total, value) => total + value, 0);",
      "}",
      "",
      "module.exports = { sum };",
      "",
    ].join("\n"),
  },
  {
    path: "test/sum.test.js",
    content: [
      "const test = require('node:test');",
      "const assert = require('node:assert/strict');",
      "const { sum } = require('../src/sum.js');",
      "",
      "test('sums a numeric list', () => {",
      "  assert.equal(sum([1, 2, 3]), 6);",
      "});",
      "",
    ].join("\n"),
  },
];

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-acore-engineering-"));
  const bundle = createControlPlaneApp({
    stateDir: path.join(dir, "state"),
    dbPath: path.join(dir, "control-plane.db"),
    masterKeyMaterial: "synthetic-autonomous-engineering-master-key",
    environment: "development",
    sandboxProvider: "isolated_container_v1",
    allowSimulatedSandbox: false,
    sandboxDockerCommand: ["sudo", "-n", "docker"],
    sandboxImage: "node:22-alpine",
    sandboxRoot: path.join(dir, "sandbox"),
    missionRuntimeIntervalMs: 3_600_000,
    maxConcurrentDelegationTasks: 1,
  });
  const evidence: Record<string, unknown> = {
    generated_at: new Date().toISOString(),
    status: "BLOCKED",
    task_id: null,
    verification: null,
    sandbox: null,
    events: 0,
    checkpoints: 0,
  };
  try {
    const capabilities = await bundle.sandboxAdapter.getCapabilities();
    evidence.sandbox = {
      available: capabilities.available,
      provider_id: capabilities.provider_id,
      image: capabilities.image,
      runtime_version: capabilities.runtime_version,
      os_isolation: capabilities.os_isolation,
      non_root_execution: capabilities.non_root_execution,
    };
    if (!capabilities.available || !capabilities.os_isolation) {
      evidence.error = "The real isolated container sandbox is not available.";
      console.log(JSON.stringify(evidence, null, 2));
      process.exitCode = 2;
      return;
    }

    const ctx = { actor, correlation_id: "corr_autonomous_engineering" };
    const workspacePath = path.join(dir, "workspace");
    fs.mkdirSync(workspacePath, { recursive: true });
    const project = bundle.projectService.createProject(
      {
        name: "Autonomous engineering acceptance",
        description: "Owner-approved project for the real Docker engineering check.",
        project_type: "website",
        environment: "sandbox",
        status: "active",
        workspace_path: workspacePath,
      },
      ctx,
    );
    if (!project.ok) throw new Error(`${project.code}: ${project.error}`);
    const created = bundle.autonomousCore.ingest(
      {
        objective:
          "Build and test a small website landing page with a reusable sum utility and an executed Node test.",
        project_id: project.data.project_id,
        workspace_files: workspaceFiles,
        test_command: "node --test",
        use_local_model: false,
        engineering_model: false,
        live_test: false,
        max_attempts: 1,
      },
      ctx,
    );
    if (!created.ok) throw new Error(`${created.code}: ${created.error}`);
    evidence.task_id = created.data.task_id;

    const started = await bundle.autonomousCore.start(created.data.task_id, {}, ctx);
    if (!started.ok) throw new Error(`${started.code}: ${started.error}`);
    evidence.plan_approval_required = started.data.status === "awaiting_approval";
    if (started.data.status === "awaiting_approval") {
      const approved = bundle.autonomousCore.approvePlan(created.data.task_id, ctx);
      if (!approved.ok) throw new Error(`${approved.code}: ${approved.error}`);
    }

    let terminal = false;
    for (let tick = 0; tick < 60; tick += 1) {
      await bundle.missionRuntime.tick();
      await bundle.autonomousCore.reconcile(OWNER_ID);
      const current = bundle.autonomousCore.getTask(OWNER_ID, created.data.task_id);
      if (!current.ok) throw new Error(`${current.code}: ${current.error}`);
      if (
        ["completed", "completed_with_findings", "failed", "cancelled"].includes(
          current.data.task.status,
        )
      ) {
        terminal = true;
        break;
      }
    }
    const detail = bundle.autonomousCore.getTask(OWNER_ID, created.data.task_id);
    if (!detail.ok) throw new Error(`${detail.code}: ${detail.error}`);
    const task = detail.data.task;
    evidence.status = terminal ? task.status : "timeout";
    evidence.mission_ids = task.mission_ids;
    evidence.verification = task.result.verification ?? null;
    evidence.error = task.error;
    evidence.events = detail.data.events.length;
    evidence.checkpoints = detail.data.checkpoints.length;
    evidence.test_results = Array.isArray(
      (task.result.final_report as Record<string, unknown> | undefined)?.test_results,
    )
      ? (task.result.final_report as Record<string, unknown>).test_results
      : [];
    const missionId = task.mission_ids[0];
    if (missionId) {
      const missionDetail = bundle.ceoOrchestrator.getMissionDetail(missionId, OWNER_ID);
      if (missionDetail.ok) {
        evidence.mission = {
          status: missionDetail.data.mission.status,
          error: missionDetail.data.mission.error,
          steps: missionDetail.data.steps.map((step) => ({
            key: step.key,
            status: step.status,
            error: step.error,
            result: step.result,
          })),
          delegation_tasks: missionDetail.data.delegation_tasks.map((entry) => ({
            task_id: entry.task_id,
            status: entry.status,
            agent_id: entry.agent_id,
            error: entry.error,
            test_evidence: entry.test_evidence,
          })),
        };
      }
    }
    console.log(JSON.stringify(evidence, null, 2));
    if (!terminal || !["completed", "completed_with_findings"].includes(task.status)) {
      process.exitCode = 2;
    }
  } finally {
    const output = process.argv.find((arg) => arg.startsWith("--write="))?.slice("--write=".length);
    if (output) {
      fs.mkdirSync(path.dirname(output), { recursive: true });
      fs.writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`);
    }
    bundle.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exitCode = 1;
});
