import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { LocalModelEntry } from '../model-registry/local-model-registry.ts';
import {
  resolveModelPolicyReadiness,
  type ModelRegistryLookup,
} from '../model-registry/model-policy-resolver.ts';
import type {
  CapabilityLevel,
  ModelCapabilityDeclaration,
} from '../model-registry/model-capability-types.ts';

function model(
  id: string,
  options: {
    enabled?: boolean;
    reasoning?: CapabilityLevel;
    coding?: CapabilityLevel;
    capabilities?: ModelCapabilityDeclaration['capabilities'];
    categories?: ModelCapabilityDeclaration['task_categories'];
  } = {},
): LocalModelEntry {
  const declaration: ModelCapabilityDeclaration = {
    capabilities: options.capabilities ?? [
      'text_generation',
      'chat',
      'code',
      'reasoning',
      'structured_output',
    ],
    task_categories: options.categories ?? [
      'chat',
      'coding',
      'reasoning',
      'planning',
      'summarization',
      'extraction',
    ],
    reasoning_level: options.reasoning ?? 'standard',
    coding_level: options.coding ?? 'standard',
    input_modalities: ['text'],
    output_modalities: ['text'],
    context_length: 4096,
    max_output_tokens: 2048,
    cost_per_1k_tokens_usd: 0,
    limitations: [],
    model_version: 'test',
  };
  return {
    model_id: id,
    model_name: id,
    model_family: 'test',
    model_version: 'test',
    model_repository: { repo_id: 'test/model', revision: 'main', source: 'owner_archive' },
    local_model_path: '/tmp/test-model',
    controlled_runtime_endpoint: null,
    runtime_type: 'ollama',
    compatibility_status: 'verified',
    modality: 'text',
    capabilities: declaration.capabilities,
    hardware_requirements: {
      min_ram_mb: 1024,
      min_vram_mb: 0,
      min_storage_mb: 1,
      requires_gpu: false,
    },
    quantization: 'Q4',
    context_length: 4096,
    enabled: options.enabled ?? true,
    availability: 'available',
    license: { name: 'Test', open_weight: true },
    capability_profile: {
      declared: declaration,
      verified: {
        ...declaration,
        verified_at: '2026-12-25T00:00:00.000Z',
        verification_method: 'runtime_probe',
        verified_by: 'test',
        evidence: ['test'],
        latency: { p50_ms: 1, p95_ms: 1, sample_size: 1 },
        reliability: {
          success_rate: 1,
          timeout_rate: 0,
          error_rate: 0,
          sample_size: 1,
        },
      },
    },
  };
}

function registry(entries: LocalModelEntry[]): ModelRegistryLookup {
  return {
    listModels: () => entries,
    getModel: (id) => entries.find((entry) => entry.model_id === id) ?? null,
  };
}

describe('model policy resolver', () => {
  it('fails closed when no model is registered', () => {
    const result = resolveModelPolicyReadiness(registry([]), ['local_ops']);
    assert.equal(result.ready, false);
    assert.deepEqual(result.blockers, ['MODEL_NOT_REGISTERED:local_ops']);
  });

  it('resolves a verified standard model for ops, code, and reasoning policies', () => {
    const result = resolveModelPolicyReadiness(registry([model('m1')]), [
      'local_ops',
      'local_code',
      'local_reasoning',
    ]);
    assert.equal(result.ready, true);
    assert.deepEqual(result.resolved_model_ids, ['m1']);
  });

  it('rejects a basic coding model for a standard coding policy', () => {
    const result = resolveModelPolicyReadiness(
      registry([model('m1', { coding: 'basic' })]),
      ['local_code'],
    );
    assert.equal(result.ready, false);
    assert.deepEqual(result.blockers, ['MODEL_CAPABILITY_MISMATCH:local_code']);
  });

  it('requires advanced reasoning for security work', () => {
    const result = resolveModelPolicyReadiness(
      registry([model('m1', { reasoning: 'standard' })]),
      ['local_security'],
    );
    assert.equal(result.ready, false);
    assert.deepEqual(result.blockers, ['MODEL_CAPABILITY_MISMATCH:local_security']);
  });

  it('rejects disabled models and unknown policies', () => {
    const disabled = resolveModelPolicyReadiness(
      registry([model('m1', { enabled: false })]),
      ['local_ops'],
    );
    assert.equal(disabled.ready, false);
    assert.deepEqual(disabled.blockers, ['MODEL_NOT_VERIFIED:local_ops']);
    const unknown = resolveModelPolicyReadiness(registry([model('m1')]), ['local_magic']);
    assert.deepEqual(unknown.blockers, ['MODEL_POLICY_UNKNOWN:local_magic']);
  });

  it('accepts a direct verified model id', () => {
    const result = resolveModelPolicyReadiness(registry([model('qwen-test')]), [
      'qwen-test',
    ]);
    assert.equal(result.ready, true);
    assert.deepEqual(result.resolved_model_ids, ['qwen-test']);
  });
});
