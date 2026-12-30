import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import type { PolicyActor } from '../../core/policy/index.ts';
import {
  inspectSensitiveData,
  sensitiveDataError,
} from '../../core/privacy/index.ts';
import type {
  DelegationEngine,
  DelegationTaskRecord,
  DelegationTaskStatus,
} from '../../agents/index.ts';
import {
  buildEngineeringProtocolSummary,
  type EngineeringProtocolSummary,
} from './engineering-protocol.ts';
import type { MissionCompiler } from './mission-compiler.ts';
import type { MissionStore } from './mission-store.ts';
import type {
  MissionCheckpointRecord,
  MissionDetail,
  MissionEventRecord,
  MissionMetrics,
  MissionOperationOutcome,
  MissionProgress,
  MissionRecord,
  MissionScheduleRecord,
  MissionStartOptions,
  MissionStatus,
  MissionStepRecord,
  MissionStepStatus,
} from './mission-types.ts';

export interface CeoOrchestratorOptions {
  store: MissionStore;
  delegationEngine: DelegationEngine;
  compiler: MissionCompiler;
  auditLogger: AuditLogger;
  clock?: () => Date;
  maxConcurrentMissions?: number;
  validateProjectForStart?: (
    projectId: string,
    actor: PolicyActor,
    correlationId: string,
  ) =>
    | { ok: true }
    | { ok: false; code: string; error: string; http_status?: number };
  onDelegationProjectLinked?: (params: {
    project: {
      project_id: string;
      name: string;
      objective: string;
      context: Record<string, unknown>;
      owner_id: string;
    };
    mission: MissionRecord;
    actor: PolicyActor;
    correlation_id: string;
  }) => void;
  onEvent?: (eventType: string, payload: Record<string, unknown>) => void;
  verifyMissionCompletion?: (
    mission: Pick<MissionRecord, 'mission_id' | 'status' | 'plan' | 'mission_type'>,
    steps: readonly MissionStepRecord[],
    qaVerdict: string | null,
  ) => {
    enforced: boolean;
    allowed: boolean;
    protocol: EngineeringProtocolSummary;
    reason: string | null;
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function selectReconciliationTask(
  tasks: DelegationTaskRecord[],
  step: MissionStepRecord,
  usedTaskIds: Set<string>,
): DelegationTaskRecord | undefined {
  const byId = tasks.find(
    (task) =>
      isPlainObject(task.input) &&
      task.input.mission_step_id === step.step_id &&
      !usedTaskIds.has(task.task_id),
  );
  if (byId) return byId;
  const candidates = tasks.filter(
    (task) =>
      !usedTaskIds.has(task.task_id) &&
      task.agent_id === step.agent_id &&
      task.action === step.action &&
      !(isPlainObject(task.input) && task.input.mode === 'consolidate'),
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

function mapDelegationStatus(status: DelegationTaskStatus): MissionStepStatus {
  switch (status) {
    case 'COMPLETED':
      return 'succeeded';
    case 'FAILED':
      return 'failed';
    case 'CANCELLED':
      return 'cancelled';
    case 'WAITING_FOR_APPROVAL':
      return 'waiting_for_approval';
    case 'RUNNING':
      return 'running';
    case 'CREATED':
    case 'VALIDATING':
    case 'QUEUED':
    case 'ASSIGNED':
    case 'RETRYING':
    default:
      return 'queued';
  }
}

function computeProgress(steps: MissionStepRecord[]): MissionProgress {
  const counts = {
    succeeded: 0,
    failed: 0,
    running: 0,
    queued: 0,
    waiting_for_approval: 0,
    blocked: 0,
    cancelled: 0,
    planned: 0,
  };
  for (const step of steps) counts[step.status] += 1;
  const total = steps.length;
  const percent =
    total === 0
      ? 0
      : Math.round(((counts.succeeded + counts.failed + counts.cancelled) / total) * 100);
  return {
    total_steps: total,
    succeeded: counts.succeeded,
    failed: counts.failed,
    running: counts.running,
    queued: counts.queued + counts.planned,
    waiting_for_approval: counts.waiting_for_approval,
    blocked: counts.blocked,
    cancelled: counts.cancelled,
    percent_complete: percent,
    current_step_keys: steps
      .filter((step) =>
        ['running', 'waiting_for_approval', 'blocked'].includes(step.status),
      )
      .map((step) => step.key),
    blockers: steps
      .filter((step) => step.status === 'failed' || step.status === 'blocked')
      .map((step) => ({
        step_key: step.key,
        code: step.error?.code ?? 'STEP_FAILED',
        message: step.error?.message ?? 'Step did not complete.',
      })),
  };
}

function parseDeliverableReport(task: DelegationTaskRecord): Record<string, unknown> | null {
  if (!isPlainObject(task.output)) return null;
  const deliverables = Array.isArray(task.output.deliverables)
    ? task.output.deliverables
    : [];
  const report = deliverables.find(
    (item) => isPlainObject(item) && typeof item.content === 'string',
  ) as Record<string, unknown> | undefined;
  if (!report || typeof report.content !== 'string') {
    return task.output;
  }
  try {
    const parsed = JSON.parse(report.content) as unknown;
    return isPlainObject(parsed)
      ? { ...parsed, deliverable_name: report.name ?? null }
      : { content: report.content, deliverable_name: report.name ?? null };
  } catch {
    return { content: report.content, deliverable_name: report.name ?? null };
  }
}

export class CeoOrchestrator {
  private readonly store: MissionStore;
  private readonly delegationEngine: DelegationEngine;
  private readonly compiler: MissionCompiler;
  private readonly auditLogger: AuditLogger;
  private readonly onEvent?: CeoOrchestratorOptions['onEvent'];
  private readonly clock: () => Date;
  private readonly maxConcurrentMissions: number;
  private readonly onDelegationProjectLinked?: CeoOrchestratorOptions['onDelegationProjectLinked'];
  private readonly validateProjectForStart?: CeoOrchestratorOptions['validateProjectForStart'];
  private readonly verifyMissionCompletion?: CeoOrchestratorOptions['verifyMissionCompletion'];

  constructor(options: CeoOrchestratorOptions) {
    this.store = options.store;
    this.delegationEngine = options.delegationEngine;
    this.compiler = options.compiler;
    this.auditLogger = options.auditLogger;
    this.onEvent = options.onEvent;
    this.clock = options.clock ?? (() => new Date());
    this.maxConcurrentMissions = Math.max(1, options.maxConcurrentMissions ?? 4);
    this.onDelegationProjectLinked = options.onDelegationProjectLinked;
    this.validateProjectForStart = options.validateProjectForStart;
    this.verifyMissionCompletion = options.verifyMissionCompletion;
  }

  startMission(
    missionId: string,
    options: MissionStartOptions,
  ): MissionOperationOutcome<{
    mission: MissionRecord;
    steps: MissionStepRecord[];
    delegation_project_id: string;
    root_task_id: string;
  }> {
    if (options.actor.type !== 'owner' || options.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated human owner may start missions.',
        http_status: 403,
      };
    }
    const mission = this.store.getMission(missionId, options.actor.id);
    if (!mission) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
        http_status: 404,
      };
    }
    if (mission.status === 'needs_clarification') {
      return {
        ok: false,
        code: 'MISSION_CLARIFICATION_REQUIRED',
        error: 'Mission needs owner clarification before it can start.',
        http_status: 409,
      };
    }
    if (mission.status === 'running' || mission.status === 'waiting_for_approval') {
      const existingProject = mission.delegation_project_id;
      const tasks = existingProject
        ? this.delegationEngine.listTasks({ projectId: existingProject, limit: 200 })
        : [];
      const root = tasks.find((task) => task.parent_task_id === null);
      const checkpointRootTaskId =
        typeof mission.checkpoint?.root_task_id === 'string'
          ? mission.checkpoint.root_task_id
          : '';
      return {
        ok: true,
        data: {
          mission,
          steps: this.store.getMissionSteps(mission.mission_id),
          delegation_project_id: existingProject ?? '',
          root_task_id: root?.task_id ?? checkpointRootTaskId,
        },
      };
    }
    if (
      options.expected_version !== undefined &&
      mission.version !== options.expected_version
    ) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Mission changed before it could be started.',
        http_status: 409,
      };
    }
    if (mission.status !== 'compiled') {
      return {
        ok: false,
        code: 'MISSION_NOT_STARTABLE',
        error: `Mission status "${mission.status}" cannot be started.`,
        http_status: 409,
      };
    }
    if (mission.checkpoint?.plan_approval_required === true) {
      const approval = isPlainObject(mission.checkpoint.plan_approval)
        ? mission.checkpoint.plan_approval
        : null;
      if (approval?.status !== 'approved') {
        return {
          ok: false,
          code: 'MISSION_PLAN_APPROVAL_REQUIRED',
          error:
            'This mission requires explicit owner approval of its plan before execution can start.',
          http_status: 409,
        };
      }
      if (approval.plan_hash !== this.planHash(mission)) {
        return {
          ok: false,
          code: 'MISSION_PLAN_CHANGED',
          error:
            'The mission plan changed after approval. Review and approve the current plan again.',
          http_status: 409,
        };
      }
    }
    if (mission.environment === 'production') {
      return {
        ok: false,
        code: 'MISSION_PRODUCTION_NOT_SUPPORTED',
        error:
          'Missions execute in sandbox, local, or staging. Production actions require separate owner approval.',
        http_status: 400,
      };
    }
    if (
      !mission.project_id &&
      mission.plan.execution_steps.some((step) => step.key === 'engineering')
    ) {
      return {
        ok: false,
        code: 'MISSION_PROJECT_REQUIRED',
        error:
          'Engineering missions require an owner-selected managed project with an authorized workspace.',
        http_status: 400,
      };
    }

    if (mission.project_id && this.validateProjectForStart) {
      const projectCheck = this.validateProjectForStart(
        mission.project_id,
        options.actor,
        options.correlation_id,
      );
      if (!projectCheck.ok) {
        return {
          ok: false,
          code: projectCheck.code,
          error: projectCheck.error,
          http_status: projectCheck.http_status ?? 409,
        };
      }
    }

    const nowIso = this.clock().toISOString();
    const projectName =
      mission.plan.project_name && mission.plan.project_name.length > 0
        ? `${mission.plan.project_name}: ${mission.objective}`.slice(0, 160)
        : mission.objective.slice(0, 160);
    const missionDelegations = mission.plan.delegation_requests;
    const planSummary = {
      objective: mission.plan.objective,
      project_id: mission.plan.project_id,
      project_name: mission.plan.project_name,
      mission_type: mission.plan.mission_type,
      constraints: mission.plan.constraints,
      required_capabilities: mission.plan.required_capabilities,
      expected_outputs: mission.plan.expected_outputs,
      acceptance_criteria: mission.plan.acceptance_criteria,
      required_permissions: mission.plan.required_permissions,
      approval_checkpoints: mission.plan.approval_checkpoints,
      assumptions: mission.plan.assumptions,
    };
    const context = {
      mission_id: mission.mission_id,
      mission_type: mission.mission_type,
      mission_priority: mission.plan.priority,
      mission_deadline_at: mission.plan.deadline_at,
      mission_plan: planSummary,
      mission_delegations: missionDelegations,
      context_snapshot: mission.context_snapshot,
      project_id: mission.project_id,
      project_context: {
        project_id: mission.project_id,
        project_name: mission.plan.project_name,
        mission_id: mission.mission_id,
      },
    };
    const checkpoint = mission.checkpoint ?? {};
    const startProjectId =
      typeof checkpoint.delegation_project_id === 'string'
        ? checkpoint.delegation_project_id
        : `dproj_mission_${mission.mission_id}`;
    const startRootTaskId =
      typeof checkpoint.root_task_id === 'string'
        ? checkpoint.root_task_id
        : `dtask_mission_${mission.mission_id}_root`;
    const startingMission = this.store.updateMission({
      missionId: mission.mission_id,
      ownerId: options.actor.id,
      expectedVersion: mission.version,
      checkpoint: {
        ...checkpoint,
        phase: 'starting',
        delegation_project_id: startProjectId,
        root_task_id: startRootTaskId,
        start_requested_at: nowIso,
      },
      updatedAt: nowIso,
    });
    if (!startingMission) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Mission changed while starting.',
        http_status: 409,
      };
    }

    const created = this.delegationEngine.createObjective(
      {
        name: projectName,
        objective: mission.objective,
        context,
        environment: mission.environment,
        priority: mission.plan.priority,
        deadline_at: mission.plan.deadline_at,
        idempotency_key: `mission:${mission.mission_id}`,
        project_id: startProjectId,
        task_id: startRootTaskId,
      },
      {
        actor: options.actor,
        correlation_id: options.correlation_id,
      },
    );
    if (!created.ok) {
      return {
        ok: false,
        code: created.code,
        error: created.error,
        http_status: 409,
      };
    }

    const steps = this.store.getMissionSteps(mission.mission_id);
    const queuedStepIds = steps
      .filter((step) => step.status === 'planned')
      .map((step) => step.step_id);
    const updated = this.store.finalizeMissionStart({
      missionId: mission.mission_id,
      ownerId: options.actor.id,
      expectedVersion: startingMission.version,
      delegationProjectId: created.data.project.project_id,
      checkpoint: {
        phase: 'started',
        delegation_project_id: created.data.project.project_id,
        root_task_id: created.data.task.task_id,
        started_at: nowIso,
      },
      startedAt: nowIso,
      updatedAt: nowIso,
      queuedStepIds,
      event: {
        mission_id: mission.mission_id,
        event_type: 'mission.started',
        actor_id: options.actor.id,
        data: {
          delegation_project_id: created.data.project.project_id,
          root_task_id: created.data.task.task_id,
          step_count: steps.length,
        },
        created_at: nowIso,
      },
      checkpointRecord: {
        checkpoint_id: `mchk_${crypto.randomUUID()}`,
        mission_id: mission.mission_id,
        sequence: 0,
        state: {
          phase: 'started',
          status: 'running',
          delegation_project_id: created.data.project.project_id,
          root_task_id: created.data.task.task_id,
          step_statuses: steps.map((step) => ({
            key: step.key,
            status: step.status === 'planned' ? 'queued' : step.status,
          })),
        },
        created_at: nowIso,
      },
    });
    if (!updated) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Mission changed while starting.',
        http_status: 409,
      };
    }
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: options.actor.id,
      event_type: 'mission.started',
      resource_type: 'mission',
      resource_id: mission.mission_id,
      action: 'mission:start',
      outcome: 'success',
      correlation_id: options.correlation_id,
      metadata: {
        delegation_project_id: created.data.project.project_id,
        root_task_id: created.data.task.task_id,
      },
    });

    if (this.onDelegationProjectLinked) {
      try {
        this.onDelegationProjectLinked({
          project: created.data.project,
          mission: updated!,
          actor: options.actor,
          correlation_id: options.correlation_id,
        });
      } catch (err) {
        this.auditLogger.logEvent({
          actor_type: 'system',
          actor_id: 'system:project_read_model',
          event_type: 'project.canonical_link.failed',
          resource_type: 'project',
          resource_id: created.data.project.project_id,
          action: 'project:link_delegation',
          outcome: 'failure',
          correlation_id: options.correlation_id,
          metadata: {
            mission_id: mission.mission_id,
            error: err instanceof Error ? err.message : 'unknown error',
          },
        });
      }
    }

    return {
      ok: true,
      data: {
        mission: updated!,
        steps: this.store.getMissionSteps(mission.mission_id),
        delegation_project_id: created.data.project.project_id,
        root_task_id: created.data.task.task_id,
      },
    };
  }

  reconcileMission(
    missionId: string,
    ownerId: string,
    correlationId: string,
  ): MissionOperationOutcome<{
    mission: MissionRecord;
    steps: MissionStepRecord[];
    progress: MissionProgress;
  }> {
    const mission = this.store.getMission(missionId, ownerId);
    if (!mission) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
        http_status: 404,
      };
    }
    if (!mission.delegation_project_id) {
      return {
        ok: true,
        data: {
          mission,
          steps: this.store.getMissionSteps(mission.mission_id),
          progress: computeProgress(this.store.getMissionSteps(mission.mission_id)),
        },
      };
    }

    const nowIso = this.clock().toISOString();
    const tasks = this.delegationEngine.listTasks({
      projectId: mission.delegation_project_id,
      limit: 300,
    });
    const steps = this.store.getMissionSteps(mission.mission_id);
    const root = tasks.find(
      (task) => task.parent_task_id === null && task.agent_id === 'ceo_strategy',
    );
    const consolidation = tasks.find(
      (task) => isPlainObject(task.input) && task.input.mode === 'consolidate',
    );
    const usedTaskIds = new Set<string>();
    let changed = false;

    for (const step of steps) {
      const fallback = selectReconciliationTask(tasks, step, usedTaskIds);
      if (!fallback) continue;
      usedTaskIds.add(fallback.task_id);
      const nextStatus = mapDelegationStatus(fallback.status);
      const resultChanged =
        JSON.stringify(fallback.output ?? null) !== JSON.stringify(step.result ?? null);
      const errorChanged =
        JSON.stringify(fallback.error ?? null) !== JSON.stringify(step.error ?? null);
      if (
        nextStatus !== step.status ||
        step.delegation_task_id !== fallback.task_id ||
        resultChanged ||
        errorChanged
      ) {
        this.store.updateMissionStep({
          missionId: mission.mission_id,
          stepId: step.step_id,
          status: nextStatus,
          delegationTaskId: fallback.task_id,
          result: fallback.output,
          error: fallback.error,
          startedAt: fallback.started_at ?? step.started_at,
          finishedAt: fallback.finished_at ?? step.finished_at,
          updatedAt: nowIso,
        });
        changed = true;
      }
    }

    const currentSteps = this.store.getMissionSteps(mission.mission_id);
    const qaStep = currentSteps.find((step) => step.key === 'qa');
    const qaVerdict =
      qaStep && isPlainObject(qaStep.result) && typeof qaStep.result.verdict === 'string'
        ? qaStep.result.verdict
        : null;
    const qaAccepted = qaVerdict === 'pass' || qaVerdict === 'pass_with_findings';
    const qaStepTerminal =
      Boolean(qaStep) &&
      ['succeeded', 'completed', 'failed'].includes(String(qaStep?.status ?? ''));
    const qaVerdictInvalid = qaStepTerminal && !qaAccepted;
    const anyFailed = currentSteps.some((step) => step.status === 'failed');
    const anyCancelled = currentSteps.some((step) => step.status === 'cancelled');
    const anyWaiting = currentSteps.some(
      (step) => step.status === 'waiting_for_approval',
    );
    const allSucceeded =
      currentSteps.length > 0 &&
      currentSteps.every((step) => step.status === 'succeeded');
    const rootFailed = root?.status === 'FAILED';
    const rootCancelled = root?.status === 'CANCELLED';
    const consolidationTerminal = consolidation
      ? ['COMPLETED', 'FAILED', 'CANCELLED'].includes(consolidation.status)
      : true;

    let nextStatus: MissionStatus = mission.status;
    let error = mission.error;
    if (mission.status === 'paused') {
      nextStatus = 'paused';
    } else if (anyCancelled || rootCancelled) {
      nextStatus = 'cancelled';
    } else if (anyFailed || rootFailed || qaVerdictInvalid) {
      nextStatus = 'failed';
      if (qaVerdict === 'fail') {
        error = {
          code: 'QA_REJECTED',
          message:
            'Independent QA rejected the mission output against its acceptance criteria.',
          retryable: false,
        };
      } else if (qaVerdictInvalid) {
        error = {
          code: 'QA_VERDICT_MISSING_OR_INVALID',
          message:
            'The QA step did not return an accepted pass or pass_with_findings verdict.',
          retryable: false,
        };
      } else if (!error) {
        const failedStep = currentSteps.find((step) => step.status === 'failed');
        error = failedStep?.error ?? {
          code: 'MISSION_STEP_FAILED',
          message: 'One or more mission steps failed.',
          retryable: false,
        };
      }
    } else if (anyWaiting || root?.status === 'WAITING_FOR_APPROVAL') {
      nextStatus = 'waiting_for_approval';
    } else if (
      allSucceeded &&
      consolidationTerminal &&
      (!consolidation || consolidation.status === 'COMPLETED') &&
      (!qaStep || qaAccepted)
    ) {
      nextStatus = 'completed';
    } else if (mission.status === 'waiting_for_approval') {
      nextStatus = 'running';
    } else if (mission.status === 'running') {
      nextStatus = 'running';
    }

    if (nextStatus === 'completed' && this.verifyMissionCompletion) {
      const verification = this.verifyMissionCompletion(mission, currentSteps, qaVerdict);
      if (verification.enforced && !verification.allowed) {
        nextStatus = 'failed';
        error = {
          code: 'ECC_VERIFICATION_BLOCKED',
          message:
            verification.reason ??
            'ECC post_mission_verify blocked release: engineering protocol is not ready.',
          retryable: false,
        };
      }
    }

    const finalReport = consolidation
      ? parseDeliverableReport(consolidation)
      : this.buildFinalReport(mission, currentSteps, qaVerdict);
    const result =
      nextStatus === 'completed' || nextStatus === 'failed'
        ? {
            final_report: finalReport,
            qa_verdict: qaVerdict,
            engineering_protocol: buildEngineeringProtocolSummary(
              mission,
              currentSteps,
              qaVerdict,
            ),
            steps: currentSteps.map((step) => ({
              key: step.key,
              agent_id: step.agent_id,
              action: step.action,
              status: step.status,
              summary:
                isPlainObject(step.result) && typeof step.result.summary === 'string'
                  ? step.result.summary
                  : null,
              error: step.error,
            })),
            blockers: computeProgress(currentSteps).blockers,
            owner_action_required:
              nextStatus === 'failed'
                ? 'Review the failed step and QA findings, then correct the mission or retry the permitted recovery.'
                : 'Review the consolidated report and any owner approval requests.',
            completed_at: nowIso,
            duration_ms: mission.started_at
              ? Math.max(0, Date.parse(nowIso) - Date.parse(mission.started_at))
              : null,
          }
        : mission.result;

    const statusChanged = nextStatus !== mission.status;
    const resultChanged = JSON.stringify(result) !== JSON.stringify(mission.result);
    if (statusChanged || changed || resultChanged) {
      const finishedAt =
        nextStatus === 'completed' || nextStatus === 'failed' || nextStatus === 'cancelled'
          ? nowIso
          : mission.finished_at;
      let updated: MissionRecord | null = null;
      this.store.runInTransaction(() => {
        updated = this.store.updateMission({
          missionId: mission.mission_id,
          ownerId,
          status: nextStatus,
          result,
          error: nextStatus === 'completed' ? null : error,
          checkpoint: {
            phase: 'reconciled',
            status: nextStatus,
            step_statuses: currentSteps.map((step) => ({
              key: step.key,
              status: step.status,
            })),
            progress: computeProgress(currentSteps),
          },
          finishedAt,
          updatedAt: nowIso,
        });
        if (updated && statusChanged) {
          this.store.appendMissionEvent({
            mission_id: mission.mission_id,
            event_type: `mission.${nextStatus}`,
            actor_id: 'system:ceo_orchestrator',
            data: {
              previous_status: mission.status,
              status: nextStatus,
              qa_verdict: qaVerdict,
              progress: computeProgress(currentSteps),
            },
            created_at: nowIso,
          });
        }
        if (updated) {
          this.addCheckpoint(mission.mission_id, {
            phase: 'reconciled',
            status: updated.status,
            step_statuses: currentSteps.map((step) => ({
              key: step.key,
              status: step.status,
            })),
            progress: computeProgress(currentSteps),
          });
        }
      });
      if (updated && statusChanged) {
        this.auditLogger.logEvent({
          actor_type: 'system',
          actor_id: 'system:ceo_orchestrator',
          event_type: `mission.${nextStatus}`,
          resource_type: 'mission',
          resource_id: mission.mission_id,
          action: 'mission:reconcile',
          outcome:
            nextStatus === 'failed'
              ? 'failure'
              : nextStatus === 'cancelled'
                ? 'cancelled'
                : 'success',
          correlation_id: correlationId,
          metadata: { qa_verdict: qaVerdict },
        });
        if (nextStatus === 'failed') {
          try {
            this.onEvent?.('mission.failed', {
              mission_id: mission.mission_id,
              owner_id: mission.owner_id,
              qa_verdict: qaVerdict,
              error_code: error?.code ?? null,
              error_message: error?.message ?? null,
            });
          } catch {
            // Event delivery is advisory and must not change reconciliation.
          }
        }
      }
    }

    const finalMission = this.store.getMission(mission.mission_id, ownerId)!;
    const finalSteps = this.store.getMissionSteps(mission.mission_id);
    return {
      ok: true,
      data: {
        mission: finalMission,
        steps: finalSteps,
        progress: computeProgress(finalSteps),
      },
    };
  }

  reconcileActiveMissions(ownerId: string, correlationId: string): MissionRecord[] {
    const missions = this.store.listActiveMissions(ownerId);
    const updated: MissionRecord[] = [];
    for (const mission of missions) {
      const result = this.reconcileMission(
        mission.mission_id,
        ownerId,
        correlationId,
      );
      if (result.ok) updated.push(result.data.mission);
    }
    return updated;
  }

  recoverIncompleteMissionStarts(
    ownerId: string,
    correlationId: string,
  ): { resumed: number; failed: number } {
    const actor: PolicyActor = {
      id: ownerId,
      type: 'owner',
      trusted_autonomy_level: 'L4',
      trusted_authenticated: true,
    };
    let resumed = 0;
    let failed = 0;
    const nowIso = this.clock().toISOString();
    for (const mission of this.store.listMissions({
      ownerId,
      status: 'compiled',
      limit: 200,
    })) {
      if (mission.checkpoint?.phase !== 'starting') continue;
      const result = this.startMission(mission.mission_id, {
        actor,
        correlation_id: correlationId,
        expected_version: mission.version,
      });
      if (result.ok) {
        resumed += 1;
      } else if (result.code !== 'VERSION_CONFLICT') {
        failed += 1;
      }
    }
    for (const mission of this.store.listActiveMissions(ownerId)) {
      const steps = this.store.getMissionSteps(mission.mission_id);
      for (const step of steps) {
        if (step.status !== 'planned') continue;
        this.store.updateMissionStep({
          missionId: mission.mission_id,
          stepId: step.step_id,
          status: 'queued',
          updatedAt: nowIso,
        });
      }
    }
    return { resumed, failed };
  }

  approvePlan(
    missionId: string,
    options: {
      actor: PolicyActor;
      correlation_id: string;
      expected_version?: number;
      note?: string | null;
    },
  ): MissionOperationOutcome<MissionRecord> {
    if (options.actor.type !== 'owner' || options.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated human owner may approve a mission plan.',
        http_status: 403,
      };
    }
    const mission = this.store.getMission(missionId, options.actor.id);
    if (!mission) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
        http_status: 404,
      };
    }
    if (mission.status !== 'compiled') {
      return {
        ok: false,
        code: 'MISSION_PLAN_NOT_APPROVABLE',
        error: `Mission status "${mission.status}" cannot be plan-approved.`,
        http_status: 409,
      };
    }
    if (
      options.expected_version !== undefined &&
      mission.version !== options.expected_version
    ) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Mission changed before its plan could be approved.',
        http_status: 409,
      };
    }
    const note = (options.note ?? '').trim();
    if (note.length > 500) {
      return {
        ok: false,
        code: 'INVALID_PLAN_APPROVAL_NOTE',
        error: 'Plan approval note must be at most 500 characters.',
        http_status: 400,
      };
    }
    if (note.length > 0) {
      const privacy = inspectSensitiveData(note);
      if (privacy.blocked) {
        return {
          ok: false,
          code: 'SENSITIVE_DATA_BLOCKED',
          error: sensitiveDataError(privacy.categories),
          http_status: 400,
        };
      }
    }
    const nowIso = this.clock().toISOString();
    const checkpoint = isPlainObject(mission.checkpoint) ? mission.checkpoint : {};
    const updated = this.store.updateMission({
      missionId: mission.mission_id,
      ownerId: options.actor.id,
      expectedVersion: mission.version,
      checkpoint: {
        ...checkpoint,
        plan_approval_required: true,
        plan_approval: {
          status: 'approved',
          required: true,
          approved_at: nowIso,
          approved_by: options.actor.id,
          rejected_at: null,
          rejected_by: null,
          rejection_reason: null,
          plan_hash: this.planHash(mission),
          mission_version: mission.version,
          note: note || null,
        },
      },
      updatedAt: nowIso,
    });
    if (!updated) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Mission changed while its plan was being approved.',
        http_status: 409,
      };
    }
    this.store.appendMissionEvent({
      mission_id: mission.mission_id,
      event_type: 'mission.plan_approved',
      actor_id: options.actor.id,
      data: { plan_hash: this.planHash(mission), note: note || null },
      created_at: nowIso,
    });
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: options.actor.id,
      event_type: 'mission.plan_approved',
      resource_type: 'mission',
      resource_id: mission.mission_id,
      action: 'mission:plan:approve',
      outcome: 'success',
      correlation_id: options.correlation_id,
      metadata: { plan_hash: this.planHash(mission), version: updated.version },
    });
    return { ok: true, data: updated };
  }

  rejectPlan(
    missionId: string,
    options: {
      actor: PolicyActor;
      correlation_id: string;
      expected_version?: number;
      reason: string;
    },
  ): MissionOperationOutcome<MissionRecord> {
    if (options.actor.type !== 'owner' || options.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated human owner may reject a mission plan.',
        http_status: 403,
      };
    }
    const reason = options.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
      return {
        ok: false,
        code: 'INVALID_PLAN_REJECTION_REASON',
        error: 'A plan rejection reason of 3-500 characters is required.',
        http_status: 400,
      };
    }
    const privacy = inspectSensitiveData(reason);
    if (privacy.blocked) {
      return {
        ok: false,
        code: 'SENSITIVE_DATA_BLOCKED',
        error: sensitiveDataError(privacy.categories),
        http_status: 400,
      };
    }
    const mission = this.store.getMission(missionId, options.actor.id);
    if (!mission) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
        http_status: 404,
      };
    }
    if (mission.status !== 'compiled') {
      return {
        ok: false,
        code: 'MISSION_PLAN_NOT_REJECTABLE',
        error: `Mission status "${mission.status}" cannot be plan-rejected.`,
        http_status: 409,
      };
    }
    if (
      options.expected_version !== undefined &&
      mission.version !== options.expected_version
    ) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Mission changed before its plan could be rejected.',
        http_status: 409,
      };
    }
    const nowIso = this.clock().toISOString();
    const checkpoint = isPlainObject(mission.checkpoint) ? mission.checkpoint : {};
    const updated = this.store.updateMission({
      missionId: mission.mission_id,
      ownerId: options.actor.id,
      expectedVersion: mission.version,
      checkpoint: {
        ...checkpoint,
        plan_approval_required: true,
        plan_approval: {
          status: 'rejected',
          required: true,
          approved_at: null,
          approved_by: null,
          rejected_at: nowIso,
          rejected_by: options.actor.id,
          rejection_reason: reason,
          plan_hash: this.planHash(mission),
          mission_version: mission.version,
        },
      },
      updatedAt: nowIso,
    });
    if (!updated) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Mission changed while its plan was being rejected.',
        http_status: 409,
      };
    }
    this.store.appendMissionEvent({
      mission_id: mission.mission_id,
      event_type: 'mission.plan_rejected',
      actor_id: options.actor.id,
      data: { reason },
      created_at: nowIso,
    });
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: options.actor.id,
      event_type: 'mission.plan_rejected',
      resource_type: 'mission',
      resource_id: mission.mission_id,
      action: 'mission:plan:reject',
      outcome: 'failure',
      correlation_id: options.correlation_id,
      metadata: { reason, version: updated.version },
    });
    return { ok: true, data: updated };
  }

  private planHash(mission: MissionRecord): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(mission.plan))
      .digest('hex');
  }


  getMissionDetail(
    missionId: string,
    ownerId: string,
  ): MissionOperationOutcome<MissionDetail> {
    const mission = this.store.getMission(missionId, ownerId);
    if (!mission) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
        http_status: 404,
      };
    }
    const steps = this.store.getMissionSteps(mission.mission_id);
    const tasks = mission.delegation_project_id
      ? this.delegationEngine.listTasks({
          projectId: mission.delegation_project_id,
          limit: 300,
        })
      : [];
    const finalReport =
      mission.result && isPlainObject(mission.result.final_report)
        ? mission.result.final_report
        : null;
    return {
      ok: true,
      data: {
        mission,
        steps,
        events: this.store.listMissionEvents(mission.mission_id, 0, 500),
        checkpoints: this.store.listMissionCheckpoints(mission.mission_id, 50),
        progress: computeProgress(steps),
        delegation_tasks: tasks.map((task) => ({
          task_id: task.task_id,
          parent_task_id: task.parent_task_id,
          agent_id: task.agent_id,
          action: task.action,
          status: task.status,
          title: task.title,
          summary:
            isPlainObject(task.output) && typeof task.output.summary === 'string'
              ? task.output.summary
              : null,
          error: task.error,
          started_at: task.started_at,
          finished_at: task.finished_at,
        })),
        final_report: finalReport,
      },
    };
  }

  listMissions(ownerId: string, status?: MissionStatus): MissionRecord[] {
    return this.store.listMissions({ ownerId, status, limit: 100 });
  }

  listMissionEvents(
    missionId: string,
    ownerId: string,
    afterEventId = 0,
  ): MissionOperationOutcome<MissionEventRecord[]> {
    const mission = this.store.getMission(missionId, ownerId);
    if (!mission) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
        http_status: 404,
      };
    }
    return {
      ok: true,
      data: this.store.listMissionEvents(mission.mission_id, afterEventId, 500),
    };
  }

  cancelMission(
    missionId: string,
    actor: PolicyActor,
    correlationId: string,
    reason: string,
  ): MissionOperationOutcome<{ mission: MissionRecord; steps: MissionStepRecord[] }> {
    if (actor.type !== 'owner' || actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: 'OWNER_AUTHENTICATION_REQUIRED',
        error: 'Only the authenticated human owner may cancel missions.',
        http_status: 403,
      };
    }
    const mission = this.store.getMission(missionId, actor.id);
    if (!mission) {
      return {
        ok: false,
        code: 'MISSION_NOT_FOUND',
        error: 'Mission was not found.',
        http_status: 404,
      };
    }
    if (['completed', 'failed', 'cancelled'].includes(mission.status)) {
      return {
        ok: true,
        data: {
          mission,
          steps: this.store.getMissionSteps(mission.mission_id),
        },
      };
    }
    if (mission.delegation_project_id) {
      const cancelled = this.delegationEngine.cancelProjectTasks(
        mission.delegation_project_id,
        { actor, correlation_id: correlationId },
        reason || 'Mission cancelled by owner.',
      );
      if (!cancelled.ok) {
        return {
          ok: false,
          code: 'MISSION_CANCEL_FAILED',
          error: cancelled.error,
          http_status: 409,
        };
      }
    }
    const nowIso = this.clock().toISOString();
    for (const schedule of this.store.listMissionSchedules(actor.id)) {
      if (schedule.enabled && schedule.last_mission_id === mission.mission_id) {
        this.store.updateMissionSchedule({
          scheduleId: schedule.schedule_id,
          enabled: false,
          updatedAt: nowIso,
        });
      }
    }
    const steps = this.store.getMissionSteps(mission.mission_id);
    for (const step of steps) {
      if (!['succeeded', 'failed', 'cancelled'].includes(step.status)) {
        this.store.updateMissionStep({
          missionId: mission.mission_id,
          stepId: step.step_id,
          status: 'cancelled',
          error: {
            code: 'CANCELLED_BY_OWNER',
            message: reason || 'Mission cancelled by owner.',
            retryable: false,
          },
          finishedAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }
    let updated: MissionRecord | null = null;
    this.store.runInTransaction(() => {
      updated = this.store.updateMission({
        missionId: mission.mission_id,
        ownerId: actor.id,
        status: 'cancelled',
        error: {
          code: 'CANCELLED_BY_OWNER',
          message: reason || 'Mission cancelled by owner.',
          retryable: false,
        },
        finishedAt: nowIso,
        updatedAt: nowIso,
      });
      if (!updated) {
        throw new Error('Mission cancellation update failed.');
      }
      this.store.appendMissionEvent({
        mission_id: mission.mission_id,
        event_type: 'mission.cancelled',
        actor_id: actor.id,
        data: { reason },
        created_at: nowIso,
      });
      this.addCheckpoint(mission.mission_id, {
        phase: 'cancelled',
        status: 'cancelled',
        reason,
      });
    });
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: actor.id,
      event_type: 'mission.cancelled',
      resource_type: 'mission',
      resource_id: mission.mission_id,
      action: 'mission:cancel',
      outcome: 'cancelled',
      correlation_id: correlationId,
      metadata: { reason },
    });
    return {
      ok: true,
      data: {
        mission: updated!,
        steps: this.store.getMissionSteps(mission.mission_id),
      },
    };
  }

  tickMissionSchedules(
    ownerId: string,
    correlationId: string,
  ): Array<{ schedule: MissionScheduleRecord; mission_id: string | null; error?: string }> {
    const now = this.clock();
    const nowIso = now.toISOString();
    const due = this.store.listDueMissionSchedules(nowIso).filter(
      (schedule) => schedule.created_by === ownerId,
    );
    const results: Array<{
      schedule: MissionScheduleRecord;
      mission_id: string | null;
      error?: string;
    }> = [];
    for (const schedule of due) {
      const slotKey = `msched:${schedule.schedule_id}:${schedule.next_run_at}`;
      const actor: PolicyActor = {
        id: schedule.created_by,
        type: 'owner',
        trusted_autonomy_level: 'L2',
        trusted_authenticated: true,
      };
      const compiledMission = this.compiler.compile(
        {
          instruction: schedule.instruction,
          project_id: schedule.project_id,
          environment: 'local',
          idempotency_key: slotKey,
          create_schedule: false,
        },
        { actor, correlation_id: correlationId },
      );
      let missionId: string | null = null;
      let error: string | undefined;
      if (!compiledMission.ok) {
        error = compiledMission.error;
      } else {
        missionId = compiledMission.mission.mission_id;
        if (
          schedule.auto_start &&
          compiledMission.mission.status === 'compiled'
        ) {
          const started = this.startMission(compiledMission.mission.mission_id, {
            actor,
            correlation_id: correlationId,
          });
          if (!started.ok) error = started.error;
        }
      }
      const retryDelayMs = Math.min(schedule.interval_seconds * 1000, 60_000);
      const nextRunAt = new Date(
        now.getTime() + (error ? retryDelayMs : schedule.interval_seconds * 1000),
      ).toISOString();
      const updated = this.store.updateMissionSchedule({
        scheduleId: schedule.schedule_id,
        nextRunAt,
        lastMissionId: missionId,
        lastRunAt: nowIso,
        updatedAt: nowIso,
      });
      results.push({
        schedule: updated ?? schedule,
        mission_id: missionId,
        ...(error ? { error } : {}),
      });
    }
    return results;
  }

  listMissionSchedules(ownerId: string): MissionScheduleRecord[] {
    return this.store.listMissionSchedules(ownerId);
  }

  toggleMissionSchedule(
    scheduleId: string,
    enabled: boolean,
    ownerId: string,
  ): MissionOperationOutcome<MissionScheduleRecord> {
    const schedule = this.store.getMissionSchedule(scheduleId);
    if (!schedule || schedule.created_by !== ownerId) {
      return {
        ok: false,
        code: 'MISSION_SCHEDULE_NOT_FOUND',
        error: 'Mission schedule was not found.',
        http_status: 404,
      };
    }
    const updated = this.store.updateMissionSchedule({
      scheduleId,
      enabled,
      updatedAt: this.clock().toISOString(),
    });
    if (!updated) {
      return {
        ok: false,
        code: 'MISSION_SCHEDULE_UPDATE_FAILED',
        error: 'Mission schedule could not be updated.',
        http_status: 500,
      };
    }
    return { ok: true, data: updated };
  }

  getMetrics(ownerId: string): MissionMetrics {
    const missions = this.store.listMissions({ ownerId, limit: 200 });
    const counts: Record<MissionStatus, number> = {
      needs_clarification: 0,
      compiled: 0,
      running: 0,
      paused: 0,
      waiting_for_approval: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
    };
    let compileTotal = 0;
    let compileCount = 0;
    let executionTotal = 0;
    let executionCount = 0;
    let stepTotal = 0;
    for (const mission of missions) {
      counts[mission.status] += 1;
      if (mission.compiled_at) {
        const value = Date.parse(mission.compiled_at) - Date.parse(mission.created_at);
        if (Number.isFinite(value) && value >= 0) {
          compileTotal += value;
          compileCount += 1;
        }
      }
      if (mission.started_at && mission.finished_at) {
        const value = Date.parse(mission.finished_at) - Date.parse(mission.started_at);
        if (Number.isFinite(value) && value >= 0) {
          executionTotal += value;
          executionCount += 1;
        }
      }
      stepTotal += this.store.getMissionSteps(mission.mission_id).length;
    }
    const usage = this.store.listProviderUsage();
    const providers = this.store.listProviders().map((provider) => ({
      provider_id: provider.provider_id,
      provider_type: provider.provider_type,
      name: provider.name,
      enabled: provider.enabled,
      health_status: provider.health_status,
      latency_ms: provider.latency_ms,
      usage: usage.filter((item) => item.provider_id === provider.provider_id),
    }));
    return {
      missions: counts,
      active_missions:
        counts.running + counts.waiting_for_approval + counts.paused,
      completed_missions: counts.completed,
      failed_missions: counts.failed,
      average_compile_ms: compileCount > 0 ? Math.round(compileTotal / compileCount) : null,
      average_execution_ms:
        executionCount > 0 ? Math.round(executionTotal / executionCount) : null,
      average_steps_per_mission:
        missions.length > 0 ? Math.round((stepTotal / missions.length) * 100) / 100 : null,
      queue: this.delegationEngine.getQueueMetrics() as unknown as Record<string, unknown>,
      providers,
      generated_at: this.clock().toISOString(),
    };
  }

  private addCheckpoint(
    missionId: string,
    state: Record<string, unknown>,
  ): MissionCheckpointRecord {
    return this.store.appendMissionCheckpoint({
      checkpoint_id: `mchk_${crypto.randomUUID()}`,
      mission_id: missionId,
      state,
      created_at: this.clock().toISOString(),
    });
  }

  private buildFinalReport(
    mission: MissionRecord,
    steps: MissionStepRecord[],
    qaVerdict: string | null,
  ): Record<string, unknown> {
    return {
      objective: mission.objective,
      mission_type: mission.mission_type,
      qa_verdict: qaVerdict,
      acceptance_criteria: mission.acceptance_criteria,
      departments: steps.map((step) => ({
        key: step.key,
        agent_id: step.agent_id,
        status: step.status,
        summary:
          isPlainObject(step.result) && typeof step.result.summary === 'string'
            ? step.result.summary
            : null,
        deliverables:
          isPlainObject(step.result) && Array.isArray(step.result.deliverables)
            ? step.result.deliverables
            : [],
        error: step.error,
      })),
      limitations: [
        'TEJAURA reports only effects actually executed by registered tools and agents.',
        'External publishing, production deployment, and payments require separate owner approval.',
      ],
      owner_action_required:
        qaVerdict === 'fail'
          ? 'Review QA findings and correct the rejected output.'
          : 'Review the mission report and any pending approvals.',
    };
  }
}
