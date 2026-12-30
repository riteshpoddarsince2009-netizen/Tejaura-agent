import crypto from 'node:crypto';

import type { Approval } from '../../../contracts/types/index.ts';
import {
  classifyData,
  dataClassAllowsExternal,
  dataClassBlockedMessage,
} from '../../../core/privacy/data-class.ts';
import { evaluatePolicyWithAudit } from '../../../core/policy/index.ts';
import type { MissionStore } from '../../../control-plane/missions/mission-store.ts';
import type { HardwareManager } from '../../hardware/index.ts';
import type { ModelLifecycleManager } from '../../lifecycle/index.ts';
import { CAPABILITY_LEVEL_RANK } from '../../model-registry/model-capability-types.ts';
import type {
  LocalModelEntry,
  LocalModelRegistry,
} from '../../model-registry/local-model-registry.ts';
import { ModelRouter } from '../../router/index.ts';
import type { RoutingRequest } from '../../router/router-types.ts';
import type { RuntimeManager } from '../../runtime/index.ts';
import { validateControlledEndpointUrl } from '../../runtime/endpoint-guard.ts';
import { performSafeRuntimeHttpCall } from '../../runtime/adapters/http-helper.ts';
import type {
  ModelProviderRecord,
  ProviderFailureCategory,
  ProviderStatusSummary,
  ProviderBudgetConfig,
  ProviderBudgetStatus,
  ProviderGovernanceContext,
  ProviderHealthReport,
  ProviderInferenceRequest,
  ProviderInferenceResponse,
  ProviderModelDescriptor,
  ProviderModelMetadata,
  ProviderRouteDecision,
  ProviderRoutingRequest,
  ProviderUsageRecord,
  ProviderVerificationReport,
  RegisterProviderInput,
} from './provider-types.ts';
import { PROVIDER_PRESETS, type ProviderPreset } from './provider-presets.ts';

const VALID_CAPABILITIES = new Set([
  'text_generation',
  'chat',
  'code',
  'reasoning',
  'embeddings',
  'vision',
  'tool_calling',
  'structured_output',
]);

const VALID_TASK_CATEGORIES = new Set([
  'chat',
  'classification',
  'coding',
  'reasoning',
  'research',
  'planning',
  'summarization',
  'extraction',
  'embedding',
  'vision',
]);

const VALID_CAPABILITY_LEVELS = new Set(['basic', 'standard', 'advanced', 'expert']);
const VALID_MODALITIES = new Set(['text', 'multimodal_vision', 'image_generation', 'audio']);

export interface ProviderIntelligenceOptions {
  store: MissionStore;
  registry: LocalModelRegistry;
  hardware: HardwareManager;
  lifecycle: ModelLifecycleManager;
  runtime: RuntimeManager;
  router?: ModelRouter;
  secretResolver?: (secretName: string) => string | undefined;
  clock?: () => Date;
  maxFallbacks?: number;
  budget?: Partial<ProviderBudgetConfig>;
}

const DEFAULT_PROVIDER_BUDGET: ProviderBudgetConfig = {
  daily_requests: 500,
  daily_tokens: 250_000,
  mission_requests: 60,
  mission_tokens: 50_000,
};

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeCapabilities(values: unknown): ProviderModelDescriptor['capabilities'] {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(
      values.filter(
        (value): value is ProviderModelDescriptor['capabilities'][number] =>
          typeof value === 'string' && VALID_CAPABILITIES.has(value),
      ),
    ),
  );
}

function normalizeTaskCategories(values: unknown): ProviderModelMetadata['task_categories'] {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(
      values.filter(
        (value): value is NonNullable<ProviderModelMetadata['task_categories']>[number] =>
          typeof value === 'string' && VALID_TASK_CATEGORIES.has(value),
      ),
    ),
  );
}

function normalizeCapabilityLevel(
  value: unknown,
): ProviderModelMetadata['reasoning_level'] | undefined {
  return typeof value === 'string' && VALID_CAPABILITY_LEVELS.has(value)
    ? (value as NonNullable<ProviderModelMetadata['reasoning_level']>)
    : undefined;
}

function normalizeModalities(values: unknown): ProviderModelMetadata['input_modalities'] {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(
      values.filter(
        (value): value is NonNullable<ProviderModelMetadata['input_modalities']>[number] =>
          typeof value === 'string' && VALID_MODALITIES.has(value),
      ),
    ),
  );
}

function normalizeNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function normalizeStringList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 50);
}

function authHeaders(secretName: string | null, secretResolver?: (name: string) => string | undefined): {
  headers: Record<string, string>;
  error?: string;
} {
  if (!secretName) return { headers: {} };
  const value = secretResolver?.(secretName);
  if (!value || value.trim().length < 4) {
    return {
      headers: {},
      error: `Provider credential "${secretName}" is not available in the Secret Vault.`,
    };
  }
  return { headers: { Authorization: `Bearer ${value.trim()}` } };
}

function providerApiBase(providerType: string, baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (providerType === 'gemini') {
    return /\/v1beta$/.test(trimmed) ? trimmed : `${trimmed}/v1beta`;
  }
  return /\/v1$/.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

function providerHeaders(
  providerType: string,
  secretName: string | null,
  secretResolver?: (name: string) => string | undefined,
): { headers: Record<string, string>; error?: string } {
  const auth = authHeaders(secretName, secretResolver);
  if (auth.error) return auth;
  if (providerType === 'gemini' && auth.headers.Authorization) {
    return {
      headers: {
        'x-goog-api-key': auth.headers.Authorization.replace(/^Bearer\s+/i, ''),
      },
    };
  }
  return auth;
}

const DEFAULT_PROVIDER_COOLDOWNS_MS: Record<ProviderFailureCategory, number> = {
  none: 0,
  budget_exhausted: 15 * 60_000,
  authentication: 10 * 60_000,
  authorization: 10 * 60_000,
  rate_limited: 60_000,
  unavailable: 30_000,
  invalid_request: 5 * 60_000,
  unknown: 30_000,
};

function boundedCooldown(value: number): number {
  return Math.max(1_000, Math.min(24 * 60 * 60_000, Math.round(value)));
}

function providerCooldownMs(category: ProviderFailureCategory): number {
  const envName = `TEJAURA_PROVIDER_COOLDOWN_${category.toUpperCase()}_MS`;
  const raw = process.env[envName];
  if (raw && /^[0-9]+$/.test(raw)) {
    return boundedCooldown(Number(raw));
  }
  return DEFAULT_PROVIDER_COOLDOWNS_MS[category];
}

function errorBodyText(json: unknown, rawText?: string): string {
  const parts: string[] = [];
  if (typeof rawText === 'string' && rawText.trim()) parts.push(rawText);
  if (isPlainObject(json)) {
    parts.push(JSON.stringify(json));
    if (isPlainObject(json.error)) parts.push(JSON.stringify(json.error));
  }
  return parts.join(' ').toLowerCase().slice(0, 4_000);
}

export function classifyProviderFailure(
  status: number,
  json: unknown,
  rawText?: string,
): ProviderFailureCategory {
  const body = errorBodyText(json, rawText);
  const budgetSignal = /(budget|credit|quota|insufficient|exceeded|billing|workspace.*limit)/i.test(
    body,
  );
  if (status === 402) return 'budget_exhausted';
  if (status === 403 && budgetSignal) return 'budget_exhausted';
  if (status === 401) return 'authentication';
  if (status === 403) return 'authorization';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return 'invalid_request';
  }
  if (status === 0) return 'unavailable';
  return 'unknown';
}

function providerFailureMessage(
  provider: ModelProviderRecord,
  category: ProviderFailureCategory,
  cooldownUntil: string | null,
  detail?: string,
): string {
  const until = cooldownUntil ? ` until ${cooldownUntil}` : '';
  if (category === 'budget_exhausted') {
    return `Provider "${provider.name}" reported workspace budget exhaustion. TEJAURA will not retry this provider${until}. Add provider budget or choose another owner-approved provider; no paid fallback was attempted.`;
  }
  if (category === 'authentication') {
    return `Provider "${provider.name}" rejected its credential. Check the Secret Vault reference; the provider is cooling down${until}.`;
  }
  if (category === 'authorization') {
    return `Provider "${provider.name}" denied this request. Check the provider policy and model access; the provider is cooling down${until}.`;
  }
  if (category === 'rate_limited') {
    return `Provider "${provider.name}" rate-limited TEJAURA. Retry after the cooldown${until}.`;
  }
  if (category === 'unavailable') {
    return `Provider "${provider.name}" is unavailable. TEJAURA will retry after the cooldown${until}.`;
  }
  if (category === 'invalid_request') {
    return `Provider "${provider.name}" rejected the request as invalid. Fix the model or request configuration${detail ? `: ${detail.slice(0, 200)}` : '.'}`;
  }
  return `Provider "${provider.name}" failed${detail ? `: ${detail.slice(0, 200)}` : '.'}`;
}

function extractOpenAiText(json: unknown): string {
  if (!isPlainObject(json)) return '';
  const choices = Array.isArray(json.choices) ? json.choices : [];
  const first = choices[0];
  if (!isPlainObject(first)) return '';
  if (isPlainObject(first.message) && typeof first.message.content === 'string') {
    return first.message.content;
  }
  return typeof first.text === 'string' ? first.text : '';
}

function extractGeminiText(json: unknown): string {
  if (!isPlainObject(json)) return '';
  const candidates = Array.isArray(json.candidates) ? json.candidates : [];
  const first = candidates[0];
  if (!isPlainObject(first) || !isPlainObject(first.content)) return '';
  const parts = Array.isArray(first.content.parts) ? first.content.parts : [];
  const text = parts
    .map((part) => (isPlainObject(part) && typeof part.text === 'string' ? part.text : ''))
    .join('');
  return text;
}

export class ProviderIntelligence {
  private readonly store: MissionStore;
  private readonly registry: LocalModelRegistry;
  private readonly hardware: HardwareManager;
  private readonly lifecycle: ModelLifecycleManager;
  private readonly runtime: RuntimeManager;
  private readonly router: ModelRouter;
  private readonly secretResolver?: (secretName: string) => string | undefined;
  private readonly clock: () => Date;
  private readonly maxFallbacks: number;
  private readonly budget: ProviderBudgetConfig;

  constructor(options: ProviderIntelligenceOptions) {
    this.store = options.store;
    this.registry = options.registry;
    this.hardware = options.hardware;
    this.lifecycle = options.lifecycle;
    this.runtime = options.runtime;
    this.router =
      options.router ??
      new ModelRouter({
        registry: options.registry,
        hardware: options.hardware,
        lifecycle: options.lifecycle,
        runtime: options.runtime,
      });
    this.secretResolver = options.secretResolver;
    this.clock = options.clock ?? (() => new Date());
    this.maxFallbacks = Math.max(1, Math.min(5, options.maxFallbacks ?? 3));
    const requestedBudget = options.budget ?? {};
    this.budget = {
      daily_requests: Math.max(
        1,
        Math.round(requestedBudget.daily_requests ?? DEFAULT_PROVIDER_BUDGET.daily_requests),
      ),
      daily_tokens: Math.max(
        1,
        Math.round(requestedBudget.daily_tokens ?? DEFAULT_PROVIDER_BUDGET.daily_tokens),
      ),
      mission_requests: Math.max(
        1,
        Math.round(
          requestedBudget.mission_requests ?? DEFAULT_PROVIDER_BUDGET.mission_requests,
        ),
      ),
      mission_tokens: Math.max(
        1,
        Math.round(requestedBudget.mission_tokens ?? DEFAULT_PROVIDER_BUDGET.mission_tokens),
      ),
    };
    this.router.setObservedHealthProvider((modelId) => {
      const usage = this.store
        .listProviderUsage('local_registry')
        .find((record) => record.model_id === modelId);
      if (!usage || usage.request_count === 0) return null;
      return {
        attempts: usage.request_count,
        success_rate: usage.success_count / usage.request_count,
        timeout_rate: null,
        error_rate: usage.failure_count / usage.request_count,
        average_latency_ms:
          usage.request_count > 0 ? usage.latency_ms_total / usage.request_count : null,
      };
    });
  }

  listPresets(): readonly ProviderPreset[] {
    return PROVIDER_PRESETS;
  }

  getBudgetStatus(
    missionId: string | null = null,
    estimatedTokens = 0,
  ): ProviderBudgetStatus {
    const now = this.clock();
    const dayStart = new Date(now);
    dayStart.setUTCHours(0, 0, 0, 0);
    const daily = this.store.getProviderBudgetUsage({
      sinceIso: dayStart.toISOString(),
    });
    const mission = missionId
      ? this.store.getProviderBudgetUsage({
          sinceIso: '1970-01-01T00:00:00.000Z',
          missionId,
        })
      : { requests: 0, tokens: 0 };
    const usage = {
      daily_requests: daily.requests,
      daily_tokens: daily.tokens,
      mission_requests: mission.requests,
      mission_tokens: mission.tokens,
    };
    let code = 'BUDGET_AVAILABLE';
    let reason = 'Provider budget is available.';
    if (usage.daily_requests >= this.budget.daily_requests) {
      code = 'DAILY_REQUEST_BUDGET_EXCEEDED';
      reason = `Daily provider request budget (${this.budget.daily_requests}) is exhausted.`;
    } else if (usage.daily_tokens + estimatedTokens > this.budget.daily_tokens) {
      code = 'DAILY_TOKEN_BUDGET_EXCEEDED';
      reason = `Daily provider token budget (${this.budget.daily_tokens}) would be exceeded.`;
    } else if (missionId && usage.mission_requests >= this.budget.mission_requests) {
      code = 'MISSION_REQUEST_BUDGET_EXCEEDED';
      reason = `Mission provider request budget (${this.budget.mission_requests}) is exhausted.`;
    } else if (
      missionId &&
      usage.mission_tokens + estimatedTokens > this.budget.mission_tokens
    ) {
      code = 'MISSION_TOKEN_BUDGET_EXCEEDED';
      reason = `Mission provider token budget (${this.budget.mission_tokens}) would be exceeded.`;
    }
    return {
      allowed: code === 'BUDGET_AVAILABLE',
      code,
      reason,
      mission_id: missionId,
      limits: { ...this.budget },
      usage,
    };
  }

  listProviders(): ModelProviderRecord[] {
    return [this.localProvider(), ...this.store.listProviders()];
  }

  getProvider(providerId: string): ModelProviderRecord | null {
    if (providerId === 'local_registry') return this.localProvider();
    return this.store.getProvider(providerId);
  }

  getProviderCooldown(provider: ModelProviderRecord): {
    active: boolean;
    until: string | null;
    remaining_ms: number;
    category: ProviderFailureCategory;
  } {
    if (!provider.cooldown_until) {
      return { active: false, until: null, remaining_ms: 0, category: provider.failure_category };
    }
    const untilMs = Date.parse(provider.cooldown_until);
    const remaining = Number.isFinite(untilMs) ? untilMs - this.clock().getTime() : 0;
    return {
      active: remaining > 0,
      until: provider.cooldown_until,
      remaining_ms: Math.max(0, remaining),
      category: provider.failure_category,
    };
  }

  private markProviderFailure(
    provider: ModelProviderRecord,
    category: ProviderFailureCategory,
    retryAfterMs?: number | null,
  ): ModelProviderRecord | null {
    const now = this.clock();
    const cooldownMs = retryAfterMs && retryAfterMs > 0
      ? boundedCooldown(retryAfterMs)
      : providerCooldownMs(category);
    const cooldownUntil = new Date(now.getTime() + cooldownMs).toISOString();
    return this.store.updateProvider({
      providerId: provider.provider_id,
      healthStatus: category === 'unavailable' ? 'offline' : 'degraded',
      failureCategory: category,
      consecutiveFailures: provider.consecutive_failures + 1,
      lastFailureAt: now.toISOString(),
      cooldownUntil,
      lastError: providerFailureMessage(provider, category, cooldownUntil),
      lastCheckedAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
  }

  private markProviderSuccess(provider: ModelProviderRecord): ModelProviderRecord | null {
    if (provider.provider_type === 'local') return provider;
    return this.store.updateProvider({
      providerId: provider.provider_id,
      healthStatus: 'healthy',
      failureCategory: 'none',
      consecutiveFailures: 0,
      lastFailureAt: null,
      cooldownUntil: null,
      lastError: null,
      lastCheckedAt: this.clock().toISOString(),
      updatedAt: this.clock().toISOString(),
    });
  }

  providerStatusSummary(): ProviderStatusSummary {
    const checkedAt = this.clock().toISOString();
    const localModels = this.registry.listModels();
    const providers = this.listProviders();
    const externalProviders = providers.filter((provider) => provider.provider_type !== 'local');
    const activeLocalModel = localModels.find((model) => model.availability === 'available') ?? null;
    const localAvailable = activeLocalModel !== null;
    const cloudAvailable = externalProviders.some(
      (provider) =>
        provider.enabled &&
        provider.health_status === 'healthy' &&
        !this.getProviderCooldown(provider).active,
    );
    const decision = this.route({
      task_id: 'provider_status',
      required_capabilities: ['chat'],
      min_context_length: 0,
      allow_queue: true,
      data_class: 'B',
    });
    const routedExternal = decision.provider?.provider_type !== 'local';
    const anyCooldown = externalProviders.some((provider) => this.getProviderCooldown(provider).active);
    const budget = this.getBudgetStatus(null);
    return {
      active_provider: decision.provider
        ? {
            provider_id: decision.provider.provider_id,
            provider_type: decision.provider.provider_type,
            name: decision.provider.name,
            local: decision.provider.provider_type === 'local',
          }
        : null,
      active_model: decision.model
        ? {
            model_id: decision.model.model_id,
            model_name: decision.model.model_name,
            local: decision.provider?.provider_type === 'local',
          }
        : null,
      local_model_available: localAvailable,
      local_models: localModels.map((model) => ({
        model_id: model.model_id,
        model_name: model.model_name,
        availability: model.availability,
      })),
      cloud_provider_available: cloudAvailable,
      external_transmission_enabled: cloudAvailable,
      fallback_state: routedExternal
        ? decision.decision === 'approval_required'
          ? 'external_approval_required'
          : 'external_owner_approved'
        : localAvailable
          ? 'local_primary'
          : anyCooldown
            ? 'cooldown'
            : 'unavailable',
      budget,
      budget_exhaustion: {
        tejaura_budget_exhausted: !budget.allowed,
        providers_exhausted: externalProviders
          .filter(
            (provider) =>
              provider.failure_category === 'budget_exhausted' ||
              this.getProviderCooldown(provider).active,
          )
          .map((provider) => ({
            provider_id: provider.provider_id,
            name: provider.name,
            failure_category: provider.failure_category,
            cooldown_until: provider.cooldown_until,
            last_failure_at: provider.last_failure_at,
          })),
      },
      providers: providers.map((provider) => ({
        provider_id: provider.provider_id,
        name: provider.name,
        provider_type: provider.provider_type,
        local: provider.provider_type === 'local',
        enabled: provider.enabled,
        health_status: provider.health_status,
        failure_category: provider.failure_category,
        consecutive_failures: provider.consecutive_failures,
        cooldown_until: provider.cooldown_until,
        last_error: provider.last_error,
        model_ids: provider.model_ids,
      })),
      checked_at: checkedAt,
    };
  }

  registerProvider(
    input: RegisterProviderInput,
    ctx: { actor: import('../../../core/policy/index.ts').PolicyActor; correlation_id: string },
  ):
    | { ok: true; provider: ModelProviderRecord }
    | { ok: false; code: string; error: string } {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated owner may register model providers.',
      };
    }
    const name = input.name?.trim();
    if (!name || name.length < 2 || name.length > 120) {
      return {
        ok: false,
        code: 'INVALID_PROVIDER_NAME',
        error: 'Provider name must be 2-120 characters.',
      };
    }
    const endpoint = validateControlledEndpointUrl(input.base_url);
    if (!endpoint.valid || !endpoint.normalized_url) {
      return {
        ok: false,
        code: endpoint.code ?? 'INVALID_PROVIDER_ENDPOINT',
        error: endpoint.error ?? 'Provider endpoint is not permitted.',
      };
    }
    if (
      input.auth_secret_name &&
      !/^[A-Z][A-Z0-9_]{2,127}$/.test(input.auth_secret_name)
    ) {
      return {
        ok: false,
        code: 'INVALID_PROVIDER_SECRET_NAME',
        error:
          'auth_secret_name must be an environment/Secret Vault key name, never a raw credential.',
      };
    }
    const modelIds = Array.from(
      new Set((input.model_ids ?? []).map((id) => id.trim()).filter(Boolean)),
    ).slice(0, 100);
    const metadata: Record<string, ProviderModelMetadata> = {};
    for (const [modelId, raw] of Object.entries(input.model_metadata ?? {})) {
      if (!modelIds.includes(modelId) || !isPlainObject(raw)) continue;
      metadata[modelId] = {
        declared_capabilities: normalizeCapabilities(raw.declared_capabilities),
        verified_capabilities: normalizeCapabilities(raw.verified_capabilities),
        context_length:
          typeof raw.context_length === 'number' && raw.context_length > 0
            ? Math.round(raw.context_length)
            : undefined,
        task_categories: normalizeTaskCategories(raw.task_categories),
        reasoning_level: normalizeCapabilityLevel(raw.reasoning_level),
        coding_level: normalizeCapabilityLevel(raw.coding_level),
        input_modalities: normalizeModalities(raw.input_modalities),
        output_modalities: normalizeModalities(raw.output_modalities),
        max_output_tokens: normalizeNonNegativeNumber(raw.max_output_tokens),
        cost_per_1k_tokens_usd: normalizeNonNegativeNumber(raw.cost_per_1k_tokens_usd),
        limitations: normalizeStringList(raw.limitations),
        verified_at: typeof raw.verified_at === 'string' ? raw.verified_at : undefined,
        model_version: typeof raw.model_version === 'string' ? raw.model_version : undefined,
        latency_p50_ms: normalizeNonNegativeNumber(raw.latency_p50_ms),
        latency_p95_ms: normalizeNonNegativeNumber(raw.latency_p95_ms),
        reliability: normalizeNonNegativeNumber(raw.reliability),
      };
    }
    const nowIso = this.clock().toISOString();
    const provider: ModelProviderRecord = {
      provider_id: `prov_${crypto.randomUUID()}`,
      provider_type: input.provider_type,
      name,
      base_url: endpoint.normalized_url,
      auth_secret_name: input.auth_secret_name ?? null,
      enabled: input.enabled === true,
      health_status: 'unknown',
      declared_capabilities: normalizeCapabilities(input.declared_capabilities),
      verified_capabilities: [],
      model_ids: modelIds,
      model_metadata: metadata,
      latency_ms: null,
      last_checked_at: null,
      last_error: null,
      failure_category: 'none',
      consecutive_failures: 0,
      last_failure_at: null,
      cooldown_until: null,
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const created = this.store.createProvider(provider);
    return { ok: true, provider: created };
  }

  async healthCheck(
    providerId: string,
    timeoutMs = 5_000,
  ): Promise<ProviderHealthReport> {
    const provider = this.getProvider(providerId);
    if (!provider) {
      return {
        provider_id: providerId,
        provider_type: 'custom',
        healthy: false,
        status: 'unknown',
        latency_ms: 0,
        model_count: 0,
        error: 'Provider not found.',
        checked_at: this.clock().toISOString(),
      };
    }
    if (provider.provider_type === 'local') {
      const models = this.registry.listModels();
      const available = models.filter((model) => model.availability === 'available');
      return {
        provider_id: provider.provider_id,
        provider_type: 'local',
        healthy: available.length > 0,
        status: available.length > 0 ? 'healthy' : 'degraded',
        latency_ms: 0,
        model_count: models.length,
        ...(available.length === 0 ? { error: 'No local models are currently available.' } : {}),
        checked_at: this.clock().toISOString(),
      };
    }
    if (!provider.base_url) {
      return {
        provider_id: provider.provider_id,
        provider_type: provider.provider_type,
        healthy: false,
        status: 'offline',
        latency_ms: 0,
        model_count: provider.model_ids.length,
        error: 'Provider has no base URL.',
        checked_at: this.clock().toISOString(),
      };
    }
    const headers = providerHeaders(
      provider.provider_type,
      provider.auth_secret_name,
      this.secretResolver,
    );
    if (headers.error) {
      const updated = this.markProviderFailure(provider, 'authentication');
      return {
        provider_id: provider.provider_id,
        provider_type: provider.provider_type,
        healthy: false,
        status: 'offline',
        latency_ms: 0,
        model_count: provider.model_ids.length,
        error: updated?.last_error ?? headers.error,
        failure_category: 'authentication',
        cooldown_until: updated?.cooldown_until ?? null,
        checked_at: updated?.last_checked_at ?? this.clock().toISOString(),
      };
    }
    const cooldown = this.getProviderCooldown(provider);
    if (cooldown.active) {
      return {
        provider_id: provider.provider_id,
        provider_type: provider.provider_type,
        healthy: false,
        status: provider.health_status === 'offline' ? 'offline' : 'degraded',
        latency_ms: 0,
        model_count: provider.model_ids.length,
        error: providerFailureMessage(
          provider,
          cooldown.category,
          cooldown.until,
        ),
        failure_category: cooldown.category,
        cooldown_until: cooldown.until,
        checked_at: this.clock().toISOString(),
      };
    }
    const apiBase = providerApiBase(provider.provider_type, provider.base_url);
    const url = `${apiBase}/models`;
    const response = await performSafeRuntimeHttpCall({
      method: 'GET',
      url,
      headers: headers.headers,
      timeoutMs,
    });
    const models = this.parseModelIds(provider.provider_type, response.json);
    const healthy = response.ok;
    if (!healthy) {
      const category = classifyProviderFailure(
        response.status,
        response.json,
        response.error,
      );
      const updated = this.markProviderFailure(provider, category);
      return {
        provider_id: provider.provider_id,
        provider_type: provider.provider_type,
        healthy: false,
        status: updated?.health_status ?? 'degraded',
        latency_ms: response.latency_ms,
        model_count: provider.model_ids.length,
        error: updated?.last_error ?? providerFailureMessage(provider, category, updated?.cooldown_until ?? null),
        failure_category: category,
        cooldown_until: updated?.cooldown_until ?? null,
        checked_at: this.clock().toISOString(),
      };
    }
    const updated = this.store.updateProvider({
      providerId: provider.provider_id,
      healthStatus: 'healthy',
      modelIds: models.length > 0 ? models : provider.model_ids,
      latencyMs: response.latency_ms,
      lastCheckedAt: this.clock().toISOString(),
      lastError: null,
      failureCategory: 'none',
      consecutiveFailures: 0,
      lastFailureAt: null,
      cooldownUntil: null,
      updatedAt: this.clock().toISOString(),
    });
    return {
      provider_id: provider.provider_id,
      provider_type: provider.provider_type,
      healthy: true,
      status: 'healthy',
      latency_ms: response.latency_ms,
      model_count: (updated?.model_ids ?? provider.model_ids).length,
      failure_category: 'none',
      cooldown_until: null,
      checked_at: this.clock().toISOString(),
    };
  }

  async verifyModel(
    providerId: string,
    modelId: string,
    timeoutMs = 10_000,
  ): Promise<ProviderVerificationReport> {
    const provider = this.getProvider(providerId);
    if (!provider) {
      return {
        provider_id: providerId,
        model_id: modelId,
        verified: false,
        verified_capabilities: [],
        latency_ms: 0,
        error: 'Provider not found.',
      };
    }
    if (provider.provider_type === 'local') {
      const model = this.registry.listModels().find((item) => item.model_id === modelId);
      if (!model) {
        return {
          provider_id: providerId,
          model_id: modelId,
          verified: false,
          verified_capabilities: [],
          latency_ms: 0,
          error: 'Local model not found.',
        };
      }
      const profile = model.capability_profile?.verified;
      return {
        provider_id: providerId,
        model_id: modelId,
        verified:
          model.compatibility_status === 'verified' && model.availability === 'available',
        verified_capabilities: profile?.capabilities ?? model.capabilities,
        latency_ms: profile?.latency.p50_ms ?? 0,
        ...(model.compatibility_status !== 'verified'
          ? { error: `Model compatibility is "${model.compatibility_status}".` }
          : {}),
      };
    }
    if (!provider.base_url) {
      return {
        provider_id: providerId,
        model_id: modelId,
        verified: false,
        verified_capabilities: [],
        latency_ms: 0,
        error: 'Provider has no base URL.',
      };
    }
    const inference = await this.callExternal(
      provider,
      modelId,
      {
        messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
        max_tokens: 8,
        timeout_ms: timeoutMs,
      },
    );
    if (!inference.ok) {
      return {
        provider_id: providerId,
        model_id: modelId,
        verified: false,
        verified_capabilities: [],
        latency_ms: inference.latency_ms,
        error: inference.error ?? 'Verification inference failed.',
      };
    }
    const metadata = provider.model_metadata[modelId] ?? {};
    const verified = Array.from(
      new Set([
        ...(metadata.verified_capabilities ?? []),
        'chat' as const,
        'text_generation' as const,
      ]),
    );
    const updatedMetadata = {
      ...provider.model_metadata,
      [modelId]: {
        ...metadata,
        verified_capabilities: verified,
        context_length: metadata.context_length,
      },
    };
    this.store.updateProvider({
      providerId,
      verifiedCapabilities: Array.from(
        new Set([...provider.verified_capabilities, ...verified]),
      ),
      modelMetadata: updatedMetadata,
      healthStatus: 'healthy',
      latencyMs: inference.latency_ms,
      lastCheckedAt: this.clock().toISOString(),
      lastError: null,
      updatedAt: this.clock().toISOString(),
    });
    return {
      provider_id: providerId,
      model_id: modelId,
      verified: true,
      verified_capabilities: verified,
      latency_ms: inference.latency_ms,
    };
  }

  route(request: ProviderRoutingRequest): ProviderRouteDecision {
    if (!dataClassAllowsExternal(request.data_class)) {
      const local = this.routeLocal(request);
      if (local.decision === 'routed' || local.decision === 'queued') {
        return { ...local, data_class: request.data_class };
      }
      return {
        ...local,
        data_class: request.data_class,
        code: request.data_class ? 'DATA_CLASS_LOCAL_ONLY' : 'DATA_CLASS_REQUIRED',
        reason: request.data_class
          ? `Data class ${request.data_class} must stay on a local model provider; no local model satisfied the request.`
          : 'A data_class is required before external provider routing; no local model satisfied the request.',
      };
    }
    const preferredExternal =
      request.preferred_provider_id &&
      request.preferred_provider_id !== 'local_registry'
        ? this.store.getProvider(request.preferred_provider_id)
        : null;
    if (!preferredExternal) {
      const local = this.routeLocal(request);
      if (local.decision === 'routed' || local.decision === 'queued') {
        return local;
      }
    }
    const external = this.routeExternal(request);
    if (external.decision !== 'unavailable') return external;
    if (preferredExternal) {
      return {
        ...external,
        code: 'PREFERRED_PROVIDER_UNAVAILABLE',
        reason: `Preferred provider "${preferredExternal.provider_id}" did not satisfy the request.`,
      };
    }
    return external;
  }

  async invoke(
    request: ProviderRoutingRequest,
    inference: ProviderInferenceRequest,
    governance: ProviderGovernanceContext,
  ): Promise<{
    ok: boolean;
    decision: ProviderRouteDecision;
    response?: ProviderInferenceResponse;
    error_code?: string;
    error?: string;
    fallback_attempts: string[];
    fallback_details?: Array<{
      model_id: string;
      code: string | null;
      error: string | null;
      latency_ms: number | null;
    }>;
    owner_intervention_required?: boolean;
  }> {
    const classification = request.data_class
      ? { data_class: request.data_class, reasons: ['explicitly declared by caller'] }
      : classifyData(
          inference.messages
            .map((message) => `${message.role}: ${message.content}`)
            .join('\n'),
        );
    const routedRequest: ProviderRoutingRequest = {
      ...request,
      data_class: classification.data_class,
    };
    const estimatedTokens =
      inference.messages.reduce((total, message) => total + estimateTokens(message.content), 0) +
      Math.max(1, inference.max_tokens ?? 512);
    const budgetStatus = this.getBudgetStatus(
      request.mission_id ?? null,
      estimatedTokens,
    );
    if (!budgetStatus.allowed) {
      return {
        ok: false,
        decision: {
          decision: 'unavailable',
          code: budgetStatus.code,
          reason: budgetStatus.reason,
          provider: null,
          model: null,
          rejected_candidates: [],
          paid_api_fallback_used: false,
        },
        error_code: budgetStatus.code,
        error: budgetStatus.reason,
        fallback_attempts: [],
        fallback_details: [],
      };
    }

    const decision = this.route(routedRequest);
    if (decision.provider && decision.provider.provider_type !== 'local') {
      return this.invokeExternalDecision(
        routedRequest,
        decision,
        inference,
        governance,
        [],
        [],
      );
    }

    const fallbackAttempts: string[] = [];
    const fallbackDetails: Array<{
      model_id: string;
      code: string | null;
      error: string | null;
      latency_ms: number | null;
    }> = [];
    const excluded = [...(request.excluded_model_ids ?? [])];
    let last: ProviderRouteDecision | null =
      decision.decision === 'unavailable' ? decision : null;
    if (decision.decision !== 'unavailable') {
      for (let attempt = 0; attempt < this.maxFallbacks; attempt += 1) {
        const routed = this.routeLocal({ ...routedRequest, excluded_model_ids: excluded });
        if (routed.decision !== 'routed' || !routed.model) {
          last = routed;
          break;
        }
        const local = this.registry.listModels().find(
          (model) => model.model_id === routed.model!.model_id,
        );
        if (!local) {
          excluded.push(routed.model.model_id);
          continue;
        }
        const result = await this.router.routeAndInfer(
          this.toRoutingRequest({ ...routedRequest, excluded_model_ids: excluded }),
          {
            request_id: inference.request_id,
            messages: inference.messages,
            max_tokens: inference.max_tokens,
            temperature: inference.temperature,
            timeout_ms: inference.timeout_ms,
            signal: inference.signal,
          },
          {
            actor: governance.actor,
            declared_scopes: governance.declared_scopes,
            environment: governance.environment,
            approval: governance.approval ?? null,
            system_config: governance.system_config,
            audit_logger: governance.audit_logger,
            correlation_id: governance.correlation_id,
            now: governance.now ?? this.clock(),
          },
        );
        const response = result.response;
        this.store.recordProviderUsage({
          providerId: 'local_registry',
          modelId: routed.model.model_id,
          success: result.ok,
          promptTokens: response?.usage?.prompt_tokens,
          completionTokens: response?.usage?.completion_tokens,
          totalTokens: response?.usage?.total_tokens,
          latencyMs: response?.latency_ms ?? 0,
          usedAt: this.clock().toISOString(),
        });
        this.recordBudget(request, 'local_registry', routed.model.model_id, {
          success: result.ok,
          totalTokens:
            response?.usage?.total_tokens ??
            estimateTokens(response?.output_text ?? '') + estimateTokens(
              inference.messages.map((message) => message.content).join(' '),
            ),
        });
        if (result.ok) {
          return {
            ok: true,
            decision: routed,
            response: {
              ok: true,
              provider_id: 'local_registry',
              provider_type: 'local',
              model_id: routed.model.model_id,
              output_text: response?.output_text ?? '',
              untrusted_model_output: true,
              finish_reason: response?.finish_reason ?? 'stop',
              usage: response?.usage,
              latency_ms: response?.latency_ms ?? 0,
              cancelled: response?.cancelled,
              error_code: response?.error_code,
              error: response?.error,
            },
            fallback_attempts: fallbackAttempts,
            fallback_details: fallbackDetails,
          };
        }
        fallbackDetails.push({
          model_id: routed.model.model_id,
          code: result.error_code ?? null,
          error: result.error ?? null,
          latency_ms: response?.latency_ms ?? null,
        });
        this.lifecycle.recordFallback(routed.model.model_id, this.clock().toISOString());
        fallbackAttempts.push(routed.model.model_id);
        excluded.push(routed.model.model_id);
        last = routed;
      }
    }

    const external = dataClassAllowsExternal(routedRequest.data_class)
      ? this.routeExternal({
          ...routedRequest,
          excluded_model_ids: [...(routedRequest.excluded_model_ids ?? []), ...excluded],
        })
      : null;
    if (external && external.decision !== 'unavailable') {
      return this.invokeExternalDecision(
        routedRequest,
        external,
        inference,
        governance,
        fallbackAttempts,
        fallbackDetails,
      );
    }
    const blockedExternal = !dataClassAllowsExternal(routedRequest.data_class);
    const finalCode = blockedExternal
      ? 'DATA_CLASS_LOCAL_ONLY'
      : fallbackAttempts.length > 0
        ? 'PROVIDER_FALLBACK_EXHAUSTED'
        : last?.code ?? 'NO_ELIGIBLE_LOCAL_MODEL';
    const finalReason = blockedExternal
      ? dataClassBlockedMessage(routedRequest.data_class, 'external providers')
      : fallbackAttempts.length > 0
        ? `Provider fallback exhausted after local models: ${fallbackAttempts.join(', ')}.`
        : last?.reason ?? 'No provider could satisfy the request.';
    const finalDecision: ProviderRouteDecision =
      last && last.decision !== 'unavailable'
        ? { ...last, decision: 'unavailable', code: finalCode, reason: finalReason }
        : last ?? decision;
    return {
      ok: false,
      decision: finalDecision,
      error_code: finalCode,
      error: finalReason,
      fallback_attempts: fallbackAttempts,
      fallback_details: fallbackDetails,
      owner_intervention_required: !blockedExternal,
    };
  }

  private async invokeExternalDecision(
    request: ProviderRoutingRequest,
    decision: ProviderRouteDecision,
    inference: ProviderInferenceRequest,
    governance: ProviderGovernanceContext,
    fallbackAttempts: string[],
    fallbackDetails: Array<{
      model_id: string;
      code: string | null;
      error: string | null;
      latency_ms: number | null;
    }> = [],
  ): Promise<{
    ok: boolean;
    decision: ProviderRouteDecision;
    response?: ProviderInferenceResponse;
    error_code?: string;
    error?: string;
    fallback_attempts: string[];
    fallback_details?: Array<{
      model_id: string;
      code: string | null;
      error: string | null;
      latency_ms: number | null;
    }>;
    owner_intervention_required?: boolean;
  }> {
    if (!decision.provider || !decision.model) {
      return {
        ok: false,
        decision,
        error_code: decision.code,
        error: decision.reason,
        fallback_attempts: fallbackAttempts,
        fallback_details: fallbackDetails,
      };
    }
    if (!dataClassAllowsExternal(request.data_class)) {
      const error = dataClassBlockedMessage(
        request.data_class,
        decision.provider.name,
      );
      return {
        ok: false,
        decision: {
          ...decision,
          decision: 'unavailable',
          code: 'DATA_CLASS_BLOCKED',
          reason: error,
        },
        error_code: 'DATA_CLASS_BLOCKED',
        error,
        fallback_attempts: fallbackAttempts,
        fallback_details: fallbackDetails,
      };
    }
    const policy = evaluatePolicyWithAudit({
      actor: governance.actor,
      action: 'model:invoke_remote',
      resource: {
        id: `provider:${decision.provider.provider_id}:model:${decision.model.model_id}`,
        type: 'model',
      },
      environment: governance.environment,
      declared_scopes: governance.declared_scopes,
      approval: governance.approval ?? null,
      system_config: governance.system_config,
      audit_logger: governance.audit_logger,
      correlation_id: governance.correlation_id,
      now: governance.now ?? this.clock(),
    });
    if (!policy.allowed) {
      return {
        ok: false,
        decision: {
          ...decision,
          decision: policy.decision === 'require_approval' ? 'approval_required' : 'unavailable',
          code: policy.reason_code,
          reason: policy.reason,
        },
        error_code: policy.reason_code,
        error: policy.reason,
        fallback_attempts: fallbackAttempts,
        fallback_details: fallbackDetails,
      };
    }
    governance.audit_logger.logEvent({
      actor_type: governance.actor.type,
      actor_id: governance.actor.id,
      event_type: 'model.external_call.allowed',
      resource_type: 'model',
      resource_id: `provider:${decision.provider.provider_id}:model:${decision.model.model_id}`,
      action: 'model:invoke_remote',
      outcome: 'success',
      correlation_id: governance.correlation_id,
      metadata: {
        provider_id: decision.provider.provider_id,
        model_id: decision.model.model_id,
        data_class: request.data_class ?? null,
      },
    });
    const response = await this.callExternal(
      decision.provider,
      decision.model.model_id,
      inference,
    );
    this.recordUsage(
      request,
      decision.provider.provider_id,
      decision.model.model_id,
      response,
    );
    return {
      ok: response.ok,
      decision:
        response.ok
          ? decision
          : {
              ...decision,
              decision: 'unavailable',
              code: response.error_code ?? 'PROVIDER_INFERENCE_FAILED',
              reason: response.error ?? 'Provider inference failed.',
            },
      response,
      error_code: response.error_code,
      error: response.error,
      fallback_attempts: fallbackAttempts,
      fallback_details: fallbackDetails,
      owner_intervention_required:
        response.failure_category === 'budget_exhausted' ||
        response.failure_category === 'authentication' ||
        response.failure_category === 'authorization',
    };
  }

  getUsage(providerId?: string): ProviderUsageRecord[] {
    return this.store.listProviderUsage(providerId);
  }

  listModelHealth(): Array<{
    model_id: string;
    provider_id: 'local_registry';
    attempts: number;
    successes: number;
    failures: number;
    timeouts: number;
    errors: number;
    success_rate: number | null;
    timeout_rate: number | null;
    error_rate: number | null;
    average_latency_ms: number | null;
    total_tokens: number;
    fallback_count: number;
    circuit_open: boolean;
    last_error: string | null;
    last_success_at: string | null;
    last_failure_at: string | null;
    source: 'lifecycle' | 'provider_usage' | 'none';
  }> {
    const usageByModel = new Map(
      this.store
        .listProviderUsage('local_registry')
        .map((record) => [record.model_id, record]),
    );
    return this.registry.listModels().map((model) => {
      const lifecycle = this.lifecycle.getHealthStats(model.model_id);
      const usage = usageByModel.get(model.model_id);
      if (usage && usage.request_count > lifecycle.attempts) {
        return {
          model_id: model.model_id,
          provider_id: 'local_registry' as const,
          attempts: usage.request_count,
          successes: usage.success_count,
          failures: usage.failure_count,
          timeouts: 0,
          errors: usage.failure_count,
          success_rate: usage.success_count / usage.request_count,
          timeout_rate: null,
          error_rate: usage.failure_count / usage.request_count,
          average_latency_ms:
            usage.request_count > 0 ? usage.latency_ms_total / usage.request_count : null,
          total_tokens: usage.total_tokens,
          fallback_count: lifecycle.fallback_count,
          circuit_open: lifecycle.circuit_open,
          last_error: lifecycle.last_error,
          last_success_at:
            usage.success_count > 0 ? usage.last_used_at : lifecycle.last_success_at,
          last_failure_at: null,
          source: 'provider_usage' as const,
        };
      }
      return {
        model_id: model.model_id,
        provider_id: 'local_registry' as const,
        attempts: lifecycle.attempts,
        successes: lifecycle.successes,
        failures: lifecycle.failures,
        timeouts: lifecycle.timeouts,
        errors: lifecycle.errors,
        success_rate: lifecycle.success_rate,
        timeout_rate: lifecycle.timeout_rate,
        error_rate: lifecycle.error_rate,
        average_latency_ms: lifecycle.average_latency_ms,
        total_tokens: lifecycle.total_tokens,
        fallback_count: lifecycle.fallback_count,
        circuit_open: lifecycle.circuit_open,
        last_error: lifecycle.last_error,
        last_success_at: lifecycle.last_success_at,
        last_failure_at: lifecycle.last_failure_at,
        source: lifecycle.attempts > 0 ? ('lifecycle' as const) : ('none' as const),
      };
    });
  }

  private localProvider(): ModelProviderRecord {
    const models = this.registry.listModels();
    const capabilities = Array.from(
      new Set(models.flatMap((model) => model.capabilities)),
    );
    const verifiedCapabilities = Array.from(
      new Set(
        models.flatMap((model) =>
          model.compatibility_status === 'verified'
            ? model.capability_profile?.verified?.capabilities ?? model.capabilities
            : [],
        ),
      ),
    );
    const nowIso = this.clock().toISOString();
    return {
      provider_id: 'local_registry',
      provider_type: 'local',
      name: 'Owner Local Model Registry',
      base_url: null,
      auth_secret_name: null,
      enabled: true,
      health_status: models.some((model) => model.availability === 'available')
        ? 'healthy'
        : 'degraded',
      declared_capabilities: capabilities,
      verified_capabilities: verifiedCapabilities,
      model_ids: models.map((model) => model.model_id),
      model_metadata: {},
      latency_ms: null,
      last_checked_at: nowIso,
      last_error: null,
      failure_category: 'none',
      consecutive_failures: 0,
      last_failure_at: null,
      cooldown_until: null,
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
  }

  private routeLocal(request: ProviderRoutingRequest): ProviderRouteDecision {
    const decision = this.router.route(this.toRoutingRequest(request));
    const rejected = decision.rejected_candidates.map((candidate) => ({
      provider_id: 'local_registry',
      model_id: candidate.model_id,
      code: candidate.code,
      reason: candidate.reason,
    }));
    if (decision.decision === 'unavailable' || !decision.selected_model) {
      return {
        decision: 'unavailable',
        code: decision.code,
        reason: decision.reason,
        provider: null,
        model: null,
        rejected_candidates: rejected,
        paid_api_fallback_used: false,
      };
    }
    const model = this.localDescriptor(decision.selected_model);
    return {
      decision: decision.decision === 'queued' ? 'queued' : 'routed',
      code: decision.code,
      reason: decision.reason,
      provider: this.localProvider(),
      model,
      rejected_candidates: rejected,
      paid_api_fallback_used: false,
      performance_tiebreaker: decision.performance_tiebreaker ?? null,
      decision_trace: decision.decision_trace,
    };
  }

  private routeExternal(request: ProviderRoutingRequest): ProviderRouteDecision {
    const rejected: ProviderRouteDecision['rejected_candidates'] = [];
    const providers = this.store.listProviders().filter((provider) => {
      if (!provider.enabled) {
        rejected.push({
          provider_id: provider.provider_id,
          model_id: '',
          code: 'PROVIDER_DISABLED',
          reason: 'Provider is disabled.',
        });
        return false;
      }
      const cooldown = this.getProviderCooldown(provider);
      if (cooldown.active) {
        rejected.push({
          provider_id: provider.provider_id,
          model_id: '',
          code: 'PROVIDER_COOLDOWN_ACTIVE',
          reason: `Provider is cooling down after ${cooldown.category} until ${cooldown.until}.`,
        });
        return false;
      }
      if (provider.health_status !== 'healthy') {
        rejected.push({
          provider_id: provider.provider_id,
          model_id: '',
          code: 'PROVIDER_NOT_HEALTHY',
          reason: `Provider health is "${provider.health_status}".`,
        });
        return false;
      }
      return true;
    });
    const preferredProviderId = request.preferred_provider_id;
    const preferredModelId = request.preferred_model_id;
    const candidates: Array<{
      provider: ModelProviderRecord;
      model: ProviderModelDescriptor;
      score: number;
    }> = [];
    for (const provider of providers) {
      for (const modelId of provider.model_ids) {
        const metadata = provider.model_metadata[modelId] ?? {};
        const capabilities = metadata.verified_capabilities ?? provider.verified_capabilities;
        const missing = request.required_capabilities.filter(
          (capability) => !capabilities.includes(capability),
        );
        if (missing.length > 0) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'CAPABILITY_NOT_VERIFIED',
            reason: `Unverified or missing capabilities: ${missing.join(', ')}.`,
          });
          continue;
        }
        const contextLength = metadata.context_length ?? 0;
        if (contextLength < request.min_context_length) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'CONTEXT_LENGTH_UNVERIFIED',
            reason: `Verified context length (${contextLength}) is below required ${request.min_context_length}.`,
          });
          continue;
        }
        if (request.excluded_model_ids?.includes(modelId)) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'MODEL_EXCLUDED',
            reason: 'Model was excluded after a prior fallback failure.',
          });
          continue;
        }
        if (request.require_verified_profile === true && !metadata.verified_at) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'VERIFIED_PROFILE_REQUIRED',
            reason: 'Task requires a verified capability profile, but the provider model has none.',
          });
          continue;
        }
        if (
          request.task_category &&
          !(metadata.task_categories ?? []).includes(request.task_category)
        ) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'TASK_CATEGORY_UNVERIFIED',
            reason: `Task category "${request.task_category}" is not verified for this provider model.`,
          });
          continue;
        }
        if (request.min_reasoning_level) {
          if (!metadata.reasoning_level) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'REASONING_LEVEL_UNVERIFIED',
              reason: 'Minimum reasoning level requires a verified provider profile.',
            });
            continue;
          }
          if (
            CAPABILITY_LEVEL_RANK[metadata.reasoning_level] <
            CAPABILITY_LEVEL_RANK[request.min_reasoning_level]
          ) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'REASONING_LEVEL_INSUFFICIENT',
              reason: `Verified reasoning level "${metadata.reasoning_level}" is below required "${request.min_reasoning_level}".`,
            });
            continue;
          }
        }
        if (request.min_coding_level) {
          if (!metadata.coding_level) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'CODING_LEVEL_UNVERIFIED',
              reason: 'Minimum coding level requires a verified provider profile.',
            });
            continue;
          }
          if (
            CAPABILITY_LEVEL_RANK[metadata.coding_level] <
            CAPABILITY_LEVEL_RANK[request.min_coding_level]
          ) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'CODING_LEVEL_INSUFFICIENT',
              reason: `Verified coding level "${metadata.coding_level}" is below required "${request.min_coding_level}".`,
            });
            continue;
          }
        }
        if (
          (request.required_input_modalities ?? []).some(
            (modality) => !(metadata.input_modalities ?? []).includes(modality),
          )
        ) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'INPUT_MODALITY_UNVERIFIED',
            reason: 'Required input modalities are not verified for this provider model.',
          });
          continue;
        }
        if (
          (request.required_output_modalities ?? []).some(
            (modality) => !(metadata.output_modalities ?? []).includes(modality),
          )
        ) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'OUTPUT_MODALITY_UNVERIFIED',
            reason: 'Required output modalities are not verified for this provider model.',
          });
          continue;
        }
        if (
          request.min_output_tokens !== undefined &&
          (metadata.max_output_tokens === undefined ||
            metadata.max_output_tokens < request.min_output_tokens)
        ) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'OUTPUT_LIMIT_UNVERIFIED',
            reason: 'Required output size is not verified for this provider model.',
          });
          continue;
        }
        if (
          request.max_cost_per_1k_tokens_usd !== undefined &&
          (metadata.cost_per_1k_tokens_usd ?? 0) > request.max_cost_per_1k_tokens_usd
        ) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'COST_BUDGET_EXCEEDED',
            reason: `Provider model cost exceeds the task budget (${request.max_cost_per_1k_tokens_usd} USD/1k tokens).`,
          });
          continue;
        }

        if (request.max_timeout_rate !== undefined) {
          rejected.push({
            provider_id: provider.provider_id,
            model_id: modelId,
            code: 'TIMEOUT_RATE_UNVERIFIED',
            reason: 'Provider usage does not record a verified timeout rate.',
          });
          continue;
        }

        const usage = this.store
          .listProviderUsage(provider.provider_id)
          .find((record) => record.model_id === modelId);
        const observedReliability =
          usage && usage.request_count > 0
            ? usage.success_count / usage.request_count
            : null;
        const reliability = observedReliability ?? metadata.reliability ?? null;
        if (request.min_reliability !== undefined) {
          if (reliability === null) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'RELIABILITY_UNVERIFIED',
              reason: 'Task requires a reliability floor, but no provider observations exist.',
            });
            continue;
          }
          if (reliability < request.min_reliability) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'RELIABILITY_BELOW_MINIMUM',
              reason: `Observed provider reliability ${reliability.toFixed(3)} is below required ${request.min_reliability}.`,
            });
            continue;
          }
        }
        if (request.max_error_rate !== undefined) {
          if (!usage || usage.request_count === 0) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'HEALTH_UNVERIFIED',
              reason: 'Task requires a provider health bound, but no observations exist.',
            });
            continue;
          }
          const errorRate = usage.failure_count / usage.request_count;
          if (
            request.max_error_rate !== undefined &&
            errorRate > request.max_error_rate
          ) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'ERROR_RATE_EXCEEDED',
              reason: `Observed provider error rate ${errorRate.toFixed(3)} exceeds ${request.max_error_rate}.`,
            });
            continue;
          }
        }

        const observedLatency =
          metadata.latency_p50_ms ??
          (usage && usage.request_count > 0
            ? usage.latency_ms_total / usage.request_count
            : provider.latency_ms);
        if (request.max_latency_ms !== undefined) {
          if (observedLatency === null) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'LATENCY_UNVERIFIED',
              reason: 'Task requires a latency bound, but no provider latency observation exists.',
            });
            continue;
          }
          if (observedLatency > request.max_latency_ms) {
            rejected.push({
              provider_id: provider.provider_id,
              model_id: modelId,
              code: 'LATENCY_BUDGET_EXCEEDED',
              reason: `Observed provider latency ${Math.round(observedLatency)} ms exceeds ${request.max_latency_ms} ms.`,
            });
            continue;
          }
        }

        let score = 0;
        if (preferredProviderId === provider.provider_id) score += 10_000;
        if (preferredModelId === modelId) score += 20_000;
        if (provider.latency_ms !== null) score -= provider.latency_ms;
        if (request.task_category && (metadata.task_categories ?? []).includes(request.task_category)) {
          score += 600;
        }
        if (request.min_reasoning_level && metadata.reasoning_level) {
          score += CAPABILITY_LEVEL_RANK[metadata.reasoning_level] * 80;
        }
        if (request.min_coding_level && metadata.coding_level) {
          score += CAPABILITY_LEVEL_RANK[metadata.coding_level] * 80;
        }
        if (reliability !== null) score += Math.round(reliability * 300);
        if (observedLatency !== null) score -= Math.min(observedLatency, 60_000) * 0.02;
        if ((metadata.cost_per_1k_tokens_usd ?? 0) > 0) {
          score -= (metadata.cost_per_1k_tokens_usd ?? 0) * 10;
        }
        candidates.push({
          provider,
          model: {
            provider_id: provider.provider_id,
            provider_type: provider.provider_type,
            model_id: modelId,
            model_name: modelId,
            capabilities,
            verified_capabilities: capabilities,
            compatibility_status: 'verified',
            context_length: contextLength,
            latency_ms: provider.latency_ms,
            availability: provider.health_status,
            task_categories: metadata.task_categories,
            reasoning_level: metadata.reasoning_level,
            coding_level: metadata.coding_level,
            input_modalities: metadata.input_modalities,
            output_modalities: metadata.output_modalities,
            max_output_tokens: metadata.max_output_tokens,
            cost_per_1k_tokens_usd: metadata.cost_per_1k_tokens_usd,
            limitations: metadata.limitations,
            verified_at: metadata.verified_at,
            model_version: metadata.model_version,
            latency_p50_ms: metadata.latency_p50_ms ?? null,
            latency_p95_ms: metadata.latency_p95_ms ?? null,
            reliability,
          },
          score,
        });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best) {
      return {
        decision: 'unavailable',
        code: 'NO_ELIGIBLE_PROVIDER',
        reason:
          'No enabled, healthy, capability-verified provider satisfied the request.',
        provider: null,
        model: null,
        rejected_candidates: rejected,
        paid_api_fallback_used: false,
      };
    }
    return {
      decision: 'approval_required',
      code: 'REMOTE_PROVIDER_APPROVAL_REQUIRED',
      reason: `Provider "${best.provider.name}" can serve the request but remote model invocation requires explicit owner approval.`,
      provider: best.provider,
      model: best.model,
      rejected_candidates: rejected,
      paid_api_fallback_used: false,
    };
  }

  private localDescriptor(model: LocalModelEntry): ProviderModelDescriptor {
    const profile = model.capability_profile?.verified;
    return {
      provider_id: 'local_registry',
      provider_type: 'local',
      model_id: model.model_id,
      model_name: model.model_name,
      capabilities: model.capabilities,
      verified_capabilities:
        model.compatibility_status === 'verified'
          ? profile?.capabilities ?? model.capabilities
          : [],
      compatibility_status: model.compatibility_status,
      context_length: profile?.context_length ?? model.context_length,
      latency_ms: profile?.latency.p50_ms ?? null,
      availability: model.availability,
      local_model_id: model.model_id,
      task_categories: profile?.task_categories,
      reasoning_level: profile?.reasoning_level,
      coding_level: profile?.coding_level,
      input_modalities: profile?.input_modalities,
      output_modalities: profile?.output_modalities,
      max_output_tokens: profile?.max_output_tokens,
      cost_per_1k_tokens_usd: profile?.cost_per_1k_tokens_usd,
      limitations: profile?.limitations,
      verified_at: profile?.verified_at,
      model_version: model.model_version,
      latency_p50_ms: profile?.latency.p50_ms ?? null,
      latency_p95_ms: profile?.latency.p95_ms ?? null,
      reliability: profile?.reliability.success_rate ?? null,
    };
  }

  private toRoutingRequest(request: ProviderRoutingRequest): RoutingRequest {
    return {
      task_id: request.task_id,
      required_capabilities: request.required_capabilities,
      min_context_length: request.min_context_length,
      priority: request.priority ?? 'normal',
      task_type: request.task_type,
      task_category: request.task_category,
      min_reasoning_level: request.min_reasoning_level,
      min_coding_level: request.min_coding_level,
      min_reliability: request.min_reliability,
      max_timeout_rate: request.max_timeout_rate,
      max_error_rate: request.max_error_rate,
      max_latency_ms: request.max_latency_ms,
      max_cost_per_1k_tokens_usd: request.max_cost_per_1k_tokens_usd,
      min_output_tokens: request.min_output_tokens,
      required_input_modalities: request.required_input_modalities,
      required_output_modalities: request.required_output_modalities,
      require_verified_profile: request.require_verified_profile,
      owner_id: request.owner_id,
      preferred_model_id: request.preferred_model_id,
      max_ram_mb: request.max_ram_mb,
      max_vram_mb: request.max_vram_mb,
      allow_queue: request.allow_queue,
      excluded_model_ids: request.excluded_model_ids,
    };
  }

  private async callExternal(
    provider: ModelProviderRecord,
    modelId: string,
    request: ProviderInferenceRequest,
  ): Promise<ProviderInferenceResponse> {
    if (!provider.base_url) {
      return {
        ok: false,
        provider_id: provider.provider_id,
        provider_type: provider.provider_type,
        model_id: modelId,
        output_text: '',
        untrusted_model_output: true,
        finish_reason: 'error',
        latency_ms: 0,
        error_code: 'PROVIDER_ENDPOINT_MISSING',
        error: 'Provider has no base URL.',
      };
    }
    const headers = providerHeaders(
      provider.provider_type,
      provider.auth_secret_name,
      this.secretResolver,
    );
    if (headers.error) {
      const updated = this.markProviderFailure(provider, 'authentication');
      return {
        ok: false,
        provider_id: provider.provider_id,
        provider_type: provider.provider_type,
        model_id: modelId,
        output_text: '',
        untrusted_model_output: true,
        finish_reason: 'error',
        latency_ms: 0,
        error_code: 'PROVIDER_SECRET_NOT_CONFIGURED',
        error: updated?.last_error ?? headers.error,
        failure_category: 'authentication',
        cooldown_until: updated?.cooldown_until ?? null,
      };
    }
    const apiBase = providerApiBase(provider.provider_type, provider.base_url);
    const isGemini = provider.provider_type === 'gemini';
    const url = isGemini
      ? `${apiBase}/models/${encodeURIComponent(modelId)}:generateContent`
      : `${apiBase}/chat/completions`;
    const body = isGemini
      ? {
          contents: request.messages.map((message) => ({
            role: message.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: message.content }],
          })),
          generationConfig: {
            maxOutputTokens: request.max_tokens ?? 256,
            ...(request.temperature !== undefined
              ? { temperature: request.temperature }
              : {}),
          },
        }
      : {
          model: modelId,
          messages: request.messages,
          stream: false,
          ...(request.max_tokens !== undefined ? { max_tokens: request.max_tokens } : {}),
          ...(request.temperature !== undefined
            ? { temperature: request.temperature }
            : {}),
        };
    const response = await performSafeRuntimeHttpCall({
      method: 'POST',
      url,
      body,
      headers: headers.headers,
      timeoutMs: request.timeout_ms ?? 30_000,
      signal: request.signal,
    });
    if (!response.ok) {
      const category = classifyProviderFailure(
        response.status,
        response.json,
        response.error,
      );
      const updated = this.markProviderFailure(provider, category);
      const errorCode =
        category === 'budget_exhausted'
          ? 'PROVIDER_BUDGET_EXHAUSTED'
          : category === 'authentication'
            ? 'PROVIDER_AUTHENTICATION_FAILED'
            : category === 'authorization'
              ? 'PROVIDER_AUTHORIZATION_FAILED'
              : category === 'rate_limited'
                ? 'PROVIDER_RATE_LIMITED'
                : category === 'unavailable'
                  ? 'PROVIDER_UNAVAILABLE'
                  : category === 'invalid_request'
                    ? 'PROVIDER_INVALID_REQUEST'
                    : 'PROVIDER_INFERENCE_FAILED';
      return {
        ok: false,
        provider_id: provider.provider_id,
        provider_type: provider.provider_type,
        model_id: modelId,
        output_text: '',
        untrusted_model_output: true,
        finish_reason: 'error',
        latency_ms: response.latency_ms,
        cancelled: response.cancelled,
        error_code: errorCode,
        error:
          updated?.last_error ??
          providerFailureMessage(provider, category, updated?.cooldown_until ?? null, response.error),
        http_status: response.status,
        failure_category: category,
        cooldown_until: updated?.cooldown_until ?? null,
      };
    }
    this.markProviderSuccess(provider);
    const output = isGemini
      ? extractGeminiText(response.json)
      : extractOpenAiText(response.json);
    return {
      ok: true,
      provider_id: provider.provider_id,
      provider_type: provider.provider_type,
      model_id: modelId,
      output_text: output,
      untrusted_model_output: true,
      finish_reason: 'stop',
      latency_ms: response.latency_ms,
      http_status: response.status,
      failure_category: 'none',
    };
  }

  private parseModelIds(providerType: string, json: unknown): string[] {
    if (!isPlainObject(json)) return [];
    if (providerType === 'gemini') {
      const models = Array.isArray(json.models) ? json.models : [];
      return models
        .map((model) =>
          isPlainObject(model) && typeof model.name === 'string'
            ? model.name.replace(/^models\//, '')
            : '',
        )
        .filter(Boolean);
    }
    const data = Array.isArray(json.data) ? json.data : [];
    return data
      .map((model) =>
        isPlainObject(model) && typeof model.id === 'string' ? model.id : '',
      )
      .filter(Boolean);
  }

  private recordUsage(
    request: ProviderRoutingRequest,
    providerId: string,
    modelId: string,
    response: ProviderInferenceResponse,
  ): void {
    this.store.recordProviderUsage({
      providerId,
      modelId,
      success: response.ok,
      promptTokens: response.usage?.prompt_tokens,
      completionTokens: response.usage?.completion_tokens,
      totalTokens: response.usage?.total_tokens,
      latencyMs: response.latency_ms,
      usedAt: this.clock().toISOString(),
    });
    this.recordBudget(request, providerId, modelId, {
      success: response.ok,
      totalTokens:
        response.usage?.total_tokens ?? estimateTokens(response.output_text),
    });
  }

  private recordBudget(
    request: ProviderRoutingRequest,
    providerId: string,
    modelId: string,
    result: { success: boolean; totalTokens: number },
  ): void {
    this.store.recordProviderBudgetEvent({
      missionId: request.mission_id ?? null,
      taskId: request.task_id,
      providerId,
      modelId,
      totalTokens: Math.max(0, Math.round(result.totalTokens)),
      success: result.success,
      createdAt: this.clock().toISOString(),
    });
  }
}
