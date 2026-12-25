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
  created_at: NOW,
};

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
    if (pathname === '/api/v1/organisation/dispatches') {
      await json({ ok: true, data: { dispatches: [] } });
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
