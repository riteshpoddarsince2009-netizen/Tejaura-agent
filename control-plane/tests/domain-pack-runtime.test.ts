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
  DomainPackService,
  DomainPackToolRuntime,
  SqliteDomainPackStore,
} from '../domains/index.ts';
import {
  SqliteToolStore,
  ToolGateway,
  createBuiltinExecutors,
  seedBuiltinTools,
  type ToolExecutor,
} from '../tools/index.ts';

const OWNER = 'owner_pack_runtime';
const OTHER_OWNER = 'owner_pack_runtime_other';
const AGENT: PolicyActor = {
  id: 'agent_pack_runtime',
  type: 'agent',
  trusted_autonomy_level: 'L3',
  trusted_authenticated: false,
};
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: 'owner' as const, trusted_autonomy_level: 'L4' as const },
  owner_id: OWNER,
  correlation_id: 'corr_pack_runtime_owner',
};

function request(toolName: string, args: Record<string, unknown>, ownerId = OWNER) {
  return {
    run_id: 'run_pack_runtime',
    tool_name: toolName,
    args,
    actor: AGENT,
    owner_id: ownerId,
    correlation_id: 'corr_pack_runtime_tool',
  };
}

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-pack-runtime-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const workspace = path.join(dir, 'workspace');
  fs.mkdirSync(workspace, { recursive: true });
  let seq = 0;
  const clock = () => new Date('2026-11-22T20:00:00.000Z');
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_pack_${++seq}`,
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    auditLogger,
    clock,
    idGenerator: () => `apr_pack_${++seq}`,
  });
  const toolStore = new SqliteToolStore({ dbPath: path.join(dir, 'tools.db') });
  cleanups.push(() => toolStore.close());
  seedBuiltinTools(toolStore, clock().toISOString());

  let domains: DomainPackService | null = null;
  const gateway = new ToolGateway({
    store: toolStore,
    approvals,
    auditLogger,
    systemConfig,
    executors: {
      ...createBuiltinExecutors(),
      'content.read': { execute: async () => ({ content: [] }) },
      'content.draft': { execute: async (args) => ({ draft: args }) },
      'content.publish': { execute: async (args) => ({ published: args }) },
    },
    workspaceRoot: workspace,
    clock,
    packAccess: {
      resolve: (toolName, ownerId) => domains?.resolveToolPack(toolName, ownerId) ?? null,
    },
  });
  const domainStore = new SqliteDomainPackStore({ dbPath: path.join(dir, 'domains.db') });
  cleanups.push(() => domainStore.close());
  const runtime = new DomainPackToolRuntime({
    toolStore,
    registerExecutor: (name, executor: ToolExecutor) => gateway.registerExecutor(name, executor),
    executors: {
      'content.read': { execute: async () => ({ content: [] }) },
      'content.draft': { execute: async (args) => ({ draft: args }) },
      'content.publish': { execute: async (args) => ({ published: args }) },
    },
    clock,
  });
  domains = new DomainPackService({
    store: domainStore,
    auditLogger,
    runtime,
    clock,
  });
  return { gateway, domains, toolStore };
}

function toolNames(gateway: ToolGateway, ownerId = OWNER): string[] {
  return gateway
    .listTools(AGENT.id, {
      actor: AGENT,
      owner_id: ownerId,
      correlation_id: 'corr_pack_runtime_list',
    })
    .map((tool) => tool.name);
}

describe('Domain pack runtime enforcement', () => {
  it('exposes pack tools only while the pack is installed and enabled', async () => {
    const h = harness();
    assert.equal(toolNames(h.gateway).includes('content.read'), false);

    assert.equal(h.domains.install(ownerCtx, 'marketing').ok, true);
    assert.equal(toolNames(h.gateway).includes('content.read'), false);

    assert.equal(h.domains.enable(ownerCtx, 'marketing').ok, true);
    const enabled = toolNames(h.gateway);
    assert.equal(enabled.includes('content.read'), true);
    assert.equal(enabled.includes('content.draft'), true);
    assert.equal(enabled.includes('content.publish'), true);

    const read = await h.gateway.execute(request('content.read', {}));
    assert.equal(read.status, 'success');

    const publishTool = h.gateway
      .listTools(AGENT.id, {
        actor: AGENT,
        owner_id: OWNER,
        correlation_id: 'corr_pack_runtime_publish',
      })
      .find((tool) => tool.name === 'content.publish');
    assert.equal(publishTool?.requires_approval, true);

    assert.equal(h.domains.disable(ownerCtx, 'marketing').ok, true);
    assert.equal(toolNames(h.gateway).includes('content.read'), false);
    const disabled = await h.gateway.execute(request('content.read', {}));
    assert.equal(disabled.status, 'denied');
    assert.equal(disabled.error?.code, 'PACK_NOT_ENABLED');

    assert.equal(h.domains.uninstall(ownerCtx, 'marketing').ok, true);
    const uninstalled = await h.gateway.execute(request('content.read', {}));
    assert.equal(uninstalled.status, 'denied');
    assert.equal(uninstalled.error?.code, 'PACK_NOT_INSTALLED');
  });

  it('rejects a pack that tries to shadow a built-in tool name', async () => {
    const h = harness();
    const manifest = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'packs', 'marketing', 'pack.json'), 'utf8'),
    ) as Record<string, unknown>;
    const shadow = {
      ...manifest,
      id: 'marketing_shadow',
      name: 'Marketing Shadow',
      tools: [
        {
          tool_id: 'fs_read',
          risk_level: 'low',
          permission_scope: 'fs:read:workspace',
        },
      ],
    };
    const result = h.domains.install(ownerCtx, 'marketing_shadow', shadow);
    assert.equal(result.ok, false);
    assert.equal(result.ok ? null : result.code, 'PACK_TOOL_CONFLICT');
    const builtin = h.toolStore.getTool('fs_read');
    assert.equal(builtin?.tool_id, 'tool_fs_read');
    assert.equal(builtin?.policy_action, 'workspace:read');
  });

  it('denies pack tools to an owner who has not enabled the pack', async () => {
    const h = harness();
    h.domains.install(ownerCtx, 'marketing');
    h.domains.enable(ownerCtx, 'marketing');

    assert.equal(toolNames(h.gateway, OTHER_OWNER).includes('content.read'), false);
    const denied = await h.gateway.execute(request('content.read', {}, OTHER_OWNER));
    assert.equal(denied.status, 'denied');
    assert.equal(denied.error?.code, 'PACK_NOT_INSTALLED');
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
