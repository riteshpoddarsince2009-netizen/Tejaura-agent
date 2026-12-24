import type { ContextService } from './context-service.ts';

export interface ContextConsolidationSchedulerOptions {
  contextService: ContextService;
  ownerIds: () => string[];
  intervalMs?: number;
  clock?: () => Date;
  onError?: (error: Error) => void;
}

export interface ContextConsolidationRun {
  owners: number;
  expired: number;
  merged: number;
  errors: string[];
}

export class ContextConsolidationScheduler {
  private readonly contextService: ContextService;
  private readonly ownerIds: () => string[];
  private readonly intervalMs: number;
  private readonly clock: () => Date;
  private readonly onError?: (error: Error) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(options: ContextConsolidationSchedulerOptions) {
    this.contextService = options.contextService;
    this.ownerIds = options.ownerIds;
    this.intervalMs = Math.max(60_000, options.intervalMs ?? 24 * 60 * 60 * 1000);
    this.clock = options.clock ?? (() => new Date());
    this.onError = options.onError;
  }

  start(options: { run_immediately?: boolean } = {}): void {
    if (this.timer) return;
    if (options.run_immediately) void this.runNow();
    this.timer = setInterval(() => {
      void this.runNow();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  async runNow(): Promise<ContextConsolidationRun> {
    if (this.running) {
      return { owners: 0, expired: 0, merged: 0, errors: ['consolidation already running'] };
    }
    this.running = true;
    const result: ContextConsolidationRun = { owners: 0, expired: 0, merged: 0, errors: [] };
    try {
      const now = this.clock().toISOString();
      for (const ownerId of this.ownerIds()) {
        try {
          const consolidated = this.contextService.consolidate(
            {
              actor: {
                id: ownerId,
                type: 'owner',
                trusted_autonomy_level: 'L4',
                trusted_authenticated: true,
              },
              owner_id: ownerId,
              correlation_id: `corr_context_consolidation_${ownerId}`,
            },
            { now },
          );
          result.owners += 1;
          result.expired += consolidated.expired;
          result.merged += consolidated.merged;
        } catch (err) {
          const error = err instanceof Error ? err : new Error(String(err));
          result.errors.push(`${ownerId}: ${error.message}`);
          this.onError?.(error);
        }
      }
      return result;
    } finally {
      this.running = false;
    }
  }
}
