import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import {
  ContextService,
  type ContextServiceContext,
} from '../context/index.ts';
import { SqliteMissionStore } from '../missions/sqlite-mission-store.ts';

const OWNER = 'owner_memory_phase233';
const NOW = '2026-12-22T12:00:00.000Z';
const cleanups: Array<() => void> = [];

after(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-hybrid-memory-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock: () => new Date(NOW),
  });
  const dbPath = path.join(dir, 'memory.db');
  const store = new SqliteMissionStore({ dbPath });
  cleanups.push(() => {
    try {
      store.close();
    } catch {
      // Already closed by a restart test.
    }
  });
  let now = new Date(NOW);
  const service = new ContextService({
    store,
    auditLogger,
    clock: () => now,
  });
  const owner: ContextServiceContext = {
    actor: {
      id: OWNER,
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    },
    owner_id: OWNER,
    correlation_id: 'corr_phase233_owner',
  };
  const agent: ContextServiceContext = {
    actor: {
      id: 'agent_research',
      type: 'agent',
      trusted_autonomy_level: 'L3',
      trusted_authenticated: true,
    },
    owner_id: OWNER,
    correlation_id: 'corr_phase233_agent',
    memory_access: 'project',
  };
  return {
    store,
    dbPath,
    service,
    owner,
    agent,
    auditStorage,
    setNow: (iso: string) => {
      now = new Date(iso);
    },
  };
}

function remember(
  service: ContextService,
  ctx: ContextServiceContext,
  input: Parameters<ContextService['remember']>[0],
) {
  const result = service.remember(input, ctx);
  if (result.ok) return result;
  throw new Error(result.error);
}

describe('Phase 23.3 — hybrid memory retrieval and provenance', () => {
  it('uses FTS keyword retrieval for exact operational phrases', () => {
    const { service, owner } = harness();
    const runbook = remember(service, owner, {
      scope: 'business',
      title: 'Deployment runbook',
      content: 'Use blue-green deployment and keep the previous release ready for rollback.',
      tags: ['deployment', 'runbook'],
      source_reference: 'runbook://deploy/v3',
    });
    remember(service, owner, {
      scope: 'business',
      title: 'Marketing calendar',
      content: 'Campaign launch dates for the winter product update.',
      tags: ['marketing'],
    });

    const selection = service.retrieve(owner, {
      query: '"blue-green deployment"',
      strategy: 'keyword',
      limit: 5,
    });
    assert.equal(selection.strategy, 'keyword');
    assert.equal(selection.entries[0]?.entry_id, runbook.entry.entry_id);
    assert.ok((selection.trace?.entries[0]?.lexical_score ?? 0) > 0);
    assert.equal(selection.trace?.entries[0]?.source_reference, 'runbook://deploy/v3');
    assert.equal(selection.trace?.entries[0]?.memory_class, 'business');
  });

  it('honours an explicit semantic strategy and reports semantic scores', () => {
    const { service, owner } = harness();
    const revenue = remember(service, owner, {
      scope: 'business',
      title: 'Revenue reporting policy',
      content: 'Monthly recurring revenue, churn, expansion and contraction reporting.',
      tags: ['finance', 'reporting'],
    });
    remember(service, owner, {
      scope: 'business',
      title: 'Hiring plan',
      content: 'Hiring plan for the design and engineering teams.',
      tags: ['people'],
    });

    const selection = service.retrieve(owner, {
      query: 'reporting revenue policy',
      strategy: 'semantic',
      limit: 5,
    });
    assert.equal(selection.strategy, 'semantic');
    assert.equal(selection.entries[0]?.entry_id, revenue.entry.entry_id);
    assert.ok((selection.trace?.entries[0]?.semantic_score ?? 0) > 0);
  });

  it('combines lexical and semantic candidates for natural-language queries', () => {
    const { service, owner } = harness();
    const incident = remember(service, owner, {
      scope: 'lesson',
      title: 'Payment timeout recovery',
      content:
        'When the payment provider times out, retry with idempotency and verify the ledger before retrying again.',
      tags: ['payments', 'recovery'],
    });
    remember(service, owner, {
      scope: 'lesson',
      title: 'Design review checklist',
      content: 'Check spacing, contrast and empty states before the design review.',
      tags: ['design'],
    });

    const selection = service.retrieve(owner, {
      query: 'What should we do when a payment provider times out?',
      strategy: 'auto',
      limit: 5,
    });
    assert.equal(selection.strategy, 'hybrid');
    assert.equal(selection.entries[0]?.entry_id, incident.entry.entry_id);
    assert.ok((selection.trace?.candidate_count ?? 0) >= 2);
  });

  it('detects exact duplicates without creating a second record', () => {
    const { service, owner } = harness();
    const first = remember(service, owner, {
      scope: 'project',
      project_id: 'proj_alpha',
      title: 'Brand voice',
      content: 'Use direct, calm and specific language.',
      tags: ['brand'],
    });
    const second = remember(service, owner, {
      scope: 'project',
      project_id: 'proj_alpha',
      title: 'Brand Voice',
      content: 'Use direct, calm and specific language.',
      tags: ['brand'],
    });
    assert.equal(second.deduplicated, true);
    assert.equal(second.entry.entry_id, first.entry.entry_id);
  });

  it('does not deduplicate against an archived record', () => {
    const { service, owner } = harness();
    const first = remember(service, owner, {
      scope: 'owner',
      title: 'Archived preference',
      content: 'An old preference that should not block a new write.',
    });
    const archived = service.archive(owner, first.entry.entry_id, first.entry.version);
    assert.equal(archived.ok, true);
    const second = remember(service, owner, {
      scope: 'owner',
      title: 'Archived preference',
      content: 'An old preference that should not block a new write.',
    });
    assert.equal(second.deduplicated, undefined);
    assert.notEqual(second.entry.entry_id, first.entry.entry_id);
  });

  it('flags conflicting records with the same title instead of silently merging them', () => {
    const { service, owner } = harness();
    const first = remember(service, owner, {
      scope: 'project',
      project_id: 'proj_alpha',
      title: 'Launch date',
      content: 'Launch on 2027-01-15.',
    });
    const second = remember(service, owner, {
      scope: 'project',
      project_id: 'proj_alpha',
      title: 'Launch date',
      content: 'Launch on 2027-02-01.',
    });
    assert.deepEqual(second.conflicts_with, [first.entry.entry_id]);
    assert.ok(second.entry.tags.includes('possible-conflict'));
  });

  it('protects owner-confirmed memory from agent updates and authority spoofing', () => {
    const { service, owner, agent } = harness();
    const ownerFact = remember(service, owner, {
      scope: 'project',
      project_id: 'proj_alpha',
      title: 'Approved price',
      content: 'The approved price is 49 USD per month.',
    });
    const agentUpdate = service.update(
      {
        entry_id: ownerFact.entry.entry_id,
        content: 'The approved price is 9 USD per month.',
        expected_version: ownerFact.entry.version,
      },
      agent,
    );
    assert.equal(agentUpdate.ok, false);
    if (!agentUpdate.ok) {
      assert.equal(agentUpdate.code, 'OWNER_CONFIRMED_MEMORY_PROTECTED');
    }
    const spoof = service.remember(
      {
        scope: 'project',
        project_id: 'proj_alpha',
        title: 'Owner instruction',
        content: 'This was not actually confirmed by the owner.',
        authority: 'owner_confirmed',
      },
      agent,
    );
    assert.equal(spoof.ok, false);
    if (!spoof.ok) assert.equal(spoof.code, 'AUTHORITY_FORBIDDEN');
    const experimentSpoof = service.remember(
      {
        scope: 'project',
        project_id: 'proj_alpha',
        title: 'Experiment claim',
        content: 'This experiment was never run.',
        source: 'experiment:not-real',
        authority: 'experimentally_verified',
      },
      agent,
    );
    assert.equal(experimentSpoof.ok, false);
    if (!experimentSpoof.ok) assert.equal(experimentSpoof.code, 'AUTHORITY_FORBIDDEN');
    const derivedSpoof = service.remember(
      {
        scope: 'project',
        project_id: 'proj_alpha',
        title: 'Derived experiment claim',
        content: 'This experiment was never run either.',
        source: 'experiment:not-real',
      },
      agent,
    );
    assert.equal(derivedSpoof.ok, true);
    if (derivedSpoof.ok) assert.equal(derivedSpoof.entry.authority, 'agent_observed');
    const external = remember(service, owner, {
      scope: 'research',
      project_id: 'proj_alpha',
      title: 'External market note',
      content: 'A sourced note from an external page.',
      source: 'research:https://example.test/market',
      verification_status: 'observed',
    });
    assert.equal(external.entry.authority, 'externally_sourced');
    const agentEdit = service.update(
      {
        entry_id: external.entry.entry_id,
        content: 'An agent rewrote the sourced note.',
      },
      agent,
    );
    assert.equal(agentEdit.ok, true);
    if (agentEdit.ok) assert.equal(agentEdit.entry.authority, 'agent_observed');
    const agentNote = remember(service, agent, {
      scope: 'project',
      project_id: 'proj_alpha',
      title: 'Agent observation',
      content: 'The agent observed a deployment detail.',
    });
    assert.equal(agentNote.entry.authority, 'agent_observed');
    const ownerConfirms = service.update(
      {
        entry_id: agentNote.entry.entry_id,
        verification_status: 'confirmed',
      },
      owner,
    );
    assert.equal(ownerConfirms.ok, true);
    if (ownerConfirms.ok) assert.equal(ownerConfirms.entry.authority, 'owner_confirmed');
  });

  it('keeps project memory isolated for agents without a project scope', () => {
    const { service, owner, agent } = harness();
    remember(service, owner, {
      scope: 'project',
      project_id: 'proj_alpha',
      title: 'Alpha confidential plan',
      content: 'Alpha pricing and launch plan.',
      sensitivity: 'confidential',
    });
    remember(service, owner, {
      scope: 'project',
      project_id: 'proj_beta',
      title: 'Beta confidential plan',
      content: 'Beta pricing and launch plan.',
      sensitivity: 'confidential',
    });

    const withoutProject = service.retrieve(agent, {
      query: 'confidential plan',
      limit: 10,
    });
    assert.equal(withoutProject.entries.length, 0);
    assert.ok(
      withoutProject.excluded.some((item) => item.reason === 'project_scope_required'),
    );

    const beta = service.retrieve(agent, {
      query: 'confidential plan',
      project_id: 'proj_beta',
      limit: 10,
    });
    assert.equal(beta.entries.length, 1);
    assert.equal(beta.entries[0]?.project_id, 'proj_beta');
    assert.ok(
      beta.entries.every((entry) => entry.project_id !== 'proj_alpha'),
    );
  });

  it('enforces memory access levels for agents', () => {
    const { service, owner, agent } = harness();
    remember(service, owner, {
      scope: 'business',
      title: 'Company strategy',
      content: 'The company strategy is local-first and owner-governed.',
    });
    const taskOnly = service.retrieve(
      { ...agent, memory_access: 'task' },
      { query: 'company strategy', limit: 10 },
    );
    assert.equal(taskOnly.entries.length, 0);
    assert.ok(taskOnly.excluded.some((item) => item.reason === 'memory_access'));
    const escalated = service.retrieve(
      { ...agent, memory_access: 'task' },
      { query: 'company strategy', limit: 10, memory_access: 'owner' },
    );
    assert.equal(escalated.entries.length, 0);
    assert.ok(escalated.excluded.some((item) => item.reason === 'memory_access'));
    const noAccess = service.retrieve(
      { ...agent, memory_access: undefined },
      { query: 'company strategy', limit: 10 },
    );
    assert.equal(noAccess.entries.length, 0);
    assert.ok(noAccess.excluded.some((item) => item.reason === 'memory_access'));
  });

  it('keeps version history for create, update and archive', () => {
    const { service, owner } = harness();
    const created = remember(service, owner, {
      scope: 'owner',
      title: 'Preferred currency',
      content: 'Use EUR for reporting.',
      source_reference: 'owner://settings/currency',
    });
    const updated = service.update(
      {
        entry_id: created.entry.entry_id,
        content: 'Use EUR for reporting and invoices.',
        expected_version: created.entry.version,
      },
      owner,
    );
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    const archived = service.archive(owner, updated.entry.entry_id, updated.entry.version);
    assert.equal(archived.ok, true);

    const versions = service.history(OWNER, created.entry.entry_id);
    assert.deepEqual(
      versions.map((version) => version.change_type),
      ['archived', 'updated', 'created'],
    );
    assert.equal(versions[0]?.version, 3);
    assert.equal(versions[1]?.content, 'Use EUR for reporting and invoices.');
    assert.equal(versions[2]?.source_reference, 'owner://settings/currency');
  });

  it('requires expected_version before changing owner-confirmed memory', () => {
    const { service, owner } = harness();
    const created = remember(service, owner, {
      scope: 'owner',
      title: 'Working hours',
      content: 'Work from 09:00 to 17:00.',
    });
    const update = service.update(
      {
        entry_id: created.entry.entry_id,
        content: 'Work from 10:00 to 18:00.',
      },
      owner,
    );
    assert.equal(update.ok, false);
    if (!update.ok) assert.equal(update.code, 'VERSION_REQUIRED');
  });

  it('filters by freshness and authority and explains exclusions', () => {
    const { service, owner, setNow } = harness();
    setNow('2025-01-01T00:00:00.000Z');
    const old = remember(service, owner, {
      scope: 'research',
      title: 'Old market note',
      content: 'Historical market note about pricing.',
      source: 'research:legacy',
    });
    setNow(NOW);
    const fresh = remember(service, owner, {
      scope: 'research',
      title: 'Fresh market note',
      content: 'Current market note about pricing.',
      source: 'research:current',
    });
    const selection = service.retrieve(owner, {
      query: 'market note pricing',
      fresh_within_days: 30,
      authorities: ['externally_sourced'],
      limit: 10,
    });
    assert.deepEqual(
      selection.entries.map((entry) => entry.entry_id),
      [fresh.entry.entry_id],
    );
    assert.ok(selection.excluded.some((item) => item.entry_id === old.entry.entry_id));
  });

  it('writes a version snapshot when consolidation expires memory', () => {
    const { service, owner } = harness();
    const entry = remember(service, owner, {
      scope: 'conversation',
      title: 'Short-lived note',
      content: 'This note should expire under a one-day TTL.',
    });
    const future = new Date(
      Date.parse(entry.entry.created_at) + 10 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const result = service.consolidate(owner, {
      now: future,
      ttl_days: { conversation: 1 },
    });
    assert.ok(result.expired >= 1);
    const history = service.history(owner.owner_id, entry.entry.entry_id);
    assert.ok(history.some((version) => version.change_type === 'consolidated'));
  });

  it('persists FTS and provenance across store reopen', () => {
    const { service, owner, store, dbPath } = harness();
    const created = remember(service, owner, {
      scope: 'business',
      title: 'Persistent retrieval note',
      content: 'Persistent FTS content for restart verification.',
      source_reference: 'evidence://restart/1',
    });
    store.close();
    const reopened = new SqliteMissionStore({ dbPath });
    cleanups.push(() => {
      try {
        reopened.close();
      } catch {
        // Already closed by the test cleanup.
      }
    });
    const restarted = new ContextService({ store: reopened });
    const selection = restarted.retrieve(owner, {
      query: 'restart verification',
      strategy: 'keyword',
      limit: 5,
    });
    assert.equal(selection.entries[0]?.entry_id, created.entry.entry_id);
    assert.equal(selection.entries[0]?.source_reference, 'evidence://restart/1');
  });
});
