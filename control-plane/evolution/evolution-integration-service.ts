import crypto from 'node:crypto';

import type { ApprovalRecord, ApprovalService } from '../../core/approvals/index.ts';
import type { AuditLogger } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import type { ContextService } from '../context/index.ts';
import type {
  EvolutionApplicationDetail,
  EvolutionApplicationRecord,
  EvolutionApplyResult,
  EvolutionApprovalRequestResult,
  EvolutionContext,
  EvolutionMonitorCheckRecord,
  EvolutionMonitorCheckStatus,
  EvolutionMonitorResult,
  EvolutionProposalRecord,
  EvolutionRollbackResult,
  EvolutionStore,
} from './evolution-types.ts';

export class EvolutionIntegrationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'EvolutionIntegrationError';
    this.code = code;
  }
}

export interface EvolutionIntegrationServiceOptions {
  store: EvolutionStore;
  approvalsProvider: () => ApprovalService;
  auditLogger: AuditLogger;
  contextService?: ContextService;
  clock?: () => Date;
}

export interface EvolutionApprovalRequestInput {
  environment?: 'local' | 'production';
  expires_in_hours?: number;
  reason?: string;
}

export interface EvolutionApplyInput {
  rollback_artifact: Record<string, unknown>;
  artifact?: Record<string, unknown>;
  artifact_type?: string;
  monitor_window_hours?: number;
  auto_rollback_on_regression?: boolean;
}

export interface EvolutionRollbackInput {
  reason?: string;
}

const MONITOR_MIN_SAMPLE_SIZE = 3;
const MONITOR_REGRESSION_TOLERANCE = 0.05;

const NON_APPROVABLE_STATUSES = new Set<EvolutionProposalRecord['status']>([
  'applied',
  'monitoring',
  'verified',
  'rolled_back',
  'monitor_failed',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableValue(value[key])]),
    );
  }
  return value;
}

function stableStringify(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export class EvolutionIntegrationService {
  private readonly store: EvolutionStore;
  private readonly approvalsProvider: () => ApprovalService;
  private readonly auditLogger: AuditLogger;
  private readonly contextService?: ContextService;
  private readonly clock: () => Date;

  constructor(options: EvolutionIntegrationServiceOptions) {
    this.store = options.store;
    this.approvalsProvider = options.approvalsProvider;
    this.auditLogger = options.auditLogger;
    this.contextService = options.contextService;
    this.clock = options.clock ?? (() => new Date());
  }

  requestApproval(
    ctx: EvolutionContext,
    proposalId: string,
    input: EvolutionApprovalRequestInput = {},
  ): EvolutionApprovalRequestResult {
    const proposal = this.store.getProposal(proposalId, ctx.owner_id);
    if (!proposal) {
      throw new EvolutionIntegrationError(
        'EVOLUTION_PROPOSAL_NOT_FOUND',
        `Evolution proposal "${proposalId}" was not found.`,
      );
    }
    if (NON_APPROVABLE_STATUSES.has(proposal.status)) {
      throw new EvolutionIntegrationError(
        'PROPOSAL_NOT_APPROVABLE',
        `Proposal status "${proposal.status}" cannot request approval.`,
      );
    }
    if (
      proposal.status !== 'evaluated' &&
      proposal.status !== 'awaiting_approval' &&
      proposal.status !== 'approved'
    ) {
      throw new EvolutionIntegrationError(
        'PROPOSAL_NOT_APPROVABLE',
        'A passing experiment must be evaluated before owner approval is requested.',
      );
    }
    const experiment = this.store.getLatestExperimentForProposal(
      proposal.proposal_id,
      ctx.owner_id,
    );
    if (!experiment || experiment.result !== 'passed') {
      throw new EvolutionIntegrationError(
        'EXPERIMENT_NOT_PASSED',
        'A passing sandbox experiment is required before owner approval is requested.',
      );
    }

    if (proposal.approval_id) {
      const existing = this.approvalsProvider().getApproval(proposal.approval_id);
      if (existing && (existing.status === 'pending' || existing.status === 'approved')) {
        return { approval: existing, proposal };
      }
    }

    const environment = input.environment ?? 'local';
    if (environment !== 'local' && environment !== 'production') {
      throw new EvolutionIntegrationError(
        'INVALID_ENVIRONMENT',
        'Approval environment must be "local" or "production".',
      );
    }
    const expiresInHours = input.expires_in_hours ?? 24;
    if (
      !Number.isInteger(expiresInHours) ||
      expiresInHours < 1 ||
      expiresInHours > 720
    ) {
      throw new EvolutionIntegrationError(
        'INVALID_EXPIRY',
        'expires_in_hours must be an integer between 1 and 720.',
      );
    }
    const reason = (
      input.reason?.trim() ||
      `Owner decision requested for evolution proposal "${proposal.title}".`
    ).slice(0, 2_000);
    const now = this.clock();
    const result = this.approvalsProvider().requestApproval({
      task_id: proposal.proposal_id,
      action: 'improvement:apply',
      requested_by: 'evolution_engine',
      environment,
      reason,
      scope: {
        resources: [proposal.proposal_id],
        permissions: ['improvement:apply'],
        single_use: true,
        expires_at: new Date(now.getTime() + expiresInHours * 3_600_000).toISOString(),
      },
      subject_type: 'task',
      subject_id: proposal.proposal_id,
      correlation_id: ctx.correlation_id,
    });
    if (!result.ok) {
      throw new EvolutionIntegrationError(result.code, result.error);
    }

    const proposalWithApproval = this.store.updateProposalApproval(
      proposal.proposal_id,
      ctx.owner_id,
      'awaiting_approval',
      result.record.id,
      now.toISOString(),
    );
    if (!proposalWithApproval) {
      throw new EvolutionIntegrationError(
        'PROPOSAL_UPDATE_FAILED',
        'Approval was created but the proposal status could not be updated.',
      );
    }
    this.audit(ctx, 'evolution.approval.requested', 'pending', {
      proposal_id: proposal.proposal_id,
      approval_id: result.record.id,
      environment,
      expires_at: result.record.scope.expires_at,
    });
    return { approval: result.record, proposal: proposalWithApproval };
  }

  reconcileProposal(proposalId: string, ownerId: string): EvolutionProposalRecord | null {
    const proposal = this.store.getProposal(proposalId, ownerId);
    if (!proposal || !proposal.approval_id) return proposal;
    if (proposal.status !== 'awaiting_approval' && proposal.status !== 'approved') {
      return proposal;
    }
    const approval = this.approvalsProvider().getApproval(proposal.approval_id);
    if (!approval) return proposal;
    const nowIso = this.clock().toISOString();
    const ctx = this.reconcileContext(ownerId);
    if (approval.status === 'approved' && proposal.status !== 'approved') {
      const updated = this.store.updateProposalStatus(
        proposal.proposal_id,
        ownerId,
        'approved',
        nowIso,
      );
      this.audit(ctx, 'evolution.approval.granted', 'success', {
        proposal_id: proposal.proposal_id,
        approval_id: approval.id,
      });
      return updated ?? proposal;
    }
    if (approval.status === 'rejected' || approval.status === 'expired') {
      const updated = this.store.updateProposalStatus(
        proposal.proposal_id,
        ownerId,
        'rejected',
        nowIso,
      );
      if (proposal.finding_id) {
        this.store.updateFindingStatus(proposal.finding_id, ownerId, 'open', nowIso);
      }
      this.audit(ctx, 'evolution.approval.rejected', 'denied', {
        proposal_id: proposal.proposal_id,
        approval_id: approval.id,
        approval_status: approval.status,
      });
      return updated ?? proposal;
    }
    return proposal;
  }

  reconcileApprovals(ownerId: string): number {
    const pending = this.store.listProposals(ownerId, {
      status: 'awaiting_approval',
      limit: 500,
    });
    let changed = 0;
    for (const proposal of pending) {
      const before = proposal.status;
      const after = this.reconcileProposal(proposal.proposal_id, ownerId);
      if (after && after.status !== before) changed += 1;
    }
    return changed;
  }

  getApprovalForProposal(proposalId: string, ownerId: string): ApprovalRecord | null {
    const proposal = this.store.getProposal(proposalId, ownerId);
    if (!proposal || !proposal.approval_id) return null;
    return this.approvalsProvider().getApproval(proposal.approval_id);
  }

  apply(
    ctx: EvolutionContext,
    proposalId: string,
    input: EvolutionApplyInput,
  ): EvolutionApplyResult {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      throw new EvolutionIntegrationError(
        'OWNER_EXCLUSIVE_ACTION_DENIED',
        'Only an authenticated owner can apply an evolution change.',
      );
    }
    const proposal = this.store.getProposal(proposalId, ctx.owner_id);
    if (!proposal) {
      throw new EvolutionIntegrationError(
        'EVOLUTION_PROPOSAL_NOT_FOUND',
        `Evolution proposal "${proposalId}" was not found.`,
      );
    }
    const existing = this.store
      .listApplications(ctx.owner_id, 500)
      .find((application) => application.proposal_id === proposal.proposal_id);
    if (existing) {
      return { application: existing, proposal };
    }
    if (
      proposal.status !== 'evaluated' &&
      proposal.status !== 'awaiting_approval' &&
      proposal.status !== 'approved'
    ) {
      throw new EvolutionIntegrationError(
        'PROPOSAL_NOT_APPLICABLE',
        `Proposal status "${proposal.status}" cannot be applied.`,
      );
    }
    if (!proposal.approval_id) {
      throw new EvolutionIntegrationError(
        'APPROVAL_REQUIRED',
        'An owner approval request is required before applying a change.',
      );
    }
    const approval = this.approvalsProvider().getApproval(proposal.approval_id);
    if (!approval) {
      throw new EvolutionIntegrationError(
        'EVOLUTION_APPROVAL_NOT_FOUND',
        'The linked owner approval record was not found.',
      );
    }
    if (approval.status !== 'approved' || !approval.reviewed_by) {
      throw new EvolutionIntegrationError(
        'APPROVAL_NOT_APPROVED',
        `Approval status is "${approval.status}"; an owner-approved decision is required.`,
      );
    }
    const experiment = this.store.getLatestExperimentForProposal(
      proposal.proposal_id,
      ctx.owner_id,
    );
    if (!experiment || experiment.result !== 'passed') {
      throw new EvolutionIntegrationError(
        'EXPERIMENT_NOT_PASSED',
        'A passing sandbox experiment is required before applying a change.',
      );
    }
    if (!isPlainObject(input.rollback_artifact) || Object.keys(input.rollback_artifact).length === 0) {
      throw new EvolutionIntegrationError(
        'ROLLBACK_ARTIFACT_REQUIRED',
        'A non-empty rollback_artifact object is required.',
      );
    }
    if (input.artifact !== undefined && !isPlainObject(input.artifact)) {
      throw new EvolutionIntegrationError(
        'INVALID_ARTIFACT',
        'artifact must be a JSON object when supplied.',
      );
    }
    const rollbackJson = JSON.stringify(input.rollback_artifact);
    const artifactJson = input.artifact === undefined ? '' : JSON.stringify(input.artifact);
    if (rollbackJson.length > 100_000 || artifactJson.length > 100_000) {
      throw new EvolutionIntegrationError(
        'INVALID_ARTIFACT',
        'Rollback and change artifacts must each be at most 100 KB.',
      );
    }
    const artifactType = (input.artifact_type?.trim() || 'evolution_change_v1').slice(0, 100);
    if (artifactType.length < 2) {
      throw new EvolutionIntegrationError(
        'INVALID_ARTIFACT',
        'artifact_type must be between 2 and 100 characters.',
      );
    }
    const monitorWindowHours = input.monitor_window_hours ?? 24;
    if (
      !Number.isInteger(monitorWindowHours) ||
      monitorWindowHours < 1 ||
      monitorWindowHours > 720
    ) {
      throw new EvolutionIntegrationError(
        'INVALID_MONITOR_WINDOW',
        'monitor_window_hours must be an integer between 1 and 720.',
      );
    }

    const nowIso = this.clock().toISOString();
    const artifact: Record<string, unknown> = {
      schema_version: '1.0.0',
      kind: 'evolution_change',
      proposal_id: proposal.proposal_id,
      finding_id: proposal.finding_id,
      title: proposal.title,
      proposed_change: proposal.proposed_change,
      expected_benefit: proposal.expected_benefit,
      experiment: {
        experiment_id: experiment.experiment_id,
        result: experiment.result,
        sample_size: experiment.sample_size,
        confidence: experiment.confidence,
        metrics: experiment.metrics,
        guardrails: experiment.guardrails,
        artifact_path: experiment.artifact_path,
        artifact_hash: experiment.artifact_hash,
      },
      approval: {
        approval_id: approval.id,
        approved_by: approval.reviewed_by,
        environment: approval.environment,
        requested_by: approval.requested_by,
        reviewed_at: approval.reviewed_at,
      },
      rollback_policy: {
        auto_rollback_on_regression: input.auto_rollback_on_regression === true,
      },
      applied_by: ctx.actor.id,
      applied_at: nowIso,
      owner_artifact: input.artifact ?? null,
    };
    const artifactHash = sha256(stableStringify(artifact));

    const consumed = this.approvalsProvider().verifyAndConsumeApproval({
      approval_id: approval.id,
      task_id: proposal.proposal_id,
      action: 'improvement:apply',
      resource_id: proposal.proposal_id,
      required_scope: 'improvement:apply',
      environment: approval.environment,
      actor_id: 'evolution_integrator',
      correlation_id: ctx.correlation_id,
    });
    if (!consumed.ok) {
      throw new EvolutionIntegrationError(consumed.code, consumed.error);
    }

    const application = this.store.createApplication({
      application_id: `application_${crypto.randomUUID()}`,
      proposal_id: proposal.proposal_id,
      experiment_id: experiment.experiment_id,
      owner_id: ctx.owner_id,
      applied_by: ctx.actor.id,
      approved_by: approval.reviewed_by,
      approval_id: approval.id,
      artifact_type: artifactType,
      artifact,
      artifact_hash: artifactHash,
      rollback_artifact: input.rollback_artifact,
      monitor_window_hours: monitorWindowHours,
      monitor_status: 'pending',
      applied_at: nowIso,
      status: 'applied',
    });
    const updatedProposal =
      this.store.updateProposalStatus(proposal.proposal_id, ctx.owner_id, 'applied', nowIso) ??
      proposal;
    this.audit(ctx, 'evolution.change.applied', 'success', {
      proposal_id: proposal.proposal_id,
      application_id: application.application_id,
      approval_id: approval.id,
      artifact_hash: artifactHash,
      monitor_window_hours: monitorWindowHours,
    });
    return { application, proposal: updatedProposal };
  }

  getApplication(applicationId: string, ownerId: string): EvolutionApplicationRecord | null {
    return this.store.getApplication(applicationId, ownerId);
  }

  listApplications(ownerId: string, limit = 100): EvolutionApplicationRecord[] {
    return this.store.listApplications(ownerId, limit);
  }

  getApplicationDetail(
    applicationId: string,
    ownerId: string,
  ): EvolutionApplicationDetail | null {
    const application = this.store.getApplication(applicationId, ownerId);
    if (!application) return null;
    return {
      application,
      proposal: this.store.getProposal(application.proposal_id, ownerId),
      experiment: this.store.getExperiment(application.experiment_id, ownerId),
      monitor_checks: this.store.listMonitorChecks(applicationId, ownerId, 100),
    };
  }

  listMonitorChecks(
    applicationId: string,
    ownerId: string,
    limit = 100,
  ): EvolutionMonitorCheckRecord[] {
    return this.store.listMonitorChecks(applicationId, ownerId, limit);
  }

  monitorApplication(ctx: EvolutionContext, applicationId: string): EvolutionMonitorResult {
    this.assertMonitorActor(ctx);
    const application = this.store.getApplication(applicationId, ctx.owner_id);
    if (!application) {
      throw new EvolutionIntegrationError(
        'EVOLUTION_APPLICATION_NOT_FOUND',
        `Evolution application "${applicationId}" was not found.`,
      );
    }
    if (application.status === 'rolled_back') {
      throw new EvolutionIntegrationError(
        'APPLICATION_ALREADY_ROLLED_BACK',
        'A rolled-back application cannot be monitored.',
      );
    }
    const proposal = this.store.getProposal(application.proposal_id, ctx.owner_id);
    if (!proposal) {
      throw new EvolutionIntegrationError(
        'EVOLUTION_PROPOSAL_NOT_FOUND',
        'The proposal linked to this application was not found.',
      );
    }

    const metricKey = this.monitorMetricKey(proposal);
    const baseline = this.monitorBaseline(proposal);
    const direction = this.monitorDirection(proposal);
    const nowIso = this.clock().toISOString();
    let status: EvolutionMonitorCheckStatus = 'inconclusive';
    let observed: number | null = null;
    let sampleSize = 0;
    let detail = '';

    if (!metricKey || baseline === null) {
      detail = metricKey
        ? `No approved baseline value is available for metric "${metricKey}".`
        : 'The proposal has no measurable expected-benefit metric.';
    } else {
      const signals = this.store.listSignals(ctx.owner_id, {
        metricKey,
        since: application.applied_at,
        limit: 500,
      });
      const valued = signals.filter(
        (signal) => signal.observed_value !== null && signal.sample_size > 0,
      );
      sampleSize = valued.reduce((total, signal) => total + signal.sample_size, 0);
      if (valued.length === 0 || sampleSize === 0) {
        detail = `No post-application observations for metric "${metricKey}" since ${application.applied_at}.`;
      } else {
        const weighted = valued.reduce(
          (total, signal) => total + (signal.observed_value as number) * signal.sample_size,
          0,
        );
        observed = Number((weighted / sampleSize).toFixed(6));
        const critical = signals.find((signal) => signal.severity === 'critical');
        if (critical) {
          status = 'regressed';
          detail = `Guardrail breach: critical "${metricKey}" signal after application.`;
        } else if (sampleSize < MONITOR_MIN_SAMPLE_SIZE) {
          detail = `Only ${sampleSize} post-application samples; at least ${MONITOR_MIN_SAMPLE_SIZE} are required.`;
        } else if (this.isRegression(observed, baseline, direction)) {
          status = 'regressed';
          detail = `Observed ${observed} is worse than baseline ${baseline} for "${metricKey}" (n=${sampleSize}).`;
        } else if (this.meetsBaseline(observed, baseline, direction)) {
          status = 'passed';
          detail = `Observed ${observed} meets baseline ${baseline} for "${metricKey}" (n=${sampleSize}).`;
        } else {
          detail = `Observed ${observed} is within the regression tolerance of baseline ${baseline} for "${metricKey}" (n=${sampleSize}).`;
        }
      }
    }

    const check = this.store.createMonitorCheck({
      check_id: `check_${crypto.randomUUID()}`,
      application_id: application.application_id,
      owner_id: ctx.owner_id,
      metric_key: metricKey ?? 'unknown',
      baseline_value: baseline,
      observed_value: observed,
      sample_size: sampleSize,
      status,
      detail,
      checked_at: nowIso,
    });
    const monitorStatus =
      status === 'passed' ? 'verified' : status === 'regressed' ? 'regressed' : 'monitoring';
    const proposalStatus =
      status === 'passed' ? 'verified' : status === 'regressed' ? 'monitor_failed' : 'monitoring';
    const applicationWithState = this.store.updateApplicationState(
      application.application_id,
      ctx.owner_id,
      { monitorStatus },
    );
    if (!applicationWithState) {
      throw new EvolutionIntegrationError(
        'APPLICATION_UPDATE_FAILED',
        'The monitor check was recorded but the application state could not be updated.',
      );
    }
    const proposalWithStatus =
      this.store.updateProposalStatus(proposal.proposal_id, ctx.owner_id, proposalStatus, nowIso) ??
      proposal;

    let finalApplication = applicationWithState;
    let finalProposal = proposalWithStatus;
    let rolledBack = false;
    if (status === 'regressed' && this.autoRollbackEnabled(application)) {
      const rollback = this.performRollback(
        ctx,
        finalApplication,
        finalProposal,
        'Automatic guardrail rollback: monitor regression.',
        'monitor',
      );
      finalApplication = rollback.application;
      finalProposal = rollback.proposal;
      rolledBack = true;
    }

    this.audit(ctx, 'evolution.monitor.checked', status === 'regressed' ? 'failure' : 'success', {
      application_id: application.application_id,
      proposal_id: proposal.proposal_id,
      check_id: check.check_id,
      metric_key: check.metric_key,
      status: check.status,
      monitor_status: finalApplication.monitor_status,
      sample_size: check.sample_size,
      observed_value: check.observed_value,
      baseline_value: check.baseline_value,
      rolled_back: rolledBack,
    });
    this.rememberMonitorLesson(ctx, finalProposal, check);
    return {
      application: finalApplication,
      proposal: finalProposal,
      check,
      rolled_back: rolledBack,
    };
  }

  rollback(
    ctx: EvolutionContext,
    applicationId: string,
    input: EvolutionRollbackInput = {},
  ): EvolutionRollbackResult {
    this.assertOwner(ctx, 'roll back');
    const application = this.store.getApplication(applicationId, ctx.owner_id);
    if (!application) {
      throw new EvolutionIntegrationError(
        'EVOLUTION_APPLICATION_NOT_FOUND',
        `Evolution application "${applicationId}" was not found.`,
      );
    }
    const proposal = this.store.getProposal(application.proposal_id, ctx.owner_id);
    if (!proposal) {
      throw new EvolutionIntegrationError(
        'EVOLUTION_PROPOSAL_NOT_FOUND',
        'The proposal linked to this application was not found.',
      );
    }
    if (application.status === 'rolled_back') {
      return {
        application,
        proposal,
        reason: input.reason?.trim() || 'Application was already rolled back.',
      };
    }
    return this.performRollback(ctx, application, proposal, input.reason, 'owner');
  }

  private performRollback(
    ctx: EvolutionContext,
    application: EvolutionApplicationRecord,
    proposal: EvolutionProposalRecord,
    requestedReason: string | undefined,
    trigger: 'owner' | 'monitor',
  ): EvolutionRollbackResult {
    const nowIso = this.clock().toISOString();
    const reason = (
      requestedReason?.trim() ||
      (trigger === 'monitor'
        ? 'Automatic guardrail rollback.'
        : 'Owner initiated rollback from the evolution workspace.')
    ).slice(0, 2_000);
    const updatedApplication = this.store.updateApplicationState(
      application.application_id,
      ctx.owner_id,
      { status: 'rolled_back' },
    );
    if (!updatedApplication) {
      throw new EvolutionIntegrationError(
        'APPLICATION_UPDATE_FAILED',
        'The application could not be marked as rolled back.',
      );
    }
    const updatedProposal =
      this.store.updateProposalStatus(
        proposal.proposal_id,
        ctx.owner_id,
        'rolled_back',
        nowIso,
      ) ?? proposal;
    this.audit(
      ctx,
      trigger === 'monitor' ? 'evolution.change.auto_rolled_back' : 'evolution.change.rolled_back',
      'success',
      {
        application_id: application.application_id,
        proposal_id: proposal.proposal_id,
        reason,
        trigger,
        artifact_hash: application.artifact_hash,
        rollback_artifact: application.rollback_artifact,
      },
    );
    return { application: updatedApplication, proposal: updatedProposal, reason };
  }

  private assertOwner(ctx: EvolutionContext, verb: string): void {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      throw new EvolutionIntegrationError(
        'OWNER_EXCLUSIVE_ACTION_DENIED',
        `Only an authenticated owner can ${verb} an evolution change.`,
      );
    }
  }

  private assertMonitorActor(ctx: EvolutionContext): void {
    if (ctx.actor.type !== 'owner' && ctx.actor.type !== 'system') {
      throw new EvolutionIntegrationError(
        'MONITOR_ACTION_DENIED',
        'Only an owner or the evolution monitor can run post-application checks.',
      );
    }
  }

  private monitorMetricKey(proposal: EvolutionProposalRecord): string | null {
    const benefit = proposal.expected_benefit;
    if (!isPlainObject(benefit)) return null;
    const key = benefit.metric_key;
    return typeof key === 'string' && key.trim().length > 0 ? key.trim() : null;
  }

  private monitorBaseline(proposal: EvolutionProposalRecord): number | null {
    const benefit = proposal.expected_benefit;
    if (!isPlainObject(benefit)) return null;
    for (const key of ['baseline_observed', 'baseline_value']) {
      const value = benefit[key];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    return null;
  }

  private monitorDirection(proposal: EvolutionProposalRecord): 'increase' | 'decrease' {
    const benefit = proposal.expected_benefit;
    return isPlainObject(benefit) && benefit.direction === 'increase' ? 'increase' : 'decrease';
  }

  private isRegression(
    observed: number,
    baseline: number,
    direction: 'increase' | 'decrease',
  ): boolean {
    return direction === 'increase'
      ? observed < baseline * (1 - MONITOR_REGRESSION_TOLERANCE)
      : observed > baseline * (1 + MONITOR_REGRESSION_TOLERANCE);
  }

  private meetsBaseline(
    observed: number,
    baseline: number,
    direction: 'increase' | 'decrease',
  ): boolean {
    return direction === 'increase' ? observed >= baseline : observed <= baseline;
  }

  private autoRollbackEnabled(application: EvolutionApplicationRecord): boolean {
    const policy = application.artifact.rollback_policy;
    return isPlainObject(policy) && policy.auto_rollback_on_regression === true;
  }

  private rememberMonitorLesson(
    ctx: EvolutionContext,
    proposal: EvolutionProposalRecord,
    check: EvolutionMonitorCheckRecord,
  ): void {
    if (!this.contextService) return;
    if (check.status !== 'passed' && check.status !== 'regressed') return;
    const label = check.status === 'passed' ? 'verified' : 'regressed';
    const result = this.contextService.remember(
      {
        scope: 'lesson',
        title: `Evolution ${label}: ${proposal.title}`.slice(0, 200),
        content: `${check.detail}\n\nMetric: ${check.metric_key}\nBaseline: ${check.baseline_value}\nObserved: ${check.observed_value}\nSamples: ${check.sample_size}`,
        tags: ['evolution', 'monitor', label, check.metric_key],
        project_id: null,
        sensitivity: 'internal',
        source: `evolution_monitor:${check.check_id}`,
        confidence: check.status === 'passed' ? 0.8 : 0.75,
      },
      ctx,
    );
    if (result.ok) {
      this.audit(ctx, 'evolution.monitor.lesson_remembered', 'success', {
        application_id: check.application_id,
        check_id: check.check_id,
        context_entry_id: result.entry.entry_id,
        status: check.status,
      });
    }
  }

  private reconcileContext(ownerId: string): EvolutionContext {
    const actor: PolicyActor = {
      id: ownerId,
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    };
    return {
      actor,
      owner_id: ownerId,
      correlation_id: 'corr_evolution_reconcile',
    };
  }

  private audit(
    ctx: EvolutionContext,
    eventType: string,
    outcome: 'success' | 'failure' | 'denied' | 'pending' | 'cancelled',
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: 'governance',
      resource_id: String(metadata.proposal_id ?? metadata.application_id ?? 'evolution'),
      action: 'improvement:apply',
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
