import { detectSecretPatterns, type LifecycleHookRegistry } from "../hooks/index.ts";

export interface SecurityScanFinding {
  id: string;
  severity: "high" | "medium" | "low";
  category: "secrets" | "permissions" | "hooks" | "mcp" | "dependencies";
  message: string;
  resource: string;
}

export interface EccSecurityScanInput {
  hooks?: LifecycleHookRegistry;
  tools?: ReadonlyArray<{
    id: string;
    permission_scope?: string;
    enabled?: boolean;
  }>;
  mcpServers?: ReadonlyArray<{
    id: string;
    endpoint?: string;
    env?: Record<string, string>;
  }>;
  configValues?: ReadonlyArray<{
    name: string;
    value: unknown;
  }>;
}

export interface EccSecurityScanReport {
  passed: boolean;
  findings: SecurityScanFinding[];
  checked_at: string;
}

export function runEccSecurityScan(
  input: EccSecurityScanInput,
  now: () => string = () => new Date().toISOString(),
): EccSecurityScanReport {
  const findings: SecurityScanFinding[] = [];

  if (input.hooks) {
    const registeredIds = new Set(input.hooks.list().map((h) => h.id));
    for (const requiredId of [
      "secret_leak_guard_pre_tool",
      "secret_leak_guard_post_tool",
      "mission_verification_guard",
    ]) {
      if (!registeredIds.has(requiredId)) {
        findings.push({
          id: `missing_hook_${requiredId}`,
          severity: "high",
          category: "hooks",
          message: `Required deterministic lifecycle hook "${requiredId}" is not registered.`,
          resource: "LifecycleHookRegistry",
        });
      }
    }
  }

  for (const tool of input.tools ?? []) {
    if (!tool.permission_scope || tool.permission_scope.trim().length === 0) {
      findings.push({
        id: `tool_missing_scope_${tool.id}`,
        severity: "high",
        category: "permissions",
        message: `Tool "${tool.id}" is missing a permission_scope.`,
        resource: tool.id,
      });
    } else if (tool.permission_scope.includes("*")) {
      findings.push({
        id: `tool_wildcard_scope_${tool.id}`,
        severity: "high",
        category: "permissions",
        message: `Tool "${tool.id}" uses wildcard permission_scope "${tool.permission_scope}".`,
        resource: tool.id,
      });
    }
  }

  for (const server of input.mcpServers ?? []) {
    if (
      server.endpoint &&
      /^http:\/\//i.test(server.endpoint) &&
      !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(server.endpoint)
    ) {
      findings.push({
        id: `mcp_insecure_http_${server.id}`,
        severity: "medium",
        category: "mcp",
        message: `MCP server "${server.id}" uses unencrypted non-localhost HTTP endpoint.`,
        resource: server.id,
      });
    }
    if (server.env) {
      const hits = detectSecretPatterns(server.env);
      if (hits.length > 0) {
        findings.push({
          id: `mcp_secret_env_${server.id}`,
          severity: "high",
          category: "secrets",
          message: `MCP server "${server.id}" env contains raw secret patterns (${hits.join(", ")}).`,
          resource: server.id,
        });
      }
    }
  }

  for (const cfg of input.configValues ?? []) {
    const hits = detectSecretPatterns(cfg.value);
    if (hits.length > 0) {
      findings.push({
        id: `config_secret_${cfg.name}`,
        severity: "high",
        category: "secrets",
        message: `Config "${cfg.name}" contains raw secret patterns (${hits.join(", ")}).`,
        resource: cfg.name,
      });
    }
  }

  return {
    passed: findings.every((f) => f.severity !== "high"),
    findings,
    checked_at: now(),
  };
}
