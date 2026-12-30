import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildEngineeringProtocolSummary,
  type MissionPlan,
  type MissionRecord,
  type MissionStepRecord,
} from "../missions/index.ts";

function makeMission(
  overrides: Partial<Pick<MissionRecord, "mission_id" | "status" | "plan" | "mission_type">> = {},
): Pick<MissionRecord, "mission_id" | "status" | "plan" | "mission_type"> {
  const plan: MissionPlan = {
    objective: "Build and verify feature",
    project_id: "proj_1",
    project_name: "Test Project",
    mission_type: "website",
    priority: 1,
    deadline_at: null,
    budget: {
      max_cost_usd: 0,
      paid_api_allowed: false,
      max_steps: 10,
      max_parallel_tasks: 2,
    },
    workspace_file_count: 0,
    test_command: "npm test",
    requirements: [],
    constraints: [],
    required_capabilities: [],
    available_agents: [],
    selected_tools: [],
    dependencies: [],
    execution_steps: [],
    parallel_groups: [],
    expected_outputs: [],
    acceptance_criteria: [],
    required_permissions: [],
    approval_checkpoints: [],
    assumptions: [],
    context_snapshot: { entries: [], total_chars: 0, truncated: false },
    delegation_requests: [],
    recurrence: { detected: false, interval_seconds: null, reason: "" },
  };
  return {
    mission_id: "msn_1",
    mission_type: "website",
    status: "completed",
    plan,
    ...overrides,
  };
}

function makeStep(overrides: Partial<MissionStepRecord>): MissionStepRecord {
  return {
    step_id: "step_1",
    mission_id: "msn_1",
    key: "build",
    sequence: 1,
    title: "Build",
    description: "Build feature",
    department: "engineering",
    agent_id: "engineering",
    action: "agent:write_code",
    depends_on: [],
    parallelizable: false,
    expected_output: "Working code",
    acceptance_criteria: [],
    required_permissions: [],
    approval_checkpoint: false,
    selected_tools: ["sandbox_test_runner"],
    context_entry_ids: [],
    status: "succeeded",
    delegation_task_id: "dtask_1",
    orchestration_task_id: null,
    result: null,
    error: null,
    started_at: "2026-12-24T00:00:05.000Z",
    finished_at: "2026-12-24T00:00:30.000Z",
    created_at: "2026-12-24T00:00:00.000Z",
    updated_at: "2026-12-24T00:00:30.000Z",
    ...overrides,
  };
}

describe("Engineering Protocol lifecycle summary", () => {
  it("marks all 5 stages complete when plan, execution, test_evidence, and QA review pass", () => {
    const mission = makeMission();
    const steps: MissionStepRecord[] = [
      makeStep({
        step_id: "step_1",
        key: "implement",
        result: {
          summary: "Implemented feature",
          test_evidence: { executed: true, exit_code: 0, command: "npm test" },
        },
      }),
      makeStep({
        step_id: "step_2",
        key: "qa_review",
        sequence: 2,
        department: "qa",
        agent_id: "qa",
        action: "agent:review",
      }),
    ];

    const protocol = buildEngineeringProtocolSummary(mission, steps, "pass");
    assert.equal(protocol.overall_status, "complete");
    assert.equal(protocol.ready_for_release, true);
    assert.deepEqual(
      protocol.stages.map((s) => [s.stage, s.status]),
      [
        ["plan", "complete"],
        ["execute", "complete"],
        ["test", "complete"],
        ["review", "complete"],
        ["verify", "complete"],
      ],
    );
  });

  it("blocks test, review, and verify when executed test_evidence and QA step are missing", () => {
    const mission = makeMission();
    const steps: MissionStepRecord[] = [
      makeStep({
        step_id: "step_1",
        key: "implement",
        result: { summary: "Implemented without tests" },
      }),
    ];

    const protocol = buildEngineeringProtocolSummary(mission, steps, null);
    assert.equal(protocol.overall_status, "blocked");
    assert.equal(protocol.ready_for_release, false);
    assert.equal(protocol.stages.find((s) => s.stage === "test")?.status, "blocked");
    assert.equal(protocol.stages.find((s) => s.stage === "review")?.status, "blocked");
  });

  it("marks execute and verify in_progress when execution is still running", () => {
    const mission = makeMission({ status: "running" });
    const steps: MissionStepRecord[] = [
      makeStep({ step_id: "step_1", key: "implement", status: "running" }),
    ];

    const protocol = buildEngineeringProtocolSummary(mission, steps, null);
    assert.equal(protocol.stages.find((s) => s.stage === "execute")?.status, "in_progress");
    assert.equal(protocol.stages.find((s) => s.stage === "verify")?.status, "in_progress");
    assert.equal(protocol.ready_for_release, false);
  });

  it("blocks review and verify when QA verdict is fail", () => {
    const mission = makeMission({ status: "failed" });
    const steps: MissionStepRecord[] = [
      makeStep({
        step_id: "step_1",
        key: "implement",
        result: { test_evidence: { executed: true, exit_code: 0 } },
      }),
      makeStep({
        step_id: "step_2",
        key: "qa_review",
        agent_id: "qa",
        action: "agent:review",
        status: "succeeded",
      }),
    ];

    const protocol = buildEngineeringProtocolSummary(mission, steps, "fail");
    assert.equal(protocol.stages.find((s) => s.stage === "review")?.status, "blocked");
    assert.equal(protocol.stages.find((s) => s.stage === "verify")?.status, "blocked");
    assert.equal(protocol.ready_for_release, false);
  });
});
