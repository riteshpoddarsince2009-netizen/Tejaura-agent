import crypto from "node:crypto";

import { inspectSensitiveData } from "../../core/privacy/index.ts";
import type {
  ResearchEvidenceRecord,
  ResearchServiceOptions,
  ResearchSourceRecord,
  ResearchTruthClass,
} from "./research-types.ts";

export interface ResearchContext {
  actor: { id: string; type: "owner" | "agent" | "system" | "adapter" | "policy_engine" };
  owner_id: string;
  correlation_id: string;
}

export type ResearchOutcome<T> = { ok: true; data: T } | { ok: false; code: string; error: string };

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = match ? stripHtml(match[1]!) : "";
  return title.slice(0, 200) || "Untitled source";
}

function truthClassFor(domain: string): { truth_class: ResearchTruthClass; confidence: number } {
  if (domain.endsWith(".gov") || domain.endsWith(".gov.in") || domain.endsWith(".mil")) {
    return { truth_class: "official", confidence: 0.9 };
  }
  if (domain.endsWith(".edu") || domain.endsWith(".ac.in")) {
    return { truth_class: "primary", confidence: 0.8 };
  }
  if (domain.endsWith(".org") || domain.includes("docs.")) {
    return { truth_class: "secondary", confidence: 0.6 };
  }
  return { truth_class: "unverified", confidence: 0.35 };
}

export class ResearchService {
  private readonly store: ResearchServiceOptions["store"];
  private readonly fetcher: ResearchServiceOptions["fetcher"];
  private readonly auditLogger: ResearchServiceOptions["auditLogger"];
  private readonly clock: () => Date;
  private readonly maxBytes: number;
  private readonly timeoutMs: number;
  private readonly onEvent?: ResearchServiceOptions["onEvent"];

  constructor(options: ResearchServiceOptions) {
    this.store = options.store;
    this.fetcher = options.fetcher;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.maxBytes = options.maxBytes ?? 2 * 1024 * 1024;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.onEvent = options.onEvent;
  }

  async research(
    ctx: ResearchContext,
    input: { url: string; claim?: string; project_id?: string | null },
  ): Promise<ResearchOutcome<{ source: ResearchSourceRecord; evidence: ResearchEvidenceRecord }>> {
    const claim = (input.claim ?? "").trim();
    if (claim.length > 500) {
      return { ok: false, code: "CLAIM_TOO_LONG", error: "Claim must be 500 characters or fewer." };
    }
    let response;
    try {
      response = await this.fetcher.fetch(input.url, { timeout_ms: this.timeoutMs });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Egress fetch failed.";
      this.audit(ctx, "research.fetch.failed", "failure", { url: input.url, message });
      return { ok: false, code: "EGRESS_FAILED", error: message };
    }
    if (response.status < 200 || response.status >= 300) {
      return {
        ok: false,
        code: "HTTP_STATUS_ERROR",
        error: `Source returned HTTP ${response.status}.`,
      };
    }
    if (response.bytes > this.maxBytes) {
      return { ok: false, code: "RESPONSE_TOO_LARGE", error: "Source exceeds the byte limit." };
    }
    const text = stripHtml(response.body);
    if (text.length < 50) {
      return { ok: false, code: "EMPTY_CONTENT", error: "Source had no usable text." };
    }
    const privacy = inspectSensitiveData(text);
    if (privacy.blocked) {
      this.audit(ctx, "research.fetch.blocked", "denied", {
        url: input.url,
        categories: privacy.categories,
      });
      return {
        ok: false,
        code: "SENSITIVE_CONTENT_BLOCKED",
        error: `Source text contains blocked sensitive data: ${privacy.categories.join(", ")}.`,
      };
    }

    const finalUrl = new URL(response.final_url);
    const domain = finalUrl.hostname.toLowerCase();
    const contentHash = crypto.createHash("sha256").update(text).digest("hex");
    const existing = this.store.getSourceByHash(ctx.owner_id, contentHash);
    const source =
      existing ??
      this.store.createSource({
        source_id: `src_${crypto.randomUUID()}`,
        owner_id: ctx.owner_id,
        url: response.final_url,
        domain,
        title: extractTitle(response.body),
        content_hash: contentHash,
        fetched_at: this.clock().toISOString(),
        ...truthClassFor(domain),
        created_at: this.clock().toISOString(),
      });
    const evidence = this.store.createEvidence({
      evidence_id: `evd_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      project_id: input.project_id ?? null,
      source_id: source.source_id,
      excerpt: text.slice(0, 600),
      claim,
      truth_class: source.truth_class,
      confidence: source.confidence,
      created_at: this.clock().toISOString(),
    });
    this.audit(ctx, "research.evidence.recorded", "success", {
      source_id: source.source_id,
      domain,
      truth_class: source.truth_class,
      project_id: input.project_id ?? null,
    });
    try {
      this.onEvent?.("research.evidence.recorded", {
        evidence_id: evidence.evidence_id,
        source_id: source.source_id,
        domain,
        truth_class: source.truth_class,
        project_id: input.project_id ?? null,
        claim,
      });
    } catch {
      // Event delivery is advisory and must not change research results.
    }
    return { ok: true, data: { source, evidence } };
  }

  compare(
    ownerId: string,
    claim: string,
  ): {
    claim: string;
    evidence: ResearchEvidenceRecord[];
    by_truth_class: Record<string, number>;
    has_official_source: boolean;
  } {
    const evidence = this.store.listEvidence({ ownerId, claim, limit: 200 });
    const byTruthClass: Record<string, number> = {};
    for (const entry of evidence) {
      byTruthClass[entry.truth_class] = (byTruthClass[entry.truth_class] ?? 0) + 1;
    }
    return {
      claim,
      evidence,
      by_truth_class: byTruthClass,
      has_official_source: evidence.some((entry) => entry.truth_class === "official"),
    };
  }

  listEvidence(
    ownerId: string,
    params: { projectId?: string | null; claim?: string; limit?: number } = {},
  ): ResearchEvidenceRecord[] {
    return this.store.listEvidence({ ownerId, ...params });
  }

  listSources(ownerId: string, limit = 100): ResearchSourceRecord[] {
    return this.store.listSources(ownerId, limit);
  }

  private audit(
    ctx: ResearchContext,
    eventType: string,
    outcome: "success" | "failure" | "denied",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type === "policy_engine" ? "policy_engine" : ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "project",
      resource_id: "research",
      action: "net:fetch",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
