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
  validateLocalModelRegistry,
  type LocalModelEntry,
} from '../model-registry/local-model-registry.ts';
import type {
  CapabilityLevel,
  ModelCapabilityProfile,
  ModelTaskCategory,
} from '../model-registry/model-capability-types.ts';
import { ProviderIntelligence } from '../providers/index.ts';
import { ModelRouter } from '../router/index.ts';
import type { RoutingRequest } from '../router/router-types.ts';
import type { ModelCapability, ModelModality } from '../runtime/index.ts';
import { RuntimeManager } from '../runtime/index.ts';
import { SqliteMissionStore } from '../../control-plane/missions/index.ts';

const cleanups: Array<() => void> = [];

interface ModelOptions {
  capabilities?: ModelCapability[];
  task_categories?: ModelTaskCategory[];
  reasoning_level?: CapabilityLevel;
  coding_level?: CapabilityLevel;
  context_length?: number;
  max_output_tokens?: number;
  cost_per_1k_tokens_usd?: number;
  limitations?: string[];
  verified_capabilities?: ModelCapability[];
  verified_task_categories?: ModelTaskCategory[];
  verified_reasoning_level?: CapabilityLevel;
  verified_coding_level?: CapabilityLevel;
  profile?: 'verified' | 'declared_only' | 'legacy';
  latency_p50_ms?: number;
  reliability?: number;
  size_mb?: number;
  min_ram_mb?: number;
  min_vram_mb?: number;
  availability?: LocalModelEntry['availability'];
  compatibility_status?: LocalModelEntry['compatibility_status'];
  enabled?: boolean;
}

function makeNode(): ComputeNode {
  return {
    node_id: 'node-capability-test',
    name: 'Capability test node',
    location: 'local',
    total_ram_mb: 65536,
    available_ram_mb: 49152,
    total_vram_mb: 32768,
    available_vram_mb: 24576,
    total_storage_mb: 512000,
    available_storage_mb: 256000,
    has_gpu: true,
    supported_runtimes: ['ollama'],
    installed_model_ids: [],
    online: true,
    last_seen_at: '2026-12-22T00:00:00Z',
  };
}

function makeProfile(
  modelVersion: string,
  options: ModelOptions,
): ModelCapabilityProfile {
  const capabilities = options.capabilities ?? ['chat', 'text_generation'];
  const taskCategories = options.task_categories ?? ['chat'];
  const contextLength = options.context_length ?? 8192;
  const maxOutputTokens = options.max_output_tokens ?? 2048;
  const declared = {
    capabilities: [...capabilities],
    task_categories: [...taskCategories],
    reasoning_level: options.reasoning_level ?? 'basic',
    coding_level: options.coding_level ?? 'basic',
    input_modalities: ['text'] as ModelModality[],
    output_modalities: ['text'] as ModelModality[],
    context_length: contextLength,
    max_output_tokens: maxOutputTokens,
    cost_per_1k_tokens_usd: options.cost_per_1k_tokens_usd ?? 0,
    limitations: [...(options.limitations ?? [])],
    model_version: modelVersion,
  };
  if (options.profile === 'declared_only') {
    return { declared, verified: null };
  }
  return {
    declared,
    verified: {
      ...declared,
      capabilities: [...(options.verified_capabilities ?? capabilities)],
      task_categories: [...(options.verified_task_categories ?? taskCategories)],
      reasoning_level: options.verified_reasoning_level ?? declared.reasoning_level,
      coding_level: options.verified_coding_level ?? declared.coding_level,
      verified_at: '2026-12-22T00:00:00.000Z',
      verification_method: 'benchmark',
      verified_by: 'owner:primary',
      evidence: ['synthetic capability-routing test fixture'],
      latency: {
        p50_ms: options.latency_p50_ms ?? null,
        p95_ms: null,
        sample_size: options.latency_p50_ms === undefined ? 0 : 20,
      },
      reliability: {
        success_rate: options.reliability ?? null,
        timeout_rate: null,
        error_rate: null,
        sample_size: options.reliability === undefined ? 0 : 20,
      },
    },
  };
}

function makeModel(
  modelId: string,
  endpoint: string,
  options: ModelOptions = {},
): LocalModelEntry {
  const capabilities = options.capabilities ?? ['chat', 'text_generation'];
  const contextLength = options.context_length ?? 8192;
  return {
    model_id: modelId,
    model_name: modelId,
    model_family: 'qwen2.5',
    model_version: '1.0.0',
    model_repository: {
      repo_id: `Qwen/${modelId}`,
      revision: 'main',
      source: 'huggingface',
    },
    local_model_path: `models/${modelId}.gguf`,
    controlled_runtime_endpoint: endpoint,
    runtime_type: 'ollama',
    compatibility_status: options.compatibility_status ?? 'verified',
    modality: 'text',
    capabilities: [...capabilities],
    hardware_requirements: {
      min_ram_mb: options.min_ram_mb ?? 4096,
      min_vram_mb: options.min_vram_mb ?? 2048,
      min_storage_mb: 1024,
      requires_gpu: false,
    },
    quantization: 'Q4_K_M',
    context_length: contextLength,
    enabled: options.enabled ?? true,
    availability: options.availability ?? 'available',
    license: {
      name: 'Apache-2.0',
      spdx_id: 'Apache-2.0',
      open_weight: true,
    },
    size_mb: options.size_mb,
    ...(options.profile === 'legacy'
      ? {}
      : { capability_profile: makeProfile('1.0.0', options) }),
  };
}

function makeAuditLogger(): AuditLogger {
  return new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date('2026-12-22T00:00:00Z'),
  });
}

function registerModels(
  registry: LocalModelRegistry,
  models: LocalModelEntry[],
  auditLogger: AuditLogger,
): void {
  const ctx = {
    actor: {
      id: 'owner:primary',
      type: 'owner' as const,
      trusted_autonomy_level: 'L4' as const,
      trusted_authenticated: true,
    },
    declared_scopes: ['model:registry:write'],
    system_config: systemConfig,
    audit_logger: auditLogger,
    correlation_id: 'corr_capability_registry',
  };
  for (const model of models) {
    const outcome = registry.registerModel(model, ctx);
    assert.equal(outcome.ok, true, outcome.ok ? '' : outcome.error);
  }
}

function makeRouterHarness(
  models: LocalModelEntry[],
  endpoint: string,
  lifecycleOptions?: {
    failureThreshold?: number;
  },
): {
  router: ModelRouter;
  lifecycle: ModelLifecycleManager;
  auditLogger: AuditLogger;
} {
  const auditLogger = makeAuditLogger();
  const registry = new LocalModelRegistry({
    ...(localModelsBaseline as Record<string, unknown>),
    models: [],
  } as never);
  registerModels(registry, models, auditLogger);
  const hardware = new HardwareManager([makeNode()]);
  const runtime = new RuntimeManager({
    trustedEndpoints: [
      {
        endpoint_id: 'ep-capability-test',
        runtime_type: 'ollama',
        base_url: endpoint,
        node_id: 'node-capability-test',
        enabled: true,
      },
    ],
  });
  const lifecycle = new ModelLifecycleManager({
    registry,
    hardware,
    runtime,
    options: {
      failureThreshold: lifecycleOptions?.failureThreshold ?? 3,
    },
  });
  const router = new ModelRouter({ registry, hardware, lifecycle, runtime });
  return { router, lifecycle, auditLogger };
}

function makeProviderHarness(
  models: LocalModelEntry[],
  endpoint: string,
  options?: {
    maxFallbacks?: number;
    secretResolver?: (secretName: string) => string | undefined;
  },
): {
  provider: ProviderIntelligence;
  lifecycle: ModelLifecycleManager;
  store: SqliteMissionStore;
  auditLogger: AuditLogger;
  close: () => void;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-capability-provider-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const auditLogger = makeAuditLogger();
  const registry = new LocalModelRegistry({
    ...(localModelsBaseline as Record<string, unknown>),
    models: [],
  } as never);
  registerModels(registry, models, auditLogger);
  const hardware = new HardwareManager([makeNode()]);
  const runtime = new RuntimeManager({
    trustedEndpoints: [
      {
        endpoint_id: 'ep-capability-provider',
        runtime_type: 'ollama',
        base_url: endpoint,
        node_id: 'node-capability-test',
        enabled: true,
      },
    ],
  });
  const lifecycle = new ModelLifecycleManager({
    registry,
    hardware,
    runtime,
    options: { failureThreshold: 3 },
  });
  const router = new ModelRouter({ registry, hardware, lifecycle, runtime });
  const store = new SqliteMissionStore({ dbPath: path.join(dir, 'providers.db') });
  const provider = new ProviderIntelligence({
    store,
    registry,
    hardware,
    lifecycle,
    runtime,
    router,
    maxFallbacks: options?.maxFallbacks ?? 2,
    secretResolver: options?.secretResolver,
  });
  return {
    provider,
    lifecycle,
    store,
    auditLogger,
    close: () => {
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function governance(auditLogger: AuditLogger) {
  return {
    actor: {
      id: 'owner:primary',
      type: 'owner' as const,
      trusted_autonomy_level: 'L4' as const,
      trusted_authenticated: true,
    },
    declared_scopes: ['model:invoke:local', 'model:invoke:remote', 'net:egress:approved'],
    environment: 'local' as const,
    approval: null,
    system_config: systemConfig,
    audit_logger: auditLogger,
    correlation_id: 'corr_capability_invoke',
    now: new Date('2026-12-22T00:00:00Z'),
  };
}

describe('Phase 23.2 — verified capability routing and fallback', () => {
  let server: http.Server;
  let serverUrl = '';

  before(async () => {
    server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/api/tags') {
        res.end(
          JSON.stringify({
            models: [
              { name: 'fail-coder' },
              { name: 'fail-coder-2' },
              { name: 'strong-coder' },
              { name: 'weak-coder' },
              { name: 'slow-model' },
              { name: 'remote-a' },
            ],
          }),
        );
        return;
      }
      if (req.method === 'POST' && req.url === '/api/chat') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          const parsed = JSON.parse(body || '{}') as { model?: string };
          const model = parsed.model ?? '';
          if (model === 'slow-model') {
            setTimeout(() => {
              res.end(JSON.stringify({ message: { content: 'slow response' }, done_reason: 'stop' }));
            }, 100);
            return;
          }
          if (model === 'fail-coder' || model === 'fail-coder-2') {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: `simulated failure for ${model}` }));
            return;
          }
          res.end(
            JSON.stringify({
              message: { content: `OK from ${model}` },
              done_reason: 'stop',
            }),
          );
        });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.end(JSON.stringify({ data: [{ id: 'remote-a' }] }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        res.end(JSON.stringify({ choices: [{ message: { content: 'OK from remote' } }] }));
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

  it('routes coding, reasoning, classification and long-context tasks to verified profiles', () => {
    const models = [
      makeModel('small-classifier', serverUrl, {
        capabilities: ['chat', 'text_generation', 'structured_output'],
        task_categories: ['classification', 'extraction'],
        context_length: 4096,
        max_output_tokens: 1024,
        size_mb: 500,
        latency_p50_ms: 40,
        reliability: 0.99,
      }),
      makeModel('coder-7b', serverUrl, {
        capabilities: ['chat', 'code', 'text_generation'],
        task_categories: ['coding'],
        reasoning_level: 'standard',
        coding_level: 'advanced',
        context_length: 32768,
        max_output_tokens: 8192,
        size_mb: 7000,
        latency_p50_ms: 250,
        reliability: 0.98,
      }),
      makeModel('tiny-coder', serverUrl, {
        capabilities: ['chat', 'code', 'text_generation'],
        task_categories: ['coding'],
        reasoning_level: 'standard',
        coding_level: 'advanced',
        context_length: 2048,
        max_output_tokens: 1024,
        size_mb: 1000,
        latency_p50_ms: 50,
        reliability: 0.9,
      }),
      makeModel('reasoner-14b', serverUrl, {
        capabilities: ['chat', 'reasoning', 'text_generation'],
        task_categories: ['reasoning', 'planning'],
        reasoning_level: 'expert',
        coding_level: 'basic',
        context_length: 32768,
        max_output_tokens: 4096,
        size_mb: 14000,
        min_vram_mb: 12288,
        latency_p50_ms: 700,
        reliability: 0.97,
      }),
      makeModel('longctx-32k', serverUrl, {
        capabilities: ['chat', 'text_generation', 'reasoning'],
        task_categories: ['summarization', 'research'],
        reasoning_level: 'advanced',
        coding_level: 'basic',
        context_length: 131072,
        max_output_tokens: 8192,
        size_mb: 20000,
        min_vram_mb: 16384,
        latency_p50_ms: 1100,
        reliability: 0.95,
      }),
    ];
    const { router } = makeRouterHarness(models, serverUrl);

    const coding = router.route({
      task_id: 'task-coding',
      required_capabilities: ['code'],
      min_context_length: 4096,
      priority: 'normal',
      task_category: 'coding',
      min_coding_level: 'advanced',
      require_verified_profile: true,
    });
    assert.equal(coding.decision, 'routed');
    assert.equal(coding.selected_model?.model_id, 'coder-7b');
    assert.ok(coding.decision_trace.considered.length >= 4);
    assert.ok(
      coding.decision_trace.selected_factors.some(
        (factor) => factor.name === 'task_category_fit',
      ),
    );

    const reasoning = router.route({
      task_id: 'task-reasoning',
      required_capabilities: ['reasoning'],
      min_context_length: 8192,
      priority: 'normal',
      task_category: 'reasoning',
      min_reasoning_level: 'advanced',
      max_vram_mb: 13000,
      require_verified_profile: true,
    });
    assert.equal(reasoning.decision, 'routed');
    assert.equal(reasoning.selected_model?.model_id, 'reasoner-14b');

    const classification = router.route({
      task_id: 'task-classification',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'low',
      task_category: 'classification',
      require_verified_profile: true,
    });
    assert.equal(classification.decision, 'routed');
    assert.equal(classification.selected_model?.model_id, 'small-classifier');

    const longContext = router.route({
      task_id: 'task-long-context',
      required_capabilities: ['chat'],
      min_context_length: 100000,
      priority: 'normal',
      task_category: 'summarization',
      require_verified_profile: true,
    });
    assert.equal(longContext.decision, 'routed');
    assert.equal(longContext.selected_model?.model_id, 'longctx-32k');

    const latencyBound = router.route({
      task_id: 'task-latency-bound',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
      max_latency_ms: 100,
      require_verified_profile: true,
    });
    assert.equal(latencyBound.decision, 'routed');
    assert.equal(latencyBound.selected_model?.model_id, 'small-classifier');
    assert.ok(
      latencyBound.rejected_candidates.some(
        (candidate) => candidate.code === 'LATENCY_BUDGET_EXCEEDED',
      ),
    );

    const outputBound = router.route({
      task_id: 'task-output-bound',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
      min_output_tokens: 4096,
      task_category: 'coding',
      require_verified_profile: true,
    });
    assert.equal(outputBound.decision, 'routed');
    assert.equal(outputBound.selected_model?.model_id, 'coder-7b');
    assert.ok(
      outputBound.rejected_candidates.some(
        (candidate) => candidate.code === 'OUTPUT_LIMIT_INSUFFICIENT',
      ),
    );
  });

  it('separates declared capabilities from verified capabilities', () => {
    const model = makeModel('declared-reasoner', serverUrl, {
      capabilities: ['chat', 'reasoning', 'text_generation'],
      task_categories: ['chat', 'reasoning'],
      reasoning_level: 'advanced',
      verified_capabilities: ['chat', 'text_generation'],
      verified_task_categories: ['chat'],
      verified_reasoning_level: 'basic',
    });
    const { router } = makeRouterHarness([model], serverUrl);
    const decision = router.route({
      task_id: 'task-declared-only',
      required_capabilities: ['reasoning'],
      min_context_length: 1024,
      priority: 'normal',
      task_category: 'reasoning',
      require_verified_profile: true,
    });
    assert.equal(decision.decision, 'unavailable');
    assert.ok(
      decision.rejected_candidates.some(
        (candidate) => candidate.code === 'CAPABILITY_MISMATCH',
      ),
    );
    assert.equal(decision.decision_trace.considered[0]?.profile_source, 'verified_profile');

    const invalid = makeModel('invalid-profile', serverUrl, {
      capabilities: ['chat', 'reasoning'],
      task_categories: ['reasoning'],
    });
    invalid.capability_profile!.verified!.capabilities = ['vision'];
    const validation = validateLocalModelRegistry({
      ...(localModelsBaseline as Record<string, unknown>),
      models: [invalid],
    } as never);
    assert.equal(validation.valid, false);
    assert.ok(
      validation.errors.some(
        (error) => error.keyword === 'verified_capability_not_declared',
      ),
    );

    const unsampled = makeModel('unsampled-profile', serverUrl);
    unsampled.capability_profile!.verified!.reliability = {
      success_rate: 0.9,
      timeout_rate: null,
      error_rate: null,
      sample_size: 0,
    };
    const unsampledValidation = validateLocalModelRegistry({
      ...(localModelsBaseline as Record<string, unknown>),
      models: [unsampled],
    } as never);
    assert.equal(unsampledValidation.valid, false);
    assert.ok(
      unsampledValidation.errors.some(
        (error) => error.keyword === 'verified_reliability_without_sample',
      ),
    );
  });

  it('rejects unsupported tasks, context mismatches, resource constraints, unavailable models and unverified profiles', () => {
    const model = makeModel('small-only', serverUrl, {
      capabilities: ['chat', 'text_generation'],
      task_categories: ['classification'],
      context_length: 4096,
      max_output_tokens: 1024,
      min_ram_mb: 8192,
      min_vram_mb: 4096,
    });
    const { router } = makeRouterHarness([model], serverUrl);

    const unsupported = router.route({
      task_id: 'task-unsupported',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
      task_category: 'coding',
      require_verified_profile: true,
    });
    assert.equal(unsupported.decision, 'unavailable');
    assert.ok(
      unsupported.rejected_candidates.some(
        (candidate) => candidate.code === 'TASK_CATEGORY_MISMATCH',
      ),
    );

    const contextMismatch = router.route({
      task_id: 'task-context',
      required_capabilities: ['chat'],
      min_context_length: 8192,
      priority: 'normal',
    });
    assert.equal(contextMismatch.decision, 'unavailable');
    assert.ok(
      contextMismatch.rejected_candidates.some(
        (candidate) => candidate.code === 'CONTEXT_LENGTH_INSUFFICIENT',
      ),
    );

    const resourceConstraint = router.route({
      task_id: 'task-resource',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
      max_ram_mb: 2048,
    });
    assert.equal(resourceConstraint.decision, 'unavailable');
    assert.ok(
      resourceConstraint.rejected_candidates.some(
        (candidate) => candidate.code === 'MEMORY_BUDGET_EXCEEDED',
      ),
    );

    const unavailable = makeRouterHarness(
      [
        makeModel('unavailable-model', serverUrl, {
          availability: 'unavailable',
        }),
      ],
      serverUrl,
    );
    const unavailableDecision = unavailable.router.route({
      task_id: 'task-unavailable',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
    });
    assert.equal(unavailableDecision.decision, 'unavailable');
    assert.ok(
      unavailableDecision.rejected_candidates.some(
        (candidate) => candidate.code === 'MODEL_UNAVAILABLE',
      ),
    );

    const legacy = makeRouterHarness(
      [makeModel('legacy-model', serverUrl, { profile: 'legacy' })],
      serverUrl,
    );
    const legacyCritical = legacy.router.route({
      task_id: 'task-legacy-critical',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
      require_verified_profile: true,
    });
    assert.equal(legacyCritical.decision, 'unavailable');
    assert.ok(
      legacyCritical.rejected_candidates.some(
        (candidate) => candidate.code === 'VERIFIED_PROFILE_REQUIRED',
      ),
    );

    const declaredOnly = makeRouterHarness(
      [makeModel('declared-only', serverUrl, { profile: 'declared_only' })],
      serverUrl,
    );
    const declaredOnlyDecision = declaredOnly.router.route({
      task_id: 'task-declared-only-profile',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
      task_category: 'chat',
    });
    assert.equal(declaredOnlyDecision.decision, 'unavailable');
    assert.ok(
      declaredOnlyDecision.rejected_candidates.some(
        (candidate) => candidate.code === 'TASK_CATEGORY_UNVERIFIED',
      ),
    );
  });

  it('uses observed health for reliability routing and supports controlled recovery', async () => {
    const reliable = makeModel('reliable-model', serverUrl, {
      capabilities: ['chat', 'code', 'text_generation'],
      task_categories: ['coding'],
      coding_level: 'advanced',
      context_length: 16384,
      reliability: 0.99,
    });
    const flaky = makeModel('flaky-model', serverUrl, {
      capabilities: ['chat', 'code', 'text_generation'],
      task_categories: ['coding'],
      coding_level: 'advanced',
      context_length: 16384,
      reliability: 0.2,
    });
    const { router, lifecycle } = makeRouterHarness([reliable, flaky], serverUrl);
    lifecycle.recordFailure('flaky-model', 'observed failure', {
      kind: 'error',
      latencyMs: 50,
    });
    lifecycle.recordFailure('flaky-model', 'observed failure', {
      kind: 'error',
      latencyMs: 50,
    });

    const healthDecision = router.route({
      task_id: 'task-reliability',
      required_capabilities: ['code'],
      min_context_length: 4096,
      priority: 'normal',
      task_category: 'coding',
      min_coding_level: 'advanced',
      min_reliability: 0.8,
      require_verified_profile: true,
    });
    assert.equal(healthDecision.decision, 'routed');
    assert.equal(healthDecision.selected_model?.model_id, 'reliable-model');
    assert.ok(
      healthDecision.rejected_candidates.some(
        (candidate) =>
          candidate.model_id === 'flaky-model' &&
          candidate.code === 'RELIABILITY_BELOW_MINIMUM',
      ),
    );

    lifecycle.recordFailure('reliable-model', 'failure one', { kind: 'error' });
    lifecycle.recordFailure('reliable-model', 'failure two', { kind: 'error' });
    lifecycle.recordFailure('reliable-model', 'failure three', { kind: 'error' });
    const open = router.route({
      task_id: 'task-circuit-open',
      required_capabilities: ['code'],
      min_context_length: 4096,
      priority: 'normal',
      excluded_model_ids: ['flaky-model'],
    });
    assert.equal(open.decision, 'unavailable');
    assert.ok(
      open.rejected_candidates.some(
        (candidate) => candidate.model_id === 'reliable-model' && candidate.code === 'CIRCUIT_OPEN',
      ),
    );

    const recovery = await lifecycle.recoverModel('reliable-model');
    assert.equal(recovery.available, true);
    const recovered = router.route({
      task_id: 'task-recovered',
      required_capabilities: ['code'],
      min_context_length: 4096,
      priority: 'normal',
      excluded_model_ids: ['flaky-model'],
    });
    assert.equal(recovered.decision, 'routed');
    assert.equal(recovered.selected_model?.model_id, 'reliable-model');
  });

  it('records real timeout observations and rejects models above a timeout-rate bound', async () => {
    const slow = makeModel('slow-model', serverUrl, {
      capabilities: ['chat', 'text_generation'],
      task_categories: ['chat'],
      context_length: 8192,
      latency_p50_ms: 10,
    });
    const { router, lifecycle, auditLogger } = makeRouterHarness([slow], serverUrl);
    const result = await router.routeAndInfer(
      {
        task_id: 'task-timeout',
        required_capabilities: ['chat'],
        min_context_length: 1024,
        priority: 'normal',
      },
      {
        messages: [{ role: 'user', content: 'timeout probe' }],
        timeout_ms: 10,
      },
      governance(auditLogger),
    );
    assert.equal(result.ok, false);
    assert.equal(result.response?.timed_out, true);
    const health = lifecycle.getHealthStats('slow-model');
    assert.equal(health.timeouts, 1);
    assert.equal(health.timeout_rate, 1);

    const rejected = router.route({
      task_id: 'task-timeout-bound',
      required_capabilities: ['chat'],
      min_context_length: 1024,
      priority: 'normal',
      max_timeout_rate: 0.1,
    });
    assert.equal(rejected.decision, 'unavailable');
    assert.ok(
      rejected.rejected_candidates.some(
        (candidate) => candidate.code === 'TIMEOUT_RATE_EXCEEDED',
      ),
    );
  });

  it('falls back without downgrading the verified quality floor and stops at the retry limit', async () => {
    const models = [
      makeModel('fail-coder', serverUrl, {
        capabilities: ['chat', 'code', 'text_generation'],
        task_categories: ['coding'],
        coding_level: 'advanced',
        context_length: 16384,
        reliability: 0.9,
      }),
      makeModel('fail-coder-2', serverUrl, {
        capabilities: ['chat', 'code', 'text_generation'],
        task_categories: ['coding'],
        coding_level: 'advanced',
        context_length: 16384,
        reliability: 0.9,
      }),
      makeModel('strong-coder', serverUrl, {
        capabilities: ['chat', 'code', 'text_generation'],
        task_categories: ['coding'],
        coding_level: 'advanced',
        context_length: 16384,
        reliability: 0.95,
      }),
      makeModel('weak-coder', serverUrl, {
        capabilities: ['chat', 'code', 'text_generation'],
        task_categories: ['coding'],
        coding_level: 'basic',
        context_length: 16384,
        reliability: 0.99,
      }),
    ];
    const successHarness = makeProviderHarness(models, serverUrl, { maxFallbacks: 2 });
    try {
      const success = await successHarness.provider.invoke(
        {
          task_id: 'task-fallback-success',
          required_capabilities: ['code'],
          min_context_length: 4096,
          task_category: 'coding',
          min_coding_level: 'advanced',
          require_verified_profile: true,
          preferred_model_id: 'fail-coder',
          data_class: 'A',
        },
        { messages: [{ role: 'user', content: 'write code' }], max_tokens: 32 },
        governance(successHarness.auditLogger),
      );
      assert.equal(success.ok, true);
      assert.equal(success.response?.model_id, 'strong-coder');
      assert.deepEqual(success.fallback_attempts, ['fail-coder']);
      assert.equal(success.fallback_details?.[0]?.model_id, 'fail-coder');
      assert.ok(!success.fallback_attempts.includes('weak-coder'));
    } finally {
      successHarness.close();
    }

    const failureHarness = makeProviderHarness(
      [models[0]!, models[1]!, models[3]!],
      serverUrl,
      { maxFallbacks: 2 },
    );
    try {
      const failure = await failureHarness.provider.invoke(
        {
          task_id: 'task-fallback-failure',
          required_capabilities: ['code'],
          min_context_length: 4096,
          task_category: 'coding',
          min_coding_level: 'advanced',
          require_verified_profile: true,
          preferred_model_id: 'fail-coder',
          data_class: 'A',
        },
        { messages: [{ role: 'user', content: 'write code' }], max_tokens: 32 },
        governance(makeAuditLogger()),
      );
      assert.equal(failure.ok, false);
      assert.equal(failure.error_code, 'PROVIDER_FALLBACK_EXHAUSTED');
      assert.equal(failure.owner_intervention_required, true);
      assert.equal(failure.fallback_attempts.length, 2);
      assert.equal(new Set(failure.fallback_attempts).size, 2);
      assert.ok(!failure.fallback_attempts.includes('weak-coder'));
      assert.equal(failure.fallback_details?.length, 2);
      assert.ok(
        failureHarness.lifecycle.getHealthStats('fail-coder').fallback_count >= 1,
      );
    } finally {
      failureHarness.close();
    }
  });

  it('keeps provider credentials out of provider views and routing output', async () => {
    const harness = makeProviderHarness([], serverUrl, {
      secretResolver: () => 'sk-super-secret-value',
    });
    try {
      const ownerCtx = {
        actor: {
          id: 'owner:primary',
          type: 'owner' as const,
          trusted_autonomy_level: 'L4' as const,
          trusted_authenticated: true,
        },
        correlation_id: 'corr_provider_credential',
      };
      const registered = harness.provider.registerProvider(
        {
          provider_type: 'openai_compatible',
          name: 'Credential test gateway',
          base_url: `${serverUrl}/v1`,
          auth_secret_name: 'PROVIDER_KEY',
          model_ids: ['remote-a'],
          declared_capabilities: ['chat', 'text_generation'],
          model_metadata: {
            'remote-a': {
              declared_capabilities: ['chat', 'text_generation'],
              verified_capabilities: ['chat', 'text_generation'],
              context_length: 8192,
              task_categories: ['chat'],
              reasoning_level: 'standard',
              coding_level: 'basic',
              input_modalities: ['text'],
              output_modalities: ['text'],
              max_output_tokens: 2048,
              verified_at: '2026-12-22T00:00:00.000Z',
            },
          },
          enabled: true,
        },
        ownerCtx,
      );
      assert.equal(registered.ok, true);
      if (!registered.ok) return;
      const health = await harness.provider.healthCheck(registered.provider.provider_id);
      assert.equal(health.healthy, true);
      const serialized = JSON.stringify({
        providers: harness.provider.listProviders(),
        health,
      });
      assert.ok(!serialized.includes('sk-super-secret-value'));
      assert.ok(serialized.includes('PROVIDER_KEY'));

      const invalidSecret = harness.provider.registerProvider(
        {
          provider_type: 'openai_compatible',
          name: 'Raw key provider',
          base_url: `${serverUrl}/v1`,
          auth_secret_name: 'sk-raw-secret-value',
          model_ids: ['remote-a'],
        },
        ownerCtx,
      );
      assert.equal(invalidSecret.ok, false);
      if (!invalidSecret.ok) {
        assert.equal(invalidSecret.code, 'INVALID_PROVIDER_SECRET_NAME');
        assert.ok(!invalidSecret.error.includes('sk-raw-secret-value'));
      }
    } finally {
      harness.close();
    }
  });
});
