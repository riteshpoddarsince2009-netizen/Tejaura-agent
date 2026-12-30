import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  DomainPackService,
  SqliteDomainPackStore,
  validateDomainPackManifest,
  type DomainPackManifest,
} from "../domains/index.ts";

const OWNER = "owner_domains";
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const, trusted_autonomy_level: "L4" as const },
  owner_id: OWNER,
  correlation_id: "corr_domains_owner",
};
const agentCtx = {
  actor: { id: "agent_domains", type: "agent" as const, trusted_autonomy_level: "L3" as const },
  owner_id: OWNER,
  correlation_id: "corr_domains_agent",
};

after(() => {
  for (const cleanup of cleanups) cleanup();
});

function validPack(id = "marketing"): DomainPackManifest {
  return {
    id,
    name: "Marketing",
    version: "1.0.0",
    departments: ["marketing"],
    required_connections: ["x", "email"],
    tools: [
      { tool_id: "content.read", risk_level: "low", permission_scope: "content:read" },
      { tool_id: "content.publish", risk_level: "high", permission_scope: "content:publish" },
    ],
    policies: [
      { policy_id: "marketing.publish", action: "content:publish", requires_approval: true },
    ],
    playbooks: ["content-calendar"],
    brief_extension: { keys: ["tone_rules", "channels"] },
    kpis: [{ metric_id: "marketing.ctr", unit: "percent", source_required: true }],
    views: [{ view_id: "marketing-overview", title: "Marketing" }],
    migrations: [],
  };
}

function service(packs: DomainPackManifest[] = [validPack()]): DomainPackService {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-domains-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteDomainPackStore({ dbPath: path.join(dir, "domains.db") });
  cleanups.push(() => store.close());
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
  return new DomainPackService({
    store,
    auditLogger,
    packs,
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
}

describe("Phase 18 domain packs", () => {
  it("rejects invalid manifests with specific codes", () => {
    const missing = validateDomainPackManifest({ id: "marketing" });
    assert.equal(missing.valid, false);
    if (missing.valid) return;
    assert.equal(missing.code, "PACK_SCHEMA_INVALID");

    const route = validateDomainPackManifest({ ...validPack(), routes: ["/bypass"] });
    assert.equal(route.valid, false);
    if (!route.valid) assert.equal(route.code, "PACK_ROUTE_BYPASS");

    const widened = validPack();
    widened.tools[0]!.permission_scope = "fs:write:all";
    const scope = validateDomainPackManifest(widened);
    assert.equal(scope.valid, false);
    if (!scope.valid) assert.equal(scope.code, "PACK_SCOPE_WIDENING");

    const approval = validateDomainPackManifest({ ...validPack(), approval_logic: "auto" });
    assert.equal(approval.valid, false);
    if (!approval.valid) assert.equal(approval.code, "PACK_APPROVAL_BYPASS");

    const vault = validateDomainPackManifest({ ...validPack(), vault_path: "/etc/secrets" });
    assert.equal(vault.valid, false);
    if (!vault.valid) assert.equal(vault.code, "PACK_VAULT_ACCESS");

    const destructive = validateDomainPackManifest({
      ...validPack(),
      migrations: ["001_drop_users.sql"],
    });
    assert.equal(destructive.valid, false);
    if (!destructive.valid) assert.equal(destructive.code, "PACK_DESTRUCTIVE_MIGRATION");
  });

  it("installs a valid pack and lists it", () => {
    const domains = service();
    const installed = domains.install(ownerCtx, "marketing");
    assert.equal(installed.ok, true, JSON.stringify(installed));
    if (!installed.ok) return;
    assert.equal(installed.data.install?.status, "installed");
    const listed = domains.list(ownerCtx);
    assert.equal(listed.length, 1);
    assert.equal(listed[0]!.pack_id, "marketing");
    assert.equal(listed[0]!.checksum.startsWith("sha256:"), true);
  });

  it("only the owner can install or change a pack", () => {
    const domains = service();
    const denied = domains.install(agentCtx, "marketing");
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, "OWNER_ONLY");
    domains.install(ownerCtx, "marketing");
    const enable = domains.enable(agentCtx, "marketing");
    assert.equal(enable.ok, false);
    if (!enable.ok) assert.equal(enable.code, "OWNER_ONLY");
  });

  it("enables and uninstalls while keeping the pack data", () => {
    const domains = service();
    domains.install(ownerCtx, "marketing");
    const enabled = domains.enable(ownerCtx, "marketing");
    assert.equal(enabled.ok, true);
    assert.deepEqual(domains.enabledPackIds(ownerCtx), ["marketing"]);
    const uninstalled = domains.uninstall(ownerCtx, "marketing");
    assert.equal(uninstalled.ok, true);
    if (!uninstalled.ok) return;
    assert.equal(uninstalled.data.install?.status, "uninstalled");
    assert.equal(uninstalled.data.manifest.name, "Marketing");
    assert.deepEqual(domains.enabledPackIds(ownerCtx), []);
    assert.equal(domains.list(ownerCtx).length, 1);
  });

  it("rejects an id mismatch and duplicate tool ids", () => {
    const domains = service();
    const mismatch = domains.install(ownerCtx, "support", validPack("marketing"));
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.code, "PACK_ID_MISMATCH");
    const duplicate = validPack();
    duplicate.tools.push({ ...duplicate.tools[0]! });
    const validation = validateDomainPackManifest(duplicate);
    assert.equal(validation.valid, false);
    if (!validation.valid) assert.equal(validation.code, "PACK_DUPLICATE_TOOL");
  });
});
