import type { PolicyActor } from '../../core/policy/index.ts';

export const BUSINESS_BRIEF_STATUSES = ['draft', 'approved', 'archived'] as const;
export type BusinessBriefStatus = (typeof BUSINESS_BRIEF_STATUSES)[number];

export const BUSINESS_PRODUCT_STATUSES = ['draft', 'active', 'paused', 'retired'] as const;
export type BusinessProductStatus = (typeof BUSINESS_PRODUCT_STATUSES)[number];

export interface BusinessBriefContent {
  positioning: string;
  offer: string;
  pricing: string;
  ideal_customer: string;
  differentiators: string;
  tone_rules: string;
  banned_claims: string[];
  channels: string[];
  posting_cadence: string;
  kpi_targets: string[];
  escalation_rules: string;
  refund_policy: string;
  shipping_policy: string;
  legal_policy: string;
}

export interface BusinessBriefRecord extends BusinessBriefContent {
  brief_id: string;
  owner_id: string;
  product_id: string | null;
  version: number;
  status: BusinessBriefStatus;
  approved_at: string | null;
  approved_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessProductRecord {
  product_id: string;
  owner_id: string;
  name: string;
  description: string;
  status: BusinessProductStatus;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface BusinessBriefInput {
  product_id?: string | null;
  content: Partial<BusinessBriefContent>;
}

export interface BusinessServiceContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export interface BusinessBriefContext {
  text: string;
  brief_id: string | null;
  version: number;
  status: BusinessBriefStatus;
  persisted: boolean;
  unapproved: boolean;
  truncated: boolean;
}

export interface BusinessBriefStore {
  createBrief(record: BusinessBriefRecord): BusinessBriefRecord;
  getBrief(briefId: string, ownerId: string): BusinessBriefRecord | null;
  getLatestBrief(ownerId: string, productId?: string | null): BusinessBriefRecord | null;
  getApprovedBrief(ownerId: string, productId?: string | null): BusinessBriefRecord | null;
  listBriefs(ownerId: string, productId?: string | null, limit?: number): BusinessBriefRecord[];
  archiveApprovedBriefs(
    ownerId: string,
    productId: string | null,
    exceptBriefId: string,
    updatedAt: string,
  ): number;
  updateBriefStatus(
    briefId: string,
    ownerId: string,
    status: BusinessBriefStatus,
    approvedBy: string | null,
    approvedAt: string | null,
    updatedAt: string,
  ): BusinessBriefRecord | null;
  createProduct(record: BusinessProductRecord): BusinessProductRecord;
  listProducts(ownerId: string, limit?: number): BusinessProductRecord[];
  close(): void;
}
