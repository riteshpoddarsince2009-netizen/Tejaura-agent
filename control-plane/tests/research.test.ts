import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  ResearchService,
  SqliteResearchStore,
  validateEgressUrl,
  type EgressFetcher,
} from "../research/index.ts";

const OWNER = "owner_research";
const cleanups: Array<() => void> = [];

function harness(response: { body: string; url?: string; status?: number; bytes?: number }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-research-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteResearchStore({ dbPath: path.join(dir, "research.db") });
  cleanups.push(() => store.close());
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T11:00:00.000Z"),
    idGenerator: (() => {
      let n = 0;
      return () => `evt_research_${++n}`;
    })(),
  });
  const fetcher: EgressFetcher = {
    fetch: async (url) => ({
      status: response.status ?? 200,
      final_url: response.url ?? url,
      content_type: "text/html",
      body: response.body,
      bytes: response.bytes ?? Buffer.byteLength(response.body),
    }),
  };
  const events: Array<{ event_type: string; payload: Record<string, unknown> }> = [];
  const service = new ResearchService({
    store,
    fetcher,
    auditLogger,
    clock: () => new Date("2026-11-22T11:00:00.000Z"),
    onEvent: (event_type, payload) => events.push({ event_type, payload }),
  });
  return { store, service, auditLogger, events };
}

const ctx = {
  actor: { id: "agent_research", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_research",
};

describe("Research and egress", () => {
  it("rejects non-HTTPS, private, and unlisted egress targets", () => {
    assert.throws(() => validateEgressUrl("http://example.com", ["example.com"]), /HTTPS/);
    assert.throws(() => validateEgressUrl("https://127.0.0.1/a", ["127.0.0.1"]), /not allowed/);
    assert.throws(() => validateEgressUrl("https://evil.example/a", ["example.com"]), /allowlist/);
    assert.equal(
      validateEgressUrl("https://docs.example.com/a", ["example.com"]).hostname,
      "docs.example.com",
    );
  });

  it("records official-source evidence with a content hash and citation", async () => {
    const h = harness({
      url: "https://agency.gov/policy",
      body: "<html><title>Policy</title><body>Official policy text for the programme. It applies to all participants.</body></html>",
    });
    const result = await h.service.research(ctx, {
      url: "https://agency.gov/policy",
      claim: "The programme requires registration.",
      project_id: "proj_1",
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.data.source.truth_class, "official");
    assert.equal(result.data.source.confidence, 0.9);
    assert.equal(result.data.evidence.excerpt.includes("Official policy text"), true);
    assert.equal(h.events.length, 1);
    assert.equal(h.events[0]?.event_type, "research.evidence.recorded");
    assert.equal(h.events[0]?.payload.truth_class, "official");
    assert.equal(h.events[0]?.payload.project_id, "proj_1");
    assert.equal(result.data.source.content_hash.length, 64);
  });

  it("deduplicates identical source text but records a new evidence claim", async () => {
    const body =
      "<title>Same</title><p>This is the same source text used for two different research claims.</p>";
    const h = harness({ url: "https://example.com/a", body });
    const first = await h.service.research(ctx, {
      url: "https://example.com/a",
      claim: "Claim one",
    });
    const second = await h.service.research(ctx, {
      url: "https://example.com/a",
      claim: "Claim two",
    });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.equal(first.data.source.source_id, second.data.source.source_id);
    assert.notEqual(first.data.evidence.evidence_id, second.data.evidence.evidence_id);
    const comparison = h.service.compare(OWNER, "Claim");
    assert.equal(comparison.evidence.length, 2);
  });

  it("blocks source text that contains sensitive payment data", async () => {
    const h = harness({
      body: "<p>Customer card 4111 1111 1111 1111 appears in this source text.</p>",
    });
    const result = await h.service.research(ctx, {
      url: "https://example.com/leak",
      claim: "Card data",
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "SENSITIVE_CONTENT_BLOCKED");
  });

  it("returns an error for empty pages instead of inventing content", async () => {
    const h = harness({ body: "<html><body>short</body></html>" });
    const result = await h.service.research(ctx, { url: "https://example.com/empty", claim: "x" });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "EMPTY_CONTENT");
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
