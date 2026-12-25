export const REVENUE_PROVIDERS = ['payoneer', 'stripe', 'manual'] as const;
export type RevenueProvider = (typeof REVENUE_PROVIDERS)[number];

export const REVENUE_EVENT_TYPES = [
  'payment_received',
  'payout',
  'refund',
  'fee',
  'subscription_payment',
] as const;
export type RevenueEventType = (typeof REVENUE_EVENT_TYPES)[number];

export const REVENUE_STATUSES = ['received', 'pending', 'failed', 'refunded'] as const;
export type RevenueStatus = (typeof REVENUE_STATUSES)[number];

export interface RevenueEventRecord {
  event_id: string;
  owner_id: string;
  provider: RevenueProvider;
  event_type: RevenueEventType;
  amount_minor: number;
  currency: string;
  status: RevenueStatus;
  external_id: string;
  description: string;
  metadata: Record<string, string | number | boolean>;
  occurred_at: string;
  created_at: string;
}

export interface RevenueEventInput {
  provider: RevenueProvider;
  event_type: RevenueEventType;
  amount_minor: number;
  currency: string;
  status?: RevenueStatus;
  external_id?: string;
  description?: string;
  metadata?: Record<string, string | number | boolean>;
  occurred_at?: string;
}

export interface RevenueStore {
  close(): void;
  create(record: RevenueEventRecord): RevenueEventRecord;
  getByExternalId(
    ownerId: string,
    provider: RevenueProvider,
    externalId: string,
  ): RevenueEventRecord | null;
  list(ownerId: string, limit: number): RevenueEventRecord[];
  summarize(ownerId: string): RevenueSummary;
}

export interface RevenueCurrencySummary {
  currency: string;
  total_received_minor: number;
  payment_count: number;
}

export interface RevenueSummary {
  total_received_minor: number;
  payment_count: number;
  currency: string | null;
  by_currency: RevenueCurrencySummary[];
  last_payment_at: string | null;
}

export interface RevenueContext {
  actor: { id: string; type: 'owner' | 'agent' | 'system' | 'adapter' };
  owner_id: string;
  correlation_id: string;
}
