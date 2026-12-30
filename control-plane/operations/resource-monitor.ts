import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

import type { OperationalResourceSignal } from "./operational-intelligence-types.ts";

export interface ResourceMonitorOptions {
  stateDir: string;
  clock?: () => Date;
}

/**
 * Measures only what the host actually exposes. GPU and external cost are
 * reported as not-connected when no real source is available.
 */
export class ResourceMonitor {
  private readonly stateDir: string;
  private lastCpu = process.cpuUsage();
  private lastCpuAt = Date.now();

  constructor(options: ResourceMonitorOptions) {
    this.stateDir = options.stateDir;
  }

  snapshot(): OperationalResourceSignal {
    const now = Date.now();
    const cpu = process.cpuUsage(this.lastCpu);
    const elapsedMs = Math.max(1, now - this.lastCpuAt);
    this.lastCpu = process.cpuUsage();
    this.lastCpuAt = now;
    const cores = Math.max(1, os.cpus().length);
    const cpuPercent = Math.max(
      0,
      Math.min(100, ((cpu.user + cpu.system) / 1_000 / elapsedMs / cores) * 100),
    );
    const memory = process.memoryUsage();
    const totalMemory = os.totalmem();
    const memoryPercent = totalMemory > 0 ? (memory.rss / totalMemory) * 100 : null;
    const disk = this.diskUsage();
    return {
      cpu_percent: Number(cpuPercent.toFixed(2)),
      memory_percent: memoryPercent === null ? null : Number(memoryPercent.toFixed(2)),
      memory_rss_bytes: memory.rss,
      heap_used_bytes: memory.heapUsed,
      load_average_1m: os.loadavg()[0] ?? null,
      disk_percent: disk.percent,
      gpu: this.gpuUsage(),
      external_cost: {
        measured: false,
        cost_usd: null,
        source: "not-connected",
      },
    };
  }

  private diskUsage(): { percent: number | null; free: number | null; total: number | null } {
    try {
      const stats = fs.statfsSync(this.stateDir);
      const total = Number(stats.blocks) * Number(stats.bsize);
      const free = Number(stats.bavail) * Number(stats.bsize);
      return {
        percent: total > 0 ? Number((((total - free) / total) * 100).toFixed(2)) : null,
        free,
        total,
      };
    } catch {
      return { percent: null, free: null, total: null };
    }
  }

  private gpuUsage(): OperationalResourceSignal["gpu"] {
    try {
      const output = execFileSync(
        "nvidia-smi",
        ["--query-gpu=utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
        { encoding: "utf8", timeout: 1_000, stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
      const first = output.split("\n")[0] ?? "";
      const [utilisation, used, total] = first.split(",").map((value) => Number(value.trim()));
      if (
        !Number.isFinite(utilisation) ||
        !Number.isFinite(used) ||
        !Number.isFinite(total) ||
        total <= 0
      ) {
        return {
          available: false,
          utilisation_percent: null,
          memory_percent: null,
          source: "nvidia-smi:invalid",
        };
      }
      return {
        available: true,
        utilisation_percent: utilisation,
        memory_percent: Number(((used / total) * 100).toFixed(2)),
        source: "nvidia-smi",
      };
    } catch {
      return {
        available: false,
        utilisation_percent: null,
        memory_percent: null,
        source: "not-connected",
      };
    }
  }
}
