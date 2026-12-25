import type { AuditLogger } from '../../core/audit/index.ts';
import {
  ORGANISATION_AGENTS,
  ORGANISATION_AGENT_ALIASES,
  ORGANISATION_DEPARTMENTS,
} from '../../agents/organisation-catalogue.ts';
import {
  ORGANISATION_AGENT_STATUSES,
  ORGANISATION_DEPARTMENT_IDS,
  type OrganisationAgentFilters,
  type OrganisationAgentRecord,
  type OrganisationAgentStatus,
  type OrganisationContext,
  type OrganisationDepartmentRecord,
  type OrganisationOrgView,
  type OrganisationOutcome,
  type OrganisationValidation,
} from '../../agents/organisation-types.ts';
import type { SqliteOrganisationStore } from './sqlite-organisation-store.ts';

const EXPECTED_DEPARTMENT_COUNTS: Record<string, number> = {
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

export interface OrganisationServiceOptions {
  store: SqliteOrganisationStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  isExecutionReady?: (agentId: string) => boolean;
}

export class OrganisationService {
  private readonly store: SqliteOrganisationStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private executionReadinessResolver: ((agentId: string) => boolean) | null;

  constructor(options: OrganisationServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.executionReadinessResolver = options.isExecutionReady ?? null;
  }

  /**
   * Connects the registry view to the runtime readiness evaluator. The setter
   * supports the service construction order where the organisation registry
   * is created before its execution service. Missing/throwing resolvers fail closed.
   */
  setExecutionReadinessResolver(
    resolver: ((agentId: string) => boolean) | null,
  ): void {
    this.executionReadinessResolver = resolver;
  }

  private isExecutionReady(agent: OrganisationAgentRecord): boolean {
    if (this.executionReadinessResolver) {
      try {
        return this.executionReadinessResolver(agent.agent_id) === true;
      } catch {
        return false;
      }
    }
    return (
      ['available', 'running', 'executing'].includes(agent.status) &&
      agent.runtime_binding !== 'unimplemented'
    );
  }

  ensureSeeded(): OrganisationValidation {
    const now = this.clock().toISOString();
    for (const department of ORGANISATION_DEPARTMENTS) {
      this.store.seedDepartment({ ...department, created_at: now, updated_at: now });
    }
    for (const agent of ORGANISATION_AGENTS) {
      this.store.seedAgent({
        ...agent,
        version: 1,
        created_at: now,
        updated_at: now,
      });
    }
    for (const [aliasId, agentId] of Object.entries(ORGANISATION_AGENT_ALIASES)) {
      this.store.seedAlias({
        alias_id: aliasId,
        agent_id: agentId,
        source: 'legacy_role_catalogue',
        created_at: now,
      });
    }
    return this.validate();
  }

  listDepartments(): OrganisationDepartmentRecord[] {
    return this.store.listDepartments();
  }

  getDepartment(departmentId: string): OrganisationDepartmentRecord | null {
    return this.store.getDepartment(departmentId);
  }

  listAgents(filters: OrganisationAgentFilters = {}): OrganisationAgentRecord[] {
    return this.store.listAgents(filters);
  }

  getAgent(agentId: string): OrganisationAgentRecord | null {
    return this.store.getAgent(agentId);
  }

  resolveAlias(aliasId: string): OrganisationAgentRecord | null {
    const alias = this.store.getAlias(aliasId);
    return alias ? this.store.getAgent(alias.agent_id) : null;
  }

  listAliases() {
    return this.store.listAliases();
  }

  getOrgView(): OrganisationOrgView {
    const departments = this.store.listDepartments();
    const agents = this.store.listAgents();
    const ceo = agents.find((agent) => agent.is_ceo) ?? null;
    const byStatus: Record<string, number> = {};
    const byBinding: Record<string, number> = {};
    for (const agent of agents) {
      byStatus[agent.status] = (byStatus[agent.status] ?? 0) + 1;
      byBinding[agent.runtime_binding] = (byBinding[agent.runtime_binding] ?? 0) + 1;
    }
    return {
      departments: departments.map((department) => {
        const departmentAgents = agents.filter(
          (agent) => agent.department_id === department.department_id,
        );
        return {
          ...department,
          chief:
            departmentAgents.find(
              (agent) => agent.agent_id === department.chief_agent_id,
            ) ?? null,
          agents: departmentAgents,
          agent_count: departmentAgents.length,
          active_count: departmentAgents.filter((agent) =>
            ['available', 'running', 'executing'].includes(agent.status),
          ).length,
          execution_ready_count: departmentAgents.filter((agent) =>
            this.isExecutionReady(agent),
          ).length,
        };
      }),
      agents,
      ceo,
      counts: {
        departments: departments.length,
        departmental_agents: agents.filter((agent) => !agent.is_ceo).length,
        total_agents: agents.length,
        by_status: byStatus,
        by_runtime_binding: byBinding,
      },
      validation: this.validate(),
    };
  }

  validate(): OrganisationValidation {
    const errors: string[] = [];
    const departments = this.store.listDepartments();
    const agents = this.store.listAgents();

    if (departments.length !== ORGANISATION_DEPARTMENT_IDS.length) {
      errors.push(
        `Expected ${ORGANISATION_DEPARTMENT_IDS.length} departments, found ${departments.length}.`,
      );
    }
    const departmentIds = new Set<string>(
      departments.map((department) => department.department_id),
    );
    for (const expected of ORGANISATION_DEPARTMENT_IDS) {
      if (!departmentIds.has(expected)) errors.push(`Missing department "${expected}".`);
    }

    const ceo = agents.find((agent) => agent.is_ceo);
    if (!ceo) {
      errors.push('The separate CEO record is missing.');
    } else {
      if (ceo.agent_id !== 'ceo') errors.push('The CEO record must use agent_id "ceo".');
      if (ceo.department_id !== 'office_of_the_ceo') {
        errors.push('The CEO must belong to office_of_the_ceo, not a departmental slot.');
      }
      if (ceo.reports_to_agent_id !== 'owner') {
        errors.push('The CEO must report to the owner.');
      }
    }

    const departmentalAgents = agents.filter((agent) => !agent.is_ceo);
    if (departmentalAgents.length !== 61) {
      errors.push(`Expected 61 departmental agents, found ${departmentalAgents.length}.`);
    }

    const agentIds = new Set<string>();
    const counts = new Map<string, number>();
    for (const agent of agents) {
      if (agentIds.has(agent.agent_id)) {
        errors.push(`Duplicate agent_id "${agent.agent_id}".`);
      }
      agentIds.add(agent.agent_id);
      if (String(agent.max_autonomy) === 'L4') {
        errors.push(`Agent "${agent.agent_id}" has forbidden L4 autonomy.`);
      }
      if (!ORGANISATION_AGENT_STATUSES.includes(agent.status)) {
        errors.push(`Agent "${agent.agent_id}" has invalid status "${agent.status}".`);
      }
      if (!agent.is_ceo) {
        if (!departmentIds.has(agent.department_id)) {
          errors.push(`Agent "${agent.agent_id}" has unknown department "${agent.department_id}".`);
        }
        counts.set(agent.department_id, (counts.get(agent.department_id) ?? 0) + 1);
      }
      if (agent.reports_to_agent_id && agent.reports_to_agent_id !== 'owner') {
        if (!agents.some((candidate) => candidate.agent_id === agent.reports_to_agent_id)) {
          errors.push(
            `Agent "${agent.agent_id}" reports to unknown agent "${agent.reports_to_agent_id}".`,
          );
        }
      }
      if (agent.reports_to_agent_id === agent.agent_id) {
        errors.push(`Agent "${agent.agent_id}" cannot report to itself.`);
      }
      if (!agent.system_instructions.includes(agent.name)) {
        errors.push(`Agent "${agent.agent_id}" system instructions omit its name.`);
      }
      if (!agent.system_instructions.includes(agent.memory_access)) {
        errors.push(`Agent "${agent.agent_id}" system instructions omit its memory access.`);
      }
    }

    for (const department of departments) {
      const expected = EXPECTED_DEPARTMENT_COUNTS[department.department_id];
      if (expected !== undefined && (counts.get(department.department_id) ?? 0) !== expected) {
        errors.push(
          `Department "${department.department_id}" must contain ${expected} agents; found ${counts.get(department.department_id) ?? 0}.`,
        );
      }
      const chief = agents.find((agent) => agent.agent_id === department.chief_agent_id);
      if (!chief) {
        errors.push(`Department "${department.department_id}" chief is missing.`);
        continue;
      }
      if (chief.department_id !== department.department_id) {
        errors.push(`Department "${department.department_id}" chief is assigned to another department.`);
      }
      if (chief.reports_to_agent_id !== 'ceo') {
        errors.push(`Department "${department.department_id}" chief must report to the CEO.`);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  updateAgentStatus(
    ctx: OrganisationContext,
    agentId: string,
    status: OrganisationAgentStatus,
  ): OrganisationOutcome<{ agent: OrganisationAgentRecord }> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may change an agent lifecycle status.',
      };
    }
    if (!ORGANISATION_AGENT_STATUSES.includes(status)) {
      return {
        ok: false,
        code: 'ORGANISATION_STATUS_INVALID',
        error: `Unknown agent status "${status}".`,
      };
    }
    const existing = this.store.getAgent(agentId);
    if (!existing) {
      return {
        ok: false,
        code: 'ORGANISATION_AGENT_NOT_FOUND',
        error: `Agent "${agentId}" was not found.`,
      };
    }
    const audit = this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type: 'organisation.agent.status.updated',
      resource_type: 'agent',
      resource_id: agentId,
      action: 'governance:write',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        previous_status: existing.status,
        status,
        version: existing.version + 1,
      },
    });
    if (!audit.ok) {
      return {
        ok: false,
        code: 'AUDIT_STORAGE_FAILURE',
        error: 'Agent status change aborted because audit logging failed.',
      };
    }
    const updated = this.store.updateAgentStatus(
      agentId,
      status,
      this.clock().toISOString(),
    );
    if (!updated) {
      return {
        ok: false,
        code: 'ORGANISATION_AGENT_NOT_FOUND',
        error: `Agent "${agentId}" was not found.`,
      };
    }
    return { ok: true, data: { agent: updated } };
  }
}
