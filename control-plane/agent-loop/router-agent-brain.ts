import type { AuditLogger } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import type { ModelRouter } from '../../intelligence/router/model-router.ts';
import type {
  AgentBrain,
  AgentBrainInput,
  AgentDecision,
} from './agent-loop-types.ts';
import { buildAgentDecisionPrompt } from './prompt-contract.ts';

export interface RouterAgentBrainOptions {
  router: ModelRouter;
  systemConfig: unknown;
  auditLogger: AuditLogger;
  actor: PolicyActor;
  maxTokens?: number;
  timeoutMs?: number;
}

function stripFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  return fenced ? fenced[1]!.trim() : trimmed;
}

function firstJsonObject(text: string): unknown {
  const cleaned = stripFence(text);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start < 0 || end <= start) {
      throw new Error('Model did not return a JSON object.');
    }
    return JSON.parse(cleaned.slice(start, end + 1));
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Agent decision field "${field}" must be a non-empty string.`);
  }
  return value.trim();
}

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Agent decision field "${field}" must be an object.`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new Error(`Agent decision contains unknown fields: ${unknown.join(', ')}.`);
  }
}

export function parseAgentDecision(raw: string, toolNames: readonly string[]): AgentDecision {
  const parsed = firstJsonObject(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Agent decision must be a JSON object.');
  }
  const record = parsed as Record<string, unknown>;
  const type = requireString(record.type, 'type');

  if (type === 'tool') {
    rejectUnknownKeys(record, ['type', 'tool', 'args', 'rationale']);
    const tool = requireString(record.tool, 'tool');
    if (!toolNames.includes(tool)) {
      throw new Error(`Agent selected unknown tool "${tool}".`);
    }
    return {
      type: 'tool',
      tool,
      args: requireRecord(record.args, 'args'),
      rationale: requireString(record.rationale, 'rationale'),
    };
  }

  if (type === 'final') {
    rejectUnknownKeys(record, ['type', 'answer']);
    return { type: 'final', answer: requireString(record.answer, 'answer') };
  }

  if (type === 'needs_owner_input') {
    rejectUnknownKeys(record, ['type', 'question']);
    return {
      type: 'needs_owner_input',
      question: requireString(record.question, 'question'),
    };
  }

  throw new Error(`Unknown agent decision type "${type}".`);
}

export class RouterAgentBrain implements AgentBrain {
  private readonly router: ModelRouter;
  private readonly systemConfig: unknown;
  private readonly auditLogger: AuditLogger;
  private readonly actor: PolicyActor;
  private readonly maxTokens: number;
  private readonly timeoutMs: number;

  constructor(options: RouterAgentBrainOptions) {
    this.router = options.router;
    this.systemConfig = options.systemConfig;
    this.auditLogger = options.auditLogger;
    this.actor = options.actor;
    this.maxTokens = Math.min(Math.max(options.maxTokens ?? 1_200, 128), 8_000);
    this.timeoutMs = Math.max(options.timeoutMs ?? 120_000, 5_000);
  }

  async decide(input: AgentBrainInput): Promise<AgentDecision> {
    const prompt = buildAgentDecisionPrompt(input);
    if (prompt.secret_hits.length > 0) {
      this.auditLogger.logEvent({
        event_type: 'agent.prompt.blocked',
        actor_id: input.run.agent_id,
        actor_type: 'agent',
        resource_type: 'agent',
        resource_id: input.run.run_id,
        action: 'agent:plan',
        outcome: 'denied',
        correlation_id: `corr_${input.run.run_id}_step_${input.stepNumber}`,
        metadata: {
          prompt_version: prompt.version,
          prompt_hash: prompt.hash,
          secret_patterns: prompt.secret_hits,
        },
      });
      throw new Error('PROMPT_SECRET_DETECTED: prompt contains secret-like content.');
    }
    this.auditLogger.logEvent({
      event_type: 'agent.prompt.built',
      actor_id: input.run.agent_id,
      actor_type: 'agent',
      resource_type: 'agent',
      resource_id: input.run.run_id,
      action: 'agent:plan',
      outcome: 'success',
      correlation_id: `corr_${input.run.run_id}_step_${input.stepNumber}`,
      metadata: {
        prompt_version: prompt.version,
        prompt_hash: prompt.hash,
        prompt_chars: prompt.chars,
        truncated: prompt.truncated,
        injection_flags: prompt.injection_flags,
        suspicious_sources: prompt.suspicious_sources,
      },
    });

    const result = await this.router.routeAndInfer(
      {
        task_id: input.run.run_id,
        required_capabilities: ['text_generation', 'structured_output'],
        min_context_length: 4_096,
        priority: 'normal',
        allow_queue: true,
      },
      {
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
        max_tokens: this.maxTokens,
        temperature: 0.1,
        timeout_ms: this.timeoutMs,
      },
      {
        actor: this.actor,
        declared_scopes: ['model:invoke:local'],
        environment: 'local',
        system_config: this.systemConfig,
        audit_logger: this.auditLogger,
        correlation_id: `corr_${input.run.run_id}_step_${input.stepNumber}`,
      },
    );

    if (!result.ok || !result.response?.output_text) {
      throw new Error(
        result.error ?? result.response?.error ?? 'Local model did not return an agent decision.',
      );
    }

    return parseAgentDecision(
      result.response.output_text,
      input.tools.map((tool) => tool.name),
    );
  }
}
