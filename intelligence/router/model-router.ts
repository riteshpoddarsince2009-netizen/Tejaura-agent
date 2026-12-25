import { evaluatePolicyWithAudit } from '../../core/policy/index.ts';
import type { ComputeNode, HardwareManager } from '../hardware/index.ts';
import type {
  LifecyclePolicyContext,
  ModelLifecycleManager,
} from '../lifecycle/index.ts';
import {
  CAPABILITY_LEVEL_RANK,
  meetsCapabilityLevel,
  type CapabilityLevel,
  type ModelTaskCategory,
} from '../model-registry/model-capability-types.ts';
import type {
  LocalModelEntry,
  LocalModelRegistry,
} from '../model-registry/local-model-registry.ts';
import {
  PRIMARY_LOCAL_RUNTIME,
  type ModelCapability,
  type ModelModality,
  type RuntimeInferenceRequest,
  type RuntimeManager,
} from '../runtime/index.ts';
import type {
  RejectedCandidate,
  RoutedInferenceResult,
  RoutingDecision,
  RoutingDecisionTrace,
  RoutingFactor,
  RoutingRequest,
} from './router-types.ts';

interface EffectiveCapabilityProfile {
  source: 'verified_profile' | 'legacy_registry';
  capabilities: ModelCapability[];
  task_categories: ModelTaskCategory[];
  reasoning_level: CapabilityLevel;
  coding_level: CapabilityLevel;
  input_modalities: ModelModality[];
  output_modalities: ModelModality[];
  context_length: number;
  max_output_tokens: number | null;
  cost_per_1k_tokens_usd: number;
  limitations: string[];
  verified_at: string | null;
  latency_p50_ms: number | null;
  latency_p95_ms: number | null;
  reliability: number | null;
  reliability_sample_size: number;
}

interface ObservedHealth {
  attempts: number;
  success_rate: number | null;
  timeout_rate: number | null;
  error_rate: number | null;
  average_latency_ms: number | null;
}

interface ScoredCandidate {
  model: LocalModelEntry;
  node: ComputeNode;
  score: number;
  hasImmediateCapacity: boolean;
  performanceScore: number | null;
  performanceSampleSize: number | null;
  factors: RoutingFactor[];
  profile: EffectiveCapabilityProfile;
}

export interface ModelPerformanceTieBreaker {
  score: number;
  sample_size: number;
}

export interface ObservedModelHealthProvider {
  (modelId: string): ObservedHealth | null;
}

export class ModelRouter {
  private readonly registry: LocalModelRegistry;
  private readonly hardware: HardwareManager;
  private readonly lifecycle: ModelLifecycleManager;
  private readonly runtime: RuntimeManager;
  private readonly performance?: (input: {
    modelId: string;
    taskType?: string;
    ownerId?: string;
  }) => ModelPerformanceTieBreaker | null;
  private observedHealth?: ObservedModelHealthProvider;

  constructor(deps: {
    registry: LocalModelRegistry;
    hardware: HardwareManager;
    lifecycle: ModelLifecycleManager;
    runtime: RuntimeManager;
    performance?: (input: {
      modelId: string;
      taskType?: string;
      ownerId?: string;
    }) => ModelPerformanceTieBreaker | null;
    observedHealth?: ObservedModelHealthProvider;
  }) {
    this.registry = deps.registry;
    this.hardware = deps.hardware;
    this.lifecycle = deps.lifecycle;
    this.runtime = deps.runtime;
    this.performance = deps.performance;
    this.observedHealth = deps.observedHealth;
  }

  setObservedHealthProvider(provider: ObservedModelHealthProvider | undefined): void {
    this.observedHealth = provider;
  }

  /**
   * Deterministically selects a self-hosted local model.
   * Never falls back to paid third-party AI APIs.
   */
  route(request: RoutingRequest): RoutingDecision {
    const trace = this.baseTrace(request);
    const models = this.registry.listModels();
    if (models.length === 0) {
      return this.unavailable(
        'NO_MODELS_REGISTERED',
        'No self-hosted local models are registered in LocalModelRegistry. Paid third-party API fallback is disabled.',
        [],
        trace,
      );
    }

    const rejected: RejectedCandidate[] = [];
    const eligible: ScoredCandidate[] = [];
    const excluded = new Set(request.excluded_model_ids ?? []);

    for (const model of models) {
      const profile = this.effectiveProfile(model);
      const health = this.healthFor(model.model_id);
      const reject = (code: string, reason: string): void => {
        rejected.push({ model_id: model.model_id, code, reason });
        trace.considered.push({
          model_id: model.model_id,
          eligible: false,
          score: null,
          code,
          reason,
          profile_source: profile.source,
          factors: [],
        });
      };

      if (excluded.has(model.model_id)) {
        reject('MODEL_EXCLUDED', 'Model was excluded after a prior fallback failure.');
        continue;
      }
      if (!model.enabled) {
        reject('MODEL_DISABLED', 'Model is disabled.');
        continue;
      }
      if (model.compatibility_status !== 'verified') {
        reject(
          model.compatibility_status === 'unsupported'
            ? 'MODEL_COMPATIBILITY_UNSUPPORTED'
            : 'MODEL_COMPATIBILITY_UNTESTED',
          `Model compatibility_status is "${model.compatibility_status}" (only "verified" models are permitted).`,
        );
        continue;
      }
      if (request.require_verified_profile === true && profile.source !== 'verified_profile') {
        reject(
          'VERIFIED_PROFILE_REQUIRED',
          'Task requires a separate experimentally verified capability profile, but this model has only a legacy registry entry.',
        );
        continue;
      }
      if (
        model.modality !== 'text' ||
        (model.runtime_type === 'airllm' &&
          (request.required_capabilities.includes('vision') ||
            model.capabilities.includes('vision')))
      ) {
        reject(
          'UNSUPPORTED_AIRLLM_MODALITY',
          `Model modality "${model.modality}" or capability lacks a verified execution path.`,
        );
        continue;
      }
      if (!model.controlled_runtime_endpoint) {
        reject('NO_RUNTIME_ENDPOINT', 'Model has no controlled_runtime_endpoint configured.');
        continue;
      }

      const breaker = this.lifecycle.getBreakerState(model.model_id);
      if (breaker.circuit_open) {
        reject(
          'CIRCUIT_OPEN',
          `Circuit breaker is open (${breaker.last_error ?? 'runtime failure'}).`,
        );
        continue;
      }
      if (model.availability !== 'available') {
        reject('MODEL_UNAVAILABLE', `Model availability is "${model.availability}".`);
        continue;
      }

      const missingCaps = request.required_capabilities.filter(
        (cap) => !profile.capabilities.includes(cap),
      );
      if (missingCaps.length > 0) {
        reject('CAPABILITY_MISMATCH', `Missing required capabilities: ${missingCaps.join(', ')}.`);
        continue;
      }

      if (request.task_category) {
        if (profile.source !== 'verified_profile') {
          reject(
            'TASK_CATEGORY_UNVERIFIED',
            `Task category "${request.task_category}" requires an experimentally verified capability profile.`,
          );
          continue;
        }
        if (!profile.task_categories.includes(request.task_category)) {
          reject(
            'TASK_CATEGORY_MISMATCH',
            `Model is not verified for task category "${request.task_category}".`,
          );
          continue;
        }
      }

      if (request.min_reasoning_level) {
        if (profile.source !== 'verified_profile') {
          reject(
            'REASONING_LEVEL_UNVERIFIED',
            'Minimum reasoning level requires an experimentally verified capability profile.',
          );
          continue;
        }
        if (!meetsCapabilityLevel(profile.reasoning_level, request.min_reasoning_level)) {
          reject(
            'REASONING_LEVEL_INSUFFICIENT',
            `Verified reasoning level "${profile.reasoning_level}" is below required "${request.min_reasoning_level}".`,
          );
          continue;
        }
      }

      if (request.min_coding_level) {
        if (profile.source !== 'verified_profile') {
          reject(
            'CODING_LEVEL_UNVERIFIED',
            'Minimum coding level requires an experimentally verified capability profile.',
          );
          continue;
        }
        if (!meetsCapabilityLevel(profile.coding_level, request.min_coding_level)) {
          reject(
            'CODING_LEVEL_INSUFFICIENT',
            `Verified coding level "${profile.coding_level}" is below required "${request.min_coding_level}".`,
          );
          continue;
        }
      }

      const requiredInputModalities = request.required_input_modalities ?? [];
      if (!requiredInputModalities.every((modality) => profile.input_modalities.includes(modality))) {
        reject(
          'INPUT_MODALITY_MISMATCH',
          `Model does not verify required input modalities: ${requiredInputModalities.join(', ')}.`,
        );
        continue;
      }
      const requiredOutputModalities = request.required_output_modalities ?? [];
      if (!requiredOutputModalities.every((modality) => profile.output_modalities.includes(modality))) {
        reject(
          'OUTPUT_MODALITY_MISMATCH',
          `Model does not verify required output modalities: ${requiredOutputModalities.join(', ')}.`,
        );
        continue;
      }

      if (profile.context_length < request.min_context_length) {
        reject(
          'CONTEXT_LENGTH_INSUFFICIENT',
          `Model context_length (${profile.context_length}) is below required ${request.min_context_length}.`,
        );
        continue;
      }

      if (request.min_output_tokens !== undefined) {
        if (profile.max_output_tokens === null) {
          reject(
            'OUTPUT_LIMIT_UNVERIFIED',
            'Task requires a minimum output size, but the model has no verified max_output_tokens.',
          );
          continue;
        }
        if (profile.max_output_tokens < request.min_output_tokens) {
          reject(
            'OUTPUT_LIMIT_INSUFFICIENT',
            `Verified max_output_tokens (${profile.max_output_tokens}) is below required ${request.min_output_tokens}.`,
          );
          continue;
        }
      }

      if (
        request.max_cost_per_1k_tokens_usd !== undefined &&
        profile.cost_per_1k_tokens_usd > request.max_cost_per_1k_tokens_usd
      ) {
        reject(
          'COST_BUDGET_EXCEEDED',
          `Model cost (${profile.cost_per_1k_tokens_usd} USD/1k tokens) exceeds the task budget (${request.max_cost_per_1k_tokens_usd}).`,
        );
        continue;
      }

      const reliability =
        health.attempts > 0 ? health.success_rate : profile.reliability;
      if (request.min_reliability !== undefined) {
        if (reliability === null) {
          reject(
            'RELIABILITY_UNVERIFIED',
            'Task requires a reliability floor, but the model has no observed or verified reliability sample.',
          );
          continue;
        }
        if (reliability < request.min_reliability) {
          reject(
            'RELIABILITY_BELOW_MINIMUM',
            `Observed reliability ${reliability.toFixed(3)} is below required ${request.min_reliability}.`,
          );
          continue;
        }
      }

      if (request.max_timeout_rate !== undefined) {
        if (health.attempts === 0 || health.timeout_rate === null) {
          reject('HEALTH_UNVERIFIED', 'Task requires a timeout-rate bound, but no observations exist.');
          continue;
        }
        if (health.timeout_rate > request.max_timeout_rate) {
          reject(
            'TIMEOUT_RATE_EXCEEDED',
            `Observed timeout rate ${health.timeout_rate.toFixed(3)} exceeds ${request.max_timeout_rate}.`,
          );
          continue;
        }
      }
      if (request.max_error_rate !== undefined) {
        if (health.attempts === 0 || health.error_rate === null) {
          reject('HEALTH_UNVERIFIED', 'Task requires an error-rate bound, but no observations exist.');
          continue;
        }
        if (health.error_rate > request.max_error_rate) {
          reject(
            'ERROR_RATE_EXCEEDED',
            `Observed error rate ${health.error_rate.toFixed(3)} exceeds ${request.max_error_rate}.`,
          );
          continue;
        }
      }

      const observedLatency = health.average_latency_ms ?? profile.latency_p50_ms;
      if (request.max_latency_ms !== undefined) {
        if (observedLatency === null) {
          reject(
            'LATENCY_UNVERIFIED',
            'Task requires a latency bound, but the model has no observed or verified latency sample.',
          );
          continue;
        }
        if (observedLatency > request.max_latency_ms) {
          reject(
            'LATENCY_BUDGET_EXCEEDED',
            `Observed latency ${Math.round(observedLatency)} ms exceeds ${request.max_latency_ms} ms.`,
          );
          continue;
        }
      }

      if (
        request.max_ram_mb !== undefined &&
        model.hardware_requirements.min_ram_mb > request.max_ram_mb
      ) {
        reject(
          'MEMORY_BUDGET_EXCEEDED',
          `Model requires ${model.hardware_requirements.min_ram_mb} MB RAM (budget max ${request.max_ram_mb} MB).`,
        );
        continue;
      }
      if (
        request.max_vram_mb !== undefined &&
        model.hardware_requirements.min_vram_mb > request.max_vram_mb
      ) {
        reject(
          'VRAM_BUDGET_EXCEEDED',
          `Model requires ${model.hardware_requirements.min_vram_mb} MB VRAM (budget max ${request.max_vram_mb} MB).`,
        );
        continue;
      }

      const hwCheck = this.hardware.findBestCompatibleNode(model);
      if (!hwCheck.fit.fits || !hwCheck.node) {
        reject(hwCheck.fit.code, hwCheck.fit.reason);
        continue;
      }

      const hasImmediateCapacity = this.lifecycle.hasCapacity(model.model_id);
      const factors: RoutingFactor[] = [];
      const add = (name: string, weight: number, detail: string): void => {
        factors.push({ name, weight, detail });
      };

      if (request.preferred_model_id === model.model_id) {
        add('preferred_model', 10_000, 'Owner-preferred model.');
      }
      if (request.preferred_runtime_type === model.runtime_type) {
        add('preferred_runtime', 4_000, `Preferred runtime "${model.runtime_type}".`);
      } else if (!request.preferred_runtime_type && model.runtime_type === PRIMARY_LOCAL_RUNTIME) {
        add('primary_runtime', 4_000, `Primary runtime "${PRIMARY_LOCAL_RUNTIME}".`);
      }
      if (hasImmediateCapacity) {
        add('immediate_capacity', 5_000, 'Execution slot is immediately available.');
      }
      if (hwCheck.node.location === 'local') {
        add('local_node', 1_000, 'Model runs on the local node.');
      }
      if (request.priority === 'low') {
        add(
          'low_priority_resource_penalty',
          -model.hardware_requirements.min_vram_mb * 0.05,
          'Low-priority work avoids high-VRAM models.',
        );
      } else {
        add(
          'context_capacity',
          Math.min(profile.context_length, 131_072) * 0.005,
          `Verified context capacity ${profile.context_length}.`,
        );
      }

      if (request.task_category && profile.task_categories.includes(request.task_category)) {
        add(
          'task_category_fit',
          600,
          `Verified for task category "${request.task_category}".`,
        );
      }
      if (request.min_reasoning_level) {
        add(
          'reasoning_level_fit',
          CAPABILITY_LEVEL_RANK[profile.reasoning_level] * 80,
          `Verified reasoning level "${profile.reasoning_level}".`,
        );
      }
      if (request.min_coding_level) {
        add(
          'coding_level_fit',
          CAPABILITY_LEVEL_RANK[profile.coding_level] * 80,
          `Verified coding level "${profile.coding_level}".`,
        );
      }
      if (reliability !== null) {
        add('observed_reliability', Math.round(reliability * 300), `Reliability ${reliability.toFixed(3)}.`);
      }
      if (observedLatency !== null) {
        add(
          'observed_latency',
          -Math.min(observedLatency, 60_000) * 0.02,
          `Observed latency ${Math.round(observedLatency)} ms.`,
        );
      }
      if (profile.cost_per_1k_tokens_usd > 0) {
        add(
          'cost_penalty',
          -profile.cost_per_1k_tokens_usd * 10,
          `Cost ${profile.cost_per_1k_tokens_usd} USD/1k tokens.`,
        );
      }
      const sizeMb = model.size_mb ?? model.hardware_requirements.min_storage_mb;
      const sizePenaltyRate = request.task_category === 'classification' ? 0.0005 : 0.00005;
      add(
        'size_penalty',
        -sizeMb * sizePenaltyRate,
        `Model footprint ${Math.round(sizeMb)} MB.`,
      );

      let performanceScore: number | null = null;
      let performanceSampleSize: number | null = null;
      if (request.task_type && this.performance) {
        try {
          const measured = this.performance({
            modelId: model.model_id,
            taskType: request.task_type,
            ownerId: request.owner_id,
          });
          if (measured && Number.isFinite(measured.score)) {
            performanceScore = Math.max(0, Math.min(1, measured.score));
            performanceSampleSize = measured.sample_size;
            add(
              'measured_task_performance',
              Math.round(performanceScore * 250),
              `Measured ${request.task_type} score ${performanceScore.toFixed(3)} (n=${performanceSampleSize}).`,
            );
          }
        } catch {
          // Performance data is an optional tie-breaker; eligibility checks already ran.
        }
      }

      const score = factors.reduce((sum, factor) => sum + factor.weight, 0);
      trace.considered.push({
        model_id: model.model_id,
        eligible: true,
        score,
        code: null,
        reason: null,
        profile_source: profile.source,
        factors,
      });
      eligible.push({
        model,
        node: hwCheck.node,
        score,
        hasImmediateCapacity,
        performanceScore,
        performanceSampleSize,
        factors,
        profile,
      });
    }

    if (eligible.length === 0) {
      return this.unavailable(
        'NO_ELIGIBLE_LOCAL_MODEL',
        'No registered local model satisfied capability, context, availability, and hardware requirements. Paid API fallback is prohibited.',
        rejected,
        trace,
      );
    }

    eligible.sort((a, b) => b.score - a.score);
    const best = eligible[0]!;
    trace.selected_model_id = best.model.model_id;
    trace.selected_score = best.score;
    trace.selected_factors = best.factors;
    trace.fallback_candidates = eligible
      .filter((candidate) => candidate.model.model_id !== best.model.model_id)
      .map((candidate) => candidate.model.model_id);

    if (!best.hasImmediateCapacity) {
      if (request.allow_queue !== false) {
        return {
          decision: 'queued',
          code: 'ELIGIBLE_MODEL_QUEUED',
          reason: `Eligible local model "${best.model.model_id}" on node "${best.node.node_id}" is at concurrency capacity; task should queue.`,
          paid_api_fallback_used: false,
          selected_model: best.model,
          selected_node: best.node,
          rejected_candidates: rejected,
          performance_tiebreaker: this.performanceTiebreaker(request, best),
          decision_trace: trace,
        };
      }
      return this.unavailable(
        'CONCURRENCY_CAPACITY_EXHAUSTED',
        `Eligible local model "${best.model.model_id}" is at concurrency capacity and allow_queue is false.`,
        rejected,
        trace,
      );
    }

    return {
      decision: 'routed',
      code: 'MODEL_ROUTED',
      reason: `Routed task "${request.task_id}" to local model "${best.model.model_id}" (${best.model.runtime_type}) on node "${best.node.node_id}" using ${best.profile.source === 'verified_profile' ? 'verified capability profile' : 'legacy registry entry'}.`,
      paid_api_fallback_used: false,
      selected_model: best.model,
      selected_node: best.node,
      rejected_candidates: rejected,
      performance_tiebreaker: this.performanceTiebreaker(request, best),
      decision_trace: trace,
    };
  }

  async routeAndInfer(
    request: RoutingRequest,
    inference: Omit<RuntimeInferenceRequest, 'model_name'>,
    governance: LifecyclePolicyContext,
  ): Promise<RoutedInferenceResult> {
    const policy = evaluatePolicyWithAudit({
      actor: governance.actor,
      action: 'model:invoke_local',
      resource: { id: `task:${request.task_id}`, type: 'model' },
      environment: governance.environment,
      declared_scopes: governance.declared_scopes,
      approval: governance.approval,
      system_config: governance.system_config,
      audit_logger: governance.audit_logger,
      correlation_id: governance.correlation_id,
      now: governance.now,
    });

    if (!policy.allowed) {
      return {
        ok: false,
        routing: this.unavailable(
          policy.reason_code,
          policy.reason,
          [],
          this.baseTrace(request),
        ),
        error_code: policy.reason_code,
        error: policy.reason,
      };
    }

    const decision = this.route(request);
    this.auditRoutingDecision(decision, request, governance);
    if (decision.decision === 'unavailable' || !decision.selected_model) {
      return {
        ok: false,
        routing: decision,
        error_code: decision.code,
        error: decision.reason,
      };
    }

    const model = decision.selected_model;
    const slot = await this.lifecycle.acquireExecutionSlot(model.model_id, {
      priority: request.priority,
      allowQueue: request.allow_queue,
      queueTimeoutMs: inference.timeout_ms,
      signal: inference.signal,
    });

    if (!slot.acquired || !slot.release) {
      return {
        ok: false,
        routing: decision,
        error_code: slot.code,
        error: slot.reason,
      };
    }

    try {
      const response = await this.runtime.infer(
        model.runtime_type,
        model.controlled_runtime_endpoint!,
        {
          ...inference,
          model_name: model.model_name,
          compatibility_status: model.compatibility_status,
          modality: model.modality,
        },
      );

      if (response.ok) {
        this.lifecycle.recordSuccess(model.model_id, {
          latencyMs: response.latency_ms,
          totalTokens: response.usage?.total_tokens,
        });
      } else if (!response.cancelled) {
        this.lifecycle.recordFailure(
          model.model_id,
          response.error ?? response.error_code ?? 'Inference failure',
          {
            kind: response.timed_out ? 'timeout' : 'error',
            latencyMs: response.latency_ms,
          },
        );
      }

      return {
        ok: response.ok,
        routing: decision,
        response,
        error_code: response.error_code,
        error: response.error,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.lifecycle.recordFailure(model.model_id, message, {
        kind:
          error instanceof Error && error.name === 'AbortError'
            ? 'cancelled'
            : 'error',
      });
      return {
        ok: false,
        routing: decision,
        error_code: 'RUNTIME_INFERENCE_FAILED',
        error: message,
      };
    } finally {
      slot.release();
    }
  }

  private baseTrace(request: RoutingRequest): RoutingDecisionTrace {
    return {
      request: {
        task_id: request.task_id,
        task_category: request.task_category ?? null,
        required_capabilities: [...request.required_capabilities],
        min_context_length: request.min_context_length,
        priority: request.priority,
        min_reasoning_level: request.min_reasoning_level ?? null,
        min_coding_level: request.min_coding_level ?? null,
        min_reliability: request.min_reliability ?? null,
        max_timeout_rate: request.max_timeout_rate ?? null,
        max_error_rate: request.max_error_rate ?? null,
        max_latency_ms: request.max_latency_ms ?? null,
        max_cost_per_1k_tokens_usd: request.max_cost_per_1k_tokens_usd ?? null,
        min_output_tokens: request.min_output_tokens ?? null,
        required_input_modalities: [...(request.required_input_modalities ?? [])],
        required_output_modalities: [...(request.required_output_modalities ?? [])],
        require_verified_profile: request.require_verified_profile === true,
        preferred_model_id: request.preferred_model_id ?? null,
        preferred_runtime_type: request.preferred_runtime_type ?? null,
        max_ram_mb: request.max_ram_mb ?? null,
        max_vram_mb: request.max_vram_mb ?? null,
        excluded_model_ids: [...(request.excluded_model_ids ?? [])],
      },
      considered: [],
      selected_model_id: null,
      selected_score: null,
      selected_factors: [],
      fallback_candidates: [],
    };
  }

  private unavailable(
    code: string,
    reason: string,
    rejected: RejectedCandidate[],
    trace: RoutingDecisionTrace,
  ): RoutingDecision {
    return {
      decision: 'unavailable',
      code,
      reason,
      paid_api_fallback_used: false,
      selected_model: null,
      selected_node: null,
      rejected_candidates: rejected,
      decision_trace: trace,
    };
  }

  private effectiveProfile(model: LocalModelEntry): EffectiveCapabilityProfile {
    const verified = model.capability_profile?.verified;
    if (verified) {
      return {
        source: 'verified_profile',
        capabilities: [...verified.capabilities],
        task_categories: [...verified.task_categories],
        reasoning_level: verified.reasoning_level,
        coding_level: verified.coding_level,
        input_modalities: [...verified.input_modalities],
        output_modalities: [...verified.output_modalities],
        context_length: verified.context_length,
        max_output_tokens: verified.max_output_tokens,
        cost_per_1k_tokens_usd: verified.cost_per_1k_tokens_usd,
        limitations: [...verified.limitations],
        verified_at: verified.verified_at,
        latency_p50_ms: verified.latency.p50_ms,
        latency_p95_ms: verified.latency.p95_ms,
        reliability: verified.reliability.success_rate,
        reliability_sample_size: verified.reliability.sample_size,
      };
    }
    return {
      source: 'legacy_registry',
      capabilities: [...model.capabilities],
      task_categories: [],
      reasoning_level: model.capabilities.includes('reasoning') ? 'standard' : 'basic',
      coding_level: model.capabilities.includes('code') ? 'standard' : 'basic',
      input_modalities: [model.modality],
      output_modalities: [model.modality],
      context_length: model.context_length,
      max_output_tokens: null,
      cost_per_1k_tokens_usd: 0,
      limitations: [
        'Legacy registry entry: capabilities are declared, but no separate experimentally verified profile exists.',
      ],
      verified_at: null,
      latency_p50_ms: null,
      latency_p95_ms: null,
      reliability: null,
      reliability_sample_size: 0,
    };
  }

  private healthFor(modelId: string): ObservedHealth {
    const lifecycle = this.lifecycle.getHealthStats(modelId);
    let observed: ObservedHealth = {
      attempts: lifecycle.attempts,
      success_rate: lifecycle.success_rate,
      timeout_rate: lifecycle.timeout_rate,
      error_rate: lifecycle.error_rate,
      average_latency_ms: lifecycle.average_latency_ms,
    };
    if (this.observedHealth) {
      try {
        const external = this.observedHealth(modelId);
        if (external && external.attempts > observed.attempts) {
          observed = external;
        }
      } catch {
        // Observed health is advisory; fail closed by using lifecycle observations.
      }
    }
    return observed;
  }

  private auditRoutingDecision(
    decision: RoutingDecision,
    request: RoutingRequest,
    governance: LifecyclePolicyContext,
  ): void {
    governance.audit_logger.logEvent({
      actor_type: governance.actor.type,
      actor_id: governance.actor.id,
      event_type: 'model.routing.decided',
      resource_type: 'model',
      resource_id: `model:${decision.selected_model?.model_id ?? 'none'}`,
      action: 'model:route',
      outcome: decision.decision === 'unavailable' ? 'failure' : 'success',
      correlation_id: governance.correlation_id,
      metadata: {
        task_id: request.task_id,
        task_category: request.task_category ?? null,
        decision: decision.decision,
        code: decision.code,
        selected_model_id: decision.selected_model?.model_id ?? null,
        selected_node_id: decision.selected_node?.node_id ?? null,
        rejected_candidates: decision.rejected_candidates,
        decision_trace: decision.decision_trace,
      },
    });
  }

  private performanceTiebreaker(
    request: RoutingRequest,
    candidate: ScoredCandidate,
  ): RoutingDecision['performance_tiebreaker'] {
    if (candidate.performanceScore === null || !request.task_type) return null;
    return {
      model_id: candidate.model.model_id,
      task_type: request.task_type,
      score: candidate.performanceScore,
      sample_size: candidate.performanceSampleSize ?? 0,
    };
  }
}
