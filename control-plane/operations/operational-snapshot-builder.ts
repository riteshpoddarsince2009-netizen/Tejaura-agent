import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type { HealthCheckRecord, IncidentRecord } from "./health-service.ts";
import { ResourceMonitor } from "./resource-monitor.ts";
import type {
  OperationalAgentSignal,
  OperationalApprovalSignal,
  OperationalInteropSignal,
  OperationalMemorySignal,
  OperationalMissionSignal,
  OperationalModelSignal,
  OperationalRecoverySignal,
  OperationalSecuritySignal,
  OperationalSchedulerSignal,
  OperationalSignalSnapshot,
  OperationalSkillSignal,
  OperationalStorageSignal,
  OperationalTaskSignal,
} from "./operational-intelligence-types.ts";

interface AuditSignalEvent {
  timestamp: string;
  event_type: string;
  outcome: string;
  actor_id: string;
  metadata: Record<string, unknown>;
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || value.trim().length === 0) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseModelIds(value: unknown): string[] {
  if (typeof value !== "string" || value.trim().length === 0) return [];
  const ids = new Set<string>();
  const matches = value.matchAll(/"(?:model_id|model_name)"\s*:\s*"([^"]{1,120})"/g);
  for (const match of matches) {
    if (match[1]) ids.add(match[1]);
  }
  return [...ids];
}

function percentile(values: number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index] ?? null;
}

function readAuditEvents(auditLogPath: string | undefined, limit = 500): AuditSignalEvent[] {
  if (!auditLogPath || !fs.existsSync(auditLogPath)) return [];
  try {
    const stat = fs.statSync(auditLogPath);
    const maxBytes = 512 * 1024;
    const start = Math.max(0, stat.size - maxBytes);
    const fd = fs.openSync(auditLogPath, "r");
    try {
      const buffer = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString("utf8").split("\n").filter(Boolean);
      const events: AuditSignalEvent[] = [];
      for (const line of lines.slice(-limit)) {
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          if (typeof parsed.timestamp !== "string" || typeof parsed.event_type !== "string")
            continue;
          events.push({
            timestamp: parsed.timestamp,
            event_type: parsed.event_type,
            outcome: String(parsed.outcome ?? "unknown"),
            actor_id: String(parsed.actor_id ?? "unknown"),
            metadata: parseJsonObject(parsed.metadata),
          });
        } catch {
          // Skip malformed lines; the audit log itself remains the source of truth.
        }
      }
      return events;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}

export class OperationalSnapshotBuilder {
  private readonly db: DatabaseSync;
  private readonly stateDir: string;
  private readonly auditLogPath: string | undefined;
  private readonly clock: () => Date;
  private readonly resources: ResourceMonitor;
  private integrityCache: { at: number; value: OperationalStorageSignal["integrity"] } | null =
    null;

  constructor(options: {
    dbPath: string;
    stateDir: string;
    auditLogPath?: string;
    clock?: () => Date;
  }) {
    this.db = new DatabaseSync(options.dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    applyStage3Migrations(this.db);
    this.stateDir = options.stateDir;
    this.auditLogPath = options.auditLogPath;
    this.clock = options.clock ?? (() => new Date());
    this.resources = new ResourceMonitor({ stateDir: options.stateDir, clock: this.clock });
  }

  close(): void {
    this.db.close();
  }

  build(ownerId: string): OperationalSignalSnapshot {
    const now = this.clock();
    const nowIso = now.toISOString();
    const audit = readAuditEvents(this.auditLogPath);
    return {
      owner_id: ownerId,
      captured_at: nowIso,
      health: this.health(ownerId),
      incidents: this.incidents(ownerId),
      tasks: this.tasks(ownerId),
      missions: this.missions(ownerId),
      agents: this.agents(),
      models: this.models(),
      skills: this.skills(ownerId),
      memory: this.memory(ownerId, audit),
      interop: this.interop(ownerId),
      approvals: this.approvals(ownerId),
      recovery: this.recovery(ownerId, audit),
      security: this.security(audit),
      scheduler: this.scheduler(ownerId),
      storage: this.storage(),
      resources: this.resources.snapshot(),
    };
  }

  private health(ownerId: string): HealthCheckRecord[] {
    const rows = this.db
      .prepare(
        `SELECT h.* FROM health_checks h
         WHERE h.owner_id = ?
           AND h.checked_at = (
             SELECT MAX(h2.checked_at) FROM health_checks h2
             WHERE h2.owner_id = h.owner_id AND h2.component = h.component
           )
         ORDER BY h.component ASC`,
      )
      .all(ownerId) as Record<string, unknown>[];
    return rows.map((row) => ({
      check_id: String(row.check_id),
      owner_id: String(row.owner_id),
      component: String(row.component),
      status: row.status as HealthCheckRecord["status"],
      detail: String(row.detail),
      checked_at: String(row.checked_at),
    }));
  }

  private incidents(ownerId: string): IncidentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM incidents
         WHERE owner_id = ? AND status != 'resolved'
         ORDER BY created_at DESC LIMIT 100`,
      )
      .all(ownerId) as Record<string, unknown>[];
    return rows.map((row) => ({
      incident_id: String(row.incident_id),
      owner_id: String(row.owner_id),
      severity: row.severity as IncidentRecord["severity"],
      component: String(row.component),
      title: String(row.title),
      detail: String(row.detail),
      status: row.status as IncidentRecord["status"],
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    }));
  }

  private tasks(ownerId: string): OperationalTaskSignal[] {
    const rows = this.db
      .prepare(
        `SELECT t.* FROM delegation_tasks t
         JOIN delegation_projects p ON p.project_id = t.project_id
         WHERE p.owner_id = ?
         ORDER BY t.updated_at DESC LIMIT 200`,
      )
      .all(ownerId) as Record<string, unknown>[];
    return rows.map((row) => {
      const error = parseJsonObject(row.error_json);
      return {
        task_id: String(row.task_id),
        project_id: String(row.project_id),
        agent_id: String(row.agent_id),
        department: String(row.department),
        action: String(row.action),
        status: String(row.status),
        title: String(row.title),
        error_code: typeof error.code === "string" ? error.code : null,
        error_message: typeof error.message === "string" ? error.message : null,
        retry_count: Number(row.retry_count ?? 0),
        max_retries: Number(row.max_retries ?? 0),
        correlation_id: String(row.correlation_id ?? ""),
        created_at: String(row.created_at),
        updated_at: String(row.updated_at),
        started_at: row.started_at === null ? null : String(row.started_at),
        finished_at: row.finished_at === null ? null : String(row.finished_at),
        model_ids: parseModelIds(typeof row.output_json === "string" ? row.output_json : null),
      };
    });
  }

  private missions(ownerId: string): OperationalMissionSignal[] {
    const rows = this.db
      .prepare(
        `SELECT mission_id, status, objective, created_at, updated_at, finished_at
         FROM missions WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 100`,
      )
      .all(ownerId) as Record<string, unknown>[];
    return rows.map((row) => ({
      mission_id: String(row.mission_id),
      status: String(row.status),
      objective: String(row.objective),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
      finished_at: row.finished_at === null ? null : String(row.finished_at),
    }));
  }

  private agents(): OperationalAgentSignal[] {
    const rows = this.db
      .prepare("SELECT * FROM department_agent_state ORDER BY agent_id ASC")
      .all() as Record<string, unknown>[];
    return rows.map((row) => ({
      agent_id: String(row.agent_id),
      status: String(row.status),
      health: String(row.health),
      current_task_id: row.current_task_id === null ? null : String(row.current_task_id),
      tasks_completed: Number(row.tasks_completed ?? 0),
      tasks_failed: Number(row.tasks_failed ?? 0),
      last_heartbeat_at: row.last_heartbeat_at === null ? null : String(row.last_heartbeat_at),
    }));
  }

  private models(): OperationalModelSignal[] {
    const rows = this.db.prepare("SELECT * FROM model_providers ORDER BY name ASC").all() as Record<
      string,
      unknown
    >[];
    return rows.map((row) => {
      const health = String(row.health_status ?? "unknown");
      const enabled = Number(row.enabled ?? 0) === 1;
      return {
        model_id: String(row.provider_id),
        provider_id: String(row.provider_id),
        health,
        circuit_state: null,
        consecutive_failures: 0,
        latency_ms: row.latency_ms === null ? null : Number(row.latency_ms),
        last_error: row.last_error === null ? null : String(row.last_error),
        available: enabled && health === "healthy",
      };
    });
  }

  private skills(ownerId: string): OperationalSkillSignal[] {
    const rows = this.db
      .prepare(
        `SELECT s.skill_id, s.name, s.status,
           COUNT(r.run_id) AS run_count,
           SUM(CASE WHEN r.status = 'failed' THEN 1 ELSE 0 END) AS failure_count,
           SUM(CASE WHEN r.status = 'denied' THEN 1 ELSE 0 END) AS denied_count,
           MAX(r.created_at) AS last_run_at
         FROM skills s
         LEFT JOIN skill_runs r ON r.skill_id = s.skill_id
         WHERE s.owner_id = ?
         GROUP BY s.skill_id
         ORDER BY s.name ASC`,
      )
      .all(ownerId) as Record<string, unknown>[];
    return rows.map((row) => ({
      skill_id: String(row.skill_id),
      name: String(row.name),
      status: String(row.status),
      run_count: Number(row.run_count ?? 0),
      failure_count: Number(row.failure_count ?? 0),
      denied_count: Number(row.denied_count ?? 0),
      last_run_at: row.last_run_at === null ? null : String(row.last_run_at),
    }));
  }

  private memory(ownerId: string, audit: AuditSignalEvent[]): OperationalMemorySignal {
    const countRow = this.db
      .prepare("SELECT COUNT(*) AS count FROM context_entries WHERE owner_id = ?")
      .get(ownerId) as Record<string, unknown> | undefined;
    const samples = audit
      .filter((event) => event.event_type === "context.retrieved")
      .map((event) => Number(event.metadata.duration_ms))
      .filter((value) => Number.isFinite(value) && value >= 0);
    const last =
      audit
        .filter((event) => event.event_type === "context.retrieved")
        .map((event) => event.timestamp)
        .sort()
        .at(-1) ?? null;
    return {
      entry_count: Number(countRow?.count ?? 0),
      retrieval_samples: samples.length,
      latency_p50_ms: percentile(samples, 0.5),
      latency_p95_ms: percentile(samples, 0.95),
      last_retrieval_at: last,
      degraded: false,
    };
  }

  private interop(ownerId: string): OperationalInteropSignal {
    const row = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN delivery_status = 'failed' THEN 1 ELSE 0 END) AS failed,
           SUM(CASE WHEN delivery_status = 'blocked' THEN 1 ELSE 0 END) AS blocked,
           SUM(CASE WHEN acknowledgement_status = 'pending' THEN 1 ELSE 0 END) AS pending_ack,
           MAX(CASE WHEN delivery_status = 'failed' THEN updated_at ELSE NULL END) AS last_failure_at
         FROM agent_messages WHERE owner_id = ?`,
      )
      .get(ownerId) as Record<string, unknown> | undefined;
    return {
      failed_messages: Number(row?.failed ?? 0),
      blocked_messages: Number(row?.blocked ?? 0),
      pending_acknowledgements: Number(row?.pending_ack ?? 0),
      conflicts: 0,
      last_failure_at:
        row?.last_failure_at === null ? null : String(row?.last_failure_at ?? "") || null,
    };
  }

  private approvals(ownerId: string): OperationalApprovalSignal {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count, MIN(a.requested_at) AS oldest
         FROM approvals a
         WHERE a.status = 'pending' AND (
           a.task_id IN (
             SELECT t.task_id FROM delegation_tasks t
             JOIN delegation_projects p ON p.project_id = t.project_id
             WHERE p.owner_id = ?
           )
           OR a.task_id IN (SELECT id FROM tasks WHERE requested_by = ?)
         )`,
      )
      .get(ownerId, ownerId) as Record<string, unknown> | undefined;
    return {
      pending_count: Number(row?.count ?? 0),
      oldest_pending_at: row?.oldest === null ? null : String(row?.oldest ?? "") || null,
    };
  }

  private recovery(ownerId: string, audit: AuditSignalEvent[]): OperationalRecoverySignal {
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
           MAX(CASE WHEN status = 'failed' THEN finished_at ELSE NULL END) AS last_failure_at
         FROM operational_recovery_actions
         WHERE owner_id = ? AND created_at >= ?`,
      )
      .get(ownerId, new Date(this.clock().getTime() - 24 * 3_600_000).toISOString()) as
      Record<string, unknown> | undefined;
    const auditFailures = audit.filter(
      (event) =>
        (event.event_type.includes("recovery") || event.event_type.includes("reconcile")) &&
        event.outcome === "failure",
    );
    return {
      recent_actions: Number(row?.total ?? 0) + auditFailures.length,
      failed_actions: Number(row?.failed ?? 0) + auditFailures.length,
      last_failure_at:
        (row?.last_failure_at === null ? null : String(row?.last_failure_at ?? "")) ||
        auditFailures.at(-1)?.timestamp ||
        null,
    };
  }

  private security(audit: AuditSignalEvent[]): OperationalSecuritySignal {
    const failures = audit.filter(
      (event) =>
        (event.outcome === "failure" || event.outcome === "denied") &&
        (event.event_type.includes("security") ||
          event.event_type.includes("auth") ||
          event.event_type.includes("permission") ||
          event.event_type.includes("approval")),
    );
    return {
      failed_events: failures.length,
      redaction_failures: 0,
      last_event_at: failures.at(-1)?.timestamp ?? null,
    };
  }

  private scheduler(ownerId: string): OperationalSchedulerSignal {
    const schedules = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM mission_schedules WHERE created_by = ? AND enabled = 1",
      )
      .get(ownerId) as Record<string, unknown> | undefined;
    const trace = this.db
      .prepare(
        `SELECT started_at FROM execution_traces
         WHERE owner_id = ? AND root_kind = 'mission_runtime_tick'
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(ownerId) as Record<string, unknown> | undefined;
    return {
      expected: Number(schedules?.count ?? 0) > 0,
      last_tick_at: trace?.started_at === undefined ? null : String(trace.started_at),
      last_error: null,
      enabled_schedules: Number(schedules?.count ?? 0),
    };
  }

  private storage(): OperationalStorageSignal {
    let dbBytes = 0;
    try {
      const dbPath = path.join(this.stateDir, "tejaura-control-plane.db");
      dbBytes = fs.statSync(dbPath).size;
    } catch {
      dbBytes = 0;
    }
    const now = Date.now();
    if (!this.integrityCache || now - this.integrityCache.at > 60_000) {
      let integrity: OperationalStorageSignal["integrity"] = "unknown";
      try {
        const result = this.db.prepare("PRAGMA quick_check").all() as Array<
          Record<string, unknown>
        >;
        integrity = result.length === 1 && Object.values(result[0])[0] === "ok" ? "ok" : "failed";
      } catch {
        integrity = "unknown";
      }
      this.integrityCache = { at: now, value: integrity };
    }
    let freeBytes: number | null = null;
    let totalBytes: number | null = null;
    try {
      const stats = fs.statfsSync(this.stateDir);
      totalBytes = Number(stats.blocks) * Number(stats.bsize);
      freeBytes = Number(stats.bavail) * Number(stats.bsize);
    } catch {
      // Storage capacity is not exposed by every host.
    }
    return {
      db_bytes: dbBytes,
      integrity: this.integrityCache?.value ?? "unknown",
      free_bytes: freeBytes,
      total_bytes: totalBytes,
    };
  }
}
