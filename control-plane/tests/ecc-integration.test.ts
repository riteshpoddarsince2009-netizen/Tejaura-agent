import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import express from 'express';

import systemConfig from '../../core/configuration/system.json' with { type: 'json' };
import { ApprovalService } from '../../core/approvals/index.ts';
import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import {
  LifecycleHookRegistry,
  createDefaultLifecycleHookRegistry,
} from '../../core/hooks/index.ts';
import {
  DelegationEngine,
  SqliteDelegationStore,
  ToolSelector,
} from '../../agents/index.ts';
import { EccService } from '../ecc/index.ts';
import { ContextService } from '../context/index.ts';
import {
  CeoOrchestrator,
  MissionCompiler,
  MissionRuntime,
  SqliteMissionStore,
  type MissionStepRecord,
} from '../missions/index.ts';
import { SqliteAgentLoopStore } from '../agent-loop/index.ts';
import { ReactAgentLoop } from '../agent-loop/react-loop.ts';
import { registerEccRoutes } from '../server/ecc-routes.ts';

const OWNER_ID = 'owner_ecc';
const cleanups: Array<() => void> = [];

function makeHarness(
  verifyMissionCompletion?: ConstructorParameters<typeof CeoOrchestrator>[0]['verifyMissionCompletion'],
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-ecc-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = new Date('2026-12-25T08:00:00.000Z');
  const clock = () => now;
  let seq = 0;
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_ecc_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER_ID,
    auditLogger,
    clock,
    idGenerator: () => `apr_ecc_${++seq}`,
  });
  const delegationStore = new SqliteDelegationStore({
    dbPath: path.join(dir, 'delegation.db'),
  });
  const delegationEngine = new DelegationEngine({
    store: delegationStore,
    approvals,
    auditLogger,
    systemConfig,
    clock,
    maxConcurrentTasks: 4,
  });
  const missionStore = new SqliteMissionStore({ dbPath: path.join(dir, 'mission.db') });
  const contextService = new ContextService({ store: missionStore, clock, auditLogger });
  const lifecycleHooks = createDefaultLifecycleHookRegistry();
  const compiler = new MissionCompiler({
    store: missionStore,
    contextService,
    toolSelector: new ToolSelector(),
    clock,
    auditLogger,
    lifecycleHooks,
  });
  const ceo = new CeoOrchestrator({
    store: missionStore,
    delegationEngine,
    compiler,
    auditLogger,
    clock,
    verifyMissionCompletion,
  });
  const runtime = new MissionRuntime({
    delegationEngine,
    ceoOrchestrator: ceo,
    ownerId: () => OWNER_ID,
    auditLogger,
    clock,
    maxTasksPerTick: 20,
  });
  cleanups.push(() => {
    missionStore.close();
    delegationStore.close();
  });
  const actor = {
    id: OWNER_ID,
    type: 'owner' as const,
    trusted_autonomy_level: 'L4' as const,
    trusted_authenticated: true,
  };
  return {
    clock,
    delegationEngine,
    missionStore,
    compiler,
    ceo,
    runtime,
    actor,
    compileCtx: { actor, correlation_id: 'corr_ecc_compile' },
  };
}

function step(
  key: string,
  agentId: string,
  action: string,
  status: MissionStepRecord['status'],
  result: Record<string, unknown> | null = null,
): MissionStepRecord {
  return {
    step_id: `step_${key}`,
    mission_id: 'msn_ecc',
    key,
    sequence: 1,
    title: key,
    description: key,
    department: 'engineering',
    agent_id: agentId,
    action,
    depends_on: [],
    parallelizable: false,
    expected_output: 'output',
    acceptance_criteria: [],
    required_permissions: [],
    approval_checkpoint: false,
    selected_tools: [],
    context_entry_ids: [],
    status,
    delegation_task_id: null,
    orchestration_task_id: null,
    result,
    error: null,
    started_at: null,
    finished_at: null,
    created_at: '2026-12-25T08:00:00.000Z',
    updated_at: '2026-12-25T08:00:00.000Z',
  };
}

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe('ECC enforcement integration', () => {
  it('blocks mission compilation when the instruction contains a raw secret', () => {
    const h = makeHarness();
    const compiled = h.compiler.compile(
      {
        instruction:
          'Use token ghp_abcdefghijklmnopqrstuvwx to publish the release notes',
      },
      h.compileCtx,
    );
    assert.equal(compiled.ok, false);
    if (compiled.ok) return;
    assert.equal(compiled.code, 'ECC_PRE_MISSION_COMPILE_BLOCKED');
    assert.match(compiled.error, /SECRET_PATTERN_DETECTED/);
  });

  it('fails a mission when post_mission_verify denies completion', async () => {
    const h = makeHarness((mission, steps, qaVerdict) => ({
      enforced: true,
      allowed: false,
      protocol: {
        stages: [],
        overall_status: 'blocked',
        ready_for_release: false,
      },
      reason: 'MISSION_VERIFICATION_BLOCKED: synthetic denial',
    }));
    const compiled = h.compiler.compile(
      { instruction: 'Research the local AI market and produce an evidence brief' },
      h.compileCtx,
    );
    assert.equal(compiled.ok, true);
    if (!compiled.ok) return;
    const started = h.ceo.startMission(compiled.mission.mission_id, {
      actor: h.actor,
      correlation_id: 'corr_ecc_start',
    });
    assert.equal(started.ok, true);
    let detail = h.ceo.getMissionDetail(compiled.mission.mission_id, OWNER_ID);
    for (let tick = 0; tick < 10; tick += 1) {
      await h.runtime.tick();
      detail = h.ceo.getMissionDetail(compiled.mission.mission_id, OWNER_ID);
      if (detail.ok && ['completed', 'failed'].includes(detail.data.mission.status)) break;
    }
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    assert.equal(detail.data.mission.status, 'failed');
    assert.equal(detail.data.mission.error?.code, 'ECC_VERIFICATION_BLOCKED');
  });

  it('enforces post_mission_verify only for website missions that are not release-ready', () => {
    const ecc = new EccService();
    const mission = {
      mission_id: 'msn_website',
      status: 'running' as const,
      plan: {} as never,
      mission_type: 'website' as const,
    };
    const engineeringOnly = [
      step('engineering', 'engineering', 'agent:engineering', 'succeeded', {
        summary: 'Built the page',
      }),
    ];
    const denied = ecc.verifyMissionCompletion(mission, engineeringOnly, null);
    assert.equal(denied.enforced, true);
    assert.equal(denied.allowed, false);
    assert.equal(denied.protocol.ready_for_release, false);

    const readySteps = [
      step('engineering', 'engineering', 'agent:engineering', 'succeeded', {
        test_evidence: { executed: true, exit_code: 0, command: 'node --test' },
      }),
      step('qa', 'qa', 'agent:review', 'succeeded', { verdict: 'pass' }),
    ];
    const allowed = ecc.verifyMissionCompletion(mission, readySteps, 'pass');
    assert.equal(allowed.enforced, true);
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.protocol.ready_for_release, true);

    const research = { ...mission, mission_type: 'research' as const };
    const notEnforced = ecc.verifyMissionCompletion(research, engineeringOnly, null);
    assert.equal(notEnforced.enforced, false);
    assert.equal(notEnforced.allowed, true);
  });

  it('evaluates every lifecycle hook point and records the scan and verification report', () => {
    const ecc = new EccService();
    const status = ecc.status();
    assert.deepEqual(
      [...status.hook_points].sort(),
      [
        'post_mission_verify',
        'post_tool_use',
        'pre_mission_compile',
        'pre_tool_use',
        'session_end',
        'session_start',
      ],
    );
    assert.equal(
      ecc.evaluate('session_start', { actorId: 'agent_engineering' }).allow,
      true,
    );
    assert.equal(ecc.evaluate('session_start', {}).allow, false);
    assert.equal(ecc.evaluate('session_end', { actorId: 'agent_engineering' }).allow, true);
    assert.equal(
      ecc.evaluate('pre_tool_use', { payload: { token: 'sk-1234567890abcdefghijklmnop' } })
        .allow,
      false,
    );

    const scan = ecc.scan({
      hooks: ecc.hooks,
      tools: [{ id: 'repo_inspector', permission_scope: 'workspace:read', enabled: true }],
    });
    assert.equal(scan.passed, true);
    assert.equal(ecc.status().last_scan?.passed, true);

    const verify = ecc.verify({
      red_test_recorded: true,
      typecheck_exit_code: 0,
      test_exit_code: 0,
      test_passed_count: 10,
      test_failed_count: 0,
      build_exit_code: 0,
      security_scan_passed: true,
      independent_review_passed: true,
    });
    assert.equal(verify.passed, true);
    assert.equal(verify.tdd_phase, 'refactor_verified');
  });

  it('blocks an agent session when session_start denies it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-ecc-loop-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const store = new SqliteAgentLoopStore({ dbPath: path.join(dir, 'agent.db') });
    cleanups.push(() => store.close());
    const hooks = new LifecycleHookRegistry();
    hooks.register({
      id: 'deny_session',
      point: 'session_start',
      description: 'deny',
      critical: true,
      run: () => ({ allow: false, reason: 'OWNER_SESSION_REQUIRED' }),
    });
    const loop = new ReactAgentLoop({
      store,
      brain: {
        decide: async () => {
          throw new Error('brain must not run when session_start blocks');
        },
      },
      tools: {
        listTools: () => [],
        execute: async () => {
          throw new Error('tools must not run when session_start blocks');
        },
      },
      auditLogger: {
        logEvent: () => ({ ok: true }),
      } as never,
      lifecycleHooks: hooks,
    });
    const run = await loop.start({
      owner_id: OWNER_ID,
      agent_id: 'agent_engineering',
      objective: 'Verify the session start guard blocks this run',
      correlation_id: 'corr_ecc_loop',
    });
    assert.equal(run.status, 'blocked');
    assert.equal(run.error?.code, 'ECC_SESSION_START_BLOCKED');
  });

  it('serves ECC status, scan, and verification over owner routes', async () => {
    const app = express();
    app.use(express.json());
    const ecc = new EccService();
    app.use((req, _res, next) => {
      (req as unknown as { tejauraSession: unknown }).tejauraSession = {
        owner_id: OWNER_ID,
      };
      next();
    });
    registerEccRoutes({
      app,
      requireOwnerAuth: () => (_req, _res, next) => next(),
      ecc,
      collectScanInput: () => ({
        hooks: ecc.hooks,
        tools: [{ id: 'repo_inspector', permission_scope: 'workspace:read', enabled: true }],
      }),
    });
    const server = app.listen(0);
    cleanups.push(() => server.close());
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = `http://127.0.0.1:${address.port}`;

    const statusRes = await fetch(`${base}/api/v1/ecc/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = (await statusRes.json()) as { status: { hook_points: string[] } };
    assert.equal(statusJson.status.hook_points.length, 6);

    const scanRes = await fetch(`${base}/api/v1/ecc/scan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(scanRes.status, 200);

    const verifyRes = await fetch(`${base}/api/v1/ecc/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        red_test_recorded: true,
        typecheck_exit_code: 0,
        test_exit_code: 0,
        test_passed_count: 5,
        test_failed_count: 0,
        build_exit_code: 0,
        security_scan_passed: true,
        independent_review_passed: true,
      }),
    });
    assert.equal(verifyRes.status, 200);
  });
});
