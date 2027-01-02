import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import { SqliteOrchestrationStore } from "../db/index.ts";
import { STAGE3_MIGRATIONS } from "../db/migrations.ts";
import type { ManagedProjectRecord } from "../db/store-types.ts";

const dirs: string[] = [];

function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-m1-migrations-"));
  dirs.push(dir);
  return path.join(dir, "tejaura.db");
}

after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe("M1 — persistence migrations and record versioning", () => {
  it("applies migrations 1 through 67 and creates conversation, M2, execution-origin, task-lease, fencing, retry-backoff, mission-idempotency, canonical-project, budget, semantic-memory, business, operations, billing, revenue, evolution, improvement-governance, computer-use, security-engagement, self-build, connection, device, settings, domain-pack, operating-mode, decision, phone-agent, workforce, security-asset, security-retest, desktop-companion, production-assurance, owner-personalisation, benchmark-harness, organisation-registry, organisation-dispatch, hybrid-memory-provenance, skill-capability-ecosystem, agent-interoperability, operational-intelligence, canonical-project-integration, instinct-engine, identity/self-knowledge, file/media-ingestion, grounded-file-analysis, workforce-clarification-gate, provider-circuit-state, autonomous-core, conversation-message-attachments, and intelligence-department lifecycle tables", () => {
    const dbPath = tempDbPath();
    const store = new SqliteOrchestrationStore({ dbPath });
    try {
      const applied = store.getAppliedMigrations();
      const versions = applied.map((entry) => entry.version);
      assert.deepEqual(
        versions,
        Array.from({ length: 67 }, (_, index) => index + 1),
      );
      assert.ok(applied.some((entry) => entry.name.includes("instinct_engine")));
      assert.ok(applied.some((entry) => entry.name.includes("conversations_and_messages")));
      assert.ok(applied.some((entry) => entry.name.includes("approval_subjects_and_versions")));
      assert.ok(applied.some((entry) => entry.name.includes("idempotency_and_artifacts")));
      assert.ok(applied.some((entry) => entry.name.includes("intelligence_and_execution")));
      assert.ok(applied.some((entry) => entry.name.includes("delegation_retry_backoff")));
      assert.ok(applied.some((entry) => entry.name.includes("mission_idempotency_hash")));
      assert.ok(applied.some((entry) => entry.name.includes("canonical_projects")));
      assert.ok(
        applied.some((entry) => entry.name.includes("provider_budget_and_semantic_memory")),
      );
      assert.ok(applied.some((entry) => entry.name.includes("business_briefs_and_products")));
      assert.ok(applied.some((entry) => entry.name.includes("agent_loop_and_tool_gateway")));
      assert.ok(applied.some((entry) => entry.name.includes("metric_definitions_and_samples")));
      assert.ok(applied.some((entry) => entry.name.includes("research_sources_and_evidence")));
      assert.ok(applied.some((entry) => entry.name.includes("publishing_channels_and_content")));
      assert.ok(applied.some((entry) => entry.name.includes("support_inbox_and_sla")));
      assert.ok(applied.some((entry) => entry.name.includes("operations_health_and_daily_brief")));
      assert.ok(applied.some((entry) => entry.name.includes("skill_library")));
      assert.ok(applied.some((entry) => entry.name.includes("triggers_and_fires")));
      assert.ok(applied.some((entry) => entry.name.includes("improvement_loop")));
      assert.ok(applied.some((entry) => entry.name.includes("connector_bindings")));
      assert.ok(applied.some((entry) => entry.name.includes("billing_intents")));
      assert.ok(applied.some((entry) => entry.name.includes("revenue_events")));
      assert.ok(applied.some((entry) => entry.name.includes("evolution_engine")));
      assert.ok(applied.some((entry) => entry.name.includes("evolution_finding_uniqueness")));
      assert.ok(applied.some((entry) => entry.name.includes("skill_replay_evidence")));
      assert.ok(applied.some((entry) => entry.name.includes("trigger_watchdog")));
      assert.ok(applied.some((entry) => entry.name.includes("improvement_governance")));
      assert.ok(applied.some((entry) => entry.name.includes("computer_use_sessions")));
      assert.ok(applied.some((entry) => entry.name.includes("security_engagements")));
      assert.ok(applied.some((entry) => entry.name.includes("self_build_delegation")));
      assert.ok(applied.some((entry) => entry.name.includes("connection_registry")));
      assert.ok(applied.some((entry) => entry.name.includes("device_registry")));
      assert.ok(applied.some((entry) => entry.name.includes("operator_settings")));
      assert.ok(applied.some((entry) => entry.name.includes("domain_packs_modes_decisions")));
      assert.ok(applied.some((entry) => entry.name.includes("phone_device_agent")));
      assert.ok(applied.some((entry) => entry.name.includes("desktop_companion")));
      assert.ok(applied.some((entry) => entry.name.includes("owner_personalization")));
      assert.ok(applied.some((entry) => entry.name.includes("production_assurance")));
      assert.ok(applied.some((entry) => entry.name.includes("benchmark_harness")));
      assert.ok(applied.some((entry) => entry.name.includes("organisation_registry")));
      assert.ok(applied.some((entry) => entry.name.includes("hybrid_memory_provenance")));
      assert.ok(applied.some((entry) => entry.name.includes("skill_capability_ecosystem")));
      assert.ok(applied.some((entry) => entry.name.includes("agent_interoperability")));
      assert.ok(applied.some((entry) => entry.name.includes("operational_intelligence")));
      assert.ok(applied.some((entry) => entry.name.includes("canonical_project_integration")));
      assert.ok(applied.some((entry) => entry.name.includes("identity_and_self_knowledge")));
      assert.ok(applied.some((entry) => entry.name.includes("file_media_ingestion")));
      assert.ok(applied.some((entry) => entry.name.includes("grounded_file_analyses")));
      assert.ok(applied.some((entry) => entry.name.includes("autonomous_workforce")));
      assert.ok(
        applied.some((entry) => entry.name.includes("conversation_message_attachments")),
      );

      const db = new DatabaseSync(dbPath);
      try {
        const tables = db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((row) => String((row as { name: string }).name));
        assert.ok(tables.includes("conversations"));
        assert.ok(tables.includes("messages"));
        assert.ok(tables.includes("conversation_generation_jobs"));
        assert.ok(tables.includes("message_stream_events"));
        assert.ok(tables.includes("api_idempotency_keys"));
        assert.ok(tables.includes("project_delegation_links"));
        for (const table of [
          "domain_packs",
          "domain_pack_installs",
          "operating_modes",
          "decisions",
          "decision_options",
          "decision_outcomes",
          "phone_agents",
          "phone_actions",
          "phone_action_evidence",
          "phone_routines",
          "phone_routine_runs",
          "phone_health_checks",
          "ingested_files",
          "file_events",
          "file_chunks",
          "file_analyses",
          "conversation_message_attachments",
        ]) {
          assert.ok(tables.includes(table), table);
        }
        const analysisColumns = db
          .prepare("PRAGMA table_info(file_analyses)")
          .all()
          .map((row) => (row as { name: string }).name);
        for (const column of ["citations_json", "grounding_json"]) {
          assert.ok(analysisColumns.includes(column), `file_analyses must expose ${column}`);
        }
        for (const table of [
          "missions",
          "mission_steps",
          "mission_events",
          "mission_checkpoints",
          "context_entries",
          "context_entry_versions",
          "context_entries_fts",
          "model_providers",
          "model_provider_usage",
          "mission_schedules",
          "projects",
          "project_evidence",
          "project_decisions",
          "project_activity",
          "context_embeddings",
          "provider_budget_events",
          "business_products",
          "business_briefs",
          "agent_runs",
          "agent_steps",
          "agent_events",
          "tool_registry",
          "tool_invocations",
          "metric_definitions",
          "metric_samples",
          "research_sources",
          "research_evidence",
          "content_channels",
          "content_items",
          "content_assets",
          "publish_attempts",
          "publish_quotas",
          "support_threads",
          "support_messages",
          "support_drafts",
          "support_intents",
          "support_sla",
          "health_checks",
          "incidents",
          "daily_briefs",
          "skills",
          "skill_versions",
          "skill_runs",
          "skill_assignments",
          "skill_benchmark_results",
          "skill_change_records",
          "trigger_definitions",
          "trigger_fires",
          "improvement_proposals",
          "experiments",
          "change_applications",
          "rollbacks",
          "improvement_reviews",
          "improvement_standing_policies",
          "improvement_monitor_checks",
          "connector_bindings",
          "billing_intents",
          "revenue_events",
          "evolution_signals",
          "evolution_findings",
          "evolution_proposals",
          "evolution_benchmark_cases",
          "evolution_experiments",
          "evolution_experiment_results",
          "evolution_capabilities",
          "evolution_capability_versions",
          "evolution_model_performance",
          "evolution_agent_versions",
          "evolution_applications",
          "evolution_monitor_checks",
          "computer_use_sessions",
          "computer_use_actions",
          "security_engagements",
          "security_scans",
          "security_findings",
          "security_assets",
          "security_retests",
          "desktop_sessions",
          "desktop_actions",
          "desktop_action_events",
          "self_build_briefs",
          "self_build_jobs",
          "provider_connections",
          "connections",
          "connection_health_runs",
          "device_pairing_codes",
          "devices",
          "settings",
          "workforce_departments",
          "workforce_roles",
          "workforce_employees",
          "workforce_assignments",
          "workforce_reviews",
          "assurance_releases",
          "assurance_evidence",
          "benchmark_runs",
          "benchmark_scenario_results",
          "organisation_departments",
          "organisation_agents",
          "organisation_agent_aliases",
          "organisation_routing_plans",
          "organisation_dispatches",
          "agent_messages",
          "agent_message_events",
          "interop_benchmark_runs",
          "interop_benchmark_cases",
          "execution_traces",
          "execution_trace_spans",
          "operational_alert_rules",
          "operational_findings",
          "operational_backups",
          "operational_recovery_actions",
          "autonomous_tasks",
          "autonomous_task_events",
          "autonomous_task_checkpoints",
          "intelligence_dept_missions",
          "intelligence_dept_tasks",
          "intelligence_dept_knowledge",
          "intelligence_dept_agent_states",
          "intelligence_dept_settings",
          "intelligence_dept_task_logs",
          "intelligence_dept_artifacts",
        ]) {
          assert.ok(tables.includes(table), `migration must create ${table}`);
        }

        const desktopColumns: Record<string, string[]> = {
          desktop_sessions: [
            "session_id",
            "owner_id",
            "device_id",
            "status",
            "mode",
            "visible",
            "recording",
            "gesture_enabled",
            "voice_enabled",
            "wake_word",
            "emergency_stop_hotkey",
            "current_task",
            "steps_json",
            "last_heartbeat_at",
            "started_at",
            "updated_at",
            "stopped_at",
            "stop_reason",
            "emergency_stopped_at",
            "expires_at",
          ],
          desktop_actions: [
            "action_id",
            "session_id",
            "owner_id",
            "device_id",
            "tool_name",
            "title",
            "args_json",
            "risk",
            "status",
            "requires_approval",
            "requires_on_screen_confirm",
            "visible_session_required",
            "approval_id",
            "requested_at",
            "approved_by",
            "approved_at",
            "confirmed_at",
            "denied_reason",
            "dispatched_at",
            "completed_at",
            "result_json",
            "evidence_json",
            "failure_code",
            "expires_at",
            "created_at",
            "updated_at",
          ],
          desktop_action_events: [
            "event_id",
            "action_id",
            "session_id",
            "owner_id",
            "event_type",
            "detail_json",
            "created_at",
          ],
        };
        for (const [table, expectedColumns] of Object.entries(desktopColumns)) {
          const columns = db
            .prepare(`PRAGMA table_info(${table})`)
            .all()
            .map((row) => String((row as { name: string }).name));
          for (const column of expectedColumns) {
            assert.ok(columns.includes(column), `${table} must expose ${column}`);
          }
        }

        const foreignKeys = (table: string) =>
          db
            .prepare(`PRAGMA foreign_key_list(${table})`)
            .all()
            .map((row) => {
              const key = row as {
                table: string;
                from: string;
                to: string;
                on_delete: string;
              };
              return `${key.from}->${key.table}.${key.to}:${key.on_delete}`;
            })
            .sort();
        assert.deepEqual(foreignKeys("desktop_sessions"), ["device_id->devices.device_id:CASCADE"]);
        assert.deepEqual(foreignKeys("desktop_actions"), [
          "session_id->desktop_sessions.session_id:CASCADE",
        ]);
        assert.deepEqual(foreignKeys("desktop_action_events"), [
          "action_id->desktop_actions.action_id:CASCADE",
          "session_id->desktop_sessions.session_id:CASCADE",
        ]);

        const desktopSql = db
          .prepare(
            "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name LIKE 'desktop_%'",
          )
          .all()
          .map((row) => {
            const entry = row as { name: string; sql: string };
            return `${entry.name}:${entry.sql}`;
          })
          .join("\n");
        for (const check of [
          "status IN ('active', 'stopped', 'expired')",
          "visible IN (0, 1)",
          "recording IN (0, 1)",
          "gesture_enabled IN (0, 1)",
          "voice_enabled IN (0, 1)",
          "risk IN ('low', 'medium', 'high', 'destructive')",
          "requires_approval IN (0, 1)",
          "requires_on_screen_confirm IN (0, 1)",
          "visible_session_required IN (0, 1)",
        ]) {
          assert.ok(desktopSql.includes(check), `desktop schema must declare CHECK ${check}`);
        }
        db.exec("PRAGMA foreign_keys = OFF");
        assert.throws(
          () =>
            db
              .prepare(
                `INSERT INTO desktop_sessions (
                  session_id, owner_id, device_id, status, mode, visible, recording,
                  wake_word, emergency_stop_hotkey, started_at, updated_at, expires_at
                ) VALUES ('session_bad', 'owner', 'device', 'bogus', 'assist', 1, 0,
                  'wake', 'ctrl+alt+esc', 'now', 'now', 'later')`,
              )
              .run(),
          /CHECK constraint failed/,
        );

        for (const table of [
          "managed_agents",
          "managed_models",
          "managed_projects",
          "managed_workers",
        ]) {
          const columns = db
            .prepare(`PRAGMA table_info(${table})`)
            .all()
            .map((row) => String((row as { name: string }).name));
          assert.ok(columns.includes("version"), `${table} must expose a version column`);
        }

        const approvalColumns = db
          .prepare("PRAGMA table_info(approvals)")
          .all()
          .map((row) => String((row as { name: string }).name));
        for (const column of ["subject_type", "subject_id", "decision_reason", "version"]) {
          assert.ok(approvalColumns.includes(column), `approvals must expose ${column}`);
        }

        const triggerColumns = db
          .prepare("PRAGMA table_info(trigger_definitions)")
          .all()
          .map((row) => String((row as { name: string }).name));
        for (const column of ["last_evaluated_at", "last_missed_at", "missed_count"]) {
          assert.ok(triggerColumns.includes(column), `trigger_definitions must expose ${column}`);
        }
        const skillVersionColumns = db
          .prepare("PRAGMA table_info(skill_versions)")
          .all()
          .map((row) => String((row as { name: string }).name));
        for (const column of ["replay_input_json", "source_run_id"]) {
          assert.ok(skillVersionColumns.includes(column), `skill_versions must expose ${column}`);
        }

        const providerColumns = db
          .prepare("PRAGMA table_info(model_providers)")
          .all()
          .map((row) => String((row as { name: string }).name));
        for (const column of [
          "failure_category",
          "consecutive_failures",
          "last_failure_at",
          "cooldown_until",
        ]) {
          assert.ok(providerColumns.includes(column), `model_providers must expose ${column}`);
        }

        const missionColumns = db
          .prepare("PRAGMA table_info(missions)")
          .all()
          .map((row) => String((row as { name: string }).name));
        assert.ok(missionColumns.includes("idempotency_hash"));

        const delegationColumns = db
          .prepare("PRAGMA table_info(delegation_tasks)")
          .all()
          .map((row) => String((row as { name: string }).name));
        for (const column of [
          "lease_owner",
          "lease_token",
          "lease_generation",
          "lease_expires_at",
          "lease_heartbeat_at",
          "attempt_count",
          "recovery_count",
          "next_attempt_at",
        ]) {
          assert.ok(delegationColumns.includes(column), `delegation_tasks must expose ${column}`);
        }
      } finally {
        db.close();
      }
    } finally {
      store.close();
    }
  });

  it("bumps managed record versions on every persisted update", () => {
    const store = new SqliteOrchestrationStore({ dbPath: tempDbPath() });
    const base: ManagedProjectRecord = {
      project_id: "proj_version_test",
      name: "Versioned project",
      slug: "versioned-project",
      project_type: "web_app",
      description: "Versioning test project.",
      domain_url: null,
      workspace_path: "/tmp/tejaura-version-test",
      environment: "sandbox",
      deployment_status: "draft",
      health_status: "unknown",
      assigned_agent_ids: [],
      recent_changes: [],
      recent_errors: [],
      pending_approval_id: null,
      last_deployed_at: null,
      created_by: "owner_primary",
      created_at: "2026-11-22T08:00:00.000Z",
      updated_at: "2026-11-22T08:00:00.000Z",
      version: 1,
    };
    try {
      const created = store.saveManagedProject(base);
      assert.equal(created.version, 1);
      const updated = store.saveManagedProject({
        ...created,
        name: "Versioned project updated",
        updated_at: "2026-11-22T08:01:00.000Z",
      });
      assert.equal(updated.version, 2);
      assert.equal(updated.name, "Versioned project updated");
    } finally {
      store.close();
    }
  });

  it("reopens an existing database without reapplying migrations", () => {
    const dbPath = tempDbPath();
    const first = new SqliteOrchestrationStore({ dbPath });
    const firstCount = first.getAppliedMigrations().length;
    first.close();

    const second = new SqliteOrchestrationStore({ dbPath });
    try {
      assert.equal(second.getAppliedMigrations().length, firstCount);
    } finally {
      second.close();
    }
  });

  it("backfills canonical projects and rewrites legacy references in migration 56", () => {
    const dbPath = tempDbPath();
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    for (const migration of STAGE3_MIGRATIONS.filter((entry) => entry.version <= 55)) {
      legacy.exec(migration.sql);
      legacy
        .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, "2026-11-22T08:00:00.000Z");
    }
    legacy
      .prepare(
        `INSERT INTO managed_projects (
          project_id, name, slug, project_type, description, domain_url,
          workspace_path, environment, deployment_status, health_status,
          assigned_agent_ids_json, recent_changes_json, recent_errors_json,
          pending_approval_id, last_deployed_at, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "mproj_migration",
        "Migrated Managed Project",
        "migrated-managed-project",
        "automation",
        "Managed before canonical migration.",
        null,
        "/srv/tejaura/migrated",
        "local",
        "deployed",
        "healthy",
        "[]",
        "[]",
        "[]",
        null,
        "2026-11-21T08:00:00.000Z",
        "owner_migration",
        "2026-11-21T08:00:00.000Z",
        "2026-11-21T08:00:00.000Z",
      );
    legacy
      .prepare(
        `INSERT INTO delegation_projects (
          project_id, name, objective, context_json, allowed_agent_ids_json,
          owner_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "dproj_migration",
        "Migrated Delegation Project",
        "Migrated mission objective.",
        "{}",
        "[]",
        "owner_migration",
        "2026-11-21T09:00:00.000Z",
        "2026-11-21T09:00:00.000Z",
      );
    legacy
      .prepare(
        `INSERT INTO missions (
          mission_id, owner_id, project_id, objective, instruction, mission_type,
          status, confidence, environment, autonomy_level, plan_json,
          clarification_questions_json, assumptions_json,
          required_capabilities_json, required_permissions_json,
          approval_checkpoints_json, acceptance_criteria_json,
          expected_outputs_json, context_snapshot_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "mission_migration",
        "owner_migration",
        "mproj_migration",
        "Migrated objective.",
        "Migrated instruction.",
        "research",
        "compiled",
        0.8,
        "local",
        "L3",
        "{}",
        "[]",
        "[]",
        "[]",
        "[]",
        "[]",
        "[]",
        "[]",
        "{}",
        "2026-11-21T10:00:00.000Z",
        "2026-11-21T10:00:00.000Z",
      );
    legacy
      .prepare(
        `INSERT INTO mission_schedules (
          schedule_id, name, instruction, project_id, interval_seconds,
          next_run_at, enabled, auto_start, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "schedule_migration",
        "Migrated schedule",
        "Migrated scheduled instruction.",
        "mproj_migration",
        3600,
        "2026-11-22T10:00:00.000Z",
        1,
        1,
        "owner_migration",
        "2026-11-21T10:00:00.000Z",
        "2026-11-21T10:00:00.000Z",
      );
    legacy
      .prepare(
        `INSERT INTO context_entries (
          entry_id, owner_id, scope, project_id, title, content, tags_json,
          sensitivity, source, confidence, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "context_migration",
        "owner_migration",
        "project",
        "mproj_migration",
        "Migrated context",
        "Context content.",
        "[]",
        "internal",
        "test",
        0.5,
        "2026-11-21T10:00:00.000Z",
        "2026-11-21T10:00:00.000Z",
      );
    legacy.close();

    const store = new SqliteOrchestrationStore({ dbPath });
    try {
      const db = new DatabaseSync(dbPath);
      try {
        const canonical = db
          .prepare(
            "SELECT * FROM projects WHERE project_id = 'proj_legacy_managed_mproj_migration'",
          )
          .get() as Record<string, unknown> | undefined;
        assert.ok(canonical);
        assert.equal(canonical.status, "active");
        assert.equal(canonical.managed_project_id, "mproj_migration");

        const delegation = db
          .prepare(
            "SELECT * FROM projects WHERE project_id = 'proj_legacy_delegation_dproj_migration'",
          )
          .get() as Record<string, unknown> | undefined;
        assert.ok(delegation);
        assert.equal(delegation.delegation_project_id, "dproj_migration");

        const link = db
          .prepare(
            "SELECT project_id FROM project_delegation_links WHERE delegation_project_id = 'dproj_migration'",
          )
          .get() as { project_id: string } | undefined;
        assert.equal(link?.project_id, "proj_legacy_delegation_dproj_migration");

        const mission = db
          .prepare("SELECT project_id FROM missions WHERE mission_id = 'mission_migration'")
          .get() as { project_id: string } | undefined;
        assert.equal(mission?.project_id, "proj_legacy_managed_mproj_migration");

        const schedule = db
          .prepare(
            "SELECT project_id FROM mission_schedules WHERE schedule_id = 'schedule_migration'",
          )
          .get() as { project_id: string } | undefined;
        assert.equal(schedule?.project_id, "proj_legacy_managed_mproj_migration");

        const context = db
          .prepare("SELECT project_id FROM context_entries WHERE entry_id = 'context_migration'")
          .get() as { project_id: string } | undefined;
        assert.equal(context?.project_id, "proj_legacy_managed_mproj_migration");

        const managed = db
          .prepare("SELECT name FROM managed_projects WHERE project_id = 'mproj_migration'")
          .get() as { name: string } | undefined;
        assert.equal(managed?.name, "Migrated Managed Project");

        const planColumns = db
          .prepare("PRAGMA table_info(organisation_routing_plans)")
          .all()
          .map((row) => String((row as { name: string }).name));
        assert.ok(planColumns.includes("project_id"));
        const dispatchColumns = db
          .prepare("PRAGMA table_info(organisation_dispatches)")
          .all()
          .map((row) => String((row as { name: string }).name));
        assert.ok(dispatchColumns.includes("project_id"));
      } finally {
        db.close();
      }
    } finally {
      store.close();
    }
  });

  it("restores a pre-canonical migration snapshot without data loss", () => {
    const dbPath = tempDbPath();
    const backupPath = `${dbPath}.pre56.backup`;
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    for (const migration of STAGE3_MIGRATIONS.filter((entry) => entry.version <= 55)) {
      legacy.exec(migration.sql);
      legacy
        .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, "2026-11-22T08:00:00.000Z");
    }
    legacy
      .prepare(
        `INSERT INTO managed_projects (
          project_id, name, slug, project_type, description, domain_url,
          workspace_path, environment, deployment_status, health_status,
          assigned_agent_ids_json, recent_changes_json, recent_errors_json,
          pending_approval_id, last_deployed_at, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "mproj_rollback",
        "Rollback Project",
        "rollback-project",
        "automation",
        "Rollback fixture.",
        null,
        "/srv/tejaura/rollback",
        "local",
        "deployed",
        "healthy",
        "[]",
        "[]",
        "[]",
        null,
        null,
        "owner_rollback",
        "2026-11-21T08:00:00.000Z",
        "2026-11-21T08:00:00.000Z",
      );
    legacy.close();
    fs.copyFileSync(dbPath, backupPath);

    const migrated = new SqliteOrchestrationStore({ dbPath });
    migrated.close();
    const checkMigrated = new DatabaseSync(dbPath);
    try {
      const canonical = checkMigrated
        .prepare(
          "SELECT project_id FROM projects WHERE project_id = 'proj_legacy_managed_mproj_rollback'",
        )
        .get();
      assert.ok(canonical);
    } finally {
      checkMigrated.close();
    }

    fs.copyFileSync(backupPath, dbPath);
    fs.rmSync(backupPath, { force: true });
    const restored = new DatabaseSync(dbPath);
    try {
      const version = restored
        .prepare("SELECT MAX(version) AS version FROM schema_migrations")
        .get() as { version: number };
      assert.equal(version.version, 55);
      const managed = restored
        .prepare("SELECT name FROM managed_projects WHERE project_id = 'mproj_rollback'")
        .get() as { name: string } | undefined;
      assert.equal(managed?.name, "Rollback Project");
      const projectCount = restored.prepare("SELECT COUNT(*) AS count FROM projects").get() as {
        count: number;
      };
      assert.equal(projectCount.count, 0);
      const linkTable = restored
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'project_delegation_links'",
        )
        .get();
      assert.equal(linkTable, undefined);
    } finally {
      restored.close();
    }
  });
});
