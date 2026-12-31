import type { Express, Request, RequestHandler, Response } from "express";

import type { AuditLogger } from "../../core/audit/index.ts";
import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type {
  DeploymentReadinessService,
  ExecutionTraceService,
  OperationalBackupService,
  OperationalIntelligenceService,
  OperationalSnapshotBuilder,
  RecoveryActionKind,
  RecoveryService,
} from "../operations/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface OperationsIntelligenceRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  auditLogger: AuditLogger;
  traces: ExecutionTraceService;
  intelligence: OperationalIntelligenceService;
  snapshots: OperationalSnapshotBuilder;
  backups: OperationalBackupService;
  readiness: DeploymentReadinessService;
  recovery: RecoveryService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function route(handler: (req: AuthedRequest, res: Response) => unknown): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req as AuthedRequest, res)).catch(next);
  };
}

function audit(
  auditLogger: AuditLogger,
  req: AuthedRequest,
  eventType: string,
  resourceType: string,
  resourceId: string,
  action: string,
  metadata: Record<string, unknown>,
): void {
  auditLogger.logEvent({
    actor_type: "owner",
    actor_id: req.tejauraSession!.owner_id,
    event_type: eventType,
    resource_type: resourceType as never,
    resource_id: resourceId,
    action,
    outcome: "success",
    metadata,
    correlation_id: req.tejauraCorrelationId ?? "corr_operations",
  });
}

export function registerOperationsIntelligenceRoutes(
  deps: OperationsIntelligenceRouteDependencies,
): void {
  const {
    app,
    requireOwnerAuth,
    auditLogger,
    traces,
    intelligence,
    snapshots,
    backups,
    readiness,
    recovery,
  } = deps;

  app.get(
    "/api/operations/intelligence",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const ownerId = req.tejauraSession!.owner_id;
      const snapshot = snapshots.build(ownerId);
      res.json({
        ok: true,
        data: {
          summary: intelligence.summary(ownerId, snapshot),
          findings: intelligence.listFindings(ownerId, { limit: 100 }),
          resources: snapshot.resources,
          storage: snapshot.storage,
          scheduler: snapshot.scheduler,
          latest_backup: backups.latest(ownerId),
          recovery_actions: recovery.list(ownerId, 10),
          deployment_readiness: readiness.report(),
        },
      });
    }),
  );

  app.post(
    "/api/operations/intelligence/evaluate",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const ownerId = req.tejauraSession!.owner_id;
      const snapshot = snapshots.build(ownerId);
      const result = intelligence.evaluate(snapshot);
      audit(
        auditLogger,
        req,
        "operations.intelligence.evaluated",
        "system",
        "operational_intelligence",
        "governance:read",
        {
          findings: result.findings.length,
          status: result.summary.status,
        },
      );
      res.json({
        ok: true,
        data: { ...result, resources: snapshot.resources, storage: snapshot.storage },
      });
    }),
  );

  app.get(
    "/api/operations/findings",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const status = text(req.query.status, 1, 20);
      const classification = text(req.query.classification, 1, 20);
      res.json({
        ok: true,
        data: {
          findings: intelligence.listFindings(req.tejauraSession!.owner_id, {
            status:
              status && ["open", "acknowledged", "resolved"].includes(status)
                ? (status as "open" | "acknowledged" | "resolved")
                : undefined,
            classification:
              classification && ["confirmed", "suspected"].includes(classification)
                ? (classification as "confirmed" | "suspected")
                : undefined,
          }),
        },
      });
    }),
  );

  app.post(
    "/api/operations/findings/:findingId/acknowledge",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const finding = intelligence.acknowledge(req.tejauraSession!.owner_id, routeParam(req.params.findingId));
      if (!finding)
        return res
          .status(404)
          .json({ ok: false, code: "FINDING_NOT_FOUND", error: "Finding not found." });
      audit(
        auditLogger,
        req,
        "operations.finding.acknowledged",
        "system",
        finding.finding_id,
        "governance:update",
        {
          severity: finding.severity,
          classification: finding.classification,
        },
      );
      res.json({ ok: true, data: { finding } });
    }),
  );

  app.post(
    "/api/operations/findings/:findingId/resolve",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const finding = intelligence.resolve(req.tejauraSession!.owner_id, routeParam(req.params.findingId));
      if (!finding)
        return res
          .status(404)
          .json({ ok: false, code: "FINDING_NOT_FOUND", error: "Finding not found." });
      audit(
        auditLogger,
        req,
        "operations.finding.resolved",
        "system",
        finding.finding_id,
        "governance:update",
        {
          severity: finding.severity,
          classification: finding.classification,
        },
      );
      res.json({ ok: true, data: { finding } });
    }),
  );

  app.get(
    "/api/operations/alert-rules",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { rules: intelligence.rules(req.tejauraSession!.owner_id) } });
    }),
  );

  app.patch(
    "/api/operations/alert-rules/:ruleId",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return res
          .status(400)
          .json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
      const severity = text(req.body.severity, 1, 20);
      if (severity && !["low", "medium", "high", "critical"].includes(severity)) {
        return res
          .status(400)
          .json({ ok: false, code: "INVALID_SEVERITY", error: "Invalid severity." });
      }
      const thresholds = isPlainObject(req.body.thresholds) ? req.body.thresholds : undefined;
      const updated = intelligence.updateRule(req.tejauraSession!.owner_id, routeParam(req.params.ruleId), {
        enabled: typeof req.body.enabled === "boolean" ? req.body.enabled : undefined,
        severity: severity as "low" | "medium" | "high" | "critical" | undefined,
        thresholds: thresholds as Record<string, number | string | boolean> | undefined,
      });
      if (!updated)
        return res
          .status(404)
          .json({ ok: false, code: "RULE_NOT_FOUND", error: "Alert rule not found." });
      audit(
        auditLogger,
        req,
        "operations.alert_rule.updated",
        "system",
        updated.rule_id,
        "governance:update",
        {
          enabled: updated.enabled,
          severity: updated.severity,
        },
      );
      res.json({ ok: true, data: { rule: updated } });
    }),
  );

  app.get(
    "/api/operations/traces",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit ?? 50);
      res.json({
        ok: true,
        data: {
          traces: traces.listTraces(req.tejauraSession!.owner_id, {
            limit: Number.isFinite(limit) ? limit : 50,
            status: text(req.query.status, 1, 20) as never,
            taskId: text(req.query.task_id, 1, 120) ?? undefined,
            missionId: text(req.query.mission_id, 1, 120) ?? undefined,
          }),
        },
      });
    }),
  );

  app.get(
    "/api/operations/traces/correlation/:correlationId",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: {
          traces: traces.listByCorrelation(req.tejauraSession!.owner_id, routeParam(req.params.correlationId)),
        },
      });
    }),
  );

  app.get(
    "/api/operations/traces/:traceId",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const detail = traces.getTrace(req.tejauraSession!.owner_id, routeParam(req.params.traceId));
      if (!detail)
        return res
          .status(404)
          .json({ ok: false, code: "TRACE_NOT_FOUND", error: "Trace not found." });
      res.json({ ok: true, data: detail });
    }),
  );

  app.get(
    "/api/operations/resources",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const snapshot = snapshots.build(req.tejauraSession!.owner_id);
      res.json({ ok: true, data: { resources: snapshot.resources, storage: snapshot.storage } });
    }),
  );

  app.get(
    "/api/operations/deployment-readiness",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { report: readiness.report() } });
    }),
  );

  app.get(
    "/api/operations/backups",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { backups: backups.list(req.tejauraSession!.owner_id) } });
    }),
  );

  app.post(
    "/api/operations/backups",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const notes = isPlainObject(req.body) ? (text(req.body.notes, 0, 500) ?? "") : "";
      try {
        const backup = await backups.create(req.tejauraSession!.owner_id, notes);
        audit(
          auditLogger,
          req,
          "operations.backup.created",
          "system",
          backup.backup_id,
          "governance:update",
          {
            status: backup.status,
            sha256: backup.sha256,
            db_size_bytes: backup.db_size_bytes,
          },
        );
        res.status(201).json({ ok: true, data: { backup } });
      } catch (error) {
        res.status(500).json({
          ok: false,
          code: "BACKUP_FAILED",
          error: error instanceof Error ? error.message : "Backup failed.",
        });
      }
    }),
  );

  app.post(
    "/api/operations/backups/:backupId/verify",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const backup = backups.verify(req.tejauraSession!.owner_id, routeParam(req.params.backupId));
      if (!backup)
        return res
          .status(404)
          .json({ ok: false, code: "BACKUP_NOT_FOUND", error: "Backup not found." });
      audit(
        auditLogger,
        req,
        "operations.backup.verified",
        "system",
        backup.backup_id,
        "governance:update",
        {
          status: backup.status,
        },
      );
      if (backup.status !== "verified") {
        return res.status(409).json({
          ok: false,
          code: "BACKUP_VERIFICATION_FAILED",
          error: backup.notes || "Backup verification failed.",
          data: { backup },
        });
      }
      res.json({ ok: true, data: { backup } });
    }),
  );

  app.post(
    "/api/operations/backups/:backupId/restore",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return res
          .status(400)
          .json({ ok: false, code: "INVALID_BODY", error: "JSON object required." });
      try {
        const backup = backups.restore(req.tejauraSession!.owner_id, routeParam(req.params.backupId), {
          confirm: text(req.body.confirm, 1, 20) ?? "",
          force: req.body.force === true,
        });
        if (!backup)
          return res
            .status(404)
            .json({ ok: false, code: "BACKUP_NOT_FOUND", error: "Backup not found." });
        audit(
          auditLogger,
          req,
          "operations.backup.restored",
          "system",
          backup.backup_id,
          "governance:update",
          {
            restore_status: backup.restore_status,
          },
        );
        if (backup.restore_status !== "passed") {
          return res.status(409).json({
            ok: false,
            code: "RESTORE_FAILED",
            error: backup.notes || "Restore integrity check failed.",
            data: { backup, restart_required: true },
          });
        }
        res.json({ ok: true, data: { backup, restart_required: true } });
      } catch (error) {
        res.status(409).json({
          ok: false,
          code: "RESTORE_REFUSED",
          error: error instanceof Error ? error.message : "Restore refused.",
        });
      }
    }),
  );

  app.get(
    "/api/operations/recovery",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { actions: recovery.list(req.tejauraSession!.owner_id) } });
    }),
  );

  app.post(
    "/api/operations/recovery/:kind",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const kinds: RecoveryActionKind[] = [
        "health_recheck",
        "task_reconciliation",
        "mission_reconciliation",
        "backup_verification",
      ];
      const kind = routeParam(req.params.kind) as RecoveryActionKind;
      if (!kinds.includes(kind)) {
        return res
          .status(400)
          .json({ ok: false, code: "INVALID_RECOVERY_KIND", error: "Unknown recovery action." });
      }
      const idempotencyKey =
        isPlainObject(req.body) && typeof req.body.idempotency_key === "string"
          ? req.body.idempotency_key
          : `recovery_${kind}_${Date.now()}`;
      try {
        const action = await recovery.run(req.tejauraSession!.owner_id, kind, idempotencyKey);
        audit(
          auditLogger,
          req,
          "operations.recovery.completed",
          "system",
          action.action_id,
          "governance:update",
          {
            kind,
            status: action.status,
            idempotency_key: action.idempotency_key,
          },
        );
        res
          .status(action.status === "failed" ? 409 : 200)
          .json({ ok: action.status !== "failed", data: { action } });
      } catch (error) {
        res.status(400).json({
          ok: false,
          code: "RECOVERY_REFUSED",
          error: error instanceof Error ? error.message : "Recovery refused.",
        });
      }
    }),
  );
}
