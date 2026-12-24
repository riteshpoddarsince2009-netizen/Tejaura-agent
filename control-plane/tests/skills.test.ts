import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import type {
  AgentRunRecord,
  AgentStepRecord,
  AgentToolGateway,
  ToolExecutionRequest,
  ToolExecutionResult,
} from '../agent-loop/agent-loop-types.ts';
import { SqliteAgentLoopStore } from '../agent-loop/sqlite-agent-loop-store.ts';
import { SkillService, SqliteSkillStore } from '../skills/index.ts';

const OWNER = 'owner_skills';
const cleanups: Array<() => void> = [];

function harness(results?: ToolExecutionResult[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-skills-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'skills.db');
  const store = new SqliteSkillStore({ dbPath });
  cleanups.push(() => store.close());
  const agentStore = new SqliteAgentLoopStore({ dbPath });
  cleanups.push(() => agentStore.close());
  let calls = 0;
  const requests: ToolExecutionRequest[] = [];
  const tools: AgentToolGateway = {
    listTools: () => [],
    execute: async (request) => {
      calls += 1;
      requests.push(request);
      if (results) return results[calls - 1] ?? { status: 'error', observation: {} };
      return {
        status: 'success',
        observation: {
          tool: request.tool_name,
          echo: request.args.value,
          count: calls,
        },
      };
    },
  };
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date('2026-11-22T15:00:00.000Z'),
    idGenerator: (() => {
      let n = 0;
      return () => `evt_skill_${++n}`;
    })(),
  });
  const service = new SkillService({
    store,
    tools,
    traceSource: agentStore,
    auditLogger,
    clock: () => new Date('2026-11-22T15:00:00.000Z'),
  });
  return { service, store, agentStore, calls: () => calls, requests };
}

function seedRun(
  store: SqliteAgentLoopStore,
  input: {
    objective: string;
    status?: AgentRunRecord['status'];
    steps: Array<{
      tool: string;
      args: Record<string, unknown>;
      observation: Record<string, unknown>;
      status?: AgentStepRecord['status'];
    }>;
  },
): AgentRunRecord {
  const now = '2026-11-22T15:00:00.000Z';
  const run = store.createRun({
    run_id: `run_${crypto.randomUUID()}`,
    owner_id: OWNER,
    agent_id: 'agent_skills',
    project_id: null,
    mission_id: null,
    objective: input.objective,
    status: input.status ?? 'done',
    current_step: input.steps.length,
    max_steps: 12,
    deadline_at: null,
    result: { answer: 'done' },
    error: null,
    checkpoint: { completed_steps: input.steps.map((_, index) => index + 1) },
    version: 1,
    created_at: now,
    updated_at: now,
    finished_at: now,
  });
  input.steps.forEach((step, index) => {
    store.createStep({
      step_id: `step_${crypto.randomUUID()}`,
      run_id: run.run_id,
      step_number: index + 1,
      status: step.status ?? 'complete',
      decision: { type: 'tool', tool: step.tool, args: step.args },
      tool_name: step.tool,
      tool_args: step.args,
      observation: step.observation,
      error: null,
      started_at: now,
      finished_at: now,
    });
  });
  return run;
}

const ctx = {
  actor: {
    id: OWNER,
    type: 'owner' as const,
    trusted_autonomy_level: 'L4' as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: 'corr_skills',
};

const inputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['value'],
  properties: { value: { type: 'string' } },
};

const steps = [{ tool: 'echo', args: { value: '{{input.value}}' } }];

describe('Skill library', () => {
  it('replays a version, verifies assertions, and marks the skill healthy', async () => {
    const h = harness();
    const created = h.service.create(ctx, { name: 'echo_value', description: 'Echo a value.' });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const version = h.service.publishVersion(ctx, created.data.skill.skill_id, {
      input_schema: inputSchema,
      steps,
      assertions: [{ path: 'steps.0.echo', equals: 'hello' }],
    });
    assert.equal(version.ok, true);
    if (!version.ok) return;
    const replay = await h.service.replay(
      ctx,
      created.data.skill.skill_id,
      version.data.version.version,
      { value: 'hello' },
    );
    assert.equal(replay.ok, true);
    if (!replay.ok) return;
    assert.equal(replay.data.version.replay_status, 'passed');
    const skill = h.service.list(OWNER)[0];
    assert.equal(skill?.status, 'healthy');
  });

  it('fails replay when an assertion does not hold', async () => {
    const h = harness();
    const created = h.service.create(ctx, { name: 'bad_assert', description: 'Bad assertion.' });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const version = h.service.publishVersion(ctx, created.data.skill.skill_id, {
      input_schema: inputSchema,
      steps,
      assertions: [{ path: 'steps.0.echo', equals: 'expected' }],
    });
    assert.equal(version.ok, true);
    if (!version.ok) return;
    const replay = await h.service.replay(
      ctx,
      created.data.skill.skill_id,
      version.data.version.version,
      { value: 'actual' },
    );
    assert.equal(replay.ok, false);
    if (replay.ok) return;
    assert.equal(replay.code, 'SKILL_ASSERTION_FAILED');
    assert.equal(h.service.list(OWNER)[0]?.status, 'unhealthy');
  });

  it('refuses to run a skill without a passing replay', async () => {
    const h = harness();
    const created = h.service.create(ctx, { name: 'unreplayed', description: 'No replay.' });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    h.service.publishVersion(ctx, created.data.skill.skill_id, {
      input_schema: inputSchema,
      steps,
      assertions: [],
    });
    const run = await h.service.run(ctx, 'unreplayed', { value: 'x' });
    assert.equal(run.ok, false);
    if (run.ok) return;
    assert.equal(run.code, 'SKILL_NOT_REPLAYED');
  });

  it('learns a parameterised skill from a successful run and replays it from stored input', async () => {
    const h = harness();
    const run = seedRun(h.agentStore, {
      objective: 'Publish weekly status report',
      steps: [
        { tool: 'echo', args: { value: 'hello' }, observation: { echo: 'hello', count: 1 } },
        { tool: 'echo', args: { value: 'world' }, observation: { echo: 'world', count: 2 } },
      ],
    });
    const learned = h.service.learnFromRun(ctx, run.run_id);
    assert.equal(learned.ok, true);
    if (!learned.ok) return;
    assert.equal(learned.data.skill.name, 'publish_weekly_status_report');
    assert.equal(learned.data.version.version, 1);
    assert.deepEqual(learned.data.version.replay_input, { value: 'hello', value_2: 'world' });
    assert.deepEqual(learned.data.version.steps[0]?.args, { value: '{{input.value}}' });
    assert.deepEqual(learned.data.version.steps[1]?.args, { value: '{{input.value_2}}' });
    assert.equal(learned.data.version.source_run_id, run.run_id);

    const replay = await h.service.replay(
      ctx,
      learned.data.skill.skill_id,
      learned.data.version.version,
    );
    assert.equal(replay.ok, true);
    assert.equal(replay.ok ? replay.data.version.replay_status : null, 'passed');
    assert.equal(h.service.listRunnable(OWNER).length, 1);

    const duplicate = h.service.learnFromRun(ctx, run.run_id);
    assert.equal(duplicate.ok, true);
    if (!duplicate.ok) return;
    assert.equal(duplicate.data.version.version, 1);
    assert.equal(h.service.versions(learned.data.skill.skill_id).length, 1);
  });

  it('preserves numeric parameter types during replay', async () => {
    const h = harness();
    const run = seedRun(h.agentStore, {
      objective: 'Count items twice',
      steps: [
        { tool: 'echo', args: { value: 5 }, observation: { echo: 5 } },
        { tool: 'echo', args: { value: 6 }, observation: { echo: 6 } },
      ],
    });
    const learned = h.service.learnFromRun(ctx, run.run_id);
    assert.equal(learned.ok, true);
    if (!learned.ok) return;
    assert.deepEqual(learned.data.version.replay_input, { value: 5, value_2: 6 });
    const replay = await h.service.replay(
      ctx,
      learned.data.skill.skill_id,
      learned.data.version.version,
    );
    assert.equal(replay.ok, true);
    assert.equal(h.requests[0]?.args.value, 5);
    assert.equal(h.requests[1]?.args.value, 6);
  });

  it('adds a new version instead of overwriting a learned skill', async () => {
    const h = harness();
    const first = seedRun(h.agentStore, {
      objective: 'Summarise inbox',
      steps: [
        { tool: 'echo', args: { value: 'one' }, observation: { echo: 'one' } },
        { tool: 'echo', args: { value: 'two' }, observation: { echo: 'two' } },
      ],
    });
    const second = seedRun(h.agentStore, {
      objective: 'Summarise inbox',
      steps: [
        { tool: 'echo', args: { value: 'three' }, observation: { echo: 'three' } },
        { tool: 'echo', args: { value: 'four' }, observation: { echo: 'four' } },
      ],
    });
    const firstLearn = h.service.learnFromRun(ctx, first.run_id);
    assert.equal(firstLearn.ok, true);
    const secondLearn = h.service.learnFromRun(ctx, second.run_id);
    assert.equal(secondLearn.ok, true);
    if (!firstLearn.ok || !secondLearn.ok) return;
    assert.equal(secondLearn.data.version.version, 2);
    assert.equal(h.service.versions(firstLearn.data.skill.skill_id).length, 2);
  });

  it('does not learn a trace with secret-like arguments', () => {
    const h = harness();
    const run = seedRun(h.agentStore, {
      objective: 'Use an API credential',
      steps: [
        { tool: 'echo', args: { value: 'safe' }, observation: { echo: 'safe' } },
        {
          tool: 'echo',
          args: { nested: { token: 'api_key=do-not-store' } },
          observation: { echo: 'unsafe' },
        },
      ],
    });
    const learned = h.service.learnFromRun(ctx, run.run_id);
    assert.equal(learned.ok, false);
    if (learned.ok) return;
    assert.equal(learned.code, 'SKILL_TRACE_UNSUITABLE');
  });

  it('stops offering and running a skill after a failed replay', async () => {
    const h = harness();
    const run = seedRun(h.agentStore, {
      objective: 'Echo stable value',
      steps: [
        { tool: 'echo', args: { value: 'alpha' }, observation: { echo: 'alpha', count: 1 } },
        { tool: 'echo', args: { value: 'beta' }, observation: { echo: 'beta', count: 2 } },
      ],
    });
    const learned = h.service.learnFromRun(ctx, run.run_id);
    assert.equal(learned.ok, true);
    if (!learned.ok) return;
    const passed = await h.service.replay(
      ctx,
      learned.data.skill.skill_id,
      learned.data.version.version,
    );
    assert.equal(passed.ok, true);
    assert.equal(h.service.listRunnable(OWNER).length, 1);

    const failed = await h.service.replay(
      ctx,
      learned.data.skill.skill_id,
      learned.data.version.version,
      { value: 'changed', value_2: 'changed' },
    );
    assert.equal(failed.ok, false);
    assert.equal(h.service.listRunnable(OWNER).length, 0);
    const runSkill = await h.service.run(ctx, 'echo_stable_value', {
      value: 'alpha',
      value_2: 'beta',
    });
    assert.equal(runSkill.ok, false);
    if (runSkill.ok) return;
    assert.equal(runSkill.code, 'SKILL_UNHEALTHY');
  });

  it('rejects invalid inputs and approval-requiring steps', async () => {
    const h = harness([
      {
        status: 'approval_required',
        observation: {},
        approval_id: 'apr_step',
      },
    ]);
    const created = h.service.create(ctx, { name: 'needs_approval', description: 'Approval.' });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const version = h.service.publishVersion(ctx, created.data.skill.skill_id, {
      input_schema: inputSchema,
      steps,
      assertions: [],
    });
    assert.equal(version.ok, true);
    if (!version.ok) return;
    const invalid = await h.service.replay(
      ctx,
      created.data.skill.skill_id,
      version.data.version.version,
      { value: 42 },
    );
    assert.equal(invalid.ok, false);
    if (invalid.ok) return;
    assert.equal(invalid.code, 'INVALID_SKILL_INPUT');

    const replay = await h.service.replay(
      ctx,
      created.data.skill.skill_id,
      version.data.version.version,
      { value: 'x' },
    );
    assert.equal(replay.ok, false);
    if (replay.ok) return;
    assert.equal(replay.requires_approval, true);
    assert.equal(replay.approval_id, 'apr_step');
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
