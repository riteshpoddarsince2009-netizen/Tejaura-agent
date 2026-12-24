import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import {
  inspectSensitiveData,
  sensitiveDataError,
} from '../../core/privacy/index.ts';
import { evaluatePolicyWithAudit } from '../../core/policy/index.ts';
import type {
  BillingContext,
  BillingCurrency,
  BillingIntentInput,
  BillingIntentRecord,
  BillingStore,
} from './billing-types.ts';
import { BILLING_CURRENCIES } from './billing-types.ts';

const MAX_AMOUNT_MINOR = 100_000_000_000;
const CLIENT_REQUEST_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/;

export interface BillingOutcome<T> {
  ok: boolean;
  data?: T;
  code?: string;
  error?: string;
  http_status?: number;
}

export interface BillingServiceOptions {
  store: BillingStore;
  auditLogger: AuditLogger;
  clock: () => Date;
  systemConfig: unknown;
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

export class BillingService {
  private readonly store: BillingStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly systemConfig: unknown;

  constructor(options: BillingServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock;
    this.systemConfig = options.systemConfig;
  }

  listIntents(ctx: BillingContext, limit = 50): BillingOutcome<BillingIntentRecord[]> {
    return { ok: true, data: this.store.list(ctx.actor.id, limit) };
  }

  createIntent(
    input: BillingIntentInput,
    ctx: BillingContext,
  ): BillingOutcome<BillingIntentRecord> {
    if (ctx.owner_confirmed_l4 !== true) {
      return {
        ok: false,
        code: 'L4_CONFIRMATION_REQUIRED',
        error: 'Payment and billing actions require explicit L4 owner confirmation.',
        http_status: 403,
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
        code: 'INVALID_BILLING_AMOUNT',
        error: 'Amount must be a positive integer in minor currency units within the allowed limit.',
        http_status: 400,
      };
    }

    const currency = input?.currency;
    if (
      typeof currency !== 'string' ||
      !BILLING_CURRENCIES.includes(currency as BillingCurrency)
    ) {
      return {
        ok: false,
        code: 'INVALID_BILLING_CURRENCY',
        error: `Currency must be one of: ${BILLING_CURRENCIES.join(', ')}.`,
        http_status: 400,
      };
    }

    const vendor = cleanText(input?.vendor, 2, 120);
    const purpose = cleanText(input?.purpose, 3, 500);
    if (!vendor || !purpose) {
      return {
        ok: false,
        code: 'INVALID_BILLING_INTENT',
        error: 'Vendor and purpose are required and must be within length limits.',
        http_status: 400,
      };
    }

    const combined = inspectSensitiveData(`${vendor}\n${purpose}`);
    if (combined.blocked) {
      return {
        ok: false,
        code: 'SENSITIVE_PAYMENT_DATA_BLOCKED',
        error: sensitiveDataError(combined.categories),
        http_status: 400,
      };
    }

    const metadata = cleanMetadata(input?.metadata);
    if (!metadata) {
      return {
        ok: false,
        code: 'INVALID_BILLING_METADATA',
        error: 'Metadata must be a flat object of bounded scalar values with no sensitive data.',
        http_status: 400,
      };
    }

    const clientRequestId =
      input?.client_request_id === undefined
        ? null
        : cleanText(input.client_request_id, 8, 128);
    if (
      input?.client_request_id !== undefined &&
      (!clientRequestId || !CLIENT_REQUEST_PATTERN.test(clientRequestId))
    ) {
      return {
        ok: false,
        code: 'INVALID_CLIENT_REQUEST_ID',
        error: 'Client request ID must be 8-128 characters and use letters, numbers, dots, colons, underscores, or hyphens.',
        http_status: 400,
      };
    }

    if (clientRequestId) {
      const existing = this.store.getByClientRequestId(ctx.actor.id, clientRequestId);
      if (existing) {
        return { ok: true, data: existing };
      }
    }

    const nowIso = this.clock().toISOString();
    const intentId = `bil_${crypto.randomUUID()}`;
    const policy = evaluatePolicyWithAudit({
      actor: ctx.actor,
      action: 'billing:transact',
      resource: { id: `billing:${intentId}`, type: 'billing' },
      environment: 'local',
      declared_scopes: ['billing:transact'],
      approval: null,
      owner_confirmed_l4: true,
      now: this.clock(),
      system_config: this.systemConfig,
      audit_logger: this.auditLogger,
      correlation_id: ctx.correlation_id,
    });
    if (!policy.allowed) {
      return {
        ok: false,
        code: policy.reason_code,
        error: policy.reason,
        http_status: 403,
      };
    }

    const record: BillingIntentRecord = {
      intent_id: intentId,
      owner_id: ctx.actor.id,
      amount_minor: amount,
      currency: currency as BillingCurrency,
      vendor,
      purpose,
      status: 'owner_authorized',
      client_request_id: clientRequestId,
      approval_id: null,
      metadata,
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.store.create(record);
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'billing.intent_authorized',
      resource_type: 'billing',
      resource_id: intentId,
      action: 'billing:transact',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        amount_minor: amount,
        currency,
        vendor,
        status: record.status,
      },
    });

    return { ok: true, data: record };
  }

  cancelIntent(
    intentId: string,
    ctx: BillingContext,
  ): BillingOutcome<BillingIntentRecord> {
    if (ctx.owner_confirmed_l4 !== true) {
      return {
        ok: false,
        code: 'L4_CONFIRMATION_REQUIRED',
        error: 'Payment and billing actions require explicit L4 owner confirmation.',
        http_status: 403,
      };
    }

    const existing = this.store.get(intentId, ctx.actor.id);
    if (!existing) {
      return {
        ok: false,
        code: 'BILLING_INTENT_NOT_FOUND',
        error: `Billing intent "${intentId}" was not found.`,
        http_status: 404,
      };
    }
    if (existing.status === 'cancelled') {
      return { ok: true, data: existing };
    }

    const policy = evaluatePolicyWithAudit({
      actor: ctx.actor,
      action: 'billing:transact',
      resource: { id: `billing:${intentId}`, type: 'billing' },
      environment: 'local',
      declared_scopes: ['billing:transact'],
      approval: null,
      owner_confirmed_l4: true,
      now: this.clock(),
      system_config: this.systemConfig,
      audit_logger: this.auditLogger,
      correlation_id: ctx.correlation_id,
    });
    if (!policy.allowed) {
      return {
        ok: false,
        code: policy.reason_code,
        error: policy.reason,
        http_status: 403,
      };
    }

    const updated = this.store.updateStatus(
      intentId,
      ctx.actor.id,
      'cancelled',
      this.clock().toISOString(),
    );
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'billing.intent_cancelled',
      resource_type: 'billing',
      resource_id: intentId,
      action: 'billing:transact',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: { status: 'cancelled' },
    });
    return { ok: true, data: updated ?? existing };
  }
}
