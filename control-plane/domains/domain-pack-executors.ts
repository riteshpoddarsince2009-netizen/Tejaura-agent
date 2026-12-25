import type { PolicyActor } from '../../core/policy/index.ts';
import type { BusinessService } from '../business/business-service.ts';
import type { MetricService } from '../operations/metric-service.ts';
import type { PublishingService } from '../publishing/publishing-service.ts';
import type { ResearchService } from '../research/research-service.ts';
import type { SupportService } from '../support/support-service.ts';
import type { ToolExecutor } from '../tools/tool-types.ts';

export interface DomainPackExecutorServices {
  publishing: Pick<PublishingService, 'listContent' | 'createDraft' | 'publish'>;
  support: Pick<SupportService, 'listThreads' | 'draftReply'>;
  research: Pick<ResearchService, 'listSources' | 'listEvidence' | 'research'>;
  metrics: Pick<MetricService, 'summary'>;
  business: Pick<BusinessService, 'getApprovedBrief'>;
}

type ServiceActor = {
  id: string;
  type: 'owner' | 'agent' | 'system' | 'adapter';
};

function serviceActor(actor: PolicyActor): ServiceActor {
  return {
    id: actor.id,
    type: actor.type,
  };
}

function fail(code: string, message: string): never {
  const error = new Error(message) as Error & { code: string };
  error.code = code;
  throw error;
}

function unwrap<T>(
  result: { ok: true; data: T } | { ok: false; code: string; error: string },
): T {
  if (!result.ok) fail(result.code, result.error);
  return result.data;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function createDomainPackExecutors(
  services: DomainPackExecutorServices,
): Record<string, ToolExecutor> {
  return {
    'content.read': {
      async execute(_args, context) {
        return { content: services.publishing.listContent(context.request.owner_id) };
      },
    },
    'content.draft': {
      async execute(args, context) {
        const data = unwrap(
          services.publishing.createDraft(
            {
              actor: serviceActor(context.request.actor),
              owner_id: context.request.owner_id,
              correlation_id: context.request.correlation_id,
            },
            {
              title: String(args.title ?? ''),
              body: String(args.body ?? ''),
              channel_id: optionalText(args.channel_id),
              product_id: optionalText(args.product_id),
              content_class: optionalText(args.content_class) ?? undefined,
              scheduled_for: optionalText(args.scheduled_for),
            },
          ),
        );
        return { content: data.content, deduplicated: data.deduplicated };
      },
    },
    'content.publish': {
      async execute(args, context) {
        const data = unwrap(
          await services.publishing.publish(
            {
              actor: serviceActor(context.request.actor),
              owner_id: context.request.owner_id,
              correlation_id: context.request.correlation_id,
            },
            String(args.content_id ?? ''),
            { approval_id: context.request.approval_id ?? null },
          ),
        );
        return { content: data.content, external_post_id: data.external_post_id };
      },
    },
    'analytics.read': {
      async execute(_args, context) {
        return { metrics: services.metrics.summary(context.request.owner_id) };
      },
    },
    'strategy.read': {
      async execute(_args, context) {
        return { brief: services.business.getApprovedBrief(context.request.owner_id) };
      },
    },
    'research.read': {
      async execute(args, context) {
        const limit = Number(args.limit ?? 50);
        return {
          sources: services.research.listSources(
            context.request.owner_id,
            Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 200) : 50,
          ),
          evidence: services.research.listEvidence(context.request.owner_id, {
            claim: optionalText(args.claim) ?? undefined,
            limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 200) : 50,
          }),
        };
      },
    },
    'research.fetch': {
      async execute(args, context) {
        const data = unwrap(
          await services.research.research(
            {
              actor: serviceActor(context.request.actor),
              owner_id: context.request.owner_id,
              correlation_id: context.request.correlation_id,
            },
            {
              url: String(args.url ?? ''),
              claim: optionalText(args.claim) ?? undefined,
              project_id: optionalText(args.project_id),
            },
          ),
        );
        return { source: data.source, evidence: data.evidence };
      },
    },
    'support.read': {
      async execute(args, context) {
        const status = optionalText(args.status);
        return {
          threads: services.support.listThreads(
            context.request.owner_id,
            (status ?? undefined) as never,
          ),
        };
      },
    },
    'support.draft': {
      async execute(args, context) {
        const data = unwrap(
          services.support.draftReply(
            {
              actor: serviceActor(context.request.actor),
              owner_id: context.request.owner_id,
              correlation_id: context.request.correlation_id,
            },
            String(args.thread_id ?? ''),
          ),
        );
        return { draft: data.draft };
      },
    },
  };
}
