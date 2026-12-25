import type {
  ProjectActivityRecord,
  ProjectDecisionRecord,
  ProjectEvidenceRecord,
  ProjectRecord,
  ProjectStatus,
} from './project-types.ts';

export interface ProjectStore {
  close(): void;
  createProject(record: ProjectRecord): ProjectRecord;
  getProject(projectId: string, ownerId: string): ProjectRecord | null;
  getProjectBySlug(ownerId: string, slug: string): ProjectRecord | null;
  getProjectByManagedId(
    ownerId: string,
    managedProjectId: string,
  ): ProjectRecord | null;
  getProjectByDelegationId(
    ownerId: string,
    delegationProjectId: string,
  ): ProjectRecord | null;
  linkDelegationProject(params: {
    projectId: string;
    ownerId: string;
    delegationProjectId: string;
    linkedAt: string;
  }): { ok: true } | { ok: false; code: 'LINK_CONFLICT' };
  listDelegationProjectIds(projectId: string, ownerId: string): string[];
  listProjects(params: {
    ownerId: string;
    status?: ProjectStatus;
    query?: string;
    limit?: number;
    cursor?: string;
  }): { items: ProjectRecord[]; nextCursor: string | null; hasMore: boolean };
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
    | { ok: false; code: 'NOT_FOUND' | 'VERSION_CONFLICT'; currentVersion?: number };
  createEvidence(record: ProjectEvidenceRecord): ProjectEvidenceRecord;
  getEvidence(evidenceId: string, ownerId: string): ProjectEvidenceRecord | null;
  supersedeEvidence(params: {
    projectId: string;
    ownerId: string;
    evidenceId: string;
    supersededBy: string;
    updatedAt: string;
  }): void;
  listEvidence(projectId: string, ownerId: string): ProjectEvidenceRecord[];
  createDecision(record: ProjectDecisionRecord): ProjectDecisionRecord;
  getDecision(decisionId: string, ownerId: string): ProjectDecisionRecord | null;
  listDecisions(projectId: string, ownerId: string): ProjectDecisionRecord[];
  appendActivity(record: ProjectActivityRecord): ProjectActivityRecord;
  listActivity(
    projectId: string,
    ownerId: string,
    limit?: number,
  ): ProjectActivityRecord[];
  runInTransaction<T>(fn: () => T): T;
}
