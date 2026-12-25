import crypto from 'node:crypto';

import type { PolicyActor } from '../../core/policy/index.ts';
import type {
  AgentBrain,
  AgentDecision,
  AgentLoopOptions,
  AgentLoopStore,
  AgentRepositoryContext,
  AgentRunRecord,
  AgentStepRecord,
  AgentToolGateway,
  StartAgentRunInput,
} from './agent-loop-types.ts';
import { AgentLoopGuard } from './loop-guard.ts';

const MAX_OBJECTIVE_CHARS = 8_000;
const MAX_CONSECUTIVE_ERRORS = 2;

function nowIso(clock: () => Date): string {
  return clock().toISOString();
}

function agentActor(agentId: string): PolicyActor {
  return {
    id: agentId,
    type: 'agent',
    trusted_autonomy_level: 'L3',
    trusted_authenticated: false,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { value };
}

export class ReactAgentLoop {
  private readonly store: AgentLoopStore;
  private readonly brain: AgentBrain;
  private readonly tools: AgentToolGateway;
  private readonly auditLogger: AgentLoopOptions['auditLogger'];
  private readonly businessService: AgentLoopOptions['businessService'];
  private readonly contextService: AgentLoopOptions['contextService'];
  private readonly memoryAccessResolver?: AgentLoopOptions['memoryAccessResolver'];
  private readonly skillCatalog: AgentLoopOptions['skillCatalog'];
  private readonly clock: () => Date;
  private readonly defaultMaxSteps: number;
  private readonly defaultDeadlineMs: number;
  private readonly maxConsecutiveErrors: number;
  private readonly loopGuardOptions: AgentLoopOptions['loopGuard'];
  private readonly loopGuards = new Map<string, AgentLoopGuard>();
  private readonly repositoryContexts = new Map<string, AgentRepositoryContext | null>();
  private readonly repositoryContextProvider: AgentLoopOptions['repositoryContextProvider'];
  private readonly lifecycleHooks?: AgentLoopOptions['lifecycleHooks'];
  private readonly onRunCompleted?: AgentLoopOptions['onRunCompleted'];

  constructor(options: AgentLoopOptions) {
    this.store = options.store;
    this.brain = options.brain;
    this.tools = options.tools;
    this.auditLogger = options.auditLogger;
    this.businessService = options.businessService;
    this.contextService = options.contextService;
    this.memoryAccessResolver = options.memoryAccessResolver;
    this.skillCatalog = options.skillCatalog ?? null;
    this.clock = options.clock ?? (() => new Date());
    this.defaultMaxSteps = Math.min(Math.max(options.defaultMaxSteps ?? 12, 1), 32);
    this.defaultDeadlineMs = Math.max(options.defaultDeadlineMs ?? 10 * 60_000, 1_000);
    this.maxConsecutiveErrors = Math.max(
      options.maxConsecutiveErrors ?? MAX_CONSECUTIVE_ERRORS,
      1,
    );
    this.loopGuardOptions = options.loopGuard;
    this.repositoryContextProvider = options.repositoryContextProvider ?? null;
    this.lifecycleHooks = options.lifecycleHooks;
    this.onRunCompleted = options.onRunCompleted;
  }

  async start(input: StartAgentRunInput): Promise<AgentRunRecord> {
    const objective = input.objective.trim();
    if (objective.length < 8 || objective.length > MAX_OBJECTIVE_CHARS) {
      throw new Error(`Agent objective must be 8-${MAX_OBJECTIVE_CHARS} characters.`);
    }
    const now = this.clock();
    const run: AgentRunRecord = {
      run_id: `run_${crypto.randomUUID()}`,
      owner_id: input.owner_id,
      agent_id: input.agent_id,
      project_id: input.project_id ?? null,
      mission_id: input.mission_id ?? null,
      objective,
      status: 'running',
      current_step: 0,
      max_steps: Math.min(Math.max(input.max_steps ?? this.defaultMaxSteps, 1), 32),
      deadline_at: new Date(
        now.getTime() + Math.max(input.deadline_ms ?? this.defaultDeadlineMs, 1_000),
      ).toISOString(),
      result: null,
      error: null,
      checkpoint: { completed_steps: [] },
      version: 1,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      finished_at: null,
    };
    const created = this.store.createRun(run);
    this.store.appendEvent({
      run_id: created.run_id,
      event_type: 'run.started',
      payload: { objective: created.objective, max_steps: created.max_steps },
      created_at: nowIso(this.clock),
    });
    if (!this.audit(created, 'agent.run.started', 'success', 'agent:plan')) {
      return this.finish(created, 'blocked', {
        error: { code: 'AUDIT_STORAGE_FAILURE', message: 'Audit logging failed.' },
      });
    }
    if (this.lifecycleHooks) {
      const startHook = this.lifecycleHooks.evaluate({
        point: 'session_start',
        actorId: created.agent_id,
        missionId: created.mission_id ?? undefined,
        payload: {
          run_id: created.run_id,
          agent_id: created.agent_id,
          project_id: created.project_id,
          objective: created.objective,
        },
      });
      if (!startHook.allow) {
        return this.finish(created, 'blocked', {
          error: {
            code: 'ECC_SESSION_START_BLOCKED',
            message: startHook.reason ?? 'Blocked by session_start lifecycle hook.',
          },
        });
      }
    }
    this.loopGuards.set(created.run_id, new AgentLoopGuard(this.loopGuardOptions));
    await this.loadRepositoryContext(created);
    return this.advance(created);
  }

  async resume(
    runId: string,
    ownerId: string,
    options: { approval_id?: string | null } = {},
  ): Promise<AgentRunRecord | null> {
    const run = this.store.getRun(runId, ownerId);
    if (!run) return null;
    if (run.status === 'approval_required') {
      if (!options.approval_id) return run;
      return this.resumeApprovedStep(run, options.approval_id);
    }
    if (!['running', 'queued'].includes(run.status)) {
      return run;
    }
    const resumed = this.store.updateRun({
      runId,
      ownerId,
      status: 'running',
      updatedAt: nowIso(this.clock),
    });
    if (!resumed) return null;
    this.store.appendEvent({
      run_id: runId,
      event_type: 'run.resumed',
      payload: { current_step: resumed.current_step },
      created_at: nowIso(this.clock),
    });
    this.loopGuardFor(runId).reset();
    await this.loadRepositoryContext(resumed);
    return this.advance(resumed);
  }

  private async resumeApprovedStep(
    run: AgentRunRecord,
    approvalId: string,
  ): Promise<AgentRunRecord> {
    const steps = this.store.listSteps(run.run_id);
    const pending = steps.find(
      (step) => step.step_number === run.current_step && step.status === 'blocked',
    );
    if (!pending || !pending.tool_name || !pending.tool_args) {
      return run;
    }
    const resumed = this.store.updateRun({
      runId: run.run_id,
      ownerId: run.owner_id,
      status: 'running',
      updatedAt: nowIso(this.clock),
    });
    if (!resumed) return run;
    this.store.appendEvent({
      run_id: run.run_id,
      event_type: 'run.resumed_with_approval',
      payload: { step_number: run.current_step, approval_id: approvalId },
      created_at: nowIso(this.clock),
    });
    const result = await this.tools.execute({
      run_id: run.run_id,
      tool_name: pending.tool_name,
      args: pending.tool_args,
      actor: agentActor(run.agent_id),
      owner_id: run.owner_id,
      correlation_id: `corr_${run.run_id}_${run.current_step}_approved`,
      approval_id: approvalId,
    });
    if (result.status !== 'success') {
      this.store.updateStep({
        stepId: pending.step_id,
        status: result.status === 'approval_required' ? 'blocked' : 'failed',
        observation: result.observation,
        error: result.error,
        finishedAt: nowIso(this.clock),
      });
      this.store.appendEvent({
        run_id: run.run_id,
        event_type:
          result.status === 'approval_required'
            ? 'run.approval_required'
            : 'tool.failed',
        payload: { step_number: run.current_step, tool: pending.tool_name, ...result.error },
        created_at: nowIso(this.clock),
      });
      if (result.status === 'approval_required') {
        return this.finish(run, 'approval_required', {
          result: {
            approval_id: result.approval_id ?? approvalId,
            tool: pending.tool_name,
            step_number: run.current_step,
          },
        });
      }
      this.writeLesson(
        run,
        `Approved tool ${pending.tool_name} failed.`,
        result.error?.message ?? 'Unknown failure.',
      );
      return this.finish(run, 'blocked', {
        error: result.error ?? { code: 'TOOL_FAILED', message: 'Tool execution failed.' },
      });
    }
    this.store.updateStep({
      stepId: pending.step_id,
      status: 'complete',
      observation: result.observation,
      finishedAt: nowIso(this.clock),
    });
    this.store.appendEvent({
      run_id: run.run_id,
      event_type: 'tool.completed',
      payload: { step_number: run.current_step, tool: pending.tool_name },
      created_at: nowIso(this.clock),
    });
    this.loopGuardFor(run.run_id).reset();
    await this.loadRepositoryContext(run);
    return this.advance(this.advanceStep(run, run.current_step));
  }

  async cancel(runId: string, ownerId: string): Promise<AgentRunRecord | null> {
    const run = this.store.getRun(runId, ownerId);
    if (!run) return null;
    if (['done', 'cancelled', 'blocked'].includes(run.status)) return run;
    const updated = this.store.updateRun({
      runId,
      ownerId,
      status: 'cancelled',
      finishedAt: nowIso(this.clock),
      updatedAt: nowIso(this.clock),
    });
    this.store.appendEvent({
      run_id: runId,
      event_type: 'run.cancelled',
      payload: {},
      created_at: nowIso(this.clock),
    });
    this.loopGuards.delete(runId);
    this.repositoryContexts.delete(runId);
    return updated;
  }

  private async loadRepositoryContext(run: AgentRunRecord): Promise<void> {
    if (!this.repositoryContextProvider) return;
    try {
      const context = await this.repositoryContextProvider(run);
      this.repositoryContexts.set(run.run_id, context);
      if (context) {
        this.audit(run, 'agent.repository_context.injected', 'success', 'agent:plan', {
          paths: context.paths,
          warnings: context.warnings,
          evidence: context.evidence,
          prompt_chars: context.prompt_text.length,
        });
      } else if (run.project_id) {
        this.audit(run, 'agent.repository_context.unavailable', 'pending', 'agent:plan', {
          reason: 'No authorized repository context was resolved for this run.',
        });
      }
    } catch (err) {
      this.repositoryContexts.set(run.run_id, null);
      this.audit(run, 'agent.repository_context.unavailable', 'failure', 'agent:plan', {
        error: err instanceof Error ? err.message : 'Repository context provider failed.',
      });
    }
  }

  private async advance(initial: AgentRunRecord): Promise<AgentRunRecord> {
    let run = initial;
    let consecutiveErrors = 0;
    let retryCorrection: { trigger: string; wrongApproach: string } | null = null;

    while (run.current_step < run.max_steps) {
      if (run.deadline_at && new Date(run.deadline_at).getTime() <= this.clock().getTime()) {
        return this.finish(run, 'budget_exhausted', {
          error: { code: 'DEADLINE_EXCEEDED', message: 'Agent run deadline was reached.' },
        });
      }

      const existingSteps = this.store.listSteps(run.run_id);
      const existingAtStep = existingSteps.find(
        (step) => step.step_number === run.current_step,
      );
      if (existingAtStep?.status === 'complete') {
        run = this.advanceStep(run, run.current_step);
        continue;
      }
      if (existingAtStep?.status === 'blocked' && existingAtStep.tool_name) {
        return this.finish(run, 'approval_required', {
          result: {
            approval_id:
              typeof run.result?.approval_id === 'string'
                ? run.result.approval_id
                : null,
            tool: existingAtStep.tool_name,
            step_number: run.current_step,
          },
        });
      }
      if (existingAtStep) {
        this.store.updateStep({
          stepId: existingAtStep.step_id,
          status: 'failed',
          error: {
            code: 'INTERRUPTED_STEP',
            message: 'Step was interrupted before completion.',
          },
          finishedAt: nowIso(this.clock),
        });
        run = this.advanceStep(run, run.current_step);
        continue;
      }

      const stepNumber = run.current_step;
      const step = this.store.createStep({
        step_id: `step_${crypto.randomUUID()}`,
        run_id: run.run_id,
        step_number: stepNumber,
        status: 'running',
        decision: null,
        tool_name: null,
        tool_args: null,
        observation: null,
        error: null,
        started_at: nowIso(this.clock),
        finished_at: null,
      });
      this.store.appendEvent({
        run_id: run.run_id,
        event_type: 'step.started',
        payload: { step_number: stepNumber },
        created_at: nowIso(this.clock),
      });

      const prior = this.store.listSteps(run.run_id).filter((entry) => entry.step_id !== step.step_id);
      const grounding = this.businessGrounding(run);
      const lessons = this.retrieveLessons(run);

      let decision: AgentDecision;
      try {
        decision = await this.brain.decide({
          run,
          stepNumber,
          tools: this.tools.listTools(run.agent_id, {
            actor: agentActor(run.agent_id),
            owner_id: run.owner_id,
            correlation_id: `corr_${run.run_id}_${stepNumber}`,
          }),
          observations: prior.slice(-20).map((entry) => ({
            step_number: entry.step_number,
            tool_name: entry.tool_name,
            status: entry.status,
            observation: entry.observation,
            error: entry.error,
          })),
          business_grounding: grounding.text,
          lessons,
          available_skills: this.skillCatalog?.listForAgent(run.owner_id, run.agent_id, run.objective) ?? [],
          repository_context: this.repositoryContexts.get(run.run_id)?.prompt_text ?? null,
        });
      } catch (err) {
        consecutiveErrors += 1;
        const message = err instanceof Error ? err.message : 'Agent decision failed.';
        this.store.updateStep({
          stepId: step.step_id,
          status: 'failed',
          error: { code: 'INVALID_AGENT_DECISION', message },
          finishedAt: nowIso(this.clock),
        });
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'step.failed',
          payload: { step_number: stepNumber, code: 'INVALID_AGENT_DECISION' },
          created_at: nowIso(this.clock),
        });
        if (consecutiveErrors >= this.maxConsecutiveErrors) {
          this.writeLesson(run, 'Invalid agent decisions repeated.', message);
          return this.finish(run, 'blocked', {
            error: { code: 'INVALID_AGENT_DECISION', message },
          });
        }
        run = this.advanceStep(run, stepNumber);
        continue;
      }

      if (decision.type === 'final') {
        this.store.updateStep({
          stepId: step.step_id,
          status: 'complete',
          decision: asRecord(decision),
          observation: { answer: decision.answer },
          finishedAt: nowIso(this.clock),
        });
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'step.completed',
          payload: { step_number: stepNumber, decision: 'final' },
          created_at: nowIso(this.clock),
        });
        return this.finish(run, 'done', { result: { answer: decision.answer } });
      }

      if (decision.type === 'needs_owner_input') {
        this.store.updateStep({
          stepId: step.step_id,
          status: 'complete',
          decision: asRecord(decision),
          observation: { question: decision.question },
          finishedAt: nowIso(this.clock),
        });
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'run.needs_owner_input',
          payload: { step_number: stepNumber, question: decision.question },
          created_at: nowIso(this.clock),
        });
        return this.finish(run, 'needs_owner_input', {
          result: { question: decision.question },
        });
      }

      const loopVerdict = this.loopGuardFor(run.run_id).check(decision.tool, decision.args);
      if (loopVerdict.warned) {
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'step.loop_warning',
          payload: {
            step_number: stepNumber,
            tool: decision.tool,
            reason: loopVerdict.reason,
          },
          created_at: nowIso(this.clock),
        });
      }
      if (loopVerdict.blocked) {
        this.store.updateStep({
          stepId: step.step_id,
          status: 'failed',
          decision: asRecord(decision),
          toolName: decision.tool,
          toolArgs: decision.args,
          error: { code: 'LOOP_DETECTED', message: loopVerdict.reason },
          finishedAt: nowIso(this.clock),
        });
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'run.loop_detected',
          payload: {
            step_number: stepNumber,
            tool: decision.tool,
            reason: loopVerdict.reason,
          },
          created_at: nowIso(this.clock),
        });
        this.writeLesson(
          run,
          `Tool ${decision.tool} entered a repetitive loop.`,
          loopVerdict.reason,
          'Stop repeating the same call and choose a different bounded action or ask the owner.',
        );
        return this.finish(run, 'blocked', {
          error: { code: 'LOOP_DETECTED', message: loopVerdict.reason },
        });
      }

      const tool = this.tools
        .listTools(run.agent_id, {
          actor: agentActor(run.agent_id),
          owner_id: run.owner_id,
          correlation_id: `corr_${run.run_id}_${stepNumber}`,
        })
        .find((entry) => entry.name === decision.tool);
      this.store.updateStep({
        stepId: step.step_id,
        status: 'running',
        decision: asRecord(decision),
        toolName: decision.tool,
        toolArgs: decision.args,
        finishedAt: nowIso(this.clock),
      });
      this.store.appendEvent({
        run_id: run.run_id,
        event_type: 'tool.requested',
        payload: {
          step_number: stepNumber,
          tool: decision.tool,
          rationale: decision.rationale,
          risk_level: tool?.risk_level ?? 'unknown',
        },
        created_at: nowIso(this.clock),
      });

      const result = await this.tools.execute({
        run_id: run.run_id,
        tool_name: decision.tool,
        args: decision.args,
        actor: agentActor(run.agent_id),
        owner_id: run.owner_id,
        correlation_id: `corr_${run.run_id}_${stepNumber}`,
      });

      if (result.status === 'approval_required') {
        this.store.updateStep({
          stepId: step.step_id,
          status: 'blocked',
          observation: result.observation,
          error: result.error,
          finishedAt: nowIso(this.clock),
        });
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'run.approval_required',
          payload: {
            step_number: stepNumber,
            tool: decision.tool,
            approval_id: result.approval_id ?? null,
          },
          created_at: nowIso(this.clock),
        });
        return this.finish(run, 'approval_required', {
          result: {
            approval_id: result.approval_id ?? null,
            tool: decision.tool,
            step_number: stepNumber,
          },
        });
      }

      if (result.status === 'denied') {
        this.store.updateStep({
          stepId: step.step_id,
          status: 'failed',
          observation: result.observation,
          error: result.error,
          finishedAt: nowIso(this.clock),
        });
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'tool.denied',
          payload: { step_number: stepNumber, tool: decision.tool, ...result.error },
          created_at: nowIso(this.clock),
        });
        this.writeLesson(run, `Tool ${decision.tool} was denied.`, result.error?.message ?? '');
        return this.finish(run, 'blocked', {
          error: result.error ?? { code: 'TOOL_DENIED', message: 'Tool execution denied.' },
        });
      }

      if (result.status === 'error') {
        consecutiveErrors += 1;
        this.store.updateStep({
          stepId: step.step_id,
          status: 'failed',
          observation: result.observation,
          error: result.error,
          finishedAt: nowIso(this.clock),
        });
        this.store.appendEvent({
          run_id: run.run_id,
          event_type: 'tool.failed',
          payload: { step_number: stepNumber, tool: decision.tool, ...result.error },
          created_at: nowIso(this.clock),
        });
        const canRetry =
          result.retryable === true &&
          result.destructive !== true &&
          consecutiveErrors < this.maxConsecutiveErrors;
        if (!canRetry) {
          this.writeLesson(
            run,
            `Tool ${decision.tool} failed without a safe retry.`,
            result.error?.message ?? 'Unknown tool failure.',
          );
          return this.finish(run, 'blocked', {
            error: result.error ?? { code: 'TOOL_FAILED', message: 'Tool execution failed.' },
          });
        }
        retryCorrection = {
          trigger: `Tool ${decision.tool} failed; a corrected retry succeeded.`,
          wrongApproach: result.error?.message ?? 'Unknown tool failure.',
        };
        run = this.advanceStep(run, stepNumber);
        continue;
      }

      consecutiveErrors = 0;
      if (retryCorrection) {
        this.writeLesson(
          run,
          retryCorrection.trigger,
          retryCorrection.wrongApproach,
          'The retry used a different bounded tool call after inspecting the observation.',
        );
        retryCorrection = null;
      }
      this.store.updateStep({
        stepId: step.step_id,
        status: 'complete',
        observation: result.observation,
        finishedAt: nowIso(this.clock),
      });
      this.store.appendEvent({
        run_id: run.run_id,
        event_type: 'tool.completed',
        payload: { step_number: stepNumber, tool: decision.tool },
        created_at: nowIso(this.clock),
      });
      run = this.advanceStep(run, stepNumber);
    }

    return this.finish(run, 'budget_exhausted', {
      error: {
        code: 'STEP_BUDGET_EXHAUSTED',
        message: `Agent run reached its ${run.max_steps}-step budget.`,
      },
    });
  }

  private loopGuardFor(runId: string): AgentLoopGuard {
    const existing = this.loopGuards.get(runId);
    if (existing) return existing;
    const created = new AgentLoopGuard(this.loopGuardOptions);
    this.loopGuards.set(runId, created);
    return created;
  }

  private advanceStep(run: AgentRunRecord, stepNumber: number): AgentRunRecord {
    const checkpoint = {
      ...run.checkpoint,
      completed_steps: [
        ...((Array.isArray(run.checkpoint.completed_steps)
          ? run.checkpoint.completed_steps
          : []) as number[]),
        stepNumber,
      ],
      last_step: stepNumber,
    };
    const updated = this.store.updateRun({
      runId: run.run_id,
      ownerId: run.owner_id,
      currentStep: stepNumber + 1,
      checkpoint,
      updatedAt: nowIso(this.clock),
    });
    return updated ?? run;
  }

  private finish(
    run: AgentRunRecord,
    status: AgentRunRecord['status'],
    options: {
      result?: Record<string, unknown>;
      error?: { code: string; message: string };
    } = {},
  ): AgentRunRecord {
    const now = nowIso(this.clock);
    const updated = this.store.updateRun({
      runId: run.run_id,
      ownerId: run.owner_id,
      status,
      result: options.result ?? run.result,
      error: options.error ?? null,
      finishedAt: now,
      updatedAt: now,
    });
    this.store.appendEvent({
      run_id: run.run_id,
      event_type: `run.${status}`,
      payload: { result: options.result ?? null, error: options.error ?? null },
      created_at: now,
    });
    this.audit(
      run,
      `agent.run.${status}`,
      status === 'done' ? 'success' : status === 'blocked' ? 'failure' : 'pending',
      'agent:plan',
    );
    if (this.lifecycleHooks) {
      this.lifecycleHooks.evaluate({
        point: 'session_end',
        actorId: run.agent_id,
        missionId: run.mission_id ?? undefined,
        payload: { run_id: run.run_id, status, error: options.error ?? null },
      });
    }
    this.loopGuards.delete(run.run_id);
    this.repositoryContexts.delete(run.run_id);
    if (status === 'done') {
      try {
        this.onRunCompleted?.(updated ?? run, this.store.listSteps(run.run_id));
      } catch {
        // Learning from a completed run is advisory and must not alter the run result.
      }
    }
    return updated ?? run;
  }

  private businessGrounding(run: AgentRunRecord): {
    text: string;
    brief_id: string | null;
    version: number;
    status: string;
  } {
    if (!this.businessService) {
      return { text: '', brief_id: null, version: 0, status: 'unavailable' };
    }
    try {
      const brief = this.businessService.briefContext(run.owner_id, { maxChars: 4_000 });
      return {
        text: brief.text,
        brief_id: brief.brief_id,
        version: brief.version,
        status: brief.status,
      };
    } catch {
      return { text: '', brief_id: null, version: 0, status: 'unavailable' };
    }
  }

  private retrieveLessons(run: AgentRunRecord): string {
    if (!this.contextService) return '';
    try {
      const selection = this.contextService.retrieve(
        {
          actor: agentActor(run.agent_id),
          owner_id: run.owner_id,
          correlation_id: `corr_${run.run_id}_lessons`,
        },
        {
          query: run.objective,
          project_id: run.project_id,
          scopes: ['lesson'],
          limit: 5,
          max_chars: 2_000,
          include_restricted: false,
          memory_access: this.memoryAccessResolver?.(run.agent_id) ?? undefined,
        },
      );
      return selection.entries
        .map((entry) => `- ${entry.title}: ${entry.content}`)
        .join('\n');
    } catch {
      return '';
    }
  }

  private writeLesson(
    run: AgentRunRecord,
    trigger: string,
    wrongApproach: string,
    correctApproach = 'inspect the observation and choose a different bounded tool call.',
    evidence = `run=${run.run_id} step=${run.current_step} agent=${run.agent_id}`,
  ): void {
    if (!this.contextService || !run.project_id) return;
    try {
      this.contextService.remember(
        {
          scope: 'lesson',
          project_id: run.project_id,
          mission_id: run.mission_id,
          agent_id: run.agent_id,
          title: trigger.slice(0, 120),
          content: [
            `Trigger: ${trigger}`,
            `Wrong approach: ${wrongApproach}`,
            `Correct approach: ${correctApproach}`,
            `Evidence: ${evidence}`,
          ].join('\n'),
          tags: ['agent-loop', 'failure', 'recovery'],
          sensitivity: 'internal',
          source: 'agent-loop',
          confidence: 0.7,
        },
        {
          actor: agentActor(run.agent_id),
          owner_id: run.owner_id,
          correlation_id: `corr_${run.run_id}_lesson`,
        },
      );
    } catch {
      // A lesson is advisory; the run still fails closed.
    }
  }

  private audit(
    run: AgentRunRecord,
    eventType: string,
    outcome: 'success' | 'failure' | 'denied' | 'pending' | 'cancelled',
    action: string,
    metadata: Record<string, unknown> = {},
  ): boolean {
    try {
      const result = this.auditLogger.logEvent({
        actor_type: 'agent',
        actor_id: run.agent_id,
        event_type: eventType,
        resource_type: 'agent',
        resource_id: run.run_id,
        action,
        outcome,
        metadata: {
          owner_id: run.owner_id,
          status: run.status,
          step: run.current_step,
          ...metadata,
        },
        correlation_id: `corr_${run.run_id}`,
      });
      return result.ok;
    } catch {
      return false;
    }
  }
}

export function summarizeRun(run: AgentRunRecord, steps: AgentStepRecord[]): {
  run: AgentRunRecord;
  steps: AgentStepRecord[];
  timeline: Array<{ step: number; tool: string | null; status: string }>;
} {
  return {
    run,
    steps,
    timeline: steps.map((step) => ({
      step: step.step_number,
      tool: step.tool_name,
      status: step.status,
    })),
  };
}
