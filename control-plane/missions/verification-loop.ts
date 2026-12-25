export type VerificationGateStatus = 'passed' | 'failed' | 'missing';

export interface TddVerificationLoopInput {
  red_test_recorded?: boolean;
  typecheck_exit_code?: number | null;
  test_exit_code?: number | null;
  test_passed_count?: number;
  test_failed_count?: number;
  build_exit_code?: number | null;
  security_scan_passed?: boolean | null;
  independent_review_passed?: boolean | null;
}

export interface TddVerificationLoopReport {
  tdd_phase: 'red_verified' | 'green_verified' | 'refactor_verified' | 'incomplete';
  passed: boolean;
  gates: Record<string, VerificationGateStatus>;
  blockers: string[];
}

export function evaluateTddVerificationLoop(
  input: TddVerificationLoopInput,
): TddVerificationLoopReport {
  const blockers: string[] = [];

  const redStatus: VerificationGateStatus =
    input.red_test_recorded === true ? 'passed' : 'missing';
  if (redStatus !== 'passed') {
    blockers.push('TDD Red phase (failing test before implementation) was not recorded.');
  }

  const typecheckStatus: VerificationGateStatus =
    input.typecheck_exit_code === 0
      ? 'passed'
      : input.typecheck_exit_code === undefined || input.typecheck_exit_code === null
        ? 'missing'
        : 'failed';
  if (typecheckStatus !== 'passed') {
    blockers.push(`Typecheck gate is ${typecheckStatus}.`);
  }

  const testStatus: VerificationGateStatus =
    input.test_exit_code === 0 &&
    (input.test_passed_count ?? 0) > 0 &&
    (input.test_failed_count ?? 0) === 0
      ? 'passed'
      : input.test_exit_code === undefined || input.test_exit_code === null
        ? 'missing'
        : 'failed';
  if (testStatus !== 'passed') {
    blockers.push(`Test gate is ${testStatus}.`);
  }

  const buildStatus: VerificationGateStatus =
    input.build_exit_code === 0
      ? 'passed'
      : input.build_exit_code === undefined || input.build_exit_code === null
        ? 'missing'
        : 'failed';
  if (buildStatus !== 'passed') {
    blockers.push(`Build gate is ${buildStatus}.`);
  }

  const securityStatus: VerificationGateStatus =
    input.security_scan_passed === true
      ? 'passed'
      : input.security_scan_passed === false
        ? 'failed'
        : 'missing';
  if (securityStatus !== 'passed') {
    blockers.push(`Security scan gate is ${securityStatus}.`);
  }

  const reviewStatus: VerificationGateStatus =
    input.independent_review_passed === true
      ? 'passed'
      : input.independent_review_passed === false
        ? 'failed'
        : 'missing';
  if (reviewStatus !== 'passed') {
    blockers.push(`Independent review gate is ${reviewStatus}.`);
  }

  const passed = blockers.length === 0;
  let tddPhase: TddVerificationLoopReport['tdd_phase'] = 'incomplete';
  if (passed) {
    tddPhase = 'refactor_verified';
  } else if (testStatus === 'passed' && typecheckStatus === 'passed') {
    tddPhase = 'green_verified';
  } else if (redStatus === 'passed') {
    tddPhase = 'red_verified';
  }

  return {
    tdd_phase: tddPhase,
    passed,
    gates: {
      tdd_red: redStatus,
      typecheck: typecheckStatus,
      tests: testStatus,
      build: buildStatus,
      security_scan: securityStatus,
      independent_review: reviewStatus,
    },
    blockers,
  };
}
