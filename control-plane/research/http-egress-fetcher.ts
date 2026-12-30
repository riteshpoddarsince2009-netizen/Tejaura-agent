import dns from "node:dns/promises";

import type { EgressFetcher, EgressResponse } from "./research-types.ts";

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const ALLOWED_CONTENT_TYPES = [
  "text/html",
  "text/plain",
  "application/json",
  "application/xml",
  "text/xml",
];

function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
}

function isPrivateIp(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized === "::1" || normalized === "::" || normalized.startsWith("fe80:")) {
    return true;
  }
  if (/^f[cd][0-9a-f]{2}:/.test(normalized)) return true;
  const match = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return false;
  const [a, b] = [Number(match[1]), Number(match[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function domainAllowed(hostname: string, allowedDomains: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowedDomains.some((entry) => {
    const allowed = entry.trim().toLowerCase();
    if (!allowed || allowed.includes("*")) return false;
    return host === allowed || host.endsWith(`.${allowed}`);
  });
}

export function validateEgressUrl(url: string, allowedDomains: string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("URL is malformed.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS URLs are allowed.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    isIpLiteral(host)
  ) {
    throw new Error("URL host is not allowed for external egress.");
  }
  if (allowedDomains.length > 0 && !domainAllowed(host, allowedDomains)) {
    throw new Error(`URL host "${host}" is not in the owner allowlist.`);
  }
  return parsed;
}

async function assertPublicDns(hostname: string): Promise<void> {
  const records = await dns.lookup(hostname, { all: true, verbatim: true });
  if (records.length === 0) throw new Error("URL host did not resolve.");
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error("URL host resolves to a private address.");
    }
  }
}

export class HttpEgressFetcher implements EgressFetcher {
  private readonly allowedDomains: string[];
  private readonly maxBytes: number;
  private readonly timeoutMs: number;

  constructor(options: { allowedDomains: string[]; maxBytes?: number; timeoutMs?: number }) {
    this.allowedDomains = options.allowedDomains;
    this.maxBytes = Math.min(
      Math.max(options.maxBytes ?? DEFAULT_MAX_BYTES, 1_024),
      8 * 1024 * 1024,
    );
    this.timeoutMs = Math.min(Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000), 60_000);
  }

  async fetch(
    url: string,
    options: { timeout_ms: number; signal?: AbortSignal },
  ): Promise<EgressResponse> {
    let current = validateEgressUrl(url, this.allowedDomains).toString();
    const timeout = Math.min(Math.max(options.timeout_ms, 1_000), this.timeoutMs);

    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
      const parsed = validateEgressUrl(current, this.allowedDomains);
      await assertPublicDns(parsed.hostname);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      const onAbort = () => controller.abort();
      options.signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const response = await fetch(current, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "user-agent": "TejauraEgress/1.0 (+owner-authorized research)",
            accept: "text/html,text/plain,application/json,application/xml;q=0.9,*/*;q=0.1",
          },
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          if (!location) throw new Error("Redirect response had no location header.");
          current = new URL(location, current).toString();
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          return {
            status: response.status,
            final_url: current,
            content_type: response.headers.get("content-type") ?? "",
            body: "",
            bytes: 0,
          };
        }
        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        if (
          contentType &&
          !ALLOWED_CONTENT_TYPES.some((allowed) => contentType.startsWith(allowed))
        ) {
          throw new Error(`Content type "${contentType}" is not allowed.`);
        }
        const lengthHeader = Number(response.headers.get("content-length") ?? "0");
        if (Number.isFinite(lengthHeader) && lengthHeader > this.maxBytes) {
          throw new Error("Response exceeds the egress byte limit.");
        }
        if (!response.body) {
          return {
            status: response.status,
            final_url: current,
            content_type: contentType,
            body: "",
            bytes: 0,
          };
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          bytes += value.byteLength;
          if (bytes > this.maxBytes) {
            await reader.cancel();
            throw new Error("Response exceeds the egress byte limit.");
          }
          chunks.push(value);
        }
        const body = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString("utf8");
        return {
          status: response.status,
          final_url: current,
          content_type: contentType,
          body,
          bytes,
        };
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
      }
    }
    throw new Error("Too many redirects.");
  }
}
