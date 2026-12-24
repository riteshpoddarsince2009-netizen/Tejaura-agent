import type { Express, Request, RequestHandler, Response } from 'express';

import type { AuthenticatedSessionContext } from '../../core/auth/index.ts';
import type { authorizeRbac } from '../../core/rbac/index.ts';
import type {
  BusinessBriefContent,
  BusinessService,
  BusinessServiceContext,
} from '../business/index.ts';

type Permission = Parameters<typeof authorizeRbac>[0]['permission'];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface BusinessRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  businessService: BusinessService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeString(value: unknown, minLen: number, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return null;
  return trimmed;
}

function briefContent(value: unknown): Partial<BusinessBriefContent> | null {
  if (value === undefined) return {};
  if (!isPlainObject(value)) return null;
  const allowed: Array<keyof BusinessBriefContent> = [
    'positioning',
    'offer',
    'pricing',
    'ideal_customer',
    'differentiators',
    'tone_rules',
    'banned_claims',
    'channels',
    'posting_cadence',
    'kpi_targets',
    'escalation_rules',
    'refund_policy',
    'shipping_policy',
    'legal_policy',
  ];
  const content: Record<string, unknown> = {};
  for (const key of allowed) {
    if (key in value) content[key] = value[key];
  }
  return content as Partial<BusinessBriefContent>;
}

export function registerBusinessRoutes(deps: BusinessRouteDependencies): void {
  const { app, requireOwnerAuth, businessService } = deps;

  const context = (req: AuthedRequest): BusinessServiceContext => ({
    actor: req.tejauraSession!.toPolicyActor(),
    owner_id: req.tejauraSession!.owner_id,
    correlation_id: req.tejauraCorrelationId ?? 'corr_business',
  });

  const sendError = (res: Response, status: number, code: string, error: string): void => {
    res.status(status).json({ ok: false, code, error });
  };

  app.get(
    '/api/business/brief',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const ctx = context(req);
      const productId =
        sanitizeString(req.query.product_id, 2, 128) ?? null;
      const brief = businessService.getLatestBrief(ctx.owner_id, productId ?? undefined);
      const contextSlice = businessService.briefContext(ctx.owner_id, {
        productId: productId ?? undefined,
      });
      res.status(200).json({
        ok: true,
        data: {
          brief,
          defaults: businessService.getDefaultBrief(),
          context: contextSlice,
        },
      });
    },
  );

  app.get(
    '/api/business/briefs',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const ctx = context(req);
      const productId = sanitizeString(req.query.product_id, 2, 128) ?? null;
      const limit = Number(req.query.limit);
      const briefs = businessService.listBriefs(
        ctx.owner_id,
        productId ?? undefined,
        Number.isFinite(limit) ? limit : undefined,
      );
      res.status(200).json({ ok: true, data: { briefs } });
    },
  );

  app.post(
    '/api/business/brief',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        sendError(res, 400, 'INVALID_BODY', 'A JSON object is required.');
        return;
      }
      const content = briefContent(req.body.content);
      if (!content) {
        sendError(res, 400, 'INVALID_BRIEF', 'Business brief content must be a JSON object.');
        return;
      }
      const productId =
        req.body.product_id === null || req.body.product_id === undefined
          ? null
          : sanitizeString(req.body.product_id, 2, 128);
      if (req.body.product_id !== undefined && req.body.product_id !== null && !productId) {
        sendError(res, 400, 'INVALID_PRODUCT_ID', 'Valid product ID required.');
        return;
      }
      const outcome = businessService.createDraft(
        { product_id: productId, content },
        context(req),
      );
      if (!outcome.ok) {
        sendError(res, 400, outcome.code, outcome.error);
        return;
      }
      res.status(201).json({ ok: true, data: { brief: outcome.brief } });
    },
  );

  app.post(
    '/api/business/brief/:id/approve',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const briefId = sanitizeString(req.params.id, 2, 128);
      if (!briefId) {
        sendError(res, 400, 'INVALID_BRIEF_ID', 'Valid brief ID required.');
        return;
      }
      const outcome = businessService.approveBrief(briefId, context(req));
      if (!outcome.ok) {
        sendError(res, outcome.http_status, outcome.code, outcome.error);
        return;
      }
      res.status(200).json({ ok: true, data: { brief: outcome.brief } });
    },
  );

  app.get(
    '/api/business/products',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const ctx = context(req);
      const limit = Number(req.query.limit);
      res.status(200).json({
        ok: true,
        data: {
          products: businessService.listProducts(
            ctx.owner_id,
            Number.isFinite(limit) ? limit : undefined,
          ),
        },
      });
    },
  );

  app.post(
    '/api/business/products',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        sendError(res, 400, 'INVALID_BODY', 'A JSON object is required.');
        return;
      }
      const name = sanitizeString(req.body.name, 2, 120);
      const description =
        req.body.description === undefined
          ? ''
          : sanitizeString(req.body.description, 0, 2_000);
      if (!name || description === null) {
        sendError(res, 400, 'INVALID_PRODUCT', 'Valid product name and description required.');
        return;
      }
      const outcome = businessService.createProduct({ name, description }, context(req));
      if (!outcome.ok) {
        sendError(res, 400, outcome.code, outcome.error);
        return;
      }
      res.status(201).json({ ok: true, data: { product: outcome.product } });
    },
  );
}
