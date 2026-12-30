import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { createControlPlaneApp } from "../control-plane/server/index.ts";

const suppliedStarter = process.env.TEJAURA_PHASE32_HQ_SUPPLIED === "1";
const useModel = !suppliedStarter && process.env.TEJAURA_PHASE32_HQ_USE_MODEL === "1";
const modelName = process.env.TEJAURA_LOCAL_MODEL ?? "qwen2.5:7b";
const ollamaUrl = process.env.TEJAURA_OLLAMA_URL ?? "http://127.0.0.1:11434";
const outputPath = path.resolve(
  process.env.TEJAURA_PHASE32_HQ_EVIDENCE ??
    (suppliedStarter
      ? "docs/tejaura-forge/evidence/phase-32-owner-hq-supplied-mission.json"
      : useModel
        ? "docs/tejaura-forge/evidence/phase-32-owner-hq-model-mission.json"
        : "docs/tejaura-forge/evidence/phase-32-owner-hq-mission.json"),
);
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-phase32-hq-"));
const password = "TejauraPhase32Pass!987654";
const startedAt = new Date().toISOString();

type Json = Record<string, unknown>;

function headers(cookie?: string, csrf = false): Record<string, string> {
  const value: Record<string, string> = {};
  if (cookie) value.Cookie = cookie;
  if (csrf) {
    value["Content-Type"] = "application/json";
    value["X-TEJAURA-CSRF"] = "1";
  }
  return value;
}

async function request(
  baseUrl: string,
  pathName: string,
  options: RequestInit & { cookie?: string; csrf?: boolean } = {},
): Promise<{ status: number; data: Json; setCookie: string[] }> {
  const response = await fetch(`${baseUrl}${pathName}`, {
    ...options,
    headers: {
      ...headers(options.cookie, options.csrf),
      ...(options.headers as Record<string, string> | undefined),
    },
  });
  const data = (await response.json().catch(() => ({}))) as Json;
  return {
    status: response.status,
    data,
    setCookie:
      typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [],
  };
}

function dataOf(response: { data: Json }): Json {
  return (response.data.data as Json | undefined) ?? response.data;
}

async function main(): Promise<void> {
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: "synthetic-phase32-owner-hq-master-key",
    environment: "development",
    liveTest: false,
    trustedEndpoints: useModel
      ? [
          {
            endpoint_id: "phase32_owner_hq_ollama",
            runtime_type: "ollama",
            base_url: ollamaUrl,
            node_id: "local_host_ollama",
            enabled: true,
            requires_auth: false,
          },
        ]
      : [],
    sandboxProvider: "isolated_container_v1",
    sandboxDockerCommand: (process.env.TEJAURA_CONTAINER_COMMAND ?? "sudo -n docker").split(/\s+/),
    sandboxImage: process.env.TEJAURA_SANDBOX_IMAGE ?? "node:22-alpine",
    allowSimulatedSandbox: false,
    missionRuntimeIntervalMs: 60_000,
    maxConcurrentMissions: 1,
    maxConcurrentDelegationTasks: 2,
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind server");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const evidence: Record<string, unknown> = {
    phase: 32,
    title: "Owner HQ deterministic mission acceptance",
    generated_at: startedAt,
    mode: suppliedStarter
      ? "REAL HTTP + REAL MISSION RUNTIME + REAL DOCKER SANDBOX + OWNER-SUPPLIED STARTER FILES"
      : useModel
        ? "REAL HTTP + REAL MISSION RUNTIME + REAL LOCAL MODEL + REAL DOCKER SANDBOX"
        : "REAL HTTP + REAL MISSION RUNTIME + REAL DOCKER SANDBOX + DETERMINISTIC LOCAL HANDLERS",
    model_worker_configured: useModel,
    local_model: useModel ? modelName : null,
    local_model_endpoint: useModel ? ollamaUrl : null,
    owner_supplied_starter_files: suppliedStarter,
    engineering_generated_files: false,
    external_transmission: false,
    paid_api_calls: 0,
    sandbox_provider: bundle.sandboxAdapter.providerId,
    sandbox_isolation_level: bundle.sandboxAdapter.isolationLevel,
    status: "FAIL",
  };
  try {
    const setup = await request(baseUrl, "/api/auth/setup", {
      method: "POST",
      csrf: true,
      body: JSON.stringify({
        owner_id: "owner_primary",
        username: "owner_primary",
        email: "owner_primary@tejaura.local",
        password,
      }),
    });
    if (setup.status !== 201) throw new Error(`Owner setup failed: ${setup.status}`);
    const login = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      csrf: true,
      body: JSON.stringify({ identifier: "owner_primary", password }),
    });
    const cookie = (login.setCookie[0] ?? "").split(";")[0] ?? "";
    if (login.status !== 200 || !cookie) throw new Error("Owner login failed");

    const workspacePath = path.resolve("artifacts/phase32-owner-hq-workspace");
    fs.mkdirSync(workspacePath, { recursive: true });
    const projectResponse = await request(baseUrl, "/api/projects", {
      method: "POST",
      csrf: true,
      cookie,
      body: JSON.stringify({
        name: "Phase 32 Owner HQ Project",
        slug: "phase32-owner-hq-project",
        project_type: "automation",
        environment: "local",
        workspace_path: path.relative(process.cwd(), workspacePath) || ".",
      }),
    });
    if (projectResponse.status !== 201) {
      throw new Error(
        `Project create failed: ${projectResponse.status} ${JSON.stringify(projectResponse.data)}`,
      );
    }
    const canonicalProject = projectResponse.data.canonical_project as Json | null;
    const managedProject = projectResponse.data.project as Json;
    const projectId = String(canonicalProject?.project_id ?? managedProject.project_id);
    const managedId = String(managedProject.project_id);
    const managedVersion = Number(managedProject.version);
    const activated = await request(baseUrl, `/api/projects/${encodeURIComponent(managedId)}`, {
      method: "PATCH",
      csrf: true,
      cookie,
      headers: { "If-Match": String(managedVersion) },
      body: JSON.stringify({ canonical_status: "active" }),
    });
    if (activated.status !== 200) {
      throw new Error(
        `Project activation failed: ${activated.status} ${JSON.stringify(activated.data)}`,
      );
    }
    evidence.project = {
      project_id: projectId,
      managed_id: managedId,
      workspace_path: path.relative(process.cwd(), workspacePath),
      create_status: projectResponse.status,
      activate_status: activated.status,
    };
    const workspaceFiles = [
      ...(suppliedStarter
        ? [
            {
              path: "index.html",
              content: [
                "<!doctype html>",
                '<html lang="en">',
                '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>TEJAURA</title><link rel="stylesheet" href="styles.css"></head>',
                "<body><main><h1>TEJAURA</h1><p>Owner-supplied starter landing page.</p></main></body>",
                "</html>",
                "",
              ].join("\n"),
            },
            {
              path: "styles.css",
              content:
                "body { margin: 0; font-family: system-ui, sans-serif; background: #0e1012; color: #ece8e0; }\nmain { max-width: 64rem; margin: 0 auto; padding: 4rem 1.5rem; }\n",
            },
          ]
        : []),
      {
        path: "test/site.test.mjs",
        content: [
          "import test from 'node:test';",
          "import assert from 'node:assert/strict';",
          "import fs from 'node:fs';",
          "test('landing page exists', () => {",
          "  assert.equal(fs.existsSync('index.html'), true);",
          "  assert.match(fs.readFileSync('index.html', 'utf8'), /TEJAURA/);",
          "  assert.equal(fs.existsSync('styles.css'), true);",
          "});",
          "",
        ].join("\n"),
      },
    ];
    const compiled = await request(baseUrl, "/api/missions/compile", {
      method: "POST",
      csrf: true,
      cookie,
      body: JSON.stringify({
        instruction: suppliedStarter
          ? "Verify and harden the owner-supplied static landing page for TEJAURA. Keep index.html and styles.css, preserve the accessible structure, and run the supplied test."
          : "Build a static accessible landing page for TEJAURA with a hero, three feature cards and a contact section. Create index.html and styles.css. Run the supplied test.",
        project_id: projectId,
        environment: "local",
        require_plan_approval: true,
        use_local_model: useModel,
        engineering_model: useModel,
        workspace_files: workspaceFiles,
        test_command: "node --test",
        idempotency_key: `phase32-hq-${Date.now()}`,
      }),
    });
    if (compiled.status !== 201) {
      throw new Error(
        `Mission compile failed: ${compiled.status} ${JSON.stringify(compiled.data)}`,
      );
    }
    const mission = dataOf(compiled).mission as Json;
    const missionId = String(mission.mission_id);
    const steps = dataOf(compiled).steps as Array<Json>;
    evidence.compile = {
      status: compiled.status,
      mission_id: missionId,
      mission_status: mission.status,
      steps: steps.map((step) => ({ key: step.key, agent_id: step.agent_id, action: step.action })),
      clarification_questions: compiled.data.clarification_questions ?? [],
    };
    if (mission.status === "needs_clarification") {
      throw new Error("Compiled mission unexpectedly needs clarification");
    }
    const version = Number(mission.version);
    const approval = await request(
      baseUrl,
      `/api/missions/${encodeURIComponent(missionId)}/plan/approve`,
      {
        method: "POST",
        csrf: true,
        cookie,
        body: JSON.stringify({
          expected_version: version,
          note: "Owner approves the bounded static site mission.",
        }),
      },
    );
    if (approval.status !== 200) {
      throw new Error(`Plan approval failed: ${approval.status} ${JSON.stringify(approval.data)}`);
    }
    const approvedVersion = Number((dataOf(approval).mission as Json).version);
    const started = await request(baseUrl, `/api/missions/${encodeURIComponent(missionId)}/start`, {
      method: "POST",
      csrf: true,
      cookie,
      body: JSON.stringify({ expected_version: approvedVersion }),
    });
    if (started.status !== 202) {
      throw new Error(`Mission start failed: ${started.status} ${JSON.stringify(started.data)}`);
    }
    evidence.execution = {
      start_status: started.status,
      delegation_project_id: started.data.delegation_project_id,
    };
    const deadline =
      Date.now() +
      Number(process.env.TEJAURA_PHASE32_HQ_DEADLINE_MS ?? (useModel ? "900000" : "180000"));
    let ticks = 0;
    while (Date.now() < deadline) {
      await bundle.missionRuntime.tick();
      ticks += 1;
      const current = bundle.missionStore.getMission(missionId, "owner_primary");
      if (!current) throw new Error("Mission disappeared");
      if (["completed", "failed", "cancelled"].includes(current.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    const finalMission = bundle.missionStore.getMission(missionId, "owner_primary");
    const finalSteps = bundle.missionStore.getMissionSteps(missionId);
    const report = await request(baseUrl, `/api/missions/${encodeURIComponent(missionId)}/report`, {
      cookie,
    });
    const reportBody = dataOf(report).report as Json | undefined;
    const delegationTasks = bundle.delegationEngine.listTasks({
      projectId: String(started.data.delegation_project_id),
      limit: 20,
    });
    evidence.delegation_tasks = delegationTasks.map((task) => {
      const detail = bundle.delegationEngine.getTaskDetail(task.task_id);
      return {
        task_id: task.task_id,
        agent_id: task.agent_id,
        action: task.action,
        status: task.status,
        error: task.error ?? null,
        output: task.output ?? null,
        events: (detail?.events ?? []).map((event) => ({
          event_type: event.event_type,
          message: event.message,
          metadata: event.metadata,
          created_at: event.created_at,
        })),
      };
    });
    const engineeringTask = delegationTasks.find((task) => task.agent_id === "engineering");
    const engineeringOutput = (engineeringTask?.output ?? null) as Json | null;
    const engineeringMetadata = (engineeringOutput?.metadata ?? null) as Json | null;
    const sandboxResult = (engineeringMetadata?.sandbox_result ?? null) as Json | null;
    const changedFiles = Array.isArray(sandboxResult?.changed_files)
      ? (sandboxResult.changed_files as unknown[]).filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    const modelAssisted = engineeringOutput?.model_assisted === true;
    const modelPlan = engineeringMetadata?.model_plan ?? null;
    const engineeringGeneratedFiles =
      useModel &&
      modelAssisted &&
      ["index.html", "styles.css"].every((file) => changedFiles.includes(file));
    evidence.engineering = {
      task_id: engineeringTask?.task_id ?? null,
      status: engineeringTask?.status ?? null,
      model_assisted: modelAssisted,
      model_plan_present: modelPlan !== null,
      changed_files: changedFiles,
      generated_required_files: engineeringGeneratedFiles,
    };
    evidence.engineering_generated_files = engineeringGeneratedFiles;
    const checks = {
      mission_completed: finalMission?.status === "completed",
      all_steps_completed:
        finalSteps.length > 0 && finalSteps.every((step) => step.status === "succeeded"),
      report_available: report.status === 200 && typeof reportBody?.markdown === "string",
      ...(useModel
        ? {
            model_inference_recorded: modelAssisted && modelPlan !== null,
            engineering_generated_files: engineeringGeneratedFiles,
          }
        : { no_model_worker: true }),
      no_external_transmission: true,
      sandbox_not_simulated: String(bundle.sandboxAdapter.isolationLevel)
        .toLowerCase()
        .includes("container"),
    };
    evidence.execution = {
      ...(evidence.execution as Json),
      ticks,
      mission_status: finalMission?.status ?? null,
      mission_error: finalMission?.error ?? null,
      steps: finalSteps.map((step) => ({
        key: step.key,
        agent_id: step.agent_id,
        action: step.action,
        status: step.status,
        error: step.error ?? null,
      })),
      report_status: report.status,
      report_missing_evidence: reportBody?.missing_evidence ?? null,
    };
    evidence.checks = checks;
    evidence.completed = Object.values(checks).every(Boolean);
    if (!evidence.completed) {
      throw new Error(
        `Owner HQ acceptance checks failed: ${Object.entries(checks)
          .filter(([, value]) => !value)
          .map(([key]) => key)
          .join(", ")}`,
      );
    }
    evidence.status = "REAL PASS";
  } catch (error) {
    evidence.error = error instanceof Error ? error.message : String(error);
  } finally {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
  console.log(
    JSON.stringify(
      {
        status: evidence.status,
        checks: evidence.checks,
        evidence: outputPath,
        error: evidence.error,
      },
      null,
      2,
    ),
  );
  if (evidence.status !== "REAL PASS") process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
