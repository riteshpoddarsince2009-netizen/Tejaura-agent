import crypto from "node:crypto";

import type { ModelWorkerClient } from "../../agents/model-worker/model-worker-types.ts";
import { verifyTejauraIdentityCompliance } from "../../core/identity/index.ts";
import type { ModelRouter } from "../../intelligence/router/index.ts";
import { parseRecoveredJsonObject } from "./schemas.ts";
import type { IntelligenceBlockerCode, ModelTelemetryRecord } from "./types.ts";

export interface LocalModelSynthesisRequest {
  taskId: string;
  ownerId: string;
  agentCode: string;
  agentName: string;
  objective: string;
  systemDirective: string;
  userPrompt: string;
  expectJson?: boolean;
  requireModel?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  taskCategory?: "research" | "planning" | "analysis" | "reasoning";
}

export type LocalModelSynthesisOutcome =
  | {
      ok: true;
      text: string;
      parsedJson: Record<string, unknown> | null;
      telemetry: ModelTelemetryRecord;
    }
  | {
      ok: false;
      code: IntelligenceBlockerCode;
      error: string;
      optionalSkip: boolean;
      telemetry: ModelTelemetryRecord | null;
    };

function isExternalWorker(worker: ModelWorkerClient): boolean {
  return worker.runtime_type.toLowerCase().includes("external");
}

function isTransientInferenceError(err: unknown, message?: string): boolean {
  const txt = `${err instanceof Error ? err.message : ""} ${message ?? ""}`.toLowerCase();
  return (
    txt.includes("timeout") ||
    txt.includes("econnreset") ||
    txt.includes("econnrefused") ||
    txt.includes("temporarily unavailable") ||
    txt.includes("503") ||
    txt.includes("429")
  );
}

export class IntelligenceModelAdapter {
  private readonly modelWorker: ModelWorkerClient | null;
  private readonly modelRouter: ModelRouter | null;

  constructor(options: {
    modelWorker?: ModelWorkerClient | null;
    modelRouter?: ModelRouter | null;
  }) {
    this.modelWorker = options.modelWorker ?? null;
    this.modelRouter = options.modelRouter ?? null;
  }

  getWorkerInfo(): {
    attached: boolean;
    worker_id: string | null;
    runtime_type: string | null;
    scope: "local" | "none" | "blocked_external";
  } {
    if (!this.modelWorker) {
      return { attached: false, worker_id: null, runtime_type: null, scope: "none" };
    }
    if (isExternalWorker(this.modelWorker)) {
      return {
        attached: false,
        worker_id: this.modelWorker.worker_id,
        runtime_type: this.modelWorker.runtime_type,
        scope: "blocked_external",
      };
    }
    return {
      attached: true,
      worker_id: this.modelWorker.worker_id,
      runtime_type: this.modelWorker.runtime_type,
      scope: "local",
    };
  }

  async synthesize(request: LocalModelSynthesisRequest): Promise<LocalModelSynthesisOutcome> {
    const requireModel = request.requireModel === true;

    if (!this.modelWorker) {
      return {
        ok: false,
        code: "BLOCKED_MODEL_UNAVAILABLE",
        error: "No local model worker is configured (free-first mode forbids external paid API fallback).",
        optionalSkip: !requireModel,
        telemetry: null,
      };
    }

    if (isExternalWorker(this.modelWorker)) {
      return {
        ok: false,
        code: "BLOCKED_MODEL_UNAVAILABLE",
        error: `External model worker "${this.modelWorker.worker_id}" blocked by TEJAURA free-first zero-paid-fallback policy.`,
        optionalSkip: !requireModel,
        telemetry: null,
      };
    }

    if (request.signal?.aborted) {
      return {
        ok: false,
        code: "MISSION_CANCELLED",
        error: "Model inference skipped because task was cancelled.",
        optionalSkip: false,
        telemetry: null,
      };
    }

    const timeoutMs = Math.max(1_000, Math.min(request.timeoutMs ?? 12_000, 30_000));
    let health;
    try {
      health = await this.modelWorker.health(Math.min(5_000, timeoutMs), request.signal);
    } catch (err) {
      return {
        ok: false,
        code: "BLOCKED_MODEL_UNAVAILABLE",
        error: err instanceof Error ? err.message : "Local model health check failed.",
        optionalSkip: !requireModel,
        telemetry: null,
      };
    }

    if (!health.healthy) {
      return {
        ok: false,
        code: "BLOCKED_MODEL_UNAVAILABLE",
        error: health.error ?? `Local model worker "${this.modelWorker.worker_id}" is unhealthy.`,
        optionalSkip: !requireModel,
        telemetry: null,
      };
    }

    let routedModelName: string | null = null;
    let routingReason: string | null = null;
    if (this.modelRouter) {
      try {
        const decision = this.modelRouter.route({
          task_id: request.taskId,
          required_capabilities: ["reasoning"],
          min_context_length: 2048,
          priority: "normal",
          task_type: `intel_${request.agentCode.toLowerCase()}`,
          task_category:
            (request.taskCategory === "analysis" ? "reasoning" : request.taskCategory) ?? "reasoning",
          owner_id: request.ownerId,
        });
        if (decision.decision === "routed" && decision.selected_model) {
          routedModelName = decision.selected_model.model_id;
          routingReason = decision.reason;
        } else {
          routingReason = `${decision.decision}:${decision.code}`;
        }
      } catch {
        routingReason = "router_bypassed_to_worker";
      }
    }

    const chosenModel =
      (routedModelName && health.models.includes(routedModelName) ? routedModelName : null) ??
      health.models[0] ??
      routedModelName ??
      "local-default";

    const maxAttempts = 2;
    let lastError = "Local model inference failed.";
    let lastCode: IntelligenceBlockerCode = "MODEL_INFERENCE_FAILED";

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (request.signal?.aborted) {
        return {
          ok: false,
          code: "MISSION_CANCELLED",
          error: "Model inference aborted.",
          optionalSkip: false,
          telemetry: null,
        };
      }

      const requestId = `req_intel_${crypto.randomBytes(6).toString("hex")}`;
      const callStart = Date.now();

      try {
        const response = await this.modelWorker.infer({
          request_id: requestId,
          model_name: chosenModel,
          messages: [
            { role: "system", content: request.systemDirective },
            { role: "user", content: request.userPrompt },
          ],
          temperature: 0.1,
          max_tokens: request.maxTokens ?? 450,
          timeout_ms: timeoutMs,
          signal: request.signal,
          json_mode: request.expectJson === true,
        });

        const latencyMs = Math.max(1, response.latency_ms || Date.now() - callStart);

        if (response.provider_scope === "external") {
          return {
            ok: false,
            code: "BLOCKED_MODEL_UNAVAILABLE",
            error: "External provider_scope rejected under free-first local-only policy.",
            optionalSkip: !requireModel,
            telemetry: null,
          };
        }

        if (response.data_class === "D" || response.error_code === "DATA_CLASS_D_BLOCKED") {
          return {
            ok: false,
            code: "DATA_CLASS_D_MODEL_BLOCKED",
            error: response.error ?? "Sensitive Class D data blocked from model inference.",
            optionalSkip: false,
            telemetry: null,
          };
        }

        if (!response.ok || !response.output_text.trim()) {
          lastError = response.error ?? `Model worker returned error (${response.error_code ?? "unknown"}).`;
          lastCode = "MODEL_INFERENCE_FAILED";
          if (attempt < maxAttempts && !request.signal?.aborted && isTransientInferenceError(null, lastError)) {
            await new Promise((resolve) => setTimeout(resolve, 75 * attempt));
            continue;
          }
          break;
        }

        const identityCheck = verifyTejauraIdentityCompliance(response.output_text);
        if (!identityCheck.valid) {
          lastError = `Model output violated TEJAURA identity compliance: ${identityCheck.violations.join("; ")}`;
          lastCode = "MODEL_STRUCTURED_OUTPUT_INVALID";
          break;
        }

        let parsedJson: Record<string, unknown> | null = null;
        if (request.expectJson) {
          parsedJson = parseRecoveredJsonObject(response.output_text);
          if (!parsedJson) {
            lastError = "Model did not return valid structured JSON matching required schema.";
            lastCode = "MODEL_STRUCTURED_OUTPUT_INVALID";
            if (attempt < maxAttempts && !request.signal?.aborted) {
              continue;
            }
            break;
          }
        }

        const telemetry: ModelTelemetryRecord = {
          request_id: requestId,
          model_id: response.model_name || chosenModel,
          runtime_type: response.runtime_type || this.modelWorker.runtime_type,
          provider_scope: "local",
          latency_ms: latencyMs,
          prompt_tokens: response.usage?.prompt_tokens ?? null,
          completion_tokens: response.usage?.completion_tokens ?? null,
          total_tokens: response.usage?.total_tokens ?? null,
          attempts: attempt,
          structured_valid: request.expectJson ? parsedJson !== null : true,
          routing_reason: routingReason,
        };

        return {
          ok: true,
          text: response.output_text.trim(),
          parsedJson,
          telemetry,
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Local model worker threw during inference.";
        lastCode = "MODEL_INFERENCE_FAILED";
        if (attempt < maxAttempts && !request.signal?.aborted && isTransientInferenceError(err)) {
          await new Promise((resolve) => setTimeout(resolve, 75 * attempt));
          continue;
        }
        break;
      }
    }

    return {
      ok: false,
      code: lastCode,
      error: lastError,
      optionalSkip: !requireModel,
      telemetry: null,
    };
  }
}
