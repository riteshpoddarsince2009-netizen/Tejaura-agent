import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import type { OrganisationHealthSnapshot } from "../../agents/organisation-types.ts";
import { applyStage3Migrations } from "../db/migrations.ts";
import type { HealthService } from "./health-service.ts";
import type { MetricService } from "./metric-service.ts";

export interface DailyBriefRecord {
  brief_id: string;
  owner_id: string;
  brief_date: string;
  summary: string;
  decisions: string[];
  missing_data: string[];
  created_at: string;
}

export interface DailyBriefStore {
  close(): void;
  upsertBrief(brief: DailyBriefRecord): DailyBriefRecord;
  getBrief(ownerId: string, briefDate: string): DailyBriefRecord | null;
  listBriefs(ownerId: string, limit?: number): DailyBriefRecord[];
}

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Daily brief store requires a safe database path.");
  }
  return dbPath;
}

function toBrief(row: Record<string, unknown>): DailyBriefRecord {
  return {
    brief_id: String(row.brief_id),
    owner_id: String(row.owner_id),
    brief_date: String(row.brief_date),
    summary: String(row.summary),
    decisions: JSON.parse(String(row.decisions_json)) as string[],
    missing_data: JSON.parse(String(row.missing_data_json)) as string[],
    created_at: String(row.created_at),
  };
}

export class SqliteDailyBriefStore implements DailyBriefStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  upsertBrief(brief: DailyBriefRecord): DailyBriefRecord {
    this.db
      .prepare(
        `INSERT INTO daily_briefs (
          brief_id, owner_id, brief_date, summary, decisions_json, missing_data_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id, brief_date) DO UPDATE SET
          summary = excluded.summary,
          decisions_json = excluded.decisions_json,
          missing_data_json = excluded.missing_data_json,
          created_at = excluded.created_at`,
      )
      .run(
        brief.brief_id,
        brief.owner_id,
        brief.brief_date,
        brief.summary,
        JSON.stringify(brief.decisions),
        JSON.stringify(brief.missing_data),
        brief.created_at,
      );
    return this.getBrief(brief.owner_id, brief.brief_date)!;
  }

  getBrief(ownerId: string, briefDate: string): DailyBriefRecord | null {
    const row = this.db
      .prepare("SELECT * FROM daily_briefs WHERE owner_id = ? AND brief_date = ?")
      .get(ownerId, briefDate) as Record<string, unknown> | undefined;
    return row ? toBrief(row) : null;
  }

  listBriefs(ownerId: string, limit = 30): DailyBriefRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM daily_briefs WHERE owner_id = ? ORDER BY brief_date DESC LIMIT ?")
      .all(ownerId, Math.min(Math.max(limit, 1), 365)) as Record<string, unknown>[];
    return rows.map(toBrief);
  }
}

export class DailyBriefService {
  private readonly store: DailyBriefStore;
  private readonly metrics: MetricService;
  private readonly health: HealthService;
  private readonly clock: () => Date;
  private organisationHealth?: (ownerId: string) => OrganisationHealthSnapshot;
  private operationalFindings?: (ownerId: string) => {
    status: string;
    confirmed: number;
    suspected: number;
    top_findings: Array<{
      title: string;
      severity: string;
      classification: string;
      recommendation: string;
    }>;
  };

  constructor(options: {
    store: DailyBriefStore;
    metrics: MetricService;
    health: HealthService;
    clock?: () => Date;
  }) {
    this.store = options.store;
    this.metrics = options.metrics;
    this.health = options.health;
    this.clock = options.clock ?? (() => new Date());
  }

  setOrganisationHealthProvider(provider: (ownerId: string) => OrganisationHealthSnapshot): void {
    this.organisationHealth = provider;
  }

  setOperationalFindingsProvider(
    provider: (ownerId: string) => {
      status: string;
      confirmed: number;
      suspected: number;
      top_findings: Array<{
        title: string;
        severity: string;
        classification: string;
        recommendation: string;
      }>;
    },
  ): void {
    this.operationalFindings = provider;
  }

  generate(ownerId: string, briefDate?: string): DailyBriefRecord {
    const date = briefDate ?? this.clock().toISOString().slice(0, 10);
    const summary = this.metrics.summary(ownerId);
    const measured = summary.filter((item) => item.latest?.quality === "measured");
    const estimated = summary.filter((item) => item.latest?.quality === "estimated");
    const unavailable = summary.filter(
      (item) =>
        !item.latest ||
        item.latest.quality === "not-connected" ||
        item.latest.quality === "unknown",
    );
    const health = this.health.snapshot(ownerId);
    const openIncidents = health.open_incidents;
    const organisationHealth = this.organisationHealth?.(ownerId) ?? null;
    const operational = this.operationalFindings?.(ownerId) ?? null;

    const decisions: string[] = [];
    decisions.push(
      measured.length > 0
        ? `Report ${measured.length} measured metric(s) with their source and window.`
        : "Report no business numbers today; no metric has a measured source.",
    );
    if (unavailable.length > 0) {
      decisions.push(
        `Do not infer ${unavailable.map((item) => item.definition.key).join(", ")}; record them as not connected.`,
      );
    }
    if (openIncidents.length > 0) {
      decisions.push(`Escalate ${openIncidents.length} open incident(s) to the owner.`);
    }
    if (operational) {
      if (operational.confirmed > 0) {
        decisions.push(`Review ${operational.confirmed} confirmed operational finding(s).`);
      }
      if (operational.suspected > 0) {
        decisions.push(
          `Check ${operational.suspected} suspected operational anomaly/anomalies before acting.`,
        );
      }
    }
    if (organisationHealth) {
      if (organisationHealth.status !== "healthy") {
        decisions.push(`Review organisation runtime health: ${organisationHealth.status}.`);
      }
      if (organisationHealth.dispatches.failed > 0) {
        decisions.push(
          `Investigate ${organisationHealth.dispatches.failed} failed organisation dispatch(es).`,
        );
      }
      if (organisationHealth.dispatches.stale > 0) {
        decisions.push(
          `Check ${organisationHealth.dispatches.stale} stale organisation dispatch(es); the runtime may not be reconciling.`,
        );
      }
      if (organisationHealth.chiefs.blocked > 0) {
        decisions.push(`Resolve ${organisationHealth.chiefs.blocked} blocked department chief(s).`);
      }
    }

    const lines = [
      `Daily brief ${date}`,
      `Measured metrics: ${measured.length}`,
      `Estimated metrics: ${estimated.length}`,
      `Unavailable metrics: ${unavailable.length}`,
      `Open incidents: ${openIncidents.length}`,
    ];
    for (const item of summary) {
      lines.push(
        `${item.definition.key}: ${item.latest ? `${item.latest.value} ${item.definition.unit}` : "no sample"} (${item.status}, source=${item.latest?.source ?? "none"}, window=${item.definition.window})`,
      );
    }
    if (operational) {
      lines.push(
        `Operational intelligence: ${operational.status}`,
        `Operational findings: ${operational.confirmed} confirmed, ${operational.suspected} suspected`,
      );
      for (const finding of operational.top_findings.slice(0, 3)) {
        lines.push(
          `Operational finding: [${finding.severity}/${finding.classification}] ${finding.title} — ${finding.recommendation}`,
        );
      }
    }
    if (organisationHealth) {
      lines.push(
        `Organisation health: ${organisationHealth.status}`,
        `Organisation chiefs: ${organisationHealth.chiefs.ready}/${organisationHealth.chiefs.total} ready`,
        `Organisation dispatches: ${organisationHealth.dispatches.open} open, ${organisationHealth.dispatches.failed} failed, ${organisationHealth.dispatches.stale} stale`,
        `Organisation executors: ${organisationHealth.executors.specialist_assignments} specialist assignment(s), ${organisationHealth.executors.chief_assignments} chief assignment(s)`,
      );
      for (const blocker of organisationHealth.blockers.slice(0, 5)) {
        lines.push(`Organisation blocker: ${blocker}`);
      }
    }

    return this.store.upsertBrief({
      brief_id: `brief_${crypto.randomUUID()}`,
      owner_id: ownerId,
      brief_date: date,
      summary: lines.join("\n"),
      decisions,
      missing_data: unavailable.map((item) => item.definition.key),
      created_at: this.clock().toISOString(),
    });
  }

  latest(ownerId: string): DailyBriefRecord | null {
    return this.store.listBriefs(ownerId, 1)[0] ?? null;
  }
}
