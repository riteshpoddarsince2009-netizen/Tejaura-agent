import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import type { DelegationEngine } from '../../agents/index.ts';
import type { CeoOrchestrator } from './ceo-orchestrator.ts';

export interface MissionRuntimeOptions {
  delegationEngine: DelegationEngine;
  ceoOrchestrator: CeoOrchestrator;
  ownerId: () => string;
  auditLogger: AuditLogger;
  clock?: () => Date;
  intervalMs?: number;
  maxTasksPerTick?: number;
  pauseTaskWorker?: () => void;
  resumeTaskWorker?: () => void;
  deliverInteropMessages?: (limit: number) => Promise<{
    claimed: number;
    completed: number;
    delivered: number;
    blocked: number;
    failed: number;
    retried: number;
    expired: number;
    cancelled: number;
    skipped: number;
  }>;
  reconcileOrganisationDispatches?: () =>
    | {
        scanned: number;
        updated: number;
        completed: number;
        failed: number;
      }
    | Promise<{
        scanned: number;
        updated: number;
        completed: number;
        failed: number;
      }>;
  reconcileAutonomousTasks?: (ownerId: string) => Promise<{
    scanned: number;
    updated: number;
    completed: number;
    failed: number;
    awaiting_approval: number;
    skipped: number;
  }>;
  traceRecorder?: {
    startTrace(input: {
      owner_id: string;
      correlation_id: string;
      root_kind: string;
      root_id?: string | null;
      input_summary?: string;
    }): { trace_id: string };
    finishTrace(
      traceId: string,
      input: {
        owner_id?: string;
        status: 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';
        output_summary?: string | null;
        error_code?: string | null;
        error_message?: string | null;
        verification_status?: 'unknown' | 'pending' | 'verified' | 'failed' | 'not_required';
        metadata?: Record<string, unknown>;
      },
    ): unknown;
  };
}

export interface MissionRuntimeTickReport {
  paused: boolean;
  processed_tasks: number;
  completed_tasks: number;
  failed_tasks: number;
  waiting_for_approval: number;
  reconciled_missions: number;
  recovered_mission_starts: number;
  triggered_schedules: number;
  organisation_dispatches_scanned: number;
  organisation_dispatches_updated: number;
  organisation_dispatches_completed: number;
  organisation_dispatches_failed: number;
  interop_messages_claimed: number;
  interop_messages_completed: number;
  interop_messages_delivered: number;
  interop_messages_failed: number;
  autonomous_tasks_scanned: number;
  autonomous_tasks_updated: number;
  autonomous_tasks_completed: number;
  autonomous_tasks_failed: number;
  duration_ms: number;
  errors: string[];
}

export class MissionRuntime {
  private readonly delegationEngine: DelegationEngine;
  private readonly ceoOrchestrator: CeoOrchestrator;
  private readonly ownerId: () => string;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly intervalMs: number;
  private readonly maxTasksPerTick: number;
  private readonly pauseTaskWorker: (() => void) | null;
  private readonly resumeTaskWorker: (() => void) | null;
  private readonly reconcileOrganisationDispatches: MissionRuntimeOptions['reconcileOrganisationDispatches'];
  private readonly reconcileAutonomousTasks: MissionRuntimeOptions['reconcileAutonomousTasks'];
  private readonly deliverInteropMessages: MissionRuntimeOptions['deliverInteropMessages'];
  private readonly traceRecorder: MissionRuntimeOptions['traceRecorder'];
  private timer: ReturnType<typeof setInterval> | null = null;
  private currentTick: Promise<MissionRuntimeTickReport> | null = null;
  private tickLock: Promise<void> = Promise.resolve();
  private busy = false;
  private shuttingDown = false;
  private paused = false;
  private pauseReason: string | null = null;
  private lastTickAt: string | null = null;
  private lastTick: MissionRuntimeTickReport | null = null;
  private tickCount = 0;

  constructor(options: MissionRuntimeOptions) {
    this.delegationEngine = options.delegationEngine;
    this.ceoOrchestrator = options.ceoOrchestrator;
    this.ownerId = options.ownerId;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.intervalMs = Math.max(250, options.intervalMs ?? 2_000);
    this.maxTasksPerTick = Math.max(1, Math.min(20, options.maxTasksPerTick ?? 6));
    this.pauseTaskWorker = options.pauseTaskWorker ?? null;
    this.resumeTaskWorker = options.resumeTaskWorker ?? null;
    this.reconcileOrganisationDispatches =
      options.reconcileOrganisationDispatches;
    this.reconcileAutonomousTasks = options.reconcileAutonomousTasks;
    this.deliverInteropMessages = options.deliverInteropMessages;
    this.traceRecorder = options.traceRecorder;
  }

  start(): void {
    if (this.timer || this.shuttingDown) return;
    this.timer = setInterval(() => {
      if (this.busy || this.shuttingDown) return;
      this.busy = true;
      this.currentTick = this.tick().finally(() => {
        this.busy = false;
        this.currentTick = null;
      });
    }, this.intervalMs);
  }

  stop(): void {
    this.shuttingDown = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async drain(timeoutMs = 5_000): Promise<{ drained: boolean; timed_out: boolean }> {
    if (!this.currentTick) {
      return { drained: true, timed_out: false };
    }
    const timeout = new Promise<'timeout'>((resolve) => {
      setTimeout(() => resolve('timeout'), Math.max(100, timeoutMs)).unref?.();
    });
    const result = await Promise.race([
      this.currentTick.then(() => 'drained' as const).catch(() => 'drained' as const),
      timeout,
    ]);
    return { drained: result === 'drained', timed_out: result === 'timeout' };
  }

  pause(reason: string, actorId = 'owner'): void {
    this.paused = true;
    this.pauseReason = reason;
    this.pauseTaskWorker?.();
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: actorId,
      event_type: 'runtime.paused',
      resource_type: 'system',
      resource_id: 'mission_runtime',
      action: 'runtime:pause',
      outcome: 'cancelled',
      correlation_id: `corr_runtime_pause_${crypto.randomUUID().slice(0, 8)}`,
      metadata: { reason },
    });
  }

  resume(actorId = 'owner'): void {
    this.paused = false;
    this.pauseReason = null;
    this.resumeTaskWorker?.();
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: actorId,
      event_type: 'runtime.resumed',
      resource_type: 'system',
      resource_id: 'mission_runtime',
      action: 'runtime:resume',
      outcome: 'success',
      correlation_id: `corr_runtime_resume_${crypto.randomUUID().slice(0, 8)}`,
      metadata: {},
    });
  }

  getStatus(): {
    running: boolean;
    paused: boolean;
    pause_reason: string | null;
    interval_ms: number;
    last_tick_at: string | null;
    tick_count: number;
    last_tick: MissionRuntimeTickReport | null;
  } {
    return {
      running: this.timer !== null,
      paused: this.paused,
      pause_reason: this.pauseReason,
      interval_ms: this.intervalMs,
      last_tick_at: this.lastTickAt,
      tick_count: this.tickCount,
      last_tick: this.lastTick,
    };
  }

  tick(): Promise<MissionRuntimeTickReport> {
    const next = this.tickLock.then(async () => {
      const ownerId = this.ownerId();
      const trace = ownerId && this.traceRecorder
        ? this.traceRecorder.startTrace({
            owner_id: ownerId,
            correlation_id: `corr_runtime_tick_${crypto.randomUUID().slice(0, 8)}`,
            root_kind: 'mission_runtime_tick',
            root_id: 'mission_runtime',
            input_summary: 'Mission runtime tick',
          })
        : null;
      try {
        const report = await this.tickInner();
        if (trace) {
          this.traceRecorder?.finishTrace(trace.trace_id, {
            owner_id: ownerId,
            status: report.errors.length > 0 ? 'failed' : 'completed',
            output_summary: `Tick processed ${report.processed_tasks} task(s), ${report.failed_tasks} failed, ${report.triggered_schedules} schedule(s) triggered.`,
            verification_status: report.errors.length > 0 ? 'failed' : 'not_required',
            metadata: { ...report },
          });
        }
        return report;
      } catch (error) {
        if (trace) {
          this.traceRecorder?.finishTrace(trace.trace_id, {
            owner_id: ownerId,
            status: 'failed',
            error_code: 'RUNTIME_TICK_FAILED',
            error_message: error instanceof Error ? error.message : 'Runtime tick failed.',
            verification_status: 'failed',
          });
        }
        throw error;
      }
    });
    this.tickLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async tickInner(): Promise<MissionRuntimeTickReport> {
    const start = Date.now();
    const errors: string[] = [];
    const report: MissionRuntimeTickReport = {
      paused: this.paused,
      processed_tasks: 0,
      completed_tasks: 0,
      failed_tasks: 0,
      waiting_for_approval: 0,
      reconciled_missions: 0,
      recovered_mission_starts: 0,
      triggered_schedules: 0,
      organisation_dispatches_scanned: 0,
      organisation_dispatches_updated: 0,
      organisation_dispatches_completed: 0,
      organisation_dispatches_failed: 0,
      interop_messages_claimed: 0,
      interop_messages_completed: 0,
      interop_messages_delivered: 0,
      interop_messages_failed: 0,
      autonomous_tasks_scanned: 0,
      autonomous_tasks_updated: 0,
      autonomous_tasks_completed: 0,
      autonomous_tasks_failed: 0,
      duration_ms: 0,
      errors,
    };
    this.lastTickAt = this.clock().toISOString();
    this.tickCount += 1;

    if (this.shuttingDown) {
      report.paused = true;
      report.duration_ms = Date.now() - start;
      this.lastTick = report;
      return report;
    }

    if (this.paused) {
      report.duration_ms = Date.now() - start;
      this.lastTick = report;
      return report;
    }

    const correlationId = `corr_runtime_tick_${crypto.randomUUID().slice(0, 8)}`;
    if (this.deliverInteropMessages) {
      try {
        const interop = await this.deliverInteropMessages(this.maxTasksPerTick);
        report.interop_messages_claimed = interop.claimed;
        report.interop_messages_completed = interop.completed;
        report.interop_messages_delivered = interop.delivered;
        report.interop_messages_failed = interop.failed;
      } catch (err) {
        errors.push(
          err instanceof Error ? `interop: ${err.message}` : 'interop: unknown error',
        );
      }
    }
    try {
      if (this.tickCount % 5 === 0) {
        await this.delegationEngine.refreshWorkerHealth();
      }
      this.delegationEngine.watchdogScan();
      const summary = await this.delegationEngine.processQueue(this.maxTasksPerTick);
      report.processed_tasks = summary.processed;
      report.completed_tasks = summary.completed;
      report.failed_tasks = summary.failed;
      report.waiting_for_approval = summary.waiting_for_approval;
    } catch (err) {
      errors.push(
        err instanceof Error ? `queue: ${err.message}` : 'queue: unknown error',
      );
    }

    if (this.reconcileOrganisationDispatches) {
      try {
        const reconciled = await this.reconcileOrganisationDispatches();
        report.organisation_dispatches_scanned = reconciled.scanned;
        report.organisation_dispatches_updated = reconciled.updated;
        report.organisation_dispatches_completed = reconciled.completed;
        report.organisation_dispatches_failed = reconciled.failed;
      } catch (err) {
        errors.push(
          err instanceof Error
            ? `organisation dispatch reconciliation: ${err.message}`
            : 'organisation dispatch reconciliation: unknown error',
        );
      }
    }

    try {
      const ownerId = this.ownerId();
      if (ownerId && this.reconcileAutonomousTasks) {
        const autonomous = await this.reconcileAutonomousTasks(ownerId);
        report.autonomous_tasks_scanned = autonomous.scanned;
        report.autonomous_tasks_updated = autonomous.updated;
        report.autonomous_tasks_completed = autonomous.completed;
        report.autonomous_tasks_failed = autonomous.failed;
      }
    } catch (err) {
      errors.push(
        err instanceof Error
          ? `autonomous task reconciliation: ${err.message}`
          : 'autonomous task reconciliation: unknown error',
      );
    }

    try {
      const ownerId = this.ownerId();
      if (ownerId) {
        const recovered = this.ceoOrchestrator.recoverIncompleteMissionStarts(
          ownerId,
          correlationId,
        );
        report.recovered_mission_starts = recovered.resumed;
        if (recovered.failed > 0) {
          errors.push(`mission start recovery: ${recovered.failed} failed`);
        }
        const missions = this.ceoOrchestrator.reconcileActiveMissions(
          ownerId,
          correlationId,
        );
        report.reconciled_missions = missions.length;
        const schedules = this.ceoOrchestrator.tickMissionSchedules(
          ownerId,
          correlationId,
        );
        report.triggered_schedules = schedules.filter(
          (item) => item.mission_id !== null,
        ).length;
        for (const item of schedules) {
          if (item.error) {
            errors.push(`schedule ${item.schedule.schedule_id}: ${item.error}`);
          }
        }
      }
    } catch (err) {
      errors.push(
        err instanceof Error
          ? `orchestrator: ${err.message}`
          : 'orchestrator: unknown error',
      );
    }

    report.duration_ms = Date.now() - start;
    this.lastTick = report;
    return report;
  }
}
