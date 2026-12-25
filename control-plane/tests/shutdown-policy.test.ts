import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ControlPlaneShutdownReport } from '../server/create-control-plane-app.ts';
import { isShutdownCleanupConfirmed } from '../server/shutdown-policy.ts';

function report(
  overrides: Partial<ControlPlaneShutdownReport> = {},
): ControlPlaneShutdownReport {
  return {
    mission_runtime_drained: true,
    mission_runtime_timed_out: false,
    execution: {
      accepted_new_work: false,
      aborted_job_ids: [],
      drained_job_ids: [],
      timed_out_job_ids: [],
      cleanup_failures: [],
    },
    delegation: {
      accepted_new_work: false,
      aborted_task_ids: [],
      drained_task_ids: [],
      timed_out_task_ids: [],
    },
    errors: [],
    ...overrides,
  };
}

describe('shutdown cleanup confirmation', () => {
  it('accepts a fully drained shutdown with confirmed cleanup', () => {
    assert.equal(isShutdownCleanupConfirmed(report()), true);
  });

  it('rejects unconfirmed container cleanup', () => {
    const base = report();
    assert.equal(
      isShutdownCleanupConfirmed({
        ...base,
        execution: { ...base.execution, cleanup_failures: ['job_cleanup'] },
      }),
      false,
    );
  });

  it('rejects timed-out execution jobs', () => {
    const base = report();
    assert.equal(
      isShutdownCleanupConfirmed({
        ...base,
        execution: { ...base.execution, timed_out_job_ids: ['job_timeout'] },
      }),
      false,
    );
  });

  it('rejects an undrained mission runtime or shutdown errors', () => {
    assert.equal(
      isShutdownCleanupConfirmed(report({ mission_runtime_drained: false })),
      false,
    );
    assert.equal(
      isShutdownCleanupConfirmed(report({ errors: ['persistence failed'] })),
      false,
    );
  });
});
