import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

import systemConfig from '../../core/configuration/system.json' with { type: 'json' };
import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import { HardwareManager, type ComputeNode } from '../hardware/index.ts';
import { ModelLifecycleManager } from '../lifecycle/index.ts';
import localModelsBaseline from '../model-registry/local-models.json' with { type: 'json' };
import {
  LocalModelRegistry,
  type LocalModelEntry,
} from '../model-registry/local-model-registry.ts';
import { ProviderIntelligence } from '../providers/index.ts';
import { ModelRouter } from '../router/index.ts';
import { RuntimeManager } from '../runtime/index.ts';
import { SqliteMissionStore } from '../../control-plane/missions/index.ts';

function makeNode(): ComputeNode {
  return {
    node_id: 'node-m2',
    name: 'M2 test node',
    location: 'local',
    total_ram_mb: 65536,
    available_ram_mb: 49152,
    total_vram_mb: 24576,
    available_vram_mb: 24576,
    total_storage_mb: 512000,
    available_storage_mb: 256000,
    has_gpu: true,
    supported_runtimes: ['ollama'],
    installed_model_ids: [],
    online: true,
    last_seen_at: '2026-11-22T08:00:00Z',
  };
}

function makeModel(
  id: string,
  endpoint: string,
  overrides: Partial<LocalModelEntry> = {},
): LocalModelEntry {
  return {
    model_id: id,
    model_name: id,
    model_family: 'qwen2.5',
    model_version: '1.0.0',
    model_repository: {
      repo_id: `Qwen/${id}`,
      revision: 'main',
      source: 'huggingface',
    },
    local_model_path: `models/${id}.gguf`,
    controlled_runtime_endpoint: endpoint,
    runtime_type: 'ollama',
    compatibility_status: 'verified',
    modality: 'text',
    capabilities: ['chat', 'text_generation'],
    hardware_requirements: {
      min_ram_mb: 4096,
      min_vram_mb: 2048,
      min_storage_mb: 1024,
      requires_gpu: false,
    },
    quantization: 'Q4_K_M',
    context_length: 8192,
    enabled: true,
    availability: 'available',
    license: {
      name: 'Apache-2.0',
      spdx_id: 'Apache-2.0',
      open_weight: true,
    },
    ...overrides,
  };
}

describe('M2 — provider-independent model intelligence', () => {
  let server: http.Server;
  let serverUrl = '';
  let remoteHealthy = true;
  let remoteMode: 'ok' | 'budget' | 'auth' | 'rate' | 'down' = 'ok';
  let remoteRequests = 0;
  const cleanups: Array<() => void> = [];

  before(async () => {
    server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/api/tags') {
        res.end(JSON.stringify({ models: [{ name: 'local-good' }, { name: 'local-fail' }] }));
        return;
      }
      if (req.method === 'POST' && req.url === '/api/chat') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}') as { model?: string };
          if (parsed.model === 'local-fail') {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: 'simulated model crash' }));
            return;
          }
          res.end(
            JSON.stringify({
              message: { content: 'OK from local fallback' },
              done_reason: 'stop',
            }),
          );
        });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        remoteRequests += 1;
        if (remoteMode === 'budget') {
          res.statusCode = 403;
          res.end(
            JSON.stringify({
              error: { message: 'Workspace budget exceeded for this API key.' },
            }),
          );
          return;
        }
        if (remoteMode === 'auth') {
          res.statusCode = 401;
          res.end(JSON.stringify({ error: { message: 'Invalid API key.' } }));
          return;
        }
        if (remoteMode === 'rate') {
          res.statusCode = 429;
          res.end(JSON.stringify({ error: { message: 'Rate limit exceeded.' } }));
          return;
        }
        if (!remoteHealthy || remoteMode === 'down') {
          res.statusCode = 503;
          res.end(JSON.stringify({ error: 'remote down' }));
          return;
        }
        res.end(JSON.stringify({ data: [{ id: 'remote-a' }] }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        remoteRequests += 1;
        if (remoteMode === 'budget') {
          res.statusCode = 403;
          res.end(
            JSON.stringify({
              error: { message: 'This request requires more credits; workspace budget exceeded.' },
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            choices: [{ message: { content: 'OK from remote provider' } }],
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Failed to bind mock server');
    serverUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    while (cleanups.length > 0) cleanups.pop()!();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  function makeProviderHarness(budget?: Record<string, number>) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-m2-provider-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    let now = new Date('2026-11-22T08:00:00Z');
    const clock = () => now;
    const advance = (ms: number) => {
      now = new Date(now.getTime() + ms);
    };
    let seq = 0;
    const auditLogger = new AuditLogger({
      storage: new InMemoryAuditStorage(),
      clock,
      idGenerator: () => `evt_provider_${++seq}`,
    });
    const registry = new LocalModelRegistry({
      ...(localModelsBaseline as Record<string, unknown>),
      models: [],
    } as never);
    const ownerCtx = {
      actor: {
        id: 'owner_m2',
        type: 'owner' as const,
        trusted_autonomy_level: 'L4' as const,
        trusted_authenticated: true,
      },
      declared_scopes: ['model:registry:write'],
      system_config: systemConfig,
      audit_logger: auditLogger,
      correlation_id: 'corr_provider_registry',
    };
    registry.registerModel(makeModel('local-good', serverUrl), ownerCtx);
    registry.registerModel(makeModel('local-fail', serverUrl), ownerCtx);
    const hardware = new HardwareManager([makeNode()]);
    const runtime = new RuntimeManager({
      trustedEndpoints: [
        {
          endpoint_id: 'ep-m2',
          runtime_type: 'ollama',
          base_url: serverUrl,
          node_id: 'node-m2',
          enabled: true,
        },
      ],
    });
    const lifecycle = new ModelLifecycleManager({ registry, hardware, runtime });
    const router = new ModelRouter({ registry, hardware, lifecycle, runtime });
    const missionStore = new SqliteMissionStore({
      dbPath: path.join(dir, 'providers.db'),
    });
    const provider = new ProviderIntelligence({
      store: missionStore,
      registry,
      hardware,
      lifecycle,
      runtime,
      router,
      clock,
      maxFallbacks: 3,
      budget,
    });
    cleanups.push(() => missionStore.close());
    return { provider, missionStore, registry, auditLogger, clock, advance };
  }

  function governance(clock: () => Date, auditLogger: AuditLogger) {
    return {
      actor: {
        id: 'owner_m2',
        type: 'owner' as const,
        trusted_autonomy_level: 'L4' as const,
        trusted_authenticated: true,
      },
      declared_scopes: ['model:invoke:local', 'model:invoke:remote', 'net:egress:approved'],
      environment: 'local' as const,
      approval: null,
      system_config: systemConfig,
      audit_logger: auditLogger,
      correlation_id: 'corr_provider_invoke',
      now: clock(),
    };
  }

  it('falls back to an authorized local model when the preferred model becomes unavailable', async () => {
    const h = makeProviderHarness();
    const outcome = await h.provider.invoke(
      {
        task_id: 'task_fallback',
        required_capabilities: ['chat'],
        min_context_length: 4096,
        preferred_model_id: 'local-fail',
      },
      {
        messages: [{ role: 'user', content: 'Say OK.' }],
        max_tokens: 16,
      },
      governance(h.clock, h.auditLogger),
    );
    assert.equal(outcome.ok, true);
    assert.equal(outcome.response?.model_id, 'local-good');
    assert.deepEqual(outcome.fallback_attempts, ['local-fail']);
    const usage = h.provider.getUsage('local_registry');
    assert.equal(usage.find((item) => item.model_id === 'local-fail')?.failure_count, 1);
    assert.equal(usage.find((item) => item.model_id === 'local-good')?.success_count, 1);
  });

  it('registers owner-controlled providers, verifies them, and requires approval before remote invocation', async () => {
    const h = makeProviderHarness();
    const ctx = {
      actor: {
        id: 'owner_m2',
        type: 'owner' as const,
        trusted_autonomy_level: 'L4' as const,
        trusted_authenticated: true,
      },
      correlation_id: 'corr_register',
    };
    const forbidden = h.provider.registerProvider(
      {
        provider_type: 'openai_compatible',
        name: 'Paid API',
        base_url: 'https://api.openai.com/v1',
        model_ids: ['gpt'],
      },
      ctx,
    );
    assert.equal(forbidden.ok, false);
    if (!forbidden.ok) assert.equal(forbidden.code, 'PAID_THIRD_PARTY_API_FORBIDDEN');

    const invalidSecret = h.provider.registerProvider(
      {
        provider_type: 'openai_compatible',
        name: 'Raw key provider',
        base_url: `${serverUrl}/v1`,
        auth_secret_name: 'sk-raw-secret-value',
        model_ids: ['remote-a'],
      },
      ctx,
    );
    assert.equal(invalidSecret.ok, false);
    if (!invalidSecret.ok) assert.equal(invalidSecret.code, 'INVALID_PROVIDER_SECRET_NAME');

    const registered = h.provider.registerProvider(
      {
        provider_type: 'openai_compatible',
        name: 'Owner-controlled gateway',
        base_url: `${serverUrl}/v1`,
        model_ids: ['remote-a'],
        declared_capabilities: ['chat', 'text_generation'],
        model_metadata: {
          'remote-a': {
            declared_capabilities: ['chat', 'text_generation'],
            context_length: 8192,
          },
        },
        enabled: true,
      },
      ctx,
    );
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    assert.equal(registered.provider.auth_secret_name, null);
    assert.equal(registered.provider.enabled, true);

    const health = await h.provider.healthCheck(registered.provider.provider_id);
    assert.equal(health.healthy, true);
    assert.equal(health.model_count, 1);

    const verification = await h.provider.verifyModel(
      registered.provider.provider_id,
      'remote-a',
    );
    assert.equal(verification.verified, true);
    assert.ok(verification.verified_capabilities.includes('chat'));

    const decision = h.provider.route({
      task_id: 'task_remote',
      required_capabilities: ['chat'],
      min_context_length: 4096,
      preferred_provider_id: registered.provider.provider_id,
      preferred_model_id: 'remote-a',
      data_class: 'B',
    });
    assert.equal(decision.decision, 'approval_required');
    assert.equal(decision.provider?.provider_id, registered.provider.provider_id);
    assert.equal(decision.paid_api_fallback_used, false);

    const denied = await h.provider.invoke(
      {
        task_id: 'task_remote',
        required_capabilities: ['chat'],
        min_context_length: 4096,
        preferred_provider_id: registered.provider.provider_id,
        preferred_model_id: 'remote-a',
        data_class: 'B',
      },
      { messages: [{ role: 'user', content: 'Say OK.' }] },
      governance(h.clock, h.auditLogger),
    );
    assert.equal(denied.ok, false);
    assert.equal(denied.decision.decision, 'approval_required');
    assert.equal(denied.error_code, 'APPROVAL_REQUIRED');
  });

  it('enforces daily and per-mission provider budgets before dispatch', async () => {
    const h = makeProviderHarness({
      daily_requests: 100,
      daily_tokens: 100_000,
      mission_requests: 1,
      mission_tokens: 100_000,
    });
    const request = {
      task_id: 'task_budget',
      mission_id: 'mission_budget',
      required_capabilities: ['chat'] as Array<'chat'>,
      min_context_length: 1024,
      preferred_model_id: 'local-good',
    };
    const inference = {
      messages: [{ role: 'user' as const, content: 'Say OK.' }],
      max_tokens: 16,
    };
    const first = await h.provider.invoke(
      request,
      inference,
      governance(h.clock, h.auditLogger),
    );
    assert.equal(first.ok, true);
    const status = h.provider.getBudgetStatus('mission_budget');
    assert.equal(status.allowed, false);
    assert.equal(status.code, 'MISSION_REQUEST_BUDGET_EXCEEDED');
    assert.equal(status.usage.mission_requests, 1);

    const second = await h.provider.invoke(
      { ...request, task_id: 'task_budget_2' },
      inference,
      governance(h.clock, h.auditLogger),
    );
    assert.equal(second.ok, false);
    assert.equal(second.error_code, 'MISSION_REQUEST_BUDGET_EXCEEDED');
  });

  it('keeps class C and D data on local providers even when an external provider is preferred', async () => {
    const h = makeProviderHarness();
    const ctx = {
      actor: {
        id: 'owner_m2',
        type: 'owner' as const,
        trusted_autonomy_level: 'L4' as const,
        trusted_authenticated: true,
      },
      correlation_id: 'corr_data_class',
    };
    const registered = h.provider.registerProvider(
      {
        provider_type: 'openai_compatible',
        name: 'External model',
        base_url: `${serverUrl}/v1`,
        model_ids: ['remote-a'],
        declared_capabilities: ['chat'],
        model_metadata: { 'remote-a': { context_length: 8192 } },
        enabled: true,
      },
      ctx,
    );
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    await h.provider.healthCheck(registered.provider.provider_id);
    await h.provider.verifyModel(registered.provider.provider_id, 'remote-a');

    const routed = h.provider.route({
      task_id: 'task_class_c',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      preferred_provider_id: registered.provider.provider_id,
      preferred_model_id: 'remote-a',
      data_class: 'C',
    });
    assert.notEqual(routed.provider?.provider_id, registered.provider.provider_id);

    const result = await h.provider.invoke(
      {
        task_id: 'task_class_c_invoke',
        required_capabilities: ['chat'],
        min_context_length: 1024,
        preferred_provider_id: registered.provider.provider_id,
        preferred_model_id: 'remote-a',
        data_class: 'D',
      },
      { messages: [{ role: 'user', content: 'Say OK.' }] },
      governance(h.clock, h.auditLogger),
    );
    assert.equal(result.response?.provider_id, 'local_registry', JSON.stringify(result));
  });

  it('auto-classifies private content before choosing an external provider', async () => {
    const h = makeProviderHarness();
    const ctx = {
      actor: {
        id: 'owner_m2',
        type: 'owner' as const,
        trusted_autonomy_level: 'L4' as const,
        trusted_authenticated: true,
      },
      correlation_id: 'corr_data_class_auto',
    };
    const registered = h.provider.registerProvider(
      {
        provider_type: 'openai_compatible',
        name: 'External model',
        base_url: `${serverUrl}/v1`,
        model_ids: ['remote-a'],
        declared_capabilities: ['chat'],
        model_metadata: { 'remote-a': { context_length: 8192 } },
        enabled: true,
      },
      ctx,
    );
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    await h.provider.healthCheck(registered.provider.provider_id);
    await h.provider.verifyModel(registered.provider.provider_id, 'remote-a');

    const result = await h.provider.invoke(
      {
        task_id: 'task_class_auto',
        required_capabilities: ['chat'],
        min_context_length: 1024,
        preferred_provider_id: registered.provider.provider_id,
        preferred_model_id: 'remote-a',
      },
      { messages: [{ role: 'user', content: 'Customer refund request' }] },
      governance(h.clock, h.auditLogger),
    );
    assert.equal(result.response?.provider_id, 'local_registry', JSON.stringify(result));
  });

  it('does not route to an unhealthy external provider or one without verified capabilities', async () => {
    const h = makeProviderHarness();
    const ctx = {
      actor: {
        id: 'owner_m2',
        type: 'owner' as const,
        trusted_autonomy_level: 'L4' as const,
        trusted_authenticated: true,
      },
      correlation_id: 'corr_register_unhealthy',
    };
    const registered = h.provider.registerProvider(
      {
        provider_type: 'openai_compatible',
        name: 'Unverified gateway',
        base_url: `${serverUrl}/v1`,
        model_ids: ['remote-a'],
        declared_capabilities: ['chat'],
        model_metadata: {
          'remote-a': { context_length: 8192 },
        },
        enabled: true,
      },
      ctx,
    );
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    const decision = h.provider.route({
      task_id: 'task_unverified',
      required_capabilities: ['chat'],
      min_context_length: 4096,
      preferred_provider_id: registered.provider.provider_id,
      data_class: 'B',
    });
    assert.equal(decision.decision, 'unavailable');
    assert.ok(
      decision.rejected_candidates.some(
        (item) => item.code === 'PROVIDER_NOT_HEALTHY' || item.code === 'CAPABILITY_NOT_VERIFIED',
      ),
    );
  });

  it('keeps local routing when the local model is healthy and reports no external fallback', async () => {
    const h = makeProviderHarness();
    const status = h.provider.providerStatusSummary();
    assert.equal(status.local_model_available, true);
    assert.equal(status.active_provider?.local, true);
    assert.equal(status.fallback_state, 'local_primary');
    assert.equal(status.external_transmission_enabled, false);
    assert.equal(status.budget_exhaustion.providers_exhausted.length, 0);
  });

  it('fails closed with an owner intervention when no local or external model can satisfy the task', async () => {
    const h = makeProviderHarness();
    for (const model of h.registry.listModels()) {
      h.registry.updateAvailability(model.model_id, 'unavailable');
    }
    const result = await h.provider.invoke(
      {
        task_id: 'task_no_fallback',
        required_capabilities: ['chat'],
        min_context_length: 1024,
        data_class: 'B',
      },
      { messages: [{ role: 'user', content: 'Say OK.' }], max_tokens: 16 },
      governance(h.clock, h.auditLogger),
    );
    assert.equal(result.ok, false);
    assert.equal(result.decision.paid_api_fallback_used, false);
    assert.ok(
      result.error_code === 'PROVIDER_FALLBACK_EXHAUSTED' ||
        result.error_code === 'NO_ELIGIBLE_LOCAL_MODEL' ||
        result.error_code === 'NO_ELIGIBLE_PROVIDER',
      JSON.stringify(result),
    );
    assert.equal(result.owner_intervention_required, true);
  });

  it('classifies OpenRouter-style workspace budget 403, opens a cooldown, and does not retry it', async () => {
    remoteMode = 'budget';
    remoteRequests = 0;
    try {
      const h = makeProviderHarness();
      const registered = h.provider.registerProvider(
        {
          provider_type: 'openai_compatible',
          name: 'Owner OpenRouter gateway',
          base_url: `${serverUrl}/v1`,
          model_ids: ['remote-a'],
          declared_capabilities: ['chat', 'text_generation'],
          model_metadata: {
            'remote-a': {
              declared_capabilities: ['chat', 'text_generation'],
              context_length: 8192,
            },
          },
          enabled: true,
        },
        {
          actor: {
            id: 'owner_m2',
            type: 'owner' as const,
            trusted_autonomy_level: 'L4' as const,
            trusted_authenticated: true,
          },
          correlation_id: 'corr_budget',
        },
      );
      assert.equal(registered.ok, true);
      if (!registered.ok) return;

      const report = await h.provider.healthCheck(registered.provider.provider_id);
      assert.equal(report.healthy, false);
      assert.equal(report.failure_category, 'budget_exhausted');
      assert.ok(report.cooldown_until);
      const firstRequests = remoteRequests;
      assert.ok(firstRequests > 0);

      const second = await h.provider.healthCheck(registered.provider.provider_id);
      assert.equal(second.healthy, false);
      assert.equal(second.failure_category, 'budget_exhausted');
      assert.equal(remoteRequests, firstRequests, 'cooling provider must not be called again');

      const status = h.provider.providerStatusSummary();
      assert.equal(status.budget_exhaustion.providers_exhausted.length, 1);
      assert.equal(
        status.budget_exhaustion.providers_exhausted[0]?.failure_category,
        'budget_exhausted',
      );

      const routed = h.provider.route({
        task_id: 'task_budget_cooldown',
        required_capabilities: ['chat'],
        min_context_length: 1024,
        preferred_provider_id: registered.provider.provider_id,
        preferred_model_id: 'remote-a',
        data_class: 'B',
      });
      assert.equal(routed.decision, 'unavailable');
      assert.ok(
        routed.rejected_candidates.some(
          (candidate) => candidate.code === 'PROVIDER_COOLDOWN_ACTIVE',
        ),
      );
    } finally {
      remoteMode = 'ok';
    }
  });

  it('distinguishes authentication and rate-limit failures from budget exhaustion', async () => {
    for (const [mode, expected] of [
      ['auth', 'authentication'],
      ['rate', 'rate_limited'],
    ] as const) {
      remoteMode = mode;
      try {
        const h = makeProviderHarness();
        const registered = h.provider.registerProvider(
          {
            provider_type: 'openai_compatible',
            name: `Owner gateway ${mode}`,
            base_url: `${serverUrl}/v1`,
            model_ids: ['remote-a'],
            enabled: true,
          },
          {
            actor: {
              id: 'owner_m2',
              type: 'owner' as const,
              trusted_autonomy_level: 'L4' as const,
              trusted_authenticated: true,
            },
            correlation_id: `corr_${mode}`,
          },
        );
        assert.equal(registered.ok, true);
        if (!registered.ok) return;
        const report = await h.provider.healthCheck(registered.provider.provider_id);
        assert.equal(report.failure_category, expected);
      } finally {
        remoteMode = 'ok';
      }
    }
  });

  it('recovers after the provider cooldown expires', async () => {
    remoteMode = 'down';
    try {
      const h = makeProviderHarness();
      const registered = h.provider.registerProvider(
        {
          provider_type: 'openai_compatible',
          name: 'Owner recovery gateway',
          base_url: `${serverUrl}/v1`,
          model_ids: ['remote-a'],
          enabled: true,
        },
        {
          actor: {
            id: 'owner_m2',
            type: 'owner' as const,
            trusted_autonomy_level: 'L4' as const,
            trusted_authenticated: true,
          },
          correlation_id: 'corr_recovery',
        },
      );
      assert.equal(registered.ok, true);
      if (!registered.ok) return;
      const failed = await h.provider.healthCheck(registered.provider.provider_id);
      assert.equal(failed.failure_category, 'unavailable');
      remoteMode = 'ok';
      h.advance(31_000);
      const recovered = await h.provider.healthCheck(registered.provider.provider_id);
      assert.equal(recovered.healthy, true);
      assert.equal(recovered.failure_category, 'none');
      assert.equal(recovered.cooldown_until, null);
    } finally {
      remoteMode = 'ok';
    }
  });

  it('returns an owner-facing budget error instead of a paid fallback on external 403', async () => {
    remoteMode = 'ok';
    const h = makeProviderHarness();
    const registered = h.provider.registerProvider(
      {
        provider_type: 'openai_compatible',
        name: 'Owner OpenRouter gateway',
        base_url: `${serverUrl}/v1`,
        model_ids: ['remote-a'],
        declared_capabilities: ['chat', 'text_generation'],
        model_metadata: {
          'remote-a': {
            declared_capabilities: ['chat', 'text_generation'],
            context_length: 8192,
          },
        },
        enabled: true,
      },
      {
        actor: {
          id: 'owner_m2',
          type: 'owner' as const,
          trusted_autonomy_level: 'L4' as const,
          trusted_authenticated: true,
        },
        correlation_id: 'corr_external_budget',
      },
    );
    assert.equal(registered.ok, true);
    if (!registered.ok) return;
    await h.provider.healthCheck(registered.provider.provider_id);
    await h.provider.verifyModel(registered.provider.provider_id, 'remote-a');
    remoteMode = 'budget';
    try {
      const approval = {
        id: 'apr_remote_budget',
        task_id: 'task_external_budget',
        action: 'model:invoke_remote' as const,
        requested_by: 'agent_planner',
        requested_at: '2026-11-22T08:00:00Z',
        status: 'approved' as const,
        reviewed_by: 'owner:primary',
        reviewed_at: '2026-11-22T08:01:00Z',
        reason: 'Owner approved one external call for provider failure acceptance.',
        environment: 'local' as const,
        scope: {
          resources: [`provider:${registered.provider.provider_id}:model:remote-a`],
          permissions: ['model:invoke:remote'],
          single_use: true,
          expires_at: '2026-11-22T09:00:00Z',
        },
      };
      const result = await h.provider.invoke(
        {
          task_id: 'task_external_budget',
          required_capabilities: ['chat'],
          min_context_length: 1024,
          preferred_provider_id: registered.provider.provider_id,
          preferred_model_id: 'remote-a',
          data_class: 'B',
        },
        { messages: [{ role: 'user', content: 'Say OK.' }], max_tokens: 16 },
        {
          ...governance(h.clock, h.auditLogger),
          approval,
        },
      );
      assert.equal(result.ok, false);
      assert.equal(result.error_code, 'PROVIDER_BUDGET_EXHAUSTED');
      assert.equal(result.response?.failure_category, 'budget_exhausted');
      assert.equal(result.decision.decision, 'unavailable');
      assert.equal(result.owner_intervention_required, true);
      assert.match(result.error ?? '', /budget exhaustion/i);
      assert.equal(result.decision.paid_api_fallback_used, false);
    } finally {
      remoteMode = 'ok';
    }
  });
});
