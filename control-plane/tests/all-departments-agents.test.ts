import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import systemConfig from "../../core/configuration/system.json" with { type: "json" };
import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import {
  DEPARTMENT_TOOLS,
  DelegationEngine,
  SqliteDelegationStore,
  hasSpecialistImplementation,
  type DelegationSandboxExecutor,
} from "../../agents/index.ts";
import { ORGANISATION_DEPARTMENTS } from "../../agents/organisation-catalogue.ts";
import { LATEST_MIGRATION_VERSION } from "../db/index.ts";
import {
  createIntelligenceDepartmentToolExecutors,
  seedIntelligenceDepartmentTools,
} from "../intelligence-department/index.ts";
import { DeploymentReadinessService } from "../operations/deployment-readiness-service.ts";
import { DEFAULT_OPPORTUNITY_WEIGHTS } from "../intelligence-department/types.ts";
import { CeoRoutingService } from "../organisation/ceo-routing-service.ts";
import { OrganisationExecutionService } from "../organisation/organisation-execution-service.ts";
import { OrganisationService } from "../organisation/organisation-service.ts";
import { OrganisationWorkforceService } from "../organisation/organisation-workforce-service.ts";
import { SqliteOrganisationStore } from "../organisation/sqlite-organisation-store.ts";
import {
  SqliteToolStore,
  ToolGateway,
  createBuiltinExecutors,
  createDepartmentToolExecutors,
  seedBuiltinTools,
  seedDepartmentTools,
} from "../tools/index.ts";

const OWNER = "owner_all_depts_verify";
const NOW = () => new Date("2026-12-31T18:10:00.000Z");
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: {
    id: OWNER,
    type: "owner" as const,
    trusted_autonomy_level: "L4" as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: "corr_all_depts_verify",
};

const agentCtx = {
  actor: {
    id: "agent_unprivileged",
    type: "agent" as const,
    trusted_autonomy_level: "L2" as const,
    trusted_authenticated: false,
  },
  owner_id: OWNER,
  correlation_id: "corr_all_depts_agent",
};

const VALID_TEST_EVIDENCE = {
  executed: true,
  command: "node --test",
  exit_code: 0,
  output: "1..1\n# pass 1\n# fail 0",
  simulated: false,
};

class VerifiedSandboxExecutor implements DelegationSandboxExecutor {
  async runEngineeringTask(params: { input: Record<string, unknown> }) {
    return {
      ok: true,
      result: {
        changed_files: ["server/app.ts", "server/app.test.ts"],
        test_evidence: VALID_TEST_EVIDENCE,
        simulated: false,
        objective: params.input.objective,
      },
    };
  }

  async getCapabilities(): Promise<Record<string, unknown>> {
    return {
      selected_provider: "isolated_container_test_harness",
      os_isolated: true,
      simulated: false,
    };
  }
}

function makeAllDepartmentHarness(withVerifiedModels = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-all-depts-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "org.db");
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({ storage: auditStorage, clock: NOW });
  const orgStore = new SqliteOrganisationStore({ dbPath });
  const organisation = new OrganisationService({ store: orgStore, auditLogger, clock: NOW });
  const validation = organisation.ensureSeeded();
  const delegationStore = new SqliteDelegationStore({ dbPath });
  const approvals = new ApprovalService({ designatedOwnerId: OWNER, auditLogger, clock: NOW });
  const toolStore = new SqliteToolStore({ dbPath });
  seedBuiltinTools(toolStore, NOW().toISOString());
  seedDepartmentTools(toolStore, NOW().toISOString());
  seedIntelligenceDepartmentTools(toolStore, NOW().toISOString());
  const intelExecutors = createIntelligenceDepartmentToolExecutors(() => ({
    ownerId: OWNER,
    clock: NOW,
    listStoredKnowledge: () => [],
    listPastMissions: () => [],
  }));
  const toolGateway = new ToolGateway({
    store: toolStore,
    approvals,
    auditLogger,
    systemConfig,
    workspaceRoot: dir,
    clock: NOW,
    executors: {
      ...createBuiltinExecutors(),
      ...createDepartmentToolExecutors(),
      ...intelExecutors,
    },
  });
  const delegationEngine = new DelegationEngine({
    store: delegationStore,
    approvals,
    auditLogger,
    systemConfig,
    clock: NOW,
    sandboxExecutor: new VerifiedSandboxExecutor(),
    maxConcurrentTasks: 4,
    maxTotalTasksPerProject: 40,
  });
  const execution = new OrganisationExecutionService({
    organisation,
    store: orgStore,
    delegationEngine,
    auditLogger,
    clock: NOW,
    modelVerifier: withVerifiedModels ? () => ({ ready: true, blockers: [] }) : undefined,
  });
  const workforce = new OrganisationWorkforceService({
    organisation,
    execution,
    store: orgStore,
    delegationEngine,
    toolGateway,
    clock: NOW,
  });
  const ceoRouting = new CeoRoutingService({
    organisation,
    store: orgStore,
    auditLogger,
    clock: NOW,
    clarificationContextWriter: (plan, answers) => ({
      ok: true,
      data: {
        entry_ids: answers.map((item) => `ctx_${plan.plan_id}_${item.question_id}`),
      },
    }),
    executionCheck: (agent) => {
      const readiness = execution.checkAgent(agent.agent_id);
      return readiness.ok ? readiness.data : { ready: false, blockers: [readiness.code] };
    },
  });
  cleanups.push(() => {
    toolStore.close();
    delegationStore.close();
    orgStore.close();
  });
  return {
    dir,
    dbPath,
    organisation,
    execution,
    workforce,
    ceoRouting,
    delegationEngine,
    toolGateway,
    validation,
  };
}

after(() => {
  for (const fn of cleanups) fn();
});

describe("All 9 Departments and 62 Agents comprehensive verification", () => {
  it("validates every CEO + 61 departmental roles have valid hierarchy, <= L3 autonomy, registered tools and honest lifecycle stages", () => {
    const { organisation, execution, workforce, toolGateway, validation, dir, dbPath } =
      makeAllDepartmentHarness(true);
    assert.equal(validation.valid, true, validation.errors.join("; "));
    const agents = organisation.listAgents();
    assert.equal(agents.length, 62);
    assert.equal(ORGANISATION_DEPARTMENTS.length, 9);

    for (const toolId of DEPARTMENT_TOOLS.keys()) {
      assert.equal(toolGateway.hasTool(toolId), true, `Missing seeded tool ${toolId}`);
      assert.equal(toolGateway.hasExecutor(toolId), true, `Missing runtime executor ${toolId}`);
    }

    const readinessReport = new DeploymentReadinessService({
      stateDir: dir,
      dbPath,
      expectedMigration: LATEST_MIGRATION_VERSION,
      systemConfigValid: true,
      gracefulShutdownImplemented: true,
      startupRecoveryImplemented: true,
      liveTest: false,
      clock: NOW,
    }).report();
    const dbCheck = readinessReport.checks.find((c) => c.check_id === "database_migrations");
    assert.equal(dbCheck?.status, "pass", dbCheck?.detail);

    for (const agent of agents) {
      assert.equal(
        hasSpecialistImplementation(agent.agent_id),
        true,
        `${agent.agent_id} missing specialist implementation`,
      );
      assert.notEqual(
        String(agent.max_autonomy),
        "L4",
        `${agent.agent_id} cannot have L4 autonomy`,
      );
      assert.ok(agent.tool_ids.length > 0, `${agent.agent_id} must declare registered tools`);
      for (const toolId of agent.tool_ids) {
        assert.ok(
          DEPARTMENT_TOOLS.has(toolId),
          `${agent.agent_id} references unknown tool "${toolId}"`,
        );
        assert.equal(
          toolGateway.hasTool(toolId) && toolGateway.hasExecutor(toolId),
          true,
          `${agent.agent_id} tool "${toolId}" lacks runtime executor`,
        );
      }
      assert.ok(agent.system_instructions.length > 40, `${agent.agent_id} missing instructions`);
      assert.ok(agent.capabilities.length > 0, `${agent.agent_id} missing capabilities`);
      assert.ok(agent.limitations.length > 0, `${agent.agent_id} missing limitations`);

      const check = execution.checkAgent(agent.agent_id);
      assert.equal(check.ok, true, agent.agent_id);
      if (!check.ok) continue;
      if (agent.runtime_binding === "security_division") {
        assert.equal(check.data.ready, false);
        assert.ok(check.data.blockers.includes("RUNTIME_BINDING_SECURITY_DIVISION"));
      } else {
        assert.equal(
          check.data.ready,
          true,
          `${agent.agent_id} unexpectedly blocked: ${check.data.blockers.join(", ")}`,
        );
        assert.ok(check.data.execution_agent_id, `${agent.agent_id} missing execution adapter`);
        assert.ok(check.data.action, `${agent.agent_id} missing resolved canonical action`);
      }
    }

    const inventory = workforce.inventory(ownerCtx);
    assert.equal(inventory.ok, true);
    if (!inventory.ok) return;
    assert.equal(inventory.data.counts.departments, 9);
    assert.equal(inventory.data.counts.departmental_roles, 61);
    assert.equal(inventory.data.counts.total_roles_including_ceo, 62);
    assert.equal(inventory.data.counts.by_stage.defined, 61);
    assert.equal(inventory.data.counts.by_stage.implemented, 61);
    assert.equal(inventory.data.counts.by_stage.tool_connected, 61);
    assert.equal(inventory.data.counts.by_stage.tested, 0);
    assert.equal(inventory.data.counts.by_stage.operational, 0);
  });

  it("routes objectives deterministically to role-matched specialists across Departments 01 through 09", () => {
    const { execution, ceoRouting } = makeAllDepartmentHarness(true);
    const cases: Array<{ dept: string; objective: string; expectedExecutor: string }> = [
      {
        dept: "intelligence_strategy",
        objective: "Analyze competitor moat and market differentiation",
        expectedExecutor: "competitive_analysis",
      },
      {
        dept: "engineering_development",
        objective: "Write technical spec architecture and interface contract boundaries",
        expectedExecutor: "software_architect",
      },
      {
        dept: "engineering_development",
        objective: "Build backend database migration sql endpoint",
        expectedExecutor: "backend_engineer",
      },
      {
        dept: "engineering_development",
        objective: "Build react frontend tailwind component library",
        expectedExecutor: "frontend_engineer",
      },
      {
        dept: "engineering_development",
        objective: "Configure github actions docker ci/cd release gate pipeline",
        expectedExecutor: "devops_engineer",
      },
      {
        dept: "design_experience",
        objective: "Create ui design typography layout and button component spec",
        expectedExecutor: "ui_designer",
      },
      {
        dept: "product_innovation",
        objective: "Synthesize user discovery product research and problem validation",
        expectedExecutor: "product_research",
      },
      {
        dept: "marketing_growth",
        objective: "Audit sitemap keyword meta tag and technical seo visibility",
        expectedExecutor: "seo_specialist",
      },
      {
        dept: "business_operations",
        objective: "Evaluate channel alliance partnership research and co-marketing fit",
        expectedExecutor: "partnership_research",
      },
      {
        dept: "finance_administration",
        objective: "Audit accounting ledger reconciliation and tax trail",
        expectedExecutor: "accounting",
      },
      {
        dept: "security_governance",
        objective: "Check gdpr soc2 policy compliance regulatory controls",
        expectedExecutor: "compliance",
      },
      {
        dept: "customer_intelligence_support",
        objective: "Build help center knowledge base documentation articles",
        expectedExecutor: "knowledge_management",
      },
    ];

    for (const testCase of cases) {
      const routed = ceoRouting.route(ownerCtx, {
        objective: testCase.objective,
        requested_department_ids: [testCase.dept],
      });
      assert.equal(routed.ok, true, testCase.objective);
      if (!routed.ok) continue;
      const readiness = execution.checkPlan(routed.data.plan);
      assert.equal(readiness.ok, true, testCase.objective);
      if (!readiness.ok) continue;
      const assignment = readiness.data.assignments.find((a) => a.department_id === testCase.dept);
      assert.equal(
        assignment?.executor?.agent_id,
        testCase.expectedExecutor,
        `Objective "${testCase.objective}" expected ${testCase.expectedExecutor}, got ${assignment?.executor?.agent_id}`,
      );
    }
  });

  it("dispatches, executes with role contract enforcement, passes QA, and promotes tested/operational counts across all 9 departments", async () => {
    const { execution, ceoRouting, workforce, delegationEngine } = makeAllDepartmentHarness(true);
    const departmentDispatches: Array<{ dept: string; agent: string; objective: string }> = [
      {
        dept: "intelligence_strategy",
        agent: "market_research",
        objective: "Analyze market demand and pricing for a free-first SaaS tracker",
      },
      {
        dept: "engineering_development",
        agent: "full_stack_developer",
        objective: "Build a tested TypeScript status API endpoint",
      },
      {
        dept: "design_experience",
        agent: "ux_designer",
        objective: "Design an accessible onboarding user flow specification",
      },
      {
        dept: "product_innovation",
        agent: "product_manager",
        objective: "Define prioritised backlog requirements and acceptance criteria",
      },
      {
        dept: "marketing_growth",
        agent: "seo_specialist",
        objective: "Prepare technical SEO keyword and metadata requirements",
      },
      {
        dept: "business_operations",
        agent: "workflow_manager",
        objective: "Define operations workflow SLAs and escalation triggers",
      },
      {
        dept: "finance_administration",
        agent: "financial_analyst",
        objective: "Build a quarterly cash flow and margin variance model",
      },
      {
        dept: "security_governance",
        agent: "application_security",
        objective: "Run application security review across auth and CSRF gates",
      },
      {
        dept: "customer_intelligence_support",
        agent: "customer_support",
        objective: "Triage customer support tickets and escalation drafts",
      },
    ];

    for (const item of departmentDispatches) {
      const routed = ceoRouting.route(ownerCtx, {
        objective: item.objective,
        requested_department_ids: [item.dept],
        requested_agent_ids: [item.agent],
      });
      assert.equal(routed.ok, true, item.dept);
      if (!routed.ok) continue;

      if (routed.data.plan.clarification_status === "required") {
        const clarified = ceoRouting.answerClarifications(
          ownerCtx,
          routed.data.plan.plan_id,
          routed.data.plan.clarification_questions.map((q) => ({
            question_id: q.question_id,
            answer: "Confirmed scope for owner-approved verification run.",
          })),
        );
        assert.equal(clarified.ok, true);
      }

      const approved = ceoRouting.approvePlan(
        ownerCtx,
        routed.data.plan.plan_id,
        "Owner approves multi-department verification.",
      );
      assert.equal(approved.ok, true, item.dept);

      // Fail-closed check: non-owner agent cannot dispatch
      const deniedDispatch = await execution.dispatchPlan(agentCtx, routed.data.plan.plan_id);
      assert.equal(deniedDispatch.ok, false);
      if (!deniedDispatch.ok) assert.equal(deniedDispatch.code, "ORGANISATION_OWNER_ONLY");

      const dispatched = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
      assert.equal(dispatched.ok, true, `${item.dept}: ${dispatched.ok ? "" : dispatched.error}`);
      if (!dispatched.ok) continue;

      const processed = await execution.processDispatch(
        ownerCtx,
        dispatched.data.dispatch.dispatch_id,
        20,
      );
      assert.equal(processed.ok, true, item.dept);
      if (!processed.ok) continue;
      assert.equal(
        processed.data.dispatch.status,
        "completed",
        `${item.dept} dispatch status was ${processed.data.dispatch.status}`,
      );

      const tasks = delegationEngine.listTasks({
        projectId: dispatched.data.dispatch.delegation_project_id,
        limit: 20,
      });
      const specialistTask = tasks.find((t) => {
        const roleExec =
          typeof t.output === "object" && t.output !== null
            ? (
                (t.output as Record<string, unknown>).metadata as
                  Record<string, unknown> | undefined
              )?.role_execution
            : undefined;
        return (
          typeof roleExec === "object" &&
          roleExec !== null &&
          (roleExec as Record<string, unknown>).canonical_agent_id === item.agent
        );
      });
      assert.ok(
        specialistTask,
        `${item.dept} task missing role_execution provenance for ${item.agent}`,
      );
    }

    const finalInventory = workforce.inventory(ownerCtx);
    assert.equal(finalInventory.ok, true);
    if (!finalInventory.ok) return;
    assert.equal(finalInventory.data.counts.by_stage.tested, 9);
    assert.equal(finalInventory.data.counts.by_stage.operational, 9);
    assert.equal(finalInventory.data.counts.verified_operational, 9);
    for (const deptSummary of finalInventory.data.departments) {
      assert.equal(
        deptSummary.stage_counts.operational,
        1,
        `Expected 1 operational agent in ${deptSummary.department_id}`,
      );
    }
  });

  it("executes representative department tools through ToolGateway with policy, schema, and approval enforcement", async () => {
    const { toolGateway } = makeAllDepartmentHarness(true);
    const l2Actor = (id: string): PolicyActor => ({
      id,
      type: "agent",
      trusted_autonomy_level: "L2",
      trusted_authenticated: true,
    });

    const designOut = await toolGateway.execute({
      run_id: null,
      actor: l2Actor("ux_designer"),
      owner_id: OWNER,
      tool_name: "design_spec_writer",
      args: {
        objective: "Create onboarding wizard tokens",
        screens: ["OnboardingWizard", "ConfirmationModal"],
      },
      correlation_id: "corr_tool_design",
    });
    assert.equal(designOut.status, "success");
    assert.equal((designOut.observation?.accessibility as Record<string, unknown>)?.wcag, "2.2 AA");

    const seoOut = await toolGateway.execute({
      run_id: null,
      actor: l2Actor("seo_specialist"),
      owner_id: OWNER,
      tool_name: "seo_site_analyzer",
      args: {
        objective: "Audit landing page crawlability",
        html: "<title>TEJAURA</title><h1>TEJAURA</h1>",
      },
      correlation_id: "corr_tool_seo",
    });
    assert.equal(seoOut.status, "success");
    assert.equal(seoOut.observation?.external_crawl_executed, false);
    assert.equal(seoOut.observation?.has_title, true);

    const secOut = await toolGateway.execute({
      run_id: null,
      actor: l2Actor("application_security"),
      owner_id: OWNER,
      tool_name: "security_code_scanner",
      args: {
        objective: "Scan sample code for secret leaks",
        code: "const api_key = 'hardcoded'; eval(userInput);",
      },
      correlation_id: "corr_tool_sec",
    });
    assert.equal(secOut.status, "success");
    assert.ok(
      Array.isArray(secOut.observation?.findings) && secOut.observation.findings.length >= 2,
    );

    const pmPlanOut = await toolGateway.execute({
      run_id: null,
      actor: l2Actor("product_manager"),
      owner_id: OWNER,
      tool_name: "plan_workspace",
      args: { objective: "Plan Q1 product roadmap milestones", free_first: true },
      correlation_id: "corr_tool_pm_plan",
    });
    assert.equal(pmPlanOut.status, "success");

    // Approval gate: high-risk send/write tools require explicit owner approval
    const sendBlocked = await toolGateway.execute({
      run_id: null,
      actor: l2Actor("customer_support"),
      owner_id: OWNER,
      tool_name: "support_send",
      args: { draft_id: "draft_001" },
      correlation_id: "corr_tool_support_send",
    });
    assert.equal(sendBlocked.status, "approval_required");

    // Schema gate: bounded_file_writer requires path + content and rejects empty args
    const invalidWrite = await toolGateway.execute({
      run_id: null,
      actor: l2Actor("content_marketing"),
      owner_id: OWNER,
      tool_name: "bounded_file_writer",
      args: {},
      correlation_id: "corr_tool_invalid_write",
    });
    assert.equal(invalidWrite.status, "denied");
    assert.equal(invalidWrite.error?.code, "INVALID_TOOL_ARGS");

    const weightTotal = Object.values(DEFAULT_OPPORTUNITY_WEIGHTS).reduce((a, b) => a + b, 0);
    assert.equal(Math.round(weightTotal * 100), 100);
  });
});
