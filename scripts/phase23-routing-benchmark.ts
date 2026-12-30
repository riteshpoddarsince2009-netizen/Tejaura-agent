import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

import systemConfig from "../core/configuration/system.json" with { type: "json" };
import { AuditLogger, InMemoryAuditStorage } from "../core/audit/index.ts";
import { HardwareManager, type ComputeNode } from "../intelligence/hardware/index.ts";
import { ModelLifecycleManager } from "../intelligence/lifecycle/index.ts";
import localModelsBaseline from "../intelligence/model-registry/local-models.json" with { type: "json" };
import {
  LocalModelRegistry,
  type LocalModelEntry,
} from "../intelligence/model-registry/local-model-registry.ts";
import { ModelRouter } from "../intelligence/router/index.ts";
import type { RoutingRequest } from "../intelligence/router/router-types.ts";
import { RuntimeManager } from "../intelligence/runtime/index.ts";

const SERVER_URL = "http://127.0.0.1:11434";

function makeNode(): ComputeNode {
  return {
    node_id: "node-routing-bench",
    name: "Routing benchmark node",
    location: "local",
    total_ram_mb: 65536,
    available_ram_mb: 49152,
    total_vram_mb: 24576,
    available_vram_mb: 24576,
    total_storage_mb: 512000,
    available_storage_mb: 256000,
    has_gpu: true,
    supported_runtimes: ["ollama"],
    installed_model_ids: [],
    online: true,
    last_seen_at: "2026-12-22T00:00:00Z",
  };
}

function makeModel(id: string, overrides: Partial<LocalModelEntry> = {}): LocalModelEntry {
  return {
    model_id: id,
    model_name: id,
    model_family: "qwen2.5",
    model_version: "1.0.0",
    model_repository: {
      repo_id: `Qwen/${id}`,
      revision: "main",
      source: "huggingface",
    },
    local_model_path: `models/${id}.gguf`,
    controlled_runtime_endpoint: SERVER_URL,
    runtime_type: "ollama",
    compatibility_status: "verified",
    modality: "text",
    capabilities: ["chat", "text_generation"],
    hardware_requirements: {
      min_ram_mb: 4096,
      min_vram_mb: 2048,
      min_storage_mb: 1024,
      requires_gpu: false,
    },
    quantization: "Q4_K_M",
    context_length: 8192,
    enabled: true,
    availability: "available",
    license: {
      name: "Apache-2.0",
      spdx_id: "Apache-2.0",
      open_weight: true,
    },
    ...overrides,
  };
}

function gitCommit(): string | null {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)]!;
}

function main(): void {
  const iterations = Math.max(1, Number(process.env.TEJAURA_ROUTING_BENCH_ITERATIONS ?? 20));
  const label = process.env.TEJAURA_ROUTING_BENCH_LABEL ?? "current";
  const outPath = path.resolve(
    process.env.TEJAURA_ROUTING_BENCH_OUT ??
      path.join("artifacts/benchmarks/routing", `${label}.json`),
  );

  const now = new Date("2026-12-22T00:00:00Z");
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => now,
  });
  const registry = new LocalModelRegistry(localModelsBaseline as never);
  const ownerCtx = {
    actor: {
      id: "owner_routing_bench",
      type: "owner" as const,
      trusted_autonomy_level: "L4" as const,
      trusted_authenticated: true,
    },
    declared_scopes: ["model:registry:write"],
    system_config: systemConfig,
    audit_logger: auditLogger,
    correlation_id: "corr_routing_bench_registry",
  };
  const models = [
    makeModel("small-chat-4k", {
      capabilities: ["chat", "text_generation"],
      context_length: 4096,
      hardware_requirements: {
        min_ram_mb: 2048,
        min_vram_mb: 1024,
        min_storage_mb: 512,
        requires_gpu: false,
      },
      size_mb: 500,
    }),
    makeModel("coder-7b", {
      capabilities: ["chat", "code", "text_generation"],
      context_length: 32768,
      hardware_requirements: {
        min_ram_mb: 8192,
        min_vram_mb: 6144,
        min_storage_mb: 4096,
        requires_gpu: true,
      },
      size_mb: 7000,
    }),
    makeModel("coder-13b", {
      capabilities: ["chat", "code", "text_generation"],
      context_length: 32768,
      hardware_requirements: {
        min_ram_mb: 12288,
        min_vram_mb: 8192,
        min_storage_mb: 8192,
        requires_gpu: true,
      },
      size_mb: 13000,
    }),
    makeModel("reasoner-14b", {
      capabilities: ["chat", "reasoning", "text_generation"],
      context_length: 32768,
      hardware_requirements: {
        min_ram_mb: 16384,
        min_vram_mb: 12288,
        min_storage_mb: 12000,
        requires_gpu: true,
      },
      size_mb: 14000,
    }),
    makeModel("longctx-32k", {
      capabilities: ["chat", "text_generation", "reasoning"],
      context_length: 131072,
      hardware_requirements: {
        min_ram_mb: 24576,
        min_vram_mb: 16384,
        min_storage_mb: 20000,
        requires_gpu: true,
      },
      size_mb: 20000,
    }),
    makeModel("unavailable-coder", {
      capabilities: ["chat", "code", "text_generation"],
      context_length: 32768,
      availability: "unavailable",
    }),
    makeModel("untested-model", {
      compatibility_status: "untested",
      enabled: false,
    }),
  ];
  for (const model of models) {
    const registered = registry.registerModel(model, ownerCtx);
    if (!registered.ok) {
      throw new Error(`Failed to register ${model.model_id}: ${registered.error}`);
    }
  }
  const hardware = new HardwareManager([makeNode()]);
  const runtime = new RuntimeManager({
    trustedEndpoints: [
      {
        endpoint_id: "ep-routing-bench",
        runtime_type: "ollama",
        base_url: SERVER_URL,
        node_id: "node-routing-bench",
        enabled: true,
      },
    ],
  });
  const lifecycle = new ModelLifecycleManager({ registry, hardware, runtime });
  const router = new ModelRouter({ registry, hardware, lifecycle, runtime });

  const cases: Array<{ case_id: string; request: RoutingRequest }> = [
    {
      case_id: "coding",
      request: {
        task_id: "routing-bench-coding",
        required_capabilities: ["code"],
        min_context_length: 16384,
        priority: "normal",
      },
    },
    {
      case_id: "reasoning",
      request: {
        task_id: "routing-bench-reasoning",
        required_capabilities: ["reasoning"],
        min_context_length: 8192,
        priority: "normal",
        max_vram_mb: 13000,
      },
    },
    {
      case_id: "long_context",
      request: {
        task_id: "routing-bench-long-context",
        required_capabilities: ["chat"],
        min_context_length: 100000,
        priority: "normal",
      },
    },
    {
      case_id: "lightweight_classification",
      request: {
        task_id: "routing-bench-light",
        required_capabilities: ["chat"],
        min_context_length: 1024,
        priority: "low",
        max_vram_mb: 2500,
      },
    },
    {
      case_id: "context_mismatch",
      request: {
        task_id: "routing-bench-context-mismatch",
        required_capabilities: ["chat"],
        min_context_length: 200000,
        priority: "normal",
      },
    },
    {
      case_id: "resource_constraint",
      request: {
        task_id: "routing-bench-resource",
        required_capabilities: ["code"],
        min_context_length: 16384,
        priority: "normal",
        max_ram_mb: 4096,
      },
    },
    {
      case_id: "unavailable_preferred",
      request: {
        task_id: "routing-bench-unavailable",
        required_capabilities: ["chat"],
        min_context_length: 4096,
        priority: "normal",
        preferred_model_id: "unavailable-coder",
      },
    },
    {
      case_id: "fallback_selection",
      request: {
        task_id: "routing-bench-fallback",
        required_capabilities: ["code"],
        min_context_length: 16384,
        priority: "normal",
        excluded_model_ids: ["coder-7b"],
      },
    },
  ];

  const results = cases.map(({ case_id, request }) => {
    const latencies: number[] = [];
    let decision: ReturnType<ModelRouter["route"]> | null = null;
    for (let index = 0; index < iterations; index += 1) {
      const start = performance.now();
      decision = router.route(request);
      latencies.push(performance.now() - start);
    }
    if (!decision) throw new Error(`No decision for ${case_id}`);
    const trace = (
      decision as unknown as {
        decision_trace?: {
          considered?: unknown[];
          selected_factors?: Array<{ name: string; weight: number; detail: string }>;
          selected_model_id?: string | null;
          fallback_candidates?: string[];
        };
      }
    ).decision_trace;
    return {
      case_id,
      request,
      decision: decision.decision,
      code: decision.code,
      reason: decision.reason,
      selected_model_id: decision.selected_model?.model_id ?? null,
      selected_node_id: decision.selected_node?.node_id ?? null,
      rejected_candidates: decision.rejected_candidates,
      performance_tiebreaker: decision.performance_tiebreaker ?? null,
      trace_present: Boolean(trace),
      trace_considered_count: trace?.considered?.length ?? null,
      trace_selected_model_id: trace?.selected_model_id ?? null,
      trace_selected_factors: trace?.selected_factors ?? null,
      trace_fallback_candidates: trace?.fallback_candidates ?? null,
      latency_ms: {
        min: Math.min(...latencies),
        p50: percentile(latencies, 50),
        p95: percentile(latencies, 95),
        max: Math.max(...latencies),
        average: latencies.reduce((sum, value) => sum + value, 0) / latencies.length,
      },
    };
  });

  const payload = {
    suite: "phase23-model-routing",
    version: "1.0.0",
    label,
    recorded_at: new Date().toISOString(),
    cwd: process.cwd(),
    git_commit: gitCommit(),
    node_version: process.version,
    iterations,
    model_ids: models.map((model) => model.model_id),
    cases: results,
    summary: {
      routed: results.filter((result) => result.decision === "routed").length,
      unavailable: results.filter((result) => result.decision === "unavailable").length,
      trace_cases: results.filter((result) => result.trace_present).length,
      average_p50_ms:
        results.reduce((sum, result) => sum + result.latency_ms.p50, 0) / results.length,
    },
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  process.stdout.write(
    `${JSON.stringify({ out: outPath, summary: payload.summary, cases: results.map((result) => ({ case_id: result.case_id, decision: result.decision, code: result.code, selected_model_id: result.selected_model_id, trace_present: result.trace_present })) }, null, 2)}\n`,
  );
}

main();
