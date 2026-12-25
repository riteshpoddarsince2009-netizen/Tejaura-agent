import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { AuditLogger, InMemoryAuditStorage } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import {
  ASSURANCE_RESPONSIBILITIES,
  AssuranceService,
  REQUIRED_CHECKS,
  SqliteAssuranceStore,
  type AssuranceContext,
  type AssuranceEvidenceInput,
  type AssuranceReleaseInput,
  type AssuranceResponsibility,
} from '../assurance/index.ts';

const OWNER = 'owner_assurance';
const PRODUCER = 'agent_builder';
const REVIEWER = 'agent_independent_reviewer';
const NOW = new Date('2026-11-22T12:00:00.000Z');

const ownerActor: PolicyActor = {
  id: OWNER,
  type: 'owner',
  trusted_autonomy_level: 'L4',
  trusted_authenticated: true,
};

const ownerCtx: AssuranceContext = {
  actor: ownerActor,
  owner_id: OWNER,
  correlation_id: 'corr_assurance_test',
};

const agentCtx: AssuranceContext = {
  actor: {
    id: PRODUCER,
    type: 'agent',
    trusted_autonomy_level: 'L3',
    trusted_authenticated: true,
  },
  owner_id: OWNER,
  correlation_id: 'corr_assurance_agent',
};

const cleanups: Array<() => void> = [];

function harness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-assurance-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteAssuranceStore({ dbPath: path.join(dir, 'assurance.db') });
  cleanups.push(() => store.close());
  let current = new Date(NOW);
  const clock = () => current;
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
  });
  return {
    service: new AssuranceService({ store, auditLogger, clock }),
    store,
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

function releaseInput(overrides: Partial<AssuranceReleaseInput> = {}): AssuranceReleaseInput {
  return {
    product_id: 'prod_checkout',
    project_id: 'proj_checkout',
    mission_id: 'mis_checkout',
    artifact_hash: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
    target_environment: 'production',
    scope: {
      has_frontend: true,
      has_backend: true,
      handles_payments: true,
      handles_personal_data: true,
      public_facing: true,
    },
    acceptance_criteria: ['A customer can pay and receive a confirmed order.'],
    ...overrides,
  };
}

function checksFor(responsibility: AssuranceResponsibility): Record<string, boolean> {
  return Object.fromEntries(REQUIRED_CHECKS[responsibility].map((check) => [check, true]));
}

function evidenceInput(
  responsibility: AssuranceResponsibility,
  overrides: Partial<AssuranceEvidenceInput> = {},
): AssuranceEvidenceInput {
  return {
    responsibility,
    title: `${responsibility} evidence`,
    status: 'tested_passed',
    produced_by: PRODUCER,
    reviewed_by: REVIEWER,
    evidence_refs: [`evidence/${responsibility}.json`],
    test_result: {
      executed: true,
      command: `npm run test:${responsibility}`,
      exit_code: 0,
      passed: 4,
      failed: 0,
      skipped: 0,
      duration_ms: 1_200,
      environment: 'sandbox',
    },
    checks: checksFor(responsibility),
    ...overrides,
  };
}

function addAllEvidence(service: AssuranceService, releaseId: string): void {
  for (const responsibility of ASSURANCE_RESPONSIBILITIES) {
    const result = service.recordEvidence(
      ownerCtx,
      releaseId,
      evidenceInput(responsibility),
    );
    assert.equal(result.ok, true, `${responsibility} evidence should be accepted`);
  }
}

after(() => {
  for (const fn of cleanups.reverse()) fn();
});

describe('Production assurance gate — evidence and independence', () => {
  it('requires an immutable artifact hash for production releases', () => {
    const { service } = harness();
    const result = service.createRelease(ownerCtx, releaseInput({ artifact_hash: null }));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'ARTIFACT_HASH_REQUIRED');
  });

  it('rejects a tested_passed claim without an executed test result', () => {
    const { service } = harness();
    const created = service.createRelease(ownerCtx, releaseInput());
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const result = service.recordEvidence(
      ownerCtx,
      created.data.release_id,
      evidenceInput('quality', {
        test_result: {
          executed: false,
          command: 'npm test',
          exit_code: 0,
          passed: 0,
          failed: 0,
          skipped: 0,
          duration_ms: 0,
          environment: 'sandbox',
        },
      }),
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'EXECUTION_EVIDENCE_REQUIRED');
  });

  it('blocks a production gate when required evidence is missing', () => {
    const { service } = harness();
    const created = service.createRelease(ownerCtx, releaseInput());
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const evaluated = service.evaluate(ownerCtx, created.data.release_id);
    assert.equal(evaluated.ok, true);
    if (!evaluated.ok) return;
    assert.equal(evaluated.data.release.status, 'blocked');
    assert.equal(evaluated.data.release.gate_decision?.decision, 'blocked');
    assert.deepEqual(
      evaluated.data.release.gate_decision?.missing_responsibilities.sort(),
      [...ASSURANCE_RESPONSIBILITIES].sort(),
    );
  });

  it('blocks self-review for quality, security, payments, and production', () => {
    const { service, advance } = harness();
    const created = service.createRelease(ownerCtx, releaseInput());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    addAllEvidence(service, created.data.release_id);
    advance(1_000);
    const selfReviewed = service.recordEvidence(
      ownerCtx,
      created.data.release_id,
      evidenceInput('quality', { reviewed_by: PRODUCER }),
    );
    assert.equal(selfReviewed.ok, true);

    const evaluated = service.evaluate(ownerCtx, created.data.release_id);
    assert.equal(evaluated.ok, true);
    if (!evaluated.ok) return;
    assert.equal(evaluated.data.release.status, 'blocked');
    assert.ok(
      evaluated.data.release.gate_decision?.blockers.some(
        (blocker) => blocker.code === 'SELF_REVIEW_FORBIDDEN',
      ),
    );
  });

  it('blocks payment evidence when a required payment safeguard is missing', () => {
    const { service } = harness();
    const created = service.createRelease(ownerCtx, releaseInput());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    for (const responsibility of ASSURANCE_RESPONSIBILITIES) {
      if (responsibility === 'payments') continue;
      service.recordEvidence(ownerCtx, created.data.release_id, evidenceInput(responsibility));
    }
    service.recordEvidence(
      ownerCtx,
      created.data.release_id,
      evidenceInput('payments', {
        checks: { ...checksFor('payments'), reconciliation_verified: false },
      }),
    );

    const evaluated = service.evaluate(ownerCtx, created.data.release_id);
    assert.equal(evaluated.ok, true);
    if (!evaluated.ok) return;
    assert.equal(evaluated.data.release.status, 'blocked');
    assert.ok(
      evaluated.data.release.gate_decision?.blockers.some(
        (blocker) =>
          blocker.code === 'CHECK_FAILED' &&
          blocker.message.includes('reconciliation_verified'),
      ),
    );
  });

  it('blocks a tested_failed record even when a passing record exists', () => {
    const { service } = harness();
    const created = service.createRelease(ownerCtx, releaseInput());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    addAllEvidence(service, created.data.release_id);
    service.recordEvidence(
      ownerCtx,
      created.data.release_id,
      evidenceInput('security', {
        status: 'tested_failed',
        test_result: {
          executed: true,
          command: 'npm run security:scan',
          exit_code: 1,
          passed: 3,
          failed: 1,
          skipped: 0,
          duration_ms: 800,
          environment: 'sandbox',
        },
      }),
    );

    const evaluated = service.evaluate(ownerCtx, created.data.release_id);
    assert.equal(evaluated.ok, true);
    if (!evaluated.ok) return;
    assert.equal(evaluated.data.release.status, 'blocked');
    assert.ok(
      evaluated.data.release.gate_decision?.blockers.some(
        (blocker) => blocker.code === 'EVIDENCE_FAILED',
      ),
    );
  });

  it('requires owner approval bound to the exact artifact hash', () => {
    const { service } = harness();
    const created = service.createRelease(ownerCtx, releaseInput());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    addAllEvidence(service, created.data.release_id);

    const evaluated = service.evaluate(ownerCtx, created.data.release_id);
    assert.equal(evaluated.ok, true);
    if (!evaluated.ok) return;
    assert.equal(evaluated.data.release.status, 'awaiting_owner');
    assert.equal(evaluated.data.release.gate_decision?.decision, 'awaiting_owner');

    const agentApproval = service.approve(agentCtx, created.data.release_id, {
      artifact_hash: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
      reason: 'Agent tries to approve.',
    });
    assert.equal(agentApproval.ok, false);
    if (!agentApproval.ok) assert.equal(agentApproval.code, 'ASSURANCE_OWNER_ONLY');

    const wrongHash = service.approve(ownerCtx, created.data.release_id, {
      artifact_hash: 'sha256:2222222222222222222222222222222222222222222222222222222222222222',
      reason: 'Owner approves a different artifact.',
    });
    assert.equal(wrongHash.ok, false);
    if (!wrongHash.ok) assert.equal(wrongHash.code, 'ARTIFACT_HASH_MISMATCH');

    const approved = service.approve(ownerCtx, created.data.release_id, {
      artifact_hash: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
      reason: 'Owner reviewed the evidence bundle and approves this exact artifact.',
    });
    assert.equal(approved.ok, true);
    if (!approved.ok) return;
    assert.equal(approved.data.status, 'approved');
    assert.equal(approved.data.approved_by, OWNER);

    const deployCheck = service.assertApprovedForDeploy({
      ownerId: OWNER,
      releaseId: created.data.release_id,
      projectId: 'proj_checkout',
      artifactHash: 'sha256:1111111111111111111111111111111111111111111111111111111111111111',
    });
    assert.equal(deployCheck.ok, true);

    const mismatchedProject = service.assertApprovedForDeploy({
      ownerId: OWNER,
      releaseId: created.data.release_id,
      projectId: 'proj_other',
    });
    assert.equal(mismatchedProject.ok, false);
    if (!mismatchedProject.ok) assert.equal(mismatchedProject.code, 'RELEASE_PROJECT_MISMATCH');
  });

  it('marks a complete staging release ready without production owner approval', () => {
    const { service } = harness();
    const created = service.createRelease(
      ownerCtx,
      releaseInput({
        target_environment: 'staging',
        artifact_hash: null,
        scope: {
          has_frontend: true,
          has_backend: true,
          handles_payments: false,
          handles_personal_data: false,
          public_facing: false,
        },
      }),
    );
    assert.equal(created.ok, true);
    if (!created.ok) return;
    for (const responsibility of ['frontend', 'backend', 'quality', 'production'] as const) {
      service.recordEvidence(ownerCtx, created.data.release_id, evidenceInput(responsibility));
    }
    const evaluated = service.evaluate(ownerCtx, created.data.release_id);
    assert.equal(evaluated.ok, true);
    if (!evaluated.ok) return;
    assert.equal(evaluated.data.release.status, 'ready');
    assert.equal(evaluated.data.release.gate_decision?.decision, 'ready');
  });

  it('blocks credentials and sensitive data in assurance evidence', () => {
    const { service } = harness();
    const created = service.createRelease(ownerCtx, releaseInput());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const result = service.recordEvidence(
      ownerCtx,
      created.data.release_id,
      evidenceInput('security', {
        details: { note: 'password=supersecretvalue' },
      }),
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'SENSITIVE_EVIDENCE_BLOCKED');
  });

  it('denies non-owner access to the gate', () => {
    const { service } = harness();
    const denied = service.createRelease(agentCtx, releaseInput());
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, 'ASSURANCE_OWNER_ONLY');
  });
});
