import type { McpToolDefinition } from './mcp-types.ts';

const DEFAULT_TIMEOUT_MS = 20_000;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const BLOCKED_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal']);

export interface McpClientOptions {
  url: string;
  authToken?: string | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export function validateMcpUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('MCP server URL is invalid.');
  }
  if (url.username || url.password) {
    throw new Error('MCP server URL must not contain credentials.');
  }
  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host)) {
    throw new Error('MCP server URL points at a blocked metadata host.');
  }
  const local = LOCAL_HOSTS.has(host);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('MCP server URL must use HTTPS unless it is localhost.');
  }
  return url.toString();
}

function parseSsePayload(text: string, id: number): JsonRpcResponse | null {
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      const parsed = JSON.parse(data) as JsonRpcResponse;
      if (parsed.id === id) return parsed;
    } catch {
      continue;
    }
  }
  return null;
}

export class McpClient {
  private readonly url: string;
  private readonly authToken: string | null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private nextId = 1;
  private sessionId: string | null = null;
  private protocolVersion = '2025-06-18';

  constructor(options: McpClientOptions) {
    this.url = validateMcpUrl(options.url);
    this.authToken = options.authToken?.trim() || null;
    this.timeoutMs = Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async initialize(): Promise<Record<string, unknown>> {
    const result = await this.rpc('initialize', {
      protocolVersion: this.protocolVersion,
      capabilities: {},
      clientInfo: { name: 'tejaura-control-plane', version: '1.0.0' },
    });
    const record = this.asRecord(result);
    if (typeof record.protocolVersion === 'string') {
      this.protocolVersion = record.protocolVersion;
    }
    await this.notify('notifications/initialized', {});
    return record;
  }

  async listTools(): Promise<McpToolDefinition[]> {
    const tools: McpToolDefinition[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const result = this.asRecord(
        await this.rpc('tools/list', cursor ? { cursor } : {}),
      );
      const listed = Array.isArray(result.tools) ? result.tools : [];
      for (const entry of listed) {
        if (typeof entry !== 'object' || entry === null) continue;
        const tool = entry as Record<string, unknown>;
        if (typeof tool.name !== 'string' || tool.name.trim().length === 0) continue;
        const schema =
          typeof tool.inputSchema === 'object' && tool.inputSchema !== null
            ? (tool.inputSchema as Record<string, unknown>)
            : { type: 'object', additionalProperties: true };
        tools.push({
          name: tool.name,
          description:
            typeof tool.description === 'string' ? tool.description.slice(0, 500) : '',
          input_schema: schema,
        });
      }
      const next = typeof result.nextCursor === 'string' ? result.nextCursor : undefined;
      if (!next) break;
      cursor = next;
    }
    return tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const result = this.asRecord(
      await this.rpc('tools/call', { name, arguments: args }, signal),
    );
    if (result.isError === true) {
      throw new Error('MCP tool returned an error result.');
    }
    return result;
  }

  private async notify(method: string, params: Record<string, unknown>): Promise<void> {
    await this.send({ jsonrpc: '2.0', method, params }, null);
  }

  private async rpc(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const id = this.nextId++;
    const response = await this.send({ jsonrpc: '2.0', id, method, params }, id, signal);
    if (response?.error) {
      throw new Error(
        `MCP ${method} failed (${response.error.code}): ${response.error.message}`,
      );
    }
    return response?.result ?? {};
  }

  private async send(
    body: Record<string, unknown>,
    expectedId: number | null,
    signal?: AbortSignal,
  ): Promise<JsonRpcResponse | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': this.protocolVersion,
      };
      if (this.sessionId) headers['mcp-session-id'] = this.sessionId;
      if (this.authToken) headers.authorization = `Bearer ${this.authToken}`;
      const response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        redirect: 'error',
        signal: controller.signal,
      });
      const session = response.headers.get('mcp-session-id');
      if (session) this.sessionId = session;
      if (!response.ok) {
        throw new Error(`MCP server returned HTTP ${response.status}.`);
      }
      if (expectedId === null) {
        await response.body?.cancel().catch(() => undefined);
        return null;
      }
      const text = await response.text();
      if (!text.trim()) return null;
      if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
        const parsed = parseSsePayload(text, expectedId);
        if (parsed) return parsed;
        throw new Error('MCP SSE response did not contain the matching JSON-RPC result.');
      }
      return JSON.parse(text) as JsonRpcResponse;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private asRecord(value: unknown): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
    return value as Record<string, unknown>;
  }
}
