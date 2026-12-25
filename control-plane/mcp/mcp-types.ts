export interface McpToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface McpServerRecord {
  server_id: string;
  owner_id: string;
  name: string;
  url: string;
  auth_secret_key: string | null;
  enabled: boolean;
  tools: McpToolDefinition[];
  created_at: string;
  updated_at: string;
}

export interface McpServerView {
  server_id: string;
  name: string;
  url: string;
  enabled: boolean;
  has_auth: boolean;
  tool_count: number;
  tools: Array<{ name: string; gateway_name: string; description: string }>;
  created_at: string;
  updated_at: string;
}

export interface McpRegisterInput {
  name: string;
  url: string;
  auth_secret_key?: string | null;
}

export interface McpRegistryOptions {
  filePath: string;
  secretResolver: (secretKey: string) => string | null;
  toolStore: {
    upsert(tool: import('../tools/tool-types.ts').ToolRecord): void;
    disableToolsByPrefix(prefix: string): number;
  };
  toolGateway: {
    registerExecutor(
      name: string,
      executor: import('../tools/tool-types.ts').ToolExecutor,
    ): void;
  };
  auditLogger: import('../../core/audit/index.ts').AuditLogger;
  clock?: () => Date;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface McpCallContext {
  owner_id: string;
  correlation_id: string;
}
