import type { ApprovalService } from "../../core/approvals/index.ts";
import type { AuditLogger } from "../../core/audit/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import type {
  AgentToolDescriptor,
  ToolExecutionRequest,
  ToolExecutionResult,
} from "../agent-loop/agent-loop-types.ts";
import type { ModeAction, ModeContext, ModeDecision } from "../modes/mode-types.ts";

export type ToolRiskLevel = "low" | "medium" | "high" | "destructive";

export interface ToolRecord {
  tool_id: string;
  name: string;
  description: string;
  risk_level: ToolRiskLevel;
  permission_scope: string;
  policy_action: string;
  environment: "sandbox" | "local" | "staging" | "production";
  input_schema: Record<string, unknown>;
  destructive: boolean;
  requires_approval: boolean;
  enabled: boolean;
  allowed_agent_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface ToolInvocationRecord {
  invocation_id: string;
  run_id: string | null;
  tool_name: string;
  args_hash: string;
  args: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  status: "success" | "error" | "denied" | "approval_required";
  duration_ms: number;
  approval_id: string | null;
  created_at: string;
}

export interface ToolStore {
  close(): void;
  seed(tool: ToolRecord): void;
  upsert(tool: ToolRecord): void;
  disableToolsByPrefix(prefix: string): number;
  getTool(name: string): ToolRecord | null;
  listTools(): ToolRecord[];
  recordInvocation(record: ToolInvocationRecord): ToolInvocationRecord;
  listInvocations(params: { runId?: string; limit?: number }): ToolInvocationRecord[];
}

export interface ToolExecutorContext {
  tool: ToolRecord;
  request: ToolExecutionRequest;
  workspace_root: string;
  signal?: AbortSignal;
}

export interface ToolExecutor {
  execute(
    args: Record<string, unknown>,
    context: ToolExecutorContext,
  ): Promise<Record<string, unknown>>;
}

export interface ToolModeGuard {
  canAct(ctx: ModeContext, action: ModeAction): ModeDecision;
}

export interface ToolListContext {
  actor: PolicyActor;
  owner_id: string;
  correlation_id: string;
}

export interface ToolGatewayOptions {
  store: ToolStore;
  approvals: ApprovalService;
  auditLogger: AuditLogger;
  systemConfig: unknown;
  executors: Record<string, ToolExecutor>;
  workspaceRoot: string;
  clock?: () => Date;
  approvalTtlMs?: number;
  modeGuard?: ToolModeGuard;
  lifecycleHooks?: import("../../core/hooks/index.ts").LifecycleHookRegistry;
  packAccess?: {
    resolve(
      toolName: string,
      ownerId: string,
    ): {
      pack_id: string;
      status: "installed" | "enabled" | "disabled" | "uninstalled" | null;
    } | null;
  };
}

export type ToolGatewayExecution = ToolExecutionResult;

export interface ToolGatewayLike {
  listTools(agentId: string, context?: ToolListContext): AgentToolDescriptor[];
  execute(request: ToolExecutionRequest): Promise<ToolGatewayExecution>;
}
