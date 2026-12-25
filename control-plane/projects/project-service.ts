import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import type { ExecutionEnvironment } from '../../contracts/types/index.ts';
import type {
  ManagedProjectDeploymentStatus,
  ManagedProjectRecord,
} from '../db/store-types.ts';
import type { ProjectStore } from './project-store.ts';
import {
  PROJECT_EVIDENCE_SOURCE_KINDS,
  PROJECT_EVIDENCE_STATES,
  PROJECT_STATUSES,
  type ProjectActivityKind,
  type ProjectActivityRecord,
  type ProjectDecisionRecord,
  type ProjectDetail,
  type ProjectEvidenceRecord,
  type ProjectEvidenceSourceKind,
  type ProjectEvidenceState,
  type ProjectOutcome,
  type ProjectRecord,
  type ProjectStatus,
} from './project-types.ts';

export interface ProjectActorContext {
  actor: PolicyActor;
  correlation_id: string;
}

export interface ProjectLegacyDelegationRecord {
  project_id: string;
  name: string;
  objective: string;
  context: Record<string, unknown>;
  owner_id: string;
}

export interface ProjectLegacySources {
  getManagedProject(projectId: string): ManagedProjectRecord | null;
  getDelegationProject(projectId: string): ProjectLegacyDelegationRecord | null;
}

export interface ProjectServiceOptions {
  store: ProjectStore;
  auditLogger: AuditLogger;
  clock?: () => Date;
  legacySources?: ProjectLegacySources;
}

export type ProjectExecutionOperation = 'compile' | 'start';

const ENVIRONMENTS: readonly ExecutionEnvironment[] = [
  'sandbox',
  'local',
  'staging',
  'production',
];

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug.length >= 2 ? slug : `project-${crypto.randomUUID().slice(0, 8)}`;
}

function mapDeploymentStatus(
  status: ManagedProjectDeploymentStatus,
): ProjectStatus {
  switch (status) {
    case 'deployed':
    case 'degraded':
      return 'active';
    case 'failed':
    case 'paused':
      return 'paused';
    case 'pending_approval':
    case 'draft':
    default:
      return 'draft';
  }
}

function requireString(
  value: unknown,
  field: string,
  min: number,
  max: number,
): ProjectOutcome<string> {
  if (typeof value !== 'string') {
    return {
      ok: false,
      code: 'INVALID_PROJECT_INPUT',
      error: `${field} must be a string.`,
      http_status: 400,
    };
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    return {
      ok: false,
      code: 'INVALID_PROJECT_INPUT',
      error: `${field} must be ${min}-${max} characters.`,
      http_status: 400,
    };
  }
  return { ok: true, data: trimmed };
}

export class ProjectService {
  private readonly store: ProjectStore;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly legacySources: ProjectLegacySources | null;

  constructor(options: ProjectServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.legacySources = options.legacySources ?? null;
  }

  private requireOwner(ctx: ProjectActorContext): ProjectOutcome<never> | null {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated human owner may modify canonical projects.',
        http_status: 403,
      };
    }
    return null;
  }

  createProject(
    input: {
      name: string;
      description: string;
      project_type: string;
      environment?: ExecutionEnvironment;
      status?: ProjectStatus;
      slug?: string;
      workspace_path?: string | null;
      managed_project_id?: string | null;
      delegation_project_id?: string | null;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    const name = requireString(input.name, 'name', 2, 120);
    if (!name.ok) return name;
    const description = requireString(input.description, 'description', 1, 2_000);
    if (!description.ok) return description;
    const projectType = requireString(input.project_type, 'project_type', 2, 40);
    if (!projectType.ok) return projectType;
    const environment = input.environment ?? 'local';
    if (!ENVIRONMENTS.includes(environment)) {
      return {
        ok: false,
        code: 'INVALID_PROJECT_INPUT',
        error: 'environment must be sandbox, local, staging, or production.',
        http_status: 400,
      };
    }
    const status = input.status ?? 'draft';
    if (!PROJECT_STATUSES.includes(status)) {
      return {
        ok: false,
        code: 'INVALID_PROJECT_INPUT',
        error: 'status is not a supported project status.',
        http_status: 400,
      };
    }
    const baseSlug = input.slug ? slugify(input.slug) : slugify(name.data);
    let slug = baseSlug;
    let suffix = 1;
    while (this.store.getProjectBySlug(ctx.actor.id, slug)) {
      suffix += 1;
      slug = `${baseSlug}-${suffix}`;
      if (suffix > 100) {
        return {
          ok: false,
          code: 'PROJECT_SLUG_CONFLICT',
          error: 'Could not allocate a unique project slug.',
          http_status: 409,
        };
      }
    }
    const nowIso = this.clock().toISOString();
    const record: ProjectRecord = {
      project_id: `proj_${crypto.randomUUID()}`,
      owner_id: ctx.actor.id,
      name: name.data,
      slug,
      project_type: projectType.data,
      description: description.data,
      environment,
      status,
      managed_project_id: input.managed_project_id ?? null,
      delegation_project_id: input.delegation_project_id ?? null,
      workspace_path: input.workspace_path ?? null,
      version: 1,
      created_by: ctx.actor.id,
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null,
    };
    try {
      const created = this.store.runInTransaction(() => {
        let project = this.store.createProject(record);
        if (record.delegation_project_id) {
          const linked = this.store.linkDelegationProject({
            projectId: project.project_id,
            ownerId: project.owner_id,
            delegationProjectId: record.delegation_project_id,
            linkedAt: nowIso,
          });
          if (!linked.ok) {
            throw new Error('A delegation project is already linked to another canonical project.');
          }
          project = this.store.getProject(project.project_id, project.owner_id) ?? project;
        }
        this.store.appendActivity({
          activity_id: `pact_${crypto.randomUUID()}`,
          project_id: project.project_id,
          owner_id: project.owner_id,
          kind: 'project',
          title: 'Project created',
          detail: `Canonical project "${project.name}" was created.`,
          actor_id: ctx.actor.id,
          source_id: null,
          created_at: nowIso,
        });
        return project;
      });
      this.audit(created.project_id, 'project.created', ctx, {
        slug: created.slug,
        environment: created.environment,
      });
      return { ok: true, data: created };
    } catch (err) {
      if (String(err).includes('UNIQUE')) {
        return {
          ok: false,
          code: 'PROJECT_SLUG_CONFLICT',
          error: 'A project with this slug or link already exists.',
          http_status: 409,
        };
      }
      throw err;
    }
  }

  getProject(
    projectId: string,
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectDetail> {
    const project = this.store.getProject(projectId, ctx.actor.id);
    if (!project) return this.notFound();
    return {
      ok: true,
      data: {
        project,
        evidence: this.store.listEvidence(project.project_id, ctx.actor.id),
        decisions: this.store.listDecisions(project.project_id, ctx.actor.id),
        activity: this.store.listActivity(project.project_id, ctx.actor.id),
        delegation_project_ids: this.store.listDelegationProjectIds(
          project.project_id,
          ctx.actor.id,
        ),
      },
    };
  }

  listProjects(
    params: {
      status?: ProjectStatus;
      query?: string;
      limit?: number;
      cursor?: string;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<{
    projects: ProjectRecord[];
    next_cursor: string | null;
    has_more: boolean;
  }> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    const page = this.store.listProjects({
      ownerId: ctx.actor.id,
      status: params.status,
      query: params.query,
      limit: params.limit,
      cursor: params.cursor,
    });
    return {
      ok: true,
      data: {
        projects: page.items,
        next_cursor: page.nextCursor,
        has_more: page.hasMore,
      },
    };
  }

  updateProject(
    input: {
      project_id: string;
      expected_version: number;
      name?: string;
      description?: string;
      status?: ProjectStatus;
      environment?: ExecutionEnvironment;
      workspace_path?: string | null;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    if (input.name !== undefined) {
      const name = requireString(input.name, 'name', 2, 120);
      if (!name.ok) return name;
      input.name = name.data;
    }
    if (input.description !== undefined) {
      const description = requireString(input.description, 'description', 1, 2_000);
      if (!description.ok) return description;
      input.description = description.data;
    }
    if (input.status !== undefined && !PROJECT_STATUSES.includes(input.status)) {
      return {
        ok: false,
        code: 'INVALID_PROJECT_INPUT',
        error: 'status is not a supported project status.',
        http_status: 400,
      };
    }
    if (
      input.environment !== undefined &&
      !ENVIRONMENTS.includes(input.environment)
    ) {
      return {
        ok: false,
        code: 'INVALID_PROJECT_INPUT',
        error: 'environment must be sandbox, local, staging, or production.',
        http_status: 400,
      };
    }
    const nowIso = this.clock().toISOString();
    const outcome = this.store.runInTransaction(() => {
      const updated = this.store.updateProject({
        projectId: input.project_id,
        ownerId: ctx.actor.id,
        expectedVersion: input.expected_version,
        updates: {
          name: input.name,
          description: input.description,
          status: input.status,
          environment: input.environment,
          workspace_path: input.workspace_path,
        },
        updatedAt: nowIso,
      });
      if (updated.ok) {
        this.store.appendActivity({
          activity_id: `pact_${crypto.randomUUID()}`,
          project_id: updated.project.project_id,
          owner_id: updated.project.owner_id,
          kind: 'project',
          title: 'Project updated',
          detail: `Project version ${updated.project.version} was saved.`,
          actor_id: ctx.actor.id,
          source_id: null,
          created_at: nowIso,
        });
      }
      return updated;
    });
    if (!outcome.ok) {
      return outcome.code === 'NOT_FOUND'
        ? this.notFound()
        : {
            ok: false,
            code: 'PROJECT_VERSION_CONFLICT',
            error: `Project version ${input.expected_version} is stale.`,
            http_status: 409,
          };
    }
    this.audit(outcome.project.project_id, 'project.updated', ctx, {
      version: outcome.project.version,
    });
    return { ok: true, data: outcome.project };
  }

  ensureManagedProject(
    managed: ManagedProjectRecord,
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    if (managed.created_by !== ctx.actor.id) return this.notFound();
    const existing = this.store.getProjectByManagedId(
      ctx.actor.id,
      managed.project_id,
    );
    if (existing) {
      const desiredStatus = mapDeploymentStatus(managed.deployment_status);
      if (
        existing.name === managed.name &&
        existing.description === managed.description &&
        existing.environment === managed.environment &&
        existing.status === desiredStatus
      ) {
        return { ok: true, data: existing };
      }
      const updated = this.store.runInTransaction(() =>
        this.store.updateProject({
          projectId: existing.project_id,
          ownerId: ctx.actor.id,
          expectedVersion: existing.version,
          updates: {
            name: managed.name,
            description: managed.description,
            environment: managed.environment,
            status: desiredStatus,
            workspace_path: managed.workspace_path,
          },
          updatedAt: this.clock().toISOString(),
        }),
      );
      return updated.ok ? { ok: true, data: updated.project } : this.notFound();
    }
    return this.createProject(
      {
        name: managed.name,
        description: managed.description,
        project_type: managed.project_type,
        environment: managed.environment,
        status: mapDeploymentStatus(managed.deployment_status),
        slug: managed.slug,
        workspace_path: managed.workspace_path,
        managed_project_id: managed.project_id,
      },
      ctx,
    );
  }

  ensureDelegationProject(
    delegationProject: {
      project_id: string;
      name: string;
      objective: string;
      context: Record<string, unknown>;
      owner_id: string;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    if (delegationProject.owner_id !== ctx.actor.id) return this.notFound();
    const existing = this.store.getProjectByDelegationId(
      ctx.actor.id,
      delegationProject.project_id,
    );
    if (existing) return { ok: true, data: existing };
    return this.createProject(
      {
        name: delegationProject.name,
        description: delegationProject.objective,
        project_type: 'mission',
        environment: 'local',
        status: 'active',
        slug: delegationProject.name,
        delegation_project_id: delegationProject.project_id,
      },
      ctx,
    );
  }

  resolveProject(
    identifier: string,
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    const direct = this.store.getProject(identifier, ctx.actor.id);
    if (direct) return { ok: true, data: direct };

    const managed = this.legacySources?.getManagedProject(identifier) ?? null;
    if (managed) return this.ensureManagedProject(managed, ctx);

    const delegation =
      this.legacySources?.getDelegationProject(identifier) ?? null;
    if (delegation) return this.ensureDelegationProject(delegation, ctx);

    return this.notFound();
  }

  validateProjectExecution(
    identifier: string,
    ctx: ProjectActorContext,
    operation: ProjectExecutionOperation,
  ): ProjectOutcome<ProjectRecord> {
    const resolved = this.resolveProject(identifier, ctx);
    if (!resolved.ok) return resolved;
    const project = resolved.data;
    if (project.status === 'archived') {
      return {
        ok: false,
        code: 'PROJECT_ARCHIVED',
        error: 'Archived projects are read-only and cannot run missions.',
        http_status: 409,
      };
    }
    if (project.status === 'paused') {
      return {
        ok: false,
        code: 'PROJECT_PAUSED',
        error: 'Paused projects cannot start new missions until the owner resumes them.',
        http_status: 409,
      };
    }
    if (project.status === 'completed') {
      return {
        ok: false,
        code: 'PROJECT_COMPLETED',
        error: 'Completed projects cannot start new missions.',
        http_status: 409,
      };
    }
    if (operation === 'start' && project.status !== 'active') {
      return {
        ok: false,
        code: 'PROJECT_NOT_ACTIVE',
        error: 'A project must be active before a mission can start.',
        http_status: 409,
      };
    }
    return { ok: true, data: project };
  }

  attachDelegationProject(
    input: {
      project_id: string;
      delegation_project_id: string;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    const project = this.store.getProject(input.project_id, ctx.actor.id);
    if (!project) return this.notFound();
    const delegation =
      this.legacySources?.getDelegationProject(input.delegation_project_id) ??
      null;
    if (!delegation || delegation.owner_id !== ctx.actor.id) {
      return {
        ok: false,
        code: 'DELEGATION_PROJECT_NOT_FOUND',
        error: 'Delegation project was not found for this owner.',
        http_status: 404,
      };
    }
    const linked = this.store.linkDelegationProject({
      projectId: project.project_id,
      ownerId: ctx.actor.id,
      delegationProjectId: delegation.project_id,
      linkedAt: this.clock().toISOString(),
    });
    if (!linked.ok) {
      return {
        ok: false,
        code: 'PROJECT_LINK_CONFLICT',
        error: 'That delegation project is already linked to another project.',
        http_status: 409,
      };
    }
    const updated = this.store.getProject(project.project_id, ctx.actor.id);
    if (!updated) return this.notFound();
    this.audit(updated.project_id, 'project.delegation.linked', ctx, {
      delegation_project_id: delegation.project_id,
    });
    return { ok: true, data: updated };
  }

  linkProject(
    input: {
      project_id: string;
      expected_version: number;
      managed_project_id?: string | null;
      delegation_project_id?: string | null;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    const nowIso = this.clock().toISOString();
    let outcome: ReturnType<ProjectStore['updateProject']>;
    try {
      outcome = this.store.updateProject({
        projectId: input.project_id,
        ownerId: ctx.actor.id,
        expectedVersion: input.expected_version,
        updates: {
          managed_project_id: input.managed_project_id,
          delegation_project_id: input.delegation_project_id,
        },
        updatedAt: nowIso,
      });
    } catch (err) {
      if (String(err).includes('UNIQUE')) {
        return {
          ok: false,
          code: 'PROJECT_LINK_CONFLICT',
          error: 'That managed or delegation project is already linked.',
          http_status: 409,
        };
      }
      throw err;
    }
    if (!outcome.ok) {
      return outcome.code === 'NOT_FOUND'
        ? this.notFound()
        : {
            ok: false,
            code: 'PROJECT_VERSION_CONFLICT',
            error: `Project version ${input.expected_version} is stale.`,
            http_status: 409,
          };
    }
    if (input.delegation_project_id) {
      const linked = this.store.linkDelegationProject({
        projectId: outcome.project.project_id,
        ownerId: ctx.actor.id,
        delegationProjectId: input.delegation_project_id,
        linkedAt: nowIso,
      });
      if (!linked.ok) {
        return {
          ok: false,
          code: 'PROJECT_LINK_CONFLICT',
          error: 'That delegation project is already linked to another project.',
          http_status: 409,
        };
      }
    }
    const refreshed = this.store.getProject(outcome.project.project_id, ctx.actor.id);
    if (!refreshed) return this.notFound();
    this.audit(refreshed.project_id, 'project.linked', ctx, {
      managed_project_id: refreshed.managed_project_id,
      delegation_project_id: refreshed.delegation_project_id,
    });
    return { ok: true, data: refreshed };
  }

  addEvidence(
    input: {
      project_id: string;
      label: string;
      detail: string;
      state: ProjectEvidenceState;
      source_kind: ProjectEvidenceSourceKind;
      source_id?: string | null;
      supersedes_id?: string | null;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectEvidenceRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    const project = this.store.getProject(input.project_id, ctx.actor.id);
    if (!project) return this.notFound();
    const label = requireString(input.label, 'label', 2, 200);
    if (!label.ok) return label;
    const detail = requireString(input.detail, 'detail', 1, 8_000);
    if (!detail.ok) return detail;
    if (!PROJECT_EVIDENCE_STATES.includes(input.state)) {
      return {
        ok: false,
        code: 'INVALID_PROJECT_EVIDENCE',
        error: 'state must be verified, missing, or stale.',
        http_status: 400,
      };
    }
    if (!PROJECT_EVIDENCE_SOURCE_KINDS.includes(input.source_kind)) {
      return {
        ok: false,
        code: 'INVALID_PROJECT_EVIDENCE',
        error: 'source_kind is not supported.',
        http_status: 400,
      };
    }
    if (input.supersedes_id) {
      const prior = this.store.getEvidence(input.supersedes_id, ctx.actor.id);
      if (!prior || prior.project_id !== project.project_id) {
        return {
          ok: false,
          code: 'EVIDENCE_NOT_FOUND',
          error: 'Evidence to supersede was not found on this project.',
          http_status: 404,
        };
      }
      if (prior.superseded_by) {
        return {
          ok: false,
          code: 'EVIDENCE_ALREADY_SUPERSEDED',
          error: 'Evidence has already been superseded.',
          http_status: 409,
        };
      }
    }
    const nowIso = this.clock().toISOString();
    const record: ProjectEvidenceRecord = {
      evidence_id: `ev_${crypto.randomUUID()}`,
      project_id: project.project_id,
      owner_id: ctx.actor.id,
      label: label.data,
      detail: detail.data,
      state: input.state,
      source_kind: input.source_kind,
      source_id: input.source_id ?? null,
      version: 1,
      superseded_by: null,
      verified_at: input.state === 'verified' ? nowIso : null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const created = this.store.runInTransaction(() => {
      const stored = this.store.createEvidence(record);
      if (input.supersedes_id) {
        this.store.supersedeEvidence({
          projectId: project.project_id,
          ownerId: ctx.actor.id,
          evidenceId: input.supersedes_id,
          supersededBy: stored.evidence_id,
          updatedAt: nowIso,
        });
      }
      this.store.appendActivity({
        activity_id: `pact_${crypto.randomUUID()}`,
        project_id: project.project_id,
        owner_id: ctx.actor.id,
        kind: 'evidence',
        title: 'Evidence recorded',
        detail: stored.label,
        actor_id: ctx.actor.id,
        source_id: stored.evidence_id,
        created_at: nowIso,
      });
      return stored;
    });
    this.audit(project.project_id, 'project.evidence.recorded', ctx, {
      evidence_id: created.evidence_id,
      state: created.state,
      source_kind: created.source_kind,
    });
    return { ok: true, data: created };
  }

  addDecision(
    input: {
      project_id: string;
      title: string;
      decision: string;
      rationale: string;
      supersedes_decision_id?: string | null;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectDecisionRecord> {
    const authErr = this.requireOwner(ctx);
    if (authErr) return authErr;
    const project = this.store.getProject(input.project_id, ctx.actor.id);
    if (!project) return this.notFound();
    const title = requireString(input.title, 'title', 2, 200);
    if (!title.ok) return title;
    const decision = requireString(input.decision, 'decision', 1, 4_000);
    if (!decision.ok) return decision;
    const rationale = requireString(input.rationale, 'rationale', 1, 4_000);
    if (!rationale.ok) return rationale;
    if (input.supersedes_decision_id) {
      const prior = this.store.getDecision(
        input.supersedes_decision_id,
        ctx.actor.id,
      );
      if (!prior || prior.project_id !== project.project_id) {
        return {
          ok: false,
          code: 'DECISION_NOT_FOUND',
          error: 'Decision to supersede was not found on this project.',
          http_status: 404,
        };
      }
      if (prior.superseded_by) {
        return {
          ok: false,
          code: 'DECISION_ALREADY_SUPERSEDED',
          error: 'Decision has already been superseded.',
          http_status: 409,
        };
      }
    }
    const nowIso = this.clock().toISOString();
    const record: ProjectDecisionRecord = {
      decision_id: `dec_${crypto.randomUUID()}`,
      project_id: project.project_id,
      owner_id: ctx.actor.id,
      title: title.data,
      decision: decision.data,
      rationale: rationale.data,
      decided_by: ctx.actor.id,
      supersedes_decision_id: input.supersedes_decision_id ?? null,
      superseded_by: null,
      version: 1,
      created_at: nowIso,
    };
    const created = this.store.runInTransaction(() => {
      const stored = this.store.createDecision(record);
      this.store.appendActivity({
        activity_id: `pact_${crypto.randomUUID()}`,
        project_id: project.project_id,
        owner_id: ctx.actor.id,
        kind: 'project',
        title: 'Decision recorded',
        detail: stored.title,
        actor_id: ctx.actor.id,
        source_id: stored.decision_id,
        created_at: nowIso,
      });
      return stored;
    });
    this.audit(project.project_id, 'project.decision.recorded', ctx, {
      decision_id: created.decision_id,
      supersedes_decision_id: created.supersedes_decision_id,
    });
    return { ok: true, data: created };
  }

  recordActivity(
    input: {
      project_id: string;
      kind: ProjectActivityKind;
      title: string;
      detail: string;
      source_id?: string | null;
    },
    ctx: ProjectActorContext,
  ): ProjectOutcome<ProjectActivityRecord> {
    const project = this.store.getProject(input.project_id, ctx.actor.id);
    if (!project) return this.notFound();
    const title = requireString(input.title, 'title', 2, 200);
    if (!title.ok) return title;
    const detail = requireString(input.detail, 'detail', 1, 2_000);
    if (!detail.ok) return detail;
    const record: ProjectActivityRecord = {
      activity_id: `pact_${crypto.randomUUID()}`,
      project_id: project.project_id,
      owner_id: ctx.actor.id,
      kind: input.kind,
      title: title.data,
      detail: detail.data,
      actor_id: ctx.actor.id,
      source_id: input.source_id ?? null,
      created_at: this.clock().toISOString(),
    };
    return { ok: true, data: this.store.appendActivity(record) };
  }

  private notFound(): ProjectOutcome<never> {
    return {
      ok: false,
      code: 'PROJECT_NOT_FOUND',
      error: 'Project was not found.',
      http_status: 404,
    };
  }

  private audit(
    projectId: string,
    eventType: string,
    ctx: ProjectActorContext,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_id: ctx.actor.id,
      actor_type: ctx.actor.type,
      event_type: eventType,
      action: eventType,
      resource_type: 'project',
      resource_id: projectId,
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata,
    });
  }
}
