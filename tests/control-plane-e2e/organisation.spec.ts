import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

import { sampleOverview } from '../fixtures/overview.ts';

const overview = sampleOverview();
const OWNER = overview.owner.owner_id;
const NOW = '2026-11-22T12:00:00.000Z';

const departmentSpecs = [
  ['intelligence_strategy', 'chief_intelligence_officer'],
  ['engineering_development', 'chief_technology_officer'],
  ['design_experience', 'chief_design_officer'],
  ['product_innovation', 'chief_product_officer'],
  ['marketing_growth', 'chief_marketing_officer'],
  ['business_operations', 'chief_operations_officer'],
  ['finance_administration', 'chief_financial_officer'],
  ['security_governance', 'chief_security_officer'],
  ['customer_intelligence_support', 'chief_customer_officer'],
] as const;

function chiefAgent(agentId: string, departmentId: string) {
  return {
    agent_id: agentId,
    name: agentId,
    department_id: departmentId,
    role: 'Chief',
    mission: '',
    system_instructions: '',
    capabilities: [],
    limitations: [],
    model_policy: 'local_required',
    preferred_model_ids: [],
    fallback_model_ids: [],
    requires_model: true,
    tool_ids: [],
    permission_ceiling: ['governance:read'],
    max_autonomy: 'L2',
    memory_access: 'department',
    reports_to_agent_id: 'ceo',
    runtime_binding: 'mission_handler',
    execution_agent_id: 'engineering',
    status: 'available',
    is_ceo: false,
    input_schema: '',
    output_schema: '',
    acceptance_requirements: [],
    source_aliases: [],
    version: 1,
    created_at: NOW,
    updated_at: NOW,
  };
}

const agents = departmentSpecs.map(([departmentId, agentId]) =>
  chiefAgent(agentId, departmentId),
);
const departments = departmentSpecs.map(([departmentId, agentId], index) => ({
  department_id: departmentId,
  name: departmentId,
  chief_agent_id: agentId,
  mission: '',
  active_agent_cap: 1,
  monthly_budget_usd: 0,
  created_at: NOW,
  updated_at: NOW,
  chief: agents[index],
  agents: [agents[index]],
  agent_count: 1,
  active_count: 1,
  execution_ready_count: 1,
}));

const plan = {
  plan_id: 'orgplan_e2e_phase7',
  owner_id: OWNER,
  project_id: null,
  mission_id: null,
  objective: 'Build a marketing website campaign',
  mission_type: 'departmental',
  status: 'planned',
  execution_ready: true,
  assignments: [
    {
      assignment_id: 'assign_e2e_1',
      department_id: 'engineering_development',
      chief_agent_id: 'chief_technology_officer',
      execution_agent_id: 'engineering',
      objective: 'Build a marketing website campaign',
      status: 'planned',
      execution_ready: true,
      blockers: [],
      depends_on: [],
      priority: 50,
      deadline_at: null,
      acceptance_criteria: [],
      approval_checkpoints: [],
    },
  ],
  blockers: [],
  analysis: {
    objective: 'Build a marketing website campaign',
    summary: 'The CEO will coordinate two departments with independent QA.',
    mission_type: 'engineering',
    complexity: 'moderate',
    estimated_agents: 4,
    estimated_tasks: 5,
    max_parallel_tasks: 1,
    estimated_runtime_minutes: 5,
    budget_usd: 0,
    clarification_required: true,
    clarification_questions: ['What does a successful outcome look like?'],
    missing_information: ['SUCCESS_CRITERIA'],
    risk_flags: ['SANDBOX_CODE_EXECUTION'],
    approval_checkpoints: [],
    department_rationales: [],
    parallel_groups: [['engineering_development']],
    capability_gaps: [],
    model_assistance: {
      status: 'executed',
      worker_id: 'ollama_live_worker',
      runtime_type: 'ollama',
      model_name: 'qwen2.5:7b',
      latency_ms: 1200,
      external_transmission: false,
      validated: true,
      generated_at: NOW,
      error_code: null,
    },
  },
  clarification_status: 'required',
  clarification_questions: [
    {
      question_id: 'q_success_criteria',
      question: 'What does a successful outcome look like?',
      source: 'deterministic',
      answer: null,
      answered_at: null,
    },
  ],
  clarification_context_ids: [],
  approval_status: 'pending',
  approved_at: null,
  approved_by: null,
  approval_reason: null,
  created_at: NOW,
};

const workforceDepartments = departmentSpecs.map(([departmentId, agentId], index) => {
    const role = {
      ...agents[index]!,
      classification: index === 1 ? 'VERIFIED_OPERATIONAL' : 'PARTIALLY_OPERATIONAL',
      classification_reason:
        index === 1
          ? 'Completed canonical assignment with accepted QA.'
          : 'Executable through a domain adapter without role-specific accepted evidence.',
      readiness: {
        agent_id: agentId,
        execution_agent_id: 'engineering',
        action: 'agent:write_code',
        ready: true,
        blockers: [],
      },
      adapter_specificity: 'domain_shared',
      execution_adapter: 'engineering',
      action: 'agent:write_code',
      input_schema: '',
      output_schema: '',
      acceptance_requirements: [],
      model_ready: true,
      model_blockers: [],
      active_dispatch_ids: [],
      completed_dispatches: index === 1 ? 1 : 0,
      failed_dispatches: 0,
      review_status: index === 1 ? 'accepted' : 'not_run',
      execution_evidence:
        index === 1
          ? [
              {
                dispatch_id: 'orgdispatch_e2e',
                plan_id: plan.plan_id,
                assignment_id: 'assign_e2e_1',
                dispatch_status: 'completed',
                qa_accepted: true,
                updated_at: NOW,
              },
            ]
          : [],
      adapter_health: 'healthy',
      adapter_busy: false,
      current_status: 'available',
    };
    return {
      department_id: departmentId,
      name: departmentId,
      mission: '',
      chief_agent_id: agentId,
      role_count: 1,
      classifications: {
        VERIFIED_OPERATIONAL: index === 1 ? 1 : 0,
        PARTIALLY_OPERATIONAL: index === 1 ? 0 : 1,
        IMPLEMENTED_BUT_NOT_VERIFIED: 0,
        REGISTERED_ONLY: 0,
        NOT_IMPLEMENTED: 0,
        BLOCKED: 0,
      },
      execution_ready_count: 1,
      operational_count: 1,
      active_assignment_count: 0,
      completed_dispatches: index === 1 ? 1 : 0,
      failed_dispatches: 0,
      review_status: index === 1 ? 'accepted' : 'not_run',
      health: 'healthy',
      blockers: [],
      roles: [role],
    };
  });

const workforce = {
  generated_at: NOW,
  owner_id: OWNER,
  departments: workforceDepartments,
  ceo: null,
  counts: {
    departments: 9,
    departmental_roles: 61,
    total_roles_including_ceo: 62,
    by_classification: {
      VERIFIED_OPERATIONAL: 1,
      PARTIALLY_OPERATIONAL: 8,
      IMPLEMENTED_BUT_NOT_VERIFIED: 0,
      REGISTERED_ONLY: 0,
      NOT_IMPLEMENTED: 0,
      BLOCKED: 0,
    },
    verified_operational: 1,
    partially_operational: 8,
    blocked: 0,
    execution_ready: 9,
    active_assignments: 0,
  },
  execution_adapter_coverage: {
    direct: 0,
    domain_shared: 9,
    shared: 0,
    missing: 0,
  },
  model_availability: [{ model_policy: 'local_required', roles: 61, ready: 61, blocked: 0 }],
  agent_health: { healthy: 9, degraded: 0, offline: 0, unknown: 0 },
  dispatches: {
    total: 2,
    queued: 0,
    running: 0,
    completed: 2,
    failed: 0,
    blocked: 0,
    stale: 0,
    open: 0,
  },
  blockers: [],
};

const blockedDispatch = {
  dispatch_id: 'orgdispatch_e2e_blocked',
  owner_id: OWNER,
  plan_id: plan.plan_id,
  project_id: null,
  delegation_project_id: 'proj_e2e_blocked',
  root_task_id: 'dtask_e2e_root',
  status: 'blocked',
  assignments: [],
  summary: {
    project_tasks: {
      total: 1,
      completed: 0,
      failed: 0,
      waiting_for_approval: 0,
      queued: 0,
      running: 0,
      cancelled: 1,
    },
  },
  recovery: {
    recommendation: 'pause',
    reason_codes: ['CANCELLED_BY_OWNER'],
    retryable_task_ids: [],
    non_retryable_task_ids: [],
    failed_task_ids: [],
    approval_blocked_task_ids: [],
    notes: ['Owner cancelled the dispatch before processing.'],
  },
  recovery_actions: [],
  created_at: NOW,
  updated_at: NOW,
};

let recordedRecoveryActions: Array<Record<string, unknown>> = [];

const readiness = {
  ready: true,
  blockers: [],
  assignments: [
    {
      assignment_id: 'assign_e2e_1',
      department_id: 'engineering_development',
      readiness: {
        agent_id: 'chief_technology_officer',
        execution_agent_id: 'engineering',
        action: 'agent:write_code',
        ready: true,
        blockers: [],
      },
      executor: {
        agent_id: 'full_stack_developer',
        execution_agent_id: 'engineering',
        action: 'agent:write_code',
        ready: true,
        blockers: [],
        kind: 'specialist',
      },
    },
  ],
};

test.beforeEach(async ({ page }) => {
  recordedRecoveryActions = [];
  await page.route('**/*', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith('/api/')) {
      await route.fallback();
      return;
    }
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (pathname === '/api/auth/status') {
      await json({
        ok: true,
        initialized: true,
        authenticated: true,
        embedded_frame: false,
        owner: overview.owner,
      });
      return;
    }
    if (pathname === '/api/system/overview') {
      await json(overview);
      return;
    }
    if (pathname === '/api/tasks') {
      await json({ ok: true, tasks: [] });
      return;
    }
    if (pathname === '/api/approvals') {
      await json({ ok: true, approvals: [] });
      return;
    }
    if (pathname === '/api/schedules') {
      await json({ ok: true, schedules: [] });
      return;
    }
    if (pathname === '/api/agents') {
      await json({ ok: true, agents: [], total: 0, limit: 50, offset: 0 });
      return;
    }
    if (pathname === '/api/models') {
      await json({
        ok: true,
        primary_runtime: 'airllm',
        models: [],
        compute_nodes: [],
        trusted_endpoints: [],
      });
      return;
    }
    if (pathname === '/api/audit') {
      await json({ ok: true, events: [] });
      return;
    }
    if (pathname === '/api/stage46/projects') {
      await json({ ok: true, projects: [] });
      return;
    }
    if (pathname === '/api/v1/organisation/org') {
      await json({
        ok: true,
        data: {
          departments,
          agents,
          ceo: null,
          counts: {
            departments: 9,
            departmental_agents: 9,
            total_agents: 9,
            by_status: { available: 9 },
            by_runtime_binding: { mission_handler: 9 },
          },
          validation: { valid: true, errors: [] },
        },
      });
      return;
    }
    if (pathname === '/api/v1/organisation/plans') {
      await json({ ok: true, data: { plans: [plan] } });
      return;
    }
    if (pathname === '/api/v1/organisation/plans/orgplan_e2e_phase7/readiness') {
      await json({ ok: true, data: readiness });
      return;
    }
    if (pathname === '/api/v1/organisation/plans/orgplan_e2e_phase7/clarifications') {
      await json({
        ok: true,
        data: {
          plan: {
            ...plan,
            clarification_status: 'answered',
            clarification_questions: plan.clarification_questions.map((item) => ({
              ...item,
              answer: 'A verified campaign site with passing tests.',
              answered_at: NOW,
            })),
          },
        },
      });
      return;
    }
    if (pathname === '/api/v1/organisation/plans/orgplan_e2e_phase7/approve') {
      await json({
        ok: true,
        data: {
          plan: {
            ...plan,
            clarification_status: 'answered',
            clarification_questions: plan.clarification_questions.map((item) => ({
              ...item,
              answer: 'A verified campaign site with passing tests.',
              answered_at: NOW,
            })),
            approval_status: 'approved',
            approved_at: NOW,
            approved_by: OWNER,
            approval_reason: 'Owner approved the bounded plan.',
          },
        },
      });
      return;
    }
    if (pathname === '/api/v1/organisation/dispatches') {
      await json({
        ok: true,
        data: {
          dispatches: [
            { ...blockedDispatch, recovery_actions: recordedRecoveryActions },
          ],
        },
      });
      return;
    }
    if (
      pathname ===
      '/api/v1/organisation/dispatches/orgdispatch_e2e_blocked/recovery-actions'
    ) {
      recordedRecoveryActions = [
        {
          action_id: 'orgrecovery_e2e_1',
          action: 'escalate',
          status: 'requested',
          reason: 'Owner will review the cancelled dispatch.',
          actor_id: OWNER,
          task_ids: [],
          error_code: null,
          created_at: NOW,
        },
      ];
      await json({
        ok: true,
        data: {
          dispatch: {
            ...blockedDispatch,
            recovery_actions: recordedRecoveryActions,
          },
        },
      });
      return;
    }
    if (pathname === '/api/v1/organisation/workforce') {
      await json({ ok: true, data: workforce });
      return;
    }
    if (pathname === '/api/v1/organisation/health') {
      await json({
        ok: true,
        data: {
          generated_at: NOW,
          status: 'healthy',
          chiefs: {
            total: 9,
            ready: 9,
            blocked: 0,
            items: agents.map((agent) => ({
              agent_id: agent.agent_id,
              department_id: agent.department_id,
              ready: true,
              blockers: [],
            })),
          },
          dispatches: {
            total: 2,
            queued: 0,
            running: 0,
            completed: 2,
            failed: 0,
            blocked: 0,
            stale: 0,
            open: 0,
          },
          executors: { specialist_assignments: 2, chief_assignments: 1 },
          stale_after_minutes: 15,
          blockers: [],
        },
      });
      return;
    }
    if (pathname.startsWith('/api/v1/organisation/agents/') && pathname.endsWith('/readiness')) {
      const agentId = decodeURIComponent(pathname.split('/').at(-2) ?? '');
      await json({
        ok: true,
        data: {
          agent_id: agentId,
          execution_agent_id: 'engineering',
          action: 'agent:write_code',
          ready: true,
          blockers: [],
        },
      });
      return;
    }
    if (pathname === '/api/runtime/status') {
      await json({
        ok: true,
        runtime: {
          running: true,
          paused: false,
          pause_reason: null,
          interval_ms: 2000,
          last_tick_at: NOW,
          tick_count: 3,
          last_tick: null,
        },
      });
      return;
    }
    await json({ ok: true });
  });
});

test('shows organisation runtime health and the selected specialist executor', async ({ page }) => {
  await page.goto('/#/missions/organisation');

  await expect(
    page.getByRole('heading', { name: 'Departments that actually run' }),
  ).toBeVisible();
  const health = page.getByTestId('organisation-health');
  await expect(health).toBeVisible();
  await expect(health.getByTestId('organisation-health-status')).toHaveText(/healthy/i);
  await expect(health.getByTestId('health-chiefs-ready')).toContainText('9/9');
  await expect(health.getByTestId('health-failed-dispatches')).toContainText('0');
  await expect(health.getByTestId('health-specialist-assignments')).toContainText('2');
  await expect(health.getByTestId('health-chief-assignments')).toContainText('1');
  await expect(
    page.getByText('specialist: full_stack_developer → engineering · agent:write_code'),
  ).toBeVisible();
});

test('shows CEO analysis, clarification questions, and live workforce evidence', async ({ page }) => {
  await page.goto('/#/missions/organisation');
  await expect(page.getByTestId('organisation-workforce')).toBeVisible();
  await expect(page.getByText('Workforce intelligence')).toBeVisible();
  await expect(page.getByText('61 roles + CEO')).toBeVisible();
  await expect(page.getByText('CEO analysis')).toBeVisible();
  await expect(page.getByText('moderate complexity')).toBeVisible();
  await expect(page.getByText('What does a successful outcome look like?')).toBeVisible();
  await expect(page.getByText('Parallel groups')).toBeVisible();
  await expect(page.getByText('1: engineering_development')).toBeVisible();
  await expect(page.getByText(/1 verified/)).toBeVisible();
  await expect(page.getByText(/full_stack_developer/).first()).toBeVisible();
});

test('requires owner answers and approval before dispatch', async ({ page }) => {
  await page.goto('/#/missions/organisation');
  await expect(page.getByText('Owner answers required before approval')).toBeVisible();
  const dispatchButton = page.getByRole('button', { name: /Dispatch approved plan/i });
  await expect(dispatchButton).toBeDisabled();

  await page
    .getByPlaceholder('Owner answer (stored as confirmed project memory)')
    .fill('A verified campaign site with passing tests.');
  await page.getByRole('button', { name: 'Submit owner answers' }).click();
  await expect(page.getByText('Owner answers saved to project memory. Review the plan, then approve it.')).toBeVisible();
  await expect(page.getByText('A verified campaign site with passing tests.')).toBeVisible();

  await page
    .getByLabel('Owner approval reason')
    .fill('Owner approved the bounded plan.');
  await page.getByRole('button', { name: 'Approve plan' }).click();
  await expect(page.getByText('Owner approved')).toBeVisible();
  await expect(dispatchButton).toBeEnabled();
});

test('records an owner recovery action for a blocked dispatch', async ({ page }) => {
  await page.goto('/#/missions/organisation');
  await expect(page.getByText('Recovery: pause')).toBeVisible();
  await page.getByLabel('Recovery action').selectOption('escalate');
  await page.getByLabel('Recovery reason').fill('Owner will review the cancelled dispatch.');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect(page.getByText(/Recovery action "escalate" recorded/)).toBeVisible();
  await expect(page.getByText('escalate · requested')).toBeVisible();
});

test('organisation screen has no serious accessibility violations', async ({ page }) => {
  await page.goto('/#/missions/organisation');
  await expect(page.getByTestId('organisation-health')).toBeVisible();
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(
    serious,
    serious
      .map(
        (violation) =>
          `${violation.id} (${violation.nodes.length}): ${violation.nodes.map((node) => node.target.join(' ')).join(' | ')}`,
      )
      .join(', '),
  ).toEqual([]);
});
