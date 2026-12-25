import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { AuditLogger } from '../../core/audit/index.ts';
import {
  inspectSensitiveData,
  sensitiveDataError,
} from '../../core/privacy/index.ts';
import {
  EmbeddingService,
  cosineSimilarity,
} from '../../intelligence/memory/embedding-service.ts';
import type { MissionStore } from '../missions/mission-store.ts';
import type {
  ContextConsolidationOptions,
  MemoryCategory,
  MemoryAuthority,
  MemoryClass,
  ContextConsolidationResult,
  ContextEmbeddingStatus,
  ContextEntryRecord,
  ContextEntryVersionRecord,
  ContextMemoryAccess,
  ContextProjectionOptions,
  ContextProjectionResult,
  ContextRetrievalOptions,
  ContextRetrievalTraceEntry,
  ContextScope,
  ContextSelection,
  ContextServiceContext,
  ContextUpdateInput,
  ContextWriteInput,
  RetrievalStrategy,
} from './context-types.ts';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'our',
  'their', 'about', 'after', 'before', 'should', 'would', 'could', 'must',
  'will', 'have', 'has', 'are', 'was', 'were', 'not', 'but', 'all', 'any',
  'can', 'may', 'use', 'using', 'make', 'made', 'need', 'needs', 'owner',
]);

const SECRET_LIKE_PATTERNS = [
  /^Bearer\s+\S+/i,
  /sk-[A-Za-z0-9_-]{16,}/,
  /AIza[0-9A-Za-z_-]{20,}/,
  /gh[pousr]_[A-Za-z0-9]{20,}/,
  /-----BEGIN\s+[A-Z ]*PRIVATE KEY-----/,
  /(password|passphrase|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret)\s*[:=]\s*\S+/i,
];

const SCOPE_WEIGHT: Record<ContextScope, number> = {
  owner: 1.2,
  company: 1.15,
  business: 1.1,
  project: 1.0,
  conversation: 0.9,
  mission: 1.0,
  task: 0.95,
  research: 1.05,
  agent: 0.9,
  decision: 1.15,
  lesson: 1.1,
};

const DEFAULT_TTL_DAYS: Partial<Record<ContextScope, number>> = {
  conversation: 30,
  task: 30,
  research: 90,
  agent: 90,
  mission: 90,
  lesson: 180,
  project: 365,
  business: 365,
  company: 365,
  decision: 365,
};

const CONSOLIDATION_SCOPES = new Set<ContextScope>([
  'project',
  'mission',
  'task',
  'research',
  'agent',
  'decision',
  'lesson',
]);

const USER_SCOPES = new Set<ContextScope>(['owner', 'company', 'business', 'decision']);

function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function mergeContent(existing: string, incoming: string): string {
  const blocks = new Set(
    `${existing}\n\n${incoming}`
      .split(/\n\s*\n/)
      .map((block) => block.trim())
      .filter(Boolean),
  );
  return [...blocks].join('\n\n---\n\n').slice(0, 20_000);
}

const MEMORY_CLASS_BY_SCOPE: Record<ContextScope, MemoryClass> = {
  owner: 'owner',
  company: 'business',
  business: 'business',
  project: 'project',
  conversation: 'conversation',
  mission: 'mission',
  task: 'mission',
  research: 'research',
  agent: 'agent',
  decision: 'business',
  lesson: 'learning',
};

const MEMORY_ACCESS_SCOPES: Record<ContextMemoryAccess, Set<ContextScope> | null> = {
  none: new Set<ContextScope>(),
  task: new Set<ContextScope>(['task']),
  project: new Set<ContextScope>([
    'task',
    'project',
    'mission',
    'conversation',
    'lesson',
    'agent',
  ]),
  department: new Set<ContextScope>([
    'task',
    'project',
    'mission',
    'conversation',
    'lesson',
    'agent',
    'research',
    'decision',
    'business',
    'company',
  ]),
  company: new Set<ContextScope>([
    'task',
    'project',
    'mission',
    'conversation',
    'lesson',
    'agent',
    'research',
    'decision',
    'business',
    'company',
  ]),
  owner: null,
};

const AUTHORITY_SCORE: Record<MemoryAuthority, number> = {
  owner_confirmed: 1.8,
  experimentally_verified: 1.2,
  externally_sourced: 0.7,
  agent_observed: 0.2,
  unverified: 0,
};

const STRATEGY_WEIGHTS: Record<
  Exclude<RetrievalStrategy, 'auto'>,
  { lexical: number; semantic: number; recency: number }
> = {
  keyword: { lexical: 1.9, semantic: 0.15, recency: 0.5 },
  semantic: { lexical: 0.25, semantic: 1.9, recency: 0.5 },
  hybrid: { lexical: 1.0, semantic: 1.25, recency: 0.8 },
  recent: { lexical: 0.15, semantic: 0.15, recency: 2.2 },
};

export function memoryClassForScope(scope: ContextScope): MemoryClass {
  return MEMORY_CLASS_BY_SCOPE[scope] ?? 'project';
}

function resolveRetrievalStrategy(
  query: string,
  requested: RetrievalStrategy | undefined,
): Exclude<RetrievalStrategy, 'auto'> {
  if (requested && requested !== 'auto') return requested;
  const trimmed = query.trim();
  if (trimmed.length === 0) return 'recent';
  const queryTokens = tokens(trimmed);
  if (/^["'].+["']$/.test(trimmed) || queryTokens.length <= 2) return 'keyword';
  return 'hybrid';
}

function deriveAuthority(params: {
  actorType: string;
  verificationStatus: ContextEntryRecord['verification_status'];
  source: string;
  scope: ContextScope;
  tags: string[];
  requested?: MemoryAuthority;
}): MemoryAuthority {
  if (params.actorType !== 'owner') {
    return params.verificationStatus === 'uncertain' ? 'unverified' : 'agent_observed';
  }
  if (params.requested) return params.requested;
  const text = `${params.source} ${params.tags.join(' ')}`.toLowerCase();
  if (text.includes('experiment') || text.includes('benchmark')) {
    return 'experimentally_verified';
  }
  if (
    params.scope === 'research' ||
    params.source.startsWith('http') ||
    params.source.startsWith('research:')
  ) {
    return 'externally_sourced';
  }
  if (params.verificationStatus === 'confirmed') return 'owner_confirmed';
  if (params.verificationStatus === 'uncertain') return 'unverified';
  return 'agent_observed';
}

function entryVersion(
  entry: ContextEntryRecord,
  changedBy: string,
  changeType: ContextEntryVersionRecord['change_type'],
  changeReason: string | null,
): ContextEntryVersionRecord {
  return {
    entry_id: entry.entry_id,
    owner_id: entry.owner_id,
    version: entry.version,
    title: entry.title,
    content: entry.content,
    tags: entry.tags,
    sensitivity: entry.sensitivity,
    source: entry.source,
    source_reference: entry.source_reference,
    authority: entry.authority,
    confidence: entry.confidence,
    memory_category: entry.memory_category,
    verification_status: entry.verification_status,
    superseded_by: entry.superseded_by,
    expires_at: entry.expires_at,
    changed_by: changedBy,
    change_type: changeType,
    change_reason: changeReason,
    created_at: entry.updated_at,
  };
}

function defaultMemoryCategory(scope: ContextScope): MemoryCategory {
  if (scope === 'owner') return 'owner';
  if (scope === 'project' || scope === 'company') return 'project';
  if (scope === 'business' || scope === 'decision' || scope === 'research') {
    return 'business';
  }
  if (scope === 'conversation') return 'conversation';
  return 'operational';
}

const AGENT_WRITABLE_SCOPES = new Set<ContextScope>([
  'project',
  'mission',
  'task',
  'research',
  'agent',
  'lesson',
]);

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

function containsSecretLikeContent(value: string): boolean {
  return SECRET_LIKE_PATTERNS.some((pattern) => pattern.test(value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class ContextService {
  private readonly store: MissionStore;
  private readonly clock: () => Date;
  private readonly auditLogger: AuditLogger | null;
  private readonly embeddings: EmbeddingService;
  private readonly workspaceRoot: string | null;

  constructor(options: {
    store: MissionStore;
    clock?: () => Date;
    auditLogger?: AuditLogger | null;
    embeddings?: EmbeddingService;
    workspaceRoot?: string | null;
  }) {
    this.store = options.store;
    this.clock = options.clock ?? (() => new Date());
    this.auditLogger = options.auditLogger ?? null;
    this.embeddings = options.embeddings ?? new EmbeddingService();
    this.workspaceRoot = options.workspaceRoot ?? null;
  }

  remember(
    input: ContextWriteInput,
    ctx: ContextServiceContext,
  ):
    | {
        ok: true;
        entry: ContextEntryRecord;
        deduplicated?: boolean;
        conflicts_with?: string[];
      }
    | { ok: false; code: string; error: string } {
    const title = input.title?.trim();
    const content = input.content?.trim();
    if (!title || title.length < 2 || title.length > 200) {
      return {
        ok: false,
        code: 'INVALID_CONTEXT_TITLE',
        error: 'Context title must be 2-200 characters.',
      };
    }
    if (!content || content.length < 1 || content.length > 20_000) {
      return {
        ok: false,
        code: 'INVALID_CONTEXT_CONTENT',
        error: 'Context content must be 1-20,000 characters.',
      };
    }
    if (containsSecretLikeContent(content) || containsSecretLikeContent(title)) {
      return {
        ok: false,
        code: 'CONTEXT_SECRET_FORBIDDEN',
        error: 'Context entries may not contain credentials, API keys, or secret values.',
      };
    }
    const privacy = inspectSensitiveData(`${title}\n${content}`);
    if (privacy.blocked) {
      return {
        ok: false,
        code: 'CONTEXT_SENSITIVE_DATA_FORBIDDEN',
        error: sensitiveDataError(privacy.categories),
      };
    }

    const actorType = ctx.actor.type;
    const memoryCategory =
      input.memory_category ?? defaultMemoryCategory(input.scope);
    const verificationStatus =
      input.verification_status ??
      (actorType === 'owner' ? 'confirmed' : 'observed');
    if (actorType !== 'owner') {
      if (!AGENT_WRITABLE_SCOPES.has(input.scope)) {
        return {
          ok: false,
          code: 'CONTEXT_SCOPE_FORBIDDEN',
          error: `Actor "${ctx.actor.id}" may not write ${input.scope} context.`,
        };
      }
      if (!input.project_id) {
        return {
          ok: false,
          code: 'PROJECT_ISOLATION_REQUIRED',
          error: 'Non-owner context writes require an explicit project_id.',
        };
      }
      if (input.sensitivity === 'restricted') {
        return {
          ok: false,
          code: 'CONTEXT_SENSITIVITY_FORBIDDEN',
          error: 'Only the authenticated owner may write restricted context.',
        };
      }
      if (memoryCategory === 'owner' || memoryCategory === 'rules') {
        return {
          ok: false,
          code: 'OWNER_MEMORY_WRITE_FORBIDDEN',
          error: 'Only the authenticated owner may write owner or rules memory.',
        };
      }
      if (verificationStatus === 'confirmed') {
        return {
          ok: false,
          code: 'AGENT_CONFIRMATION_FORBIDDEN',
          error: 'Agent-written memory stays observed until the owner confirms it.',
        };
      }
    }

    if (
      input.authority &&
      actorType !== 'owner' &&
      input.authority !== 'agent_observed' &&
      input.authority !== 'unverified'
    ) {
      return {
        ok: false,
        code: 'AUTHORITY_FORBIDDEN',
        error: 'Only the owner may assert confirmed or externally authoritative memory.',
      };
    }
    const normalized = normalizeTitle(title);
    const existing = this.store
      .listContextEntries({
        ownerId: ctx.owner_id,
        scopes: [input.scope],
        projectId: input.project_id ?? null,
        limit: 100,
      })
      .filter((entry) => !entry.superseded_by);
    const duplicate = existing.find(
      (entry) =>
        normalizeTitle(entry.title) === normalized &&
        entry.content.trim() === content,
    );
    if (duplicate) {
      this.auditLogger?.logEvent({
        actor_type: actorType,
        actor_id: ctx.actor.id,
        event_type: 'context.deduplicated',
        resource_type: 'context',
        resource_id: duplicate.entry_id,
        action: 'context:write',
        outcome: 'success',
        correlation_id: ctx.correlation_id,
        metadata: { scope: duplicate.scope, project_id: duplicate.project_id },
      });
      return { ok: true, entry: duplicate, deduplicated: true };
    }
    const conflictsWith = existing
      .filter(
        (entry) =>
          normalizeTitle(entry.title) === normalized &&
          entry.content.trim() !== content,
      )
      .map((entry) => entry.entry_id)
      .slice(0, 10);
    const tags = Array.from(
      new Set([
        ...(input.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean),
        ...(conflictsWith.length > 0 ? ['possible-conflict'] : []),
      ]),
    ).slice(0, 20);
    const source = (input.source ?? `actor:${ctx.actor.id}`).slice(0, 200);
    const authority = deriveAuthority({
      actorType,
      verificationStatus,
      source,
      scope: input.scope,
      tags,
      requested: input.authority,
    });
    const nowIso = this.clock().toISOString();
    const entry: ContextEntryRecord = {
      entry_id: `ctx_${crypto.randomUUID()}`,
      owner_id: ctx.owner_id,
      scope: input.scope,
      project_id: input.project_id ?? null,
      mission_id: input.mission_id ?? null,
      conversation_id: input.conversation_id ?? null,
      agent_id: input.agent_id ?? null,
      title,
      content,
      tags,
      sensitivity: input.sensitivity ?? 'internal',
      source,
      source_reference: input.source_reference ?? null,
      authority,
      confidence: clamp(input.confidence ?? 0.5, 0, 1),
      memory_category: memoryCategory,
      verification_status: verificationStatus,
      superseded_by: input.superseded_by ?? null,
      expires_at: input.expires_at ?? null,
      version: 1,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const created = this.store.createContextEntry(entry);
    this.store.createContextEntryVersion(
      entryVersion(created, ctx.actor.id, 'created', null),
    );
    this.indexLocal(created);
    this.auditLogger?.logEvent({
      actor_type: actorType,
      actor_id: ctx.actor.id,
      event_type: 'context.remembered',
      resource_type: 'context',
      resource_id: created.entry_id,
      action: 'context:write',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        scope: created.scope,
        memory_category: created.memory_category,
        verification_status: created.verification_status,
        project_id: created.project_id,
        sensitivity: created.sensitivity,
      },
    });
    return {
      ok: true,
      entry: created,
      conflicts_with: conflictsWith.length > 0 ? conflictsWith : undefined,
    };
  }

  update(
    input: ContextUpdateInput,
    ctx: ContextServiceContext,
  ):
    | { ok: true; entry: ContextEntryRecord }
    | { ok: false; code: string; error: string } {
    const existing = this.store.getContextEntry(input.entry_id, ctx.owner_id);
    if (!existing) {
      return {
        ok: false,
        code: 'CONTEXT_NOT_FOUND',
        error: 'Context entry was not found.',
      };
    }
    const title = input.title?.trim();
    const content = input.content?.trim();
    if (title !== undefined && (title.length < 2 || title.length > 200)) {
      return {
        ok: false,
        code: 'INVALID_CONTEXT_TITLE',
        error: 'Context title must be 2-200 characters.',
      };
    }
    if (content !== undefined && (content.length < 1 || content.length > 20_000)) {
      return {
        ok: false,
        code: 'INVALID_CONTEXT_CONTENT',
        error: 'Context content must be 1-20,000 characters.',
      };
    }
    if (
      (title !== undefined && containsSecretLikeContent(title)) ||
      (content !== undefined && containsSecretLikeContent(content))
    ) {
      return {
        ok: false,
        code: 'CONTEXT_SECRET_FORBIDDEN',
        error: 'Context entries may not contain credentials, API keys, or secret values.',
      };
    }
    const privacy = inspectSensitiveData(`${title ?? ''}\n${content ?? ''}`);
    if (privacy.blocked) {
      return {
        ok: false,
        code: 'CONTEXT_SENSITIVE_DATA_FORBIDDEN',
        error: sensitiveDataError(privacy.categories),
      };
    }
    if (ctx.actor.type !== 'owner') {
      if (!AGENT_WRITABLE_SCOPES.has(existing.scope)) {
        return {
          ok: false,
          code: 'CONTEXT_SCOPE_FORBIDDEN',
          error: `Actor "${ctx.actor.id}" may not update ${existing.scope} context.`,
        };
      }
      if (!existing.project_id) {
        return {
          ok: false,
          code: 'PROJECT_ISOLATION_REQUIRED',
          error: 'Non-owner context updates require project-scoped context.',
        };
      }
      if (existing.memory_category === 'owner' || existing.memory_category === 'rules') {
        return {
          ok: false,
          code: 'OWNER_MEMORY_WRITE_FORBIDDEN',
          error: 'Only the authenticated owner may change owner or rules memory.',
        };
      }
      if (input.sensitivity === 'restricted' || existing.sensitivity === 'restricted') {
        return {
          ok: false,
          code: 'CONTEXT_SENSITIVITY_FORBIDDEN',
          error: 'Only the authenticated owner may write restricted context.',
        };
      }
      if (
        existing.verification_status === 'confirmed' ||
        existing.authority === 'owner_confirmed'
      ) {
        return {
          ok: false,
          code: 'OWNER_CONFIRMED_MEMORY_PROTECTED',
          error: 'Agent actors may not modify owner-confirmed memory.',
        };
      }
      if (
        input.memory_category === 'owner' ||
        input.memory_category === 'rules'
      ) {
        return {
          ok: false,
          code: 'OWNER_MEMORY_WRITE_FORBIDDEN',
          error: 'Only the authenticated owner may change owner or rules memory.',
        };
      }
      if (input.verification_status === 'confirmed') {
        return {
          ok: false,
          code: 'AGENT_CONFIRMATION_FORBIDDEN',
          error: 'Only the owner may confirm observed memory.',
        };
      }
      if (
        input.authority &&
        input.authority !== 'agent_observed' &&
        input.authority !== 'unverified'
      ) {
        return {
          ok: false,
          code: 'AUTHORITY_FORBIDDEN',
          error: 'Only the owner may assert confirmed or externally authoritative memory.',
        };
      }
    } else if (
      existing.verification_status === 'confirmed' &&
      input.expected_version === undefined
    ) {
      return {
        ok: false,
        code: 'VERSION_REQUIRED',
        error: 'Owner-confirmed memory updates require expected_version.',
      };
    }
    const nextVerificationStatus =
      input.verification_status ?? existing.verification_status;
    const nextAuthority =
      ctx.actor.type === 'owner'
        ? input.authority ??
          (input.verification_status === 'confirmed'
            ? 'owner_confirmed'
            : input.verification_status === 'uncertain'
              ? 'unverified'
              : undefined)
        : input.authority ??
          (nextVerificationStatus === 'uncertain' ? 'unverified' : 'agent_observed');
    const updated = this.store.updateContextEntry({
      entryId: input.entry_id,
      ownerId: ctx.owner_id,
      expectedVersion: input.expected_version,
      title,
      content,
      tags: input.tags,
      sensitivity: input.sensitivity,
      sourceReference: input.source_reference,
      authority: nextAuthority,
      confidence: input.confidence,
      memoryCategory: input.memory_category,
      verificationStatus: input.verification_status,
      supersededBy: input.superseded_by,
      expiresAt: input.expires_at,
      updatedAt: this.clock().toISOString(),
    });
    if (!updated) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Context entry not found or version changed.',
      };
    }
    this.store.createContextEntryVersion(
      entryVersion(
        updated,
        ctx.actor.id,
        input.superseded_by ? 'archived' : 'updated',
        input.superseded_by ? 'Superseded by owner or consolidation.' : null,
      ),
    );
    this.indexLocal(updated);
    this.auditLogger?.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'context.updated',
      resource_type: 'context',
      resource_id: updated.entry_id,
      action: 'context:update',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        scope: updated.scope,
        project_id: updated.project_id,
        sensitivity: updated.sensitivity,
      },
    });
    return { ok: true, entry: updated };
  }

  retrieve(
    ctx: ContextServiceContext,
    options: ContextRetrievalOptions,
  ): ContextSelection {
    const startedAt = Date.now();
    const strategy = resolveRetrievalStrategy(options.query, options.strategy);
    const candidates = this.loadCandidates(ctx, options, strategy);
    const queryVector = this.embeddings.embedSyncLocal(options.query);
    const embeddings = this.loadEmbeddingMap(
      ctx.owner_id,
      this.embeddings.local_model_id,
      candidates,
    );
    const selection = this.selectFromCandidates({
      ctx,
      options,
      candidates,
      queryVector,
      embeddings,
      embeddingModel: this.embeddings.local_model_id,
      semantic: strategy === 'semantic' || strategy === 'hybrid',
      strategy,
    });
    this.auditRetrieval(ctx, options, selection, Date.now() - startedAt);
    return selection;
  }

  async retrieveSemantic(
    ctx: ContextServiceContext,
    options: ContextRetrievalOptions,
    signal?: AbortSignal,
  ): Promise<ContextSelection> {
    if (!this.embeddings.remote_configured) {
      return this.retrieve(ctx, options);
    }
    const startedAt = Date.now();
    const strategy = resolveRetrievalStrategy(options.query, options.strategy);
    const candidates = this.loadCandidates(ctx, options, strategy);
    const embeddings = this.loadEmbeddingMap(
      ctx.owner_id,
      this.embeddings.active_model_id,
      candidates,
    );
    if (embeddings.size === 0) {
      return this.retrieve(ctx, options);
    }
    try {
      const [queryVector] = await this.embeddings.embed([options.query], signal);
      if (!queryVector || queryVector.length === 0) {
        return this.retrieve(ctx, options);
      }
      const selection = this.selectFromCandidates({
        ctx,
        options,
        candidates,
        queryVector,
        embeddings,
        embeddingModel: this.embeddings.active_model_id,
        semantic: strategy === 'semantic' || strategy === 'hybrid',
        strategy,
      });
      this.auditRetrieval(ctx, options, selection, Date.now() - startedAt);
      return selection;
    } catch {
      return this.retrieve(ctx, options);
    }
  }

  async reindex(
    ctx: ContextServiceContext,
    signal?: AbortSignal,
  ): Promise<{ model_id: string; indexed: number; dimensions: number }> {
    const entries = this.store.listContextEntries({
      ownerId: ctx.owner_id,
      includeRestricted: ctx.actor.type === 'owner',
      limit: 500,
    });
    if (!this.embeddings.remote_configured) {
      for (const entry of entries) this.indexLocal(entry);
      return {
        model_id: this.embeddings.local_model_id,
        indexed: entries.length,
        dimensions: this.embeddings.local_dimensions,
      };
    }
    let indexed = 0;
    for (let offset = 0; offset < entries.length; offset += 16) {
      const batch = entries.slice(offset, offset + 16);
      const vectors = await this.embeddings.embed(
        batch.map((entry) => `${entry.title}\n${entry.content}`),
        signal,
      );
      for (let index = 0; index < batch.length; index += 1) {
        const entry = batch[index];
        const vector = vectors[index];
        if (!vector || vector.length === 0) continue;
        this.store.upsertContextEmbedding({
          entry_id: entry.entry_id,
          owner_id: entry.owner_id,
          model_id: this.embeddings.active_model_id,
          dimensions: vector.length,
          vector,
          content_hash: this.embeddings.contentHash(`${entry.title}\n${entry.content}`),
          created_at: entry.created_at,
          updated_at: this.clock().toISOString(),
        });
        indexed += 1;
      }
    }
    this.auditLogger?.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'context.reindexed',
      resource_type: 'context',
      resource_id: 'context_embeddings',
      action: 'context:reindex',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        model_id: this.embeddings.active_model_id,
        indexed,
        dimensions: this.embeddings.active_dimensions,
      },
    });
    return {
      model_id: this.embeddings.active_model_id,
      indexed,
      dimensions: this.embeddings.active_dimensions,
    };
  }

  embeddingStatus(ownerId: string): ContextEmbeddingStatus {
    const totalEntries = this.store.listContextEntries({
      ownerId,
      includeRestricted: true,
      limit: 500,
    }).length;
    return {
      active_model: this.embeddings.active_model_id,
      local_model: this.embeddings.local_model_id,
      dimensions: this.embeddings.active_dimensions,
      remote_configured: this.embeddings.remote_configured,
      indexed_entries: this.store.countContextEmbeddings(
        ownerId,
        this.embeddings.active_model_id,
      ),
      total_entries: totalEntries,
    };
  }

  consolidate(
    ctx: ContextServiceContext,
    options: ContextConsolidationOptions = {},
  ): ContextConsolidationResult {
    this.assertOwnerMemoryAction(ctx, 'consolidate context memory');
    const nowIso = options.now ?? this.clock().toISOString();
    const nowMs = Date.parse(nowIso);
    if (!Number.isFinite(nowMs)) {
      throw new Error('Consolidation time must be a valid ISO timestamp.');
    }
    const dryRun = options.dry_run === true;
    const ttlDays = { ...DEFAULT_TTL_DAYS, ...(options.ttl_days ?? {}) };
    const entries = this.store.listContextEntries({
      ownerId: ctx.owner_id,
      includeRestricted: true,
      limit: 500,
    });
    let expired = 0;
    let merged = 0;
    let duplicateGroups = 0;
    const active: ContextEntryRecord[] = [];

    const expire = (entry: ContextEntryRecord, reason: string): void => {
      expired += 1;
      if (dryRun) return;
      const updated = this.store.updateContextEntry({
        entryId: entry.entry_id,
        ownerId: ctx.owner_id,
        tags: Array.from(new Set([...entry.tags, reason])),
        expiresAt: nowIso,
        updatedAt: nowIso,
      });
      if (updated) {
        this.store.createContextEntryVersion(
          entryVersion(updated, ctx.actor.id, 'consolidated', `Expired by consolidation: ${reason}.`),
        );
        this.indexLocal(updated);
      }
    };

    for (const entry of entries) {
      if (entry.superseded_by) {
        continue;
      }
      if (entry.expires_at && entry.expires_at <= nowIso) {
        expired += 1;
        continue;
      }
      const ttl = ttlDays[entry.scope];
      if (ttl !== undefined && !entry.expires_at) {
        const createdAt = Date.parse(entry.created_at);
        if (Number.isFinite(createdAt) && createdAt + ttl * 86_400_000 <= nowMs) {
          expire(entry, 'ttl_expired');
          continue;
        }
      }
      active.push(entry);
    }

    const groups = new Map<string, ContextEntryRecord[]>();
    for (const entry of active) {
      if (!CONSOLIDATION_SCOPES.has(entry.scope)) continue;
      const key = [
        entry.scope,
        entry.project_id ?? '',
        entry.mission_id ?? '',
        entry.agent_id ?? '',
        normalizeTitle(entry.title),
      ].join('|');
      const group = groups.get(key) ?? [];
      group.push(entry);
      groups.set(key, group);
    }

    for (const group of groups.values()) {
      if (group.length < 2) continue;
      duplicateGroups += 1;
      group.sort(
        (left, right) =>
          left.created_at.localeCompare(right.created_at) ||
          left.entry_id.localeCompare(right.entry_id),
      );
      const canonical = group[0]!;
      let content = canonical.content;
      let confidence = canonical.confidence;
      const tags = new Set(canonical.tags);
      let expiresAt = canonical.expires_at;
      for (const duplicate of group.slice(1)) {
        content = mergeContent(content, duplicate.content);
        confidence = Math.max(confidence, duplicate.confidence);
        for (const tag of duplicate.tags) tags.add(tag);
        if (expiresAt === null || duplicate.expires_at === null) {
          expiresAt = null;
        } else if (duplicate.expires_at > expiresAt) {
          expiresAt = duplicate.expires_at;
        }
      }
      tags.add('consolidated');
      merged += group.length - 1;
      if (dryRun) continue;
      const updated = this.store.updateContextEntry({
        entryId: canonical.entry_id,
        ownerId: ctx.owner_id,
        content,
        tags: [...tags],
        confidence,
        expiresAt,
        updatedAt: nowIso,
      });
      if (updated) {
        this.store.createContextEntryVersion(
          entryVersion(updated, ctx.actor.id, 'consolidated', 'Merged duplicate memory.'),
        );
        this.indexLocal(updated);
      }
      for (const duplicate of group.slice(1)) {
        const consolidated = this.store.updateContextEntry({
          entryId: duplicate.entry_id,
          ownerId: ctx.owner_id,
          tags: Array.from(new Set([...duplicate.tags, 'consolidated'])),
          expiresAt: nowIso,
          updatedAt: nowIso,
        });
        if (consolidated) {
          this.store.createContextEntryVersion(
            entryVersion(
              consolidated,
              ctx.actor.id,
              'consolidated',
              'Merged into a canonical memory entry.',
            ),
          );
        }
      }
    }

    const result: ContextConsolidationResult = {
      scanned: entries.length,
      expired,
      merged,
      duplicate_groups: duplicateGroups,
      retained: Math.max(0, entries.length - expired - merged),
      consolidated_at: nowIso,
      dry_run: dryRun,
    };
    if (!dryRun) {
      this.auditLogger?.logEvent({
        actor_type: ctx.actor.type,
        actor_id: ctx.actor.id,
        event_type: 'context.consolidated',
        resource_type: 'context',
        resource_id: 'context_memory',
        action: 'context:consolidate',
        outcome: 'success',
        correlation_id: ctx.correlation_id,
        metadata: { ...result },
      });
    }
    return result;
  }

  projectMemory(
    ctx: ContextServiceContext,
    options: ContextProjectionOptions = {},
  ): ContextProjectionResult {
    this.assertOwnerMemoryAction(ctx, 'project context memory');
    const workspaceRoot = options.workspace_root ?? this.workspaceRoot;
    if (!workspaceRoot) {
      throw new Error('A workspace root is required to project memory files.');
    }
    const root = path.resolve(workspaceRoot);
    fs.mkdirSync(root, { recursive: true });
    const nowIso = this.clock().toISOString();
    const entries = this.store.listContextEntries({
      ownerId: ctx.owner_id,
      includeRestricted: true,
      limit: 500,
    });
    const usable = entries.filter((entry) => {
      if (entry.expires_at && entry.expires_at <= nowIso) return false;
      if (entry.sensitivity === 'restricted') return false;
      const text = `${entry.title}\n${entry.content}`;
      if (containsSecretLikeContent(text)) return false;
      return !inspectSensitiveData(text).blocked;
    });
    const userEntries = usable
      .filter((entry) => USER_SCOPES.has(entry.scope))
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at));
    const memoryEntries = usable
      .filter((entry) => !USER_SCOPES.has(entry.scope))
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at));
    const memoryPath = path.join(root, 'MEMORY.md');
    const userPath = path.join(root, 'USER.md');
    this.writeProjectionFile(
      memoryPath,
      this.renderProjection(
        'TEJAURA MEMORY',
        'Operational facts, decisions, research, agent lessons, and project context.',
        memoryEntries,
        nowIso,
      ),
    );
    this.writeProjectionFile(
      userPath,
      this.renderProjection(
        'TEJAURA USER',
        'Owner, company, business, and decision context.',
        userEntries,
        nowIso,
      ),
    );
    const result: ContextProjectionResult = {
      memory_path: memoryPath,
      user_path: userPath,
      memory_entries: memoryEntries.length,
      user_entries: userEntries.length,
      skipped_entries: entries.length - usable.length,
      generated_at: nowIso,
    };
    this.auditLogger?.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'context.projected',
      resource_type: 'context',
      resource_id: 'context_memory',
      action: 'context:project',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: { ...result },
    });
    return result;
  }

  private assertOwnerMemoryAction(ctx: ContextServiceContext, action: string): void {
    if (ctx.actor.type !== 'owner' || ctx.actor.trusted_authenticated !== true) {
      throw new Error(`Only an authenticated owner may ${action}.`);
    }
    if (ctx.actor.id !== ctx.owner_id) {
      throw new Error('Owner context mismatch for a memory operation.');
    }
  }

  private renderProjection(
    title: string,
    description: string,
    entries: ContextEntryRecord[],
    generatedAt: string,
  ): string {
    const lines = [
      `# ${title}`,
      '',
      `Generated from the TEJAURA context database at ${generatedAt}.`,
      'This file is one-way output. Edit the database, not this file.',
      '',
      description,
      '',
    ];
    if (entries.length === 0) {
      lines.push('_No entries._', '');
    }
    for (const entry of entries) {
      lines.push(`## ${entry.title}`, '');
      lines.push(
        `- Scope: \`${entry.scope}\`${entry.project_id ? ` · Project: \`${entry.project_id}\`` : ''}`,
      );
      if (entry.tags.length > 0) lines.push(`- Tags: ${entry.tags.join(', ')}`);
      lines.push('', entry.content, '');
    }
    return lines.join('\n').slice(0, 200_000);
  }

  private writeProjectionFile(filePath: string, content: string): void {
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, content, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempPath, filePath);
    fs.chmodSync(filePath, 0o600);
  }

  private loadCandidates(
    ctx: ContextServiceContext,
    options: ContextRetrievalOptions,
    strategy: Exclude<RetrievalStrategy, 'auto'>,
  ): ContextEntryRecord[] {
    const base = {
      ownerId: ctx.owner_id,
      scopes: options.scopes,
      categories: options.categories,
      authorities: options.authorities,
      projectId: options.project_id,
      missionId: options.mission_id,
      conversationId: options.conversation_id,
      agentId: options.agent_id,
      includeRestricted: options.include_restricted === true && ctx.actor.type === 'owner',
      limit: 300,
    };
    const recent = () => this.store.listContextEntries(base);
    if (strategy === 'keyword' && options.query.trim()) {
      try {
        const matches = this.store.searchContextEntriesFts({
          ...base,
          query: options.query,
        });
        if (matches.length > 0) return matches;
      } catch {
        // Older databases without the FTS table fall back to LIKE candidates.
      }
      return recent();
    }
    if (strategy === 'hybrid' && options.query.trim()) {
      const merged = new Map<string, ContextEntryRecord>();
      try {
        for (const entry of this.store.searchContextEntriesFts({
          ...base,
          query: options.query,
        })) {
          merged.set(entry.entry_id, entry);
        }
      } catch {
        // Lexical candidates below still provide a usable hybrid fallback.
      }
      for (const entry of recent()) merged.set(entry.entry_id, entry);
      return [...merged.values()];
    }
    return recent();
  }

  private loadEmbeddingMap(
    ownerId: string,
    modelId: string,
    candidates: ContextEntryRecord[],
  ): Map<string, number[]> {
    const rows = this.store.listContextEmbeddings({
      ownerId,
      modelId,
      entryIds: candidates.map((entry) => entry.entry_id),
    });
    return new Map(rows.map((row) => [row.entry_id, row.vector]));
  }

  private selectFromCandidates(params: {
    ctx: ContextServiceContext;
    options: ContextRetrievalOptions;
    candidates: ContextEntryRecord[];
    queryVector: number[];
    embeddings: Map<string, number[]>;
    embeddingModel: string;
    semantic: boolean;
    strategy: Exclude<RetrievalStrategy, 'auto'>;
  }): ContextSelection {
    const { ctx, options, candidates, queryVector, embeddings, strategy } = params;
    const now = this.clock();
    const nowIso = now.toISOString();
    const queryTokens = tokens(options.query);
    const queryTokenSet = new Set(queryTokens);
    const phrase = options.query.trim().toLowerCase().replace(/^["']|["']$/g, '');
    const memoryAccess =
      ctx.actor.type === 'owner' ? null : ctx.memory_access ?? 'project';
    const accessScopes = memoryAccess ? MEMORY_ACCESS_SCOPES[memoryAccess] : null;
    const excluded: Array<{ entry_id: string; reason: string }> = [];
    const traceById = new Map<string, ContextRetrievalTraceEntry>();
    const scored: Array<{
      entry: ContextEntryRecord;
      score: number;
      trace: ContextRetrievalTraceEntry;
    }> = [];

    const traceEntry = (
      entry: ContextEntryRecord,
      values: {
        lexical_score?: number;
        semantic_score?: number;
        authority_score?: number;
        recency_score?: number;
        final_score?: number;
        freshness_days?: number | null;
      },
      selected = false,
      excludedReason: string | null = null,
    ): ContextRetrievalTraceEntry => ({
      entry_id: entry.entry_id,
      title: entry.title,
      scope: entry.scope,
      memory_category: entry.memory_category,
      memory_class: memoryClassForScope(entry.scope),
      authority: entry.authority,
      verification_status: entry.verification_status,
      source: entry.source,
      source_reference: entry.source_reference,
      confidence: entry.confidence,
      freshness_days: values.freshness_days ?? null,
      lexical_score: values.lexical_score ?? 0,
      semantic_score: values.semantic_score ?? 0,
      authority_score: values.authority_score ?? 0,
      recency_score: values.recency_score ?? 0,
      final_score: values.final_score ?? 0,
      selected,
      excluded_reason: excludedReason,
    });

    for (const entry of candidates) {
      const recencyMs = Date.parse(entry.updated_at);
      const ageMs = Number.isFinite(recencyMs)
        ? Math.max(0, now.getTime() - recencyMs)
        : Number.POSITIVE_INFINITY;
      const ageDays = Number.isFinite(ageMs) ? ageMs / (24 * 60 * 60 * 1000) : null;
      const skip = (reason: string): void => {
        excluded.push({ entry_id: entry.entry_id, reason });
        traceById.set(
          entry.entry_id,
          traceEntry(entry, { freshness_days: ageDays }, false, reason),
        );
      };

      if (entry.superseded_by) {
        skip('superseded');
        continue;
      }
      if (entry.expires_at && entry.expires_at <= nowIso) {
        skip('expired');
        continue;
      }
      if (ctx.actor.type !== 'owner' && entry.sensitivity === 'restricted') {
        skip('restricted');
        continue;
      }
      if (accessScopes && !accessScopes.has(entry.scope)) {
        skip('memory_access');
        continue;
      }
      if (
        ctx.actor.type !== 'owner' &&
        entry.project_id &&
        !options.project_id
      ) {
        skip('project_scope_required');
        continue;
      }
      if (
        options.project_id &&
        entry.project_id &&
        entry.project_id !== options.project_id
      ) {
        skip('project_isolation');
        continue;
      }
      if (
        ctx.actor.type !== 'owner' &&
        entry.sensitivity === 'confidential' &&
        entry.project_id !== options.project_id
      ) {
        skip('confidential_scope');
        continue;
      }
      if (options.authorities && !options.authorities.includes(entry.authority)) {
        skip('authority_filter');
        continue;
      }
      if (
        options.min_confidence !== undefined &&
        entry.confidence < options.min_confidence
      ) {
        skip('confidence_filter');
        continue;
      }
      if (
        options.fresh_within_days !== undefined &&
        (ageDays === null || ageDays > options.fresh_within_days)
      ) {
        skip('freshness_filter');
        continue;
      }

      const titleTokens = new Set(tokens(entry.title));
      const tagTokens = new Set(entry.tags.flatMap(tokens));
      const contentTokens = new Set(tokens(entry.content));
      let lexicalScore = 0;
      for (const token of queryTokenSet) {
        if (titleTokens.has(token)) lexicalScore += 3;
        if (tagTokens.has(token)) lexicalScore += 4;
        if (contentTokens.has(token)) lexicalScore += 1;
      }
      if (phrase.length >= 2) {
        const haystack = `${entry.title}\n${entry.content}`.toLowerCase();
        if (haystack.includes(phrase)) lexicalScore += 5;
        if (entry.tags.some((tag) => tag.toLowerCase() === phrase)) lexicalScore += 4;
      }
      const entryVector = embeddings.get(entry.entry_id);
      const semanticScore =
        queryVector.length > 0 && entryVector
          ? Math.max(0, cosineSimilarity(queryVector, entryVector))
          : 0;
      const recencyScore = Number.isFinite(ageMs)
        ? Math.max(0, 1 - ageMs / (365 * 24 * 60 * 60 * 1000)) * 1.5
        : 0;
      const authorityScore =
        AUTHORITY_SCORE[entry.authority] +
        (entry.verification_status === 'confirmed' ? 0.5 : 0);
      const weights = STRATEGY_WEIGHTS[strategy];
      const score =
        lexicalScore * weights.lexical +
        semanticScore * 6 * weights.semantic +
        recencyScore * weights.recency +
        authorityScore +
        entry.confidence +
        (SCOPE_WEIGHT[entry.scope] ?? 1) +
        (queryTokens.length === 0 ? 0.5 : 0);

      const lowRelevance =
        queryTokens.length > 0 &&
        entry.scope !== 'owner' &&
        ((strategy === 'keyword' && lexicalScore === 0) ||
          (strategy === 'semantic' && semanticScore < 0.12) ||
          (strategy === 'hybrid' && lexicalScore === 0 && semanticScore < 0.12));
      if (lowRelevance) {
        const trace = traceEntry(
          entry,
          {
            lexical_score: lexicalScore,
            semantic_score: semanticScore,
            authority_score: authorityScore,
            recency_score: recencyScore,
            final_score: score,
            freshness_days: ageDays,
          },
          false,
          'low_relevance',
        );
        excluded.push({ entry_id: entry.entry_id, reason: 'low_relevance' });
        traceById.set(entry.entry_id, trace);
        continue;
      }

      const trace = traceEntry(
        entry,
        {
          lexical_score: lexicalScore,
          semantic_score: semanticScore,
          authority_score: authorityScore,
          recency_score: recencyScore,
          final_score: score,
          freshness_days: ageDays,
        },
      );
      traceById.set(entry.entry_id, trace);
      scored.push({ entry, score, trace });
    }

    scored.sort((a, b) => b.score - a.score);
    const limit = Math.min(Math.max(options.limit ?? 8, 1), 30);
    const maxChars = Math.min(Math.max(options.max_chars ?? 8_000, 200), 40_000);
    const selected: ContextEntryRecord[] = [];
    let totalChars = 0;
    let truncated = false;

    for (const item of scored) {
      if (selected.length >= limit) {
        excluded.push({ entry_id: item.entry.entry_id, reason: 'limit' });
        item.trace.excluded_reason = 'limit';
        truncated = true;
        continue;
      }
      if (totalChars + item.entry.content.length > maxChars) {
        excluded.push({ entry_id: item.entry.entry_id, reason: 'char_budget' });
        item.trace.excluded_reason = 'char_budget';
        truncated = true;
        continue;
      }
      selected.push(item.entry);
      item.trace.selected = true;
      totalChars += item.entry.content.length;
    }

    const traceEntries = [...traceById.values()]
      .sort((left, right) => right.final_score - left.final_score)
      .slice(0, 100);
    return {
      entries: selected,
      total_chars: totalChars,
      truncated,
      excluded,
      embedding_model: params.embeddingModel,
      semantic: params.semantic,
      strategy,
      trace: {
        query: options.query,
        strategy,
        candidate_count: candidates.length,
        selected_count: selected.length,
        entries: traceEntries,
      },
    };
  }

  private auditRetrieval(
    ctx: ContextServiceContext,
    options: ContextRetrievalOptions,
    selection: ContextSelection,
    durationMs?: number,
  ): void {
    this.auditLogger?.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'context.retrieved',
      resource_type: 'context',
      resource_id: 'context_memory',
      action: 'context:read',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: {
        query: options.query.slice(0, 300),
        strategy: selection.strategy,
        candidate_count: selection.trace?.candidate_count ?? 0,
        selected_count: selection.entries.length,
        duration_ms: durationMs ?? null,
        selected_entry_ids: selection.entries.map((entry) => entry.entry_id),
        project_id: options.project_id ?? null,
        memory_access:
          ctx.actor.type === 'owner' ? 'owner' : ctx.memory_access ?? 'project',
      },
    });
  }

  private indexLocal(entry: ContextEntryRecord): void {
    const text = `${entry.title}\n${entry.content}`;
    const vector = this.embeddings.embedSyncLocal(text);
    this.store.upsertContextEmbedding({
      entry_id: entry.entry_id,
      owner_id: entry.owner_id,
      model_id: this.embeddings.local_model_id,
      dimensions: vector.length,
      vector,
      content_hash: this.embeddings.contentHash(text),
      created_at: entry.created_at,
      updated_at: this.clock().toISOString(),
    });
  }

  getEntry(entryId: string, ownerId: string): ContextEntryRecord | null {
    return this.store.getContextEntry(entryId, ownerId);
  }

  archive(
    ctx: ContextServiceContext,
    entryId: string,
    expectedVersion?: number,
  ):
    | { ok: true; entry: ContextEntryRecord }
    | { ok: false; code: string; error: string } {
    if (ctx.actor.type !== 'owner') {
      return {
        ok: false,
        code: 'OWNER_ONLY',
        error: 'Only the owner can archive memory.',
      };
    }
    this.assertOwnerMemoryAction(ctx, 'archive memory');
    const updated = this.store.updateContextEntry({
      entryId,
      ownerId: ctx.owner_id,
      expectedVersion,
      supersededBy: `owner_archived:${this.clock().toISOString()}`,
      updatedAt: this.clock().toISOString(),
    });
    if (!updated) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        error: 'Memory entry not found or version changed.',
      };
    }
    this.store.createContextEntryVersion(
      entryVersion(updated, ctx.actor.id, 'archived', 'Archived by owner.'),
    );
    this.auditLogger?.logEvent({
      actor_type: ctx.actor.type,
      actor_id: ctx.actor.id,
      event_type: 'context.archived',
      resource_type: 'context',
      resource_id: entryId,
      action: 'context:archive',
      outcome: 'success',
      correlation_id: ctx.correlation_id,
      metadata: { superseded_by: updated.superseded_by },
    });
    return { ok: true, entry: updated };
  }

  history(ownerId: string, entryId: string, limit = 50): ContextEntryVersionRecord[] {
    return this.store.listContextEntryVersions({ entryId, ownerId, limit });
  }

  list(
    ownerId: string,
    options?: {
      scopes?: ContextScope[];
      categories?: MemoryCategory[];
      verificationStatuses?: ContextEntryRecord['verification_status'][];
      authorities?: ContextEntryRecord['authority'][];
      query?: string;
      projectId?: string | null;
      limit?: number;
    },
  ): ContextEntryRecord[] {
    return this.store.listContextEntries({
      ownerId,
      scopes: options?.scopes,
      categories: options?.categories,
      verificationStatuses: options?.verificationStatuses,
      authorities: options?.authorities,
      query: options?.query,
      projectId: options?.projectId,
      includeRestricted: true,
      limit: options?.limit ?? 100,
    });
  }
}
