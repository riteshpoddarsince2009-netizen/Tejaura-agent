import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  classifyData,
  dataClassAllowsExternal,
  parseDataClass,
} from '../privacy/data-class.ts';

describe('Data class guard', () => {
  it('classifies credentials and financial identifiers as D', () => {
    assert.equal(classifyData('password = hunter2').data_class, 'D');
    assert.equal(classifyData('card 4111 1111 1111 1111').data_class, 'D');
    assert.equal(classifyData('Aadhaar 2345 6789 0123').data_class, 'D');
  });

  it('classifies personal contact and customer context as C', () => {
    assert.equal(classifyData('buyer@example.com').data_class, 'C');
    assert.equal(classifyData('Call +91 9876543210').data_class, 'C');
    assert.equal(classifyData('Customer refund request').data_class, 'C');
  });

  it('keeps ordinary internal text at B and never auto-promotes to A', () => {
    assert.equal(classifyData('Summarize the launch checklist.').data_class, 'B');
    assert.notEqual(classifyData('public launch note').data_class, 'A');
  });

  it('only allows A and B to leave the host', () => {
    assert.equal(dataClassAllowsExternal('A'), true);
    assert.equal(dataClassAllowsExternal('B'), true);
    assert.equal(dataClassAllowsExternal('C'), false);
    assert.equal(dataClassAllowsExternal('D'), false);
    assert.equal(dataClassAllowsExternal(undefined), false);
  });

  it('parses only known class labels', () => {
    assert.equal(parseDataClass('C'), 'C');
    assert.equal(parseDataClass('c'), null);
    assert.equal(parseDataClass('Z'), null);
    assert.equal(parseDataClass(undefined), null);
  });
});
