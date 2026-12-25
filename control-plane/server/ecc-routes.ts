import type { Express, Request, RequestHandler, Response } from 'express';

import type { AuthenticatedSessionContext } from '../../core/auth/index.ts';
import type { authorizeRbac } from '../../core/rbac/index.ts';
import type { EccSecurityScanInput } from '../../core/security/index.ts';
import type { EccService } from '../ecc/index.ts';

type Permission = Parameters<typeof authorizeRbac>[0]['permission'];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface EccRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  ecc: EccService;
  collectScanInput: (ownerId: string) => EccSecurityScanInput;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalBoolean(value: unknown): boolean | null | undefined {
  if (value === true || value === false) return value;
  if (value === null) return null;
  return undefined;
}

function optionalExitCode(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  return undefined;
}

function optionalCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined;
}

export function registerEccRoutes(deps: EccRouteDependencies): void {
  const { app, requireOwnerAuth, ecc, collectScanInput } = deps;

  app.get(
    '/api/v1/ecc/status',
    requireOwnerAuth('governance:read'),
    (_req: AuthedRequest, res: Response) => {
      res.json({ ok: true, status: ecc.status() });
    },
  );

  app.get(
    '/api/v1/ecc/hooks',
    requireOwnerAuth('governance:read'),
    (_req: AuthedRequest, res: Response) => {
      res.json({ ok: true, hooks: ecc.status().hooks });
    },
  );

  app.post(
    '/api/v1/ecc/scan',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const ownerId = req.tejauraSession!.owner_id;
      const body = isPlainObject(req.body) ? req.body : {};
      const overrides: EccSecurityScanInput = {};
      if (Array.isArray(body.tools)) {
        overrides.tools = body.tools
          .filter(isPlainObject)
          .map((tool) => ({
            id: typeof tool.id === 'string' ? tool.id : 'unknown_tool',
            permission_scope:
              typeof tool.permission_scope === 'string' ? tool.permission_scope : undefined,
            enabled: tool.enabled === true,
          }));
      }
      if (Array.isArray(body.mcpServers)) {
        overrides.mcpServers = body.mcpServers
          .filter(isPlainObject)
          .map((server) => ({
            id: typeof server.id === 'string' ? server.id : 'unknown_server',
            endpoint: typeof server.endpoint === 'string' ? server.endpoint : undefined,
          }));
      }
      const report = ecc.scan({
        ...collectScanInput(ownerId),
        ...overrides,
      });
      res.status(report.passed ? 200 : 409).json({ ok: report.passed, report });
    },
  );

  app.post(
    '/api/v1/ecc/verify',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ ok: false, code: 'INVALID_BODY', error: 'JSON body required.' });
        return;
      }
      const report = ecc.verify({
        red_test_recorded: optionalBoolean(req.body.red_test_recorded) ?? undefined,
        typecheck_exit_code: optionalExitCode(req.body.typecheck_exit_code),
        test_exit_code: optionalExitCode(req.body.test_exit_code),
        test_passed_count: optionalCount(req.body.test_passed_count),
        test_failed_count: optionalCount(req.body.test_failed_count),
        build_exit_code: optionalExitCode(req.body.build_exit_code),
        security_scan_passed: optionalBoolean(req.body.security_scan_passed),
        independent_review_passed: optionalBoolean(req.body.independent_review_passed),
      });
      res.status(report.passed ? 200 : 409).json({ ok: report.passed, report });
    },
  );
}
