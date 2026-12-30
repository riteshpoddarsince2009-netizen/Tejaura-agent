import crypto from "node:crypto";
import { isIP } from "node:net";

import type { AuditLogger } from "../../core/audit/index.ts";
import { SqliteSecurityScopeStore } from "./sqlite-security-scope-store.ts";
import {
  SECURITY_TEST_CAPABILITIES,
  type SecurityAuthorization,
  type SecurityEngagementRecord,
  type SecurityFindingRecord,
  type SecurityFindingSink,
  type SecurityOwnershipProof,
  type SecurityOwnershipVerifier,
  type SecurityScanRecord,
  type SecurityScanRequest,
  type SecurityScanResult,
  type SecurityScanner,
  type SecurityScopeContext,
  type SecurityScopeManifest,
  type SecurityScopeOutcome,
  type SecurityScopeStore,
  type SecurityScopeTarget,
  type SecurityTestCapability,
} from "./security-scope-types.ts";

const MAX_REQUESTS_PER_SECOND = 10;
const DEFAULT_CAPABILITIES: SecurityTestCapability[] = [...SECURITY_TEST_CAPABILITIES];

interface NormalizedScope {
  manifest: SecurityScopeManifest;
  targets: Array<{ host: string; paths: string[]; excluded_paths: string[] }>;
  proofs: SecurityOwnershipProof[];
  authorization: SecurityAuthorization;
  rate_limit: { requests_per_second: number; max_requests: number | null };
  capabilities: SecurityTestCapability[];
  excluded_paths: string[];
  starts_at: number;
  ends_at: number;
}

function normalizeHost(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.includes("*") || value.includes("\0")) return null;
  try {
    const parsed = value.includes("://") ? new URL(value) : new URL(`https://${value}`);
    if (parsed.username || parsed.password) return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function normalizePath(raw: string | undefined): string {
  if (!raw) return "/";
  const value = raw.trim();
  if (!value) return "/";
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.split(/[?#]/, 1)[0] || "/";
}

function isPrivateHost(host: string): boolean {
  const value = host.toLowerCase();
  if (
    value === "localhost" ||
    value.endsWith(".localhost") ||
    value.endsWith(".lab") ||
    value.endsWith(".test") ||
    value.endsWith(".internal")
  ) {
    return true;
  }
  if (isIP(value) === 4) {
    const [a, b] = value.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (isIP(value) === 6) {
    return (
      value === "::1" ||
      value.startsWith("fc") ||
      value.startsWith("fd") ||
      value.startsWith("fe80")
    );
  }
  return false;
}

function targetHost(target: string | SecurityScopeTarget): string | null {
  return normalizeHost(typeof target === "string" ? target : (target.host ?? target.url ?? ""));
}

function proofMatches(targetHostValue: string, proof: SecurityOwnershipProof): boolean {
  const proofHost = normalizeHost(proof.target);
  if (!proofHost) return false;
  return targetHostValue === proofHost || targetHostValue.endsWith(`.${proofHost}`);
}

function parseTime(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export class SecurityScopeService {
  private readonly store: SecurityScopeStore;
  private readonly scanner: SecurityScanner;
  private readonly auditLogger: AuditLogger;
  private readonly ownershipVerifier: SecurityOwnershipVerifier | null;
  private readonly findingSink: SecurityFindingSink | null;
  private readonly clock: () => Date;
  private readonly rateEvents = new Map<string, number[]>();

  constructor(options: {
    store?: SecurityScopeStore;
    dbPath?: string;
    auditLogger: AuditLogger;
    scanner?: SecurityScanner;
    ownershipVerifier?: SecurityOwnershipVerifier;
    findingSink?: SecurityFindingSink;
    clock?: () => Date;
  }) {
    if (options.store) {
      this.store = options.store;
    } else if (options.dbPath) {
      this.store = new SqliteSecurityScopeStore({ dbPath: options.dbPath });
    } else {
      throw new Error("SecurityScopeService requires a store or dbPath.");
    }
    this.scanner = options.scanner ?? {
      providerId: "security_scanner_unavailable",
      scan: async () => ({
        ok: false,
        code: "SCANNER_NOT_CONFIGURED",
        error: "No authorized security scanner is configured.",
      }),
    };
    this.auditLogger = options.auditLogger;
    this.ownershipVerifier = options.ownershipVerifier ?? null;
    this.findingSink = options.findingSink ?? null;
    this.clock = options.clock ?? (() => new Date());
  }

  close(): void {
    this.store.close();
  }

  listEngagements(ownerId: string, limit = 50): SecurityEngagementRecord[] {
    return this.store.listEngagements(ownerId, limit);
  }

  getEngagement(
    ctx: SecurityScopeContext,
    engagementId: string,
  ): SecurityScopeOutcome<{
    engagement: SecurityEngagementRecord;
    scans: SecurityScanRecord[];
    findings: SecurityFindingRecord[];
  }> {
    const engagement = this.store.getEngagement(engagementId, ctx.owner_id);
    if (!engagement) return this.notFound();
    return {
      ok: true,
      data: {
        engagement,
        scans: this.store.listScans(engagementId, ctx.owner_id),
        findings: this.store.listFindings(engagementId, ctx.owner_id),
      },
    };
  }

  listFindings(
    ctx: SecurityScopeContext,
    engagementId: string,
  ): SecurityScopeOutcome<{ findings: SecurityFindingRecord[] }> {
    const engagement = this.store.getEngagement(engagementId, ctx.owner_id);
    if (!engagement) return this.notFound();
    return {
      ok: true,
      data: { findings: this.store.listFindings(engagementId, ctx.owner_id) },
    };
  }

  async createEngagement(
    ctx: SecurityScopeContext,
    manifest: SecurityScopeManifest,
  ): Promise<SecurityScopeOutcome<{ engagement: SecurityEngagementRecord }>> {
    const validated = await this.validateManifest(manifest, ctx);
    if (!validated.ok) return validated;
    const now = this.clock().toISOString();
    const engagementId = `sec_engagement_${crypto.randomUUID()}`;
    const engagement = this.store.createEngagement({
      engagement_id: engagementId,
      owner_id: ctx.owner_id,
      status: "active",
      manifest: { ...manifest, engagement_id: engagementId },
      created_at: now,
      updated_at: now,
      expires_at: new Date(validated.data.ends_at).toISOString(),
    });
    this.audit(ctx, "security.engagement.created", "success", {
      engagement_id: engagementId,
      targets: validated.data.targets.map((target) => target.host),
      capabilities: validated.data.capabilities,
    });
    return { ok: true, data: { engagement } };
  }

  async validateManifest(
    manifest: SecurityScopeManifest,
    ctx?: Pick<SecurityScopeContext, "owner_id">,
  ): Promise<SecurityScopeOutcome<NormalizedScope>> {
    if (!manifest || typeof manifest !== "object") {
      return this.fail("SCOPE_MANIFEST_REQUIRED", "A scope manifest is required before any scan.");
    }
    if (!manifest.owner_id || (ctx && manifest.owner_id !== ctx.owner_id)) {
      return this.fail("OWNER_MISMATCH", "The scope manifest owner does not match the caller.");
    }
    if (!Array.isArray(manifest.targets) || manifest.targets.length === 0) {
      return this.fail(
        "SCOPE_TARGET_REQUIRED",
        "The scope manifest must list at least one target.",
      );
    }

    const targets: NormalizedScope["targets"] = [];
    for (const target of manifest.targets) {
      const host = targetHost(target);
      if (!host) {
        return this.fail("INVALID_TARGET", "Every scope target must be a valid host or URL.");
      }
      const object: SecurityScopeTarget = typeof target === "string" ? { host } : target;
      targets.push({
        host,
        paths: (object.paths ?? []).map(normalizePath),
        excluded_paths: (object.excluded_paths ?? []).map(normalizePath),
      });
    }

    const targetProofs = manifest.targets.flatMap((target) => {
      if (typeof target === "string") return [];
      return [
        ...(target.ownership_proof ? [target.ownership_proof] : []),
        ...(target.ownership_proofs ?? []),
      ];
    });
    const proofs = [
      ...(manifest.ownership_proofs ?? []),
      ...(manifest.ownership_proof ? [manifest.ownership_proof] : []),
      ...targetProofs,
    ];
    if (proofs.length === 0) {
      return this.fail(
        "OWNERSHIP_PROOF_REQUIRED",
        "Every target requires a verified DNS, file, or registrar ownership proof.",
      );
    }
    for (const target of targets) {
      const matching = proofs.filter((proof) => proofMatches(target.host, proof));
      if (matching.length === 0) {
        return this.fail(
          "OWNERSHIP_PROOF_REQUIRED",
          `No ownership proof covers target "${target.host}".`,
        );
      }
      let verified = false;
      for (const proof of matching) {
        if (!["dns_txt", "file", "registrar"].includes(proof.type) || !proof.value?.trim()) {
          continue;
        }
        if (proof.verified === true) {
          verified = true;
          break;
        }
        if (this.ownershipVerifier) {
          if (await this.ownershipVerifier.verify({ target: target.host, proof })) {
            verified = true;
            break;
          }
        }
      }
      if (!verified) {
        return this.fail(
          "OWNERSHIP_PROOF_INVALID",
          `Ownership proof for "${target.host}" is missing or unverified.`,
        );
      }
    }

    const authorization = this.normalizeAuthorization(manifest);
    if (!authorization) {
      return this.fail(
        "AUTHORIZATION_REQUIRED",
        "A signed owner authorization is required before any scan.",
      );
    }
    if (authorization.signed_by !== manifest.owner_id) {
      return this.fail("AUTHORIZATION_INVALID", "The authorization must be signed by the owner.");
    }
    const authorizationExpiry = parseTime(authorization.expires_at);
    if (authorization.expires_at && authorizationExpiry === null) {
      return this.fail(
        "AUTHORIZATION_INVALID",
        "The authorization expiry is not a valid timestamp.",
      );
    }
    if (authorizationExpiry !== null && authorizationExpiry <= this.clock().getTime()) {
      return this.fail("AUTHORIZATION_EXPIRED", "The owner authorization has expired.");
    }

    const startsAt = parseTime(manifest.time_window?.starts_at);
    const endsAt = parseTime(manifest.time_window?.ends_at);
    if (startsAt === null || endsAt === null || startsAt >= endsAt) {
      return this.fail("TIME_WINDOW_INVALID", "A valid scan time window is required.");
    }
    const now = this.clock().getTime();
    if (now < startsAt) {
      return this.fail("TIME_WINDOW_NOT_STARTED", "The authorized scan window has not started.");
    }
    if (now > endsAt) {
      return this.fail("TIME_WINDOW_EXPIRED", "The authorized scan window has ended.");
    }

    const rate = manifest.rate_limit;
    if (
      !rate ||
      !Number.isInteger(rate.requests_per_second) ||
      rate.requests_per_second < 1 ||
      rate.requests_per_second > MAX_REQUESTS_PER_SECOND
    ) {
      return this.fail(
        "RATE_LIMIT_INVALID",
        `rate_limit.requests_per_second must be an integer from 1 to ${MAX_REQUESTS_PER_SECOND}.`,
      );
    }
    if (
      rate.max_requests !== undefined &&
      (!Number.isInteger(rate.max_requests) || rate.max_requests < 1)
    ) {
      return this.fail("RATE_LIMIT_INVALID", "rate_limit.max_requests must be a positive integer.");
    }

    const capabilities = (
      manifest.capabilities?.length ? manifest.capabilities : DEFAULT_CAPABILITIES
    ).filter((capability): capability is SecurityTestCapability =>
      (SECURITY_TEST_CAPABILITIES as readonly string[]).includes(capability),
    );
    if (capabilities.length !== (manifest.capabilities?.length ?? DEFAULT_CAPABILITIES.length)) {
      return this.fail("CAPABILITY_NOT_ALLOWED", "The manifest lists an unsupported capability.");
    }

    if (manifest.lab_mode || manifest.lab) {
      const isolated =
        manifest.lab_network?.isolated === true ||
        manifest.network_isolated === true ||
        manifest.isolated === true;
      const publicEgress =
        manifest.lab_network?.public_egress === true || manifest.public_egress === true;
      if (!isolated || publicEgress) {
        return this.fail(
          "LAB_NETWORK_NOT_ISOLATED",
          "Lab mode requires an isolated network with no public egress.",
        );
      }
      for (const target of targets) {
        if (!isPrivateHost(target.host)) {
          return this.fail(
            "LAB_NETWORK_PUBLIC_TARGET",
            `Lab mode cannot target public host "${target.host}".`,
          );
        }
      }
    }

    const excludedPaths = (manifest.excluded_paths ?? []).map(normalizePath);
    return {
      ok: true,
      data: {
        manifest,
        targets,
        proofs,
        authorization,
        rate_limit: {
          requests_per_second: rate.requests_per_second,
          max_requests: rate.max_requests ?? null,
        },
        capabilities,
        excluded_paths: excludedPaths,
        starts_at: startsAt,
        ends_at: endsAt,
      },
    };
  }

  validateScope(
    manifest: SecurityScopeManifest,
    ctx?: Pick<SecurityScopeContext, "owner_id">,
  ): Promise<SecurityScopeOutcome<NormalizedScope>> {
    return this.validateManifest(manifest, ctx);
  }

  async runScan(
    ctx: SecurityScopeContext,
    engagementId: string | SecurityScopeManifest,
    requests: SecurityScanRequest | SecurityScanRequest[],
  ): Promise<SecurityScopeOutcome<SecurityScanResult>> {
    if (!engagementId) {
      return this.fail("SCOPE_MANIFEST_REQUIRED", "A scope manifest is required before any scan.");
    }
    if (!requests || (Array.isArray(requests) && requests.length === 0)) {
      return this.fail("SCAN_REQUEST_REQUIRED", "At least one scan request is required.");
    }
    if (typeof engagementId !== "string") {
      const created = await this.createEngagement(ctx, engagementId);
      if (!created.ok) return created;
      engagementId = created.data.engagement.engagement_id;
    }
    const engagement = this.store.getEngagement(engagementId, ctx.owner_id);
    if (!engagement) return this.notFound();
    if (engagement.status !== "active") {
      return this.fail("ENGAGEMENT_NOT_ACTIVE", "The security engagement is not active.");
    }
    const validated = await this.validateManifest(engagement.manifest, ctx);
    if (!validated.ok) return validated;

    const requested = Array.isArray(requests) ? requests : [requests];
    if (requested.length === 0) {
      return this.fail("SCAN_REQUEST_REQUIRED", "At least one scan request is required.");
    }
    const normalized: SecurityScanRequest[] = [];
    for (const request of requested) {
      const capability = request.capability;
      if (!validated.data.capabilities.includes(capability)) {
        return this.fail(
          "CAPABILITY_NOT_ALLOWED",
          `Capability "${String(capability)}" is not authorized by the manifest.`,
        );
      }
      const host = normalizeHost(request.target);
      if (!host) return this.fail("INVALID_TARGET", "The scan request target is invalid.");
      const scopeTarget = validated.data.targets.find((target) => target.host === host);
      if (!scopeTarget) {
        return this.fail("OUT_OF_SCOPE_TARGET", `Target "${host}" is not in the authorized scope.`);
      }
      if ((engagement.manifest.lab_mode || engagement.manifest.lab) && !isPrivateHost(host)) {
        return this.fail(
          "LAB_NETWORK_PUBLIC_TARGET",
          `Lab mode cannot contact public host "${host}".`,
        );
      }
      const path = normalizePath(request.path);
      const excluded = [...validated.data.excluded_paths, ...scopeTarget.excluded_paths];
      if (excluded.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
        return this.fail("EXCLUDED_PATH", `Path "${path}" is excluded from the engagement.`);
      }
      normalized.push({ ...request, target: host, path });
    }

    const rateError = this.consumeRateLimit(
      engagementId,
      validated.data.rate_limit.requests_per_second,
      validated.data.rate_limit.max_requests,
      normalized.length,
    );
    if (rateError) return rateError;

    const scanId = `sec_scan_${crypto.randomUUID()}`;
    const createdAt = this.clock().toISOString();
    this.audit(ctx, "security.scan.started", "success", {
      engagement_id: engagementId,
      scan_id: scanId,
      requests: normalized.map((request) => ({
        target: request.target,
        path: request.path,
        capability: request.capability,
      })),
    });

    let scannerResult;
    try {
      scannerResult = await this.scanner.scan({ engagement, requests: normalized });
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Security scanner failed.";
      this.store.createScan({
        scan_id: scanId,
        engagement_id: engagementId,
        owner_id: ctx.owner_id,
        status: "failed",
        detail,
        findings_count: 0,
        created_at: createdAt,
      });
      return this.fail("SCAN_FAILED", detail);
    }
    if (!scannerResult.ok) {
      this.store.createScan({
        scan_id: scanId,
        engagement_id: engagementId,
        owner_id: ctx.owner_id,
        status: "failed",
        detail: scannerResult.code,
        findings_count: 0,
        created_at: createdAt,
      });
      return this.fail(scannerResult.code, scannerResult.error);
    }

    const scan = this.store.createScan({
      scan_id: scanId,
      engagement_id: engagementId,
      owner_id: ctx.owner_id,
      status: "completed",
      detail: `${normalized.length} request(s) scanned`,
      findings_count: 0,
      created_at: createdAt,
    });
    const findings: SecurityFindingRecord[] = [];
    for (const raw of scannerResult.findings) {
      const host = normalizeHost(raw.target);
      if (!host || !validated.data.targets.some((target) => target.host === host)) {
        continue;
      }
      const finding: SecurityFindingRecord = {
        finding_id: `sec_finding_${crypto.randomUUID()}`,
        scan_id: scanId,
        engagement_id: engagementId,
        owner_id: ctx.owner_id,
        target: host,
        path: normalizePath(raw.path),
        capability: raw.capability,
        severity: raw.severity,
        title: raw.title.slice(0, 300),
        detail: raw.detail.slice(0, 10_000),
        reproduction: (raw.reproduction ?? []).slice(0, 50),
        created_at: this.clock().toISOString(),
      };
      this.store.createFinding(finding);
      findings.push(finding);
      if (this.findingSink) {
        await this.findingSink.recordFinding({ engagement, finding });
      }
    }

    this.store.updateScanFindingsCount({
      scanId,
      ownerId: ctx.owner_id,
      findingsCount: findings.length,
    });
    scan.findings_count = findings.length;
    this.audit(ctx, "security.scan.completed", "success", {
      engagement_id: engagementId,
      scan_id: scanId,
      findings_count: findings.length,
    });
    return { ok: true, data: { scan, findings } };
  }

  private normalizeAuthorization(manifest: SecurityScopeManifest): SecurityAuthorization | null {
    const direct = manifest.authorization ?? manifest.owner_authorization;
    if (direct) {
      if (!direct.signature?.trim()) return null;
      return {
        signed_by: direct.signed_by ?? direct.owner_id ?? "",
        signature: direct.signature,
        signed_at: direct.signed_at,
        expires_at: direct.expires_at,
      };
    }
    const signature = manifest.signed_owner_authorization;
    if (typeof signature === "string" && signature.trim()) {
      return {
        signed_by: manifest.owner_id,
        signature: signature.trim(),
        signed_at: this.clock().toISOString(),
      };
    }
    return null;
  }

  private consumeRateLimit(
    engagementId: string,
    requestsPerSecond: number,
    maxRequests: number | null,
    requested: number,
  ): { ok: false; code: string; error: string } | null {
    const now = this.clock().getTime();
    const recent = (this.rateEvents.get(engagementId) ?? []).filter((at) => now - at < 1_000);
    if (maxRequests !== null && recent.length + requested > maxRequests) {
      return this.fail("RATE_LIMIT_EXCEEDED", "The engagement request budget has been exhausted.");
    }
    if (recent.length + requested > requestsPerSecond) {
      return this.fail(
        "RATE_LIMIT_EXCEEDED",
        `The engagement rate limit of ${requestsPerSecond} request(s) per second was exceeded.`,
      );
    }
    this.rateEvents.set(engagementId, [...recent, ...Array.from({ length: requested }, () => now)]);
    return null;
  }

  private notFound(): { ok: false; code: string; error: string } {
    return this.fail("ENGAGEMENT_NOT_FOUND", "Security engagement was not found.");
  }

  private fail(code: string, error: string): { ok: false; code: string; error: string } {
    return { ok: false, code, error };
  }

  private audit(
    ctx: SecurityScopeContext,
    eventType: string,
    outcome: "success" | "failure" | "denied",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "security",
      resource_id: String(metadata.engagement_id ?? "security"),
      action: "security:scan",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}

export { SecurityScopeService as SecurityTestingService };
