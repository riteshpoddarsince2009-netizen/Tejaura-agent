import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MODEL_GROUP_POLICIES,
  validateModelGroupPolicies,
} from '../router/model-group-policy.ts';

describe('Model group fallback policy', () => {
  it('validates every configured group and requires local-first fallback', () => {
    const validation = validateModelGroupPolicies();
    assert.equal(validation.valid, true, validation.errors.join('; '));
    assert.ok(MODEL_GROUP_POLICIES.length >= 8);
    for (const policy of MODEL_GROUP_POLICIES) {
      assert.equal(policy.paid_api_allowed, false);
      assert.equal(policy.fallback_order[0], 'local_registry');
      assert.equal(policy.external_requires_owner_approval, true);
      assert.ok(policy.preferred_local_model_ids.length > 0);
    }
  });

  it('rejects a paid or external fallback without owner approval', () => {
    const invalid = [
      {
        ...MODEL_GROUP_POLICIES[0],
        paid_api_allowed: true,
        fallback_order: ['owner_approved_external'] as const,
        external_requires_owner_approval: false,
      },
    ];
    const validation = validateModelGroupPolicies(invalid as never);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some((error) => error.includes('paid_api_allowed')));
    assert.ok(validation.errors.some((error) => error.includes('local_registry')));
    assert.ok(validation.errors.some((error) => error.includes('owner approval')));
  });
});
