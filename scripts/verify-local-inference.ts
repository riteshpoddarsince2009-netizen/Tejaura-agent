import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import systemConfig from '../core/configuration/system.json' with { type: 'json' };
import { createControlPlaneApp } from '../control-plane/server/index.ts';

const endpoint = process.env.TEJAURA_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const outputPath = process.env.TEJAURA_INFERENCE_OUTPUT;
const requireVerifiedProfile = process.env.TEJAURA_REQUIRE_VERIFIED_PROFILE !== '0';
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-local-inference-'));

const bundle = createControlPlaneApp({
  stateDir,
  environment: 'development',
  masterKeyMaterial: 'synthetic-local-inference-verification-key',
  trustedEndpoints: [
    {
      endpoint_id: 'ollama_local_inference',
      runtime_type: 'ollama',
      base_url: endpoint,
      node_id: 'local_host_ollama',
      enabled: true,
    },
  ],
});

const owner = {
  id: 'owner_local_inference',
  type: 'owner' as const,
  trusted_autonomy_level: 'L4' as const,
  trusted_authenticated: true,
};

const governance = {
  actor: owner,
  declared_scopes: ['model:invoke:local', 'net:egress:approved'],
  environment: 'local' as const,
  approval: null,
  system_config: systemConfig,
  audit_logger: bundle.auditLogger,
  correlation_id: 'corr_local_inference',
  now: new Date(),
};

interface StepEvidence {
  task_category: string;
  prompt: string;
  output: string;
  model_id: string;
  provider_id: string;
  provider_type: string;
  latency_ms: number;
  decision: string;
  trace_models: string[];
}

const steps = [
  {
    task_category: 'coding' as const,
    required_capabilities: ['code'] as const,
    min_coding_level: 'standard' as const,
    prompt:
      'Write a JavaScript function named slugify that lowercases text, trims it, replaces runs of non-alphanumeric characters with a single hyphen, and removes leading or trailing hyphens. Return only raw code, no markdown.',
    max_tokens: 220,
  },
  {
    task_category: 'reasoning' as const,
    required_capabilities: ['reasoning'] as const,
    min_reasoning_level: 'standard' as const,
    prompt:
      'Return only raw JSON (no markdown) with keys status (string "ok"), model (string), and count (number 3).',
    max_tokens: 100,
  },
  {
    task_category: 'summarization' as const,
    required_capabilities: ['text_generation'] as const,
    prompt:
      'Summarize in one sentence of at most 20 words: A local model runs on owner-controlled hardware, keeps sensitive data on the host, and never calls a paid external API.',
    max_tokens: 80,
  },
  {
    task_category: 'extraction' as const,
    required_capabilities: ['structured_output'] as const,
    prompt:
      'Return only raw JSON (no markdown) with keys people (array of strings) and companies (array of strings), extracted from: "Ada Lovelace joined Analytical Engines Ltd in 1843."',
    max_tokens: 120,
  },
  {
    task_category: 'classification' as const,
    required_capabilities: ['structured_output', 'reasoning'] as const,
    prompt:
      'Classify the sentiment of "The local deployment was fast and reliable." Return only one word: positive, negative, or neutral.',
    max_tokens: 20,
  },
  {
    task_category: 'research' as const,
    required_capabilities: ['reasoning', 'text_generation'] as const,
    prompt:
      'List exactly three risks of running AI models only on local hardware. Return one risk per line, no numbering, no introduction.',
    max_tokens: 160,
  },
];

function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object found.');
  return JSON.parse(text.slice(start, end + 1));
}

function validate(index: number, output: string): boolean {
  try {
    if (index === 0) {
      const fenced = output.match(/```(?:javascript|js)?\s*([\s\S]*?)```/);
      const code = (fenced ? fenced[1] : output).trim();
      const file = path.join(stateDir, 'generated.mjs');
      fs.writeFileSync(file, `${code}\n`);
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
      return code.includes('slugify');
    }
    if (index === 1) {
      const parsed = extractJson(output) as { status?: unknown; count?: unknown };
      return parsed.status === 'ok' && parsed.count === 3;
    }
    if (index === 2) {
      const words = output.trim().split(/\s+/).filter(Boolean);
      return words.length > 0 && words.length <= 30 && /local/i.test(output);
    }
    if (index === 3) {
      const parsed = extractJson(output) as { people?: unknown; companies?: unknown };
      return (
        Array.isArray(parsed.people) &&
        parsed.people.some((entry) => String(entry).includes('Ada')) &&
        Array.isArray(parsed.companies) &&
        parsed.companies.some((entry) => String(entry).includes('Analytical'))
      );
    }
    if (index === 4) {
      return ['positive', 'negative', 'neutral'].includes(output.trim().toLowerCase());
    }
    if (index === 5) {
      const lines = output
        .split('\n')
        .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim())
        .filter(Boolean);
      return lines.length === 3 && lines.every((line) => line.length >= 10);
    }
  } catch {
    return false;
  }
  return false;
}

async function main(): Promise<void> {
  const evidence: StepEvidence[] = [];
  const checks: Record<string, boolean> = {};

  for (const [index, step] of steps.entries()) {
    const result = await bundle.providerIntelligence.invoke(
      {
        task_id: `local_inference_step_${index + 1}`,
        required_capabilities: [...step.required_capabilities],
        min_context_length: 1024,
        task_category: step.task_category,
        ...(step.min_coding_level ? { min_coding_level: step.min_coding_level } : {}),
        ...(step.min_reasoning_level ? { min_reasoning_level: step.min_reasoning_level } : {}),
        require_verified_profile: requireVerifiedProfile,
        preferred_model_id: 'qwen2.5-7b-instruct',
        data_class: 'B',
      },
      {
        messages: [{ role: 'user', content: step.prompt }],
        max_tokens: step.max_tokens,
        temperature: 0,
        timeout_ms: 180_000,
      },
      governance,
    );
    if (!result.ok || !result.response) {
      throw new Error(
        `Step ${index + 1} (${step.task_category}) failed: ${result.error_code ?? 'UNKNOWN'} ${result.error ?? ''} ${JSON.stringify(
          {
            rejected: result.decision.rejected_candidates,
            trace: result.decision.decision_trace,
          },
          null,
          2,
        )}`,
      );
    }
    if (result.response.provider_type !== 'local') {
      throw new Error(`Step ${index + 1} left the host: ${result.response.provider_id}`);
    }
    const output = result.response.output_text.trim();
    checks[step.task_category] = validate(index, output);
    evidence.push({
      task_category: step.task_category,
      prompt: step.prompt,
      output,
      model_id: result.response.model_id,
      provider_id: result.response.provider_id,
      provider_type: result.response.provider_type,
      latency_ms: result.response.latency_ms,
      decision: result.decision.decision,
      trace_models:
        result.decision.decision_trace?.considered.map((entry) => entry.model_id) ?? [],
    });
  }

  const report = {
    ok: Object.values(checks).every(Boolean),
    generated_at: new Date().toISOString(),
    endpoint,
    registry_model: 'qwen2.5-7b-instruct',
    require_verified_profile: requireVerifiedProfile,
    external_transmission: false,
    checks,
    steps: evidence,
  };
  const text = JSON.stringify(report, null, 2);
  if (outputPath) fs.writeFileSync(outputPath, `${text}\n`);
  console.log(text);
  if (!report.ok) process.exitCode = 1;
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
