import type { AuditLogger } from "../../core/audit/index.ts";
import {
  LIFECYCLE_HOOK_POINTS,
  createDefaultLifecycleHookRegistry,
  type LifecycleHookContext,
  type LifecycleHookEvaluation,
  type LifecycleHookPoint,
  type LifecycleHookRegistry,
} from "../../core/hooks/index.ts";
import {
  runEccSecurityScan,
  type EccSecurityScanInput,
  type EccSecurityScanReport,
} from "../../core/security/index.ts";
import {
  buildEngineeringProtocolSummary,
  evaluateTddVerificationLoop,
  type EngineeringProtocolSummary,
  type MissionRecord,
  type MissionStepRecord,
  type TddVerificationLoopInput,
  type TddVerificationLoopReport,
} from "../missions/index.ts";

export interface EccServiceOptions {
  hooks?: LifecycleHookRegistry;
  auditLogger?: AuditLogger | null;
  clock?: () => Date;
}

export interface EccHookEvaluationRecord extends LifecycleHookEvaluation {
  point: LifecycleHookPoint;
  evaluated_at: string;
}

export interface EccMissionVerificationResult {
  enforced: boolean;
  allowed: boolean;
  protocol: EngineeringProtocolSummary;
  evaluation: EccHookEvaluationRecord | null;
  reason: string | null;
}

export interface EccStatusReport {
  hook_points: readonly LifecycleHookPoint[];
  hooks: Array<{
    id: string;
    point: LifecycleHookPoint;
    description: string;
    critical: boolean;
  }>;
  evaluations: number;
  blocks: number;
  last_evaluation_at: string | null;
  last_scan: EccSecurityScanReport | null;
  verification_gates: string[];
}

const VERIFICATION_GATES = [
  "tdd_red",
  "typecheck",
  "tests",
  "build",
  "security_scan",
  "independent_review",
];

export class EccService {
  private readonly registry: LifecycleHookRegistry;
  private readonly auditLogger: AuditLogger | null;
  private readonly clock: () => Date;
  private evaluations = 0;
  private blocks = 0;
  private lastEvaluationAt: string | null = null;
  private lastScan: EccSecurityScanReport | null = null;

  constructor(options: EccServiceOptions = {}) {
    this.registry = options.hooks ?? createDefaultLifecycleHookRegistry();
    this.auditLogger = options.auditLogger ?? null;
    this.clock = options.clock ?? (() => new Date());
  }

  get hooks(): LifecycleHookRegistry {
    return this.registry;
  }

  evaluate(
    point: LifecycleHookPoint,
    ctx: Omit<LifecycleHookContext, "point">,
  ): EccHookEvaluationRecord {
    const evaluated = this.registry.evaluate({ ...ctx, point });
    const evaluatedAt = this.clock().toISOString();
    this.evaluations += 1;
    this.lastEvaluationAt = evaluatedAt;
    if (!evaluated.allow) this.blocks += 1;
    this.audit(evaluated.allow ? "ecc.lifecycle_hook.allowed" : "ecc.lifecycle_hook.blocked", {
      point,
      actorId: ctx.actorId ?? null,
      toolId: ctx.toolId ?? null,
      missionId: ctx.missionId ?? null,
      blockedBy: evaluated.blocked_by,
      reason: evaluated.reason,
      warnings: evaluated.warnings,
      evaluatedAt,
    });
    return { ...evaluated, point, evaluated_at: evaluatedAt };
  }

  scan(input: EccSecurityScanInput): EccSecurityScanReport {
    const report = runEccSecurityScan(input, () => this.clock().toISOString());
    this.lastScan = report;
    this.audit(report.passed ? "ecc.security_scan.passed" : "ecc.security_scan.failed", {
      findings: report.findings.length,
      high: report.findings.filter((finding) => finding.severity === "high").length,
      checkedAt: report.checked_at,
    });
    return report;
  }

  verify(input: TddVerificationLoopInput): TddVerificationLoopReport {
    const report = evaluateTddVerificationLoop(input);
    this.audit(report.passed ? "ecc.verification_loop.passed" : "ecc.verification_loop.blocked", {
      tdd_phase: report.tdd_phase,
      gates: report.gates,
      blockers: report.blockers,
    });
    return report;
  }

  verifyMissionCompletion(
    mission: Pick<MissionRecord, "mission_id" | "status" | "plan" | "mission_type">,
    steps: readonly MissionStepRecord[],
    qaVerdict: string | null,
  ): EccMissionVerificationResult {
    const protocol = buildEngineeringProtocolSummary(mission, steps, qaVerdict);
    if (mission.mission_type !== "website") {
      return {
        enforced: false,
        allowed: true,
        protocol,
        evaluation: null,
        reason: null,
      };
    }
    const evaluation = this.evaluate("post_mission_verify", {
      missionId: mission.mission_id,
      payload: protocol,
    });
    return {
      enforced: true,
      allowed: evaluation.allow,
      protocol,
      evaluation,
      reason: evaluation.reason,
    };
  }

  status(): EccStatusReport {
    return {
      hook_points: LIFECYCLE_HOOK_POINTS,
      hooks: this.registry.list().map((hook) => ({
        id: hook.id,
        point: hook.point,
        description: hook.description,
        critical: hook.critical,
      })),
      evaluations: this.evaluations,
      blocks: this.blocks,
      last_evaluation_at: this.lastEvaluationAt,
      last_scan: this.lastScan,
      verification_gates: VERIFICATION_GATES,
    };
  }

  private audit(eventType: string, metadata: Record<string, unknown>): void {
    if (!this.auditLogger) return;
    try {
      this.auditLogger.logEvent({
        event_type: eventType,
        actor_id: "ecc_enforcement",
        actor_type: "system",
        resource_type: "configuration",
        resource_id: "ecc",
        action: "ecc:evaluate",
        outcome:
          eventType.endsWith("blocked") || eventType.endsWith("failed") ? "denied" : "success",
        correlation_id: `ecc_${this.clock().toISOString()}`,
        metadata,
      });
    } catch {
      // Audit failures must not crash the enforcement path; tool gateway audits separately.
    }
  }
}
