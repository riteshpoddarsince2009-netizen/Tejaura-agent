export const SKILL_CATEGORIES = [
  'research',
  'content',
  'engineering',
  'design',
  'analytics',
  'support',
  'security',
  'operations',
  'general',
] as const;

export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

export const SKILL_LIFECYCLE_STATES = [
  'draft',
  'validated',
  'tested',
  'approved',
  'enabled',
  'disabled',
  'deprecated',
  'quarantined',
  'archived',
] as const;

export type SkillLifecycleState = (typeof SKILL_LIFECYCLE_STATES)[number];
export type SkillValidationStatus = 'unvalidated' | 'valid' | 'invalid';
export type SkillBenchmarkStatus = 'not_run' | 'passed' | 'failed';
export type SkillRiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type SkillAutonomyLevel = 'L0' | 'L1' | 'L2' | 'L3';

export interface SkillRecord {
  skill_id: string;
  owner_id: string;
  name: string;
  description: string;
  status: 'draft' | 'healthy' | 'unhealthy' | 'archived';
  category: SkillCategory;
  supported_tasks: string[];
  output_schema: Record<string, unknown>;
  required_tools: string[];
  required_models: string[];
  required_permissions: string[];
  compatible_agents: string[];
  compatible_departments: string[];
  min_autonomy: SkillAutonomyLevel;
  author: string;
  source: string;
  provenance: Record<string, unknown>;
  validation_status: SkillValidationStatus;
  benchmark_status: SkillBenchmarkStatus;
  risk_level: SkillRiskLevel;
  lifecycle_state: SkillLifecycleState;
  quarantine_reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
  active_version: number | null;
  created_at: string;
  updated_at: string;
}

export interface SkillStepDefinition {
  tool: string;
  args: Record<string, unknown>;
  save_as?: string;
}

export interface SkillAssertion {
  path: string;
  equals?: unknown;
  contains?: string;
  exists?: boolean;
}

export interface SkillCompatibility {
  contract_version?: string;
  agent_ids?: string[];
  department_ids?: string[];
  required_capabilities?: string[];
  breaking_change?: boolean;
  notes?: string;
}

export interface SkillVersionRecord {
  version_id: string;
  skill_id: string;
  version: number;
  input_schema: Record<string, unknown>;
  output_schema: Record<string, unknown>;
  steps: SkillStepDefinition[];
  assertions: SkillAssertion[];
  compatibility: SkillCompatibility;
  change_record: string | null;
  replay_input: Record<string, unknown> | null;
  source_run_id: string | null;
  replay_status: 'pending' | 'passed' | 'failed';
  validation_status: SkillValidationStatus;
  benchmark_status: SkillBenchmarkStatus;
  created_at: string;
}

export interface RunnableSkill {
  skill: SkillRecord;
  version: SkillVersionRecord;
}

export interface SkillRunRecord {
  run_id: string;
  skill_id: string;
  version_id: string | null;
  version: number;
  actor_id: string;
  project_id: string | null;
  mission_id: string | null;
  status: 'success' | 'failed' | 'denied';
  detail: string;
  error_code: string | null;
  duration_ms: number;
  evidence: Record<string, unknown>;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface SkillAssignmentRecord {
  assignment_id: string;
  skill_id: string;
  owner_id: string;
  agent_id: string;
  department_id: string | null;
  status: 'requested' | 'approved' | 'denied' | 'revoked';
  requested_by: string;
  approved_by: string | null;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface SkillBenchmarkRecord {
  result_id: string;
  skill_id: string;
  version: number;
  case_id: string;
  passed: boolean;
  metrics: Record<string, unknown>;
  evidence: Record<string, unknown>;
  created_at: string;
}

export interface SkillChangeRecord {
  change_id: string;
  skill_id: string;
  from_version: number | null;
  to_version: number | null;
  change_type:
    | 'created'
    | 'updated'
    | 'rolled_back'
    | 'deprecated'
    | 'quarantined'
    | 'approved';
  change_record: string;
  compatibility: Record<string, unknown>;
  created_by: string;
  created_at: string;
}

export interface SkillCatalogEntry {
  skill_id: string;
  name: string;
  description: string;
  category: SkillCategory;
  risk_level: SkillRiskLevel;
  version: number;
  supported_tasks: string[];
  relevance_score?: number;
  selection_reason?: string;
}

export interface SkillAgentProfile {
  agent_id: string;
  department_id: string;
  capabilities: string[];
  tool_ids: string[];
  permission_ceiling: string[];
  max_autonomy: SkillAutonomyLevel;
  status: string;
}

export interface SkillAgentDirectory {
  getAgent(agentId: string): SkillAgentProfile | null;
  getDepartment(departmentId: string): { department_id: string } | null;
}

export interface SkillStore {
  close(): void;
  createSkill(skill: SkillRecord): SkillRecord;
  getSkill(skillId: string, ownerId: string): SkillRecord | null;
  findSkillByName(ownerId: string, name: string): SkillRecord | null;
  listSkills(ownerId: string): SkillRecord[];
  updateSkill(
    skillId: string,
    ownerId: string,
    patch: Partial<Omit<SkillRecord, 'skill_id' | 'owner_id' | 'created_at'>>,
    updatedAt: string,
  ): SkillRecord | null;
  updateSkillStatus(
    skillId: string,
    ownerId: string,
    status: SkillRecord['status'],
    updatedAt: string,
  ): SkillRecord | null;
  createVersion(version: SkillVersionRecord): SkillVersionRecord;
  getVersion(skillId: string, version: number): SkillVersionRecord | null;
  findVersionBySourceRun(
    skillId: string,
    sourceRunId: string,
  ): SkillVersionRecord | null;
  latestPassedVersion(skillId: string): SkillVersionRecord | null;
  listVersions(skillId: string): SkillVersionRecord[];
  updateVersion(
    versionId: string,
    patch: Partial<
      Pick<
        SkillVersionRecord,
        'replay_status' | 'validation_status' | 'benchmark_status' | 'change_record'
      >
    >,
  ): SkillVersionRecord | null;
  updateVersionStatus(
    versionId: string,
    status: SkillVersionRecord['replay_status'],
  ): SkillVersionRecord | null;
  recordRun(run: SkillRunRecord): SkillRunRecord;
  listRuns(skillId: string, limit?: number): SkillRunRecord[];
  createAssignment(assignment: SkillAssignmentRecord): SkillAssignmentRecord;
  getAssignment(assignmentId: string, ownerId: string): SkillAssignmentRecord | null;
  findAssignment(skillId: string, agentId: string): SkillAssignmentRecord | null;
  listAssignments(
    ownerId: string,
    filter?: { skillId?: string; agentId?: string; status?: SkillAssignmentRecord['status'] },
  ): SkillAssignmentRecord[];
  updateAssignment(
    assignmentId: string,
    ownerId: string,
    patch: Partial<Pick<SkillAssignmentRecord, 'status' | 'approved_by' | 'reason'>>,
    updatedAt: string,
  ): SkillAssignmentRecord | null;
  recordBenchmark(result: SkillBenchmarkRecord): SkillBenchmarkRecord;
  listBenchmarks(skillId: string, version?: number, limit?: number): SkillBenchmarkRecord[];
  recordChange(change: SkillChangeRecord): SkillChangeRecord;
  listChanges(skillId: string, limit?: number): SkillChangeRecord[];
}
