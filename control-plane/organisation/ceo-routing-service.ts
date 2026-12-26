import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import {
  ORGANISATION_DEPARTMENT_IDS,
  type OrganisationAgentRecord,
  type OrganisationCeoAnalysis,
  type OrganisationCeoDepartmentRationale,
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
  matched: OrganisationDepartmentId[];
}

interface NormalizedRouteInput {
  objective: string;
  project_id: string | null;
  mission_id: string | null;
  priority: number;
  deadline_at: string | null;
  requested_department_ids: OrganisationDepartmentId[];
  max_departments: number;
  approval_required: boolean;
}

interface PlanDraft {
  classification: MissionClassification;
  department_ids: OrganisationDepartmentId[];
  dependencies: Map<OrganisationDepartmentId, OrganisationDepartmentId[]>;
  parallel_groups: string[][];
  analysis: OrganisationCeoAnalysis;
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
    pattern: /\b(operations|workflow|project delivery|project management|project operations|business development|partnership|automation|process|delivery)\b/i,
  },
];

// A dependency is added only when both departments are selected. Departments
// without a selected dependency share a parallel group; QA still waits for all.
const DEPENDENCY_RULES: Partial<
  Record<OrganisationDepartmentId, OrganisationDepartmentId[]>
> = {
  design_experience: ['product_innovation'],
  engineering_development: ['design_experience', 'product_innovation'],
  marketing_growth: ['design_experience', 'product_innovation'],
  business_operations: ['intelligence_strategy', 'product_innovation'],
  finance_administration: ['business_operations', 'product_innovation'],
  security_governance: [
    'engineering_development',
    'design_experience',
    'product_innovation',
  ],
  customer_intelligence_support: ['product_innovation', 'engineering_development'],
};

const APPROVAL_PATTERN =
  /\b(publish|deploy|production|payment|pay|spend|credential|secret|delete|destructive|external send)\b/i;
const ACCEPTANCE_PATTERN =
  /\b(acceptance|test|pass|verified|deliverable|report|plan|spec|proof|evidence|done|review)\b/i;
const VAGUE_PATTERN = /\b(improve|better|something|stuff|etc|maybe|somehow)\b/i;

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
      matched: [],
    };
  }
  return {
    mission_type: matches[0]!.mission_type,
    department_ids: [...new Set(matches.map((entry) => entry.department_id))],
    matched: [...new Set(matches.map((entry) => entry.department_id))],
  };
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))];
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

  private normalizeInput(
    ctx: OrganisationContext,
    input: OrganisationRouteInput,
  ): OrganisationOutcome<NormalizedRouteInput> {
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
    const maxDepartments = Math.min(Math.max(Math.round(requestedMax), 1), 6);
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
    const missionId =
      typeof input.mission_id === 'string' && input.mission_id.trim().length > 0
        ? input.mission_id.trim()
        : null;
    return {
      ok: true,
      data: {
        objective,
        project_id: projectId,
        mission_id: missionId,
        priority: normalizePriority(input.priority),
        deadline_at: deadlineAt,
        requested_department_ids: requested as OrganisationDepartmentId[],
        max_departments: maxDepartments,
        approval_required: APPROVAL_PATTERN.test(objective),
      },
    };
  }

  private selectDepartments(
    normalized: NormalizedRouteInput,
    classification: MissionClassification,
  ): OrganisationDepartmentId[] {
    return [
      ...new Set(
        normalized.requested_department_ids.length > 0
          ? normalized.requested_department_ids
          : classification.department_ids,
      ),
    ].slice(0, normalized.max_departments);
  }

  private computeDependencies(selected: OrganisationDepartmentId[]): {
    dependencies: Map<OrganisationDepartmentId, OrganisationDepartmentId[]>;
    parallel_groups: string[][];
  } {
    const selectedSet = new Set(selected);
    const dependencies = new Map<OrganisationDepartmentId, OrganisationDepartmentId[]>();
    for (const departmentId of selected) {
      dependencies.set(
        departmentId,
        (DEPENDENCY_RULES[departmentId] ?? []).filter((dependency) =>
          selectedSet.has(dependency),
        ),
      );
    }
    const depthCache = new Map<OrganisationDepartmentId, number>();
    const depth = (
      departmentId: OrganisationDepartmentId,
      seen: Set<OrganisationDepartmentId>,
    ): number => {
      const cached = depthCache.get(departmentId);
      if (cached !== undefined) return cached;
      if (seen.has(departmentId)) return 0;
      const nextSeen = new Set(seen).add(departmentId);
      const deps = dependencies.get(departmentId) ?? [];
      const value =
        deps.length === 0
          ? 0
          : 1 + Math.max(...deps.map((dependency) => depth(dependency, nextSeen)));
      depthCache.set(departmentId, value);
      return value;
    };
    const byDepth = new Map<number, string[]>();
    for (const departmentId of selected) {
      const value = depth(departmentId, new Set());
      byDepth.set(value, [...(byDepth.get(value) ?? []), departmentId]);
    }
    return {
      dependencies,
      parallel_groups: [...byDepth.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, group]) => group),
    };
  }

  private departmentRationale(
    departmentId: OrganisationDepartmentId,
    chief: OrganisationAgentRecord | null,
    matched: boolean,
  ): OrganisationCeoDepartmentRationale {
    const department = this.organisation.getDepartment(departmentId);
    const check = chief && this.executionCheck ? this.executionCheck(chief) : null;
    return {
      department_id: departmentId,
      rationale: matched
        ? `The objective explicitly matches ${department?.name ?? departmentId} responsibilities.`
        : `The owner explicitly requested ${department?.name ?? departmentId}.`,
      capabilities: chief?.capabilities ?? [],
      chief_agent_id: department?.chief_agent_id ?? chief?.agent_id ?? '',
      chief_ready: check?.ready === true,
      blockers: check
        ? [...check.blockers]
        : this.executionCheck
          ? ['CHIEF_NOT_FOUND']
          : ['EXECUTION_BRIDGE_NOT_CONFIGURED'],
    };
  }

  private buildPlanDraft(
    normalized: NormalizedRouteInput,
    classification: MissionClassification,
  ): OrganisationOutcome<PlanDraft> {
    const departmentIds = this.selectDepartments(normalized, classification);
    if (departmentIds.length === 0) {
      return {
        ok: false,
        code: 'ORGANISATION_ROUTE_UNMATCHED',
        error: 'No department matched the objective and no department was requested.',
      };
    }
    const { dependencies, parallel_groups } = this.computeDependencies(departmentIds);
    const matched = new Set(classification.matched);
    const rationales = departmentIds.map((departmentId) => {
      const department = this.organisation.getDepartment(departmentId);
      const chief = department ? this.organisation.getAgent(department.chief_agent_id) : null;
      return this.departmentRationale(departmentId, chief, matched.has(departmentId));
    });
    const blockers = rationales.flatMap((item) =>
      item.blockers.map((blocker) => `${item.department_id}:${blocker}`),
    );
    const lower = normalized.objective.toLowerCase();
    const questions: string[] = [];
    const missing: string[] = [];
    if (!ACCEPTANCE_PATTERN.test(lower)) {
      missing.push('SUCCESS_CRITERIA');
      questions.push(
        'What does a successful outcome look like, and which acceptance checks must pass?',
      );
    }
    if (
      departmentIds.includes('engineering_development') &&
      !/\b(project|workspace|repository|repo|path)\b/i.test(lower)
    ) {
      missing.push('PROJECT_CONTEXT');
      questions.push('Which canonical project and workspace should engineering use?');
    }
    if (!normalized.deadline_at) {
      missing.push('DEADLINE');
      questions.push('Is there a deadline, or may the CEO schedule the work without one?');
    }
    if (normalized.approval_required) {
      missing.push('OWNER_APPROVAL');
      questions.push(
        'This objective contains a sensitive action. Confirm the owner approval checkpoint before any publish, deploy, payment or destructive change.',
      );
    }
    if (VAGUE_PATTERN.test(lower)) {
      missing.push('OBJECTIVE_SPECIFICITY');
      questions.push('Which specific outcome should change, and how will the owner judge it?');
    }
    const riskFlags: string[] = [];
    if (normalized.approval_required) riskFlags.push('OWNER_APPROVAL_REQUIRED');
    if (departmentIds.includes('security_governance')) riskFlags.push('SECURITY_REVIEW');
    if (departmentIds.includes('engineering_development')) {
      riskFlags.push('SANDBOX_CODE_EXECUTION');
    }
    if (departmentIds.includes('finance_administration')) riskFlags.push('FINANCIAL_CONTROL');
    if (/\b(publish|deploy|send|post|launch)\b/i.test(lower)) {
      riskFlags.push('EXTERNAL_EFFECT');
    }
    const approvalCheckpoints = normalized.approval_required
      ? [
          'Owner approval is required before publishing, deployment, payments, destructive changes or credential access.',
        ]
      : [];
    const maxParallel = Math.max(1, ...parallel_groups.map((group) => group.length));
    const estimatedTasks = departmentIds.length + 3;
    const complexity =
      departmentIds.length >= 4 || riskFlags.includes('OWNER_APPROVAL_REQUIRED')
        ? 'high'
        : departmentIds.length >= 2 || riskFlags.length > 0
          ? 'moderate'
          : 'low';
    const analysis: OrganisationCeoAnalysis = {
      objective: normalized.objective,
      summary: `The CEO will coordinate ${departmentIds.length} department${departmentIds.length === 1 ? '' : 's'} through ${estimatedTasks} bounded tasks, with independent QA before completion.`,
      mission_type: classification.mission_type,
      complexity,
      estimated_agents: departmentIds.length + 2,
      estimated_tasks: estimatedTasks,
      max_parallel_tasks: maxParallel,
      estimated_runtime_minutes: departmentIds.length * 2 + 1,
      budget_usd: 0,
      clarification_required: questions.length > 0,
      clarification_questions: questions.slice(0, 5),
      missing_information: uniqueStrings(missing),
      risk_flags: riskFlags,
      approval_checkpoints: approvalCheckpoints,
      department_rationales: rationales,
      parallel_groups,
      capability_gaps: uniqueStrings(blockers),
    };
    return {
      ok: true,
      data: {
        classification,
        department_ids: departmentIds,
        dependencies,
        parallel_groups,
        analysis,
      },
    };
  }

  analyze(
    ctx: OrganisationContext,
    input: OrganisationRouteInput,
  ): OrganisationOutcome<{
    analysis: OrganisationCeoAnalysis;
    department_ids: string[];
  }> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may analyse an organisation objective.',
      };
    }
    const normalized = this.normalizeInput(ctx, input);
    if (!normalized.ok) return normalized;
    const classification = classifyObjective(normalized.data.objective);
    const draft = this.buildPlanDraft(normalized.data, classification);
    if (!draft.ok) return draft;
    const audit = this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type: 'organisation.objective.analyzed',
      resource_type: 'mission',
      resource_id: normalized.data.mission_id ?? 'objective_analysis',
      action: 'agent:plan',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        mission_type: classification.mission_type,
        departments: draft.data.department_ids,
        complexity: draft.data.analysis.complexity,
        clarification_required: draft.data.analysis.clarification_required,
      },
    });
    if (!audit.ok) {
      return {
        ok: false,
        code: 'AUDIT_STORAGE_FAILURE',
        error: 'Objective analysis aborted because audit logging failed.',
      };
    }
    return {
      ok: true,
      data: {
        analysis: draft.data.analysis,
        department_ids: draft.data.department_ids,
      },
    };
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
    const normalized = this.normalizeInput(ctx, input);
    if (!normalized.ok) return normalized;
    const classification = classifyObjective(normalized.data.objective);
    const draft = this.buildPlanDraft(normalized.data, classification);
    if (!draft.ok) return draft;

    const assignmentIds = new Map<OrganisationDepartmentId, string>();
    for (const departmentId of draft.data.department_ids) {
      assignmentIds.set(departmentId, `assign_${crypto.randomUUID()}`);
    }
    const depthByDepartment = new Map<OrganisationDepartmentId, number>();
    for (const [groupIndex, group] of draft.data.parallel_groups.entries()) {
      for (const departmentId of group) {
        depthByDepartment.set(departmentId as OrganisationDepartmentId, groupIndex);
      }
    }

    const assignments: OrganisationRouteAssignment[] = [];
    const planBlockers: string[] = [];
    for (const departmentId of draft.data.department_ids) {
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
        planBlockers.push(...blockers.map((blocker) => `${departmentId}:${blocker}`));
      }
      const dependencyIds = (draft.data.dependencies.get(departmentId) ?? [])
        .map((dependency) => assignmentIds.get(dependency))
        .filter((assignmentId): assignmentId is string => Boolean(assignmentId));
      assignments.push({
        assignment_id: assignmentIds.get(departmentId)!,
        department_id: departmentId,
        chief_agent_id: department.chief_agent_id,
        execution_agent_id: chief?.execution_agent_id ?? null,
        objective: normalized.data.objective,
        status: executionReady ? 'planned' : 'blocked',
        execution_ready: executionReady,
        blockers,
        depends_on: dependencyIds,
        priority: normalized.data.priority,
        deadline_at: normalized.data.deadline_at,
        acceptance_criteria: [
          'Return a structured department report with evidence references.',
          'State unresolved findings, blockers and owner decisions explicitly.',
          'Do not claim an external effect that was not executed.',
        ],
        approval_checkpoints: draft.data.analysis.approval_checkpoints,
        parallel_group: depthByDepartment.get(departmentId) ?? 0,
        rationale:
          draft.data.analysis.department_rationales.find(
            (item) => item.department_id === departmentId,
          )?.rationale ?? `Selected for ${department.name}.`,
      });
    }

    const plan: OrganisationRoutePlanRecord = {
      plan_id: `orgplan_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      project_id: normalized.data.project_id,
      mission_id: normalized.data.mission_id,
      objective: normalized.data.objective,
      mission_type: classification.mission_type,
      status: planBlockers.length === 0 ? 'planned' : 'blocked',
      execution_ready:
        assignments.length > 0 && assignments.every((assignment) => assignment.execution_ready),
      assignments,
      blockers: [...new Set(planBlockers)],
      analysis: draft.data.analysis,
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
        parallel_groups: created.analysis.parallel_groups,
        clarification_required: created.analysis.clarification_required,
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
