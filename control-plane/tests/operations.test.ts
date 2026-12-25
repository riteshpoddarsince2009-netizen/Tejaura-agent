import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import {
  DailyBriefService,
  HealthService,
  MetricService,
  SqliteDailyBriefStore,
  SqliteHealthStore,
  SqliteMetricStore,
} from '../operations/index.ts';

const OWNER = 'owner_ops';
const cleanups: Array<() => void> = [];

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-ops-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, 'ops.db');
  const metricStore = new SqliteMetricStore({ dbPath });
  const healthStore = new SqliteHealthStore({ dbPath });
  const briefStore = new SqliteDailyBriefStore({ dbPath });
  cleanups.push(() => metricStore.close(), () => healthStore.close(), () => briefStore.close());
  const clock = () => new Date('2026-11-22T12:00:00.000Z');
  const metrics = new MetricService({ store: metricStore, clock });
  const health = new HealthService({ store: healthStore, clock });
  const briefs = new DailyBriefService({ store: briefStore, metrics, health, clock });
  return { metrics, health, briefs };
}

const ctx = {
  actor: { id: 'owner_ops', type: 'owner' as const },
  owner_id: OWNER,
  correlation_id: 'corr_ops',
};

describe('Metrics, daily brief, and health', () => {
  it('creates default metrics and reports them as unknown until sampled', () => {
    const h = harness();
    const summary = h.metrics.summary(OWNER);
    assert.ok(summary.length >= 7);
    const revenue = summary.find((item) => item.definition.key === 'revenue');
    assert.equal(revenue?.status, 'unknown');
    assert.equal(revenue?.latest, null);
  });

  it('rejects a measured sample with no real source', () => {
    const h = harness();
    const result = h.metrics.record(ctx, {
      key: 'revenue',
      value: 100,
      source: 'not-connected',
      quality: 'measured',
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, 'MEASURED_REQUIRES_SOURCE');
  });

  it('records measured revenue and computes a delta against the prior sample', () => {
    const h = harness();
    const first = h.metrics.record(ctx, {
      key: 'revenue',
      value: 100_000,
      source: 'stripe_export',
      quality: 'measured',
      recorded_at: '2026-11-20T00:00:00.000Z',
    });
    const second = h.metrics.record(ctx, {
      key: 'revenue',
      value: 120_000,
      source: 'stripe_export',
      quality: 'measured',
      recorded_at: '2026-11-21T00:00:00.000Z',
    });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    const revenue = h.metrics.summary(OWNER).find((item) => item.definition.key === 'revenue');
    assert.equal(revenue?.status, 'measured');
    assert.equal(revenue?.delta, 20_000);
  });

  it('does not invent missing business numbers in the daily brief', () => {
    const h = harness();
    h.metrics.record(ctx, {
      key: 'revenue',
      value: 50_000,
      source: 'owner_export',
      quality: 'measured',
    });
    h.metrics.recordNotConnected(ctx, 'qualified_leads');
    const brief = h.briefs.generate(OWNER, '2026-11-22');
    assert.match(brief.summary, /Measured metrics: 1/);
    assert.match(brief.summary, /Unavailable metrics:/);
    assert.ok(brief.missing_data.includes('qualified_leads'));
    assert.ok(brief.missing_data.includes('cost'));
    assert.ok(brief.decisions.some((decision) => decision.includes('Do not infer')));
  });

  it('includes organisation runtime health in the daily brief', () => {
    const h = harness();
    h.briefs.setOrganisationHealthProvider(() => ({
      generated_at: '2026-11-22T12:00:00.000Z',
      status: 'degraded',
      chiefs: { total: 9, ready: 8, blocked: 1, items: [] },
      dispatches: {
        total: 3,
        queued: 1,
        running: 1,
        completed: 1,
        failed: 0,
        blocked: 0,
        stale: 1,
        open: 2,
      },
      executors: { specialist_assignments: 2, chief_assignments: 1 },
      stale_after_minutes: 15,
      blockers: ['DISPATCH_STALE:orgdispatch_stale'],
    }));
    const brief = h.briefs.generate(OWNER, '2026-11-22');
    assert.match(brief.summary, /Organisation health: degraded/);
    assert.match(brief.summary, /Organisation chiefs: 8\/9 ready/);
    assert.match(
      brief.summary,
      /Organisation dispatches: 2 open, 0 failed, 1 stale/,
    );
    assert.match(
      brief.summary,
      /Organisation executors: 2 specialist assignment\(s\), 1 chief assignment\(s\)/,
    );
    assert.ok(
      brief.decisions.some((decision) =>
        decision.includes('stale organisation dispatch'),
      ),
    );
    assert.ok(
      brief.decisions.some((decision) =>
        decision.includes('blocked department chief'),
      ),
    );
  });

  it('opens and resolves an incident from health transitions', () => {
    const h = harness();
    h.health.record(OWNER, 'api', 'unhealthy', 'Database connection failed.');
    let snapshot = h.health.snapshot(OWNER);
    assert.equal(snapshot.open_incidents.length, 1);
    assert.equal(snapshot.open_incidents[0]?.severity, 'high');
    h.health.record(OWNER, 'api', 'healthy', 'Recovered.');
    snapshot = h.health.snapshot(OWNER);
    assert.equal(snapshot.open_incidents.length, 0);
    assert.equal(h.health.listIncidents(OWNER, 'resolved').length, 1);
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
