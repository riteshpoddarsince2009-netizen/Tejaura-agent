import type { Express, Request, RequestHandler, Response } from 'express';

import type { AuthenticatedSessionContext } from '../../core/auth/index.ts';
import type { authorizeRbac } from '../../core/rbac/index.ts';
import type { DelegationEngine } from '../../agents/index.ts';
import type { OrchestrationStore } from '../db/index.ts';
import type { SqliteMissionStore } from '../missions/index.ts';
import {
  PROJECT_EVIDENCE_SOURCE_KINDS,
  PROJECT_EVIDENCE_STATES,
  PROJECT_STATUSES,
  type ProjectActivityKind,
  type ProjectEvidenceSourceKind,
  type ProjectEvidenceState,
  type ProjectService,
  type ProjectStatus,
} from '../projects/index.ts';

type Permission = Parameters<typeof authorizeRbac>[0]['permission'];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface M3RouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  projectService: ProjectService;
  store: OrchestrationStore;
  delegationEngine: DelegationEngine;
  missionStore: SqliteMissionStore;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeString(
  value: unknown,
  minLen: number,
  maxLen: number,
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < minLen || trimmed.length > maxLen) return null;
  return trimmed;
}

function projectStatus(value: unknown): ProjectStatus | undefined {
  return PROJECT_STATUSES.includes(value as ProjectStatus)
    ? (value as ProjectStatus)
    : undefined;
}

function evidenceState(value: unknown): ProjectEvidenceState | undefined {
  return PROJECT_EVIDENCE_STATES.includes(value as ProjectEvidenceState)
    ? (value as ProjectEvidenceState)
    : undefined;
}

function evidenceSource(value: unknown): ProjectEvidenceSourceKind | undefined {
  return PROJECT_EVIDENCE_SOURCE_KINDS.includes(value as ProjectEvidenceSourceKind)
    ? (value as ProjectEvidenceSourceKind)
    : undefined;
}

function activityKind(value: unknown): ProjectActivityKind | undefined {
  const kinds: ProjectActivityKind[] = [
    'project',
    'task',
    'approval',
    'deployment',
    'audit',
    'memory',
    'evidence',
  ];
  return kinds.includes(value as ProjectActivityKind)
    ? (value as ProjectActivityKind)
    : undefined;
}

export function registerM3Routes(deps: M3RouteDependencies): void {
  const {
    app,
    requireOwnerAuth,
    projectService,
    store,
    delegationEngine,
    missionStore,
  } = deps;

  const context = (req: AuthedRequest) => ({
    actor: req.tejauraSession!.toPolicyActor(),
    correlation_id: req.tejauraCorrelationId ?? 'corr_project',
  });

  const send = <T>(
    res: Response,
    outcome:
      | { ok: true; data: T }
      | { ok: false; code: string; error: string; http_status: number },
    status = 200,
  ): void => {
    if (!outcome.ok) {
      res.status(outcome.http_status).json({
        ok: false,
        code: outcome.code,
        error: outcome.error,
      });
      return;
    }
    res.status(status).json({ ok: true, data: outcome.data });
  };

  const resolveProjectId = (
    req: AuthedRequest,
    res: Response,
    identifier: string,
  ): string | null => {
    const resolved = projectService.resolveProject(identifier, context(req));
    if (resolved.ok) return resolved.data.project_id;
    send(res, resolved);
    return null;
  };

  app.get(
    '/api/v1/read/projects',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const limit = Number(req.query.limit);
      send(
        res,
        projectService.listProjects(
          {
            status: projectStatus(req.query.status),
            query: sanitizeString(req.query.q, 1, 120) ?? undefined,
            limit: Number.isFinite(limit) ? limit : undefined,
            cursor: sanitizeString(req.query.cursor, 1, 40) ?? undefined,
          },
          context(req),
        ),
      );
    },
  );

  app.get(
    '/api/v1/read/projects/:id',
    requireOwnerAuth('governance:read'),
    (req: AuthedRequest, res: Response) => {
      const identifier = sanitizeString(req.params.id, 2, 128);
      if (!identifier) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_PROJECT_ID',
          error: 'Valid project ID required.',
        });
        return;
      }
      const projectId = resolveProjectId(req, res, identifier);
      if (!projectId) return;
      const outcome = projectService.getProject(projectId, context(req));
      if (!outcome.ok) {
        send(res, outcome);
        return;
      }
      const project = outcome.data.project;
      const linkedDelegationIds = outcome.data.delegation_project_ids;
      const missions = missionStore
        .listMissions({ ownerId: context(req).actor.id, limit: 200 })
        .filter(
          (mission) =>
            mission.project_id === project.project_id ||
            mission.project_id === project.managed_project_id ||
            (mission.delegation_project_id !== null &&
              linkedDelegationIds.includes(mission.delegation_project_id)),
        )
        .slice(0, 100);
      const tasks = linkedDelegationIds.flatMap((delegationProjectId) =>
        delegationEngine.listTasks({
          projectId: delegationProjectId,
          limit: 200,
        }),
      );
      res.json({
        ok: true,
        data: {
          ...outcome.data,
          missions,
          tasks,
          linked_delegation_project_ids: linkedDelegationIds,
          linked_delegation_project_id:
            linkedDelegationIds.at(-1) ?? project.delegation_project_id,
        },
      });
    },
  );

  app.post(
    '/api/projects/:id/evidence',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const identifier = sanitizeString(req.params.id, 2, 128);
      if (!identifier || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'Valid project ID and JSON object required.',
        });
        return;
      }
      const projectId = resolveProjectId(req, res, identifier);
      if (!projectId) return;
      const state = evidenceState(req.body.state);
      const sourceKind = evidenceSource(req.body.source_kind);
      if (!state || !sourceKind) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_PROJECT_EVIDENCE',
          error: 'state and source_kind are required.',
        });
        return;
      }
      send(
        res,
        projectService.addEvidence(
          {
            project_id: projectId,
            label: String(req.body.label ?? ''),
            detail: String(req.body.detail ?? ''),
            state,
            source_kind: sourceKind,
            source_id: sanitizeString(req.body.source_id, 1, 128) ?? null,
            supersedes_id:
              sanitizeString(req.body.supersedes_id, 2, 128) ?? null,
          },
          context(req),
        ),
        201,
      );
    },
  );

  app.post(
    '/api/projects/:id/decisions',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const identifier = sanitizeString(req.params.id, 2, 128);
      if (!identifier || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'Valid project ID and JSON object required.',
        });
        return;
      }
      const projectId = resolveProjectId(req, res, identifier);
      if (!projectId) return;
      send(
        res,
        projectService.addDecision(
          {
            project_id: projectId,
            title: String(req.body.title ?? ''),
            decision: String(req.body.decision ?? ''),
            rationale: String(req.body.rationale ?? ''),
            supersedes_decision_id:
              sanitizeString(req.body.supersedes_decision_id, 2, 128) ?? null,
          },
          context(req),
        ),
        201,
      );
    },
  );

  app.post(
    '/api/projects/:id/activity',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const identifier = sanitizeString(req.params.id, 2, 128);
      if (!identifier || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'Valid project ID and JSON object required.',
        });
        return;
      }
      const projectId = resolveProjectId(req, res, identifier);
      if (!projectId) return;
      const kind = activityKind(req.body.kind);
      if (!kind) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_ACTIVITY_KIND',
          error: 'kind is not supported.',
        });
        return;
      }
      send(
        res,
        projectService.recordActivity(
          {
            project_id: projectId,
            kind,
            title: String(req.body.title ?? ''),
            detail: String(req.body.detail ?? ''),
            source_id: sanitizeString(req.body.source_id, 1, 128) ?? null,
          },
          context(req),
        ),
        201,
      );
    },
  );

  app.post(
    '/api/projects/:id/canonical-link',
    requireOwnerAuth('governance:write'),
    (req: AuthedRequest, res: Response) => {
      const identifier = sanitizeString(req.params.id, 2, 128);
      if (!identifier || !isPlainObject(req.body)) {
        res.status(400).json({
          ok: false,
          code: 'INVALID_BODY',
          error: 'Valid project ID and JSON object required.',
        });
        return;
      }
      const projectId = resolveProjectId(req, res, identifier);
      if (!projectId) return;
      const expectedVersion = Number(req.body.expected_version);
      if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
        res.status(400).json({
          ok: false,
          code: 'EXPECTED_VERSION_REQUIRED',
          error: 'expected_version is required.',
        });
        return;
      }
      const delegationProjectId =
        req.body.delegation_project_id === null
          ? null
          : sanitizeString(req.body.delegation_project_id, 2, 128) ??
            undefined;
      if (delegationProjectId) {
        const delegation = delegationEngine.getProject(delegationProjectId);
        if (!delegation || delegation.owner_id !== context(req).actor.id) {
          res.status(404).json({
            ok: false,
            code: 'DELEGATION_PROJECT_NOT_FOUND',
            error: 'Delegation project was not found.',
          });
          return;
        }
      }
      send(
        res,
        projectService.linkProject(
          {
            project_id: projectId,
            expected_version: expectedVersion,
            delegation_project_id: delegationProjectId,
          },
          context(req),
        ),
      );
    },
  );
}
