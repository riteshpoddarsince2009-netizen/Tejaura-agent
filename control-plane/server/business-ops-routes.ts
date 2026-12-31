import type { Express, Request, RequestHandler, Response } from "express";

import type { AuditLogger } from "../../core/audit/index.ts";
import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { OperationalKillSwitch } from "../../core/operations/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import { summarizeRun } from "../agent-loop/index.ts";
import type { AgentLoopStore, ReactAgentLoop } from "../agent-loop/index.ts";
import type { ConnectorService } from "../connectors/index.ts";
import {
  COMPUTER_USE_ACTION_KINDS,
  type ComputerUseActionInput,
  type ComputerUseService,
} from "../computer-use/index.ts";
import {
  IMPROVEMENT_CHANGE_CLASSES,
  type ImprovementChangeClass,
  type ImprovementDetectorService,
  type ImprovementService,
} from "../improvement/index.ts";
import type { DailyBriefService, HealthService, MetricService } from "../operations/index.ts";
import type { PublishingService } from "../publishing/index.ts";
import type { OperatingModeService } from "../modes/index.ts";
import type { ResearchService } from "../research/index.ts";
import type { SecurityScopeService } from "../security-testing/index.ts";
import type { BuildBriefInput, SelfBuildService } from "../self-build/index.ts";
import type { ConnectionService, DataClass } from "../connections/index.ts";
import type { DeviceService } from "../devices/index.ts";
import type { SettingsService } from "../settings/index.ts";
import type { StudyModeService, StudyActionKind } from "../study-mode/index.ts";
import type { SkillService } from "../skills/index.ts";
import type { SupportService } from "../support/index.ts";
import { TRIGGER_EVENT_TYPES, type TriggerService } from "../triggers/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface BusinessOpsRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  metrics: MetricService;
  health: HealthService;
  dailyBriefs: DailyBriefService;
  killSwitch: OperationalKillSwitch;
  auditLogger: AuditLogger;
  research: ResearchService;
  publishing: PublishingService;
  support: SupportService;
  skills: SkillService;
  triggers: TriggerService;
  improvement: ImprovementService;
  improvementDetector: ImprovementDetectorService;
  connectors: ConnectorService;
  computerUse: ComputerUseService;
  securityScope: SecurityScopeService;
  selfBuild: SelfBuildService;
  connections: ConnectionService;
  devices: DeviceService;
  settings: SettingsService;
  studyMode: StudyModeService;
  modes: OperatingModeService;
  agentLoop: ReactAgentLoop;
  agentStore: AgentLoopStore;
}

type Outcome =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; code: string; error: string; approval_id?: string; requires_approval?: boolean };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function optionalText(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return undefined;
  return text(value, 0, max);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function statusForCode(code: string): number {
  if (code.endsWith("_NOT_FOUND") || code === "UNKNOWN_METRIC") return 404;
  if (
    code === "DISPLAY_UNAVAILABLE" ||
    code === "COMPUTER_USE_NOT_CONFIGURED" ||
    code === "SCANNER_NOT_CONFIGURED"
  ) {
    return 503;
  }
  if (code === "RATE_LIMIT_EXCEEDED" || code === "BUILD_DAILY_LIMIT_REACHED") return 429;
  if (code === "BUILD_BUDGET_EXCEEDED") return 402;
  if (code === "CONNECTION_NOT_FOUND" || code === "DEVICE_NOT_FOUND") return 404;
  if (code === "UNKNOWN_SERVICE") return 404;
  if (
    code === "MISSING_CREDENTIAL" ||
    code === "MISSING_API_ACCESS" ||
    code === "DATA_CLASS_BLOCKED"
  )
    return 409;
  if (
    code === "STUDY_MODE_DRAFT_ONLY" ||
    code === "STUDY_MODE_DESTRUCTIVE_BLOCKED" ||
    code === "STUDY_MODE_APPROVAL_QUEUED" ||
    code === "STUDY_MODE_TRIGGERS_PAUSED" ||
    code === "STUDY_MODE_BUDGET_CAP"
  )
    return 409;
  if (code.startsWith("MODE_")) return 409;
  if (code === "APPROVAL_VERIFICATION_UNAVAILABLE") return 503;
  if (
    code === "APPROVAL_REQUIRED" ||
    code === "SESSION_NOT_ACTIVE" ||
    code === "SESSION_LIMIT_REACHED"
  ) {
    return 409;
  }
  if (code.startsWith("APPROVAL_")) return 403;
  if (
    code.includes("DENIED") ||
    code === "OWNER_EXCLUSIVE_ACTION_DENIED" ||
    code === "STANDING_POLICY_REQUIRED" ||
    code === "REVIEW_REQUIRED" ||
    code === "OWNER_REVIEW_REQUIRED" ||
    code === "SECURITY_REVIEW_BLOCKED" ||
    code === "REVIEWED_ARTIFACT_MISMATCH" ||
    code === "OUT_OF_SCOPE_TARGET" ||
    code === "EXCLUDED_PATH" ||
    code === "OWNERSHIP_PROOF_REQUIRED" ||
    code === "OWNERSHIP_PROOF_INVALID" ||
    code === "AUTHORIZATION_REQUIRED" ||
    code === "AUTHORIZATION_INVALID" ||
    code === "AUTHORIZATION_EXPIRED" ||
    code === "TIME_WINDOW_INVALID" ||
    code === "TIME_WINDOW_NOT_STARTED" ||
    code === "TIME_WINDOW_EXPIRED" ||
    code === "LAB_NETWORK_NOT_ISOLATED" ||
    code === "LAB_NETWORK_PUBLIC_TARGET" ||
    code === "CAPABILITY_NOT_ALLOWED" ||
    code === "EXTERNAL_BUILDER_NOT_AUTHORIZED" ||
    code === "OWNER_ONLY" ||
    code === "OWNER_MERGE_REQUIRED" ||
    code === "OWNER_APPROVAL_REQUIRED"
  ) {
    return 403;
  }
  if (
    code === "APPROVAL_REQUIRED" ||
    code === "SINGLE_USE_ALREADY_CONSUMED" ||
    code === "OPERATIONS_PAUSED" ||
    code === "BUILD_ALREADY_IN_FLIGHT" ||
    code === "BUILD_BRIEF_NOT_DRAFT" ||
    code === "BUILD_JOB_NOT_ACTIVE" ||
    code === "TESTS_REQUIRED" ||
    code === "INDEPENDENT_REVIEW_REQUIRED" ||
    code === "QUOTA_EXCEEDED"
  ) {
    return 409;
  }
  return 400;
}

function sendOutcome(res: Response, outcome: Outcome, successStatus = 200): void {
  if (outcome.ok) {
    const { ok: _ok, ...rest } = outcome;
    res.status(successStatus).json({ ok: true, data: "data" in rest ? rest.data : rest });
    return;
  }
  res.status(statusForCode(outcome.code)).json({
    ok: false,
    code: outcome.code,
    error: outcome.error,
    ...(outcome.approval_id ? { approval_id: outcome.approval_id } : {}),
    ...(outcome.requires_approval ? { requires_approval: true } : {}),
  });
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

export function registerBusinessOpsRoutes(deps: BusinessOpsRouteDependencies): void {
  const {
    app,
    requireOwnerAuth,
    metrics,
    health,
    dailyBriefs,
    killSwitch,
    auditLogger,
    research,
    publishing,
    support,
    skills,
    triggers,
    improvement,
    improvementDetector,
    connectors,
    computerUse,
    securityScope,
    selfBuild,
    connections,
    devices,
    settings,
    studyMode,
    modes,
    agentLoop,
    agentStore,
  } = deps;

  const context = (req: AuthedRequest) => ({
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? "corr_business_ops",
  });

  // Approval requests must originate from the operating agent so the owner can
  // decide them without tripping the self-approval guard.
  const serviceContext = (req: AuthedRequest, actorId: string) => ({
    actor: { id: actorId, type: "agent" as const },
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? "corr_business_ops",
  });

  // Operations
  app.get(
    "/api/operations/kill-switch",
    requireOwnerAuth("governance:read"),
    route((_req, res) => {
      res.json({ ok: true, data: { kill_switch: killSwitch.read() } });
    }),
  );

  app.post(
    "/api/operations/kill-switch",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || typeof req.body.paused !== "boolean") {
        return sendBadRequest(res, "INVALID_KILL_SWITCH", "paused boolean is required.");
      }
      const session = req.tejauraSession!;
      try {
        const state = req.body.paused
          ? killSwitch.pause({
              reason: text(req.body.reason, 3, 500) ?? "",
              actor_id: session.owner_id,
            })
          : killSwitch.resume({ actor_id: session.owner_id });
        auditLogger.logEvent({
          actor_type: "owner",
          actor_id: session.owner_id,
          event_type: state.paused
            ? "operations.kill_switch.paused"
            : "operations.kill_switch.resumed",
          resource_type: "system",
          resource_id: "operational_kill_switch",
          action: "governance:update",
          outcome: "success",
          metadata: { reason: state.reason },
          correlation_id: req.tejauraCorrelationId ?? "corr_kill_switch",
        });
        res.json({ ok: true, data: { kill_switch: state } });
      } catch (err) {
        sendBadRequest(
          res,
          "INVALID_KILL_SWITCH",
          err instanceof Error ? err.message : "Kill switch update failed.",
        );
      }
    }),
  );

  app.get(
    "/api/operations/metrics",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { metrics: metrics.summary(req.tejauraSession!.owner_id) } });
    }),
  );

  app.post(
    "/api/operations/metrics",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const key = text(req.body.key, 2, 64);
      const source = text(req.body.source, 1, 120);
      const value = finiteNumber(req.body.value);
      const quality = text(req.body.quality, 1, 20);
      if (
        !key ||
        !source ||
        value === null ||
        !quality ||
        !["measured", "estimated", "unknown", "not-connected"].includes(quality)
      ) {
        return sendBadRequest(
          res,
          "INVALID_METRIC",
          "key, finite value, source, and quality are required.",
        );
      }
      const outcome = metrics.record(context(req), {
        key,
        value,
        source,
        quality: quality as "measured" | "estimated" | "unknown" | "not-connected",
        sample_window: optionalText(req.body.sample_window, 32) ?? undefined,
        recorded_at: optionalText(req.body.recorded_at, 40) ?? undefined,
      });
      sendOutcome(res, outcome, 201);
    }),
  );

  app.post(
    "/api/operations/metrics/define",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const key = text(req.body.key, 2, 64);
      const name = text(req.body.name, 1, 120);
      const unit = text(req.body.unit, 1, 40);
      const source = text(req.body.source, 1, 120);
      const window = text(req.body.window, 1, 32);
      const direction = text(req.body.direction, 1, 10);
      if (
        !key ||
        !name ||
        !unit ||
        !source ||
        !window ||
        !direction ||
        !["up", "down", "flat"].includes(direction)
      ) {
        return sendBadRequest(
          res,
          "INVALID_METRIC_DEFINITION",
          "Metric definition fields are required.",
        );
      }
      sendOutcome(
        res,
        metrics.define(context(req), {
          key,
          name,
          unit,
          description: optionalText(req.body.description, 500) ?? "",
          source,
          window,
          direction: direction as "up" | "down" | "flat",
        }),
        201,
      );
    }),
  );

  app.get(
    "/api/operations/brief/latest",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { brief: dailyBriefs.latest(req.tejauraSession!.owner_id) } });
    }),
  );

  app.post(
    "/api/operations/brief",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const briefDate = optionalText(req.body?.brief_date, 10);
      if (briefDate === null)
        return sendBadRequest(res, "INVALID_BRIEF_DATE", "brief_date must be YYYY-MM-DD.");
      const brief = dailyBriefs.generate(req.tejauraSession!.owner_id, briefDate ?? undefined);
      res.status(201).json({ ok: true, data: { brief } });
    }),
  );

  app.get(
    "/api/operations/health",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: health.snapshot(req.tejauraSession!.owner_id) });
    }),
  );

  app.post(
    "/api/operations/health",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const component = text(req.body.component, 1, 80);
      const detail = text(req.body.detail, 1, 1_000);
      const status = text(req.body.status, 1, 20);
      if (
        !component ||
        !detail ||
        !status ||
        !["healthy", "degraded", "unhealthy", "unknown"].includes(status)
      ) {
        return sendBadRequest(
          res,
          "INVALID_HEALTH_CHECK",
          "component, status, and detail are required.",
        );
      }
      const check = health.record(
        req.tejauraSession!.owner_id,
        component,
        status as "healthy" | "degraded" | "unhealthy" | "unknown",
        detail,
      );
      res.status(201).json({ ok: true, data: { check } });
    }),
  );

  // Research
  app.post(
    "/api/research",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const url = text(req.body.url, 8, 2_048);
      const claim = text(req.body.claim, 2, 1_000);
      if (!url || !claim)
        return sendBadRequest(res, "INVALID_RESEARCH_REQUEST", "url and claim are required.");
      const outcome = await research.research(context(req), {
        url,
        claim,
        project_id: optionalText(req.body.project_id, 128) ?? null,
      });
      sendOutcome(res, outcome, 201);
    }),
  );

  app.get(
    "/api/research/evidence",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      const projectId = optionalText(req.query.project_id, 128) ?? null;
      const claim = optionalText(req.query.claim, 1_000) ?? undefined;
      res.json({
        ok: true,
        data: {
          evidence: research.listEvidence(req.tejauraSession!.owner_id, {
            projectId,
            claim,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(200, limit)) : 100,
          }),
          project_id: projectId,
        },
      });
    }),
  );

  app.get(
    "/api/research/sources",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          sources: research.listSources(
            req.tejauraSession!.owner_id,
            Number.isFinite(limit) ? Math.max(1, Math.min(200, limit)) : 100,
          ),
        },
      });
    }),
  );

  // Publishing
  app.get(
    "/api/publishing/channels",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { channels: publishing.listChannels(req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.post(
    "/api/publishing/channels",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const platform = text(req.body.platform, 1, 20);
      const displayName = text(req.body.display_name, 1, 120);
      const secretKey = text(req.body.secret_key, 2, 120);
      if (
        !platform ||
        !["x", "youtube", "instagram"].includes(platform) ||
        !displayName ||
        !secretKey
      ) {
        return sendBadRequest(
          res,
          "INVALID_CHANNEL",
          "platform, display_name, and secret_key are required.",
        );
      }
      sendOutcome(
        res,
        publishing.connectChannel(context(req), {
          platform: platform as "x" | "youtube" | "instagram",
          display_name: displayName,
          secret_key: secretKey,
          daily_cap: finiteNumber(req.body.daily_cap) ?? undefined,
          quiet_hours_start: finiteNumber(req.body.quiet_hours_start) ?? undefined,
          quiet_hours_end: finiteNumber(req.body.quiet_hours_end) ?? undefined,
        }),
        201,
      );
    }),
  );

  app.get(
    "/api/publishing/content",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { content: publishing.listContent(req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.post(
    "/api/publishing/content",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const title = text(req.body.title, 2, 120);
      const body = text(req.body.body, 2, 5_000);
      if (!title || !body)
        return sendBadRequest(res, "INVALID_CONTENT", "title and body are required.");
      sendOutcome(
        res,
        publishing.createDraft(context(req), {
          title,
          body,
          channel_id: optionalText(req.body.channel_id, 128) ?? null,
          product_id: optionalText(req.body.product_id, 128) ?? null,
          content_class: optionalText(req.body.content_class, 40) ?? undefined,
          scheduled_for: optionalText(req.body.scheduled_for, 40) ?? null,
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/publishing/content/:id/approve",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const contentId = text(routeParam(req.params.id), 2, 128);
      if (!contentId)
        return sendBadRequest(res, "INVALID_CONTENT_ID", "Valid content id required.");
      sendOutcome(res, publishing.approveContent(context(req), contentId));
    }),
  );

  app.post(
    "/api/publishing/content/:id/publish",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const contentId = text(routeParam(req.params.id), 2, 128);
      if (!contentId)
        return sendBadRequest(res, "INVALID_CONTENT_ID", "Valid content id required.");
      const study = studyMode.checkAction(context(req), { kind: "external_send" });
      if (!study.allowed) {
        return sendOutcome(res, {
          ok: false,
          code: study.code ?? "STUDY_MODE_DRAFT_ONLY",
          error: study.reason,
        });
      }
      const mode = modes.canAct(context(req), "publish");
      if (!mode.allowed && !mode.requires_approval) {
        return sendOutcome(res, {
          ok: false,
          code: mode.code ?? "MODE_ACTION_BLOCKED",
          error: mode.reason,
        });
      }
      const approvalId = optionalText(req.body?.approval_id, 128) ?? null;
      sendOutcome(
        res,
        await publishing.publish(serviceContext(req, "agent_publisher"), contentId, {
          approval_id: approvalId,
        }),
      );
    }),
  );

  app.get(
    "/api/publishing/content/:id/attempts",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const contentId = text(routeParam(req.params.id), 2, 128);
      if (!contentId)
        return sendBadRequest(res, "INVALID_CONTENT_ID", "Valid content id required.");
      res.json({ ok: true, data: { attempts: publishing.listAttempts(contentId) } });
    }),
  );

  // Support
  app.get(
    "/api/support/threads",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const status = optionalText(req.query.status, 32);
      res.json({
        ok: true,
        data: { threads: support.listThreads(req.tejauraSession!.owner_id, status as never) },
      });
    }),
  );

  app.post(
    "/api/support/threads",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const channel = text(req.body.channel, 1, 30);
      const externalThreadId = text(req.body.external_thread_id, 1, 200);
      const customerRef = text(req.body.customer_ref, 1, 200);
      const body = text(req.body.body, 1, 10_000);
      if (
        !channel ||
        !["email", "x_dm", "instagram_dm", "manual"].includes(channel) ||
        !externalThreadId ||
        !customerRef ||
        !body
      ) {
        return sendBadRequest(
          res,
          "INVALID_SUPPORT_MESSAGE",
          "channel, external_thread_id, customer_ref, and body are required.",
        );
      }
      sendOutcome(
        res,
        await support.ingest(context(req), {
          channel: channel as "email" | "x_dm" | "instagram_dm" | "manual",
          external_thread_id: externalThreadId,
          customer_ref: customerRef,
          subject: optionalText(req.body.subject, 200) ?? "",
          body,
        }),
        201,
      );
    }),
  );

  app.get(
    "/api/support/threads/:id/messages",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { messages: support.listMessages(routeParam(req.params.id)) } });
    }),
  );

  app.get(
    "/api/support/threads/:id/drafts",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { drafts: support.listDrafts(routeParam(req.params.id)) } });
    }),
  );

  app.post(
    "/api/support/drafts/:id/approve",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, support.approveDraft(context(req), routeParam(req.params.id)));
    }),
  );

  app.post(
    "/api/support/drafts/:id/send",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const mode = modes.canAct(context(req), "external_send");
      if (!mode.allowed && !mode.requires_approval) {
        return sendOutcome(res, {
          ok: false,
          code: mode.code ?? "MODE_ACTION_BLOCKED",
          error: mode.reason,
        });
      }
      const approvalId = optionalText(req.body?.approval_id, 128) ?? null;
      sendOutcome(
        res,
        await support.send(serviceContext(req, "agent_support"), routeParam(req.params.id), {
          approval_id: approvalId,
        }),
      );
    }),
  );

  // Skills
  app.get(
    "/api/skills",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { skills: skills.list(req.tejauraSession!.owner_id) } });
    }),
  );

  app.post(
    "/api/skills",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const name = text(req.body.name, 2, 64);
      if (!name) return sendBadRequest(res, "INVALID_SKILL_NAME", "Valid skill name required.");
      sendOutcome(
        res,
        skills.create(context(req), {
          name,
          description: optionalText(req.body.description, 500) ?? "",
          category: optionalText(req.body.category, 32) as never,
          supported_tasks: Array.isArray(req.body.supported_tasks)
            ? (req.body.supported_tasks as string[])
            : undefined,
          output_schema: isPlainObject(req.body.output_schema) ? req.body.output_schema : undefined,
          required_tools: Array.isArray(req.body.required_tools)
            ? (req.body.required_tools as string[])
            : undefined,
          required_models: Array.isArray(req.body.required_models)
            ? (req.body.required_models as string[])
            : undefined,
          required_permissions: Array.isArray(req.body.required_permissions)
            ? (req.body.required_permissions as string[])
            : undefined,
          compatible_agents: Array.isArray(req.body.compatible_agents)
            ? (req.body.compatible_agents as string[])
            : undefined,
          compatible_departments: Array.isArray(req.body.compatible_departments)
            ? (req.body.compatible_departments as string[])
            : undefined,
          min_autonomy: optionalText(req.body.min_autonomy, 4) as never,
          risk_level: optionalText(req.body.risk_level, 16) as never,
          source: optionalText(req.body.source, 80) ?? undefined,
          provenance: isPlainObject(req.body.provenance) ? req.body.provenance : undefined,
        }),
        201,
      );
    }),
  );

  app.get(
    "/api/skills/runnable",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { skills: skills.listRunnable(req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.post(
    "/api/skills/learn",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || !text(req.body.run_id, 1, 128)) {
        return sendBadRequest(res, "INVALID_RUN_ID", "A valid run_id is required.");
      }
      const name = optionalText(req.body.name, 64) ?? undefined;
      sendOutcome(res, skills.learnFromRun(context(req), req.body.run_id as string, { name }), 201);
    }),
  );

  app.get(
    "/api/skills/:id/versions",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { versions: skills.versions(routeParam(req.params.id)) } });
    }),
  );

  app.post(
    "/api/skills/:id/versions",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (
        !isPlainObject(req.body) ||
        !isPlainObject(req.body.input_schema) ||
        !Array.isArray(req.body.steps)
      ) {
        return sendBadRequest(res, "INVALID_SKILL_VERSION", "input_schema and steps are required.");
      }
      sendOutcome(
        res,
        skills.publishVersion(context(req), routeParam(req.params.id), {
          input_schema: req.body.input_schema,
          output_schema: isPlainObject(req.body.output_schema) ? req.body.output_schema : undefined,
          steps: req.body.steps as never,
          assertions: Array.isArray(req.body.assertions) ? (req.body.assertions as never) : [],
          compatibility: isPlainObject(req.body.compatibility)
            ? (req.body.compatibility as never)
            : {},
          change_record: optionalText(req.body.change_record, 1_000) ?? undefined,
          replay_input: isPlainObject(req.body.replay_input) ? req.body.replay_input : null,
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/skills/:id/versions/:version/replay",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const version = Number(routeParam(req.params.version));
      const input = req.body?.input;
      if (
        !Number.isInteger(version) ||
        version < 1 ||
        (input !== undefined && !isPlainObject(input))
      ) {
        return sendBadRequest(
          res,
          "INVALID_REPLAY",
          "Integer version is required; input must be an object when provided.",
        );
      }
      sendOutcome(
        res,
        await skills.replay(
          context(req),
          routeParam(req.params.id),
          version,
          isPlainObject(input) ? input : undefined,
        ),
      );
    }),
  );

  app.post(
    "/api/skills/:name/run",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body?.input)) {
        return sendBadRequest(res, "INVALID_SKILL_INPUT", "input object is required.");
      }
      sendOutcome(res, await skills.run(context(req), routeParam(req.params.name), req.body.input));
    }),
  );

  app.get(
    "/api/skills/:id/runs",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { runs: skills.runs(routeParam(req.params.id)) } });
    }),
  );

  app.get(
    "/api/skills/:id/benchmarks",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const version = req.query.version === undefined ? undefined : Number(req.query.version);
      res.json({
        ok: true,
        data: {
          benchmarks: skills.benchmarks(
            routeParam(req.params.id),
            Number.isInteger(version) ? version : undefined,
          ),
        },
      });
    }),
  );

  app.get(
    "/api/skills/:id/changes",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { changes: skills.changes(routeParam(req.params.id)) } });
    }),
  );

  app.get(
    "/api/skills/:id/assignments",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { assignments: skills.assignments(req.tejauraSession!.owner_id, routeParam(req.params.id)) },
      });
    }),
  );

  app.post(
    "/api/skills/:id/assignments",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const agentId = isPlainObject(req.body) ? text(req.body.agent_id, 1, 120) : null;
      if (!agentId) return sendBadRequest(res, "INVALID_AGENT_ID", "A valid agent_id is required.");
      sendOutcome(
        res,
        skills.requestAssignment(
          context(req),
          routeParam(req.params.id),
          agentId,
          isPlainObject(req.body) ? (optionalText(req.body.reason, 500) ?? undefined) : undefined,
        ),
        201,
      );
    }),
  );

  app.post(
    "/api/skills/assignments/:assignmentId/decision",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const decision = isPlainObject(req.body) ? text(req.body.decision, 1, 20) : null;
      if (!decision || !["approved", "denied", "revoked"].includes(decision)) {
        return sendBadRequest(
          res,
          "INVALID_ASSIGNMENT_DECISION",
          "decision must be approved, denied or revoked.",
        );
      }
      sendOutcome(
        res,
        skills.decideAssignment(
          context(req),
          routeParam(req.params.assignmentId),
          decision as "approved" | "denied" | "revoked",
          isPlainObject(req.body) ? (optionalText(req.body.reason, 500) ?? undefined) : undefined,
        ),
      );
    }),
  );

  app.get(
    "/api/skills/compatible/:agentId",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { skills: skills.listCompatible(req.tejauraSession!.owner_id, routeParam(req.params.agentId)) },
      });
    }),
  );

  app.post(
    "/api/skills/:id/validate",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const version = isPlainObject(req.body) ? Number(req.body.version) : NaN;
      sendOutcome(
        res,
        skills.validate(
          context(req),
          routeParam(req.params.id),
          Number.isInteger(version) ? version : undefined,
        ),
      );
    }),
  );

  app.post(
    "/api/skills/:id/approve",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const version = isPlainObject(req.body) ? Number(req.body.version) : NaN;
      sendOutcome(
        res,
        skills.approve(
          context(req),
          routeParam(req.params.id),
          Number.isInteger(version) ? version : undefined,
        ),
      );
    }),
  );

  app.post(
    "/api/skills/:id/enable",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, skills.enable(context(req), routeParam(req.params.id)));
    }),
  );

  app.post(
    "/api/skills/:id/disable",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const reason = isPlainObject(req.body)
        ? (optionalText(req.body.reason, 500) ?? undefined)
        : undefined;
      sendOutcome(res, skills.disable(context(req), routeParam(req.params.id), reason));
    }),
  );

  app.post(
    "/api/skills/:id/deprecate",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const reason = isPlainObject(req.body) ? optionalText(req.body.reason, 500) : null;
      if (!reason) return sendBadRequest(res, "INVALID_REASON", "A reason is required.");
      sendOutcome(res, skills.deprecate(context(req), routeParam(req.params.id), reason));
    }),
  );

  app.post(
    "/api/skills/:id/quarantine",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const reason = isPlainObject(req.body) ? optionalText(req.body.reason, 500) : null;
      if (!reason) return sendBadRequest(res, "INVALID_REASON", "A reason is required.");
      sendOutcome(res, skills.quarantine(context(req), routeParam(req.params.id), reason));
    }),
  );

  app.post(
    "/api/skills/:id/rollback",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const version = isPlainObject(req.body) ? Number(req.body.version) : NaN;
      const reason = isPlainObject(req.body) ? optionalText(req.body.reason, 500) : null;
      if (!Number.isInteger(version) || version < 1 || !reason) {
        return sendBadRequest(res, "INVALID_ROLLBACK", "version and reason are required.");
      }
      sendOutcome(res, skills.rollback(context(req), routeParam(req.params.id), version, reason));
    }),
  );

  app.post(
    "/api/skills/:id/benchmark",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const version = isPlainObject(req.body) ? Number(req.body.version) : NaN;
      if (!Number.isInteger(version) || version < 1 || !Array.isArray(req.body?.cases)) {
        return sendBadRequest(res, "INVALID_BENCHMARK", "version and cases are required.");
      }
      sendOutcome(
        res,
        await skills.benchmark(context(req), routeParam(req.params.id), version, req.body.cases as never),
      );
    }),
  );

  app.get(
    "/api/skills/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const detail = skills.inspect(req.tejauraSession!.owner_id, routeParam(req.params.id));
      if (!detail) {
        res.status(404).json({ ok: false, code: "SKILL_NOT_FOUND", error: "Skill was not found." });
        return;
      }
      res.json({ ok: true, data: detail });
    }),
  );

  // Triggers
  app.get(
    "/api/triggers",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { triggers: triggers.list(req.tejauraSession!.owner_id) } });
    }),
  );

  app.get(
    "/api/triggers/events",
    requireOwnerAuth("governance:read"),
    route((_req, res) => {
      res.json({ ok: true, data: { event_types: TRIGGER_EVENT_TYPES } });
    }),
  );

  app.post(
    "/api/triggers",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || !isPlainObject(req.body.action)) {
        return sendBadRequest(res, "INVALID_TRIGGER", "name, kind, and action are required.");
      }
      const name = text(req.body.name, 2, 120);
      const kind = text(req.body.kind, 1, 10);
      if (!name || !kind || !["cron", "event"].includes(kind)) {
        return sendBadRequest(res, "INVALID_TRIGGER", "name and kind are required.");
      }
      sendOutcome(
        res,
        triggers.create(context(req), {
          name,
          kind: kind as "cron" | "event",
          cron_expression: optionalText(req.body.cron_expression, 120) ?? null,
          event_type: optionalText(req.body.event_type, 80) ?? null,
          filter: isPlainObject(req.body.filter) ? req.body.filter : {},
          action: req.body.action,
        }),
        201,
      );
    }),
  );

  app.get(
    "/api/triggers/:id/fires",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { fires: triggers.fires(routeParam(req.params.id)) } });
    }),
  );

  app.post(
    "/api/triggers/:id/enabled",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (typeof req.body?.enabled !== "boolean") {
        return sendBadRequest(res, "INVALID_TRIGGER_STATE", "enabled must be a boolean.");
      }
      sendOutcome(res, triggers.setEnabled(context(req), routeParam(req.params.id), req.body.enabled));
    }),
  );

  app.post(
    "/api/triggers/tick",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const study = studyMode.checkAction(context(req), { kind: "scheduled_trigger" });
      if (!study.allowed) {
        res.json({ ok: true, data: { fires: [], paused: true, reason: study.reason } });
        return;
      }
      const fires = await triggers.tick();
      res.json({ ok: true, data: { fires } });
    }),
  );

  // Improvement
  app.get(
    "/api/improvements",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { proposals: improvement.list(req.tejauraSession!.owner_id) } });
    }),
  );

  app.post(
    "/api/improvements",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.evidence)) {
        return sendBadRequest(
          res,
          "INVALID_PROPOSAL",
          "title, problem, evidence, proposed_change, and risk_level are required.",
        );
      }
      const title = text(req.body.title, 2, 200);
      const problem = text(req.body.problem, 2, 5_000);
      const proposedChange = text(req.body.proposed_change, 2, 5_000);
      const risk = text(req.body.risk_level, 1, 20);
      const changeClass = text(req.body.change_class ?? "workflow", 1, 40);
      if (
        !title ||
        !problem ||
        !proposedChange ||
        !risk ||
        !changeClass ||
        !["low", "medium", "high"].includes(risk) ||
        !(IMPROVEMENT_CHANGE_CLASSES as readonly string[]).includes(changeClass)
      ) {
        return sendBadRequest(res, "INVALID_PROPOSAL", "Proposal fields are required.");
      }
      sendOutcome(
        res,
        improvement.propose(context(req), {
          title,
          problem,
          evidence: req.body.evidence as Array<Record<string, unknown>>,
          proposed_change: proposedChange,
          risk_level: risk as "low" | "medium" | "high",
          change_class: changeClass as ImprovementChangeClass,
          likely_cause: optionalText(req.body.likely_cause, 5_000) ?? undefined,
          test_plan: optionalText(req.body.test_plan, 5_000) ?? undefined,
          rollback_plan: optionalText(req.body.rollback_plan, 5_000) ?? undefined,
          source: optionalText(req.body.source, 100) ?? undefined,
          dedupe_key: optionalText(req.body.dedupe_key, 300) ?? null,
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/improvements/detect",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      const windowHours = finiteNumber(req.body?.window_hours) ?? 168;
      const limit = finiteNumber(req.body?.limit) ?? 50;
      try {
        const scan = improvementDetector.scan(context(req), {
          window_hours: windowHours,
          limit,
        });
        res.status(201).json({ ok: true, data: scan });
      } catch (err) {
        sendBadRequest(
          res,
          "INVALID_DETECTOR_REQUEST",
          err instanceof Error ? err.message : "Detector request is invalid.",
        );
      }
    }),
  );

  app.get(
    "/api/improvements/standing-policies",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { policies: improvement.listStandingPolicies(req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.post(
    "/api/improvements/standing-policies",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.change_classes)) {
        return sendBadRequest(
          res,
          "INVALID_POLICY",
          "name, change_classes, and max_applications are required.",
        );
      }
      const name = text(req.body.name, 2, 120);
      const maxApplications = finiteNumber(req.body.max_applications);
      if (!name || maxApplications === null) {
        return sendBadRequest(res, "INVALID_POLICY", "name and max_applications are required.");
      }
      sendOutcome(
        res,
        improvement.createStandingPolicy(context(req), {
          name,
          change_classes: req.body.change_classes as ImprovementChangeClass[],
          max_applications: maxApplications,
          expires_at: optionalText(req.body.expires_at, 100) ?? null,
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/improvements/standing-policies/:id/revoke",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, improvement.revokeStandingPolicy(context(req), routeParam(req.params.id)));
    }),
  );

  app.get(
    "/api/improvements/:id/reviews",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { reviews: improvement.listReviews(routeParam(req.params.id), req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.post(
    "/api/improvements/:id/reviews",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const reviewType = text(req.body.review_type, 2, 20);
      const decision = text(req.body.decision, 2, 30);
      const reason = text(req.body.reason, 2, 2_000);
      if (
        !reviewType ||
        !decision ||
        !reason ||
        !["qa", "security", "owner"].includes(reviewType) ||
        !["approve", "reject", "request_changes"].includes(decision)
      ) {
        return sendBadRequest(
          res,
          "INVALID_REVIEW",
          "review_type, decision, and reason are required.",
        );
      }
      sendOutcome(
        res,
        improvement.review(context(req), routeParam(req.params.id), {
          review_type: reviewType as "qa" | "security" | "owner",
          decision: decision as "approve" | "reject" | "request_changes",
          reason,
          artifact_hash: optionalText(req.body.artifact_hash, 64) ?? undefined,
        }),
        201,
      );
    }),
  );

  app.get(
    "/api/improvements/:id/experiments",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { experiments: improvement.experiments(routeParam(req.params.id)) } });
    }),
  );

  app.post(
    "/api/improvements/:id/experiments",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const baseline = finiteNumber(req.body.baseline_score);
      const candidate = finiteNumber(req.body.candidate_score);
      const sampleSize = finiteNumber(req.body.sample_size);
      const confidence = finiteNumber(req.body.confidence);
      if (baseline === null || candidate === null || sampleSize === null || confidence === null) {
        return sendBadRequest(
          res,
          "INVALID_EXPERIMENT",
          "Scores, sample size, and confidence are required.",
        );
      }
      sendOutcome(
        res,
        improvement.experiment(context(req), routeParam(req.params.id), {
          baseline_score: baseline,
          candidate_score: candidate,
          sample_size: sampleSize,
          confidence,
          guardrail_regression: req.body.guardrail_regression === true,
          detail: optionalText(req.body.detail, 2_000) ?? undefined,
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/improvements/:id/evaluate",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.cases)) {
        return sendBadRequest(
          res,
          "INVALID_EXPERIMENT",
          "cases array and confidence are required.",
        );
      }
      const confidence = finiteNumber(req.body.confidence);
      if (confidence === null) {
        return sendBadRequest(res, "INVALID_EXPERIMENT", "confidence is required.");
      }
      sendOutcome(
        res,
        improvement.evaluate(context(req), routeParam(req.params.id), {
          cases: req.body.cases as Array<{
            case_id: string;
            baseline_score: number;
            candidate_score: number;
            guardrail_regression?: boolean;
          }>,
          confidence,
          business_kpi_regression: req.body.business_kpi_regression === true,
          detail: optionalText(req.body.detail, 2_000) ?? undefined,
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/improvements/:id/apply",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body?.rollback_artifact)) {
        return sendBadRequest(
          res,
          "ROLLBACK_ARTIFACT_REQUIRED",
          "rollback_artifact object is required.",
        );
      }
      const monitorWindowHours = finiteNumber(req.body.monitor_window_hours);
      sendOutcome(
        res,
        improvement.apply(context(req), routeParam(req.params.id), {
          approved_by: req.tejauraSession!.owner_id,
          rollback_artifact: req.body.rollback_artifact,
          candidate_artifact: isPlainObject(req.body.candidate_artifact)
            ? req.body.candidate_artifact
            : undefined,
          candidate_hash: optionalText(req.body.candidate_hash, 64) ?? undefined,
          monitor_window_hours: monitorWindowHours ?? undefined,
          auto_rollback_on_regression: req.body.auto_rollback_on_regression === true,
        }),
      );
    }),
  );

  app.post(
    "/api/improvements/applications/:id/monitor",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const metricKey = text(req.body.metric_key, 2, 100);
      const observedValue = finiteNumber(req.body.observed_value);
      const sampleSize = finiteNumber(req.body.sample_size);
      if (!metricKey || observedValue === null || sampleSize === null) {
        return sendBadRequest(
          res,
          "INVALID_MONITOR_CHECK",
          "metric_key, observed_value, and sample_size are required.",
        );
      }
      sendOutcome(
        res,
        improvement.monitor(context(req), routeParam(req.params.id), {
          metric_key: metricKey,
          observed_value: observedValue,
          sample_size: sampleSize,
          baseline_value: finiteNumber(req.body.baseline_value) ?? undefined,
          regression_threshold: finiteNumber(req.body.regression_threshold) ?? undefined,
          detail: optionalText(req.body.detail, 2_000) ?? undefined,
        }),
        201,
      );
    }),
  );

  app.get(
    "/api/improvements/applications/:id/monitor-checks",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: {
          checks: improvement.listMonitorChecks(routeParam(req.params.id), req.tejauraSession!.owner_id),
        },
      });
    }),
  );

  app.post(
    "/api/improvements/applications/:id/rollback",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(
        res,
        improvement.rollback(
          context(req),
          routeParam(req.params.id),
          optionalText(req.body?.reason, 1_000) ?? "Owner requested rollback.",
        ),
      );
    }),
  );

  // Connectors
  app.get(
    "/api/connectors/bindings",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({
        ok: true,
        data: { bindings: connectors.listBindings(req.tejauraSession!.owner_id) },
      });
    }),
  );

  app.post(
    "/api/connectors/bindings",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const connector = text(req.body.connector, 1, 20);
      const externalChatId = text(req.body.external_chat_id, 1, 200);
      if (!connector || !["telegram", "discord", "voice"].includes(connector) || !externalChatId) {
        return sendBadRequest(
          res,
          "INVALID_BINDING",
          "connector and external_chat_id are required.",
        );
      }
      sendOutcome(
        res,
        connectors.issueBindingCode(context(req), {
          connector: connector as "telegram" | "discord" | "voice",
          external_chat_id: externalChatId,
        }),
        201,
      );
    }),
  );

  app.post(
    "/api/connectors/bindings/confirm",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const connector = text(req.body.connector, 1, 20);
      const externalChatId = text(req.body.external_chat_id, 1, 200);
      const code = text(req.body.binding_code, 4, 200);
      if (
        !connector ||
        !["telegram", "discord", "voice"].includes(connector) ||
        !externalChatId ||
        !code
      ) {
        return sendBadRequest(
          res,
          "INVALID_BINDING",
          "connector, external_chat_id, and binding_code are required.",
        );
      }
      sendOutcome(
        res,
        connectors.bind(connector as "telegram" | "discord" | "voice", externalChatId, code),
      );
    }),
  );

  app.post(
    "/api/connectors/bindings/revoke",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const connector = text(req.body.connector, 1, 20);
      const externalChatId = text(req.body.external_chat_id, 1, 200);
      if (!connector || !["telegram", "discord", "voice"].includes(connector) || !externalChatId) {
        return sendBadRequest(
          res,
          "INVALID_BINDING",
          "connector and external_chat_id are required.",
        );
      }
      sendOutcome(
        res,
        connectors.revoke(connector as "telegram" | "discord" | "voice", externalChatId),
      );
    }),
  );

  // Computer-use sessions
  app.get(
    "/api/computer-use/status",
    requireOwnerAuth("governance:read"),
    route((_req, res) => {
      res.json({ ok: true, data: computerUse.status() });
    }),
  );

  app.get(
    "/api/computer-use/sessions",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          sessions: computerUse.listSessions(
            req.tejauraSession!.owner_id,
            Number.isFinite(limit) ? limit : 50,
          ),
        },
      });
    }),
  );

  app.post(
    "/api/computer-use/sessions",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const display = optionalText(req.body.display, 200) ?? undefined;
      const label = optionalText(req.body.label, 120) ?? undefined;
      sendOutcome(res, await computerUse.startSession(context(req), { display, label }), 201);
    }),
  );

  app.get(
    "/api/computer-use/sessions/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, computerUse.getSession(context(req), routeParam(req.params.id)));
    }),
  );

  app.post(
    "/api/computer-use/sessions/:id/actions",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const kind =
        text(req.body.kind, 1, 20) ?? text(req.body.type, 1, 20) ?? text(req.body.action, 1, 20);
      if (!kind || !(COMPUTER_USE_ACTION_KINDS as readonly string[]).includes(kind)) {
        return sendBadRequest(res, "INVALID_ACTION", "Unsupported computer-use action.");
      }
      const button = text(req.body.button, 1, 10);
      if (button && !["left", "middle", "right"].includes(button)) {
        return sendBadRequest(res, "INVALID_ACTION", "button must be left, middle, or right.");
      }
      const x = finiteNumber(req.body.x);
      const y = finiteNumber(req.body.y);
      const scrollAmount = finiteNumber(req.body.scroll_amount);
      const textValue = optionalText(req.body.text, 10_000) ?? undefined;
      const keyValue = optionalText(req.body.key, 100) ?? undefined;
      const approvalId = optionalText(req.body.approval_id, 200) ?? undefined;
      const target = optionalText(req.body.target, 200) ?? undefined;
      const input: ComputerUseActionInput = {
        kind: kind as ComputerUseActionInput["kind"],
        ...(x !== null ? { x } : {}),
        ...(y !== null ? { y } : {}),
        ...(button ? { button: button as "left" | "middle" | "right" } : {}),
        ...(textValue !== undefined ? { text: textValue } : {}),
        ...(keyValue !== undefined ? { key: keyValue } : {}),
        ...(scrollAmount !== null ? { scroll_amount: scrollAmount } : {}),
        ...(req.body.destructive === true ? { destructive: true } : {}),
        ...(req.body.approval_required === true ? { approval_required: true } : {}),
        ...(target !== undefined ? { target } : {}),
        ...(approvalId !== undefined ? { approval_id: approvalId } : {}),
      };
      sendOutcome(res, await computerUse.performAction(context(req), routeParam(req.params.id), input));
    }),
  );

  app.post(
    "/api/computer-use/sessions/:id/stop",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, computerUse.stopSession(context(req), routeParam(req.params.id)));
    }),
  );

  // Authorized security testing
  app.get(
    ["/api/security/engagements", "/api/security-testing/engagements"],
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          engagements: securityScope.listEngagements(
            req.tejauraSession!.owner_id,
            Number.isFinite(limit) ? limit : 50,
          ),
        },
      });
    }),
  );

  app.post(
    ["/api/security/engagements", "/api/security-testing/engagements"],
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const manifest = isPlainObject(req.body.manifest)
        ? req.body.manifest
        : isPlainObject(req.body.scope_manifest)
          ? req.body.scope_manifest
          : req.body;
      sendOutcome(
        res,
        await securityScope.createEngagement(
          context(req),
          manifest as unknown as Parameters<SecurityScopeService["createEngagement"]>[1],
        ),
        201,
      );
    }),
  );

  app.get(
    ["/api/security/engagements/:id", "/api/security-testing/engagements/:id"],
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, securityScope.getEngagement(context(req), routeParam(req.params.id)));
    }),
  );

  app.get(
    ["/api/security/engagements/:id/findings", "/api/security-testing/engagements/:id/findings"],
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, securityScope.listFindings(context(req), routeParam(req.params.id)));
    }),
  );

  app.post(
    ["/api/security/engagements/:id/run", "/api/security-testing/engagements/:id/run"],
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const requests = Array.isArray(req.body.requests)
        ? req.body.requests
        : isPlainObject(req.body.request)
          ? [req.body.request]
          : [req.body];
      sendOutcome(
        res,
        await securityScope.runScan(
          context(req),
          routeParam(req.params.id),
          requests as Parameters<SecurityScopeService["runScan"]>[2],
        ),
      );
    }),
  );

  // Connections, devices, and settings
  app.get(
    "/api/connections/catalog",
    requireOwnerAuth("governance:read"),
    route((_req, res) => {
      res.json({ ok: true, data: { services: connections.catalog() } });
    }),
  );
  app.get(
    "/api/connections",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          connections: connections.listConnections(
            context(req),
            Number.isFinite(limit) ? limit : 50,
          ),
        },
      });
    }),
  );
  app.post(
    "/api/connections",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      sendOutcome(res, await connections.createConnection(context(req), req.body as never), 201);
    }),
  );
  app.get(
    "/api/connections/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, connections.getConnection(context(req), routeParam(req.params.id)));
    }),
  );
  app.post(
    "/api/connections/:id/scopes",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || !Array.isArray(req.body.scopes)) {
        return sendBadRequest(res, "INVALID_BODY", "scopes must be an array.");
      }
      sendOutcome(
        res,
        connections.approveScopes(
          context(req),
          routeParam(req.params.id),
          req.body.scopes.filter((scope): scope is string => typeof scope === "string"),
        ),
      );
    }),
  );
  app.post(
    "/api/connections/:id/health",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      sendOutcome(res, await connections.healthCheck(context(req), routeParam(req.params.id)));
    }),
  );
  app.post(
    "/api/connections/:id/disable",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, connections.disableConnection(context(req), routeParam(req.params.id)));
    }),
  );
  app.delete(
    "/api/connections/:id",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, connections.revokeConnection(context(req), routeParam(req.params.id)));
    }),
  );
  app.post(
    "/api/connections/resolve",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      if (!isPlainObject(req.body) || typeof req.body.service_id !== "string") {
        return sendBadRequest(res, "INVALID_BODY", "service_id is required.");
      }
      const scopes = Array.isArray(req.body.scopes)
        ? req.body.scopes.filter((scope): scope is string => typeof scope === "string")
        : [];
      const dataClass =
        req.body.data_class === "A" ||
        req.body.data_class === "B" ||
        req.body.data_class === "C" ||
        req.body.data_class === "D"
          ? (req.body.data_class as DataClass)
          : "B";
      sendOutcome(
        res,
        connections.resolveForCall(context(req), req.body.service_id, scopes, dataClass),
      );
    }),
  );

  app.post(
    "/api/devices/pairing-codes",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, devices.createPairingCode(context(req)), 201);
    }),
  );
  app.get(
    "/api/devices",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: { devices: devices.listDevices(context(req), Number.isFinite(limit) ? limit : 50) },
      });
    }),
  );
  app.post(
    "/api/devices/pair",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      sendOutcome(res, devices.pairDevice(context(req), req.body as never), 201);
    }),
  );
  app.get(
    "/api/devices/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, devices.getDevice(context(req), routeParam(req.params.id)));
    }),
  );
  app.post(
    "/api/devices/:id/revoke",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, devices.revokeDevice(context(req), routeParam(req.params.id)));
    }),
  );
  app.post(
    "/api/devices/verify",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      sendOutcome(res, devices.verifyRequest(req.body as never));
    }),
  );

  app.get(
    "/api/settings",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { settings: settings.list(context(req)) } });
    }),
  );
  app.get(
    "/api/settings/:key",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, settings.get(context(req), routeParam(req.params.key)));
    }),
  );
  app.put(
    "/api/settings/:key",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || !("value" in req.body)) {
        return sendBadRequest(res, "INVALID_BODY", "value is required.");
      }
      sendOutcome(res, settings.set(context(req), routeParam(req.params.key), req.body.value));
    }),
  );
  app.delete(
    "/api/settings/:key",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, settings.reset(context(req), routeParam(req.params.key)));
    }),
  );

  // Study mode
  app.get(
    "/api/study-mode",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { study_mode: studyMode.status(context(req)) } });
    }),
  );
  app.post(
    "/api/study-mode",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body) || typeof req.body.enabled !== "boolean") {
        return sendBadRequest(res, "INVALID_BODY", "enabled must be a boolean.");
      }
      sendOutcome(res, studyMode.setEnabled(context(req), req.body.enabled));
    }),
  );
  app.post(
    "/api/study-mode/enable",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, studyMode.enable(context(req)));
    }),
  );
  app.post(
    "/api/study-mode/disable",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, studyMode.disable(context(req)));
    }),
  );
  app.post(
    "/api/study-mode/check",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      if (!isPlainObject(req.body) || typeof req.body.kind !== "string") {
        return sendBadRequest(res, "INVALID_BODY", "kind is required.");
      }
      const decision = studyMode.checkAction(context(req), {
        kind: req.body.kind as StudyActionKind,
        amount_usd: typeof req.body.amount_usd === "number" ? req.body.amount_usd : undefined,
        tool_name: typeof req.body.tool_name === "string" ? req.body.tool_name : undefined,
      });
      res.status(decision.allowed ? 200 : 409).json({ ok: decision.allowed, data: { decision } });
    }),
  );

  // Self-build delegation
  app.get(
    "/api/self-build/status",
    requireOwnerAuth("governance:read"),
    route((_req, res) => {
      res.json({ ok: true, data: selfBuild.status() });
    }),
  );

  app.get(
    "/api/self-build/briefs",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          briefs: selfBuild.listBriefs(context(req), Number.isFinite(limit) ? limit : 50),
        },
      });
    }),
  );

  app.post(
    "/api/self-build/briefs",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      sendOutcome(
        res,
        selfBuild.createBrief(context(req), req.body as unknown as BuildBriefInput),
        201,
      );
    }),
  );

  app.get(
    "/api/self-build/briefs/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, selfBuild.getBrief(context(req), routeParam(req.params.id)));
    }),
  );

  app.get(
    "/api/self-build/briefs/:id/render",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, selfBuild.renderBrief(context(req), routeParam(req.params.id)));
    }),
  );

  app.post(
    "/api/self-build/briefs/:id/submit",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      sendOutcome(res, await selfBuild.submitBrief(context(req), routeParam(req.params.id)), 201);
    }),
  );

  app.get(
    "/api/self-build/jobs",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          jobs: selfBuild.listJobs(context(req), Number.isFinite(limit) ? limit : 50),
        },
      });
    }),
  );

  app.get(
    "/api/self-build/jobs/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      sendOutcome(res, selfBuild.getJob(context(req), routeParam(req.params.id)));
    }),
  );

  app.post(
    "/api/self-build/jobs/:id/complete",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const testEvidence = Array.isArray(req.body.test_evidence)
        ? req.body.test_evidence.filter((entry): entry is string => typeof entry === "string")
        : [];
      const reviewEvidence = Array.isArray(req.body.review_evidence)
        ? req.body.review_evidence.filter((entry): entry is string => typeof entry === "string")
        : [];
      sendOutcome(
        res,
        selfBuild.completeJob(context(req), routeParam(req.params.id), {
          test_evidence: testEvidence,
          review_evidence: reviewEvidence,
        }),
      );
    }),
  );
  app.post(
    "/api/self-build/jobs/:id/cancel",
    requireOwnerAuth("governance:write"),
    route((req, res) => {
      sendOutcome(res, selfBuild.cancelJob(context(req), routeParam(req.params.id)));
    }),
  );

  // Agent loop
  app.get(
    "/api/agent/runs",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          runs: agentStore.listRuns({
            ownerId: req.tejauraSession!.owner_id,
            limit: Number.isFinite(limit) ? Math.max(1, Math.min(200, limit)) : 50,
          }),
        },
      });
    }),
  );

  app.post(
    "/api/agent/runs",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      if (!isPlainObject(req.body))
        return sendBadRequest(res, "INVALID_BODY", "JSON object required.");
      const objective = text(req.body.objective, 8, 8_000);
      const agentId = text(req.body.agent_id, 2, 120);
      if (!objective || !agentId)
        return sendBadRequest(res, "INVALID_AGENT_RUN", "agent_id and objective are required.");
      try {
        const run = await agentLoop.start({
          owner_id: req.tejauraSession!.owner_id,
          agent_id: agentId,
          project_id: optionalText(req.body.project_id, 128) ?? null,
          mission_id: optionalText(req.body.mission_id, 128) ?? null,
          objective,
          correlation_id: req.tejauraCorrelationId ?? "corr_agent_run",
          max_steps: finiteNumber(req.body.max_steps) ?? undefined,
          deadline_ms: finiteNumber(req.body.deadline_ms) ?? undefined,
        });
        res
          .status(201)
          .json({ ok: true, data: summarizeRun(run, agentStore.listSteps(run.run_id)) });
      } catch (err) {
        sendBadRequest(
          res,
          "AGENT_RUN_FAILED",
          err instanceof Error ? err.message : "Agent run failed.",
        );
      }
    }),
  );

  app.get(
    "/api/agent/runs/:id",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const run = agentStore.getRun(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!run) {
        res
          .status(404)
          .json({ ok: false, code: "AGENT_RUN_NOT_FOUND", error: "Agent run not found." });
        return;
      }
      res.json({ ok: true, data: summarizeRun(run, agentStore.listSteps(run.run_id)) });
    }),
  );

  app.get(
    "/api/agent/runs/:id/steps",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      res.json({ ok: true, data: { steps: agentStore.listSteps(routeParam(req.params.id)) } });
    }),
  );

  app.get(
    "/api/agent/runs/:id/events",
    requireOwnerAuth("governance:read"),
    route((req, res) => {
      const after = Number(req.query.after);
      const limit = Number(req.query.limit);
      res.json({
        ok: true,
        data: {
          events: agentStore.listEvents(
            routeParam(req.params.id),
            Number.isFinite(after) ? Math.max(0, after) : 0,
            Number.isFinite(limit) ? Math.max(1, Math.min(500, limit)) : 200,
          ),
        },
      });
    }),
  );

  app.post(
    "/api/agent/runs/:id/resume",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const approvalId = optionalText(req.body?.approval_id, 128) ?? null;
      const run = await agentLoop.resume(routeParam(req.params.id), req.tejauraSession!.owner_id, {
        approval_id: approvalId,
      });
      if (!run) {
        res
          .status(404)
          .json({ ok: false, code: "AGENT_RUN_NOT_FOUND", error: "Agent run not found." });
        return;
      }
      res.json({ ok: true, data: summarizeRun(run, agentStore.listSteps(run.run_id)) });
    }),
  );

  app.post(
    "/api/agent/runs/:id/cancel",
    requireOwnerAuth("governance:write"),
    route(async (req, res) => {
      const run = await agentLoop.cancel(routeParam(req.params.id), req.tejauraSession!.owner_id);
      if (!run) {
        res
          .status(404)
          .json({ ok: false, code: "AGENT_RUN_NOT_FOUND", error: "Agent run not found." });
        return;
      }
      res.json({ ok: true, data: summarizeRun(run, agentStore.listSteps(run.run_id)) });
    }),
  );
}
