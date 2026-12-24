export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retry_after_ms: number;
}

export class ConnectionRateLimiter {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();
  private readonly capacity: number;
  private readonly refillPerMs: number;
  private readonly clock: () => number;

  constructor(options: { capacity: number; refillPerSecond: number; clock?: () => number }) {
    this.capacity = Math.max(1, options.capacity);
    this.refillPerMs = Math.max(0.001, options.refillPerSecond) / 1000;
    this.clock = options.clock ?? (() => Date.now());
  }

  consume(key: string, cost = 1): RateLimitDecision {
    const now = this.clock();
    const bucket = this.buckets.get(key) ?? { tokens: this.capacity, updatedAt: now };
    const elapsed = Math.max(0, now - bucket.updatedAt);
    bucket.tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerMs);
    bucket.updatedAt = now;
    if (bucket.tokens < cost) {
      const needed = cost - bucket.tokens;
      this.buckets.set(key, bucket);
      return {
        allowed: false,
        remaining: Math.floor(bucket.tokens),
        retry_after_ms: Math.ceil(needed / this.refillPerMs),
      };
    }
    bucket.tokens -= cost;
    this.buckets.set(key, bucket);
    return { allowed: true, remaining: Math.floor(bucket.tokens), retry_after_ms: 0 };
  }
}
