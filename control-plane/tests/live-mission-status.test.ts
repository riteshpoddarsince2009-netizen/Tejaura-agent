import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  classifyMissionExecution,
  classifyResearchEvidence,
  isRealLocalModelProvenance,
  isVerifiedDeliverable,
} from '../../scripts/live-mission-status.ts';

const localProvenance = {
  kind: 'real_local_model',
  mock: false,
  provider_scope: 'local',
  external_transmission: false,
  data_class: 'C',
};

const sha = 'a'.repeat(64);
const verifiedDeliverable = {
  path: '/tmp/project-plan.json',
  exists: true,
  bytes: 100,
  sha256: sha,
  read_back_verified: true,
  parsed: true,
  provenance: {
    file_path: '/tmp/project-plan.json',
    sha256: sha,
    read_back_verified: true,
  },
};

describe('Live mission status classification', () => {
  it('accepts only a real local model with local scope and a data class', () => {
    assert.equal(isRealLocalModelProvenance(localProvenance), true);
    assert.equal(
      isRealLocalModelProvenance({ ...localProvenance, provider_scope: 'external' }),
      false,
    );
    assert.equal(
      isRealLocalModelProvenance({ ...localProvenance, external_transmission: true }),
      false,
    );
    assert.equal(
      isRealLocalModelProvenance({ ...localProvenance, data_class: null }),
      false,
    );
    assert.equal(isRealLocalModelProvenance({ ...localProvenance, mock: true }), false);
  });

  it('requires file read-back evidence to match the file on disk', () => {
    assert.equal(isVerifiedDeliverable(verifiedDeliverable), true);
    assert.equal(
      isVerifiedDeliverable({
        ...verifiedDeliverable,
        provenance: { ...verifiedDeliverable.provenance, sha256: 'b'.repeat(64) },
      }),
      false,
    );
    assert.equal(
      isVerifiedDeliverable({ ...verifiedDeliverable, read_back_verified: false }),
      false,
    );
    assert.equal(isVerifiedDeliverable({ ...verifiedDeliverable, parsed: false }), false);
  });

  it('classifies execution separately from research capability', () => {
    const base = {
      mission_status: 'completed',
      step_statuses: {
        research: 'succeeded',
        analytics: 'succeeded',
        deliverable: 'succeeded',
        qa: 'succeeded',
      },
      research_provenance: localProvenance,
      analytics_provenance: localProvenance,
      deliverable: verifiedDeliverable,
      qa_verdict: 'pass_with_findings',
    };
    assert.equal(classifyMissionExecution(base), 'REAL PASS');
    assert.equal(
      classifyMissionExecution({ ...base, qa_verdict: 'fail' }),
      'REAL PARTIAL PASS',
    );
    assert.equal(
      classifyMissionExecution({ ...base, qa_verdict: null }),
      'REAL PARTIAL PASS',
    );
    assert.equal(
      classifyMissionExecution({ ...base, mission_status: 'failed' }),
      'REAL FAIL',
    );
    assert.equal(
      classifyMissionExecution({ ...base, mission_status: null }),
      'BLOCKED',
    );
    assert.equal(
      classifyMissionExecution({
        ...base,
        research_provenance: { ...localProvenance, provider_scope: 'external' },
      }),
      'REAL PARTIAL PASS',
    );
  });

  it('does not call synthetic or supplied-only research a full pass', () => {
    assert.equal(
      classifyResearchEvidence(
        'model_synthesis_of_supplied_synthetic_instruction',
        false,
      ),
      'REAL PARTIAL PASS',
    );
    assert.equal(
      classifyResearchEvidence('model_synthesis_of_supplied_sources', false),
      'REAL PARTIAL PASS',
    );
    assert.equal(
      classifyResearchEvidence('model_synthesis_of_supplied_sources', true),
      'REAL FAIL',
    );
  });
});
