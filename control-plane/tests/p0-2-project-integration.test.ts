import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import type { ManagedProjectRecord } from '../db/store-types.ts';
import { SqliteOrchestrationStore } from '../db/index.ts';
import { SqliteDelegationStore } from '../../agents/index.ts';
import { ContextService } from '../context/index.ts';
import {
  MissionCompiler,
  SqliteMissionStore,
  type MissionProjectSummary,
} from '../missions/index.ts';
import { ProjectService, SqliteProjectStore } from '../projects/index.ts';

const OWNER_ID = 'owner_p02';
const cleanups: Array<() => void> = [];

const owner: PolicyActor = {
  id: OWNER_ID,
  type: 'owner',
  trusted_autonomy_level: 'L4',
  trusted_authenticated: true,
};

const otherOwner: PolicyActor = {
  id: 'owner_p02_other',
  type: 'owner',
  trusted_autonomy_level: 'L4',
  trusted_authenticated: true,
};

const agent: PolicyActor = {
  id: 'agent_p02',
  type: 'agent',
  trusted_autonomy_level: 'L3',
  trusted_authenticated: true,
};

function makeHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-p02-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  let now = new Date('2026-11-22T08:00:00.000Z');
  const clock = () => now;
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
  });
  const orchestrationStore = new SqliteOrchestrationStore({
    dbPath: path.join(dir, 'orchestration.db'),
  });
  const projectStore = new SqliteProjectStore({
    dbPath: path.join(dir, 'projects.db'),
  });
  const delegationStore = new SqliteDelegationStore({
    dbPath: path.join(dir, 'delegation.db'),
  });
  const missionStore = new SqliteMissionStore({
    dbPath: path.join(dir, 'missions.db'),
  });
  const projectService = new ProjectService({
    store: projectStore,
    auditLogger,
    clock,
    legacySources: {
      getManagedProject: (projectId) => orchestrationStore.getManagedProject(projectId),
      getDelegationProject: (projectId) => delegationStore.getProject(projectId),
    },
  });
  const contextService = new ContextService({
    store: missionStore,
    clock,
    auditLogger,
  });
  const toSummary = (project: {
    project_id: string;
    name: string;
    slug: string;
    description: string;
    project_type: string;
    environment: string;
    workspace_path: string | null;
    status: string;
  }): MissionProjectSummary => ({
    project_id: project.project_id,
    name: project.name,
    slug: project.slug,
    description: project.description,
    project_type: project.project_type,
    environment: project.environment,
    workspace_path: project.workspace_path ?? undefined,
    status: project.status,
  });
  const compiler = new MissionCompiler({
    store: missionStore,
    contextService,
    auditLogger,
    clock,
    listProjects: (ctx) => {
      if (!ctx) return [];
      const listed = projectService.listProjects(
        { limit: 100 },
        { actor: ctx.actor, correlation_id: ctx.correlation_id },
      );
      return listed.ok ? listed.data.projects.map(toSummary) : [];
    },
    resolveProject: (projectId, ctx) => {
      const resolved = projectService.resolveProject(projectId, {
        actor: ctx.actor,
        correlation_id: ctx.correlation_id,
      });
      return resolved.ok ? toSummary(resolved.data) : null;
    },
  });
  cleanups.push(() => {
    missionStore.close();
    delegationStore.close();
    projectStore.close();
    orchestrationStore.close();
  });
  return {
    dir,
    auditLogger,
    orchestrationStore,
    projectStore,
    delegationStore,
    missionStore,
    projectService,
    compiler,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

function managedProject(
  overrides: Partial<ManagedProjectRecord> = {},
): ManagedProjectRecord {
  return {
    project_id: 'mproj_p02',
    name: 'Legacy Managed Project',
    slug: 'legacy-managed-project',
    project_type: 'automation',
    description: 'Created before canonical project integration.',
    domain_url: null,
    workspace_path: '/srv/tejaura/legacy',
    environment: 'local',
    deployment_status: 'deployed',
    health_status: 'healthy',
    assigned_agent_ids: [],
    recent_changes: [],
    recent_errors: [],
    pending_approval_id: null,
    last_deployed_at: '2026-11-21T08:00:00.000Z',
    created_by: OWNER_ID,
    created_at: '2026-11-21T08:00:00.000Z',
    updated_at: '2026-11-21T08:00:00.000Z',
    version: 1,
    ...overrides,
  };
}

const RESEARCH_INSTRUCTION =
  'Research the local AI market and produce an evidence brief with market metrics';

const ctx = { actor: owner, correlation_id: 'corr_p02' };

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

describe('P0.2 — canonical project and mission compiler integration', () => {
  it('accepts a canonical ProjectService project in MissionCompiler', () => {
    const h = makeHarness();
    const created = h.projectService.createProject(
      {
        name: 'Canonical Research',
        description: 'Created through the canonical project service.',
        project_type: 'research',
        status: 'active',
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const compiled = h.compiler.compile(
      {
        instruction: RESEARCH_INSTRUCTION,
        project_id: created.data.project_id,
        idempotency_key: 'p02-canonical',
      },
      ctx,
    );
    assert.equal(compiled.ok, true, compiled.ok ? '' : compiled.error);
    if (!compiled.ok) return;
    assert.equal(compiled.mission.project_id, created.data.project_id);
    assert.equal(compiled.mission.plan.project_id, created.data.project_id);
    assert.equal(compiled.mission.plan.project_name, created.data.name);
    assert.equal(
      h.missionStore.getMission(compiled.mission.mission_id, OWNER_ID)?.project_id,
      created.data.project_id,
    );
  });

  it('resolves legacy managed and delegation IDs to one canonical identity', () => {
    const h = makeHarness();
    h.orchestrationStore.saveManagedProject(
      managedProject({ project_id: 'mproj_p02_legacy', slug: 'legacy-managed-project' }),
    );
    const fromManaged = h.compiler.compile(
      {
        instruction: RESEARCH_INSTRUCTION,
        project_id: 'mproj_p02_legacy',
        idempotency_key: 'p02-managed-legacy',
      },
      ctx,
    );
    assert.equal(fromManaged.ok, true, fromManaged.ok ? '' : fromManaged.error);
    if (!fromManaged.ok) return;
    assert.match(fromManaged.mission.project_id!, /^proj_/);
    assert.notEqual(fromManaged.mission.project_id, 'mproj_p02_legacy');
    const canonical = h.projectService.resolveProject('mproj_p02_legacy', ctx);
    assert.equal(canonical.ok, true);
    if (!canonical.ok) return;
    assert.equal(canonical.data.project_id, fromManaged.mission.project_id);
    assert.equal(canonical.data.managed_project_id, 'mproj_p02_legacy');
    assert.equal(canonical.data.status, 'active');

    h.delegationStore.createProject({
      project_id: 'dproj_p02_legacy',
      name: 'Legacy Delegation Project',
      objective: 'Legacy mission objective.',
      context: {},
      allowed_agent_ids: [],
      owner_id: OWNER_ID,
      created_at: '2026-11-21T09:00:00.000Z',
      updated_at: '2026-11-21T09:00:00.000Z',
    });
    const fromDelegation = h.compiler.compile(
      {
        instruction: RESEARCH_INSTRUCTION,
        project_id: 'dproj_p02_legacy',
        idempotency_key: 'p02-delegation-legacy',
      },
      ctx,
    );
    assert.equal(fromDelegation.ok, true, fromDelegation.ok ? '' : fromDelegation.error);
    if (!fromDelegation.ok) return;
    assert.match(fromDelegation.mission.project_id!, /^proj_/);
    const resolvedDelegation = h.projectService.getProject(
      fromDelegation.mission.project_id!,
      ctx,
    );
    assert.equal(resolvedDelegation.ok, true);
    if (!resolvedDelegation.ok) return;
    assert.deepEqual(resolvedDelegation.data.delegation_project_ids, ['dproj_p02_legacy']);
  });

  it('links several delegation projects to one canonical project', () => {
    const h = makeHarness();
    const project = h.projectService.createProject(
      {
        name: 'Multi Mission Project',
        description: 'One project with multiple missions.',
        project_type: 'research',
        status: 'active',
      },
      ctx,
    );
    assert.equal(project.ok, true);
    if (!project.ok) return;
    for (const id of ['dproj_p02_a', 'dproj_p02_b']) {
      h.delegationStore.createProject({
        project_id: id,
        name: id,
        objective: id,
        context: {},
        allowed_agent_ids: [],
        owner_id: OWNER_ID,
        created_at: '2026-11-22T09:00:00.000Z',
        updated_at: '2026-11-22T09:00:00.000Z',
      });
      const linked = h.projectService.attachDelegationProject(
        { project_id: project.data.project_id, delegation_project_id: id },
        ctx,
      );
      assert.equal(linked.ok, true, linked.ok ? '' : linked.error);
    }
    const detail = h.projectService.getProject(project.data.project_id, ctx);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    assert.deepEqual(detail.data.delegation_project_ids.sort(), [
      'dproj_p02_a',
      'dproj_p02_b',
    ]);
    const byDelegation = h.projectService.resolveProject('dproj_p02_b', ctx);
    assert.equal(byDelegation.ok, true);
    if (byDelegation.ok) {
      assert.equal(byDelegation.data.project_id, project.data.project_id);
    }
  });

  it('rejects conflicting delegation links across canonical projects', () => {
    const h = makeHarness();
    const first = h.projectService.createProject(
      {
        name: 'Link Owner One',
        description: 'First canonical project.',
        project_type: 'research',
        status: 'active',
      },
      ctx,
    );
    const second = h.projectService.createProject(
      {
        name: 'Link Owner Two',
        description: 'Second canonical project.',
        project_type: 'research',
        status: 'active',
      },
      ctx,
    );
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    h.delegationStore.createProject({
      project_id: 'dproj_p02_conflict',
      name: 'Conflict Delegation',
      objective: 'Only one canonical project may own this delegation project.',
      context: {},
      allowed_agent_ids: [],
      owner_id: OWNER_ID,
      created_at: '2026-11-22T09:00:00.000Z',
      updated_at: '2026-11-22T09:00:00.000Z',
    });
    const linked = h.projectService.attachDelegationProject(
      { project_id: first.data.project_id, delegation_project_id: 'dproj_p02_conflict' },
      ctx,
    );
    assert.equal(linked.ok, true, linked.ok ? '' : linked.error);
    const conflict = h.projectService.attachDelegationProject(
      { project_id: second.data.project_id, delegation_project_id: 'dproj_p02_conflict' },
      ctx,
    );
    assert.equal(conflict.ok, false);
    if (conflict.ok) return;
    assert.equal(conflict.code, 'PROJECT_LINK_CONFLICT');
    const idempotent = h.projectService.attachDelegationProject(
      { project_id: first.data.project_id, delegation_project_id: 'dproj_p02_conflict' },
      ctx,
    );
    assert.equal(idempotent.ok, true, idempotent.ok ? '' : idempotent.error);
  });

  it('enforces lifecycle rules before compiling and starting', () => {
    const h = makeHarness();
    const draft = h.projectService.createProject(
      {
        name: 'Draft Lifecycle Project',
        description: 'Starts as a draft.',
        project_type: 'research',
      },
      ctx,
    );
    assert.equal(draft.ok, true);
    if (!draft.ok) return;
    assert.equal(draft.data.status, 'draft');

    const compileDraft = h.compiler.compile(
      {
        instruction: RESEARCH_INSTRUCTION,
        project_id: draft.data.project_id,
        idempotency_key: 'p02-draft-compile',
      },
      ctx,
    );
    assert.equal(compileDraft.ok, true, compileDraft.ok ? '' : compileDraft.error);

    const startDraft = h.projectService.validateProjectExecution(
      draft.data.project_id,
      ctx,
      'start',
    );
    assert.equal(startDraft.ok, false);
    if (startDraft.ok) return;
    assert.equal(startDraft.code, 'PROJECT_NOT_ACTIVE');

    const activated = h.projectService.updateProject(
      {
        project_id: draft.data.project_id,
        expected_version: draft.data.version,
        status: 'active',
      },
      ctx,
    );
    assert.equal(activated.ok, true);
    if (!activated.ok) return;
    const startActive = h.projectService.validateProjectExecution(
      activated.data.project_id,
      ctx,
      'start',
    );
    assert.equal(startActive.ok, true);

    const archived = h.projectService.updateProject(
      {
        project_id: activated.data.project_id,
        expected_version: activated.data.version,
        status: 'archived',
      },
      ctx,
    );
    assert.equal(archived.ok, true);
    if (!archived.ok) return;
    const compileArchived = h.compiler.compile(
      {
        instruction: RESEARCH_INSTRUCTION,
        project_id: archived.data.project_id,
        idempotency_key: 'p02-archived-compile',
      },
      ctx,
    );
    assert.equal(compileArchived.ok, false);
    if (compileArchived.ok) return;
    assert.equal(compileArchived.code, 'PROJECT_NOT_EXECUTABLE');

    const staleUpdate = h.projectService.updateProject(
      {
        project_id: archived.data.project_id,
        expected_version: activated.data.version,
        status: 'active',
      },
      ctx,
    );
    assert.equal(staleUpdate.ok, false);
    if (staleUpdate.ok) return;
    assert.equal(staleUpdate.code, 'PROJECT_VERSION_CONFLICT');
  });

  it('enforces owner scoping and rejects unauthenticated or foreign access', () => {
    const h = makeHarness();
    const project = h.projectService.createProject(
      {
        name: 'Scoped Project',
        description: 'Owner-scoped project.',
        project_type: 'research',
        status: 'active',
      },
      ctx,
    );
    assert.equal(project.ok, true);
    if (!project.ok) return;

    const foreign = h.projectService.resolveProject(project.data.project_id, {
      actor: otherOwner,
      correlation_id: 'corr_p02_other',
    });
    assert.equal(foreign.ok, false);
    if (foreign.ok) return;
    assert.equal(foreign.code, 'PROJECT_NOT_FOUND');

    const agentRead = h.projectService.resolveProject(project.data.project_id, {
      actor: agent,
      correlation_id: 'corr_p02_agent',
    });
    assert.equal(agentRead.ok, false);
    if (agentRead.ok) return;
    assert.equal(agentRead.code, 'OWNER_AUTHENTICATION_REQUIRED');

    const unauthenticated = h.projectService.resolveProject(
      project.data.project_id,
      {
        actor: { ...owner, trusted_authenticated: false },
        correlation_id: 'corr_p02_unauthenticated',
      },
    );
    assert.equal(unauthenticated.ok, false);
    if (unauthenticated.ok) return;
    assert.equal(unauthenticated.code, 'OWNER_AUTHENTICATION_REQUIRED');
  });
});
