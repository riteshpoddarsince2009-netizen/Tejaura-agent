import crypto from "node:crypto";

import Ajv2020Module from "ajv/dist/2020.js";
import type { AnySchema } from "ajv";

import { toContractApproval, type ApprovalService } from "../../core/approvals/index.ts";
import {
  createDefaultLifecycleHookRegistry,
  type LifecycleHookRegistry,
} from "../../core/hooks/index.ts";
import { evaluatePolicyWithAudit } from "../../core/policy/index.ts";
import { redactSensitiveData } from "../../core/privacy/index.ts";
import type {
  AgentToolDescriptor,
  ToolExecutionRequest,
  ToolExecutionResult,
} from "../agent-loop/agent-loop-types.ts";
import type { ModeAction } from "../modes/mode-types.ts";
import type {
  ToolExecutor,
  ToolGatewayOptions,
  ToolInvocationRecord,
  ToolListContext,
  ToolRecord,
} from "./tool-types.ts";

type Ajv2020Constructor = typeof Ajv2020Module;
const Ajv2020 =
  (Ajv2020Module as unknown as { default?: Ajv2020Constructor }).default ?? Ajv2020Module;

function redactValue(value: unknown, knownSecrets: string[]): unknown {
  if (typeof value === "string") {
    let text = redactSensitiveData(value);
    for (const secret of knownSecrets) {
      if (secret.length >= 4) text = text.split(secret).join("[REDACTED_SECRET]");
    }
    return text;
  }
  if (Array.isArray(value)) return value.map((entry) => redactValue(entry, knownSecrets));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        /^(password|passphrase|secret|token|api_?key|credential|authorization|private_?key)$/i.test(
          key,
        )
          ? "[REDACTED]"
          : redactValue(entry, knownSecrets),
      ]),
    );
  }
  return value;
}

function asObservation(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { value };
}

const POLICY_ACTION_TO_MODE: Record<string, ModeAction> = {
  "workspace:read": "read",
  "content:read": "read",
  "analytics:read": "read",
  "strategy:read": "read",
  "research:read": "read",
  "support:read": "read",
  "desktop:read": "read",
  "content:draft": "draft",
  "support:draft": "draft",
  "sandbox:write": "write",
  "desktop:write": "write",
  "desktop:control": "write",
  "sandbox:execute": "destructive",
  "desktop:execute": "destructive",
  "net:fetch": "fetch",
  "research:fetch": "fetch",
  "content:publish": "publish",
  "support:send": "external_send",
  "schedule:create": "schedule",
  "security:scan": "scan",
};

export function modeActionForTool(
  tool: Pick<ToolRecord, "policy_action" | "permission_scope" | "risk_level" | "destructive">,
): ModeAction {
  const known =
    POLICY_ACTION_TO_MODE[tool.policy_action] ?? POLICY_ACTION_TO_MODE[tool.permission_scope];
  if (known) return known;
  if (tool.destructive) return "destructive";
  if (tool.risk_level === "low") return "read";
  if (tool.risk_level === "medium") return "write";
  return "external_send";
}

export class ToolGateway {
  private readonly store: ToolGatewayOptions["store"];
  private readonly approvals: ApprovalService;
  private readonly auditLogger: ToolGatewayOptions["auditLogger"];
  private readonly systemConfig: unknown;
  private readonly executors: Record<string, ToolExecutor>;
  private readonly workspaceRoot: string;
  private readonly clock: () => Date;
  private readonly approvalTtlMs: number;
  private readonly modeGuard: ToolGatewayOptions["modeGuard"];
  private readonly packAccess: ToolGatewayOptions["packAccess"];
  private readonly lifecycleHooks: LifecycleHookRegistry;
  private readonly ajv = new Ajv2020({ allErrors: true, strict: false, coerceTypes: false });

  constructor(options: ToolGatewayOptions) {
    this.store = options.store;
    this.approvals = options.approvals;
    this.auditLogger = options.auditLogger;
    this.systemConfig = options.systemConfig;
    this.executors = options.executors;
    this.workspaceRoot = options.workspaceRoot;
    this.clock = options.clock ?? (() => new Date());
    this.approvalTtlMs = Math.max(options.approvalTtlMs ?? 24 * 60 * 60_000, 60_000);
    this.modeGuard = options.modeGuard;
    this.packAccess = options.packAccess;
    this.lifecycleHooks = options.lifecycleHooks ?? createDefaultLifecycleHookRegistry();
  }

  registerExecutor(name: string, executor: ToolExecutor): void {
    this.executors[name] = executor;
  }

  hasExecutor(name: string): boolean {
    return typeof this.executors[name]?.execute === "function";
  }

  hasTool(name: string): boolean {
    const tool = this.store.getTool(name);
    return Boolean(tool && tool.enabled);
  }

  listRegisteredExecutorNames(): string[] {
    return Object.keys(this.executors);
  }

  listTools(agentId: string, context?: ToolListContext): AgentToolDescriptor[] {
    return this.store
      .listTools()
      .filter(
        (tool) =>
          tool.enabled &&
          (tool.allowed_agent_ids.length === 0 || tool.allowed_agent_ids.includes(agentId)),
      )
      .filter((tool) => this.packAllowed(tool, context?.owner_id))
      .filter((tool) => {
        if (!this.modeGuard || !context) return true;
        const decision = this.modeGuard.canAct(context, modeActionForTool(tool));
        return decision.allowed || decision.requires_approval;
      })
      .map((tool) => ({
        tool_id: tool.tool_id,
        name: tool.name,
        description: tool.description,
        risk_level: tool.risk_level,
        input_schema: tool.input_schema,
        destructive: tool.destructive,
        requires_approval: tool.requires_approval,
      }));
  }

  private packAllowed(tool: ToolRecord, ownerId: string | undefined): boolean {
    if (!this.packAccess) return true;
    if (!ownerId) return false;
    const pack = this.packAccess.resolve(tool.name, ownerId);
    return pack === null || pack.status === "enabled";
  }

  async execute(request: ToolExecutionRequest): Promise<ToolExecutionResult> {
    const started = this.clock().getTime();
    const tool = this.store.getTool(request.tool_name);
    if (!tool || !tool.enabled) {
      return this.deny(
        request,
        null,
        "UNKNOWN_TOOL",
        "Tool is not registered or is disabled.",
        started,
      );
    }

    if (tool.allowed_agent_ids.length > 0 && !tool.allowed_agent_ids.includes(request.actor.id)) {
      return this.deny(
        request,
        tool,
        "AGENT_TOOL_NOT_ALLOWED",
        `Agent "${request.actor.id}" is not allowed to use "${tool.name}".`,
        started,
      );
    }

    const schemaError = this.validateArgs(tool, request.args);
    if (schemaError) {
      return this.deny(request, tool, "INVALID_TOOL_ARGS", schemaError, started);
    }

    const preHook = this.lifecycleHooks.evaluate({
      point: "pre_tool_use",
      actorId: request.actor.id,
      toolId: tool.name,
      payload: request.args,
    });
    if (!preHook.allow) {
      return this.deny(
        request,
        tool,
        "LIFECYCLE_HOOK_BLOCKED",
        preHook.reason ?? "Blocked by pre_tool_use lifecycle hook.",
        started,
      );
    }

    if (this.packAccess) {
      const pack = this.packAccess.resolve(tool.name, request.owner_id);
      if (pack && pack.status !== "enabled") {
        return this.deny(
          request,
          tool,
          pack.status === null || pack.status === "uninstalled"
            ? "PACK_NOT_INSTALLED"
            : "PACK_NOT_ENABLED",
          `Tool "${tool.name}" belongs to domain pack "${pack.pack_id}", which is ${pack.status ?? "not installed"} for this owner.`,
          started,
        );
      }
    }

    if (this.modeGuard) {
      const mode = this.modeGuard.canAct(
        {
          actor: request.actor,
          owner_id: request.owner_id,
          correlation_id: request.correlation_id,
        },
        modeActionForTool(tool),
      );
      if (!mode.allowed && !mode.requires_approval) {
        return this.deny(request, tool, mode.code ?? "MODE_ACTION_BLOCKED", mode.reason, started);
      }
      if (mode.requires_approval && !request.approval_id) {
        const created = this.requestApproval(tool, request, request.run_id ?? `tool:${tool.name}`);
        if (!created) {
          return this.deny(
            request,
            tool,
            "APPROVAL_CREATION_FAILED",
            "Owner approval could not be created.",
            started,
          );
        }
        return this.approvalRequired(tool, request, created, started);
      }
    }

    const resourceId = request.run_id ?? `tool:${tool.name}`;
    const approval = request.approval_id ? this.approvals.getApproval(request.approval_id) : null;

    if (request.approval_id && !approval) {
      return this.deny(
        request,
        tool,
        "APPROVAL_NOT_FOUND",
        "Approval record was not found.",
        started,
      );
    }

    if (tool.requires_approval && !approval) {
      const created = this.requestApproval(tool, request, resourceId);
      if (!created) {
        return this.deny(
          request,
          tool,
          "APPROVAL_CREATION_FAILED",
          "Owner approval could not be created.",
          started,
        );
      }
      return this.approvalRequired(tool, request, created, started);
    }

    const policy = evaluatePolicyWithAudit({
      actor: request.actor,
      action: tool.policy_action,
      resource: { id: resourceId, type: "tool" },
      environment: request.environment ?? tool.environment,
      declared_scopes: [tool.permission_scope],
      approval: approval ? toContractApproval(approval) : null,
      approval_consumed: Boolean(approval?.scope.single_use && approval.consumed_at !== null),
      now: this.clock(),
      system_config: this.systemConfig,
      audit_logger: this.auditLogger,
      correlation_id: request.correlation_id,
    });

    if (policy.decision === "deny") {
      return this.deny(request, tool, policy.reason_code, policy.reason, started);
    }

    if (policy.decision === "require_approval") {
      if (approval?.status === "pending") {
        return this.approvalRequired(tool, request, approval.id, started);
      }
      const created = this.requestApproval(tool, request, resourceId);
      if (!created) {
        return this.deny(
          request,
          tool,
          "APPROVAL_CREATION_FAILED",
          "Owner approval could not be created.",
          started,
        );
      }
      return this.approvalRequired(tool, request, created, started);
    }

    const executor = this.executors[tool.name];
    if (!executor) {
      const error = {
        code: "TOOL_NOT_CONNECTED",
        message: `Tool "${tool.name}" has no configured executor.`,
      };
      this.record(request, tool, started, "error", null, error, approval?.id ?? null);
      return {
        status: "error",
        observation: { tool: tool.name, error },
        error,
        retryable: false,
        destructive: tool.destructive,
      };
    }

    if (approval?.scope.single_use) {
      const consumed = this.approvals.verifyAndConsumeApproval({
        approval_id: approval.id,
        task_id: request.run_id ?? `tool:${tool.name}`,
        action: tool.policy_action,
        resource_id: resourceId,
        required_scope: tool.permission_scope,
        environment: request.environment ?? tool.environment,
        actor_id: request.actor.id,
        correlation_id: request.correlation_id,
      });
      if (!consumed.ok) {
        return this.deny(request, tool, consumed.code, consumed.error, started);
      }
    }

    try {
      const raw = await executor.execute(request.args, {
        tool,
        request,
        workspace_root: this.workspaceRoot,
        signal: request.signal,
      });
      const observation = asObservation(redactValue(raw, this.knownSecrets()));
      const postHook = this.lifecycleHooks.evaluate({
        point: "post_tool_use",
        actorId: request.actor.id,
        toolId: tool.name,
        payload: observation,
      });
      if (!postHook.allow) {
        return this.deny(
          request,
          tool,
          "LIFECYCLE_HOOK_BLOCKED",
          postHook.reason ?? "Blocked by post_tool_use lifecycle hook.",
          started,
        );
      }
      this.record(request, tool, started, "success", observation, null, approval?.id ?? null);
      this.audit(request, tool, "success", approval?.id ?? null, started, {});
      return { status: "success", observation };
    } catch (err) {
      const code =
        typeof (err as { code?: unknown }).code === "string"
          ? String((err as { code: string }).code)
          : "TOOL_EXECUTION_FAILED";
      const message = err instanceof Error ? err.message : "Tool execution failed.";
      const error = { code, message: redactSensitiveData(message) };
      const retryable = !tool.destructive && code !== "SANDBOX_UNAVAILABLE";
      this.record(request, tool, started, "error", null, error, approval?.id ?? null);
      this.audit(request, tool, "failure", approval?.id ?? null, started, { code });
      return {
        status: "error",
        observation: { tool: tool.name, error },
        error,
        retryable,
        destructive: tool.destructive,
      };
    }
  }

  private validateArgs(tool: ToolRecord, args: Record<string, unknown>): string | null {
    try {
      const validate = this.ajv.compile(tool.input_schema as AnySchema);
      if (validate(args)) return null;
      const details = (validate.errors ?? [])
        .map((error) => `${error.instancePath || "/"} ${error.message ?? "invalid"}`)
        .join("; ");
      return details || "Tool arguments do not match the schema.";
    } catch (err) {
      return err instanceof Error ? err.message : "Tool schema is invalid.";
    }
  }

  private requestApproval(
    tool: ToolRecord,
    request: ToolExecutionRequest,
    resourceId: string,
  ): string | null {
    const now = this.clock();
    const result = this.approvals.requestApproval({
      task_id: request.run_id ?? `tool:${tool.name}`,
      action: tool.policy_action,
      requested_by: request.actor.id,
      environment: request.environment ?? tool.environment,
      reason: `Tool "${tool.name}" requires owner approval before execution.`,
      scope: {
        resources: [resourceId],
        permissions: [tool.permission_scope],
        single_use: true,
        expires_at: new Date(now.getTime() + this.approvalTtlMs).toISOString(),
      },
      correlation_id: request.correlation_id,
    });
    if (!result.ok) return null;
    return result.record.id;
  }

  private approvalRequired(
    tool: ToolRecord,
    request: ToolExecutionRequest,
    approvalId: string,
    started: number,
  ): ToolExecutionResult {
    const observation = {
      tool: tool.name,
      approval_id: approvalId,
      status: "approval_required",
    };
    this.record(request, tool, started, "approval_required", observation, null, approvalId);
    this.audit(request, tool, "pending", approvalId, started, {});
    return {
      status: "approval_required",
      observation,
      approval_id: approvalId,
      retryable: false,
      destructive: tool.destructive,
    };
  }

  private deny(
    request: ToolExecutionRequest,
    tool: ToolRecord | null,
    code: string,
    message: string,
    started: number,
  ): ToolExecutionResult {
    const error = { code, message: redactSensitiveData(message) };
    if (tool) {
      this.record(request, tool, started, "denied", null, error, null);
      this.audit(request, tool, "denied", null, started, { code });
    }
    return {
      status: "denied",
      observation: { tool: request.tool_name, error },
      error,
      retryable: false,
      destructive: tool?.destructive ?? false,
    };
  }

  private record(
    request: ToolExecutionRequest,
    tool: ToolRecord,
    started: number,
    status: ToolInvocationRecord["status"],
    result: Record<string, unknown> | null,
    error: ToolInvocationRecord["error"],
    approvalId: string | null,
  ): void {
    this.store.recordInvocation({
      invocation_id: `inv_${crypto.randomUUID()}`,
      run_id: request.run_id,
      tool_name: tool.name,
      args_hash: crypto.createHash("sha256").update(JSON.stringify(request.args)).digest("hex"),
      args: request.args,
      result,
      error,
      status,
      duration_ms: Math.max(this.clock().getTime() - started, 0),
      approval_id: approvalId,
      created_at: this.clock().toISOString(),
    });
  }

  private audit(
    request: ToolExecutionRequest,
    tool: ToolRecord,
    outcome: "success" | "failure" | "denied" | "pending",
    approvalId: string | null,
    started: number,
    extra: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: request.actor.type,
      actor_id: request.actor.id,
      event_type: `tool.${outcome}`,
      resource_type: "tool",
      resource_id: tool.name,
      action: tool.policy_action,
      outcome,
      approval_id: approvalId,
      metadata: {
        ...extra,
        run_id: request.run_id,
        args_hash: crypto.createHash("sha256").update(JSON.stringify(request.args)).digest("hex"),
        duration_ms: Math.max(this.clock().getTime() - started, 0),
        risk_level: tool.risk_level,
      },
      correlation_id: request.correlation_id,
    });
  }

  private knownSecrets(): string[] {
    const values: string[] = [];
    for (const key of ["TEJAURA_SECRETS_MASTER_KEY", "TEJAURA_AIRLLM_WORKER_TOKEN"]) {
      const value = process.env[key];
      if (typeof value === "string" && value.trim().length >= 8) values.push(value.trim());
    }
    return values;
  }
}
