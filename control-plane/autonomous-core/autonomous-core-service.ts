import crypto from "node:crypto";

import { inspectSensitiveData } from "../../core/privacy/index.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import { fenceUntrustedContent } from "../../core/security/untrusted-content.ts";
import type { ContextService } from "../context/index.ts";
import type {
  CeoOrchestrator,
  MissionCompiler,
  MissionDetail,
  MissionRecord,
  MissionRuntime,
} from "../missions/index.ts";
import type { ResearchService } from "../research/index.ts";
import {
  AUTONOMOUS_ACTIVE_STATUSES,
  type AutonomousContext,
  type AutonomousIntakeInput,
  type AutonomousOutcome,
  type AutonomousResearchEvidence,
  type AutonomousResearchState,
  type AutonomousSearchProvider,
  type AutonomousStartInput,
  type AutonomousTaskDetail,
  type AutonomousTaskOptions,
  type AutonomousTaskRecord,
  type AutonomousTaskStatus,
  type AutonomousTaskStore,
  type AutonomousVerification,
} from "./autonomous-core-types.ts";

export interface AutonomousCoreServiceOptions {
  store: AutonomousTaskStore;
  compiler: MissionCompiler;
  ceo: CeoOrchestrator;
  runtime: MissionRuntime;
  auditLogger: AuditLogger;
  research?: ResearchService | null;
  context?: ContextService | null;
  search?: AutonomousSearchProvider | null;
  clock?: () => Date;
  isPaused?: () => boolean;
  resolveOwnerActor?: (ownerId: string) => PolicyActor | null;
  defaults?: Partial<{
    use_local_model: boolean;
    engineering_model: boolean;
    live_test: boolean;
    auto_approve_plan: boolean;
    research_limit: number;
  }>;
  maxAttempts?: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" && parsed.username.length === 0 && parsed.password.length === 0
    );
  } catch {
    return false;
  }
}

function trimText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function ownerActor(ownerId: string): PolicyActor {
  return {
    id: ownerId,
    type: "owner",
    trusted_authenticated: true,
    trusted_autonomy_level: "L4",
  };
}

function taskId(): string {
  return `acore_${crypto.randomUUID()}`;
}

function emptyResearch(): AutonomousResearchState {
  return {
    performed: false,
    query: null,
    requested_urls: [],
    searched_urls: [],
    evidence: [],
    gaps: [],
  };
}

export class AutonomousCoreService {
  private readonly store: AutonomousTaskStore;
  private readonly compiler: MissionCompiler;
  private readonly ceo: CeoOrchestrator;
  private readonly runtime: MissionRuntime;
  private readonly auditLogger: AuditLogger;
  private readonly research: ResearchService | null;
  private readonly context: ContextService | null;
  private readonly search: AutonomousSearchProvider | null;
  private readonly clock: () => Date;
  private readonly isPaused: () => boolean;
  private readonly resolveOwnerActor: (ownerId: string) => PolicyActor | null;
  private readonly defaults: Required<NonNullable<AutonomousCoreServiceOptions["defaults"]>>;
  private readonly maxAttempts: number;
  private readonly inFlight = new Set<string>();

  constructor(options: AutonomousCoreServiceOptions) {
    this.store = options.store;
    this.compiler = options.compiler;
    this.ceo = options.ceo;
    this.runtime = options.runtime;
    this.auditLogger = options.auditLogger;
    this.research = options.research ?? null;
    this.context = options.context ?? null;
    this.search = options.search ?? null;
    this.clock = options.clock ?? (() => new Date());
    this.isPaused = options.isPaused ?? (() => false);
    this.resolveOwnerActor = options.resolveOwnerActor ?? ((ownerId) => ownerActor(ownerId));
    this.defaults = {
      use_local_model: options.defaults?.use_local_model ?? false,
      engineering_model: options.defaults?.engineering_model ?? false,
      live_test: options.defaults?.live_test ?? false,
      auto_approve_plan: options.defaults?.auto_approve_plan ?? false,
      research_limit: Math.max(1, Math.min(options.defaults?.research_limit ?? 3, 6)),
    };
    this.maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 2, 5));
  }

  ingest(
    input: AutonomousIntakeInput,
    ctx: AutonomousContext,
  ): AutonomousOutcome<AutonomousTaskRecord> {
    const guard = this.ownerGuard(ctx);
    if (guard) return guard;
    const objective = trimText(input.objective, 4_000);
    if (objective.length < 20) {
      return this.fail("INVALID_OBJECTIVE", "Objective must be at least 20 characters.", 400);
    }
    const privacy = inspectSensitiveData(objective);
    if (privacy.blocked) {
      return this.fail(
        "SENSITIVE_DATA_BLOCKED",
        `Objective contains blocked sensitive data: ${privacy.categories.join(", ")}.`,
        400,
      );
    }
    const constraints = Array.isArray(input.constraints)
      ? input.constraints
          .map((entry) => trimText(entry, 500))
          .filter((entry) => entry.length > 0)
          .slice(0, 20)
      : [];
    for (const constraint of constraints) {
      const checked = inspectSensitiveData(constraint);
      if (checked.blocked) {
        return this.fail(
          "SENSITIVE_DATA_BLOCKED",
          "A constraint contains blocked sensitive data.",
          400,
        );
      }
    }
    const researchUrls = Array.isArray(input.research_urls)
      ? [...new Set(input.research_urls.map((entry) => String(entry).trim()))]
          .filter((entry) => entry.length > 0)
          .slice(0, 8)
      : [];
    if (researchUrls.some((entry) => !safeUrl(entry))) {
      return this.fail(
        "INVALID_RESEARCH_URL",
        "Research URLs must be credential-free HTTPS URLs.",
        400,
      );
    }
    const researchQuery = trimText(input.research_query, 300) || null;
    if (researchQuery) {
      const checked = inspectSensitiveData(researchQuery);
      if (checked.blocked) {
        return this.fail(
          "SENSITIVE_DATA_BLOCKED",
          "Research query contains blocked sensitive data.",
          400,
        );
      }
    }
    const files = Array.isArray(input.workspace_files)
      ? input.workspace_files
          .filter(
            (entry): entry is { path: string; content: string } =>
              isPlainObject(entry) &&
              typeof entry.path === "string" &&
              typeof entry.content === "string",
          )
          .slice(0, 20)
          .map((entry) => ({
            path: entry.path.slice(0, 500),
            content: entry.content.slice(0, 200_000),
          }))
      : [];
    const options: AutonomousTaskOptions = {
      use_local_model:
        typeof input.use_local_model === "boolean"
          ? input.use_local_model
          : this.defaults.use_local_model,
      engineering_model:
        typeof input.engineering_model === "boolean"
          ? input.engineering_model
          : this.defaults.engineering_model,
      live_test: typeof input.live_test === "boolean" ? input.live_test : this.defaults.live_test,
      auto_approve_plan:
        typeof input.auto_approve_plan === "boolean"
          ? input.auto_approve_plan
          : this.defaults.auto_approve_plan,
      test_command: trimText(input.test_command, 200) || null,
      workspace_files: files,
      research_limit: Math.max(
        1,
        Math.min(
          typeof input.research_limit === "number" && Number.isFinite(input.research_limit)
            ? Math.floor(input.research_limit)
            : this.defaults.research_limit,
          6,
        ),
      ),
    };
    const now = this.clock().toISOString();
    const task: AutonomousTaskRecord = {
      task_id: taskId(),
      owner_id: ctx.actor.id,
      objective,
      project_id: trimText(input.project_id, 200) || null,
      workspace_path: trimText(input.workspace_path, 1_000) || null,
      constraints,
      research_urls: researchUrls,
      research_query: researchQuery,
      options,
      status: "draft",
      phase: "intake",
      attempt: 0,
      max_attempts: Math.max(
        1,
        Math.min(
          typeof input.max_attempts === "number" && Number.isFinite(input.max_attempts)
            ? Math.floor(input.max_attempts)
            : this.maxAttempts,
          5,
        ),
      ),
      current_mission_id: null,
      mission_ids: [],
      clarifications: [],
      research: emptyResearch(),
      plan: {},
      result: {},
      error: null,
      checkpoint: {},
      created_at: now,
      updated_at: now,
      started_at: null,
      finished_at: null,
    };
    this.store.createTask(task);
    this.event(task, "task.created", "success", { objective, options }, ctx.correlation_id);
    this.checkpoint(task, { status: task.status }, ctx.correlation_id);
    this.audit(ctx, "autonomous.task.created", "success", task.task_id);
    return { ok: true, data: task };
  }

  getTask(ownerId: string, id: string): AutonomousOutcome<AutonomousTaskDetail> {
    const task = this.store.getTask(ownerId, id);
    if (!task) return this.fail("TASK_NOT_FOUND", "Autonomous task was not found.", 404);
    const mission = task.current_mission_id
      ? this.missionSummary(task.current_mission_id, ownerId)
      : null;
    return {
      ok: true,
      data: {
        task,
        events: this.store.listEvents(ownerId, task.task_id),
        checkpoints: this.store.listCheckpoints(ownerId, task.task_id),
        mission,
      },
    };
  }

  listTasks(
    ownerId: string,
    params: { statuses?: readonly AutonomousTaskStatus[]; limit?: number } = {},
  ): AutonomousTaskRecord[] {
    return this.store.listTasks({ ownerId, ...params });
  }

  async start(
    taskIdValue: string,
    input: AutonomousStartInput,
    ctx: AutonomousContext,
  ): Promise<AutonomousOutcome<AutonomousTaskRecord>> {
    const guard = this.ownerGuard(ctx);
    if (guard) return guard;
    if (this.isPaused()) {
      return this.fail("OPERATIONS_PAUSED", "The owner kill switch is paused.", 423);
    }
    const task = this.store.getTask(ctx.actor.id, taskIdValue);
    if (!task) return this.fail("TASK_NOT_FOUND", "Autonomous task was not found.", 404);
    if (this.inFlight.has(task.task_id)) {
      return this.fail("TASK_BUSY", "Autonomous task is already preparing or running.", 409);
    }
    this.inFlight.add(task.task_id);
    try {
      return await this.prepareAndLaunch(task, input, ctx);
    } finally {
      this.inFlight.delete(task.task_id);
    }
  }

  private async prepareAndLaunch(
    task: AutonomousTaskRecord,
    input: AutonomousStartInput,
    ctx: AutonomousContext,
  ): Promise<AutonomousOutcome<AutonomousTaskRecord>> {
    if (!["draft", "awaiting_owner_input", "failed"].includes(task.status)) {
      return this.fail(
        "TASK_NOT_STARTABLE",
        `Task status "${task.status}" cannot be prepared for a new mission.`,
        409,
      );
    }
    if (task.attempt >= task.max_attempts) {
      return this.fail("TASK_ATTEMPT_LIMIT", "The task reached its attempt limit.", 409);
    }
    const answers = Array.isArray(input.clarification_answers)
      ? input.clarification_answers
          .map((entry) => trimText(entry, 1_000))
          .filter((entry) => entry.length > 0)
          .slice(0, 10)
      : [];
    if (task.status === "awaiting_owner_input" && answers.length === 0) {
      return this.fail(
        "CLARIFICATION_REQUIRED",
        "Owner clarification answers are required before planning can continue.",
        409,
      );
    }
    if (answers.length > 0) {
      task.objective = `${task.objective}\n\nOwner clarification answers:\n${answers
        .map((answer) => `- ${answer}`)
        .join("\n")}`.slice(0, 8_000);
      task.clarifications = [];
    }
    task.status = "researching";
    task.phase = "research";
    task.error = null;
    task.started_at = task.started_at ?? this.clock().toISOString();
    task.updated_at = this.clock().toISOString();
    this.store.updateTask(task);
    this.event(task, "task.started", "success", { attempt: task.attempt + 1 }, ctx.correlation_id);

    const research = await this.performResearch(task, ctx);
    if (!research.ok) {
      this.transition(
        task,
        "failed",
        "research",
        research.error,
        ctx.correlation_id,
        research.code,
      );
      return { ok: false, code: research.code, error: research.error, http_status: 502 };
    }

    const compiled = this.compileMission(task, ctx);
    if (!compiled.ok) {
      this.transition(
        task,
        "failed",
        "planning",
        compiled.error,
        ctx.correlation_id,
        compiled.code,
      );
      return { ok: false, code: compiled.code, error: compiled.error, http_status: 422 };
    }
    const mission = compiled.mission;
    task.attempt += 1;
    task.current_mission_id = mission.mission_id;
    task.mission_ids = [...task.mission_ids, mission.mission_id];
    task.plan = {
      mission_id: mission.mission_id,
      mission_type: mission.mission_type,
      steps: mission.plan.execution_steps.map((step) => ({
        key: step.key,
        agent_id: step.agent_id,
        action: step.action,
        depends_on: step.depends_on,
      })),
      acceptance_criteria: mission.acceptance_criteria,
      required_permissions: mission.required_permissions,
      approval_checkpoints: mission.approval_checkpoints,
      budget: mission.plan.budget,
      plan_approval_required: mission.checkpoint?.plan_approval_required === true,
    };
    task.updated_at = this.clock().toISOString();
    this.store.updateTask(task);
    this.checkpoint(task, { mission_id: mission.mission_id, plan: task.plan }, ctx.correlation_id);
    this.event(
      task,
      "task.planned",
      "success",
      { mission_id: mission.mission_id, mission_type: mission.mission_type },
      ctx.correlation_id,
    );

    if (mission.status === "needs_clarification") {
      task.status = "awaiting_owner_input";
      task.phase = "planning";
      task.clarifications = mission.clarification_questions.slice(0, 10);
      this.store.updateTask(task);
      this.event(
        task,
        "task.clarification_requested",
        "pending",
        { questions: task.clarifications },
        ctx.correlation_id,
      );
      return { ok: true, data: task };
    }

    const approvalRequired = mission.checkpoint?.plan_approval_required === true;
    if (approvalRequired && !task.options.auto_approve_plan) {
      task.status = "awaiting_approval";
      task.phase = "approval";
      this.store.updateTask(task);
      this.event(
        task,
        "task.plan_approval_requested",
        "pending",
        { mission_id: mission.mission_id },
        ctx.correlation_id,
      );
      return { ok: true, data: task };
    }
    if (approvalRequired) {
      const approved = this.ceo.approvePlan(mission.mission_id, {
        actor: ctx.actor,
        correlation_id: ctx.correlation_id,
        note: "Auto-approved by the owner-configured autonomous task policy.",
      });
      if (!approved.ok) {
        this.transition(
          task,
          "failed",
          "approval",
          approved.error,
          ctx.correlation_id,
          approved.code,
        );
        return {
          ok: false,
          code: approved.code,
          error: approved.error,
          http_status: approved.http_status ?? 409,
        };
      }
    }
    return this.launch(task, ctx);
  }

  approvePlan(
    taskIdValue: string,
    ctx: AutonomousContext,
  ): AutonomousOutcome<AutonomousTaskRecord> {
    const guard = this.ownerGuard(ctx);
    if (guard) return guard;
    if (this.isPaused()) {
      return this.fail("OPERATIONS_PAUSED", "The owner kill switch is paused.", 423);
    }
    const task = this.store.getTask(ctx.actor.id, taskIdValue);
    if (!task) return this.fail("TASK_NOT_FOUND", "Autonomous task was not found.", 404);
    if (task.status !== "awaiting_approval" || !task.current_mission_id) {
      return this.fail("TASK_NOT_AWAITING_APPROVAL", "Task is not waiting for plan approval.", 409);
    }
    const approved = this.ceo.approvePlan(task.current_mission_id, {
      actor: ctx.actor,
      correlation_id: ctx.correlation_id,
      note: "Owner approved the autonomous task plan.",
    });
    if (!approved.ok) {
      this.transition(
        task,
        "failed",
        "approval",
        approved.error,
        ctx.correlation_id,
        approved.code,
      );
      return {
        ok: false,
        code: approved.code,
        error: approved.error,
        http_status: approved.http_status ?? 409,
      };
    }
    this.event(task, "task.plan_approved", "success", {}, ctx.correlation_id);
    return this.launch(task, ctx);
  }

  cancel(
    taskIdValue: string,
    reason: string,
    ctx: AutonomousContext,
  ): AutonomousOutcome<AutonomousTaskRecord> {
    const guard = this.ownerGuard(ctx);
    if (guard) return guard;
    const task = this.store.getTask(ctx.actor.id, taskIdValue);
    if (!task) return this.fail("TASK_NOT_FOUND", "Autonomous task was not found.", 404);
    if (
      task.current_mission_id &&
      ["queued", "running", "awaiting_approval", "verifying"].includes(task.status)
    ) {
      const cancelled = this.ceo.cancelMission(
        task.current_mission_id,
        ctx.actor,
        ctx.correlation_id,
        trimText(reason, 500) || "Owner cancelled the autonomous task.",
      );
      if (!cancelled.ok) {
        return {
          ok: false,
          code: cancelled.code,
          error: cancelled.error,
          http_status: cancelled.http_status ?? 409,
        };
      }
    }
    task.status = "cancelled";
    task.phase = "done";
    task.finished_at = this.clock().toISOString();
    task.updated_at = task.finished_at;
    this.store.updateTask(task);
    this.event(task, "task.cancelled", "cancelled", { reason }, ctx.correlation_id);
    this.checkpoint(task, { status: task.status }, ctx.correlation_id);
    return { ok: true, data: task };
  }

  async reconcile(ownerId: string): Promise<{
    scanned: number;
    updated: number;
    completed: number;
    failed: number;
    awaiting_approval: number;
    skipped: number;
  }> {
    if (this.isPaused()) {
      return {
        scanned: 0,
        updated: 0,
        completed: 0,
        failed: 0,
        awaiting_approval: 0,
        skipped: 0,
      };
    }
    const tasks = this.store.listTasks({
      ownerId,
      statuses: AUTONOMOUS_ACTIVE_STATUSES,
      limit: 200,
    });
    const report = {
      scanned: tasks.length,
      updated: 0,
      completed: 0,
      failed: 0,
      awaiting_approval: 0,
      skipped: 0,
    };
    for (const task of tasks) {
      if (this.inFlight.has(task.task_id)) {
        report.skipped += 1;
        continue;
      }
      this.inFlight.add(task.task_id);
      try {
        const before = task.status;
        const updated = await this.reconcileTask(task);
        if (updated.status !== before) report.updated += 1;
        if (updated.status === "completed" || updated.status === "completed_with_findings") {
          report.completed += 1;
        } else if (updated.status === "failed") {
          report.failed += 1;
        } else if (updated.status === "awaiting_approval") {
          report.awaiting_approval += 1;
        }
      } finally {
        this.inFlight.delete(task.task_id);
      }
    }
    return report;
  }

  recover(ownerId: string): Promise<{
    scanned: number;
    updated: number;
    completed: number;
    failed: number;
    awaiting_approval: number;
    skipped: number;
  }> {
    return this.reconcile(ownerId);
  }

  listActiveOwners(): string[] {
    return this.store.listActiveOwners();
  }

  private async reconcileTask(task: AutonomousTaskRecord): Promise<AutonomousTaskRecord> {
    if (!task.current_mission_id) {
      if (
        ["researching", "planning", "queued", "running", "verifying", "recovering"].includes(
          task.status,
        )
      ) {
        return this.failTask(
          task,
          task.status === "researching" || task.status === "planning"
            ? "INTERRUPTED_BEFORE_MISSION"
            : "MISSION_MISSING",
          task.status === "researching" || task.status === "planning"
            ? "The task was interrupted before a mission was created. The owner can start it again."
            : "Task has no current mission to reconcile.",
          task.status === "researching" || task.status === "planning",
        );
      }
      return task;
    }
    const actor = this.resolveOwnerActor(task.owner_id) ?? ownerActor(task.owner_id);
    const ctx: AutonomousContext = {
      actor,
      correlation_id: `corr_autonomous_reconcile_${task.task_id}`,
    };
    const detail = this.ceo.getMissionDetail(task.current_mission_id, task.owner_id);
    if (!detail.ok) {
      if (detail.code === "MISSION_NOT_FOUND") {
        return this.failTask(task, detail.code, detail.error, false);
      }
      return task;
    }
    const mission = detail.data.mission;
    if (mission.status === "waiting_for_approval") {
      return this.transition(task, "awaiting_approval", "approval", null, ctx.correlation_id);
    }
    if (mission.status === "paused") {
      return this.transition(task, "running", "execution", null, ctx.correlation_id);
    }
    if (mission.status === "cancelled") {
      return this.transition(task, "cancelled", "done", null, ctx.correlation_id);
    }
    if (mission.status === "failed") {
      return this.repairOrFail(task, detail.data, ctx);
    }
    if (mission.status === "completed") {
      return this.finalize(task, detail.data, ctx);
    }
    if (mission.status === "running" || mission.status === "compiled") {
      return this.transition(task, "running", "execution", null, ctx.correlation_id);
    }
    return task;
  }

  private async repairOrFail(
    task: AutonomousTaskRecord,
    detail: MissionDetail,
    ctx: AutonomousContext,
  ): Promise<AutonomousTaskRecord> {
    const blockers = detail.progress.blockers
      .map((blocker) => `${blocker.step_key}: ${blocker.code} — ${blocker.message}`)
      .slice(0, 10);
    const error =
      detail.mission.error?.message ??
      blockers[0] ??
      "The mission failed without a recorded error.";
    if (task.attempt >= task.max_attempts) {
      this.rememberFailure(task, error, blockers, ctx);
      return this.failTask(task, detail.mission.error?.code ?? "MISSION_FAILED", error, false);
    }
    this.rememberFailure(task, error, blockers, ctx);
    const repairInstruction = [
      task.objective,
      "",
      "The previous attempt failed. Diagnose the failure, fix the cause, and verify the fix with real execution evidence.",
      `Previous mission: ${detail.mission.mission_id}`,
      `Failure: ${error}`,
      blockers.length > 0
        ? `Blockers:\n${blockers.join("\n")}`
        : "No structured blockers were recorded.",
      "Do not claim success unless the tests and QA step actually pass.",
    ]
      .join("\n")
      .slice(0, 8_000);
    const compiled = this.compiler.compile(
      {
        instruction: repairInstruction,
        project_id: task.project_id,
        workspace_files: task.options.workspace_files,
        research_sources: task.research.evidence.map((entry) => ({
          source_id: entry.source_id,
          title: `${entry.title} (${entry.domain})`,
          notes: entry.excerpt,
          url: entry.url,
          truth_class: entry.truth_class,
        })),
        test_command: task.options.test_command,
        live_test: task.options.live_test,
        use_local_model: task.options.use_local_model,
        engineering_model: task.options.engineering_model,
      },
      { actor: ctx.actor, correlation_id: ctx.correlation_id },
    );
    if (!compiled.ok || compiled.mission.status === "needs_clarification") {
      return this.failTask(
        task,
        "REPAIR_PLANNING_FAILED",
        compiled.ok ? "Repair mission needs owner clarification." : compiled.error,
        false,
      );
    }
    const mission = compiled.mission;
    task.attempt += 1;
    task.current_mission_id = mission.mission_id;
    task.mission_ids = [...task.mission_ids, mission.mission_id];
    task.status = "recovering";
    task.phase = "repair";
    task.error = {
      code: detail.mission.error?.code ?? "MISSION_FAILED",
      message: error,
      retryable: true,
    };
    task.plan = {
      ...task.plan,
      repair_attempt: task.attempt,
      previous_mission_id: detail.mission.mission_id,
    };
    task.updated_at = this.clock().toISOString();
    this.store.updateTask(task);
    this.event(
      task,
      "task.repair_started",
      "pending",
      {
        previous_mission_id: detail.mission.mission_id,
        mission_id: mission.mission_id,
        attempt: task.attempt,
      },
      ctx.correlation_id,
    );
    this.checkpoint(
      task,
      { attempt: task.attempt, mission_id: mission.mission_id },
      ctx.correlation_id,
    );

    const approvalRequired = mission.checkpoint?.plan_approval_required === true;
    if (approvalRequired && !task.options.auto_approve_plan) {
      return this.transition(task, "awaiting_approval", "approval", null, ctx.correlation_id);
    }
    if (approvalRequired) {
      const approved = this.ceo.approvePlan(mission.mission_id, {
        actor: ctx.actor,
        correlation_id: ctx.correlation_id,
        note: "Auto-approved repair under the owner-configured task policy.",
      });
      if (!approved.ok) {
        return this.failTask(task, approved.code, approved.error, false);
      }
    }
    const launched = this.launch(task, ctx);
    return launched.ok ? launched.data : task;
  }

  private finalize(
    task: AutonomousTaskRecord,
    detail: MissionDetail,
    ctx: AutonomousContext,
  ): AutonomousTaskRecord {
    const mission = detail.mission;
    const qaVerdict =
      isPlainObject(mission.result) && typeof mission.result.qa_verdict === "string"
        ? mission.result.qa_verdict
        : null;
    const report = isPlainObject(mission.result?.final_report)
      ? (mission.result.final_report as Record<string, unknown>)
      : {};
    const reportTests = Array.isArray(report.test_results)
      ? report.test_results.filter(isPlainObject)
      : [];
    const stepTests = detail.steps
      .map((step) => step.result)
      .filter(isPlainObject)
      .map((result) => (isPlainObject(result.test_evidence) ? result.test_evidence : null))
      .filter((result): result is Record<string, unknown> => result !== null);
    const testResults = reportTests.length > 0 ? reportTests : stepTests;
    const engineeringSteps = detail.steps
      .filter((step) => step.agent_id === "engineering" || step.action.includes("code"))
      .map((step) => step.key);
    const exitCodes = testResults
      .map((result) => result.exit_code)
      .filter((value): value is number => typeof value === "number");
    const failedTests = testResults.filter(
      (result) =>
        (typeof result.exit_code === "number" && result.exit_code !== 0) ||
        (typeof result.failed === "number" && result.failed > 0) ||
        result.test_failed === true,
    ).length;
    const findings: string[] = [];
    if (!qaVerdict) findings.push("QA verdict is missing.");
    if (qaVerdict === "fail") findings.push("QA verdict is fail.");
    if (engineeringSteps.length > 0 && testResults.length === 0) {
      findings.push("Engineering work has no executed test evidence.");
    }
    if (failedTests > 0) findings.push(`${failedTests} test result(s) failed.`);
    if (
      engineeringSteps.length > 0 &&
      testResults.length > 0 &&
      testResults.some((result) => result.executed !== true)
    ) {
      findings.push("One or more test results were not executed.");
    }
    if (
      engineeringSteps.length > 0 &&
      testResults.length > 0 &&
      testResults.some((result) => result.simulated === true)
    ) {
      findings.push("Simulated test evidence is not accepted.");
    }
    if (
      engineeringSteps.length > 0 &&
      testResults.length > 0 &&
      exitCodes.length !== testResults.length
    ) {
      findings.push("One or more test results have no numeric exit code.");
    }
    if (
      engineeringSteps.length > 0 &&
      testResults.length > 0 &&
      exitCodes.every((code) => code !== 0)
    ) {
      findings.push("No engineering test run exited successfully.");
    }
    const researchEvidence = task.research.evidence.length;
    const evidenceRefs = [
      ...task.research.evidence.map((entry) => entry.evidence_id),
      ...detail.steps
        .map((step) => step.result)
        .filter(isPlainObject)
        .flatMap((result) =>
          Array.isArray(result.evidence_refs)
            ? result.evidence_refs.filter((entry): entry is string => typeof entry === "string")
            : [],
        ),
    ].slice(0, 50);
    const verification: AutonomousVerification = {
      mission_status: mission.status,
      qa_verdict: qaVerdict,
      engineering_steps: engineeringSteps,
      tests_executed: testResults.length,
      test_exit_codes: exitCodes,
      failed_tests: failedTests,
      external_research: researchEvidence > 0,
      evidence_refs: evidenceRefs,
      findings,
      verified: findings.length === 0,
    };
    if (!verification.verified) {
      this.rememberFailure(task, findings.join("; "), findings, ctx);
      return this.failTask(
        task,
        qaVerdict === "fail" ? "QA_FAILED" : "VERIFICATION_FAILED",
        findings.join("; ") || "Mission did not satisfy verification requirements.",
        false,
      );
    }
    task.status = qaVerdict === "pass_with_findings" ? "completed_with_findings" : "completed";
    task.phase = "done";
    task.error = null;
    task.result = {
      mission_id: mission.mission_id,
      mission_type: mission.mission_type,
      qa_verdict: qaVerdict,
      final_report: report,
      verification,
      research_evidence: task.research.evidence.length,
      attempts: task.attempt,
    };
    task.finished_at = this.clock().toISOString();
    task.updated_at = task.finished_at;
    this.store.updateTask(task);
    this.event(task, "task.completed", "success", { verification }, ctx.correlation_id);
    this.checkpoint(task, { status: task.status, verification }, ctx.correlation_id);
    this.rememberOutcome(task, ctx);
    this.audit(ctx, "autonomous.task.completed", "success", task.task_id, {
      qa_verdict: qaVerdict,
      tests_executed: testResults.length,
    });
    return task;
  }

  private launch(
    task: AutonomousTaskRecord,
    ctx: AutonomousContext,
  ): AutonomousOutcome<AutonomousTaskRecord> {
    if (!task.current_mission_id) {
      return this.fail("MISSION_MISSING", "Task has no mission to start.", 409);
    }
    const started = this.ceo.startMission(task.current_mission_id, {
      actor: ctx.actor,
      correlation_id: ctx.correlation_id,
    });
    if (!started.ok) {
      this.transition(task, "failed", "execution", started.error, ctx.correlation_id, started.code);
      return {
        ok: false,
        code: started.code,
        error: started.error,
        http_status: started.http_status ?? 409,
      };
    }
    task.status = "queued";
    task.phase = "execution";
    task.updated_at = this.clock().toISOString();
    this.store.updateTask(task);
    this.event(
      task,
      "task.execution_started",
      "success",
      { mission_id: task.current_mission_id, attempt: task.attempt },
      ctx.correlation_id,
    );
    this.checkpoint(task, { mission_id: task.current_mission_id }, ctx.correlation_id);
    return { ok: true, data: task };
  }

  private compileMission(
    task: AutonomousTaskRecord,
    ctx: AutonomousContext,
  ): { ok: true; mission: MissionRecord } | { ok: false; code: string; error: string } {
    // Untrusted source text is passed to the research executor as fenced
    // sources, never into the mission-classification instruction.
    const instruction = [
      task.objective,
      task.constraints.length > 0
        ? `Owner constraints:\n${task.constraints.map((entry) => `- ${entry}`).join("\n")}`
        : "",
      "Verification requirement: never report completion unless the mission steps, QA, and any engineering tests actually passed.",
    ]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, 12_000);
    const compiled = this.compiler.compile(
      {
        instruction,
        project_id: task.project_id,
        workspace_files: task.options.workspace_files,
        research_sources: task.research.evidence.map((entry) => ({
          source_id: entry.source_id,
          title: `${entry.title} (${entry.domain})`,
          notes: entry.excerpt,
          url: entry.url,
          truth_class: entry.truth_class,
        })),
        test_command: task.options.test_command,
        require_plan_approval: task.options.engineering_model || task.options.live_test,
        live_test: task.options.live_test,
        use_local_model: task.options.use_local_model,
        engineering_model: task.options.engineering_model,
      },
      { actor: ctx.actor, correlation_id: ctx.correlation_id },
    );
    return compiled.ok
      ? { ok: true, mission: compiled.mission }
      : { ok: false, code: compiled.code, error: compiled.error };
  }

  private async performResearch(
    task: AutonomousTaskRecord,
    ctx: AutonomousContext,
  ): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
    const state = emptyResearch();
    state.query = task.research_query;
    state.requested_urls = [...task.research_urls];
    task.research = state;
    const urls = new Set(task.research_urls);
    if (task.research_query && this.search) {
      const searched = await this.search.search(task.research_query, {
        limit: task.options.research_limit,
      });
      if (searched.ok) {
        for (const result of searched.data) {
          if (safeUrl(result.url)) {
            urls.add(result.url);
            state.searched_urls.push(result.url);
          }
        }
      } else {
        state.gaps.push(`Search failed: ${searched.error}`);
      }
    } else if (task.research_query && !this.search) {
      state.gaps.push("No internet search provider is configured.");
    }
    if (urls.size === 0) {
      task.updated_at = this.clock().toISOString();
      this.store.updateTask(task);
      return { ok: true };
    }
    if (!this.research) {
      state.gaps.push("No guarded research service is configured; URL research was not executed.");
      task.updated_at = this.clock().toISOString();
      this.store.updateTask(task);
      return { ok: true };
    }
    for (const url of [...urls].slice(0, task.options.research_limit + task.research_urls.length)) {
      const outcome = await this.research.research(
        {
          actor: ctx.actor,
          owner_id: task.owner_id,
          correlation_id: ctx.correlation_id,
        },
        {
          url,
          claim: task.objective.slice(0, 500),
          project_id: task.project_id,
        },
      );
      if (!outcome.ok) {
        state.gaps.push(`${url}: ${outcome.code} — ${outcome.error}`.slice(0, 500));
        continue;
      }
      const fenced = fenceUntrustedContent(outcome.data.evidence.excerpt, {
        maxChars: 1_800,
        sourceLabel: outcome.data.source.title,
      });
      const evidence: AutonomousResearchEvidence = {
        evidence_id: outcome.data.evidence.evidence_id,
        source_id: outcome.data.source.source_id,
        url: outcome.data.source.url,
        domain: outcome.data.source.domain,
        title: outcome.data.source.title,
        excerpt: outcome.data.evidence.excerpt,
        truth_class: outcome.data.evidence.truth_class,
        confidence: outcome.data.evidence.confidence,
        injection_flags: fenced.matches,
      };
      state.evidence.push(evidence);
      this.rememberResearch(task, evidence, ctx);
      this.event(
        task,
        "task.research_evidence",
        "success",
        {
          evidence_id: evidence.evidence_id,
          url: evidence.url,
          truth_class: evidence.truth_class,
          injection_flags: evidence.injection_flags,
        },
        ctx.correlation_id,
      );
    }
    state.performed = state.evidence.length > 0;
    if (!state.performed) state.gaps.push("No external research evidence was collected.");
    task.research = state;
    task.updated_at = this.clock().toISOString();
    this.store.updateTask(task);
    this.checkpoint(
      task,
      { evidence: state.evidence.length, gaps: state.gaps.length },
      ctx.correlation_id,
    );
    return { ok: true };
  }

  private rememberResearch(
    task: AutonomousTaskRecord,
    evidence: AutonomousResearchEvidence,
    ctx: AutonomousContext,
  ): void {
    if (!this.context) return;
    const remembered = this.context.remember(
      {
        scope: "research",
        project_id: task.project_id,
        title: `Research: ${evidence.title}`.slice(0, 200),
        content: [
          evidence.excerpt,
          `Source: ${evidence.url}`,
          `Truth class: ${evidence.truth_class}; confidence: ${evidence.confidence}`,
        ].join("\n"),
        tags: ["autonomous-core", "research", "external"],
        source: "autonomous_core:research",
        source_reference: evidence.url,
        authority: "externally_sourced",
        confidence: evidence.confidence,
        verification_status: "observed",
      },
      {
        actor: ctx.actor,
        owner_id: task.owner_id,
        correlation_id: ctx.correlation_id,
      },
    );
    if (!remembered.ok) {
      this.event(
        task,
        "task.memory_skipped",
        "pending",
        { reason: remembered.code },
        ctx.correlation_id,
      );
    }
  }

  private rememberOutcome(task: AutonomousTaskRecord, ctx: AutonomousContext): void {
    if (!this.context) return;
    const verification = isPlainObject(task.result.verification) ? task.result.verification : {};
    const content = [
      `Outcome: ${task.status}`,
      `Objective: ${task.objective.slice(0, 1_000)}`,
      `Mission: ${task.current_mission_id ?? "none"}`,
      `Attempts: ${task.attempt}`,
      `QA: ${String(verification.qa_verdict ?? "unknown")}`,
      `Tests executed: ${String(verification.tests_executed ?? 0)}`,
      `External research evidence: ${String(verification.external_research ?? false)}`,
      `Evidence references: ${Array.isArray(verification.evidence_refs) ? verification.evidence_refs.slice(0, 20).join(", ") : "none"}`,
    ].join("\n");
    const remembered = this.context.remember(
      {
        scope: "mission",
        project_id: task.project_id,
        mission_id: task.current_mission_id,
        title: `Autonomous outcome: ${task.objective}`.slice(0, 200),
        content: content.slice(0, 20_000),
        tags: ["autonomous-core", "outcome", task.status],
        source: "autonomous_core:outcome",
        source_reference: task.task_id,
        authority: "experimentally_verified",
        confidence: 0.9,
        verification_status: "confirmed",
      },
      {
        actor: ctx.actor,
        owner_id: task.owner_id,
        correlation_id: ctx.correlation_id,
      },
    );
    if (!remembered.ok) {
      this.event(
        task,
        "task.memory_skipped",
        "pending",
        { reason: remembered.code },
        ctx.correlation_id,
      );
    }
  }

  private rememberFailure(
    task: AutonomousTaskRecord,
    error: string,
    blockers: string[],
    ctx: AutonomousContext,
  ): void {
    if (!this.context) return;
    const remembered = this.context.remember(
      {
        scope: "lesson",
        project_id: task.project_id,
        mission_id: task.current_mission_id,
        title: `Autonomous failure: ${task.objective}`.slice(0, 200),
        content: [
          `Objective: ${task.objective.slice(0, 1_000)}`,
          `Error: ${error.slice(0, 2_000)}`,
          blockers.length > 0 ? `Blockers:\n${blockers.join("\n").slice(0, 5_000)}` : "",
          `Evidence: task ${task.task_id}; mission ${task.current_mission_id ?? "none"}`,
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 20_000),
        tags: ["autonomous-core", "lesson", "failure"],
        source: "autonomous_core:failure",
        source_reference: task.task_id,
        authority: "agent_observed",
        confidence: 0.5,
        verification_status: "observed",
      },
      {
        actor: ctx.actor,
        owner_id: task.owner_id,
        correlation_id: ctx.correlation_id,
      },
    );
    if (!remembered.ok) {
      this.event(
        task,
        "task.memory_skipped",
        "pending",
        { reason: remembered.code },
        ctx.correlation_id,
      );
    }
  }

  private failTask(
    task: AutonomousTaskRecord,
    code: string,
    error: string,
    retryable: boolean,
  ): AutonomousTaskRecord {
    task.status = "failed";
    task.phase = "done";
    task.error = { code, message: error.slice(0, 2_000), retryable };
    task.finished_at = this.clock().toISOString();
    task.updated_at = task.finished_at;
    this.store.updateTask(task);
    this.event(task, "task.failed", "failure", { code, error }, task.task_id);
    this.checkpoint(task, { status: task.status, code }, task.task_id);
    return task;
  }

  private transition(
    task: AutonomousTaskRecord,
    status: AutonomousTaskStatus,
    phase: AutonomousTaskRecord["phase"],
    error: string | null,
    correlationId: string,
    code?: string,
  ): AutonomousTaskRecord {
    task.status = status;
    task.phase = phase;
    if (error)
      task.error = { code: code ?? "TASK_ERROR", message: error.slice(0, 2_000), retryable: false };
    if (status === "failed" || status === "cancelled")
      task.finished_at = this.clock().toISOString();
    task.updated_at = this.clock().toISOString();
    this.store.updateTask(task);
    this.event(
      task,
      status === "failed" ? "task.failed" : `task.${status}`,
      status === "failed" ? "failure" : "success",
      error ? { code, error } : {},
      correlationId,
    );
    this.checkpoint(task, { status, phase }, correlationId);
    return task;
  }

  private missionSummary(missionId: string, ownerId: string): Record<string, unknown> | null {
    const detail = this.ceo.getMissionDetail(missionId, ownerId);
    if (!detail.ok) return null;
    return {
      mission_id: detail.data.mission.mission_id,
      status: detail.data.mission.status,
      objective: detail.data.mission.objective,
      mission_type: detail.data.mission.mission_type,
      progress: detail.data.progress,
      qa_verdict:
        isPlainObject(detail.data.mission.result) &&
        typeof detail.data.mission.result.qa_verdict === "string"
          ? detail.data.mission.result.qa_verdict
          : null,
      final_report: detail.data.mission.result?.final_report ?? null,
    };
  }

  private ownerGuard(
    ctx: AutonomousContext,
  ): { ok: false; code: string; error: string; http_status: number } | null {
    if (ctx.actor.type !== "owner" || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: "OWNER_AUTHENTICATION_REQUIRED",
        error: "Only the authenticated owner may use the autonomous core.",
        http_status: 403,
      };
    }
    return null;
  }

  private fail<T = never>(code: string, error: string, httpStatus: number): AutonomousOutcome<T> {
    return { ok: false, code, error, http_status: httpStatus };
  }

  private event(
    task: AutonomousTaskRecord,
    eventType: string,
    outcome: string,
    data: Record<string, unknown>,
    correlationId: string,
  ): void {
    try {
      this.store.appendEvent({
        task_id: task.task_id,
        owner_id: task.owner_id,
        event_type: eventType,
        phase: task.phase,
        actor_id: task.owner_id,
        outcome,
        data,
        created_at: this.clock().toISOString(),
      });
    } catch {
      // Event persistence must never hide the task outcome.
    }
    this.audit(
      { actor: ownerActor(task.owner_id), correlation_id: correlationId },
      `autonomous.${eventType}`,
      outcome === "failure" ? "failure" : outcome === "cancelled" ? "cancelled" : "success",
      task.task_id,
      data,
    );
  }

  private checkpoint(
    task: AutonomousTaskRecord,
    state: Record<string, unknown>,
    _correlationId: string,
  ): void {
    try {
      this.store.addCheckpoint({
        checkpoint_id: `acp_${crypto.randomUUID()}`,
        task_id: task.task_id,
        owner_id: task.owner_id,
        phase: task.phase,
        state,
        created_at: this.clock().toISOString(),
      });
    } catch {
      // Checkpoints are advisory if the database is under pressure.
    }
  }

  private audit(
    ctx: AutonomousContext,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending" | "cancelled",
    taskIdValue: string,
    metadata: Record<string, unknown> = {},
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type === "owner" ? "owner" : "agent",
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "task",
      resource_id: taskIdValue,
      action: "mission:start",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
