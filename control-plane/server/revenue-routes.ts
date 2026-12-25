import type { Express, Request, RequestHandler, Response } from 'express';

import type { AuthenticatedSessionContext } from '../../core/auth/index.ts';
import type { authorizeRbac } from '../../core/rbac/index.ts';
import { constantTimeEqualStrings } from '../../core/security/index.ts';
import {
  REVENUE_EVENT_TYPES,
  REVENUE_PROVIDERS,
  type RevenueEventInput,
  type RevenueProvider,
  type RevenueService,
} from '../revenue/index.ts';

type Permission = Parameters<typeof authorizeRbac>[0]['permission'];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface RevenueRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  revenue: RevenueService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bodyToInput(body: Record<string, unknown>): RevenueEventInput {
  return {
    provider: body.provider as RevenueProvider,
    event_type: body.event_type as RevenueEventInput['event_type'],
    amount_minor: body.amount_minor as number,
    currency: body.currency as string,
    status: body.status as RevenueEventInput['status'],
    external_id:
      typeof body.external_id === 'string'
        ? body.external_id
        : typeof body.event_id === 'string'
          ? body.event_id
          : undefined,
    description: typeof body.description === 'string' ? body.description : undefined,
    metadata: isPlainObject(body.metadata)
      ? (body.metadata as Record<string, string | number | boolean>)
      : undefined,
    occurred_at: typeof body.occurred_at === 'string' ? body.occurred_at : undefined,
  };
}

function sendOutcome(
  res: Response,
  outcome: ReturnType<RevenueService['record']>,
  successStatus = 201,
): void {
  if (!outcome.ok) {
    res.status(outcome.http_status ?? 400).json({
      ok: false,
      code: outcome.code,
      error: outcome.error,
    });
    return;
  }
  res.status(successStatus).json({ ok: true, data: outcome.data });
}

export function registerRevenueRoutes(deps: RevenueRouteDependencies): void {
  const { app, requireOwnerAuth, revenue } = deps;

  app.get(
    '/api/revenue/events',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit ?? 20);
      const outcome = revenue.listEvents(
        {
          actor: req.tejauraSession!.toPolicyActor(),
          owner_id: req.tejauraSession!.owner_id,
          correlation_id: req.tejauraCorrelationId ?? 'corr_revenue',
        },
        Number.isFinite(limit) ? limit : 20,
      );
      res.status(200).json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    '/api/revenue/events',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const body = isPlainObject(req.body) ? req.body : {};
      const outcome = revenue.record(
        {
          actor: req.tejauraSession!.toPolicyActor(),
          owner_id: req.tejauraSession!.owner_id,
          correlation_id: req.tejauraCorrelationId ?? 'corr_revenue',
        },
        bodyToInput(body),
      );
      sendOutcome(res, outcome, 201);
    },
  );

  app.post('/api/webhooks/revenue/:provider', (req: Request, res: Response) => {
    const secret = process.env.TEJAURA_REVENUE_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({
        ok: false,
        code: 'WEBHOOK_NOT_CONFIGURED',
        error: 'Revenue webhook secret is not configured.',
      });
      return;
    }
    const supplied = req.get('x-tejaura-revenue-secret') ?? '';
    if (!constantTimeEqualStrings(secret, supplied)) {
      res.status(401).json({
        ok: false,
        code: 'INVALID_WEBHOOK_SECRET',
        error: 'Invalid revenue webhook secret.',
      });
      return;
    }
    const ownerId = process.env.TEJAURA_REVENUE_OWNER_ID?.trim();
    if (!ownerId) {
      res.status(503).json({
        ok: false,
        code: 'REVENUE_OWNER_NOT_CONFIGURED',
        error: 'TEJAURA_REVENUE_OWNER_ID must be configured before revenue webhooks can be accepted.',
      });
      return;
    }
    const provider =
      typeof req.params.provider === 'string'
        ? req.params.provider.trim().toLowerCase()
        : '';
    if (
      !REVENUE_PROVIDERS.includes(provider as RevenueProvider) ||
      provider === 'manual'
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_REVENUE_PROVIDER',
        error: 'Provider must be payoneer or stripe.',
      });
      return;
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const externalId =
      typeof body.external_id === 'string'
        ? body.external_id
        : typeof body.event_id === 'string'
          ? body.event_id
          : '';
    if (!externalId) {
      res.status(400).json({
        ok: false,
        code: 'EXTERNAL_ID_REQUIRED',
        error: 'Revenue webhooks require external_id or event_id for idempotency.',
      });
      return;
    }
    if (
      typeof body.event_type !== 'string' ||
      !REVENUE_EVENT_TYPES.includes(
        body.event_type as RevenueEventInput['event_type'],
      )
    ) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_REVENUE_EVENT_TYPE',
        error: `Event type must be one of: ${REVENUE_EVENT_TYPES.join(', ')}.`,
      });
      return;
    }
    const outcome = revenue.record(
      {
        actor: { id: provider, type: 'adapter' },
        owner_id: ownerId,
        correlation_id: `corr_revenue_${provider}_${externalId}`,
      },
      {
        ...bodyToInput(body),
        provider: provider as RevenueProvider,
        external_id: externalId,
      },
    );
    sendOutcome(res, outcome, 202);
  });
}
