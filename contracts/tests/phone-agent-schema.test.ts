import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import Ajv2020Module from 'ajv/dist/2020.js';
import type { AnySchema } from 'ajv';

import phoneActionSchema from '../phone-action.schema.json' with { type: 'json' };
import phoneRoutineSchema from '../phone-routine.schema.json' with { type: 'json' };

type Ajv2020Constructor = typeof Ajv2020Module;
const Ajv2020 =
  (Ajv2020Module as unknown as { default?: Ajv2020Constructor }).default ??
  Ajv2020Module;

function validAction() {
  return {
    action_id: 'phact_12345678-1234-4234-8234-123456789abc',
    device_id: 'dev_12345678-1234-4234-8234-123456789abc',
    action_type: 'navigate_ui',
    app_package: 'com.example.notes',
    title: 'Tap search',
    preview: {
      text: 'Tap search in com.example.notes',
      app_package: 'com.example.notes',
      steps: ['Tap search'],
      screenshot_required: true,
    },
    payload: { selector: 'search' },
    risk: 'confirm',
    status: 'pending_owner',
    requires_confirmation: true,
    safe_action: false,
    routine_id: null,
    requested_by: 'owner_schema',
    requested_at: '2026-11-22T21:00:00.000Z',
    approved_by: null,
    approved_at: null,
    denied_reason: null,
    dispatched_at: null,
    completed_at: null,
    result: null,
    failure_code: null,
    expires_at: '2026-11-22T21:10:00.000Z',
    created_at: '2026-11-22T21:00:00.000Z',
    updated_at: '2026-11-22T21:00:00.000Z',
    evidence: [
      {
        evidence_id: 'phev_schema',
        kind: 'screenshot',
        sha256: 'a'.repeat(64),
        storage_ref: 'phone-evidence/owner-pixel/action.png',
        captured_at: '2026-11-22T21:00:01.000Z',
      },
    ],
  };
}

function validRoutine() {
  return {
    routine_id: 'phrou_12345678-1234-4234-8234-123456789abc',
    name: 'Check order status',
    description: 'Open the store and read the order notification.',
    status: 'draft',
    steps: [
      { action_type: 'open_app', app_package: 'com.example.store', title: 'Open the store app' },
      { action_type: 'read_notification', title: 'Read order notification' },
    ],
    approved_by: null,
    approved_at: null,
    created_at: '2026-11-22T21:00:00.000Z',
    updated_at: '2026-11-22T21:00:00.000Z',
  };
}

describe('Phone agent JSON Schemas', () => {
  it('accepts a valid phone action and rejects additional properties', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(phoneActionSchema as AnySchema);
    assert.equal(validate(validAction()), true, JSON.stringify(validate.errors));
    assert.equal(validate({ ...validAction(), routes: ['/bypass'] }), false);
    assert.equal(validate({ ...validAction(), action_type: 'read_sms' }), false);
    const badEvidence = validAction();
    badEvidence.evidence[0]!.sha256 = 'not-a-digest';
    assert.equal(validate(badEvidence), false);
  });

  it('accepts a valid routine and rejects nested or unknown steps', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(phoneRoutineSchema as AnySchema);
    assert.equal(validate(validRoutine()), true, JSON.stringify(validate.errors));
    assert.equal(validate({ ...validRoutine(), steps: [] }), false);
    assert.equal(
      validate({
        ...validRoutine(),
        steps: [{ action_type: 'run_routine', title: 'Nested routine' }],
      }),
      false,
    );
    assert.equal(
      validate({
        ...validRoutine(),
        steps: [{ action_type: 'read_sms', title: 'Read SMS' }],
      }),
      false,
    );
  });
});
