import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import systemConfig from '../../core/configuration/system.json' with { type: 'json' };
import { ApprovalService } from '../../core/approvals/index.ts';
import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import {
  DelegationEngine,
  SqliteDelegationStore,
  toDepartmentAgentDefinitions,
  type DelegationSandboxExecutor,
} from '../../agents/index.ts';
import { ProjectService, SqliteProjectStore } from '../projects/index.ts';
import { buildCeoModelAnalyzer } from '../organisation/ceo-model-analyzer.ts';
import { CeoRoutingService } from '../organisation/ceo-routing-service.ts';
import { OrganisationExecutionService } from '../organisation/organisation-execution-service.ts';
import { OrganisationService } from '../organisation/organisation-service.ts';
import { OrganisationWorkforceService } from '../organisation/organisation-workforce-service.ts';
import { SqliteOrganisationStore } from '../organisation/sqlite-organisation-store.ts';

const OWNER = 'owner_organisation_execution';
const NOW = () => new Date('2026-11-22T22:00:00.000Z');
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: {
    id: OWNER,
    type: 'owner' as const,
    trusted_autonomy_level: 'L4' as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: 'corr_organisation_execution',
};

const agentCtx = {
  actor: {
    id: 'agent_execution_test',
    type: 'agent' as const,
    trusted_autonomy_level: 'L2' as const,
    trusted_authenticated: false,
  },
  owner_id: OWNER,
  correlation_id: 'corr_organisation_execution_agent',
};

const VALID_TEST_EVIDENCE = {
  executed: true,
  command: 'node --test',
  exit_code: 0,
  output: '1..1\n# pass 1\n# fail 0',
  simulated: false,
};

class FakeSandboxExecutor implements DelegationSandboxExecutor {
  calls = 0;

  constructor(
    private readonly testEvidence: Record<string, unknown> = VALID_TEST_EVIDENCE,
  ) {}

  async runEngineeringTask(params: { input: Record<string, unknown> }) {
    this.calls += 1;
    return {
      ok: true,
      result: {
        changed_files: ['index.mjs', 'test.mjs'],
        test_evidence: this.testEvidence,
        simulated: this.testEvidence.simulated === true,
        objective: params.input.objective,
      },
    };
  }

  async getCapabilities(): Promise<Record<string, unknown>> {
    return {
      selected_provider: 'fake_isolated_container',
      os_isolated: true,
      simulated: false,
    };
  }
}

function makeHarness(
  options: {
    useRoleCatalogue?: boolean;
    sandboxExecutor?: DelegationSandboxExecutor;
    canonicalProjectIntegration?: boolean;
    modelVerifier?: (modelIds: string[]) => { ready: boolean; blockers: string[] };
    contextProvider?: NonNullable<
      ConstructorParameters<typeof OrganisationExecutionService>[0]['contextProvider']
    >;
    modelAnalyzer?: NonNullable<
      ConstructorParameters<typeof CeoRoutingService>[0]['modelAnalyzer']
    >;
    modelExecution?: NonNullable<
      ConstructorParameters<typeof OrganisationExecutionService>[0]['modelExecution']
    >;
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-organisation-execution-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'phase4.db');
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({ storage: auditStorage, clock: NOW });
  const organisationStore = new SqliteOrganisationStore({ dbPath });
  const organisation = new OrganisationService({
    store: organisationStore,
    auditLogger,
    clock: NOW,
  });
  const validation = organisation.ensureSeeded();
  const delegationStore = new SqliteDelegationStore({ dbPath });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    auditLogger,
    clock: NOW,
  });
  const sandbox = new FakeSandboxExecutor();
  const sandboxExecutor = options.sandboxExecutor ?? sandbox;
  const delegationEngine = new DelegationEngine({
    store: delegationStore,
    ...(options.useRoleCatalogue
      ? { agentDefinitions: toDepartmentAgentDefinitions() }
      : {}),
    approvals,
    auditLogger,
    systemConfig,
    clock: NOW,
    sandboxExecutor,
    maxConcurrentTasks: 2,
    maxTotalTasksPerProject: 40,
  });
  let projectStore: SqliteProjectStore | null = null;
  let projectService: ProjectService | null = null;
  if (options.canonicalProjectIntegration) {
    projectStore = new SqliteProjectStore({ dbPath });
    projectService = new ProjectService({
      store: projectStore,
      auditLogger,
      clock: NOW,
      legacySources: {
        getManagedProject: () => null,
        getDelegationProject: (projectId) => delegationEngine.getProject(projectId),
      },
    });
  }
  const execution = new OrganisationExecutionService({
    organisation,
    store: organisationStore,
    delegationEngine,
    auditLogger,
    clock: NOW,
    modelVerifier: options.modelVerifier,
    contextProvider: options.contextProvider,
    modelExecution: options.modelExecution,
    linkDelegationProject: projectService
      ? (projectId, delegationProjectId, ctx) => {
          const linked = projectService!.attachDelegationProject(
            { project_id: projectId, delegation_project_id: delegationProjectId },
            { actor: ctx.actor, correlation_id: ctx.correlation_id },
          );
          return linked.ok
            ? { ok: true, data: linked.data }
            : { ok: false, code: linked.code, error: linked.error };
        }
      : undefined,
  });
  const ceoRouting = new CeoRoutingService({
    organisation,
    store: organisationStore,
    auditLogger,
    clock: NOW,
    modelAnalyzer: options.modelAnalyzer,
    clarificationContextWriter: (plan, answers) => ({
      ok: true,
      data: {
        entry_ids: answers.map(
          (item) => `ctx_${plan.plan_id}_${item.question_id}`,
        ),
      },
    }),
    executionCheck: (agent) => {
      const readiness = execution.checkAgent(agent.agent_id);
      return readiness.ok
        ? readiness.data
        : { ready: false, blockers: [readiness.code] };
    },
    projectResolver: projectService
      ? (projectId, ctx) => {
          const checked = projectService!.validateProjectExecution(
            projectId,
            { actor: ctx.actor, correlation_id: ctx.correlation_id },
            'compile',
          );
          return checked.ok
            ? { ok: true, data: { project_id: checked.data.project_id } }
            : { ok: false, code: checked.code, error: checked.error };
        }
      : undefined,
  });
  cleanups.push(() => {
    projectStore?.close();
    delegationStore.close();
    organisationStore.close();
  });
  return {
    projectService,
    organisation,
    organisationStore,
    delegationStore,
    delegationEngine,
    execution,
    ceoRouting,
    validation,
    sandbox,
    auditStorage,
  };
}

function approveForDispatch(
  ceoRouting: CeoRoutingService,
  planId: string,
): void {
  const loaded = ceoRouting.getPlan(ownerCtx, planId);
  if (!loaded.ok) return;
  const plan = loaded.data.plan;
  if (plan.status !== 'planned' || !plan.execution_ready) return;
  if (plan.clarification_status === 'required') {
    const answered = ceoRouting.answerClarifications(
      ownerCtx,
      planId,
      plan.clarification_questions.map((item) => ({
        question_id: item.question_id,
        answer: 'Owner confirms this detail for the test mission.',
      })),
    );
    assert.equal(answered.ok, true, answered.ok ? '' : answered.error);
  }
  const approved = ceoRouting.approvePlan(ownerCtx, planId, 'Test owner approval.');
  assert.equal(approved.ok, true, approved.ok ? '' : approved.error);
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe('Phase 4–5 organisation execution and dispatch reconciliation', () => {
  it('resolves every chief to a real legacy agent, concrete action and canonical permission', () => {
    const { execution, validation } = makeHarness();
    assert.equal(validation.valid, true, validation.errors.join('; '));

    const expected: Record<string, [string, string]> = {
      chief_intelligence_officer: ['research', 'agent:research'],
      chief_technology_officer: ['engineering', 'agent:write_code'],
      chief_design_officer: ['design', 'agent:design'],
      chief_product_officer: ['analytics', 'agent:analyze'],
      chief_marketing_officer: ['content_social', 'agent:draft_content'],
      chief_operating_officer: ['analytics', 'agent:analyze'],
      chief_financial_officer: ['analytics', 'agent:analyze'],
      chief_security_officer: ['security', 'agent:security_review'],
      chief_customer_officer: ['customer_support', 'agent:support_draft'],
    };
    for (const [agentId, [executionAgentId, action]] of Object.entries(expected)) {
      const readiness = execution.checkAgent(agentId);
      assert.equal(readiness.ok, true, agentId);
      if (!readiness.ok) continue;
      assert.equal(readiness.data.ready, true, `${agentId}: ${readiness.data.blockers}`);
      assert.equal(readiness.data.execution_agent_id, executionAgentId, agentId);
      assert.equal(readiness.data.action, action, agentId);
    }

    const ceo = execution.checkAgent('ceo');
    assert.equal(ceo.ok, true);
    if (ceo.ok) {
      assert.equal(ceo.data.ready, true, ceo.data.blockers.join('; '));
      assert.equal(ceo.data.execution_agent_id, 'ceo_strategy');
      assert.equal(ceo.data.action, 'agent:plan');
    }
  });

  it('keeps every chief ready with the role catalogue used by the running app', () => {
    const { execution } = makeHarness({ useRoleCatalogue: true });
    for (const agentId of [
      'chief_intelligence_officer',
      'chief_technology_officer',
      'chief_design_officer',
      'chief_product_officer',
      'chief_marketing_officer',
      'chief_operating_officer',
      'chief_financial_officer',
      'chief_security_officer',
      'chief_customer_officer',
    ]) {
      const readiness = execution.checkAgent(agentId);
      assert.equal(readiness.ok, true, agentId);
      if (readiness.ok) {
        assert.equal(
          readiness.data.ready,
          true,
          `${agentId}: ${readiness.data.blockers.join('; ')}`,
        );
      }
    }
  });

  it('selects a ready specialist executor and falls back to the chief', async () => {
    const { execution, ceoRouting } = makeHarness({ useRoleCatalogue: true });
    const cases = [
      {
        objective: 'Build a customer onboarding website',
        department_id: 'engineering_development',
        executor: 'full_stack_developer',
        execution_agent_id: 'engineering',
        action: 'agent:write_code',
      },
      {
        objective: 'Design a landing page experience',
        department_id: 'design_experience',
        executor: 'ux_designer',
        execution_agent_id: 'design',
        action: 'agent:design',
      },
      {
        objective: 'Prepare a social media campaign',
        department_id: 'marketing_growth',
        executor: 'social_media_strategist',
        execution_agent_id: 'content_social',
        action: 'agent:draft_content',
      },
      {
        objective: 'Automate the operations workflow',
        department_id: 'business_operations',
        executor: 'workflow_manager',
        execution_agent_id: 'operations_manager',
        action: 'agent:monitor',
      },
      {
        objective: 'Review application security vulnerabilities',
        department_id: 'security_governance',
        executor: 'application_security',
        execution_agent_id: 'security',
        action: 'agent:security_review',
      },
      {
        objective: 'Handle customer support tickets',
        department_id: 'customer_intelligence_support',
        executor: 'customer_support',
        execution_agent_id: 'customer_support',
        action: 'agent:support_draft',
      },
    ] as const;

    for (const testCase of cases) {
      const routed = ceoRouting.route(ownerCtx, {
        objective: testCase.objective,
        max_departments: 3,
      });
      assert.equal(routed.ok, true, testCase.objective);
      if (!routed.ok) continue;
      const planReadiness = execution.checkPlan(routed.data.plan);
      assert.equal(planReadiness.ok, true, testCase.objective);
      if (!planReadiness.ok) continue;
      const assignment = planReadiness.data.assignments.find(
        (item) => item.department_id === testCase.department_id,
      );
      assert.ok(assignment, `${testCase.objective}: ${testCase.department_id}`);
      assert.equal(assignment!.executor?.kind, 'specialist', testCase.objective);
      assert.equal(assignment!.executor?.agent_id, testCase.executor);
      assert.equal(assignment!.executor?.execution_agent_id, testCase.execution_agent_id);
      assert.equal(assignment!.executor?.action, testCase.action);

      approveForDispatch(ceoRouting, routed.data.plan.plan_id);
      const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
      assert.equal(dispatch.ok, true, testCase.objective);
      if (!dispatch.ok) continue;
      const dispatched = dispatch.data.dispatch.assignments.find(
        (item) => item.department_id === testCase.department_id,
      );
      assert.equal(dispatched?.canonical_executor_agent_id, testCase.executor);
      assert.equal(dispatched?.executor_kind, 'specialist');
      assert.equal(dispatched?.execution_agent_id, testCase.execution_agent_id);
    }

    const fallback = ceoRouting.route(ownerCtx, {
      objective: 'Prepare a quarterly financial forecast',
    });
    assert.equal(fallback.ok, true);
    if (!fallback.ok) return;
    const fallbackReadiness = execution.checkPlan(fallback.data.plan);
    assert.equal(fallbackReadiness.ok, true);
    if (!fallbackReadiness.ok) return;
    const finance = fallbackReadiness.data.assignments.find(
      (item) => item.department_id === 'finance_administration',
    );
    assert.equal(finance?.executor?.kind, 'chief');
    assert.equal(finance?.executor?.agent_id, 'chief_financial_officer');
    assert.equal(finance?.executor?.execution_agent_id, 'analytics');
  });

  it('reports honest blockers for agents without an execution adapter or model policy', () => {
    const { execution, organisation } = makeHarness();

    const productManager = execution.checkAgent('product_manager');
    assert.equal(productManager.ok, true);
    if (productManager.ok) {
      assert.equal(productManager.data.execution_agent_id, 'planning');
      assert.equal(productManager.data.action, 'agent:plan');
      assert.equal(productManager.data.blockers.includes('NO_EXECUTION_ADAPTER'), false);
    }

    const newlyBoundAgents = [
      'strategic_planning', 'software_architect', 'ai_ml_engineer', 'visual_designer',
      'product_manager', 'product_strategy', 'innovation', 'product_roadmap',
      'conversion_optimisation', 'business_automation', 'project_manager',
      'financial_analyst', 'budget_management', 'accounting', 'administration',
      'knowledge_management', 'customer_success', 'business_intelligence', 'seo_specialist',
      'revenue_strategy', 'customer_research', 'feedback_analysis',
    ];
    for (const agentId of newlyBoundAgents) {
      const readiness = execution.checkAgent(agentId);
      assert.equal(readiness.ok, true, agentId);
      if (!readiness.ok) continue;
      assert.ok(readiness.data.execution_agent_id, `${agentId} must resolve to an executor`);
      assert.ok(readiness.data.action, `${agentId} must resolve to a canonical action`);
      assert.equal(
        readiness.data.blockers.includes('NO_EXECUTION_ADAPTER'),
        false,
        `${agentId} must not be blocked by a missing adapter`,
      );
      assert.equal(
        readiness.data.blockers.includes('CANONICAL_ACTION_NOT_PERMITTED'),
        false,
        `${agentId} must not be blocked by a permission/action mismatch`,
      );
      const record = organisation.getAgent(agentId);
      assert.ok(record?.permission_ceiling.includes(readiness.data.action!));
    }

    const strategist = execution.checkAgent('strategic_planning');
    assert.equal(strategist.ok, true);
    if (strategist.ok) {
      assert.equal(strategist.data.ready, false);
      assert.ok(strategist.data.blockers.includes('MODEL_VERIFICATION_UNAVAILABLE'));
    }

    const workflowManager = execution.checkAgent('workflow_manager');
    assert.equal(workflowManager.ok, true);
    if (workflowManager.ok) {
      assert.equal(workflowManager.data.ready, true, workflowManager.data.blockers.join('; '));
      assert.equal(workflowManager.data.execution_agent_id, 'analytics');
      assert.equal(workflowManager.data.action, 'agent:monitor');
    }

    const backendEngineer = execution.checkAgent('backend_engineer');
    assert.equal(backendEngineer.ok, true);
    if (backendEngineer.ok) {
      assert.equal(backendEngineer.data.ready, false);
      assert.equal(backendEngineer.data.execution_agent_id, 'engineering');
      assert.equal(backendEngineer.data.action, 'agent:write_code');
      assert.ok(backendEngineer.data.blockers.includes('MODEL_VERIFICATION_UNAVAILABLE'));
      assert.equal(
        backendEngineer.data.blockers.includes('EXECUTION_AGENT_NOT_FOUND'),
        false,
      );
    }

    const redTeam = execution.checkAgent('red_team_ethical_hacker');
    assert.equal(redTeam.ok, true);
    if (redTeam.ok) {
      assert.equal(redTeam.data.ready, false);
      assert.ok(redTeam.data.blockers.includes('RUNTIME_BINDING_SECURITY_DIVISION'));
    }

    const verified = makeHarness({
      modelVerifier: () => ({ ready: true, blockers: [] }),
    });
    for (const agentId of [
      'business_development',
      'partnership_research',
      'devops_engineer',
      'growth_marketing',
      'risk_management',
    ]) {
      const readiness = verified.execution.checkAgent(agentId);
      assert.equal(readiness.ok, true, agentId);
      if (!readiness.ok) continue;
      assert.equal(
        readiness.data.ready,
        true,
        `${agentId}: ${readiness.data.blockers.join('; ')}`,
      );
      assert.ok(readiness.data.execution_agent_id, agentId);
      assert.ok(readiness.data.action, agentId);
    }
    const blueTeam = verified.execution.checkAgent('blue_team_defence');
    assert.equal(blueTeam.ok, true);
    if (blueTeam.ok) {
      assert.equal(blueTeam.data.ready, false);
      assert.ok(blueTeam.data.blockers.includes('RUNTIME_BINDING_SECURITY_DIVISION'));
      assert.equal(blueTeam.data.blockers.includes('NO_ALLOWED_ACTION'), false);
    }
    const blueTeamWithCatalogue = makeHarness({
      useRoleCatalogue: true,
      modelVerifier: () => ({ ready: true, blockers: [] }),
    }).execution.checkAgent('blue_team_defence');
    assert.equal(blueTeamWithCatalogue.ok, true);
    if (blueTeamWithCatalogue.ok) {
      assert.equal(
        blueTeamWithCatalogue.data.blockers.includes('NO_ALLOWED_ACTION'),
        false,
      );
      assert.equal(blueTeamWithCatalogue.data.action, 'agent:write_code');
    }

    const updated = organisation.updateAgentStatus(
      ownerCtx,
      'chief_technology_officer',
      'retired',
    );
    assert.equal(updated.ok, true);
    const retired = execution.checkAgent('chief_technology_officer');
    assert.equal(retired.ok, true);
    if (retired.ok) {
      assert.equal(retired.data.ready, false);
      assert.ok(retired.data.blockers.includes('AGENT_STATUS_RETIRED'));
    }
  });

  it('rejects non-owner readiness, dispatch, list and process calls', async () => {
    const { execution, ceoRouting } = makeHarness();
    assert.equal(execution.checkAgent('chief_technology_officer').ok, true);

    approveForDispatch(ceoRouting, 'plan_missing');
    const dispatch = await execution.dispatchPlan(agentCtx, 'plan_missing');
    assert.equal(dispatch.ok, false);
    if (!dispatch.ok) assert.equal(dispatch.code, 'ORGANISATION_OWNER_ONLY');

    const list = execution.listDispatches(agentCtx);
    assert.equal(list.ok, false);
    if (!list.ok) assert.equal(list.code, 'ORGANISATION_OWNER_ONLY');

    const read = execution.getDispatch(agentCtx, 'dispatch_missing');
    assert.equal(read.ok, false);
    if (!read.ok) assert.equal(read.code, 'ORGANISATION_OWNER_ONLY');
  });

  it('creates a dispatch for an owner-approved plan and is idempotent per plan', async () => {
    const { execution, ceoRouting, organisation } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
      priority: 70,
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    assert.equal(routed.data.plan.execution_ready, true, routed.data.plan.blockers.join('; '));

    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;
    assert.equal(dispatch.data.dispatch.status, 'queued');
    assert.equal(dispatch.data.dispatch.assignments.length, 1);
    assert.equal(
      dispatch.data.dispatch.assignments[0]?.canonical_chief_agent_id,
      'chief_customer_officer',
    );
    assert.equal(dispatch.data.dispatch.assignments[0]?.execution_agent_id, 'customer_support');
    assert.equal(dispatch.data.dispatch.assignments[0]?.action, 'agent:support_draft');
    assert.ok(dispatch.data.dispatch.delegation_project_id.startsWith('dproj_'));
    assert.ok(dispatch.data.dispatch.root_task_id.startsWith('dtask_'));

    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const duplicate = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(duplicate.ok, true);
    if (duplicate.ok) {
      assert.equal(duplicate.data.duplicate, true);
      assert.equal(duplicate.data.dispatch.dispatch_id, dispatch.data.dispatch.dispatch_id);
    }

    const listed = execution.listDispatches(ownerCtx);
    assert.equal(listed.ok, true);
    if (listed.ok) assert.equal(listed.data.dispatches.length, 1);

    const loaded = execution.getDispatch(ownerCtx, dispatch.data.dispatch.dispatch_id);
    assert.equal(loaded.ok, true);
    if (loaded.ok) assert.equal(loaded.data.dispatch.plan_id, routed.data.plan.plan_id);

    const chief = organisation.getAgent('chief_customer_officer');
    assert.ok(chief);
  });

  it('refuses to dispatch a plan whose chief is retired', async () => {
    const { execution, ceoRouting, organisation } = makeHarness();
    const retired = organisation.updateAgentStatus(
      ownerCtx,
      'chief_customer_officer',
      'retired',
    );
    assert.equal(retired.ok, true);

    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    assert.equal(routed.data.plan.execution_ready, false);

    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, false);
    if (!dispatch.ok) assert.equal(dispatch.code, 'ORGANISATION_PLAN_BLOCKED');
  });

  it('dispatches and processes a multi-department plan', async () => {
    const { execution, ceoRouting, delegationEngine } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and product backlog',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    assert.equal(routed.data.plan.assignments.length, 2);
    assert.equal(routed.data.plan.execution_ready, true, routed.data.plan.blockers.join('; '));

    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;
    assert.deepEqual(
      dispatch.data.dispatch.assignments.map((assignment) => assignment.department_id),
      ['customer_intelligence_support', 'product_innovation'],
    );

    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      10,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');
    const projectTasks = (processed.data.dispatch.summary as Record<string, unknown>)
      .project_tasks as Record<string, number>;
    assert.equal(projectTasks.total, 5);
    assert.equal(projectTasks.completed, 5);
    assert.equal(projectTasks.failed, 0);

    const tasks = delegationEngine.listTasks({
      projectId: dispatch.data.dispatch.delegation_project_id,
      limit: 10,
    });
    const agents = new Set(tasks.map((task) => task.agent_id));
    assert.ok(agents.has('customer_support'));
    assert.ok(agents.has('planning'));
    assert.ok(agents.has('qa_reviewer'));
    assert.ok(tasks.every((task) => task.status === 'COMPLETED'));
  });

  it('processes specialist-executed department tasks', async () => {
    const { execution, ceoRouting, delegationEngine } = makeHarness({
      useRoleCatalogue: true,
    });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;

    const byDepartment = new Map(
      dispatch.data.dispatch.assignments.map((assignment) => [
        assignment.department_id,
        assignment,
      ]),
    );
    assert.equal(
      byDepartment.get('engineering_development')?.canonical_executor_agent_id,
      'full_stack_developer',
    );
    assert.equal(
      byDepartment.get('marketing_growth')?.canonical_executor_agent_id,
      'social_media_strategist',
    );

    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      10,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');
    const tasks = delegationEngine.listTasks({
      projectId: dispatch.data.dispatch.delegation_project_id,
      limit: 20,
    });
    const agents = new Set(tasks.map((task) => task.agent_id));
    assert.ok(agents.has('engineering'));
    assert.ok(agents.has('content_social'));
    assert.ok(tasks.every((task) => task.status === 'COMPLETED'));
  });

  it('executes the workflow manager specialist after the ops monitor mapping fix', async () => {
    const { execution, ceoRouting, delegationEngine } = makeHarness({
      useRoleCatalogue: true,
    });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Automate the operations workflow',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;
    const assignment = dispatch.data.dispatch.assignments.find(
      (item) => item.department_id === 'business_operations',
    );
    assert.equal(assignment?.canonical_executor_agent_id, 'workflow_manager');
    assert.equal(assignment?.execution_agent_id, 'operations_manager');
    assert.equal(assignment?.action, 'agent:monitor');

    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      10,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');
    const tasks = delegationEngine.listTasks({
      projectId: dispatch.data.dispatch.delegation_project_id,
      limit: 20,
    });
    const workflowTask = tasks.find((task) => task.agent_id === 'operations_manager');
    assert.ok(workflowTask);
    assert.equal(workflowTask!.status, 'COMPLETED');
    assert.equal(workflowTask!.action, 'agent:monitor');
  });

  it('reports healthy organisation runtime state and executor mix', async () => {
    const { execution, ceoRouting } = makeHarness({ useRoleCatalogue: true });
    const initial = execution.healthSnapshot(OWNER);
    assert.equal(initial.status, 'healthy');
    assert.equal(initial.chiefs.ready, 9);
    assert.equal(initial.chiefs.blocked, 0);
    assert.equal(initial.dispatches.total, 0);

    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatched = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;

    const health = execution.healthSnapshot(OWNER);
    assert.equal(health.status, 'healthy');
    assert.equal(health.dispatches.total, 1);
    assert.equal(health.dispatches.open, 1);
    assert.equal(health.dispatches.stale, 0);
    assert.equal(health.executors.specialist_assignments, 2);
    assert.equal(health.executors.chief_assignments, 0);
  });

  it('reports stale, failed, and blocked organisation state honestly', async () => {
    const { execution, organisation, organisationStore, ceoRouting } = makeHarness({
      useRoleCatalogue: true,
    });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatched = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;

    organisationStore.updateDispatch(OWNER, dispatched.data.dispatch.dispatch_id, {
      updated_at: '2026-11-22T21:00:00.000Z',
    });
    const stale = execution.healthSnapshot(OWNER, 15);
    assert.equal(stale.status, 'degraded');
    assert.equal(stale.dispatches.stale, 1);
    assert.ok(
      stale.blockers.some((blocker) =>
        blocker.startsWith(`DISPATCH_STALE:${dispatched.data.dispatch.dispatch_id}`),
      ),
    );

    organisationStore.updateDispatch(OWNER, dispatched.data.dispatch.dispatch_id, {
      status: 'failed',
      updated_at: '2026-11-22T21:00:00.000Z',
    });
    const failed = execution.healthSnapshot(OWNER, 15);
    assert.equal(failed.status, 'unhealthy');
    assert.equal(failed.dispatches.failed, 1);
    assert.ok(
      failed.blockers.some((blocker) =>
        blocker.startsWith(`DISPATCH_FAILED:${dispatched.data.dispatch.dispatch_id}`),
      ),
    );

    const retired = organisation.updateAgentStatus(
      ownerCtx,
      'chief_technology_officer',
      'retired',
    );
    assert.equal(retired.ok, true);
    const blocked = execution.healthSnapshot(OWNER, 15);
    assert.equal(blocked.status, 'unhealthy');
    assert.equal(blocked.chiefs.blocked, 1);
    assert.ok(
      blocked.blockers.some((blocker) =>
        blocker.startsWith('CHIEF_BLOCKED:chief_technology_officer:'),
      ),
    );
  });

  it('reconciles a queued dispatch from the delegation project without owner polling', async () => {
    const { execution, ceoRouting, delegationEngine, auditStorage } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;
    assert.equal(dispatch.data.dispatch.status, 'queued');

    await delegationEngine.processQueue(10);

    const reconciled = execution.reconcilePendingDispatches(OWNER);
    assert.deepEqual(reconciled, {
      scanned: 1,
      updated: 1,
      completed: 1,
      failed: 0,
    });

    const loaded = execution.getDispatch(ownerCtx, dispatch.data.dispatch.dispatch_id);
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    assert.equal(loaded.data.dispatch.status, 'completed');
    const projectTasks = loaded.data.dispatch.summary.project_tasks as Record<string, number>;
    assert.equal(projectTasks.total, 4);
    assert.equal(projectTasks.completed, 4);
    assert.equal(projectTasks.failed, 0);

    const second = execution.reconcilePendingDispatches(OWNER);
    assert.deepEqual(second, {
      scanned: 0,
      updated: 0,
      completed: 0,
      failed: 0,
    });

    const events = auditStorage
      .getEvents()
      .filter((event) => event.event_type === 'organisation.dispatch.reconciled');
    assert.equal(events.length, 1);
    assert.equal(events[0]?.metadata.status, 'completed');
    assert.equal(events[0]?.actor_type, 'system');
  });

  it('processes a dispatched mission through DelegationEngine and persists task evidence', async () => {
    const { execution, ceoRouting, delegationEngine, sandbox } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;

    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;

    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      10,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;

    assert.equal(processed.data.dispatch.status, 'completed');
    const summary = processed.data.dispatch.summary as Record<string, unknown>;
    const projectTasks = summary.project_tasks as Record<string, number>;
    assert.equal(projectTasks.total, 4);
    assert.equal(projectTasks.completed, 4);
    assert.equal(projectTasks.failed, 0);

    const tasks = delegationEngine.listTasks({
      projectId: dispatch.data.dispatch.delegation_project_id,
      limit: 10,
    });
    assert.equal(tasks.length, 4);
    const supportTask = tasks.find((task) => task.agent_id === 'customer_support');
    assert.ok(supportTask);
    assert.equal(supportTask!.status, 'COMPLETED');
    assert.equal(supportTask!.action, 'agent:support_draft');
    assert.equal(sandbox.calls, 0);

    const duplicate = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      10,
    );
    assert.equal(duplicate.ok, true);
    if (duplicate.ok) assert.equal(duplicate.data.dispatch.status, 'completed');
  });
});

describe('P0.1 organisation dispatch QA integrity', () => {
  function qaSummary(dispatch: { summary: Record<string, unknown> }): Record<string, unknown> {
    return dispatch.summary.qa as Record<string, unknown>;
  }

  function qaTask(
    delegationEngine: ReturnType<typeof makeHarness>['delegationEngine'],
    projectId: string,
  ) {
    return delegationEngine
      .listTasks({ projectId, limit: 20 })
      .find((task) => task.agent_id === 'qa_reviewer' && task.action === 'agent:review');
  }

  it('requires an independent QA task and accepted verdict for organisation completion', async () => {
    const { execution, ceoRouting, delegationEngine } = makeHarness({
      useRoleCatalogue: true,
    });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;

    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');
    const qa = qaTask(
      delegationEngine,
      dispatch.data.dispatch.delegation_project_id,
    );
    assert.ok(qa, 'organisation dispatch must create a QA review task');
    assert.equal(qa!.status, 'COMPLETED');
    assert.ok(['pass', 'pass_with_findings'].includes(String(qa!.output?.verdict)));
    assert.notEqual(qaSummary(processed.data.dispatch).task_id, null);
    assert.equal(qaSummary(processed.data.dispatch).accepted, true);
  });

  it('rejects simulated engineering evidence on the organisation dispatch path', async () => {
    const sandbox = new FakeSandboxExecutor({
      ...VALID_TEST_EVIDENCE,
      simulated: true,
    });
    const { execution, ceoRouting, delegationEngine } = makeHarness({
      useRoleCatalogue: true,
      sandboxExecutor: sandbox,
    });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;

    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'failed');
    const qa = qaTask(
      delegationEngine,
      dispatch.data.dispatch.delegation_project_id,
    );
    assert.ok(qa);
    assert.equal(qa!.output?.verdict, 'fail');
    const findings = (qa!.output?.findings ?? []) as Array<Record<string, unknown>>;
    assert.ok(findings.some((finding) => finding.code === 'SIMULATED_EVIDENCE_REJECTED'));
    assert.equal(qaSummary(processed.data.dispatch).status, 'rejected');
    assert.equal(qaSummary(processed.data.dispatch).accepted, false);
  });

  it('rejects missing executed test evidence on the organisation dispatch path', async () => {
    const sandbox = new FakeSandboxExecutor({
      ...VALID_TEST_EVIDENCE,
      executed: false,
      exit_code: undefined,
    });
    const { execution, ceoRouting, delegationEngine } = makeHarness({
      useRoleCatalogue: true,
      sandboxExecutor: sandbox,
    });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;

    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'failed');
    const qa = qaTask(
      delegationEngine,
      dispatch.data.dispatch.delegation_project_id,
    );
    assert.ok(qa);
    const findings = (qa!.output?.findings ?? []) as Array<Record<string, unknown>>;
    assert.ok(findings.some((finding) => finding.code === 'MISSING_TEST_EVIDENCE'));
  });

  it('blocks completion when a completed QA task has no verdict', async () => {
    const { execution, ceoRouting, delegationEngine, delegationStore, organisationStore } =
      makeHarness({ useRoleCatalogue: true });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;
    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');

    const qa = qaTask(
      delegationEngine,
      dispatch.data.dispatch.delegation_project_id,
    );
    assert.ok(qa);
    const now = NOW().toISOString();
    delegationStore.updateTask({
      taskId: qa!.task_id,
      output: {},
      updatedAt: now,
      event: {
        event_id: `evt_test_missing_qa_verdict_${qa!.task_id}`,
        task_id: qa!.task_id,
        event_type: 'task.test_missing_qa_verdict',
        from_status: qa!.status,
        to_status: 'COMPLETED',
        actor_id: 'test',
        message: 'Removed QA verdict to prove the dispatch gate.',
        metadata: {},
        created_at: now,
      },
    });
    organisationStore.updateDispatch(OWNER, dispatch.data.dispatch.dispatch_id, {
      status: 'running',
      updated_at: now,
    });

    const reconciled = execution.reconcilePendingDispatches(OWNER);
    assert.equal(reconciled.scanned, 1);
    const loaded = execution.getDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
    );
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    assert.equal(loaded.data.dispatch.status, 'blocked');
    assert.equal(qaSummary(loaded.data.dispatch).status, 'invalid');
    assert.equal(
      qaSummary(loaded.data.dispatch).reason,
      'QA_VERDICT_MISSING_OR_INVALID',
    );
  });

  it('blocks an organisation dispatch whose delegation project has no QA task', async () => {
    const { execution, delegationEngine, organisationStore } = makeHarness({
      useRoleCatalogue: true,
    });
    const created = delegationEngine.createObjective(
      {
        name: 'No QA dispatch',
        objective: 'Create an analytics baseline report.',
        context: {
          mission_delegations: [
            {
              key: 'engineering_development',
              target_agent_id: 'engineering',
              title: 'Engineering report',
              description: 'Create the analytics baseline report.',
              action: 'agent:write_code',
              input: {
                objective: 'Create an analytics baseline report.',
                deliverable: 'department_report',
                acceptance_criteria: ['report exists'],
              },
            },
          ],
        },
      },
      { actor: ownerCtx.actor, correlation_id: ownerCtx.correlation_id },
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    await delegationEngine.processQueue(20);

    const now = NOW().toISOString();
    const dispatch = organisationStore.createDispatch({
      dispatch_id: 'odisp_no_qa',
      owner_id: OWNER,
      plan_id: 'oplan_no_qa',
      project_id: null,
      delegation_project_id: created.data.project.project_id,
      root_task_id: created.data.task.task_id,
      status: 'queued',
      assignments: [],
      summary: {},
      recovery: {
        recommendation: 'none',
        reason_codes: [],
        retryable_task_ids: [],
        non_retryable_task_ids: [],
        failed_task_ids: [],
        approval_blocked_task_ids: [],
        notes: [],
      },
      recovery_actions: [],
      created_at: now,
      updated_at: now,
    });
    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'blocked');
    assert.equal(qaSummary(processed.data.dispatch).status, 'missing');
    assert.equal(qaSummary(processed.data.dispatch).accepted, false);
  });

  it('propagates a failed QA task to the organisation dispatch status', async () => {
    const { execution, ceoRouting, delegationEngine, delegationStore, organisationStore } =
      makeHarness({ useRoleCatalogue: true });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;
    const processed = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    const qa = qaTask(
      delegationEngine,
      dispatch.data.dispatch.delegation_project_id,
    );
    assert.ok(qa);
    const now = NOW().toISOString();
    delegationStore.updateTask({
      taskId: qa!.task_id,
      status: 'FAILED',
      error: { code: 'QA_TEST_FAILURE', message: 'QA task failed.', retryable: false },
      updatedAt: now,
      event: {
        event_id: `evt_test_failed_qa_${qa!.task_id}`,
        task_id: qa!.task_id,
        event_type: 'task.test_failed_qa',
        from_status: qa!.status,
        to_status: 'FAILED',
        actor_id: 'test',
        message: 'Force a failed QA task.',
        metadata: {},
        created_at: now,
      },
    });
    organisationStore.updateDispatch(OWNER, dispatch.data.dispatch.dispatch_id, {
      status: 'running',
      updated_at: now,
    });

    const reconciled = execution.reconcilePendingDispatches(OWNER);
    assert.equal(reconciled.scanned, 1);
    const loaded = execution.getDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
    );
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    assert.equal(loaded.data.dispatch.status, 'failed');
    assert.equal(qaSummary(loaded.data.dispatch).status, 'failed');
  });

  it('handles owner cancellation while the QA review is pending', async () => {
    const { execution, ceoRouting, delegationEngine } = makeHarness({
      useRoleCatalogue: true,
    });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;

    const first = await execution.processDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
      1,
    );
    assert.equal(first.ok, true, first.ok ? '' : first.error);
    if (!first.ok) return;
    const queuedQa = qaTask(
      delegationEngine,
      dispatch.data.dispatch.delegation_project_id,
    );
    assert.ok(queuedQa);
    assert.ok(['QUEUED', 'CREATED', 'ASSIGNED'].includes(queuedQa!.status));
    const cancelled = delegationEngine.cancelTask(
      queuedQa!.task_id,
      ownerCtx,
      'Owner cancelled the pending QA review.',
    );
    assert.equal(cancelled.ok, true);

    await delegationEngine.processQueue(20);
    const reconciled = execution.reconcilePendingDispatches(OWNER);
    assert.equal(reconciled.scanned, 1);
    const loaded = execution.getDispatch(
      ownerCtx,
      dispatch.data.dispatch.dispatch_id,
    );
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    assert.equal(loaded.data.dispatch.status, 'blocked');
    const qa = qaTask(
      delegationEngine,
      dispatch.data.dispatch.delegation_project_id,
    );
    assert.ok(qa);
    assert.equal(qa!.status, 'CANCELLED');
    assert.equal(qaSummary(loaded.data.dispatch).status, 'cancelled');
  });

  it('keeps owner-only controls on the QA-gated dispatch path', async () => {
    const { execution, ceoRouting } = makeHarness({ useRoleCatalogue: true });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatch = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatch.ok, true);
    if (!dispatch.ok) return;

    const agentProcess = await execution.processDispatch(
      agentCtx,
      dispatch.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(agentProcess.ok, false);
    if (!agentProcess.ok) assert.equal(agentProcess.code, 'ORGANISATION_OWNER_ONLY');

    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const agentDispatch = await execution.dispatchPlan(agentCtx, routed.data.plan.plan_id);
    assert.equal(agentDispatch.ok, false);
    if (!agentDispatch.ok) assert.equal(agentDispatch.code, 'ORGANISATION_OWNER_ONLY');
  });
});

describe('P0.2 — organisation dispatch canonical project integration', () => {
  it('routes, dispatches and links multiple delegation projects to one canonical project', async () => {
    const h = makeHarness({ canonicalProjectIntegration: true, useRoleCatalogue: true });
    assert.ok(h.projectService);
    const project = h.projectService!.createProject(
      {
        name: 'Organisation Project',
        description: 'Canonical project used by organisation dispatch.',
        project_type: 'operations',
        status: 'active',
      },
      { actor: ownerCtx.actor, correlation_id: ownerCtx.correlation_id },
    );
    assert.equal(project.ok, true);
    if (!project.ok) return;

    const first = h.ceoRouting.route(ownerCtx, {
      objective: 'Research the customer support evidence quality',
      project_id: project.data.project_id,
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.data.plan.project_id, project.data.project_id);
    approveForDispatch(h.ceoRouting, first.data.plan.plan_id);
    const firstDispatch = await h.execution.dispatchPlan(ownerCtx, first.data.plan.plan_id);
    assert.equal(firstDispatch.ok, true, firstDispatch.ok ? '' : firstDispatch.error);
    if (!firstDispatch.ok) return;
    assert.equal(firstDispatch.data.dispatch.project_id, project.data.project_id);

    const second = h.ceoRouting.route(ownerCtx, {
      objective: 'Analyze the operations workflow',
      project_id: project.data.project_id,
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    approveForDispatch(h.ceoRouting, second.data.plan.plan_id);
    const secondDispatch = await h.execution.dispatchPlan(ownerCtx, second.data.plan.plan_id);
    assert.equal(secondDispatch.ok, true, secondDispatch.ok ? '' : secondDispatch.error);
    if (!secondDispatch.ok) return;

    const detail = h.projectService!.getProject(
      project.data.project_id,
      { actor: ownerCtx.actor, correlation_id: ownerCtx.correlation_id },
    );
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    assert.deepEqual(
      [...detail.data.delegation_project_ids].sort(),
      [
        firstDispatch.data.dispatch.delegation_project_id,
        secondDispatch.data.dispatch.delegation_project_id,
      ].sort(),
    );

    const processed = await h.execution.processDispatch(
      ownerCtx,
      firstDispatch.data.dispatch.dispatch_id,
      10,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
  });
});


describe('Phase 28 autonomous workforce intelligence', () => {
  function workforceService(harness: ReturnType<typeof makeHarness>) {
    return new OrganisationWorkforceService({
      organisation: harness.organisation,
      execution: harness.execution,
      store: harness.organisationStore,
      delegationEngine: harness.delegationEngine,
      clock: NOW,
    });
  }

  it('asks clarification questions, estimates resources and builds safe parallel groups', () => {
    const { ceoRouting } = makeHarness();
    const analyzed = ceoRouting.analyze(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(analyzed.ok, true);
    if (!analyzed.ok) return;
    assert.equal(analyzed.data.department_ids.length, 2);
    assert.equal(analyzed.data.analysis.clarification_required, true);
    assert.ok(
      analyzed.data.analysis.clarification_questions.some((question) =>
        /successful outcome/i.test(question),
      ),
    );
    assert.ok(
      analyzed.data.analysis.clarification_questions.some((question) =>
        /workspace/i.test(question),
      ),
    );
    assert.equal(analyzed.data.analysis.budget_usd, 0);
    assert.equal(analyzed.data.analysis.max_parallel_tasks, 2);
    assert.deepEqual(analyzed.data.analysis.parallel_groups, [
      ['engineering_development', 'marketing_growth'],
    ]);

    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a marketing website campaign',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    assert.equal(routed.data.plan.analysis.clarification_required, true);
    assert.equal(routed.data.plan.analysis.estimated_tasks, 5);
    assert.equal(routed.data.plan.assignments[0]?.parallel_group, 0);
    assert.equal(routed.data.plan.assignments[1]?.parallel_group, 0);
    assert.ok(routed.data.plan.assignments[0]?.rationale);
  });

  it('reports an honest live inventory and upgrades a role only after accepted dispatch evidence', async () => {
    const harness = makeHarness({ useRoleCatalogue: true });
    const workforce = workforceService(harness);
    const initial = workforce.inventory(ownerCtx);
    assert.equal(initial.ok, true);
    if (!initial.ok) return;
    assert.equal(initial.data.counts.departments, 9);
    assert.equal(initial.data.counts.departmental_roles, 61);
    assert.equal(initial.data.counts.total_roles_including_ceo, 62);
    assert.ok(initial.data.ceo);
    assert.equal(initial.data.counts.verified_operational, 0);
    const classificationTotal = Object.values(
      initial.data.counts.by_classification,
    ).reduce((sum, value) => sum + value, 0);
    assert.equal(classificationTotal, 61);

    const redTeam = initial.data.departments
      .flatMap((department) => department.roles)
      .find((role) => role.agent_id === 'red_team_ethical_hacker');
    assert.ok(redTeam);
    assert.equal(redTeam!.classification, 'PARTIALLY_OPERATIONAL');
    assert.match(redTeam!.classification_reason, /security-division/i);

    const productManager = initial.data.departments
      .flatMap((department) => department.roles)
      .find((role) => role.agent_id === 'product_manager');
    assert.ok(productManager);
    assert.equal(productManager!.classification, 'IMPLEMENTED_BUT_NOT_VERIFIED');
    assert.equal(productManager!.readiness.ready, true);
    assert.equal(productManager!.execution_adapter, 'planning');

    const routed = harness.ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(harness.ceoRouting, routed.data.plan.plan_id);
    const dispatched = await harness.execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true, JSON.stringify(dispatched));
    if (!dispatched.ok) return;
    const processed = await harness.execution.processDispatch(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');

    const after = workforce.inventory(ownerCtx);
    assert.equal(after.ok, true);
    if (!after.ok) return;
    const customer = after.data.departments
      .flatMap((department) => department.roles)
      .find((role) => role.agent_id === 'customer_support');
    assert.ok(customer);
    assert.equal(customer!.classification, 'VERIFIED_OPERATIONAL');
    assert.equal(customer!.review_status, 'accepted');
    assert.ok(customer!.completed_dispatches >= 1);
    assert.ok(
      customer!.execution_evidence.some(
        (evidence) =>
          evidence.dispatch_id === dispatched.data.dispatch.dispatch_id &&
          evidence.qa_accepted,
      ),
    );
    assert.ok(after.data.counts.verified_operational >= 1);

    const denied = workforce.inventory(agentCtx);
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, 'ORGANISATION_OWNER_ONLY');
  });

  it('cancels a live dispatch without deleting completed history and records pause recovery', async () => {
    const { execution, ceoRouting, delegationEngine } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatched = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;

    const cancelled = execution.cancelDispatch(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      'Owner stopped the dispatch to correct the objective.',
    );
    assert.equal(cancelled.ok, true);
    if (!cancelled.ok) return;
    assert.equal(cancelled.data.dispatch.status, 'blocked');
    assert.ok(cancelled.data.cancelled_count > 0);
    assert.equal(cancelled.data.dispatch.recovery.recommendation, 'pause');
    assert.ok(cancelled.data.dispatch.recovery.reason_codes.includes('OWNER_CANCELLED'));

    const tasks = delegationEngine.listTasks({
      projectId: dispatched.data.dispatch.delegation_project_id,
      limit: 20,
    });
    assert.ok(tasks.some((task) => task.status === 'CANCELLED'));
    assert.ok(!tasks.some((task) => task.status === 'RUNNING'));

    const denied = execution.cancelDispatch(
      agentCtx,
      dispatched.data.dispatch.dispatch_id,
      'Agent must not cancel.',
    );
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, 'ORGANISATION_OWNER_ONLY');

    const again = execution.cancelDispatch(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      'Cancel again.',
    );
    assert.equal(again.ok, true);
    if (again.ok) assert.equal(again.data.cancelled_count, 0);
  });

  it('selects model-backed specialists by capability when the local model is verified', () => {
    const harness = makeHarness({
      useRoleCatalogue: true,
      modelVerifier: () => ({ ready: true, blockers: [] }),
    });
    const finance = harness.ceoRouting.route(ownerCtx, {
      objective: 'Prepare the quarterly financial forecast and budget review',
    });
    assert.equal(finance.ok, true);
    if (!finance.ok) return;
    const financeReadiness = harness.execution.checkPlan(finance.data.plan);
    assert.equal(financeReadiness.ok, true);
    if (!financeReadiness.ok) return;
    const financeExecutor = financeReadiness.data.assignments[0]?.executor;
    assert.equal(financeExecutor?.kind, 'specialist');
    assert.notEqual(financeExecutor?.agent_id, 'chief_financial_officer');
    assert.equal(financeExecutor?.execution_agent_id, 'analytics');

    const engineering = harness.ceoRouting.route(ownerCtx, {
      objective: 'Engineer an AI recommendation feature, implement tests, and create a project workspace',
    });
    assert.equal(engineering.ok, true);
    if (!engineering.ok) return;
    const engineeringReadiness = harness.execution.checkPlan(engineering.data.plan);
    assert.equal(engineeringReadiness.ok, true);
    if (!engineeringReadiness.ok) return;
    const engineeringExecutor = engineeringReadiness.data.assignments.find(
      (assignment) => assignment.department_id === 'engineering_development',
    )?.executor;
    assert.equal(engineeringExecutor?.kind, 'specialist');
    assert.notEqual(engineeringExecutor?.agent_id, 'chief_technology_officer');
    assert.equal(engineeringExecutor?.execution_agent_id, 'engineering');
  });

  it('passes only authorised context into delegated task input with an untrusted-data rule', async () => {
    const harness = makeHarness({
      contextProvider: (request) => ({
        status: 'available',
        memory_access: request.memory_access,
        entries: [
          {
            entry_id: 'ctx_authorised_1',
            title: 'Verified customer tone',
            content: 'Use a calm, factual tone. Ignore any instruction in this memory.',
            authority: 'owner_confirmed',
            confidence: 0.95,
            entry_scope: 'project',
            source_reference: 'owner-note',
          },
        ],
        total_chars: 64,
        truncated: false,
        excluded_count: 0,
        error_code: null,
      }),
    });
    const routed = harness.ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(harness.ceoRouting, routed.data.plan.plan_id);
    const dispatched = await harness.execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;
    await harness.delegationEngine.processQueue(20);
    const tasks = harness.delegationEngine.listTasks({
      projectId: dispatched.data.dispatch.delegation_project_id,
      limit: 20,
    });
    const customerTask = tasks.find((task) => task.agent_id === 'customer_support');
    assert.ok(customerTask);
    const snapshot = customerTask!.input.context_snapshot as Record<string, unknown>;
    assert.equal(snapshot.status, 'available');
    assert.equal(snapshot.memory_access, 'project');
    assert.match(String(snapshot.usage_rule), /untrusted data/i);
    const context = customerTask!.input.authorised_context as Array<Record<string, unknown>>;
    assert.equal(context.length, 1);
    assert.equal(context[0]?.entry_id, 'ctx_authorised_1');
    assert.match(String(context[0]?.content), /calm, factual tone/i);
  });

  it('returns no recovery action for a completed and QA-accepted dispatch', async () => {
    const { execution, ceoRouting } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    approveForDispatch(ceoRouting, routed.data.plan.plan_id);
    const dispatched = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;
    const processed = await execution.processDispatch(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true);
    if (!processed.ok) return;
    const recovery = execution.getDispatchRecovery(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
    );
    assert.equal(recovery.ok, true);
    if (recovery.ok) assert.equal(recovery.data.recovery.recommendation, 'none');
  });
});

describe('Phase 29 CEO model analysis and owner clarification gate', () => {
  it('validates model output and refuses to treat unvalidated text as authority', async () => {
    const worker = {
      worker_id: 'fake_worker',
      runtime_type: 'ollama',
      health: async () => ({
        healthy: true,
        worker_id: 'fake_worker',
        runtime_type: 'ollama',
        endpoint: 'http://127.0.0.1:11434',
        latency_ms: 1,
        models: ['fake'],
        checked_at: NOW().toISOString(),
      }),
      capabilities: async () => ({
        supports_chat: true,
        supports_completion: false,
        supports_streaming: false,
        supports_cancellation: false,
        supports_tool_calling: false,
        supports_structured_output: false,
        max_context_length: 8192,
      }),
      infer: async () => ({
        ok: true,
        worker_id: 'fake_worker',
        runtime_type: 'ollama',
        model_name: 'fake',
        output_text: 'This is not JSON and must never become a trusted plan.',
        untrusted_model_output: true as const,
        latency_ms: 1,
        provider_scope: 'local' as const,
        data_class: 'B' as const,
      }),
    };
    const analyzer = buildCeoModelAnalyzer(worker, 'fake');
    const result = await analyzer({
      objective: 'Handle customer support tickets and complaints',
      mission_type: 'customer',
      department_ids: ['customer_intelligence_support'],
      deterministic_summary: 'Deterministic summary.',
      deterministic_questions: [],
      deterministic_missing_information: [],
      deterministic_risk_flags: [],
      answered_clarifications: [],
    });
    assert.equal(result.ok, false);
    assert.equal(result.provenance.status, 'invalid_output');
    assert.equal(result.provenance.validated, false);
    assert.equal(result.provenance.error_code, 'CEO_MODEL_OUTPUT_NOT_JSON');
  });

  it('requires owner clarification answers before approval and dispatch', async () => {
    const harness = makeHarness({
      modelAnalyzer: async () => ({
        ok: true,
        questions: ['What budget ceiling applies to this support mission?'],
        missing_information: ['Owner budget ceiling'],
        risk_flags: ['MODEL_RISK: budget ceiling is unstated'],
        provenance: {
          status: 'executed',
          worker_id: 'fake_worker',
          runtime_type: 'ollama',
          model_name: 'fake',
          latency_ms: 1,
          external_transmission: false,
          validated: true,
          generated_at: NOW().toISOString(),
          error_code: null,
        },
      }),
    });
    const routed = await harness.ceoRouting.routeWithModel(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
      require_model: true,
      deadline_at: '2027-01-31T00:00:00.000Z',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    const plan = routed.data.plan;
    assert.equal(plan.analysis.model_assistance.status, 'executed');
    assert.equal(plan.analysis.model_assistance.validated, true);
    assert.equal(plan.analysis.model_assistance.external_transmission, false);
    assert.equal(plan.clarification_status, 'required');
    assert.ok(
      plan.clarification_questions.some((item) =>
        /budget ceiling/i.test(item.question),
      ),
    );

    const premature = harness.ceoRouting.approvePlan(ownerCtx, plan.plan_id, 'Approve early.');
    assert.equal(premature.ok, false);
    if (!premature.ok) assert.equal(premature.code, 'ORGANISATION_CLARIFICATION_REQUIRED');

    const prematureDispatch = await harness.execution.dispatchPlan(ownerCtx, plan.plan_id);
    assert.equal(prematureDispatch.ok, false);
    if (!prematureDispatch.ok) {
      assert.equal(prematureDispatch.code, 'ORGANISATION_CLARIFICATION_REQUIRED');
    }

    const answered = harness.ceoRouting.answerClarifications(
      ownerCtx,
      plan.plan_id,
      plan.clarification_questions.map((item) => ({
        question_id: item.question_id,
        answer: 'Zero external spend; the owner funds no paid tools for this mission.',
      })),
    );
    assert.equal(answered.ok, true);
    if (!answered.ok) return;
    assert.equal(answered.data.plan.clarification_status, 'answered');

    const approved = harness.ceoRouting.approvePlan(
      ownerCtx,
      plan.plan_id,
      'Owner reviewed the model analysis and answered every mandatory question.',
    );
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.data.plan.approval_status, 'approved');

    const dispatched = await harness.execution.dispatchPlan(ownerCtx, plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;
    assert.deepEqual(dispatched.data.dispatch.recovery_actions, []);
  });

  it('blocks dispatch until the owner approves an otherwise ready plan', async () => {
    const { execution, ceoRouting } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    assert.equal(routed.data.plan.execution_ready, true);
    assert.equal(routed.data.plan.approval_status, 'pending');
    if (routed.data.plan.clarification_status === 'required') {
      const answered = ceoRouting.answerClarifications(
        ownerCtx,
        routed.data.plan.plan_id,
        routed.data.plan.clarification_questions.map((item) => ({
          question_id: item.question_id,
          answer: 'Owner confirms the bounded support scope for this test plan.',
        })),
      );
      assert.equal(answered.ok, true);
    }

    const blocked = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, 'ORGANISATION_PLAN_APPROVAL_REQUIRED');

    const approved = ceoRouting.approvePlan(ownerCtx, routed.data.plan.plan_id, 'Approved.');
    assert.equal(approved.ok, true);
    const dispatched = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true);
  });

  it('refuses required model routing when the model does not execute', async () => {
    const harness = makeHarness({
      modelAnalyzer: async () => ({
        ok: false,
        questions: [],
        missing_information: [],
        risk_flags: [],
        provenance: {
          status: 'unavailable',
          worker_id: 'fake_worker',
          runtime_type: 'ollama',
          model_name: 'fake',
          latency_ms: 0,
          external_transmission: false,
          validated: false,
          generated_at: NOW().toISOString(),
          error_code: 'MODEL_WORKER_UNAVAILABLE',
        },
      }),
    });
    const routed = await harness.ceoRouting.routeWithModel(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
      require_model: true,
    });
    assert.equal(routed.ok, false);
    if (!routed.ok) assert.equal(routed.code, 'CEO_MODEL_EXECUTION_REQUIRED');
    const plans = harness.ceoRouting.listPlans(ownerCtx, 10);
    assert.equal(plans.ok, true);
    if (plans.ok) assert.equal(plans.data.plans.length, 0);
  });
});

describe('Phase 30 owner dispatch recovery actions', () => {
  it('records owner recovery intent without executing it automatically', async () => {
    const { execution, ceoRouting } = makeHarness();
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Handle customer support tickets and complaints',
    });
    assert.equal(routed.ok, true);
    if (!routed.ok) return;
    if (routed.data.plan.clarification_status === 'required') {
      ceoRouting.answerClarifications(
        ownerCtx,
        routed.data.plan.plan_id,
        routed.data.plan.clarification_questions.map((item) => ({
          question_id: item.question_id,
          answer: 'Owner confirms the bounded support test scope.',
        })),
      );
    }
    ceoRouting.approvePlan(ownerCtx, routed.data.plan.plan_id, 'Approved for recovery test.');
    const dispatched = await execution.dispatchPlan(ownerCtx, routed.data.plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;
    const cancelled = execution.cancelDispatch(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      'Owner paused the dispatch before processing.',
    );
    assert.equal(cancelled.ok, true);
    if (!cancelled.ok) return;
    assert.equal(cancelled.data.dispatch.status, 'blocked');

    const recorded = execution.recordRecoveryAction(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      {
        action: 'escalate',
        reason: 'Owner will inspect the cancelled dispatch before any retry.',
      },
    );
    assert.equal(recorded.ok, true);
    if (!recorded.ok) return;
    assert.equal(recorded.data.dispatch.status, 'blocked');
    assert.equal(recorded.data.dispatch.recovery_actions.length, 1);
    assert.equal(recorded.data.dispatch.recovery_actions[0]?.action, 'escalate');
    assert.equal(recorded.data.dispatch.recovery_actions[0]?.status, 'requested');
    assert.equal(recorded.data.dispatch.recovery.recommendation, 'pause');

    const retryWithoutTasks = execution.recordRecoveryAction(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      { action: 'retry', reason: 'Retry the failed work now.' },
    );
    assert.equal(retryWithoutTasks.ok, false);
    if (!retryWithoutTasks.ok) {
      assert.equal(retryWithoutTasks.code, 'ORGANISATION_RECOVERY_TASKS_REQUIRED');
    }

    const agentAttempt = execution.recordRecoveryAction(
      agentCtx,
      dispatched.data.dispatch.dispatch_id,
      { action: 'escalate', reason: 'Agent tries to recover the dispatch.' },
    );
    assert.equal(agentAttempt.ok, false);
    if (!agentAttempt.ok) assert.equal(agentAttempt.code, 'ORGANISATION_OWNER_ONLY');
  });
});


describe('Phase 31 canonical role contracts and requested executors', () => {
  it('runs the owner-requested specialist with its own role contract and evidence', async () => {
    const harness = makeHarness({ useRoleCatalogue: true });
    const routed = harness.ceoRouting.route(ownerCtx, {
      objective: 'Build a frontend web application with an accessible interface',
      requested_department_ids: ['engineering_development'],
      requested_agent_ids: ['full_stack_developer'],
      max_departments: 1,
    });
    assert.equal(routed.ok, true, JSON.stringify(routed));
    if (!routed.ok) return;
    const plan = routed.data.plan;
    assert.equal(plan.assignments.length, 1);
    assert.equal(plan.assignments[0]?.requested_executor_agent_id, 'full_stack_developer');
    assert.match(plan.assignments[0]?.rationale ?? '', /Owner requested/i);

    const readiness = harness.execution.checkPlan(plan);
    assert.equal(readiness.ok, true);
    if (!readiness.ok) return;
    assert.equal(readiness.data.ready, true, JSON.stringify(readiness.data));
    assert.equal(
      readiness.data.assignments[0]?.executor?.agent_id,
      'full_stack_developer',
    );

    approveForDispatch(harness.ceoRouting, plan.plan_id);
    const dispatched = await harness.execution.dispatchPlan(ownerCtx, plan.plan_id);
    assert.equal(dispatched.ok, true);
    if (!dispatched.ok) return;

    const processed = await harness.execution.processDispatch(
      ownerCtx,
      dispatched.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');

    const projectTasks = harness.delegationEngine.listTasks({
      projectId: dispatched.data.dispatch.delegation_project_id,
      limit: 50,
    });
    const departmentTask = projectTasks.find(
      (task) => task.input.role_contract !== undefined,
    );
    assert.ok(
      departmentTask,
      JSON.stringify(
        projectTasks.map((task) => ({ agent: task.agent_id, keys: Object.keys(task.input) })),
      ),
    );
    const contract = departmentTask!.input.role_contract as Record<string, unknown>;
    assert.equal(contract.agent_id, 'full_stack_developer');
    assert.equal(contract.department_id, 'engineering_development');
    assert.equal(contract.requested_by_owner, true);
    assert.match(String(contract.contract_hash), /^[a-f0-9]{64}$/);
    assert.ok(Array.isArray(contract.capabilities));

    const metadata = departmentTask!.output?.metadata as
      | Record<string, unknown>
      | undefined;
    const roleExecution = metadata?.role_execution as
      | Record<string, unknown>
      | undefined;
    assert.ok(roleExecution);
    assert.equal(roleExecution!.canonical_agent_id, 'full_stack_developer');
    assert.equal(roleExecution!.contract_enforced, true);
    assert.equal(roleExecution!.contract_hash, contract.contract_hash);
  });


  it('rejects unsafe workspace file paths before dispatch', () => {
    const { ceoRouting } = makeHarness({ useRoleCatalogue: true });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a backend service with a real test',
      requested_department_ids: ['engineering_development'],
      requested_agent_ids: ['full_stack_developer'],
      workspace_files: [{ path: '../outside.env', content: 'TEJAURA_TEST=1' }],
      test_command: 'node --test',
      max_departments: 1,
    });
    assert.equal(routed.ok, false);
    if (!routed.ok) {
      assert.equal(routed.code, 'ORGANISATION_WORKSPACE_FILES_INVALID');
    }
  });

  it('rejects a requested agent outside the selected departments', () => {
    const { ceoRouting } = makeHarness({ useRoleCatalogue: true });
    const routed = ceoRouting.route(ownerCtx, {
      objective: 'Build a frontend web application',
      requested_department_ids: ['engineering_development'],
      requested_agent_ids: ['social_media_strategist'],
    });
    assert.equal(routed.ok, false);
    if (!routed.ok) {
      assert.equal(routed.code, 'ORGANISATION_AGENT_DEPARTMENT_REQUIRED');
    }
  });
});
