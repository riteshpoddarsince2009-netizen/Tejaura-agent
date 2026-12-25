import type { Express, Request, RequestHandler, Response } from 'express';

import type { AuthenticatedSessionContext } from '../../core/auth/index.ts';
import type { authorizeRbac } from '../../core/rbac/index.ts';
import type {
  BillingCurrency,
  BillingService,
} from '../billing/index.ts';

type Permission = Parameters<typeof authorizeRbac>[0]['permission'];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface BillingRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  billingService: BillingService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function registerBillingRoutes(deps: BillingRouteDependencies): void {
  const { app, requireOwnerAuth, billingService } = deps;

  const context = (req: AuthedRequest, ownerConfirmedL4 = false) => ({
    actor: req.tejauraSession!.toPolicyActor(),
    correlation_id: req.tejauraCorrelationId ?? 'corr_billing',
    owner_confirmed_l4: ownerConfirmedL4,
  });

  app.get(
    '/api/billing/intents',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit ?? 50);
      const outcome = billingService.listIntents(
        context(req),
        Number.isFinite(limit) ? limit : 50,
      );
      res.status(200).json({ ok: true, data: { intents: outcome.data ?? [] } });
    },
  );

  app.post(
    '/api/billing/intents',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const body = isPlainObject(req.body) ? req.body : {};
      if (body.confirm_l4 !== true) {
        res.status(400).json({
          ok: false,
          code: 'L4_CONFIRMATION_REQUIRED',
          error:
            'Payment and billing actions are L4 owner-exclusive. Send confirm_l4: true from an authenticated owner session.',
        });
        return;
      }

      const outcome = billingService.createIntent(
        {
          amount_minor: body.amount_minor as number,
          currency: body.currency as BillingCurrency,
          vendor: body.vendor as string,
          purpose: body.purpose as string,
          client_request_id:
            typeof body.client_request_id === 'string'
              ? body.client_request_id
              : undefined,
          metadata: isPlainObject(body.metadata)
            ? (body.metadata as Record<string, string | number | boolean>)
            : undefined,
        },
        context(req, true),
      );
      if (!outcome.ok) {
        res.status(outcome.http_status ?? 400).json({
          ok: false,
          code: outcome.code,
          error: outcome.error,
        });
        return;
      }
      res.status(201).json({ ok: true, data: { intent: outcome.data } });
    },
  );

  app.post(
    '/api/billing/intents/:id/cancel',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const intentId =
        typeof req.params.id === 'string' ? req.params.id.trim() : '';
      if (!/^bil_[a-zA-Z0-9-]{8,80}$/.test(intentId)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BILLING_INTENT_ID',
          error: 'Invalid billing intent ID.',
        });
        return;
      }
      const outcome = billingService.cancelIntent(intentId, context(req, true));
      if (!outcome.ok) {
        res.status(outcome.http_status ?? 400).json({
          ok: false,
          code: outcome.code,
          error: outcome.error,
        });
        return;
      }
      res.status(200).json({ ok: true, data: { intent: outcome.data } });
    },
  );
}
