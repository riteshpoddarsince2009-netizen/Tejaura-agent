import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import Ajv2020Module from 'ajv/dist/2020.js';
import type { AnySchema } from 'ajv';

import schema from '../workforce-role-catalogue.schema.json' with { type: 'json' };

type Ajv2020Constructor = typeof Ajv2020Module;
const Ajv2020 =
  (Ajv2020Module as unknown as { default?: Ajv2020Constructor }).default ??
  Ajv2020Module;

const catalogue = JSON.parse(
  readFileSync(join(import.meta.dirname, '../../agents/role-catalogue.json'), 'utf8'),
) as Record<string, unknown>;

describe('Workforce role catalogue JSON Schema', () => {
  it('accepts the 61-role catalogue and rejects unsafe scopes', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(schema as AnySchema);
    assert.equal(validate(catalogue), true, JSON.stringify(validate.errors));

    const unsafe = structuredClone(catalogue);
    const roles = unsafe.roles as Array<Record<string, unknown>>;
    roles[0]!.permission_ceiling = ['secrets:read'];
    assert.equal(validate(unsafe), false);
  });

  it('rejects a catalogue with the wrong role count or an L4 role', () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    const validate = ajv.compile(schema as AnySchema);
    const short = structuredClone(catalogue);
    (short.roles as unknown[]).pop();
    assert.equal(validate(short), false);

    const elevated = structuredClone(catalogue);
    (elevated.roles as Array<Record<string, unknown>>)[0]!.permitted_autonomy_level = 'L4';
    assert.equal(validate(elevated), false);
  });
});
