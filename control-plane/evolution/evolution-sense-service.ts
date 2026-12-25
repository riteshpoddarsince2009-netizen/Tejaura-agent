import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import type {
  EvolutionAgentRunSource,
  EvolutionContext,
  EvolutionOverview,
  EvolutionSenseResult,
  EvolutionServiceOptions,
  EvolutionSignalCounts,
  EvolutionSignalRecord,
  EvolutionSignalSeverity,
  EvolutionSignalStatus,
  EvolutionSourceCount,
  EvolutionStore,
} from './evolution-types.ts';

const FAILED_RUN_STATUSES = new Set(['blocked', 'budget_exhausted']);
const DEFAULT_WINDOW_HOURS = 168;
const DEFAULT_MIN_SAMPLES = 3;
const DEFAULT_MIN_FAILURES = 2;
const MIN_FAILURE_RATE = 0.25;
const MIN_DENIAL_RATE = 0.2;

function dayKey(iso: string): string {
  return iso.slice(0, 10);
}

function severityForRate(rate: number, failures: number): EvolutionSignalSeverity {
  if (rate >= 0.8 && failures >= 5) return 'critical';
  if (rate >= 0.5) return 'high';
  return 'medium';
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export class EvolutionSenseService {
  private readonly store: EvolutionStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly windowHours: number;
  private readonly minSamples: number;
  private readonly minFailures: number;

  constructor(options: EvolutionServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.windowHours = options.windowHours ?? DEFAULT_WINDOW_HOURS;
    this.minSamples = options.minSamples ?? DEFAULT_MIN_SAMPLES;
    this.minFailures = options.minFailures ?? DEFAULT_MIN_FAILURES;
  }

  sense(ctx: EvolutionContext, input: { window_hours?: number } = {}): EvolutionSenseResult {
    const windowHours = Math.min(Math.max(input.window_hours ?? this.windowHours, 1), 720);
    const now = this.clock();
    const nowIso = now.toISOString();
    const since = new Date(now.getTime() - windowHours * 3_600_000).toISOString();
    const signals: EvolutionSignalRecord[] = [];
    let created = 0;
    let updated = 0;

    const record = (signal: EvolutionSignalRecord) => {
      const existing = this.store.getSignalByDedupe(signal.owner_id, signal.dedupe_key);
      const stored = this.store.upsertSignal(signal);
      if (existing) updated += 1;
      else created += 1;
      signals.push(stored);
    };

    const agentRuns = this.store.listAgentRuns(ctx.owner_id, since, 2_000);
    const agentGroups = new Map<string, { total: number; failed: EvolutionAgentRunSource[] }>();
    for (const run of agentRuns) {
      const group = agentGroups.get(run.agent_id) ?? { total: 0, failed: [] };
      group.total += 1;
      if (FAILED_RUN_STATUSES.has(run.status) || run.error_code !== null) {
        group.failed.push(run);
      }
      agentGroups.set(run.agent_id, group);
    }

    for (const [agentId, group] of agentGroups) {
      const rate = group.total === 0 ? 0 : group.failed.length / group.total;
      if (
        group.total < this.minSamples ||
        group.failed.length < this.minFailures ||
        rate < MIN_FAILURE_RATE
      ) {
        continue;
      }
      const first = group.failed[0]!;
      const statuses = group.failed.reduce<Record<string, number>>((acc, run) => {
        acc[run.status] = (acc[run.status] ?? 0) + 1;
        return acc;
      }, {});
      record(
        this.signal(ctx, {
          source_type: 'agent_run',
          source_id: first.run_id,
          metric_key: 'agent_failure_rate',
          title: `Repeated agent failures: ${agentId}`,
          detail: `${group.failed.length} of ${group.total} runs failed in the last ${windowHours} hours.`,
          severity: severityForRate(rate, group.failed.length),
          observed_value: round(rate),
          baseline_value: 0,
          sample_size: group.total,
          dedupe_key: `agent_failure_rate:${agentId}:${dayKey(nowIso)}`,
          evidence: {
            rule: 'agent_failure_rate',
            agent_id: agentId,
            failed_count: group.failed.length,
            total_runs: group.total,
            failure_rate: round(rate),
            statuses,
            failed_run_ids: group.failed.slice(0, 25).map((run) => run.run_id),
            error_codes: Array.from(
              new Set(
                group.failed
                  .map((run) => run.error_code)
                  .filter((code): code is string => code !== null),
              ),
            ),
            window_start: since,
            window_end: nowIso,
          },
        }),
      );
    }

    const toolInvocations = this.store.listToolInvocations(ctx.owner_id, since, 2_000);
    const toolGroups = new Map<string, { total: number; denied: typeof toolInvocations }>();
    for (const invocation of toolInvocations) {
      const group = toolGroups.get(invocation.tool_name) ?? { total: 0, denied: [] };
      group.total += 1;
      if (invocation.status === 'denied') group.denied.push(invocation);
      toolGroups.set(invocation.tool_name, group);
    }

    for (const [toolName, group] of toolGroups) {
      const rate = group.total === 0 ? 0 : group.denied.length / group.total;
      if (
        group.total < this.minSamples ||
        group.denied.length < this.minFailures ||
        rate < MIN_DENIAL_RATE
      ) {
        continue;
      }
      const first = group.denied[0]!;
      record(
        this.signal(ctx, {
          source_type: 'tool_invocation',
          source_id: first.invocation_id,
          metric_key: 'tool_denial_rate',
          title: `Repeated tool denials: ${toolName}`,
          detail: `${group.denied.length} of ${group.total} calls were denied in the last ${windowHours} hours.`,
          severity: group.denied.length >= 5 ? 'high' : 'medium',
          observed_value: round(rate),
          baseline_value: 0,
          sample_size: group.total,
          dedupe_key: `tool_denial_rate:${toolName}:${dayKey(nowIso)}`,
          evidence: {
            rule: 'tool_denial_rate',
            tool_name: toolName,
            denied_count: group.denied.length,
            total_invocations: group.total,
            denial_rate: round(rate),
            denied_invocation_ids: group.denied.slice(0, 25).map((item) => item.invocation_id),
            run_ids: Array.from(
              new Set(
                group.denied
                  .map((item) => item.run_id)
                  .filter((id): id is string => id !== null),
              ),
            ),
            window_start: since,
            window_end: nowIso,
          },
        }),
      );
    }

    const missionFailures = this.store.listMissionStepFailures(ctx.owner_id, since, 2_000);
    const missionGroups = new Map<string, typeof missionFailures>();
    for (const step of missionFailures) {
      const group = missionGroups.get(step.agent_id) ?? [];
      group.push(step);
      missionGroups.set(step.agent_id, group);
    }

    for (const [agentId, steps] of missionGroups) {
      if (steps.length < this.minFailures) continue;
      const first = steps[0]!;
      record(
        this.signal(ctx, {
          source_type: 'mission_step',
          source_id: first.step_id,
          metric_key: 'mission_step_failure_count',
          title: `Repeated mission step failures: ${agentId}`,
          detail: `${steps.length} mission steps failed in the last ${windowHours} hours.`,
          severity: steps.length >= 5 ? 'high' : 'medium',
          observed_value: steps.length,
          baseline_value: 0,
          sample_size: steps.length,
          dedupe_key: `mission_step_failure:${agentId}:${dayKey(nowIso)}`,
          evidence: {
            rule: 'mission_step_failure_count',
            agent_id: agentId,
            failed_step_ids: steps.slice(0, 25).map((step) => step.step_id),
            mission_ids: Array.from(new Set(steps.map((step) => step.mission_id))),
            departments: Array.from(new Set(steps.map((step) => step.department))),
            error_codes: Array.from(
              new Set(
                steps
                  .map((step) => step.error_code)
                  .filter((code): code is string => code !== null),
              ),
            ),
            window_start: since,
            window_end: nowIso,
          },
        }),
      );
    }

    const modelGroups = new Map<string, EvolutionAgentRunSource[]>();
    for (const run of agentRuns) {
      if (!run.error_code || !run.error_code.startsWith('MODEL_')) continue;
      const group = modelGroups.get(run.error_code) ?? [];
      group.push(run);
      modelGroups.set(run.error_code, group);
    }

    for (const [code, runs] of modelGroups) {
      if (runs.length < this.minFailures) continue;
      const first = runs[0]!;
      record(
        this.signal(ctx, {
          source_type: 'model',
          source_id: first.run_id,
          metric_key: 'model_error_count',
          title: `Repeated model errors: ${code}`,
          detail: `${runs.length} runs reported ${code} in the last ${windowHours} hours.`,
          severity: runs.length >= 3 ? 'high' : 'medium',
          observed_value: runs.length,
          baseline_value: 0,
          sample_size: runs.length,
          dedupe_key: `model_error:${code}:${dayKey(nowIso)}`,
          evidence: {
            rule: 'model_error_count',
            error_code: code,
            run_ids: runs.slice(0, 25).map((run) => run.run_id),
            agent_ids: Array.from(new Set(runs.map((run) => run.agent_id))),
            window_start: since,
            window_end: nowIso,
          },
        }),
      );
    }

    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'evolution.sense.completed',
      resource_type: 'system',
      resource_id: 'evolution_sense',
      action: 'evolution:sense',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        window_hours: windowHours,
        signals_created: created,
        signals_updated: updated,
        signal_ids: signals.map((signal) => signal.signal_id),
      },
    });

    return {
      window_hours: windowHours,
      window_start: since,
      window_end: nowIso,
      created,
      updated,
      signals,
    };
  }

  overview(ownerId: string): EvolutionOverview {
    return {
      generated_at: this.clock().toISOString(),
      phase: 'phase_1_sensing',
      read_only: true,
      window_hours: this.windowHours,
      counts: this.store.countSignals(ownerId),
      sources: this.store.listSourceCounts(ownerId),
      last_sense_at: this.store.lastSenseAt(ownerId),
      recent_signals: this.store.listSignals(ownerId, { limit: 20 }),
    };
  }

  listSignals(
    ownerId: string,
    options: {
      status?: EvolutionSignalStatus;
      severity?: EvolutionSignalSeverity;
      limit?: number;
    } = {},
  ): EvolutionSignalRecord[] {
    return this.store.listSignals(ownerId, options);
  }

  getSignal(ownerId: string, signalId: string): EvolutionSignalRecord | null {
    return this.store.getSignal(signalId, ownerId);
  }

  counts(ownerId: string): EvolutionSignalCounts {
    return this.store.countSignals(ownerId);
  }

  sources(ownerId: string): EvolutionSourceCount[] {
    return this.store.listSourceCounts(ownerId);
  }

  private signal(
    ctx: EvolutionContext,
    input: {
      source_type: EvolutionSignalRecord['source_type'];
      source_id: string;
      metric_key: string;
      title: string;
      detail: string;
      severity: EvolutionSignalSeverity;
      observed_value: number | null;
      baseline_value: number | null;
      sample_size: number;
      dedupe_key: string;
      evidence: Record<string, unknown>;
    },
  ): EvolutionSignalRecord {
    const now = this.clock().toISOString();
    return {
      signal_id: `signal_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      source_type: input.source_type,
      source_id: input.source_id,
      metric_key: input.metric_key,
      title: input.title,
      detail: input.detail,
      severity: input.severity,
      observed_value: input.observed_value,
      baseline_value: input.baseline_value,
      sample_size: input.sample_size,
      evidence: input.evidence,
      dedupe_key: input.dedupe_key,
      detected_at: now,
      status: 'open',
      created_at: now,
      updated_at: now,
    };
  }
}
