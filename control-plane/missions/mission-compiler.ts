import crypto from 'node:crypto';
import path from 'node:path';

import type { AuditLogger } from '../../core/audit/index.ts';
import { createDefaultLifecycleHookRegistry } from '../../core/hooks/index.ts';
import type { SkillCatalog } from '../skills/index.ts';
import { POLICY_ACTION_CATALOG } from '../../core/policy/index.ts';
import {
  inspectSensitiveData,
  sensitiveDataError,
} from '../../core/privacy/index.ts';
import { getDepartmentAgentDefinition } from '../../agents/index.ts';
import type { DelegationRequest } from '../../agents/index.ts';
import { ToolSelector } from '../../agents/tool-selector.ts';
import type { ContextService } from '../context/context-service.ts';
import type { ContextSelection } from '../context/context-types.ts';
import type { MissionStore } from './mission-store.ts';
import type {
  MissionClarificationAnswer,
  MissionCompileContext,
  MissionCompileInput,
  MissionCompileOutcome,
  MissionContextSnapshot,
  MissionPlan,
  MissionRecord,
  MissionRequirement,
  MissionScheduleRecord,
  MissionStepDefinition,
  MissionStepRecord,
  MissionType,
  MissionWorkspaceFile,
} from './mission-types.ts';

export interface MissionProjectSummary {
  project_id: string;
  name: string;
  slug?: string;
  description: string;
  project_type?: string;
  environment?: string;
  workspace_path?: string;
  status?: string;
}

export interface MissionCompilerOptions {
  store: MissionStore;
  contextService: ContextService;
  toolSelector?: ToolSelector;
  listProjects?: (ctx?: MissionCompileContext) => MissionProjectSummary[];
  resolveProject?: (
    projectId: string,
    ctx: MissionCompileContext,
  ) => MissionProjectSummary | null;
  auditLogger?: AuditLogger | null;
  skillCatalog?: SkillCatalog | null;
  lifecycleHooks?: import('../../core/hooks/index.ts').LifecycleHookRegistry;
  clock?: () => Date;
  maxSteps?: number;
  modelAssistAvailable?: boolean;
  selfKnowledgeContext?: () => string;
}

interface DraftStep extends MissionStepDefinition {
  selected_tools: string[];
  context_entry_ids: string[];
}

const ACTION_VERBS =
  /\b(build|create|make|research|analy[sz]e|improve|fix|launch|design|write|draft|test|monitor|maintain|plan|audit|migrate|optimi[sz]e|prepare|publish|deploy|schedule|review|implement|develop|investigate|compare|summari[sz]e|generate|update|refactor|validate)\b/i;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'our',
  'their', 'about', 'after', 'before', 'should', 'would', 'could', 'must',
  'will', 'have', 'has', 'are', 'was', 'were', 'not', 'but', 'all', 'any',
]);

function words(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function trimText(value: string, max = 500): string {
  return value.length <= max ? value : `${value.slice(0, max)}...`;
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.trim().length > 0)));
}

function normalizePriority(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-100, Math.min(100, Math.round(value)));
}

function normalizeDeadline(value: string | null | undefined): string | null | 'invalid' {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : 'invalid';
}

function normalizeWorkspaceFiles(
  values: MissionWorkspaceFile[] | undefined,
): { files: MissionWorkspaceFile[]; error: string | null } {
  const files: MissionWorkspaceFile[] = [];
  for (const raw of (values ?? []).slice(0, 20)) {
    if (
      typeof raw !== 'object' ||
      raw === null ||
      typeof raw.path !== 'string' ||
      typeof raw.content !== 'string'
    ) {
      return { files: [], error: 'Each workspace file requires string path and content.' };
    }
    const filePath = raw.path.trim();
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(filePath) ||
      filePath.startsWith('/') ||
      filePath.split('/').includes('..')
    ) {
      return { files: [], error: `Workspace file path "${filePath}" is not a safe relative path.` };
    }
    if (raw.content.length > 200_000) {
      return { files: [], error: `Workspace file "${filePath}" exceeds the 200KB limit.` };
    }
    files.push({ path: filePath, content: raw.content });
  }
  return { files, error: null };
}

function normalizeTestCommand(value: string | null | undefined): string | null | 'invalid' {
  if (value === undefined || value === null || value.trim() === '') return null;
  const command = value.trim();
  if (
    command.length > 200 ||
    !/^[A-Za-z0-9 _./:=@+-]+$/.test(command)
  ) {
    return 'invalid';
  }
  return command;
}

function contextSnapshot(selection: ContextSelection): MissionContextSnapshot {
  return {
    entries: selection.entries.map((entry) => ({
      entry_id: entry.entry_id,
      scope: entry.scope,
      title: entry.title,
      content: entry.content,
      sensitivity: entry.sensitivity,
    })),
    total_chars: selection.total_chars,
    truncated: selection.truncated,
  };
}

function detectMissionType(lower: string): MissionType {
  if (/\b(support|ticket|customer|refund|complaint|response)\b/.test(lower)) {
    return 'support';
  }
  if (/\b(security|vulnerab|permission|secret|compliance|audit)\b/.test(lower)) {
    return 'security';
  }
  if (/\b(monitor|maintain|uptime|health|watch|operations|recurring|schedule)\b/.test(lower)) {
    return 'operations';
  }
  if (/\b(website|web app|web-app|landing|site|frontend|ui|ux|interface|page)\b/.test(lower)) {
    return 'website';
  }
  if (/\b(research|market|competitor|survey|evidence|landscape|trend|interview)\b/.test(lower)) {
    return 'research';
  }
  if (/\b(content|copy|blog|post|social|campaign|newsletter|seo|keyword|launch|announce)\b/.test(lower)) {
    return 'content';
  }
  if (/\b(analytics|metrics?|kpis?|dashboards?|reports?|measure|performance)\b/.test(lower)) {
    return 'analytics';
  }
  return 'general';
}

function detectCapabilities(lower: string): string[] {
  const caps: string[] = [];
  if (/\b(research|market|competitor|survey|evidence|landscape|trend|interview)\b/.test(lower)) {
    caps.push('research');
  }
  if (/\b(design|ui|ux|visual|brand|interface|wireframe|accessibility)\b/.test(lower)) {
    caps.push('design');
  }
  if (/\b(code|build|implement|fix|refactor|migrate|api|website|web app|frontend|backend|feature)\b/.test(lower)) {
    caps.push('engineering');
  }
  if (/\b(seo|search|keyword|metadata|organic|traffic)\b/.test(lower)) {
    caps.push('seo');
  }
  if (/\b(content|copy|blog|post|social|campaign|newsletter|launch|announce)\b/.test(lower)) {
    caps.push('content');
  }
  if (/\b(analytics|metrics?|kpis?|dashboards?|reports?|measure|performance|data)\b/.test(lower)) {
    caps.push('analytics');
  }
  if (/\b(security|vulnerab|permission|secret|compliance|audit)\b/.test(lower)) {
    caps.push('security');
  }
  if (/\b(support|ticket|customer|refund|complaint|response)\b/.test(lower)) {
    caps.push('support');
  }
  if (/\b(monitor|maintain|uptime|health|watch|operations)\b/.test(lower)) {
    caps.push('monitoring');
  }
  if (/\b(publish|deploy|production|payment|billing|delete|credential)\b/.test(lower)) {
    caps.push('approval_sensitive');
  }
  return unique(caps);
}

function extractConstraints(instruction: string): string[] {
  const pieces = instruction
    .split(/[\n.;]+/)
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
  const constraints = pieces
    .filter((piece) =>
      /\b(must|should|without|only|budget|deadline|within|avoid|do not|don't|under|no more than|limited to)\b/i.test(
        piece,
      ),
    )
    .map((piece) => trimText(piece, 300));
  constraints.push(
    'Do not publish, deploy to production, spend money, or expose credentials without explicit owner approval.',
  );
  constraints.push('Respect project isolation and do not use another project\'s confidential context.');
  return unique(constraints).slice(0, 8);
}

function detectRecurrence(lower: string): {
  detected: boolean;
  interval_seconds: number | null;
  reason: string;
} {
  const unitMatch = /\b(?:every|each)\s+(\d+)?\s*(minute|hour|day|week|month)s?\b/.exec(lower);
  if (unitMatch) {
    const count = unitMatch[1] ? Math.max(1, Number(unitMatch[1])) : 1;
    const unit = unitMatch[2];
    const multiplier =
      unit === 'minute' ? 60 : unit === 'hour' ? 3600 : unit === 'day' ? 86400 : unit === 'week' ? 604800 : 2_592_000;
    return {
      detected: true,
      interval_seconds: Math.max(10, count * multiplier),
      reason: `Detected recurring instruction: ${unitMatch[0]}.`,
    };
  }
  if (/\b(daily|weekly|monthly|recurring|recurringly)\b/.test(lower)) {
    const interval = /\bdaily\b/.test(lower)
      ? 86400
      : /\bweekly\b/.test(lower)
        ? 604800
        : /\bmonthly\b/.test(lower)
          ? 2_592_000
          : null;
    return {
      detected: true,
      interval_seconds: interval,
      reason: interval
        ? 'Detected a recurring cadence.'
        : 'Recurring work was requested without an explicit cadence.',
    };
  }
  return { detected: false, interval_seconds: null, reason: 'No recurrence detected.' };
}

function resolveProject(
  instruction: string,
  explicitProjectId: string | null,
  projects: MissionProjectSummary[],
): {
  project: MissionProjectSummary | null;
  ambiguous: boolean;
} {
  if (explicitProjectId) {
    const exact = projects.find((project) => project.project_id === explicitProjectId);
    return { project: exact ?? null, ambiguous: false };
  }
  const instructionWords = new Set(words(instruction));
  const scored = projects
    .map((project) => {
      const haystack = `${project.name} ${project.slug ?? ''} ${project.description} ${project.project_type ?? ''}`;
      let score = 0;
      for (const word of words(haystack)) {
        if (instructionWords.has(word)) score += 1;
      }
      return { project, score };
    })
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { project: null, ambiguous: false };
  const top = scored[0];
  const second = scored[1];
  if (top.score >= 2 && (!second || top.score > second.score)) {
    return { project: top.project, ambiguous: false };
  }
  if (scored.length === 1) return { project: scored[0].project, ambiguous: false };
  return { project: null, ambiguous: scored.some((item) => item.score > 0) };
}

function projectStatusBlocker(
  status: string,
): { ok: false; code: string; error: string } | null {
  if (status === 'archived' || status === 'paused' || status === 'completed') {
    return {
      ok: false,
      code: 'PROJECT_NOT_EXECUTABLE',
      error: `Project status "${status}" does not allow new mission compilation.`,
    };
  }
  return null;
}

function parallelGroups(steps: DraftStep[]): string[][] {
  const byKey = new Map(steps.map((step) => [step.key, step]));
  const depth = new Map<string, number>();
  const resolveDepth = (key: string, visiting = new Set<string>()): number => {
    if (depth.has(key)) return depth.get(key)!;
    if (visiting.has(key)) return 0;
    visiting.add(key);
    const step = byKey.get(key);
    if (!step || step.depends_on.length === 0) {
      depth.set(key, 0);
      return 0;
    }
    const value = 1 + Math.max(...step.depends_on.map((dep) => resolveDepth(dep, visiting)));
    depth.set(key, value);
    return value;
  };
  for (const step of steps) resolveDepth(step.key);
  const groups: string[][] = [];
  for (const step of steps) {
    const level = depth.get(step.key) ?? 0;
    groups[level] = [...(groups[level] ?? []), step.key];
  }
  return groups.filter((group) => group.length > 0);
}

export class MissionCompiler {
  private readonly store: MissionStore;
  private readonly contextService: ContextService;
  private readonly toolSelector: ToolSelector;
  private readonly listProjects: (ctx?: MissionCompileContext) => MissionProjectSummary[];
  private readonly resolveProjectById: MissionCompilerOptions['resolveProject'];
  private readonly auditLogger: AuditLogger | null;
  private readonly skillCatalog: SkillCatalog | null;
  private readonly lifecycleHooks: import('../../core/hooks/index.ts').LifecycleHookRegistry;
  private readonly clock: () => Date;
  private readonly maxSteps: number;
  private readonly modelAssistAvailable: boolean;
  private readonly selfKnowledgeContext?: () => string;

  constructor(options: MissionCompilerOptions) {
    this.store = options.store;
    this.contextService = options.contextService;
    this.toolSelector = options.toolSelector ?? new ToolSelector();
    this.listProjects = options.listProjects ?? (() => []);
    this.resolveProjectById = options.resolveProject;
    this.auditLogger = options.auditLogger ?? null;
    this.skillCatalog = options.skillCatalog ?? null;
    this.lifecycleHooks =
      options.lifecycleHooks ?? createDefaultLifecycleHookRegistry();
    this.clock = options.clock ?? (() => new Date());
    this.maxSteps = Math.max(1, Math.min(12, options.maxSteps ?? 8));
    this.modelAssistAvailable = options.modelAssistAvailable === true;
    this.selfKnowledgeContext = options.selfKnowledgeContext;
  }

  compile(
    input: MissionCompileInput,
    ctx: MissionCompileContext,
  ): MissionCompileOutcome {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated human owner may compile missions.',
      };
    }
    const instruction = (input.instruction ?? '').trim();
    if (instruction.length < 8 || instruction.length > 8000) {
      return {
        ok: false,
        code: 'INVALID_MISSION_INSTRUCTION',
        error: 'Mission instruction must be 8-8,000 characters.',
      };
    }
    const privacy = inspectSensitiveData(instruction);
    if (privacy.blocked) {
      return {
        ok: false,
        code: 'SENSITIVE_DATA_BLOCKED',
        error: sensitiveDataError(privacy.categories),
      };
    }
    const priority = normalizePriority(input.priority);
    const deadlineAt = normalizeDeadline(input.deadline_at);
    if (deadlineAt === 'invalid') {
      return {
        ok: false,
        code: 'INVALID_MISSION_DEADLINE',
        error: 'deadline_at must be a valid ISO-8601 timestamp.',
      };
    }
    const workspace = normalizeWorkspaceFiles(input.workspace_files);
    if (workspace.error) {
      return {
        ok: false,
        code: 'INVALID_WORKSPACE_INPUT',
        error: workspace.error,
      };
    }
    const testCommand = normalizeTestCommand(input.test_command);
    if (testCommand === 'invalid') {
      return {
        ok: false,
        code: 'INVALID_TEST_COMMAND',
        error: 'test_command may contain only letters, numbers, spaces, and safe path characters.',
      };
    }

    const compileHook = this.lifecycleHooks.evaluate({
      point: 'pre_mission_compile',
      actorId: ctx.actor.id,
      payload: { instruction, project_id: input.project_id ?? null },
    });
    if (!compileHook.allow) {
      return {
        ok: false,
        code: 'ECC_PRE_MISSION_COMPILE_BLOCKED',
        error: compileHook.reason ?? 'Blocked by pre_mission_compile lifecycle hook.',
      };
    }

    if (input.parent_mission_id) {
      return this.correctMission(input, instruction, ctx);
    }

    const idempotencyKey =
      input.idempotency_key?.trim() || this.deriveIdempotencyKey(input, instruction);
    const idempotencyHash = this.hashMissionRequest(input, instruction);
    const existing = this.store.getMissionByIdempotencyKey(
      ctx.actor.id,
      idempotencyKey,
    );
    if (existing) {
      if (
        existing.idempotency_hash &&
        existing.idempotency_hash !== idempotencyHash
      ) {
        return {
          ok: false,
          code: 'IDEMPOTENCY_KEY_REUSED',
          error: `Idempotency key "${idempotencyKey}" was already used for a different mission request.`,
        };
      }
      return {
        ok: true,
        mission: existing,
        steps: this.store.getMissionSteps(existing.mission_id),
        duplicate: true,
        clarification_questions: existing.clarification_questions,
        schedule: null,
      };
    }

    const nowIso = this.clock().toISOString();
    const missionId = `mission_${crypto.randomUUID()}`;
    const projects = this.listProjects(ctx).filter(
      (candidate) => !candidate.status || projectStatusBlocker(candidate.status) === null,
    );
    const explicitProject = input.project_id
      ? (this.resolveProjectById?.(input.project_id, ctx) ??
        projects.find((candidate) => candidate.project_id === input.project_id) ??
        null)
      : null;
    if (input.project_id && !explicitProject) {
      return {
        ok: false,
        code: 'PROJECT_NOT_FOUND',
        error: `Project "${input.project_id}" was not found for this owner.`,
      };
    }
    if (explicitProject?.status) {
      const blocked = projectStatusBlocker(explicitProject.status);
      if (blocked) return blocked;
    }
    const resolved = explicitProject
      ? { project: explicitProject, ambiguous: false }
      : resolveProject(instruction, null, projects);
    const project = resolved.project;
    const lower = instruction.toLowerCase();
    const missionType = detectMissionType(lower);
    const capabilities = detectCapabilities(lower);
    const constraints = extractConstraints(instruction);
    const recurrence = detectRecurrence(lower);
    const questions: string[] = [];

    if (instruction.length < 20) {
      questions.push(
        'What concrete outcome should TEJAURA deliver, and what evidence should prove it is complete?',
      );
    }
    if (!ACTION_VERBS.test(instruction) && capabilities.length === 0) {
      questions.push(
        'Which action should TEJAURA take: research, design, build, analyze, review, or operate?',
      );
    }
    if (
      !input.correction_mode &&
      /\b(it|this|that|something|stuff|things)\b/i.test(instruction) &&
      !project &&
      !input.conversation_id
    ) {
      questions.push('Which project, product, or prior mission does "it" refer to?');
    }
    if (
      /\b(publish|deploy|production)\b/i.test(instruction) &&
      !/\b(website|site|app|service|api|project|content|post|page|release)\b/i.test(instruction)
    ) {
      questions.push('What exactly should be published or deployed, and to which target?');
    }
    if (recurrence.detected && recurrence.interval_seconds === null) {
      questions.push('How often should this recurring mission run?');
    }
    if (resolved.ambiguous) {
      questions.push(
        'Which managed project should this mission use? Multiple projects matched the instruction.',
      );
    }

    const contextSelection = this.contextService.retrieve(
      { actor: ctx.actor, owner_id: ctx.actor.id, correlation_id: ctx.correlation_id },
      {
        query: instruction,
        project_id: project?.project_id ?? input.project_id ?? null,
        conversation_id: input.conversation_id ?? null,
        limit: 8,
        max_chars: 6_000,
      },
    );
    const lessonSelection = this.contextService.retrieve(
      { actor: ctx.actor, owner_id: ctx.actor.id, correlation_id: ctx.correlation_id },
      {
        query: instruction,
        project_id: project?.project_id ?? input.project_id ?? null,
        scopes: ['lesson'],
        limit: 4,
        max_chars: 2_000,
      },
    );
    const selfKnowledgeText = this.selfKnowledgeContext?.().trim() ?? '';
    const selfKnowledgeEntryId = 'self_context_owner_identity';
    const selfKnowledgeEntry = selfKnowledgeText
      ? {
          entry_id: selfKnowledgeEntryId,
          owner_id: ctx.actor.id,
          scope: 'company' as const,
          project_id: null,
          mission_id: null,
          conversation_id: null,
          agent_id: null,
          title: 'Owner-controlled system identity and constitution',
          content: selfKnowledgeText,
          tags: ['identity', 'constitution', 'governance', 'self-knowledge'],
          sensitivity: 'internal' as const,
          source: 'self_knowledge.active_documents',
          source_reference: 'self_identity_documents:active',
          authority: 'owner_confirmed' as const,
          confidence: 1,
          memory_category: 'rules' as const,
          verification_status: 'confirmed' as const,
          superseded_by: null,
          expires_at: null,
          version: 1,
          created_at: this.clock().toISOString(),
          updated_at: this.clock().toISOString(),
        }
      : null;
    const planningEntries = [
      ...(selfKnowledgeEntry ? [selfKnowledgeEntry] : []),
      ...lessonSelection.entries,
      ...contextSelection.entries.filter(
        (entry) =>
          entry.entry_id !== selfKnowledgeEntryId &&
          !lessonSelection.entries.some((lesson) => lesson.entry_id === entry.entry_id),
      ),
    ];
    const planningSelection: ContextSelection = {
      ...contextSelection,
      entries: planningEntries,
      total_chars: planningEntries.reduce((total, entry) => total + entry.content.length, 0),
      truncated: contextSelection.truncated || lessonSelection.truncated,
    };

    const requirements: MissionRequirement[] = [];
    const steps: DraftStep[] = [];
    const toolErrors: string[] = [];
    const contextById = new Map<string, (typeof planningSelection.entries)[number]>(
      planningSelection.entries.map((entry) => [entry.entry_id, entry]),
    );
    const projectContext = project
      ? {
          project_id: project.project_id,
          project_name: project.name,
          project_type: project.project_type ?? null,
          workspace_path: project.workspace_path ?? null,
          description: project.description,
        }
      : {};

    const addStep = (params: {
      key: string;
      agentId: string;
      action: string;
      title: string;
      description: string;
      expectedOutput: string;
      acceptanceCriteria: string[];
      dependsOn?: string[];
      approvalCheckpoint?: boolean;
    }): boolean => {
      if (steps.length >= this.maxSteps - (params.key === 'qa' ? 0 : 1)) return false;
      const definition = getDepartmentAgentDefinition(params.agentId);
      if (!definition) {
        toolErrors.push(`Unknown agent "${params.agentId}".`);
        return false;
      }
      const tools = this.toolSelector.selectForStep({
        agentId: params.agentId,
        action: params.action,
        requiredCapabilities: capabilities,
      });
      if (!tools.ok) {
        toolErrors.push(`${params.key}: ${tools.error}`);
        return false;
      }
      const stepContext = this.contextService.retrieve(
        { actor: ctx.actor, owner_id: ctx.actor.id, correlation_id: ctx.correlation_id },
        {
          query: `${instruction} ${params.title}`,
          project_id: project?.project_id ?? input.project_id ?? null,
          conversation_id: input.conversation_id ?? null,
          limit: 3,
          max_chars: 2_000,
        },
      );
      const actionDefinition = POLICY_ACTION_CATALOG[params.action];
      for (const entry of stepContext.entries) contextById.set(entry.entry_id, entry);
      steps.push({
        key: params.key,
        sequence: steps.length + 1,
        title: params.title,
        description: params.description,
        department: definition.department,
        agent_id: definition.id,
        action: params.action,
        depends_on: params.dependsOn ?? [],
        parallelizable: (params.dependsOn ?? []).length === 0,
        expected_output: params.expectedOutput,
        acceptance_criteria: params.acceptanceCriteria,
        required_permissions: unique([
          actionDefinition?.required_scope ?? definition.scopes[0] ?? 'agent:plan',
          ...definition.scopes,
        ]),
        approval_checkpoint: params.approvalCheckpoint === true,
        selected_tools: tools.tools.map((tool) => tool.id),
        context_entry_ids: unique([
          ...(selfKnowledgeEntry ? [selfKnowledgeEntryId] : []),
          ...lessonSelection.entries.map((entry) => entry.entry_id),
          ...stepContext.entries.map((entry) => entry.entry_id),
        ]),
      });
      requirements.push({
        id: `req_${params.key}`,
        description: params.description,
        kind: params.key === 'qa' ? 'quality' : params.key === 'research' ? 'evidence' : 'functional',
        mandatory: params.key !== 'seo' && params.key !== 'content',
      });
      return true;
    };

    const wantsResearch = capabilities.includes('research');
    const wantsDesign = capabilities.includes('design');
    const wantsEngineering = capabilities.includes('engineering');
    const wantsSeo = capabilities.includes('seo');
    const wantsContent = capabilities.includes('content');
    const wantsAnalytics = capabilities.includes('analytics');
    const wantsSecurity = capabilities.includes('security');
    const wantsSupport = capabilities.includes('support');
    const wantsMonitoring = capabilities.includes('monitoring');
    const wantsComparison = /\b(compare|comparison|feasib|criteria|trade-?off|rank)\b/i.test(lower);
    const wantsDeliverable = /\b(save|write|file|deliverable|project plan|structured plan|output)\b/i.test(lower);
    const approvalSensitive = capabilities.includes('approval_sensitive');
    const publishRequested = /\b(publish|launch|announce|public release)\b/i.test(instruction);
    const requiresBackend =
      /\b(api|backend|server|database|db|auth|login|signup|account|admin|crud|checkout|order|subscription)\b/i.test(
        lower,
      );
    const requiresPayments =
      /\b(payment|checkout|subscription|refund|billing|invoice|stripe|razorpay|paypal)\b/i.test(
        lower,
      );
    const workKeys: string[] = [];

    if (missionType === 'research') {
      addStep({
        key: 'research',
        agentId: 'research',
        action: 'agent:research',
        title: 'Collect and synthesize supplied evidence',
        description:
          'Answer the research question using only owner- or upstream-supplied sources, and state evidence gaps explicitly.',
        expectedOutput: 'Research brief with findings, source references, confidence, and gaps.',
        acceptanceCriteria: [
          'Every finding is traceable to a supplied source.',
          'Evidence gaps and limitations are stated.',
          'No external collection or paid API is used.',
        ],
      });
      workKeys.push('research');
      if (
        wantsAnalytics ||
        wantsComparison ||
        /\b(market size|metric|data|quant|statistic)\b/i.test(lower)
      ) {
        addStep({
          key: 'analytics',
          agentId: 'analytics',
          action: 'agent:analyze',
          title: 'Define success metrics and baseline',
          description: 'Define measurable metrics and analyze any supplied quantitative context.',
          expectedOutput: 'Analytics baseline with metrics, anomalies, and limitations.',
          acceptanceCriteria: [
            'Metrics are explicit and measurable.',
            'Limitations of supplied data are stated.',
          ],
          dependsOn: [...workKeys],
        });
        workKeys.push('analytics');
      }
      if (wantsDeliverable) {
        addStep({
          key: 'deliverable',
          agentId: 'engineering',
          action: 'agent:write_file',
          title: 'Write the structured project plan',
          description:
            'Write the strongest candidate project plan to the owner-designated output directory and verify the file by reading it back.',
          expectedOutput: 'A real structured project plan file with path, SHA-256, and read-back evidence.',
          acceptanceCriteria: [
            'The deliverable is written only inside the designated output directory.',
            'The written file is read back and its SHA-256 is recorded.',
            'The plan is based on the completed research and analysis outputs.',
          ],
          dependsOn: [...workKeys],
        });
        workKeys.push('deliverable');
      }
    } else if (missionType === 'website') {
      addStep({
        key: 'design',
        agentId: 'design',
        action: 'agent:design',
        title: 'Prepare implementation-ready UI/UX specification',
        description:
          'Produce a component inventory, interaction guidance, and accessibility checklist for the requested change.',
        expectedOutput: 'UI/UX specification with components and accessibility requirements.',
        acceptanceCriteria: [
          'Specification is implementation-ready.',
          'Accessibility requirements are explicit.',
        ],
      });
      workKeys.push('design');
      addStep({
        key: 'engineering',
        agentId: 'engineering',
        action: 'agent:write_code',
        title: 'Implement the website change',
        description:
          'Inspect the authorized workspace, implement bounded changes, and run allowlisted tests in the sandbox.',
        expectedOutput: 'Changed files, implementation summary, and executed test evidence.',
        acceptanceCriteria: [
          'Changes are limited to the authorized workspace.',
          'Executed test evidence is returned.',
          'No secrets or production deployment are introduced.',
        ],
        dependsOn: ['design'],
      });
      workKeys.push('engineering');
      if (requiresBackend) {
        addStep({
          key: 'backend',
          agentId: 'engineering',
          action: 'agent:write_code',
          title: 'Implement the backend and data layer',
          description:
            'Implement the required API, business logic, authentication, validation, error handling, and database changes in the sandbox.',
          expectedOutput: 'Backend implementation summary, API contract notes, migrations, and executed test evidence.',
          acceptanceCriteria: [
            'Required API contracts and business rules are implemented.',
            'Authentication and authorization are enforced server-side.',
            'Input validation and error handling are covered by tests.',
            'Database changes are reversible and tested.',
            'No secrets or production deployment are introduced.',
          ],
          dependsOn: ['engineering'],
        });
        workKeys.push('backend');
      }
      if (requiresPayments) {
        addStep({
          key: 'payment',
          agentId: 'engineering',
          action: 'agent:write_code',
          title: 'Implement and verify the payment workflow',
          description:
            'Implement order and transaction states, provider confirmation, webhook verification, idempotency, duplicate-event protection, refund/cancel handling, and reconciliation evidence.',
          expectedOutput: 'Payment workflow implementation and executed payment edge-case evidence.',
          acceptanceCriteria: [
            'Payment success is recorded only after trusted provider confirmation.',
            'Webhook signatures are verified.',
            'Duplicate events cannot create duplicate orders or payments.',
            'Failed, pending, cancelled, and refunded states are tested.',
            'Sensitive payment data is not stored unnecessarily.',
          ],
          dependsOn: requiresBackend ? ['backend'] : ['engineering'],
        });
        workKeys.push('payment');
      }
      if (wantsSeo) {
        addStep({
          key: 'seo',
          agentId: 'seo',
          action: 'agent:seo_analyze',
          title: 'Prepare SEO requirements',
          description: 'Produce keyword clusters, metadata requirements, and content briefs.',
          expectedOutput: 'SEO strategy and metadata requirements.',
          acceptanceCriteria: ['Recommendations are specific to the project context.'],
          dependsOn: ['design'],
        });
        workKeys.push('seo');
      }
      if (wantsContent) {
        addStep({
          key: 'content',
          agentId: 'content_social',
          action: 'agent:draft_content',
          title: 'Prepare draft website content',
          description:
            'Draft launch or page copy. Do not publish; public release requires owner approval.',
          expectedOutput: 'Draft content package marked draft_only or approval_required.',
          acceptanceCriteria: [
            'No external publish is executed.',
            'Publishing requires separate owner approval.',
          ],
          dependsOn: wantsSeo ? ['seo'] : ['design'],
          approvalCheckpoint: publishRequested,
        });
        workKeys.push('content');
      }
      if (wantsSecurity) {
        addStep({
          key: 'security',
          agentId: 'security',
          action: 'agent:security_review',
          title: 'Review security and secret exposure',
          description: 'Review design and implementation outputs for security risks.',
          expectedOutput: 'Security review with findings and remediation recommendations.',
          acceptanceCriteria: ['No unresolved critical findings.'],
          dependsOn: requiresPayments
            ? ['payment']
            : requiresBackend
              ? ['backend']
              : ['engineering'],
        });
        workKeys.push('security');
      }
    } else if (missionType === 'content') {
      if (wantsSeo || /\bseo|search|keyword\b/i.test(lower)) {
        addStep({
          key: 'seo',
          agentId: 'seo',
          action: 'agent:seo_analyze',
          title: 'Prepare SEO and content briefs',
          description: 'Build keyword clusters, intent maps, and content briefs.',
          expectedOutput: 'SEO strategy and content briefs.',
          acceptanceCriteria: ['Briefs are specific and evidence-aware.'],
        });
        workKeys.push('seo');
      }
      addStep({
        key: 'content',
        agentId: 'content_social',
        action: 'agent:draft_content',
        title: 'Draft the content package',
        description:
          'Draft the requested content and platform adaptations without publishing externally.',
        expectedOutput: 'Draft content package with publication status.',
        acceptanceCriteria: [
          'Drafts are clearly marked as unpublished.',
          'Any public release requires owner approval.',
        ],
        dependsOn: wantsSeo ? ['seo'] : [],
        approvalCheckpoint: publishRequested,
      });
      workKeys.push('content');
    } else if (missionType === 'support') {
      addStep({
        key: 'support',
        agentId: 'customer_support',
        action: 'agent:support_draft',
        title: 'Triage the customer request',
        description:
          'Draft a response without sending it, and escalate sensitive or uncertain cases.',
        expectedOutput: 'Support triage, draft response, and privacy controls.',
        acceptanceCriteria: [
          'No external message is sent.',
          'Sensitive cases are escalated to the owner.',
        ],
      });
      workKeys.push('support');
    } else if (missionType === 'security') {
      addStep({
        key: 'security',
        agentId: 'security',
        action: 'agent:security_review',
        title: 'Perform the security review',
        description:
          'Review supplied code, configuration, and architecture for security risks without changing controls.',
        expectedOutput: 'Security review with severity-ranked findings.',
        acceptanceCriteria: [
          'Findings include severity and remediation guidance.',
          'No security control is weakened by the review.',
        ],
      });
      workKeys.push('security');
    } else if (missionType === 'operations') {
      addStep({
        key: 'analytics',
        agentId: 'analytics',
        action: 'agent:analyze',
        title: 'Establish operational baseline',
        description: 'Analyze supplied operational metrics and identify anomalies.',
        expectedOutput: 'Operational baseline with anomalies and recommendations.',
        acceptanceCriteria: ['Limitations are stated and anomalies are evidence-based.'],
      });
      workKeys.push('analytics');
      if (wantsMonitoring) {
        addStep({
          key: 'monitor',
          agentId: 'analytics',
          action: 'agent:monitor',
          title: 'Run operational health scan',
          description:
            'Inspect task, agent, and worker health and raise non-mutating alerts.',
          expectedOutput: 'Health scan with alerts and current blockers.',
          acceptanceCriteria: ['Alerts are evidence-based and non-mutating.'],
          dependsOn: ['analytics'],
        });
        workKeys.push('monitor');
      }
    } else {
      addStep({
        key: 'analytics',
        agentId: 'analytics',
        action: 'agent:analyze',
        title: 'Analyze the objective and define a baseline',
        description:
          'Structure the objective, identify measurable outcomes, and analyze supplied context.',
        expectedOutput: 'Analysis with measurable outcomes, risks, and limitations.',
        acceptanceCriteria: ['Outcomes are measurable and limitations are explicit.'],
      });
      workKeys.push('analytics');
      if (wantsResearch) {
        addStep({
          key: 'research',
          agentId: 'research',
          action: 'agent:research',
          title: 'Collect supplied evidence',
          description: 'Synthesize supplied evidence and identify gaps.',
          expectedOutput: 'Evidence brief with gaps.',
          acceptanceCriteria: ['Findings are traceable to supplied sources.'],
        });
        workKeys.push('research');
      }
    }

    if (steps.length > 0) {
      const qaDeps = unique(
        workKeys.filter((key) => steps.some((step) => step.key === key)),
      );
      addStep({
        key: 'qa',
        agentId: 'qa_reviewer',
        action: 'agent:review',
        title: 'Independently verify the mission output',
        description:
          'Review all department outputs against the acceptance criteria. The producing agent cannot be the sole reviewer.',
        expectedOutput: 'Independent QA verdict with findings and acceptance-criteria evidence.',
        acceptanceCriteria: [
          'Every acceptance criterion is checked against evidence.',
          'Unsupported completion claims are rejected.',
          'Critical or high findings block mission completion.',
        ],
        dependsOn: qaDeps,
      });
      workKeys.push('qa');
    }

    if (steps.length === 0 || toolErrors.length > 0) {
      return {
        ok: false,
        code: 'MISSION_PLAN_FAILED',
        error:
          toolErrors.length > 0
            ? `Mission planning could not select permitted tools: ${toolErrors.slice(0, 4).join('; ')}`
            : 'Mission planning produced no executable steps.',
      };
    }

    const qaStep = steps.find((step) => step.key === 'qa');
    const approvalCheckpoints: string[] = [];
    if (approvalSensitive) {
      approvalCheckpoints.push(
        'Owner approval is required before public publishing, production deployment, payments, destructive changes, or credential access.',
      );
    }
    if (qaStep) {
      approvalCheckpoints.push('QA must independently verify acceptance criteria before completion.');
    }

    const expectedOutputs = unique(steps.map((step) => step.expected_output));
    const acceptanceCriteria = unique([
      ...steps.flatMap((step) => step.acceptance_criteria),
      'All mission steps reach a terminal state with recorded evidence.',
      'No step claims an external effect that was not actually executed.',
      'Mission result includes blockers, limitations, and owner action items.',
    ]);

    const plan: MissionPlan = {
      objective: instruction,
      project_id: project?.project_id ?? input.project_id ?? null,
      project_name: project?.name ?? null,
      mission_type: missionType,
      priority,
      deadline_at: deadlineAt,
      budget: {
        max_cost_usd: 0,
        paid_api_allowed: false,
        max_steps: this.maxSteps,
        max_parallel_tasks: 4,
      },
      workspace_file_count: workspace.files.length,
      test_command: testCommand,
      requirements,
      constraints,
      required_capabilities: capabilities,
      available_agents: unique(steps.map((step) => step.agent_id)),
      selected_tools: unique(steps.flatMap((step) => step.selected_tools)),
      dependencies: steps.map((step) => ({
        step_key: step.key,
        depends_on: step.depends_on,
      })),
      execution_steps: steps.map((step) => ({ ...step })),
      parallel_groups: parallelGroups(steps),
      expected_outputs: expectedOutputs,
      acceptance_criteria: acceptanceCriteria,
      required_permissions: unique(steps.flatMap((step) => step.required_permissions)),
      approval_checkpoints: approvalCheckpoints,
      assumptions: [
        'Execution uses only registered local or owner-controlled capabilities.',
        'Paid third-party AI APIs remain disabled.',
        'Missing evidence is reported instead of invented.',
      ],
      context_snapshot: contextSnapshot(planningSelection),
      delegation_requests: [],
      recurrence,
    };

    const status = questions.length > 0 ? 'needs_clarification' : 'compiled';
    const confidence =
      questions.length > 0
        ? 0.3
        : capabilities.length === 0
          ? 0.6
          : project
            ? 0.9
            : 0.75;

    const stepRecords: MissionStepRecord[] = steps.map((step) => ({
      ...step,
      step_id: `mstep_${crypto.randomUUID()}`,
      mission_id: missionId,
      status: 'planned',
      delegation_task_id: null,
      orchestration_task_id: null,
      result: null,
      error: null,
      started_at: null,
      finished_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    }));

    plan.delegation_requests = stepRecords.map((step) =>
      this.toDelegationRequest(
        step,
        instruction,
        constraints,
        projectContext,
        contextById,
        publishRequested,
        {
          priority,
          deadline_at: deadlineAt,
          workspace_files: workspace.files,
          research_sources: (input.research_sources ?? []).slice(0, 20),
          test_command: testCommand,
          live_test: input.live_test === true,
          use_local_model: input.use_local_model === true,
          engineering_model: input.engineering_model === true,
        },
      ),
    );
    if (this.skillCatalog) {
      plan.delegation_requests = plan.delegation_requests.map((request) => ({
        ...request,
        input: {
          ...request.input,
          available_skills: this.skillCatalog!.listForAgent(ctx.actor.id, request.target_agent_id),
        },
      }));
    }

    const mission: MissionRecord = {
      mission_id: missionId,
      owner_id: ctx.actor.id,
      parent_mission_id: null,
      project_id: project?.project_id ?? input.project_id ?? null,
      delegation_project_id: null,
      objective: instruction,
      instruction,
      mission_type: missionType,
      status,
      confidence,
      environment: input.environment ?? (project?.environment as MissionRecord['environment']) ?? 'local',
      autonomy_level: input.autonomy_level ?? 'L2',
      plan,
      clarification_questions: questions,
      assumptions: plan.assumptions,
      required_capabilities: plan.required_capabilities,
      required_permissions: plan.required_permissions,
      approval_checkpoints: plan.approval_checkpoints,
      acceptance_criteria: plan.acceptance_criteria,
      expected_outputs: plan.expected_outputs,
      context_snapshot: plan.context_snapshot,
      result: null,
      error: null,
      checkpoint:
        input.require_plan_approval === true ||
        input.use_local_model === true ||
        input.live_test === true ||
        input.engineering_model === true
          ? {
              ...(input.require_plan_approval === true
                ? {
                    plan_approval_required: true,
                    plan_approval: {
                      status: 'pending',
                      required: true,
                      approved_at: null,
                      approved_by: null,
                      rejected_at: null,
                      rejected_by: null,
                      rejection_reason: null,
                      plan_hash: null,
                      mission_version: null,
                    },
                  }
                : {}),
              execution_options: {
                use_local_model: input.use_local_model === true,
                live_test: input.live_test === true,
                engineering_model: input.engineering_model === true,
              },
            }
          : null,
      idempotency_key: idempotencyKey,
      idempotency_hash: idempotencyHash,
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
      compiled_at: status === 'compiled' ? nowIso : null,
      started_at: null,
      finished_at: null,
    };

    const created = this.store.createMission({
      mission,
      steps: stepRecords,
      event: {
        mission_id: missionId,
        event_type: status === 'compiled' ? 'mission.compiled' : 'mission.clarification_required',
        actor_id: ctx.actor.id,
        data: {
          mission_type: missionType,
          step_count: stepRecords.length,
          confidence,
          questions,
          parallel_groups: plan.parallel_groups,
        },
        created_at: nowIso,
      },
    });

    let schedule: MissionScheduleRecord | null = null;
    if (!created.created) {
      if (
        created.mission.idempotency_hash &&
        created.mission.idempotency_hash !== idempotencyHash
      ) {
        return {
          ok: false,
          code: 'IDEMPOTENCY_KEY_REUSED',
          error: `Idempotency key "${idempotencyKey}" was already used for a different mission request.`,
        };
      }
      return {
        ok: true,
        mission: created.mission,
        steps: created.steps,
        duplicate: true,
        clarification_questions: created.mission.clarification_questions,
        schedule: null,
      };
    }

    if (
      input.create_schedule !== false &&
      status === 'compiled' &&
      recurrence.detected &&
      recurrence.interval_seconds !== null
    ) {
      schedule = this.store.createMissionSchedule({
        schedule_id: `msched_${crypto.randomUUID()}`,
        name: `Mission schedule: ${trimText(instruction, 80)}`,
        instruction,
        project_id: mission.project_id,
        interval_seconds: recurrence.interval_seconds,
        next_run_at: new Date(
          this.clock().getTime() + recurrence.interval_seconds * 1000,
        ).toISOString(),
        enabled: true,
        auto_start: true,
        last_mission_id: null,
        last_run_at: null,
        created_by: ctx.actor.id,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }

    this.auditLogger?.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type: 'mission.compiled',
      resource_type: 'mission',
      resource_id: missionId,
      action: 'mission:compile',
      outcome: status === 'compiled' ? 'success' : 'pending',
      correlation_id: ctx.correlation_id,
      metadata: {
        mission_type: missionType,
        step_count: stepRecords.length,
        confidence,
        clarification_required: questions.length > 0,
        project_id: mission.project_id,
        schedule_id: schedule?.schedule_id ?? null,
      },
    });

    return {
      ok: true,
      mission: created.mission,
      steps: created.steps,
      duplicate: false,
      clarification_questions: questions,
      schedule,
    };
  }

  private hashMissionRequest(
    input: MissionCompileInput,
    instruction: string,
  ): string {
    const payload = JSON.stringify({
      instruction,
      project_id: input.project_id ?? null,
      conversation_id: input.conversation_id ?? null,
      environment: input.environment ?? null,
      autonomy_level: input.autonomy_level ?? null,
      deadline_at: input.deadline_at ?? null,
      priority: input.priority ?? null,
      create_schedule: input.create_schedule ?? false,
      workspace_files: input.workspace_files ?? [],
      research_sources: input.research_sources ?? [],
      test_command: input.test_command ?? null,
      live_test: input.live_test === true,
      use_local_model: input.use_local_model === true,
      engineering_model: input.engineering_model === true,
      require_plan_approval: input.require_plan_approval === true,
    });
    return crypto.createHash('sha256').update(payload).digest('hex');
  }

  private deriveIdempotencyKey(
    input: MissionCompileInput,
    instruction: string,
  ): string {
    const windowMs = 5 * 60_000;
    const bucket = Math.floor(this.clock().getTime() / windowMs);
    const hash = this.hashMissionRequest(input, instruction).slice(0, 32);
    return `auto:${bucket}:${hash}`;
  }

  private correctMission(
    input: MissionCompileInput,
    instruction: string,
    ctx: MissionCompileContext,
  ): MissionCompileOutcome {
    const parent = this.store.getMission(input.parent_mission_id!, ctx.actor.id);
    if (!parent) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Parent mission was not found.',
      };
    }
    if (!['needs_clarification', 'compiled'].includes(parent.status)) {
      return {
        ok: false,
        code: 'MISSION_CORRECTION_NOT_ALLOWED',
        error: `Mission corrections are allowed only before execution starts (current status "${parent.status}").`,
      };
    }

    const corrected = this.compile(
      {
        ...input,
        parent_mission_id: null,
        idempotency_key: null,
        instruction: `${parent.instruction}\nCorrection: ${instruction}`,
        project_id: input.project_id ?? parent.project_id,
        correction_mode: true,
        create_schedule: false,
        environment: input.environment ?? parent.environment,
        autonomy_level: input.autonomy_level ?? parent.autonomy_level,
        require_plan_approval:
          input.require_plan_approval ??
          parent.checkpoint?.plan_approval_required === true,
      },
      ctx,
    );
    if (!corrected.ok) return corrected;

    const updated = this.store.updateMission({
      missionId: corrected.mission.mission_id,
      ownerId: ctx.actor.id,
      expectedVersion: corrected.mission.version,
      parentMissionId: parent.mission_id,
      updatedAt: this.clock().toISOString(),
    });
    if (!updated) {
      return {
        ok: false,
        code: 'MISSION_VERSION_CONFLICT',
        error: 'Mission changed while the correction was being applied.',
      };
    }

    const nowIso = this.clock().toISOString();
    this.store.appendMissionEvent({
      mission_id: updated.mission_id,
      event_type: 'mission.corrected_from',
      actor_id: ctx.actor.id,
      data: { parent_mission_id: parent.mission_id, correction: instruction },
      created_at: nowIso,
    });
    this.store.appendMissionEvent({
      mission_id: parent.mission_id,
      event_type: 'mission.corrected_to',
      actor_id: ctx.actor.id,
      data: { corrected_mission_id: updated.mission_id, correction: instruction },
      created_at: nowIso,
    });
    this.auditLogger?.logEvent({
      actor_type: 'owner',
      actor_id: ctx.actor.id,
      event_type: 'mission.corrected',
      resource_type: 'mission',
      resource_id: updated.mission_id,
      action: 'mission:correct',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        parent_mission_id: parent.mission_id,
        version: updated.version,
        status: updated.status,
      },
    });

    return {
      ok: true,
      mission: updated,
      steps: corrected.steps,
      duplicate: false,
      clarification_questions: updated.clarification_questions,
      schedule: corrected.schedule,
    };
  }


  clarifyMission(
    missionId: string,
    answers: MissionClarificationAnswer[],
    ctx: MissionCompileContext,
  ): MissionCompileOutcome {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated human owner may answer mission clarifications.',
      };
    }
    const parent = this.store.getMission(missionId, ctx.actor.id);
    if (!parent) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
      };
    }
    if (!['needs_clarification', 'compiled'].includes(parent.status)) {
      return {
        ok: false,
        code: 'MISSION_CLARIFICATION_NOT_ALLOWED',
        error: `Clarifications are allowed only before execution starts (current status "${parent.status}").`,
      };
    }
    const normalized = answers
      .map((answer) => ({
        question: answer.question.trim(),
        answer: answer.answer.trim(),
      }))
      .filter((answer) => answer.question.length > 0 || answer.answer.length > 0);
    if (normalized.length === 0 || normalized.length > 12) {
      return {
        ok: false,
        code: 'INVALID_MISSION_CLARIFICATION',
        error: 'Provide between 1 and 12 clarification answers.',
      };
    }
    for (const answer of normalized) {
      if (answer.question.length > 500 || answer.answer.length < 1 || answer.answer.length > 2000) {
        return {
          ok: false,
          code: 'INVALID_MISSION_CLARIFICATION',
          error: 'Each answer needs a question under 500 characters and an answer of 1-2,000 characters.',
        };
      }
    }
    const content = [
      'Owner clarification answers:',
      ...normalized.map(
        (answer) => `- Q: ${answer.question || 'Clarification'}\n  A: ${answer.answer}`,
      ),
    ].join('\n');
    if (content.length > 6_000) {
      return {
        ok: false,
        code: 'MISSION_CLARIFICATION_TOO_LARGE',
        error: 'Clarification answers must fit within 6,000 characters.',
      };
    }
    const privacy = inspectSensitiveData(content);
    if (privacy.blocked) {
      return {
        ok: false,
        code: 'SENSITIVE_DATA_BLOCKED',
        error: sensitiveDataError(privacy.categories),
      };
    }

    const parentExecution = isPlainObject(parent.checkpoint?.execution_options)
      ? parent.checkpoint.execution_options
      : {};
    const corrected = this.compile(
      {
        instruction: content,
        parent_mission_id: parent.mission_id,
        project_id: parent.project_id,
        correction_mode: true,
        create_schedule: false,
        environment: parent.environment,
        autonomy_level: parent.autonomy_level,
        require_plan_approval: parent.checkpoint?.plan_approval_required === true,
        use_local_model: parentExecution.use_local_model === true,
        live_test: parentExecution.live_test === true,
        engineering_model: parentExecution.engineering_model === true,
      },
      ctx,
    );
    if (!corrected.ok) return corrected;

    const memory = this.contextService.remember(
      {
        scope: 'mission',
        title: `Owner clarifications for ${parent.mission_id}`.slice(0, 200),
        content,
        tags: ['clarification', 'owner-approved'],
        project_id: corrected.mission.project_id,
        mission_id: corrected.mission.mission_id,
        sensitivity: 'internal',
        source: 'owner:mission_clarification',
        source_reference: `mission:${parent.mission_id}`,
        authority: 'owner_confirmed',
        confidence: 1,
        memory_category: 'project',
        verification_status: 'confirmed',
      },
      {
        actor: ctx.actor,
        owner_id: ctx.actor.id,
        correlation_id: ctx.correlation_id,
      },
    );

    this.store.appendMissionEvent({
      mission_id: corrected.mission.mission_id,
      event_type: 'mission.clarified',
      actor_id: ctx.actor.id,
      data: {
        parent_mission_id: parent.mission_id,
        answer_count: normalized.length,
        memory_entry_id: memory.ok ? memory.entry.entry_id : null,
        memory_error: memory.ok ? null : memory.code,
      },
      created_at: this.clock().toISOString(),
    });

    return corrected;
  }


  private toDelegationRequest(
    step: MissionStepRecord,
    objective: string,
    constraints: string[],
    projectContext: Record<string, unknown>,
    contextById: Map<string, ContextSelection['entries'][number]>,
    publishRequested: boolean,
    execution: {
      priority: number;
      deadline_at: string | null;
      workspace_files: MissionWorkspaceFile[];
      research_sources: Array<{
        source_id: string;
        title: string;
        notes: string;
        url?: string | null;
        truth_class?: string | null;
      }>;
      test_command: string | null;
      live_test: boolean;
      use_local_model: boolean;
      engineering_model: boolean;
    },
  ): DelegationRequest {
    const stepContext = step.context_entry_ids
      .map((entryId) => contextById.get(entryId))
      .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
      .map((entry) => ({
        entry_id: entry.entry_id,
        scope: entry.scope,
        title: entry.title,
        content: entry.content,
        sensitivity: entry.sensitivity,
      }));
    const input: Record<string, unknown> = {
      mission_id: step.mission_id,
      mission_step_id: step.step_id,
      mission_step_key: step.key,
      deliverable: step.expected_output,
      expected_output: step.expected_output,
      objective,
      constraints: [...constraints],
      acceptance_criteria: [...step.acceptance_criteria],
      required_permissions: [...step.required_permissions],
      selected_tools: [...step.selected_tools],
      approval_checkpoint: step.approval_checkpoint,
      context_entries: [...stepContext],
      project_context: { ...projectContext },
      priority: execution.priority,
      deadline_at: execution.deadline_at,
      budget: { max_cost_usd: 0, paid_api_allowed: false },
      live_test: execution.live_test,
    };
    if (
      (execution.live_test || execution.use_local_model) &&
      this.modelAssistAvailable &&
      (step.key === 'research' || step.key === 'analytics' || step.key === 'deliverable')
    ) {
      input.use_model = true;
    }
    if (execution.engineering_model && this.modelAssistAvailable && step.key === 'engineering') {
      input.use_model = true;
    }
    if (step.key === 'deliverable') {
      const workspacePath =
        typeof projectContext.workspace_path === 'string'
          ? projectContext.workspace_path
          : '';
      input.output_root = workspacePath;
      input.output_path = workspacePath
        ? path.join(workspacePath, 'project-plan.json')
        : '';
    }
    if (
      step.key === 'design' &&
      typeof projectContext.workspace_path === 'string' &&
      projectContext.workspace_path.trim().length > 0
    ) {
      input.code_context = true;
    }
    if (step.key === 'research') {
      input.research_question = objective;
      input.sources = [
        ...stepContext.map((entry) => ({
          id: entry.entry_id,
          title: entry.title,
          notes: entry.content,
        })),
        ...execution.research_sources.map((source) => ({
          id: source.source_id,
          title: source.title,
          notes: source.notes,
          url: source.url ?? null,
          truth_class: source.truth_class ?? null,
        })),
      ];
    }
    if (step.key === 'content') {
      input.requested_publish = publishRequested;
    }
    if (step.key === 'engineering') {
      input.code_workspace =
        typeof projectContext.workspace_path === 'string'
          ? projectContext.workspace_path
          : '';
      input.files = execution.workspace_files.map((file) => ({ ...file }));
      if (execution.test_command) input.test_command = execution.test_command;
    }
    if (step.key === 'support') {
      input.customer_query = objective;
    }
    return {
      key: step.key,
      target_agent_id: step.agent_id,
      title: step.title,
      description: step.description,
      action: step.action,
      input,
      depends_on_keys: step.depends_on,
    };
  }
}
