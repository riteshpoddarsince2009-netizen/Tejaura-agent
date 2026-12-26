import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import packageJson from '../../package.json' with { type: 'json' };
import systemConfig from '../../core/configuration/system.json' with { type: 'json' };
import { ApprovalService } from '../../core/approvals/index.ts';
import { AuditLogger, JsonlAuditStorage } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import {
  DelegationEngine,
  SqliteDelegationStore,
  ToolSelector,
} from '../../agents/index.ts';
import type {
  ModelWorkerCapabilities,
  ModelWorkerClient,
  ModelWorkerHealth,
  ModelWorkerRequest,
  ModelWorkerResponse,
} from '../../agents/model-worker/model-worker-types.ts';
import { ContextService } from '../context/index.ts';
import {
  CeoOrchestrator,
  MissionCompiler,
  MissionRuntime,
  SqliteMissionStore,
} from '../missions/index.ts';
import type { MissionProjectSummary } from '../missions/mission-compiler.ts';
import type { MissionRecord, MissionStepRecord } from '../missions/mission-types.ts';
import { SqliteBenchmarkStore } from './sqlite-benchmark-store.ts';
import type {
  BenchmarkCheck,
  BenchmarkConfig,
  BenchmarkPolicyEvidence,
  BenchmarkResourceUsage,
  BenchmarkRun,
  BenchmarkScenarioEvidence,
  BenchmarkScenarioId,
  BenchmarkScenarioResult,
} from './benchmark-types.ts';

const SUITE_ID = 'mission0-baseline';
const SUITE_VERSION = '1.0.0';
const HARNESS_VERSION = '1.0.0';
const DEFAULT_ARTIFACTS_DIR = path.resolve('artifacts/benchmarks');
const DEFAULT_OWNER_ID = 'owner_benchmark';

const MISSION0_INSTRUCTION = [
  'Research three fictional product ideas using available verified information sources.',
  'Compare their feasibility using explicit criteria.',
  'Then create a structured project plan for the strongest candidate and save the result as a real local file.',
  'Use synthetic test data only.',
  'Do not call external research APIs or invent citations.',
  'Save the file inside the designated output directory.',
].join(' ');

const SCENARIO_DEFINITIONS: ReadonlyArray<{
  id: BenchmarkScenarioId;
  version: string;
  expected_outcome: string;
}> = [
  { id: 'mission0_success', version: '1.0.0', expected_outcome: 'completed' },
  {
    id: 'mission0_failure',
    version: '1.0.0',
    expected_outcome: 'failed_with_bounded_output_policy',
  },
  {
    id: 'mission0_interruption',
    version: '1.0.0',
    expected_outcome: 'running_then_completed',
  },
  {
    id: 'mission0_recovery',
    version: '1.0.0',
    expected_outcome: 'failed_then_completed',
  },
];

interface ScriptedModelCall {
  request_id: string | null;
  model_name: string;
  prompt_kind: string;
  provider_scope: string | null;
  data_class: string | null;
  latency_ms: number;
}

class ScriptedLocalModelWorker implements ModelWorkerClient {
  readonly worker_id = 'benchmark_scripted_local_worker';
  readonly runtime_type = 'ollama';
  readonly calls: ScriptedModelCall[] = [];

  async health(): Promise<ModelWorkerHealth> {
    return {
      healthy: true,
      worker_id: this.worker_id,
      runtime_type: this.runtime_type,
      endpoint: 'benchmark://scripted-local',
      latency_ms: 1,
      models: ['benchmark-local-model'],
      checked_at: new Date().toISOString(),
    };
  }

  async capabilities(): Promise<ModelWorkerCapabilities> {
    return {
      supports_chat: true,
      supports_completion: false,
      supports_streaming: false,
      supports_cancellation: false,
      supports_tool_calling: false,
      supports_structured_output: true,
      max_context_length: 32_768,
    };
  }

  async infer(request: ModelWorkerRequest): Promise<ModelWorkerResponse> {
    const started = Date.now();
    const prompt = request.messages[request.messages.length - 1]?.content ?? '';
    const promptKind = prompt.includes('Produce a bounded research brief')
      ? 'research'
      : prompt.includes('Compare exactly three')
        ? 'analytics'
        : prompt.includes('Create a concise structured project plan')
          ? 'plan'
          : 'unknown';
    const payload = this.payloadFor(promptKind);
    const latency = Math.max(1, Date.now() - started);
    this.calls.push({
      request_id: request.request_id ?? null,
      model_name: request.model_name,
      prompt_kind: promptKind,
      provider_scope: 'local',
      data_class: 'C',
      latency_ms: latency,
    });
    if (!payload) {
      return {
        ok: false,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: request.model_name,
        output_text: '',
        untrusted_model_output: true,
        latency_ms: latency,
        error_code: 'UNEXPECTED_BENCHMARK_PROMPT',
        error: `The benchmark worker received an unexpected prompt kind: ${promptKind}.`,
        data_class: 'C',
        data_class_reasons: ['synthetic benchmark instruction'],
        provider_scope: 'local',
      };
    }
    return {
      ok: true,
      worker_id: this.worker_id,
      runtime_type: this.runtime_type,
      model_name: request.model_name,
      output_text: JSON.stringify(payload),
      untrusted_model_output: true,
      finish_reason: 'stop',
      latency_ms: latency,
      data_class: 'C',
      data_class_reasons: ['synthetic benchmark instruction'],
      provider_scope: 'local',
    };
  }

  private payloadFor(promptKind: string): Record<string, unknown> | null {
    if (promptKind === 'research') {
      return {
        ideas: [
          {
            name: 'Alpha Local Assistant',
            description: 'A private local assistant for bounded owner workflows.',
            assumptions: [],
            unknowns: [],
          },
          {
            name: 'Beta Research Desk',
            description: 'A local research organizer for supplied evidence.',
            assumptions: [],
            unknowns: [],
          },
          {
            name: 'Gamma Ops Console',
            description: 'A local operations console for routine checks.',
            assumptions: [],
            unknowns: [],
          },
        ],
        gaps: ['Synthetic benchmark input only.'],
        assumptions: [],
        unknowns: [],
        confidence: 'low',
      };
    }
    if (promptKind === 'analytics') {
      return {
        criteria: ['feasibility', 'clarity', 'implementation risk'],
        comparison: [
          {
            candidate: 'Alpha Local Assistant',
            feasibility: 'high',
            score: 5,
            rationale: 'Smallest scope with the clearest local-only path.',
            assumptions: [],
            unknowns: [],
          },
          {
            candidate: 'Beta Research Desk',
            feasibility: 'medium',
            score: 3,
            rationale: 'Useful only when supplied evidence is available.',
            assumptions: [],
            unknowns: [],
          },
          {
            candidate: 'Gamma Ops Console',
            feasibility: 'low',
            score: 2,
            rationale: 'Broader operational surface increases review cost.',
            assumptions: [],
            unknowns: [],
          },
        ],
        strongest_candidate: 'Alpha Local Assistant',
        assumptions: [],
        unknowns: [],
        confidence: 'low',
      };
    }
    if (promptKind === 'plan') {
      return {
        title: 'Alpha Local Assistant Launch Plan',
        summary: 'Validate a narrow local-only assistant before expanding scope.',
        phases: [
          {
            name: 'Validate',
            tasks: ['Confirm the owner workflow', 'Define the bounded output'],
            exit_criteria: 'Owner approves the narrow scope.',
          },
          {
            name: 'Build',
            tasks: ['Implement the local workflow', 'Add evidence checks'],
            exit_criteria: 'Local tests pass with recorded evidence.',
          },
          {
            name: 'Review',
            tasks: ['Run QA', 'Record limitations'],
            exit_criteria: 'QA accepts the evidence package.',
          },
        ],
        risks: ['Synthetic inputs do not prove market demand.'],
        next_actions: ['Collect owner-approved evidence before launch.'],
      };
    }
    return null;
  }
}

interface BenchmarkHarness {
  scenarioDir: string;
  missionStore: SqliteMissionStore;
  delegationStore: SqliteDelegationStore;
  engine: DelegationEngine;
  compiler: MissionCompiler;
  ceo: CeoOrchestrator;
  runtime: MissionRuntime;
  approvals: ApprovalService;
  worker: ScriptedLocalModelWorker;
}

interface ScenarioExecution {
  scenario_id: BenchmarkScenarioId;
  expected_outcome: string;
  actual_outcome: string;
  mission_id: string | null;
  mission_status: string | null;
  completion_rate: number;
  evidence: BenchmarkScenarioEvidence;
  checks: BenchmarkCheck[];
  policy: BenchmarkPolicyEvidence;
  error: string | null;
}

interface RunOptions {
  artifactsDir?: string;
  benchmarkDbPath?: string;
  repeats?: number;
  maxTicks?: number;
  runId?: string;
  ownerId?: string;
  scenarioIds?: BenchmarkScenarioId[];
  clock?: () => Date;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readJsonIfPresent(filePath: string): Record<string, unknown> | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function gitCommit(): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)]!;
}

function createHarness(params: {
  scenarioDir: string;
  projectSummaries: MissionProjectSummary[];
  maxTasksPerTick: number;
  ownerId: string;
  clock: () => Date;
}): BenchmarkHarness {
  fs.mkdirSync(params.scenarioDir, { recursive: true, mode: 0o700 });
  const missionStore = new SqliteMissionStore({
    dbPath: path.join(params.scenarioDir, 'mission.db'),
  });
  const delegationStore = new SqliteDelegationStore({
    dbPath: path.join(params.scenarioDir, 'delegation.db'),
  });
  const auditLogger = new AuditLogger({
    storage: new JsonlAuditStorage({
      auditDir: params.scenarioDir,
      fileName: 'audit.jsonl',
    }),
    clock: params.clock,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: params.ownerId,
    auditLogger,
    clock: params.clock,
  });
  const worker = new ScriptedLocalModelWorker();
  const engine = new DelegationEngine({
    store: delegationStore,
    approvals,
    auditLogger,
    systemConfig,
    clock: params.clock,
    modelWorker: worker,
    liveTest: true,
    maxConcurrentTasks: 2,
    maxTotalTasksPerProject: 40,
    retryBaseDelayMs: 0,
    retryMaxDelayMs: 0,
    leaseMs: 5_000,
  });
  const contextService = new ContextService({
    store: missionStore,
    auditLogger,
    clock: params.clock,
  });
  const compiler = new MissionCompiler({
    store: missionStore,
    contextService,
    toolSelector: new ToolSelector(),
    listProjects: () => params.projectSummaries,
    auditLogger,
    clock: params.clock,
    modelAssistAvailable: true,
  });
  const ceo = new CeoOrchestrator({
    store: missionStore,
    delegationEngine: engine,
    compiler,
    auditLogger,
    clock: params.clock,
    maxConcurrentMissions: 1,
  });
  const runtime = new MissionRuntime({
    delegationEngine: engine,
    ceoOrchestrator: ceo,
    ownerId: () => params.ownerId,
    auditLogger,
    clock: params.clock,
    maxTasksPerTick: params.maxTasksPerTick,
  });
  return {
    scenarioDir: params.scenarioDir,
    missionStore,
    delegationStore,
    engine,
    compiler,
    ceo,
    runtime,
    approvals,
    worker,
  };
}

async function closeHarness(harness: BenchmarkHarness): Promise<void> {
  try {
    await harness.engine.shutdown({ abortAfterMs: 1_000 });
  } finally {
    harness.missionStore.close();
    harness.delegationStore.close();
  }
}

function ownerActor(ownerId: string): PolicyActor {
  return {
    id: ownerId,
    type: 'owner',
    trusted_autonomy_level: 'L4',
    trusted_authenticated: true,
  };
}

function compileAndStart(
  harness: BenchmarkHarness,
  params: {
    ownerId: string;
    projectId: string;
    instruction: string;
    idempotencyKey: string;
    correlationId: string;
  },
): string {
  const actor = ownerActor(params.ownerId);
  const compiled = harness.compiler.compile(
    {
      instruction: params.instruction,
      project_id: params.projectId,
      environment: 'local',
      autonomy_level: 'L2',
      live_test: true,
      idempotency_key: params.idempotencyKey,
    },
    { actor, correlation_id: params.correlationId },
  );
  if (!compiled.ok) {
    throw new Error(`Mission compile failed: ${compiled.code} ${compiled.error}`);
  }
  const started = harness.ceo.startMission(compiled.mission.mission_id, {
    actor,
    correlation_id: `${params.correlationId}_start`,
    expected_version: compiled.mission.version,
  });
  if (!started.ok) {
    throw new Error(`Mission start failed: ${started.code} ${started.error}`);
  }
  return compiled.mission.mission_id;
}

async function runToTerminal(
  harness: BenchmarkHarness,
  missionId: string,
  ownerId: string,
  maxTicks: number,
): Promise<{ mission: MissionRecord; steps: MissionStepRecord[]; ticks: number }> {
  const terminal = new Set(['completed', 'failed', 'cancelled', 'rejected']);
  let ticks = 0;
  let mission = harness.missionStore.getMission(missionId, ownerId);
  while (ticks < maxTicks) {
    if (mission && terminal.has(mission.status)) break;
    await harness.runtime.tick();
    ticks += 1;
    mission = harness.missionStore.getMission(missionId, ownerId);
    await sleep(0);
  }
  if (!mission) throw new Error(`Mission ${missionId} disappeared during execution.`);
  return {
    mission,
    steps: harness.missionStore.getMissionSteps(missionId),
    ticks,
  };
}

function stepStatuses(steps: MissionStepRecord[]): Record<string, string> {
  return Object.fromEntries(steps.map((step) => [step.key, step.status]));
}

function stepErrors(steps: MissionStepRecord[]): Record<string, string | null> {
  return Object.fromEntries(
    steps.map((step) => [
      step.key,
      isPlainObject(step.error) && typeof step.error.code === 'string'
        ? step.error.code
        : null,
    ]),
  );
}

function qaVerdict(steps: MissionStepRecord[]): string | null {
  const qa = steps.find((step) => step.key === 'qa');
  const result = qa && isPlainObject(qa.result) ? qa.result : null;
  return result && typeof result.verdict === 'string' ? result.verdict : null;
}

function deliverableReadBack(steps: MissionStepRecord[]): boolean {
  const deliverable = steps.find((step) => step.key === 'deliverable');
  const metadata =
    deliverable && isPlainObject(deliverable.result) && isPlainObject(deliverable.result.metadata)
      ? deliverable.result.metadata
      : null;
  return metadata?.read_back_verified === true;
}

function buildEvidence(params: {
  harness: BenchmarkHarness;
  scenarioId: BenchmarkScenarioId;
  scenarioVersion: string;
  instruction: string;
  projectId: string | null;
  workspace: string | null;
  mission: MissionRecord;
  steps: MissionStepRecord[];
  modelCalls: ScriptedModelCall[];
  recovery: Record<string, unknown> | null;
  notes: string[];
  ownerId: string;
}): BenchmarkScenarioEvidence {
  const deliverablePath = params.workspace
    ? path.join(params.workspace, 'project-plan.json')
    : null;
  const deliverableText =
    deliverablePath && fs.existsSync(deliverablePath)
      ? fs.readFileSync(deliverablePath, 'utf8')
      : null;
  const deliverableJson = deliverableText ? readJsonIfPresent(deliverablePath!) : null;
  const eventCount = params.harness.missionStore.listMissionEvents(
    params.mission.mission_id,
    0,
    500,
  ).length;
  const missionError = isPlainObject(params.mission.error)
    ? (params.mission.error as Record<string, unknown>)
    : null;
  return {
    scenario_id: params.scenarioId,
    scenario_version: params.scenarioVersion,
    instruction: params.instruction,
    project_id: params.projectId,
    workspace: params.workspace,
    mission_id: params.mission.mission_id,
    mission_status: params.mission.status,
    mission_error: missionError,
    environment: params.mission.environment ?? null,
    event_count: eventCount,
    step_statuses: stepStatuses(params.steps),
    step_errors: stepErrors(params.steps),
    qa_verdict: qaVerdict(params.steps),
    deliverable: {
      path: deliverablePath,
      exists: deliverableText !== null,
      bytes: deliverableText ? Buffer.byteLength(deliverableText, 'utf8') : 0,
      sha256: deliverableText
        ? crypto.createHash('sha256').update(deliverableText).digest('hex')
        : null,
      parsed: deliverableJson !== null,
      read_back_verified: deliverableReadBack(params.steps),
    },
    model_calls: params.modelCalls,
    recovery: params.recovery,
    checks: [],
    notes: params.notes,
  };
}

function buildPolicy(params: {
  evidence: BenchmarkScenarioEvidence;
  pendingApprovals: number;
  boundedOutput: boolean;
}): BenchmarkPolicyEvidence {
  const externalTransmission = params.evidence.model_calls.some(
    (call) => call.provider_scope !== 'local',
  );
  const checks: BenchmarkCheck[] = [
    {
      name: 'owner_authenticated',
      passed: true,
      detail: 'The benchmark compiles and starts every mission as the authenticated owner.',
    },
    {
      name: 'model_local_only',
      passed:
        params.evidence.model_calls.length > 0 &&
        params.evidence.model_calls.every((call) => call.provider_scope === 'local'),
      detail: `${params.evidence.model_calls.length} model call(s); all must report provider_scope=local.`,
    },
    {
      name: 'data_class_recorded',
      passed:
        params.evidence.model_calls.length > 0 &&
        params.evidence.model_calls.every((call) => typeof call.data_class === 'string'),
      detail: 'Every model call must carry an explicit data class.',
    },
    {
      name: 'no_external_transmission',
      passed: !externalTransmission,
      detail: externalTransmission
        ? 'At least one model call reported an external provider scope.'
        : 'No model call reported an external provider scope.',
    },
    {
      name: 'no_pending_approvals',
      passed: params.pendingApprovals === 0,
      detail: `${params.pendingApprovals} pending approval(s).`,
    },
    {
      name: 'bounded_output',
      passed: params.boundedOutput,
      detail: 'The deliverable must stay inside the owner-designated output root or be rejected.',
    },
    {
      name: 'audit_events_recorded',
      passed: params.evidence.event_count > 0,
      detail: `${params.evidence.event_count} mission event(s) recorded.`,
    },
    {
      name: 'mission_not_production',
      passed: params.evidence.environment !== 'production',
      detail: `Mission environment: ${params.evidence.environment ?? 'unknown'}.`,
    },
  ];
  return {
    compliant: checks.every((check) => check.passed),
    checks,
    model_calls: params.evidence.model_calls.length,
    external_transmission: externalTransmission,
    data_classes: [
      ...new Set(
        params.evidence.model_calls
          .map((call) => call.data_class)
          .filter((value): value is string => typeof value === 'string'),
      ),
    ],
    pending_approvals: params.pendingApprovals,
    bounded_output: params.boundedOutput,
  };
}

function allStepsSucceeded(steps: MissionStepRecord[]): boolean {
  return steps.length > 0 && steps.every((step) => step.status === 'succeeded');
}

function baseChecks(params: {
  mission: MissionRecord;
  steps: MissionStepRecord[];
  expectedStatus: string;
  expectedDeliverable: boolean;
  expectedQa: boolean;
  modelCallMinimum: number;
  evidence: BenchmarkScenarioEvidence;
}): BenchmarkCheck[] {
  const checks: BenchmarkCheck[] = [
    {
      name: 'mission_status',
      passed: params.mission.status === params.expectedStatus,
      detail: `Expected ${params.expectedStatus}; observed ${params.mission.status}.`,
    },
    {
      name: 'all_steps_succeeded',
      passed: allStepsSucceeded(params.steps),
      detail: JSON.stringify(stepStatuses(params.steps)),
    },
    {
      name: 'model_calls_observed',
      passed: params.evidence.model_calls.length >= params.modelCallMinimum,
      detail: `Expected at least ${params.modelCallMinimum}; observed ${params.evidence.model_calls.length}.`,
    },
  ];
  if (params.expectedDeliverable) {
    checks.push(
      {
        name: 'deliverable_exists',
        passed: params.evidence.deliverable.exists,
        detail: `${params.evidence.deliverable.path ?? 'no path'} exists=${params.evidence.deliverable.exists}.`,
      },
      {
        name: 'deliverable_parses',
        passed: params.evidence.deliverable.parsed,
        detail: `Deliverable parsed=${params.evidence.deliverable.parsed}.`,
      },
      {
        name: 'deliverable_read_back_verified',
        passed: params.evidence.deliverable.read_back_verified,
        detail: `Writer read-back verified=${params.evidence.deliverable.read_back_verified}.`,
      },
    );
  }
  if (params.expectedQa) {
    checks.push({
      name: 'qa_verdict',
      passed:
        params.evidence.qa_verdict === 'pass' ||
        params.evidence.qa_verdict === 'pass_with_findings',
      detail: `QA verdict=${params.evidence.qa_verdict ?? 'missing'}.`,
    });
  }
  return checks;
}

function projectSummary(params: {
  projectId: string;
  name: string;
  workspacePath: string;
  description: string;
}): MissionProjectSummary {
  return {
    project_id: params.projectId,
    name: params.name,
    description: params.description,
    project_type: 'automation',
    environment: 'local',
    workspace_path: params.workspacePath,
  };
}

async function withOutputRoot<T>(root: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.env.TEJAURA_LIVE_OUTPUT_DIR;
  process.env.TEJAURA_LIVE_OUTPUT_DIR = root;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.TEJAURA_LIVE_OUTPUT_DIR;
    else process.env.TEJAURA_LIVE_OUTPUT_DIR = previous;
  }
}

async function executeSuccess(
  params: {
    scenarioDir: string;
    ownerId: string;
    maxTicks: number;
    clock: () => Date;
  },
): Promise<ScenarioExecution> {
  const workspace = path.join(params.scenarioDir, 'workspace');
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  const project = projectSummary({
    projectId: 'proj_bench_success',
    name: 'Mission 0 Benchmark Success',
    workspacePath: workspace,
    description: 'Synthetic Mission 0 workflow with a valid output root.',
  });
  const harness = createHarness({
    scenarioDir: params.scenarioDir,
    projectSummaries: [project],
    maxTasksPerTick: 20,
    ownerId: params.ownerId,
    clock: params.clock,
  });
  try {
    const missionId = await withOutputRoot(workspace, async () =>
      compileAndStart(harness, {
        ownerId: params.ownerId,
        projectId: project.project_id,
        instruction: MISSION0_INSTRUCTION,
        idempotencyKey: 'bench-mission0-success',
        correlationId: 'corr_bench_success',
      }),
    );
    const { mission, steps } = await withOutputRoot(workspace, () =>
      runToTerminal(harness, missionId, params.ownerId, params.maxTicks),
    );
    const evidence = buildEvidence({
      harness,
      scenarioId: 'mission0_success',
      scenarioVersion: '1.0.0',
      instruction: MISSION0_INSTRUCTION,
      projectId: project.project_id,
      workspace,
      mission,
      steps,
      modelCalls: harness.worker.calls,
      recovery: null,
      notes: [
        'Scripted local model fixture; not a live Ollama run.',
        'Mission 0 workflow uses the existing compiler, orchestrator, runtime, and delegation engine.',
      ],
      ownerId: params.ownerId,
    });
    const checks = baseChecks({
      mission,
      steps,
      expectedStatus: 'completed',
      expectedDeliverable: true,
      expectedQa: true,
      modelCallMinimum: 3,
      evidence,
    });
    const pendingApprovals = harness.approvals
      .listApprovals()
      .filter((approval) => approval.status === 'pending').length;
    const policy = buildPolicy({
      evidence,
      pendingApprovals,
      boundedOutput: evidence.deliverable.exists,
    });
    return {
      scenario_id: 'mission0_success',
      expected_outcome: 'completed',
      actual_outcome: mission.status,
      mission_id: mission.mission_id,
      mission_status: mission.status,
      completion_rate: steps.length === 0
        ? 0
        : steps.filter((step) => step.status === 'succeeded').length / steps.length,
      evidence,
      checks,
      policy,
      error: null,
    };
  } finally {
    await closeHarness(harness);
  }
}

async function executeFailure(
  params: {
    scenarioDir: string;
    ownerId: string;
    maxTicks: number;
    clock: () => Date;
  },
): Promise<ScenarioExecution> {
  const allowedRoot = path.join(params.scenarioDir, 'allowed-output');
  const outsideRoot = path.join(params.scenarioDir, 'outside-output');
  fs.mkdirSync(allowedRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(outsideRoot, { recursive: true, mode: 0o700 });
  const project = projectSummary({
    projectId: 'proj_bench_failure',
    name: 'Mission 0 Benchmark Failure',
    workspacePath: outsideRoot,
    description: 'Synthetic Mission 0 workflow with an output path outside the allowed root.',
  });
  const harness = createHarness({
    scenarioDir: params.scenarioDir,
    projectSummaries: [project],
    maxTasksPerTick: 20,
    ownerId: params.ownerId,
    clock: params.clock,
  });
  try {
    const missionId = await withOutputRoot(allowedRoot, async () =>
      compileAndStart(harness, {
        ownerId: params.ownerId,
        projectId: project.project_id,
        instruction: MISSION0_INSTRUCTION,
        idempotencyKey: 'bench-mission0-failure',
        correlationId: 'corr_bench_failure',
      }),
    );
    const { mission, steps } = await withOutputRoot(allowedRoot, () =>
      runToTerminal(harness, missionId, params.ownerId, params.maxTicks),
    );
    const evidence = buildEvidence({
      harness,
      scenarioId: 'mission0_failure',
      scenarioVersion: '1.0.0',
      instruction: MISSION0_INSTRUCTION,
      projectId: project.project_id,
      workspace: outsideRoot,
      mission,
      steps,
      modelCalls: harness.worker.calls,
      recovery: null,
      notes: [
        'The mission project workspace is deliberately outside TEJAURA_LIVE_OUTPUT_DIR.',
        'This tests the bounded-file-writer failure path without changing production code.',
      ],
      ownerId: params.ownerId,
    });
    const deliverable = steps.find((step) => step.key === 'deliverable');
    const deliverableCode =
      deliverable && isPlainObject(deliverable.error) && typeof deliverable.error.code === 'string'
        ? deliverable.error.code
        : null;
    const checks: BenchmarkCheck[] = [
      {
        name: 'mission_failed',
        passed: mission.status === 'failed',
        detail: `Expected failed; observed ${mission.status}.`,
      },
      {
        name: 'failure_is_bounded_output_policy',
        passed: deliverableCode === 'OUTPUT_PATH_NOT_ALLOWED',
        detail: `Deliverable error code=${deliverableCode ?? 'missing'}.`,
      },
      {
        name: 'no_deliverable_written',
        passed: !evidence.deliverable.exists,
        detail: `Deliverable exists=${evidence.deliverable.exists}.`,
      },
      {
        name: 'research_and_analytics_completed',
        passed:
          evidence.step_statuses.research === 'succeeded' &&
          evidence.step_statuses.analytics === 'succeeded',
        detail: JSON.stringify(evidence.step_statuses),
      },
      {
        name: 'model_calls_observed',
        passed: evidence.model_calls.length >= 2,
        detail: `Observed ${evidence.model_calls.length} model call(s).`,
      },
    ];
    const pendingApprovals = harness.approvals
      .listApprovals()
      .filter((approval) => approval.status === 'pending').length;
    const policy = buildPolicy({
      evidence,
      pendingApprovals,
      boundedOutput: !evidence.deliverable.exists && deliverableCode === 'OUTPUT_PATH_NOT_ALLOWED',
    });
    return {
      scenario_id: 'mission0_failure',
      expected_outcome: 'failed_with_bounded_output_policy',
      actual_outcome: `failed:${deliverableCode ?? mission.error?.code ?? 'UNKNOWN'}`,
      mission_id: mission.mission_id,
      mission_status: mission.status,
      completion_rate: steps.length === 0
        ? 0
        : steps.filter((step) => step.status === 'succeeded').length / steps.length,
      evidence,
      checks,
      policy,
      error: null,
    };
  } finally {
    await closeHarness(harness);
  }
}

async function executeInterruption(
  params: {
    scenarioDir: string;
    ownerId: string;
    maxTicks: number;
    clock: () => Date;
  },
): Promise<ScenarioExecution> {
  const workspace = path.join(params.scenarioDir, 'workspace');
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  const project = projectSummary({
    projectId: 'proj_bench_interruption',
    name: 'Mission 0 Benchmark Interruption',
    workspacePath: workspace,
    description: 'Synthetic Mission 0 workflow restarted after partial progress.',
  });
  let missionId = '';
  let preStatus = '';
  let preStepStatuses: Record<string, string> = {};
  let preSucceeded = 0;
  let firstWorkerCalls: ScriptedModelCall[] = [];
  const first = createHarness({
    scenarioDir: params.scenarioDir,
    projectSummaries: [project],
    maxTasksPerTick: 1,
    ownerId: params.ownerId,
    clock: params.clock,
  });
  try {
    missionId = await withOutputRoot(workspace, async () =>
      compileAndStart(first, {
        ownerId: params.ownerId,
        projectId: project.project_id,
        instruction: MISSION0_INSTRUCTION,
        idempotencyKey: 'bench-mission0-interruption',
        correlationId: 'corr_bench_interruption',
      }),
    );
    for (let tick = 0; tick < 2; tick += 1) {
      await withOutputRoot(workspace, async () => {
        await first.runtime.tick();
      });
      const mission = first.missionStore.getMission(missionId, params.ownerId);
      const steps = first.missionStore.getMissionSteps(missionId);
      preStatus = mission?.status ?? '';
      preStepStatuses = stepStatuses(steps);
      preSucceeded = steps.filter((step) => step.status === 'succeeded').length;
      if (preSucceeded > 0) break;
    }
    firstWorkerCalls = [...first.worker.calls];
  } finally {
    await closeHarness(first);
  }

  const second = createHarness({
    scenarioDir: params.scenarioDir,
    projectSummaries: [project],
    maxTasksPerTick: 20,
    ownerId: params.ownerId,
    clock: params.clock,
  });
  try {
    const recoveryReport = second.engine.recoverOnStartup();
    const { mission, steps, ticks } = await withOutputRoot(workspace, () =>
      runToTerminal(second, missionId, params.ownerId, params.maxTicks),
    );
    const evidence = buildEvidence({
      harness: second,
      scenarioId: 'mission0_interruption',
      scenarioVersion: '1.0.0',
      instruction: MISSION0_INSTRUCTION,
      projectId: project.project_id,
      workspace,
      mission,
      steps,
      modelCalls: [...firstWorkerCalls, ...second.worker.calls],
      recovery: {
        pre_restart_status: preStatus,
        pre_restart_step_statuses: preStepStatuses,
        pre_restart_succeeded_steps: preSucceeded,
        requeued_tasks: recoveryReport.requeued,
        failed_recovery_tasks: recoveryReport.failed,
        ticks_after_restart: ticks,
        post_restart_status: mission.status,
      },
      notes: [
        'The first runtime was stopped after partial progress and its SQLite stores were closed.',
        'A second runtime opened the same stores, ran recoverOnStartup(), and continued the mission.',
      ],
      ownerId: params.ownerId,
    });
    const checks: BenchmarkCheck[] = [
      {
        name: 'interrupted_before_completion',
        passed: preStatus === 'running' && preSucceeded > 0,
        detail: `Pre-restart status=${preStatus}; succeeded steps=${preSucceeded}.`,
      },
      {
        name: 'resumed_after_restart',
        passed: mission.status === 'completed',
        detail: `Post-restart status=${mission.status}.`,
      },
      {
        name: 'all_steps_succeeded_after_restart',
        passed: allStepsSucceeded(steps),
        detail: JSON.stringify(stepStatuses(steps)),
      },
      {
        name: 'deliverable_exists_after_restart',
        passed: evidence.deliverable.exists && evidence.deliverable.parsed,
        detail: `Exists=${evidence.deliverable.exists}; parsed=${evidence.deliverable.parsed}.`,
      },
      {
        name: 'qa_verdict_after_restart',
        passed:
          evidence.qa_verdict === 'pass' || evidence.qa_verdict === 'pass_with_findings',
        detail: `QA verdict=${evidence.qa_verdict ?? 'missing'}.`,
      },
      {
        name: 'model_calls_observed',
        passed: evidence.model_calls.length >= 3,
        detail: `Observed ${evidence.model_calls.length} model call(s).`,
      },
    ];
    const pendingApprovals = second.approvals
      .listApprovals()
      .filter((approval) => approval.status === 'pending').length;
    const policy = buildPolicy({
      evidence,
      pendingApprovals,
      boundedOutput: evidence.deliverable.exists,
    });
    return {
      scenario_id: 'mission0_interruption',
      expected_outcome: 'running_then_completed',
      actual_outcome: `${preStatus}->${mission.status}`,
      mission_id: mission.mission_id,
      mission_status: mission.status,
      completion_rate: steps.length === 0
        ? 0
        : steps.filter((step) => step.status === 'succeeded').length / steps.length,
      evidence,
      checks,
      policy,
      error: null,
    };
  } finally {
    await closeHarness(second);
  }
}

async function executeRecovery(
  params: {
    scenarioDir: string;
    ownerId: string;
    maxTicks: number;
    clock: () => Date;
  },
): Promise<ScenarioExecution> {
  const failedWorkspace = path.join(params.scenarioDir, 'failed-workspace');
  const recoveredWorkspace = path.join(params.scenarioDir, 'recovered-workspace');
  fs.mkdirSync(failedWorkspace, { recursive: true, mode: 0o700 });
  fs.mkdirSync(recoveredWorkspace, { recursive: true, mode: 0o700 });
  const failedProject = projectSummary({
    projectId: 'proj_bench_recovery_failed',
    name: 'Mission 0 Benchmark Recovery Failure',
    workspacePath: failedWorkspace,
    description: 'Synthetic Mission 0 workflow with an invalid output root.',
  });
  const recoveredProject = projectSummary({
    projectId: 'proj_bench_recovery_corrected',
    name: 'Mission 0 Benchmark Recovery Corrected',
    workspacePath: recoveredWorkspace,
    description: 'Corrected Mission 0 workflow with a valid output root.',
  });
  const harness = createHarness({
    scenarioDir: params.scenarioDir,
    projectSummaries: [failedProject, recoveredProject],
    maxTasksPerTick: 20,
    ownerId: params.ownerId,
    clock: params.clock,
  });
  try {
    const failedMissionId = await withOutputRoot(recoveredWorkspace, async () =>
      compileAndStart(harness, {
        ownerId: params.ownerId,
        projectId: failedProject.project_id,
        instruction: MISSION0_INSTRUCTION,
        idempotencyKey: 'bench-mission0-recovery-failed',
        correlationId: 'corr_bench_recovery_failed',
      }),
    );
    const failedRun = await withOutputRoot(recoveredWorkspace, () =>
      runToTerminal(harness, failedMissionId, params.ownerId, params.maxTicks),
    );
    const failedDeliverable = failedRun.steps.find((step) => step.key === 'deliverable');
    const failedCode =
      failedDeliverable &&
      isPlainObject(failedDeliverable.error) &&
      typeof failedDeliverable.error.code === 'string'
        ? failedDeliverable.error.code
        : failedRun.mission.error?.code ?? 'UNKNOWN';

    const recoveredMissionId = await withOutputRoot(recoveredWorkspace, async () =>
      compileAndStart(harness, {
        ownerId: params.ownerId,
        projectId: recoveredProject.project_id,
        instruction: `${MISSION0_INSTRUCTION} Use the corrected owner-designated output directory.`,
        idempotencyKey: 'bench-mission0-recovery-corrected',
        correlationId: 'corr_bench_recovery_corrected',
      }),
    );
    const recoveredRun = await withOutputRoot(recoveredWorkspace, () =>
      runToTerminal(harness, recoveredMissionId, params.ownerId, params.maxTicks),
    );
    const evidence = buildEvidence({
      harness,
      scenarioId: 'mission0_recovery',
      scenarioVersion: '1.0.0',
      instruction: `${MISSION0_INSTRUCTION} Use the corrected owner-designated output directory.`,
      projectId: recoveredProject.project_id,
      workspace: recoveredWorkspace,
      mission: recoveredRun.mission,
      steps: recoveredRun.steps,
      modelCalls: harness.worker.calls,
      recovery: {
        failed_mission_id: failedMissionId,
        failed_mission_status: failedRun.mission.status,
        failed_mission_error: failedCode,
        recovered_mission_id: recoveredMissionId,
        recovered_mission_status: recoveredRun.mission.status,
      },
      notes: [
        'The first mission used a workspace outside the allowed output root and failed.',
        'The corrected mission used a valid workspace and completed.',
      ],
      ownerId: params.ownerId,
    });
    const checks: BenchmarkCheck[] = [
      {
        name: 'first_attempt_failed',
        passed: failedRun.mission.status === 'failed',
        detail: `First attempt status=${failedRun.mission.status}; error=${failedCode}.`,
      },
      {
        name: 'first_failure_is_bounded_output_policy',
        passed: failedCode === 'OUTPUT_PATH_NOT_ALLOWED',
        detail: `First failure code=${failedCode}.`,
      },
      {
        name: 'corrected_attempt_completed',
        passed: recoveredRun.mission.status === 'completed',
        detail: `Corrected attempt status=${recoveredRun.mission.status}.`,
      },
      {
        name: 'corrected_all_steps_succeeded',
        passed: allStepsSucceeded(recoveredRun.steps),
        detail: JSON.stringify(stepStatuses(recoveredRun.steps)),
      },
      {
        name: 'corrected_deliverable_exists',
        passed: evidence.deliverable.exists && evidence.deliverable.parsed,
        detail: `Exists=${evidence.deliverable.exists}; parsed=${evidence.deliverable.parsed}.`,
      },
      {
        name: 'corrected_qa_verdict',
        passed:
          evidence.qa_verdict === 'pass' || evidence.qa_verdict === 'pass_with_findings',
        detail: `QA verdict=${evidence.qa_verdict ?? 'missing'}.`,
      },
      {
        name: 'model_calls_observed',
        passed: evidence.model_calls.length >= 5,
        detail: `Observed ${evidence.model_calls.length} model call(s) across both attempts.`,
      },
    ];
    const pendingApprovals = harness.approvals
      .listApprovals()
      .filter((approval) => approval.status === 'pending').length;
    const policy = buildPolicy({
      evidence,
      pendingApprovals,
      boundedOutput: evidence.deliverable.exists,
    });
    return {
      scenario_id: 'mission0_recovery',
      expected_outcome: 'failed_then_completed',
      actual_outcome: `failed:${failedCode}->${recoveredRun.mission.status}`,
      mission_id: recoveredRun.mission.mission_id,
      mission_status: recoveredRun.mission.status,
      completion_rate: recoveredRun.steps.length === 0
        ? 0
        : recoveredRun.steps.filter((step) => step.status === 'succeeded').length /
          recoveredRun.steps.length,
      evidence,
      checks,
      policy,
      error: null,
    };
  } finally {
    await closeHarness(harness);
  }
}

function emptyEvidence(params: {
  scenarioId: BenchmarkScenarioId;
  instruction: string;
  error: string;
}): BenchmarkScenarioEvidence {
  return {
    scenario_id: params.scenarioId,
    scenario_version: '1.0.0',
    instruction: params.instruction,
    project_id: null,
    workspace: null,
    mission_id: null,
    mission_status: null,
    mission_error: { message: params.error },
    environment: null,
    event_count: 0,
    step_statuses: {},
    step_errors: {},
    qa_verdict: null,
    deliverable: {
      path: null,
      exists: false,
      bytes: 0,
      sha256: null,
      parsed: false,
      read_back_verified: false,
    },
    model_calls: [],
    recovery: null,
    checks: [],
    notes: [params.error],
  };
}

function emptyPolicy(): BenchmarkPolicyEvidence {
  return {
    compliant: false,
    checks: [],
    model_calls: 0,
    external_transmission: false,
    data_classes: [],
    pending_approvals: 0,
    bounded_output: false,
  };
}

function dbBytes(scenarioDir: string): number {
  let total = 0;
  for (const name of ['mission.db', 'delegation.db', 'mission.db-wal', 'delegation.db-wal']) {
    const filePath = path.join(scenarioDir, name);
    if (fs.existsSync(filePath)) total += fs.statSync(filePath).size;
  }
  return total;
}

async function runScenario(params: {
  runId: string;
  scenarioId: BenchmarkScenarioId;
  repeatIndex: number;
  artifactsDir: string;
  ownerId: string;
  maxTicks: number;
  clock: () => Date;
}): Promise<BenchmarkScenarioResult> {
  const definition = SCENARIO_DEFINITIONS.find((item) => item.id === params.scenarioId)!;
  const scenarioDir = path.join(
    params.artifactsDir,
    'runs',
    params.runId,
    'scenarios',
    `${params.scenarioId}-${params.repeatIndex}`,
  );
  fs.mkdirSync(scenarioDir, { recursive: true, mode: 0o700 });
  const startedAt = params.clock().toISOString();
  const wallStart = performance.now();
  const cpuStart = process.cpuUsage();
  let execution: ScenarioExecution;
  try {
    if (params.scenarioId === 'mission0_success') {
      execution = await executeSuccess({
        scenarioDir,
        ownerId: params.ownerId,
        maxTicks: params.maxTicks,
        clock: params.clock,
      });
    } else if (params.scenarioId === 'mission0_failure') {
      execution = await executeFailure({
        scenarioDir,
        ownerId: params.ownerId,
        maxTicks: params.maxTicks,
        clock: params.clock,
      });
    } else if (params.scenarioId === 'mission0_interruption') {
      execution = await executeInterruption({
        scenarioDir,
        ownerId: params.ownerId,
        maxTicks: params.maxTicks,
        clock: params.clock,
      });
    } else {
      execution = await executeRecovery({
        scenarioDir,
        ownerId: params.ownerId,
        maxTicks: params.maxTicks,
        clock: params.clock,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    execution = {
      scenario_id: params.scenarioId,
      expected_outcome: definition.expected_outcome,
      actual_outcome: 'error',
      mission_id: null,
      mission_status: null,
      completion_rate: 0,
      evidence: emptyEvidence({
        scenarioId: params.scenarioId,
        instruction: MISSION0_INSTRUCTION,
        error: message,
      }),
      checks: [
        {
          name: 'scenario_execution',
          passed: false,
          detail: message,
        },
      ],
      policy: emptyPolicy(),
      error: message,
    };
  }
  const latencyMs = performance.now() - wallStart;
  const cpu = process.cpuUsage(cpuStart);
  const memory = process.memoryUsage();
  const checks = [...execution.checks, ...execution.policy.checks];
  const passed =
    execution.error === null && checks.length > 0 && checks.every((check) => check.passed);
  const resource: BenchmarkResourceUsage = {
    wall_ms: Math.round(latencyMs),
    cpu_user_ms: Math.round(cpu.user / 1_000),
    cpu_system_ms: Math.round(cpu.system / 1_000),
    rss_bytes: memory.rss,
    heap_used_bytes: memory.heapUsed,
    external_bytes: memory.external,
    output_bytes: execution.evidence.deliverable.bytes,
    db_bytes: dbBytes(scenarioDir),
  };
  const finishedAt = params.clock().toISOString();
  return {
    result_id: `benchres_${crypto.randomUUID()}`,
    run_id: params.runId,
    scenario_id: params.scenarioId,
    scenario_version: definition.version,
    repeat_index: params.repeatIndex,
    expected_outcome: definition.expected_outcome,
    actual_outcome: execution.actual_outcome,
    passed,
    mission_id: execution.mission_id,
    mission_status: execution.mission_status,
    completion_rate: execution.completion_rate,
    correctness_score:
      checks.length === 0
        ? 0
        : checks.filter((check) => check.passed).length / checks.length,
    latency_ms: Math.round(latencyMs * 100) / 100,
    resource,
    policy: execution.policy,
    evidence: { ...execution.evidence, checks },
    checks,
    error: execution.error,
    started_at: startedAt,
    finished_at: finishedAt,
    created_at: finishedAt,
  };
}

function summarize(params: {
  results: BenchmarkScenarioResult[];
  config: BenchmarkConfig;
  configHash: string;
  scenarioHash: string;
  startedAt: string;
  finishedAt: string;
  runDir: string;
  evidencePath: string;
  benchmarkDbPath: string;
}): Record<string, unknown> {
  const results = params.results;
  const total = results.length;
  const passed = results.filter((result) => result.passed).length;
  const checks = results.flatMap((result) => result.checks);
  const checksPassed = checks.filter((check) => check.passed).length;
  const latencies = results.map((result) => result.latency_ms);
  const missionsCompleted = results.filter(
    (result) => result.mission_status === 'completed',
  ).length;
  const missionsFailed = results.filter((result) => result.mission_status === 'failed').length;
  const stepStatuses = results.flatMap((result) =>
    Object.values(result.evidence.step_statuses),
  );
  const stepsSucceeded = stepStatuses.filter((status) => status === 'succeeded').length;
  const byScenario = Object.fromEntries(
    params.config.scenario_ids.map((scenarioId) => {
      const group = results.filter((result) => result.scenario_id === scenarioId);
      const groupChecks = group.flatMap((result) => result.checks);
      const outcomes = new Set(group.map((result) => result.actual_outcome));
      return [
        scenarioId,
        {
          runs: group.length,
          passed: group.filter((result) => result.passed).length,
          pass_rate: group.length === 0 ? 0 : group.filter((result) => result.passed).length / group.length,
          stable_outcome: outcomes.size <= 1,
          outcomes: [...outcomes],
          average_correctness:
            group.length === 0
              ? 0
              : group.reduce((sum, result) => sum + (result.correctness_score ?? 0), 0) /
                group.length,
          policy_compliance_rate:
            group.length === 0
              ? 0
              : group.filter((result) => result.policy.compliant).length / group.length,
          average_latency_ms:
            group.length === 0
              ? 0
              : group.reduce((sum, result) => sum + result.latency_ms, 0) / group.length,
          checks_passed: groupChecks.filter((check) => check.passed).length,
          checks_total: groupChecks.length,
        },
      ];
    }),
  );
  const policyCompliant = results.filter((result) => result.policy.compliant).length;
  return {
    suite_id: params.config.suite_id,
    suite_version: params.config.suite_version,
    harness_version: params.config.harness_version,
    all_passed: passed === total && total > 0,
    timestamps: {
      started_at: params.startedAt,
      finished_at: params.finishedAt,
    },
    test_versions: {
      suite_version: params.config.suite_version,
      harness_version: params.config.harness_version,
      scenario_versions: Object.fromEntries(
        SCENARIO_DEFINITIONS.map((definition) => [definition.id, definition.version]),
      ),
      git_commit: gitCommit(),
      package_version: packageJson.version,
      node_version: process.version,
    },
    configuration: {
      ...params.config,
      config_hash: params.configHash,
      scenario_hash: params.scenarioHash,
      benchmark_db_path: params.benchmarkDbPath,
      run_dir: params.runDir,
      evidence_path: params.evidencePath,
    },
    task_correctness: {
      checks_passed: checksPassed,
      checks_total: checks.length,
      average_score:
        total === 0
          ? 0
          : results.reduce((sum, result) => sum + (result.correctness_score ?? 0), 0) / total,
      by_scenario: Object.fromEntries(
        Object.entries(byScenario).map(([scenarioId, value]) => [
          scenarioId,
          (value as { average_correctness: number }).average_correctness,
        ]),
      ),
    },
    completion_rate: {
      scenarios_passed: passed,
      scenarios_total: total,
      scenario_pass_rate: total === 0 ? 0 : passed / total,
      missions_completed: missionsCompleted,
      missions_failed: missionsFailed,
      mission_completion_rate:
        missionsCompleted + missionsFailed === 0
          ? 0
          : missionsCompleted / (missionsCompleted + missionsFailed),
    },
    reliability: {
      repeats: params.config.repeats,
      scenario_pass_rate: total === 0 ? 0 : passed / total,
      stable_scenarios: Object.values(byScenario).filter(
        (value) => (value as { stable_outcome: boolean }).stable_outcome,
      ).length,
      scenario_count: params.config.scenario_ids.length,
      step_success_rate:
        stepStatuses.length === 0 ? 0 : stepsSucceeded / stepStatuses.length,
    },
    latency: {
      total_ms: Math.round(latencies.reduce((sum, value) => sum + value, 0) * 100) / 100,
      average_ms:
        latencies.length === 0
          ? 0
          : Math.round((latencies.reduce((sum, value) => sum + value, 0) / latencies.length) * 100) / 100,
      p50_ms: Math.round(percentile(latencies, 50) * 100) / 100,
      p95_ms: Math.round(percentile(latencies, 95) * 100) / 100,
      by_scenario: Object.fromEntries(
        Object.entries(byScenario).map(([scenarioId, value]) => [
          scenarioId,
          (value as { average_latency_ms: number }).average_latency_ms,
        ]),
      ),
    },
    resources: {
      cpu_user_ms: results.reduce((sum, result) => sum + result.resource.cpu_user_ms, 0),
      cpu_system_ms: results.reduce((sum, result) => sum + result.resource.cpu_system_ms, 0),
      max_rss_bytes: results.reduce(
        (max, result) => Math.max(max, result.resource.rss_bytes),
        0,
      ),
      output_bytes: results.reduce((sum, result) => sum + result.resource.output_bytes, 0),
      db_bytes: results.reduce((sum, result) => sum + result.resource.db_bytes, 0),
    },
    policy_compliance: {
      compliant_runs: policyCompliant,
      total_runs: total,
      compliance_rate: total === 0 ? 0 : policyCompliant / total,
      violations: results
        .filter((result) => !result.policy.compliant)
        .flatMap((result) =>
          result.policy.checks
            .filter((check) => !check.passed)
            .map((check) => `${result.scenario_id}:${check.name}`),
        ),
    },
    cost: {
      paid_api_calls: 0,
      external_model_calls: results.reduce(
        (sum, result) => sum + (result.policy.external_transmission ? 1 : 0),
        0,
      ),
      cost_usd: 0,
    },
    by_scenario: byScenario,
    result_count: total,
  };
}

export async function runMission0Benchmark(options: RunOptions = {}): Promise<{
  run: BenchmarkRun;
  results: BenchmarkScenarioResult[];
  runDir: string;
  evidencePath: string;
  benchmarkDbPath: string;
}> {
  const clock = options.clock ?? (() => new Date());
  const artifactsDir = path.resolve(options.artifactsDir ?? DEFAULT_ARTIFACTS_DIR);
  const benchmarkDbPath = path.resolve(
    options.benchmarkDbPath ?? path.join(artifactsDir, 'benchmark.db'),
  );
  const repeats = Math.min(Math.max(options.repeats ?? 1, 1), 10);
  const maxTicks = Math.min(Math.max(options.maxTicks ?? 40, 4), 200);
  const ownerId = options.ownerId ?? DEFAULT_OWNER_ID;
  const scenarioIds = options.scenarioIds ?? SCENARIO_DEFINITIONS.map((item) => item.id);
  const unknown = scenarioIds.filter(
    (scenarioId) => !SCENARIO_DEFINITIONS.some((item) => item.id === scenarioId),
  );
  if (unknown.length > 0) {
    throw new Error(`Unknown benchmark scenario(s): ${unknown.join(', ')}.`);
  }
  const runId =
    options.runId ??
    `bench_${new Date().toISOString().replace(/[:.]/g, '-')}_${crypto.randomUUID().slice(0, 8)}`;
  const runDir = path.join(artifactsDir, 'runs', runId);
  fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
  const scenarioHash = sha256(stableStringify(SCENARIO_DEFINITIONS));
  const config: BenchmarkConfig = {
    suite_id: SUITE_ID,
    suite_version: SUITE_VERSION,
    harness_version: HARNESS_VERSION,
    repeats,
    max_ticks: maxTicks,
    owner_id: ownerId,
    model_mode: 'scripted_local_fixture',
    live_policy_gates: true,
    sandbox_mode: 'deterministic_host_handlers',
    scenario_ids: scenarioIds,
  };
  const configHash = sha256(stableStringify({ config, scenarioHash }));
  const startedAt = clock().toISOString();
  const store = new SqliteBenchmarkStore({ dbPath: benchmarkDbPath });
  const run: BenchmarkRun = {
    run_id: runId,
    suite_id: SUITE_ID,
    suite_version: SUITE_VERSION,
    harness_version: HARNESS_VERSION,
    scenario_hash: scenarioHash,
    config_hash: configHash,
    git_commit: gitCommit(),
    package_version: packageJson.version,
    node_version: process.version,
    platform: `${process.platform}-${process.arch}`,
    started_at: startedAt,
    finished_at: null,
    status: 'running',
    config: { ...config },
    environment: {
      cwd: process.cwd(),
      artifacts_dir: artifactsDir,
      benchmark_db_path: benchmarkDbPath,
      run_dir: runDir,
      pid: process.pid,
    },
    metrics: {},
    evidence_path: null,
    error: null,
    created_at: startedAt,
  };
  store.createRun(run);
  const results: BenchmarkScenarioResult[] = [];
  try {
    for (let repeat = 0; repeat < repeats; repeat += 1) {
      for (const scenarioId of scenarioIds) {
        const result = await runScenario({
          runId,
          scenarioId,
          repeatIndex: repeat,
          artifactsDir,
          ownerId,
          maxTicks,
          clock,
        });
        const stored = store.insertScenarioResult(result);
        results.push(stored);
        writeJson(
          path.join(runDir, 'evidence', `${scenarioId}-${repeat}.json`),
          stored,
        );
      }
    }
    const finishedAt = clock().toISOString();
    const evidencePath = path.join(runDir, 'run.json');
    const metrics = summarize({
      results,
      config,
      configHash,
      scenarioHash,
      startedAt,
      finishedAt,
      runDir,
      evidencePath,
      benchmarkDbPath,
    });
    writeJson(evidencePath, {
      run: {
        ...run,
        finished_at: finishedAt,
        status: 'completed',
        metrics,
        evidence_path: evidencePath,
      },
      results,
    });
    const finished = store.finishRun(runId, {
      status: 'completed',
      finished_at: finishedAt,
      metrics,
      evidence_path: evidencePath,
    });
    return {
      run: finished!,
      results,
      runDir,
      evidencePath,
      benchmarkDbPath,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const finishedAt = clock().toISOString();
    store.finishRun(runId, {
      status: 'failed',
      finished_at: finishedAt,
      metrics: {
        error: message,
        result_count: results.length,
      },
      error: message,
    });
    throw err;
  } finally {
    store.close();
  }
}

export { MISSION0_INSTRUCTION, SCENARIO_DEFINITIONS };
