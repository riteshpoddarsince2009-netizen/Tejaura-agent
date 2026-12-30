import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { createControlPlaneApp } from "../control-plane/server/index.ts";

const modelName = process.env.TEJAURA_LOCAL_MODEL ?? "qwen2.5:7b";
const ollamaUrl = process.env.TEJAURA_OLLAMA_URL ?? "http://127.0.0.1:11434";
const outputPath = path.resolve(
  process.env.TEJAURA_PHASE32_HQ_RESEARCH_EVIDENCE ??
    "docs/tejaura-forge/evidence/phase-32-owner-hq-model-research.json",
);
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-phase32-hq-model-"));
const password = "TejauraPhase32Model!987654";

type Json = Record<string, unknown>;

async function main(): Promise<void> {
  const evidence: Json = {
    phase: 32,
    title: "Owner HQ live local-model research mission",
    generated_at: new Date().toISOString(),
    mode: "REAL HTTP + REAL MISSION RUNTIME + REAL LOCAL MODEL + OWNER APPROVAL",
    model: modelName,
    endpoint: ollamaUrl,
    external_transmission: false,
    paid_api_calls: 0,
    status: "FAIL",
  };
  const bundle = createControlPlaneApp({
    stateDir,
    masterKeyMaterial: "synthetic-phase32-owner-hq-model-research-key",
    environment: "development",
    liveTest: false,
    trustedEndpoints: [
      {
        endpoint_id: "phase32_owner_hq_model_research",
        runtime_type: "ollama",
        base_url: ollamaUrl,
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
  try {
    const setup = await fetch(`${baseUrl}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1" },
      body: JSON.stringify({
        owner_id: "owner_primary",
        username: "owner_primary",
        email: "owner_primary@tejaura.local",
        password,
      }),
    });
    if (setup.status !== 201) throw new Error(`Owner setup failed: ${setup.status}`);
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TEJAURA-CSRF": "1" },
      body: JSON.stringify({ identifier: "owner_primary", password }),
    });
    const cookie = (login.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
    if (login.status !== 200 || !cookie) throw new Error("Owner login failed");
    evidence.owner_authenticated = true;

    const compiledResponse = await fetch(`${baseUrl}/api/missions/compile`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", "X-TEJAURA-CSRF": "1" },
      body: JSON.stringify({
        instruction:
          "Research the local AI market and produce an evidence brief with metrics. Use only the supplied context and state evidence gaps.",
        require_plan_approval: true,
        use_local_model: true,
        idempotency_key: `phase32-hq-model-research-${Date.now()}`,
      }),
    });
    const compiled = (await compiledResponse.json()) as Json;
    if (compiledResponse.status !== 201) {
      throw new Error(
        `Mission compile failed: ${compiledResponse.status} ${JSON.stringify(compiled)}`,
      );
    }
    const mission = compiled.mission as Json;
    const missionId = String(mission.mission_id);
    const steps = compiled.steps as Array<Json>;
    const researchRequest = ((mission.plan as Json).delegation_requests as Array<Json>).find(
      (request) => request.key === "research",
    );
    evidence.compile = {
      status: compiledResponse.status,
      mission_id: missionId,
      mission_status: mission.status,
      steps: steps.map((step) => ({ key: step.key, agent_id: step.agent_id, action: step.action })),
      research_use_model: (researchRequest?.input as Json | undefined)?.use_model ?? null,
    };
    if ((researchRequest?.input as Json | undefined)?.use_model !== true) {
      throw new Error("Research step did not receive model assistance.");
    }

    const approval = await fetch(
      `${baseUrl}/api/missions/${encodeURIComponent(missionId)}/plan/approve`,
      {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json", "X-TEJAURA-CSRF": "1" },
        body: JSON.stringify({
          expected_version: Number(mission.version),
          note: "Owner approves the bounded local-model research mission.",
        }),
      },
    );
    const approved = (await approval.json()) as Json;
    if (approval.status !== 200) throw new Error(`Plan approval failed: ${approval.status}`);
    const started = await fetch(`${baseUrl}/api/missions/${encodeURIComponent(missionId)}/start`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", "X-TEJAURA-CSRF": "1" },
      body: JSON.stringify({ expected_version: Number((approved.mission as Json).version) }),
    });
    if (started.status !== 202) throw new Error(`Mission start failed: ${started.status}`);
    const startedBody = (await started.json()) as Json;
    const delegationProjectId = String(startedBody.delegation_project_id ?? "");

    const deadline =
      Date.now() + Number(process.env.TEJAURA_PHASE32_HQ_MODEL_DEADLINE_MS ?? 600_000);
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
    const tasks = bundle.delegationEngine.listTasks({ projectId: delegationProjectId, limit: 20 });
    const researchTask = tasks.find((task) => task.agent_id === "research");
    const researchOutput = (researchTask?.output ?? null) as Json | null;
    const researchMetadata = (researchOutput?.metadata ?? null) as Json | null;
    const provenance = (researchMetadata?.model_provenance ??
      researchMetadata?.provenance ??
      null) as Json | null;
    const modelAssisted = researchOutput?.model_assisted === true;
    const localProvider = provenance?.provider_scope === "local";
    const realLocalModel = provenance?.kind === "real_local_model";
    const dataClass = provenance?.data_class ?? null;
    evidence.execution = {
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
      delegation_project_id: delegationProjectId,
      research_task: {
        task_id: researchTask?.task_id ?? null,
        status: researchTask?.status ?? null,
        model_assisted: modelAssisted,
        model_provenance: provenance,
        output_summary: researchOutput?.summary ?? null,
      },
    };
    const checks = {
      mission_completed: finalMission?.status === "completed",
      all_steps_completed:
        finalSteps.length > 0 && finalSteps.every((step) => step.status === "succeeded"),
      model_assisted: modelAssisted,
      real_local_model: realLocalModel,
      local_provider_scope: localProvider,
      data_class_not_d: dataClass === "A" || dataClass === "B" || dataClass === "C",
      no_external_transmission: localProvider,
    };
    evidence.checks = checks;
    evidence.completed = Object.values(checks).every(Boolean);
    if (!evidence.completed) {
      throw new Error(
        `Model research acceptance checks failed: ${Object.entries(checks)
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
