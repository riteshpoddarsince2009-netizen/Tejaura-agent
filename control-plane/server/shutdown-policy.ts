import type { ControlPlaneShutdownReport } from './create-control-plane-app.ts';

export function isShutdownCleanupConfirmed(
  report: ControlPlaneShutdownReport,
): boolean {
  return (
    report.execution.cleanup_failures.length === 0 &&
    report.execution.timed_out_job_ids.length === 0 &&
    report.mission_runtime_drained &&
    report.errors.length === 0
  );
}
