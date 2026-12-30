import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import { redactSensitiveText } from "../../execution/secret-redactor.ts";
import type {
  OperationalAlertRule,
  OperationalClassification,
  OperationalFindingRecord,
  OperationalFindingStatus,
  OperationalIntelligenceSummary,
  OperationalSeverity,
  OperationalSignalSnapshot,
} from "./operational-intelligence-types.ts";

const SEVERITY_ORDER: Record<OperationalSeverity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const ACTIVE_MISSION_STATUSES = new Set(["compiled", "running", "paused", "waiting_for_approval"]);

export const DEFAULT_OPERATIONAL_ALERT_RULES: Array<Omit<OperationalAlertRule, "updated_at">> = [
  {
    rule_id: "health_component",
    enabled: true,
    severity: "high",
    thresholds: { degraded_severity: "medium" },
  },
  {
    rule_id: "task_failures",
    enabled: true,
    severity: "high",
    thresholds: { confirmed_count: 3, suspected_count: 2, window_ms: 3_600_000 },
  },
  {
    rule_id: "stuck_missions",
    enabled: true,
    severity: "high",
    thresholds: { suspected_after_ms: 1_800_000, confirmed_after_ms: 3_600_000 },
  },
  {
    rule_id: "model_availability",
    enabled: true,
    severity: "high",
    thresholds: { suspected_failure_count: 1, confirmed_failure_count: 3 },
  },
  {
    rule_id: "skill_failures",
    enabled: true,
    severity: "medium",
    thresholds: { min_runs: 3, suspected_rate: 0.34, confirmed_rate: 0.5 },
  },
  {
    rule_id: "memory_degradation",
    enabled: true,
    severity: "medium",
    thresholds: { min_samples: 5, suspected_p95_ms: 250, confirmed_p95_ms: 750 },
  },
  {
    rule_id: "interop_failures",
    enabled: true,
    severity: "medium",
    thresholds: { suspected_count: 1, confirmed_count: 3 },
  },
  {
    rule_id: "approval_backlog",
    enabled: true,
    severity: "medium",
    thresholds: { suspected_count: 3, confirmed_count: 5, oldest_hours: 24 },
  },
  {
    rule_id: "recovery_failures",
    enabled: true,
    severity: "high",
    thresholds: { suspected_count: 1, confirmed_count: 2 },
  },
  {
    rule_id: "security_events",
    enabled: true,
    severity: "high",
    thresholds: { failed_events: 1 },
  },
  {
    rule_id: "storage_integrity",
    enabled: true,
    severity: "critical",
    thresholds: { db_bytes_suspected: 1_073_741_824 },
  },
  {
    rule_id: "scheduler_staleness",
    enabled: true,
    severity: "high",
    thresholds: { stale_after_ms: 120_000 },
  },
  {
    rule_id: "resource_pressure",
    enabled: true,
    severity: "medium",
    thresholds: { cpu_percent: 90, memory_percent: 90, disk_percent: 90 },
  },
];

export interface OperationalFindingStore {
  close(): void;
  ensureRules(
    ownerId: string,
    rules: Array<Omit<OperationalAlertRule, "updated_at">>,
  ): OperationalAlertRule[];
  listRules(ownerId: string): OperationalAlertRule[];
  updateRule(
    ownerId: string,
    ruleId: string,
    input: {
      enabled?: boolean;
      severity?: OperationalSeverity;
      thresholds?: Record<string, number | string | boolean>;
    },
    updatedAt: string,
  ): OperationalAlertRule | null;
  upsertFinding(finding: OperationalFindingRecord): OperationalFindingRecord;
  getFinding(ownerId: string, findingId: string): OperationalFindingRecord | null;
  listFindings(
    ownerId: string,
    filter?: {
      status?: OperationalFindingStatus;
      classification?: OperationalClassification;
      limit?: number;
    },
  ): OperationalFindingRecord[];
  updateFindingStatus(
    ownerId: string,
    findingId: string,
    status: OperationalFindingStatus,
    updatedAt: string,
  ): OperationalFindingRecord | null;
}

function safePath(dbPath: string): string {
  if (typeof dbPath !== "string" || dbPath.trim().length === 0 || dbPath.includes("\0")) {
    throw new Error("Operational intelligence store requires a safe database path.");
  }
  return dbPath;
}

function parseStringArray(value: unknown): string[] {
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function parseObject(value: unknown): Record<string, number | string | boolean> {
  if (typeof value !== "string") return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number | string | boolean> = {};
    for (const [key, nested] of Object.entries(parsed)) {
      if (typeof nested === "number" || typeof nested === "string" || typeof nested === "boolean") {
        out[key] = nested;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function toRule(row: Record<string, unknown>): OperationalAlertRule {
  return {
    rule_id: String(row.rule_id),
    enabled: Number(row.enabled) === 1,
    severity: row.severity as OperationalSeverity,
    thresholds: parseObject(row.threshold_json),
    updated_at: String(row.updated_at),
  };
}

function toFinding(row: Record<string, unknown>): OperationalFindingRecord {
  return {
    finding_id: String(row.finding_id),
    owner_id: String(row.owner_id),
    dedup_key: String(row.dedup_key),
    category: String(row.category),
    severity: row.severity as OperationalSeverity,
    classification: row.classification as OperationalClassification,
    status: row.status as OperationalFindingStatus,
    title: String(row.title),
    detail: String(row.detail),
    evidence: parseStringArray(row.evidence_json),
    recommendation: String(row.recommendation),
    confidence: Number(row.confidence),
    first_seen_at: String(row.first_seen_at),
    last_seen_at: String(row.last_seen_at),
    occurrences: Number(row.occurrences),
    resolved_at: row.resolved_at === null ? null : String(row.resolved_at),
    updated_at: String(row.updated_at),
  };
}

export class SqliteOperationalFindingStore implements OperationalFindingStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(safePath(options.dbPath));
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;");
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  ensureRules(
    ownerId: string,
    rules: Array<Omit<OperationalAlertRule, "updated_at">>,
  ): OperationalAlertRule[] {
    const now = new Date().toISOString();
    for (const rule of rules) {
      this.db
        .prepare(
          `INSERT INTO operational_alert_rules (owner_id, rule_id, enabled, severity, threshold_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(owner_id, rule_id) DO NOTHING`,
        )
        .run(
          ownerId,
          rule.rule_id,
          rule.enabled ? 1 : 0,
          rule.severity,
          JSON.stringify(rule.thresholds),
          now,
        );
    }
    return this.listRules(ownerId);
  }

  listRules(ownerId: string): OperationalAlertRule[] {
    const rows = this.db
      .prepare("SELECT * FROM operational_alert_rules WHERE owner_id = ? ORDER BY rule_id ASC")
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toRule);
  }

  updateRule(
    ownerId: string,
    ruleId: string,
    input: {
      enabled?: boolean;
      severity?: OperationalSeverity;
      thresholds?: Record<string, number | string | boolean>;
    },
    updatedAt: string,
  ): OperationalAlertRule | null {
    const current = this.listRules(ownerId).find((rule) => rule.rule_id === ruleId);
    if (!current) return null;
    this.db
      .prepare(
        `UPDATE operational_alert_rules
         SET enabled = ?, severity = ?, threshold_json = ?, updated_at = ?
         WHERE owner_id = ? AND rule_id = ?`,
      )
      .run(
        (input.enabled ?? current.enabled) ? 1 : 0,
        input.severity ?? current.severity,
        JSON.stringify(input.thresholds ?? current.thresholds),
        updatedAt,
        ownerId,
        ruleId,
      );
    return this.listRules(ownerId).find((rule) => rule.rule_id === ruleId) ?? null;
  }

  upsertFinding(finding: OperationalFindingRecord): OperationalFindingRecord {
    const existing = this.db
      .prepare("SELECT * FROM operational_findings WHERE owner_id = ? AND dedup_key = ?")
      .get(finding.owner_id, finding.dedup_key) as Record<string, unknown> | undefined;
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO operational_findings (
            finding_id, owner_id, dedup_key, category, severity, classification, status,
            title, detail, evidence_json, recommendation, confidence, first_seen_at,
            last_seen_at, occurrences, resolved_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          finding.finding_id,
          finding.owner_id,
          finding.dedup_key,
          finding.category,
          finding.severity,
          finding.classification,
          finding.status,
          finding.title,
          finding.detail,
          JSON.stringify(finding.evidence),
          finding.recommendation,
          finding.confidence,
          finding.first_seen_at,
          finding.last_seen_at,
          finding.occurrences,
          finding.resolved_at,
          finding.updated_at,
        );
      return finding;
    }

    const wasResolved = String(existing.status) === "resolved";
    this.db
      .prepare(
        `UPDATE operational_findings SET
          category = ?, severity = ?, classification = ?, status = ?, title = ?, detail = ?,
          evidence_json = ?, recommendation = ?, confidence = ?, last_seen_at = ?,
          occurrences = ?, resolved_at = ?, updated_at = ?
         WHERE owner_id = ? AND dedup_key = ?`,
      )
      .run(
        finding.category,
        finding.severity,
        finding.classification,
        wasResolved ? "open" : String(existing.status),
        finding.title,
        finding.detail,
        JSON.stringify(finding.evidence),
        finding.recommendation,
        finding.confidence,
        finding.last_seen_at,
        Number(existing.occurrences) + 1,
        wasResolved ? null : existing.resolved_at === null ? null : String(existing.resolved_at),
        finding.updated_at,
        finding.owner_id,
        finding.dedup_key,
      );
    const row = this.db
      .prepare("SELECT * FROM operational_findings WHERE owner_id = ? AND dedup_key = ?")
      .get(finding.owner_id, finding.dedup_key) as Record<string, unknown>;
    return toFinding(row);
  }

  getFinding(ownerId: string, findingId: string): OperationalFindingRecord | null {
    const row = this.db
      .prepare("SELECT * FROM operational_findings WHERE owner_id = ? AND finding_id = ?")
      .get(ownerId, findingId) as Record<string, unknown> | undefined;
    return row ? toFinding(row) : null;
  }

  listFindings(
    ownerId: string,
    filter: {
      status?: OperationalFindingStatus;
      classification?: OperationalClassification;
      limit?: number;
    } = {},
  ): OperationalFindingRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM operational_findings
         WHERE owner_id = ?
           AND (? IS NULL OR status = ?)
           AND (? IS NULL OR classification = ?)
         ORDER BY
           CASE severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC,
           last_seen_at DESC
         LIMIT ?`,
      )
      .all(
        ownerId,
        filter.status ?? null,
        filter.status ?? null,
        filter.classification ?? null,
        filter.classification ?? null,
        Math.min(Math.max(filter.limit ?? 100, 1), 500),
      ) as Record<string, unknown>[];
    return rows.map(toFinding);
  }

  updateFindingStatus(
    ownerId: string,
    findingId: string,
    status: OperationalFindingStatus,
    updatedAt: string,
  ): OperationalFindingRecord | null {
    this.db
      .prepare(
        `UPDATE operational_findings
         SET status = ?, resolved_at = ?, updated_at = ?
         WHERE owner_id = ? AND finding_id = ?`,
      )
      .run(status, status === "resolved" ? updatedAt : null, updatedAt, ownerId, findingId);
    return this.getFinding(ownerId, findingId);
  }
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function within(value: string | null, nowMs: number, windowMs: number): boolean {
  if (!value) return false;
  const at = new Date(value).getTime();
  return Number.isFinite(at) && nowMs - at <= windowMs;
}

function ageMs(value: string | null, nowMs: number): number | null {
  if (!value) return null;
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? Math.max(0, nowMs - at) : null;
}

function finding(input: {
  owner_id: string;
  dedup_key: string;
  category: string;
  severity: OperationalSeverity;
  classification: OperationalClassification;
  title: string;
  detail: string;
  evidence: string[];
  recommendation: string;
  confidence: number;
  now: string;
}): OperationalFindingRecord {
  return {
    finding_id: `finding_${crypto.randomUUID()}`,
    owner_id: input.owner_id,
    dedup_key: input.dedup_key,
    category: input.category,
    severity: input.severity,
    classification: input.classification,
    status: "open",
    title: input.title,
    detail: input.detail,
    evidence: input.evidence,
    recommendation: input.recommendation,
    confidence: Math.min(0.99, Math.max(0.01, input.confidence)),
    first_seen_at: input.now,
    last_seen_at: input.now,
    occurrences: 1,
    resolved_at: null,
    updated_at: input.now,
  };
}

export function detectOperationalFindings(
  snapshot: OperationalSignalSnapshot,
  rules: OperationalAlertRule[],
  now: string,
): OperationalFindingRecord[] {
  const nowMs = new Date(now).getTime();
  const byId = new Map(rules.map((rule) => [rule.rule_id, rule]));
  const out: OperationalFindingRecord[] = [];
  const rule = (id: string) => byId.get(id);
  const add = (input: Parameters<typeof finding>[0]) => out.push(finding(input));

  const healthRule = rule("health_component");
  if (healthRule?.enabled) {
    for (const check of snapshot.health) {
      if (check.status === "unhealthy") {
        add({
          owner_id: snapshot.owner_id,
          dedup_key: `health:${check.component}:unhealthy`,
          category: "service_health",
          severity: healthRule.severity,
          classification: "confirmed",
          title: `${check.component} is unhealthy`,
          detail: check.detail,
          evidence: [
            `health check ${check.check_id} at ${check.checked_at}: ${check.status}`,
            check.detail,
          ],
          recommendation: `Inspect ${check.component}, restart it only through the controlled recovery path, then record a fresh health check.`,
          confidence: 0.98,
          now,
        });
      } else if (check.status === "degraded") {
        const severity = asString(
          healthRule.thresholds.degraded_severity,
          "medium",
        ) as OperationalSeverity;
        add({
          owner_id: snapshot.owner_id,
          dedup_key: `health:${check.component}:degraded`,
          category: "service_health",
          severity,
          classification: "confirmed",
          title: `${check.component} is degraded`,
          detail: check.detail,
          evidence: [
            `health check ${check.check_id} at ${check.checked_at}: ${check.status}`,
            check.detail,
          ],
          recommendation: `Check recent errors and latency for ${check.component} before the condition becomes unhealthy.`,
          confidence: 0.9,
          now,
        });
      }
    }
  }

  const taskRule = rule("task_failures");
  if (taskRule?.enabled) {
    const windowMs = asNumber(taskRule.thresholds.window_ms, 3_600_000);
    const confirmedCount = asNumber(taskRule.thresholds.confirmed_count, 3);
    const suspectedCount = asNumber(taskRule.thresholds.suspected_count, 2);
    const groups = new Map<string, OperationalSignalSnapshot["tasks"]>();
    for (const task of snapshot.tasks) {
      if (task.status !== "FAILED" || !within(task.updated_at, nowMs, windowMs)) continue;
      const key = `${task.agent_id}:${task.action}`;
      const list = groups.get(key) ?? [];
      list.push(task);
      groups.set(key, list);
    }
    for (const [key, tasks] of groups) {
      if (tasks.length < suspectedCount) continue;
      const confirmed = tasks.length >= confirmedCount;
      const [agentId, action] = key.split(":");
      add({
        owner_id: snapshot.owner_id,
        dedup_key: `task_failures:${key}`,
        category: "task_failures",
        severity: confirmed ? taskRule.severity : "medium",
        classification: confirmed ? "confirmed" : "suspected",
        title: `${tasks.length} recent task failure${tasks.length === 1 ? "" : "s"} for ${agentId}`,
        detail: `Agent ${agentId} failed action ${action} ${tasks.length} time(s) in the last ${Math.round(windowMs / 60_000)} minutes.`,
        evidence: tasks
          .slice(0, 5)
          .map((task) =>
            `${task.task_id}: ${task.error_code ?? "unknown"} ${task.error_message ?? ""}`.trim(),
          ),
        recommendation: `Review the latest failure evidence for ${agentId}/${action}. Retry only bounded, idempotent tasks and stop if the same error repeats.`,
        confidence: confirmed ? 0.96 : 0.72,
        now,
      });
    }
  }

  const stuckRule = rule("stuck_missions");
  if (stuckRule?.enabled) {
    const suspectedAfter = asNumber(stuckRule.thresholds.suspected_after_ms, 1_800_000);
    const confirmedAfter = asNumber(stuckRule.thresholds.confirmed_after_ms, 3_600_000);
    for (const mission of snapshot.missions) {
      if (!ACTIVE_MISSION_STATUSES.has(mission.status)) continue;
      const age = ageMs(mission.updated_at, nowMs);
      if (age === null || age < suspectedAfter) continue;
      const confirmed = age >= confirmedAfter;
      add({
        owner_id: snapshot.owner_id,
        dedup_key: `stuck_mission:${mission.mission_id}`,
        category: "stuck_missions",
        severity: confirmed ? stuckRule.severity : "medium",
        classification: confirmed ? "confirmed" : "suspected",
        title: `Mission appears stuck: ${mission.objective.slice(0, 120)}`,
        detail: `Mission ${mission.mission_id} has remained ${mission.status} without an update for ${Math.round(age / 60_000)} minutes.`,
        evidence: [
          `mission ${mission.mission_id}`,
          `status=${mission.status}`,
          `updated_at=${mission.updated_at}`,
        ],
        recommendation:
          "Run owner-approved mission reconciliation. Inspect the current step and approval state before retrying anything.",
        confidence: confirmed ? 0.93 : 0.7,
        now,
      });
    }
  }

  const modelRule = rule("model_availability");
  if (modelRule?.enabled) {
    const models = snapshot.models;
    const unavailable = models.filter((model) => !model.available);
    if (models.length > 0 && unavailable.length === models.length) {
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "model_availability:all",
        category: "model_availability",
        severity: modelRule.severity,
        classification: "confirmed",
        title: "No verified model is currently available",
        detail: `${unavailable.length} registered model(s) are unavailable or unhealthy.`,
        evidence: unavailable
          .slice(0, 8)
          .map((model) => `${model.model_id}: ${model.last_error ?? model.health}`),
        recommendation:
          "Restore a local runtime or use verified capability routing to a healthy local model. Do not use a paid API without explicit owner approval.",
        confidence: 0.97,
        now,
      });
    } else {
      for (const model of unavailable) {
        const failureCount = Math.max(1, model.consecutive_failures);
        const confirmed = failureCount >= asNumber(modelRule.thresholds.confirmed_failure_count, 3);
        add({
          owner_id: snapshot.owner_id,
          dedup_key: `model_availability:${model.model_id}`,
          category: "model_availability",
          severity: confirmed ? modelRule.severity : "medium",
          classification: confirmed ? "confirmed" : "suspected",
          title: `Model unavailable: ${model.model_id}`,
          detail: model.last_error ?? `Health is ${model.health}.`,
          evidence: [
            `model=${model.model_id}`,
            `health=${model.health}`,
            `circuit=${model.circuit_state ?? "unknown"}`,
            `consecutive_failures=${model.consecutive_failures}`,
          ],
          recommendation:
            "Verify the local runtime health. Route only to models with verified capabilities; do not silently downgrade quality.",
          confidence: confirmed ? 0.94 : 0.68,
          now,
        });
      }
    }
  }

  const skillRule = rule("skill_failures");
  if (skillRule?.enabled) {
    const minRuns = asNumber(skillRule.thresholds.min_runs, 3);
    const suspectedRate = asNumber(skillRule.thresholds.suspected_rate, 0.34);
    const confirmedRate = asNumber(skillRule.thresholds.confirmed_rate, 0.5);
    for (const skill of snapshot.skills) {
      if (skill.run_count < minRuns) continue;
      const failures = skill.failure_count + skill.denied_count;
      const rate = failures / skill.run_count;
      if (rate < suspectedRate) continue;
      const confirmed = rate >= confirmedRate;
      add({
        owner_id: snapshot.owner_id,
        dedup_key: `skill_failures:${skill.skill_id}`,
        category: "skill_failures",
        severity: confirmed ? skillRule.severity : "low",
        classification: confirmed ? "confirmed" : "suspected",
        title: `Skill reliability problem: ${skill.name}`,
        detail: `${failures} of ${skill.run_count} recent runs failed or were denied (${Math.round(rate * 100)}%).`,
        evidence: [
          `skill=${skill.skill_id}`,
          `runs=${skill.run_count}`,
          `failed=${skill.failure_count}`,
          `denied=${skill.denied_count}`,
          `last_run_at=${skill.last_run_at ?? "unknown"}`,
        ],
        recommendation:
          "Inspect the failing skill assertions and inputs. Disable the skill if the failure is safety-related.",
        confidence: confirmed ? 0.9 : 0.66,
        now,
      });
    }
  }

  const memoryRule = rule("memory_degradation");
  if (
    memoryRule?.enabled &&
    snapshot.memory.retrieval_samples >= asNumber(memoryRule.thresholds.min_samples, 5)
  ) {
    const p95 = snapshot.memory.latency_p95_ms;
    const suspected = asNumber(memoryRule.thresholds.suspected_p95_ms, 250);
    const confirmed = asNumber(memoryRule.thresholds.confirmed_p95_ms, 750);
    if (snapshot.memory.degraded || (p95 !== null && p95 >= suspected)) {
      const isConfirmed = p95 !== null && p95 >= confirmed;
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "memory_degradation",
        category: "memory_retrieval",
        severity: isConfirmed ? memoryRule.severity : "low",
        classification: isConfirmed ? "confirmed" : "suspected",
        title: "Memory retrieval is slower than expected",
        detail: `p95 retrieval latency is ${p95 === null ? "unknown" : `${Math.round(p95)} ms`} across ${snapshot.memory.retrieval_samples} recent sample(s).`,
        evidence: [
          `samples=${snapshot.memory.retrieval_samples}`,
          `p50_ms=${snapshot.memory.latency_p50_ms ?? "unknown"}`,
          `p95_ms=${p95 ?? "unknown"}`,
          `entries=${snapshot.memory.entry_count}`,
          `degraded_flag=${snapshot.memory.degraded}`,
        ],
        recommendation:
          "Check the memory index and recent retrieval strategy. Do not delete or rewrite owner-confirmed memory as a first response.",
        confidence: isConfirmed ? 0.86 : 0.6,
        now,
      });
    }
  }

  const interopRule = rule("interop_failures");
  if (interopRule?.enabled) {
    const suspected = asNumber(interopRule.thresholds.suspected_count, 1);
    const confirmed = asNumber(interopRule.thresholds.confirmed_count, 3);
    if (snapshot.interop.failed_messages >= suspected) {
      const isConfirmed = snapshot.interop.failed_messages >= confirmed;
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "interop_failures",
        category: "interop",
        severity: isConfirmed ? interopRule.severity : "low",
        classification: isConfirmed ? "confirmed" : "suspected",
        title: "Agent interop messages are failing",
        detail: `${snapshot.interop.failed_messages} interop message(s) failed; ${snapshot.interop.blocked_messages} are blocked and ${snapshot.interop.conflicts} conflict(s) remain.`,
        evidence: [
          `failed=${snapshot.interop.failed_messages}`,
          `blocked=${snapshot.interop.blocked_messages}`,
          `pending_ack=${snapshot.interop.pending_acknowledgements}`,
          `conflicts=${snapshot.interop.conflicts}`,
          `last_failure_at=${snapshot.interop.last_failure_at ?? "unknown"}`,
        ],
        recommendation:
          "Inspect failed interop messages and their retry history. Resolve conflicts explicitly; do not replay sensitive actions automatically.",
        confidence: isConfirmed ? 0.9 : 0.64,
        now,
      });
    }
  }

  const approvalRule = rule("approval_backlog");
  if (approvalRule?.enabled) {
    const suspected = asNumber(approvalRule.thresholds.suspected_count, 3);
    const confirmed = asNumber(approvalRule.thresholds.confirmed_count, 5);
    const oldestHours = asNumber(approvalRule.thresholds.oldest_hours, 24);
    const oldestAge = ageMs(snapshot.approvals.oldest_pending_at, nowMs);
    const oldEnough = oldestAge !== null && oldestAge >= oldestHours * 3_600_000;
    if (snapshot.approvals.pending_count >= suspected || oldEnough) {
      const isConfirmed = snapshot.approvals.pending_count >= confirmed || oldEnough;
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "approval_backlog",
        category: "approvals",
        severity: isConfirmed ? approvalRule.severity : "low",
        classification: isConfirmed ? "confirmed" : "suspected",
        title: "Approval backlog is growing",
        detail: `${snapshot.approvals.pending_count} approval request(s) are pending. Oldest pending: ${snapshot.approvals.oldest_pending_at ?? "unknown"}.`,
        evidence: [
          `pending=${snapshot.approvals.pending_count}`,
          `oldest_pending_at=${snapshot.approvals.oldest_pending_at ?? "unknown"}`,
          `oldest_age_hours=${oldestAge === null ? "unknown" : Math.round(oldestAge / 3_600_000)}`,
        ],
        recommendation:
          "Review the approval inbox. Owner approval is mandatory for sensitive actions; the monitoring layer must not auto-approve.",
        confidence: isConfirmed ? 0.9 : 0.62,
        now,
      });
    }
  }

  const recoveryRule = rule("recovery_failures");
  if (recoveryRule?.enabled) {
    const suspected = asNumber(recoveryRule.thresholds.suspected_count, 1);
    const confirmed = asNumber(recoveryRule.thresholds.confirmed_count, 2);
    if (snapshot.recovery.failed_actions >= suspected) {
      const isConfirmed = snapshot.recovery.failed_actions >= confirmed;
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "recovery_failures",
        category: "recovery",
        severity: isConfirmed ? recoveryRule.severity : "medium",
        classification: isConfirmed ? "confirmed" : "suspected",
        title: "Recovery actions are failing",
        detail: `${snapshot.recovery.failed_actions} recent recovery action(s) failed.`,
        evidence: [
          `recent_actions=${snapshot.recovery.recent_actions}`,
          `failed_actions=${snapshot.recovery.failed_actions}`,
          `last_failure_at=${snapshot.recovery.last_failure_at ?? "unknown"}`,
        ],
        recommendation:
          "Stop automatic retries. Inspect the recovery evidence and resolve the underlying cause before another owner-approved attempt.",
        confidence: isConfirmed ? 0.94 : 0.7,
        now,
      });
    }
  }

  const securityRule = rule("security_events");
  if (securityRule?.enabled && snapshot.security.failed_events > 0) {
    add({
      owner_id: snapshot.owner_id,
      dedup_key: "security_events:failed",
      category: "security",
      severity: securityRule.severity,
      classification: "confirmed",
      title: "Security or authorization failure detected",
      detail: `${snapshot.security.failed_events} failed security/authorization event(s) were recorded.`,
      evidence: [
        `failed_events=${snapshot.security.failed_events}`,
        `redaction_failures=${snapshot.security.redaction_failures}`,
        `last_event_at=${snapshot.security.last_event_at ?? "unknown"}`,
      ],
      recommendation:
        "Review the audit trail and permission decisions. Do not weaken owner governance to clear the alert.",
      confidence: 0.97,
      now,
    });
  }

  const storageRule = rule("storage_integrity");
  if (storageRule?.enabled) {
    if (snapshot.storage.integrity === "failed") {
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "storage_integrity:failed",
        category: "storage",
        severity: "critical",
        classification: "confirmed",
        title: "Database integrity check failed",
        detail: "The SQLite integrity check did not return ok.",
        evidence: [
          `integrity=${snapshot.storage.integrity}`,
          `db_bytes=${snapshot.storage.db_bytes}`,
        ],
        recommendation:
          "Stop writes, preserve the database, verify the latest backup, and restore only with owner approval.",
        confidence: 0.99,
        now,
      });
    } else if (
      snapshot.storage.db_bytes >=
      asNumber(storageRule.thresholds.db_bytes_suspected, 1_073_741_824)
    ) {
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "storage_integrity:size",
        category: "storage",
        severity: "medium",
        classification: "suspected",
        title: "Database size is above the review threshold",
        detail: `The database is ${snapshot.storage.db_bytes} bytes.`,
        evidence: [
          `db_bytes=${snapshot.storage.db_bytes}`,
          `free_bytes=${snapshot.storage.free_bytes ?? "unknown"}`,
        ],
        recommendation:
          "Review retention and archive policy. Take a verified backup before any compaction.",
        confidence: 0.65,
        now,
      });
    }
  }

  const schedulerRule = rule("scheduler_staleness");
  if (schedulerRule?.enabled && snapshot.scheduler.expected) {
    const staleAfter = asNumber(schedulerRule.thresholds.stale_after_ms, 120_000);
    const lastAge = ageMs(snapshot.scheduler.last_tick_at, nowMs);
    if (lastAge === null || lastAge > staleAfter) {
      add({
        owner_id: snapshot.owner_id,
        dedup_key: "scheduler_staleness",
        category: "scheduler",
        severity: schedulerRule.severity,
        classification: lastAge === null ? "suspected" : "confirmed",
        title: "Mission runtime tick is stale",
        detail:
          lastAge === null
            ? "No mission runtime tick timestamp is available."
            : `The last mission runtime tick was ${Math.round(lastAge / 1000)} seconds ago.`,
        evidence: [
          `last_tick_at=${snapshot.scheduler.last_tick_at ?? "unknown"}`,
          `stale_after_ms=${staleAfter}`,
          `enabled_schedules=${snapshot.scheduler.enabled_schedules}`,
          `last_error=${snapshot.scheduler.last_error ?? "none"}`,
        ],
        recommendation:
          "Check the background worker and graceful shutdown state. Restart only through the controlled recovery path.",
        confidence: lastAge === null ? 0.6 : 0.92,
        now,
      });
    }
  }

  const resourceRule = rule("resource_pressure");
  if (resourceRule?.enabled) {
    const checks: Array<{ key: string; value: number | null; threshold: number; label: string }> = [
      {
        key: "cpu",
        value: snapshot.resources.cpu_percent,
        threshold: asNumber(resourceRule.thresholds.cpu_percent, 90),
        label: "CPU",
      },
      {
        key: "memory",
        value: snapshot.resources.memory_percent,
        threshold: asNumber(resourceRule.thresholds.memory_percent, 90),
        label: "memory",
      },
      {
        key: "disk",
        value: snapshot.resources.disk_percent,
        threshold: asNumber(resourceRule.thresholds.disk_percent, 90),
        label: "disk",
      },
    ];
    for (const check of checks) {
      if (check.value === null || check.value < check.threshold) continue;
      add({
        owner_id: snapshot.owner_id,
        dedup_key: `resource_pressure:${check.key}`,
        category: "resources",
        severity: resourceRule.severity,
        classification: "suspected",
        title: `${check.label} pressure is high`,
        detail: `${check.label} usage is ${check.value.toFixed(1)}%, above the ${check.threshold}% review threshold.`,
        evidence: [
          `resource=${check.key}`,
          `value_percent=${check.value}`,
          `threshold_percent=${check.threshold}`,
          `sample=point-in-time`,
        ],
        recommendation:
          "Confirm with a second sample before taking action. Do not terminate work or purchase capacity without owner approval.",
        confidence: 0.58,
        now,
      });
    }
  }

  return out;
}

export class OperationalIntelligenceService {
  private readonly store: OperationalFindingStore;
  private readonly clock: () => Date;
  private readonly defaultRules: Array<Omit<OperationalAlertRule, "updated_at">>;

  constructor(options: {
    store: OperationalFindingStore;
    clock?: () => Date;
    rules?: Array<Omit<OperationalAlertRule, "updated_at">>;
  }) {
    this.store = options.store;
    this.clock = options.clock ?? (() => new Date());
    this.defaultRules = options.rules ?? DEFAULT_OPERATIONAL_ALERT_RULES;
  }

  rules(ownerId: string): OperationalAlertRule[] {
    return this.store.ensureRules(ownerId, this.defaultRules);
  }

  updateRule(
    ownerId: string,
    ruleId: string,
    input: {
      enabled?: boolean;
      severity?: OperationalSeverity;
      thresholds?: Record<string, number | string | boolean>;
    },
  ): OperationalAlertRule | null {
    this.rules(ownerId);
    return this.store.updateRule(ownerId, ruleId, input, this.clock().toISOString());
  }

  evaluate(snapshot: OperationalSignalSnapshot): {
    findings: OperationalFindingRecord[];
    summary: OperationalIntelligenceSummary;
  } {
    const rules = this.rules(snapshot.owner_id);
    const detected = detectOperationalFindings(snapshot, rules, snapshot.captured_at);
    const persisted = detected.map((item) =>
      this.store.upsertFinding({
        ...item,
        title: redactSensitiveText(item.title).value,
        detail: redactSensitiveText(item.detail).value,
        recommendation: redactSensitiveText(item.recommendation).value,
        evidence: item.evidence.map((entry) => redactSensitiveText(entry).value),
      }),
    );
    return { findings: persisted, summary: this.summary(snapshot.owner_id, snapshot) };
  }

  listFindings(
    ownerId: string,
    filter?: {
      status?: OperationalFindingStatus;
      classification?: OperationalClassification;
      limit?: number;
    },
  ): OperationalFindingRecord[] {
    return this.store.listFindings(ownerId, filter);
  }

  acknowledge(ownerId: string, findingId: string): OperationalFindingRecord | null {
    return this.store.updateFindingStatus(
      ownerId,
      findingId,
      "acknowledged",
      this.clock().toISOString(),
    );
  }

  resolve(ownerId: string, findingId: string): OperationalFindingRecord | null {
    return this.store.updateFindingStatus(
      ownerId,
      findingId,
      "resolved",
      this.clock().toISOString(),
    );
  }

  summary(ownerId: string, snapshot?: OperationalSignalSnapshot): OperationalIntelligenceSummary {
    const all = this.store.listFindings(ownerId, { limit: 500 });
    const open = all.filter((item) => item.status === "open");
    const acknowledged = all.filter((item) => item.status === "acknowledged");
    const active = [...open, ...acknowledged];
    const bySeverity: Record<OperationalSeverity, number> = {
      low: 0,
      medium: 0,
      high: 0,
      critical: 0,
    };
    for (const item of active) bySeverity[item.severity] += 1;
    const confirmed = active.filter((item) => item.classification === "confirmed").length;
    const suspected = active.filter((item) => item.classification === "suspected").length;
    const status: OperationalIntelligenceSummary["status"] =
      bySeverity.critical > 0
        ? "critical"
        : confirmed > 0
          ? "degraded"
          : suspected > 0
            ? "attention"
            : "healthy";
    const latest = all.reduce<string | null>(
      (max, item) => (max === null || item.last_seen_at > max ? item.last_seen_at : max),
      null,
    );
    return {
      captured_at: this.clock().toISOString(),
      status,
      confirmed,
      suspected,
      open: open.length,
      acknowledged: acknowledged.length,
      by_severity: bySeverity,
      top_findings: [...active]
        .sort((left, right) => {
          const severity = SEVERITY_ORDER[right.severity] - SEVERITY_ORDER[left.severity];
          return severity !== 0 ? severity : right.confidence - left.confidence;
        })
        .slice(0, 5),
      resources: snapshot?.resources ?? {
        cpu_percent: null,
        memory_percent: null,
        memory_rss_bytes: 0,
        heap_used_bytes: 0,
        load_average_1m: null,
        disk_percent: null,
        gpu: {
          available: false,
          utilisation_percent: null,
          memory_percent: null,
          source: "not-connected",
        },
        external_cost: { measured: false, cost_usd: null, source: "not-connected" },
      },
      storage: snapshot?.storage ?? {
        db_bytes: 0,
        integrity: "unknown",
        free_bytes: null,
        total_bytes: null,
      },
      scheduler: snapshot?.scheduler ?? {
        expected: false,
        last_tick_at: null,
        last_error: null,
        enabled_schedules: 0,
      },
      latest_evaluation_at: latest,
    };
  }
}
