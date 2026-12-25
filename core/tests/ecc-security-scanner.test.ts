import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  LifecycleHookRegistry,
  createDefaultLifecycleHookRegistry,
} from '../hooks/index.ts';
import { runEccSecurityScan } from '../security/index.ts';

describe('ECC Security & Configuration Scanner', () => {
  it('passes when default lifecycle hooks, scoped tools, and clean MCP/config are present', () => {
    const report = runEccSecurityScan({
      hooks: createDefaultLifecycleHookRegistry(),
      tools: [{ id: 'repo_inspector', permission_scope: 'workspace:read', enabled: true }],
      mcpServers: [{ id: 'local_mcp', endpoint: 'http://127.0.0.1:4100' }],
      configValues: [{ name: 'env', value: { mode: 'development' } }],
    });

    assert.equal(report.passed, true);
    assert.equal(report.findings.length, 0);
  });

  it('flags missing critical hooks, wildcard permissions, and raw secrets in MCP env', () => {
    const report = runEccSecurityScan({
      hooks: new LifecycleHookRegistry(),
      tools: [{ id: 'bad_tool', permission_scope: 'workspace:*' }],
      mcpServers: [
        {
          id: 'remote_mcp',
          endpoint: 'http://example.com/mcp',
          env: { API_KEY: 'sk-1234567890abcdefghijklmnop' },
        },
      ],
    });

    assert.equal(report.passed, false);
    assert.ok(report.findings.some((f) => f.category === 'hooks' && f.severity === 'high'));
    assert.ok(report.findings.some((f) => f.category === 'permissions' && f.severity === 'high'));
    assert.ok(report.findings.some((f) => f.category === 'secrets' && f.severity === 'high'));
    assert.ok(report.findings.some((f) => f.category === 'mcp' && f.severity === 'medium'));
  });
});
