import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, describe, it } from 'node:test';

import { ApprovalService, InMemoryApprovalStore } from '../../core/approvals/index.ts';
import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import { applyStage3Migrations } from '../db/migrations.ts';
import {
  EvolutionAnalysisService,
  EvolutionIntegrationError,
  EvolutionIntegrationService,
  EvolutionSenseService,
  SqliteEvolutionStore,
  createEvolutionMonitorTriggerHandler,
} from '../evolution/index.ts';
import { SqliteTriggerStore, TriggerService } from '../triggers/index.ts';

const OWNER = 'owner_approval';
const NOW = new Date('2026-11-22T22:00:00.000Z');
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: {
    id: OWNER,
    type: 'owner' as const,
    trusted_autonomy_level: 'L4' as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: 'corr_approval',
};

const agentCtx = {
  actor: {
    id: 'agent_research',
    type: 'agent' as const,
    trusted_autonomy_level: 'L3' as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: 'corr_agent_apply',
};

const reviewer = {
  actor_id: OWNER,
  actor_type: 'owner' as const,
  authenticated: true,
  auth_source: 'test_owner_session',
};

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-evolution-approval-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'approval.db');
  const db = new DatabaseSync(dbPath);
  applyStage3Migrations(db, NOW.toISOString());
  cleanups.push(() => db.close());

  const store = new SqliteEvolutionStore({ dbPath });
  cleanups.push(() => store.close());
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock: () => NOW,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_approval_${++n}`;
    })(),
  });
  const sense = new EvolutionSenseService({ store, auditLogger, clock: () => NOW });
  const analysis = new EvolutionAnalysisService({ store, auditLogger, clock: () => NOW });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    store: new InMemoryApprovalStore(),
    auditLogger,
    clock: () => NOW,
    idGenerator: (() => {
      let n = 0;
      return () => `apr_approval_${++n}`;
    })(),
  });
  const integration = new EvolutionIntegrationService({
    store,
    approvalsProvider: () => approvals,
    auditLogger,
    clock: () => NOW,
  });
  return { db, dbPath, store, auditStorage, sense, analysis, approvals, integration };
}

function seedProposal(h: ReturnType<typeof harness>) {
  for (const [index, status] of [
    ['run_approval_1', 'blocked'],
    ['run_approval_2', 'blocked'],
    ['run_approval_3', 'blocked'],
    ['run_approval_4', 'done'],
  ] as const) {
    h.db
      .prepare(
        `INSERT INTO agent_runs (
          run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
          version, error_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        index,
        OWNER,
        'research',
        'Approval seed',
        status,
        4,
        '{}',
        1,
        status === 'blocked'
          ? JSON.stringify({ code: 'TOOL_UNAVAILABLE', message: 'Tool unavailable' })
          : null,
        '2026-11-22T18:00:00.000Z',
        '2026-11-22T18:00:00.000Z',
      );
  }
  h.sense.sense(ownerCtx);
  const finding = h.analysis.analyze(ownerCtx).findings[0]!;
  return h.analysis.propose(ownerCtx, finding.finding_id);
}

function seedPassedExperiment(
  h: ReturnType<typeof harness>,
  proposalId: string,
): void {
  const nowIso = NOW.toISOString();
  h.store.createExperiment({
    experiment_id: 'exp_approval_passed',
    proposal_id: proposalId,
    owner_id: OWNER,
    environment: 'sandbox',
    baseline_snapshot: { aggregate_sha256: 'base' },
    candidate_snapshot: { aggregate_sha256: 'candidate' },
    benchmark_case_ids: ['case_1', 'case_2'],
    metrics: {
      target_metric: 'pass_rate',
      baseline_pass_rate: 0.5,
      candidate_pass_rate: 1,
      wins: 15,
      losses: 0,
      ties: 15,
      baseline_failures: 15,
      baseline_avg_duration_ms: 100,
      candidate_avg_duration_ms: 90,
      min_sample_size: 30,
      min_confidence: 0.95,
    },
    guardrails: { regression: false, reasons: [] },
    sample_size: 30,
    confidence: 0.999,
    result: 'passed',
    artifact_path: 'evolution/experiments/exp_approval_passed.json',
    artifact_hash: 'a'.repeat(64),
    detail: 'Candidate improved pass rate without guardrail regression.',
    started_at: nowIso,
    finished_at: nowIso,
  });
  h.store.updateProposalStatus(proposalId, OWNER, 'evaluated', nowIso);
}

function approveAndApply(
  h: ReturnType<typeof harness>,
  proposal: ReturnType<typeof seedProposal>,
  input: {
    auto_rollback_on_regression?: boolean;
    monitor_window_hours?: number;
  } = {},
) {
  const request = h.integration.requestApproval(ownerCtx, proposal.proposal_id);
  const decision = h.approvals.decideApproval({
    approval_id: request.approval.id,
    decision: 'approved',
    reviewer,
    reason: 'Approved for monitor test.',
    correlation_id: 'corr_owner_decision',
  });
  assert.equal(decision.ok, true);
  h.integration.reconcileProposal(proposal.proposal_id, OWNER);
  return h.integration.apply(ownerCtx, proposal.proposal_id, {
    rollback_artifact: { strategy: 'restore_previous_agent_instruction' },
    ...input,
  });
}

function clearSignals(h: ReturnType<typeof harness>): void {
  h.db.prepare('DELETE FROM evolution_signals WHERE owner_id = ?').run(OWNER);
}

function seedPostApplySignal(
  h: ReturnType<typeof harness>,
  metricKey: string,
  observedValue: number,
  sampleSize: number,
  severity: 'low' | 'medium' | 'high' | 'critical' = 'medium',
): void {
  const detectedAt = NOW.toISOString();
  h.store.upsertSignal({
    signal_id: `signal_monitor_${crypto.randomUUID()}`,
    owner_id: OWNER,
    source_type: 'agent_run',
    source_id: `source_${crypto.randomUUID()}`,
    metric_key: metricKey,
    title: 'Post-application observation',
    detail: 'Observed after the owner-approved application.',
    severity,
    observed_value: observedValue,
    baseline_value: null,
    sample_size: sampleSize,
    evidence: { metric_key: metricKey },
    dedupe_key: `monitor_${crypto.randomUUID()}`,
    detected_at: detectedAt,
    status: 'open',
    created_at: detectedAt,
    updated_at: detectedAt,
  });
}

describe('Evolution Phase 4 — owner approval and integration', () => {
  it('creates an owner approval request for a passed experiment and keeps awaiting_approval separate', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);

    const result = h.integration.requestApproval(ownerCtx, proposal.proposal_id, {
      reason: 'Review the measured improvement before any integration.',
    });

    assert.equal(result.approval.status, 'pending');
    assert.equal(result.approval.action, 'improvement:apply');
    assert.equal(result.approval.requested_by, 'evolution_engine');
    assert.equal(result.approval.environment, 'local');
    assert.deepEqual(result.approval.scope.resources, [proposal.proposal_id]);
    assert.deepEqual(result.approval.scope.permissions, ['improvement:apply']);
    assert.equal(result.approval.scope.single_use, true);
    assert.equal(result.proposal.status, 'awaiting_approval');
    assert.equal(result.proposal.approval_id, result.approval.id);
    assert.notEqual(result.proposal.status, 'approved');

    const repeated = h.integration.requestApproval(ownerCtx, proposal.proposal_id);
    assert.equal(repeated.approval.id, result.approval.id);
    assert.equal(h.approvals.listApprovals().length, 1);
  });

  it('lets the owner approve and apply with a rollback artifact, artifact hash, and approval id', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const request = h.integration.requestApproval(ownerCtx, proposal.proposal_id);

    const decision = h.approvals.decideApproval({
      approval_id: request.approval.id,
      decision: 'approved',
      reviewer,
      reason: 'Approved after reviewing the benchmark evidence.',
      correlation_id: 'corr_owner_decision',
    });
    assert.equal(decision.ok, true);
    if (!decision.ok) return;

    const reconciled = h.integration.reconcileProposal(proposal.proposal_id, OWNER);
    assert.equal(reconciled?.status, 'approved');

    const applied = h.integration.apply(ownerCtx, proposal.proposal_id, {
      rollback_artifact: {
        strategy: 'restore_previous_agent_instruction',
        proposal_id: proposal.proposal_id,
        previous_status: 'evaluated',
      },
      artifact: { change: 'tighten tool allowlist', patch: 'agent-config.json' },
      artifact_type: 'evolution_agent_config_v1',
      monitor_window_hours: 48,
    });

    assert.equal(applied.application.status, 'applied');
    assert.equal(applied.application.proposal_id, proposal.proposal_id);
    assert.equal(applied.application.experiment_id, 'exp_approval_passed');
    assert.equal(applied.application.approval_id, request.approval.id);
    assert.equal(applied.application.approved_by, OWNER);
    assert.equal(applied.application.applied_by, OWNER);
    assert.equal(applied.application.artifact_type, 'evolution_agent_config_v1');
    assert.match(applied.application.artifact_hash, /^[a-f0-9]{64}$/);
    assert.equal(applied.application.monitor_status, 'pending');
    assert.equal(applied.application.monitor_window_hours, 48);
    assert.deepEqual(applied.application.artifact.owner_artifact, {
      change: 'tighten tool allowlist',
      patch: 'agent-config.json',
    });
    assert.equal(applied.proposal.status, 'applied');
    assert.equal(h.store.listApplications(OWNER).length, 1);

    const consumed = h.approvals.getApproval(request.approval.id);
    assert.notEqual(consumed?.consumed_at, null);
    assert.equal(consumed?.consumed_for_task_id, proposal.proposal_id);

    const events = h.auditStorage.getEvents().map((event) => event.event_type);
    assert.ok(events.includes('evolution.approval.requested'));
    assert.ok(events.includes('evolution.approval.granted'));
    assert.ok(events.includes('evolution.change.applied'));

    const repeated = h.integration.apply(ownerCtx, proposal.proposal_id, {
      rollback_artifact: { strategy: 'restore_previous_agent_instruction' },
    });
    assert.equal(repeated.application.application_id, applied.application.application_id);
    assert.equal(h.store.listApplications(OWNER).length, 1);
  });

  it('binds production approvals and records the environment in the artifact', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);

    assert.throws(
      () =>
        h.integration.requestApproval(ownerCtx, proposal.proposal_id, {
          environment: 'staging' as 'local',
        }),
      (err: unknown) =>
        err instanceof EvolutionIntegrationError && err.code === 'INVALID_ENVIRONMENT',
    );

    const request = h.integration.requestApproval(ownerCtx, proposal.proposal_id, {
      environment: 'production',
      expires_in_hours: 2,
    });
    assert.equal(request.approval.environment, 'production');
    assert.equal(request.approval.scope.expires_at, '2026-11-23T00:00:00.000Z');

    const decision = h.approvals.decideApproval({
      approval_id: request.approval.id,
      decision: 'approved',
      reviewer,
      reason: 'Approved for a production-bound integration record.',
      correlation_id: 'corr_owner_decision',
    });
    assert.equal(decision.ok, true);

    const applied = h.integration.apply(ownerCtx, proposal.proposal_id, {
      rollback_artifact: { strategy: 'restore_previous_production_state' },
    });
    assert.equal(
      (applied.application.artifact.approval as { environment: string }).environment,
      'production',
    );
  });

  it('denies apply to an agent even when the approval is owner-approved', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const request = h.integration.requestApproval(ownerCtx, proposal.proposal_id);
    const decision = h.approvals.decideApproval({
      approval_id: request.approval.id,
      decision: 'approved',
      reviewer,
      reason: 'Approved.',
      correlation_id: 'corr_owner_decision',
    });
    assert.equal(decision.ok, true);

    assert.throws(
      () =>
        h.integration.apply(agentCtx, proposal.proposal_id, {
          rollback_artifact: { strategy: 'restore' },
        }),
      (err: unknown) =>
        err instanceof EvolutionIntegrationError &&
        err.code === 'OWNER_EXCLUSIVE_ACTION_DENIED',
    );
    assert.equal(h.approvals.getApproval(request.approval.id)?.consumed_at, null);
    assert.equal(h.store.listApplications(OWNER).length, 0);
    assert.notEqual(h.store.getProposal(proposal.proposal_id, OWNER)?.status, 'applied');
  });

  it('rejects apply without an owner-approved decision', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const request = h.integration.requestApproval(ownerCtx, proposal.proposal_id);

    assert.throws(
      () =>
        h.integration.apply(ownerCtx, proposal.proposal_id, {
          rollback_artifact: { strategy: 'restore' },
        }),
      (err: unknown) =>
        err instanceof EvolutionIntegrationError && err.code === 'APPROVAL_NOT_APPROVED',
    );
    assert.equal(h.approvals.getApproval(request.approval.id)?.consumed_at, null);
    assert.equal(h.store.listApplications(OWNER).length, 0);
  });

  it('rejects a missing rollback artifact after owner approval', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const request = h.integration.requestApproval(ownerCtx, proposal.proposal_id);
    const decision = h.approvals.decideApproval({
      approval_id: request.approval.id,
      decision: 'approved',
      reviewer,
      reason: 'Approved.',
      correlation_id: 'corr_owner_decision',
    });
    assert.equal(decision.ok, true);

    assert.throws(
      () =>
        h.integration.apply(ownerCtx, proposal.proposal_id, {
          rollback_artifact: {},
        }),
      (err: unknown) =>
        err instanceof EvolutionIntegrationError &&
        err.code === 'ROLLBACK_ARTIFACT_REQUIRED',
    );
    assert.equal(h.approvals.getApproval(request.approval.id)?.consumed_at, null);
  });

  it('reopens the finding when the owner rejects the approval', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const request = h.integration.requestApproval(ownerCtx, proposal.proposal_id);

    const decision = h.approvals.decideApproval({
      approval_id: request.approval.id,
      decision: 'rejected',
      reviewer,
      reason: 'The benchmark does not justify the change.',
      correlation_id: 'corr_owner_decision',
    });
    assert.equal(decision.ok, true);

    const reconciled = h.integration.reconcileProposal(proposal.proposal_id, OWNER);
    assert.equal(reconciled?.status, 'rejected');
    assert.equal(
      h.store.getFinding(proposal.finding_id!, OWNER)?.status,
      'open',
    );
    assert.equal(h.store.listApplications(OWNER).length, 0);
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});

describe('Evolution Phase 5 — monitoring and rollback', () => {
  it('verifies an applied change when post-application samples meet the baseline', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const applied = approveAndApply(h, proposal);
    const metricKey = String(proposal.expected_benefit.metric_key);
    const baseline = Number(proposal.expected_benefit.baseline_observed);
    clearSignals(h);
    seedPostApplySignal(h, metricKey, baseline / 2, 12);

    const result = h.integration.monitorApplication(
      ownerCtx,
      applied.application.application_id,
    );

    assert.equal(result.check.status, 'passed');
    assert.equal(result.check.sample_size, 12);
    assert.equal(result.application.monitor_status, 'verified');
    assert.equal(result.proposal.status, 'verified');
    assert.equal(result.rolled_back, false);
    assert.equal(
      h.store.listMonitorChecks(applied.application.application_id, OWNER).length,
      1,
    );
    assert.equal(
      h.integration.getApplicationDetail(applied.application.application_id, OWNER)
        ?.monitor_checks.length,
      1,
    );
    const events = h.auditStorage.getEvents().map((event) => event.event_type);
    assert.ok(events.includes('evolution.monitor.checked'));
  });

  it('detects a regression and lets only the owner roll it back', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const applied = approveAndApply(h, proposal);
    const metricKey = String(proposal.expected_benefit.metric_key);
    const baseline = Number(proposal.expected_benefit.baseline_observed);
    clearSignals(h);
    seedPostApplySignal(h, metricKey, baseline * 1.5, 12, 'high');

    const result = h.integration.monitorApplication(
      ownerCtx,
      applied.application.application_id,
    );
    assert.equal(result.check.status, 'regressed');
    assert.equal(result.application.monitor_status, 'regressed');
    assert.equal(result.proposal.status, 'monitor_failed');
    assert.equal(result.rolled_back, false);

    assert.throws(
      () =>
        h.integration.rollback(agentCtx, applied.application.application_id, {
          reason: 'Agent must not roll back.',
        }),
      (err: unknown) =>
        err instanceof EvolutionIntegrationError &&
        err.code === 'OWNER_EXCLUSIVE_ACTION_DENIED',
    );

    const rolledBack = h.integration.rollback(
      ownerCtx,
      applied.application.application_id,
      { reason: 'Regression breached the guardrail.' },
    );
    assert.equal(rolledBack.application.status, 'rolled_back');
    assert.equal(rolledBack.proposal.status, 'rolled_back');
    assert.equal(rolledBack.reason, 'Regression breached the guardrail.');
    const events = h.auditStorage.getEvents().map((event) => event.event_type);
    assert.ok(events.includes('evolution.change.rolled_back'));
  });

  it('auto-rolls back a regression only when the owner approved that policy', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const applied = approveAndApply(h, proposal, { auto_rollback_on_regression: true });
    assert.equal(
      (applied.application.artifact.rollback_policy as { auto_rollback_on_regression: boolean })
        .auto_rollback_on_regression,
      true,
    );
    const metricKey = String(proposal.expected_benefit.metric_key);
    const baseline = Number(proposal.expected_benefit.baseline_observed);
    clearSignals(h);
    seedPostApplySignal(h, metricKey, baseline * 2, 12, 'critical');

    const result = h.integration.monitorApplication(
      ownerCtx,
      applied.application.application_id,
    );
    assert.equal(result.check.status, 'regressed');
    assert.equal(result.rolled_back, true);
    assert.equal(result.application.status, 'rolled_back');
    assert.equal(result.proposal.status, 'rolled_back');
    const events = h.auditStorage.getEvents().map((event) => event.event_type);
    assert.ok(events.includes('evolution.change.auto_rolled_back'));
  });

  it('records an inconclusive check when post-application samples are insufficient', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const applied = approveAndApply(h, proposal);
    const metricKey = String(proposal.expected_benefit.metric_key);
    const baseline = Number(proposal.expected_benefit.baseline_observed);
    clearSignals(h);
    seedPostApplySignal(h, metricKey, baseline * 1.5, 2, 'medium');

    const result = h.integration.monitorApplication(
      ownerCtx,
      applied.application.application_id,
    );
    assert.equal(result.check.status, 'inconclusive');
    assert.equal(result.application.monitor_status, 'monitoring');
    assert.equal(result.proposal.status, 'monitoring');
    assert.match(result.check.detail, /at least 3/);
  });

  it('denies monitoring to an agent and rejects monitoring a rolled-back application', () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const applied = approveAndApply(h, proposal);

    assert.throws(
      () => h.integration.monitorApplication(agentCtx, applied.application.application_id),
      (err: unknown) =>
        err instanceof EvolutionIntegrationError && err.code === 'MONITOR_ACTION_DENIED',
    );

    h.integration.rollback(ownerCtx, applied.application.application_id);
    assert.throws(
      () => h.integration.monitorApplication(ownerCtx, applied.application.application_id),
      (err: unknown) =>
        err instanceof EvolutionIntegrationError &&
        err.code === 'APPLICATION_ALREADY_ROLLED_BACK',
    );
  });

  it('runs pending applications through the evolution_monitor trigger handler', async () => {
    const h = harness();
    const proposal = seedProposal(h);
    seedPassedExperiment(h, proposal.proposal_id);
    const applied = approveAndApply(h, proposal);
    const metricKey = String(proposal.expected_benefit.metric_key);
    const baseline = Number(proposal.expected_benefit.baseline_observed);
    clearSignals(h);
    seedPostApplySignal(h, metricKey, baseline / 2, 12);

    const triggerStore = new SqliteTriggerStore({ dbPath: h.dbPath });
    cleanups.push(() => triggerStore.close());
    const triggers = new TriggerService({
      store: triggerStore,
      auditLogger: new AuditLogger({
        storage: new InMemoryAuditStorage(),
        clock: () => NOW,
      }),
      handlers: {
        evolution_monitor: createEvolutionMonitorTriggerHandler(h.integration),
      },
      clock: () => NOW,
    });
    const created = triggers.create(ownerCtx, {
      name: 'hourly evolution monitor',
      kind: 'cron',
      cron_expression: '* * * * *',
      action: { handler: 'evolution_monitor' },
    });
    assert.equal(created.ok, true);
    const fires = await triggers.tick(new Date('2026-11-22T22:05:00.000Z'));
    assert.equal(fires.length, 1);
    assert.equal(fires[0]?.outcome, 'success');
    assert.match(fires[0]?.detail ?? '', /1 verified/);
    assert.equal(
      h.store.getApplication(applied.application.application_id, OWNER)?.monitor_status,
      'verified',
    );
  });
});
