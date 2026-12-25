import crypto from 'node:crypto';

import type { AuditLogger } from '../../core/audit/index.ts';
import type { ContextService } from '../context/index.ts';
import type {
  EvolutionAnalysisResult,
  EvolutionContext,
  EvolutionFindingRecord,
  EvolutionFindingStatus,
  EvolutionProposalRecord,
  EvolutionProposalStatus,
  EvolutionSignalRecord,
  EvolutionStore,
} from './evolution-types.ts';

export class EvolutionAnalysisError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'EvolutionAnalysisError';
    this.code = code;
  }
}

export interface EvolutionAnalysisServiceOptions {
  store: EvolutionStore;
  auditLogger: AuditLogger;
  contextService?: Pick<ContextService, 'remember'>;
  clock?: () => Date;
}

interface FindingTemplate {
  title: string;
  rootCause: string;
  recommendation: string;
  affectedCapability: string | null;
}

const ACTIVE_PROPOSAL_STATUSES = new Set<EvolutionProposalStatus>([
  'proposed',
  'experimenting',
  'evaluated',
  'awaiting_approval',
  'approved',
  'applied',
  'monitoring',
  'verified',
]);

function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function signalConfidence(signal: EvolutionSignalRecord): number {
  const base =
    signal.severity === 'critical'
      ? 0.92
      : signal.severity === 'high'
        ? 0.82
        : signal.severity === 'medium'
          ? 0.7
          : 0.55;
  const sampleBonus = Math.min(0.07, Math.max(0, signal.sample_size) / 1_000);
  return round(Math.min(0.99, base + sampleBonus));
}

function stringEvidence(signal: EvolutionSignalRecord, key: string): string {
  const value = signal.evidence[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : 'unknown';
}

function numberEvidence(signal: EvolutionSignalRecord, key: string): number | null {
  const value = signal.evidence[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function findingTemplate(signal: EvolutionSignalRecord): FindingTemplate {
  const windowHours = numberEvidence(signal, 'window_hours');
  const windowText = windowHours ? ` in the last ${windowHours} hours` : '';
  if (signal.metric_key === 'agent_failure_rate') {
    const agentId = stringEvidence(signal, 'agent_id');
    const failedCount = numberEvidence(signal, 'failed_count') ?? 0;
    return {
      title: `Agent execution failures: ${agentId}`,
      rootCause: `Agent "${agentId}" failed ${failedCount} of ${signal.sample_size} runs${windowText}. The measured failure rate is ${Math.round(
        (signal.observed_value ?? 0) * 100,
      )}%.`,
      recommendation:
        'Inspect the failed run error codes and tool availability, then benchmark a revised agent instruction, tool allowlist, or local model assignment in the sandbox.',
      affectedCapability: `agent:${agentId}`,
    };
  }
  if (signal.metric_key === 'tool_denial_rate') {
    const toolName = stringEvidence(signal, 'tool_name');
    const deniedCount = numberEvidence(signal, 'denied_count') ?? 0;
    return {
      title: `Tool denial pattern: ${toolName}`,
      rootCause: `Tool "${toolName}" was denied ${deniedCount} of ${signal.sample_size} calls${windowText}. The measured denial rate is ${Math.round(
        (signal.observed_value ?? 0) * 100,
      )}%.`,
      recommendation:
        'Review the policy scopes and the agent tool allowlist. Benchmark a corrected permission envelope in the sandbox; do not widen production permissions directly.',
      affectedCapability: `tool:${toolName}`,
    };
  }
  if (signal.metric_key === 'mission_step_failure_count') {
    const agentId = stringEvidence(signal, 'agent_id');
    const failedCount = numberEvidence(signal, 'failed_count') ?? 0;
    return {
      title: `Mission step failures: ${agentId}`,
      rootCause: `Agent "${agentId}" accumulated ${failedCount} failed mission steps${windowText}. The failures span ${signal.sample_size} measured steps.`,
      recommendation:
        'Inspect mission step errors and dependencies. Benchmark a revised step decomposition or agent assignment before changing the mission engine.',
      affectedCapability: `mission_agent:${agentId}`,
    };
  }
  if (signal.metric_key === 'model_error_count') {
    const errorCode = stringEvidence(signal, 'error_code');
    const failedCount = numberEvidence(signal, 'failed_count') ?? 0;
    return {
      title: `Model errors: ${errorCode}`,
      rootCause: `Model error "${errorCode}" occurred ${failedCount} times across ${signal.sample_size} runs${windowText}.`,
      recommendation:
        'Compare registered local models on the affected task type and benchmark a routing or fallback change. Paid API fallback is not permitted.',
      affectedCapability: `model:${errorCode}`,
    };
  }
  return {
    title: signal.title,
    rootCause: signal.detail,
    recommendation:
      'Inspect the cited source records and design a sandbox benchmark before changing production behavior.',
    affectedCapability: null,
  };
}

function buildFinding(
  signal: EvolutionSignalRecord,
  nowIso: string,
  idGenerator: () => string,
): EvolutionFindingRecord {
  const template = findingTemplate(signal);
  return {
    finding_id: idGenerator(),
    signal_id: signal.signal_id,
    owner_id: signal.owner_id,
    title: template.title,
    root_cause: template.rootCause,
    confidence: signalConfidence(signal),
    affected_capability: template.affectedCapability,
    evidence: {
      analysis_rule: 'deterministic_signal_analysis',
      cited_signal_id: signal.signal_id,
      metric_key: signal.metric_key,
      observed_value: signal.observed_value,
      baseline_value: signal.baseline_value,
      sample_size: signal.sample_size,
      detected_at: signal.detected_at,
      source_type: signal.source_type,
      source_id: signal.source_id,
      signal_evidence: signal.evidence,
    },
    recommended_investigation: template.recommendation,
    status: 'open',
    created_at: nowIso,
    updated_at: nowIso,
  };
}

function buildExperimentPlan(finding: EvolutionFindingRecord): Record<string, unknown> {
  return {
    kind: 'sandbox_test',
    target_metric: 'pass_rate',
    min_sample_size: 30,
    min_confidence: 0.95,
    benchmark_case_ids: [],
    baseline: { files: [], test_command: 'node --test' },
    candidate: { files: [], test_command: 'node --test' },
    instructions:
      'Attach at least 30 benchmark cases and a candidate file overlay before running the experiment. The baseline and candidate run in the isolated container sandbox with network disabled.',
    finding_id: finding.finding_id,
    affected_capability: finding.affected_capability,
  };
}

export class EvolutionAnalysisService {
  private readonly store: EvolutionStore;
  private readonly auditLogger: AuditLogger;
  private readonly contextService?: Pick<ContextService, 'remember'>;
  private readonly clock: () => Date;
  private readonly idGenerator: () => string;

  constructor(options: EvolutionAnalysisServiceOptions) {
    this.store = options.store;
    this.auditLogger = options.auditLogger;
    this.contextService = options.contextService;
    this.clock = options.clock ?? (() => new Date());
    this.idGenerator = () => `find_${crypto.randomUUID()}`;
  }

  analyze(ctx: EvolutionContext): EvolutionAnalysisResult {
    const now = this.clock();
    const nowIso = now.toISOString();
    const openSignals = this.store.listSignals(ctx.owner_id, { status: 'open', limit: 500 });
    const findings: EvolutionFindingRecord[] = [];
    let created = 0;
    let updated = 0;

    for (const signal of openSignals) {
      const existing = this.store.getFindingBySignal(ctx.owner_id, signal.signal_id);
      if (existing) {
        findings.push(existing);
        updated += 1;
        continue;
      }
      const finding = buildFinding(signal, nowIso, this.idGenerator);
      const saved = this.store.createFinding(finding);
      findings.push(saved);
      created += 1;
      this.rememberFindingLesson(saved, ctx);
    }

    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'evolution.analysis.completed',
      resource_type: 'system',
      resource_id: 'evolution_analysis',
      action: 'evolution.analysis',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        findings_created: created,
        findings_existing: updated,
        open_signals: openSignals.length,
      },
    });

    return { findings_created: created, findings_updated: updated, findings };
  }

  private rememberFindingLesson(finding: EvolutionFindingRecord, ctx: EvolutionContext): void {
    if (!this.contextService) return;
    if (finding.confidence < 0.8) return;
    const sampleSize = Number(finding.evidence.sample_size ?? 0);
    if (sampleSize < 3) return;
    const result = this.contextService.remember(
      {
        scope: 'lesson',
        title: `Evolution finding: ${finding.title}`.slice(0, 200),
        content: `${finding.root_cause}\n\nRecommended investigation: ${finding.recommended_investigation}`,
        tags: ['evolution', 'finding', String(finding.evidence.metric_key ?? 'signal')],
        project_id: null,
        sensitivity: 'internal',
        source: `evolution:${finding.finding_id}`,
        confidence: finding.confidence,
      },
      ctx,
    );
    if (result.ok) {
      this.auditLogger.logEvent({
        actor_type: ctx.actor.type,
        actor_id: ctx.actor.id,
        event_type: 'evolution.lesson.remembered',
        resource_type: 'system',
        resource_id: finding.finding_id,
        action: 'evolution.lesson.remember',
        outcome: 'success',
        correlation_id: ctx.correlation_id,
        metadata: {
          finding_id: finding.finding_id,
          context_entry_id: result.entry.entry_id,
          confidence: finding.confidence,
        },
      });
    }
  }

  propose(ctx: EvolutionContext, findingId: string): EvolutionProposalRecord {
    const finding = this.store.getFinding(findingId, ctx.owner_id);
    if (!finding) {
      throw new EvolutionAnalysisError(
        'EVOLUTION_FINDING_NOT_FOUND',
        'The requested evolution finding does not exist for this owner.',
      );
    }
    const existingProposal = this.store
      .listProposals(ctx.owner_id, { limit: 500 })
      .find(
        (proposal) =>
          proposal.finding_id === finding.finding_id &&
          ACTIVE_PROPOSAL_STATUSES.has(proposal.status),
      );
    if (existingProposal) {
      throw new EvolutionAnalysisError(
        'EVOLUTION_PROPOSAL_EXISTS',
        `Finding "${finding.finding_id}" already has active proposal "${existingProposal.proposal_id}".`,
      );
    }
    const nowIso = this.clock().toISOString();
    const riskLevel: EvolutionProposalRecord['risk_level'] =
      finding.confidence >= 0.9 ? 'high' : finding.confidence >= 0.75 ? 'medium' : 'low';
    const proposal: EvolutionProposalRecord = {
      proposal_id: `prop_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      finding_id: finding.finding_id,
      legacy_proposal_id: null,
      title: `Address ${finding.title}`,
      problem: `${finding.root_cause}\n\nRecommended investigation: ${finding.recommended_investigation}`,
      evidence: [
        finding.evidence,
        {
          finding_id: finding.finding_id,
          signal_id: finding.signal_id,
          confidence: finding.confidence,
          affected_capability: finding.affected_capability,
        },
      ],
      proposed_change: finding.recommended_investigation,
      expected_benefit: {
        metric_key: finding.evidence.metric_key,
        direction: 'decrease',
        baseline_observed: finding.evidence.observed_value,
        sample_size: finding.evidence.sample_size,
        target: 'Measured reduction without guardrail regression',
      },
      experiment_plan: buildExperimentPlan(finding),
      rollback_plan: {
        strategy: 'no_production_change',
        steps: [
          'Reject the proposal if the sandbox experiment fails or a guardrail regresses.',
          'Do not apply any production change in Phase 3.',
          'Keep the baseline snapshot as the comparison artifact.',
        ],
        production_artifact: null,
      },
      risk_level: riskLevel,
      cost_basis: 'Local sandbox execution only; zero paid API calls.',
      status: 'proposed',
      approval_id: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const saved = this.store.createProposal(proposal);
    this.store.updateFindingStatus(finding.finding_id, ctx.owner_id, 'planned', nowIso);
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'evolution.proposal.created',
      resource_type: 'system',
      resource_id: saved.proposal_id,
      action: 'evolution.proposal.create',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        proposal_id: saved.proposal_id,
        finding_id: finding.finding_id,
        risk_level: saved.risk_level,
        confidence: finding.confidence,
      },
    });
    return saved;
  }

  getFinding(findingId: string, ownerId: string): EvolutionFindingRecord | null {
    return this.store.getFinding(findingId, ownerId);
  }

  listFindings(
    ownerId: string,
    options: { status?: EvolutionFindingStatus; limit?: number } = {},
  ): EvolutionFindingRecord[] {
    return this.store.listFindings(ownerId, options);
  }

  getProposal(proposalId: string, ownerId: string): EvolutionProposalRecord | null {
    return this.store.getProposal(proposalId, ownerId);
  }

  listProposals(
    ownerId: string,
    options: { status?: EvolutionProposalStatus; limit?: number } = {},
  ): EvolutionProposalRecord[] {
    return this.store.listProposals(ownerId, options);
  }
}
