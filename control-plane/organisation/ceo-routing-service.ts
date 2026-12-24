import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import {
  ORGANISATION_DEPARTMENT_IDS,
  type OrganisationAgentRecord,
  type OrganisationContext,
  type OrganisationDepartmentId,
  type OrganisationOutcome,
  type OrganisationRouteAssignment,
  type OrganisationRouteInput,
  type OrganisationRoutePlanRecord,
} from '../../agents/organisation-types.ts';
import type { OrganisationService } from './organisation-service.ts';
import type { SqliteOrganisationStore } from './sqlite-organisation-store.ts';

interface MissionClassification {
  mission_type: string;
  department_ids: OrganisationDepartmentId[];
}

const DEPARTMENT_KEYWORDS: Array<{
  department_id: OrganisationDepartmentId;
  mission_type: string;
  pattern: RegExp;
}> = [
  {
    department_id: 'security_governance',
    mission_type: 'security',
    pattern: /\b(security|vulnerab|exploit|threat|compliance|audit|risk|pentest|red team|blue team)\b/i,
  },
  {
    department_id: 'customer_intelligence_support',
    mission_type: 'customer',
    pattern: /\b(customer|support|ticket|refund|complaint|churn|retention|feedback|success)\b/i,
  },
  {
    department_id: 'finance_administration',
    mission_type: 'finance',
    pattern: /\b(finance|financial|budget|accounting|invoice|revenue|forecast|expense|payroll)\b/i,
  },
  {
    department_id: 'product_innovation',
    mission_type: 'product',
    pattern: /\b(product|roadmap|innovation|backlog|prioriti[sz]ation|discovery)\b/i,
  },
  {
    department_id: 'design_experience',
    mission_type: 'design',
    pattern: /\b(design|ui|ux|visual|brand|wireframe|prototype|accessibility|experience)\b/i,
  },
  {
    department_id: 'engineering_development',
    mission_type: 'engineering',
    pattern: /\b(engineer|code|build|implement|fix|refactor|api|frontend|backend|devops|infrastructure|database|test)\b/i,
  },
  {
    department_id: 'marketing_growth',
    mission_type: 'marketing',
    pattern: /\b(marketing|seo|content|social|campaign|growth|conversion|audience|newsletter|brand)\b/i,
  },
  {
    department_id: 'intelligence_strategy',
    mission_type: 'intelligence',
    pattern: /\b(research|market|competitor|intelligence|strategy|opportunity|landscape|trend|evidence)\b/i,
  },
  {
    department_id: 'business_operations',
    mission_type: 'operations',
    pattern: /\b(operations|workflow|project|business development|partnership|automation|process|delivery)\b/i,
  },
];

const APPROVAL_PATTERN =
  /\b(publish|deploy|production|payment|pay|spend|credential|secret|delete|destructive|external send)\b/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizePriority(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 50;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function normalizeDeadline(value: unknown): string | null | 'invalid' {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return 'invalid';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return 'invalid';
  return new Date(parsed).toISOString();
}

function classifyObjective(objective: string): MissionClassification {
  const matches = DEPARTMENT_KEYWORDS.filter((entry) => entry.pattern.test(objective));
  if (matches.length === 0) {
    return {
      mission_type: 'general',
      department_ids: ['business_operations'],
    };
  }
  return {
    mission_type: matches[0]!.mission_type,
    department_ids: [...new Set(matches.map((entry) => entry.department_id))],
  };
}

export interface CeoRoutingServiceOptions {
  organisation: OrganisationService;
  store: SqliteOrganisationStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  executionCheck?: (
    agent: OrganisationAgentRecord,
  ) => { ready: boolean; blockers: string[] };
  projectResolver?: (
    projectId: string,
    ctx: OrganisationContext,
  ) => OrganisationOutcome<{ project_id: string }>;
}

export class CeoRoutingService {
  private readonly organisation: OrganisationService;
  private readonly store: SqliteOrganisationStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly executionCheck?: CeoRoutingServiceOptions['executionCheck'];
  private readonly projectResolver?: CeoRoutingServiceOptions['projectResolver'];

  constructor(options: CeoRoutingServiceOptions) {
    this.organisation = options.organisation;
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.executionCheck = options.executionCheck;
    this.projectResolver = options.projectResolver;
  }

  route(
    ctx: OrganisationContext,
    input: OrganisationRouteInput,
  ): OrganisationOutcome<{ plan: OrganisationRoutePlanRecord }> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may create an organisation routing plan.',
      };
    }
    if (!isPlainObject(input)) {
      return {
        ok: false,
        code: 'ORGANISATION_ROUTE_INVALID',
        error: 'Routing input must be an object.',
      };
    }
    const objective = typeof input.objective === 'string' ? input.objective.trim() : '';
    if (objective.length < 8 || objective.length > 8_000) {
      return {
        ok: false,
        code: 'ORGANISATION_OBJECTIVE_INVALID',
        error: 'Objective must be 8-8,000 characters.',
      };
    }
    const deadlineAt = normalizeDeadline(input.deadline_at);
    if (deadlineAt === 'invalid') {
      return {
        ok: false,
        code: 'ORGANISATION_DEADLINE_INVALID',
        error: 'deadline_at must be a valid ISO-8601 timestamp.',
      };
    }
    const requestedMax =
      typeof input.max_departments === 'number' && Number.isFinite(input.max_departments)
        ? input.max_departments
        : 3;
    const maxDepartments = Math.min(Math.max(Math.round(requestedMax), 1), 3);
    if (
      input.requested_department_ids !== undefined &&
      !Array.isArray(input.requested_department_ids)
    ) {
      return {
        ok: false,
        code: 'ORGANISATION_DEPARTMENT_INVALID',
        error: 'requested_department_ids must be an array.',
      };
    }
    const requested = Array.isArray(input.requested_department_ids)
      ? input.requested_department_ids
      : [];
    if (
      requested.some(
        (departmentId) =>
          typeof departmentId !== 'string' ||
          !ORGANISATION_DEPARTMENT_IDS.includes(
            departmentId as OrganisationDepartmentId,
          ),
      )
    ) {
      return {
        ok: false,
        code: 'ORGANISATION_DEPARTMENT_INVALID',
        error: 'requested_department_ids contains an unknown department.',
      };
    }
    const requestedProjectId =
      typeof input.project_id === 'string' && input.project_id.trim().length > 0
        ? input.project_id.trim()
        : null;
    let projectId: string | null = null;
    if (requestedProjectId) {
      if (!this.projectResolver) {
        return {
          ok: false,
          code: 'PROJECT_RESOLVER_NOT_CONFIGURED',
          error: 'Project resolution is unavailable.',
        };
      }
      const resolved = this.projectResolver(requestedProjectId, ctx);
      if (!resolved.ok) return resolved;
      projectId = resolved.data.project_id;
    }

    const classification = classifyObjective(objective);
    const departmentIds = [
      ...new Set(
        requested.length > 0 ? requested : classification.department_ids,
      ),
    ].slice(0, maxDepartments) as OrganisationDepartmentId[];

    if (departmentIds.length === 0) {
      return {
        ok: false,
        code: 'ORGANISATION_ROUTE_UNMATCHED',
        error: 'No department matched the objective and no department was requested.',
      };
    }

    const priority = normalizePriority(input.priority);
    const approvalRequired = APPROVAL_PATTERN.test(objective);
    const assignments: OrganisationRouteAssignment[] = [];
    const planBlockers: string[] = [];

    for (const [index, departmentId] of departmentIds.entries()) {
      const department = this.organisation.getDepartment(departmentId);
      if (!department) {
        planBlockers.push(`DEPARTMENT_NOT_FOUND:${departmentId}`);
        continue;
      }
      const chief = this.organisation.getAgent(department.chief_agent_id);
      const blockers: string[] = [];
      if (!chief) {
        blockers.push('CHIEF_NOT_FOUND');
      } else if (this.executionCheck) {
        const check = this.executionCheck(chief);
        if (!check.ready) blockers.push(...check.blockers);
      } else {
        blockers.push('EXECUTION_BRIDGE_NOT_CONFIGURED');
      }
      const executionReady = blockers.length === 0;
      if (!executionReady) {
        planBlockers.push(
          ...blockers.map((blocker) => `${departmentId}:${blocker}`),
        );
      }
      assignments.push({
        assignment_id: `assign_${crypto.randomUUID()}`,
        department_id: departmentId,
        chief_agent_id: department.chief_agent_id,
        execution_agent_id: chief?.execution_agent_id ?? null,
        objective,
        status: executionReady ? 'planned' : 'blocked',
        execution_ready: executionReady,
        blockers,
        depends_on: index === 0 ? [] : [assignments[index - 1]!.assignment_id],
        priority,
        deadline_at: deadlineAt,
        acceptance_criteria: [
          'Return a structured department report with evidence references.',
          'State unresolved findings, blockers and owner decisions explicitly.',
          'Do not claim an external effect that was not executed.',
        ],
        approval_checkpoints: approvalRequired
          ? [
              'Owner approval is required before publishing, deployment, payments, destructive changes or credential access.',
            ]
          : [],
      });
    }

    const missionId =
      typeof input.mission_id === 'string' && input.mission_id.trim().length > 0
        ? input.mission_id.trim()
        : null;
    const plan: OrganisationRoutePlanRecord = {
      plan_id: `orgplan_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      project_id: projectId,
      mission_id: missionId,
      objective,
      mission_type: classification.mission_type,
      status: planBlockers.length === 0 ? 'planned' : 'blocked',
      execution_ready:
        assignments.length > 0 && assignments.every((assignment) => assignment.execution_ready),
      assignments,
      blockers: [...new Set(planBlockers)],
      created_at: this.clock().toISOString(),
    };

    const created = this.store.createPlan(plan);
    const audit = this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type:
        created.status === 'planned'
          ? 'organisation.route.planned'
          : 'organisation.route.blocked',
      resource_type: 'mission',
      resource_id: created.mission_id ?? created.plan_id,
      action: 'agent:plan',
      outcome: created.status === 'planned' ? 'success' : 'pending',
      correlation_id: ctx.correlation_id,
      metadata: {
        plan_id: created.plan_id,
        project_id: created.project_id,
        mission_type: created.mission_type,
        departments: created.assignments.map((assignment) => assignment.department_id),
        execution_ready: created.execution_ready,
        blockers: created.blockers,
      },
    });
    if (!audit.ok) {
      return {
        ok: false,
        code: 'AUDIT_STORAGE_FAILURE',
        error: 'Routing plan was stored but audit logging failed.',
      };
    }
    return { ok: true, data: { plan: created } };
  }

  listPlans(
    ctx: OrganisationContext,
    limit = 50,
  ): OrganisationOutcome<{ plans: OrganisationRoutePlanRecord[] }> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may read routing plans.',
      };
    }
    return { ok: true, data: { plans: this.store.listPlans(ctx.owner_id, limit) } };
  }

  getPlan(
    ctx: OrganisationContext,
    planId: string,
  ): OrganisationOutcome<{ plan: OrganisationRoutePlanRecord }> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may read routing plans.',
      };
    }
    const plan = this.store.getPlan(planId, ctx.owner_id);
    if (!plan) {
      return {
        ok: false,
        code: 'ORGANISATION_PLAN_NOT_FOUND',
        error: `Routing plan "${planId}" was not found.`,
      };
    }
    return { ok: true, data: { plan } };
  }
}
