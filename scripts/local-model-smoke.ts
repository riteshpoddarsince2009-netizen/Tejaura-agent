import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import systemConfig from '../core/configuration/system.json' with { type: 'json' };
import { createControlPlaneApp } from '../control-plane/server/index.ts';
import type { LocalModelEntry } from '../intelligence/model-registry/local-model-registry.ts';

const endpoint = process.env.TEJAURA_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const modelName = process.env.TEJAURA_OLLAMA_MODEL ?? 'qwen2.5:0.5b';
const outputPath = process.env.TEJAURA_SMOKE_OUTPUT;
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-local-smoke-'));

const bundle = createControlPlaneApp({
  stateDir,
  environment: 'development',
  masterKeyMaterial: 'synthetic-local-model-smoke-key-32',
  trustedEndpoints: [
    {
      endpoint_id: 'ollama_local_smoke',
      runtime_type: 'ollama',
      base_url: endpoint,
      node_id: 'local_host_ollama',
      enabled: true,
    },
  ],
});

const owner = {
  id: 'owner_local_smoke',
  type: 'owner' as const,
  trusted_autonomy_level: 'L4' as const,
  trusted_authenticated: true,
};

const registryContext = {
  actor: owner,
  declared_scopes: ['model:registry:write'],
  system_config: systemConfig,
  audit_logger: bundle.auditLogger,
  correlation_id: 'corr_local_smoke_registry',
};

const governance = {
  actor: owner,
  declared_scopes: ['model:invoke:local', 'net:egress:approved'],
  environment: 'local' as const,
  approval: null,
  system_config: systemConfig,
  audit_logger: bundle.auditLogger,
  correlation_id: 'corr_local_smoke_invoke',
  now: new Date(),
};

const model: LocalModelEntry = {
  model_id: 'ollama-qwen2.5-0.5b',
  model_name: modelName,
  model_family: 'qwen2.5',
  model_version: '0.5b',
  model_repository: {
    repo_id: `Qwen/${modelName}`,
    revision: 'latest',
    source: 'huggingface',
  },
  local_model_path: null,
  controlled_runtime_endpoint: endpoint,
  runtime_type: 'ollama',
  compatibility_status: 'verified',
  modality: 'text',
  capabilities: ['chat', 'text_generation'],
  hardware_requirements: {
    min_ram_mb: 1024,
    min_vram_mb: 0,
    min_storage_mb: 512,
    requires_gpu: false,
  },
  quantization: 'Q4_K_M',
  context_length: 32768,
  enabled: true,
  availability: 'available',
  license: {
    name: 'Apache-2.0',
    spdx_id: 'Apache-2.0',
    open_weight: true,
  },
};

interface StepEvidence {
  step: number;
  prompt: string;
  output: string;
  provider_id: string;
  provider_type: string;
  model_id: string;
  latency_ms: number;
  total_tokens: number | null;
}

async function main(): Promise<void> {
  bundle.registry.registerModel(model, registryContext);

  const prompts = [
    'You are running a local-only smoke test. List exactly three steps to validate a local AI deployment. Return only a numbered list.',
    (previous: string) =>
      `Given this plan:\n${previous}\nWrite the exact shell command for step 1, assuming the service is at ${endpoint}. Return one command only.`,
    (previous: string) =>
      `Given this command:\n${previous}\nState the pass condition in one sentence. Do not add extra text.`,
  ];

  const steps: StepEvidence[] = [];
  let previous = '';
  for (let index = 0; index < prompts.length; index += 1) {
    const entry = prompts[index];
    const prompt = typeof entry === 'string' ? entry : entry(previous);
    const result = await bundle.providerIntelligence.invoke(
      {
        task_id: `local_smoke_step_${index + 1}`,
        required_capabilities: ['chat'],
        min_context_length: 1024,
        data_class: 'B',
      },
      {
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 160,
        temperature: 0.2,
        timeout_ms: 120_000,
      },
      governance,
    );
    if (!result.ok || !result.response) {
      throw new Error(
        `Local model step ${index + 1} failed: ${result.error_code ?? 'UNKNOWN'} ${result.error ?? ''}`,
      );
    }
    if (result.response.provider_type !== 'local') {
      throw new Error(
        `Local model smoke test left the host: ${result.response.provider_id}`,
      );
    }
    previous = result.response.output_text.trim();
    steps.push({
      step: index + 1,
      prompt,
      output: previous,
      provider_id: result.response.provider_id,
      provider_type: result.response.provider_type,
      model_id: result.response.model_id,
      latency_ms: result.response.latency_ms,
      total_tokens: result.response.usage?.total_tokens ?? null,
    });
  }

  const evidence = {
    ok: true,
    generated_at: new Date().toISOString(),
    endpoint,
    model_name: modelName,
    provider: 'local_registry',
    steps,
  };
  const text = JSON.stringify(evidence, null, 2);
  if (outputPath) {
    fs.writeFileSync(outputPath, `${text}\n`);
  }
  console.log(text);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => {
    bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
