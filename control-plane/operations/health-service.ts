import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";

export const HEALTH_STATUSES = [
  "healthy",
  "degraded",
  "unhealthy",
  "unknown",
  "not-connected",
] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

export interface HealthCheckRecord {
  check_id: string;
  owner_id: string;
  component: string;
  status: HealthStatus;
  detail: string;
  checked_at: string;
}

export interface IncidentRecord {
  incident_id: string;
  owner_id: string;
  severity: "low" | "medium" | "high" | "critical";
  component: string;
  title: string;
  detail: string;
  status: "open" | "acknowledged" | "resolved";
  created_at: string;
  updated_at: string;
}

export interface HealthStore {
  close(): void;
  recordCheck(check: HealthCheckRecord): HealthCheckRecord;
  latestChecks(ownerId: string): HealthCheckRecord[];
  listChecks(ownerId: string, component?: string, limit?: number): HealthCheckRecord[];
  createIncident(incident: IncidentRecord): IncidentRecord;
  updateIncidentStatus(
    incidentId: string,
    ownerId: string,
    status: IncidentRecord["status"],
    updatedAt: string,
  ): IncidentRecord | null;
  listIncidents(
    ownerId: string,
    status?: IncidentRecord["status"],
    limit?: number,
  ): IncidentRecord[];
  findOpenIncident(ownerId: string, component: string): IncidentRecord | null;
}

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Health store requires a safe database path.");
  }
  return dbPath;
}

function toCheck(row: Record<string, unknown>): HealthCheckRecord {
  return {
    check_id: String(row.check_id),
    owner_id: String(row.owner_id),
    component: String(row.component),
    status: row.status as HealthStatus,
    detail: String(row.detail),
    checked_at: String(row.checked_at),
  };
}

function toIncident(row: Record<string, unknown>): IncidentRecord {
  return {
    incident_id: String(row.incident_id),
    owner_id: String(row.owner_id),
    severity: row.severity as IncidentRecord["severity"],
    component: String(row.component),
    title: String(row.title),
    detail: String(row.detail),
    status: row.status as IncidentRecord["status"],
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteHealthStore implements HealthStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  recordCheck(check: HealthCheckRecord): HealthCheckRecord {
    this.db
      .prepare(
        "INSERT INTO health_checks (check_id, owner_id, component, status, detail, checked_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(
        check.check_id,
        check.owner_id,
        check.component,
        check.status,
        check.detail,
        check.checked_at,
      );
    return check;
  }

  latestChecks(ownerId: string): HealthCheckRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM health_checks h
         WHERE h.owner_id = ?
           AND h.checked_at = (
             SELECT MAX(h2.checked_at) FROM health_checks h2
             WHERE h2.owner_id = h.owner_id AND h2.component = h.component
           )
         ORDER BY h.component ASC`,
      )
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toCheck);
  }

  listChecks(ownerId: string, component?: string, limit = 100): HealthCheckRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM health_checks
         WHERE owner_id = ? AND (? IS NULL OR component = ?)
         ORDER BY checked_at DESC LIMIT ?`,
      )
      .all(
        ownerId,
        component ?? null,
        component ?? null,
        Math.min(Math.max(limit, 1), 500),
      ) as Record<string, unknown>[];
    return rows.map(toCheck);
  }

  createIncident(incident: IncidentRecord): IncidentRecord {
    this.db
      .prepare(
        `INSERT INTO incidents (
          incident_id, owner_id, severity, component, title, detail, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        incident.incident_id,
        incident.owner_id,
        incident.severity,
        incident.component,
        incident.title,
        incident.detail,
        incident.status,
        incident.created_at,
        incident.updated_at,
      );
    return incident;
  }

  updateIncidentStatus(
    incidentId: string,
    ownerId: string,
    status: IncidentRecord["status"],
    updatedAt: string,
  ): IncidentRecord | null {
    this.db
      .prepare(
        "UPDATE incidents SET status = ?, updated_at = ? WHERE incident_id = ? AND owner_id = ?",
      )
      .run(status, updatedAt, incidentId, ownerId);
    const row = this.db
      .prepare("SELECT * FROM incidents WHERE incident_id = ? AND owner_id = ?")
      .get(incidentId, ownerId) as Record<string, unknown> | undefined;
    return row ? toIncident(row) : null;
  }

  listIncidents(ownerId: string, status?: IncidentRecord["status"], limit = 100): IncidentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM incidents
         WHERE owner_id = ? AND (? IS NULL OR status = ?)
         ORDER BY created_at DESC LIMIT ?`,
      )
      .all(ownerId, status ?? null, status ?? null, Math.min(Math.max(limit, 1), 500)) as Record<
      string,
      unknown
    >[];
    return rows.map(toIncident);
  }

  findOpenIncident(ownerId: string, component: string): IncidentRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM incidents WHERE owner_id = ? AND component = ? AND status != 'resolved' ORDER BY created_at DESC LIMIT 1",
      )
      .get(ownerId, component) as Record<string, unknown> | undefined;
    return row ? toIncident(row) : null;
  }
}

export class HealthService {
  private readonly store: HealthStore;
  private readonly clock: () => Date;

  constructor(options: { store: HealthStore; clock?: () => Date }) {
    this.store = options.store;
    this.clock = options.clock ?? (() => new Date());
  }

  record(
    ownerId: string,
    component: string,
    status: HealthStatus,
    detail: string,
  ): HealthCheckRecord {
    const now = this.clock().toISOString();
    const check = this.store.recordCheck({
      check_id: `check_${crypto.randomUUID()}`,
      owner_id: ownerId,
      component,
      status,
      detail,
      checked_at: now,
    });
    if (status === "unhealthy" || status === "degraded") {
      const existing = this.store.findOpenIncident(ownerId, component);
      if (!existing) {
        this.store.createIncident({
          incident_id: `inc_${crypto.randomUUID()}`,
          owner_id: ownerId,
          severity: status === "unhealthy" ? "high" : "medium",
          component,
          title: `${component} is ${status}`,
          detail,
          status: "open",
          created_at: now,
          updated_at: now,
        });
      }
    }
    if (status === "healthy") {
      const existing = this.store.findOpenIncident(ownerId, component);
      if (existing) {
        this.store.updateIncidentStatus(existing.incident_id, ownerId, "resolved", now);
      }
    }
    return check;
  }

  snapshot(ownerId: string) {
    return {
      checks: this.store.latestChecks(ownerId),
      open_incidents: this.store.listIncidents(ownerId, "open", 100),
    };
  }

  listIncidents(ownerId: string, status?: IncidentRecord["status"]): IncidentRecord[] {
    return this.store.listIncidents(ownerId, status);
  }
}
