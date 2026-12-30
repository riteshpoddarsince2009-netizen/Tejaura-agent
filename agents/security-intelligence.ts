import { DEPARTMENT_AGENT_DEFINITIONS } from "./agent-definitions.ts";
import { DEPARTMENT_TOOLS } from "./department-tools.ts";
import { ToolSelector, type ToolVerification } from "./tool-selector.ts";

export interface BlockedToolPosture {
  tool_id: string;
  reason: string;
}

export interface SecurityIntelligencePosture {
  generated_at: string;
  registered_agents: number;
  registered_tools: number;
  enabled_tools: number;
  available_tools: number;
  blocked_tools: BlockedToolPosture[];
  tool_verifications: ToolVerification[];
  scope_limitations: string[];
}

export function getSecurityIntelligencePosture(
  selector: ToolSelector = new ToolSelector(),
  now: () => string = () => new Date().toISOString(),
): SecurityIntelligencePosture {
  const toolVerifications = selector.verifyAll();
  const enabledTools = Array.from(DEPARTMENT_TOOLS.values()).filter((tool) => tool.enabled).length;
  const availableTools = toolVerifications.filter((item) => item.available).length;
  const blockedTools: BlockedToolPosture[] = toolVerifications
    .filter((item) => !item.available)
    .map((item) => ({
      tool_id: item.tool_id,
      reason: item.reason ?? "unavailable",
    }));

  return {
    generated_at: now(),
    registered_agents: DEPARTMENT_AGENT_DEFINITIONS.length,
    registered_tools: DEPARTMENT_TOOLS.size,
    enabled_tools: enabledTools,
    available_tools: availableTools,
    blocked_tools: blockedTools,
    tool_verifications: toolVerifications,
    scope_limitations: [
      "Catalogue-level read-only posture only; does not grant permissions or execute tools.",
      "Does not verify live model-worker reachability, Docker sandbox isolation, host hardening, or production readiness.",
    ],
  };
}
