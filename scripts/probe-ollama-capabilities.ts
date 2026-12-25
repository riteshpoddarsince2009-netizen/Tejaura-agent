import fs from 'node:fs';
import path from 'node:path';

const endpoint = process.env.TEJAURA_OLLAMA_URL ?? 'http://127.0.0.1:11434';
const model = process.env.TEJAURA_OLLAMA_MODEL ?? 'qwen2.5:7b';
const outputPath =
  process.env.TEJAURA_PROBE_OUTPUT ??
  'docs/tejaura-forge/evidence/model-capability-probe.json';

const cases = [
  {
    task_category: 'summarization',
    prompt:
      'Summarize in one sentence of at most 20 words: A local model runs on owner-controlled hardware, keeps sensitive data on the host, and never calls a paid external API.',
    max_tokens: 80,
    validate: (output: string) => {
      const words = output.trim().split(/\s+/).filter(Boolean);
      return words.length > 0 && words.length <= 30 && /local/i.test(output);
    },
  },
  {
    task_category: 'extraction',
    prompt:
      'Return only raw JSON (no markdown) with keys people (array of strings) and companies (array of strings), extracted from: "Ada Lovelace joined Analytical Engines Ltd in 1843."',
    max_tokens: 120,
    validate: (output: string) => {
      const start = output.indexOf('{');
      const end = output.lastIndexOf('}');
      if (start === -1 || end <= start) return false;
      const parsed = JSON.parse(output.slice(start, end + 1)) as {
        people?: unknown;
        companies?: unknown;
      };
      return (
        Array.isArray(parsed.people) &&
        parsed.people.some((entry) => String(entry).includes('Ada')) &&
        Array.isArray(parsed.companies) &&
        parsed.companies.some((entry) => String(entry).includes('Analytical'))
      );
    },
  },
  {
    task_category: 'classification',
    prompt:
      'Classify the sentiment of "The local deployment was fast and reliable." Return only one word: positive, negative, or neutral.',
    max_tokens: 20,
    validate: (output: string) =>
      ['positive', 'negative', 'neutral'].includes(output.trim().toLowerCase()),
  },
  {
    task_category: 'research',
    prompt:
      'List exactly three risks of running AI models only on local hardware. Return one risk per line, no numbering, no introduction.',
    max_tokens: 160,
    validate: (output: string) => {
      const lines = output
        .split('\n')
        .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim())
        .filter(Boolean);
      return lines.length === 3 && lines.every((line) => line.length >= 10);
    },
  },
];

interface ProbeResult {
  task_category: string;
  prompt: string;
  output: string;
  latency_ms: number;
  passed: boolean;
}

async function main(): Promise<void> {
  const results: ProbeResult[] = [];
  for (const entry of cases) {
    const started = Date.now();
    const response = await fetch(`${endpoint}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt: entry.prompt,
        stream: false,
        options: { temperature: 0, num_predict: entry.max_tokens },
      }),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      throw new Error(`Ollama returned HTTP ${response.status} for ${entry.task_category}.`);
    }
    const payload = (await response.json()) as { response?: string };
    const output = (payload.response ?? '').trim();
    let passed = false;
    try {
      passed = output.length > 0 && entry.validate(output);
    } catch {
      passed = false;
    }
    results.push({
      task_category: entry.task_category,
      prompt: entry.prompt,
      output,
      latency_ms: Date.now() - started,
      passed,
    });
  }

  const report = {
    ok: results.every((entry) => entry.passed),
    generated_at: new Date().toISOString(),
    endpoint,
    model,
    external_transmission: false,
    results,
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
