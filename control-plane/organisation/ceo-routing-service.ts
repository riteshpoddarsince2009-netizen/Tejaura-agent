import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import {
  ORGANISATION_DEPARTMENT_IDS,
  type OrganisationAgentRecord,
  type OrganisationCeoAnalysis,
  type OrganisationCeoDepartmentRationale,
  type OrganisationCeoModelAssistance,
  type OrganisationClarificationQuestion,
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
  requested_agent_ids: string[];
  workspace_files: Array<{ path: string; content: string }>;
  test_command: string | null;
  max_departments: number;
  approval_required: boolean;
  require_model: boolean;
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

function toClarificationQuestions(questions: string[]): OrganisationClarificationQuestion[] {
  return uniqueStrings(questions)
    .slice(0, 8)
    .map((question, index) => ({
      question_id: `clar_${index + 1}_${crypto.createHash('sha256').update(question).digest('hex').slice(0, 8)}`,
      question,
      mandatory: true,
      answer: null,
      answered_at: null,
      answered_by: null,
    }));
}

function mergeModelAnalysis(
  base: OrganisationCeoAnalysis,
  result: CeoModelAnalysisResult | null,
): OrganisationCeoAnalysis {
  if (!result) {
    return {
      ...base,
      model_assistance: {
        ...NO_MODEL_ASSISTANCE,
        status: 'not_configured',
        error_code: 'CEO_MODEL_ANALYZER_NOT_CONFIGURED',
      },
    };
  }
  if (!result.ok) {
    return {
      ...base,
      model_assistance: {
        ...NO_MODEL_ASSISTANCE,
        ...result.provenance,
        status:
          result.provenance.status === 'invalid_output'
            ? 'invalid_output'
            : 'unavailable',
        validated: false,
      },
    };
  }
  const questions = uniqueStrings([...base.clarification_questions, ...result.questions]).slice(0, 8);
  const missing = uniqueStrings([
    ...base.missing_information,
    ...result.missing_information,
  ]).slice(0, 12);
  const risks = uniqueStrings([...base.risk_flags, ...result.risk_flags]).slice(0, 12);
  return {
    ...base,
    clarification_required: questions.length > 0,
    clarification_questions: questions,
    missing_information: missing,
    risk_flags: risks,
    model_assistance: {
      ...result.provenance,
      status: 'executed',
      validated: true,
      external_transmission: false,
    },
  };
}

export interface CeoModelAnalysisRequest {
  objective: string;
  mission_type: string;
  department_ids: string[];
  deterministic_summary: string;
  deterministic_questions: string[];
  deterministic_missing_information: string[];
  deterministic_risk_flags: string[];
  answered_clarifications: string[];
}

export interface CeoModelAnalysisResult {
  ok: boolean;
  questions: string[];
  missing_information: string[];
  risk_flags: string[];
  provenance: OrganisationCeoModelAssistance;
}

const NO_MODEL_ASSISTANCE: OrganisationCeoModelAssistance = {
  status: 'not_requested',
  worker_id: null,
  runtime_type: null,
  model_name: null,
  latency_ms: null,
  external_transmission: false,
  validated: false,
  generated_at: null,
  error_code: null,
};

export interface CeoRoutingServiceOptions {
  organisation: OrganisationService;
  store: SqliteOrganisationStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  modelAnalyzer?: (
    request: CeoModelAnalysisRequest,
  ) => Promise<CeoModelAnalysisResult>;
  clarificationContextProvider?: (
    ctx: OrganisationContext,
    projectId: string | null,
    missionId: string | null,
  ) => string[];
  clarificationContextWriter?: (
    plan: OrganisationRoutePlanRecord,
    answers: OrganisationClarificationQuestion[],
    ctx: OrganisationContext,
  ) => OrganisationOutcome<{ entry_ids: string[] }>;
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
  private readonly modelAnalyzer?: CeoRoutingServiceOptions['modelAnalyzer'];
  private readonly clarificationContextProvider?: CeoRoutingServiceOptions['clarificationContextProvider'];
  private readonly clarificationContextWriter?: CeoRoutingServiceOptions['clarificationContextWriter'];

  constructor(options: CeoRoutingServiceOptions) {
    this.organisation = options.organisation;
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.executionCheck = options.executionCheck;
    this.projectResolver = options.projectResolver;
    this.modelAnalyzer = options.modelAnalyzer;
    this.clarificationContextProvider = options.clarificationContextProvider;
    this.clarificationContextWriter = options.clarificationContextWriter;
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
    if (input.requested_agent_ids !== undefined && !Array.isArray(input.requested_agent_ids)) {
      return {
        ok: false,
        code: 'ORGANISATION_AGENT_REQUEST_INVALID',
        error: 'requested_agent_ids must be an array.',
      };
    }
    const requestedAgentIds = Array.isArray(input.requested_agent_ids)
      ? [...new Set(input.requested_agent_ids)]
      : [];
    if (
      requestedAgentIds.some(
        (agentId) => typeof agentId !== 'string' || agentId.trim().length === 0,
      )
    ) {
      return {
        ok: false,
        code: 'ORGANISATION_AGENT_REQUEST_INVALID',
        error: 'requested_agent_ids contains an invalid agent id.',
      };
    }
    if (requestedAgentIds.length > 9) {
      return {
        ok: false,
        code: 'ORGANISATION_AGENT_REQUEST_INVALID',
        error: 'At most 9 requested agents are allowed.',
      };
    }
    if (input.workspace_files !== undefined && !Array.isArray(input.workspace_files)) {
      return {
        ok: false,
        code: 'ORGANISATION_WORKSPACE_FILES_INVALID',
        error: 'workspace_files must be an array.',
      };
    }
    const rawFiles = Array.isArray(input.workspace_files) ? input.workspace_files : [];
    if (rawFiles.length > 20) {
      return {
        ok: false,
        code: 'ORGANISATION_WORKSPACE_FILES_INVALID',
        error: 'At most 20 workspace files are allowed.',
      };
    }
    const workspaceFiles: Array<{ path: string; content: string }> = [];
    for (const file of rawFiles) {
      if (!isPlainObject(file)) {
        return {
          ok: false,
          code: 'ORGANISATION_WORKSPACE_FILES_INVALID',
          error: 'Each workspace file requires string path and content fields.',
        };
      }
      const filePath = typeof file.path === 'string' ? file.path.trim() : '';
      const content = typeof file.content === 'string' ? file.content : '';
      if (
        filePath.length === 0 ||
        filePath.startsWith('/') ||
        filePath.includes('\\') ||
        filePath.split('/').some((part) => part === '..' || part === '' || part === '.') ||
        content.length > 200_000
      ) {
        return {
          ok: false,
          code: 'ORGANISATION_WORKSPACE_FILES_INVALID',
          error: 'Workspace file paths must be safe relative paths and content must be at most 200KB.',
        };
      }
      workspaceFiles.push({ path: filePath, content });
    }
    const testCommand =
      typeof input.test_command === 'string' && input.test_command.trim().length > 0
        ? input.test_command.trim()
        : null;
    if (testCommand && testCommand.length > 500) {
      return {
        ok: false,
        code: 'ORGANISATION_TEST_COMMAND_INVALID',
        error: 'test_command must be at most 500 characters.',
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
        requested_agent_ids: requestedAgentIds as string[],
        workspace_files: workspaceFiles,
        test_command: testCommand,
        max_departments: maxDepartments,
        approval_required: APPROVAL_PATTERN.test(objective),
        require_model: input.require_model === true,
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
      model_assistance: { ...NO_MODEL_ASSISTANCE },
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

  async analyzeWithModel(
    ctx: OrganisationContext,
    input: OrganisationRouteInput,
  ): Promise<
    OrganisationOutcome<{
      analysis: OrganisationCeoAnalysis;
      department_ids: string[];
    }>
  > {
    const base = this.analyze(ctx, input);
    if (!base.ok) return base;
    let result: CeoModelAnalysisResult | null = null;
    if (this.modelAnalyzer) {
      try {
        result = await this.modelAnalyzer({
          objective: input.objective.trim(),
          mission_type: base.data.analysis.mission_type,
          department_ids: base.data.analysis.department_rationales.map(
            (item) => item.department_id,
          ),
          deterministic_summary: base.data.analysis.summary,
          deterministic_questions: base.data.analysis.clarification_questions,
          deterministic_missing_information: base.data.analysis.missing_information,
          deterministic_risk_flags: base.data.analysis.risk_flags,
          answered_clarifications:
            this.clarificationContextProvider?.(
              ctx,
              input.project_id ?? null,
              input.mission_id ?? null,
            ) ?? [],
        });
      } catch {
        result = {
          ok: false,
          questions: [],
          missing_information: [],
          risk_flags: [],
          provenance: {
            ...NO_MODEL_ASSISTANCE,
            status: 'unavailable',
            error_code: 'CEO_MODEL_CALL_FAILED',
          },
        };
      }
    }
    const analysis = mergeModelAnalysis(base.data.analysis, result);
    if (input.require_model === true && analysis.model_assistance.status !== 'executed') {
      return {
        ok: false,
        code: 'CEO_MODEL_EXECUTION_REQUIRED',
        error: `CEO model analysis did not execute: ${analysis.model_assistance.error_code ?? analysis.model_assistance.status}.`,
      };
    }
    return {
      ok: true,
      data: { analysis, department_ids: base.data.department_ids },
    };
  }

  async routeWithModel(
    ctx: OrganisationContext,
    input: OrganisationRouteInput,
  ): Promise<OrganisationOutcome<{ plan: OrganisationRoutePlanRecord }>> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may create an organisation routing plan.',
      };
    }
    const analyzed = await this.analyzeWithModel(ctx, input);
    if (!analyzed.ok) return analyzed;
    const routed = this.route(ctx, input);
    if (!routed.ok) return routed;
    const plan = routed.data.plan;
    const questions = toClarificationQuestions(
      analyzed.data.analysis.clarification_questions,
    );
    const updated = this.store.updatePlan(ctx.owner_id, plan.plan_id, {
      analysis: analyzed.data.analysis,
      clarification_status: analyzed.data.analysis.clarification_required
        ? 'required'
        : 'not_required',
      clarification_questions: questions,
      approval_status: 'pending',
      approved_at: null,
      approved_by: null,
      approval_reason: null,
    });
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type: 'organisation.plan.model_analysis',
      resource_type: 'organisation_plan',
      resource_id: plan.plan_id,
      action: 'agent:plan',
      outcome:
        analyzed.data.analysis.model_assistance.status === 'executed'
          ? 'success'
          : 'pending',
      correlation_id: ctx.correlation_id,
      metadata: {
        plan_id: plan.plan_id,
        model_assistance: analyzed.data.analysis.model_assistance,
        clarification_required: analyzed.data.analysis.clarification_required,
      },
    });
    return { ok: true, data: { plan: updated ?? plan } };
  }

  answerClarifications(
    ctx: OrganisationContext,
    planId: string,
    answers: Array<{ question_id: string; answer: string }>,
  ): OrganisationOutcome<{ plan: OrganisationRoutePlanRecord }> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may answer clarification questions.',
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
    if (plan.clarification_status === 'not_required') {
      return {
        ok: false,
        code: 'ORGANISATION_CLARIFICATION_NOT_REQUIRED',
        error: 'This plan has no mandatory clarification questions.',
      };
    }
    if (!Array.isArray(answers) || answers.length === 0 || answers.length > 12) {
      return {
        ok: false,
        code: 'ORGANISATION_CLARIFICATION_INVALID',
        error: 'Answers must contain 1-12 clarification responses.',
      };
    }
    const byQuestion = new Map(plan.clarification_questions.map((item) => [item.question_id, item]));
    const seen = new Set<string>();
    const nowIso = this.clock().toISOString();
    const answered: OrganisationClarificationQuestion[] = plan.clarification_questions.map(
      (item) => ({ ...item }),
    );
    for (const raw of answers) {
      if (
        !isPlainObject(raw) ||
        typeof raw.question_id !== 'string' ||
        typeof raw.answer !== 'string'
      ) {
        return {
          ok: false,
          code: 'ORGANISATION_CLARIFICATION_INVALID',
          error: 'Each answer needs a question_id and answer string.',
        };
      }
      const question = byQuestion.get(raw.question_id);
      if (!question) {
        return {
          ok: false,
          code: 'ORGANISATION_CLARIFICATION_UNKNOWN_QUESTION',
          error: `Unknown clarification question "${raw.question_id}".`,
        };
      }
      if (seen.has(raw.question_id)) {
        return {
          ok: false,
          code: 'ORGANISATION_CLARIFICATION_DUPLICATE_ANSWER',
          error: `Clarification question "${raw.question_id}" was answered twice.`,
        };
      }
      seen.add(raw.question_id);
      const answer = raw.answer.trim();
      if (answer.length < 2 || answer.length > 1_200) {
        return {
          ok: false,
          code: 'ORGANISATION_CLARIFICATION_ANSWER_INVALID',
          error: 'Each answer must be 2-1,200 characters.',
        };
      }
      const target = answered.find((item) => item.question_id === raw.question_id)!;
      target.answer = answer;
      target.answered_at = nowIso;
      target.answered_by = ctx.actor.id;
    }
    const unanswered = answered.filter((item) => item.mandatory && !item.answer);
    if (unanswered.length > 0) {
      return {
        ok: false,
        code: 'ORGANISATION_CLARIFICATION_ANSWERS_REQUIRED',
        error: `Mandatory clarification remains unanswered: ${unanswered
          .map((item) => item.question_id)
          .join(', ')}.`,
      };
    }
    if (!this.clarificationContextWriter) {
      return {
        ok: false,
        code: 'ORGANISATION_CLARIFICATION_CONTEXT_UNAVAILABLE',
        error: 'Owner-confirmed clarification memory is not configured.',
      };
    }
    const written = this.clarificationContextWriter(plan, answered, ctx);
    if (!written.ok) return written;
    const updated = this.store.updatePlan(ctx.owner_id, planId, {
      clarification_status: 'answered',
      clarification_questions: answered,
      clarification_context_ids: written.data.entry_ids,
      approval_status: 'pending',
      approved_at: null,
      approved_by: null,
      approval_reason: null,
    });
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type: 'organisation.plan.clarifications_answered',
      resource_type: 'organisation_plan',
      resource_id: planId,
      action: 'agent:plan',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        plan_id: planId,
        question_count: answered.length,
        context_entry_ids: written.data.entry_ids,
      },
    });
    return { ok: true, data: { plan: updated ?? plan } };
  }

  approvePlan(
    ctx: OrganisationContext,
    planId: string,
    reason?: string,
  ): OrganisationOutcome<{ plan: OrganisationRoutePlanRecord }> {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'ORGANISATION_OWNER_ONLY',
        error: 'Only the authenticated owner may approve an organisation plan.',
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
    if (plan.status !== 'planned' || !plan.execution_ready) {
      return {
        ok: false,
        code: 'ORGANISATION_PLAN_NOT_READY',
        error: 'The plan is blocked by execution readiness and cannot be approved.',
      };
    }
    if (plan.clarification_status === 'required') {
      return {
        ok: false,
        code: 'ORGANISATION_CLARIFICATION_REQUIRED',
        error: 'Answer all mandatory clarification questions before approving the plan.',
      };
    }
    const trimmed = typeof reason === 'string' ? reason.trim() : '';
    if (trimmed.length > 500) {
      return {
        ok: false,
        code: 'ORGANISATION_APPROVAL_REASON_INVALID',
        error: 'Approval reason must be at most 500 characters.',
      };
    }
    const nowIso = this.clock().toISOString();
    const updated = this.store.updatePlan(ctx.owner_id, planId, {
      approval_status: 'approved',
      approved_at: nowIso,
      approved_by: ctx.actor.id,
      approval_reason: trimmed || 'Owner approved the execution plan after review.',
    });
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type: 'organisation.plan.approved',
      resource_type: 'organisation_plan',
      resource_id: planId,
      action: 'agent:plan',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        plan_id: planId,
        approval_reason: trimmed || null,
        clarification_status: plan.clarification_status,
      },
    });
    return { ok: true, data: { plan: updated ?? plan } };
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

    const requestedAgents = new Map<OrganisationDepartmentId, OrganisationAgentRecord>();
    for (const agentId of normalized.data.requested_agent_ids) {
      const agent = this.organisation.getAgent(agentId);
      if (!agent || agent.is_ceo) {
        return {
          ok: false,
          code: 'ORGANISATION_AGENT_REQUEST_INVALID',
          error: `Unknown requested organisation agent "${agentId}".`,
        };
      }
      if (agent.status === 'retired' || agent.status === 'blocked' || agent.status === 'failed') {
        return {
          ok: false,
          code: 'ORGANISATION_AGENT_REQUEST_BLOCKED',
          error: `Requested agent "${agentId}" is ${agent.status}.`,
        };
      }
      const departmentId = agent.department_id as OrganisationDepartmentId;
      if (!draft.data.department_ids.includes(departmentId)) {
        return {
          ok: false,
          code: 'ORGANISATION_AGENT_DEPARTMENT_REQUIRED',
          error: `Requested agent "${agentId}" belongs to ${departmentId}, which is not selected.`,
        };
      }
      if (requestedAgents.has(departmentId)) {
        return {
          ok: false,
          code: 'ORGANISATION_AGENT_REQUEST_CONFLICT',
          error: `More than one requested agent belongs to ${departmentId}.`,
        };
      }
      if (this.executionCheck) {
        const check = this.executionCheck(agent);
        if (!check.ready) {
          return {
            ok: false,
            code: 'ORGANISATION_AGENT_REQUEST_NOT_READY',
            error: `Requested agent "${agentId}" is not ready: ${check.blockers.join(', ')}.`,
          };
        }
      }
      requestedAgents.set(departmentId, agent);
    }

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
      const requestedAgent = requestedAgents.get(departmentId) ?? null;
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
        requested_executor_agent_id: requestedAgent?.agent_id ?? null,
        workspace_files: normalized.data.workspace_files,
        test_command: normalized.data.test_command ?? undefined,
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
        rationale: requestedAgent
          ? `Owner requested ${requestedAgent.name} (${requestedAgent.agent_id}) for ${department.name}.`
          : (draft.data.analysis.department_rationales.find(
              (item) => item.department_id === departmentId,
            )?.rationale ?? `Selected for ${department.name}.`),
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
      clarification_status: draft.data.analysis.clarification_required
        ? 'required'
        : 'not_required',
      clarification_questions: toClarificationQuestions(
        draft.data.analysis.clarification_questions,
      ),
      clarification_context_ids: [],
      approval_status: 'pending',
      approved_at: null,
      approved_by: null,
      approval_reason: null,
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
