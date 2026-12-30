import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { WebhookReplayGuard } from "../connectors/index.ts";

describe("WebhookReplayGuard", () => {
  it("suppresses duplicates until released or expired", () => {
    let now = 1_000;
    const guard = new WebhookReplayGuard({ ttl_ms: 500, clock: () => now });

    assert.equal(guard.begin("telegram:1"), true);
    assert.equal(guard.begin("telegram:1"), false);
    guard.release("telegram:1");
    assert.equal(guard.begin("telegram:1"), true);

    now += 501;
    assert.equal(guard.begin("telegram:1"), true);
  });

  it("bounds memory by evicting the oldest key", () => {
    const guard = new WebhookReplayGuard({ max_entries: 2, clock: () => 1_000 });
    assert.equal(guard.begin("a"), true);
    assert.equal(guard.begin("b"), true);
    assert.equal(guard.begin("c"), true);
    assert.equal(guard.begin("a"), true);
  });
});
