import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import { renderBuildBrief, validateBuildBrief } from './build-brief.ts';
import { HumanTriggeredBuilderClient } from './builder-client.ts';
import { SqliteSelfBuildStore } from './sqlite-self-build-store.ts';
import type {
  BuildBriefInput,
  BuildBriefRecord,
  BuilderClient,
  SelfBuildContext,
  SelfBuildJobRecord,
  SelfBuildKillSwitch,
  SelfBuildOutcome,
  SelfBuildStore,
} from './self-build-types.ts';

export interface SelfBuildServiceOptions {
  store?: SelfBuildStore;
  dbPath?: string;
  auditLogger: AuditLogger;
  builderClient?: BuilderClient;
  killSwitch?: SelfBuildKillSwitch;
  allowExternalBuilder?: boolean;
  dailyLimit?: number;
  maxBudgetUsd?: number;
  clock?: () => Date;
}

export class SelfBuildService {
  private readonly store: SelfBuildStore;
  private readonly auditLogger: AuditLogger;
  private readonly builderClient: BuilderClient;
  private readonly killSwitch?: SelfBuildKillSwitch;
  private readonly allowExternalBuilder: boolean;
  private readonly dailyLimit: number;
  private readonly maxBudgetUsd: number;
  private readonly clock: () => Date;

  constructor(options: SelfBuildServiceOptions) {
    if (options.store) {
      this.store = options.store;
    } else if (options.dbPath) {
      this.store = new SqliteSelfBuildStore({ dbPath: options.dbPath });
    } else {
      throw new Error('SelfBuildService requires a store or dbPath.');
    }
    this.auditLogger = options.auditLogger;
    this.builderClient = options.builderClient ?? new HumanTriggeredBuilderClient();
    this.killSwitch = options.killSwitch;
    this.allowExternalBuilder =
      options.allowExternalBuilder ??
      process.env.TEJAURA_SELF_BUILD_ALLOW_EXTERNAL_BUILDER === '1';
    this.dailyLimit = Math.max(1, Math.min(50, options.dailyLimit ?? 3));
    this.maxBudgetUsd = Math.max(0, options.maxBudgetUsd ?? 25);
    this.clock = options.clock ?? (() => new Date());
  }

  status(): {
    mode: BuilderClient['mode'];
    provider_id: string;
    external_builder_allowed: boolean;
    daily_limit: number;
    max_budget_usd: number;
  } {
    return {
      mode: this.builderClient.mode,
      provider_id: this.builderClient.providerId,
      external_builder_allowed: this.allowExternalBuilder,
      daily_limit: this.dailyLimit,
      max_budget_usd: this.maxBudgetUsd,
    };
  }

  createBrief(
    ctx: SelfBuildContext,
    input: BuildBriefInput,
  ): SelfBuildOutcome<{ brief: BuildBriefRecord }> {
    const validated = validateBuildBrief(input);
    if (!validated.ok) return validated;
    if (
      validated.data.budget_usd !== undefined &&
      validated.data.budget_usd > this.maxBudgetUsd
    ) {
      return {
        ok: false,
        code: 'BUILD_BUDGET_EXCEEDED',
        error: `budget_usd exceeds the configured limit of ${this.maxBudgetUsd}.`,
      };
    }
    if (this.countBriefsToday(ctx.owner_id) >= this.dailyLimit) {
      return {
        ok: false,
        code: 'BUILD_DAILY_LIMIT_REACHED',
        error: `The daily build brief limit of ${this.dailyLimit} has been reached.`,
      };
    }
    const now = this.clock().toISOString();
    const brief: BuildBriefRecord = {
      brief_id: `bb_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      project_id: validated.data.project_id ?? null,
      problem: validated.data.problem,
      capability_gap: validated.data.capability_gap ?? '',
      evidence_refs: validated.data.evidence_refs,
      acceptance_tests: validated.data.acceptance_tests,
      files_likely_touched: validated.data.files_likely_touched,
      rollback_plan: validated.data.rollback_plan,
      budget_usd: validated.data.budget_usd ?? null,
      status: 'draft',
      created_at: now,
      updated_at: now,
      version: 1,
    };
    this.store.createBrief(brief);
    this.audit(ctx, 'self_build.brief.created', 'success', brief.brief_id, {
      acceptance_tests: brief.acceptance_tests.length,
    });
    return { ok: true, data: { brief } };
  }

  listBriefs(ctx: SelfBuildContext, limit = 50): BuildBriefRecord[] {
    return this.store.listBriefs(ctx.owner_id, limit);
  }

  getBrief(ctx: SelfBuildContext, briefId: string): SelfBuildOutcome<{ brief: BuildBriefRecord }> {
    const brief = this.store.getBrief(briefId, ctx.owner_id);
    if (!brief) {
      return { ok: false, code: 'BUILD_BRIEF_NOT_FOUND', error: 'Build brief not found.' };
    }
    return { ok: true, data: { brief } };
  }

  renderBrief(ctx: SelfBuildContext, briefId: string): SelfBuildOutcome<{ markdown: string }> {
    const result = this.getBrief(ctx, briefId);
    if (!result.ok) return result;
    return { ok: true, data: { markdown: renderBuildBrief(result.data.brief) } };
  }

  async submitBrief(
    ctx: SelfBuildContext,
    briefId: string,
  ): Promise<SelfBuildOutcome<{ job: SelfBuildJobRecord }>> {
    if (ctx.actor.type !== 'owner') {
      return {
        ok: false,
        code: 'OWNER_ONLY',
        error: 'Only the owner can submit a build brief.',
      };
    }
    if (this.killSwitch?.isPaused()) {
      return {
        ok: false,
        code: 'OPERATIONS_PAUSED',
        error: 'The kill switch is paused.',
      };
    }
    const brief = this.store.getBrief(briefId, ctx.owner_id);
    if (!brief) {
      return { ok: false, code: 'BUILD_BRIEF_NOT_FOUND', error: 'Build brief not found.' };
    }
    if (brief.status !== 'draft') {
      return {
        ok: false,
        code: 'BUILD_BRIEF_NOT_DRAFT',
        error: 'Only a draft build brief can be submitted.',
      };
    }
    if (this.builderClient.mode === 'external' && !this.allowExternalBuilder) {
      return {
        ok: false,
        code: 'EXTERNAL_BUILDER_NOT_AUTHORIZED',
        error:
          'External builder use requires explicit owner authorization. Use human-triggered or local mode.',
      };
    }
    if (this.countJobsToday(ctx.owner_id) >= this.dailyLimit) {
      return {
        ok: false,
        code: 'BUILD_DAILY_LIMIT_REACHED',
        error: `The daily build limit of ${this.dailyLimit} has been reached.`,
      };
    }
    if (this.store.countActiveJobs(ctx.owner_id) > 0) {
      return {
        ok: false,
        code: 'BUILD_ALREADY_IN_FLIGHT',
        error: 'Another build is already in flight.',
      };
    }

    const result = await this.builderClient.submit({
      brief,
      owner_id: ctx.owner_id,
      correlation_id: ctx.correlation_id,
    });
    const now = this.clock().toISOString();
    const job: SelfBuildJobRecord = {
      job_id: `bj_${crypto.randomUUID()}`,
      brief_id: brief.brief_id,
      owner_id: ctx.owner_id,
      mode: this.builderClient.mode,
      provider_id: this.builderClient.providerId,
      status: result.ok ? result.status : 'failed',
      external_ref: result.external_ref ?? null,
      detail: result.ok ? (result.detail ?? '') : (result.error ?? 'Builder submission failed.'),
      created_at: now,
      updated_at: now,
    };
    this.store.createJob(job);
    if (result.ok) {
      this.store.updateBriefStatus({
        briefId: brief.brief_id,
        ownerId: ctx.owner_id,
        status: 'submitted',
        updatedAt: now,
      });
      this.audit(ctx, 'self_build.job.submitted', 'success', job.job_id, {
        brief_id: brief.brief_id,
        mode: job.mode,
        provider_id: job.provider_id,
        status: job.status,
      });
      return { ok: true, data: { job } };
    }
    this.audit(ctx, 'self_build.job.submitted', 'failure', job.job_id, {
      brief_id: brief.brief_id,
      mode: job.mode,
      code: result.code ?? 'BUILDER_REQUEST_FAILED',
    });
    return {
      ok: false,
      code: result.code ?? 'BUILDER_REQUEST_FAILED',
      error: result.error ?? 'Builder submission failed.',
    };
  }

  listJobs(ctx: SelfBuildContext, limit = 50): SelfBuildJobRecord[] {
    return this.store.listJobs(ctx.owner_id, limit);
  }

  getJob(ctx: SelfBuildContext, jobId: string): SelfBuildOutcome<{ job: SelfBuildJobRecord }> {
    const job = this.store.getJob(jobId, ctx.owner_id);
    if (!job) {
      return { ok: false, code: 'BUILD_JOB_NOT_FOUND', error: 'Build job not found.' };
    }
    return { ok: true, data: { job } };
  }

  cancelJob(ctx: SelfBuildContext, jobId: string): SelfBuildOutcome<{ job: SelfBuildJobRecord }> {
    if (ctx.actor.type !== 'owner') {
      return { ok: false, code: 'OWNER_ONLY', error: 'Only the owner can cancel a build job.' };
    }
    const job = this.store.getJob(jobId, ctx.owner_id);
    if (!job) {
      return { ok: false, code: 'BUILD_JOB_NOT_FOUND', error: 'Build job not found.' };
    }
    if (!['queued', 'in_progress', 'blocked'].includes(job.status)) {
      return {
        ok: false,
        code: 'BUILD_JOB_NOT_ACTIVE',
        error: 'Only an active build job can be cancelled.',
      };
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateJobStatus({
      jobId,
      ownerId: ctx.owner_id,
      status: 'cancelled',
      detail: 'Cancelled by the owner.',
      updatedAt: now,
    });
    this.store.updateBriefStatus({
      briefId: job.brief_id,
      ownerId: ctx.owner_id,
      status: 'cancelled',
      updatedAt: now,
    });
    this.audit(ctx, 'self_build.job.cancelled', 'success', jobId, { brief_id: job.brief_id });
    return { ok: true, data: { job: updated! } };
  }

  completeJob(
    ctx: SelfBuildContext,
    jobId: string,
    input: { test_evidence: string[]; review_evidence: string[] },
  ): SelfBuildOutcome<{ job: SelfBuildJobRecord }> {
    const job = this.store.getJob(jobId, ctx.owner_id);
    if (!job) {
      return { ok: false, code: 'BUILD_JOB_NOT_FOUND', error: 'Build job not found.' };
    }
    const tests = Array.isArray(input.test_evidence)
      ? input.test_evidence.filter((entry) => typeof entry === 'string' && entry.trim())
      : [];
    if (tests.length === 0) {
      return {
        ok: false,
        code: 'TESTS_REQUIRED',
        error: 'Sandbox test evidence is required before completion.',
      };
    }
    const reviews = Array.isArray(input.review_evidence)
      ? input.review_evidence.filter((entry) => typeof entry === 'string' && entry.trim())
      : [];
    if (reviews.length === 0) {
      return {
        ok: false,
        code: 'INDEPENDENT_REVIEW_REQUIRED',
        error: 'Independent review evidence is required before completion.',
      };
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateJobStatus({
      jobId,
      ownerId: ctx.owner_id,
      status: 'completed',
      detail: 'Sandbox tests and independent review recorded; owner merge still required.',
      updatedAt: now,
    });
    this.store.updateBriefStatus({
      briefId: job.brief_id,
      ownerId: ctx.owner_id,
      status: 'completed',
      updatedAt: now,
    });
    this.audit(ctx, 'self_build.job.completed', 'success', jobId, {
      brief_id: job.brief_id,
      test_evidence: tests.length,
      review_evidence: reviews.length,
    });
    return { ok: true, data: { job: updated! } };
  }

  approveJob(): SelfBuildOutcome<never> {
    return {
      ok: false,
      code: 'OWNER_MERGE_REQUIRED',
      error: 'The owner must review and merge through the Phase 11 governance pipeline.',
    };
  }

  mergeJob(): SelfBuildOutcome<never> {
    return this.approveJob();
  }

  approveBrief(): SelfBuildOutcome<never> {
    return this.approveJob();
  }

  approve(): SelfBuildOutcome<never> {
    return this.approveJob();
  }

  merge(): SelfBuildOutcome<never> {
    return this.approveJob();
  }

  approvePullRequest(): SelfBuildOutcome<never> {
    return this.approveJob();
  }

  mergePullRequest(): SelfBuildOutcome<never> {
    return this.approveJob();
  }

  createBuildBrief(
    ctx: SelfBuildContext,
    input: BuildBriefInput,
  ): SelfBuildOutcome<{ brief: BuildBriefRecord }> {
    return this.createBrief(ctx, input);
  }

  submit(
    ctx: SelfBuildContext,
    briefId: string,
  ): Promise<SelfBuildOutcome<{ job: SelfBuildJobRecord }>> {
    return this.submitBrief(ctx, briefId);
  }

  getStatus(): ReturnType<SelfBuildService['status']> {
    return this.status();
  }

  private countBriefsToday(ownerId: string): number {
    const since = this.startOfUtcDay();
    return this.store
      .listBriefs(ownerId, 200)
      .filter((brief) => brief.created_at >= since).length;
  }

  private countJobsToday(ownerId: string): number {
    return this.store.countJobsCreatedSince(ownerId, this.startOfUtcDay());
  }

  private startOfUtcDay(): string {
    const now = this.clock();
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    ).toISOString();
  }

  private audit(
    ctx: SelfBuildContext,
    eventType: string,
    outcome: 'success' | 'failure' | 'denied',
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: 'self_build',
      resource_id: resourceId,
      action: 'self_build:submit',
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
