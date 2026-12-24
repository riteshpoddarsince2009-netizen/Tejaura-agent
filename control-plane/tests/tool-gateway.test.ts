import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import systemConfig from '../../core/configuration/system.json' with { type: 'json' };
import { ApprovalService } from '../../core/approvals/index.ts';
import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import {
  OperatingModeService,
  type OperatingModeState,
  type OperatingModeStore,
} from '../modes/index.ts';
import {
  SqliteToolStore,
  ToolGateway,
  createBuiltinExecutors,
  seedBuiltinTools,
  type ToolExecutor,
  type ToolRecord,
} from '../tools/index.ts';

const OWNER = 'owner_tool_gateway';
const AGENT: PolicyActor = {
  id: 'agent_ops',
  type: 'agent',
  trusted_autonomy_level: 'L3',
  trusted_authenticated: false,
};
const cleanups: Array<() => void> = [];

class MemoryModeStore implements OperatingModeStore {
  private readonly states = new Map<string, OperatingModeState>();

  close(): void {}

  get(ownerId: string): OperatingModeState | null {
    return this.states.get(ownerId) ?? null;
  }

  set(state: OperatingModeState): OperatingModeState {
    this.states.set(state.owner_id, state);
    return state;
  }
}

function harness(
  executors: Record<string, ToolExecutor> = {},
  options: { modeGuard?: ConstructorParameters<typeof ToolGateway>[0]['modeGuard'] } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-tools-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const workspace = path.join(dir, 'workspace');
  fs.mkdirSync(workspace, { recursive: true });
  let seq = 0;
  const clock = () => new Date('2026-11-22T10:00:00.000Z');
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_tool_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    auditLogger,
    clock,
    idGenerator: () => `apr_tool_${++seq}`,
  });
  const store = new SqliteToolStore({ dbPath: path.join(dir, 'tools.db') });
  cleanups.push(() => store.close());
  seedBuiltinTools(store, clock().toISOString());
  const gateway = new ToolGateway({
    store,
    approvals,
    auditLogger,
    systemConfig,
    executors: { ...createBuiltinExecutors(), ...executors },
    workspaceRoot: workspace,
    clock,
    modeGuard: options.modeGuard,
  });
  return { dir, workspace, store, approvals, gateway, auditLogger };
}

function customTool(overrides: Partial<ToolRecord> = {}): ToolRecord {
  const now = '2026-11-22T10:00:00.000Z';
  return {
    tool_id: 'tool_custom',
    name: 'custom_tool',
    description: 'Test tool.',
    risk_level: 'low',
    permission_scope: 'fs:read:workspace',
    policy_action: 'workspace:read',
    environment: 'sandbox',
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['value'],
      properties: { value: { type: 'string' } },
    },
    destructive: false,
    requires_approval: false,
    enabled: true,
    allowed_agent_ids: [],
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function request(toolName: string, args: Record<string, unknown>, approvalId?: string) {
  return {
    run_id: 'run_tool_test',
    tool_name: toolName,
    args,
    actor: AGENT,
    owner_id: OWNER,
    correlation_id: 'corr_tool_test',
    approval_id: approvalId,
  };
}

describe('Tool gateway', () => {
  it('denies write tools and external sends in study mode with mode reason codes', async () => {
    let modes: OperatingModeService | null = null;
    const h = harness(
      {
        fs_read: { execute: async () => ({ content: 'read only' }) },
        fs_write: { execute: async () => ({ bytes: 3 }) },
        publish_content: { execute: async () => ({ external_post_id: 'post_1' }) },
      },
      {
        modeGuard: {
          canAct: (ctx, action) => modes!.canAct(ctx, action),
        },
      },
    );
    modes = new OperatingModeService({
      store: new MemoryModeStore(),
      auditLogger: h.auditLogger,
      clock: () => new Date('2026-11-22T10:00:00.000Z'),
    });
    modes.activate(
      {
        actor: { id: OWNER, type: 'owner', trusted_autonomy_level: 'L4' },
        owner_id: OWNER,
        correlation_id: 'corr_mode_activate',
      },
      'study',
    );

    const write = await h.gateway.execute(
      request('fs_write', { path: 'notes.txt', content: 'abc' }),
    );
    assert.equal(write.status, 'denied');
    assert.equal(write.error?.code, 'MODE_STUDY_READ_ONLY');

    const send = await h.gateway.execute(
      request('publish_content', { content_id: 'content_1' }),
    );
    assert.equal(send.status, 'denied');
    assert.equal(send.error?.code, 'MODE_STUDY_READ_ONLY');

    const read = await h.gateway.execute(request('fs_read', { path: 'notes.txt' }));
    assert.equal(read.status, 'success');

    const tools = h.gateway.listTools(AGENT.id, {
      owner_id: OWNER,
      actor: AGENT,
      correlation_id: 'corr_mode_list',
    });
    const names = tools.map((tool) => tool.name);
    assert.equal(names.includes('fs_read'), true);
    assert.equal(names.includes('fs_write'), false);
    assert.equal(names.includes('publish_content'), false);
  });

  it('denies unknown tools without executing anything', async () => {
    const h = harness();
    const result = await h.gateway.execute(request('missing_tool', {}));
    assert.equal(result.status, 'denied');
    assert.equal(result.error?.code, 'UNKNOWN_TOOL');
  });

  it('denies invalid arguments against the tool schema', async () => {
    const h = harness();
    const result = await h.gateway.execute(request('fs_read', { path: 42 }));
    assert.equal(result.status, 'denied');
    assert.equal(result.error?.code, 'INVALID_TOOL_ARGS');
  });

  it('denies an agent outside the tool allowlist', async () => {
    const h = harness();
    h.store.seed(customTool({ allowed_agent_ids: ['agent_other'] }));
    const result = await h.gateway.execute(request('custom_tool', { value: 'x' }));
    assert.equal(result.status, 'denied');
    assert.equal(result.error?.code, 'AGENT_TOOL_NOT_ALLOWED');
  });

  it('creates a pending owner approval for a medium-risk write', async () => {
    const h = harness({
      fs_write: { execute: async () => ({ bytes: 3 }) },
    });
    const result = await h.gateway.execute(
      request('fs_write', { path: 'notes.txt', content: 'abc' }),
    );
    assert.equal(result.status, 'approval_required');
    assert.ok(result.approval_id);
    const approval = h.approvals.getApproval(result.approval_id!);
    assert.equal(approval?.status, 'pending');
    assert.equal(approval?.action, 'sandbox:write');
    assert.deepEqual(approval?.scope.resources, ['run_tool_test']);
    assert.equal(approval?.scope.single_use, true);
  });

  it('executes once with an owner-approved single-use approval and then denies replay', async () => {
    const h = harness({
      fs_write: { execute: async () => ({ bytes: 3 }) },
    });
    const pending = await h.gateway.execute(
      request('fs_write', { path: 'notes.txt', content: 'abc' }),
    );
    const decided = h.approvals.decideApproval({
      approval_id: pending.approval_id!,
      decision: 'approved',
      reviewer: {
        actor_id: OWNER,
        actor_type: 'owner',
        authenticated: true,
        auth_source: 'owner_session',
      },
      reason: 'Approved for test.',
      correlation_id: 'corr_tool_decide',
    });
    assert.equal(decided.ok, true);

    const executed = await h.gateway.execute(
      request('fs_write', { path: 'notes.txt', content: 'abc' }, pending.approval_id!),
    );
    assert.equal(executed.status, 'success');

    const replay = await h.gateway.execute(
      request('fs_write', { path: 'notes.txt', content: 'abc' }, pending.approval_id!),
    );
    assert.equal(replay.status, 'denied');
    assert.equal(replay.error?.code, 'SINGLE_USE_ALREADY_CONSUMED');
  });

  it('redacts card numbers and secret-like keys from tool output', async () => {
    const h = harness({
      custom_tool: {
        execute: async () => ({
          card: '4111 1111 1111 1111',
          password: 'hunter2',
          nested: { token: 'abc123', safe: 'visible' },
        }),
      },
    });
    h.store.seed(customTool());
    const result = await h.gateway.execute(request('custom_tool', { value: 'x' }));
    assert.equal(result.status, 'success');
    const serialized = JSON.stringify(result.observation);
    assert.equal(serialized.includes('4111'), false);
    assert.equal(serialized.includes('hunter2'), false);
    assert.equal(serialized.includes('abc123'), false);
    assert.equal(serialized.includes('visible'), true);
  });

  it('marks destructive execution failures as non-retryable', async () => {
    const h = harness({
      custom_tool: {
        execute: async () => {
          throw new Error('destructive failure');
        },
      },
    });
    h.store.seed(
      customTool({
        risk_level: 'destructive',
        destructive: true,
        permission_scope: 'exec:run:sandbox',
        policy_action: 'sandbox:execute',
      }),
    );
    const result = await h.gateway.execute(request('custom_tool', { value: 'x' }));
    assert.equal(result.status, 'error');
    assert.equal(result.retryable, false);
    assert.equal(result.destructive, true);
  });

  it('records every invocation with an argument hash and status', async () => {
    const h = harness({
      custom_tool: { execute: async () => ({ ok: true }) },
    });
    h.store.seed(customTool());
    await h.gateway.execute(request('custom_tool', { value: 'x' }));
    await h.gateway.execute(request('custom_tool', { value: 'y' }));
    const invocations = h.store.listInvocations({ runId: 'run_tool_test' });
    assert.equal(invocations.length, 2);
    for (const invocation of invocations) {
      assert.equal(invocation.status, 'success');
      assert.match(invocation.args_hash, /^[a-f0-9]{64}$/);
    }
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
