import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import Ajv2020Module from "ajv/dist/2020.js";
import type { AnySchema } from "ajv";

import domainPackSchema from "../domain-pack.schema.json" with { type: "json" };
import { validateDomainPackManifest } from "../../control-plane/domains/index.ts";

type Ajv2020Constructor = typeof Ajv2020Module;
const Ajv2020 =
  (Ajv2020Module as unknown as { default?: Ajv2020Constructor }).default ?? Ajv2020Module;

const PACKS_ROOT = join(import.meta.dirname, "../../packs");

function validPack() {
  return {
    id: "marketing",
    name: "Marketing",
    version: "1.0.0",
    departments: ["marketing"],
    required_connections: ["x", "email"],
    tools: [{ tool_id: "content.read", risk_level: "low", permission_scope: "content:read" }],
    policies: [
      { policy_id: "marketing.publish", action: "content:publish", requires_approval: true },
    ],
    playbooks: ["content-calendar"],
    brief_extension: { keys: ["tone_rules"] },
    kpis: [{ metric_id: "marketing.ctr", unit: "percent", source_required: true }],
    views: [{ view_id: "marketing-overview", title: "Marketing" }],
    migrations: [],
  };
}

describe("Domain pack JSON Schema", () => {
  it("accepts a valid pack and rejects additional properties", () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(domainPackSchema as AnySchema);
    assert.equal(validate(validPack()), true, JSON.stringify(validate.errors));
    assert.equal(validate({ ...validPack(), routes: ["/bypass"] }), false);
    assert.equal(validate({ ...validPack(), version: "v1" }), false);
    const badRisk = validPack();
    badRisk.tools[0]!.risk_level = "critical";
    assert.equal(validate(badRisk), false);
  });

  it("validates every built-in pack with the schema and the loader", () => {
    const packs = readdirSync(PACKS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(
        (entry) =>
          JSON.parse(readFileSync(join(PACKS_ROOT, entry.name, "pack.json"), "utf8")) as unknown,
      );
    assert.ok(packs.length >= 4);
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(domainPackSchema as AnySchema);
    for (const pack of packs) {
      assert.equal(validate(pack), true, JSON.stringify(validate.errors));
      const loaded = validateDomainPackManifest(pack);
      assert.equal(loaded.valid, true, loaded.valid ? "" : `${loaded.code}: ${loaded.error}`);
    }
  });

  it("rejects a pack that tries to bypass the gateway or widen a scope", () => {
    const bypass = validateDomainPackManifest({ ...validPack(), routes: ["/api/v1/bypass"] });
    assert.equal(bypass.valid, false);
    if (!bypass.valid) assert.equal(bypass.code, "PACK_ROUTE_BYPASS");

    const widened = validPack();
    widened.tools[0]!.permission_scope = "fs:write:all";
    const scope = validateDomainPackManifest(widened);
    assert.equal(scope.valid, false);
    if (!scope.valid) assert.equal(scope.code, "PACK_SCOPE_WIDENING");
  });
});
