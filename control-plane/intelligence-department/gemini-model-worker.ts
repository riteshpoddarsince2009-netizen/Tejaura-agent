import { GoogleGenAI } from "@google/genai";

import type {
  ModelWorkerCapabilities,
  ModelWorkerClient,
  ModelWorkerHealth,
  ModelWorkerRequest,
  ModelWorkerResponse,
} from "../../agents/model-worker/model-worker-types.ts";
import { buildTejauraIdentityDirective, verifyTejauraIdentityCompliance } from "../../core/identity/index.ts";
import { GEMINI_DEFAULT_MODEL, GEMINI_FAST_MODEL } from "../gemini/gemini-provider.ts";

export interface GeminiDepartmentModelWorkerOptions {
  apiKey?: string;
  defaultModel?: string;
  fastModel?: string;
  timeoutMs?: number;
}

/**
 * External Gemini adapter implementing TEJAURA's ModelWorkerClient contract.
 * - Used ONLY when no local AirLLM/Ollama worker is active, GEMINI_API_KEY is explicitly configured,
 *   and TEJAURA_DISABLE_REMOTE_GEMINI !== "1".
 * - Marks every response with provider_scope: "external" and untrusted_model_output: true.
 * - Preserves TEJAURA product identity and creator (Ritesh Poddar) via core/identity helpers.
 */
export class GeminiDepartmentModelWorker implements ModelWorkerClient {
  readonly worker_id = "gemini-external-adapter";
  readonly runtime_type = "gemini_external";
  private readonly explicitKey?: string;
  private readonly defaultModel: string;
  private readonly fastModel: string;
  private readonly timeoutMs: number;
  private cachedKey = "";
  private cachedClient: GoogleGenAI | null = null;

  constructor(options: GeminiDepartmentModelWorkerOptions = {}) {
    this.explicitKey = options.apiKey;
    this.defaultModel = options.defaultModel ?? GEMINI_DEFAULT_MODEL;
    this.fastModel = options.fastModel ?? GEMINI_FAST_MODEL;
    this.timeoutMs = Math.max(1_000, Math.min(options.timeoutMs ?? 12_000, 45_000));
  }

  private readApiKey(): string {
    if (process.env.TEJAURA_DISABLE_REMOTE_GEMINI === "1") return "";
    return (this.explicitKey ?? process.env.GEMINI_API_KEY ?? "").trim();
  }

  private getClient(): GoogleGenAI | null {
    const key = this.readApiKey();
    if (!key) return null;
    if (this.cachedClient && this.cachedKey === key) return this.cachedClient;
    this.cachedKey = key;
    this.cachedClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    return this.cachedClient;
  }

  async health(_timeoutMs?: number, _signal?: AbortSignal): Promise<ModelWorkerHealth> {
    const key = this.readApiKey();
    const checkedAt = new Date().toISOString();
    if (!key) {
      return {
        healthy: false,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        endpoint: "gemini-api-external",
        latency_ms: 0,
        models: [],
        error:
          process.env.TEJAURA_DISABLE_REMOTE_GEMINI === "1"
            ? "Remote Gemini adapter disabled by TEJAURA_DISABLE_REMOTE_GEMINI=1."
            : "GEMINI_API_KEY is not configured.",
        checked_at: checkedAt,
      };
    }
    return {
      healthy: true,
      worker_id: this.worker_id,
      runtime_type: this.runtime_type,
      endpoint: "gemini-api-external",
      latency_ms: 0,
      models: [this.defaultModel, this.fastModel],
      checked_at: checkedAt,
    };
  }

  async capabilities(): Promise<ModelWorkerCapabilities> {
    return {
      supports_chat: true,
      supports_completion: true,
      supports_streaming: true,
      supports_cancellation: true,
      supports_tool_calling: false,
      supports_structured_output: true,
      max_context_length: 1_000_000,
    };
  }

  async infer(request: ModelWorkerRequest): Promise<ModelWorkerResponse> {
    const startedAt = Date.now();
    const client = this.getClient();
    const modelName =
      request.model_name === "local-default" || !request.model_name
        ? this.fastModel
        : request.model_name;

    if (!client) {
      return {
        ok: false,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: modelName,
        output_text: "",
        untrusted_model_output: true,
        latency_ms: Date.now() - startedAt,
        error_code: "GEMINI_NOT_CONFIGURED",
        error: "Remote Gemini adapter is not configured or disabled.",
        provider_scope: "external",
      };
    }

    if (request.signal?.aborted) {
      return {
        ok: false,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: modelName,
        output_text: "",
        untrusted_model_output: true,
        latency_ms: Date.now() - startedAt,
        cancelled: true,
        error_code: "CANCELLED",
        error: "Inference cancelled before dispatch.",
        provider_scope: "external",
      };
    }

    const identityHeader = buildTejauraIdentityDirective({
      roleName: "Intelligence Department Specialist",
      departmentName: "Department 01 — Intelligence & Strategy",
    });
    const systemMessages = request.messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n");
    const systemInstruction = systemMessages
      ? `${identityHeader}\n${systemMessages}`
      : identityHeader;

    const userText = request.messages
      .filter((m) => m.role !== "system")
      .map((m) => `${m.role === "assistant" ? "Assistant" : "Task"}: ${m.content}`)
      .join("\n\n");

    const timeoutController = new AbortController();
    const effectiveTimeout = Math.max(500, Math.min(request.timeout_ms ?? this.timeoutMs, 45_000));
    const timer = setTimeout(() => timeoutController.abort(), effectiveTimeout);

    const onParentAbort = () => timeoutController.abort();
    request.signal?.addEventListener("abort", onParentAbort, { once: true });

    try {
      const inferPromise = client.interactions.create({
        model: modelName,
        input: userText,
        system_instruction: systemInstruction,
        generation_config: {
          max_output_tokens: Math.min(request.max_tokens ?? 280, 1024),
          temperature: request.temperature ?? 0.1,
        } as never,
        store: false,
      });

      const abortPromise = new Promise<never>((_resolve, reject) => {
        timeoutController.signal.addEventListener(
          "abort",
          () => reject(new Error(request.signal?.aborted ? "INFER_CANCELLED" : "INFER_TIMEOUT")),
          { once: true },
        );
      });

      const interaction = await Promise.race([inferPromise, abortPromise]);
      const outputText = (interaction.output_text ?? "").trim();
      const identityCheck = verifyTejauraIdentityCompliance(outputText);
      if (!identityCheck.valid) {
        return {
          ok: false,
          worker_id: this.worker_id,
          runtime_type: this.runtime_type,
          model_name: modelName,
          output_text: "",
          untrusted_model_output: true,
          latency_ms: Date.now() - startedAt,
          error_code: "IDENTITY_VIOLATION",
          error: identityCheck.violations.join("; "),
          provider_scope: "external",
        };
      }

      return {
        ok: outputText.length > 0,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: modelName,
        output_text: outputText,
        untrusted_model_output: true,
        latency_ms: Date.now() - startedAt,
        provider_scope: "external",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const cancelled = msg === "INFER_CANCELLED" || Boolean(request.signal?.aborted);
      const timedOut = msg === "INFER_TIMEOUT" || (!cancelled && timeoutController.signal.aborted);
      return {
        ok: false,
        worker_id: this.worker_id,
        runtime_type: this.runtime_type,
        model_name: modelName,
        output_text: "",
        untrusted_model_output: true,
        latency_ms: Date.now() - startedAt,
        cancelled,
        timed_out: timedOut,
        error_code: cancelled ? "CANCELLED" : timedOut ? "TIMEOUT" : "GEMINI_INFER_FAILED",
        error: msg.slice(0, 240),
        provider_scope: "external",
      };
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onParentAbort);
    }
  }
}
