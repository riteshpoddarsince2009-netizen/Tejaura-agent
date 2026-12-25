import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/index.ts';
import type { ProjectStore } from './project-store.ts';
import type {
  ProjectActivityRecord,
  ProjectDecisionRecord,
  ProjectEvidenceRecord,
  ProjectRecord,
  ProjectStatus,
} from './project-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (dbPath === ':memory:') return dbPath;
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0) {
    throw new Error('Project database path must be a non-empty path.');
  }
  const resolved = path.resolve(dbPath);
  const segments = path
    .dirname(resolved)
    .split(path.sep)
    .map((segment) => segment.toLowerCase())
    .filter(Boolean);
  if (
    segments.some((segment) =>
      ['public', 'dist', 'build', 'src', 'static', 'www'].includes(segment),
    )
  ) {
    throw new Error('Refusing to place the project database in a web-served directory.');
  }
  return resolved;
}

function rowToProject(row: Record<string, unknown>): ProjectRecord {
  return {
    project_id: String(row.project_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    slug: String(row.slug),
    project_type: String(row.project_type),
    description: String(row.description),
    environment: row.environment as ProjectRecord['environment'],
    status: row.status as ProjectStatus,
    managed_project_id: (row.managed_project_id as string | null) ?? null,
    delegation_project_id: (row.delegation_project_id as string | null) ?? null,
    workspace_path: (row.workspace_path as string | null) ?? null,
    version: Number(row.version),
    created_by: String(row.created_by),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    deleted_at: (row.deleted_at as string | null) ?? null,
  };
}

function rowToEvidence(row: Record<string, unknown>): ProjectEvidenceRecord {
  return {
    evidence_id: String(row.evidence_id),
    project_id: String(row.project_id),
    owner_id: String(row.owner_id),
    label: String(row.label),
    detail: String(row.detail),
    state: row.state as ProjectEvidenceRecord['state'],
    source_kind: row.source_kind as ProjectEvidenceRecord['source_kind'],
    source_id: (row.source_id as string | null) ?? null,
    version: Number(row.version),
    superseded_by: (row.superseded_by as string | null) ?? null,
    verified_at: (row.verified_at as string | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function rowToDecision(row: Record<string, unknown>): ProjectDecisionRecord {
  return {
    decision_id: String(row.decision_id),
    project_id: String(row.project_id),
    owner_id: String(row.owner_id),
    title: String(row.title),
    decision: String(row.decision),
    rationale: String(row.rationale),
    decided_by: String(row.decided_by),
    supersedes_decision_id: (row.supersedes_decision_id as string | null) ?? null,
    superseded_by: (row.superseded_by as string | null) ?? null,
    version: Number(row.version),
    created_at: String(row.created_at),
  };
}

function rowToActivity(row: Record<string, unknown>): ProjectActivityRecord {
  return {
    activity_id: String(row.activity_id),
    project_id: String(row.project_id),
    owner_id: String(row.owner_id),
    kind: row.kind as ProjectActivityRecord['kind'],
    title: String(row.title),
    detail: String(row.detail),
    actor_id: String(row.actor_id),
    source_id: (row.source_id as string | null) ?? null,
    created_at: String(row.created_at),
  };
}

export class SqliteProjectStore implements ProjectStore {
  private transactionDepth = 0;

  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createProject(record: ProjectRecord): ProjectRecord {
    this.db
      .prepare(
        `INSERT INTO projects (
          project_id, owner_id, name, slug, project_type, description, environment,
          status, managed_project_id, delegation_project_id, workspace_path, version,
          created_by, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.project_id,
        record.owner_id,
        record.name,
        record.slug,
        record.project_type,
        record.description,
        record.environment,
        record.status,
        record.managed_project_id,
        record.delegation_project_id,
        record.workspace_path,
        record.version,
        record.created_by,
        record.created_at,
        record.updated_at,
        record.deleted_at,
      );
    return this.getProject(record.project_id, record.owner_id) ?? record;
  }

  getProject(projectId: string, ownerId: string): ProjectRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM projects WHERE project_id = ? AND owner_id = ? AND deleted_at IS NULL',
      )
      .get(projectId, ownerId) as Record<string, unknown> | undefined;
    return row ? rowToProject(row) : null;
  }

  getProjectBySlug(ownerId: string, slug: string): ProjectRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM projects WHERE owner_id = ? AND slug = ? AND deleted_at IS NULL',
      )
      .get(ownerId, slug) as Record<string, unknown> | undefined;
    return row ? rowToProject(row) : null;
  }

  getProjectByManagedId(
    ownerId: string,
    managedProjectId: string,
  ): ProjectRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM projects WHERE owner_id = ? AND managed_project_id = ? AND deleted_at IS NULL',
      )
      .get(ownerId, managedProjectId) as Record<string, unknown> | undefined;
    return row ? rowToProject(row) : null;
  }

  getProjectByDelegationId(
    ownerId: string,
    delegationProjectId: string,
  ): ProjectRecord | null {
    const row = this.db
      .prepare(
        `SELECT p.* FROM projects p
         JOIN project_delegation_links l ON l.project_id = p.project_id
         WHERE l.owner_id = ? AND l.delegation_project_id = ? AND p.deleted_at IS NULL`,
      )
      .get(ownerId, delegationProjectId) as Record<string, unknown> | undefined;
    if (row) return rowToProject(row);
    const legacy = this.db
      .prepare(
        'SELECT * FROM projects WHERE owner_id = ? AND delegation_project_id = ? AND deleted_at IS NULL',
      )
      .get(ownerId, delegationProjectId) as Record<string, unknown> | undefined;
    return legacy ? rowToProject(legacy) : null;
  }

  linkDelegationProject(params: {
    projectId: string;
    ownerId: string;
    delegationProjectId: string;
    linkedAt: string;
  }): { ok: true } | { ok: false; code: 'LINK_CONFLICT' } {
    return this.runInTransaction(() => {
      const existing = this.db
        .prepare(
          'SELECT project_id, owner_id FROM project_delegation_links WHERE delegation_project_id = ?',
        )
        .get(params.delegationProjectId) as
        | { project_id: string; owner_id: string }
        | undefined;
      if (existing) {
        return existing.project_id === params.projectId &&
          existing.owner_id === params.ownerId
          ? ({ ok: true } as const)
          : ({ ok: false, code: 'LINK_CONFLICT' } as const);
      }
      this.db
        .prepare(
          `INSERT INTO project_delegation_links
            (delegation_project_id, project_id, owner_id, linked_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(
          params.delegationProjectId,
          params.projectId,
          params.ownerId,
          params.linkedAt,
        );
      this.db
        .prepare(
          `UPDATE projects SET delegation_project_id = ?, version = version + 1,
             updated_at = ? WHERE project_id = ? AND owner_id = ?`,
        )
        .run(
          params.delegationProjectId,
          params.linkedAt,
          params.projectId,
          params.ownerId,
        );
      return { ok: true } as const;
    });
  }

  listDelegationProjectIds(projectId: string, ownerId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT delegation_project_id FROM project_delegation_links
         WHERE project_id = ? AND owner_id = ? ORDER BY linked_at ASC, delegation_project_id ASC`,
      )
      .all(projectId, ownerId) as unknown as Array<{
      delegation_project_id: string;
    }>;
    return rows.map((row) => row.delegation_project_id);
  }

  listProjects(params: {
    ownerId: string;
    status?: ProjectStatus;
    query?: string;
    limit?: number;
    cursor?: string;
  }): { items: ProjectRecord[]; nextCursor: string | null; hasMore: boolean } {
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 30)));
    const offset = Math.max(0, Number.parseInt(params.cursor ?? '0', 10) || 0);
    const conditions = ['owner_id = ?', 'deleted_at IS NULL'];
    const values: (string | number | null)[] = [params.ownerId];
    if (params.status) {
      conditions.push('status = ?');
      values.push(params.status);
    }
    if (params.query) {
      conditions.push('(name LIKE ? OR slug LIKE ? OR description LIKE ?)');
      const like = `%${params.query}%`;
      values.push(like, like, like);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM projects WHERE ${conditions.join(' AND ')}
         ORDER BY updated_at DESC, project_id DESC LIMIT ? OFFSET ?`,
      )
      .all(...values, limit + 1, offset) as unknown as Record<string, unknown>[];
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(rowToProject);
    return {
      items,
      nextCursor: hasMore ? String(offset + limit) : null,
      hasMore,
    };
  }

  updateProject(params: {
    projectId: string;
    ownerId: string;
    expectedVersion: number;
    updates: {
      name?: string;
      description?: string;
      status?: ProjectStatus;
      environment?: ProjectRecord['environment'];
      workspace_path?: string | null;
      managed_project_id?: string | null;
      delegation_project_id?: string | null;
    };
    updatedAt: string;
  }):
    | { ok: true; project: ProjectRecord }
    | { ok: false; code: 'NOT_FOUND' | 'VERSION_CONFLICT'; currentVersion?: number } {
    const current = this.getProject(params.projectId, params.ownerId);
    if (!current) return { ok: false, code: 'NOT_FOUND' };
    if (current.version !== params.expectedVersion) {
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        currentVersion: current.version,
      };
    }
    const assignments: string[] = [];
    const values: (string | number | null)[] = [];
    const u = params.updates;
    if (u.name !== undefined) {
      assignments.push('name = ?');
      values.push(u.name);
    }
    if (u.description !== undefined) {
      assignments.push('description = ?');
      values.push(u.description);
    }
    if (u.status !== undefined) {
      assignments.push('status = ?');
      values.push(u.status);
    }
    if (u.environment !== undefined) {
      assignments.push('environment = ?');
      values.push(u.environment);
    }
    if (u.workspace_path !== undefined) {
      assignments.push('workspace_path = ?');
      values.push(u.workspace_path);
    }
    if (u.managed_project_id !== undefined) {
      assignments.push('managed_project_id = ?');
      values.push(u.managed_project_id);
    }
    if (u.delegation_project_id !== undefined) {
      assignments.push('delegation_project_id = ?');
      values.push(u.delegation_project_id);
    }
    assignments.push('version = version + 1', 'updated_at = ?');
    values.push(params.updatedAt);
    const result = this.db
      .prepare(
        `UPDATE projects SET ${assignments.join(', ')}
         WHERE project_id = ? AND owner_id = ? AND version = ? AND deleted_at IS NULL`,
      )
      .run(...values, params.projectId, params.ownerId, params.expectedVersion);
    if (Number(result.changes) !== 1) {
      const latest = this.getProject(params.projectId, params.ownerId);
      if (!latest) return { ok: false, code: 'NOT_FOUND' };
      return {
        ok: false,
        code: 'VERSION_CONFLICT',
        currentVersion: latest.version,
      };
    }
    return {
      ok: true,
      project: this.getProject(params.projectId, params.ownerId)!,
    };
  }

  createEvidence(record: ProjectEvidenceRecord): ProjectEvidenceRecord {
    return this.runInTransaction(() => {
      if (record.superseded_by) {
        throw new Error('New evidence cannot already be superseded.');
      }
      this.db
        .prepare(
          `INSERT INTO project_evidence (
            evidence_id, project_id, owner_id, label, detail, state, source_kind,
            source_id, version, superseded_by, verified_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        )
        .run(
          record.evidence_id,
          record.project_id,
          record.owner_id,
          record.label,
          record.detail,
          record.state,
          record.source_kind,
          record.source_id,
          record.version,
          record.verified_at,
          record.created_at,
          record.updated_at,
        );
      const stored = this.getEvidence(record.evidence_id, record.owner_id);
      if (!stored) throw new Error('Evidence write failed.');
      return stored;
    });
  }

  supersedeEvidence(params: {
    projectId: string;
    ownerId: string;
    evidenceId: string;
    supersededBy: string;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE project_evidence
         SET superseded_by = ?, state = 'stale', version = version + 1, updated_at = ?
         WHERE evidence_id = ? AND project_id = ? AND owner_id = ?`,
      )
      .run(
        params.supersededBy,
        params.updatedAt,
        params.evidenceId,
        params.projectId,
        params.ownerId,
      );
  }

  getEvidence(evidenceId: string, ownerId: string): ProjectEvidenceRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM project_evidence WHERE evidence_id = ? AND owner_id = ?',
      )
      .get(evidenceId, ownerId) as Record<string, unknown> | undefined;
    return row ? rowToEvidence(row) : null;
  }

  listEvidence(projectId: string, ownerId: string): ProjectEvidenceRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM project_evidence
         WHERE project_id = ? AND owner_id = ? ORDER BY created_at DESC, evidence_id DESC`,
      )
      .all(projectId, ownerId) as unknown as Record<string, unknown>[];
    return rows.map(rowToEvidence);
  }

  createDecision(record: ProjectDecisionRecord): ProjectDecisionRecord {
    this.db
      .prepare(
        `INSERT INTO project_decisions (
          decision_id, project_id, owner_id, title, decision, rationale, decided_by,
          supersedes_decision_id, version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.decision_id,
        record.project_id,
        record.owner_id,
        record.title,
        record.decision,
        record.rationale,
        record.decided_by,
        record.supersedes_decision_id,
        record.version,
        record.created_at,
      );
    return this.getDecision(record.decision_id, record.owner_id) ?? record;
  }

  getDecision(decisionId: string, ownerId: string): ProjectDecisionRecord | null {
    const row = this.db
      .prepare(
        `SELECT d.*, (
           SELECT x.decision_id FROM project_decisions x
           WHERE x.supersedes_decision_id = d.decision_id LIMIT 1
         ) AS superseded_by
         FROM project_decisions d
         WHERE d.decision_id = ? AND d.owner_id = ?`,
      )
      .get(decisionId, ownerId) as Record<string, unknown> | undefined;
    return row ? rowToDecision(row) : null;
  }

  listDecisions(projectId: string, ownerId: string): ProjectDecisionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT d.*, (
           SELECT x.decision_id FROM project_decisions x
           WHERE x.supersedes_decision_id = d.decision_id LIMIT 1
         ) AS superseded_by
         FROM project_decisions d
         WHERE d.project_id = ? AND d.owner_id = ?
         ORDER BY d.created_at DESC, d.decision_id DESC`,
      )
      .all(projectId, ownerId) as unknown as Record<string, unknown>[];
    return rows.map(rowToDecision);
  }

  appendActivity(record: ProjectActivityRecord): ProjectActivityRecord {
    this.db
      .prepare(
        `INSERT INTO project_activity (
          activity_id, project_id, owner_id, kind, title, detail, actor_id,
          source_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.activity_id,
        record.project_id,
        record.owner_id,
        record.kind,
        record.title,
        record.detail,
        record.actor_id,
        record.source_id,
        record.created_at,
      );
    return record;
  }

  listActivity(
    projectId: string,
    ownerId: string,
    limit = 100,
  ): ProjectActivityRecord[] {
    const bounded = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM project_activity
         WHERE project_id = ? AND owner_id = ?
         ORDER BY created_at DESC, activity_id DESC LIMIT ?`,
      )
      .all(projectId, ownerId, bounded) as unknown as Record<string, unknown>[];
    return rows.map(rowToActivity);
  }

  runInTransaction<T>(fn: () => T): T {
    const outer = this.transactionDepth === 0;
    if (outer) this.db.exec('BEGIN IMMEDIATE');
    this.transactionDepth += 1;
    try {
      const result = fn();
      this.transactionDepth -= 1;
      if (outer) this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.transactionDepth -= 1;
      if (outer) this.db.exec('ROLLBACK');
      throw err;
    }
  }
}
