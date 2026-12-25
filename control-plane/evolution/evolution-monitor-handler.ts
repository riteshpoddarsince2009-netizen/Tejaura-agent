import type { TriggerActionHandler } from '../triggers/index.ts';
import type { EvolutionIntegrationService } from './evolution-integration-service.ts';

export function createEvolutionMonitorTriggerHandler(
  integration: EvolutionIntegrationService,
): TriggerActionHandler {
  return async ({ trigger, payload, slot_key }) => {
    const nowMs =
      typeof payload.scheduled_at === 'string' &&
      Number.isFinite(Date.parse(payload.scheduled_at))
        ? Date.parse(payload.scheduled_at)
        : Date.now();
    const applications = integration
      .listApplications(trigger.owner_id, 500)
      .filter(
        (application) =>
          application.status === 'applied' &&
          (application.monitor_status === 'pending' ||
            application.monitor_status === 'monitoring') &&
          Date.parse(application.applied_at) + application.monitor_window_hours * 3_600_000 >=
            nowMs,
      );
    if (applications.length === 0) {
      return {
        outcome: 'skipped',
        detail: 'No applications are inside an active monitoring window.',
      };
    }

    let verified = 0;
    let regressed = 0;
    let inconclusive = 0;
    let rolledBack = 0;
    let failed = 0;
    for (const application of applications) {
      try {
        const result = integration.monitorApplication(
          {
            actor: {
              id: 'evolution_monitor',
              type: 'system',
              trusted_autonomy_level: 'L3',
              trusted_authenticated: true,
            },
            owner_id: trigger.owner_id,
            correlation_id: `corr_${trigger.trigger_id}_${slot_key}`,
          },
          application.application_id,
        );
        if (result.check.status === 'passed') verified += 1;
        else if (result.check.status === 'regressed') regressed += 1;
        else inconclusive += 1;
        if (result.rolled_back) rolledBack += 1;
      } catch {
        failed += 1;
      }
    }

    return {
      outcome: failed > 0 ? 'failed' : 'success',
      detail: `Monitored ${applications.length} application(s): ${verified} verified, ${regressed} regressed, ${inconclusive} inconclusive, ${rolledBack} auto-rolled back, ${failed} failed.`,
    };
  };
}
