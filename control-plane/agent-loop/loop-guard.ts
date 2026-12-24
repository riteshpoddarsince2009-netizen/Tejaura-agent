import crypto from 'node:crypto';

export interface AgentLoopGuardOptions {
  enabled?: boolean;
  maxIdenticalCalls?: number;
  pingPongWindow?: number;
  warnBeforeBlock?: boolean;
}

export interface AgentLoopGuardVerdict {
  blocked: boolean;
  warned: boolean;
  reason: string;
}

const DEFAULT_MAX_IDENTICAL_CALLS = 3;
const DEFAULT_PING_PONG_WINDOW = 6;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.keys(record)
      .sort()
      .reduce<Record<string, unknown>>((result, key) => {
        result[key] = canonicalize(record[key]);
        return result;
      }, {});
  }
  return value;
}

function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(canonicalize(value));
  } catch {
    return String(value);
  }
}

function callHash(toolName: string, args: Record<string, unknown>): string {
  return crypto
    .createHash('sha256')
    .update(`${toolName}:${stableStringify(args)}`)
    .digest('hex')
    .slice(0, 16);
}

/**
 * Detects degenerate agent loops before the step budget is exhausted.
 *
 * The guard is intentionally deterministic and backend-independent: the same
 * inputs always produce the same verdict. It never blocks the first occurrence
 * of a call, and different arguments are tracked independently.
 */
export class AgentLoopGuard {
  private readonly enabled: boolean;
  private readonly maxIdenticalCalls: number;
  private readonly pingPongWindow: number;
  private readonly warnBeforeBlock: boolean;
  private readonly callCounts = new Map<string, number>();
  private readonly callSequence: string[] = [];
  private readonly warnedCycles = new Set<string>();

  constructor(options: AgentLoopGuardOptions = {}) {
    this.enabled = options.enabled !== false;
    this.maxIdenticalCalls = Math.max(
      1,
      Math.floor(options.maxIdenticalCalls ?? DEFAULT_MAX_IDENTICAL_CALLS),
    );
    this.pingPongWindow = Math.max(
      4,
      Math.floor(options.pingPongWindow ?? DEFAULT_PING_PONG_WINDOW),
    );
    this.warnBeforeBlock = options.warnBeforeBlock !== false;
  }

  check(toolName: string, args: Record<string, unknown>): AgentLoopGuardVerdict {
    if (!this.enabled) {
      return { blocked: false, warned: false, reason: '' };
    }

    const hash = callHash(toolName, args);
    const count = (this.callCounts.get(hash) ?? 0) + 1;
    this.callCounts.set(hash, count);

    if (count > this.maxIdenticalCalls) {
      return this.verdict(
        `Identical call to "${toolName}" repeated ${count} times (max ${this.maxIdenticalCalls}).`,
        `identical:${hash}`,
      );
    }

    this.callSequence.push(hash);
    if (
      this.callSequence.length >= this.pingPongWindow &&
      this.isPingPong()
    ) {
      return this.verdict(
        'Repetitive tool-calling pattern detected (ping-pong).',
        'ping_pong',
      );
    }

    return { blocked: false, warned: false, reason: '' };
  }

  reset(): void {
    this.callCounts.clear();
    this.callSequence.length = 0;
    this.warnedCycles.clear();
  }

  private verdict(reason: string, cycleKey: string): AgentLoopGuardVerdict {
    if (this.warnBeforeBlock && !this.warnedCycles.has(cycleKey)) {
      this.warnedCycles.add(cycleKey);
      return { blocked: false, warned: true, reason };
    }
    return { blocked: true, warned: false, reason };
  }

  private isPingPong(): boolean {
    for (const period of [2, 3]) {
      const window = period * 2;
      if (this.callSequence.length < window) continue;
      const tail = this.callSequence.slice(-window);
      if (tail.every((hash, index) => hash === tail[index % period])) {
        return true;
      }
    }
    return false;
  }
}
