import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { ContextService } from "../context/context-service.ts";
import type { ContextServiceContext } from "../context/context-types.ts";
import { SqliteMissionStore } from "../missions/sqlite-mission-store.ts";
import {
  EmbeddingService,
  LocalHashEmbeddingProvider,
  cosineSimilarity,
} from "../../intelligence/memory/embedding-service.ts";

const cleanups: Array<() => void> = [];

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function makeHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-m3-memory-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteMissionStore({ dbPath: path.join(dir, "memory.db") });
  cleanups.push(() => store.close());
  const service = new ContextService({
    store,
    embeddings: new EmbeddingService({ local: new LocalHashEmbeddingProvider() }),
  });
  const ctx: ContextServiceContext = {
    actor: {
      id: "owner_memory",
      type: "owner",
      trusted_autonomy_level: "L4",
      trusted_authenticated: true,
    },
    owner_id: "owner_memory",
    correlation_id: "corr_memory_test",
  };
  return { service, store, ctx };
}

describe("M3 — semantic memory index", () => {
  it("indexes context entries and retrieves them with vector similarity", () => {
    const { service, ctx } = makeHarness();
    const deployment = service.remember(
      {
        scope: "decision",
        title: "Production release gate",
        content:
          "Production deployment requires explicit owner approval before release. " +
          "Never publish externally without a signed approval.",
        tags: ["deployment", "approval"],
      },
      ctx,
    );
    assert.equal(deployment.ok, true);
    const brand = service.remember(
      {
        scope: "company",
        title: "Brand palette",
        content: "Luxury tech palette uses obsidian, champagne, and emerald accents.",
        tags: ["brand", "design"],
      },
      ctx,
    );
    assert.equal(brand.ok, true);

    const selection = service.retrieve(ctx, {
      query: "release approval for production deployment",
      limit: 2,
      include_restricted: true,
    });
    assert.equal(selection.semantic, true);
    assert.equal(selection.embedding_model, "local_hash_ngram_384_v1");
    assert.equal(selection.entries[0]?.title, "Production release gate");

    const status = service.embeddingStatus(ctx.owner_id);
    assert.equal(status.indexed_entries, 2);
    assert.equal(status.total_entries, 2);
    assert.equal(status.remote_configured, false);
  });

  it("reindexes entries and produces deterministic normalized vectors", async () => {
    const { service, ctx } = makeHarness();
    service.remember(
      {
        scope: "lesson",
        title: "Approval first",
        content: "Owner approval is required before any external publication.",
      },
      ctx,
    );
    const result = await service.reindex(ctx);
    assert.equal(result.indexed, 1);
    assert.equal(result.dimensions, 384);

    const local = new LocalHashEmbeddingProvider();
    const left = local.embedSync("owner approval before publication");
    const right = local.embedSync("owner approval before publication");
    assert.deepEqual(left, right);
    assert.ok(Math.abs(cosineSimilarity(left, right) - 1) < 1e-9);
    const unrelated = local.embedSync("brand palette emerald");
    assert.ok(cosineSimilarity(left, unrelated) < 0.9);
  });
});
