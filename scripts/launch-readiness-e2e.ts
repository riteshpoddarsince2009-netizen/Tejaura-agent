import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { createControlPlaneApp } from "../control-plane/server/index.ts";

const ownerPassword = process.env.TEJAURA_E2E_OWNER_PASSWORD ?? "TejauraLaunchPass!987654";
const outputRoot = path.resolve(
  process.env.TEJAURA_E2E_OUTPUT_DIR ?? "artifacts/launch-readiness-e2e",
);
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-launch-e2e-"));
const modelName = process.env.TEJAURA_LOCAL_MODEL ?? "qwen2.5:7b";
const endpoint = process.env.TEJAURA_OLLAMA_URL ?? "http://127.0.0.1:11434";
const evidencePath = path.join(outputRoot, "evidence.json");
const startedAt = new Date().toISOString();

process.env.TEJAURA_LIVE_OUTPUT_DIR = outputRoot;
process.env.TEJAURA_LOCAL_MODEL = modelName;
process.env.TEJAURA_OLLAMA_URL = endpoint;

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

async function main(): Promise<void> {
  fs.mkdirSync(outputRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: "synthetic-launch-readiness-e2e-master-key",
    environment: "development",
    liveTest: true,
    trustedEndpoints: [
      {
        endpoint_id: "ollama_launch_e2e",
        runtime_type: "ollama",
        base_url: endpoint,
        node_id: "local_host_ollama",
        enabled: true,
        requires_auth: false,
      },
    ],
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
  const evidence: Record<string, any> = {
    started_at: startedAt,
    mode: "REAL_HTTP_OWNER_E2E",
    endpoint,
    model_name: modelName,
    live_test: bundle.liveTest,
    sandbox_provider: bundle.sandboxAdapter.providerId,
    sandbox_isolation_level: bundle.sandboxAdapter.isolationLevel,
    owner_auth: {},
    project: {},
    clarification: {},
    plan_approval: {},
    execution: {},
    report: {},
    controls: {},
    limitations: [],
  };

  const cleanup = async (): Promise<void> => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  };

  try {
    const setup = await request(baseUrl, "/api/auth/setup", {
      method: "POST",
      csrf: true,
      body: JSON.stringify({
        owner_id: "owner_primary",
        username: "owner_primary",
        email: "owner_primary@tejaura.local",
        password: ownerPassword,
      }),
    });
    evidence.owner_auth.setup_status = setup.status;
    if (setup.status !== 201) throw new Error(`Owner setup failed: ${setup.status}`);
    const login = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      csrf: true,
      body: JSON.stringify({ identifier: "owner_primary", password: ownerPassword }),
    });
    evidence.owner_auth.login_status = login.status;
    const cookie = (login.setCookie[0] ?? "").split(";")[0] ?? "";
    if (login.status !== 200 || !cookie) throw new Error("Owner login failed");

    const hq = await request(baseUrl, "/api/missions/metrics", { cookie });
    evidence.owner_hq = { metrics_status: hq.status, metrics: hq.data.metrics ?? null };
    if (hq.status !== 200) throw new Error(`Owner HQ metrics failed: ${hq.status}`);

    const projectResponse = await request(baseUrl, "/api/projects", {
      method: "POST",
      csrf: true,
      cookie,
      body: JSON.stringify({
        name: "Launch Readiness Project",
        slug: "launch-readiness-project",
        project_type: "automation",
        environment: "local",
        workspace_path: path.relative(process.cwd(), outputRoot) || ".",
      }),
    });
    evidence.project.create_status = projectResponse.status;
    if (projectResponse.status !== 201) {
      throw new Error(
        `Project create failed: ${projectResponse.status} ${JSON.stringify(projectResponse.data)}`,
      );
    }
    const canonical = projectResponse.data.canonical_project as Json | null;
    const projectId =
      (canonical?.project_id as string | undefined) ??
      ((projectResponse.data.project as Json).project_id as string);
    evidence.project.project_id = projectId;
    const managedId = (projectResponse.data.project as Json).project_id as string;
    const managedVersion = (projectResponse.data.project as Json).version as number | undefined;
    const activate = await request(baseUrl, `/api/projects/${encodeURIComponent(managedId)}`, {
      method: "PATCH",
      csrf: true,
      cookie,
      headers: managedVersion ? { "If-Match": String(managedVersion) } : undefined,
      body: JSON.stringify({ canonical_status: "active" }),
    });
    evidence.project.activate_status = activate.status;
    evidence.project.canonical_status = (activate as Json & { data?: Json }).data
      ? ((activate.data.canonical_project as Json | null)?.status ?? null)
      : null;
    if (activate.status !== 200) {
      throw new Error(
        `Project activation failed: ${activate.status} ${JSON.stringify(activate.data)}`,
      );
    }

    const ambiguous = await request(baseUrl, "/api/missions/compile", {
      method: "POST",
      csrf: true,
      cookie,
      body: JSON.stringify({
        instruction: "Research it",
        project_id: projectId,
        environment: "local",
        require_plan_approval: true,
        use_local_model: true,
        idempotency_key: `launch-e2e-clarify-${Date.now()}`,
      }),
    });
    evidence.clarification.compile_status = ambiguous.status;
    const ambiguousMission = ambiguous.data.mission as Json;
    evidence.clarification.mission_id = ambiguousMission.mission_id;
    evidence.clarification.status = ambiguousMission.status;
    evidence.clarification.questions = ambiguous.data.clarification_questions;
    if (ambiguous.status !== 201 || ambiguousMission.status !== "needs_clarification") {
      throw new Error(`Clarification compile failed: ${ambiguous.status}`);
    }

    const clarified = await request(
      baseUrl,
      `/api/missions/${encodeURIComponent(ambiguousMission.mission_id as string)}/clarify`,
      {
        method: "POST",
        csrf: true,
        cookie,
        body: JSON.stringify({
          answers: [
            {
              question: (ambiguous.data.clarification_questions as string[])[0],
              answer:
                "Research three fictional local AI product ideas, compare feasibility with explicit criteria, and write a structured project plan as project-plan.json. Use synthetic data only and do not claim external sources.",
            },
          ],
        }),
      },
    );
    evidence.clarification.answer_status = clarified.status;
    if (clarified.status !== 201) {
      throw new Error(
        `Clarification answer failed: ${clarified.status} ${JSON.stringify(clarified.data)}`,
      );
    }
    const corrected = clarified.data.mission as Json;
    const correctedId = corrected.mission_id as string;
    const correctedVersion = corrected.version as number;
    evidence.clarification.corrected_mission_id = correctedId;
    evidence.clarification.corrected_status = corrected.status;
    evidence.clarification.corrected_steps = (clarified.data.steps as Json[]).map((step) => ({
      key: step.key,
      agent_id: step.agent_id,
      action: step.action,
    }));
    const researchRequest = ((corrected.plan as Json).delegation_requests as Json[]).find(
      (request) => request.key === "research",
    );
    evidence.clarification.research_uses_model =
      (researchRequest?.input as Json | undefined)?.use_model === true;

    const startBeforeApproval = await request(
      baseUrl,
      `/api/missions/${encodeURIComponent(correctedId)}/start`,
      {
        method: "POST",
        csrf: true,
        cookie,
        body: JSON.stringify({ expected_version: correctedVersion }),
      },
    );
    evidence.plan_approval.blocked_status = startBeforeApproval.status;
    evidence.plan_approval.blocked_code = startBeforeApproval.data.code;
    if (startBeforeApproval.status !== 409) {
      throw new Error("Mission was not blocked before plan approval");
    }

    const approval = await request(
      baseUrl,
      `/api/missions/${encodeURIComponent(correctedId)}/plan/approve`,
      {
        method: "POST",
        csrf: true,
        cookie,
        body: JSON.stringify({ expected_version: correctedVersion }),
      },
    );
    evidence.plan_approval.approval_status = approval.status;
    if (approval.status !== 200) {
      throw new Error(`Plan approval failed: ${approval.status} ${JSON.stringify(approval.data)}`);
    }
    const approvedVersion = (approval.data.mission as Json).version as number;

    const pause = await request(baseUrl, "/api/runtime/pause", {
      method: "POST",
      csrf: true,
      cookie,
      body: JSON.stringify({ reason: "Launch readiness owner pause check." }),
    });
    const resume = await request(baseUrl, "/api/runtime/resume", {
      method: "POST",
      csrf: true,
      cookie,
      body: JSON.stringify({}),
    });
    evidence.controls.pause_status = pause.status;
    evidence.controls.resume_status = resume.status;

    const started = await request(
      baseUrl,
      `/api/missions/${encodeURIComponent(correctedId)}/start`,
      {
        method: "POST",
        csrf: true,
        cookie,
        body: JSON.stringify({ expected_version: approvedVersion }),
      },
    );
    evidence.execution.start_status = started.status;
    if (started.status !== 202) {
      throw new Error(`Mission start failed: ${started.status} ${JSON.stringify(started.data)}`);
    }
    evidence.execution.delegation_project_id = started.data.delegation_project_id;

    const deadline = Date.now() + 12 * 60_000;
    let ticks = 0;
    while (Date.now() < deadline) {
      await bundle.missionRuntime.tick();
      ticks += 1;
      const mission = bundle.missionStore.getMission(correctedId, "owner_primary");
      if (!mission) throw new Error("Mission disappeared during execution");
      if (["completed", "failed", "cancelled"].includes(mission.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    evidence.execution.ticks = ticks;
    const mission = bundle.missionStore.getMission(correctedId, "owner_primary");
    const steps = bundle.missionStore.getMissionSteps(correctedId);
    const events = bundle.missionStore.listMissionEvents(correctedId, 0, 500);
    evidence.execution.mission = mission
      ? {
          status: mission.status,
          error: mission.error,
          final_report: mission.result?.final_report ?? null,
        }
      : null;
    evidence.execution.steps = steps.map((step) => ({
      key: step.key,
      agent_id: step.agent_id,
      action: step.action,
      status: step.status,
      error: step.error,
      model_assisted:
        step.result && typeof step.result === "object"
          ? (step.result as Json).model_assisted === true
          : false,
    }));
    evidence.execution.events = events.map((event) => event.event_type);
    if (mission?.status !== "completed") {
      throw new Error(`Mission did not complete: ${mission?.status ?? "missing"}`);
    }

    const report = await request(
      baseUrl,
      `/api/missions/${encodeURIComponent(correctedId)}/report`,
      { cookie },
    );
    evidence.report.status = report.status;
    const reportBody = report.data.report as Json;
    evidence.report.mission_id = reportBody.mission_id;
    evidence.report.has_markdown = typeof reportBody.markdown === "string";
    evidence.report.missing_evidence = reportBody.missing_evidence;
    evidence.report.test_result_count =
      (reportBody.test_results as unknown[] | undefined)?.length ?? 0;
    if (report.status !== 200) throw new Error(`Report failed: ${report.status}`);

    const outputPath = path.join(outputRoot, "project-plan.json");
    if (fs.existsSync(outputPath)) {
      const content = fs.readFileSync(outputPath, "utf8");
      evidence.execution.deliverable = {
        path: outputPath,
        bytes: Buffer.byteLength(content),
        sha256: crypto.createHash("sha256").update(content).digest("hex"),
        parses_as_json: (() => {
          try {
            JSON.parse(content);
            return true;
          } catch {
            return false;
          }
        })(),
      };
    } else {
      evidence.execution.deliverable = { path: outputPath, exists: false };
      evidence.limitations.push(
        "The mission completed but the expected project-plan.json file was absent.",
      );
    }

    evidence.status = "REAL PASS";
    evidence.finished_at = new Date().toISOString();
  } catch (error) {
    evidence.status = "REAL FAIL";
    evidence.error = error instanceof Error ? error.message : String(error);
    evidence.finished_at = new Date().toISOString();
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, {
      mode: 0o600,
    });
    await cleanup();
  }
}

main().catch((error) => {
  console.error("[launch-readiness-e2e] fatal:", error);
  process.exit(1);
});
