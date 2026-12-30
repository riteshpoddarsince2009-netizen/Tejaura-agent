import crypto from "node:crypto";

import Ajv2020Module from "ajv/dist/2020.js";
import type { AnySchema } from "ajv";

import { getOrganisationAgent, getOrganisationDepartment } from "../../agents/index.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import type {
  AgentRunRecord,
  AgentStepRecord,
  AgentToolGateway,
} from "../agent-loop/agent-loop-types.ts";
import {
  SKILL_CATEGORIES,
  type RunnableSkill,
  type SkillAgentDirectory,
  type SkillAgentProfile,
  type SkillAssertion,
  type SkillAssignmentRecord,
  type SkillAutonomyLevel,
  type SkillBenchmarkRecord,
  type SkillBenchmarkStatus,
  type SkillCatalogEntry,
  type SkillCategory,
  type SkillChangeRecord,
  type SkillCompatibility,
  type SkillLifecycleState,
  type SkillRecord,
  type SkillRiskLevel,
  type SkillRunRecord,
  type SkillStepDefinition,
  type SkillStore,
  type SkillValidationStatus,
  type SkillVersionRecord,
} from "./skill-types.ts";

type Ajv2020Constructor = typeof Ajv2020Module;
const Ajv2020 =
  (Ajv2020Module as unknown as { default?: Ajv2020Constructor }).default ?? Ajv2020Module;

const AUTONOMY_RANK: Record<string, number> = { L0: 0, L1: 1, L2: 2, L3: 3, L4: 4 };
const MAX_STEPS = 20;
const DEFAULT_TIMEOUT_MS = 30_000;

export interface SkillContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
  project_id?: string | null;
  mission_id?: string | null;
  timeout_ms?: number;
  signal?: AbortSignal;
}

export type SkillOutcome<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      code: string;
      error: string;
      approval_id?: string;
      requires_approval?: boolean;
      observations?: Array<Record<string, unknown>>;
      checks?: Array<{ id: string; passed: boolean; detail: string }>;
    };

export interface SkillTraceSource {
  getRun(runId: string, ownerId: string): AgentRunRecord | null;
  listSteps(runId: string): AgentStepRecord[];
}

export interface SkillServiceOptions {
  store: SkillStore;
  tools: AgentToolGateway;
  auditLogger: AuditLogger;
  traceSource?: SkillTraceSource;
  agentDirectory?: SkillAgentDirectory;
  modelAvailability?: (modelId: string) => boolean;
  clock?: () => Date;
}

export interface CreateSkillInput {
  name: string;
  description: string;
  category?: SkillCategory;
  supported_tasks?: string[];
  output_schema?: Record<string, unknown>;
  required_tools?: string[];
  required_models?: string[];
  required_permissions?: string[];
  compatible_agents?: string[];
  compatible_departments?: string[];
  min_autonomy?: SkillAutonomyLevel;
  author?: string;
  source?: string;
  provenance?: Record<string, unknown>;
  risk_level?: SkillRiskLevel;
}

export interface PublishSkillVersionInput {
  input_schema: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
  steps: SkillStepDefinition[];
  assertions: SkillAssertion[];
  compatibility?: SkillCompatibility;
  change_record?: string;
  replay_input?: Record<string, unknown> | null;
  source_run_id?: string | null;
}

export interface SkillBenchmarkCase {
  case_id: string;
  input: Record<string, unknown>;
  expect_success?: boolean;
  assertions?: SkillAssertion[];
}

export interface SkillCatalog {
  listForAgent(ownerId: string, agentId: string): SkillCatalogEntry[];
}

export interface AgentSkillExecutionRequest {
  actor: PolicyActor;
  owner_id: string;
  agent_id: string;
  skill_name: string;
  input: Record<string, unknown>;
  project_id?: string | null;
  mission_id?: string | null;
  correlation_id: string;
  timeout_ms?: number;
  signal?: AbortSignal;
}

export interface SkillExecutionResult {
  ok: boolean;
  code?: string;
  error?: string;
  approval_id?: string;
  requires_approval?: boolean;
  observations?: Array<Record<string, unknown>>;
  run?: SkillRunRecord;
}

function defaultAgentDirectory(): SkillAgentDirectory {
  return {
    getAgent(agentId: string): SkillAgentProfile | null {
      const agent = getOrganisationAgent(agentId);
      if (!agent) return null;
      return {
        agent_id: agent.agent_id,
        department_id: agent.department_id,
        capabilities: [...agent.capabilities],
        tool_ids: [...(agent.tool_ids ?? [])],
        permission_ceiling: [...agent.permission_ceiling],
        max_autonomy: agent.max_autonomy,
        status: agent.status,
      };
    },
    getDepartment(departmentId: string) {
      const department = getOrganisationDepartment(departmentId);
      return department ? { department_id: department.department_id } : null;
    },
  };
}

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter((value) => value.trim().length > 0)));
}

function normalizeStringArray(
  value: unknown,
  field: string,
  max = 50,
): { ok: true; value: string[] } | { ok: false; code: string; error: string } {
  if (value === undefined) return { ok: true, value: [] };
  if (!Array.isArray(value) || value.length > max) {
    return {
      ok: false,
      code: "INVALID_SKILL_METADATA",
      error: `${field} must be an array of at most ${max} strings.`,
    };
  }
  if (value.some((entry) => typeof entry !== "string" || entry.trim().length === 0)) {
    return {
      ok: false,
      code: "INVALID_SKILL_METADATA",
      error: `${field} must contain non-empty strings.`,
    };
  }
  return { ok: true, value: unique(value as string[]) };
}

function isOwner(ctx: SkillContext): boolean {
  return ctx.actor.type === "owner" && ctx.actor.trusted_authenticated === true;
}

function resolvePath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const segment of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function substitute(value: unknown, context: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    const exact = value.match(/^\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}$/);
    if (exact) {
      const resolved = resolvePath(context, exact[1]!);
      if (resolved !== undefined && resolved !== null) return resolved;
    }
    return value.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, path: string) => {
      const resolved = resolvePath(context, path);
      if (resolved === undefined || resolved === null) return "";
      return typeof resolved === "string" ? resolved : JSON.stringify(resolved);
    });
  }
  if (Array.isArray(value)) return value.map((entry) => substitute(entry, context));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, substitute(entry, context)]),
    );
  }
  return value;
}

const SECRET_LIKE = /(?:api[_-]?key|secret|password|passwd|token|authorization|bearer)\s*[:=]/i;
const SECRET_KEY = /^(?:api[_-]?key|secret|password|passwd|token|authorization|bearer)$/i;

function looksSecretLike(value: string): boolean {
  return SECRET_LIKE.test(value);
}

function isSecretKey(value: string): boolean {
  return SECRET_KEY.test(value);
}

function containsSecretLikeDeep(value: unknown): boolean {
  if (typeof value === "string") return looksSecretLike(value);
  if (Array.isArray(value)) return value.some(containsSecretLikeDeep);
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).some(
      ([key, entry]) => isSecretKey(key) || looksSecretLike(key) || containsSecretLikeDeep(entry),
    );
  }
  return false;
}

function slugifySkillName(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64)
    .replace(/_+$/g, "");
  if (slug.length < 2) return "learned_skill";
  return /^[a-z]/.test(slug) ? slug : `skill_${slug}`.slice(0, 64).replace(/_+$/g, "");
}

function parameterizeArgs(
  value: unknown,
  path: string[],
  replayInput: Record<string, unknown>,
  schemaProperties: Record<string, unknown>,
  usedKeys: Map<string, unknown>,
): unknown {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    const rawBase = path[path.length - 1]?.toLowerCase().replace(/[^a-z0-9_]+/g, "_") || "arg";
    const base = /^[a-z]/.test(rawBase) ? rawBase : `arg_${rawBase}`;
    let key = base;
    let suffix = 2;
    while (usedKeys.has(key) && usedKeys.get(key) !== value) {
      key = `${base}_${suffix}`;
      suffix += 1;
    }
    usedKeys.set(key, value);
    replayInput[key] = value;
    schemaProperties[key] = { type: typeof value };
    return `{{input.${key}}}`;
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      parameterizeArgs(entry, [...path, String(index)], replayInput, schemaProperties, usedKeys),
    );
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        parameterizeArgs(entry, [...path, key], replayInput, schemaProperties, usedKeys),
      ]),
    );
  }
  return value;
}

function generalizeTrace(steps: AgentStepRecord[]): {
  steps: SkillStepDefinition[];
  input_schema: Record<string, unknown>;
  replay_input: Record<string, unknown>;
  assertions: SkillAssertion[];
} | null {
  const toolSteps = steps.filter(
    (step) =>
      step.status === "complete" &&
      typeof step.tool_name === "string" &&
      step.tool_name.length > 0 &&
      step.tool_args !== null,
  );
  if (toolSteps.length < 2 || toolSteps.length > MAX_STEPS) return null;

  const replayInput: Record<string, unknown> = {};
  const schemaProperties: Record<string, unknown> = {};
  const usedKeys = new Map<string, unknown>();
  if (toolSteps.some((step) => containsSecretLikeDeep(step.tool_args))) return null;
  const generalizedSteps = toolSteps.map((step) => ({
    tool: step.tool_name!,
    args: parameterizeArgs(
      step.tool_args ?? {},
      [],
      replayInput,
      schemaProperties,
      usedKeys,
    ) as Record<string, unknown>,
  }));

  const lastIndex = generalizedSteps.length - 1;
  const lastObservation = toolSteps[lastIndex]?.observation ?? {};
  const assertions: SkillAssertion[] = [];
  for (const [key, value] of Object.entries(lastObservation)) {
    if (isSecretKey(key) || looksSecretLike(key)) continue;
    if (typeof value === "string" && looksSecretLike(value)) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      assertions.push({ path: `steps.${lastIndex}.${key}`, equals: value });
    }
  }
  if (assertions.length === 0) assertions.push({ path: `steps.${lastIndex}`, exists: true });

  return {
    steps: generalizedSteps,
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: Object.keys(replayInput),
      properties: schemaProperties,
    },
    replay_input: replayInput,
    assertions,
  };
}

function assertionPasses(assertion: SkillAssertion, context: Record<string, unknown>): boolean {
  const actual = resolvePath(context, assertion.path);
  if (assertion.exists !== undefined) {
    const exists = actual !== undefined && actual !== null;
    if (exists !== assertion.exists) return false;
  }
  if (assertion.equals !== undefined && actual !== assertion.equals) return false;
  if (assertion.contains !== undefined) {
    if (typeof actual !== "string" || !actual.includes(assertion.contains)) return false;
  }
  return true;
}

function collectKeyValues(value: unknown, key: string, out: unknown[] = []): unknown[] {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeyValues(entry, key, out);
    return out;
  }
  if (typeof value === "object" && value !== null) {
    for (const [entryKey, entry] of Object.entries(value)) {
      if (entryKey === key) out.push(entry);
      collectKeyValues(entry, key, out);
    }
  }
  return out;
}

function inputHash(input: Record<string, unknown>): string {
  return crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export class SkillService implements SkillCatalog {
  private readonly store: SkillStore;
  private readonly tools: AgentToolGateway;
  private readonly auditLogger: AuditLogger;
  private readonly traceSource?: SkillTraceSource;
  private readonly agentDirectory: SkillAgentDirectory;
  private readonly modelAvailability?: (modelId: string) => boolean;
  private readonly clock: () => Date;
  private readonly ajv = new Ajv2020({ allErrors: true, strict: false });

  constructor(options: SkillServiceOptions) {
    this.store = options.store;
    this.tools = options.tools;
    this.auditLogger = options.auditLogger;
    this.traceSource = options.traceSource;
    this.agentDirectory = options.agentDirectory ?? defaultAgentDirectory();
    this.modelAvailability = options.modelAvailability;
    this.clock = options.clock ?? (() => new Date());
  }

  create(ctx: SkillContext, input: CreateSkillInput): SkillOutcome<{ skill: SkillRecord }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_REQUIRED",
        error: "Only the authenticated owner may register skills.",
      };
    }
    const name = input.name.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(name)) {
      return {
        ok: false,
        code: "INVALID_SKILL_NAME",
        error: "Skill name must be a lowercase slug.",
      };
    }
    if (this.store.findSkillByName(ctx.owner_id, name)) {
      return { ok: false, code: "SKILL_EXISTS", error: `Skill "${name}" already exists.` };
    }
    const category = input.category ?? "general";
    if (!SKILL_CATEGORIES.includes(category)) {
      return {
        ok: false,
        code: "INVALID_SKILL_CATEGORY",
        error: `Unknown skill category "${category}".`,
      };
    }
    const supportedTasks = normalizeStringArray(input.supported_tasks, "supported_tasks");
    if (!supportedTasks.ok) return supportedTasks;
    const requiredTools = normalizeStringArray(input.required_tools, "required_tools");
    if (!requiredTools.ok) return requiredTools;
    const requiredModels = normalizeStringArray(input.required_models, "required_models");
    if (!requiredModels.ok) return requiredModels;
    const requiredPermissions = normalizeStringArray(
      input.required_permissions,
      "required_permissions",
    );
    if (!requiredPermissions.ok) return requiredPermissions;
    const compatibleAgents = normalizeStringArray(input.compatible_agents, "compatible_agents");
    if (!compatibleAgents.ok) return compatibleAgents;
    const compatibleDepartments = normalizeStringArray(
      input.compatible_departments,
      "compatible_departments",
    );
    if (!compatibleDepartments.ok) return compatibleDepartments;
    const outputSchema = input.output_schema ?? { type: "object" };
    try {
      this.ajv.compile(outputSchema as AnySchema);
    } catch {
      return { ok: false, code: "INVALID_SKILL_SCHEMA", error: "Skill output schema is invalid." };
    }
    const minAutonomy = input.min_autonomy ?? "L1";
    if (!(minAutonomy in AUTONOMY_RANK)) {
      return { ok: false, code: "INVALID_SKILL_AUTONOMY", error: "min_autonomy must be L0-L3." };
    }
    const riskLevel = input.risk_level ?? "low";
    if (!["low", "medium", "high", "critical"].includes(riskLevel)) {
      return { ok: false, code: "INVALID_SKILL_RISK", error: "Invalid skill risk level." };
    }
    const source = (input.source ?? "owner").trim().slice(0, 80);
    const now = this.clock().toISOString();
    const skill = this.store.createSkill({
      skill_id: `skill_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      name,
      description: input.description.trim().slice(0, 2_000),
      status: "draft",
      category,
      supported_tasks: supportedTasks.value,
      output_schema: outputSchema,
      required_tools: requiredTools.value,
      required_models: requiredModels.value,
      required_permissions: requiredPermissions.value,
      compatible_agents: compatibleAgents.value,
      compatible_departments: compatibleDepartments.value,
      min_autonomy: minAutonomy,
      author: (input.author ?? ctx.actor.id).slice(0, 120),
      source,
      provenance: input.provenance ?? {},
      validation_status: "unvalidated",
      benchmark_status: "not_run",
      risk_level: riskLevel,
      lifecycle_state: source === "owner" ? "draft" : "quarantined",
      quarantine_reason:
        source === "owner"
          ? null
          : "Imported skills remain quarantined until inspected and tested.",
      approved_by: null,
      approved_at: null,
      active_version: null,
      created_at: now,
      updated_at: now,
    });
    this.store.recordChange({
      change_id: `skillchg_${crypto.randomUUID()}`,
      skill_id: skill.skill_id,
      from_version: null,
      to_version: null,
      change_type: "created",
      change_record: `Registered skill from source "${source}".`,
      compatibility: {},
      created_by: ctx.actor.id,
      created_at: now,
    });
    this.audit(ctx, skill.skill_id, "skill.registered", "success", {
      category,
      risk_level: riskLevel,
      source,
      lifecycle_state: skill.lifecycle_state,
    });
    return { ok: true, data: { skill } };
  }

  publishVersion(
    ctx: SkillContext,
    skillId: string,
    input: PublishSkillVersionInput,
  ): SkillOutcome<{ version: SkillVersionRecord }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_REQUIRED",
        error: "Only the authenticated owner may publish skill versions.",
      };
    }
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    if (skill.status === "archived" || skill.lifecycle_state === "deprecated") {
      return {
        ok: false,
        code: "SKILL_ARCHIVED",
        error: "Archived or deprecated skills cannot receive versions.",
      };
    }
    if (!Array.isArray(input.steps) || input.steps.length === 0 || input.steps.length > MAX_STEPS) {
      return {
        ok: false,
        code: "INVALID_SKILL_STEPS",
        error: `A skill needs 1-${MAX_STEPS} steps.`,
      };
    }
    for (const step of input.steps) {
      if (
        !step.tool ||
        typeof step.args !== "object" ||
        step.args === null ||
        Array.isArray(step.args)
      ) {
        return {
          ok: false,
          code: "INVALID_SKILL_STEPS",
          error: "Each step needs a tool and object args.",
        };
      }
    }
    const outputSchema = input.output_schema ?? skill.output_schema;
    try {
      this.ajv.compile(input.input_schema as AnySchema);
      this.ajv.compile(outputSchema as AnySchema);
    } catch {
      return {
        ok: false,
        code: "INVALID_SKILL_SCHEMA",
        error: "Skill input or output schema is invalid.",
      };
    }
    const compatibility = input.compatibility ?? {};
    const compatAgents = normalizeStringArray(compatibility.agent_ids, "compatibility.agent_ids");
    if (!compatAgents.ok) return compatAgents;
    const compatDepartments = normalizeStringArray(
      compatibility.department_ids,
      "compatibility.department_ids",
    );
    if (!compatDepartments.ok) return compatDepartments;
    const compatCapabilities = normalizeStringArray(
      compatibility.required_capabilities,
      "compatibility.required_capabilities",
    );
    if (!compatCapabilities.ok) return compatCapabilities;
    const existing = this.store.listVersions(skillId);
    const versionNumber = (existing[0]?.version ?? 0) + 1;
    const now = this.clock().toISOString();
    const record = this.store.createVersion({
      version_id: `skillver_${crypto.randomUUID()}`,
      skill_id: skillId,
      version: versionNumber,
      input_schema: input.input_schema,
      output_schema: outputSchema,
      steps: input.steps,
      assertions: input.assertions,
      compatibility: {
        ...compatibility,
        agent_ids: compatAgents.value,
        department_ids: compatDepartments.value,
        required_capabilities: compatCapabilities.value,
      },
      change_record: input.change_record ?? null,
      replay_input: input.replay_input ?? null,
      source_run_id: input.source_run_id ?? null,
      replay_status: "pending",
      validation_status: "unvalidated",
      benchmark_status: "not_run",
      created_at: now,
    });
    const keepLive =
      ["approved", "enabled"].includes(skill.lifecycle_state) && skill.active_version !== null;
    this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        output_schema: outputSchema,
        validation_status: keepLive ? skill.validation_status : "unvalidated",
        lifecycle_state: keepLive ? skill.lifecycle_state : "draft",
      },
      now,
    );
    this.store.recordChange({
      change_id: `skillchg_${crypto.randomUUID()}`,
      skill_id: skillId,
      from_version: existing[0]?.version ?? null,
      to_version: versionNumber,
      change_type: "updated",
      change_record: input.change_record ?? `Published immutable version ${versionNumber}.`,
      compatibility: record.compatibility as Record<string, unknown>,
      created_by: ctx.actor.id,
      created_at: now,
    });
    this.audit(ctx, skillId, "skill.version.published", "success", {
      version: versionNumber,
      steps: input.steps.length,
      change_record: input.change_record ?? null,
    });
    return { ok: true, data: { version: record } };
  }

  learnFromRun(
    ctx: SkillContext,
    runId: string,
    options: { name?: string } = {},
  ): SkillOutcome<{ skill: SkillRecord; version: SkillVersionRecord; created_skill: boolean }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_REQUIRED",
        error: "Only the authenticated owner may learn skills.",
      };
    }
    if (!this.traceSource) {
      return {
        ok: false,
        code: "SKILL_TRACE_UNAVAILABLE",
        error: "A trace source is required to learn a skill.",
      };
    }
    const run = this.traceSource.getRun(runId, ctx.owner_id);
    if (!run) return { ok: false, code: "SKILL_RUN_NOT_FOUND", error: "Agent run was not found." };
    if (run.status !== "done") {
      return {
        ok: false,
        code: "SKILL_TRACE_NOT_SUCCESSFUL",
        error: "Only a successful agent run can become a skill.",
      };
    }
    const steps = this.traceSource.listSteps(runId);
    const generalized = generalizeTrace(steps);
    if (!generalized) {
      return {
        ok: false,
        code: "SKILL_TRACE_UNSUITABLE",
        error: `The trace needs 2-${MAX_STEPS} completed tool steps and no secret-like arguments.`,
      };
    }
    const name = slugifySkillName(options.name ?? run.objective);
    let skill = this.store.findSkillByName(ctx.owner_id, name);
    const createdSkill = !skill;
    if (!skill) {
      const created = this.create(ctx, {
        name,
        description: `Learned from successful agent run ${run.run_id}.`,
        supported_tasks: [run.objective.slice(0, 120)],
        source: "owner",
        provenance: { learned_from_run_id: run.run_id, agent_id: run.agent_id },
      });
      if (!created.ok) return created;
      skill = created.data.skill;
    }
    const existing = this.store.findVersionBySourceRun(skill.skill_id, runId);
    if (existing) return { ok: true, data: { skill, version: existing, created_skill: false } };
    const published = this.publishVersion(ctx, skill.skill_id, {
      input_schema: generalized.input_schema,
      steps: generalized.steps,
      assertions: generalized.assertions,
      replay_input: generalized.replay_input,
      source_run_id: runId,
      change_record: `Learned from run ${runId}.`,
    });
    if (!published.ok) return published;
    this.audit(ctx, skill.skill_id, "skill.learned", "success", {
      run_id: runId,
      version: published.data.version.version,
      steps: generalized.steps.length,
    });
    return {
      ok: true,
      data: { skill, version: published.data.version, created_skill: createdSkill },
    };
  }

  async replay(
    ctx: SkillContext,
    skillId: string,
    version: number,
    input?: Record<string, unknown>,
  ): Promise<
    SkillOutcome<{ version: SkillVersionRecord; observations: Array<Record<string, unknown>> }>
  > {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_REQUIRED",
        error: "Only the authenticated owner may test skills.",
      };
    }
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const record = this.store.getVersion(skillId, version);
    if (!record)
      return { ok: false, code: "SKILL_VERSION_NOT_FOUND", error: "Skill version was not found." };
    const replayInput = input ?? record.replay_input;
    if (!replayInput) {
      return {
        ok: false,
        code: "SKILL_REPLAY_INPUT_REQUIRED",
        error: "This version has no stored replay input; provide one.",
      };
    }
    const invalid = this.validateInput(record, replayInput);
    if (invalid) return invalid;
    const startedAt = this.clock().toISOString();
    const execution = await this.executeWithTimeout(ctx, skill, record, replayInput);
    const finishedAt = this.clock().toISOString();
    if (!execution.ok) {
      const failed = this.store.updateVersion(record.version_id, {
        replay_status: "failed",
        validation_status: "invalid",
      });
      const otherPassed = this.store
        .listVersions(skillId)
        .find((entry) => entry.version !== record.version && entry.replay_status === "passed");
      this.store.updateSkill(
        skillId,
        ctx.owner_id,
        otherPassed
          ? {
              status: "healthy",
              lifecycle_state: ["approved", "enabled"].includes(skill.lifecycle_state)
                ? skill.lifecycle_state
                : "validated",
              validation_status: "invalid",
              active_version: otherPassed.version,
            }
          : {
              status: "unhealthy",
              lifecycle_state: "quarantined",
              validation_status: "invalid",
              quarantine_reason: execution.error,
            },
        finishedAt,
      );
      this.recordRun(
        ctx,
        skill,
        failed ?? record,
        "failed",
        execution.error,
        execution.code,
        startedAt,
        finishedAt,
        {
          replay: true,
          phase: "replay",
          observations: execution.observations ?? [],
        },
      );
      this.audit(ctx, skillId, "skill.replay.failed", "failure", { version, code: execution.code });
      return execution;
    }
    const failedAssertions = record.assertions.filter(
      (assertion) => !assertionPasses(assertion, execution.data.context),
    );
    if (failedAssertions.length > 0) {
      const failed = this.store.updateVersion(record.version_id, {
        replay_status: "failed",
        validation_status: "invalid",
      });
      const otherPassed = this.store
        .listVersions(skillId)
        .find((entry) => entry.version !== record.version && entry.replay_status === "passed");
      this.store.updateSkill(
        skillId,
        ctx.owner_id,
        otherPassed
          ? {
              status: "healthy",
              lifecycle_state: ["approved", "enabled"].includes(skill.lifecycle_state)
                ? skill.lifecycle_state
                : "validated",
              validation_status: "invalid",
              active_version: otherPassed.version,
            }
          : {
              status: "unhealthy",
              lifecycle_state: "quarantined",
              validation_status: "invalid",
              quarantine_reason: `Assertions failed: ${failedAssertions.map((entry) => entry.path).join(", ")}`,
            },
        finishedAt,
      );
      this.recordRun(
        ctx,
        skill,
        failed ?? record,
        "failed",
        `Assertions failed: ${failedAssertions.map((entry) => entry.path).join(", ")}`,
        "SKILL_ASSERTION_FAILED",
        startedAt,
        finishedAt,
        {
          replay: true,
          phase: "replay",
          observations: execution.data.observations,
        },
      );
      return {
        ok: false,
        code: "SKILL_ASSERTION_FAILED",
        error: `Assertions failed: ${failedAssertions.map((entry) => entry.path).join(", ")}`,
        observations: execution.data.observations,
      };
    }
    const passed = this.store.updateVersion(record.version_id, {
      replay_status: "passed",
      validation_status: skill.validation_status === "valid" ? "valid" : "unvalidated",
    });
    const keepLive =
      ["approved", "enabled"].includes(skill.lifecycle_state) && skill.active_version !== null;
    this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        status: "healthy",
        lifecycle_state: keepLive ? skill.lifecycle_state : "tested",
        quarantine_reason: null,
      },
      finishedAt,
    );
    this.recordRun(
      ctx,
      skill,
      passed ?? record,
      "success",
      `Replayed ${record.steps.length} step(s).`,
      null,
      startedAt,
      finishedAt,
      {
        replay: true,
        phase: "replay",
        observations: execution.data.observations,
      },
    );
    this.audit(ctx, skillId, "skill.replay.passed", "success", { version });
    return {
      ok: true,
      data: {
        version: this.store.getVersion(skillId, version)!,
        observations: execution.data.observations,
      },
    };
  }

  async run(
    ctx: SkillContext,
    skillName: string,
    input: Record<string, unknown>,
  ): Promise<SkillOutcome<{ observations: Array<Record<string, unknown>> }>> {
    const result = await this.execute(ctx, skillName, input);
    if (!result.ok) return result;
    return { ok: true, data: { observations: result.data.observations } };
  }

  async execute(
    ctx: SkillContext,
    skillNameOrId: string,
    input: Record<string, unknown>,
  ): Promise<SkillOutcome<{ observations: Array<Record<string, unknown>>; run: SkillRunRecord }>> {
    const skill =
      this.store.findSkillByName(ctx.owner_id, skillNameOrId) ??
      this.store.getSkill(skillNameOrId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const version = this.activeVersion(skill);
    if (!version) {
      return skill.status === "unhealthy"
        ? { ok: false, code: "SKILL_UNHEALTHY", error: "Skill is unhealthy and cannot run." }
        : { ok: false, code: "SKILL_NOT_REPLAYED", error: "Skill has no passing replay." };
    }
    if (version.replay_status !== "passed") {
      return { ok: false, code: "SKILL_NOT_REPLAYED", error: "Skill has no passing replay." };
    }
    const authorization = this.authorizeExecution(ctx, skill, version);
    if (authorization) return authorization;
    const invalid = this.validateInput(version, input);
    if (invalid) return invalid;
    const scope = this.assertScope(input, ctx);
    if (scope) return scope;
    const dependency = this.checkDependencies(ctx, skill);
    if (dependency) return dependency;
    const startedAt = this.clock().toISOString();
    const startedMs = this.clock().getTime();
    const execution = await this.executeWithTimeout(ctx, skill, version, input);
    const finishedAt = this.clock().toISOString();
    const durationMs = Math.max(0, this.clock().getTime() - startedMs);
    if (!execution.ok) {
      const run = this.recordRun(
        ctx,
        skill,
        version,
        execution.requires_approval ? "denied" : "failed",
        execution.error,
        execution.code,
        startedAt,
        finishedAt,
        {
          phase: "execute",
          input_hash: inputHash(input),
          observations: execution.observations ?? [],
          duration_ms: durationMs,
          approval_required: execution.requires_approval === true,
        },
      );
      this.audit(
        ctx,
        skill.skill_id,
        "skill.execution.failed",
        execution.requires_approval ? "pending" : "failure",
        {
          version: version.version,
          code: execution.code,
          duration_ms: durationMs,
        },
      );
      return { ...execution, ...(execution.requires_approval ? {} : {}) };
    }
    const outputValidation = this.validateOutput(version, execution.data.output);
    if (outputValidation) {
      const run = this.recordRun(
        ctx,
        skill,
        version,
        "failed",
        outputValidation.error,
        outputValidation.code,
        startedAt,
        finishedAt,
        {
          phase: "execute",
          input_hash: inputHash(input),
          observations: execution.data.observations,
          duration_ms: durationMs,
        },
      );
      this.audit(ctx, skill.skill_id, "skill.execution.failed", "failure", {
        version: version.version,
        code: outputValidation.code,
        duration_ms: durationMs,
      });
      return outputValidation;
    }
    const run = this.recordRun(
      ctx,
      skill,
      version,
      "success",
      `Executed ${version.steps.length} step(s).`,
      null,
      startedAt,
      finishedAt,
      {
        phase: "execute",
        input_hash: inputHash(input),
        observations: execution.data.observations,
        duration_ms: durationMs,
      },
    );
    this.audit(ctx, skill.skill_id, "skill.execution.succeeded", "success", {
      version: version.version,
      steps: version.steps.length,
      duration_ms: durationMs,
    });
    return { ok: true, data: { observations: execution.data.observations, run } };
  }

  async executeForAgent(request: AgentSkillExecutionRequest): Promise<SkillExecutionResult> {
    if (request.actor.id !== request.agent_id) {
      return {
        ok: false,
        code: "SKILL_AGENT_IDENTITY_MISMATCH",
        error: "Actor identity must match the executing agent.",
      };
    }
    const outcome = await this.execute(
      {
        actor: request.actor,
        owner_id: request.owner_id,
        correlation_id: request.correlation_id,
        project_id: request.project_id ?? null,
        mission_id: request.mission_id ?? null,
        timeout_ms: request.timeout_ms,
        signal: request.signal,
      },
      request.skill_name,
      request.input,
    );
    if (!outcome.ok) {
      return {
        ok: false,
        code: outcome.code,
        error: outcome.error,
        approval_id: outcome.approval_id,
        requires_approval: outcome.requires_approval,
        observations: outcome.observations,
      };
    }
    return {
      ok: true,
      observations: outcome.data.observations,
      run: outcome.data.run,
    };
  }

  private activeVersion(skill: SkillRecord): SkillVersionRecord | null {
    if (skill.active_version !== null) {
      return this.store.getVersion(skill.skill_id, skill.active_version);
    }
    return this.store.latestPassedVersion(skill.skill_id);
  }

  private authorizeExecution(
    ctx: SkillContext,
    skill: SkillRecord,
    version: SkillVersionRecord,
  ): { ok: false; code: string; error: string } | null {
    if (isOwner(ctx)) {
      if (!["tested", "approved", "enabled"].includes(skill.lifecycle_state)) {
        return {
          ok: false,
          code: "SKILL_NOT_EXECUTABLE",
          error: `Skill lifecycle state "${skill.lifecycle_state}" is not executable by the owner.`,
        };
      }
      return null;
    }
    if (ctx.actor.type !== "agent") {
      return {
        ok: false,
        code: "SKILL_ACTOR_NOT_ALLOWED",
        error: "Only the owner or a registered agent may execute a skill.",
      };
    }
    const agent = this.agentDirectory.getAgent(ctx.actor.id);
    if (!agent)
      return {
        ok: false,
        code: "SKILL_AGENT_UNKNOWN",
        error: "Agent is not in the authoritative workforce registry.",
      };
    if (["retired", "blocked"].includes(agent.status)) {
      return {
        ok: false,
        code: "SKILL_AGENT_UNAVAILABLE",
        error: `Agent status "${agent.status}" cannot execute skills.`,
      };
    }
    if (skill.lifecycle_state !== "enabled") {
      return {
        ok: false,
        code: "SKILL_NOT_ENABLED",
        error: "Agent execution requires an enabled skill.",
      };
    }
    const assignment = this.store.findAssignment(skill.skill_id, agent.agent_id);
    if (!assignment || assignment.status !== "approved") {
      return {
        ok: false,
        code: "SKILL_NOT_ASSIGNED",
        error: "Agent has no approved assignment for this skill.",
      };
    }
    return this.compatibilityError(skill, version, agent);
  }

  private compatibilityError(
    skill: SkillRecord,
    version: SkillVersionRecord,
    agent: SkillAgentProfile,
  ): { ok: false; code: string; error: string } | null {
    const allowedAgents = unique([
      ...skill.compatible_agents,
      ...(version.compatibility.agent_ids ?? []),
    ]);
    const allowedDepartments = unique([
      ...skill.compatible_departments,
      ...(version.compatibility.department_ids ?? []),
    ]);
    if (
      allowedAgents.length > 0 &&
      !allowedAgents.includes(agent.agent_id) &&
      !allowedDepartments.includes(agent.department_id)
    ) {
      return {
        ok: false,
        code: "SKILL_AGENT_INCOMPATIBLE",
        error: "Agent is not compatible with this skill.",
      };
    }
    const requiredCapabilities = unique(version.compatibility.required_capabilities ?? []);
    const missingCapabilities = requiredCapabilities.filter(
      (capability) => !agent.capabilities.includes(capability),
    );
    if (missingCapabilities.length > 0) {
      return {
        ok: false,
        code: "SKILL_CAPABILITY_MISMATCH",
        error: `Agent lacks required capabilities: ${missingCapabilities.join(", ")}.`,
      };
    }
    const missingPermissions = skill.required_permissions.filter(
      (permission) => !agent.permission_ceiling.includes(permission),
    );
    if (missingPermissions.length > 0) {
      return {
        ok: false,
        code: "SKILL_PERMISSION_DENIED",
        error: `Agent permission ceiling does not include: ${missingPermissions.join(", ")}.`,
      };
    }
    if (skill.required_tools.length > 0) {
      const missingTools = skill.required_tools.filter((tool) => !agent.tool_ids.includes(tool));
      if (missingTools.length > 0) {
        return {
          ok: false,
          code: "SKILL_TOOL_NOT_ALLOWED",
          error: `Agent is not allowed to use required tools: ${missingTools.join(", ")}.`,
        };
      }
    }
    if ((AUTONOMY_RANK[skill.min_autonomy] ?? 99) > (AUTONOMY_RANK[agent.max_autonomy] ?? -1)) {
      return {
        ok: false,
        code: "SKILL_AUTONOMY_MISMATCH",
        error: `Skill requires ${skill.min_autonomy}; agent maximum is ${agent.max_autonomy}.`,
      };
    }
    if (skill.required_models.length > 0) {
      if (!this.modelAvailability) {
        return {
          ok: false,
          code: "SKILL_MODEL_DEPENDENCY_UNVERIFIED",
          error: "Skill requires a model but no model availability resolver is configured.",
        };
      }
      const missingModels = skill.required_models.filter(
        (model) => !this.modelAvailability!(model),
      );
      if (missingModels.length > 0) {
        return {
          ok: false,
          code: "SKILL_MODEL_UNAVAILABLE",
          error: `Required local models are unavailable: ${missingModels.join(", ")}.`,
        };
      }
    }
    return null;
  }

  private checkDependencies(
    ctx: SkillContext,
    skill: SkillRecord,
  ): { ok: false; code: string; error: string } | null {
    if (skill.required_tools.length > 0) {
      const toolProbeId = ctx.actor.type === "owner" ? "" : ctx.actor.id;
      const available = new Set(
        this.tools
          .listTools(toolProbeId, {
            actor: ctx.actor,
            owner_id: ctx.owner_id,
            correlation_id: ctx.correlation_id,
          })
          .map((tool) => tool.name),
      );
      const missing = skill.required_tools.filter((tool) => !available.has(tool));
      if (missing.length > 0) {
        return {
          ok: false,
          code: "SKILL_DEPENDENCY_UNAVAILABLE",
          error: `Required tools are unavailable: ${missing.join(", ")}.`,
        };
      }
    }
    if (skill.required_models.length > 0) {
      if (!this.modelAvailability) {
        return {
          ok: false,
          code: "SKILL_MODEL_DEPENDENCY_UNVERIFIED",
          error: "Skill requires a model but no model availability resolver is configured.",
        };
      }
      const missingModels = skill.required_models.filter(
        (model) => !this.modelAvailability!(model),
      );
      if (missingModels.length > 0) {
        return {
          ok: false,
          code: "SKILL_MODEL_UNAVAILABLE",
          error: `Required local models are unavailable: ${missingModels.join(", ")}.`,
        };
      }
    }
    return null;
  }

  private validateInput(
    version: SkillVersionRecord,
    input: Record<string, unknown>,
  ): { ok: false; code: string; error: string } | null {
    try {
      const validate = this.ajv.compile(version.input_schema as AnySchema);
      if (!validate(input)) {
        return {
          ok: false,
          code: "INVALID_SKILL_INPUT",
          error: "Skill input does not match the schema.",
        };
      }
    } catch {
      return { ok: false, code: "INVALID_SKILL_SCHEMA", error: "Skill input schema is invalid." };
    }
    if (containsSecretLikeDeep(input)) {
      return {
        ok: false,
        code: "SKILL_SECRET_INPUT",
        error: "Skill input contains secret-like keys or values.",
      };
    }
    return null;
  }

  private validateOutput(
    version: SkillVersionRecord,
    output: Record<string, unknown>,
  ): { ok: false; code: string; error: string } | null {
    try {
      const validate = this.ajv.compile(version.output_schema as AnySchema);
      if (!validate(output)) {
        return {
          ok: false,
          code: "SKILL_OUTPUT_CONTRACT_VIOLATION",
          error: "Skill output does not match the output schema.",
        };
      }
    } catch {
      return { ok: false, code: "INVALID_SKILL_SCHEMA", error: "Skill output schema is invalid." };
    }
    return null;
  }

  private assertScope(
    input: Record<string, unknown>,
    ctx: SkillContext,
  ): { ok: false; code: string; error: string } | null {
    const ownerValues = collectKeyValues(input, "owner_id");
    if (ownerValues.some((value) => value !== ctx.owner_id)) {
      return {
        ok: false,
        code: "SKILL_CROSS_OWNER_ACCESS",
        error: "Skill input references another owner.",
      };
    }
    const projectValues = collectKeyValues(input, "project_id");
    if (
      projectValues.length > 0 &&
      (!ctx.project_id || projectValues.some((value) => value !== ctx.project_id))
    ) {
      return {
        ok: false,
        code: "SKILL_CROSS_PROJECT_ACCESS",
        error: "Skill input references a project outside the current execution scope.",
      };
    }
    return null;
  }

  private async executeWithTimeout(
    ctx: SkillContext,
    skill: SkillRecord,
    version: SkillVersionRecord,
    input: Record<string, unknown>,
  ): Promise<
    | {
        ok: true;
        data: {
          observations: Array<Record<string, unknown>>;
          context: Record<string, unknown>;
          output: Record<string, unknown>;
        };
      }
    | {
        ok: false;
        code: string;
        error: string;
        approval_id?: string;
        requires_approval?: boolean;
        observations?: Array<Record<string, unknown>>;
      }
  > {
    if (ctx.signal?.aborted) {
      return {
        ok: false,
        code: "SKILL_CANCELLED",
        error: "Skill execution was cancelled before it started.",
      };
    }
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = Math.min(Math.max(ctx.timeout_ms ?? DEFAULT_TIMEOUT_MS, 100), 300_000);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Skill timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    const onAbort = () => controller.abort(ctx.signal?.reason);
    ctx.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const result = await this.executeSteps(ctx, skill, version, input, controller.signal);
      if (timedOut) {
        return {
          ok: false,
          code: "SKILL_TIMEOUT",
          error: `Skill exceeded its ${timeoutMs}ms timeout.`,
          observations: result.ok ? result.data.observations : result.observations,
        };
      }
      if (ctx.signal?.aborted) {
        return {
          ok: false,
          code: "SKILL_CANCELLED",
          error: "Skill execution was cancelled.",
          observations: result.ok ? result.data.observations : result.observations,
        };
      }
      return result;
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener("abort", onAbort);
    }
  }

  private async executeSteps(
    ctx: SkillContext,
    skill: SkillRecord,
    version: SkillVersionRecord,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<
    | {
        ok: true;
        data: {
          observations: Array<Record<string, unknown>>;
          context: Record<string, unknown>;
          output: Record<string, unknown>;
        };
      }
    | {
        ok: false;
        code: string;
        error: string;
        approval_id?: string;
        requires_approval?: boolean;
        observations?: Array<Record<string, unknown>>;
      }
  > {
    const context: Record<string, unknown> = { input, steps: [] };
    const observations: Array<Record<string, unknown>> = [];
    for (let index = 0; index < version.steps.length; index += 1) {
      if (signal.aborted) {
        return {
          ok: false,
          code: "SKILL_CANCELLED",
          error: "Skill execution was cancelled.",
          observations,
        };
      }
      const step = version.steps[index]!;
      const args = substitute(step.args, context) as Record<string, unknown>;
      const scope = this.assertScope(args, ctx);
      if (scope) return { ...scope, observations };
      const result = await this.tools.execute({
        run_id: null,
        tool_name: step.tool,
        args,
        actor: ctx.actor,
        owner_id: ctx.owner_id,
        correlation_id: `${ctx.correlation_id}_skill_${skill.name}_${index}`,
        signal,
      });
      if (signal.aborted) {
        return {
          ok: false,
          code: "SKILL_CANCELLED",
          error: "Skill execution was cancelled.",
          observations,
        };
      }
      if (result.status !== "success") {
        this.audit(ctx, skill.skill_id, "skill.step.failed", "failure", {
          step: index,
          tool: step.tool,
          code: result.error?.code ?? result.status,
        });
        return {
          ok: false,
          code: result.error?.code ?? "SKILL_STEP_FAILED",
          error: result.error?.message ?? `Skill step ${index} failed.`,
          approval_id: result.approval_id,
          requires_approval: result.status === "approval_required",
          observations,
        };
      }
      observations.push(result.observation);
      (context.steps as unknown[]).push(result.observation);
      if (step.save_as) context[step.save_as] = result.observation;
    }
    return {
      ok: true,
      data: {
        observations,
        context,
        output: { observations, result: observations[observations.length - 1] ?? null },
      },
    };
  }

  private recordRun(
    ctx: SkillContext,
    skill: SkillRecord,
    version: SkillVersionRecord,
    status: SkillRunRecord["status"],
    detail: string,
    errorCode: string | null,
    startedAt: string,
    finishedAt: string,
    evidence: Record<string, unknown>,
  ): SkillRunRecord {
    const startedMs = Date.parse(startedAt);
    const finishedMs = Date.parse(finishedAt);
    return this.store.recordRun({
      run_id: `skillrun_${crypto.randomUUID()}`,
      skill_id: skill.skill_id,
      version_id: version.version_id,
      version: version.version,
      actor_id: ctx.actor.id,
      project_id: ctx.project_id ?? null,
      mission_id: ctx.mission_id ?? null,
      status,
      detail,
      error_code: errorCode,
      duration_ms:
        Number.isFinite(startedMs) && Number.isFinite(finishedMs)
          ? Math.max(0, finishedMs - startedMs)
          : 0,
      evidence: {
        skill_name: skill.name,
        version: version.version,
        actor_id: ctx.actor.id,
        owner_id: ctx.owner_id,
        project_id: ctx.project_id ?? null,
        mission_id: ctx.mission_id ?? null,
        ...evidence,
      },
      started_at: startedAt,
      finished_at: finishedAt,
      created_at: finishedAt,
    });
  }

  validate(
    ctx: SkillContext,
    skillId: string,
    versionNumber?: number,
  ): SkillOutcome<{
    skill: SkillRecord;
    version: SkillVersionRecord;
    checks: Array<{ id: string; passed: boolean; detail: string }>;
  }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_REQUIRED",
        error: "Only the authenticated owner may validate skills.",
      };
    }
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const version = versionNumber
      ? this.store.getVersion(skillId, versionNumber)
      : this.store.listVersions(skillId)[0];
    if (!version)
      return { ok: false, code: "SKILL_VERSION_NOT_FOUND", error: "Skill version was not found." };
    const checks: Array<{ id: string; passed: boolean; detail: string }> = [];
    const check = (id: string, passed: boolean, detail: string) =>
      checks.push({ id, passed, detail });
    check("version_present", true, `Version ${version.version}.`);
    check("input_schema", this.schemaCompiles(version.input_schema), "Input schema compiles.");
    check("output_schema", this.schemaCompiles(version.output_schema), "Output schema compiles.");
    check(
      "steps_bounded",
      version.steps.length >= 1 && version.steps.length <= MAX_STEPS,
      `1-${MAX_STEPS} steps.`,
    );
    const agentChecks = unique([
      ...skill.compatible_agents,
      ...(version.compatibility.agent_ids ?? []),
    ]);
    for (const agentId of agentChecks) {
      const agent = this.agentDirectory.getAgent(agentId);
      check(
        `agent:${agentId}`,
        Boolean(agent),
        agent ? "Agent exists." : "Agent is not in the workforce registry.",
      );
      if (agent) {
        const incompatibility = this.compatibilityError(skill, version, agent);
        check(
          `compatibility:${agentId}`,
          !incompatibility,
          incompatibility?.error ?? "Compatible.",
        );
      }
    }
    for (const departmentId of unique([
      ...skill.compatible_departments,
      ...(version.compatibility.department_ids ?? []),
    ])) {
      check(
        `department:${departmentId}`,
        Boolean(this.agentDirectory.getDepartment(departmentId)),
        "Department exists.",
      );
    }
    if (skill.required_models.length > 0) {
      check(
        "model_dependency",
        Boolean(this.modelAvailability) &&
          skill.required_models.every((model) => this.modelAvailability!(model)),
        "Required models are locally available.",
      );
    }
    if (skill.required_tools.length > 0 && agentChecks[0]) {
      const agent = this.agentDirectory.getAgent(agentChecks[0]);
      check(
        `tool_dependency:${agentChecks[0]}`,
        Boolean(agent) && skill.required_tools.every((tool) => agent!.tool_ids.includes(tool)),
        "Required tools are allowed for the compatible agent.",
      );
    }
    const valid = checks.every((entry) => entry.passed);
    const now = this.clock().toISOString();
    const keepLive =
      ["approved", "enabled"].includes(skill.lifecycle_state) && skill.active_version !== null;
    const lifecycle: SkillLifecycleState = keepLive
      ? skill.lifecycle_state
      : valid
        ? skill.source === "owner"
          ? "validated"
          : skill.lifecycle_state === "quarantined"
            ? "quarantined"
            : "validated"
        : "draft";
    const updated = this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        validation_status: valid ? "valid" : "invalid",
        lifecycle_state: lifecycle,
        quarantine_reason: valid && skill.source === "owner" ? null : skill.quarantine_reason,
      },
      now,
    );
    this.store.updateVersion(version.version_id, {
      validation_status: valid ? "valid" : "invalid",
    });
    this.audit(ctx, skillId, "skill.validated", valid ? "success" : "failure", {
      version: version.version,
      checks: checks.filter((entry) => !entry.passed).map((entry) => entry.id),
    });
    return {
      ok: valid,
      data: { skill: updated ?? skill, version, checks },
      ...(valid
        ? {}
        : { code: "SKILL_VALIDATION_FAILED", error: "Skill validation failed.", checks }),
    } as SkillOutcome<{
      skill: SkillRecord;
      version: SkillVersionRecord;
      checks: Array<{ id: string; passed: boolean; detail: string }>;
    }>;
  }

  approve(
    ctx: SkillContext,
    skillId: string,
    versionNumber?: number,
  ): SkillOutcome<{ skill: SkillRecord; version: SkillVersionRecord }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_REQUIRED",
        error: "Only the authenticated owner may approve skills.",
      };
    }
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const version = versionNumber
      ? this.store.getVersion(skillId, versionNumber)
      : this.activeVersion(skill);
    if (!version)
      return { ok: false, code: "SKILL_VERSION_NOT_FOUND", error: "Skill version was not found." };
    if (version.replay_status !== "passed") {
      return {
        ok: false,
        code: "SKILL_NOT_REPLAYED",
        error: "Only a passing version can be approved.",
      };
    }
    if (skill.validation_status !== "valid") {
      return {
        ok: false,
        code: "SKILL_NOT_VALIDATED",
        error: "Validate the skill before approval.",
      };
    }
    if (["high", "critical"].includes(skill.risk_level) && version.benchmark_status !== "passed") {
      return {
        ok: false,
        code: "SKILL_BENCHMARK_REQUIRED",
        error: "High-risk skills require a passing benchmark before approval.",
      };
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        status: "healthy",
        lifecycle_state: "approved",
        approved_by: ctx.actor.id,
        approved_at: now,
        active_version: version.version,
        quarantine_reason: null,
      },
      now,
    );
    this.store.recordChange({
      change_id: `skillchg_${crypto.randomUUID()}`,
      skill_id: skillId,
      from_version: skill.active_version,
      to_version: version.version,
      change_type: "approved",
      change_record: `Owner approved version ${version.version}.`,
      compatibility: version.compatibility as Record<string, unknown>,
      created_by: ctx.actor.id,
      created_at: now,
    });
    this.audit(ctx, skillId, "skill.approved", "success", { version: version.version });
    return { ok: true, data: { skill: updated ?? skill, version } };
  }

  enable(ctx: SkillContext, skillId: string): SkillOutcome<{ skill: SkillRecord }> {
    if (!isOwner(ctx))
      return { ok: false, code: "OWNER_REQUIRED", error: "Only the owner may enable skills." };
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    if (skill.lifecycle_state !== "approved") {
      return {
        ok: false,
        code: "SKILL_NOT_APPROVED",
        error: "Skill must be approved before it can be enabled.",
      };
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateSkill(
      skillId,
      ctx.owner_id,
      { lifecycle_state: "enabled", status: "healthy" },
      now,
    );
    this.audit(ctx, skillId, "skill.enabled", "success", {});
    return { ok: true, data: { skill: updated ?? skill } };
  }

  disable(
    ctx: SkillContext,
    skillId: string,
    reason = "Owner disabled the skill.",
  ): SkillOutcome<{ skill: SkillRecord }> {
    if (!isOwner(ctx))
      return { ok: false, code: "OWNER_REQUIRED", error: "Only the owner may disable skills." };
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const now = this.clock().toISOString();
    const updated = this.store.updateSkill(
      skillId,
      ctx.owner_id,
      { lifecycle_state: "disabled" },
      now,
    );
    this.audit(ctx, skillId, "skill.disabled", "success", { reason });
    return { ok: true, data: { skill: updated ?? skill } };
  }

  deprecate(
    ctx: SkillContext,
    skillId: string,
    reason: string,
  ): SkillOutcome<{ skill: SkillRecord }> {
    if (!isOwner(ctx))
      return { ok: false, code: "OWNER_REQUIRED", error: "Only the owner may deprecate skills." };
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const now = this.clock().toISOString();
    const updated = this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        lifecycle_state: "deprecated",
        status: "archived",
        quarantine_reason: reason,
      },
      now,
    );
    this.store.recordChange({
      change_id: `skillchg_${crypto.randomUUID()}`,
      skill_id: skillId,
      from_version: skill.active_version,
      to_version: null,
      change_type: "deprecated",
      change_record: reason,
      compatibility: {},
      created_by: ctx.actor.id,
      created_at: now,
    });
    this.audit(ctx, skillId, "skill.deprecated", "success", { reason });
    return { ok: true, data: { skill: updated ?? skill } };
  }

  quarantine(
    ctx: SkillContext,
    skillId: string,
    reason: string,
  ): SkillOutcome<{ skill: SkillRecord }> {
    if (!isOwner(ctx))
      return { ok: false, code: "OWNER_REQUIRED", error: "Only the owner may quarantine skills." };
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const now = this.clock().toISOString();
    const updated = this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        lifecycle_state: "quarantined",
        status: "unhealthy",
        quarantine_reason: reason,
      },
      now,
    );
    this.store.recordChange({
      change_id: `skillchg_${crypto.randomUUID()}`,
      skill_id: skillId,
      from_version: skill.active_version,
      to_version: null,
      change_type: "quarantined",
      change_record: reason,
      compatibility: {},
      created_by: ctx.actor.id,
      created_at: now,
    });
    this.audit(ctx, skillId, "skill.quarantined", "failure", { reason });
    return { ok: true, data: { skill: updated ?? skill } };
  }

  rollback(
    ctx: SkillContext,
    skillId: string,
    versionNumber: number,
    reason: string,
  ): SkillOutcome<{ skill: SkillRecord; version: SkillVersionRecord }> {
    if (!isOwner(ctx))
      return { ok: false, code: "OWNER_REQUIRED", error: "Only the owner may roll back skills." };
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const version = this.store.getVersion(skillId, versionNumber);
    if (!version)
      return { ok: false, code: "SKILL_VERSION_NOT_FOUND", error: "Skill version was not found." };
    if (version.replay_status !== "passed") {
      return {
        ok: false,
        code: "SKILL_ROLLBACK_UNVERIFIED",
        error: "Rollback target has no passing replay.",
      };
    }
    if (version.validation_status !== "valid") {
      return {
        ok: false,
        code: "SKILL_ROLLBACK_UNVERIFIED",
        error: "Rollback target is not validated.",
      };
    }
    const now = this.clock().toISOString();
    const updated = this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        status: "healthy",
        lifecycle_state: "enabled",
        active_version: version.version,
        quarantine_reason: null,
      },
      now,
    );
    this.store.recordChange({
      change_id: `skillchg_${crypto.randomUUID()}`,
      skill_id: skillId,
      from_version: skill.active_version,
      to_version: version.version,
      change_type: "rolled_back",
      change_record: reason,
      compatibility: version.compatibility as Record<string, unknown>,
      created_by: ctx.actor.id,
      created_at: now,
    });
    this.audit(ctx, skillId, "skill.rolled_back", "success", {
      from_version: skill.active_version,
      to_version: version.version,
      reason,
    });
    return { ok: true, data: { skill: updated ?? skill, version } };
  }

  async benchmark(
    ctx: SkillContext,
    skillId: string,
    versionNumber: number,
    cases: SkillBenchmarkCase[],
  ): Promise<
    SkillOutcome<{
      passed: boolean;
      results: SkillBenchmarkRecord[];
      summary: { cases: number; passed: number; failed: number; average_duration_ms: number };
    }>
  > {
    if (!isOwner(ctx))
      return { ok: false, code: "OWNER_REQUIRED", error: "Only the owner may benchmark skills." };
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    const version = this.store.getVersion(skillId, versionNumber);
    if (!version)
      return { ok: false, code: "SKILL_VERSION_NOT_FOUND", error: "Skill version was not found." };
    if (version.replay_status !== "passed") {
      return {
        ok: false,
        code: "SKILL_BENCHMARK_UNVERIFIED",
        error: "Benchmarking requires a passing replay.",
      };
    }
    if (!Array.isArray(cases) || cases.length === 0 || cases.length > 50) {
      return { ok: false, code: "INVALID_SKILL_BENCHMARK", error: "Provide 1-50 benchmark cases." };
    }
    const results: SkillBenchmarkRecord[] = [];
    const durations: number[] = [];
    for (const testCase of cases) {
      if (!testCase.case_id || typeof testCase.input !== "object" || testCase.input === null) {
        return {
          ok: false,
          code: "INVALID_SKILL_BENCHMARK",
          error: "Each case needs case_id and input.",
        };
      }
      const invalid = this.validateInput(version, testCase.input);
      const startedAt = this.clock().toISOString();
      const startedMs = this.clock().getTime();
      let passed = false;
      let evidence: Record<string, unknown> = {};
      if (!invalid) {
        const execution = await this.executeWithTimeout(ctx, skill, version, testCase.input);
        const finishedMs = this.clock().getTime();
        durations.push(Math.max(0, finishedMs - startedMs));
        const expectSuccess = testCase.expect_success ?? true;
        if (execution.ok) {
          const assertions = [...version.assertions, ...(testCase.assertions ?? [])];
          const failed = assertions.filter(
            (assertion) => !assertionPasses(assertion, execution.data.context),
          );
          passed = expectSuccess && failed.length === 0;
          evidence = {
            observations: execution.data.observations,
            failed_assertions: failed.map((entry) => entry.path),
            expected_success: expectSuccess,
          };
        } else {
          passed = !expectSuccess;
          evidence = {
            code: execution.code,
            error: execution.error,
            expected_success: expectSuccess,
          };
        }
      } else {
        evidence = { code: invalid.code, error: invalid.error };
      }
      const record = this.store.recordBenchmark({
        result_id: `skillbench_${crypto.randomUUID()}`,
        skill_id: skillId,
        version: version.version,
        case_id: testCase.case_id,
        passed,
        metrics: {
          duration_ms: durations[durations.length - 1] ?? 0,
          expected_success: testCase.expect_success ?? true,
        },
        evidence,
        created_at: this.clock().toISOString(),
      });
      results.push(record);
    }
    const passedCount = results.filter((result) => result.passed).length;
    const allPassed = passedCount === results.length;
    const now = this.clock().toISOString();
    this.store.updateVersion(version.version_id, {
      benchmark_status: allPassed ? "passed" : "failed",
    });
    this.store.updateSkill(
      skillId,
      ctx.owner_id,
      {
        benchmark_status: allPassed ? "passed" : "failed",
      },
      now,
    );
    if (!allPassed && skill.active_version === version.version) {
      this.store.updateSkill(
        skillId,
        ctx.owner_id,
        {
          lifecycle_state: "quarantined",
          status: "unhealthy",
          quarantine_reason: "Benchmark regression on the active version.",
        },
        now,
      );
    }
    this.audit(ctx, skillId, "skill.benchmarked", allPassed ? "success" : "failure", {
      version: version.version,
      cases: results.length,
      passed: passedCount,
    });
    const average =
      durations.length > 0
        ? durations.reduce((total, value) => total + value, 0) / durations.length
        : 0;
    return {
      ok: allPassed,
      data: {
        passed: allPassed,
        results,
        summary: {
          cases: results.length,
          passed: passedCount,
          failed: results.length - passedCount,
          average_duration_ms: Math.round(average * 1000) / 1000,
        },
      },
      ...(allPassed
        ? {}
        : { code: "SKILL_BENCHMARK_FAILED", error: "One or more benchmark cases failed." }),
    } as SkillOutcome<{
      passed: boolean;
      results: SkillBenchmarkRecord[];
      summary: { cases: number; passed: number; failed: number; average_duration_ms: number };
    }>;
  }

  requestAssignment(
    ctx: SkillContext,
    skillId: string,
    agentId: string,
    reason?: string,
  ): SkillOutcome<{ assignment: SkillAssignmentRecord }> {
    const skill = this.store.getSkill(skillId, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    if (ctx.actor.type === "agent" && ctx.actor.id !== agentId && ctx.actor.id !== "ceo") {
      return {
        ok: false,
        code: "SKILL_ASSIGNMENT_DENIED",
        error:
          "An agent may request access only for itself; the CEO may recommend for another agent.",
      };
    }
    const agent = this.agentDirectory.getAgent(agentId);
    if (!agent)
      return {
        ok: false,
        code: "SKILL_AGENT_UNKNOWN",
        error: "Agent is not in the workforce registry.",
      };
    const version = this.activeVersion(skill);
    if (!version)
      return { ok: false, code: "SKILL_NOT_REPLAYED", error: "Skill has no passing version." };
    const incompatible = this.compatibilityError(skill, version, agent);
    if (incompatible) return incompatible;
    if (!["approved", "enabled"].includes(skill.lifecycle_state)) {
      return {
        ok: false,
        code: "SKILL_NOT_APPROVED",
        error: "Only approved skills can be assigned.",
      };
    }
    const existing = this.store.findAssignment(skillId, agentId);
    const now = this.clock().toISOString();
    if (existing?.status === "approved" || existing?.status === "requested") {
      return { ok: true, data: { assignment: existing } };
    }
    const assignment = existing
      ? this.store.updateAssignment(
          existing.assignment_id,
          ctx.owner_id,
          {
            status: "requested",
            approved_by: null,
            reason: reason ?? existing.reason,
          },
          now,
        )
      : this.store.createAssignment({
          assignment_id: `skillassign_${crypto.randomUUID()}`,
          skill_id: skillId,
          owner_id: ctx.owner_id,
          agent_id: agentId,
          department_id: agent.department_id,
          status: "requested",
          requested_by: ctx.actor.id,
          approved_by: null,
          reason: reason ?? null,
          created_at: now,
          updated_at: now,
        });
    this.audit(ctx, skillId, "skill.assignment.requested", "pending", {
      agent_id: agentId,
      assignment_id: assignment?.assignment_id ?? null,
      reason: reason ?? null,
    });
    return { ok: true, data: { assignment: assignment! } };
  }

  decideAssignment(
    ctx: SkillContext,
    assignmentId: string,
    decision: "approved" | "denied" | "revoked",
    reason?: string,
  ): SkillOutcome<{ assignment: SkillAssignmentRecord }> {
    if (!isOwner(ctx)) {
      return {
        ok: false,
        code: "OWNER_REQUIRED",
        error: "Only the owner may decide skill assignments.",
      };
    }
    const assignment = this.store.getAssignment(assignmentId, ctx.owner_id);
    if (!assignment)
      return { ok: false, code: "SKILL_ASSIGNMENT_NOT_FOUND", error: "Assignment was not found." };
    const skill = this.store.getSkill(assignment.skill_id, ctx.owner_id);
    if (!skill) return { ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." };
    if (decision === "approved") {
      if (!["approved", "enabled"].includes(skill.lifecycle_state)) {
        return {
          ok: false,
          code: "SKILL_NOT_APPROVED",
          error: "Approve the skill before approving an assignment.",
        };
      }
      const agent = this.agentDirectory.getAgent(assignment.agent_id);
      const version = this.activeVersion(skill);
      if (!agent || !version) {
        return {
          ok: false,
          code: "SKILL_ASSIGNMENT_INCOMPATIBLE",
          error: "Agent or skill version is unavailable.",
        };
      }
      const incompatible = this.compatibilityError(skill, version, agent);
      if (incompatible) return incompatible;
    }
    const updated = this.store.updateAssignment(
      assignmentId,
      ctx.owner_id,
      {
        status: decision,
        approved_by: decision === "approved" ? ctx.actor.id : null,
        reason: reason ?? assignment.reason,
      },
      this.clock().toISOString(),
    );
    this.audit(
      ctx,
      assignment.skill_id,
      `skill.assignment.${decision}`,
      decision === "approved" ? "success" : "denied",
      {
        assignment_id: assignmentId,
        agent_id: assignment.agent_id,
        reason: reason ?? null,
      },
    );
    return { ok: true, data: { assignment: updated ?? assignment } };
  }

  listCompatible(ownerId: string, agentId: string) {
    const agent = this.agentDirectory.getAgent(agentId);
    if (!agent) return [];
    return this.store
      .listSkills(ownerId)
      .filter((skill) => ["approved", "enabled"].includes(skill.lifecycle_state))
      .flatMap((skill) => {
        const version = this.activeVersion(skill);
        if (!version || this.compatibilityError(skill, version, agent)) return [];
        const assignment = this.store.findAssignment(skill.skill_id, agentId);
        return [
          {
            skill,
            version,
            assignment_status: assignment?.status ?? null,
            assigned: assignment?.status === "approved",
          },
        ];
      });
  }

  listForAgent(ownerId: string, agentId: string, objective = ""): SkillCatalogEntry[] {
    const terms = new Set(objective.toLowerCase().match(/[a-z0-9][a-z0-9_-]{2,}/g) ?? []);
    const ranked = this.listCompatible(ownerId, agentId)
      .filter((entry) => entry.skill.lifecycle_state === "enabled" && entry.assigned)
      .map((entry) => {
        const searchable = [
          entry.skill.name,
          entry.skill.description,
          entry.skill.category,
          ...entry.skill.supported_tasks,
        ]
          .join(" ")
          .toLowerCase();
        const searchableTerms = new Set(searchable.match(/[a-z0-9][a-z0-9_-]{2,}/g) ?? []);
        const matched = [...terms].filter((term) => searchableTerms.has(term));
        const score = terms.size === 0 ? 0 : Math.round((matched.length / terms.size) * 100);
        return {
          skill_id: entry.skill.skill_id,
          name: entry.skill.name,
          description: entry.skill.description,
          category: entry.skill.category,
          risk_level: entry.skill.risk_level,
          version: entry.version.version,
          supported_tasks: [...entry.skill.supported_tasks],
          relevance_score: score,
          selection_reason:
            matched.length > 0
              ? `Objective matched: ${matched.slice(0, 8).join(", ")}`
              : "Available and approved for this agent; no direct keyword match.",
        } satisfies SkillCatalogEntry;
      });
    return ranked.sort((a, b) => (b.relevance_score ?? 0) - (a.relevance_score ?? 0));
  }

  list(ownerId: string): SkillRecord[] {
    return this.store.listSkills(ownerId);
  }

  listRunnable(ownerId: string): RunnableSkill[] {
    return this.store
      .listSkills(ownerId)
      .filter(
        (skill) =>
          skill.status === "healthy" &&
          ["tested", "approved", "enabled"].includes(skill.lifecycle_state),
      )
      .flatMap((skill) => {
        const version = this.activeVersion(skill);
        return version && version.replay_status === "passed" ? [{ skill, version }] : [];
      });
  }

  versions(skillId: string): SkillVersionRecord[] {
    return this.store.listVersions(skillId);
  }

  runs(skillId: string): SkillRunRecord[] {
    return this.store.listRuns(skillId);
  }

  benchmarks(skillId: string, version?: number): SkillBenchmarkRecord[] {
    return this.store.listBenchmarks(skillId, version);
  }

  changes(skillId: string): SkillChangeRecord[] {
    return this.store.listChanges(skillId);
  }

  assignments(ownerId: string, skillId?: string) {
    return this.store.listAssignments(ownerId, { skillId });
  }

  inspect(ownerId: string, skillId: string) {
    const skill = this.store.getSkill(skillId, ownerId);
    if (!skill) return null;
    return {
      skill,
      versions: this.store.listVersions(skillId),
      assignments: this.store.listAssignments(ownerId, { skillId }),
      runs: this.store.listRuns(skillId),
      benchmarks: this.store.listBenchmarks(skillId),
      changes: this.store.listChanges(skillId),
    };
  }

  private schemaCompiles(schema: Record<string, unknown>): boolean {
    try {
      this.ajv.compile(schema as AnySchema);
      return true;
    } catch {
      return false;
    }
  }

  private audit(
    ctx: SkillContext,
    skillId: string,
    eventType: string,
    outcome: "success" | "failure" | "denied" | "pending",
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: eventType,
      resource_type: "agent",
      resource_id: skillId,
      action: "agent:skill",
      outcome,
      metadata,
      correlation_id: ctx.correlation_id,
    });
  }
}
