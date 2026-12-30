import crypto from "node:crypto";

import type { AuditLogger } from "../../core/audit/index.ts";
import { inspectSensitiveData } from "../../core/privacy/index.ts";
import {
  ASSURANCE_EVIDENCE_STATUSES,
  ASSURANCE_RESPONSIBILITIES,
  ASSURANCE_TARGET_ENVIRONMENTS,
  type AssuranceContext,
  type AssuranceEvidenceInput,
  type AssuranceEvidenceRecord,
  type AssuranceGateDecision,
  type AssuranceOutcome,
  type AssuranceReleaseDetail,
  type AssuranceReleaseInput,
  type AssuranceReleaseRecord,
  type AssuranceScope,
  type AssuranceStore,
  type AssuranceTestResult,
} from "./assurance-types.ts";
import { evaluateProductionGate, isGateApprovable } from "./production-gate.ts";
import { SqliteAssuranceStore } from "./sqlite-assurance-store.ts";

const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,127}$/;
const HASH_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:._-]{7,159}$/;

export interface AssuranceServiceOptions {
  store?: AssuranceStore;
  dbPath?: string;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

function cleanText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return trimmed;
}

function cleanStringArray(value: unknown, min: number, max: number): string[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > max) return null;
  const clean: string[] = [];
  for (const entry of value) {
    const text = cleanText(entry, 1, 500);
    if (!text) return null;
    clean.push(text);
  }
  return clean;
}

function cleanBooleanRecord(value: unknown): Record<string, boolean> | null {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 50) return null;
  const clean: Record<string, boolean> = {};
  for (const [key, item] of entries) {
    if (!/^[a-z0-9_]{1,64}$/.test(key) || typeof item !== "boolean") return null;
    clean[key] = item;
  }
  return clean;
}

function cleanDetails(value: unknown): Record<string, unknown> | null {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    return null;
  }
  if (json.length > 20_000) return null;
  return value as Record<string, unknown>;
}

function cleanScope(value: unknown): AssuranceScope | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const scope = value as Record<string, unknown>;
  const keys = [
    "has_frontend",
    "has_backend",
    "handles_payments",
    "handles_personal_data",
    "public_facing",
  ];
  for (const key of keys) {
    if (typeof scope[key] !== "boolean") return null;
  }
  return {
    has_frontend: scope.has_frontend as boolean,
    has_backend: scope.has_backend as boolean,
    handles_payments: scope.handles_payments as boolean,
    handles_personal_data: scope.handles_personal_data as boolean,
    public_facing: scope.public_facing as boolean,
  };
}

function cleanTestResult(value: unknown): AssuranceTestResult | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.executed !== "boolean") return null;
  const command = cleanText(input.command, 1, 1_000);
  const environment = cleanText(input.environment, 1, 100);
  const numeric = ["exit_code", "passed", "failed", "skipped", "duration_ms"] as const;
  if (!command || !environment) return null;
  for (const key of numeric) {
    if (
      typeof input[key] !== "number" ||
      !Number.isInteger(input[key]) ||
      (input[key] as number) < 0
    ) {
      return null;
    }
  }
  return {
    executed: input.executed,
    command,
    exit_code: input.exit_code as number,
    passed: input.passed as number,
    failed: input.failed as number,
    skipped: input.skipped as number,
    duration_ms: input.duration_ms as number,
    environment,
  };
}

export class AssuranceService {
  private readonly store: AssuranceStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: AssuranceServiceOptions) {
    if (options.store) {
      this.store = options.store;
    } else if (options.dbPath) {
      this.store = new SqliteAssuranceStore({ dbPath: options.dbPath });
    } else {
      throw new Error("AssuranceService requires a store or dbPath.");
    }
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  close(): void {
    this.store.close();
  }

  listReleases(ctx: AssuranceContext, limit = 50): AssuranceOutcome<AssuranceReleaseRecord[]> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    return { ok: true, data: this.store.listReleases(ctx.owner_id, limit) };
  }

  getRelease(ctx: AssuranceContext, releaseId: string): AssuranceOutcome<AssuranceReleaseDetail> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const release = this.store.getRelease(ctx.owner_id, releaseId);
    if (!release) return this.fail("RELEASE_NOT_FOUND", "Assurance release not found.", 404);
    return {
      ok: true,
      data: { release, evidence: this.store.listEvidence(ctx.owner_id, releaseId) },
    };
  }

  createRelease(
    ctx: AssuranceContext,
    input: AssuranceReleaseInput,
  ): AssuranceOutcome<AssuranceReleaseRecord> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const productId = cleanText(input?.product_id, 2, 128);
    if (!productId || !ID_PATTERN.test(productId)) {
      return this.fail("INVALID_PRODUCT_ID", "A valid product_id is required.", 400);
    }
    const target = input?.target_environment;
    if (!ASSURANCE_TARGET_ENVIRONMENTS.includes(target)) {
      return this.fail("INVALID_TARGET_ENVIRONMENT", "Target must be staging or production.", 400);
    }
    const scope = cleanScope(input?.scope);
    if (!scope) {
      return this.fail("INVALID_SCOPE", "Scope must declare all five boolean fields.", 400);
    }
    const acceptance = cleanStringArray(input?.acceptance_criteria, 1, 50);
    if (!acceptance) {
      return this.fail(
        "ACCEPTANCE_CRITERIA_REQUIRED",
        "One to fifty acceptance criteria are required.",
        400,
      );
    }
    const artifactHash =
      input?.artifact_hash === undefined || input.artifact_hash === null
        ? null
        : cleanText(input.artifact_hash, 8, 160);
    if (input?.artifact_hash !== undefined && input.artifact_hash !== null && !artifactHash) {
      return this.fail("INVALID_ARTIFACT_HASH", "Artifact hash is malformed.", 400);
    }
    if (artifactHash && !HASH_PATTERN.test(artifactHash)) {
      return this.fail("INVALID_ARTIFACT_HASH", "Artifact hash is malformed.", 400);
    }
    if (target === "production" && !artifactHash) {
      return this.fail(
        "ARTIFACT_HASH_REQUIRED",
        "A production release needs an immutable artifact hash.",
        400,
      );
    }
    const projectId = this.optionalId(input?.project_id, "INVALID_PROJECT_ID");
    if (!projectId.ok) return projectId;
    if (target === "production" && !projectId.data) {
      return this.fail(
        "PROJECT_ID_REQUIRED",
        "A production release must be bound to a project_id.",
        400,
      );
    }
    const missionId = this.optionalId(input?.mission_id, "INVALID_MISSION_ID");
    if (!missionId.ok) return missionId;

    const now = this.clock().toISOString();
    const release: AssuranceReleaseRecord = {
      release_id: `rel_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      product_id: productId,
      project_id: projectId.data,
      mission_id: missionId.data,
      artifact_hash: artifactHash,
      target_environment: target,
      scope,
      acceptance_criteria: acceptance,
      status: "draft",
      gate_decision: null,
      approved_by: null,
      approved_at: null,
      approval_reason: null,
      created_at: now,
      updated_at: now,
      version: 1,
    };
    this.store.createRelease(release);
    this.audit(ctx, "assurance.release.created", "success", release.release_id, {
      product_id: productId,
      target_environment: target,
      artifact_hash: artifactHash,
    });
    return { ok: true, data: release };
  }

  recordEvidence(
    ctx: AssuranceContext,
    releaseId: string,
    input: AssuranceEvidenceInput,
  ): AssuranceOutcome<AssuranceEvidenceRecord> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const release = this.store.getRelease(ctx.owner_id, releaseId);
    if (!release) return this.fail("RELEASE_NOT_FOUND", "Assurance release not found.", 404);
    if (release.status === "approved" || release.status === "rejected") {
      return this.fail(
        "RELEASE_FINALIZED",
        "Approved or rejected releases cannot accept evidence.",
        409,
      );
    }
    const responsibility = input?.responsibility;
    if (!ASSURANCE_RESPONSIBILITIES.includes(responsibility)) {
      return this.fail("INVALID_RESPONSIBILITY", "Unknown assurance responsibility.", 400);
    }
    const status = input?.status;
    if (!ASSURANCE_EVIDENCE_STATUSES.includes(status)) {
      return this.fail("INVALID_EVIDENCE_STATUS", "Unknown evidence status.", 400);
    }
    const title = cleanText(input?.title, 3, 200);
    if (!title) return this.fail("INVALID_EVIDENCE_TITLE", "Evidence title is required.", 400);
    const producedBy = cleanText(input?.produced_by ?? ctx.actor.id, 1, 128);
    if (!producedBy) return this.fail("INVALID_PRODUCER", "A producer identity is required.", 400);
    const reviewedBy =
      input?.reviewed_by === undefined || input.reviewed_by === null
        ? null
        : cleanText(input.reviewed_by, 1, 128);
    if (input?.reviewed_by !== undefined && input.reviewed_by !== null && !reviewedBy) {
      return this.fail("INVALID_REVIEWER", "Reviewer identity is malformed.", 400);
    }
    const evidenceRefs = cleanStringArray(input?.evidence_refs, 1, 50);
    if (!evidenceRefs) {
      return this.fail("EVIDENCE_REQUIRED", "One to fifty evidence references are required.", 400);
    }
    const testResult = cleanTestResult(input?.test_result);
    if (input?.test_result !== undefined && input.test_result !== null && !testResult) {
      return this.fail("INVALID_TEST_RESULT", "Test result is malformed.", 400);
    }
    if (status === "tested_passed") {
      if (
        !testResult ||
        testResult.executed !== true ||
        testResult.exit_code !== 0 ||
        testResult.failed !== 0 ||
        testResult.passed <= 0
      ) {
        return this.fail(
          "EXECUTION_EVIDENCE_REQUIRED",
          "tested_passed needs an executed, passing result with at least one passed check.",
          400,
        );
      }
    }
    const checks = cleanBooleanRecord(input?.checks);
    if (!checks) return this.fail("INVALID_CHECKS", "Checks must be boolean fields.", 400);
    const details = cleanDetails(input?.details);
    if (!details) return this.fail("INVALID_DETAILS", "Details are too large or malformed.", 400);
    const sensitiveTexts = [
      title,
      ...evidenceRefs,
      testResult?.command ?? "",
      testResult?.environment ?? "",
      JSON.stringify(details),
    ];
    if (sensitiveTexts.some((text) => inspectSensitiveData(text).blocked)) {
      return this.fail(
        "SENSITIVE_EVIDENCE_BLOCKED",
        "Assurance evidence must not contain credentials, payment data, or personal identifiers.",
        400,
      );
    }

    const record: AssuranceEvidenceRecord = {
      evidence_id: `ev_${crypto.randomUUID()}`,
      release_id: releaseId,
      owner_id: ctx.owner_id,
      responsibility,
      title,
      status,
      produced_by: producedBy,
      reviewed_by: reviewedBy,
      evidence_refs: evidenceRefs,
      test_result: testResult,
      checks,
      details,
      created_at: this.clock().toISOString(),
    };
    this.store.createEvidence(record);
    this.audit(ctx, "assurance.evidence.recorded", "success", releaseId, {
      evidence_id: record.evidence_id,
      responsibility,
      status,
      produced_by: producedBy,
      reviewed_by: reviewedBy,
    });
    return { ok: true, data: record };
  }

  evaluate(ctx: AssuranceContext, releaseId: string): AssuranceOutcome<AssuranceReleaseDetail> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const release = this.store.getRelease(ctx.owner_id, releaseId);
    if (!release) return this.fail("RELEASE_NOT_FOUND", "Assurance release not found.", 404);
    if (release.status === "approved" || release.status === "rejected") {
      return this.fail(
        "RELEASE_FINALIZED",
        "Approved or rejected releases cannot be re-evaluated.",
        409,
      );
    }
    const evidence = this.store.listEvidence(ctx.owner_id, releaseId);
    const decision = evaluateProductionGate({
      release,
      evidence,
      now: this.clock,
    });
    const status = decision.decision === "blocked" ? "blocked" : decision.decision;
    const updated = this.store.updateRelease(ctx.owner_id, releaseId, {
      status,
      gate_decision: decision,
      updated_at: this.clock().toISOString(),
    });
    this.audit(
      ctx,
      "assurance.gate.evaluated",
      decision.decision === "blocked" ? "failure" : "success",
      releaseId,
      {
        decision: decision.decision,
        blockers: decision.blockers.length,
        required: decision.required_responsibilities,
      },
    );
    return {
      ok: true,
      data: { release: updated!, evidence },
    };
  }

  approve(
    ctx: AssuranceContext,
    releaseId: string,
    input: { artifact_hash?: string; reason?: string },
  ): AssuranceOutcome<AssuranceReleaseRecord> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const release = this.store.getRelease(ctx.owner_id, releaseId);
    if (!release) return this.fail("RELEASE_NOT_FOUND", "Assurance release not found.", 404);
    if (release.status === "approved" || release.status === "rejected") {
      return this.fail("RELEASE_FINALIZED", "Release is already finalized.", 409);
    }
    const evidence = this.store.listEvidence(ctx.owner_id, releaseId);
    const decision = evaluateProductionGate({ release, evidence, now: this.clock });
    if (!isGateApprovable(decision)) {
      this.store.updateRelease(ctx.owner_id, releaseId, {
        status: "blocked",
        gate_decision: decision,
        updated_at: this.clock().toISOString(),
      });
      return this.fail(
        "GATE_BLOCKED",
        `The production gate is blocked by ${decision.blockers.length} finding(s).`,
        409,
      );
    }
    const artifactHash =
      input?.artifact_hash === undefined
        ? release.artifact_hash
        : cleanText(input.artifact_hash, 8, 160);
    if (!artifactHash) {
      return this.fail("ARTIFACT_HASH_REQUIRED", "The approved artifact hash is required.", 400);
    }
    if (release.artifact_hash && artifactHash !== release.artifact_hash) {
      return this.fail(
        "ARTIFACT_HASH_MISMATCH",
        "The approved artifact does not match the release.",
        409,
      );
    }
    const reason = cleanText(
      input?.reason ?? "Owner approved the production readiness gate.",
      3,
      1_000,
    );
    if (!reason)
      return this.fail("INVALID_APPROVAL_REASON", "An approval reason is required.", 400);
    const now = this.clock().toISOString();
    const updated = this.store.updateRelease(ctx.owner_id, releaseId, {
      status: "approved",
      gate_decision: decision,
      approved_by: ctx.actor.id,
      approved_at: now,
      approval_reason: reason,
      artifact_hash: artifactHash,
      updated_at: now,
    });
    this.audit(ctx, "assurance.release.approved", "success", releaseId, {
      artifact_hash: artifactHash,
      target_environment: release.target_environment,
    });
    return { ok: true, data: updated! };
  }

  reject(
    ctx: AssuranceContext,
    releaseId: string,
    reason: string,
  ): AssuranceOutcome<AssuranceReleaseRecord> {
    if (ctx.actor.type !== "owner") return this.ownerOnly();
    const release = this.store.getRelease(ctx.owner_id, releaseId);
    if (!release) return this.fail("RELEASE_NOT_FOUND", "Assurance release not found.", 404);
    if (release.status === "approved" || release.status === "rejected") {
      return this.fail("RELEASE_FINALIZED", "Release is already finalized.", 409);
    }
    const cleanReason = cleanText(reason, 3, 1_000);
    if (!cleanReason)
      return this.fail("INVALID_REJECTION_REASON", "A rejection reason is required.", 400);
    const updated = this.store.updateRelease(ctx.owner_id, releaseId, {
      status: "rejected",
      approval_reason: cleanReason,
      updated_at: this.clock().toISOString(),
    });
    this.audit(ctx, "assurance.release.rejected", "failure", releaseId, {
      reason: cleanReason,
    });
    return { ok: true, data: updated! };
  }

  assertApprovedForDeploy(input: {
    ownerId: string;
    releaseId: string;
    projectId?: string | null;
    artifactHash?: string | null;
  }): AssuranceOutcome<AssuranceReleaseRecord> {
    const release = this.store.getRelease(input.ownerId, input.releaseId);
    if (!release) return this.fail("RELEASE_NOT_FOUND", "Assurance release not found.", 404);
    if (release.target_environment !== "production") {
      return this.fail(
        "PRODUCTION_RELEASE_REQUIRED",
        "Production deployment needs a production release.",
        409,
      );
    }
    if (release.status !== "approved") {
      return this.fail(
        "ASSURANCE_GATE_NOT_APPROVED",
        "The production assurance gate is not approved.",
        403,
      );
    }
    if (input.projectId && release.project_id !== input.projectId) {
      return this.fail(
        "RELEASE_PROJECT_MISMATCH",
        "The release belongs to a different project.",
        409,
      );
    }
    if (input.artifactHash && release.artifact_hash !== input.artifactHash) {
      return this.fail(
        "ARTIFACT_HASH_MISMATCH",
        "The deployment artifact does not match the release.",
        409,
      );
    }
    return { ok: true, data: release };
  }

  private optionalId(
    value: unknown,
    code: string,
  ):
    | { ok: true; data: string | null }
    | { ok: false; code: string; error: string; http_status: number } {
    if (value === undefined || value === null) return { ok: true, data: null };
    const text = cleanText(value, 2, 128);
    if (!text || !ID_PATTERN.test(text)) {
      return { ok: false, code, error: "Identifier is malformed.", http_status: 400 };
    }
    return { ok: true, data: text };
  }

  private ownerOnly<T>(): AssuranceOutcome<T> {
    return {
      ok: false,
      code: "ASSURANCE_OWNER_ONLY",
      error: "Only the owner can create, evaluate, approve, or inspect assurance releases.",
      http_status: 403,
    };
  }

  private fail(code: string, error: string, http_status: number): AssuranceOutcome<never> {
    return { ok: false, code, error, http_status };
  }

  private audit(
    ctx: AssuranceContext,
    eventType: string,
    outcome: "success" | "failure",
    releaseId: string,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "assurance",
      resource_id: releaseId,
      action: "assurance:gate",
      outcome,
      correlation_id: ctx.correlation_id,
      metadata,
    });
  }
}
