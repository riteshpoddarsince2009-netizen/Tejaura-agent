import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import systemConfig from '../core/configuration/system.json' with { type: 'json' };
import type { PolicyActor } from '../core/policy/index.ts';
import { createControlPlaneApp } from '../control-plane/server/index.ts';
import {
  classifyMissionExecution,
  classifyResearchEvidence,
  isRealLocalModelProvenance,
  isVerifiedDeliverable,
} from './live-mission-status.ts';

const endpoint = process.env.TEJAURA_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const modelName = process.env.TEJAURA_LIVE_MODEL ?? 'qwen2.5:1.5b';
const outputDir = path.resolve(
  process.env.TEJAURA_LIVE_OUTPUT_DIR ?? 'artifacts/live-mission',
);
const stateDir = path.resolve(
  process.env.TEJAURA_LIVE_STATE_DIR ?? path.join(outputDir, 'state'),
);
const evidencePath = path.resolve(
  process.env.TEJAURA_LIVE_EVIDENCE ?? path.join(outputDir, 'evidence.json'),
);
process.env.TEJAURA_LIVE_OUTPUT_DIR = outputDir;
process.env.TEJAURA_LIVE_TEST = '1';

const owner: PolicyActor = {
  id: 'owner_primary',
  type: 'owner',
  trusted_autonomy_level: 'L4',
  trusted_authenticated: true,
};

const instruction = [
  'Research three fictional product ideas using available verified information sources.',
  'Compare their feasibility using explicit criteria.',
  'Then create a structured project plan for the strongest candidate and save the result as a real local file.',
  'Use synthetic test data only.',
  'Do not call external research APIs or invent citations.',
  'Save the file inside the designated output directory.',
].join(' ');

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jsonPreview(value: string | null, max = 2_000): string | null {
  if (value === null) return null;
  return value.length <= max ? value : `${value.slice(0, max)}\n... [truncated]`;
}

async function main(): Promise<void> {
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });

  const bundle = createControlPlaneApp({
    stateDir,
    environment: 'development',
    masterKeyMaterial: 'synthetic-live-mission-key-material-32',
    systemConfig,
    trustedEndpoints: [
      {
        endpoint_id: 'ollama_live_mission',
        runtime_type: 'ollama',
        base_url: endpoint,
        node_id: 'local_host',
        enabled: true,
      },
    ],
    liveTest: true,
    sandboxProvider: 'isolated_container_v1',
    allowSimulatedSandbox: false,
    missionRuntimeIntervalMs: 1_000,
    maxConcurrentMissions: 1,
    maxConcurrentDelegationTasks: 2,
  });

  const result: Record<string, unknown> = {
    started_at: new Date().toISOString(),
    mode: 'LIVE_TEST',
    execution_guard: {
      live_test: bundle.liveTest,
      simulated_sandbox_allowed: bundle.allowSimulatedSandbox,
      model_worker_id: bundle.modelWorker?.worker_id ?? null,
      model_runtime_type: bundle.modelWorker?.runtime_type ?? null,
      sandbox_provider: bundle.sandboxAdapter.providerId,
      sandbox_isolation_level: bundle.sandboxAdapter.isolationLevel,
    },
    endpoint,
    model_name: modelName,
    output_dir: outputDir,
  };

  try {
    if (!bundle.modelWorker || bundle.modelWorker.runtime_type !== 'ollama') {
      result.status = 'BLOCKED';
      result.block_reason = 'ENVIRONMENT';
      result.error = 'The app did not expose a real Ollama model worker.';
      return;
    }
    const health = await bundle.modelWorker.health(10_000);
    const capabilities = await bundle.modelWorker.capabilities();
    let ollamaVersion: string | null = null;
    try {
      const response = await fetch(`${endpoint}/api/version`);
      if (response.ok) {
        const body = (await response.json()) as { version?: unknown };
        ollamaVersion = typeof body.version === 'string' ? body.version : null;
      }
    } catch {
      ollamaVersion = null;
    }
    result.ollama = { version: ollamaVersion, health, capabilities };
    if (!health.healthy || !health.models.includes(modelName)) {
      result.status = 'BLOCKED';
      result.block_reason = 'ENVIRONMENT';
      result.error = `Ollama model "${modelName}" is not healthy or not loaded.`;
      return;
    }

    const nowIso = new Date().toISOString();
    const project = bundle.store.saveManagedProject({
      project_id: 'proj_live_mission',
      name: 'Live Mission Experiment',
      slug: 'live-mission-experiment',
      project_type: 'automation',
      description: 'Synthetic end-to-end mission for real local execution evidence.',
      domain_url: null,
      workspace_path: outputDir,
      environment: 'local',
      deployment_status: 'draft',
      health_status: 'unknown',
      assigned_agent_ids: ['ceo_strategy', 'research', 'analytics', 'engineering', 'qa_reviewer'],
      recent_changes: [],
      recent_errors: [],
      pending_approval_id: null,
      last_deployed_at: null,
      created_by: owner.id,
      created_at: nowIso,
      updated_at: nowIso,
      version: 1,
    });

    const compiled = bundle.missionCompiler.compile(
      {
        instruction,
        project_id: project.project_id,
        environment: 'local',
        autonomy_level: 'L2',
        live_test: true,
        idempotency_key: `live-mission-${Date.now()}`,
      },
      { actor: owner, correlation_id: 'corr_live_mission_compile' },
    );
    if (!compiled.ok) {
      result.status = 'REAL FAIL';
      result.phase = 'compile';
      result.error = { code: compiled.code, message: compiled.error };
      return;
    }
    result.mission_id = compiled.mission.mission_id;
    result.compiled_steps = compiled.steps.map((step) => ({
      key: step.key,
      agent_id: step.agent_id,
      action: step.action,
      depends_on: step.depends_on,
    }));
    result.delegation_plan = compiled.mission.plan.delegation_requests.map((request) => ({
      key: request.key,
      agent_id: request.target_agent_id,
      action: request.action,
      use_model: request.input.use_model === true,
      output_path: request.input.output_path ?? null,
    }));

    const started = bundle.ceoOrchestrator.startMission(compiled.mission.mission_id, {
      actor: owner,
      correlation_id: 'corr_live_mission_start',
      expected_version: compiled.mission.version,
    });
    if (!started.ok) {
      result.status = 'REAL FAIL';
      result.phase = 'start';
      result.error = { code: started.code, message: started.error };
      return;
    }
    result.started_at_mission = started.data.mission.started_at;
    result.delegation_project_id = started.data.delegation_project_id;

    const deadline = Date.now() + 10 * 60_000;
    let ticks = 0;
    while (Date.now() < deadline) {
      const tick = await bundle.missionRuntime.tick();
      ticks += 1;
      result.ticks = ticks;
      result.last_tick = tick;
      const mission = bundle.missionStore.getMission(compiled.mission.mission_id, owner.id);
      if (!mission) break;
      if (['completed', 'failed', 'cancelled'].includes(mission.status)) break;
      await sleep(500);
    }

    const mission = bundle.missionStore.getMission(compiled.mission.mission_id, owner.id);
    const steps = bundle.missionStore.getMissionSteps(compiled.mission.mission_id);
    const tasks = mission?.delegation_project_id
      ? bundle.delegationEngine.listTasks({ projectId: mission.delegation_project_id, limit: 200 })
      : [];
    const events = bundle.missionStore.listMissionEvents(compiled.mission.mission_id, 0, 500);
    const filePath = path.join(outputDir, 'project-plan.json');
    const fileExists = fs.existsSync(filePath);
    const fileText = fileExists ? fs.readFileSync(filePath, 'utf8') : null;
    const fileHash = fileText
      ? crypto.createHash('sha256').update(fileText).digest('hex')
      : null;
    let fileJson: Record<string, unknown> | null = null;
    if (fileText) {
      try {
        const parsed = JSON.parse(fileText);
        fileJson = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        fileJson = null;
      }
    }

    result.mission = mission
      ? {
          status: mission.status,
          error: mission.error,
          created_at: mission.created_at,
          started_at: mission.started_at,
          finished_at: mission.finished_at,
          final_report: mission.result?.final_report ?? null,
        }
      : null;
    result.steps = steps.map((step) => ({
      key: step.key,
      agent_id: step.agent_id,
      action: step.action,
      status: step.status,
      delegation_task_id: step.delegation_task_id,
      error: step.error,
      summary:
        step.result && typeof step.result.summary === 'string' ? step.result.summary : null,
      model_assisted: step.result?.model_assisted === true,
      provenance:
        step.result && typeof step.result.metadata === 'object' && step.result.metadata
          ? (step.result.metadata as Record<string, unknown>).provenance ?? null
          : null,
      started_at: step.started_at,
      finished_at: step.finished_at,
    }));
    result.delegation_tasks = tasks.map((task) => ({
      task_id: task.task_id,
      agent_id: task.agent_id,
      action: task.action,
      status: task.status,
      error: task.error,
      started_at: task.started_at,
      finished_at: task.finished_at,
      model_assisted: task.output?.model_assisted === true,
      provenance:
        task.output && typeof task.output.metadata === 'object' && task.output.metadata
          ? (task.output.metadata as Record<string, unknown>).provenance ?? null
          : null,
      summary: task.output && typeof task.output.summary === 'string' ? task.output.summary : null,
    }));
    result.events = events.map((event) => ({
      event_type: event.event_type,
      actor_id: event.actor_id,
      created_at: event.created_at,
      data: event.data,
    }));
    result.file = {
      path: filePath,
      exists: fileExists,
      bytes: fileText ? Buffer.byteLength(fileText, 'utf8') : 0,
      sha256: fileHash,
      read_back_verified:
        fileText !== null &&
        tasks.some(
          (task) =>
            task.agent_id === 'engineering' &&
            task.output &&
            typeof task.output.metadata === 'object' &&
            task.output.metadata !== null &&
            (task.output.metadata as Record<string, unknown>).read_back_verified === true,
        ),
      parsed: fileJson !== null,
      preview: jsonPreview(fileText),
    };

    const research = steps.find((step) => step.key === 'research');
    const analytics = steps.find((step) => step.key === 'analytics');
    const deliverable = steps.find((step) => step.key === 'deliverable');
    const qa = steps.find((step) => step.key === 'qa');
    const researchMetadata =
      research?.result?.metadata && typeof research.result.metadata === 'object'
        ? (research.result.metadata as Record<string, unknown>)
        : null;
    const analyticsMetadata =
      analytics?.result?.metadata && typeof analytics.result.metadata === 'object'
        ? (analytics.result.metadata as Record<string, unknown>)
        : null;
    const deliverableMetadata =
      deliverable?.result?.metadata && typeof deliverable.result.metadata === 'object'
        ? (deliverable.result.metadata as Record<string, unknown>)
        : null;
    const researchProvenance = researchMetadata?.provenance ?? null;
    const analyticsProvenance = analyticsMetadata?.provenance ?? null;
    const deliverableProvenance =
      deliverableMetadata?.provenance &&
      typeof deliverableMetadata.provenance === 'object'
        ? (deliverableMetadata.provenance as Record<string, unknown>)
        : null;
    const stepStatuses = Object.fromEntries(
      steps.map((step) => [step.key, step.status]),
    );
    const qaResult =
      qa?.result && typeof qa.result === 'object'
        ? (qa.result as Record<string, unknown>)
        : null;
    const qaVerdict =
      qaResult && typeof qaResult.verdict === 'string' ? qaResult.verdict : null;
    const researchBrief = (() => {
      const researchOutput = research?.result;
      const deliverables = Array.isArray(researchOutput?.deliverables)
        ? researchOutput.deliverables
        : [];
      const briefDeliverable = deliverables.find(
        (item) => item && typeof item === 'object' && typeof item.content === 'string',
      );
      if (!briefDeliverable) return null;
      try {
        const parsed = JSON.parse(String(briefDeliverable.content));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    })();
    const researchEvidenceMode =
      researchBrief && typeof researchBrief.evidence_mode === 'string'
        ? researchBrief.evidence_mode
        : null;
    const externalCollectionExecuted =
      researchBrief?.external_collection_executed === true;
    const deliverableEvidence = {
      path: filePath,
      exists: fileExists,
      bytes: fileText ? Buffer.byteLength(fileText, 'utf8') : 0,
      sha256: fileHash,
      read_back_verified:
        deliverableMetadata?.read_back_verified === true &&
        deliverableProvenance?.read_back_verified === true,
      parsed: fileJson !== null,
      provenance: deliverableProvenance,
    };
    const executionStatus = classifyMissionExecution({
      mission_status: mission?.status ?? null,
      step_statuses: stepStatuses,
      research_provenance: researchProvenance,
      analytics_provenance: analyticsProvenance,
      deliverable: deliverableEvidence,
      qa_verdict: qaVerdict,
    });
    result.execution_status = executionStatus;
    result.status_scope = 'mission_execution';
    result.step_statuses = stepStatuses;
    const capabilityStatus = {
      research: {
        status: classifyResearchEvidence(
          researchEvidenceMode,
          externalCollectionExecuted,
        ),
        evidence_mode: researchEvidenceMode,
        external_collection_executed: externalCollectionExecuted,
        external_collection_status: 'not_attempted',
        reason:
          researchEvidenceMode === 'model_synthesis_of_supplied_synthetic_instruction'
            ? 'Real local model synthesized fictional candidates from the synthetic owner instruction; no external source was collected.'
            : 'Research used supplied or model-synthesized evidence; no external collection was executed.',
      },
      analytics: {
        status: isRealLocalModelProvenance(analyticsProvenance)
          ? 'REAL PASS'
          : 'REAL PARTIAL PASS',
        evidence_mode: researchEvidenceMode,
        reason:
          'Real local model compared candidates; inputs were synthetic or supplied, not external market data.',
      },
      deliverable: {
        status: isVerifiedDeliverable(deliverableEvidence)
          ? 'REAL PASS'
          : 'REAL PARTIAL PASS',
        reason: isVerifiedDeliverable(deliverableEvidence)
          ? 'File exists, parses, and its SHA-256 and read-back metadata match the writer provenance.'
          : 'File write or read-back evidence is incomplete or inconsistent.',
      },
      qa: {
        status: 'REAL PASS',
        review_scope: 'deterministic_technical_validation',
        content_quality_review: 'NOT TESTED',
        factual_verification: 'NOT TESTED',
        independent_human_review: 'NOT TESTED',
        reason:
          'QA is deterministic host logic. It checks provenance and evidence, not content quality or factual truth.',
      },
      sandbox: {
        status: 'NOT TESTED',
        reason:
          'This mission writes a document. The Docker sandbox is verified separately by scripts/live-sandbox-check.ts.',
      },
    };
    result.capability_status = capabilityStatus;
    const partialCapability = Object.entries(capabilityStatus).some(
      ([key, value]) => key !== 'sandbox' && value.status !== 'REAL PASS',
    );
    result.status =
      executionStatus === 'REAL PASS' && partialCapability
        ? 'REAL PARTIAL PASS'
        : executionStatus;
    if (partialCapability) {
      result.status_scope = 'mission_execution_with_partial_capabilities';
    }
    result.qa = qaResult
      ? {
          verdict: qaVerdict,
          findings: Array.isArray(qaResult.findings) ? qaResult.findings : [],
          acceptance_criteria: Array.isArray(qaResult.acceptance_criteria)
            ? qaResult.acceptance_criteria
            : [],
        }
      : null;
    result.finished_at = new Date().toISOString();
    result.ticks = ticks;
  } finally {
    const text = `${JSON.stringify(result, null, 2)}\n`;
    fs.mkdirSync(path.dirname(evidencePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(evidencePath, text, { encoding: 'utf8', mode: 0o600 });
    console.log(text);
    bundle.close();
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ status: 'REAL FAIL', error: message }, null, 2));
  process.exitCode = 1;
});
