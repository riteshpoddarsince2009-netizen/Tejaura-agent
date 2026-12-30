import type { EgressFetcher } from "../research/research-types.ts";
import type {
  AutonomousOutcome,
  AutonomousSearchProvider,
  AutonomousSearchResult,
} from "./autonomous-core-types.ts";

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export class WikipediaSearchProvider implements AutonomousSearchProvider {
  private readonly fetcher: EgressFetcher;
  private readonly timeoutMs: number;

  constructor(options: { fetcher: EgressFetcher; timeoutMs?: number }) {
    this.fetcher = options.fetcher;
    this.timeoutMs = Math.max(2_000, Math.min(options.timeoutMs ?? 12_000, 30_000));
  }

  async search(
    query: string,
    options: { limit: number; signal?: AbortSignal },
  ): Promise<AutonomousOutcome<AutonomousSearchResult[]>> {
    const trimmed = query.trim().slice(0, 300);
    if (trimmed.length < 2) {
      return {
        ok: false,
        code: "SEARCH_QUERY_INVALID",
        error: "Search query is too short.",
        http_status: 400,
      };
    }
    const limit = Math.max(1, Math.min(options.limit, 8));
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("list", "search");
    url.searchParams.set("srsearch", trimmed);
    url.searchParams.set("format", "json");
    url.searchParams.set("utf8", "1");
    url.searchParams.set("srlimit", String(limit));
    url.searchParams.set("origin", "*");

    try {
      const response = await this.fetcher.fetch(url.toString(), {
        timeout_ms: this.timeoutMs,
        signal: options.signal,
      });
      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          code: "SEARCH_HTTP_ERROR",
          error: `Search provider returned HTTP ${response.status}.`,
          http_status: 502,
        };
      }
      const parsed = JSON.parse(response.body) as {
        query?: { search?: Array<{ title?: unknown; snippet?: unknown }> };
      };
      const entries = Array.isArray(parsed.query?.search) ? parsed.query!.search! : [];
      const results: AutonomousSearchResult[] = [];
      for (const entry of entries) {
        const title = typeof entry.title === "string" ? entry.title.trim() : "";
        if (!title) continue;
        const resultUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
          title.replace(/\s+/g, "_"),
        )}`;
        if (!isHttpsUrl(resultUrl)) continue;
        results.push({
          title: title.slice(0, 200),
          url: resultUrl,
          snippet: stripHtml(typeof entry.snippet === "string" ? entry.snippet : "").slice(0, 500),
          provider: "wikipedia",
          rank: results.length + 1,
        });
        if (results.length >= limit) break;
      }
      return { ok: true, data: results };
    } catch (err) {
      return {
        ok: false,
        code: "SEARCH_FAILED",
        error: err instanceof Error ? err.message : "Search failed.",
        http_status: 502,
      };
    }
  }
}

export class StaticSearchProvider implements AutonomousSearchProvider {
  private readonly results: AutonomousSearchResult[];

  constructor(results: AutonomousSearchResult[]) {
    this.results = results;
  }

  async search(
    _query: string,
    options: { limit: number; signal?: AbortSignal },
  ): Promise<AutonomousOutcome<AutonomousSearchResult[]>> {
    return { ok: true, data: this.results.slice(0, Math.max(1, Math.min(options.limit, 8))) };
  }
}

export class SearxngSearchProvider implements AutonomousSearchProvider {
  private readonly fetcher: EgressFetcher;
  private readonly endpoint: string;
  private readonly timeoutMs: number;

  constructor(options: { fetcher: EgressFetcher; endpoint: string; timeoutMs?: number }) {
    const parsed = new URL(options.endpoint);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new Error("SearXNG endpoint must be a credential-free HTTPS URL.");
    }
    this.fetcher = options.fetcher;
    this.endpoint = parsed.toString();
    this.timeoutMs = Math.max(2_000, Math.min(options.timeoutMs ?? 12_000, 30_000));
  }

  async search(
    query: string,
    options: { limit: number; signal?: AbortSignal },
  ): Promise<AutonomousOutcome<AutonomousSearchResult[]>> {
    const trimmed = query.trim().slice(0, 300);
    if (trimmed.length < 2) {
      return {
        ok: false,
        code: "SEARCH_QUERY_INVALID",
        error: "Search query is too short.",
        http_status: 400,
      };
    }
    const limit = Math.max(1, Math.min(options.limit, 8));
    const url = new URL(this.endpoint);
    url.searchParams.set("q", trimmed);
    url.searchParams.set("format", "json");
    url.searchParams.set("language", "en");
    try {
      const response = await this.fetcher.fetch(url.toString(), {
        timeout_ms: this.timeoutMs,
        signal: options.signal,
      });
      if (response.status < 200 || response.status >= 300) {
        return {
          ok: false,
          code: "SEARCH_HTTP_ERROR",
          error: `Search provider returned HTTP ${response.status}.`,
          http_status: 502,
        };
      }
      const parsed = JSON.parse(response.body) as {
        results?: Array<{ title?: unknown; url?: unknown; content?: unknown; engine?: unknown }>;
      };
      const results: AutonomousSearchResult[] = [];
      for (const entry of Array.isArray(parsed.results) ? parsed.results : []) {
        const resultUrl = typeof entry.url === "string" ? entry.url.trim() : "";
        if (!isHttpsUrl(resultUrl)) continue;
        const title = typeof entry.title === "string" ? entry.title.trim() : "";
        if (!title) continue;
        results.push({
          title: title.slice(0, 200),
          url: resultUrl,
          snippet: typeof entry.content === "string" ? stripHtml(entry.content).slice(0, 500) : "",
          provider: typeof entry.engine === "string" && entry.engine ? entry.engine : "searxng",
          rank: results.length + 1,
        });
        if (results.length >= limit) break;
      }
      return { ok: true, data: results };
    } catch (err) {
      return {
        ok: false,
        code: "SEARCH_FAILED",
        error: err instanceof Error ? err.message : "Search failed.",
        http_status: 502,
      };
    }
  }
}
