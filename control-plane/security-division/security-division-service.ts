import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import type { SecurityScopeService } from "../security-testing/index.ts";
import {
  SECURITY_TEST_CAPABILITIES,
  type SecurityOwnershipProof,
  type SecurityOwnershipVerifier,
  type SecurityScopeManifest,
  type SecurityTestCapability,
} from "../security-testing/index.ts";
import type { WorkforceEmployeeService } from "../workforce/index.ts";
import { SqliteSecurityDivisionStore } from "./sqlite-security-division-store.ts";
import {
  SECURITY_ASSET_ENVIRONMENTS,
  SECURITY_ASSET_KINDS,
  SECURITY_DIVISION_ROLE_IDS,
  type SecurityAssetInput,
  type SecurityAssetRecord,
  type SecurityDivisionContext,
  type SecurityDivisionEngagement,
  type SecurityDivisionEngagementInput,
  type SecurityDivisionFinding,
  type SecurityDivisionOutcome,
  type SecurityDivisionOverview,
  type SecurityDivisionRoleId,
  type SecurityDivisionStaff,
  type SecurityDivisionStore,
  type SecurityFindingStatus,
  type SecurityRetestRecord,
} from "./security-division-types.ts";

const SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;
const FORBIDDEN_ACTIVITY = [
  "denial of service",
  "dos attack",
  "ddos",
  "persistence",
  "credential theft",
  "steal credentials",
  "exfiltrate",
  "data dump",
  "dump all",
  "malware",
  "ransomware",
  "real user",
  "third-party asset",
  "third party asset",
];
const RED_ROLE_IDS = new Set<SecurityDivisionRoleId>([
  "ethical_hacker",
  "vulnerability_researcher",
  "exploit_validation_specialist",
]);

function normalizeTarget(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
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

function normalizePath(raw: unknown): string {
  if (typeof raw !== "string") return "/";
  const value = raw.trim();
  if (!value) return "/";
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.split(/[?#]/, 1)[0] || "/";
}

function proofCovers(target: string, proof: SecurityOwnershipProof): boolean {
  const proofTarget = normalizeTarget(proof.target);
  if (!proofTarget) return false;
  return target === proofTarget || target.endsWith(`.${proofTarget}`);
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function stringList(value: unknown, maxItems = 50, maxLength = 2_000): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item.length <= maxLength)
    .slice(0, maxItems);
}

export class SecurityDivisionService {
  private readonly store: SecurityDivisionStore;
  private readonly securityScope: SecurityScopeService;
  private readonly workforce: WorkforceEmployeeService;
  private readonly auditLogger: AuditLogger;
  private readonly ownershipVerifier: SecurityOwnershipVerifier | null;
  private readonly clock: () => Date;

  constructor(options: {
    store?: SecurityDivisionStore;
    dbPath?: string;
    securityScope: SecurityScopeService;
    workforce: WorkforceEmployeeService;
    auditLogger: AuditLogger;
    ownershipVerifier?: SecurityOwnershipVerifier;
    clock?: () => Date;
  }) {
    if (options.store) {
      this.store = options.store;
    } else if (options.dbPath) {
      this.store = new SqliteSecurityDivisionStore({ dbPath: options.dbPath });
    } else {
      throw new Error("SecurityDivisionService requires a store or dbPath.");
    }
    this.securityScope = options.securityScope;
    this.workforce = options.workforce;
    this.auditLogger = options.auditLogger;
    this.ownershipVerifier = options.ownershipVerifier ?? null;
    this.clock = options.clock ?? (() => new Date());
  }

  close(): void {
    this.store.close();
  }

  listAssets(
    ctx: SecurityDivisionContext,
    limit = 100,
  ): SecurityDivisionOutcome<{ assets: SecurityAssetRecord[] }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    return { ok: true, data: { assets: this.store.listAssets(ctx.owner_id, limit) } };
  }

  registerAsset(
    ctx: SecurityDivisionContext,
    input: SecurityAssetInput,
  ): SecurityDivisionOutcome<{ asset: SecurityAssetRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    if (!input || typeof input !== "object") {
      return this.fail("ASSET_REQUIRED", "An asset definition is required.");
    }
    if (typeof input.target !== "string") {
      return this.fail("ASSET_TARGET_INVALID", "The asset target must be a valid host or URL.");
    }
    if (!SECURITY_ASSET_KINDS.includes(input.kind)) {
      return this.fail("ASSET_KIND_INVALID", "The asset kind is not supported.");
    }
    if (!SECURITY_ASSET_ENVIRONMENTS.includes(input.environment)) {
      return this.fail("ASSET_ENVIRONMENT_INVALID", "The asset environment is not supported.");
    }
    const name = text(input.name, 2, 120);
    if (!name) return this.fail("ASSET_NAME_REQUIRED", "The asset name is required.");
    const target = normalizeTarget(input.target);
    if (!target)
      return this.fail("ASSET_TARGET_INVALID", "The asset target must be a valid host or URL.");
    if (this.store.getAssetByTarget(ctx.owner_id, target)) {
      return this.fail("ASSET_ALREADY_REGISTERED", "This owner already registered that target.");
    }
    const proof = input.ownership_proof;
    if (
      !proof ||
      !["dns_txt", "file", "registrar"].includes(proof.type) ||
      typeof proof.value !== "string" ||
      !proof.value.trim() ||
      !proofCovers(target, proof)
    ) {
      return this.fail(
        "ASSET_OWNERSHIP_PROOF_REQUIRED",
        "A matching DNS, file, or registrar ownership proof is required.",
      );
    }
    const now = this.now();
    const asset = this.store.createAsset({
      asset_id: `asset_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      name,
      kind: input.kind,
      target,
      environment: input.environment,
      ownership_proof: { ...proof, target, verified: proof.verified === true },
      excluded_paths: (Array.isArray(input.excluded_paths) ? input.excluded_paths : []).map(
        normalizePath,
      ),
      status: "pending",
      owner_approved: false,
      approved_at: null,
      created_at: now,
      updated_at: now,
    });
    this.audit(ctx, "security.asset.registered", "success", asset.asset_id, {
      kind: asset.kind,
      target: asset.target,
      environment: asset.environment,
    });
    return { ok: true, data: { asset } };
  }

  async authorizeAsset(
    ctx: SecurityDivisionContext,
    assetId: string,
  ): Promise<SecurityDivisionOutcome<{ asset: SecurityAssetRecord }>> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const asset = this.store.getAsset(ctx.owner_id, assetId);
    if (!asset) return this.notFound("ASSET_NOT_FOUND", "Asset not found.");
    if (asset.status === "revoked") {
      return this.fail("ASSET_REVOKED", "A revoked asset cannot be authorized.");
    }
    const proof = asset.ownership_proof;
    let verified = proof.verified === true;
    if (!verified && this.ownershipVerifier) {
      verified = await this.ownershipVerifier.verify({ target: asset.target, proof });
    }
    if (!verified) {
      return this.fail("ASSET_OWNERSHIP_PROOF_INVALID", "The ownership proof is not verified.");
    }
    const now = this.now();
    const updated = this.store.updateAsset(ctx.owner_id, assetId, {
      status: "authorized",
      owner_approved: true,
      approved_at: now,
      updated_at: now,
    });
    if (!updated) return this.notFound("ASSET_NOT_FOUND", "Asset not found.");
    this.audit(ctx, "security.asset.authorized", "success", assetId, {
      target: updated.target,
      environment: updated.environment,
    });
    return { ok: true, data: { asset: updated } };
  }

  revokeAsset(
    ctx: SecurityDivisionContext,
    assetId: string,
  ): SecurityDivisionOutcome<{ asset: SecurityAssetRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const asset = this.store.getAsset(ctx.owner_id, assetId);
    if (!asset) return this.notFound("ASSET_NOT_FOUND", "Asset not found.");
    const updated = this.store.updateAsset(ctx.owner_id, assetId, {
      status: "revoked",
      updated_at: this.now(),
    });
    if (!updated) return this.notFound("ASSET_NOT_FOUND", "Asset not found.");
    this.audit(ctx, "security.asset.revoked", "success", assetId, { target: updated.target });
    return { ok: true, data: { asset: updated } };
  }

  ensureDivisionStaff(
    ctx: SecurityDivisionContext,
  ): SecurityDivisionOutcome<{ staff: SecurityDivisionStaff[] }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const employees = this.workforce.listEmployees(ctx);
    const staff: SecurityDivisionStaff[] = [];
    for (const roleId of SECURITY_DIVISION_ROLE_IDS) {
      let employee = employees.find(
        (candidate) => candidate.role_id === roleId && candidate.status !== "retired",
      );
      if (!employee) {
        const created = this.workforce.instantiateEmployee(ctx, {
          role_id: roleId,
          display_name: roleId.replaceAll("_", " "),
        });
        if (!created.ok) return created;
        employee = created.data.employee;
        employees.push(employee);
      }
      if (employee.status === "idle") {
        const activated = this.workforce.activateEmployee(ctx, employee.employee_id);
        if (activated.ok) {
          employee = activated.data.employee;
          const index = employees.findIndex((item) => item.employee_id === employee!.employee_id);
          if (index >= 0) employees[index] = employee;
        }
      }
      staff.push({ role_id: roleId, employee });
    }
    return { ok: true, data: { staff } };
  }

  getOverview(ctx: SecurityDivisionContext): SecurityDivisionOutcome<SecurityDivisionOverview> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const staff = this.ensureDivisionStaff(ctx);
    if (!staff.ok) return staff;
    return {
      ok: true,
      data: {
        staff: staff.data.staff,
        assets: this.store.listAssets(ctx.owner_id),
        engagements: this.store.listEngagements(ctx.owner_id),
        findings: this.store.listFindings(ctx.owner_id),
        retests: this.store.listRetests(ctx.owner_id),
      },
    };
  }

  async createEngagement(
    ctx: SecurityDivisionContext,
    input: SecurityDivisionEngagementInput,
  ): Promise<SecurityDivisionOutcome<{ engagement: SecurityDivisionEngagement }>> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    if (!input || !Array.isArray(input.asset_ids) || input.asset_ids.length === 0) {
      return this.fail("ASSET_REQUIRED", "At least one authorized asset is required.");
    }
    if (
      !input.time_window ||
      typeof input.time_window.starts_at !== "string" ||
      typeof input.time_window.ends_at !== "string" ||
      !input.rate_limit ||
      typeof input.rate_limit !== "object"
    ) {
      return this.fail(
        "ENGAGEMENT_SCOPE_REQUIRED",
        "A valid time window and rate limit are required.",
      );
    }
    if (!Array.isArray(input.excluded_paths) || input.excluded_paths.length === 0) {
      return this.fail(
        "EXCLUDED_PATHS_REQUIRED",
        "At least one excluded path is required before an engagement can start.",
      );
    }
    if (input.capabilities !== undefined && !Array.isArray(input.capabilities)) {
      return this.fail("CAPABILITY_NOT_ALLOWED", "capabilities must be an array.");
    }
    if (input.asset_ids.some((assetId) => typeof assetId !== "string" || assetId.length === 0)) {
      return this.fail("ASSET_REQUIRED", "Every asset_id must be a non-empty string.");
    }
    const assetIds = [...new Set(input.asset_ids)];
    const assets: SecurityAssetRecord[] = [];
    for (const assetId of assetIds) {
      const asset = this.store.getAsset(ctx.owner_id, assetId);
      if (!asset) return this.notFound("ASSET_NOT_FOUND", `Asset ${assetId} was not found.`);
      if (asset.status !== "authorized") {
        return this.fail("ASSET_NOT_AUTHORIZED", `Asset ${asset.target} is not authorized.`);
      }
      assets.push(asset);
    }
    const hasProduction = assets.some((asset) => asset.environment === "production");
    if (hasProduction && input.production_approved !== true) {
      return this.fail(
        "PRODUCTION_APPROVAL_REQUIRED",
        "Production testing requires explicit owner approval for this engagement.",
      );
    }
    const now = this.clock().toISOString();
    const manifest: SecurityScopeManifest = {
      owner_id: ctx.owner_id,
      targets: assets.map((asset) => ({
        host: asset.target,
        excluded_paths: asset.excluded_paths,
      })),
      ownership_proofs: assets.map((asset) => asset.ownership_proof),
      authorization: {
        signed_by: ctx.owner_id,
        signature:
          input.owner_authorization_signature?.trim() || `owner-session:${crypto.randomUUID()}`,
        signed_at: now,
        expires_at: input.time_window.ends_at,
      },
      time_window: input.time_window,
      rate_limit: input.rate_limit,
      excluded_paths: (input.excluded_paths ?? []).filter(
        (item): item is string => typeof item === "string",
      ),
      capabilities: input.capabilities,
      lab_mode: input.lab_mode,
      lab_network: input.lab_network,
    };
    const created = await this.securityScope.createEngagement(ctx, manifest);
    if (!created.ok) return created;
    this.store.attachEngagementAssets({
      engagementId: created.data.engagement.engagement_id,
      ownerId: ctx.owner_id,
      assetIds,
      productionApproved: hasProduction && input.production_approved === true,
      updatedAt: now,
    });
    const engagement = this.store.getEngagement(
      ctx.owner_id,
      created.data.engagement.engagement_id,
    );
    if (!engagement) return this.notFound("ENGAGEMENT_NOT_FOUND", "Engagement not found.");
    this.audit(ctx, "security.engagement.scoped", "success", engagement.engagement_id, {
      asset_ids: assetIds,
      production_approved: engagement.production_approved,
    });
    return { ok: true, data: { engagement } };
  }

  listEngagements(
    ctx: SecurityDivisionContext,
    limit = 50,
  ): SecurityDivisionOutcome<{ engagements: SecurityDivisionEngagement[] }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    return { ok: true, data: { engagements: this.store.listEngagements(ctx.owner_id, limit) } };
  }

  emergencyStop(
    ctx: SecurityDivisionContext,
    engagementId: string,
    reason: string,
  ): SecurityDivisionOutcome<{ engagement: SecurityDivisionEngagement }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const cleanReason = text(reason, 3, 500);
    if (!cleanReason)
      return this.fail("EMERGENCY_STOP_REASON_REQUIRED", "A stop reason is required.");
    const engagement = this.store.getEngagement(ctx.owner_id, engagementId);
    if (!engagement) return this.notFound("ENGAGEMENT_NOT_FOUND", "Engagement not found.");
    const stopped = this.store.emergencyStopEngagement({
      ownerId: ctx.owner_id,
      engagementId,
      reason: cleanReason,
      stoppedAt: this.now(),
    });
    if (!stopped) return this.notFound("ENGAGEMENT_NOT_FOUND", "Engagement not found.");
    this.audit(ctx, "security.engagement.emergency_stopped", "success", engagementId, {
      reason: cleanReason,
    });
    return { ok: true, data: { engagement: stopped } };
  }

  listFindings(
    ctx: SecurityDivisionContext,
    filter: { engagementId?: string; status?: SecurityFindingStatus; limit?: number } = {},
  ): SecurityDivisionOutcome<{ findings: SecurityDivisionFinding[] }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    return { ok: true, data: { findings: this.store.listFindings(ctx.owner_id, filter) } };
  }

  recordFinding(
    ctx: SecurityDivisionContext,
    input: {
      engagement_id: string;
      asset_id: string;
      employee_id: string;
      capability: SecurityTestCapability;
      severity: (typeof SEVERITIES)[number];
      title: string;
      detail: string;
      path?: string;
      reproduction: string[];
      reproduction_evidence: string[];
      evidence?: string[];
    },
  ): SecurityDivisionOutcome<{ finding: SecurityDivisionFinding }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const engagement = this.store.getEngagement(ctx.owner_id, input?.engagement_id);
    if (!engagement) return this.notFound("ENGAGEMENT_NOT_FOUND", "Engagement not found.");
    if (engagement.status !== "active") {
      return this.fail("ENGAGEMENT_NOT_ACTIVE", "The engagement is not active.");
    }
    if (!input.asset_id) return this.fail("ASSET_REQUIRED", "An asset_id is required.");
    const asset = this.store.getAsset(ctx.owner_id, input.asset_id);
    if (!asset) return this.notFound("ASSET_NOT_FOUND", "Asset not found.");
    if (asset.status !== "authorized") {
      return this.fail("ASSET_NOT_AUTHORIZED", "The asset is not authorized.");
    }
    if (!engagement.asset_ids.includes(asset.asset_id)) {
      return this.fail("ASSET_OUT_OF_ENGAGEMENT", "The asset is not part of this engagement.");
    }
    const allowedCapabilities = engagement.manifest.capabilities ?? [...SECURITY_TEST_CAPABILITIES];
    if (!allowedCapabilities.includes(input.capability)) {
      return this.fail(
        "CAPABILITY_NOT_ALLOWED",
        `Capability "${String(input.capability)}" is not authorized by the engagement.`,
      );
    }
    const path = normalizePath(input.path ?? "/");
    const excludedPaths = [
      ...(engagement.manifest.excluded_paths ?? []).map(normalizePath),
      ...asset.excluded_paths,
    ];
    if (excludedPaths.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
      return this.fail("EXCLUDED_PATH", `Path "${path}" is excluded from the engagement.`);
    }
    const red = this.requireEmployee(
      ctx,
      input.employee_id,
      RED_ROLE_IDS,
      "RED_TEAM_ROLE_REQUIRED",
    );
    if (!red.ok) return red;
    const reproduction = stringList(input.reproduction);
    const reproductionEvidence = stringList(input.reproduction_evidence);
    if (reproduction.length === 0 || reproductionEvidence.length === 0) {
      return this.fail(
        "FINDING_REPRODUCTION_REQUIRED",
        "A finding without reproduction steps and reproduction evidence is rejected.",
      );
    }
    if (!SEVERITIES.includes(input.severity)) {
      return this.fail("FINDING_SEVERITY_INVALID", "The finding severity is not valid.");
    }
    const title = text(input.title, 3, 300);
    const detail = text(input.detail, 3, 10_000);
    if (!title || !detail) {
      return this.fail("FINDING_DETAIL_REQUIRED", "A finding title and detail are required.");
    }
    const activity = [
      title,
      detail,
      ...reproduction,
      ...reproductionEvidence,
      ...stringList(input.evidence),
    ]
      .join(" ")
      .toLowerCase();
    if (FORBIDDEN_ACTIVITY.some((pattern) => activity.includes(pattern))) {
      return this.fail(
        "SECURITY_ACTIVITY_FORBIDDEN",
        "Destructive testing, denial of service, persistence, credential theft, real-user targeting, and bulk data extraction are forbidden.",
      );
    }
    const now = this.now();
    const scanId = `sec_scan_${crypto.randomUUID()}`;
    this.store.createScanRecord({
      scanId,
      engagementId: engagement.engagement_id,
      ownerId: ctx.owner_id,
      detail: "manual red-team validation",
      createdAt: now,
    });
    const finding = this.store.createFinding({
      finding_id: `sec_finding_${crypto.randomUUID()}`,
      scan_id: scanId,
      engagement_id: engagement.engagement_id,
      owner_id: ctx.owner_id,
      asset_id: asset.asset_id,
      target: asset.target,
      path,
      capability: input.capability,
      severity: input.severity,
      title,
      detail,
      reproduction,
      reproduction_evidence: reproductionEvidence,
      evidence: stringList(input.evidence),
      status: "validated",
      assigned_to_employee_id: red.data.employee_id,
      fixed_by_employee_id: null,
      verified_by_employee_id: null,
      retest_result: null,
      created_at: now,
      updated_at: now,
      closed_at: null,
    });
    this.audit(ctx, "security.finding.validated", "success", finding.finding_id, {
      engagement_id: engagement.engagement_id,
      asset_id: asset.asset_id,
      severity: finding.severity,
    });
    return { ok: true, data: { finding } };
  }

  validateFinding(
    ctx: SecurityDivisionContext,
    findingId: string,
    input: { employee_id: string; reproduction_evidence: string[]; evidence?: string[] },
  ): SecurityDivisionOutcome<{ finding: SecurityDivisionFinding }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const finding = this.store.getFinding(ctx.owner_id, findingId);
    if (!finding) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    if (!["open", "rejected"].includes(finding.status)) {
      return this.fail("FINDING_NOT_VALIDATABLE", "Only an open finding can be validated.");
    }
    const red = this.requireEmployee(
      ctx,
      input?.employee_id,
      RED_ROLE_IDS,
      "RED_TEAM_ROLE_REQUIRED",
    );
    if (!red.ok) return red;
    const reproductionEvidence = stringList(input?.reproduction_evidence);
    if (reproductionEvidence.length === 0) {
      return this.fail(
        "FINDING_REPRODUCTION_REQUIRED",
        "A finding without reproduction evidence is rejected, not downgraded.",
      );
    }
    const updated = this.store.updateFinding(ctx.owner_id, findingId, {
      status: "validated",
      assigned_to_employee_id: red.data.employee_id,
      reproduction_evidence: reproductionEvidence,
      evidence: stringList(input?.evidence),
      updated_at: this.now(),
    });
    if (!updated) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    this.audit(ctx, "security.finding.validated", "success", findingId, {
      employee_id: red.data.employee_id,
    });
    return { ok: true, data: { finding: updated } };
  }

  assignFix(
    ctx: SecurityDivisionContext,
    findingId: string,
    employeeId: string,
  ): SecurityDivisionOutcome<{ finding: SecurityDivisionFinding }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const finding = this.store.getFinding(ctx.owner_id, findingId);
    if (!finding) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    if (finding.status !== "validated") {
      return this.fail(
        "FINDING_NOT_VALIDATED",
        "Only a validated finding can be assigned for a fix.",
      );
    }
    const blue = this.requireEmployee(
      ctx,
      employeeId,
      new Set<SecurityDivisionRoleId>(["blue_team_defender"]),
      "BLUE_TEAM_ROLE_REQUIRED",
    );
    if (!blue.ok) return blue;
    const updated = this.store.updateFinding(ctx.owner_id, findingId, {
      status: "fix_in_progress",
      assigned_to_employee_id: blue.data.employee_id,
      updated_at: this.now(),
    });
    if (!updated) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    this.audit(ctx, "security.finding.fix_assigned", "success", findingId, {
      employee_id: blue.data.employee_id,
    });
    return { ok: true, data: { finding: updated } };
  }

  markFixed(
    ctx: SecurityDivisionContext,
    findingId: string,
    input: { employee_id: string; evidence: string[]; summary?: string },
  ): SecurityDivisionOutcome<{ finding: SecurityDivisionFinding }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const finding = this.store.getFinding(ctx.owner_id, findingId);
    if (!finding) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    if (finding.status !== "fix_in_progress") {
      return this.fail("FINDING_NOT_IN_FIX", "The finding is not in fix progress.");
    }
    const blue = this.requireEmployee(
      ctx,
      input?.employee_id,
      new Set<SecurityDivisionRoleId>(["blue_team_defender"]),
      "BLUE_TEAM_ROLE_REQUIRED",
    );
    if (!blue.ok) return blue;
    if (
      finding.assigned_to_employee_id &&
      finding.assigned_to_employee_id !== blue.data.employee_id
    ) {
      return this.fail(
        "FINDING_FIX_OWNER_MISMATCH",
        "Only the assigned defender can mark the fix.",
      );
    }
    const evidence = stringList(input?.evidence);
    if (evidence.length === 0) {
      return this.fail("FINDING_FIX_EVIDENCE_REQUIRED", "A fix requires evidence.");
    }
    const updated = this.store.updateFinding(ctx.owner_id, findingId, {
      status: "fixed",
      fixed_by_employee_id: blue.data.employee_id,
      evidence,
      updated_at: this.now(),
    });
    if (!updated) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    this.audit(ctx, "security.finding.fixed", "success", findingId, {
      employee_id: blue.data.employee_id,
      evidence_count: evidence.length,
    });
    return { ok: true, data: { finding: updated } };
  }

  retestFinding(
    ctx: SecurityDivisionContext,
    findingId: string,
    input: {
      employee_id: string;
      passed: boolean;
      evidence: string[];
      notes?: string;
      close?: boolean;
    },
  ): SecurityDivisionOutcome<{ finding: SecurityDivisionFinding; retest: SecurityRetestRecord }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const finding = this.store.getFinding(ctx.owner_id, findingId);
    if (!finding) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    if (finding.status !== "fixed") {
      return this.fail("FINDING_NOT_FIXED", "Only a fixed finding can be retested.");
    }
    const auditor = this.requireEmployee(
      ctx,
      input?.employee_id,
      new Set<SecurityDivisionRoleId>(["security_auditor"]),
      "AUDITOR_ROLE_REQUIRED",
    );
    if (!auditor.ok) return auditor;
    if (finding.fixed_by_employee_id === auditor.data.employee_id) {
      return this.fail(
        "FINDING_IMPLEMENTER_CANNOT_VERIFY",
        "The implementer cannot verify or close its own fix.",
      );
    }
    const evidence = stringList(input?.evidence);
    if (evidence.length === 0) {
      return this.fail("FINDING_RETEST_EVIDENCE_REQUIRED", "A retest requires evidence.");
    }
    const now = this.now();
    const retest = this.store.createRetest({
      retest_id: `retest_${crypto.randomUUID()}`,
      finding_id: findingId,
      engagement_id: finding.engagement_id,
      owner_id: ctx.owner_id,
      performed_by_employee_id: auditor.data.employee_id,
      status: input?.passed ? "passed" : "failed",
      evidence,
      notes: text(input?.notes ?? "", 0, 2_000) ?? "",
      created_at: now,
      completed_at: now,
    });
    const updated = this.store.updateFinding(ctx.owner_id, findingId, {
      status: input?.passed ? (input.close ? "closed" : "verified") : "fix_in_progress",
      verified_by_employee_id: input?.passed ? auditor.data.employee_id : null,
      retest_result: input?.passed ? "passed" : "failed",
      updated_at: now,
      closed_at: input?.passed && input.close ? now : null,
    });
    if (!updated) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    this.audit(
      ctx,
      input?.passed ? "security.finding.verified" : "security.finding.retest_failed",
      "success",
      findingId,
      { employee_id: auditor.data.employee_id, retest_id: retest.retest_id },
    );
    return { ok: true, data: { finding: updated, retest } };
  }

  closeFinding(
    ctx: SecurityDivisionContext,
    findingId: string,
    employeeId: string,
  ): SecurityDivisionOutcome<{ finding: SecurityDivisionFinding }> {
    const denied = this.requireOwner(ctx);
    if (denied) return denied;
    const finding = this.store.getFinding(ctx.owner_id, findingId);
    if (!finding) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    if (finding.status !== "verified" || finding.retest_result !== "passed") {
      return this.fail("FINDING_NOT_VERIFIED", "Only a verified finding can be closed.");
    }
    const auditor = this.requireEmployee(
      ctx,
      employeeId,
      new Set<SecurityDivisionRoleId>(["security_auditor"]),
      "AUDITOR_ROLE_REQUIRED",
    );
    if (!auditor.ok) return auditor;
    if (finding.verified_by_employee_id !== auditor.data.employee_id) {
      return this.fail(
        "FINDING_AUDITOR_MISMATCH",
        "Only the auditor who verified the fix can close the finding.",
      );
    }
    const now = this.now();
    const updated = this.store.updateFinding(ctx.owner_id, findingId, {
      status: "closed",
      closed_at: now,
      updated_at: now,
    });
    if (!updated) return this.notFound("FINDING_NOT_FOUND", "Finding not found.");
    this.audit(ctx, "security.finding.closed", "success", findingId, {
      employee_id: auditor.data.employee_id,
    });
    return { ok: true, data: { finding: updated } };
  }

  private requireEmployee(
    ctx: SecurityDivisionContext,
    employeeId: string,
    roles: Set<SecurityDivisionRoleId>,
    code: string,
  ): SecurityDivisionOutcome<{ employee_id: string }> {
    const id = text(employeeId, 2, 120);
    if (!id) return this.fail("EMPLOYEE_REQUIRED", "An employee_id is required.");
    const employee = this.workforce.getEmployee(ctx, id);
    if (!employee.ok) {
      return this.fail(employee.code, employee.error);
    }
    if (!roles.has(employee.data.employee.role_id as SecurityDivisionRoleId)) {
      return this.fail(code, `Employee ${id} does not hold an allowed security role.`);
    }
    if (employee.data.employee.status !== "active") {
      return this.fail("EMPLOYEE_NOT_ACTIVE", "The employee must be active for this action.");
    }
    return { ok: true, data: { employee_id: id } };
  }

  private requireOwner(ctx: SecurityDivisionContext): SecurityDivisionOutcome<never> | null {
    if (ctx.actor.type !== "owner") {
      return this.fail("SECURITY_OWNER_ONLY", "Only the owner can operate the security division.");
    }
    return null;
  }

  private notFound(code: string, error: string): SecurityDivisionOutcome<never> {
    return this.fail(code, error);
  }

  private fail(code: string, error: string): SecurityDivisionOutcome<never> {
    return { ok: false, code, error };
  }

  private now(): string {
    return this.clock().toISOString();
  }

  private audit(
    ctx: SecurityDivisionContext,
    eventType: string,
    outcome: "success" | "failure" | "denied",
    resourceId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "security",
      resource_id: resourceId,
      action: "security:division",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
