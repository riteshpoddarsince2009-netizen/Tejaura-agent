import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import {
  ORGANISATION_AGENTS,
  ORGANISATION_DEPARTMENTS,
} from '../../agents/organisation-catalogue.ts';
import { CeoRoutingService } from '../organisation/ceo-routing-service.ts';
import { OrganisationService } from '../organisation/organisation-service.ts';
import { SqliteOrganisationStore } from '../organisation/sqlite-organisation-store.ts';

const OWNER = 'owner_organisation';
const NOW = () => new Date('2026-11-22T21:00:00.000Z');
const cleanups: Array<() => void> = [];

function tempDb(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `tejaura-${name}-`));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, `${name}.db`);
}

const ownerCtx = {
  actor: {
    id: OWNER,
    type: 'owner' as const,
    trusted_autonomy_level: 'L4' as const,
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: 'corr_organisation_owner',
};

const agentCtx = {
  actor: {
    id: 'agent_test',
    type: 'agent' as const,
    trusted_autonomy_level: 'L2' as const,
    trusted_authenticated: false,
  },
  owner_id: OWNER,
  correlation_id: 'corr_organisation_agent',
};

function makeHarness() {
  const dbPath = tempDb('organisation');
  const store = new SqliteOrganisationStore({ dbPath });
  const storage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({ storage, clock: NOW });
  const organisation = new OrganisationService({ store, auditLogger, clock: NOW });
  const ceoRouting = new CeoRoutingService({
    organisation,
    store,
    auditLogger,
    clock: NOW,
  });
  const validation = organisation.ensureSeeded();
  cleanups.push(() => store.close());
  return { store, storage, auditLogger, organisation, ceoRouting, validation };
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe('Phase 3 organisation registry', () => {
  it('binds every agent model policy to a preferred model id', () => {
    const agents = ORGANISATION_AGENTS;
    assert.ok(agents.length >= 62);
    for (const agent of agents) {
      assert.ok(
        agent.preferred_model_ids.includes(agent.model_policy),
        `${agent.agent_id} must prefer its declared model policy`,
      );
    }
  });

  it('seeds 9 departments, 61 departmental agents and a separate CEO', () => {
    const { organisation, validation } = makeHarness();
    assert.equal(validation.valid, true, validation.errors.join('; '));
    assert.equal(ORGANISATION_DEPARTMENTS.length, 9);
    assert.equal(ORGANISATION_AGENTS.length, 62);

    const view = organisation.getOrgView();
    assert.equal(view.counts.departments, 9);
    assert.equal(view.counts.departmental_agents, 61);
    assert.equal(view.counts.total_agents, 62);
    assert.ok(view.ceo);
    assert.equal(view.ceo!.agent_id, 'ceo');
    assert.equal(view.ceo!.is_ceo, true);
    assert.equal(view.ceo!.reports_to_agent_id, 'owner');
    assert.equal(view.ceo!.department_id, 'office_of_the_ceo');

    const expected: Record<string, number> = {
      intelligence_strategy: 7,
      engineering_development: 8,
      design_experience: 6,
      product_innovation: 6,
      marketing_growth: 7,
      business_operations: 7,
      finance_administration: 6,
      security_governance: 7,
      customer_intelligence_support: 7,
    };
    for (const [departmentId, count] of Object.entries(expected)) {
      const department = view.departments.find(
        (candidate) => candidate.department_id === departmentId,
      );
      assert.ok(department, departmentId);
      assert.equal(department!.agent_count, count, departmentId);
      assert.ok(department!.chief, `${departmentId} must have a chief`);
      assert.equal(department!.chief!.reports_to_agent_id, 'ceo');
    }
  });

  it('uses runtime readiness for department execution-ready counts when connected', () => {
    const { organisation } = makeHarness();
    const readyIds = new Set([
      'chief_intelligence_officer',
      'market_research',
      'chief_technology_officer',
    ]);
    organisation.setExecutionReadinessResolver((agentId) => readyIds.has(agentId));

    const view = organisation.getOrgView();
    const intelligence = view.departments.find(
      (department) => department.department_id === 'intelligence_strategy',
    );
    const engineering = view.departments.find(
      (department) => department.department_id === 'engineering_development',
    );
    const design = view.departments.find(
      (department) => department.department_id === 'design_experience',
    );

    assert.equal(intelligence?.execution_ready_count, 2);
    assert.equal(engineering?.execution_ready_count, 1);
    assert.equal(design?.execution_ready_count, 0);
  });

  it('fails closed when the runtime readiness resolver throws', () => {
    const { organisation } = makeHarness();
    organisation.setExecutionReadinessResolver(() => {
      throw new Error('runtime readiness unavailable');
    });

    const view = organisation.getOrgView();
    assert.ok(view.departments.every((department) => department.execution_ready_count === 0));
  });

  it('keeps every agent inside L3 and gives it an explicit contract', () => {
    const { organisation } = makeHarness();
    const agents = organisation.listAgents();
    for (const agent of agents) {
      assert.notEqual(agent.max_autonomy, 'L4');
      assert.ok(agent.system_instructions.includes(agent.name));
      assert.ok(agent.system_instructions.includes(agent.memory_access));
      assert.ok(agent.permission_ceiling.length > 0);
      assert.ok(agent.mission.length >= 8);
      assert.ok(agent.source_aliases.every((alias) => alias.length > 0));
      if (agent.runtime_binding === 'agent_loop') {
        assert.equal(agent.requires_model, true);
      }
      if (agent.runtime_binding !== 'agent_loop') {
        assert.equal(agent.requires_model, false);
      }
    }
  });

  it('resolves legacy role aliases to canonical agents', () => {
    const { organisation } = makeHarness();
    assert.equal(organisation.resolveAlias('ceo_strategy')?.agent_id, 'ceo');
    assert.equal(
      organisation.resolveAlias('engineering')?.agent_id,
      'full_stack_developer',
    );
    assert.equal(
      organisation.resolveAlias('customer_support')?.agent_id,
      'customer_support',
    );
    assert.equal(
      organisation.resolveAlias('security')?.agent_id,
      'application_security',
    );
    assert.equal(
      organisation.resolveAlias('analytics')?.agent_id,
      'business_intelligence',
    );
    assert.equal(organisation.resolveAlias('does_not_exist'), null);
  });

  it('lets only the owner change lifecycle status and audits the change', () => {
    const { organisation, storage } = makeHarness();
    const denied = organisation.updateAgentStatus(agentCtx, 'ceo', 'configured');
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, 'ORGANISATION_OWNER_ONLY');

    const updated = organisation.updateAgentStatus(ownerCtx, 'ceo', 'configured');
    assert.equal(updated.ok, true);
    if (updated.ok) {
      assert.equal(updated.data.agent.status, 'configured');
      assert.equal(updated.data.agent.version, 2);
    }
    const events = storage.getEvents();
    assert.ok(
      events.some(
        (event) =>
          event.event_type === 'organisation.agent.status.updated' &&
          event.resource_id === 'ceo',
      ),
    );
  });

  it('routes missions to the requested departments and persists the plan', () => {
    const { ceoRouting } = makeHarness();
    const cases: Array<{ objective: string; department: string; missionType: string }> = [
      {
        objective: 'Research the competitor market and prepare an evidence brief',
        department: 'intelligence_strategy',
        missionType: 'intelligence',
      },
      {
        objective: 'Implement a frontend API feature and test it',
        department: 'engineering_development',
        missionType: 'engineering',
      },
      {
        objective: 'Review a security vulnerability in the API',
        department: 'security_governance',
        missionType: 'security',
      },
      {
        objective: 'Handle a customer refund complaint',
        department: 'customer_intelligence_support',
        missionType: 'customer',
      },
      {
        objective: 'Prepare the quarterly budget and revenue forecast',
        department: 'finance_administration',
        missionType: 'finance',
      },
      {
        objective: 'Build the product roadmap and prioritise features',
        department: 'product_innovation',
        missionType: 'product',
      },
      {
        objective: 'Create a marketing campaign and SEO plan',
        department: 'marketing_growth',
        missionType: 'marketing',
      },
      {
        objective: 'Design a new UI and check accessibility',
        department: 'design_experience',
        missionType: 'design',
      },
      {
        objective: 'Improve the operations workflow and project delivery',
        department: 'business_operations',
        missionType: 'operations',
      },
    ];

    for (const testCase of cases) {
      const routed = ceoRouting.route(ownerCtx, {
        objective: testCase.objective,
        priority: 60,
      });
      assert.equal(routed.ok, true, testCase.objective);
      if (!routed.ok) continue;
      const plan = routed.data.plan;
      assert.equal(plan.mission_type, testCase.missionType);
      assert.equal(plan.assignments[0]?.department_id, testCase.department);
      assert.equal(plan.execution_ready, false);
      assert.ok(
        plan.blockers.includes(
          `${testCase.department}:EXECUTION_BRIDGE_NOT_CONFIGURED`,
        ),
      );
      const loaded = ceoRouting.getPlan(ownerCtx, plan.plan_id);
      assert.equal(loaded.ok, true);
      if (loaded.ok) assert.equal(loaded.data.plan.plan_id, plan.plan_id);
    }

    const listed = ceoRouting.listPlans(ownerCtx, 20);
    assert.equal(listed.ok, true);
    if (listed.ok) assert.equal(listed.data.plans.length, cases.length);
  });

  it('supports multi-department routing and explicit department requests', () => {
    const { ceoRouting } = makeHarness();
    const multi = ceoRouting.route(ownerCtx, {
      objective: 'Build a frontend feature and create a marketing campaign',
      max_departments: 2,
    });
    assert.equal(multi.ok, true);
    if (multi.ok) {
      assert.equal(multi.data.plan.assignments.length, 2);
      assert.deepEqual(
        multi.data.plan.assignments.map((assignment) => assignment.department_id),
        ['engineering_development', 'marketing_growth'],
      );
    }

    const requested = ceoRouting.route(ownerCtx, {
      objective: 'Prepare the annual operating plan',
      requested_department_ids: ['finance_administration'],
    });
    assert.equal(requested.ok, true);
    if (requested.ok) {
      assert.equal(requested.data.plan.assignments[0]?.department_id, 'finance_administration');
    }

    const invalid = ceoRouting.route(ownerCtx, {
      objective: 'Prepare the annual operating plan',
      requested_department_ids: ['not_a_department'],
    });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.code, 'ORGANISATION_DEPARTMENT_INVALID');
  });

  it('rejects non-owner routing and invalid objectives', () => {
    const { ceoRouting } = makeHarness();
    const denied = ceoRouting.route(agentCtx, {
      objective: 'Research the competitor market and prepare an evidence brief',
    });
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, 'ORGANISATION_OWNER_ONLY');

    const short = ceoRouting.route(ownerCtx, { objective: 'short' });
    assert.equal(short.ok, false);
    if (!short.ok) assert.equal(short.code, 'ORGANISATION_OBJECTIVE_INVALID');
  });
});
