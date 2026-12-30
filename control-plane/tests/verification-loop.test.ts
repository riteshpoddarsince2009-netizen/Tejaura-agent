import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { evaluateTddVerificationLoop } from "../missions/index.ts";

describe("TDD & Verification Loop Evaluator", () => {
  it("reaches refactor_verified only when red test, typecheck, tests, build, security, and review all pass", () => {
    const report = evaluateTddVerificationLoop({
      red_test_recorded: true,
      typecheck_exit_code: 0,
      test_exit_code: 0,
      test_passed_count: 12,
      test_failed_count: 0,
      build_exit_code: 0,
      security_scan_passed: true,
      independent_review_passed: true,
    });

    assert.equal(report.passed, true);
    assert.equal(report.tdd_phase, "refactor_verified");
    assert.equal(report.blockers.length, 0);
  });

  it("blocks release and reports green_verified when tests/typecheck pass but review/security are missing", () => {
    const report = evaluateTddVerificationLoop({
      red_test_recorded: true,
      typecheck_exit_code: 0,
      test_exit_code: 0,
      test_passed_count: 5,
      test_failed_count: 0,
      build_exit_code: 0,
    });

    assert.equal(report.passed, false);
    assert.equal(report.tdd_phase, "green_verified");
    assert.equal(report.gates.security_scan, "missing");
    assert.equal(report.gates.independent_review, "missing");
    assert.ok(report.blockers.length >= 2);
  });
});
