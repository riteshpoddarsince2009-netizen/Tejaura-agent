import type {
  DomainPackManifest,
  DomainPackTool,
} from './domain-types.ts';
import type { ToolExecutor, ToolRecord, ToolStore } from '../tools/tool-types.ts';

const POLICY_ACTION_BY_SCOPE: Record<string, string> = {
  'fs:read:workspace': 'workspace:read',
  'content:read': 'content:read',
  'content:draft': 'content:draft',
  'content:publish': 'content:publish',
  'research:read': 'research:read',
  'research:fetch': 'research:fetch',
  'support:read': 'support:read',
  'support:draft': 'support:draft',
  'analytics:read': 'analytics:read',
  'strategy:read': 'strategy:read',
  'security:scan': 'security:scan',
};

const EMPTY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {},
} as const;

const TOOL_SCHEMAS: Record<string, Record<string, unknown>> = {
  'content.read': EMPTY_SCHEMA,
  'analytics.read': EMPTY_SCHEMA,
  'strategy.read': EMPTY_SCHEMA,
  'content.draft': {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'body'],
    properties: {
      title: { type: 'string', minLength: 2, maxLength: 120 },
      body: { type: 'string', minLength: 2, maxLength: 20_000 },
      channel_id: { type: 'string', maxLength: 128 },
      product_id: { type: 'string', maxLength: 128 },
      content_class: { type: 'string', maxLength: 64 },
      scheduled_for: { type: 'string', maxLength: 64 },
    },
  },
  'content.publish': {
    type: 'object',
    additionalProperties: false,
    required: ['content_id'],
    properties: { content_id: { type: 'string', minLength: 3, maxLength: 128 } },
  },
  'research.read': {
    type: 'object',
    additionalProperties: false,
    properties: {
      claim: { type: 'string', maxLength: 500 },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
    },
  },
  'research.fetch': {
    type: 'object',
    additionalProperties: false,
    required: ['url'],
    properties: {
      url: { type: 'string', minLength: 8, maxLength: 2_000 },
      claim: { type: 'string', maxLength: 500 },
      project_id: { type: 'string', maxLength: 128 },
    },
  },
  'support.read': {
    type: 'object',
    additionalProperties: false,
    properties: {
      status: {
        type: 'string',
        enum: ['open', 'pending_approval', 'resolved', 'escalated', 'closed'],
      },
    },
  },
  'support.draft': {
    type: 'object',
    additionalProperties: false,
    required: ['thread_id'],
    properties: { thread_id: { type: 'string', minLength: 3, maxLength: 128 } },
  },
};

export interface DomainPackToolRuntimeOptions {
  toolStore: ToolStore;
  registerExecutor: (name: string, executor: ToolExecutor) => void;
  executors?: Record<string, ToolExecutor>;
  clock?: () => Date;
}

export function policyActionForPackScope(scope: string): string {
  return POLICY_ACTION_BY_SCOPE[scope] ?? scope;
}

export function packToolRecord(
  pack: DomainPackManifest,
  tool: DomainPackTool,
  nowIso: string,
): ToolRecord {
  const policyAction = policyActionForPackScope(tool.permission_scope);
  const policyRequiresApproval = pack.policies.some(
    (policy) => policy.action === policyAction && policy.requires_approval,
  );
  return {
    tool_id: `pack_${pack.id}_${tool.tool_id}`,
    name: tool.tool_id,
    description: `${pack.name} pack capability: ${tool.tool_id}.`,
    risk_level: tool.risk_level,
    permission_scope: tool.permission_scope,
    policy_action: policyAction,
    environment: 'local',
    input_schema: TOOL_SCHEMAS[tool.tool_id] ?? {
      type: 'object',
      additionalProperties: true,
      properties: {},
    },
    destructive: false,
    requires_approval:
      tool.risk_level === 'high' ||
      policyRequiresApproval ||
      policyAction === 'research:fetch',
    enabled: true,
    allowed_agent_ids: [],
    created_at: nowIso,
    updated_at: nowIso,
  };
}

export class DomainPackToolRuntime {
  private readonly toolStore: ToolStore;
  private readonly registerExecutor: (name: string, executor: ToolExecutor) => void;
  private readonly executors: Record<string, ToolExecutor>;
  private readonly clock: () => Date;

  constructor(options: DomainPackToolRuntimeOptions) {
    this.toolStore = options.toolStore;
    this.registerExecutor = options.registerExecutor;
    this.executors = options.executors ?? {};
    this.clock = options.clock ?? (() => new Date());
  }

  registerPack(pack: DomainPackManifest): void {
    const now = this.clock().toISOString();
    for (const tool of pack.tools) {
      const record = packToolRecord(pack, tool, now);
      const existing = this.toolStore.getTool(record.name);
      if (existing && existing.tool_id !== record.tool_id) {
        const error = new Error(
          `Pack tool "${tool.tool_id}" conflicts with an existing tool.`,
        ) as Error & { code?: string };
        error.code = 'PACK_TOOL_CONFLICT';
        throw error;
      }
      this.toolStore.upsert(record);
      const executor = this.executors[tool.tool_id];
      if (executor) this.registerExecutor(tool.tool_id, executor);
    }
  }
}
