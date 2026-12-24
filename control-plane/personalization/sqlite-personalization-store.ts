import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { applyStage3Migrations } from '../db/migrations.ts';
import type {
  ObservationStatus,
  OwnerProfile,
  OwnerRuleVersion,
  OwnerRulesState,
  PersonalizationObservation,
} from './personalization-types.ts';
import type { PersonalizationStore } from './personalization-store.ts';

function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function safePath(dbPath: string): string {
  if (dbPath === ':memory:') return dbPath;
  const resolved = path.resolve(dbPath);
  const segments = path
    .dirname(resolved)
    .split(path.sep)
    .map((segment) => segment.toLowerCase())
    .filter(Boolean);
  if (segments.some((segment) => ['public', 'dist', 'build', 'src', 'static', 'www'].includes(segment))) {
    throw new Error('Refusing to place the personalization database in a web-served directory.');
  }
  return resolved;
}

interface RawProfileRow {
  owner_id: string;
  preferred_name: string | null;
  language: string;
  timezone: string;
  communication_style: OwnerProfile['communication_style'];
  response_length: OwnerProfile['response_length'];
  explanation_level: OwnerProfile['explanation_level'];
  interaction_preferences_json: string;
  ui_preferences_json: string;
  work_habits_json: string;
  goals_json: string;
  project_preferences_json: string;
  version: number;
  created_at: string;
  updated_at: string;
}

interface RawObservationRow {
  observation_id: string;
  owner_id: string;
  category: PersonalizationObservation['category'];
  signal_key: string;
  signal_value: string;
  label: string;
  confidence: number;
  status: ObservationStatus;
  evidence_count: number;
  project_id: string | null;
  source: string;
  first_seen_at: string;
  last_seen_at: string;
  dismissed_at: string | null;
  confirmed_at: string | null;
  version: number;
}

interface RawRulesRow {
  owner_id: string;
  content: string;
  version: number;
  created_at: string | null;
  updated_at: string | null;
}

interface RawRuleVersionRow {
  version_id: string;
  owner_id: string;
  version: number;
  content: string;
  source: string;
  created_at: string;
}

function hydrateProfile(row: RawProfileRow): OwnerProfile {
  return {
    owner_id: row.owner_id,
    preferred_name: row.preferred_name,
    language: row.language,
    timezone: row.timezone,
    communication_style: row.communication_style,
    response_length: row.response_length,
    explanation_level: row.explanation_level,
    interaction_preferences: parseJson(row.interaction_preferences_json, {
      voice_first: false,
      show_suggestions: true,
      keyboard_first: false,
    }),
    ui_preferences: parseJson(row.ui_preferences_json, {
      density: 'comfortable',
      reduce_motion: false,
      compact_summaries: false,
    }),
    work_habits: parseJson(row.work_habits_json, {
      planning_style: 'structured',
      focus_hours: null,
      pinned_project_ids: [],
    }),
    goals: parseJson(row.goals_json, []),
    project_preferences: parseJson(row.project_preferences_json, []),
    configured: true,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function hydrateObservation(row: RawObservationRow): PersonalizationObservation {
  return {
    observation_id: row.observation_id,
    owner_id: row.owner_id,
    category: row.category,
    signal_key: row.signal_key,
    signal_value: row.signal_value,
    label: row.label,
    confidence: Number(row.confidence),
    status: row.status,
    evidence_count: Number(row.evidence_count),
    project_id: row.project_id,
    source: row.source,
    first_seen_at: row.first_seen_at,
    last_seen_at: row.last_seen_at,
    dismissed_at: row.dismissed_at,
    confirmed_at: row.confirmed_at,
    version: row.version,
  };
}

function hydrateRules(row: RawRulesRow): OwnerRulesState {
  return {
    owner_id: row.owner_id,
    content: row.content,
    version: Number(row.version),
    created_at: row.created_at,
    updated_at: row.updated_at,
    is_empty: row.content.trim().length === 0,
  };
}

export class SqlitePersonalizationStore implements PersonalizationStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(safePath(options.dbPath));
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  getProfile(ownerId: string): OwnerProfile | null {
    const row = this.db
      .prepare('SELECT * FROM owner_profiles WHERE owner_id = ?')
      .get(ownerId) as RawProfileRow | undefined;
    return row ? hydrateProfile(row) : null;
  }

  saveProfile(profile: OwnerProfile): OwnerProfile {
    this.db
      .prepare(
        `INSERT INTO owner_profiles (
          owner_id, preferred_name, language, timezone, communication_style,
          response_length, explanation_level, interaction_preferences_json,
          ui_preferences_json, work_habits_json, goals_json,
          project_preferences_json, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_id) DO UPDATE SET
          preferred_name = excluded.preferred_name,
          language = excluded.language,
          timezone = excluded.timezone,
          communication_style = excluded.communication_style,
          response_length = excluded.response_length,
          explanation_level = excluded.explanation_level,
          interaction_preferences_json = excluded.interaction_preferences_json,
          ui_preferences_json = excluded.ui_preferences_json,
          work_habits_json = excluded.work_habits_json,
          goals_json = excluded.goals_json,
          project_preferences_json = excluded.project_preferences_json,
          version = excluded.version,
          updated_at = excluded.updated_at`,
      )
      .run(
        profile.owner_id,
        profile.preferred_name,
        profile.language,
        profile.timezone,
        profile.communication_style,
        profile.response_length,
        profile.explanation_level,
        JSON.stringify(profile.interaction_preferences),
        JSON.stringify(profile.ui_preferences),
        JSON.stringify(profile.work_habits),
        JSON.stringify(profile.goals),
        JSON.stringify(profile.project_preferences),
        profile.version,
        profile.created_at ?? profile.updated_at ?? new Date().toISOString(),
        profile.updated_at ?? new Date().toISOString(),
      );
    return this.getProfile(profile.owner_id)!;
  }

  listObservations(
    ownerId: string,
    status?: ObservationStatus,
  ): PersonalizationObservation[] {
    const rows = status
      ? (this.db
          .prepare(
            `SELECT * FROM personalization_observations
             WHERE owner_id = ? AND status = ?
             ORDER BY last_seen_at DESC, evidence_count DESC`,
          )
          .all(ownerId, status) as unknown as RawObservationRow[])
      : (this.db
          .prepare(
            `SELECT * FROM personalization_observations
             WHERE owner_id = ?
             ORDER BY last_seen_at DESC, evidence_count DESC`,
          )
          .all(ownerId) as unknown as RawObservationRow[]);
    return rows.map(hydrateObservation);
  }

  getObservation(ownerId: string, observationId: string): PersonalizationObservation | null {
    const row = this.db
      .prepare(
        'SELECT * FROM personalization_observations WHERE owner_id = ? AND observation_id = ?',
      )
      .get(ownerId, observationId) as RawObservationRow | undefined;
    return row ? hydrateObservation(row) : null;
  }

  insertObservation(observation: PersonalizationObservation): PersonalizationObservation {
    this.db
      .prepare(
        `INSERT INTO personalization_observations (
          observation_id, owner_id, category, signal_key, signal_value, label,
          confidence, status, evidence_count, project_id, source, first_seen_at,
          last_seen_at, dismissed_at, confirmed_at, version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        observation.observation_id,
        observation.owner_id,
        observation.category,
        observation.signal_key,
        observation.signal_value,
        observation.label,
        observation.confidence,
        observation.status,
        observation.evidence_count,
        observation.project_id,
        observation.source,
        observation.first_seen_at,
        observation.last_seen_at,
        observation.dismissed_at,
        observation.confirmed_at,
        observation.version,
      );
    return this.getObservation(observation.owner_id, observation.observation_id)!;
  }

  updateObservation(observation: PersonalizationObservation): PersonalizationObservation {
    this.db
      .prepare(
        `UPDATE personalization_observations SET
          label = ?, confidence = ?, status = ?, evidence_count = ?, project_id = ?,
          last_seen_at = ?, dismissed_at = ?, confirmed_at = ?, version = ?
         WHERE observation_id = ? AND owner_id = ?`,
      )
      .run(
        observation.label,
        observation.confidence,
        observation.status,
        observation.evidence_count,
        observation.project_id,
        observation.last_seen_at,
        observation.dismissed_at,
        observation.confirmed_at,
        observation.version,
        observation.observation_id,
        observation.owner_id,
      );
    return this.getObservation(observation.owner_id, observation.observation_id)!;
  }

  getRules(ownerId: string): OwnerRulesState | null {
    const row = this.db
      .prepare('SELECT * FROM owner_rules WHERE owner_id = ?')
      .get(ownerId) as RawRulesRow | undefined;
    return row ? hydrateRules(row) : null;
  }

  saveRules(state: OwnerRulesState, source: string): OwnerRulesState {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO owner_rules (owner_id, content, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(owner_id) DO UPDATE SET
             content = excluded.content,
             version = excluded.version,
             updated_at = excluded.updated_at`,
        )
        .run(
          state.owner_id,
          state.content,
          state.version,
          state.created_at ?? state.updated_at,
          state.updated_at,
        );
      this.db
        .prepare(
          `INSERT INTO owner_rule_versions (
            version_id, owner_id, version, content, source, created_at
          ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `rulever_${state.owner_id}_${state.version}`,
          state.owner_id,
          state.version,
          state.content,
          source,
          state.updated_at ?? new Date().toISOString(),
        );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.getRules(state.owner_id)!;
  }

  listRuleVersions(ownerId: string, limit = 20): OwnerRuleVersion[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM owner_rule_versions
         WHERE owner_id = ? ORDER BY version DESC LIMIT ?`,
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 100)) as unknown as RawRuleVersionRow[];
    return rows.map((row) => ({
      version_id: row.version_id,
      owner_id: row.owner_id,
      version: Number(row.version),
      content: row.content,
      created_at: row.created_at,
      source: row.source,
    }));
  }
}
