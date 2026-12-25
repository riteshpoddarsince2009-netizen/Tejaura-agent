export interface WebhookReplayGuardOptions {
  ttl_ms?: number;
  max_entries?: number;
  clock?: () => number;
}

export class WebhookReplayGuard {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly clock: () => number;
  private readonly seen = new Map<string, number>();

  constructor(options: WebhookReplayGuardOptions = {}) {
    this.ttlMs = options.ttl_ms ?? 10 * 60 * 1_000;
    this.maxEntries = options.max_entries ?? 5_000;
    this.clock = options.clock ?? (() => Date.now());
  }

  begin(key: string): boolean {
    this.prune();
    if (this.seen.has(key)) return false;
    if (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    this.seen.set(key, this.clock());
    return true;
  }

  release(key: string): void {
    this.seen.delete(key);
  }

  private prune(): void {
    const cutoff = this.clock() - this.ttlMs;
    for (const [key, seenAt] of this.seen) {
      if (seenAt > cutoff) break;
      this.seen.delete(key);
    }
  }
}
