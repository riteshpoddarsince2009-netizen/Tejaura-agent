import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { ToolRecord } from '../tools/tool-types.ts';
import { McpClient, validateMcpUrl } from './mcp-client.ts';
import type {
  McpRegisterInput,
  McpRegistryOptions,
  McpServerRecord,
  McpServerView,
  McpToolDefinition,
} from './mcp-types.ts';

const SECRET_KEY_PATTERN = /^[A-Z][A-Z0-9_]{2,127}$/;
const FILE_VERSION = 1;

function slug(value: string, max = 40): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max) || 'tool';
}

function isToolDefinition(value: unknown): value is McpToolDefinition {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === 'string' &&
    typeof record.description === 'string' &&
    typeof record.input_schema === 'object' &&
    record.input_schema !== null
  );
}

function isServerRecord(value: unknown): value is McpServerRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.server_id === 'string' &&
    typeof record.owner_id === 'string' &&
    typeof record.name === 'string' &&
    typeof record.url === 'string' &&
    typeof record.enabled === 'boolean' &&
    Array.isArray(record.tools) &&
    record.tools.every(isToolDefinition) &&
    typeof record.created_at === 'string' &&
    typeof record.updated_at === 'string'
  );
}

export class McpRegistry {
  private readonly filePath: string;
  private readonly secretResolver: (secretKey: string) => string | null;
  private readonly toolStore: McpRegistryOptions['toolStore'];
  private readonly toolGateway: McpRegistryOptions['toolGateway'];
  private readonly auditLogger: McpRegistryOptions['auditLogger'];
  private readonly clock: () => Date;
  private readonly fetchImpl?: typeof fetch;
  private readonly timeoutMs?: number;
  private servers: McpServerRecord[] = [];

  constructor(options: McpRegistryOptions) {
    if (!options.filePath.trim() || options.filePath.includes('\0')) {
      throw new Error('MCP registry requires a safe file path.');
    }
    this.filePath = path.resolve(options.filePath);
    this.secretResolver = options.secretResolver;
    this.toolStore = options.toolStore;
    this.toolGateway = options.toolGateway;
    this.auditLogger = options.auditLogger;
    this.clock = options.clock ?? (() => new Date());
    this.fetchImpl = options.fetchImpl;
    this.timeoutMs = options.timeoutMs;
    this.servers = this.load();
    for (const server of this.servers) {
      if (server.enabled) this.registerTools(server);
    }
  }

  list(ownerId: string): McpServerView[] {
    return this.servers
      .filter((server) => server.owner_id === ownerId)
      .map((server) => this.toView(server));
  }

  async register(
    ownerId: string,
    input: McpRegisterInput,
  ): Promise<McpServerView> {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 80) {
      throw new Error('MCP server name must be 2-80 characters.');
    }
    const url = validateMcpUrl(input.url.trim());
    const authKey = input.auth_secret_key?.trim() || null;
    if (authKey && !SECRET_KEY_PATTERN.test(authKey)) {
      throw new Error('MCP auth secret key name is invalid.');
    }
    if (authKey && !this.secretResolver(authKey)) {
      throw new Error(`Secret "${authKey}" is not available in the owner vault.`);
    }
    const tools = await this.discover(url, authKey);
    const now = this.clock().toISOString();
    const record: McpServerRecord = {
      server_id: `mcp_${crypto.randomUUID()}`,
      owner_id: ownerId,
      name,
      url,
      auth_secret_key: authKey,
      enabled: true,
      tools,
      created_at: now,
      updated_at: now,
    };
    this.servers.push(record);
    this.save();
    this.registerTools(record);
    this.audit(ownerId, 'mcp.server.registered', record, {
      tool_count: tools.length,
    });
    return this.toView(record);
  }

  async refresh(ownerId: string, serverId: string): Promise<McpServerView> {
    const record = this.findOwned(ownerId, serverId);
    const tools = await this.discover(record.url, record.auth_secret_key);
    const updated: McpServerRecord = {
      ...record,
      tools,
      updated_at: this.clock().toISOString(),
    };
    this.servers = this.servers.map((server) =>
      server.server_id === serverId ? updated : server,
    );
    this.save();
    this.registerTools(updated);
    this.audit(ownerId, 'mcp.server.refreshed', updated, {
      tool_count: tools.length,
    });
    return this.toView(updated);
  }

  remove(ownerId: string, serverId: string): { removed: true } {
    const record = this.findOwned(ownerId, serverId);
    this.servers = this.servers.filter((server) => server.server_id !== serverId);
    this.save();
    this.toolStore.disableToolsByPrefix(this.prefixFor(record));
    this.audit(ownerId, 'mcp.server.removed', record, {});
    return { removed: true };
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const record = this.servers.find(
      (server) => server.server_id === serverId && server.enabled,
    );
    if (!record) throw new Error('MCP server is not registered or is disabled.');
    const client = this.clientFor(record);
    await client.initialize();
    return client.callTool(toolName, args, signal);
  }

  private async discover(
    url: string,
    authKey: string | null,
  ): Promise<McpToolDefinition[]> {
    const token = authKey ? this.secretResolver(authKey) : null;
    if (authKey && !token) {
      throw new Error(`Secret "${authKey}" is not available in the owner vault.`);
    }
    const client = new McpClient({
      url,
      authToken: token,
      timeoutMs: this.timeoutMs,
      fetchImpl: this.fetchImpl,
    });
    await client.initialize();
    return client.listTools();
  }

  private clientFor(record: McpServerRecord): McpClient {
    const token = record.auth_secret_key
      ? this.secretResolver(record.auth_secret_key)
      : null;
    if (record.auth_secret_key && !token) {
      throw new Error(`Secret "${record.auth_secret_key}" is not available in the owner vault.`);
    }
    return new McpClient({
      url: record.url,
      authToken: token,
      timeoutMs: this.timeoutMs,
      fetchImpl: this.fetchImpl,
    });
  }

  private registerTools(record: McpServerRecord): void {
    const prefix = this.prefixFor(record);
    this.toolStore.disableToolsByPrefix(prefix);
    for (const tool of record.tools) {
      const gatewayName = this.gatewayName(record, tool.name);
      const toolRecord: ToolRecord = {
        tool_id: `tool_${gatewayName}`,
        name: gatewayName,
        description: `MCP ${record.name}: ${tool.description || tool.name}`,
        risk_level: 'high',
        permission_scope: 'mcp:call',
        policy_action: 'mcp:call',
        environment: 'local',
        input_schema: tool.input_schema,
        destructive: true,
        requires_approval: true,
        enabled: true,
        allowed_agent_ids: [],
        created_at: record.created_at,
        updated_at: record.updated_at,
      };
      this.toolStore.upsert(toolRecord);
      this.toolGateway.registerExecutor(gatewayName, {
        execute: async (args, context) =>
          this.callTool(record.server_id, tool.name, args, context.signal),
      });
    }
  }

  private findOwned(ownerId: string, serverId: string): McpServerRecord {
    const record = this.servers.find(
      (server) => server.server_id === serverId && server.owner_id === ownerId,
    );
    if (!record) throw new Error('MCP server was not found.');
    return record;
  }

  private toView(record: McpServerRecord): McpServerView {
    return {
      server_id: record.server_id,
      name: record.name,
      url: record.url,
      enabled: record.enabled,
      has_auth: Boolean(record.auth_secret_key),
      tool_count: record.tools.length,
      tools: record.tools.map((tool) => ({
        name: tool.name,
        gateway_name: this.gatewayName(record, tool.name),
        description: tool.description,
      })),
      created_at: record.created_at,
      updated_at: record.updated_at,
    };
  }

  private prefixFor(record: McpServerRecord): string {
    return `mcp__${slug(record.name)}_${record.server_id.slice(-6)}__`;
  }

  private gatewayName(record: McpServerRecord, toolName: string): string {
    return `${this.prefixFor(record)}${slug(toolName, 48)}`;
  }

  private audit(
    ownerId: string,
    eventType: string,
    record: McpServerRecord,
    metadata: Record<string, unknown>,
  ): void {
    this.auditLogger.logEvent({
      actor_type: 'owner',
      actor_id: ownerId,
      event_type: eventType,
      resource_type: 'tool',
      resource_id: record.server_id,
      action: eventType.replace('mcp.server.', 'mcp:'),
      outcome: 'success',
      metadata: { name: record.name, url: record.url, ...metadata },
      correlation_id: `corr_${record.server_id}`,
    });
  }

  private load(): McpServerRecord[] {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as { version?: unknown; servers?: unknown };
      if (parsed.version !== FILE_VERSION || !Array.isArray(parsed.servers)) return [];
      return parsed.servers.filter(isServerRecord);
    } catch {
      return [];
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(
      temporary,
      `${JSON.stringify({ version: FILE_VERSION, servers: this.servers }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
    fs.renameSync(temporary, this.filePath);
  }
}
