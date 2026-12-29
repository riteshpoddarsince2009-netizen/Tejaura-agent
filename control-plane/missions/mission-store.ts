import type {
  ContextEmbeddingRecord,
  ContextEntryRecord,
  ContextEntryVersionRecord,
  ContextScope,
} from '../context/context-types.ts';
import type {
  ModelProviderRecord,
  ProviderUsageRecord,
} from '../../intelligence/providers/m2/provider-types.ts';
import type {
  MissionCheckpointRecord,
  MissionEventRecord,
  MissionRecord,
  MissionScheduleRecord,
  MissionStatus,
  MissionStepRecord,
  MissionStepStatus,
} from './mission-types.ts';

export interface MissionStore {
  close(): void;

  createMission(params: {
    mission: MissionRecord;
    steps: MissionStepRecord[];
    event: Omit<MissionEventRecord, 'event_id'>;
  }): { created: boolean; mission: MissionRecord; steps: MissionStepRecord[] };
  getMission(missionId: string, ownerId: string): MissionRecord | null;
  getMissionByIdempotencyKey(
    ownerId: string,
    idempotencyKey: string,
  ): MissionRecord | null;
  listMissions(params: {
    ownerId: string;
    status?: MissionStatus;
    limit?: number;
  }): MissionRecord[];
  listActiveMissions(ownerId: string): MissionRecord[];
  updateMission(params: {
    missionId: string;
    ownerId: string;
    expectedVersion?: number;
    status?: MissionStatus;
    parentMissionId?: string | null;
    delegationProjectId?: string | null;
    plan?: MissionRecord['plan'];
    clarificationQuestions?: string[];
    assumptions?: string[];
    requiredCapabilities?: string[];
    requiredPermissions?: string[];
    approvalCheckpoints?: string[];
    acceptanceCriteria?: string[];
    expectedOutputs?: string[];
    contextSnapshot?: MissionRecord['context_snapshot'];
    result?: Record<string, unknown> | null;
    error?: MissionRecord['error'];
    checkpoint?: Record<string, unknown> | null;
    compiledAt?: string | null;
    startedAt?: string | null;
    finishedAt?: string | null;
    updatedAt: string;
  }): MissionRecord | null;

  finalizeMissionStart(params: {
    missionId: string;
    ownerId: string;
    expectedVersion: number;
    delegationProjectId: string;
    checkpoint: Record<string, unknown>;
    startedAt: string;
    updatedAt: string;
    queuedStepIds: string[];
    event: Omit<MissionEventRecord, 'event_id'>;
    checkpointRecord: MissionCheckpointRecord;
  }): MissionRecord | null;

  replaceMissionSteps(missionId: string, steps: MissionStepRecord[]): void;
  getMissionSteps(missionId: string): MissionStepRecord[];
  getMissionStep(missionId: string, stepId: string): MissionStepRecord | null;
  updateMissionStep(params: {
    missionId: string;
    stepId: string;
    status?: MissionStepStatus;
    delegationTaskId?: string | null;
    orchestrationTaskId?: string | null;
    result?: Record<string, unknown> | null;
    error?: MissionStepRecord['error'];
    startedAt?: string | null;
    finishedAt?: string | null;
    updatedAt: string;
  }): MissionStepRecord | null;

  appendMissionEvent(event: Omit<MissionEventRecord, 'event_id'>): MissionEventRecord;
  listMissionEvents(
    missionId: string,
    afterEventId?: number,
    limit?: number,
  ): MissionEventRecord[];

  runInTransaction<T>(fn: () => T): T;
  addMissionCheckpoint(checkpoint: MissionCheckpointRecord): MissionCheckpointRecord;
  appendMissionCheckpoint(params: {
    checkpoint_id: string;
    mission_id: string;
    state: Record<string, unknown>;
    created_at: string;
  }): MissionCheckpointRecord;
  listMissionCheckpoints(missionId: string, limit?: number): MissionCheckpointRecord[];

  createContextEntry(entry: ContextEntryRecord): ContextEntryRecord;
  getContextEntry(entryId: string, ownerId: string): ContextEntryRecord | null;
  listContextOwnerIds(): string[];
  listContextEntries(params: {
    ownerId: string;
    scopes?: ContextScope[];
    categories?: ContextEntryRecord['memory_category'][];
    verificationStatuses?: ContextEntryRecord['verification_status'][];
    authorities?: ContextEntryRecord['authority'][];
    query?: string;
    projectId?: string | null;
    missionId?: string | null;
    conversationId?: string | null;
    agentId?: string | null;
    includeRestricted?: boolean;
    limit?: number;
  }): ContextEntryRecord[];
  searchContextEntriesFts(params: {
    ownerId: string;
    query: string;
    scopes?: ContextScope[];
    categories?: ContextEntryRecord['memory_category'][];
    authorities?: ContextEntryRecord['authority'][];
    projectId?: string | null;
    missionId?: string | null;
    conversationId?: string | null;
    agentId?: string | null;
    includeRestricted?: boolean;
    limit?: number;
  }): ContextEntryRecord[];
  createContextEntryVersion(version: ContextEntryVersionRecord): ContextEntryVersionRecord;
  listContextEntryVersions(params: {
    entryId: string;
    ownerId: string;
    limit?: number;
  }): ContextEntryVersionRecord[];
  updateContextEntry(params: {
    entryId: string;
    ownerId: string;
    expectedVersion?: number;
    title?: string;
    content?: string;
    tags?: string[];
    sensitivity?: ContextEntryRecord['sensitivity'];
    sourceReference?: string | null;
    authority?: ContextEntryRecord['authority'];
    confidence?: number;
    memoryCategory?: ContextEntryRecord['memory_category'];
    verificationStatus?: ContextEntryRecord['verification_status'];
    supersededBy?: string | null;
    expiresAt?: string | null;
    updatedAt: string;
  }): ContextEntryRecord | null;

  upsertContextEmbedding(embedding: ContextEmbeddingRecord): ContextEmbeddingRecord;
  listContextEmbeddings(params: {
    ownerId: string;
    modelId: string;
    entryIds?: string[];
  }): ContextEmbeddingRecord[];
  countContextEmbeddings(ownerId: string, modelId: string): number;

  createProvider(provider: ModelProviderRecord): ModelProviderRecord;
  getProvider(providerId: string): ModelProviderRecord | null;
  listProviders(): ModelProviderRecord[];
  updateProvider(params: {
    providerId: string;
    expectedVersion?: number;
    enabled?: boolean;
    healthStatus?: ModelProviderRecord['health_status'];
    declaredCapabilities?: ModelProviderRecord['declared_capabilities'];
    verifiedCapabilities?: ModelProviderRecord['verified_capabilities'];
    modelIds?: string[];
    modelMetadata?: ModelProviderRecord['model_metadata'];
    latencyMs?: number | null;
    lastCheckedAt?: string | null;
    lastError?: string | null;
    failureCategory?: ModelProviderRecord['failure_category'];
    consecutiveFailures?: number;
    lastFailureAt?: string | null;
    cooldownUntil?: string | null;
    updatedAt: string;
  }): ModelProviderRecord | null;
  recordProviderUsage(params: {
    providerId: string;
    modelId: string;
    success: boolean;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    latencyMs: number;
    usedAt: string;
  }): ProviderUsageRecord;
  listProviderUsage(providerId?: string): ProviderUsageRecord[];
  recordProviderBudgetEvent(params: {
    missionId: string | null;
    taskId: string | null;
    providerId: string;
    modelId: string;
    totalTokens: number;
    success: boolean;
    createdAt: string;
  }): void;
  getProviderBudgetUsage(params: {
    sinceIso: string;
    missionId?: string | null;
  }): { requests: number; tokens: number };

  createMissionSchedule(schedule: MissionScheduleRecord): MissionScheduleRecord;
  getMissionSchedule(scheduleId: string): MissionScheduleRecord | null;
  listMissionSchedules(ownerId: string): MissionScheduleRecord[];
  listDueMissionSchedules(nowIso: string): MissionScheduleRecord[];
  updateMissionSchedule(params: {
    scheduleId: string;
    nextRunAt?: string;
    enabled?: boolean;
    lastMissionId?: string | null;
    lastRunAt?: string | null;
    updatedAt: string;
  }): MissionScheduleRecord | null;
}
