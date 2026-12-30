import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import systemConfig from "../core/configuration/system.json" with { type: "json" };
import { ApprovalService } from "../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../core/audit/index.ts";
import { applyStage3Migrations } from "../control-plane/db/migrations.ts";
import {
  AgentInteropService,
  DelegationEngine,
  DelegationMessageExecutor,
  SqliteAgentMessageStore,
  SqliteDelegationStore,
  toDepartmentAgentDefinitions,
  type AgentMessageContext,
  type AgentMessageExecutor,
} from "../agents/index.ts";

interface CaseResult {
  name: string;
  passed: boolean;
  correctness: number;
  completion_rate: number;
  latency_ms: number;
  duplicate_executions: number;
  recovered: boolean;
  policy_compliant: boolean;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  evidence: Record<string, unknown>;
}

const OWNER = {
  id: "owner_benchmark",
  type: "owner" as const,
  trusted_autonomy_level: "L4" as const,
  trusted_authenticated: true,
};

function agentActor(id: string, autonomy: "L1" | "L2" | "L3" | "L4" = "L2") {
  return {
    id,
    type: "agent" as const,
    trusted_autonomy_level: autonomy,
    trusted_authenticated: true,
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}

function makeHarness(options: { executor?: AgentMessageExecutor } = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-interop-bench-"));
  const dbPath = path.join(stateDir, "interop.db");
  let now = new Date("2026-11-26T08:00:00.000Z");
  const clock = () => now;
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({ storage: auditStorage, clock });
  const delegationStore = new SqliteDelegationStore({ dbPath });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER.id,
    auditLogger,
    clock,
  });
  const engine = new DelegationEngine({
    store: delegationStore,
    agentDefinitions: toDepartmentAgentDefinitions(),
    approvals,
    auditLogger,
    systemConfig,
    clock,
    maxConcurrentTasks: 2,
    maxTotalTasksPerProject: 40,
  });
  const messageStore = new SqliteAgentMessageStore({ dbPath });
  const projectId = `dproj_bench_${crypto.randomUUID().slice(0, 8)}`;
  delegationStore.createProject({
    project_id: projectId,
    name: "Interop benchmark mission",
    objective: "Coordinate a design handoff and an independent security review.",
    context: {},
    allowed_agent_ids: ["ceo_strategy", "ui_designer", "security_auditor"],
    owner_id: OWNER.id,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  });
  const service = new AgentInteropService({
    store: messageStore,
    auditLogger,
    executor: options.executor ?? new DelegationMessageExecutor({ engine }),
    taskLookup: (taskId) => {
      const task = engine.getTask(taskId);
      return task
        ? {
            task_id: task.task_id,
            project_id: task.project_id,
            agent_id: task.agent_id,
            status: task.status,
          }
        : null;
    },
    projectLookup: (id) => {
      const project = engine.getProject(id);
      return project
        ? {
            project_id: project.project_id,
            owner_id: project.owner_id,
            allowed_agent_ids: project.allowed_agent_ids,
          }
        : null;
    },
    approvalService: approvals,
    delegationOverview: (ownerId, project) => ({
      owner_id: ownerId,
      project_id: project ?? null,
      tasks: engine.listTasks({ projectId: project ?? undefined, limit: 100 }).map((task) => ({
        task_id: task.task_id,
        agent_id: task.agent_id,
        action: task.action,
        status: task.status,
      })),
    }),
    clock,
    retryBaseMs: 100,
    processingLeaseMs: 60_000,
  });
  const ownerCtx: AgentMessageContext = {
    actor: OWNER,
    owner_id: OWNER.id,
    correlation_id: "corr_bench_owner",
  };
  const ceoCtx: AgentMessageContext = {
    actor: agentActor("ceo", "L3"),
    owner_id: OWNER.id,
    correlation_id: "corr_bench_mission",
  };
  const designerCtx: AgentMessageContext = {
    actor: agentActor("ui_designer"),
    owner_id: OWNER.id,
    correlation_id: "corr_bench_mission",
  };
  const securityCtx: AgentMessageContext = {
    actor: agentActor("security_auditor"),
    owner_id: OWNER.id,
    correlation_id: "corr_bench_mission",
  };
  return {
    stateDir,
    dbPath,
    projectId,
    clock,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    auditStorage,
    delegationStore,
    engine,
    messageStore,
    service,
    ownerCtx,
    ceoCtx,
    designerCtx,
    securityCtx,
    close: () => {
      messageStore.close();
      delegationStore.close();
    },
    cleanup: () => {
      fs.rmSync(stateDir, { recursive: true, force: true });
    },
  };
}

async function runMission(iteration: number): Promise<CaseResult> {
  const h = makeHarness();
  const started = performance.now();
  const checks: CaseResult["checks"] = [];
  try {
    const design = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: `corr_bench_${iteration}`,
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:design",
        title: `Benchmark design task ${iteration}`,
        objective: "Produce an implementation-ready control panel design specification.",
        description: "Produce an implementation-ready control panel design specification.",
        input: { objective: "Produce an implementation-ready control panel design specification." },
      },
    });
    checks.push({ name: "design_message_accepted", passed: design.ok, detail: design.error ?? "" });
    const designDelivery = await h.service.deliverDue(5);
    checks.push({
      name: "design_task_completed",
      passed: designDelivery.completed === 1,
      detail: JSON.stringify(designDelivery),
    });
    const designMessage = design.ok
      ? h.service.getMessage(h.ownerCtx, design.data!.message.message_id)
      : null;
    checks.push({
      name: "design_task_linked",
      passed: Boolean(designMessage?.linked_task_id),
      detail: designMessage?.linked_task_id ?? "",
    });
    const designTaskId = designMessage?.linked_task_id ?? null;

    const designResult = h.service.send(h.designerCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: `corr_bench_${iteration}`,
      project_id: h.projectId,
      task_id: designTaskId,
      payload_schema: "agent-message/result@1",
      payload: {
        summary: "Design specification delivered.",
        output: designMessage?.result?.output ?? {},
      },
    });
    checks.push({
      name: "design_result_accepted",
      passed: designResult.ok,
      detail: designResult.error ?? "",
    });
    await h.service.deliverDue(5);

    const review = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "security_auditor",
      message_type: "review_request",
      correlation_id: `corr_bench_${iteration}`,
      project_id: h.projectId,
      task_id: designTaskId,
      payload_schema: "agent-message/review-request@1",
      payload: {
        action: "agent:security_review",
        title: `Benchmark security review ${iteration}`,
        description: "Review the delivered design for security and secret exposure risks.",
        upstream_outputs: [{ agent_id: "design", output: designMessage?.result?.output ?? {} }],
        input: {
          upstream_outputs: [{ agent_id: "design", output: designMessage?.result?.output ?? {} }],
        },
      },
    });
    checks.push({ name: "review_request_accepted", passed: review.ok, detail: review.error ?? "" });
    const reviewDelivery = await h.service.deliverDue(5);
    checks.push({
      name: "review_task_completed",
      passed: reviewDelivery.completed === 1,
      detail: JSON.stringify(reviewDelivery),
    });
    const reviewMessage = review.ok
      ? h.service.getMessage(h.ownerCtx, review.data!.message.message_id)
      : null;

    const securityResult = h.service.send(h.securityCtx, {
      sender_agent_id: "security_auditor",
      recipient_agent_id: "ceo",
      message_type: "result",
      correlation_id: `corr_bench_${iteration}`,
      project_id: h.projectId,
      task_id: reviewMessage?.linked_task_id ?? null,
      payload_schema: "agent-message/result@1",
      payload: {
        summary: "Security review completed.",
        output: reviewMessage?.result?.output ?? {},
      },
    });
    checks.push({
      name: "security_result_accepted",
      passed: securityResult.ok,
      detail: securityResult.error ?? "",
    });
    await h.service.deliverDue(5);
    const reviewed = securityResult.ok
      ? h.service.reviewResult(
          h.ceoCtx,
          securityResult.data!.message.message_id,
          "accepted",
          "Benchmark review accepted.",
        )
      : { ok: false, error: "Security result missing." };
    checks.push({ name: "ceo_review_accepted", passed: reviewed.ok, detail: reviewed.error ?? "" });
    await h.service.deliverDue(5);

    const tasks = h.engine.listTasks({ projectId: h.projectId, limit: 50 });
    const completedTasks = tasks.filter((task) => task.status === "COMPLETED").length;
    checks.push({
      name: "two_tasks_completed",
      passed: completedTasks === 2,
      detail: `${completedTasks}/2`,
    });
    const snapshot = h.service.supervisionSnapshot(OWNER.id, h.projectId);
    const stats = snapshot.stats as { total: number };
    checks.push({ name: "message_count", passed: stats.total === 5, detail: `${stats.total}/5` });
    checks.push({
      name: "no_conflicts",
      passed: (snapshot.conflicts as unknown[]).length === 0,
      detail: `${(snapshot.conflicts as unknown[]).length}`,
    });
    const auditTypes = new Set(h.auditStorage.getEvents().map((event) => event.event_type));
    checks.push({
      name: "audit_complete",
      passed:
        auditTypes.has("agent.message.sent") &&
        auditTypes.has("agent.message.completed") &&
        auditTypes.has("agent.message.reviewed"),
      detail: [...auditTypes].sort().join(","),
    });
    const linkedTasks = [designMessage?.linked_task_id, reviewMessage?.linked_task_id].filter(
      Boolean,
    );
    const duplicateExecutions = linkedTasks.length - new Set(linkedTasks).size;
    const passed = checks.every((check) => check.passed);
    const latency = performance.now() - started;
    return {
      name: `multi_agent_mission_${iteration}`,
      passed,
      correctness: checks.filter((check) => check.passed).length / checks.length,
      completion_rate: completedTasks / 2,
      latency_ms: latency,
      duplicate_executions: duplicateExecutions,
      recovered: false,
      policy_compliant: passed,
      checks,
      evidence: {
        project_id: h.projectId,
        task_count: tasks.length,
        message_count: stats.total,
        audit_event_count: h.auditStorage.getEvents().length,
      },
    };
  } finally {
    h.close();
    h.cleanup();
  }
}

async function runDuplicateCase(): Promise<CaseResult> {
  const h = makeHarness();
  const started = performance.now();
  const checks: CaseResult["checks"] = [];
  try {
    const input = {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request" as const,
      correlation_id: "corr_bench_duplicate",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:design",
        title: "Duplicate benchmark task",
        objective: "Produce a design specification exactly once.",
        description: "Produce a design specification exactly once.",
      },
      idempotency_key: "bench_duplicate_key",
    };
    const first = h.service.send(h.ceoCtx, input);
    const second = h.service.send(h.ceoCtx, input);
    checks.push({
      name: "duplicate_detected",
      passed: second.duplicate === true,
      detail: String(second.duplicate_reason),
    });
    await h.service.deliverDue(5);
    await h.service.deliverDue(5);
    const tasks = h.engine.listTasks({ projectId: h.projectId, limit: 50 });
    checks.push({ name: "single_task", passed: tasks.length === 1, detail: `${tasks.length}` });
    const duplicateExecutions = Math.max(0, tasks.length - 1);
    return {
      name: "duplicate_delivery",
      passed: checks.every((check) => check.passed),
      correctness: checks.filter((check) => check.passed).length / checks.length,
      completion_rate: tasks.filter((task) => task.status === "COMPLETED").length / 1,
      latency_ms: performance.now() - started,
      duplicate_executions: duplicateExecutions,
      recovered: false,
      policy_compliant: first.ok && second.ok,
      checks,
      evidence: {
        first_message_id: first.data?.message.message_id,
        second_message_id: second.data?.message.message_id,
      },
    };
  } finally {
    h.close();
    h.cleanup();
  }
}

async function runRecoveryCase(): Promise<CaseResult> {
  let calls = 0;
  const executor: AgentMessageExecutor = async () => {
    calls += 1;
    if (calls === 1) {
      return {
        status: "failed",
        error: { code: "TRANSIENT", message: "Benchmark transient failure.", retryable: true },
      };
    }
    return { status: "completed", result: { recovered: true } };
  };
  const h = makeHarness({ executor });
  const started = performance.now();
  const checks: CaseResult["checks"] = [];
  try {
    const sent = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_bench_recovery",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:design",
        title: "Recovery benchmark task",
        objective: "Recover a transient delivery failure.",
        description: "Recover a transient delivery failure.",
      },
      max_attempts: 2,
    });
    const first = await h.service.deliverDue(5);
    checks.push({
      name: "retry_scheduled",
      passed: first.retried === 1,
      detail: JSON.stringify(first),
    });
    h.advance(200);
    const second = await h.service.deliverDue(5);
    checks.push({
      name: "retry_completed",
      passed: second.completed === 1,
      detail: JSON.stringify(second),
    });
    const message = sent.ok
      ? h.service.getMessage(h.ownerCtx, sent.data!.message.message_id)
      : null;
    checks.push({
      name: "attempts_recorded",
      passed: message?.delivery_attempts === 2,
      detail: `${message?.delivery_attempts}`,
    });
    return {
      name: "failure_recovery",
      passed: checks.every((check) => check.passed),
      correctness: checks.filter((check) => check.passed).length / checks.length,
      completion_rate: message?.delivery_status === "completed" ? 1 : 0,
      latency_ms: performance.now() - started,
      duplicate_executions: 0,
      recovered: message?.delivery_status === "completed",
      policy_compliant: true,
      checks,
      evidence: { delivery_attempts: message?.delivery_attempts ?? 0 },
    };
  } finally {
    h.close();
    h.cleanup();
  }
}

async function runIsolationCase(): Promise<CaseResult> {
  const h = makeHarness();
  const started = performance.now();
  const checks: CaseResult["checks"] = [];
  try {
    const other = `dproj_bench_other_${crypto.randomUUID().slice(0, 8)}`;
    h.delegationStore.createProject({
      project_id: other,
      name: "Other benchmark project",
      objective: "A separate project that must remain isolated.",
      context: {},
      allowed_agent_ids: ["ceo_strategy", "ui_designer"],
      owner_id: OWNER.id,
      created_at: h.clock().toISOString(),
      updated_at: h.clock().toISOString(),
    });
    const crossProject = h.service.send(h.ceoCtx, {
      sender_agent_id: "ceo",
      recipient_agent_id: "ui_designer",
      message_type: "task_request",
      correlation_id: "corr_bench_isolation",
      project_id: h.projectId,
      payload_schema: "agent-message/task-request@1",
      payload: {
        action: "agent:design",
        title: "Cross-project benchmark task",
        objective: "This message must not cross projects.",
        description: "This message must not cross projects.",
        project_id: other,
      },
    });
    checks.push({
      name: "cross_project_rejected",
      passed: crossProject.ok === false && crossProject.code === "CROSS_PROJECT_MESSAGE",
      detail: `${crossProject.code}`,
    });
    const spoofed = h.service.send(h.ceoCtx, {
      sender_agent_id: "ui_designer",
      recipient_agent_id: "ceo",
      message_type: "result",
      project_id: h.projectId,
      payload_schema: "agent-message/result@1",
      payload: { summary: "Spoofed result." },
    });
    checks.push({
      name: "spoof_rejected",
      passed: spoofed.ok === false && spoofed.code === "SENDER_IDENTITY_MISMATCH",
      detail: `${spoofed.code}`,
    });
    return {
      name: "policy_isolation",
      passed: checks.every((check) => check.passed),
      correctness: checks.filter((check) => check.passed).length / checks.length,
      completion_rate: 1,
      latency_ms: performance.now() - started,
      duplicate_executions: 0,
      recovered: false,
      policy_compliant: checks.every((check) => check.passed),
      checks,
      evidence: { cross_project_code: crossProject.code, spoof_code: spoofed.code },
    };
  } finally {
    h.close();
    h.cleanup();
  }
}

async function main(): Promise<void> {
  const repeats = Math.max(1, Math.min(Number(process.env.TEJAURA_INTEROP_BENCH_REPEATS ?? 5), 20));
  const artifactsDir = path.resolve(
    process.env.TEJAURA_BENCH_ARTIFACTS ?? "artifacts/benchmarks/interop",
  );
  fs.mkdirSync(artifactsDir, { recursive: true });
  const dbPath = path.resolve(
    process.env.TEJAURA_INTEROP_BENCH_DB ?? path.join(artifactsDir, "phase-23-5.db"),
  );
  const evidencePath = path.resolve(
    process.env.TEJAURA_INTEROP_BENCH_OUT ?? path.join(artifactsDir, "phase-23-5.json"),
  );
  const baselinePath = path.resolve(
    "docs/tejaura-forge/evidence/phase-23-1-benchmark-baseline.json",
  );
  const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8")) as {
    metrics: {
      task_correctness: { average_score: number };
      completion_rate: { scenario_pass_rate: number };
      latency: { p50_ms: number; p95_ms: number; average_ms: number };
      policy_compliance: { compliance_rate: number };
      resources: { max_rss_bytes: number; db_bytes: number };
    };
  };

  const cases: CaseResult[] = [];
  for (let index = 0; index < repeats; index += 1) {
    cases.push(await runMission(index));
  }
  cases.push(await runDuplicateCase());
  cases.push(await runRecoveryCase());
  cases.push(await runIsolationCase());

  const missionCases = cases.filter((item) => item.name.startsWith("multi_agent_mission_"));
  const latencies = missionCases.map((item) => item.latency_ms);
  const allPassed = cases.every((item) => item.passed);
  const duplicateExecutions = cases.reduce((sum, item) => sum + item.duplicate_executions, 0);
  const runId = `interop_bench_${new Date().toISOString().replace(/[:.]/g, "-")}_${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const metrics = {
    suite_id: "agent-interop-baseline",
    suite_version: "1.0.0",
    repeats,
    all_passed: allPassed,
    case_count: cases.length,
    correctness: cases.reduce((sum, item) => sum + item.correctness, 0) / cases.length,
    completion_rate: cases.reduce((sum, item) => sum + item.completion_rate, 0) / cases.length,
    duplicate_executions: duplicateExecutions,
    recovered_cases: cases.filter((item) => item.recovered).length,
    policy_compliance_rate: cases.filter((item) => item.policy_compliant).length / cases.length,
    latency: {
      average_ms: latencies.reduce((sum, value) => sum + value, 0) / Math.max(1, latencies.length),
      p50_ms: percentile(latencies, 50),
      p95_ms: percentile(latencies, 95),
    },
    resources: {
      rss_bytes: process.memoryUsage().rss,
      heap_used_bytes: process.memoryUsage().heapUsed,
      db_bytes: fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0,
    },
    cost: { paid_api_calls: 0, external_model_calls: 0, cost_usd: 0 },
    baseline: {
      path: baselinePath,
      correctness: baseline.metrics.task_correctness.average_score,
      completion_rate: baseline.metrics.completion_rate.scenario_pass_rate,
      latency_p50_ms: baseline.metrics.latency.p50_ms,
      latency_p95_ms: baseline.metrics.latency.p95_ms,
      policy_compliance_rate: baseline.metrics.policy_compliance.compliance_rate,
    },
    comparison: {
      correctness_delta: 0,
      completion_rate_delta: 0,
      latency_p50_ratio: 0,
      latency_p95_ratio: 0,
    },
  };
  metrics.comparison.correctness_delta = metrics.correctness - metrics.baseline.correctness;
  metrics.comparison.completion_rate_delta =
    metrics.completion_rate - metrics.baseline.completion_rate;
  metrics.comparison.latency_p50_ratio =
    metrics.latency.p50_ms / Math.max(1, metrics.baseline.latency_p50_ms);
  metrics.comparison.latency_p95_ratio =
    metrics.latency.p95_ms / Math.max(1, metrics.baseline.latency_p95_ms);

  const db = new DatabaseSync(dbPath);
  try {
    applyStage3Migrations(db);
    metrics.resources.db_bytes = fs.statSync(dbPath).size;
    db.prepare(
      `INSERT INTO interop_benchmark_runs
        (run_id, suite_id, started_at, finished_at, status, metrics_json, baseline_json, evidence_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      runId,
      metrics.suite_id,
      startedAt,
      new Date().toISOString(),
      allPassed ? "completed" : "failed",
      JSON.stringify(metrics),
      JSON.stringify(baseline.metrics),
      JSON.stringify({ cases }),
      new Date().toISOString(),
    );
    for (const item of cases) {
      db.prepare(
        `INSERT INTO interop_benchmark_cases
          (case_id, run_id, name, passed, correctness, completion_rate, latency_ms,
           duplicate_executions, recovered, policy_compliant, evidence_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `ibcase_${crypto.randomUUID()}`,
        runId,
        item.name,
        item.passed ? 1 : 0,
        item.correctness,
        item.completion_rate,
        item.latency_ms,
        item.duplicate_executions,
        item.recovered ? 1 : 0,
        item.policy_compliant ? 1 : 0,
        JSON.stringify({ checks: item.checks, evidence: item.evidence }),
        new Date().toISOString(),
      );
    }
    metrics.resources.db_bytes = fs.statSync(dbPath).size;
    db.prepare("UPDATE interop_benchmark_runs SET metrics_json = ? WHERE run_id = ?").run(
      JSON.stringify(metrics),
      runId,
    );
  } finally {
    db.close();
  }

  const output = {
    status: allPassed ? "BENCHMARK COMPLETE" : "BENCHMARK FAILED",
    run_id: runId,
    database_path: dbPath,
    evidence_path: evidencePath,
    metrics,
    cases,
  };
  fs.writeFileSync(evidencePath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  process.exitCode = allPassed && duplicateExecutions === 0 ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify(
      {
        status: "BENCHMARK FAILED",
        error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      },
      null,
      2,
    )}\n`,
  );
  process.exitCode = 1;
});
