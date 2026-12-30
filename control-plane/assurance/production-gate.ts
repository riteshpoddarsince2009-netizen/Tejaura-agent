import {
  INDEPENDENT_REVIEW_REQUIRED,
  REQUIRED_CHECKS,
  type AssuranceEvidenceRecord,
  type AssuranceGateBlocker,
  type AssuranceGateDecision,
  type AssuranceReleaseRecord,
  type AssuranceResponsibility,
  type AssuranceScope,
  type AssuranceTargetEnvironment,
} from "./assurance-types.ts";

export interface ProductionGateInput {
  release: AssuranceReleaseRecord;
  evidence: AssuranceEvidenceRecord[];
  now?: () => Date;
}

export function requiredResponsibilities(
  target: AssuranceTargetEnvironment,
  scope: AssuranceScope,
): AssuranceResponsibility[] {
  const required = new Set<AssuranceResponsibility>(["quality", "production"]);
  if (scope.has_frontend) required.add("frontend");
  if (scope.has_backend) required.add("backend");
  if (scope.handles_payments) required.add("payments");
  if (target === "production") {
    required.add("architecture");
    required.add("security");
    required.add("reliability");
  } else if (scope.public_facing || scope.handles_personal_data) {
    required.add("security");
  }
  return [...required].sort();
}

function blocker(
  code: string,
  responsibility: AssuranceResponsibility | null,
  message: string,
): AssuranceGateBlocker {
  return { code, responsibility, message };
}

function validTestResult(record: AssuranceEvidenceRecord): string | null {
  const result = record.test_result;
  if (!result) return "Executed test or review evidence is required.";
  if (result.executed !== true) return "The evidence was not executed.";
  if (!result.command.trim()) return "The executed command or review procedure is required.";
  if (!result.environment.trim()) return "The execution environment is required.";
  if (result.exit_code !== 0) return `The command exited with ${result.exit_code}.`;
  if (result.failed !== 0) return "The evidence reports failed checks.";
  if (result.passed <= 0) return "The evidence reports zero passed checks.";
  if (result.skipped < 0 || result.duration_ms < 0) return "The test counts are invalid.";
  return null;
}

function missingChecks(record: AssuranceEvidenceRecord, scope: AssuranceScope): string[] {
  const required = (REQUIRED_CHECKS[record.responsibility] ?? []).filter((check) => {
    if (check === "accessibility_passed") return scope.has_frontend;
    return true;
  });
  return required.filter((check) => record.checks[check] !== true);
}

function latestEvidence(
  evidence: AssuranceEvidenceRecord[],
  responsibility: AssuranceResponsibility,
): AssuranceEvidenceRecord | null {
  return (
    evidence
      .filter((record) => record.responsibility === responsibility)
      .sort((left, right) => right.created_at.localeCompare(left.created_at))[0] ?? null
  );
}

export function evaluateProductionGate(input: ProductionGateInput): AssuranceGateDecision {
  const { release, evidence } = input;
  const required = requiredResponsibilities(release.target_environment, release.scope);
  const blockers: AssuranceGateBlocker[] = [];
  const warnings: string[] = [];
  const satisfied: AssuranceResponsibility[] = [];
  const missing: AssuranceResponsibility[] = [];

  if (release.target_environment === "production" && !release.artifact_hash) {
    blockers.push(
      blocker(
        "ARTIFACT_HASH_REQUIRED",
        null,
        "A production release needs an immutable artifact hash.",
      ),
    );
  }
  if (release.acceptance_criteria.length === 0) {
    blockers.push(
      blocker(
        "ACCEPTANCE_CRITERIA_REQUIRED",
        null,
        "At least one acceptance criterion is required.",
      ),
    );
  }

  for (const responsibility of required) {
    const records = evidence.filter((record) => record.responsibility === responsibility);
    const latest = latestEvidence(evidence, responsibility);
    if (!latest) {
      missing.push(responsibility);
      blockers.push(
        blocker(
          "MISSING_EVIDENCE",
          responsibility,
          `${responsibility} evidence is required for this release.`,
        ),
      );
      continue;
    }

    const failed = records.find((record) => record.status === "tested_failed");
    if (failed) {
      blockers.push(
        blocker(
          "EVIDENCE_FAILED",
          responsibility,
          `${responsibility} evidence failed: ${failed.title}.`,
        ),
      );
      continue;
    }
    const blocked = records.find((record) => record.status === "blocked");
    if (blocked) {
      blockers.push(
        blocker(
          "EVIDENCE_BLOCKED",
          responsibility,
          `${responsibility} evidence is blocked: ${blocked.title}.`,
        ),
      );
      continue;
    }
    if (latest.status !== "tested_passed") {
      blockers.push(
        blocker(
          "EVIDENCE_NOT_EXECUTED",
          responsibility,
          `${responsibility} needs tested_passed evidence; latest is ${latest.status}.`,
        ),
      );
      continue;
    }

    const testIssue = validTestResult(latest);
    if (testIssue) {
      blockers.push(blocker("EXECUTION_EVIDENCE_REQUIRED", responsibility, testIssue));
      continue;
    }

    const absent = missingChecks(latest, release.scope);
    if (absent.length > 0) {
      blockers.push(
        blocker(
          "CHECK_FAILED",
          responsibility,
          `${responsibility} is missing required checks: ${absent.join(", ")}.`,
        ),
      );
      continue;
    }

    if (INDEPENDENT_REVIEW_REQUIRED.includes(responsibility)) {
      if (!latest.reviewed_by) {
        blockers.push(
          blocker(
            "INDEPENDENT_REVIEW_REQUIRED",
            responsibility,
            `${responsibility} evidence needs an independent reviewer.`,
          ),
        );
        continue;
      }
      if (latest.reviewed_by === latest.produced_by) {
        blockers.push(
          blocker(
            "SELF_REVIEW_FORBIDDEN",
            responsibility,
            `${responsibility} cannot be reviewed by its producer.`,
          ),
        );
        continue;
      }
    } else if (latest.reviewed_by && latest.reviewed_by === latest.produced_by) {
      warnings.push(`${responsibility} reviewer is also the producer.`);
    }

    satisfied.push(responsibility);
  }

  const decision: AssuranceGateDecision["decision"] =
    blockers.length > 0
      ? "blocked"
      : release.target_environment === "production"
        ? "awaiting_owner"
        : "ready";

  return {
    decision,
    blockers,
    warnings,
    required_responsibilities: required,
    satisfied_responsibilities: satisfied,
    missing_responsibilities: missing,
    evaluated_at: (input.now ?? (() => new Date()))().toISOString(),
  };
}

export function isGateApprovable(decision: AssuranceGateDecision | null): boolean {
  return decision?.decision === "ready" || decision?.decision === "awaiting_owner";
}
