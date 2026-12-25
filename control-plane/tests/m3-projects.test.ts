import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import type { ManagedProjectRecord } from '../db/store-types.ts';
import { ProjectService, SqliteProjectStore } from '../projects/index.ts';

const dirs: string[] = [];

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-m3-projects-'));
  dirs.push(dir);
  return path.join(dir, 'tejaura.db');
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

const owner: PolicyActor = {
  id: 'owner_primary',
  type: 'owner',
  trusted_autonomy_level: 'L4',
  trusted_authenticated: true,
};

const otherOwner: PolicyActor = {
  id: 'owner_secondary',
  type: 'owner',
  trusted_autonomy_level: 'L4',
  trusted_authenticated: true,
};

const agentActor: PolicyActor = {
  id: 'agent_researcher',
  type: 'agent',
  trusted_autonomy_level: 'L3',
  trusted_authenticated: true,
};

function makeService(dbPath = tempDbPath()) {
  const store = new SqliteProjectStore({ dbPath });
  const audit = new AuditLogger({ storage: new InMemoryAuditStorage() });
  let nowMs = new Date('2026-11-22T08:00:00.000Z').getTime();
  const clock = () => new Date((nowMs += 1_000));
  const service = new ProjectService({ store, auditLogger: audit, clock });
  return { store, audit, service, dbPath };
}

function managedProject(
  overrides: Partial<ManagedProjectRecord> = {},
): ManagedProjectRecord {
  return {
    project_id: 'mproj_1',
    name: 'Tejaura Site',
    slug: 'tejaura-site',
    project_type: 'website',
    description: 'Marketing site',
    domain_url: null,
    workspace_path: '/srv/tejaura/site',
    environment: 'local',
    deployment_status: 'draft',
    health_status: 'unknown',
    assigned_agent_ids: [],
    recent_changes: [],
    recent_errors: [],
    pending_approval_id: null,
    last_deployed_at: null,
    created_by: 'owner_primary',
    created_at: '2026-11-22T07:00:00.000Z',
    updated_at: '2026-11-22T07:00:00.000Z',
    version: 1,
    ...overrides,
  };
}

describe('M3 — canonical project read model', () => {
  it('creates one project identity, versions updates, and isolates owners', () => {
    const { service, dbPath } = makeService();
    const ctx = { actor: owner, correlation_id: 'corr_m3_create' };
    const created = service.createProject(
      {
        name: 'Market Research',
        description: 'Research the local AI market.',
        project_type: 'research',
        environment: 'local',
        status: 'active',
        slug: 'Market Research',
      },
      ctx,
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.match(created.data.project_id, /^proj_/);
    assert.equal(created.data.slug, 'market-research');

    const duplicate = service.createProject(
      {
        name: 'Market Research',
        description: 'Second project with the same slug.',
        project_type: 'research',
      },
      ctx,
    );
    assert.equal(duplicate.ok, true);
    if (!duplicate.ok) return;
    assert.equal(duplicate.data.slug, 'market-research-2');

    const stale = service.updateProject(
      {
        project_id: created.data.project_id,
        expected_version: 99,
        name: 'Renamed',
      },
      ctx,
    );
    assert.equal(stale.ok, false);
    if (stale.ok) return;
    assert.equal(stale.code, 'PROJECT_VERSION_CONFLICT');

    const updated = service.updateProject(
      {
        project_id: created.data.project_id,
        expected_version: 1,
        name: 'Market Research 2026',
        status: 'completed',
      },
      ctx,
    );
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.data.version, 2);
    assert.equal(updated.data.name, 'Market Research 2026');

    const crossOwner = service.getProject(created.data.project_id, {
      actor: otherOwner,
      correlation_id: 'corr_m3_other',
    });
    assert.equal(crossOwner.ok, false);
    if (crossOwner.ok) return;
    assert.equal(crossOwner.code, 'PROJECT_NOT_FOUND');

    const reopened = new SqliteProjectStore({ dbPath });
    const persisted = reopened.getProject(created.data.project_id, owner.id);
    assert.equal(persisted?.version, 2);
    assert.equal(persisted?.status, 'completed');
    reopened.close();
  });

  it('records evidence, supersedes it, and rejects cross-project supersession', () => {
    const { service } = makeService();
    const ctx = { actor: owner, correlation_id: 'corr_m3_evidence' };
    const first = service.createProject(
      {
        name: 'Evidence Project',
        description: 'Project with evidence.',
        project_type: 'research',
      },
      ctx,
    );
    const second = service.createProject(
      {
        name: 'Other Project',
        description: 'Separate project.',
        project_type: 'research',
      },
      ctx,
    );
    assert.equal(first.ok && second.ok, true);
    if (!first.ok || !second.ok) return;

    const verified = service.addEvidence(
      {
        project_id: first.data.project_id,
        label: 'Source hash',
        detail: 'sha256:abc123',
        state: 'verified',
        source_kind: 'research',
      },
      ctx,
    );
    assert.equal(verified.ok, true);
    if (!verified.ok) return;
    assert.ok(verified.data.verified_at);

    const replacement = service.addEvidence(
      {
        project_id: first.data.project_id,
        label: 'Source hash',
        detail: 'sha256:def456',
        state: 'verified',
        source_kind: 'research',
        supersedes_id: verified.data.evidence_id,
      },
      ctx,
    );
    assert.equal(replacement.ok, true);
    if (!replacement.ok) return;

    const detail = service.getProject(first.data.project_id, ctx);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    const old = detail.data.evidence.find(
      (item) => item.evidence_id === verified.data.evidence_id,
    );
    assert.equal(old?.state, 'stale');
    assert.equal(old?.superseded_by, replacement.data.evidence_id);

    const crossProject = service.addEvidence(
      {
        project_id: second.data.project_id,
        label: 'Bad supersession',
        detail: 'Should fail.',
        state: 'verified',
        source_kind: 'manual',
        supersedes_id: replacement.data.evidence_id,
      },
      ctx,
    );
    assert.equal(crossProject.ok, false);
    if (crossProject.ok) return;
    assert.equal(crossProject.code, 'EVIDENCE_NOT_FOUND');
  });

  it('records decisions with supersession and appends project activity', () => {
    const { service } = makeService();
    const ctx = { actor: owner, correlation_id: 'corr_m3_decision' };
    const project = service.createProject(
      {
        name: 'Decision Project',
        description: 'Project with decisions.',
        project_type: 'operations',
      },
      ctx,
    );
    assert.equal(project.ok, true);
    if (!project.ok) return;

    const first = service.addDecision(
      {
        project_id: project.data.project_id,
        title: 'Launch channel',
        decision: 'Use the owner newsletter.',
        rationale: 'Lowest cost and auditable.',
      },
      ctx,
    );
    assert.equal(first.ok, true);
    if (!first.ok) return;

    const second = service.addDecision(
      {
        project_id: project.data.project_id,
        title: 'Launch channel',
        decision: 'Use the documentation site.',
        rationale: 'Owner changed the priority.',
        supersedes_decision_id: first.data.decision_id,
      },
      ctx,
    );
    assert.equal(second.ok, true);
    if (!second.ok) return;

    const detail = service.getProject(project.data.project_id, ctx);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;
    const old = detail.data.decisions.find(
      (item) => item.decision_id === first.data.decision_id,
    );
    assert.equal(old?.superseded_by, second.data.decision_id);
    assert.ok(
      detail.data.activity.some((item) => item.title === 'Decision recorded'),
    );
    assert.ok(
      detail.data.activity.some((item) => item.title === 'Project created'),
    );
  });

  it('denies agent writes and foreign managed-project linking', () => {
    const { service } = makeService();
    const ownerCtx = { actor: owner, correlation_id: 'corr_m3_owner' };
    const agentCtx = { actor: agentActor, correlation_id: 'corr_m3_agent' };

    const agentCreate = service.createProject(
      {
        name: 'Agent Attempt',
        description: 'Agents cannot create canonical projects.',
        project_type: 'research',
      },
      agentCtx,
    );
    assert.equal(agentCreate.ok, false);
    if (agentCreate.ok) return;
    assert.equal(agentCreate.code, 'OWNER_AUTHENTICATION_REQUIRED');

    const foreignManaged = service.ensureManagedProject(
      managedProject({ project_id: 'mproj_foreign', created_by: otherOwner.id }),
      ownerCtx,
    );
    assert.equal(foreignManaged.ok, false);
    if (foreignManaged.ok) return;
    assert.equal(foreignManaged.code, 'PROJECT_NOT_FOUND');
  });

  it('links managed and delegation projects to one canonical identity', () => {
    const { service } = makeService();
    const ctx = { actor: owner, correlation_id: 'corr_m3_link' };
    const managed = service.ensureManagedProject(managedProject(), ctx);
    assert.equal(managed.ok, true);
    if (!managed.ok) return;
    assert.equal(managed.data.managed_project_id, 'mproj_1');

    const again = service.ensureManagedProject(
      managedProject({ name: 'Tejaura Site v2', deployment_status: 'deployed' }),
      ctx,
    );
    assert.equal(again.ok, true);
    if (!again.ok) return;
    assert.equal(again.data.project_id, managed.data.project_id);
    assert.equal(again.data.name, 'Tejaura Site v2');
    assert.equal(again.data.status, 'active');

    const linked = service.ensureDelegationProject(
      {
        project_id: 'dproj_1',
        name: 'Mission Project',
        objective: 'Run a mission.',
        context: {},
        owner_id: owner.id,
      },
      ctx,
    );
    assert.equal(linked.ok, true);
    if (!linked.ok) return;
    assert.equal(linked.data.delegation_project_id, 'dproj_1');

    const wrongOwner = service.ensureDelegationProject(
      {
        project_id: 'dproj_2',
        name: 'Foreign Mission',
        objective: 'Should be denied.',
        context: {},
        owner_id: otherOwner.id,
      },
      ctx,
    );
    assert.equal(wrongOwner.ok, false);
    if (wrongOwner.ok) return;
    assert.equal(wrongOwner.code, 'PROJECT_NOT_FOUND');

    const relinked = service.linkProject(
      {
        project_id: managed.data.project_id,
        expected_version: managed.data.version,
        delegation_project_id: 'dproj_1',
      },
      ctx,
    );
    assert.equal(relinked.ok, false);
    if (relinked.ok) return;
    assert.equal(relinked.code, 'PROJECT_VERSION_CONFLICT');
  });
});
