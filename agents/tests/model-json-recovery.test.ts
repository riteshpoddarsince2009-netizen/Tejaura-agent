import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseRecoveredJsonObject } from "../json-output-recovery.ts";

describe("model JSON recovery", () => {
  it("parses fenced JSON with a trailing prose sentence", () => {
    const parsed = parseRecoveredJsonObject(
      '```json\n{"plan":["one"],"confidence":"high"}\n```\nDone.',
    );
    assert.deepEqual(parsed, { plan: ["one"], confidence: "high" });
  });

  it("recovers raw newlines inside string values", () => {
    const parsed = parseRecoveredJsonObject('{"summary":"line one\nline two","ok":true}');
    assert.equal(parsed?.summary, "line one\nline two");
    assert.equal(parsed?.ok, true);
  });

  it("removes trailing commas without touching string content", () => {
    const parsed = parseRecoveredJsonObject('{"items":["a",],"note":"keep,}","nested":{"x":1,},}');
    assert.deepEqual(parsed, { items: ["a"], note: "keep,}", nested: { x: 1 } });
  });

  it("rejects non-object and prose-only output", () => {
    assert.equal(parseRecoveredJsonObject("no object here"), null);
    assert.equal(parseRecoveredJsonObject("[1,2,3]"), null);
  });
});
