import type { PolicyActor } from '../../core/policy/index.ts';

export const BILLING_CURRENCIES = ['INR', 'USD'] as const;
export type BillingCurrency = (typeof BILLING_CURRENCIES)[number];

export type BillingIntentStatus = 'owner_authorized' | 'cancelled';

export interface BillingIntentRecord {
  intent_id: string;
  owner_id: string;
  amount_minor: number;
  currency: BillingCurrency;
  vendor: string;
  purpose: string;
  status: BillingIntentStatus;
  client_request_id: string | null;
  approval_id: string | null;
  metadata: Record<string, string | number | boolean>;
  created_at: string;
  updated_at: string;
}

export interface BillingIntentInput {
  amount_minor: number;
  currency: BillingCurrency;
  vendor: string;
  purpose: string;
  client_request_id?: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface BillingStore {
  create(record: BillingIntentRecord): BillingIntentRecord;
  get(intentId: string, ownerId: string): BillingIntentRecord | null;
  getByClientRequestId(
    ownerId: string,
    clientRequestId: string,
  ): BillingIntentRecord | null;
  list(ownerId: string, limit?: number): BillingIntentRecord[];
  updateStatus(
    intentId: string,
    ownerId: string,
    status: BillingIntentStatus,
    updatedAt: string,
  ): BillingIntentRecord | null;
}

export interface BillingContext {
  actor: PolicyActor;
  correlation_id: string;
  owner_confirmed_l4?: boolean;
}
