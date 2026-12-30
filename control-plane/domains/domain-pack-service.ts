import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import Ajv2020Module from "ajv/dist/2020.js";
import type { AnySchema } from "ajv";

import type { AuditLogger } from "../../core/audit/index.ts";
import domainPackSchema from "../../contracts/domain-pack.schema.json" with { type: "json" };
import type {
  DomainContext,
  DomainOutcome,
  DomainPackInstallRecord,
  DomainPackInstallStatus,
  DomainPackManifest,
  DomainPackStore,
  DomainPackValidation,
  DomainPackViewRecord,
} from "./domain-types.ts";

type Ajv2020Constructor = typeof Ajv2020Module;
const Ajv2020 =
  (Ajv2020Module as unknown as { default?: Ajv2020Constructor }).default ?? Ajv2020Module;

const ALLOWED_PACK_SCOPES = new Set([
  "fs:read:workspace",
  "content:read",
  "content:draft",
  "content:publish",
  "research:read",
  "research:fetch",
  "support:read",
  "support:draft",
  "analytics:read",
  "strategy:read",
  "security:scan",
]);

const ROUTE_KEYS = new Set([
  "routes",
  "route",
  "endpoints",
  "http_routes",
  "router",
  "middleware",
  "handlers",
  "server",
]);
const APPROVAL_BYPASS_KEYS = new Set([
  "approval_logic",
  "approval_hook",
  "approval_handler",
  "auto_approve",
  "bypass_approval",
  "skip_approval",
]);
const VAULT_KEYS = new Set([
  "vault",
  "vault_path",
  "vault_ref",
  "secret_ref",
  "secret_key",
  "secret_value",
  "credentials",
  "read_vault",
]);
const DESTRUCTIVE_MIGRATION =
  /(^|[_-])(drop|delete|truncate|alter|down|purge|destructive)([_-]|\.|$)/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scanForbiddenKeys(value: unknown): { code: string; error: string } | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = scanForbiddenKeys(entry);
      if (found) return found;
    }
    return null;
  }
  if (!isPlainObject(value)) return null;

  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.toLowerCase();
    if (ROUTE_KEYS.has(normalized)) {
      return {
        code: "PACK_ROUTE_BYPASS",
        error: `Domain packs cannot add routes. Remove "${key}".`,
      };
    }
    if (APPROVAL_BYPASS_KEYS.has(normalized)) {
      return {
        code: "PACK_APPROVAL_BYPASS",
        error: `Domain packs cannot define approval logic. Remove "${key}".`,
      };
    }
    if (VAULT_KEYS.has(normalized)) {
      return {
        code: "PACK_VAULT_ACCESS",
        error: `Domain packs cannot read the vault. Remove "${key}".`,
      };
    }
    const found = scanForbiddenKeys(nested);
    if (found) return found;
  }
  return null;
}

function validateScopes(manifest: Record<string, unknown>): DomainPackValidation | null {
  const tools = Array.isArray(manifest.tools) ? manifest.tools : [];
  for (const tool of tools) {
    if (!isPlainObject(tool)) continue;
    const scope = tool.permission_scope;
    if (typeof scope !== "string") continue;
    if (!ALLOWED_PACK_SCOPES.has(scope)) {
      return {
        valid: false,
        code: "PACK_SCOPE_WIDENING",
        error: `Tool scope "${scope}" is not in the pack allowlist.`,
      };
    }
  }
  return null;
}

function validateMigrations(manifest: Record<string, unknown>): DomainPackValidation | null {
  const migrations = Array.isArray(manifest.migrations) ? manifest.migrations : [];
  for (const migration of migrations) {
    if (typeof migration !== "string") continue;
    if (
      migration.startsWith("/") ||
      migration.includes("..") ||
      migration.includes("\\") ||
      !migration.endsWith(".sql")
    ) {
      return {
        valid: false,
        code: "PACK_MIGRATION_NOT_ALLOWED",
        error: `Migration "${migration}" must be a relative .sql file.`,
      };
    }
    if (DESTRUCTIVE_MIGRATION.test(migration)) {
      return {
        valid: false,
        code: "PACK_DESTRUCTIVE_MIGRATION",
        error: `Destructive migration "${migration}" is not allowed.`,
      };
    }
  }
  return null;
}

export function validateDomainPackManifest(input: unknown): DomainPackValidation {
  if (!isPlainObject(input)) {
    return { valid: false, code: "PACK_SCHEMA_INVALID", error: "Pack manifest must be an object." };
  }
  const forbidden = scanForbiddenKeys(input);
  if (forbidden) return { valid: false, ...forbidden };
  const scopeError = validateScopes(input);
  if (scopeError) return scopeError;
  const migrationError = validateMigrations(input);
  if (migrationError) return migrationError;

  const ajv = new Ajv2020({ allErrors: false, strict: false });
  const validate = ajv.compile(domainPackSchema as AnySchema);
  if (!validate(input)) {
    const first = validate.errors?.[0];
    const where = first?.instancePath || "$";
    return {
      valid: false,
      code: "PACK_SCHEMA_INVALID",
      error: `Pack manifest is invalid at ${where}: ${first?.message ?? "unknown error"}.`,
    };
  }
  const manifest = input as unknown as DomainPackManifest;
  const toolIds = new Set<string>();
  for (const tool of manifest.tools) {
    if (toolIds.has(tool.tool_id)) {
      return {
        valid: false,
        code: "PACK_DUPLICATE_TOOL",
        error: `Duplicate tool id "${tool.tool_id}".`,
      };
    }
    toolIds.add(tool.tool_id);
  }
  return { valid: true, data: manifest };
}

function checksum(manifest: DomainPackManifest): string {
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify(manifest)).digest("hex")}`;
}

export interface DomainPackRuntimeRegistrar {
  registerPack(pack: DomainPackManifest): void;
}

export interface DomainPackServiceOptions {
  store: DomainPackStore;
  auditLogger: AuditLogger;
  packsRoot?: string;
  packs?: DomainPackManifest[];
  runtime?: DomainPackRuntimeRegistrar;
  clock?: () => Date;
}

export class DomainPackService {
  private readonly store: DomainPackStore;
  private readonly auditLogger: AuditLogger;
  private readonly packsRoot: string;
  private readonly clock: () => Date;
  private readonly runtime?: DomainPackRuntimeRegistrar;
  private readonly toolIndex = new Map<string, string>();
  private catalog: Map<string, { manifest: DomainPackManifest; sourcePath: string | null }>;

  constructor(options: DomainPackServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.packsRoot = options.packsRoot ?? path.join(process.cwd(), "packs");
    this.clock = options.clock ?? (() => new Date());
    this.runtime = options.runtime;
    this.catalog = new Map(
      (options.packs ?? []).map((manifest) => [manifest.id, { manifest, sourcePath: null }]),
    );
    if (!options.packs) this.loadBuiltInPacks();
    for (const entry of this.catalog.values()) {
      this.indexManifest(entry.manifest);
      this.runtime?.registerPack(entry.manifest);
    }
  }

  private indexManifest(manifest: DomainPackManifest): void {
    for (const tool of manifest.tools) {
      const existing = this.toolIndex.get(tool.tool_id);
      if (existing && existing !== manifest.id) {
        const error = new Error(
          `Tool "${tool.tool_id}" is already provided by domain pack "${existing}".`,
        ) as Error & { code?: string };
        error.code = "PACK_TOOL_CONFLICT";
        throw error;
      }
      this.toolIndex.set(tool.tool_id, manifest.id);
    }
  }

  private loadBuiltInPacks(): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.packsRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(this.packsRoot, entry.name, "pack.json");
      if (!fs.existsSync(manifestPath)) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      } catch {
        continue;
      }
      const validation = validateDomainPackManifest(parsed);
      if (validation.valid) {
        this.catalog.set(validation.data.id, {
          manifest: validation.data,
          sourcePath: manifestPath,
        });
      }
    }
  }

  catalogPacks(): DomainPackManifest[] {
    return [...this.catalog.values()].map((entry) => entry.manifest);
  }

  list(ctx: DomainContext): DomainPackViewRecord[] {
    const result: DomainPackViewRecord[] = [];
    for (const install of this.store.listInstalls(ctx.owner_id)) {
      const pack = this.store.getPack(install.pack_id);
      if (pack) result.push({ ...pack, install });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  available(ctx: DomainContext): DomainPackViewRecord[] {
    const installed = new Map(
      this.store.listInstalls(ctx.owner_id).map((entry) => [entry.pack_id, entry]),
    );
    const records = new Map(this.store.listPacks().map((pack) => [pack.pack_id, pack]));
    for (const entry of this.catalog.values()) {
      if (!records.has(entry.manifest.id)) {
        const now = this.clock().toISOString();
        records.set(entry.manifest.id, {
          pack_id: entry.manifest.id,
          name: entry.manifest.name,
          version: entry.manifest.version,
          manifest: entry.manifest,
          source_path: entry.sourcePath,
          checksum: checksum(entry.manifest),
          created_at: now,
          updated_at: now,
        });
      }
    }
    return [...records.values()]
      .map((pack) => ({ ...pack, install: installed.get(pack.pack_id) ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(ctx: DomainContext, packId: string): DomainOutcome<DomainPackViewRecord> {
    const record = this.store.getPack(packId);
    const catalog = this.catalog.get(packId);
    if (!record && !catalog) {
      return { ok: false, code: "PACK_NOT_FOUND", error: `Unknown domain pack: ${packId}.` };
    }
    const now = this.clock().toISOString();
    const pack = record ?? {
      pack_id: catalog!.manifest.id,
      name: catalog!.manifest.name,
      version: catalog!.manifest.version,
      manifest: catalog!.manifest,
      source_path: catalog!.sourcePath,
      checksum: checksum(catalog!.manifest),
      created_at: now,
      updated_at: now,
    };
    return {
      ok: true,
      data: { ...pack, install: this.store.getInstall(ctx.owner_id, packId) },
    };
  }

  install(
    ctx: DomainContext,
    packId: string,
    manifestInput?: unknown,
  ): DomainOutcome<DomainPackViewRecord> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "OWNER_ONLY", error: "Only the owner can install a domain pack." };
    }
    const source = manifestInput ?? this.catalog.get(packId)?.manifest;
    if (!source) {
      return { ok: false, code: "PACK_NOT_FOUND", error: `Unknown domain pack: ${packId}.` };
    }
    const validation = validateDomainPackManifest(source);
    if (!validation.valid) {
      return { ok: false, code: validation.code, error: validation.error };
    }
    if (validation.data.id !== packId) {
      return {
        ok: false,
        code: "PACK_ID_MISMATCH",
        error: `Manifest id "${validation.data.id}" does not match "${packId}".`,
      };
    }
    try {
      this.indexManifest(validation.data);
      this.runtime?.registerPack(validation.data);
    } catch (err) {
      return {
        ok: false,
        code: (err as { code?: string }).code ?? "PACK_TOOL_CONFLICT",
        error: err instanceof Error ? err.message : "Domain pack tools could not be registered.",
      };
    }
    const now = this.clock().toISOString();
    const existingInstall = this.store.getInstall(ctx.owner_id, packId);
    this.store.upsertPack({
      pack_id: packId,
      name: validation.data.name,
      version: validation.data.version,
      manifest: validation.data,
      source_path: this.catalog.get(packId)?.sourcePath ?? null,
      checksum: checksum(validation.data),
      created_at: this.store.getPack(packId)?.created_at ?? now,
      updated_at: now,
    });
    const install: DomainPackInstallRecord = {
      install_id: existingInstall?.install_id ?? `packinst_${crypto.randomUUID()}`,
      pack_id: packId,
      owner_id: ctx.owner_id,
      status: "installed",
      installed_at: existingInstall?.installed_at ?? now,
      enabled_at: null,
      disabled_at: null,
      uninstalled_at: null,
      updated_at: now,
    };
    this.store.upsertInstall(install);
    this.audit(ctx, "domain_pack.installed", packId, "success");
    return this.get(ctx, packId) as DomainOutcome<DomainPackViewRecord>;
  }

  enable(ctx: DomainContext, packId: string): DomainOutcome<DomainPackViewRecord> {
    return this.changeStatus(ctx, packId, "enabled", "domain_pack.enabled");
  }

  disable(ctx: DomainContext, packId: string): DomainOutcome<DomainPackViewRecord> {
    return this.changeStatus(ctx, packId, "disabled", "domain_pack.disabled");
  }

  uninstall(ctx: DomainContext, packId: string): DomainOutcome<DomainPackViewRecord> {
    return this.changeStatus(ctx, packId, "uninstalled", "domain_pack.uninstalled");
  }

  private changeStatus(
    ctx: DomainContext,
    packId: string,
    status: DomainPackInstallStatus,
    eventType: string,
  ): DomainOutcome<DomainPackViewRecord> {
    if (ctx.actor.type !== "owner") {
      return { ok: false, code: "OWNER_ONLY", error: "Only the owner can change a domain pack." };
    }
    const install = this.store.getInstall(ctx.owner_id, packId);
    if (!install) {
      return {
        ok: false,
        code: "PACK_NOT_INSTALLED",
        error: `Domain pack ${packId} is not installed.`,
      };
    }
    const now = this.clock().toISOString();
    this.store.upsertInstall({
      ...install,
      status,
      enabled_at: status === "enabled" ? now : install.enabled_at,
      disabled_at: status === "disabled" ? now : install.disabled_at,
      uninstalled_at: status === "uninstalled" ? now : install.uninstalled_at,
      updated_at: now,
    });
    this.audit(ctx, eventType, packId, "success");
    return this.get(ctx, packId) as DomainOutcome<DomainPackViewRecord>;
  }

  enabledPackIds(ctx: DomainContext): string[] {
    return this.store
      .listInstalls(ctx.owner_id)
      .filter((install) => install.status === "enabled")
      .map((install) => install.pack_id);
  }

  isEnabled(ctx: DomainContext, packId: string): boolean {
    return this.store.getInstall(ctx.owner_id, packId)?.status === "enabled";
  }

  resolveToolPack(
    toolName: string,
    ownerId: string,
  ): { pack_id: string; status: DomainPackInstallStatus | null } | null {
    const packId = this.toolIndex.get(toolName);
    if (!packId) return null;
    return {
      pack_id: packId,
      status: this.store.getInstall(ownerId, packId)?.status ?? null,
    };
  }

  private audit(
    ctx: DomainContext,
    eventType: string,
    packId: string,
    outcome: "success" | "failure" | "denied",
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "domain_pack",
      resource_id: packId,
      action: "domain_pack:manage",
      outcome,
      correlation_id: ctx.correlation_id,
    });
  }
}
