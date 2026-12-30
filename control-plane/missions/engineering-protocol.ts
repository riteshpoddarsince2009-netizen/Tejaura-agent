import type { MissionRecord, MissionStepRecord } from "./mission-types.ts";

export type EngineeringProtocolStageName = "plan" | "execute" | "test" | "review" | "verify";

export type EngineeringProtocolStageStatus = "complete" | "in_progress" | "blocked" | "not_started";

export interface EngineeringProtocolStage {
  stage: EngineeringProtocolStageName;
  status: EngineeringProtocolStageStatus;
  evidence: string[];
  blockers: string[];
}

export interface EngineeringProtocolSummary {
  stages: EngineeringProtocolStage[];
  overall_status: EngineeringProtocolStageStatus;
  ready_for_release: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isReviewStep(step: MissionStepRecord): boolean {
  return (
    step.action === "agent:review" ||
    step.action === "agent:security_review" ||
    step.agent_id === "qa" ||
    step.agent_id === "security"
  );
}

export function buildEngineeringProtocolSummary(
  mission: Pick<MissionRecord, "mission_id" | "status" | "plan" | "mission_type">,
  steps: readonly MissionStepRecord[],
  qaVerdict: string | null,
): EngineeringProtocolSummary {
  // 1. Plan stage
  const planEvidence: string[] = [];
  const planBlockers: string[] = [];
  let planStatus: EngineeringProtocolStageStatus = "not_started";
  if (mission.status === "needs_clarification") {
    planStatus = "blocked";
    planBlockers.push("Mission requires owner clarification before planning can complete.");
  } else if (mission.plan && steps.length > 0) {
    planStatus = "complete";
    planEvidence.push(
      `Compiled ${steps.length} mission step(s) for ${mission.mission_type} mission.`,
    );
  }

  // 2. Execute stage
  const execSteps = steps.filter((step) => !isReviewStep(step));
  const execEvidence: string[] = [];
  const execBlockers: string[] = [];
  let execStatus: EngineeringProtocolStageStatus = "not_started";
  if (execSteps.length > 0) {
    const failedExec = execSteps.filter(
      (s) => s.status === "failed" || s.status === "blocked" || s.status === "cancelled",
    );
    const activeExec = execSteps.filter(
      (s) => s.status === "running" || s.status === "queued" || s.status === "waiting_for_approval",
    );
    const succeededExec = execSteps.filter((s) => s.status === "succeeded");

    if (failedExec.length > 0) {
      execStatus = "blocked";
      for (const step of failedExec) {
        execBlockers.push(
          `Step "${step.key}" (${step.agent_id}) ended in status "${step.status}".`,
        );
      }
    } else if (succeededExec.length === execSteps.length) {
      execStatus = "complete";
      execEvidence.push(`All ${succeededExec.length} execution step(s) succeeded.`);
    } else if (activeExec.length > 0 || succeededExec.length > 0) {
      execStatus = "in_progress";
      execEvidence.push(`${succeededExec.length}/${execSteps.length} execution step(s) succeeded.`);
    }
  }

  // 3. Test stage
  const testEvidence: string[] = [];
  const testBlockers: string[] = [];
  let testStatus: EngineeringProtocolStageStatus = "not_started";
  let passedTestCount = 0;
  let failedTestCount = 0;

  for (const step of steps) {
    if (!isPlainObject(step.result)) continue;
    const te = step.result.test_evidence;
    if (!isPlainObject(te)) continue;
    if (te.executed === true && te.exit_code === 0) {
      passedTestCount += 1;
      const cmd = typeof te.command === "string" ? te.command : "test command";
      testEvidence.push(`Step "${step.key}" passed executed tests (${cmd}, exit_code=0).`);
    } else {
      failedTestCount += 1;
      testBlockers.push(
        `Step "${step.key}" test_evidence did not pass (executed=${String(te.executed)}, exit_code=${String(te.exit_code)}).`,
      );
    }
  }

  if (failedTestCount > 0) {
    testStatus = "blocked";
  } else if (passedTestCount > 0) {
    testStatus = "complete";
  } else if (execStatus === "complete" || execStatus === "blocked") {
    testStatus = "blocked";
    testBlockers.push("No executed test_evidence (exit_code=0) recorded.");
  }

  // 4. Review stage
  const reviewSteps = steps.filter(isReviewStep);
  const reviewEvidence: string[] = [];
  const reviewBlockers: string[] = [];
  let reviewStatus: EngineeringProtocolStageStatus = "not_started";

  if (qaVerdict === "fail") {
    reviewStatus = "blocked";
    reviewBlockers.push('Independent QA review returned verdict "fail".');
  } else if (reviewSteps.length > 0) {
    const failedReview = reviewSteps.filter(
      (s) => s.status === "failed" || s.status === "blocked" || s.status === "cancelled",
    );
    const activeReview = reviewSteps.filter(
      (s) => s.status === "running" || s.status === "queued" || s.status === "waiting_for_approval",
    );
    const succeededReview = reviewSteps.filter((s) => s.status === "succeeded");

    if (failedReview.length > 0) {
      reviewStatus = "blocked";
      for (const step of failedReview) {
        reviewBlockers.push(`Review step "${step.key}" ended in status "${step.status}".`);
      }
    } else if (
      succeededReview.length === reviewSteps.length &&
      (qaVerdict === "pass" || qaVerdict === "pass_with_findings" || qaVerdict === null)
    ) {
      reviewStatus = "complete";
      reviewEvidence.push(
        `Completed ${succeededReview.length} review step(s)${qaVerdict ? ` with verdict "${qaVerdict}"` : ""}.`,
      );
    } else if (activeReview.length > 0 || succeededReview.length > 0) {
      reviewStatus = "in_progress";
      reviewEvidence.push(
        `${succeededReview.length}/${reviewSteps.length} review step(s) completed.`,
      );
    }
  } else if (execStatus === "complete" || execStatus === "blocked") {
    reviewStatus = "blocked";
    reviewBlockers.push("No independent QA or security review step recorded.");
  }

  // 5. Verify stage
  const verifyEvidence: string[] = [];
  const verifyBlockers: string[] = [];
  let verifyStatus: EngineeringProtocolStageStatus = "not_started";

  const priorStatuses = [planStatus, execStatus, testStatus, reviewStatus];
  if (priorStatuses.includes("blocked") || mission.status === "failed") {
    verifyStatus = "blocked";
    verifyBlockers.push("One or more prior engineering protocol stages are blocked.");
  } else if (priorStatuses.every((status) => status === "complete")) {
    verifyStatus = "complete";
    verifyEvidence.push("Plan, Execute, Test, and Review stages all completed with evidence.");
  } else if (priorStatuses.includes("in_progress") || mission.status === "running") {
    verifyStatus = "in_progress";
    verifyEvidence.push("Awaiting completion of upstream engineering protocol stages.");
  }

  const stages: EngineeringProtocolStage[] = [
    { stage: "plan", status: planStatus, evidence: planEvidence, blockers: planBlockers },
    { stage: "execute", status: execStatus, evidence: execEvidence, blockers: execBlockers },
    { stage: "test", status: testStatus, evidence: testEvidence, blockers: testBlockers },
    { stage: "review", status: reviewStatus, evidence: reviewEvidence, blockers: reviewBlockers },
    { stage: "verify", status: verifyStatus, evidence: verifyEvidence, blockers: verifyBlockers },
  ];

  return {
    stages,
    overall_status: verifyStatus,
    ready_for_release: verifyStatus === "complete",
  };
}
