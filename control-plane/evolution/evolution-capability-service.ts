import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import type {
  EvolutionAgentVersionPromotionResult,
  EvolutionAgentVersionRecord,
  EvolutionCapabilityCategory,
  EvolutionCapabilityDetail,
  EvolutionCapabilityPromotionResult,
  EvolutionCapabilityRecord,
  EvolutionCapabilityVersionRecord,
  EvolutionContext,
  EvolutionModelPerformanceRecord,
  EvolutionRoutingPerformance,
  EvolutionStore,
} from './evolution-types.ts';

export class EvolutionCapabilityError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'EvolutionCapabilityError';
    this.code = code;
  }
}

export interface EvolutionCapabilityServiceOptions {
  store: EvolutionStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

export interface RegisterCapabilityInput {
  key: string;
  name: string;
  category: EvolutionCapabilityCategory;
  permissions?: string[];
  cost_basis?: string;
  definition?: Record<string, unknown>;
}

export interface AddCapabilityVersionInput {
  definition: Record<string, unknown>;
  benchmark_score?: number;
  benchmark_sample_size?: number;
  benchmark_measured_at?: string;
}

export interface RecordModelPerformanceInput {
  model_id: string;
  task_type: string;
  sample_size: number;
  success_count: number;
  failure_count: number;
  avg_latency_ms?: number;
  quality_score?: number;
  cost_basis?: string;
  measured_at?: string;
}

export interface RegisterAgentVersionInput {
  agent_id: string;
  definition: Record<string, unknown>;
}

export interface BenchmarkAgentVersionInput {
  benchmark_score: number;
  sample_size: number;
  measured_at?: string;
}

const PROMOTION_BENCHMARK_GATE = 0.8;
const MIN_BENCHMARK_SAMPLES = 3;
const MIN_ROUTING_SAMPLES = 3;
const MAX_DEFINITION_BYTES = 100_000;
const CAPABILITY_CATEGORIES = new Set<EvolutionCapabilityCategory>([
  'reasoning',
  'tool',
  'integration',
  'agent',
  'workflow',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function normalizeMeasuredAt(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new EvolutionCapabilityError(
      'INVALID_MEASURED_AT',
      'measured_at must be a valid ISO timestamp.',
    );
  }
  return new Date(parsed).toISOString();
}

export class EvolutionCapabilityService {
  private readonly store: EvolutionStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: EvolutionCapabilityServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  listCapabilities(ownerId: string, limit = 100): EvolutionCapabilityRecord[] {
    return this.store.listCapabilities(ownerId, limit);
  }

  getCapabilityDetail(capabilityId: string, ownerId: string): EvolutionCapabilityDetail | null {
    const capability = this.store.getCapability(capabilityId, ownerId);
    if (!capability) return null;
    return {
      capability,
      versions: this.store.listCapabilityVersions(capabilityId, ownerId),
    };
  }

  registerCapability(
    ctx: EvolutionContext,
    input: RegisterCapabilityInput,
  ): EvolutionCapabilityDetail {
    this.assertOwner(ctx, 'register');
    const key = input.key.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{2,79}$/.test(key)) {
      throw new EvolutionCapabilityError(
        'INVALID_CAPABILITY_KEY',
        'Capability key must start with a letter and contain 3-80 lowercase letters, digits, or underscores.',
      );
    }
    const name = input.name.trim();
    if (name.length < 2 || name.length > 120) {
      throw new EvolutionCapabilityError(
        'INVALID_CAPABILITY_NAME',
        'Capability name must be 2-120 characters.',
      );
    }
    if (!CAPABILITY_CATEGORIES.has(input.category)) {
      throw new EvolutionCapabilityError(
        'INVALID_CAPABILITY_CATEGORY',
        'Capability category must be reasoning, tool, integration, agent, or workflow.',
      );
    }
    if (this.store.getCapabilityByKey(ctx.owner_id, key)) {
      throw new EvolutionCapabilityError(
        'CAPABILITY_EXISTS',
        `Capability "${key}" is already registered for this owner.`,
      );
    }
    const permissions = this.normalizePermissions(input.permissions);
    const definition = input.definition ?? {};
    this.assertDefinition(definition);
    const nowIso = this.clock().toISOString();
    const capability = this.store.createCapability({
      capability_id: `cap_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      key,
      name,
      category: input.category,
      status: 'proposed',
      version: 1,
      health: 'unknown',
      reliability: null,
      cost_basis: input.cost_basis?.trim().slice(0, 500) || null,
      permissions,
      last_verified_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
    const version = this.store.createCapabilityVersion({
      version_id: `capver_${crypto.randomUUID()}`,
      capability_id: capability.capability_id,
      version: 1,
      definition,
      benchmark_score: null,
      benchmark_sample_size: null,
      benchmark_measured_at: null,
      status: 'draft',
      approved_by: null,
      created_at: nowIso,
    });
    this.audit(ctx, 'evolution.capability.registered', capability.capability_id, {
      capability_id: capability.capability_id,
      key,
      category: input.category,
      version_id: version.version_id,
    });
    return { capability, versions: [version] };
  }

  addCapabilityVersion(
    ctx: EvolutionContext,
    capabilityId: string,
    input: AddCapabilityVersionInput,
  ): EvolutionCapabilityDetail {
    this.assertOwner(ctx, 'version');
    const capability = this.store.getCapability(capabilityId, ctx.owner_id);
    if (!capability) {
      throw new EvolutionCapabilityError(
        'EVOLUTION_CAPABILITY_NOT_FOUND',
        `Evolution capability "${capabilityId}" was not found.`,
      );
    }
    this.assertDefinition(input.definition);
    if (Object.keys(input.definition).length === 0) {
      throw new EvolutionCapabilityError(
        'INVALID_DEFINITION',
        'A capability version requires a non-empty definition object.',
      );
    }
    const nowIso = this.clock().toISOString();
    let benchmarkScore: number | null = null;
    let benchmarkSampleSize: number | null = null;
    let benchmarkMeasuredAt: string | null = null;
    let status: EvolutionCapabilityVersionRecord['status'] = 'draft';
    if (input.benchmark_score !== undefined) {
      if (!isScore(input.benchmark_score)) {
        throw new EvolutionCapabilityError(
          'INVALID_BENCHMARK_SCORE',
          'benchmark_score must be between 0 and 1.',
        );
      }
      if (
        !isNonNegativeInteger(input.benchmark_sample_size) ||
        input.benchmark_sample_size < MIN_BENCHMARK_SAMPLES
      ) {
        throw new EvolutionCapabilityError(
          'BENCHMARK_SAMPLE_TOO_SMALL',
          `A benchmarked capability version requires at least ${MIN_BENCHMARK_SAMPLES} samples.`,
        );
      }
      benchmarkScore = input.benchmark_score;
      benchmarkSampleSize = input.benchmark_sample_size;
      benchmarkMeasuredAt = normalizeMeasuredAt(input.benchmark_measured_at, nowIso);
      status = 'benchmarked';
    } else if (input.benchmark_sample_size !== undefined) {
      throw new EvolutionCapabilityError(
        'INVALID_BENCHMARK',
        'benchmark_sample_size requires benchmark_score.',
      );
    }
    const versions = this.store.listCapabilityVersions(capabilityId, ctx.owner_id);
    const versionNumber = versions.reduce((max, version) => Math.max(max, version.version), 0) + 1;
    const version = this.store.createCapabilityVersion({
      version_id: `capver_${crypto.randomUUID()}`,
      capability_id: capabilityId,
      version: versionNumber,
      definition: input.definition,
      benchmark_score: benchmarkScore,
      benchmark_sample_size: benchmarkSampleSize,
      benchmark_measured_at: benchmarkMeasuredAt,
      status,
      approved_by: null,
      created_at: nowIso,
    });
    this.audit(ctx, 'evolution.capability.version.created', capabilityId, {
      capability_id: capabilityId,
      version_id: version.version_id,
      version: version.version,
      benchmark_score: benchmarkScore,
      benchmark_sample_size: benchmarkSampleSize,
    });
    return {
      capability,
      versions: [version, ...versions],
    };
  }

  promoteCapabilityVersion(
    ctx: EvolutionContext,
    capabilityId: string,
    versionId: string,
  ): EvolutionCapabilityPromotionResult {
    this.assertOwner(ctx, 'promote');
    const capability = this.store.getCapability(capabilityId, ctx.owner_id);
    if (!capability) {
      throw new EvolutionCapabilityError(
        'EVOLUTION_CAPABILITY_NOT_FOUND',
        `Evolution capability "${capabilityId}" was not found.`,
      );
    }
    const version = this.store.getCapabilityVersion(versionId, capabilityId, ctx.owner_id);
    if (!version) {
      throw new EvolutionCapabilityError(
        'EVOLUTION_CAPABILITY_VERSION_NOT_FOUND',
        `Evolution capability version "${versionId}" was not found.`,
      );
    }
    if (version.status !== 'benchmarked' && version.status !== 'approved') {
      throw new EvolutionCapabilityError(
        'CAPABILITY_VERSION_NOT_BENCHMARKED',
        'Only a benchmarked capability version can be promoted.',
      );
    }
    if (version.benchmark_score === null || version.benchmark_score < PROMOTION_BENCHMARK_GATE) {
      throw new EvolutionCapabilityError(
        'CAPABILITY_BENCHMARK_GATE_FAILED',
        `Capability benchmark score must be at least ${PROMOTION_BENCHMARK_GATE}.`,
      );
    }
    if (
      version.benchmark_sample_size === null ||
      version.benchmark_sample_size < MIN_BENCHMARK_SAMPLES
    ) {
      throw new EvolutionCapabilityError(
        'BENCHMARK_SAMPLE_TOO_SMALL',
        `Capability promotion requires at least ${MIN_BENCHMARK_SAMPLES} benchmark samples.`,
      );
    }
    const nowIso = this.clock().toISOString();
    const retired: string[] = [];
    for (const candidate of this.store.listCapabilityVersions(capabilityId, ctx.owner_id)) {
      if (candidate.version_id === version.version_id) continue;
      if (candidate.status !== 'active') continue;
      this.store.updateCapabilityVersion(candidate.version_id, capabilityId, ctx.owner_id, {
        status: 'retired',
      });
      retired.push(candidate.version_id);
    }
    const promoted = this.store.updateCapabilityVersion(
      version.version_id,
      capabilityId,
      ctx.owner_id,
      { status: 'active', approvedBy: ctx.actor.id },
    );
    if (!promoted) {
      throw new EvolutionCapabilityError(
        'CAPABILITY_VERSION_UPDATE_FAILED',
        'The capability version could not be activated.',
      );
    }
    const updatedCapability = this.store.updateCapability(capabilityId, ctx.owner_id, {
      status: 'active',
      version: version.version,
      health: this.healthFromScore(version.benchmark_score),
      reliability: version.benchmark_score,
      lastVerifiedAt: version.benchmark_measured_at ?? nowIso,
      updatedAt: nowIso,
    });
    if (!updatedCapability) {
      throw new EvolutionCapabilityError(
        'CAPABILITY_UPDATE_FAILED',
        'The capability could not be updated after promotion.',
      );
    }
    this.audit(ctx, 'evolution.capability.promoted', capabilityId, {
      capability_id: capabilityId,
      version_id: promoted.version_id,
      version: promoted.version,
      benchmark_score: promoted.benchmark_score,
      benchmark_sample_size: promoted.benchmark_sample_size,
      retired_version_ids: retired,
    });
    return {
      capability: updatedCapability,
      version: promoted,
      retired_version_ids: retired,
    };
  }

  recordModelPerformance(
    ctx: EvolutionContext,
    input: RecordModelPerformanceInput,
  ): EvolutionModelPerformanceRecord {
    this.assertOwner(ctx, 'record');
    const modelId = input.model_id.trim();
    if (modelId.length < 2 || modelId.length > 200) {
      throw new EvolutionCapabilityError(
        'INVALID_MODEL_ID',
        'model_id must be 2-200 characters.',
      );
    }
    const taskType = input.task_type.trim();
    if (!/^[a-z][a-z0-9_]{1,79}$/.test(taskType)) {
      throw new EvolutionCapabilityError(
        'INVALID_TASK_TYPE',
        'task_type must contain 2-80 lowercase letters, digits, or underscores.',
      );
    }
    if (!isNonNegativeInteger(input.sample_size) || input.sample_size < 1) {
      throw new EvolutionCapabilityError(
        'INVALID_SAMPLE_SIZE',
        'sample_size must be a positive integer.',
      );
    }
    if (
      !isNonNegativeInteger(input.success_count) ||
      !isNonNegativeInteger(input.failure_count) ||
      input.success_count + input.failure_count !== input.sample_size
    ) {
      throw new EvolutionCapabilityError(
        'INVALID_PERFORMANCE_COUNTS',
        'success_count and failure_count must be non-negative integers that sum to sample_size.',
      );
    }
    if (
      input.quality_score !== undefined &&
      (typeof input.quality_score !== 'number' ||
        !Number.isFinite(input.quality_score) ||
        input.quality_score < 0 ||
        input.quality_score > 1)
    ) {
      throw new EvolutionCapabilityError(
        'INVALID_QUALITY_SCORE',
        'quality_score must be between 0 and 1.',
      );
    }
    if (
      input.avg_latency_ms !== undefined &&
      (typeof input.avg_latency_ms !== 'number' ||
        !Number.isFinite(input.avg_latency_ms) ||
        input.avg_latency_ms < 0)
    ) {
      throw new EvolutionCapabilityError(
        'INVALID_LATENCY',
        'avg_latency_ms must be a non-negative number.',
      );
    }
    const nowIso = this.clock().toISOString();
    const measuredAt = normalizeMeasuredAt(input.measured_at, nowIso);
    const existing = this.store.getModelPerformance(ctx.owner_id, modelId, taskType);
    const record = this.store.upsertModelPerformance({
      performance_id: existing?.performance_id ?? `perf_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      model_id: modelId,
      task_type: taskType,
      sample_size: input.sample_size,
      success_count: input.success_count,
      failure_count: input.failure_count,
      success_rate: Number((input.success_count / input.sample_size).toFixed(6)),
      avg_latency_ms: input.avg_latency_ms ?? null,
      avg_cost_basis: input.cost_basis?.trim().slice(0, 200) || null,
      quality_score: input.quality_score ?? null,
      last_evaluated_at: measuredAt,
    });
    this.audit(ctx, 'evolution.model.performance.recorded', record.performance_id, {
      performance_id: record.performance_id,
      model_id: record.model_id,
      task_type: record.task_type,
      sample_size: record.sample_size,
      success_rate: record.success_rate,
      quality_score: record.quality_score,
      last_evaluated_at: record.last_evaluated_at,
    });
    return record;
  }

  listModelPerformance(
    ownerId: string,
    options: { modelId?: string; taskType?: string; limit?: number } = {},
  ): EvolutionModelPerformanceRecord[] {
    return this.store.listModelPerformance(ownerId, options);
  }

  getRoutingPerformance(
    ownerId: string,
    modelId: string,
    taskType: string | undefined,
  ): EvolutionRoutingPerformance | null {
    if (!taskType) return null;
    const record = this.store.getModelPerformance(ownerId, modelId, taskType);
    if (!record || record.sample_size < MIN_ROUTING_SAMPLES) return null;
    const rawScore = record.quality_score ?? record.success_rate;
    if (!Number.isFinite(rawScore)) return null;
    return {
      model_id: record.model_id,
      task_type: record.task_type,
      score: Math.max(0, Math.min(1, rawScore)),
      sample_size: record.sample_size,
      success_rate: record.success_rate,
      quality_score: record.quality_score,
    };
  }

  listAgentVersions(
    ownerId: string,
    options: { agentId?: string; limit?: number } = {},
  ): EvolutionAgentVersionRecord[] {
    return this.store.listAgentVersions(ownerId, options);
  }

  getAgentVersion(agentVersionId: string, ownerId: string): EvolutionAgentVersionRecord | null {
    return this.store.getAgentVersion(agentVersionId, ownerId);
  }

  registerAgentVersion(
    ctx: EvolutionContext,
    input: RegisterAgentVersionInput,
  ): EvolutionAgentVersionRecord {
    this.assertOwner(ctx, 'register');
    const agentId = input.agent_id.trim();
    if (!/^[a-z][a-z0-9_-]{2,99}$/.test(agentId)) {
      throw new EvolutionCapabilityError(
        'INVALID_AGENT_ID',
        'agent_id must contain 3-100 lowercase letters, digits, underscores, or hyphens.',
      );
    }
    this.assertDefinition(input.definition);
    if (Object.keys(input.definition).length === 0) {
      throw new EvolutionCapabilityError(
        'INVALID_DEFINITION',
        'An agent version requires a non-empty definition object.',
      );
    }
    const existing = this.store.listAgentVersions(ctx.owner_id, {
      agentId,
      limit: 500,
    });
    const versionNumber = existing.reduce((max, version) => Math.max(max, version.version), 0) + 1;
    const nowIso = this.clock().toISOString();
    const record = this.store.createAgentVersion({
      agent_version_id: `agentver_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      agent_id: agentId,
      version: versionNumber,
      definition: input.definition,
      benchmark_score: null,
      benchmark_sample_size: null,
      benchmark_measured_at: null,
      status: 'draft',
      approved_by: null,
      created_at: nowIso,
    });
    this.audit(ctx, 'evolution.agent.version.registered', record.agent_version_id, {
      agent_version_id: record.agent_version_id,
      agent_id: record.agent_id,
      version: record.version,
    });
    return record;
  }

  benchmarkAgentVersion(
    ctx: EvolutionContext,
    agentVersionId: string,
    input: BenchmarkAgentVersionInput,
  ): EvolutionAgentVersionRecord {
    this.assertOwner(ctx, 'benchmark');
    const version = this.store.getAgentVersion(agentVersionId, ctx.owner_id);
    if (!version) {
      throw new EvolutionCapabilityError(
        'EVOLUTION_AGENT_VERSION_NOT_FOUND',
        `Evolution agent version "${agentVersionId}" was not found.`,
      );
    }
    if (version.status === 'active' || version.status === 'retired') {
      throw new EvolutionCapabilityError(
        'AGENT_VERSION_NOT_BENCHMARKABLE',
        'An active or retired agent version cannot be re-benchmarked.',
      );
    }
    if (!isScore(input.benchmark_score)) {
      throw new EvolutionCapabilityError(
        'INVALID_BENCHMARK_SCORE',
        'benchmark_score must be between 0 and 1.',
      );
    }
    if (!isNonNegativeInteger(input.sample_size) || input.sample_size < MIN_BENCHMARK_SAMPLES) {
      throw new EvolutionCapabilityError(
        'BENCHMARK_SAMPLE_TOO_SMALL',
        `An agent benchmark requires at least ${MIN_BENCHMARK_SAMPLES} samples.`,
      );
    }
    const nowIso = this.clock().toISOString();
    const measuredAt = normalizeMeasuredAt(input.measured_at, nowIso);
    const updated = this.store.updateAgentVersion(agentVersionId, ctx.owner_id, {
      status: 'benchmarked',
      benchmarkScore: input.benchmark_score,
      benchmarkSampleSize: input.sample_size,
      benchmarkMeasuredAt: measuredAt,
    });
    if (!updated) {
      throw new EvolutionCapabilityError(
        'AGENT_VERSION_UPDATE_FAILED',
        'The agent version benchmark could not be recorded.',
      );
    }
    this.audit(ctx, 'evolution.agent.version.benchmarked', agentVersionId, {
      agent_version_id: agentVersionId,
      agent_id: updated.agent_id,
      version: updated.version,
      benchmark_score: updated.benchmark_score,
      benchmark_sample_size: updated.benchmark_sample_size,
    });
    return updated;
  }

  promoteAgentVersion(
    ctx: EvolutionContext,
    agentVersionId: string,
  ): EvolutionAgentVersionPromotionResult {
    this.assertOwner(ctx, 'promote');
    const version = this.store.getAgentVersion(agentVersionId, ctx.owner_id);
    if (!version) {
      throw new EvolutionCapabilityError(
        'EVOLUTION_AGENT_VERSION_NOT_FOUND',
        `Evolution agent version "${agentVersionId}" was not found.`,
      );
    }
    if (version.status !== 'benchmarked' && version.status !== 'approved') {
      throw new EvolutionCapabilityError(
        'AGENT_VERSION_NOT_BENCHMARKED',
        'Only a benchmarked agent version can be promoted.',
      );
    }
    if (version.benchmark_score === null || version.benchmark_score < PROMOTION_BENCHMARK_GATE) {
      throw new EvolutionCapabilityError(
        'AGENT_BENCHMARK_GATE_FAILED',
        `Agent benchmark score must be at least ${PROMOTION_BENCHMARK_GATE}.`,
      );
    }
    if (
      version.benchmark_sample_size === null ||
      version.benchmark_sample_size < MIN_BENCHMARK_SAMPLES
    ) {
      throw new EvolutionCapabilityError(
        'BENCHMARK_SAMPLE_TOO_SMALL',
        `Agent promotion requires at least ${MIN_BENCHMARK_SAMPLES} benchmark samples.`,
      );
    }
    const retired: string[] = [];
    for (const candidate of this.store.listAgentVersions(ctx.owner_id, {
      agentId: version.agent_id,
      limit: 500,
    })) {
      if (candidate.agent_version_id === version.agent_version_id) continue;
      if (candidate.status !== 'active') continue;
      this.store.updateAgentVersion(candidate.agent_version_id, ctx.owner_id, {
        status: 'retired',
      });
      retired.push(candidate.agent_version_id);
    }
    const promoted = this.store.updateAgentVersion(agentVersionId, ctx.owner_id, {
      status: 'active',
      approvedBy: ctx.actor.id,
    });
    if (!promoted) {
      throw new EvolutionCapabilityError(
        'AGENT_VERSION_UPDATE_FAILED',
        'The agent version could not be activated.',
      );
    }
    this.audit(ctx, 'evolution.agent.version.promoted', agentVersionId, {
      agent_version_id: agentVersionId,
      agent_id: promoted.agent_id,
      version: promoted.version,
      benchmark_score: promoted.benchmark_score,
      benchmark_sample_size: promoted.benchmark_sample_size,
      retired_version_ids: retired,
    });
    return { agent_version: promoted, retired_version_ids: retired };
  }

  private normalizePermissions(value: string[] | undefined): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 100) {
      throw new EvolutionCapabilityError(
        'INVALID_PERMISSIONS',
        'permissions must be an array of at most 100 strings.',
      );
    }
    const permissions = value.map((permission) => permission.trim()).filter(Boolean);
    if (permissions.some((permission) => permission.length > 120)) {
      throw new EvolutionCapabilityError(
        'INVALID_PERMISSIONS',
        'Each permission must be at most 120 characters.',
      );
    }
    return Array.from(new Set(permissions));
  }

  private assertDefinition(definition: Record<string, unknown>): void {
    if (!isPlainObject(definition)) {
      throw new EvolutionCapabilityError(
        'INVALID_DEFINITION',
        'definition must be a JSON object.',
      );
    }
    if (JSON.stringify(definition).length > MAX_DEFINITION_BYTES) {
      throw new EvolutionCapabilityError(
        'INVALID_DEFINITION',
        'definition must be at most 100 KB.',
      );
    }
  }

  private healthFromScore(score: number): EvolutionCapabilityRecord['health'] {
    if (score >= PROMOTION_BENCHMARK_GATE) return 'healthy';
    if (score >= 0.5) return 'degraded';
    return 'failing';
  }

  private assertOwner(ctx: EvolutionContext, verb: string): void {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      throw new EvolutionCapabilityError(
        'OWNER_EXCLUSIVE_ACTION_DENIED',
        `Only an authenticated owner can ${verb} evolution registry records.`,
      );
    }
  }

  private audit(
    ctx: EvolutionContext,
    eventType: string,
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: 'governance',
      resource_id: resourceId,
      action: 'evolution:capability',
      outcome: 'success',
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
