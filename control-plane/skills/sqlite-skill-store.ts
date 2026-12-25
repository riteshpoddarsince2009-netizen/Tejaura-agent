import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  SkillAssignmentRecord,
  SkillBenchmarkRecord,
  SkillChangeRecord,
  SkillRecord,
  SkillRunRecord,
  SkillStore,
  SkillVersionRecord,
} from './skill-types.ts';

function assertSafeDbPath(dbPath: string): string {
  if (typeof dbPath !== 'string' || dbPath.trim().length === 0 || dbPath.includes('\0')) {
    throw new Error('Skill store requires a safe database path.');
  }
  return dbPath;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function toSkill(row: Record<string, unknown>): SkillRecord {
  return {
    skill_id: String(row.skill_id),
    owner_id: String(row.owner_id),
    name: String(row.name),
    description: String(row.description),
    status: row.status as SkillRecord['status'],
    category: (row.category as SkillRecord['category']) ?? 'general',
    supported_tasks: parseJson<string[]>(row.supported_tasks_json, []),
    output_schema: parseJson<Record<string, unknown>>(row.output_schema_json, { type: 'object' }),
    required_tools: parseJson<string[]>(row.required_tools_json, []),
    required_models: parseJson<string[]>(row.required_models_json, []),
    required_permissions: parseJson<string[]>(row.required_permissions_json, []),
    compatible_agents: parseJson<string[]>(row.compatible_agents_json, []),
    compatible_departments: parseJson<string[]>(row.compatible_departments_json, []),
    min_autonomy: (row.min_autonomy as SkillRecord['min_autonomy']) ?? 'L1',
    author: String(row.author ?? 'owner'),
    source: String(row.source ?? 'owner'),
    provenance: parseJson<Record<string, unknown>>(row.provenance_json, {}),
    validation_status:
      (row.validation_status as SkillRecord['validation_status']) ?? 'unvalidated',
    benchmark_status:
      (row.benchmark_status as SkillRecord['benchmark_status']) ?? 'not_run',
    risk_level: (row.risk_level as SkillRecord['risk_level']) ?? 'low',
    lifecycle_state:
      (row.lifecycle_state as SkillRecord['lifecycle_state']) ?? 'draft',
    quarantine_reason: row.quarantine_reason ? String(row.quarantine_reason) : null,
    approved_by: row.approved_by ? String(row.approved_by) : null,
    approved_at: row.approved_at ? String(row.approved_at) : null,
    active_version:
      row.active_version === null || row.active_version === undefined
        ? null
        : Number(row.active_version),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toVersion(row: Record<string, unknown>): SkillVersionRecord {
  return {
    version_id: String(row.version_id),
    skill_id: String(row.skill_id),
    version: Number(row.version),
    input_schema: parseJson<Record<string, unknown>>(row.input_schema_json, {}),
    output_schema: parseJson<Record<string, unknown>>(row.output_schema_json, {
      type: 'object',
    }),
    steps: parseJson<SkillVersionRecord['steps']>(row.steps_json, []),
    assertions: parseJson<SkillVersionRecord['assertions']>(row.assertions_json, []),
    compatibility: parseJson<SkillVersionRecord['compatibility']>(
      row.compatibility_json,
      {},
    ),
    change_record: row.change_record ? String(row.change_record) : null,
    replay_input: row.replay_input_json
      ? parseJson<Record<string, unknown>>(row.replay_input_json, {})
      : null,
    source_run_id: row.source_run_id ? String(row.source_run_id) : null,
    replay_status: row.replay_status as SkillVersionRecord['replay_status'],
    validation_status:
      (row.validation_status as SkillVersionRecord['validation_status']) ?? 'unvalidated',
    benchmark_status:
      (row.benchmark_status as SkillVersionRecord['benchmark_status']) ?? 'not_run',
    created_at: String(row.created_at),
  };
}

function toRun(row: Record<string, unknown>): SkillRunRecord {
  return {
    run_id: String(row.run_id),
    skill_id: String(row.skill_id),
    version_id: row.version_id ? String(row.version_id) : null,
    version: Number(row.version),
    actor_id: String(row.actor_id),
    project_id: row.project_id ? String(row.project_id) : null,
    mission_id: row.mission_id ? String(row.mission_id) : null,
    status: row.status as SkillRunRecord['status'],
    detail: String(row.detail),
    error_code: row.error_code ? String(row.error_code) : null,
    duration_ms: Number(row.duration_ms ?? 0),
    evidence: parseJson<Record<string, unknown>>(row.evidence_json, {}),
    started_at: row.started_at ? String(row.started_at) : null,
    finished_at: row.finished_at ? String(row.finished_at) : null,
    created_at: String(row.created_at),
  };
}

function toAssignment(row: Record<string, unknown>): SkillAssignmentRecord {
  return {
    assignment_id: String(row.assignment_id),
    skill_id: String(row.skill_id),
    owner_id: String(row.owner_id),
    agent_id: String(row.agent_id),
    department_id: row.department_id ? String(row.department_id) : null,
    status: row.status as SkillAssignmentRecord['status'],
    requested_by: String(row.requested_by),
    approved_by: row.approved_by ? String(row.approved_by) : null,
    reason: row.reason ? String(row.reason) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function toBenchmark(row: Record<string, unknown>): SkillBenchmarkRecord {
  return {
    result_id: String(row.result_id),
    skill_id: String(row.skill_id),
    version: Number(row.version),
    case_id: String(row.case_id),
    passed: Number(row.passed) === 1,
    metrics: parseJson<Record<string, unknown>>(row.metrics_json, {}),
    evidence: parseJson<Record<string, unknown>>(row.evidence_json, {}),
    created_at: String(row.created_at),
  };
}

function toChange(row: Record<string, unknown>): SkillChangeRecord {
  return {
    change_id: String(row.change_id),
    skill_id: String(row.skill_id),
    from_version:
      row.from_version === null || row.from_version === undefined
        ? null
        : Number(row.from_version),
    to_version:
      row.to_version === null || row.to_version === undefined
        ? null
        : Number(row.to_version),
    change_type: row.change_type as SkillChangeRecord['change_type'],
    change_record: String(row.change_record),
    compatibility: parseJson<Record<string, unknown>>(row.compatibility_json, {}),
    created_by: String(row.created_by),
    created_at: String(row.created_at),
  };
}

const SKILL_COLUMNS: Record<string, { column: string; json?: boolean }> = {
  name: { column: 'name' },
  description: { column: 'description' },
  status: { column: 'status' },
  category: { column: 'category' },
  supported_tasks: { column: 'supported_tasks_json', json: true },
  output_schema: { column: 'output_schema_json', json: true },
  required_tools: { column: 'required_tools_json', json: true },
  required_models: { column: 'required_models_json', json: true },
  required_permissions: { column: 'required_permissions_json', json: true },
  compatible_agents: { column: 'compatible_agents_json', json: true },
  compatible_departments: { column: 'compatible_departments_json', json: true },
  min_autonomy: { column: 'min_autonomy' },
  author: { column: 'author' },
  source: { column: 'source' },
  provenance: { column: 'provenance_json', json: true },
  validation_status: { column: 'validation_status' },
  benchmark_status: { column: 'benchmark_status' },
  risk_level: { column: 'risk_level' },
  lifecycle_state: { column: 'lifecycle_state' },
  quarantine_reason: { column: 'quarantine_reason' },
  approved_by: { column: 'approved_by' },
  approved_at: { column: 'approved_at' },
  active_version: { column: 'active_version' },
};

const VERSION_COLUMNS: Record<string, string> = {
  replay_status: 'replay_status',
  validation_status: 'validation_status',
  benchmark_status: 'benchmark_status',
  change_record: 'change_record',
};

export class SqliteSkillStore implements SkillStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(assertSafeDbPath(options.dbPath));
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  createSkill(skill: SkillRecord): SkillRecord {
    this.db
      .prepare(
        `INSERT INTO skills (
          skill_id, owner_id, name, description, status, category,
          supported_tasks_json, output_schema_json, required_tools_json,
          required_models_json, required_permissions_json, compatible_agents_json,
          compatible_departments_json, min_autonomy, author, source, provenance_json,
          validation_status, benchmark_status, risk_level, lifecycle_state,
          quarantine_reason, approved_by, approved_at, active_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        skill.skill_id,
        skill.owner_id,
        skill.name,
        skill.description,
        skill.status,
        skill.category,
        JSON.stringify(skill.supported_tasks),
        JSON.stringify(skill.output_schema),
        JSON.stringify(skill.required_tools),
        JSON.stringify(skill.required_models),
        JSON.stringify(skill.required_permissions),
        JSON.stringify(skill.compatible_agents),
        JSON.stringify(skill.compatible_departments),
        skill.min_autonomy,
        skill.author,
        skill.source,
        JSON.stringify(skill.provenance),
        skill.validation_status,
        skill.benchmark_status,
        skill.risk_level,
        skill.lifecycle_state,
        skill.quarantine_reason,
        skill.approved_by,
        skill.approved_at,
        skill.active_version,
        skill.created_at,
        skill.updated_at,
      );
    return this.getSkill(skill.skill_id, skill.owner_id)!;
  }

  getSkill(skillId: string, ownerId: string): SkillRecord | null {
    const row = this.db
      .prepare('SELECT * FROM skills WHERE skill_id = ? AND owner_id = ?')
      .get(skillId, ownerId) as Record<string, unknown> | undefined;
    return row ? toSkill(row) : null;
  }

  findSkillByName(ownerId: string, name: string): SkillRecord | null {
    const row = this.db
      .prepare('SELECT * FROM skills WHERE owner_id = ? AND name = ?')
      .get(ownerId, name) as Record<string, unknown> | undefined;
    return row ? toSkill(row) : null;
  }

  listSkills(ownerId: string): SkillRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM skills WHERE owner_id = ? ORDER BY name ASC')
      .all(ownerId) as Record<string, unknown>[];
    return rows.map(toSkill);
  }

  updateSkill(
    skillId: string,
    ownerId: string,
    patch: Partial<Omit<SkillRecord, 'skill_id' | 'owner_id' | 'created_at'>>,
    updatedAt: string,
  ): SkillRecord | null {
    const assignments: string[] = [];
    const values: Array<string | number | null> = [];
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'updated_at' || value === undefined) continue;
      const mapping = SKILL_COLUMNS[key];
      if (!mapping) continue;
      assignments.push(`${mapping.column} = ?`);
      values.push(mapping.json ? JSON.stringify(value) : (value as string | number | null));
    }
    if (assignments.length > 0) {
      assignments.push('updated_at = ?');
      values.push(updatedAt, skillId, ownerId);
      this.db
        .prepare(
          `UPDATE skills SET ${assignments.join(', ')} WHERE skill_id = ? AND owner_id = ?`,
        )
        .run(...values);
    }
    return this.getSkill(skillId, ownerId);
  }

  updateSkillStatus(
    skillId: string,
    ownerId: string,
    status: SkillRecord['status'],
    updatedAt: string,
  ): SkillRecord | null {
    return this.updateSkill(skillId, ownerId, { status }, updatedAt);
  }

  createVersion(version: SkillVersionRecord): SkillVersionRecord {
    this.db
      .prepare(
        `INSERT INTO skill_versions (
          version_id, skill_id, version, input_schema_json, output_schema_json,
          steps_json, assertions_json, compatibility_json, change_record,
          replay_input_json, source_run_id, replay_status, validation_status,
          benchmark_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        version.version_id,
        version.skill_id,
        version.version,
        JSON.stringify(version.input_schema),
        JSON.stringify(version.output_schema),
        JSON.stringify(version.steps),
        JSON.stringify(version.assertions),
        JSON.stringify(version.compatibility),
        version.change_record,
        version.replay_input ? JSON.stringify(version.replay_input) : null,
        version.source_run_id,
        version.replay_status,
        version.validation_status,
        version.benchmark_status,
        version.created_at,
      );
    return this.getVersion(version.skill_id, version.version)!;
  }

  getVersion(skillId: string, version: number): SkillVersionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM skill_versions WHERE skill_id = ? AND version = ?')
      .get(skillId, version) as Record<string, unknown> | undefined;
    return row ? toVersion(row) : null;
  }

  findVersionBySourceRun(
    skillId: string,
    sourceRunId: string,
  ): SkillVersionRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM skill_versions WHERE skill_id = ? AND source_run_id = ? ORDER BY version DESC LIMIT 1',
      )
      .get(skillId, sourceRunId) as Record<string, unknown> | undefined;
    return row ? toVersion(row) : null;
  }

  latestPassedVersion(skillId: string): SkillVersionRecord | null {
    const row = this.db
      .prepare(
        "SELECT * FROM skill_versions WHERE skill_id = ? AND replay_status = 'passed' ORDER BY version DESC LIMIT 1",
      )
      .get(skillId) as Record<string, unknown> | undefined;
    return row ? toVersion(row) : null;
  }

  listVersions(skillId: string): SkillVersionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY version DESC')
      .all(skillId) as Record<string, unknown>[];
    return rows.map(toVersion);
  }

  updateVersion(
    versionId: string,
    patch: Partial<
      Pick<
        SkillVersionRecord,
        'replay_status' | 'validation_status' | 'benchmark_status' | 'change_record'
      >
    >,
  ): SkillVersionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM skill_versions WHERE version_id = ?')
      .get(versionId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const assignments: string[] = [];
    const values: Array<string | number | null> = [];
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      const column = VERSION_COLUMNS[key];
      if (!column) continue;
      assignments.push(`${column} = ?`);
      values.push(value as string | number | null);
    }
    if (assignments.length > 0) {
      values.push(versionId);
      this.db
        .prepare(`UPDATE skill_versions SET ${assignments.join(', ')} WHERE version_id = ?`)
        .run(...values);
    }
    return this.getVersion(String(row.skill_id), Number(row.version));
  }

  updateVersionStatus(
    versionId: string,
    status: SkillVersionRecord['replay_status'],
  ): SkillVersionRecord | null {
    return this.updateVersion(versionId, { replay_status: status });
  }

  recordRun(run: SkillRunRecord): SkillRunRecord {
    this.db
      .prepare(
        `INSERT INTO skill_runs (
          run_id, skill_id, version_id, version, actor_id, project_id, mission_id,
          status, detail, error_code, duration_ms, evidence_json, started_at,
          finished_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        run.run_id,
        run.skill_id,
        run.version_id,
        run.version,
        run.actor_id,
        run.project_id,
        run.mission_id,
        run.status,
        run.detail,
        run.error_code,
        run.duration_ms,
        JSON.stringify(run.evidence),
        run.started_at,
        run.finished_at,
        run.created_at,
      );
    return run;
  }

  listRuns(skillId: string, limit = 50): SkillRunRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM skill_runs WHERE skill_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(skillId, Math.min(Math.max(limit, 1), 200)) as Record<string, unknown>[];
    return rows.map(toRun);
  }

  createAssignment(assignment: SkillAssignmentRecord): SkillAssignmentRecord {
    this.db
      .prepare(
        `INSERT INTO skill_assignments (
          assignment_id, skill_id, owner_id, agent_id, department_id, status,
          requested_by, approved_by, reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        assignment.assignment_id,
        assignment.skill_id,
        assignment.owner_id,
        assignment.agent_id,
        assignment.department_id,
        assignment.status,
        assignment.requested_by,
        assignment.approved_by,
        assignment.reason,
        assignment.created_at,
        assignment.updated_at,
      );
    return this.getAssignment(assignment.assignment_id, assignment.owner_id)!;
  }

  getAssignment(assignmentId: string, ownerId: string): SkillAssignmentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM skill_assignments WHERE assignment_id = ? AND owner_id = ?')
      .get(assignmentId, ownerId) as Record<string, unknown> | undefined;
    return row ? toAssignment(row) : null;
  }

  findAssignment(skillId: string, agentId: string): SkillAssignmentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM skill_assignments WHERE skill_id = ? AND agent_id = ?')
      .get(skillId, agentId) as Record<string, unknown> | undefined;
    return row ? toAssignment(row) : null;
  }

  listAssignments(
    ownerId: string,
    filter: { skillId?: string; agentId?: string; status?: SkillAssignmentRecord['status'] } = {},
  ): SkillAssignmentRecord[] {
    const clauses = ['owner_id = ?'];
    const values: Array<string | number | null> = [ownerId];
    if (filter.skillId) {
      clauses.push('skill_id = ?');
      values.push(filter.skillId);
    }
    if (filter.agentId) {
      clauses.push('agent_id = ?');
      values.push(filter.agentId);
    }
    if (filter.status) {
      clauses.push('status = ?');
      values.push(filter.status);
    }
    const rows = this.db
      .prepare(`SELECT * FROM skill_assignments WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC`)
      .all(...values) as Record<string, unknown>[];
    return rows.map(toAssignment);
  }

  updateAssignment(
    assignmentId: string,
    ownerId: string,
    patch: Partial<Pick<SkillAssignmentRecord, 'status' | 'approved_by' | 'reason'>>,
    updatedAt: string,
  ): SkillAssignmentRecord | null {
    const assignments: string[] = [];
    const values: Array<string | number | null> = [];
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (!['status', 'approved_by', 'reason'].includes(key)) continue;
      assignments.push(`${key} = ?`);
      values.push(value as string | number | null);
    }
    if (assignments.length > 0) {
      assignments.push('updated_at = ?');
      values.push(updatedAt, assignmentId, ownerId);
      this.db
        .prepare(
          `UPDATE skill_assignments SET ${assignments.join(', ')} WHERE assignment_id = ? AND owner_id = ?`,
        )
        .run(...values);
    }
    return this.getAssignment(assignmentId, ownerId);
  }

  recordBenchmark(result: SkillBenchmarkRecord): SkillBenchmarkRecord {
    this.db
      .prepare(
        `INSERT INTO skill_benchmark_results (
          result_id, skill_id, version, case_id, passed, metrics_json,
          evidence_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        result.result_id,
        result.skill_id,
        result.version,
        result.case_id,
        result.passed ? 1 : 0,
        JSON.stringify(result.metrics),
        JSON.stringify(result.evidence),
        result.created_at,
      );
    return result;
  }

  listBenchmarks(
    skillId: string,
    version?: number,
    limit = 100,
  ): SkillBenchmarkRecord[] {
    const rows = (
      version === undefined
        ? this.db
            .prepare(
              'SELECT * FROM skill_benchmark_results WHERE skill_id = ? ORDER BY created_at DESC LIMIT ?',
            )
            .all(skillId, Math.min(Math.max(limit, 1), 500))
        : this.db
            .prepare(
              'SELECT * FROM skill_benchmark_results WHERE skill_id = ? AND version = ? ORDER BY created_at DESC LIMIT ?',
            )
            .all(skillId, version, Math.min(Math.max(limit, 1), 500))
    ) as Record<string, unknown>[];
    return rows.map(toBenchmark);
  }

  recordChange(change: SkillChangeRecord): SkillChangeRecord {
    this.db
      .prepare(
        `INSERT INTO skill_change_records (
          change_id, skill_id, from_version, to_version, change_type,
          change_record, compatibility_json, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        change.change_id,
        change.skill_id,
        change.from_version,
        change.to_version,
        change.change_type,
        change.change_record,
        JSON.stringify(change.compatibility),
        change.created_by,
        change.created_at,
      );
    return change;
  }

  listChanges(skillId: string, limit = 50): SkillChangeRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM skill_change_records WHERE skill_id = ? ORDER BY created_at DESC LIMIT ?',
      )
      .all(skillId, Math.min(Math.max(limit, 1), 200)) as Record<string, unknown>[];
    return rows.map(toChange);
  }
}
