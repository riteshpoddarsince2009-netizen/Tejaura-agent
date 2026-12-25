import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import {
  inspectSensitiveData,
  sensitiveDataError,
} from '../../core/privacy/index.ts';
import {
  REVENUE_EVENT_TYPES,
  REVENUE_PROVIDERS,
  REVENUE_STATUSES,
  type RevenueContext,
  type RevenueEventInput,
  type RevenueEventRecord,
  type RevenueProvider,
  type RevenueStatus,
  type RevenueStore,
  type RevenueSummary,
} from './revenue-types.ts';

const MAX_AMOUNT_MINOR = 100_000_000_000;
const EXTERNAL_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,127}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export interface RevenueOutcome<T> {
  ok: boolean;
  data?: T;
  code?: string;
  error?: string;
  http_status?: number;
}

export interface RevenueRecordResult {
  event: RevenueEventRecord;
  duplicate: boolean;
}

export interface RevenueServiceOptions {
  store: RevenueStore;
  auditLogger: AuditLogger;
  clock: () => Date;
}

function cleanText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

function cleanMetadata(
  value: unknown,
): Record<string, string | number | boolean> | null {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 20) return null;
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, item] of entries) {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(key)) return null;
    if (
      typeof item !== 'string' &&
      typeof item !== 'number' &&
      typeof item !== 'boolean'
    ) {
      return null;
    }
    if (typeof item === 'string') {
      if (item.length > 300 || inspectSensitiveData(item).blocked) return null;
      clean[key] = item;
    } else if (typeof item === 'number') {
      if (!Number.isFinite(item)) return null;
      clean[key] = item;
    } else {
      clean[key] = item;
    }
  }
  if (JSON.stringify(clean).length > 4_000) return null;
  return clean;
}

export class RevenueService {
  private readonly store: RevenueStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: RevenueServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock;
  }

  listEvents(ctx: RevenueContext, limit = 20): RevenueOutcome<{
    events: RevenueEventRecord[];
    summary: RevenueSummary;
  }> {
    const safeLimit = Number.isFinite(limit)
      ? Math.max(1, Math.min(100, Math.trunc(limit)))
      : 20;
    return {
      ok: true,
      data: {
        events: this.store.list(ctx.owner_id, safeLimit),
        summary: this.store.summarize(ctx.owner_id),
      },
    };
  }

  record(
    ctx: RevenueContext,
    input: RevenueEventInput,
  ): RevenueOutcome<RevenueRecordResult> {
    const provider = input?.provider;
    if (
      typeof provider !== 'string' ||
      !REVENUE_PROVIDERS.includes(provider as RevenueProvider)
    ) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_PROVIDER',
        error: `Provider must be one of: ${REVENUE_PROVIDERS.join(', ')}.`,
        http_status: 400,
      };
    }

    const eventType = input?.event_type;
    if (
      typeof eventType !== 'string' ||
      !REVENUE_EVENT_TYPES.includes(eventType as RevenueEventInput['event_type'])
    ) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_EVENT_TYPE',
        error: `Event type must be one of: ${REVENUE_EVENT_TYPES.join(', ')}.`,
        http_status: 400,
      };
    }

    const amount = input?.amount_minor;
    if (
      typeof amount !== 'number' ||
      !Number.isInteger(amount) ||
      amount <= 0 ||
      amount > MAX_AMOUNT_MINOR
    ) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_AMOUNT',
        error: 'Amount must be a positive integer in minor currency units within the allowed limit.',
        http_status: 400,
      };
    }

    const currency = typeof input?.currency === 'string' ? input.currency.trim().toUpperCase() : '';
    if (!CURRENCY_PATTERN.test(currency)) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_CURRENCY',
        error: 'Currency must be a three-letter ISO code.',
        http_status: 400,
      };
    }

    const status = input?.status ?? 'received';
    if (
      typeof status !== 'string' ||
      !REVENUE_STATUSES.includes(status as RevenueStatus)
    ) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_STATUS',
        error: `Status must be one of: ${REVENUE_STATUSES.join(', ')}.`,
        http_status: 400,
      };
    }

    const externalId =
      input?.external_id === undefined
        ? `manual_${crypto.randomUUID()}`
        : cleanText(input.external_id, 3, 128);
    if (!externalId || !EXTERNAL_ID_PATTERN.test(externalId)) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_EXTERNAL_ID',
        error: 'External ID must be 3-128 characters and use letters, numbers, dots, colons, underscores, or hyphens.',
        http_status: 400,
      };
    }

    const description =
      input?.description === undefined
        ? ''
        : cleanText(input.description, 0, 500);
    if (description === null) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_DESCRIPTION',
        error: 'Description must be at most 500 characters with no control characters.',
        http_status: 400,
      };
    }
    if (description && inspectSensitiveData(description).blocked) {
      return {
        ok: false,
        code: 'SENSITIVE_PAYMENT_DATA_BLOCKED',
        error: sensitiveDataError(inspectSensitiveData(description).categories),
        http_status: 400,
      };
    }

    const metadata = cleanMetadata(input?.metadata);
    if (!metadata) {
      return {
        ok: false,
        code: 'INVALID_REVENUE_METADATA',
        error: 'Metadata must be a flat object of bounded scalar values with no sensitive data.',
        http_status: 400,
      };
    }

    let occurredAt = this.clock().toISOString();
    if (input?.occurred_at !== undefined) {
      const parsed = new Date(input.occurred_at);
      if (Number.isNaN(parsed.getTime())) {
        return {
          ok: false,
          code: 'INVALID_REVENUE_OCCURRED_AT',
          error: 'occurred_at must be a valid ISO timestamp.',
          http_status: 400,
        };
      }
      occurredAt = parsed.toISOString();
    }

    const existing = this.store.getByExternalId(
      ctx.owner_id,
      provider as RevenueProvider,
      externalId,
    );
    if (existing) {
      return { ok: true, data: { event: existing, duplicate: true } };
    }

    const nowIso = this.clock().toISOString();
    const record: RevenueEventRecord = {
      event_id: `rev_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      provider: provider as RevenueProvider,
      event_type: eventType as RevenueEventRecord['event_type'],
      amount_minor: amount,
      currency,
      status: status as RevenueStatus,
      external_id: externalId,
      description,
      metadata,
      occurred_at: occurredAt,
      created_at: nowIso,
    };
    const stored = this.store.create(record);
    const duplicate = stored.event_id !== record.event_id;

    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'revenue.event.recorded',
      resource_type: 'revenue',
      resource_id: stored.event_id,
      action: 'revenue:record',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        provider: stored.provider,
        event_type: stored.event_type,
        amount_minor: stored.amount_minor,
        currency: stored.currency,
        status: stored.status,
        duplicate,
      },
    });

    return { ok: true, data: { event: stored, duplicate } };
  }
}
