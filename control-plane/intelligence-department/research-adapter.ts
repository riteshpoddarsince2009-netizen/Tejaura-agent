import crypto from "node:crypto";

import type { PolicyActor } from "../../core/policy/index.ts";
import { SearxngSearchProvider, WikipediaSearchProvider } from "../autonomous-core/web-search.ts";
import type { AutonomousSearchProvider, AutonomousSearchResult } from "../autonomous-core/autonomous-core-types.ts";
import { validateEgressUrl } from "../research/http-egress-fetcher.ts";
import type { ResearchService } from "../research/research-service.ts";
import type { EgressFetcher } from "../research/research-types.ts";
import type {
  EvidenceRecordInput,
  IntelligenceBlockerCode,
  SourceCredibilityTier,
} from "./types.ts";

export interface ResearchFetchRequest {
  ownerId: string;
  actor: PolicyActor;
  correlationId: string;
  projectId?: string | null;
  claim?: string;
  urls?: string[];
  searchQueries?: string[];
  requireLiveResearch?: boolean;
  allowedDomains?: string[];
  signal?: AbortSignal;
}

export interface ResearchFetchReport {
  ok: boolean;
  blockedCode?: IntelligenceBlockerCode;
  blockedMessage?: string;
  evidence: EvidenceRecordInput[];
  fetchedUrls: string[];
  dedupedUrls: string[];
  failedUrls: Array<{ url: string; code: string; error: string }>;
  searchResultsCount: number;
  providerUsed: string | null;
}

function mapTruthClassToTier(truthClass: string): SourceCredibilityTier {
  if (truthClass === "official") return "primary_official";
  if (truthClass === "primary" || truthClass === "secondary") return "reputable_secondary";
  return "unverified";
}

function stripTags(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractRssOrAtomItems(xml: string, limit = 10): Array<{
  title: string;
  url: string | null;
  published_at: string | null;
  summary: string;
}> {
  const items: Array<{
    title: string;
    url: string | null;
    published_at: string | null;
    summary: string;
  }> = [];

  const blocks = [...xml.matchAll(/<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi)];
  for (const match of blocks) {
    const block = match[1] ?? "";
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkHrefMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
    const linkTagMatch = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch = block.match(
      /<(?:pubDate|published|updated)[^>]*>([\s\S]*?)<\/(?:pubDate|published|updated)>/i,
    );
    const summaryMatch = block.match(
      /<(?:description|summary|content)[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i,
    );

    const title = titleMatch ? stripTags(titleMatch[1] ?? "") : "Untitled feed entry";
    const urlCandidate = linkHrefMatch?.[1] ?? (linkTagMatch ? stripTags(linkTagMatch[1] ?? "") : "");
    const rawDate = dateMatch ? stripTags(dateMatch[1] ?? "") : "";
    const parsedDateMs = rawDate ? Date.parse(rawDate) : Number.NaN;
    const publishedAt = Number.isFinite(parsedDateMs) ? new Date(parsedDateMs).toISOString() : null;
    const summary = summaryMatch ? stripTags(summaryMatch[1] ?? "").slice(0, 450) : title;

    items.push({
      title: title.slice(0, 180),
      url: urlCandidate.startsWith("https://") ? urlCandidate : null,
      published_at: publishedAt,
      summary,
    });
    if (items.length >= limit) break;
  }

  return items;
}

export class IntelligenceResearchAdapter {
  private readonly researchService: ResearchService | null;
  private readonly searchProvider: AutonomousSearchProvider | null;
  private readonly egressFetcher: EgressFetcher | null;
  private readonly clock: () => Date;
  private readonly minDomainDelayMs: number;
  private readonly allowedDomains: string[];
  private readonly domainLastFetchMs = new Map<string, number>();

  constructor(options: {
    researchService?: ResearchService | null;
    searchProvider?: AutonomousSearchProvider | null;
    egressFetcher?: EgressFetcher | null;
    allowedDomains?: string[];
    minDomainDelayMs?: number;
    clock?: () => Date;
  }) {
    this.researchService = options.researchService ?? null;
    this.egressFetcher = options.egressFetcher ?? null;
    this.clock = options.clock ?? (() => new Date());
    this.minDomainDelayMs = Math.max(0, options.minDomainDelayMs ?? 150);
    this.allowedDomains = options.allowedDomains ?? [];

    if (options.searchProvider !== undefined) {
      this.searchProvider = options.searchProvider;
    } else if (options.egressFetcher && process.env.TEJAURA_SEARXNG_URL) {
      this.searchProvider = new SearxngSearchProvider({
        fetcher: options.egressFetcher,
        endpoint: process.env.TEJAURA_SEARXNG_URL,
      });
    } else if (options.egressFetcher && process.env.TEJAURA_ALLOW_WIKIPEDIA_SEARCH === "1") {
      this.searchProvider = new WikipediaSearchProvider({ fetcher: options.egressFetcher });
    } else {
      this.searchProvider = null;
    }
  }

  hasLiveSearchProvider(): boolean {
    return this.searchProvider !== null;
  }

  hasFetchCapability(): boolean {
    return this.researchService !== null;
  }

  private async waitDomainRateLimit(hostname: string, signal?: AbortSignal): Promise<void> {
    if (this.minDomainDelayMs <= 0) return;
    const nowMs = Date.now();
    const lastMs = this.domainLastFetchMs.get(hostname) ?? 0;
    const waitMs = lastMs + this.minDomainDelayMs - nowMs;
    if (waitMs > 0) {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error("Research fetch aborted during rate-limit wait."));
          return;
        }
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, waitMs);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error("Research fetch aborted during rate-limit wait."));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    this.domainLastFetchMs.set(hostname, Date.now());
  }

  async gather(request: ResearchFetchRequest): Promise<ResearchFetchReport> {
    const collected: EvidenceRecordInput[] = [];
    const seenHashes = new Set<string>();
    const fetchedUrls: string[] = [];
    const dedupedUrls: string[] = [];
    const failedUrls: Array<{ url: string; code: string; error: string }> = [];
    const urlsToFetch = new Set<string>(request.urls ?? []);
    const domainAllowlist = request.allowedDomains ?? this.allowedDomains;

    let searchResultsCount = 0;
    let providerUsed: string | null = null;

    // 1. Optional live web discovery ONLY via configured free/self-hosted search providers
    const queries = (request.searchQueries ?? []).map((q) => q.trim()).filter((q) => q.length >= 2);
    if (queries.length > 0) {
      if (!this.searchProvider) {
        if (request.requireLiveResearch || urlsToFetch.size === 0) {
          return {
            ok: false,
            blockedCode: "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED",
            blockedMessage:
              "Live web search requested without a configured free/self-hosted search provider (e.g. TEJAURA_SEARXNG_URL or explicit searchProvider) and no direct HTTPS URLs supplied.",
            evidence: [],
            fetchedUrls: [],
            dedupedUrls: [],
            failedUrls: [],
            searchResultsCount: 0,
            providerUsed: null,
          };
        }
      } else {
        for (const query of queries.slice(0, 5)) {
          if (request.signal?.aborted) break;
          const searchOutcome = await this.searchProvider.search(query, {
            limit: 5,
            signal: request.signal,
          });
          if (searchOutcome.ok && searchOutcome.data) {
            for (const item of searchOutcome.data as AutonomousSearchResult[]) {
              searchResultsCount += 1;
              providerUsed = item.provider;
              const hash = crypto
                .createHash("sha256")
                .update(`${item.url}::${item.snippet}`)
                .digest("hex");
              if (!seenHashes.has(hash)) {
                seenHashes.add(hash);
                collected.push({
                  evidence_id: `ev_search_${hash.slice(0, 10)}`,
                  title: item.title,
                  source_url: item.url,
                  source_name: `Search(${item.provider})`,
                  source_type: "reputable_secondary",
                  source_date: this.clock().toISOString(),
                  retrieval_timestamp: this.clock().toISOString(),
                  data_date: null,
                  excerpt: item.snippet || item.title,
                  verification_status: "verified",
                  content_hash: hash,
                  tags: ["search_result", item.provider],
                });
              }
              if (item.url.startsWith("https://")) {
                urlsToFetch.add(item.url);
              }
            }
          }
        }
      }
    }

    // 2. If live research required with URLs (or no queries/urls at all), ensure ResearchService is ready
    if (request.requireLiveResearch && !this.researchService && !this.searchProvider) {
      return {
        ok: false,
        blockedCode: "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED",
        blockedMessage:
          "Live research required, but neither ResearchService nor a configured search provider is attached.",
        evidence: [],
        fetchedUrls: [],
        dedupedUrls: [],
        failedUrls: [],
        searchResultsCount: 0,
        providerUsed: null,
      };
    }

    // 3. Direct owner-authorized HTTPS URL ingestion through ResearchService + SSRF/allowlist + rate-limit
    if (urlsToFetch.size > 0) {
      if (!this.researchService) {
        return {
          ok: false,
          blockedCode: "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED",
          blockedMessage: "ResearchService is unavailable; cannot perform safe HTTPS research fetch.",
          evidence: collected,
          fetchedUrls,
          dedupedUrls,
          failedUrls,
          searchResultsCount,
          providerUsed,
        };
      }

      for (const rawUrl of Array.from(urlsToFetch).slice(0, 15)) {
        if (request.signal?.aborted) break;
        let parsed: URL;
        try {
          parsed = validateEgressUrl(rawUrl, domainAllowlist);
        } catch (err) {
          failedUrls.push({
            url: rawUrl,
            code: "BLOCKED_RESEARCH_EGRESS_DENIED",
            error: err instanceof Error ? err.message : "SSRF/allowlist policy denied URL.",
          });
          continue;
        }

        await this.waitDomainRateLimit(parsed.hostname, request.signal);
        const out = await this.researchService.research(
          {
            actor: { id: request.actor.id, type: request.actor.type },
            owner_id: request.ownerId,
            correlation_id: request.correlationId,
          },
          {
            url: parsed.toString(),
            claim: request.claim,
            project_id: request.projectId ?? null,
          },
        );

        if (!out.ok) {
          failedUrls.push({ url: rawUrl, code: out.code, error: out.error });
          continue;
        }

        const { source, evidence } = out.data;
        if (seenHashes.has(source.content_hash)) {
          dedupedUrls.push(rawUrl);
          continue;
        }
        seenHashes.add(source.content_hash);
        fetchedUrls.push(source.url);
        providerUsed = providerUsed ?? "research_service_egress";

        collected.push({
          evidence_id: evidence.evidence_id,
          title: source.title,
          source_url: source.url,
          source_name: source.domain,
          source_type: mapTruthClassToTier(source.truth_class),
          source_date: source.fetched_at,
          retrieval_timestamp: source.fetched_at,
          data_date: null,
          excerpt: evidence.excerpt,
          verification_status: "verified",
          content_hash: source.content_hash,
          tags: ["fetched_url", source.truth_class],
        });
      }
    }

    // 4. Read stored evidence in ResearchService for this owner/project as fallback verified baseline
    if (this.researchService) {
      const sourcesById = new Map(
        this.researchService.listSources(request.ownerId, 100).map((s) => [s.source_id, s] as const),
      );
      const storedEvidence = this.researchService.listEvidence(request.ownerId, {
        projectId: request.projectId ?? undefined,
        limit: 25,
      });
      for (const item of storedEvidence) {
        const src = sourcesById.get(item.source_id);
        const hash = src?.content_hash ?? crypto.createHash("sha256").update(item.excerpt).digest("hex");
        if (seenHashes.has(hash)) continue;
        seenHashes.add(hash);
        const fetchedAt = src?.fetched_at ?? item.created_at;
        collected.push({
          evidence_id: item.evidence_id,
          title: (item.claim || src?.title || "Stored Research Evidence").slice(0, 120),
          source_url: src?.url ?? null,
          source_name: src?.domain ?? "ResearchEvidenceStore",
          source_type: mapTruthClassToTier(item.truth_class),
          source_date: fetchedAt,
          retrieval_timestamp: fetchedAt,
          data_date: null,
          excerpt: item.excerpt,
          verification_status: "verified",
          content_hash: hash,
          tags: ["stored_research", item.truth_class],
        });
      }
    }

    if (
      request.requireLiveResearch &&
      fetchedUrls.length === 0 &&
      searchResultsCount === 0 &&
      failedUrls.length > 0
    ) {
      return {
        ok: false,
        blockedCode: "BLOCKED_RESEARCH_EGRESS_DENIED",
        blockedMessage: failedUrls.map((f) => `${f.url}: ${f.error}`).join("; "),
        evidence: collected,
        fetchedUrls,
        dedupedUrls,
        failedUrls,
        searchResultsCount,
        providerUsed,
      };
    }

    return {
      ok: true,
      evidence: collected,
      fetchedUrls,
      dedupedUrls,
      failedUrls,
      searchResultsCount,
      providerUsed,
    };
  }
}
