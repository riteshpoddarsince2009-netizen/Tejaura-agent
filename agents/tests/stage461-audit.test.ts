import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import systemConfig from '../../core/configuration/system.json' with { type: 'json' };
import { ApprovalService } from '../../core/approvals/index.ts';
import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import { SqliteOrchestrationStore } from '../../control-plane/db/index.ts';
import {
  AgentExecutionEngine,
  type SandboxAdapter,
  type SandboxAdapterOutcome,
} from '../../execution/index.ts';
import {
  AgentSandboxExecutor,
  DEPARTMENT_AGENT_DEFINITIONS,
  DelegationEngine,
  SqliteDelegationStore,
  type DelegationSandboxExecutor,
  type DelegationTaskRecord,
} from '../index.ts';
import { redactSensitiveValue } from '../../execution/secret-redactor.ts';
import type { PolicyActor } from '../../core/policy/index.ts';

class TestAdapter implements SandboxAdapter {
  readonly providerId = 'audit_isolated';
  readonly isolationLevel = 'isolated_container' as const;
  readonly isolationDisclaimer = 'audit test adapter';

  constructor(
    private readonly outcome: SandboxAdapterOutcome,
    readonly supportsOsIsolation = true,
  ) {}

  async execute(): Promise<SandboxAdapterOutcome> {
    return this.outcome;
  }
}

function task(): DelegationTaskRecord {
  return {
    task_id: 'dtask_audit_engineering',
    project_id: 'dproj_audit',
    parent_task_id: null,
    root_task_id: 'dtask_audit_engineering',
    agent_id: 'engineering',
    department: 'engineering',
    status: 'ASSIGNED',
    action: 'agent:test',
    resource_id: 'project:dproj_audit',
    environment: 'sandbox',
    title: 'Audit engineering task',
    description: 'Run bounded tests in an isolated sandbox.',
    input: {},
    output: null,
    error: null,
    risk_level: 'medium',
    approval_id: null,
    approval_required: false,
    depth: 1,
    max_depth: 2,
    retry_count: 0,
    max_retries: 0,
    timeout_ms: 30_000,
    priority: 50,
    deadline_at: null,
    idempotency_key: 'audit-engineering-task',
    dependencies: [],
    child_task_ids: [],
    correlation_id: 'corr_audit_engineering',
    cancellation_requested: false,
    lease_owner: null,
    lease_token: null,
    lease_generation: 0,
    lease_expires_at: null,
    lease_heartbeat_at: null,
    attempt_count: 0,
    recovery_count: 0,
    next_attempt_at: null,
    started_at: null,
    finished_at: null,
    created_at: '2026-11-24T09:00:00.000Z',
    updated_at: '2026-11-24T09:00:00.000Z',
  };
}

async function runWith(outcome: SandboxAdapterOutcome, supportsOsIsolation = true) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-'));
  const store = new SqliteOrchestrationStore({
    dbPath: path.join(stateDir, 'audit.sqlite'),
  });
  const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage() });
  const approvals = new ApprovalService({
    designatedOwnerId: 'owner_primary',
    auditLogger,
  });
  const executionEngine = new AgentExecutionEngine({
    store,
    approvals,
    auditLogger,
    systemConfig,
    policyConfig: {
      workspaceRoot: process.cwd(),
      allowedRelativePaths: ['sandbox'],
      defaultNetworkMode: 'none',
      defaultBrowserMode: 'disabled',
    },
    adapters: [new TestAdapter(outcome, supportsOsIsolation)],
    defaultSandboxProvider: 'audit_isolated',
  });
  const executor = new AgentSandboxExecutor({
    executionEngine,
    providerId: 'audit_isolated',
    allowSimulatedProvider: false,
  });
  try {
    return await executor.runEngineeringTask({
      task: task(),
      agentId: 'engineering',
      input: { files: [], test_command: 'node --test' },
      signal: new AbortController().signal,
    });
  } finally {
    store.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

class SafeSandboxExecutor implements DelegationSandboxExecutor {
  async runEngineeringTask(): Promise<{
    ok: boolean;
    result?: Record<string, unknown>;
  }> {
    return {
      ok: true,
      result: {
        simulated: false,
        changed_files: ['test.mjs'],
        test_evidence: {
          executed: true,
          command: 'node --test',
          exit_code: 0,
          test_failed: false,
          output: '# tests 1\n# pass 1',
          simulated: false,
        },
        notes: 'security_opt no-new-privileges',
      },
    };
  }

  async getCapabilities(): Promise<Record<string, unknown>> {
    return { selected_provider: 'audit_fake', os_isolated: true, simulated: false };
  }
}

class LeakySandboxExecutor implements DelegationSandboxExecutor {
  async runEngineeringTask(): Promise<{
    ok: boolean;
    result?: Record<string, unknown>;
  }> {
    return {
      ok: true,
      result: {
        simulated: false,
        changed_files: ['test.mjs'],
        test_evidence: {
          executed: true,
          command: 'node --test',
          exit_code: 0,
          test_failed: false,
          output: '# tests 1\n# pass 1',
          simulated: false,
        },
        notes: 'api_key=sk-audit-leak-should-fail-security-review',
      },
    };
  }

  async getCapabilities(): Promise<Record<string, unknown>> {
    return { selected_provider: 'audit_fake', os_isolated: true, simulated: false };
  }
}

describe('TEJAURA Stage 4.6.1 — Sandbox evidence fail-closed audit', () => {
  it('preserves shared references while still detecting real cycles during redaction', () => {
    const shared = { brand: 'Tejaura' };
    const value = { first: shared, second: shared };
    const redacted = redactSensitiveValue(value).value as Record<string, unknown>;
    assert.deepEqual(redacted, {
      first: { brand: 'Tejaura' },
      second: { brand: 'Tejaura' },
    });

    const cyclic: Record<string, unknown> = { name: 'cycle' };
    cyclic.self = cyclic;
    const cycleRedacted = redactSensitiveValue(cyclic).value as Record<string, unknown>;
    assert.equal(cycleRedacted.self, '[CIRCULAR_REFERENCE]');
  });

  it('rejects isolated execution when test evidence is missing', async () => {
    const result = await runWith({
      ok: true,
      result: { changed_files: ['test.mjs'] },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, 'SANDBOX_TEST_EVIDENCE_MISSING');
  });

  it('rejects a nonzero test exit even when test_failed is falsely absent', async () => {
    const result = await runWith({
      ok: true,
      result: {
        changed_files: ['test.mjs'],
        test_evidence: {
          executed: true,
          command: 'node --test',
          exit_code: 1,
          output: '# pass 1',
        },
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, 'SANDBOX_TEST_FAILED');
  });

  it('rejects an adapter that claims isolation without OS isolation support', async () => {
    const result = await runWith(
      {
        ok: true,
        result: {
          changed_files: ['test.mjs'],
          test_evidence: {
            executed: true,
            command: 'node --test',
            exit_code: 0,
            test_failed: false,
            output: '# tests 1\n# pass 1',
          },
        },
      },
      false,
    );
    assert.equal(result.ok, false);
    assert.equal(result.error?.code, 'OS_ISOLATION_REQUIRED');
  });

  it('accepts valid real test evidence', async () => {
    const result = await runWith({
      ok: true,
      result: {
        changed_files: ['test.mjs'],
        test_evidence: {
          executed: true,
          command: 'node --test',
          exit_code: 0,
          test_failed: false,
          output: '# tests 1\n# pass 1',
        },
      },
    });
    assert.equal(result.ok, true);
    assert.equal(result.result?.simulated, false);
    assert.equal(
      (result.result?.test_evidence as Record<string, unknown>).executed,
      true,
    );
  });

  it('uses durable leases so live workers are not preempted and expired work is recovered', () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-lease-'));
    const store = new SqliteDelegationStore({
      dbPath: path.join(stateDir, 'delegation.sqlite'),
    });
    try {
      const base = task();
      const project = {
        project_id: base.project_id,
        name: 'Lease audit',
        objective: 'Verify durable task leases.',
        context: {},
        allowed_agent_ids: ['engineering'],
        owner_id: 'owner_primary',
        created_at: base.created_at,
        updated_at: base.updated_at,
      };
      store.createProject(project);
      store.createTask({
        task: { ...base, status: 'QUEUED', max_retries: 2, idempotency_key: 'lease-task' },
        event: {
          event_id: 'evt_lease_created',
          task_id: base.task_id,
          event_type: 'task.created',
          from_status: null,
          to_status: 'QUEUED',
          actor_id: 'owner_primary',
          message: 'Lease test task queued.',
          metadata: {},
          created_at: base.created_at,
        },
      });

      const claimed = store.claimNextQueuedTask(base.created_at, 'worker:a', 1_000);
      assert.ok(claimed);
      assert.equal(claimed.lease_owner, 'worker:a');
      assert.equal(claimed.attempt_count, 1);
      assert.ok(claimed.lease_expires_at);

      const live = store.recoverInterruptedTasks('2026-11-24T09:00:00.500Z');
      assert.equal(live.requeued.length, 0);
      assert.equal(store.getTask(base.task_id)?.status, 'ASSIGNED');

      const renewed = store.renewTaskLease(
        base.task_id,
        'worker:a',
        '2026-11-24T09:00:00.500Z',
        2_000,
      );
      assert.equal(renewed, true);
      const stillLive = store.recoverInterruptedTasks('2026-11-24T09:00:02.000Z');
      assert.equal(stillLive.requeued.length, 0);

      const expired = store.recoverInterruptedTasks('2026-11-24T09:00:03.000Z');
      assert.deepEqual(expired.requeued, [base.task_id]);
      const recovered = store.getTask(base.task_id);
      assert.equal(recovered?.status, 'QUEUED');
      assert.equal(recovered?.lease_owner, null);
      assert.equal(recovered?.retry_count, 0);
      assert.equal(recovered?.recovery_count, 1);
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('rejects stale lease holders with fencing tokens after a task is reclaimed', () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-fencing-'));
    const store = new SqliteDelegationStore({
      dbPath: path.join(stateDir, 'delegation.sqlite'),
    });
    try {
      const base = task();
      store.createProject({
        project_id: base.project_id,
        name: 'Fencing audit',
        objective: 'Verify stale workers cannot mutate reclaimed tasks.',
        context: {},
        allowed_agent_ids: ['engineering'],
        owner_id: 'owner_primary',
        created_at: base.created_at,
        updated_at: base.updated_at,
      });
      store.createTask({
        task: { ...base, status: 'QUEUED', max_retries: 2, idempotency_key: 'fencing-task' },
        event: {
          event_id: 'evt_fencing_created',
          task_id: base.task_id,
          event_type: 'task.created',
          from_status: null,
          to_status: 'QUEUED',
          actor_id: 'owner_primary',
          message: 'Fencing test task queued.',
          metadata: {},
          created_at: base.created_at,
        },
      });

      const first = store.claimNextQueuedTask(base.created_at, 'worker:a', 1_000);
      assert.ok(first);
      assert.ok(first.lease_token);
      assert.equal(first.lease_generation, 1);
      assert.equal(
        store.claimNextQueuedTask(base.created_at, 'worker:contender', 1_000),
        null,
      );
      assert.equal(
        store.claimTask(base.task_id, base.created_at, 'worker:contender', 1_000),
        null,
      );
      assert.equal(
        store.renewTaskLease(
          base.task_id,
          'worker:a',
          '2026-11-24T09:00:00.500Z',
          2_000,
          'lease_stale',
        ),
        false,
      );
      assert.equal(
        store.renewTaskLease(
          base.task_id,
          'worker:a',
          '2026-11-24T09:00:00.500Z',
          2_000,
          first.lease_token!,
        ),
        true,
      );

      const recovered = store.recoverInterruptedTasks('2026-11-24T09:00:03.000Z');
      assert.deepEqual(recovered.requeued, [base.task_id]);
      const second = store.claimNextQueuedTask('2026-11-24T09:00:03.000Z', 'worker:b', 5_000);
      assert.ok(second);
      assert.notEqual(second.lease_token, first.lease_token);
      assert.equal(second.lease_generation, 2);

      const staleUpdate = store.updateTask({
        taskId: base.task_id,
        status: 'RUNNING',
        expectedLeaseOwner: 'worker:a',
        expectedLeaseToken: first.lease_token!,
        updatedAt: '2026-11-24T09:00:04.000Z',
        event: {
          event_id: 'evt_fencing_stale',
          task_id: base.task_id,
          event_type: 'task.running',
          from_status: 'ASSIGNED',
          to_status: 'RUNNING',
          actor_id: 'worker:a',
          message: 'Stale worker attempted to run a reclaimed task.',
          metadata: {},
          created_at: '2026-11-24T09:00:04.000Z',
        },
      });
      assert.equal(staleUpdate, null);
      assert.equal(store.getTask(base.task_id)?.status, 'ASSIGNED');
      assert.equal(store.getTask(base.task_id)?.lease_owner, 'worker:b');
      assert.equal(
        store.listEvents(base.task_id).some((event) => event.event_id === 'evt_fencing_stale'),
        false,
      );

      const currentUpdate = store.updateTask({
        taskId: base.task_id,
        status: 'RUNNING',
        expectedLeaseOwner: 'worker:b',
        expectedLeaseToken: second.lease_token!,
        updatedAt: '2026-11-24T09:00:04.500Z',
        event: {
          event_id: 'evt_fencing_current',
          task_id: base.task_id,
          event_type: 'task.running',
          from_status: 'ASSIGNED',
          to_status: 'RUNNING',
          actor_id: 'worker:b',
          message: 'Current lease holder started the task.',
          metadata: {},
          created_at: '2026-11-24T09:00:04.500Z',
        },
      });
      assert.ok(currentUpdate);
      assert.equal(currentUpdate.status, 'RUNNING');
      assert.equal(store.getTask(base.task_id)?.lease_owner, 'worker:b');

      assert.equal(
        store.releaseTaskLease(
          base.task_id,
          '2026-11-24T09:00:05.000Z',
          'worker:a',
          first.lease_token!,
        ),
        false,
      );
      assert.equal(
        store.releaseTaskLease(
          base.task_id,
          '2026-11-24T09:00:05.000Z',
          'worker:b',
          second.lease_token!,
        ),
        true,
      );
      assert.equal(store.getTask(base.task_id)?.lease_owner, null);
      assert.equal(store.getTask(base.task_id)?.lease_token, null);
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('prevents two independent workers from claiming the same task', () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-two-workers-'));
    const dbPath = path.join(stateDir, 'delegation.sqlite');
    const workerA = new SqliteDelegationStore({ dbPath });
    const workerB = new SqliteDelegationStore({ dbPath });
    try {
      const base = task();
      workerA.createProject({
        project_id: base.project_id,
        name: 'Two-worker audit',
        objective: 'Verify cross-process claim safety.',
        context: {},
        allowed_agent_ids: ['engineering'],
        owner_id: 'owner_primary',
        created_at: base.created_at,
        updated_at: base.updated_at,
      });
      workerA.createTask({
        task: { ...base, status: 'QUEUED', max_retries: 2, idempotency_key: 'two-worker-task' },
        event: {
          event_id: 'evt_two_worker_created',
          task_id: base.task_id,
          event_type: 'task.created',
          from_status: null,
          to_status: 'QUEUED',
          actor_id: 'owner_primary',
          message: 'Two-worker test task queued.',
          metadata: {},
          created_at: base.created_at,
        },
      });

      const claimedByA = workerA.claimNextQueuedTask(base.created_at, 'worker:a', 5_000);
      assert.ok(claimedByA);
      assert.equal(workerB.claimNextQueuedTask(base.created_at, 'worker:b', 5_000), null);
      assert.equal(workerB.getTask(base.task_id)?.lease_owner, 'worker:a');
      assert.equal(workerB.getTask(base.task_id)?.lease_generation, 1);
    } finally {
      workerA.close();
      workerB.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('quarantines a running task when its execution outcome is unknown', () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-unknown-'));
    const store = new SqliteDelegationStore({
      dbPath: path.join(stateDir, 'delegation.sqlite'),
    });
    try {
      const base = task();
      store.createProject({
        project_id: base.project_id,
        name: 'Unknown outcome audit',
        objective: 'Verify unknown execution outcomes are quarantined.',
        context: {},
        allowed_agent_ids: ['engineering'],
        owner_id: 'owner_primary',
        created_at: base.created_at,
        updated_at: base.updated_at,
      });
      store.createTask({
        task: {
          ...base,
          status: 'QUEUED',
          max_retries: 2,
          idempotency_key: 'unknown-outcome-task',
        },
        event: {
          event_id: 'evt_unknown_created',
          task_id: base.task_id,
          event_type: 'task.created',
          from_status: null,
          to_status: 'QUEUED',
          actor_id: 'owner_primary',
          message: 'Unknown outcome test task queued.',
          metadata: {},
          created_at: base.created_at,
        },
      });
      assert.ok(store.claimTask(base.task_id, base.created_at, 'worker:a', 1_000));

      const recovered = store.recoverInterruptedTasks(
        '2026-11-24T09:00:03.000Z',
        () => ({
          status: 'failed',
          result: null,
          error: {
            code: 'INTERRUPTED_DELEGATION_UNKNOWN_OUTCOME',
            message: 'Execution outcome unknown after restart.',
            retryable: false,
          },
        }),
      );
      assert.deepEqual(recovered.requeued, []);
      assert.deepEqual(recovered.failed, [base.task_id]);
      const taskAfter = store.getTask(base.task_id);
      assert.equal(taskAfter?.status, 'FAILED');
      assert.equal(taskAfter?.error?.code, 'INTERRUPTED_DELEGATION_UNKNOWN_OUTCOME');
      assert.equal(taskAfter?.retry_count, 0);
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('does not let a completed QA/security fail verdicts roll up as a clean project', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-verdict-'));
    const store = new SqliteDelegationStore({ dbPath: path.join(stateDir, 'delegation.sqlite') });
    const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage() });
    const approvals = new ApprovalService({
      designatedOwnerId: 'owner_primary',
      auditLogger,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
    });
    const engine = new DelegationEngine({
      store,
      approvals,
      auditLogger,
      systemConfig,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
      sandboxExecutor: new LeakySandboxExecutor(),
      maxConcurrentTasks: 2,
      maxTotalTasksPerProject: 40,
    });
    const owner: PolicyActor = {
      id: 'owner_primary',
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    };
    try {
      const created = engine.createObjective(
        {
          name: 'Security rejection audit',
          objective: 'Create an analytics baseline report for the security audit.',
        },
        { actor: owner, correlation_id: 'corr_security_rejection' },
      );
      assert.equal(created.ok, true);
      if (!created.ok) return;
      await engine.processQueue(20);
      const tasks = engine.listTasks({
        projectId: created.data.project.project_id,
        limit: 100,
      });
      const security = tasks.find((item) => item.agent_id === 'security')!;
      const qa = tasks.find((item) => item.agent_id === 'qa_reviewer')!;
      const consolidation = tasks.find((item) => item.input.mode === 'consolidate')!;
      assert.equal(security.status, 'COMPLETED');
      assert.equal(security.output?.verdict, 'fail');
      assert.equal(qa.status, 'COMPLETED');
      assert.equal(qa.output?.verdict, 'fail');
      const qaCriteria = qa.output?.acceptance_criteria as Array<Record<string, unknown>>;
      assert.equal(
        qaCriteria.find((item) => String(item.criterion).toLowerCase().includes('security'))?.met,
        false,
      );
      assert.equal(consolidation.status, 'COMPLETED');
      assert.equal(
        (consolidation.output?.metadata as Record<string, unknown> | undefined)?.verdict,
        'completed_with_failures',
      );
      assert.match(
        String((consolidation.output?.deliverables as Array<Record<string, unknown>>)[0]?.content),
        /"rejected": 2/,
      );
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('does not flag the safe no-new-privileges control as an unsafe container setting', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-safe-'));
    const store = new SqliteDelegationStore({ dbPath: path.join(stateDir, 'delegation.sqlite') });
    const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage() });
    let now = new Date('2026-11-24T09:00:00.000Z');
    const clock = () => now;
    const approvals = new ApprovalService({
      designatedOwnerId: 'owner_primary',
      auditLogger,
      clock,
    });
    const engine = new DelegationEngine({
      store,
      approvals,
      auditLogger,
      systemConfig,
      clock,
      sandboxExecutor: new SafeSandboxExecutor(),
      maxConcurrentTasks: 2,
      maxTotalTasksPerProject: 40,
    });
    const owner: PolicyActor = {
      id: 'owner_primary',
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    };
    try {
      const created = engine.createObjective(
        {
          name: 'Safe control audit',
          objective: 'Create an analytics baseline report for the security audit.',
        },
        { actor: owner, correlation_id: 'corr_safe_control' },
      );
      assert.equal(created.ok, true);
      if (!created.ok) return;
      await engine.processQueue(20);
      const tasks = engine.listTasks({
        projectId: created.data.project.project_id,
        limit: 100,
      });
      const security = tasks.find((item) => item.agent_id === 'security')!;
      const qa = tasks.find((item) => item.agent_id === 'qa_reviewer')!;
      const consolidation = tasks.find((item) => item.input.mode === 'consolidate')!;
      assert.equal(security.output?.verdict, 'pass');
      assert.equal(qa.output?.verdict, 'pass');
      assert.equal(
        (consolidation.output?.metadata as Record<string, unknown> | undefined)?.verdict,
        'completed',
      );
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('flags synthetic research instead of calling it independently verified', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-synthetic-'));
    const store = new SqliteDelegationStore({ dbPath: path.join(stateDir, 'delegation.sqlite') });
    const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage() });
    const approvals = new ApprovalService({
      designatedOwnerId: 'owner_primary',
      auditLogger,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
    });
    const engine = new DelegationEngine({
      store,
      approvals,
      auditLogger,
      systemConfig,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
      maxConcurrentTasks: 2,
      maxTotalTasksPerProject: 40,
    });
    const provenance = {
      kind: 'real_local_model',
      mock: false,
      provider_scope: 'local',
      external_transmission: false,
      data_class: 'C',
    };
    const definition = DEPARTMENT_AGENT_DEFINITIONS.find(
      (entry) => entry.id === 'qa_reviewer',
    );
    assert.ok(definition);
    try {
      const result = await (
        engine as unknown as {
          runQaReview(
            task: DelegationTaskRecord,
            definition: unknown,
            input: Record<string, unknown>,
          ): Promise<{ verdict: string; findings: Array<{ code: string }> }>;
        }
      ).runQaReview(
        {
          description: 'Independently review the mission output.',
          timeout_ms: 30_000,
        } as DelegationTaskRecord,
        definition,
        {
          live_test: true,
          acceptance_criteria: ['Research evidence is traceable.'],
          upstream_outputs: [
            {
              agent_id: 'research',
              output: {
                model_assisted: true,
                metadata: { provenance },
                deliverables: [
                  {
                    content: JSON.stringify({
                      evidence_mode: 'model_synthesis_of_supplied_synthetic_instruction',
                      external_collection_executed: false,
                      source_count: 1,
                      ideas: [{ name: 'One' }],
                    }),
                  },
                ],
              },
            },
            {
              agent_id: 'analytics',
              output: {
                model_assisted: true,
                metadata: { provenance },
                deliverables: [
                  {
                    content: JSON.stringify({ evidence_mode: 'synthetic_only' }),
                  },
                ],
              },
            },
            {
              agent_id: 'engineering',
              output: {
                metadata: {
                  read_back_verified: true,
                  file_path: '/tmp/project-plan.json',
                  sha256: 'a'.repeat(64),
                  bytes: 100,
                  plan_provenance: provenance,
                },
              },
            },
          ],
        },
      );
      assert.equal(result.verdict, 'pass_with_findings');
      assert.ok(result.findings.some((finding) => finding.code === 'RESEARCH_SYNTHETIC_ONLY'));
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('redacts secret-like cancellation reasons from task events and task errors', () => {
    const previous = process.env.TEJAURA_AIRLLM_WORKER_TOKEN;
    const token = 'audit-cancel-secret-token-123';
    process.env.TEJAURA_AIRLLM_WORKER_TOKEN = token;
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-cancel-'));
    const store = new SqliteDelegationStore({ dbPath: path.join(stateDir, 'delegation.sqlite') });
    const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage() });
    const approvals = new ApprovalService({
      designatedOwnerId: 'owner_primary',
      auditLogger,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
    });
    const engine = new DelegationEngine({
      store,
      approvals,
      auditLogger,
      systemConfig,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
      maxConcurrentTasks: 2,
      maxTotalTasksPerProject: 40,
    });
    try {
      const created = engine.createObjective(
        {
          name: 'Cancellation redaction audit',
          objective: 'Create an analytics baseline report for cancellation redaction.',
        },
        {
          actor: {
            id: 'owner_primary',
            type: 'owner',
            trusted_autonomy_level: 'L4',
            trusted_authenticated: true,
          },
          correlation_id: 'corr_cancel_redaction',
        },
      );
      assert.equal(created.ok, true);
      if (!created.ok) return;
      const cancelled = engine.cancelTask(
        created.data.task.task_id,
        {
          actor: {
            id: 'owner_primary',
            type: 'owner',
            trusted_autonomy_level: 'L4',
            trusted_authenticated: true,
          },
          correlation_id: 'corr_cancel_redaction_2',
        },
        `Owner cancellation containing ${token}`,
      );
      assert.equal(cancelled.ok, true);
      const detail = engine.getTaskDetail(created.data.task.task_id)!;
      assert.ok(!JSON.stringify(detail).includes(token));
      assert.match(JSON.stringify(detail), /REDACTED_SECRET/);
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
      if (previous === undefined) delete process.env.TEJAURA_AIRLLM_WORKER_TOKEN;
      else process.env.TEJAURA_AIRLLM_WORKER_TOKEN = previous;
    }
  });

  it('cancels dependent siblings and creates a failure-verdict consolidation after owner cancellation', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-cancel-tree-'));
    const store = new SqliteDelegationStore({ dbPath: path.join(stateDir, 'delegation.sqlite') });
    const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage() });
    const approvals = new ApprovalService({
      designatedOwnerId: 'owner_primary',
      auditLogger,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
    });
    const engine = new DelegationEngine({
      store,
      approvals,
      auditLogger,
      systemConfig,
      clock: () => new Date('2026-11-24T09:00:00.000Z'),
      sandboxExecutor: new SafeSandboxExecutor(),
      maxConcurrentTasks: 2,
      maxTotalTasksPerProject: 40,
    });
    const owner: PolicyActor = {
      id: 'owner_primary',
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    };
    try {
      const created = engine.createObjective(
        {
          name: 'Dependency cancellation audit',
          objective: 'Build a marketing website landing page, prepare SEO and content, and publish the announcement.',
        },
        { actor: owner, correlation_id: 'corr_cancel_dependents' },
      );
      assert.equal(created.ok, true);
      if (!created.ok) return;
      await engine.processQueue(20);
      const before = engine.listTasks({
        projectId: created.data.project.project_id,
        limit: 100,
      });
      const content = before.find((item) => item.agent_id === 'content_social')!;
      assert.equal(content.status, 'WAITING_FOR_APPROVAL');
      const pendingApproval = approvals
        .listApprovals()
        .find((item) => item.task_id === content.task_id && item.status === 'pending');
      assert.ok(pendingApproval);
      const cancelled = engine.cancelTask(
        content.task_id,
        { actor: owner, correlation_id: 'corr_cancel_dependents_2' },
        'Owner cancelled the content package before approval.',
      );
      assert.equal(cancelled.ok, true);
      const cancelledApproval = approvals.getApproval(pendingApproval.id);
      assert.equal(cancelledApproval?.status, 'expired');
      assert.match(cancelledApproval?.decision_reason ?? '', /cancelled the content package/i);
      const staleDecision = approvals.decideApproval({
        approval_id: pendingApproval.id,
        decision: 'approved',
        reviewer: {
          actor_id: 'owner_primary',
          actor_type: 'owner',
          authenticated: true,
          auth_source: 'test_session',
        },
        reason: 'Attempt to approve a cancelled task.',
        correlation_id: 'corr_cancel_dependents_stale',
      });
      assert.equal(staleDecision.ok, false);
      await engine.processQueue(20);
      const after = engine.listTasks({
        projectId: created.data.project.project_id,
        limit: 100,
      });
      const qa = after.find((item) => item.agent_id === 'qa_reviewer')!;
      const consolidation = after.find((item) => item.input.mode === 'consolidate')!;
      assert.equal(qa.status, 'CANCELLED');
      assert.equal(consolidation.status, 'COMPLETED');
      assert.equal(
        (consolidation.output?.metadata as Record<string, unknown> | undefined)?.verdict,
        'completed_with_failures',
      );
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it('propagates a failed recovered task to dependent agents', async () => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-stage461-recovery-'));
    const store = new SqliteDelegationStore({ dbPath: path.join(stateDir, 'delegation.sqlite') });
    const auditLogger = new AuditLogger({ storage: new InMemoryAuditStorage() });
    let now = new Date('2026-11-24T09:00:00.000Z');
    const clock = () => now;
    const approvals = new ApprovalService({
      designatedOwnerId: 'owner_primary',
      auditLogger,
      clock,
    });
    const engine = new DelegationEngine({
      store,
      approvals,
      auditLogger,
      systemConfig,
      clock,
      sandboxExecutor: new SafeSandboxExecutor(),
      maxConcurrentTasks: 2,
      maxTotalTasksPerProject: 40,
    });
    const owner: PolicyActor = {
      id: 'owner_primary',
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    };
    try {
      const created = engine.createObjective(
        {
          name: 'Recovery propagation audit',
          objective: 'Create an analytics baseline report for recovery propagation.',
        },
        { actor: owner, correlation_id: 'corr_recovery_propagation' },
      );
      assert.equal(created.ok, true);
      if (!created.ok) return;
      await engine.processQueue(2);
      const tasks = engine.listTasks({
        projectId: created.data.project.project_id,
        limit: 100,
      });
      const engineering = tasks.find((item) => item.agent_id === 'engineering')!;
      now = new Date('2026-11-24T09:01:00.000Z');
      assert.ok(store.claimTask(engineering.task_id, now.toISOString()));
      now = new Date('2026-11-24T09:03:00.000Z');
      const firstRecovery = engine.recoverOnStartup();
      assert.ok(firstRecovery.requeued.includes(engineering.task_id));
      now = new Date('2026-11-24T09:04:00.000Z');
      assert.ok(store.claimTask(engineering.task_id, now.toISOString()));
      now = new Date('2026-11-24T09:06:00.000Z');
      const recovered = engine.recoverOnStartup();
      assert.ok(recovered.failed.includes(engineering.task_id));
      await engine.processQueue(20);
      const after = engine.listTasks({
        projectId: created.data.project.project_id,
        limit: 100,
      });
      const security = after.find((item) => item.agent_id === 'security')!;
      const qa = after.find((item) => item.agent_id === 'qa_reviewer')!;
      assert.equal(security.status, 'FAILED');
      assert.equal(qa.status, 'FAILED');
    } finally {
      store.close();
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
