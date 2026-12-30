import type { AuditLogger } from "../../core/audit/index.ts";
import type {
  ImprovementChangeClass,
  ImprovementFailureSignal,
  ImprovementProposalRecord,
  ImprovementSignalReader,
} from "./improvement-types.ts";
import type { ImprovementContext, ImprovementService } from "./improvement-service.ts";

export interface ImprovementDetectorOptions {
  improvement: ImprovementService;
  reader: ImprovementSignalReader;
  auditLogger: AuditLogger;
  clock?: () => Date;
}

export interface ImprovementScanInput {
  window_hours?: number;
  limit?: number;
}

export interface ImprovementScanResult {
  window_hours: number;
  window_start: string;
  window_end: string;
  scanned: number;
  created: number;
  deduplicated: number;
  proposals: ImprovementProposalRecord[];
}

interface ProposalTemplate {
  title: string;
  problem: string;
  proposed_change: string;
  risk_level: "low" | "medium" | "high";
  change_class: ImprovementChangeClass;
  likely_cause: string;
  test_plan: string;
  rollback_plan: string;
}

function templateFor(signal: ImprovementFailureSignal): ProposalTemplate {
  switch (signal.kind) {
    case "failed_mission":
      return {
        title: `Fix failed mission: ${signal.title}`.slice(0, 200),
        problem: signal.detail,
        proposed_change:
          "Diagnose the failed mission, add a regression case, and fix the workflow or tool path that failed.",
        risk_level: "medium",
        change_class: "workflow",
        likely_cause:
          "A mission step, tool call, or model route failed without a recoverable fallback.",
        test_plan:
          "Replay the failed mission against a fixed acceptance case and the regression suite.",
        rollback_plan:
          "Restore the previous workflow definition and keep the failed mission evidence attached.",
      };
    case "repeated_retries":
      return {
        title: `Reduce retries: ${signal.title}`.slice(0, 200),
        problem: signal.detail,
        proposed_change:
          "Review the retry policy and the underlying failure, then adjust cadence or configuration only after a passing experiment.",
        risk_level: "low",
        change_class: "config",
        likely_cause:
          "The task is retried without fixing the cause, or the retry budget is too generous.",
        test_plan:
          "Run the same task set with the candidate retry policy and compare failure and retry counts.",
        rollback_plan: "Restore the previous retry configuration snapshot.",
      };
    case "rejected_approval":
      return {
        title: `Clarify approval: ${signal.title}`.slice(0, 200),
        problem: signal.detail,
        proposed_change:
          "Clarify the approval request, required scope, and expected effect so the owner can decide without guessing.",
        risk_level: "medium",
        change_class: "workflow",
        likely_cause:
          "The request lacked enough context, used the wrong scope, or asked for the wrong environment.",
        test_plan:
          "Replay the request against the approval policy and verify the new wording and scope.",
        rollback_plan: "Restore the previous request template and routing.",
      };
    case "sla_breach":
      return {
        title: `Restore support SLA: ${signal.title}`.slice(0, 200),
        problem: signal.detail,
        proposed_change:
          "Add SLA-aware routing and escalation for this support intent, after a measured experiment.",
        risk_level: "medium",
        change_class: "config",
        likely_cause:
          "The intent is not routed to an owner queue, or the SLA timer is not driving escalation.",
        test_plan:
          "Replay a fixed set of support threads and compare time-to-first-response against baseline.",
        rollback_plan: "Restore the previous support routing and SLA configuration.",
      };
    case "underperforming_content":
      return {
        title: `Improve content: ${signal.title}`.slice(0, 200),
        problem: signal.detail,
        proposed_change:
          "Revise the content prompt or template, then compare the candidate against the baseline on a fixed content set.",
        risk_level: "low",
        change_class: "prompt",
        likely_cause:
          "The content prompt, template, or channel fit is producing weak or failed output.",
        test_plan: "Run the fixed content evaluation set and compare pass rate and guardrails.",
        rollback_plan: "Restore the previous prompt and template version.",
      };
  }
}

export class ImprovementDetectorService {
  private readonly improvement: ImprovementService;
  private readonly reader: ImprovementSignalReader;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;

  constructor(options: ImprovementDetectorOptions) {
    this.improvement = options.improvement;
    this.reader = options.reader;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
  }

  scan(ctx: ImprovementContext, input: ImprovementScanInput = {}): ImprovementScanResult {
    const windowHours = input.window_hours ?? 168;
    if (!Number.isInteger(windowHours) || windowHours < 1 || windowHours > 720) {
      throw new Error("window_hours must be an integer between 1 and 720.");
    }
    const limit = input.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      throw new Error("limit must be an integer between 1 and 200.");
    }
    const now = this.clock();
    const since = new Date(now.getTime() - windowHours * 3_600_000).toISOString();
    const signals = this.reader.listFailureSignals(ctx.owner_id, since, limit).slice(0, limit);
    const proposals: ImprovementProposalRecord[] = [];
    let created = 0;
    let deduplicated = 0;
    for (const signal of signals) {
      const template = templateFor(signal);
      const result = this.improvement.propose(ctx, {
        ...template,
        evidence: [
          {
            ...(signal.evidence[0] ?? {}),
            source: "failure_detector",
            truth_class: "measured",
            signal_id: signal.signal_id,
            signal_kind: signal.kind,
            occurred_at: signal.occurred_at,
          },
          ...signal.evidence.slice(1),
        ],
        source: "failure_detector",
        dedupe_key: `failure_detector:${signal.kind}:${signal.signal_id}`,
      });
      if (!result.ok) continue;
      proposals.push(result.data.proposal);
      if (result.data.deduplicated) deduplicated += 1;
      else created += 1;
    }
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "improvement.detector.scanned",
      resource_type: "governance",
      resource_id: "improvement_detector",
      action: "improvement:detect",
      outcome: "success",
      metadata: {
        window_hours: windowHours,
        window_start: since,
        window_end: now.toISOString(),
        scanned: signals.length,
        created,
        deduplicated,
      },
      correlation_id: ctx.correlation_id,
    });
    return {
      window_hours: windowHours,
      window_start: since,
      window_end: now.toISOString(),
      scanned: signals.length,
      created,
      deduplicated,
      proposals,
    };
  }
}
