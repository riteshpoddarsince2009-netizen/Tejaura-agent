import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  DEPARTMENT_AGENT_DEFINITIONS,
  DEPARTMENT_TOOLS,
  ToolSelector,
  getSecurityIntelligencePosture,
} from '../index.ts';

describe('Security Intelligence posture and ToolSelector validation', () => {
  it('reports accurate catalogue-level agent and tool posture with scope limitations', () => {
    const posture = getSecurityIntelligencePosture(
      new ToolSelector(),
      () => '2026-12-24T00:00:00.000Z',
    );

    assert.equal(posture.generated_at, '2026-12-24T00:00:00.000Z');
    assert.equal(posture.registered_agents, DEPARTMENT_AGENT_DEFINITIONS.length);
    assert.equal(posture.registered_tools, DEPARTMENT_TOOLS.size);
    assert.ok(posture.enabled_tools >= posture.available_tools);
    assert.equal(
      posture.available_tools + posture.blocked_tools.length,
      posture.registered_tools,
    );
    assert.ok(posture.scope_limitations.length >= 2);
  });

  it('rejects oversized tool selection requests exceeding 32 IDs', () => {
    const selector = new ToolSelector();
    const oversized = Array.from({ length: 33 }, (_, i) => `tool_${i}`);
    const result = selector.selectForStep({
      agentId: 'engineering',
      action: 'agent:write_code',
      requestedToolIds: oversized,
    });

    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, 'TOO_MANY_TOOLS_REQUESTED');
    }
  });

  it('rejects malformed tool IDs', () => {
    const selector = new ToolSelector();
    const result = selector.selectForStep({
      agentId: 'engineering',
      action: 'agent:write_code',
      requestedToolIds: ['repo_inspector', '../bad/tool'],
    });

    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, 'INVALID_TOOL_ID');
    }
  });

  it('deduplicates repeated tool IDs before selection', () => {
    const selector = new ToolSelector();
    const result = selector.selectForStep({
      agentId: 'engineering',
      action: 'agent:write_code',
      requestedToolIds: ['repo_inspector', 'repo_inspector', 'sandbox_test_runner'],
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(
        result.tools.map((tool) => tool.id),
        ['repo_inspector', 'sandbox_test_runner'],
      );
      assert.equal(result.rejected.length, 0);
    }
  });
});
