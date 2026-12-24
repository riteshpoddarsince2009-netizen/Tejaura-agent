import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { AgentSandboxExecutor, type DelegationTaskRecord } from '../agents/index.ts';
import { createControlPlaneApp } from '../control-plane/server/create-control-plane-app.ts';

const outputDir = path.resolve(
  process.env.TEJAURA_LIVE_OUTPUT_DIR ?? '/tmp/tejaura-live-sandbox',
);
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-live-sandbox-'));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

let bundle: ReturnType<typeof createControlPlaneApp> | null = null;
const evidence: Record<string, unknown> = {
  started_at: new Date().toISOString(),
  output_dir: outputDir,
  provider_id: 'isolated_container_v1',
  isolation_level: 'isolated_container',
};
let exitCode = 1;

const now = new Date().toISOString();
const task: DelegationTaskRecord = {
  task_id: `dtask_live_sandbox_${Date.now()}`,
  project_id: 'dproj_live_sandbox',
  parent_task_id: null,
  root_task_id: `dtask_live_sandbox_${Date.now()}`,
  agent_id: 'engineering',
  department: 'engineering',
  status: 'ASSIGNED',
  action: 'agent:test',
  resource_id: 'project:dproj_live_sandbox',
  environment: 'sandbox',
  title: 'Live isolated sandbox test',
  description: 'Run one real node:test file inside the configured container sandbox.',
  input: {},
  output: null,
  error: null,
  risk_level: 'medium',
  approval_id: null,
  approval_required: false,
  depth: 1,
  max_depth: 2,
  retry_count: 0,
  max_retries: 0,
  timeout_ms: 60_000,
  priority: 50,
  deadline_at: null,
  idempotency_key: 'live-sandbox-test',
  dependencies: [],
  child_task_ids: [],
  correlation_id: 'corr_live_sandbox',
  cancellation_requested: false,
  lease_owner: null,
  lease_token: null,
  lease_generation: 0,
  lease_expires_at: null,
  lease_heartbeat_at: null,
  attempt_count: 0,
  recovery_count: 0,
  next_attempt_at: null,
  started_at: null,
  finished_at: null,
  created_at: now,
  updated_at: now,
};

try {
  bundle = createControlPlaneApp({
    stateDir,
    dbPath: path.join(stateDir, 'sandbox.db'),
    environment: 'development',
    sandboxProvider: 'isolated_container_v1',
    allowSimulatedSandbox: false,
  });

  const testSource = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('live sandbox arithmetic', () => { assert.equal(2 + 2, 4); });",
    '',
  ].join('\n');

  const executor = new AgentSandboxExecutor({
    executionEngine: bundle.executionEngine,
    providerId: bundle.sandboxAdapter.providerId,
    allowSimulatedProvider: false,
  });

  const capabilities = await bundle.sandboxAdapter.getCapabilities();
  const outcome = await executor.runEngineeringTask({
    task,
    agentId: 'engineering',
    input: {
      files: [{ path: 'test.mjs', content: testSource }],
      test_command: 'node --test',
    },
    signal: new AbortController().signal,
  });

  const result = isRecord(outcome.result) ? outcome.result : {};
  const testEvidence = isRecord(result.test_evidence) ? result.test_evidence : null;
  const network = isRecord(result.network) ? result.network : null;
  const passed =
    outcome.ok === true &&
    result.simulated === false &&
    result.os_isolated === true &&
    result.isolation_level !== 'mock_in_process' &&
    network?.blocked === true &&
    testEvidence?.executed === true &&
    testEvidence?.simulated === false &&
    testEvidence?.exit_code === 0 &&
    testEvidence?.test_failed !== true &&
    testEvidence?.timed_out !== true;

  evidence.status = passed ? 'REAL SANDBOX PASS' : 'REAL SANDBOX FAIL';
  evidence.provider_id = bundle.sandboxAdapter.providerId;
  evidence.isolation_level = bundle.sandboxAdapter.isolationLevel;
  evidence.capabilities = capabilities;
  evidence.outcome = outcome;
  exitCode = passed ? 0 : 1;
} catch (error) {
  evidence.status = 'BLOCKED';
  evidence.error = error instanceof Error ? error.message : String(error);
} finally {
  evidence.finished_at = new Date().toISOString();
  const evidencePath = path.join(outputDir, 'sandbox-evidence.json');
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  const sudoUid = Number(process.env.SUDO_UID);
  const sudoGid = Number(process.env.SUDO_GID);
  if (Number.isInteger(sudoUid) && sudoUid > 0) {
    try {
      fs.chownSync(
        evidencePath,
        sudoUid,
        Number.isInteger(sudoGid) && sudoGid > 0 ? sudoGid : sudoUid,
      );
    } catch {
      // The evidence remains readable to the owner only.
    }
  }
  console.log(JSON.stringify({ evidence_path: evidencePath, ...evidence }, null, 2));
  bundle?.close();
  fs.rmSync(stateDir, { recursive: true, force: true });
  process.exitCode = exitCode;
}
