import type { Express, Request, RequestHandler, Response } from 'express';

import type { AuthenticatedSessionContext } from '../../core/auth/index.ts';
import type { authorizeRbac } from '../../core/rbac/index.ts';
import {
  AUTONOMOUS_TASK_STATUSES,
  type AutonomousContext,
  type AutonomousCoreService,
  type AutonomousIntakeInput,
  type AutonomousOutcome,
  type AutonomousTaskStatus,
} from '../autonomous-core/index.ts';

type Permission = Parameters<typeof authorizeRbac>[0]['permission'];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface AutonomousCoreRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  autonomousCore: AutonomousCoreService;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sendOutcome<T>(res: Response, outcome: AutonomousOutcome<T>): void {
  if (outcome.ok) {
    res.json({ ok: true, data: outcome.data });
    return;
  }
  res
    .status(outcome.http_status)
    .json({ ok: false, code: outcome.code, error: outcome.error });
}

function context(req: AuthedRequest): AutonomousContext {
  return {
    actor: {
      id: req.tejauraSession!.owner_id,
      type: 'owner',
      trusted_authenticated: true,
      trusted_autonomy_level: 'L4',
    },
    correlation_id: req.tejauraCorrelationId ?? 'corr_autonomous_core',
  };
}

export function registerAutonomousCoreRoutes(
  deps: AutonomousCoreRouteDependencies,
): void {
  const { app, requireOwnerAuth, autonomousCore } = deps;

  app.get(
    '/api/v1/autonomous/tasks',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      if (
        status &&
        !AUTONOMOUS_TASK_STATUSES.includes(status as AutonomousTaskStatus)
      ) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_STATUS',
          error: 'Unknown autonomous task status.',
        });
        return;
      }
      res.json({
        ok: true,
        tasks: autonomousCore.listTasks(req.tejauraSession!.owner_id, {
          statuses: status ? [status as AutonomousTaskStatus] : undefined,
          limit: 100,
        }),
      });
    },
  );

  app.get(
    '/api/v1/autonomous/tasks/:id',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        autonomousCore.getTask(req.tejauraSession!.owner_id, String(req.params.id)),
      );
    },
  );

  app.get(
    '/api/v1/autonomous/tasks/:id/events',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const detail = autonomousCore.getTask(
        req.tejauraSession!.owner_id,
        String(req.params.id),
      );
      if (!detail.ok) {
        sendOutcome(res, detail);
        return;
      }
      res.json({ ok: true, events: detail.data.events });
    },
  );

  app.post(
    '/api/v1/autonomous/tasks',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body) || typeof req.body.objective !== 'string') {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'objective is required.',
        });
        return;
      }
      sendOutcome(
        res,
        autonomousCore.ingest(req.body as unknown as AutonomousIntakeInput, context(req)),
      );
    },
  );

  app.post(
    '/api/v1/autonomous/tasks/:id/start',
    requireOwnerAuth('governance:write'),
    async (req: AuthedRequest, res: Response) => {
      const input = isPlainObject(req.body) ? req.body : {};
      const outcome = await autonomousCore.start(
        String(req.params.id),
        {
          clarification_answers: Array.isArray(input.clarification_answers)
            ? input.clarification_answers.map(String)
            : [],
        },
        context(req),
      );
      sendOutcome(res, outcome);
    },
  );

  app.post(
    '/api/v1/autonomous/tasks/:id/approve',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      sendOutcome(
        res,
        autonomousCore.approvePlan(String(req.params.id), context(req)),
      );
    },
  );

  app.post(
    '/api/v1/autonomous/tasks/:id/cancel',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const reason =
        isPlainObject(req.body) && typeof req.body.reason === 'string'
          ? req.body.reason
          : 'Owner cancelled the autonomous task.';
      sendOutcome(
        res,
        autonomousCore.cancel(String(req.params.id), reason, context(req)),
      );
    },
  );

  app.post(
    '/api/v1/autonomous/recover',
    requireOwnerAuth('governance:write'),
    async (req: AuthedRequest, res: Response) => {
      const report = await autonomousCore.recover(req.tejauraSession!.owner_id);
      res.json({ ok: true, data: report });
    },
  );
}
