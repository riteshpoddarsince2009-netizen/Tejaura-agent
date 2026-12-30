import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import { inspectSensitiveData, sensitiveDataError } from "../../core/privacy/index.ts";
import type {
  BusinessBriefContent,
  BusinessBriefContext,
  BusinessBriefInput,
  BusinessBriefRecord,
  BusinessBriefStore,
  BusinessProductRecord,
  BusinessServiceContext,
} from "./business-types.ts";

export const DEFAULT_BUSINESS_BRIEF: BusinessBriefContent = {
  positioning:
    "TEJAURA is the parent brand and operating layer for the digital industry: an " +
    "owner-governed platform that plans, builds, publishes, supports, measures, and " +
    "improves digital businesses through AI agents.",
  offer:
    "AI-drafted business operations: strategy, content, publishing, support, monitoring, " +
    "and reporting. The agent proposes the offer; the owner approves it before use.",
  pricing:
    "Not set. The agent proposes ranges with reasoning; the owner sets the final price. " +
    "No discount, refund, or price change happens without owner approval.",
  ideal_customer:
    "Digital-first founders and small teams building online businesses. This is an AI " +
    "hypothesis and requires owner confirmation.",
  differentiators:
    "Owner-governed autonomy, local or owner-hosted models only, a full audit trail, " +
    "approval gates for sensitive actions, and no paid AI API fallback.",
  tone_rules:
    "Premium, calm, and direct. Bilingual English and Hindi where the audience uses it. " +
    "No hype, no fake urgency, and no claim that the agent has done something it has not done.",
  banned_claims: [
    "guaranteed income",
    "guaranteed growth",
    "100% automation without human approval",
    "unverified performance numbers",
  ],
  channels: ["x", "youtube", "instagram"],
  posting_cadence:
    "Draft cadence: X 3-5 posts per week, YouTube 1 video per week, Instagram 3 posts per " +
    "week. Owner approval is required before each post until a standing quota is granted.",
  kpi_targets: [
    "content shipped per week",
    "qualified leads",
    "approval turnaround time",
    "cost per finished output",
    "revenue",
  ],
  escalation_rules:
    "Escalate refunds, legal claims, pricing changes, security incidents, and anything " +
    "outside approved policy to the owner.",
  refund_policy: "Not set. Every refund requires owner approval.",
  shipping_policy: "Not applicable until a physical product exists.",
  legal_policy:
    "No legal claim without owner approval. No fabricated evidence or unverifiable numbers.",
};

const TEXT_FIELDS = [
  "positioning",
  "offer",
  "pricing",
  "ideal_customer",
  "differentiators",
  "tone_rules",
  "posting_cadence",
  "escalation_rules",
  "refund_policy",
  "shipping_policy",
  "legal_policy",
] as const;

const ARRAY_FIELDS = ["banned_claims", "channels", "kpi_targets"] as const;

function cleanText(value: unknown, maxLen = 4_000): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length > maxLen) return null;
  return trimmed;
}

function cleanList(value: unknown, maxItems = 20): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length > maxItems) return null;
  const cleaned: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > 300) return null;
    cleaned.push(trimmed);
  }
  return cleaned;
}

function mergeContent(input: Partial<BusinessBriefContent>): BusinessBriefContent | null {
  const merged: BusinessBriefContent = {
    ...DEFAULT_BUSINESS_BRIEF,
    ...input,
  };
  for (const field of TEXT_FIELDS) {
    const value = cleanText(merged[field]);
    if (value === null) return null;
    merged[field] = value;
  }
  for (const field of ARRAY_FIELDS) {
    const value = cleanList(merged[field]);
    if (value === null) return null;
    merged[field] = value;
  }
  return merged;
}

function formatBrief(brief: BusinessBriefRecord | null): string {
  const content = brief ?? DEFAULT_BUSINESS_BRIEF;
  return [
    `Positioning: ${content.positioning}`,
    `Offer: ${content.offer}`,
    `Pricing: ${content.pricing}`,
    `Ideal customer: ${content.ideal_customer}`,
    `Differentiators: ${content.differentiators}`,
    `Tone rules: ${content.tone_rules}`,
    `Banned claims: ${content.banned_claims.join("; ")}`,
    `Channels: ${content.channels.join(", ")}`,
    `Posting cadence: ${content.posting_cadence}`,
    `KPI targets: ${content.kpi_targets.join("; ")}`,
    `Escalation rules: ${content.escalation_rules}`,
    `Refund policy: ${content.refund_policy}`,
    `Shipping policy: ${content.shipping_policy}`,
    `Legal policy: ${content.legal_policy}`,
  ].join("\n");
}

export class BusinessService {
  private readonly store: BusinessBriefStore;
  private readonly auditLogger?: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: {
    store: BusinessBriefStore;
    auditLogger?: AuditLogger;
    clock?: () => Date;
  }) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  getDefaultBrief(): BusinessBriefContent {
    return { ...DEFAULT_BUSINESS_BRIEF };
  }

  getLatestBrief(ownerId: string, productId?: string | null): BusinessBriefRecord | null {
    return this.store.getLatestBrief(ownerId, productId);
  }

  getApprovedBrief(ownerId: string, productId?: string | null): BusinessBriefRecord | null {
    return this.store.getApprovedBrief(ownerId, productId);
  }

  listBriefs(ownerId: string, productId?: string | null, limit?: number): BusinessBriefRecord[] {
    return this.store.listBriefs(ownerId, productId, limit);
  }

  createDraft(
    input: BusinessBriefInput,
    ctx: BusinessServiceContext,
  ): { ok: true; brief: BusinessBriefRecord } | { ok: false; code: string; error: string } {
    const content = mergeContent(input.content ?? {});
    if (!content) {
      return {
        ok: false,
        code: "INVALID_BRIEF",
        error: "Business brief contains invalid text or list values.",
      };
    }
    const privacy = inspectSensitiveData(JSON.stringify(content));
    if (privacy.blocked) {
      return {
        ok: false,
        code: "SENSITIVE_DATA_BLOCKED",
        error: sensitiveDataError(privacy.categories),
      };
    }

    const productId = input.product_id ?? null;
    if (productId !== null) {
      const products = this.store.listProducts(ctx.owner_id, 200);
      if (!products.some((product) => product.product_id === productId)) {
        return {
          ok: false,
          code: "PRODUCT_NOT_FOUND",
          error: `Business product "${productId}" was not found.`,
        };
      }
    }

    const latest = this.store.getLatestBrief(ctx.owner_id, productId);
    const nowIso = this.clock().toISOString();
    const brief: BusinessBriefRecord = {
      brief_id: `brief_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      product_id: productId,
      version: (latest?.version ?? 0) + 1,
      status: "draft",
      ...content,
      approved_at: null,
      approved_by: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const created = this.store.createBrief(brief);
    this.audit(ctx, "business.brief.drafted", created, "business:brief:draft");
    return { ok: true, brief: created };
  }

  approveBrief(
    briefId: string,
    ctx: BusinessServiceContext,
  ):
    | { ok: true; brief: BusinessBriefRecord }
    | { ok: false; code: string; error: string; http_status: number } {
    if (ctx.actor.type !== "owner") {
      return {
        ok: false,
        code: "OWNER_ONLY",
        error: "Only the owner can approve a business brief.",
        http_status: 403,
      };
    }
    const brief = this.store.getBrief(briefId, ctx.owner_id);
    if (!brief) {
      return {
        ok: false,
        code: "BRIEF_NOT_FOUND",
        error: "Business brief was not found.",
        http_status: 404,
      };
    }
    if (brief.status === "approved") {
      return { ok: true, brief };
    }
    if (brief.status === "archived") {
      return {
        ok: false,
        code: "BRIEF_ARCHIVED",
        error: "An archived brief cannot be approved.",
        http_status: 409,
      };
    }

    const nowIso = this.clock().toISOString();
    this.store.archiveApprovedBriefs(ctx.owner_id, brief.product_id, briefId, nowIso);
    const approved = this.store.updateBriefStatus(
      briefId,
      ctx.owner_id,
      "approved",
      ctx.actor.id,
      nowIso,
      nowIso,
    );
    if (!approved) {
      return {
        ok: false,
        code: "BRIEF_NOT_FOUND",
        error: "Business brief was not found.",
        http_status: 404,
      };
    }
    this.audit(ctx, "business.brief.approved", approved, "business:brief:approve");
    return { ok: true, brief: approved };
  }

  briefContext(
    ownerId: string,
    options?: { productId?: string | null; maxChars?: number },
  ): BusinessBriefContext {
    const maxChars = Math.min(Math.max(options?.maxChars ?? 4_000, 500), 12_000);
    const approved = this.store.getApprovedBrief(ownerId, options?.productId);
    const brief = approved ?? this.store.getLatestBrief(ownerId, options?.productId);
    const status = brief?.status ?? "draft";
    const header =
      status === "approved"
        ? `Approved business brief (version ${brief!.version}).`
        : `DRAFT business brief (version ${brief?.version ?? 0}). Not approved. ` +
          "Use it for internal drafts only; do not publish or spend against it.";
    const body = formatBrief(brief);
    const full = `${header}\n${body}`;
    const truncated = full.length > maxChars;
    return {
      text: truncated ? full.slice(0, maxChars) : full,
      brief_id: brief?.brief_id ?? null,
      version: brief?.version ?? 0,
      status,
      persisted: brief !== null,
      unapproved: status !== "approved",
      truncated,
    };
  }

  checkBannedClaims(
    ownerId: string,
    text: string,
    productId?: string | null,
  ):
    | { ok: true; brief_id: string | null; version: number }
    | {
        ok: false;
        code: "MISSING_APPROVED_BRIEF" | "BANNED_CLAIM";
        error: string;
        violations: string[];
        brief_id: string | null;
        version: number;
      } {
    const approved = this.store.getApprovedBrief(ownerId, productId);
    if (!approved) {
      return {
        ok: false,
        code: "MISSING_APPROVED_BRIEF",
        error: "Public content requires an owner-approved business brief.",
        violations: [],
        brief_id: null,
        version: 0,
      };
    }
    const haystack = text.toLowerCase();
    const violations = approved.banned_claims.filter((claim) => {
      const needle = claim.trim().toLowerCase();
      return needle.length > 0 && haystack.includes(needle);
    });
    if (violations.length > 0) {
      return {
        ok: false,
        code: "BANNED_CLAIM",
        error: `Draft contains banned claims: ${violations.join("; ")}.`,
        violations,
        brief_id: approved.brief_id,
        version: approved.version,
      };
    }
    return { ok: true, brief_id: approved.brief_id, version: approved.version };
  }

  createProduct(
    input: { name: string; description?: string },
    ctx: BusinessServiceContext,
  ): { ok: true; product: BusinessProductRecord } | { ok: false; code: string; error: string } {
    const name = cleanText(input.name, 120);
    const description = cleanText(input.description ?? "", 2_000);
    if (!name || name.length < 2 || description === null) {
      return {
        ok: false,
        code: "INVALID_PRODUCT",
        error: "Product name or description is invalid.",
      };
    }
    const privacy = inspectSensitiveData(`${name}\n${description}`);
    if (privacy.blocked) {
      return {
        ok: false,
        code: "SENSITIVE_DATA_BLOCKED",
        error: sensitiveDataError(privacy.categories),
      };
    }
    const nowIso = this.clock().toISOString();
    const product: BusinessProductRecord = {
      product_id: `product_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      name,
      description,
      status: "draft",
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const created = this.store.createProduct(product);
    this.audit(ctx, "business.product.created", created, "business:product:create");
    return { ok: true, product: created };
  }

  listProducts(ownerId: string, limit?: number): BusinessProductRecord[] {
    return this.store.listProducts(ownerId, limit);
  }

  private audit(
    ctx: BusinessServiceContext,
    eventType: string,
    resource: { brief_id?: string; product_id?: string | null; version?: number },
    action: string,
  ): void {
    this.auditLogger?.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "business",
      resource_id: resource.brief_id ?? resource.product_id ?? "business",
      action,
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: { version: resource.version ?? 1 },
    });
  }
}
