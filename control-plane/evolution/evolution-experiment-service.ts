import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import type { AuditLogger } from "../../core/audit/index.ts";
import type {
  EvolutionBenchmarkCaseRecord,
  EvolutionBenchmarkFile,
  EvolutionBenchmarkGuardrails,
  EvolutionBenchmarkTestCommand,
  EvolutionContext,
  EvolutionExperimentGuardrailSummary,
  EvolutionExperimentInput,
  EvolutionExperimentMetrics,
  EvolutionExperimentRecord,
  EvolutionExperimentResultRecord,
  EvolutionExperimentRunResult,
  EvolutionProposalRecord,
  EvolutionProposalStatus,
  EvolutionStore,
} from "./evolution-types.ts";
import type {
  SandboxExperimentAdapter,
  SandboxExperimentOutcome,
} from "./evolution-experiment-adapter.ts";

const ALLOWED_TEST_COMMANDS = new Set<EvolutionBenchmarkTestCommand>([
  "node --test",
  "python -m unittest",
  "pytest",
]);

const MAX_FILES = 50;
const MAX_FILE_BYTES = 200_000;
const MAX_TOTAL_BYTES = 400_000;

export class EvolutionExperimentError extends Error {
  readonly code: string;
  readonly experiment: EvolutionExperimentRecord | null;

  constructor(code: string, message: string, experiment: EvolutionExperimentRecord | null = null) {
    super(message);
    this.name = "EvolutionExperimentError";
    this.code = code;
    this.experiment = experiment;
  }
}

export interface EvolutionExperimentServiceOptions {
  store: EvolutionStore;
  adapter: SandboxExperimentAdapter;
  auditLogger: AuditLogger;
  clock?: () => Date;
  artifactDir?: string;
}

function assertSafeFiles(files: unknown, allowEmpty = false): EvolutionBenchmarkFile[] {
  if (!Array.isArray(files)) {
    throw new EvolutionExperimentError(
      "INVALID_BENCHMARK_FILES",
      "Benchmark files must be an array.",
    );
  }
  if (files.length === 0) {
    if (allowEmpty) return [];
    throw new EvolutionExperimentError(
      "INVALID_BENCHMARK_FILES",
      "Benchmark files must contain at least one file.",
    );
  }
  if (files.length > MAX_FILES) {
    throw new EvolutionExperimentError(
      "TOO_MANY_BENCHMARK_FILES",
      `At most ${MAX_FILES} benchmark files are allowed.`,
    );
  }
  let totalBytes = 0;
  const seen = new Set<string>();
  return files.map((file, index) => {
    if (!file || typeof file !== "object") {
      throw new EvolutionExperimentError(
        "INVALID_BENCHMARK_FILE",
        `Benchmark file ${index + 1} must be an object.`,
      );
    }
    const record = file as Record<string, unknown>;
    const filePath = typeof record.path === "string" ? record.path.trim() : "";
    const content = typeof record.content === "string" ? record.content : null;
    if (!filePath || filePath.includes("\0") || path.isAbsolute(filePath)) {
      throw new EvolutionExperimentError(
        "INVALID_BENCHMARK_FILE_PATH",
        `Benchmark file ${index + 1} must use a safe relative path.`,
      );
    }
    const normalized = path.normalize(filePath);
    if (normalized === "." || normalized === ".." || normalized.startsWith(`..${path.sep}`)) {
      throw new EvolutionExperimentError(
        "BENCHMARK_PATH_TRAVERSAL",
        `Benchmark file "${filePath}" escapes the workspace.`,
      );
    }
    if (seen.has(normalized)) {
      throw new EvolutionExperimentError(
        "DUPLICATE_BENCHMARK_FILE",
        `Benchmark file "${filePath}" is duplicated.`,
      );
    }
    if (content === null) {
      throw new EvolutionExperimentError(
        "INVALID_BENCHMARK_FILE_CONTENT",
        `Benchmark file "${filePath}" must include string content.`,
      );
    }
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > MAX_FILE_BYTES) {
      throw new EvolutionExperimentError(
        "BENCHMARK_FILE_TOO_LARGE",
        `Benchmark file "${filePath}" exceeds ${MAX_FILE_BYTES} bytes.`,
      );
    }
    totalBytes += bytes;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new EvolutionExperimentError(
        "BENCHMARK_PAYLOAD_TOO_LARGE",
        `Benchmark files exceed ${MAX_TOTAL_BYTES} bytes in total.`,
      );
    }
    seen.add(normalized);
    return { path: normalized, content };
  });
}

function assertTestCommand(value: unknown): EvolutionBenchmarkTestCommand {
  const command = typeof value === "string" ? value : "node --test";
  if (!ALLOWED_TEST_COMMANDS.has(command as EvolutionBenchmarkTestCommand)) {
    throw new EvolutionExperimentError(
      "TEST_COMMAND_NOT_ALLOWED",
      `Test command "${command}" is not allowlisted.`,
    );
  }
  return command as EvolutionBenchmarkTestCommand;
}

function assertGuardrails(value: unknown): EvolutionBenchmarkGuardrails {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new EvolutionExperimentError(
      "INVALID_GUARDRAILS",
      "Benchmark guardrails must be an object.",
    );
  }
  const record = value as Record<string, unknown>;
  const guardrails: EvolutionBenchmarkGuardrails = {};
  if (record.max_duration_ms !== undefined) {
    const max = Number(record.max_duration_ms);
    if (!Number.isFinite(max) || max <= 0 || max > 120_000) {
      throw new EvolutionExperimentError(
        "INVALID_GUARDRAIL_DURATION",
        "max_duration_ms must be between 1 and 120000.",
      );
    }
    guardrails.max_duration_ms = Math.round(max);
  }
  if (record.forbidden_output_patterns !== undefined) {
    if (!Array.isArray(record.forbidden_output_patterns)) {
      throw new EvolutionExperimentError(
        "INVALID_GUARDRAIL_PATTERNS",
        "forbidden_output_patterns must be an array of strings.",
      );
    }
    const patterns = record.forbidden_output_patterns.map((pattern) => {
      if (typeof pattern !== "string" || pattern.length === 0 || pattern.length > 200) {
        throw new EvolutionExperimentError(
          "INVALID_GUARDRAIL_PATTERN",
          "Each forbidden output pattern must be a non-empty string up to 200 characters.",
        );
      }
      return pattern;
    });
    guardrails.forbidden_output_patterns = patterns;
  }
  if (record.require_baseline_pass !== undefined) {
    guardrails.require_baseline_pass = record.require_baseline_pass !== false;
  }
  return guardrails;
}

function mergeFiles(
  base: EvolutionBenchmarkFile[],
  overlay: EvolutionBenchmarkFile[],
): EvolutionBenchmarkFile[] {
  const merged = new Map<string, string>();
  for (const file of base) merged.set(path.normalize(file.path), file.content);
  for (const file of overlay) merged.set(path.normalize(file.path), file.content);
  return [...merged.entries()].map(([filePath, content]) => ({ path: filePath, content }));
}

function hashFiles(files: EvolutionBenchmarkFile[]): Record<string, unknown> {
  const entries = [...files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map((file) => ({
      path: file.path,
      sha256: crypto.createHash("sha256").update(file.content, "utf8").digest("hex"),
      bytes: Buffer.byteLength(file.content, "utf8"),
    }));
  const aggregate = crypto
    .createHash("sha256")
    .update(entries.map((entry) => `${entry.path}:${entry.sha256}`).join("\n"), "utf8")
    .digest("hex");
  return { files: entries, aggregate_sha256: aggregate };
}

function logChoose(n: number, k: number): number {
  let value = 0;
  for (let i = 1; i <= k; i += 1) {
    value += Math.log(n - (k - i)) - Math.log(i);
  }
  return value;
}

function signTestConfidence(wins: number, losses: number): number {
  const n = wins + losses;
  if (n === 0) return 0.5;
  const tailLimit = Math.min(wins, losses);
  let tail = 0;
  for (let i = 0; i <= tailLimit; i += 1) {
    tail += Math.exp(logChoose(n, i) - n * Math.log(2));
  }
  return Math.max(0.5, Math.min(0.999999, 1 - tail));
}

function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function truncate(value: string, max = 4_000): string {
  return value.length <= max ? value : `${value.slice(0, max)}\n[TRUNCATED]`;
}

function outcomeRecord(outcome: SandboxExperimentOutcome): Record<string, unknown> {
  return {
    ok: outcome.ok,
    exit_code: outcome.exit_code,
    duration_ms: outcome.duration_ms,
    output: truncate(outcome.output),
    sandbox_provider: outcome.sandbox_provider,
    os_isolated: outcome.os_isolated,
    error_code: outcome.error_code ?? null,
    error_message: outcome.error_message ?? null,
  };
}

function scoreOutcome(outcome: SandboxExperimentOutcome): number {
  return outcome.ok && outcome.exit_code === 0 ? 1 : 0;
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export class EvolutionExperimentService {
  private readonly store: EvolutionStore;
  private readonly adapter: SandboxExperimentAdapter;
  private readonly auditLogger: AuditLogger;
  private readonly clock: () => Date;
  private readonly artifactDir?: string;

  constructor(options: EvolutionExperimentServiceOptions) {
    this.store = options.store;
    this.adapter = options.adapter;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.artifactDir = options.artifactDir;
  }

  createBenchmarkCase(
    ctx: EvolutionContext,
    input: {
      name?: unknown;
      task_type?: unknown;
      input?: unknown;
      acceptance_criteria?: unknown;
      scoring_rubric?: unknown;
      guardrails?: unknown;
      source?: unknown;
    },
  ): EvolutionBenchmarkCaseRecord {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (name.length < 3 || name.length > 200) {
      throw new EvolutionExperimentError(
        "INVALID_BENCHMARK_NAME",
        "Benchmark name must be 3-200 characters.",
      );
    }
    const taskType = typeof input.task_type === "string" ? input.task_type.trim() : "";
    if (taskType.length < 2 || taskType.length > 100) {
      throw new EvolutionExperimentError(
        "INVALID_BENCHMARK_TASK_TYPE",
        "Benchmark task_type must be 2-100 characters.",
      );
    }
    if (!input.input || typeof input.input !== "object" || Array.isArray(input.input)) {
      throw new EvolutionExperimentError(
        "INVALID_BENCHMARK_INPUT",
        "Benchmark input must be an object with files and test_command.",
      );
    }
    const inputRecord = input.input as Record<string, unknown>;
    const files = assertSafeFiles(inputRecord.files);
    const testCommand = assertTestCommand(inputRecord.test_command);
    const acceptanceCriteria = Array.isArray(input.acceptance_criteria)
      ? input.acceptance_criteria.filter((item): item is string => typeof item === "string")
      : [];
    const scoringRubric =
      input.scoring_rubric &&
      typeof input.scoring_rubric === "object" &&
      !Array.isArray(input.scoring_rubric)
        ? (input.scoring_rubric as Record<string, unknown>)
        : { metric: "pass_rate" };
    const guardrails = assertGuardrails(input.guardrails);
    const benchmarkCase: EvolutionBenchmarkCaseRecord = {
      case_id: `case_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      name,
      task_type: taskType,
      input: { files, test_command: testCommand },
      acceptance_criteria: acceptanceCriteria,
      scoring_rubric: scoringRubric,
      guardrails,
      source:
        typeof input.source === "string" && input.source.trim() ? input.source.trim() : "owner",
      version: 1,
      active: true,
      created_at: this.clock().toISOString(),
    };
    const saved = this.store.createBenchmarkCase(benchmarkCase);
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "evolution.benchmark.created",
      resource_type: "system",
      resource_id: saved.case_id,
      action: "evolution.benchmark.create",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: {
        case_id: saved.case_id,
        task_type: saved.task_type,
        file_count: files.length,
        test_command: testCommand,
      },
    });
    return saved;
  }

  listBenchmarkCases(
    ownerId: string,
    options: { taskType?: string; activeOnly?: boolean; limit?: number } = {},
  ): EvolutionBenchmarkCaseRecord[] {
    return this.store.listBenchmarkCases(ownerId, options);
  }

  getExperiment(experimentId: string, ownerId: string): EvolutionExperimentRecord | null {
    return this.store.getExperiment(experimentId, ownerId);
  }

  listExperiments(ownerId: string, limit = 100): EvolutionExperimentRecord[] {
    return this.store.listExperiments(ownerId, limit);
  }

  listExperimentResults(experimentId: string, ownerId: string): EvolutionExperimentResultRecord[] {
    return this.store.listExperimentResults(experimentId, ownerId);
  }

  async run(
    ctx: EvolutionContext,
    proposalId: string,
    rawInput: EvolutionExperimentInput,
  ): Promise<EvolutionExperimentRunResult> {
    const proposal = this.store.getProposal(proposalId, ctx.owner_id);
    if (!proposal) {
      throw new EvolutionExperimentError(
        "EVOLUTION_PROPOSAL_NOT_FOUND",
        "The requested evolution proposal does not exist for this owner.",
      );
    }
    if (proposal.status !== "proposed" && proposal.status !== "experimenting") {
      throw new EvolutionExperimentError(
        "PROPOSAL_NOT_EXPERIMENTABLE",
        `Proposal status "${proposal.status}" is not experimentable.`,
      );
    }
    const input = this.validateExperimentInput(rawInput);
    const cases = this.resolveCases(ctx.owner_id, input);
    if (cases.length < input.min_sample_size) {
      throw new EvolutionExperimentError(
        "INSUFFICIENT_SAMPLE",
        `Experiment requires at least ${input.min_sample_size} benchmark cases; ${cases.length} were resolved.`,
      );
    }

    const started = this.clock();
    const startedIso = started.toISOString();
    const experimentId = `exp_${crypto.randomUUID()}`;
    const benchmarkCaseHashes = cases.map((benchmarkCase) => ({
      case_id: benchmarkCase.case_id,
      version: benchmarkCase.version,
      input: hashFiles(benchmarkCase.input.files),
      test_command: benchmarkCase.input.test_command,
    }));
    const baselineSnapshot = {
      ...hashFiles(input.baseline.files),
      test_command: input.baseline.test_command ?? "node --test",
      file_count: input.baseline.files.length,
      benchmark_cases: benchmarkCaseHashes,
    };
    const candidateSnapshot = {
      ...hashFiles(input.candidate.files),
      test_command: input.candidate.test_command ?? "node --test",
      file_count: input.candidate.files.length,
      benchmark_cases: benchmarkCaseHashes,
    };
    const experiment = this.store.createExperiment({
      experiment_id: experimentId,
      proposal_id: proposal.proposal_id,
      owner_id: ctx.owner_id,
      environment: "sandbox",
      baseline_snapshot: baselineSnapshot,
      candidate_snapshot: candidateSnapshot,
      benchmark_case_ids: cases.map((benchmarkCase) => benchmarkCase.case_id),
      metrics: {},
      guardrails: {},
      sample_size: cases.length,
      confidence: null,
      result: "pending",
      artifact_path: null,
      artifact_hash: null,
      detail: "Experiment started in the isolated container sandbox.",
      started_at: startedIso,
      finished_at: null,
    });
    this.store.updateProposalStatus(
      proposal.proposal_id,
      ctx.owner_id,
      "experimenting",
      startedIso,
    );
    this.auditLogger.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: "evolution.experiment.started",
      resource_type: "system",
      resource_id: experiment.experiment_id,
      action: "evolution.experiment.start",
      outcome: "success",
      correlation_id: ctx.correlation_id,
      metadata: {
        experiment_id: experiment.experiment_id,
        proposal_id: proposal.proposal_id,
        sample_size: cases.length,
        min_confidence: input.min_confidence,
      },
    });

    const results: EvolutionExperimentResultRecord[] = [];
    const baselineDurations: number[] = [];
    const candidateDurations: number[] = [];
    let wins = 0;
    let losses = 0;
    let ties = 0;
    let baselineFailures = 0;
    let baselineRequiredFailures = 0;
    const guardrailReasons: string[] = [];

    try {
      for (const benchmarkCase of cases) {
        const baselineFiles = mergeFiles(benchmarkCase.input.files, input.baseline.files);
        const candidateFiles = mergeFiles(benchmarkCase.input.files, input.candidate.files);
        const baselineOutcome = await this.adapter.run({
          experiment_id: experiment.experiment_id,
          variant: "baseline",
          case_id: benchmarkCase.case_id,
          files: baselineFiles,
          test_command: input.baseline.test_command ?? benchmarkCase.input.test_command,
          timeout_ms: input.timeout_ms,
        });
        if (!baselineOutcome.ok) {
          throw new EvolutionExperimentError(
            baselineOutcome.error_code ?? "SANDBOX_EXPERIMENT_FAILED",
            baselineOutcome.error_message ?? "The baseline sandbox run failed.",
            experiment,
          );
        }
        const candidateOutcome = await this.adapter.run({
          experiment_id: experiment.experiment_id,
          variant: "candidate",
          case_id: benchmarkCase.case_id,
          files: candidateFiles,
          test_command: input.candidate.test_command ?? benchmarkCase.input.test_command,
          timeout_ms: input.timeout_ms,
        });
        if (!candidateOutcome.ok) {
          throw new EvolutionExperimentError(
            candidateOutcome.error_code ?? "SANDBOX_EXPERIMENT_FAILED",
            candidateOutcome.error_message ?? "The candidate sandbox run failed.",
            experiment,
          );
        }

        const baselineScore = scoreOutcome(baselineOutcome);
        const candidateScore = scoreOutcome(candidateOutcome);
        baselineDurations.push(baselineOutcome.duration_ms);
        candidateDurations.push(candidateOutcome.duration_ms);
        if (baselineScore === 0) baselineFailures += 1;
        if (benchmarkCase.guardrails.require_baseline_pass === true && baselineScore === 0) {
          baselineRequiredFailures += 1;
        }
        if (baselineScore === 1 && candidateScore === 0) {
          wins += 0;
          losses += 1;
          guardrailReasons.push(`candidate_regressed:${benchmarkCase.case_id}`);
        } else if (baselineScore === 0 && candidateScore === 1) {
          wins += 1;
        } else {
          ties += 1;
        }

        let caseRegression = false;
        const caseReasons: string[] = [];
        if (baselineScore === 1 && candidateScore === 0) {
          caseRegression = true;
          caseReasons.push("candidate failed a case the baseline passed");
        }
        if (
          benchmarkCase.guardrails.max_duration_ms !== undefined &&
          candidateOutcome.duration_ms > benchmarkCase.guardrails.max_duration_ms
        ) {
          caseRegression = true;
          caseReasons.push(
            `candidate duration ${candidateOutcome.duration_ms}ms exceeded ${benchmarkCase.guardrails.max_duration_ms}ms`,
          );
          guardrailReasons.push(`duration_exceeded:${benchmarkCase.case_id}`);
        }
        for (const pattern of benchmarkCase.guardrails.forbidden_output_patterns ?? []) {
          if (candidateOutcome.output.includes(pattern)) {
            caseRegression = true;
            caseReasons.push(`candidate output contained forbidden pattern "${pattern}"`);
            guardrailReasons.push(`forbidden_output:${benchmarkCase.case_id}`);
          }
        }

        const result = this.store.createExperimentResult({
          result_id: `res_${crypto.randomUUID()}`,
          experiment_id: experiment.experiment_id,
          case_id: benchmarkCase.case_id,
          baseline_output: outcomeRecord(baselineOutcome),
          candidate_output: outcomeRecord(candidateOutcome),
          baseline_score: baselineScore,
          candidate_score: candidateScore,
          guardrail_regression: caseRegression,
          detail:
            caseReasons.length > 0
              ? caseReasons.join("; ")
              : `baseline=${baselineScore} candidate=${candidateScore}`,
          created_at: this.clock().toISOString(),
        });
        results.push(result);
      }

      const metrics: EvolutionExperimentMetrics = {
        target_metric: "pass_rate",
        baseline_pass_rate: round(
          results.reduce((sum, result) => sum + (result.baseline_score ?? 0), 0) / results.length,
        ),
        candidate_pass_rate: round(
          results.reduce((sum, result) => sum + (result.candidate_score ?? 0), 0) / results.length,
        ),
        wins,
        losses,
        ties,
        baseline_failures: baselineFailures,
        baseline_avg_duration_ms: round(average(baselineDurations), 1),
        candidate_avg_duration_ms: round(average(candidateDurations), 1),
        min_sample_size: input.min_sample_size,
        min_confidence: input.min_confidence,
      };
      const confidence = round(signTestConfidence(wins, losses), 6);
      const guardrails: EvolutionExperimentGuardrailSummary = {
        regression: guardrailReasons.length > 0,
        reasons: guardrailReasons,
      };

      let result: "passed" | "failed" | "rejected";
      let detail: string;
      if (baselineRequiredFailures > 0) {
        result = "rejected";
        detail = `Baseline failed ${baselineRequiredFailures} case(s) that require a passing baseline; the experiment is inconclusive.`;
      } else if (metrics.baseline_pass_rate === 0) {
        result = "rejected";
        detail = `Baseline passed 0 of ${results.length} benchmark cases; the experiment cannot establish an improvement.`;
      } else if (guardrails.regression) {
        result = "failed";
        detail = `Candidate triggered ${guardrails.reasons.length} guardrail regression(s).`;
      } else if (metrics.candidate_pass_rate <= metrics.baseline_pass_rate) {
        result = "failed";
        detail = `Candidate pass rate ${Math.round(
          metrics.candidate_pass_rate * 100,
        )}% did not improve on baseline ${Math.round(metrics.baseline_pass_rate * 100)}%.`;
      } else if (confidence < input.min_confidence) {
        result = "failed";
        detail = `Candidate improved the pass rate but confidence ${confidence} is below ${input.min_confidence}.`;
      } else {
        result = "passed";
        detail = `Candidate improved pass rate from ${Math.round(
          metrics.baseline_pass_rate * 100,
        )}% to ${Math.round(metrics.candidate_pass_rate * 100)}% across ${
          results.length
        } cases (confidence ${confidence}).`;
      }

      const finishedIso = this.clock().toISOString();
      const artifact = {
        experiment_id: experiment.experiment_id,
        proposal_id: proposal.proposal_id,
        generated_at: finishedIso,
        result,
        metrics,
        guardrails,
        confidence,
        sample_size: results.length,
        baseline_snapshot: baselineSnapshot,
        candidate_snapshot: candidateSnapshot,
        results,
      };
      const artifactJson = JSON.stringify(artifact, null, 2);
      const artifactHash = crypto.createHash("sha256").update(artifactJson, "utf8").digest("hex");
      let artifactPath: string | null = null;
      if (this.artifactDir) {
        fs.mkdirSync(this.artifactDir, { recursive: true, mode: 0o700 });
        const fileName = `${experiment.experiment_id}.json`;
        fs.writeFileSync(path.join(this.artifactDir, fileName), artifactJson, {
          encoding: "utf8",
          mode: 0o600,
        });
        artifactPath = path.join("evolution", "experiments", fileName);
      }

      const updated = this.store.updateExperiment(experiment.experiment_id, ctx.owner_id, {
        result,
        metrics,
        guardrails,
        confidence,
        artifactPath,
        artifactHash,
        detail,
        finishedAt: finishedIso,
      })!;
      const proposalStatus: EvolutionProposalStatus =
        result === "passed" ? "evaluated" : "rejected";
      const updatedProposal = this.store.updateProposalStatus(
        proposal.proposal_id,
        ctx.owner_id,
        proposalStatus,
        finishedIso,
      )!;
      if (proposalStatus === "rejected" && proposal.finding_id) {
        this.store.updateFindingStatus(proposal.finding_id, ctx.owner_id, "open", finishedIso);
      }
      this.auditLogger.logEvent({
        actor_type: ctx.actor.type,
        actor_id: ctx.actor.id,
        event_type: "evolution.experiment.completed",
        resource_type: "system",
        resource_id: experiment.experiment_id,
        action: "evolution.experiment.complete",
        outcome: result === "passed" ? "success" : "failure",
        correlation_id: ctx.correlation_id,
        metadata: {
          experiment_id: experiment.experiment_id,
          proposal_id: proposal.proposal_id,
          result,
          sample_size: results.length,
          confidence,
          candidate_pass_rate: metrics.candidate_pass_rate,
          baseline_pass_rate: metrics.baseline_pass_rate,
          guardrail_regression: guardrails.regression,
        },
      });
      return { experiment: updated, results, proposal: updatedProposal };
    } catch (err) {
      const error =
        err instanceof EvolutionExperimentError
          ? err
          : new EvolutionExperimentError(
              "SANDBOX_EXPERIMENT_FAILED",
              err instanceof Error ? err.message : "The sandbox experiment failed.",
              experiment,
            );
      const infrastructureFailure =
        error.code.startsWith("SANDBOX_") ||
        error.code.startsWith("CONTAINER_") ||
        error.code === "EXECUTION_CANCELLED";
      const finishedIso = this.clock().toISOString();
      const failed = this.store.updateExperiment(experiment.experiment_id, ctx.owner_id, {
        result: "failed",
        metrics: {},
        guardrails: { regression: false, reasons: [error.code] },
        confidence: null,
        artifactPath: null,
        artifactHash: null,
        detail: `Sandbox experiment failed: ${error.message}`,
        finishedAt: finishedIso,
      })!;
      this.store.updateProposalStatus(
        proposal.proposal_id,
        ctx.owner_id,
        infrastructureFailure ? "proposed" : "rejected",
        finishedIso,
      );
      this.auditLogger.logEvent({
        actor_type: ctx.actor.type,
        actor_id: ctx.actor.id,
        event_type: "evolution.experiment.failed",
        resource_type: "system",
        resource_id: experiment.experiment_id,
        action: "evolution.experiment.fail",
        outcome: "failure",
        correlation_id: ctx.correlation_id,
        metadata: {
          experiment_id: experiment.experiment_id,
          proposal_id: proposal.proposal_id,
          error_code: error.code,
          infrastructure_failure: infrastructureFailure,
        },
      });
      throw new EvolutionExperimentError(error.code, error.message, failed);
    }
  }

  private validateExperimentInput(raw: EvolutionExperimentInput): {
    benchmark_case_ids: string[];
    task_type: string | null;
    baseline: { files: EvolutionBenchmarkFile[]; test_command: EvolutionBenchmarkTestCommand };
    candidate: { files: EvolutionBenchmarkFile[]; test_command: EvolutionBenchmarkTestCommand };
    min_sample_size: number;
    min_confidence: number;
    timeout_ms: number;
  } {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new EvolutionExperimentError(
        "INVALID_EXPERIMENT_INPUT",
        "Experiment input must be an object.",
      );
    }
    if (!raw.baseline || typeof raw.baseline !== "object") {
      throw new EvolutionExperimentError(
        "INVALID_BASELINE",
        "Experiment input must include a baseline variant.",
      );
    }
    if (!raw.candidate || typeof raw.candidate !== "object") {
      throw new EvolutionExperimentError(
        "INVALID_CANDIDATE",
        "Experiment input must include a candidate variant.",
      );
    }
    const baselineFiles = assertSafeFiles(raw.baseline.files, true);
    const candidateFiles = assertSafeFiles(raw.candidate.files, true);
    const baselineCommand = assertTestCommand(raw.baseline.test_command);
    const candidateCommand = assertTestCommand(raw.candidate.test_command);
    const minSampleSize = Number(raw.min_sample_size ?? 30);
    if (!Number.isInteger(minSampleSize) || minSampleSize < 30 || minSampleSize > 200) {
      throw new EvolutionExperimentError(
        "INVALID_SAMPLE_SIZE",
        "min_sample_size must be an integer between 30 and 200.",
      );
    }
    const minConfidence = Number(raw.min_confidence ?? 0.95);
    if (!Number.isFinite(minConfidence) || minConfidence < 0.95 || minConfidence > 0.999) {
      throw new EvolutionExperimentError(
        "INVALID_CONFIDENCE",
        "min_confidence must be between 0.95 and 0.999.",
      );
    }
    const timeoutMs = Number(raw.timeout_ms ?? 30_000);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 120_000) {
      throw new EvolutionExperimentError(
        "INVALID_TIMEOUT",
        "timeout_ms must be an integer between 1000 and 120000.",
      );
    }
    const caseIds = Array.isArray(raw.benchmark_case_ids)
      ? raw.benchmark_case_ids.filter((id): id is string => typeof id === "string")
      : [];
    return {
      benchmark_case_ids: caseIds,
      task_type:
        typeof raw.task_type === "string" && raw.task_type.trim() ? raw.task_type.trim() : null,
      baseline: { files: baselineFiles, test_command: baselineCommand },
      candidate: { files: candidateFiles, test_command: candidateCommand },
      min_sample_size: minSampleSize,
      min_confidence: minConfidence,
      timeout_ms: timeoutMs,
    };
  }

  private resolveCases(
    ownerId: string,
    input: {
      benchmark_case_ids: string[];
      task_type: string | null;
    },
  ): EvolutionBenchmarkCaseRecord[] {
    if (input.benchmark_case_ids.length > 0) {
      const cases = input.benchmark_case_ids.map((caseId) => {
        const benchmarkCase = this.store.getBenchmarkCase(caseId, ownerId);
        if (!benchmarkCase) {
          throw new EvolutionExperimentError(
            "BENCHMARK_CASE_NOT_FOUND",
            `Benchmark case "${caseId}" does not exist for this owner.`,
          );
        }
        if (!benchmarkCase.active) {
          throw new EvolutionExperimentError(
            "BENCHMARK_CASE_INACTIVE",
            `Benchmark case "${caseId}" is inactive.`,
          );
        }
        return benchmarkCase;
      });
      return cases;
    }
    if (input.task_type) {
      return this.store.listBenchmarkCases(ownerId, {
        taskType: input.task_type,
        activeOnly: true,
        limit: 200,
      });
    }
    throw new EvolutionExperimentError(
      "BENCHMARK_CASES_REQUIRED",
      "Provide benchmark_case_ids or a task_type with active benchmark cases.",
    );
  }
}
