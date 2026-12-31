import type { Express, Request, RequestHandler, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import {
  EvolutionAnalysisError,
  EvolutionCapabilityError,
  EvolutionExperimentError,
  EvolutionIntegrationError,
  type EvolutionAnalysisService,
  type EvolutionCapabilityService,
  type EvolutionApplyInput,
  type EvolutionApprovalRequestInput,
  type EvolutionExperimentInput,
  type EvolutionExperimentService,
  type EvolutionFindingStatus,
  type EvolutionIntegrationService,
  type EvolutionProposalStatus,
  type EvolutionSenseService,
  type EvolutionSignalSeverity,
  type EvolutionSignalStatus,
} from "../evolution/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface EvolutionRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  evolution: EvolutionSenseService;
  analysis: EvolutionAnalysisService;
  experiments: EvolutionExperimentService;
  integration: EvolutionIntegrationService;
  capabilities: EvolutionCapabilityService;
}

const SIGNAL_STATUSES = new Set<EvolutionSignalStatus>([
  "open",
  "acknowledged",
  "resolved",
  "dismissed",
]);

const SIGNAL_SEVERITIES = new Set<EvolutionSignalSeverity>(["low", "medium", "high", "critical"]);

const FINDING_STATUSES = new Set<EvolutionFindingStatus>(["open", "planned", "dismissed"]);

const PROPOSAL_STATUSES = new Set<EvolutionProposalStatus>([
  "proposed",
  "experimenting",
  "evaluated",
  "awaiting_approval",
  "approved",
  "applied",
  "monitoring",
  "verified",
  "rejected",
  "rolled_back",
  "monitor_failed",
]);

function ownerContext(req: AuthedRequest) {
  const session = req.tejauraSession!;
  return {
    actor: {
      id: session.owner_id,
      type: "owner" as const,
      trusted_autonomy_level: "L4" as const,
      trusted_authenticated: true,
    },
    owner_id: session.owner_id,
    correlation_id: req.tejauraCorrelationId ?? "corr_evolution",
  };
}

function sendEvolutionError(res: Response, err: unknown): void {
  if (err instanceof EvolutionAnalysisError) {
    const status =
      err.code === "EVOLUTION_FINDING_NOT_FOUND"
        ? 404
        : err.code === "EVOLUTION_PROPOSAL_EXISTS"
          ? 409
          : 400;
    res.status(status).json({ ok: false, code: err.code, error: err.message });
    return;
  }
  if (err instanceof EvolutionExperimentError) {
    const status =
      err.code === "EVOLUTION_PROPOSAL_NOT_FOUND" || err.code === "BENCHMARK_CASE_NOT_FOUND"
        ? 404
        : err.code === "PROPOSAL_NOT_EXPERIMENTABLE"
          ? 409
          : err.code.startsWith("SANDBOX_") ||
              err.code.startsWith("CONTAINER_") ||
              err.code === "EXECUTION_CANCELLED"
            ? 502
            : 400;
    res.status(status).json({
      ok: false,
      code: err.code,
      error: err.message,
      experiment_id: err.experiment?.experiment_id ?? null,
    });
    return;
  }
  throw err;
}

function sendEvolutionIntegrationError(res: Response, err: unknown): void {
  if (!(err instanceof EvolutionIntegrationError)) throw err;
  const status =
    err.code === "EVOLUTION_PROPOSAL_NOT_FOUND" ||
    err.code === "EVOLUTION_APPROVAL_NOT_FOUND" ||
    err.code === "EVOLUTION_APPLICATION_NOT_FOUND" ||
    err.code === "APPROVAL_NOT_FOUND"
      ? 404
      : err.code === "OWNER_EXCLUSIVE_ACTION_DENIED" || err.code === "MONITOR_ACTION_DENIED"
        ? 403
        : err.code === "ROLLBACK_ARTIFACT_REQUIRED" ||
            err.code === "INVALID_ARTIFACT" ||
            err.code === "INVALID_ENVIRONMENT" ||
            err.code === "INVALID_EXPIRY" ||
            err.code === "INVALID_MONITOR_WINDOW"
          ? 400
          : err.code === "AUDIT_STORAGE_FAILURE"
            ? 502
            : err.code === "PROPOSAL_UPDATE_FAILED" || err.code === "APPLICATION_UPDATE_FAILED"
              ? 500
              : 409;
  res.status(status).json({ ok: false, code: err.code, error: err.message });
}

function sendEvolutionCapabilityError(res: Response, err: unknown): void {
  if (!(err instanceof EvolutionCapabilityError)) throw err;
  const status =
    err.code === "EVOLUTION_CAPABILITY_NOT_FOUND" ||
    err.code === "EVOLUTION_CAPABILITY_VERSION_NOT_FOUND" ||
    err.code === "EVOLUTION_AGENT_VERSION_NOT_FOUND"
      ? 404
      : err.code === "OWNER_EXCLUSIVE_ACTION_DENIED"
        ? 403
        : err.code === "CAPABILITY_EXISTS"
          ? 409
          : err.code === "CAPABILITY_VERSION_NOT_BENCHMARKED" ||
              err.code === "AGENT_VERSION_NOT_BENCHMARKED" ||
              err.code === "AGENT_VERSION_NOT_BENCHMARKABLE" ||
              err.code === "CAPABILITY_BENCHMARK_GATE_FAILED" ||
              err.code === "AGENT_BENCHMARK_GATE_FAILED" ||
              err.code === "BENCHMARK_SAMPLE_TOO_SMALL"
            ? 409
            : err.code === "CAPABILITY_VERSION_UPDATE_FAILED" ||
                err.code === "CAPABILITY_UPDATE_FAILED" ||
                err.code === "AGENT_VERSION_UPDATE_FAILED"
              ? 500
              : 400;
  res.status(status).json({ ok: false, code: err.code, error: err.message });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sendBadRequest(res: Response, code: string, error: string): void {
  res.status(400).json({ ok: false, code, error });
}

function route(
  handler: (req: AuthedRequest, res: Response) => Promise<void> | void,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req as AuthedRequest, res)).catch(next);
  };
}

export function registerEvolutionRoutes(deps: EvolutionRouteDependencies): void {
  const { app, requireOwnerAuth, evolution, analysis, experiments, integration, capabilities } =
    deps;

  app.get(
    "/api/evolution/overview",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: evolution.overview(req.tejauraSession!.owner_id) });
    }),
  );

  app.get(
    "/api/evolution/signals",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const severity = typeof req.query.severity === "string" ? req.query.severity : undefined;
      const limit = Number(req.query.limit);
      if (status !== undefined && !SIGNAL_STATUSES.has(status as EvolutionSignalStatus)) {
        return sendBadRequest(res, "INVALID_SIGNAL_STATUS", "Unknown signal status.");
      }
      if (severity !== undefined && !SIGNAL_SEVERITIES.has(severity as EvolutionSignalSeverity)) {
        return sendBadRequest(res, "INVALID_SIGNAL_SEVERITY", "Unknown signal severity.");
      }
      res.json({
        ok: true,
        data: {
          signals: evolution.listSignals(req.tejauraSession!.owner_id, {
            status: status as EvolutionSignalStatus | undefined,
            severity: severity as EvolutionSignalSeverity | undefined,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          }),
        },
      });
    }),
  );

  app.get(
    "/api/evolution/signals/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const signal = evolution.getSignal(req.tejauraSession!.owner_id, routeParam(req.params.id));
      if (!signal) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_SIGNAL_NOT_FOUND",
          error: "Evolution signal not found.",
        });
        return;
      }
      res.json({ ok: true, data: { signal } });
    }),
  );

  app.post(
    "/api/evolution/sense",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const requested =
        typeof req.body === "object" && req.body !== null && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>).window_hours
          : undefined;
      if (
        requested !== undefined &&
        (typeof requested !== "number" ||
          !Number.isFinite(requested) ||
          requested < 1 ||
          requested > 720)
      ) {
        return sendBadRequest(res, "INVALID_WINDOW", "window_hours must be between 1 and 720.");
      }
      const session = req.tejauraSession!;
      const result = evolution.sense(
        {
          actor: {
            id: session.owner_id,
            type: "owner",
            trusted_autonomy_level: "L4",
            trusted_authenticated: true,
          },
          owner_id: session.owner_id,
          correlation_id: req.tejauraCorrelationId ?? "corr_evolution_sense",
        },
        { window_hours: requested as number | undefined },
      );
      res.json({ ok: true, data: result });
    }),
  );

  app.post(
    "/api/evolution/analyze",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      res.json({ ok: true, data: analysis.analyze(ownerContext(req)) });
    }),
  );

  app.get(
    "/api/evolution/findings",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const limit = Number(req.query.limit);
      if (status !== undefined && !FINDING_STATUSES.has(status as EvolutionFindingStatus)) {
        return sendBadRequest(res, "INVALID_FINDING_STATUS", "Unknown finding status.");
      }
      res.json({
        ok: true,
        data: {
          findings: analysis.listFindings(req.tejauraSession!.owner_id, {
            status: status as EvolutionFindingStatus | undefined,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          }),
        },
      });
    }),
  );

  app.get(
    "/api/evolution/findings/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const finding = analysis.getFinding(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!finding) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_FINDING_NOT_FOUND",
          error: "Evolution finding not found.",
        });
        return;
      }
      res.json({ ok: true, data: { finding } });
    }),
  );

  app.get(
    "/api/evolution/proposals",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const limit = Number(req.query.limit);
      if (status !== undefined && !PROPOSAL_STATUSES.has(status as EvolutionProposalStatus)) {
        return sendBadRequest(res, "INVALID_PROPOSAL_STATUS", "Unknown proposal status.");
      }
      integration.reconcileApprovals(req.tejauraSession!.owner_id);
      res.json({
        ok: true,
        data: {
          proposals: analysis.listProposals(req.tejauraSession!.owner_id, {
            status: status as EvolutionProposalStatus | undefined,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          }),
        },
      });
    }),
  );

  app.get(
    "/api/evolution/proposals/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      integration.reconcileProposal(routeParam(req.params.id), req.tejauraSession!.owner_id);
      const proposal = analysis.getProposal(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!proposal) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_PROPOSAL_NOT_FOUND",
          error: "Evolution proposal not found.",
        });
        return;
      }
      res.json({ ok: true, data: { proposal } });
    }),
  );

  app.post(
    "/api/evolution/proposals",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const findingId =
        typeof req.body === "object" && req.body !== null && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>).finding_id
          : undefined;
      if (typeof findingId !== "string" || findingId.trim().length === 0) {
        return sendBadRequest(res, "INVALID_FINDING_ID", "finding_id is required.");
      }
      try {
        const proposal = analysis.propose(ownerContext(req), findingId.trim());
        res.status(201).json({ ok: true, data: { proposal } });
      } catch (err) {
        sendEvolutionError(res, err);
      }
    }),
  );

  app.get(
    "/api/evolution/proposals/:id/approval",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      integration.reconcileProposal(routeParam(req.params.id), req.tejauraSession!.owner_id);
      const proposal = analysis.getProposal(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!proposal) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_PROPOSAL_NOT_FOUND",
          error: "Evolution proposal not found.",
        });
        return;
      }
      res.json({
        ok: true,
        data: {
          proposal,
          approval: integration.getApprovalForProposal(
            proposal.proposal_id,
            req.tejauraSession!.owner_id,
          ),
        },
      });
    }),
  );

  app.post(
    "/api/evolution/proposals/:id/request-approval",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      const environment =
        body.environment === "local" || body.environment === "production"
          ? body.environment
          : body.environment === undefined
            ? undefined
            : (String(body.environment) as "local" | "production");
      const expiresInHours =
        body.expires_in_hours === undefined
          ? undefined
          : typeof body.expires_in_hours === "number"
            ? body.expires_in_hours
            : Number.NaN;
      const reason = typeof body.reason === "string" ? body.reason : undefined;
      try {
        const result = integration.requestApproval(ownerContext(req), routeParam(req.params.id), {
          environment,
          expires_in_hours: expiresInHours,
          reason,
        } satisfies EvolutionApprovalRequestInput);
        res.status(201).json({ ok: true, data: result });
      } catch (err) {
        sendEvolutionIntegrationError(res, err);
      }
    }),
  );

  app.post(
    "/api/evolution/proposals/:id/apply",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      if (!isPlainObject(body.rollback_artifact)) {
        return sendBadRequest(
          res,
          "ROLLBACK_ARTIFACT_REQUIRED",
          "A non-empty rollback_artifact object is required.",
        );
      }
      if (body.artifact !== undefined && !isPlainObject(body.artifact)) {
        return sendBadRequest(res, "INVALID_ARTIFACT", "artifact must be a JSON object.");
      }
      const monitorWindowHours =
        body.monitor_window_hours === undefined
          ? undefined
          : typeof body.monitor_window_hours === "number"
            ? body.monitor_window_hours
            : Number.NaN;
      try {
        const result = integration.apply(ownerContext(req), routeParam(req.params.id), {
          rollback_artifact: body.rollback_artifact,
          artifact: body.artifact,
          artifact_type: typeof body.artifact_type === "string" ? body.artifact_type : undefined,
          monitor_window_hours: monitorWindowHours,
          auto_rollback_on_regression: body.auto_rollback_on_regression === true,
        } satisfies EvolutionApplyInput);
        res.status(201).json({ ok: true, data: result });
      } catch (err) {
        sendEvolutionIntegrationError(res, err);
      }
    }),
  );

  app.get(
    "/api/evolution/applications",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          applications: integration.listApplications(
            req.tejauraSession!.owner_id,
            Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          ),
        },
      });
    }),
  );

  app.get(
    "/api/evolution/applications/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const detail = integration.getApplicationDetail(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!detail) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_APPLICATION_NOT_FOUND",
          error: "Evolution application not found.",
        });
        return;
      }
      res.json({ ok: true, data: detail });
    }),
  );

  app.get(
    "/api/evolution/applications/:id/monitor-checks",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const application = integration.getApplication(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!application) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_APPLICATION_NOT_FOUND",
          error: "Evolution application not found.",
        });
        return;
      }
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          checks: integration.listMonitorChecks(
            application.application_id,
            req.tejauraSession!.owner_id,
            Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          ),
        },
      });
    }),
  );

  app.post(
    "/api/evolution/applications/:id/monitor",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      try {
        const result = integration.monitorApplication(ownerContext(req), routeParam(req.params.id));
        res.json({ ok: true, data: result });
      } catch (err) {
        sendEvolutionIntegrationError(res, err);
      }
    }),
  );

  app.post(
    "/api/evolution/applications/:id/rollback",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      try {
        const result = integration.rollback(ownerContext(req), routeParam(req.params.id), {
          reason: typeof body.reason === "string" ? body.reason : undefined,
        });
        res.json({ ok: true, data: result });
      } catch (err) {
        sendEvolutionIntegrationError(res, err);
      }
    }),
  );

  app.get(
    "/api/evolution/capabilities",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          capabilities: capabilities.listCapabilities(
            req.tejauraSession!.owner_id,
            Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          ),
        },
      });
    }),
  );

  app.get(
    "/api/evolution/capabilities/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const detail = capabilities.getCapabilityDetail(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!detail) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_CAPABILITY_NOT_FOUND",
          error: "Evolution capability not found.",
        });
        return;
      }
      res.json({ ok: true, data: detail });
    }),
  );

  app.post(
    "/api/evolution/capabilities",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      try {
        const detail = capabilities.registerCapability(ownerContext(req), {
          key: typeof body.key === "string" ? body.key : "",
          name: typeof body.name === "string" ? body.name : "",
          category: body.category as never,
          permissions: Array.isArray(body.permissions)
            ? body.permissions.filter((value): value is string => typeof value === "string")
            : undefined,
          cost_basis: typeof body.cost_basis === "string" ? body.cost_basis : undefined,
          definition: isPlainObject(body.definition) ? body.definition : undefined,
        });
        res.status(201).json({ ok: true, data: detail });
      } catch (err) {
        sendEvolutionCapabilityError(res, err);
      }
    }),
  );

  app.post(
    "/api/evolution/capabilities/:id/versions",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      if (!isPlainObject(body.definition)) {
        return sendBadRequest(res, "INVALID_DEFINITION", "definition must be a JSON object.");
      }
      try {
        const detail = capabilities.addCapabilityVersion(ownerContext(req), routeParam(req.params.id), {
          definition: body.definition,
          benchmark_score:
            typeof body.benchmark_score === "number" ? body.benchmark_score : undefined,
          benchmark_sample_size:
            typeof body.benchmark_sample_size === "number" ? body.benchmark_sample_size : undefined,
          benchmark_measured_at:
            typeof body.benchmark_measured_at === "string" ? body.benchmark_measured_at : undefined,
        });
        res.status(201).json({ ok: true, data: detail });
      } catch (err) {
        sendEvolutionCapabilityError(res, err);
      }
    }),
  );

  app.post(
    "/api/evolution/capabilities/:id/versions/:versionId/promote",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      try {
        const result = capabilities.promoteCapabilityVersion(
          ownerContext(req),
          routeParam(req.params.id),
          routeParam(req.params.versionId),
        );
        res.json({ ok: true, data: result });
      } catch (err) {
        sendEvolutionCapabilityError(res, err);
      }
    }),
  );

  app.get(
    "/api/evolution/models",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const modelId = typeof req.query.model_id === "string" ? req.query.model_id : undefined;
      const taskType = typeof req.query.task_type === "string" ? req.query.task_type : undefined;
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          performance: capabilities.listModelPerformance(req.tejauraSession!.owner_id, {
            modelId,
            taskType,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          }),
        },
      });
    }),
  );

  app.post(
    "/api/evolution/models/performance",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      try {
        const performance = capabilities.recordModelPerformance(ownerContext(req), {
          model_id: typeof body.model_id === "string" ? body.model_id : "",
          task_type: typeof body.task_type === "string" ? body.task_type : "",
          sample_size: body.sample_size as never,
          success_count: body.success_count as never,
          failure_count: body.failure_count as never,
          avg_latency_ms: typeof body.avg_latency_ms === "number" ? body.avg_latency_ms : undefined,
          quality_score: typeof body.quality_score === "number" ? body.quality_score : undefined,
          cost_basis: typeof body.cost_basis === "string" ? body.cost_basis : undefined,
          measured_at: typeof body.measured_at === "string" ? body.measured_at : undefined,
        });
        res.status(201).json({ ok: true, data: { performance } });
      } catch (err) {
        sendEvolutionCapabilityError(res, err);
      }
    }),
  );

  app.get(
    "/api/evolution/agents",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const agentId = typeof req.query.agent_id === "string" ? req.query.agent_id : undefined;
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          agent_versions: capabilities.listAgentVersions(req.tejauraSession!.owner_id, {
            agentId,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          }),
        },
      });
    }),
  );

  app.get(
    "/api/evolution/agents/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const version = capabilities.getAgentVersion(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!version) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_AGENT_VERSION_NOT_FOUND",
          error: "Evolution agent version not found.",
        });
        return;
      }
      res.json({ ok: true, data: { agent_version: version } });
    }),
  );

  app.post(
    "/api/evolution/agents",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      if (!isPlainObject(body.definition)) {
        return sendBadRequest(res, "INVALID_DEFINITION", "definition must be a JSON object.");
      }
      try {
        const agentVersion = capabilities.registerAgentVersion(ownerContext(req), {
          agent_id: typeof body.agent_id === "string" ? body.agent_id : "",
          definition: body.definition,
        });
        res.status(201).json({ ok: true, data: { agent_version: agentVersion } });
      } catch (err) {
        sendEvolutionCapabilityError(res, err);
      }
    }),
  );

  app.post(
    "/api/evolution/agents/:id/benchmark",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body = isPlainObject(req.body) ? req.body : {};
      try {
        const agentVersion = capabilities.benchmarkAgentVersion(ownerContext(req), routeParam(req.params.id), {
          benchmark_score: body.benchmark_score as never,
          sample_size: body.sample_size as never,
          measured_at: typeof body.measured_at === "string" ? body.measured_at : undefined,
        });
        res.json({ ok: true, data: { agent_version: agentVersion } });
      } catch (err) {
        sendEvolutionCapabilityError(res, err);
      }
    }),
  );

  app.post(
    "/api/evolution/agents/:id/promote",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      try {
        const result = capabilities.promoteAgentVersion(ownerContext(req), routeParam(req.params.id));
        res.json({ ok: true, data: result });
      } catch (err) {
        sendEvolutionCapabilityError(res, err);
      }
    }),
  );

  app.get(
    "/api/evolution/benchmark-cases",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const taskType = typeof req.query.task_type === "string" ? req.query.task_type : undefined;
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          cases: experiments.listBenchmarkCases(req.tejauraSession!.owner_id, {
            taskType,
            activeOnly: req.query.include_inactive !== "true",
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(1_000, limit)) : 200,
          }),
        },
      });
    }),
  );

  app.post(
    "/api/evolution/benchmark-cases",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const body =
        typeof req.body === "object" && req.body !== null && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      try {
        const benchmarkCase = experiments.createBenchmarkCase(ownerContext(req), body);
        res.status(201).json({ ok: true, data: { case: benchmarkCase } });
      } catch (err) {
        sendEvolutionError(res, err);
      }
    }),
  );

  app.get(
    "/api/evolution/experiments",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          experiments: experiments.listExperiments(
            req.tejauraSession!.owner_id,
            Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 100,
          ),
        },
      });
    }),
  );

  app.get(
    "/api/evolution/experiments/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const experiment = experiments.getExperiment(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!experiment) {
        res.status(404).json({
          ok: false,
          code: "EVOLUTION_EXPERIMENT_NOT_FOUND",
          error: "Evolution experiment not found.",
        });
        return;
      }
      res.json({
        ok: true,
        data: {
          experiment,
          results: experiments.listExperimentResults(
            experiment.experiment_id,
            req.tejauraSession!.owner_id,
          ),
        },
      });
    }),
  );

  app.post(
    "/api/evolution/proposals/:id/experiment",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const body =
        typeof req.body === "object" && req.body !== null && !Array.isArray(req.body)
          ? (req.body as EvolutionExperimentInput)
          : ({} as EvolutionExperimentInput);
      try {
        const result = await experiments.run(ownerContext(req), routeParam(req.params.id), body);
        res.status(201).json({ ok: true, data: result });
      } catch (err) {
        sendEvolutionError(res, err);
      }
    }),
  );
}
