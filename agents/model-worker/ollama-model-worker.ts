import crypto from 'node:crypto';

import type { Agent } from '../../contracts/types/index.ts';
import type { AuditLogger } from '../../core/audit/index.ts';
import { classifyData } from '../../core/privacy/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import type {
  RuntimeManager,
  TrustedRuntimeEndpoint,
} from '../../intelligence/runtime/index.ts';
import { redactSensitiveText } from '../../execution/secret-redactor.ts';
import type {
  ModelWorkerCapabilities,
  ModelWorkerClient,
  ModelWorkerHealth,
  ModelWorkerRequest,
  ModelWorkerResponse,
} from './model-worker-types.ts';

export interface OllamaModelWorkerOptions {
  worker_id: string;
  runtime: RuntimeManager;
  endpoint: TrustedRuntimeEndpoint;
  modelName: string;
  agent: Agent;
  auditLogger: AuditLogger;
  systemConfig: unknown;
  correlationId: string;
  maxContextLength?: number | null;
  knownSecretValues?: readonly string[];
}

function isLocalEndpoint(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}

/**
 * Real local Ollama model worker. It never fabricates a response and never
 * falls back to a mock provider. Sensitive data classes are blocked before
 * transmission; class D is blocked even for local endpoints.
 */
export class OllamaModelWorker implements ModelWorkerClient {
  readonly worker_id: string;
  readonly runtime_type = 'ollama';

  private readonly runtime: RuntimeManager;
  private readonly endpoint: TrustedRuntimeEndpoint;
  private readonly modelName: string;
  private readonly agent: Agent;
  private readonly auditLogger: AuditLogger;
  private readonly systemConfig: unknown;
  private readonly correlationId: string;
  private readonly maxContextLength: number | null;
  private readonly knownSecretValues: readonly string[];

  constructor(options: OllamaModelWorkerOptions) {
    this.worker_id = options.worker_id;
    this.runtime = options.runtime;
    this.endpoint = options.endpoint;
    this.modelName = options.modelName;
    this.agent = options.agent;
    this.auditLogger = options.auditLogger;
    this.systemConfig = options.systemConfig;
    this.correlationId = options.correlationId;
    this.maxContextLength = options.maxContextLength ?? null;
    this.knownSecretValues = options.knownSecretValues ?? [];
  }

  private actor(): PolicyActor {
    return {
      id: this.agent.id,
      type: 'agent',
      trusted_autonomy_level: this.agent.permitted_autonomy_level,
      trusted_authenticated: true,
      trusted_agent_record: this.agent,
    };
  }

  async health(timeoutMs = 5_000, signal?: AbortSignal): Promise<ModelWorkerHealth> {
    const [health, discovery] = await Promise.all([
      this.runtime.healthCheck('ollama', this.endpoint.base_url, timeoutMs, signal),
      this.runtime.discoverModels('ollama', this.endpoint.base_url, { timeoutMs, signal }),
    ]);
    return {
      healthy: health.healthy && discovery.ok,
      worker_id: this.worker_id,
      runtime_type: this.runtime_type,
      endpoint: this.endpoint.base_url,
      latency_ms: health.latency_ms,
      models: discovery.models.map((model) => model.model_name),
      error: health.error
        ? redactSensitiveText(health.error, this.knownSecretValues).value
        : discovery.error
          ? redactSensitiveText(discovery.error, this.knownSecretValues).value
          : undefined,
      checked_at: new Date().toISOString(),
    };
  }

  async capabilities(): Promise<ModelWorkerCapabilities> {
    const support = this.runtime.getAdapterSupport('ollama');
    return {
      supports_chat: support?.supports_chat_inference ?? false,
      supports_completion: support?.supports_completion_inference ?? false,
      supports_streaming: false,
      supports_cancellation: support?.supports_cancellation ?? false,
      supports_tool_calling: false,
      supports_structured_output: false,
      max_context_length: this.maxContextLength,
    };
  }

  async infer(request: ModelWorkerRequest): Promise<ModelWorkerResponse> {
    const timeoutMs = request.timeout_ms ?? 60_000;
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const signal = request.signal
      ? AbortSignal.any([request.signal, timeoutController.signal])
      : timeoutController.signal;

    const requestId = request.request_id ?? `mreq_${crypto.randomUUID()}`;
    const promptText = request.messages
      .map((message) => `${message.role}: ${message.content}`)
      .join('\n');
    const classification = classifyData(promptText);
    const local = isLocalEndpoint(this.endpoint.base_url);
    const modelName = this.modelName;

    if (classification.data_class === 'D') {
      clearTimeout(timer);
      return {
        ok: false,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: modelName,
        output_text: '',
        untrusted_model_output: true,
        latency_ms: 0,
        error_code: 'DATA_CLASS_D_MODEL_BLOCKED',
        error:
          'Data class D contains credential, financial, or government-identity data and cannot be sent to any model worker.',
        data_class: classification.data_class,
        data_class_reasons: classification.reasons,
        provider_scope: local ? 'local' : 'external',
      };
    }
    if (!local && classification.data_class === 'C') {
      clearTimeout(timer);
      return {
        ok: false,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: modelName,
        output_text: '',
        untrusted_model_output: true,
        latency_ms: 0,
        error_code: 'DATA_CLASS_C_EXTERNAL_BLOCKED',
        error:
          'Data class C cannot be sent to an external model endpoint. Use a verified local endpoint.',
        data_class: classification.data_class,
        data_class_reasons: classification.reasons,
        provider_scope: 'external',
      };
    }

    try {
      const result = await this.runtime.infer(
        'ollama',
        this.endpoint.base_url,
        {
          request_id: requestId,
          model_name: modelName,
          messages: request.messages,
          max_tokens: request.max_tokens ?? 512,
          temperature: request.temperature,
          timeout_ms: timeoutMs,
          signal,
          json_mode: request.json_mode,
        },
        {
          actor: this.actor(),
          declared_scopes: ['model:invoke:local'],
          environment: 'local',
          system_config: this.systemConfig,
          audit_logger: this.auditLogger,
          correlation_id: this.correlationId,
        },
      );

      const redacted = redactSensitiveText(result.output_text, this.knownSecretValues);
      return {
        ok: result.ok,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: result.model_name,
        output_text: redacted.value,
        untrusted_model_output: true,
        finish_reason: result.finish_reason,
        usage: result.usage,
        latency_ms: result.latency_ms,
        cancelled: result.cancelled,
        timed_out:
          result.timed_out ||
          (timeoutController.signal.aborted && !request.signal?.aborted),
        error_code: result.error_code,
        error: result.error
          ? redactSensitiveText(result.error, this.knownSecretValues).value
          : result.error,
        data_class: classification.data_class,
        data_class_reasons: classification.reasons,
        provider_scope: local ? 'local' : 'external',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
