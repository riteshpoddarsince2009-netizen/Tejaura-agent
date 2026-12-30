import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { validateGeneratedFiles } from "../generated-file-policy.ts";

describe("generated file policy", () => {
  it("accepts safe project files and normalizes separators", () => {
    const result = validateGeneratedFiles([
      { path: "index.html", content: "<h1>TEJAURA</h1>" },
      { path: "styles.css", content: "body{}" },
    ]);
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.files.map((file) => file.path),
      ["index.html", "styles.css"],
    );
  });

  it("rejects traversal, absolute, secret, and dependency paths", () => {
    const result = validateGeneratedFiles([
      { path: "../escape.js", content: "x" },
      { path: "/etc/passwd", content: "x" },
      { path: ".env", content: "x" },
      { path: "node_modules/pkg/index.js", content: "x" },
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.files.length, 0);
    assert.ok(result.errors.length >= 4);
  });

  it("protects existing test files even when new tests are requested", () => {
    const blocked = validateGeneratedFiles([{ path: "test/site.test.mjs", content: "changed" }], {
      existingPaths: ["test/site.test.mjs"],
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.errors[0] ?? "", /Protected test file/);
    const explicit = validateGeneratedFiles([{ path: "test/site.test.mjs", content: "changed" }], {
      existingPaths: ["test/site.test.mjs"],
      allowProtectedTestChanges: true,
    });
    assert.equal(explicit.ok, true);
  });
});
