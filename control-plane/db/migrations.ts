import type { DatabaseSync } from "node:sqlite";

export interface SchemaMigration {
  version: number;
  name: string;
  sql: string;
}

export const STAGE3_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    name: "001_initial_stage3_orchestration",
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('queued', 'running', 'waiting_for_approval', 'succeeded', 'failed', 'cancelled')
        ),
        autonomy_level TEXT NOT NULL CHECK (
          autonomy_level IN ('L0', 'L1', 'L2', 'L3', 'L4')
        ),
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        action TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        declared_scopes_json TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 50 CHECK (priority >= 0 AND priority <= 100),
        idempotency_key TEXT UNIQUE,
        idempotent_action INTEGER NOT NULL DEFAULT 1 CHECK (idempotent_action IN (0, 1)),
        deadline_at TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
        max_retries INTEGER NOT NULL DEFAULT 0 CHECK (max_retries >= 0),
        timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 100),
        next_run_at TEXT NOT NULL,
        schedule_id TEXT,
        requested_by TEXT NOT NULL,
        assigned_agent_id TEXT,
        input_json TEXT NOT NULL,
        result_json TEXT,
        error_json TEXT,
        approval_ids_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        schema_version TEXT NOT NULL DEFAULT '1.0.0'
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_queue
        ON tasks (status, next_run_at, priority DESC, created_at ASC);

      CREATE TABLE IF NOT EXISTS task_events (
        event_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        actor_id TEXT NOT NULL,
        message TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_task_events_task_id
        ON task_events (task_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        interval_seconds INTEGER NOT NULL CHECK (interval_seconds >= 10),
        next_run_at TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        task_template_json TEXT NOT NULL,
        last_task_id TEXT,
        last_run_at TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_schedules_due
        ON schedules (enabled, next_run_at ASC);

      CREATE TABLE IF NOT EXISTS execution_attempts (
        attempt_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        attempt_number INTEGER NOT NULL CHECK (attempt_number >= 1),
        worker_id TEXT NOT NULL,
        lease_token TEXT NOT NULL,
        lease_expires_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('leased', 'running', 'succeeded', 'failed', 'timed_out', 'abandoned', 'cancelled')
        ),
        started_at TEXT NOT NULL,
        heartbeat_at TEXT NOT NULL,
        finished_at TEXT,
        error_code TEXT,
        error_message TEXT,
        runtime_type TEXT,
        model_id TEXT,
        external_effect_dispatched INTEGER NOT NULL DEFAULT 0 CHECK (external_effect_dispatched IN (0, 1)),
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_attempts_task_id
        ON execution_attempts (task_id, attempt_number DESC);

      CREATE INDEX IF NOT EXISTS idx_attempts_active_leases
        ON execution_attempts (status, lease_expires_at ASC);

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        action TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('pending', 'approved', 'rejected', 'expired')
        ),
        reviewed_by TEXT,
        reviewed_at TEXT,
        reason TEXT NOT NULL,
        scope_json TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        consumed_at TEXT,
        consumed_for_task_id TEXT,
        schema_version TEXT NOT NULL DEFAULT '1.0.0'
      );

      CREATE INDEX IF NOT EXISTS idx_approvals_task_id
        ON approvals (task_id);

      CREATE TABLE IF NOT EXISTS idempotency_records (
        idempotency_key TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        effect_state TEXT NOT NULL CHECK (
          effect_state IN ('pending', 'dispatched', 'completed', 'cancelled')
        ),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 2,
    name: "002_stage4_agent_execution",
    sql: `
      CREATE TABLE IF NOT EXISTS agent_execution_jobs (
        job_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        attempt_id TEXT,
        agent_id TEXT NOT NULL,
        agent_department TEXT NOT NULL,
        agent_role TEXT NOT NULL,
        sandbox_provider TEXT NOT NULL,
        isolation_level TEXT NOT NULL CHECK (
          isolation_level IN ('mock_in_process', 'isolated_container')
        ),
        status TEXT NOT NULL CHECK (
          status IN ('queued', 'running', 'completed', 'failed', 'cancelled')
        ),
        requested_action TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        permission_decision TEXT NOT NULL CHECK (
          permission_decision IN ('allow', 'deny', 'require_approval')
        ),
        policy_reason_code TEXT NOT NULL,
        approval_id TEXT,
        tool_ids_json TEXT NOT NULL,
        declared_scopes_json TEXT NOT NULL,
        allowed_paths_json TEXT NOT NULL,
        network_mode TEXT NOT NULL CHECK (
          network_mode IN ('none', 'allowlisted_endpoints')
        ),
        network_allowlist_json TEXT NOT NULL,
        browser_mode TEXT NOT NULL CHECK (
          browser_mode IN ('disabled', 'read_only_allowlisted')
        ),
        input_json TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        idempotent_action INTEGER NOT NULL DEFAULT 1 CHECK (idempotent_action IN (0, 1)),
        retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
        max_retries INTEGER NOT NULL DEFAULT 0 CHECK (max_retries >= 0),
        timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 100),
        next_run_at TEXT NOT NULL,
        result_json TEXT,
        error_json TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_jobs_queue
        ON agent_execution_jobs (status, next_run_at, created_at ASC);

      CREATE INDEX IF NOT EXISTS idx_agent_jobs_task
        ON agent_execution_jobs (task_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_execution_logs (
        log_id TEXT PRIMARY KEY,
        job_id TEXT,
        task_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        requested_action TEXT NOT NULL,
        permission_decision TEXT NOT NULL CHECK (
          permission_decision IN ('allow', 'deny', 'require_approval')
        ),
        policy_reason_code TEXT NOT NULL,
        approval_id TEXT,
        outcome TEXT NOT NULL CHECK (
          outcome IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'denied', 'approval_required')
        ),
        summary TEXT NOT NULL,
        details_json TEXT NOT NULL,
        secrets_redacted INTEGER NOT NULL DEFAULT 0 CHECK (secrets_redacted IN (0, 1)),
        created_at TEXT NOT NULL,
        FOREIGN KEY (job_id) REFERENCES agent_execution_jobs(job_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_exec_logs_job
        ON agent_execution_logs (job_id, created_at ASC);

      CREATE INDEX IF NOT EXISTS idx_agent_exec_logs_task
        ON agent_execution_logs (task_id, created_at ASC);
    `,
  },
  {
    version: 3,
    name: "003_stage45_management_center",
    sql: `
      CREATE TABLE IF NOT EXISTS managed_agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        department TEXT NOT NULL CHECK (
          department IN ('research', 'engineering', 'seo', 'design', 'content', 'analytics', 'customer_support')
        ),
        role TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('active', 'paused', 'disabled', 'retired')
        ),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        permitted_autonomy_level TEXT NOT NULL CHECK (
          permitted_autonomy_level IN ('L0', 'L1', 'L2', 'L3')
        ),
        allowed_tool_ids_json TEXT NOT NULL,
        preferred_model_ids_json TEXT NOT NULL,
        backup_model_ids_json TEXT NOT NULL,
        max_concurrent_jobs INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrent_jobs >= 1 AND max_concurrent_jobs <= 10),
        timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 500 AND timeout_ms <= 300000),
        allowed_paths_json TEXT NOT NULL,
        network_mode TEXT NOT NULL DEFAULT 'none' CHECK (
          network_mode IN ('none', 'allowlisted_endpoints')
        ),
        last_health_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
          last_health_status IN ('healthy', 'degraded', 'offline', 'unknown')
        ),
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        schema_version TEXT NOT NULL DEFAULT '1.0.0'
      );

      CREATE INDEX IF NOT EXISTS idx_managed_agents_dept
        ON managed_agents (department, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS managed_models (
        model_id TEXT PRIMARY KEY,
        model_name TEXT NOT NULL,
        model_family TEXT NOT NULL,
        model_version TEXT NOT NULL,
        source TEXT NOT NULL CHECK (
          source IN ('modelscope', 'huggingface', 'local_mirror', 'owner_archive')
        ),
        repo_id TEXT NOT NULL,
        revision TEXT NOT NULL,
        local_model_path TEXT,
        controlled_runtime_endpoint TEXT,
        runtime_type TEXT NOT NULL,
        compatibility_status TEXT NOT NULL CHECK (
          compatibility_status IN ('verified', 'untested', 'unsupported')
        ),
        modality TEXT NOT NULL CHECK (
          modality IN ('text', 'code', 'vision', 'audio', 'multimodal')
        ),
        capabilities_json TEXT NOT NULL,
        hardware_requirements_json TEXT NOT NULL,
        quantization TEXT NOT NULL,
        context_length INTEGER NOT NULL,
        size_mb INTEGER NOT NULL DEFAULT 0 CHECK (size_mb >= 0),
        format TEXT NOT NULL DEFAULT 'safetensors',
        install_status TEXT NOT NULL DEFAULT 'not_installed' CHECK (
          install_status IN ('not_installed', 'downloading', 'installed_unverified', 'verified', 'error')
        ),
        verified_on_disk INTEGER NOT NULL DEFAULT 0 CHECK (verified_on_disk IN (0, 1)),
        is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
        is_backup INTEGER NOT NULL DEFAULT 0 CHECK (is_backup IN (0, 1)),
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        availability TEXT NOT NULL DEFAULT 'unknown',
        license_json TEXT NOT NULL,
        node_id TEXT,
        last_verified_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_managed_models_runtime
        ON managed_models (runtime_type, enabled, is_default DESC);

      CREATE TABLE IF NOT EXISTS managed_workers (
        worker_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        runtime_type TEXT NOT NULL,
        node_id TEXT NOT NULL,
        base_url TEXT NOT NULL,
        requires_auth INTEGER NOT NULL DEFAULT 1 CHECK (requires_auth IN (0, 1)),
        auth_token_env_var TEXT,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        health_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
          health_status IN ('online', 'offline', 'degraded', 'unknown')
        ),
        current_model_id TEXT,
        active_jobs INTEGER NOT NULL DEFAULT 0 CHECK (active_jobs >= 0),
        queue_length INTEGER NOT NULL DEFAULT 0 CHECK (queue_length >= 0),
        latency_ms INTEGER,
        discovered_models_json TEXT NOT NULL,
        last_checked_at TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_managed_workers_status
        ON managed_workers (enabled, health_status, created_at DESC);

      CREATE TABLE IF NOT EXISTS managed_projects (
        project_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        project_type TEXT NOT NULL CHECK (
          project_type IN ('website', 'web_app', 'api_service', 'automation')
        ),
        description TEXT NOT NULL,
        domain_url TEXT,
        workspace_path TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        deployment_status TEXT NOT NULL CHECK (
          deployment_status IN ('draft', 'pending_approval', 'deployed', 'degraded', 'failed', 'paused')
        ),
        health_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
          health_status IN ('healthy', 'degraded', 'offline', 'unknown')
        ),
        assigned_agent_ids_json TEXT NOT NULL,
        recent_changes_json TEXT NOT NULL,
        recent_errors_json TEXT NOT NULL,
        pending_approval_id TEXT,
        last_deployed_at TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_managed_projects_env
        ON managed_projects (environment, deployment_status, created_at DESC);

      CREATE TABLE IF NOT EXISTS system_config_kv (
        config_key TEXT PRIMARY KEY,
        config_value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS system_backups (
        backup_id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
        sha256 TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        restored_at TEXT
      );
    `,
  },
  {
    version: 4,
    name: "004_stage46_multi_agent_execution",
    sql: `
      CREATE TABLE IF NOT EXISTS department_agent_state (
        agent_id TEXT PRIMARY KEY,
        status TEXT NOT NULL DEFAULT 'active' CHECK (
          status IN ('active', 'paused', 'disabled', 'retired')
        ),
        health TEXT NOT NULL DEFAULT 'unknown' CHECK (
          health IN ('healthy', 'degraded', 'offline', 'unknown')
        ),
        current_task_id TEXT,
        tasks_completed INTEGER NOT NULL DEFAULT 0 CHECK (tasks_completed >= 0),
        tasks_failed INTEGER NOT NULL DEFAULT 0 CHECK (tasks_failed >= 0),
        last_heartbeat_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS delegation_projects (
        project_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        objective TEXT NOT NULL,
        context_json TEXT NOT NULL,
        allowed_agent_ids_json TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS delegation_tasks (
        task_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parent_task_id TEXT,
        root_task_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        department TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN (
            'CREATED', 'VALIDATING', 'QUEUED', 'ASSIGNED', 'RUNNING',
            'WAITING_FOR_APPROVAL', 'RETRYING', 'COMPLETED', 'FAILED', 'CANCELLED'
          )
        ),
        action TEXT NOT NULL,
        resource_id TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        input_json TEXT NOT NULL,
        output_json TEXT,
        error_json TEXT,
        risk_level TEXT NOT NULL DEFAULT 'low' CHECK (
          risk_level IN ('low', 'medium', 'high', 'critical')
        ),
        approval_id TEXT,
        approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0, 1)),
        depth INTEGER NOT NULL DEFAULT 0 CHECK (depth >= 0),
        max_depth INTEGER NOT NULL DEFAULT 2 CHECK (max_depth >= 0),
        retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
        max_retries INTEGER NOT NULL DEFAULT 0 CHECK (max_retries >= 0),
        timeout_ms INTEGER NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 100),
        idempotency_key TEXT UNIQUE,
        dependencies_json TEXT NOT NULL,
        child_task_ids_json TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        cancellation_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancellation_requested IN (0, 1)),
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES delegation_projects(project_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_delegation_tasks_queue
        ON delegation_tasks (status, created_at ASC);

      CREATE INDEX IF NOT EXISTS idx_delegation_tasks_project
        ON delegation_tasks (project_id, parent_task_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS delegation_task_events (
        event_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        actor_id TEXT NOT NULL,
        message TEXT NOT NULL,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES delegation_tasks(task_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_delegation_events_task
        ON delegation_task_events (task_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS model_worker_heartbeats (
        worker_id TEXT PRIMARY KEY,
        runtime_type TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        health TEXT NOT NULL CHECK (
          health IN ('healthy', 'degraded', 'offline', 'unknown')
        ),
        active_jobs INTEGER NOT NULL DEFAULT 0 CHECK (active_jobs >= 0),
        queue_length INTEGER NOT NULL DEFAULT 0 CHECK (queue_length >= 0),
        latency_ms INTEGER,
        models_json TEXT NOT NULL,
        last_error TEXT,
        last_heartbeat_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS execution_alerts (
        alert_id TEXT PRIMARY KEY,
        severity TEXT NOT NULL CHECK (
          severity IN ('info', 'warning', 'critical')
        ),
        code TEXT NOT NULL,
        message TEXT NOT NULL,
        task_id TEXT,
        agent_id TEXT,
        worker_id TEXT,
        created_at TEXT NOT NULL,
        acknowledged_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_execution_alerts_open
        ON execution_alerts (acknowledged_at, created_at DESC);
    `,
  },
  {
    version: 5,
    name: "005_m1_conversations_and_messages",
    sql: `
      CREATE TABLE IF NOT EXISTS conversations (
        conversation_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        project_id TEXT,
        agent_id TEXT,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active', 'archived')),
        deleted_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_message_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_conversations_owner_updated
        ON conversations (owner_id, deleted_at, updated_at DESC, conversation_id DESC);

      CREATE INDEX IF NOT EXISTS idx_conversations_owner_project
        ON conversations (owner_id, project_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS messages (
        message_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        role TEXT NOT NULL
          CHECK (role IN ('user', 'assistant', 'system', 'tool')),
        content TEXT NOT NULL,
        status TEXT NOT NULL
          CHECK (status IN ('pending', 'sent', 'streaming', 'complete', 'failed', 'stopped')),
        model_id TEXT,
        runtime_type TEXT,
        fallback_used INTEGER NOT NULL DEFAULT 0 CHECK (fallback_used IN (0, 1)),
        error_code TEXT,
        error_message TEXT,
        error_retryable INTEGER,
        client_message_id TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(conversation_id) ON DELETE CASCADE
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client_id
        ON messages (conversation_id, client_message_id)
        WHERE client_message_id IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
        ON messages (conversation_id, created_at ASC, message_id ASC);

      CREATE INDEX IF NOT EXISTS idx_messages_owner_created
        ON messages (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS message_citations (
        citation_id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        title TEXT NOT NULL,
        url TEXT,
        retrieved_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (message_id) REFERENCES messages(message_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_message_citations_message
        ON message_citations (message_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS message_action_refs (
        action_ref_id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL
          CHECK (kind IN ('approval', 'task', 'project', 'mission_draft', 'delegation_task')),
        ref_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (message_id) REFERENCES messages(message_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_message_action_refs_target
        ON message_action_refs (kind, ref_id);

      CREATE TABLE IF NOT EXISTS conversation_events (
        event_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        message_id TEXT,
        metadata_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(conversation_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_conversation_events_conversation
        ON conversation_events (conversation_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS conversation_generation_jobs (
        job_id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        conversation_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL
          CHECK (status IN ('queued', 'running', 'complete', 'failed', 'stopped')),
        model_id TEXT,
        runtime_type TEXT,
        error_code TEXT,
        error_message TEXT,
        error_retryable INTEGER,
        cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (message_id) REFERENCES messages(message_id) ON DELETE CASCADE,
        FOREIGN KEY (conversation_id) REFERENCES conversations(conversation_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_conversation_jobs_message
        ON conversation_generation_jobs (message_id);

      CREATE INDEX IF NOT EXISTS idx_conversation_jobs_owner_status
        ON conversation_generation_jobs (owner_id, status, created_at ASC);

      CREATE TABLE IF NOT EXISTS message_stream_events (
        event_id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (message_id) REFERENCES messages(message_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_message_stream_events_message
        ON message_stream_events (message_id, event_id ASC);
    `,
  },
  {
    version: 6,
    name: "006_m1_idempotency_and_artifacts",
    sql: `
      CREATE TABLE IF NOT EXISTS api_idempotency_keys (
        key_hash TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        route TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        response_status INTEGER NOT NULL,
        response_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_api_idempotency_expiry
        ON api_idempotency_keys (expires_at);

      CREATE TABLE IF NOT EXISTS artifacts (
        artifact_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        content_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
        sha256 TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ready'
          CHECK (status IN ('uploading', 'ready', 'quarantined', 'deleted')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_artifacts_owner_created
        ON artifacts (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS message_attachments (
        message_id TEXT NOT NULL,
        artifact_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (message_id, artifact_id),
        FOREIGN KEY (message_id) REFERENCES messages(message_id) ON DELETE CASCADE,
        FOREIGN KEY (artifact_id) REFERENCES artifacts(artifact_id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 7,
    name: "007_m1_approval_subjects_and_versions",
    sql: `
      ALTER TABLE approvals ADD COLUMN subject_type TEXT
        CHECK (subject_type IN ('task', 'project', 'delegation_task', 'worker', 'conversation'));
      ALTER TABLE approvals ADD COLUMN subject_id TEXT;
      ALTER TABLE approvals ADD COLUMN version INTEGER NOT NULL DEFAULT 1
        CHECK (version >= 1);
      ALTER TABLE approvals ADD COLUMN decision_reason TEXT;

      UPDATE approvals
      SET subject_type = CASE
        WHEN task_id LIKE 'proj_%' THEN 'project'
        WHEN task_id LIKE 'dtask_%' THEN 'delegation_task'
        WHEN task_id LIKE 'system:management_control_plane:runtime:%' THEN 'worker'
        ELSE 'task'
      END,
      subject_id = task_id
      WHERE subject_type IS NULL;

      CREATE INDEX IF NOT EXISTS idx_approvals_subject
        ON approvals (subject_type, subject_id, status);

      CREATE INDEX IF NOT EXISTS idx_approvals_status_requested
        ON approvals (status, requested_at DESC, id DESC);

      ALTER TABLE managed_projects ADD COLUMN version INTEGER NOT NULL DEFAULT 1
        CHECK (version >= 1);
      ALTER TABLE managed_agents ADD COLUMN version INTEGER NOT NULL DEFAULT 1
        CHECK (version >= 1);
      ALTER TABLE managed_models ADD COLUMN version INTEGER NOT NULL DEFAULT 1
        CHECK (version >= 1);
      ALTER TABLE managed_workers ADD COLUMN version INTEGER NOT NULL DEFAULT 1
        CHECK (version >= 1);
    `,
  },
  {
    version: 8,
    name: "008_m2_intelligence_and_execution",
    sql: `
      CREATE TABLE IF NOT EXISTS missions (
        mission_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        parent_mission_id TEXT,
        project_id TEXT,
        delegation_project_id TEXT,
        objective TEXT NOT NULL,
        instruction TEXT NOT NULL,
        mission_type TEXT NOT NULL CHECK (
          mission_type IN ('research', 'website', 'content', 'analytics', 'support', 'security', 'operations', 'general')
        ),
        status TEXT NOT NULL CHECK (
          status IN ('needs_clarification', 'compiled', 'running', 'paused', 'waiting_for_approval', 'completed', 'failed', 'cancelled')
        ),
        confidence REAL NOT NULL DEFAULT 0 CHECK (confidence >= 0 AND confidence <= 1),
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        autonomy_level TEXT NOT NULL CHECK (
          autonomy_level IN ('L0', 'L1', 'L2', 'L3', 'L4')
        ),
        plan_json TEXT NOT NULL,
        clarification_questions_json TEXT NOT NULL,
        assumptions_json TEXT NOT NULL,
        required_capabilities_json TEXT NOT NULL,
        required_permissions_json TEXT NOT NULL,
        approval_checkpoints_json TEXT NOT NULL,
        acceptance_criteria_json TEXT NOT NULL,
        expected_outputs_json TEXT NOT NULL,
        context_snapshot_json TEXT NOT NULL,
        result_json TEXT,
        error_json TEXT,
        checkpoint_json TEXT,
        idempotency_key TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        compiled_at TEXT,
        started_at TEXT,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_missions_owner_status
        ON missions (owner_id, status, created_at DESC);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_missions_idempotency
        ON missions (owner_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE TABLE IF NOT EXISTS mission_steps (
        step_id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        step_key TEXT NOT NULL,
        sequence INTEGER NOT NULL CHECK (sequence >= 1),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        department TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('planned', 'queued', 'running', 'waiting_for_approval', 'succeeded', 'failed', 'cancelled', 'blocked')
        ),
        depends_on_json TEXT NOT NULL,
        parallelizable INTEGER NOT NULL DEFAULT 1 CHECK (parallelizable IN (0, 1)),
        expected_output TEXT NOT NULL,
        acceptance_criteria_json TEXT NOT NULL,
        required_permissions_json TEXT NOT NULL,
        approval_checkpoint INTEGER NOT NULL DEFAULT 0 CHECK (approval_checkpoint IN (0, 1)),
        selected_tools_json TEXT NOT NULL,
        context_entry_ids_json TEXT NOT NULL,
        delegation_task_id TEXT,
        orchestration_task_id TEXT,
        result_json TEXT,
        error_json TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (mission_id, step_key),
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_mission_steps_mission
        ON mission_steps (mission_id, sequence ASC);

      CREATE INDEX IF NOT EXISTS idx_mission_steps_delegation
        ON mission_steps (delegation_task_id);

      CREATE TABLE IF NOT EXISTS mission_events (
        event_id INTEGER PRIMARY KEY AUTOINCREMENT,
        mission_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_mission_events_mission
        ON mission_events (mission_id, event_id ASC);

      CREATE TABLE IF NOT EXISTS mission_checkpoints (
        checkpoint_id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        sequence INTEGER NOT NULL CHECK (sequence >= 1),
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (mission_id) REFERENCES missions(mission_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_mission_checkpoints_mission
        ON mission_checkpoints (mission_id, sequence DESC);

      CREATE TABLE IF NOT EXISTS context_entries (
        entry_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        scope TEXT NOT NULL CHECK (
          scope IN ('owner', 'company', 'business', 'project', 'conversation', 'mission', 'task', 'research', 'agent', 'decision', 'lesson')
        ),
        project_id TEXT,
        mission_id TEXT,
        conversation_id TEXT,
        agent_id TEXT,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        sensitivity TEXT NOT NULL CHECK (
          sensitivity IN ('public', 'internal', 'confidential', 'restricted')
        ),
        source TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.5 CHECK (confidence >= 0 AND confidence <= 1),
        expires_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_context_owner_scope
        ON context_entries (owner_id, scope, updated_at DESC);

      CREATE INDEX IF NOT EXISTS idx_context_project
        ON context_entries (project_id, scope, updated_at DESC);

      CREATE TABLE IF NOT EXISTS model_providers (
        provider_id TEXT PRIMARY KEY,
        provider_type TEXT NOT NULL CHECK (
          provider_type IN ('local', 'openai_compatible', 'gemini', 'groq', 'custom')
        ),
        name TEXT NOT NULL,
        base_url TEXT,
        auth_secret_name TEXT,
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        health_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
          health_status IN ('healthy', 'degraded', 'offline', 'unknown')
        ),
        declared_capabilities_json TEXT NOT NULL,
        verified_capabilities_json TEXT NOT NULL,
        model_ids_json TEXT NOT NULL,
        model_metadata_json TEXT NOT NULL DEFAULT '{}',
        latency_ms INTEGER,
        last_checked_at TEXT,
        last_error TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS model_provider_usage (
        usage_id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
        success_count INTEGER NOT NULL DEFAULT 0 CHECK (success_count >= 0),
        failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
        prompt_tokens INTEGER NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
        completion_tokens INTEGER NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
        total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
        latency_ms_total INTEGER NOT NULL DEFAULT 0 CHECK (latency_ms_total >= 0),
        last_used_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (provider_id, model_id)
      );

      CREATE INDEX IF NOT EXISTS idx_provider_usage_provider
        ON model_provider_usage (provider_id, last_used_at DESC);

      CREATE TABLE IF NOT EXISTS mission_schedules (
        schedule_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        instruction TEXT NOT NULL,
        project_id TEXT,
        interval_seconds INTEGER NOT NULL CHECK (interval_seconds >= 10),
        next_run_at TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        auto_start INTEGER NOT NULL DEFAULT 1 CHECK (auto_start IN (0, 1)),
        last_mission_id TEXT,
        last_run_at TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mission_schedules_due
        ON mission_schedules (enabled, next_run_at ASC);
    `,
  },
  {
    version: 9,
    name: "009_delegation_queue_priority",
    sql: `
      ALTER TABLE delegation_tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 50
        CHECK (priority >= 0 AND priority <= 100);
      ALTER TABLE delegation_tasks ADD COLUMN deadline_at TEXT;

      CREATE INDEX IF NOT EXISTS idx_delegation_tasks_priority_queue
        ON delegation_tasks (status, priority DESC, deadline_at ASC, created_at ASC);
    `,
  },
  {
    version: 10,
    name: "010_execution_job_origin",
    sql: `
      ALTER TABLE agent_execution_jobs ADD COLUMN origin TEXT NOT NULL DEFAULT 'direct'
        CHECK (origin IN ('direct', 'delegation'));

      CREATE INDEX IF NOT EXISTS idx_agent_jobs_origin_status
        ON agent_execution_jobs (origin, status, created_at ASC);
    `,
  },
  {
    version: 11,
    name: "011_delegation_task_leases",
    sql: `
      ALTER TABLE delegation_tasks ADD COLUMN lease_owner TEXT;
      ALTER TABLE delegation_tasks ADD COLUMN lease_expires_at TEXT;
      ALTER TABLE delegation_tasks ADD COLUMN lease_heartbeat_at TEXT;
      ALTER TABLE delegation_tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;

      CREATE INDEX IF NOT EXISTS idx_delegation_tasks_lease
        ON delegation_tasks (status, lease_expires_at);
    `,
  },
  {
    version: 12,
    name: "012_delegation_task_fencing",
    sql: `
      ALTER TABLE delegation_tasks ADD COLUMN lease_token TEXT;
      ALTER TABLE delegation_tasks ADD COLUMN lease_generation INTEGER NOT NULL DEFAULT 0;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_delegation_tasks_lease_token
        ON delegation_tasks (lease_token) WHERE lease_token IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_delegation_tasks_lease_owner
        ON delegation_tasks (lease_owner, status);
    `,
  },

  {
    version: 13,
    name: "013_delegation_retry_backoff",
    sql: `
      ALTER TABLE delegation_tasks ADD COLUMN next_attempt_at TEXT;
      ALTER TABLE delegation_tasks ADD COLUMN recovery_count INTEGER NOT NULL DEFAULT 0;

      CREATE INDEX IF NOT EXISTS idx_delegation_tasks_retry_due
        ON delegation_tasks (status, next_attempt_at);
    `,
  },
  {
    version: 14,
    name: "014_mission_idempotency_hash",
    sql: `
      ALTER TABLE missions ADD COLUMN idempotency_hash TEXT;
    `,
  },
  {
    version: 15,
    name: "015_canonical_projects",
    sql: `
      CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        project_type TEXT NOT NULL,
        description TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        status TEXT NOT NULL CHECK (
          status IN ('draft', 'active', 'paused', 'archived', 'completed')
        ),
        managed_project_id TEXT,
        delegation_project_id TEXT,
        workspace_path TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        UNIQUE (owner_id, slug)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_managed
        ON projects (managed_project_id) WHERE managed_project_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_delegation
        ON projects (delegation_project_id) WHERE delegation_project_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_projects_owner_status
        ON projects (owner_id, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS project_evidence (
        evidence_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        label TEXT NOT NULL,
        detail TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('verified', 'missing', 'stale')),
        source_kind TEXT NOT NULL CHECK (
          source_kind IN ('task', 'approval', 'audit', 'manual', 'artifact', 'research')
        ),
        source_id TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        superseded_by TEXT,
        verified_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_project_evidence_project
        ON project_evidence (project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS project_decisions (
        decision_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        decision TEXT NOT NULL,
        rationale TEXT NOT NULL,
        decided_by TEXT NOT NULL,
        supersedes_decision_id TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_project_decisions_project
        ON project_decisions (project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS project_activity (
        activity_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (
          kind IN ('project', 'task', 'approval', 'deployment', 'audit', 'memory', 'evidence')
        ),
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        source_id TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_project_activity_project
        ON project_activity (project_id, created_at DESC);
    `,
  },
  {
    version: 16,
    name: "016_provider_budget_and_semantic_memory",
    sql: `
      CREATE TABLE IF NOT EXISTS provider_budget_events (
        event_id INTEGER PRIMARY KEY AUTOINCREMENT,
        mission_id TEXT,
        task_id TEXT,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        total_tokens INTEGER NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
        success INTEGER NOT NULL CHECK (success IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_provider_budget_created
        ON provider_budget_events (created_at);

      CREATE INDEX IF NOT EXISTS idx_provider_budget_mission
        ON provider_budget_events (mission_id, created_at);

      CREATE TABLE IF NOT EXISTS context_embeddings (
        entry_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        dimensions INTEGER NOT NULL CHECK (dimensions > 0),
        vector_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (entry_id, model_id),
        FOREIGN KEY (entry_id) REFERENCES context_entries(entry_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_context_embeddings_owner_model
        ON context_embeddings (owner_id, model_id);
    `,
  },
  {
    version: 17,
    name: "017_business_briefs_and_products",
    sql: `
      CREATE TABLE IF NOT EXISTS business_products (
        product_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft', 'active', 'paused', 'retired')),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_business_products_owner
        ON business_products (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS business_briefs (
        brief_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        product_id TEXT,
        version INTEGER NOT NULL CHECK (version >= 1),
        status TEXT NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft', 'approved', 'archived')),
        content_json TEXT NOT NULL,
        approved_at TEXT,
        approved_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (product_id) REFERENCES business_products(product_id) ON DELETE SET NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_business_briefs_owner_product_version
        ON business_briefs (owner_id, COALESCE(product_id, ''), version);

      CREATE INDEX IF NOT EXISTS idx_business_briefs_owner
        ON business_briefs (owner_id, version DESC);

      CREATE INDEX IF NOT EXISTS idx_business_briefs_status
        ON business_briefs (owner_id, status, version DESC);
    `,
  },
  {
    version: 18,
    name: "018_agent_loop_and_tool_gateway",
    sql: `
      CREATE TABLE IF NOT EXISTS agent_runs (
        run_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        project_id TEXT,
        mission_id TEXT,
        objective TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('queued', 'running', 'done', 'needs_owner_input',
                     'approval_required', 'budget_exhausted', 'blocked', 'cancelled')
        ),
        current_step INTEGER NOT NULL DEFAULT 0 CHECK (current_step >= 0),
        max_steps INTEGER NOT NULL CHECK (max_steps >= 1),
        deadline_at TEXT,
        result_json TEXT,
        error_json TEXT,
        checkpoint_json TEXT NOT NULL DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_agent_runs_owner
        ON agent_runs (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_steps (
        step_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        step_number INTEGER NOT NULL CHECK (step_number >= 0),
        status TEXT NOT NULL CHECK (status IN ('running', 'complete', 'failed', 'blocked')),
        decision_json TEXT,
        tool_name TEXT,
        tool_args_json TEXT,
        observation_json TEXT,
        error_json TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        UNIQUE (run_id, step_number),
        FOREIGN KEY (run_id) REFERENCES agent_runs(run_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_steps_run
        ON agent_steps (run_id, step_number ASC);

      CREATE TABLE IF NOT EXISTS agent_events (
        event_id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES agent_runs(run_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_agent_events_run
        ON agent_events (run_id, event_id ASC);

      CREATE TABLE IF NOT EXISTS tool_registry (
        tool_id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL,
        risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high', 'destructive')),
        permission_scope TEXT NOT NULL,
        policy_action TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (
          environment IN ('sandbox', 'local', 'staging', 'production')
        ),
        input_schema_json TEXT NOT NULL,
        destructive INTEGER NOT NULL DEFAULT 0 CHECK (destructive IN (0, 1)),
        requires_approval INTEGER NOT NULL DEFAULT 0 CHECK (requires_approval IN (0, 1)),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        allowed_agent_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tool_invocations (
        invocation_id TEXT PRIMARY KEY,
        run_id TEXT,
        tool_name TEXT NOT NULL,
        args_hash TEXT NOT NULL,
        args_json TEXT NOT NULL,
        result_json TEXT,
        error_json TEXT,
        status TEXT NOT NULL CHECK (
          status IN ('success', 'error', 'denied', 'approval_required')
        ),
        duration_ms INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
        approval_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tool_invocations_run
        ON tool_invocations (run_id, created_at DESC);
    `,
  },
  {
    version: 19,
    name: "019_metric_definitions_and_samples",
    sql: `
      CREATE TABLE IF NOT EXISTS metric_definitions (
        metric_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        key TEXT NOT NULL,
        name TEXT NOT NULL,
        unit TEXT NOT NULL,
        description TEXT NOT NULL,
        source TEXT NOT NULL,
        window TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('up', 'down', 'flat')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, key)
      );

      CREATE TABLE IF NOT EXISTS metric_samples (
        sample_id TEXT PRIMARY KEY,
        metric_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        value REAL NOT NULL,
        sample_window TEXT NOT NULL,
        source TEXT NOT NULL,
        quality TEXT NOT NULL CHECK (quality IN ('measured', 'estimated', 'unknown', 'not-connected')),
        recorded_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (metric_id) REFERENCES metric_definitions(metric_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_metric_samples_metric
        ON metric_samples (metric_id, recorded_at DESC);
    `,
  },
  {
    version: 20,
    name: "020_research_sources_and_evidence",
    sql: `
      CREATE TABLE IF NOT EXISTS research_sources (
        source_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        url TEXT NOT NULL,
        domain TEXT NOT NULL,
        title TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        truth_class TEXT NOT NULL CHECK (
          truth_class IN ('official', 'primary', 'secondary', 'unverified')
        ),
        confidence REAL NOT NULL DEFAULT 0.5 CHECK (confidence >= 0 AND confidence <= 1),
        created_at TEXT NOT NULL,
        UNIQUE (owner_id, content_hash)
      );

      CREATE TABLE IF NOT EXISTS research_evidence (
        evidence_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        project_id TEXT,
        source_id TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        claim TEXT NOT NULL,
        truth_class TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.5 CHECK (confidence >= 0 AND confidence <= 1),
        created_at TEXT NOT NULL,
        FOREIGN KEY (source_id) REFERENCES research_sources(source_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_research_evidence_owner
        ON research_evidence (owner_id, created_at DESC);
    `,
  },
  {
    version: 21,
    name: "021_publishing_channels_and_content",
    sql: `
      CREATE TABLE IF NOT EXISTS content_channels (
        channel_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('x', 'youtube', 'instagram')),
        display_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'disconnected' CHECK (
          status IN ('connected', 'disconnected', 'expired')
        ),
        secret_key TEXT,
        daily_cap INTEGER NOT NULL DEFAULT 1 CHECK (daily_cap >= 0),
        quiet_hours_start INTEGER CHECK (quiet_hours_start >= 0 AND quiet_hours_start <= 23),
        quiet_hours_end INTEGER CHECK (quiet_hours_end >= 0 AND quiet_hours_end <= 23),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS content_items (
        content_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        channel_id TEXT,
        product_id TEXT,
        brief_id TEXT,
        brief_version INTEGER,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        content_class TEXT NOT NULL DEFAULT 'post',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (
          status IN ('draft', 'approved', 'scheduled', 'published', 'failed', 'archived')
        ),
        idea_hash TEXT NOT NULL,
        scheduled_for TEXT,
        published_at TEXT,
        external_post_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, idea_hash)
      );

      CREATE TABLE IF NOT EXISTS content_assets (
        asset_id TEXT PRIMARY KEY,
        content_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'audio', 'text')),
        path TEXT,
        mime_type TEXT,
        bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0),
        created_at TEXT NOT NULL,
        FOREIGN KEY (content_id) REFERENCES content_items(content_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS publish_attempts (
        attempt_id TEXT PRIMARY KEY,
        content_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('approval_required', 'published', 'failed', 'quota_exceeded')
        ),
        approval_id TEXT,
        external_post_id TEXT,
        error TEXT,
        attempted_at TEXT NOT NULL,
        FOREIGN KEY (content_id) REFERENCES content_items(content_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS publish_quotas (
        quota_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        content_class TEXT NOT NULL,
        daily_cap INTEGER NOT NULL CHECK (daily_cap >= 0),
        used_today INTEGER NOT NULL DEFAULT 0 CHECK (used_today >= 0),
        quota_date TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (channel_id, content_class, quota_date)
      );
    `,
  },
  {
    version: 22,
    name: "022_support_inbox_and_sla",
    sql: `
      CREATE TABLE IF NOT EXISTS support_threads (
        thread_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        channel TEXT NOT NULL CHECK (channel IN ('email', 'x_dm', 'instagram_dm', 'manual')),
        external_thread_id TEXT,
        customer_ref TEXT NOT NULL,
        subject TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (
          status IN ('open', 'pending_approval', 'resolved', 'escalated', 'closed')
        ),
        intent TEXT NOT NULL DEFAULT 'unknown',
        sla_due_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS support_messages (
        message_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
        body TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES support_threads(thread_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS support_drafts (
        draft_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        body TEXT NOT NULL,
        policy_citation TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
          status IN ('pending_approval', 'approved', 'sent', 'rejected', 'escalated')
        ),
        approval_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES support_threads(thread_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS support_intents (
        intent_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        auto_send INTEGER NOT NULL DEFAULT 0 CHECK (auto_send IN (0, 1)),
        requires_escalation INTEGER NOT NULL DEFAULT 0 CHECK (requires_escalation IN (0, 1)),
        created_at TEXT NOT NULL,
        UNIQUE (owner_id, name)
      );

      CREATE TABLE IF NOT EXISTS support_sla (
        sla_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        intent TEXT NOT NULL,
        response_minutes INTEGER NOT NULL CHECK (response_minutes > 0),
        escalation_minutes INTEGER NOT NULL CHECK (escalation_minutes > 0),
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 23,
    name: "023_operations_health_and_daily_brief",
    sql: `
      CREATE TABLE IF NOT EXISTS health_checks (
        check_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        component TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('healthy', 'degraded', 'unhealthy', 'unknown', 'not-connected')
        ),
        detail TEXT NOT NULL,
        checked_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        incident_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
        component TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS daily_briefs (
        brief_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        brief_date TEXT NOT NULL,
        summary TEXT NOT NULL,
        decisions_json TEXT NOT NULL,
        missing_data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (owner_id, brief_date)
      );
    `,
  },
  {
    version: 24,
    name: "024_skill_library",
    sql: `
      CREATE TABLE IF NOT EXISTS skills (
        skill_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (
          status IN ('draft', 'healthy', 'unhealthy', 'archived')
        ),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, name)
      );

      CREATE TABLE IF NOT EXISTS skill_versions (
        version_id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK (version >= 1),
        input_schema_json TEXT NOT NULL,
        steps_json TEXT NOT NULL,
        assertions_json TEXT NOT NULL,
        replay_status TEXT NOT NULL DEFAULT 'pending' CHECK (
          replay_status IN ('pending', 'passed', 'failed')
        ),
        created_at TEXT NOT NULL,
        UNIQUE (skill_id, version),
        FOREIGN KEY (skill_id) REFERENCES skills(skill_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS skill_runs (
        run_id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        actor_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'denied')),
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (skill_id) REFERENCES skills(skill_id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 25,
    name: "025_triggers_and_fires",
    sql: `
      CREATE TABLE IF NOT EXISTS trigger_definitions (
        trigger_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('cron', 'event')),
        cron_expression TEXT,
        event_type TEXT,
        filter_json TEXT NOT NULL DEFAULT '{}',
        action_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        last_fired_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS trigger_fires (
        fire_id TEXT PRIMARY KEY,
        trigger_id TEXT NOT NULL,
        slot_key TEXT NOT NULL,
        fired_at TEXT NOT NULL,
        outcome TEXT NOT NULL,
        detail TEXT NOT NULL,
        UNIQUE (trigger_id, slot_key),
        FOREIGN KEY (trigger_id) REFERENCES trigger_definitions(trigger_id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 26,
    name: "026_improvement_loop",
    sql: `
      CREATE TABLE IF NOT EXISTS improvement_proposals (
        proposal_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        problem TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        proposed_change TEXT NOT NULL,
        risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high')),
        status TEXT NOT NULL DEFAULT 'proposed' CHECK (
          status IN ('proposed', 'experimenting', 'approved', 'rejected', 'applied', 'rolled_back')
        ),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS experiments (
        experiment_id TEXT PRIMARY KEY,
        proposal_id TEXT NOT NULL,
        baseline_score REAL,
        candidate_score REAL,
        sample_size INTEGER NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
        confidence REAL,
        guardrail_regression INTEGER NOT NULL DEFAULT 0 CHECK (guardrail_regression IN (0, 1)),
        result TEXT NOT NULL CHECK (result IN ('pending', 'passed', 'failed')),
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(proposal_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS change_applications (
        application_id TEXT PRIMARY KEY,
        proposal_id TEXT NOT NULL,
        applied_by TEXT NOT NULL,
        approved_by TEXT NOT NULL,
        rollback_artifact_json TEXT NOT NULL,
        applied_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'rolled_back')),
        FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(proposal_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS rollbacks (
        rollback_id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (application_id) REFERENCES change_applications(application_id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 27,
    name: "027_connector_bindings",
    sql: `
      CREATE TABLE IF NOT EXISTS connector_bindings (
        binding_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        connector TEXT NOT NULL CHECK (connector IN ('telegram', 'discord', 'voice')),
        external_chat_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
        binding_code_hash TEXT,
        binding_code_used INTEGER NOT NULL DEFAULT 0 CHECK (binding_code_used IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (connector, external_chat_id)
      );
    `,
  },
  {
    version: 28,
    name: "028_billing_intents",
    sql: `
      CREATE TABLE IF NOT EXISTS billing_intents (
        intent_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        currency TEXT NOT NULL CHECK (currency IN ('INR', 'USD')),
        vendor TEXT NOT NULL,
        purpose TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'owner_authorized' CHECK (
          status IN ('owner_authorized', 'cancelled')
        ),
        client_request_id TEXT,
        approval_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, client_request_id)
      );

      CREATE INDEX IF NOT EXISTS idx_billing_intents_owner
        ON billing_intents (owner_id, created_at DESC);
    `,
  },
  {
    version: 29,
    name: "029_revenue_events",
    sql: `
      CREATE TABLE IF NOT EXISTS revenue_events (
        event_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        event_type TEXT NOT NULL CHECK (
          event_type IN ('payment_received', 'payout', 'refund', 'fee', 'subscription_payment')
        ),
        amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
        currency TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'received' CHECK (
          status IN ('received', 'pending', 'failed', 'refunded')
        ),
        external_id TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        occurred_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (owner_id, provider, external_id)
      );

      CREATE INDEX IF NOT EXISTS idx_revenue_events_owner_time
        ON revenue_events (owner_id, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_revenue_events_owner_type
        ON revenue_events (owner_id, event_type, occurred_at DESC);
    `,
  },
  {
    version: 30,
    name: "030_evolution_engine",
    sql: `
      CREATE TABLE IF NOT EXISTS evolution_signals (
        signal_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        metric_key TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
        observed_value REAL,
        baseline_value REAL,
        sample_size INTEGER NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
        evidence_json TEXT NOT NULL DEFAULT '{}',
        dedupe_key TEXT NOT NULL,
        detected_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (
          status IN ('open', 'acknowledged', 'resolved', 'dismissed')
        ),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, dedupe_key)
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_signals_owner_status
        ON evolution_signals (owner_id, status, detected_at DESC);
      CREATE INDEX IF NOT EXISTS idx_evolution_signals_owner_severity
        ON evolution_signals (owner_id, severity, detected_at DESC);

      CREATE TABLE IF NOT EXISTS evolution_findings (
        finding_id TEXT PRIMARY KEY,
        signal_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        root_cause TEXT NOT NULL,
        confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
        affected_capability TEXT,
        evidence_json TEXT NOT NULL DEFAULT '{}',
        recommended_investigation TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (
          status IN ('open', 'planned', 'dismissed')
        ),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (signal_id) REFERENCES evolution_signals(signal_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_findings_owner_status
        ON evolution_findings (owner_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS evolution_proposals (
        proposal_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        finding_id TEXT,
        legacy_proposal_id TEXT,
        title TEXT NOT NULL,
        problem TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        proposed_change TEXT NOT NULL,
        expected_benefit_json TEXT NOT NULL DEFAULT '{}',
        experiment_plan_json TEXT NOT NULL DEFAULT '{}',
        rollback_plan_json TEXT NOT NULL DEFAULT '{}',
        risk_level TEXT NOT NULL CHECK (risk_level IN ('low', 'medium', 'high')),
        cost_basis TEXT,
        status TEXT NOT NULL DEFAULT 'proposed' CHECK (
          status IN ('proposed', 'experimenting', 'evaluated', 'awaiting_approval',
                     'approved', 'applied', 'monitoring', 'verified', 'rejected',
                     'rolled_back', 'monitor_failed')
        ),
        approval_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (finding_id) REFERENCES evolution_findings(finding_id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_proposals_owner_status
        ON evolution_proposals (owner_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS evolution_benchmark_cases (
        case_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        task_type TEXT NOT NULL,
        input_json TEXT NOT NULL,
        acceptance_criteria_json TEXT NOT NULL,
        scoring_rubric_json TEXT NOT NULL,
        guardrails_json TEXT NOT NULL,
        source TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_benchmark_cases_owner
        ON evolution_benchmark_cases (owner_id, task_type, active);

      CREATE TABLE IF NOT EXISTS evolution_experiments (
        experiment_id TEXT PRIMARY KEY,
        proposal_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (environment IN ('sandbox')),
        baseline_snapshot_json TEXT NOT NULL DEFAULT '{}',
        candidate_snapshot_json TEXT NOT NULL DEFAULT '{}',
        benchmark_case_ids_json TEXT NOT NULL DEFAULT '[]',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        guardrails_json TEXT NOT NULL DEFAULT '{}',
        sample_size INTEGER NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
        confidence REAL,
        result TEXT NOT NULL CHECK (result IN ('pending', 'passed', 'failed', 'rejected')),
        artifact_path TEXT,
        artifact_hash TEXT,
        detail TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        FOREIGN KEY (proposal_id) REFERENCES evolution_proposals(proposal_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_experiments_proposal
        ON evolution_experiments (proposal_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS evolution_experiment_results (
        result_id TEXT PRIMARY KEY,
        experiment_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        baseline_output_json TEXT,
        candidate_output_json TEXT,
        baseline_score REAL,
        candidate_score REAL,
        guardrail_regression INTEGER NOT NULL DEFAULT 0 CHECK (guardrail_regression IN (0, 1)),
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (experiment_id) REFERENCES evolution_experiments(experiment_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_experiment_results_experiment
        ON evolution_experiment_results (experiment_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS evolution_capabilities (
        capability_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        key TEXT NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'proposed' CHECK (
          status IN ('proposed', 'experimental', 'active', 'degraded', 'retired')
        ),
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        health TEXT NOT NULL DEFAULT 'unknown' CHECK (
          health IN ('unknown', 'healthy', 'degraded', 'failing')
        ),
        reliability REAL,
        cost_basis TEXT,
        permissions_json TEXT NOT NULL DEFAULT '[]',
        last_verified_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, key)
      );

      CREATE TABLE IF NOT EXISTS evolution_capability_versions (
        version_id TEXT PRIMARY KEY,
        capability_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK (version >= 1),
        definition_json TEXT NOT NULL,
        benchmark_score REAL,
        status TEXT NOT NULL,
        approved_by TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (capability_id) REFERENCES evolution_capabilities(capability_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_capability_versions_capability
        ON evolution_capability_versions (capability_id, version DESC);

      CREATE TABLE IF NOT EXISTS evolution_model_performance (
        performance_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        task_type TEXT NOT NULL,
        sample_size INTEGER NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
        success_count INTEGER NOT NULL DEFAULT 0 CHECK (success_count >= 0),
        failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
        success_rate REAL NOT NULL DEFAULT 0 CHECK (success_rate >= 0 AND success_rate <= 1),
        avg_latency_ms REAL,
        avg_cost_basis TEXT,
        quality_score REAL,
        last_evaluated_at TEXT NOT NULL,
        UNIQUE (owner_id, model_id, task_type)
      );

      CREATE TABLE IF NOT EXISTS evolution_agent_versions (
        agent_version_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK (version >= 1),
        definition_json TEXT NOT NULL,
        benchmark_score REAL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (
          status IN ('draft', 'benchmarked', 'approved', 'active', 'retired')
        ),
        approved_by TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_agent_versions_owner_agent
        ON evolution_agent_versions (owner_id, agent_id, version DESC);

      CREATE TABLE IF NOT EXISTS evolution_applications (
        application_id TEXT PRIMARY KEY,
        proposal_id TEXT NOT NULL,
        experiment_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        applied_by TEXT NOT NULL,
        approved_by TEXT NOT NULL,
        approval_id TEXT NOT NULL,
        artifact_type TEXT NOT NULL,
        artifact_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        rollback_artifact_json TEXT NOT NULL DEFAULT '{}',
        monitor_window_hours INTEGER NOT NULL DEFAULT 24 CHECK (monitor_window_hours >= 1),
        monitor_status TEXT NOT NULL DEFAULT 'pending' CHECK (
          monitor_status IN ('pending', 'monitoring', 'verified', 'regressed')
        ),
        applied_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'rolled_back')),
        FOREIGN KEY (proposal_id) REFERENCES evolution_proposals(proposal_id) ON DELETE CASCADE,
        FOREIGN KEY (experiment_id) REFERENCES evolution_experiments(experiment_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_applications_owner
        ON evolution_applications (owner_id, applied_at DESC);

      CREATE TABLE IF NOT EXISTS evolution_monitor_checks (
        check_id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        metric_key TEXT NOT NULL,
        baseline_value REAL,
        observed_value REAL,
        sample_size INTEGER NOT NULL DEFAULT 0 CHECK (sample_size >= 0),
        status TEXT NOT NULL CHECK (status IN ('pending', 'passed', 'regressed', 'inconclusive')),
        detail TEXT NOT NULL,
        checked_at TEXT NOT NULL,
        FOREIGN KEY (application_id) REFERENCES evolution_applications(application_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_evolution_monitor_checks_application
        ON evolution_monitor_checks (application_id, checked_at DESC);
    `,
  },
  {
    version: 31,
    name: "031_evolution_finding_uniqueness",
    sql: `
      CREATE UNIQUE INDEX IF NOT EXISTS idx_evolution_findings_owner_signal
        ON evolution_findings (owner_id, signal_id);
    `,
  },
  {
    version: 32,
    name: "032_evolution_benchmark_evidence",
    sql: `
      ALTER TABLE evolution_capability_versions ADD COLUMN benchmark_sample_size INTEGER;
      ALTER TABLE evolution_capability_versions ADD COLUMN benchmark_measured_at TEXT;
      ALTER TABLE evolution_agent_versions ADD COLUMN benchmark_sample_size INTEGER;
      ALTER TABLE evolution_agent_versions ADD COLUMN benchmark_measured_at TEXT;
    `,
  },
  {
    version: 33,
    name: "033_skill_replay_evidence",
    sql: `
      ALTER TABLE skill_versions ADD COLUMN replay_input_json TEXT;
      ALTER TABLE skill_versions ADD COLUMN source_run_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_skill_versions_source_run
        ON skill_versions (skill_id, source_run_id);
    `,
  },
  {
    version: 34,
    name: "034_trigger_watchdog",
    sql: `
      ALTER TABLE trigger_definitions ADD COLUMN last_evaluated_at TEXT;
      ALTER TABLE trigger_definitions ADD COLUMN last_missed_at TEXT;
      ALTER TABLE trigger_definitions ADD COLUMN missed_count INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX IF NOT EXISTS idx_trigger_fires_outcome
        ON trigger_fires (trigger_id, outcome, fired_at);
    `,
  },
  {
    version: 35,
    name: "035_improvement_governance",
    sql: `
      ALTER TABLE improvement_proposals ADD COLUMN created_by TEXT NOT NULL DEFAULT 'unknown';
      ALTER TABLE improvement_proposals ADD COLUMN change_class TEXT NOT NULL DEFAULT 'workflow';
      ALTER TABLE improvement_proposals ADD COLUMN dedupe_key TEXT;
      ALTER TABLE improvement_proposals ADD COLUMN likely_cause TEXT NOT NULL DEFAULT '';
      ALTER TABLE improvement_proposals ADD COLUMN test_plan TEXT NOT NULL DEFAULT '';
      ALTER TABLE improvement_proposals ADD COLUMN rollback_plan TEXT NOT NULL DEFAULT '';
      ALTER TABLE improvement_proposals ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
      CREATE UNIQUE INDEX IF NOT EXISTS idx_improvement_proposals_dedupe
        ON improvement_proposals (owner_id, dedupe_key)
        WHERE dedupe_key IS NOT NULL;

      ALTER TABLE experiments ADD COLUMN cases_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE experiments ADD COLUMN business_kpi_regression INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE IF NOT EXISTS improvement_reviews (
        review_id TEXT PRIMARY KEY,
        proposal_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        review_type TEXT NOT NULL CHECK (review_type IN ('qa', 'security', 'owner')),
        reviewer_id TEXT NOT NULL,
        reviewer_actor_type TEXT NOT NULL,
        decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject', 'request_changes')),
        reason TEXT NOT NULL,
        artifact_hash TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (proposal_id) REFERENCES improvement_proposals(proposal_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_improvement_reviews_proposal
        ON improvement_reviews (proposal_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS improvement_standing_policies (
        policy_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        change_classes_json TEXT NOT NULL,
        max_risk TEXT NOT NULL DEFAULT 'low' CHECK (max_risk = 'low'),
        max_applications INTEGER NOT NULL CHECK (max_applications >= 1),
        applications_used INTEGER NOT NULL DEFAULT 0 CHECK (applications_used >= 0),
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_improvement_policies_owner
        ON improvement_standing_policies (owner_id, enabled, created_at DESC);

      ALTER TABLE change_applications ADD COLUMN standing_policy_id TEXT;
      ALTER TABLE change_applications ADD COLUMN artifact_hash TEXT;
      ALTER TABLE change_applications ADD COLUMN candidate_artifact_json TEXT;
      ALTER TABLE change_applications ADD COLUMN monitor_window_hours INTEGER NOT NULL DEFAULT 24;
      ALTER TABLE change_applications ADD COLUMN auto_rollback_on_regression INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE change_applications ADD COLUMN monitor_status TEXT NOT NULL DEFAULT 'pending';

      CREATE TABLE IF NOT EXISTS improvement_monitor_checks (
        check_id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        metric_key TEXT NOT NULL,
        baseline_value REAL,
        observed_value REAL,
        sample_size INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('pending', 'passed', 'regressed', 'inconclusive')),
        detail TEXT NOT NULL,
        checked_at TEXT NOT NULL,
        FOREIGN KEY (application_id) REFERENCES change_applications(application_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_improvement_monitor_application
        ON improvement_monitor_checks (application_id, checked_at DESC);
    `,
  },
  {
    version: 36,
    name: "036_computer_use_sessions",
    sql: `
      CREATE TABLE IF NOT EXISTS computer_use_sessions (
        session_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        label TEXT NOT NULL,
        display TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'stopped')),
        recording_path TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        stopped_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_computer_use_sessions_owner
        ON computer_use_sessions (owner_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS computer_use_actions (
        action_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        x REAL,
        y REAL,
        button TEXT,
        text TEXT,
        key TEXT,
        scroll_amount REAL,
        destructive INTEGER NOT NULL DEFAULT 0 CHECK (destructive IN (0, 1)),
        approval_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'executed', 'denied', 'failed')),
        detail TEXT NOT NULL DEFAULT '',
        screenshot_path TEXT,
        created_at TEXT NOT NULL,
        executed_at TEXT,
        FOREIGN KEY (session_id) REFERENCES computer_use_sessions(session_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_computer_use_actions_session
        ON computer_use_actions (session_id, created_at ASC);
    `,
  },
  {
    version: 37,
    name: "037_security_engagements",
    sql: `
      CREATE TABLE IF NOT EXISTS security_engagements (
        engagement_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'revoked')),
        manifest_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_security_engagements_owner
        ON security_engagements (owner_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS security_scans (
        scan_id TEXT PRIMARY KEY,
        engagement_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('completed', 'denied', 'failed')),
        detail TEXT NOT NULL DEFAULT '',
        findings_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (engagement_id) REFERENCES security_engagements(engagement_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_security_scans_engagement
        ON security_scans (engagement_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS security_findings (
        finding_id TEXT PRIMARY KEY,
        scan_id TEXT NOT NULL,
        engagement_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        target TEXT NOT NULL,
        path TEXT NOT NULL,
        capability TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        reproduction_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (scan_id) REFERENCES security_scans(scan_id) ON DELETE CASCADE,
        FOREIGN KEY (engagement_id) REFERENCES security_engagements(engagement_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_security_findings_engagement
        ON security_findings (engagement_id, created_at ASC);
    `,
  },
  {
    version: 38,
    name: "038_self_build_delegation",
    sql: `
      CREATE TABLE IF NOT EXISTS self_build_briefs (
        brief_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        project_id TEXT,
        problem TEXT NOT NULL,
        capability_gap TEXT NOT NULL DEFAULT '',
        evidence_refs TEXT NOT NULL DEFAULT '[]',
        acceptance_tests TEXT NOT NULL DEFAULT '[]',
        files_likely_touched TEXT NOT NULL DEFAULT '[]',
        rollback_plan TEXT NOT NULL,
        budget_usd REAL,
        status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'completed', 'cancelled')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_self_build_briefs_owner
        ON self_build_briefs (owner_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS self_build_jobs (
        job_id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('human_triggered', 'local', 'external')),
        provider_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued', 'in_progress', 'blocked', 'completed', 'failed', 'cancelled')),
        external_ref TEXT,
        detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (brief_id) REFERENCES self_build_briefs(brief_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_self_build_jobs_owner
        ON self_build_jobs (owner_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_self_build_jobs_brief
        ON self_build_jobs (brief_id, created_at DESC);
    `,
  },
  {
    version: 39,
    name: "039_connection_registry",
    sql: `
      CREATE TABLE IF NOT EXISTS provider_connections (
        connection_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        service_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        endpoint TEXT,
        secret_ref TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'disabled', 'deleted')),
        health TEXT NOT NULL DEFAULT 'unknown' CHECK (health IN ('unknown', 'healthy', 'degraded', 'invalid', 'unreachable')),
        scopes_json TEXT NOT NULL DEFAULT '[]',
        owner_notes TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_validated_at TEXT,
        deleted_at TEXT,
        UNIQUE (owner_id, display_name)
      );
      CREATE INDEX IF NOT EXISTS idx_provider_connections_owner
        ON provider_connections (owner_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_provider_connections_service
        ON provider_connections (owner_id, service_id, status);

      CREATE TABLE IF NOT EXISTS connections (
        connection_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        service_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        endpoint TEXT,
        secret_ref TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'disabled', 'deleted')),
        health TEXT NOT NULL DEFAULT 'unknown' CHECK (health IN ('unknown', 'healthy', 'degraded', 'invalid', 'unreachable')),
        scopes_json TEXT NOT NULL DEFAULT '[]',
        owner_notes TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_validated_at TEXT,
        deleted_at TEXT,
        UNIQUE (owner_id, display_name)
      );
      CREATE INDEX IF NOT EXISTS idx_connections_owner
        ON connections (owner_id, status, updated_at DESC);
      CREATE TRIGGER IF NOT EXISTS provider_connections_mirror_insert
        AFTER INSERT ON provider_connections BEGIN
          INSERT OR REPLACE INTO connections VALUES (
            NEW.connection_id, NEW.owner_id, NEW.service_id, NEW.display_name, NEW.endpoint,
            NEW.secret_ref, NEW.status, NEW.health, NEW.scopes_json, NEW.owner_notes,
            NEW.version, NEW.created_at, NEW.updated_at, NEW.last_validated_at, NEW.deleted_at
          );
        END;
      CREATE TRIGGER IF NOT EXISTS provider_connections_mirror_update
        AFTER UPDATE ON provider_connections BEGIN
          INSERT OR REPLACE INTO connections VALUES (
            NEW.connection_id, NEW.owner_id, NEW.service_id, NEW.display_name, NEW.endpoint,
            NEW.secret_ref, NEW.status, NEW.health, NEW.scopes_json, NEW.owner_notes,
            NEW.version, NEW.created_at, NEW.updated_at, NEW.last_validated_at, NEW.deleted_at
          );
        END;
      CREATE TRIGGER IF NOT EXISTS provider_connections_mirror_delete
        AFTER DELETE ON provider_connections BEGIN
          DELETE FROM connections WHERE connection_id = OLD.connection_id;
        END;

      CREATE TABLE IF NOT EXISTS connection_health_runs (
        run_id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        health TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        FOREIGN KEY (connection_id) REFERENCES provider_connections(connection_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_connection_health_runs_connection
        ON connection_health_runs (connection_id, created_at DESC);
    `,
  },
  {
    version: 40,
    name: "040_device_registry",
    sql: `
      CREATE TABLE IF NOT EXISTS device_pairing_codes (
        code_hash TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_device_pairing_codes_owner
        ON device_pairing_codes (owner_id, expires_at);

      CREATE TABLE IF NOT EXISTS devices (
        device_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        public_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
        session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_seen_at TEXT,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_devices_owner
        ON devices (owner_id, status, created_at DESC);
    `,
  },
  {
    version: 42,
    name: "042_domain_packs_modes_decisions",
    sql: `
      CREATE TABLE IF NOT EXISTS domain_packs (
        pack_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        source_path TEXT,
        checksum TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_domain_packs_name
        ON domain_packs (name, version);

      CREATE TABLE IF NOT EXISTS domain_pack_installs (
        install_id TEXT PRIMARY KEY,
        pack_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('installed', 'enabled', 'disabled', 'uninstalled')),
        installed_at TEXT NOT NULL,
        enabled_at TEXT,
        disabled_at TEXT,
        uninstalled_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, pack_id),
        FOREIGN KEY (pack_id) REFERENCES domain_packs(pack_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_domain_pack_installs_owner
        ON domain_pack_installs (owner_id, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS operating_modes (
        owner_id TEXT PRIMARY KEY,
        mode_id TEXT NOT NULL,
        activated_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS decisions (
        decision_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        question TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('proposed', 'decided', 'superseded')),
        reversibility TEXT NOT NULL CHECK (reversibility IN ('reversible', 'costly', 'irreversible')),
        recommendation_option_id TEXT,
        single_option_reason TEXT,
        estimated_cost_usd REAL NOT NULL DEFAULT 0,
        decided_option_id TEXT,
        decided_by TEXT,
        decided_at TEXT,
        correction_of TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_decisions_owner
        ON decisions (owner_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS decision_options (
        option_id TEXT NOT NULL,
        decision_id TEXT NOT NULL,
        label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        expected_impact TEXT NOT NULL DEFAULT '',
        cost_usd REAL NOT NULL DEFAULT 0,
        confidence REAL NOT NULL DEFAULT 0.5,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        PRIMARY KEY (decision_id, option_id),
        FOREIGN KEY (decision_id) REFERENCES decisions(decision_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_decision_options_decision
        ON decision_options (decision_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS decision_outcomes (
        outcome_id TEXT PRIMARY KEY,
        decision_id TEXT NOT NULL,
        observed_impact TEXT NOT NULL,
        actual_cost_usd REAL NOT NULL DEFAULT 0,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        success INTEGER NOT NULL CHECK (success IN (0, 1)),
        recorded_at TEXT NOT NULL,
        FOREIGN KEY (decision_id) REFERENCES decisions(decision_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_decision_outcomes_decision
        ON decision_outcomes (decision_id, recorded_at DESC);
    `,
  },
  {
    version: 41,
    name: "041_operator_settings",
    sql: `
      CREATE TABLE IF NOT EXISTS settings (
        owner_id TEXT NOT NULL,
        setting_key TEXT NOT NULL,
        setting_value_json TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, setting_key)
      );
      CREATE INDEX IF NOT EXISTS idx_settings_owner
        ON settings (owner_id, updated_at DESC);
    `,
  },
  {
    version: 43,
    name: "043_phone_device_agent",
    sql: `
      CREATE TABLE IF NOT EXISTS phone_agents (
        device_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'disabled', 'revoked')),
        app_version TEXT,
        android_version TEXT,
        accessibility_enabled INTEGER NOT NULL DEFAULT 0 CHECK (accessibility_enabled IN (0, 1)),
        notification_access INTEGER NOT NULL DEFAULT 0 CHECK (notification_access IN (0, 1)),
        screenshot_capable INTEGER NOT NULL DEFAULT 0 CHECK (screenshot_capable IN (0, 1)),
        safe_actions_json TEXT NOT NULL DEFAULT '[]',
        last_health_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (device_id) REFERENCES devices(device_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_phone_agents_owner
        ON phone_agents (owner_id, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS phone_actions (
        action_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        app_package TEXT,
        title TEXT NOT NULL,
        preview_text TEXT NOT NULL,
        preview_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        risk TEXT NOT NULL CHECK (risk IN ('safe', 'confirm')),
        status TEXT NOT NULL CHECK (
          status IN ('pending_owner', 'approved', 'denied', 'dispatched', 'completed', 'failed', 'cancelled', 'expired')
        ),
        requires_confirmation INTEGER NOT NULL CHECK (requires_confirmation IN (0, 1)),
        safe_action INTEGER NOT NULL CHECK (safe_action IN (0, 1)),
        routine_id TEXT,
        requested_by TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        approved_by TEXT,
        approved_at TEXT,
        denied_reason TEXT,
        dispatched_at TEXT,
        completed_at TEXT,
        result_json TEXT,
        failure_code TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (device_id) REFERENCES devices(device_id) ON DELETE CASCADE,
        FOREIGN KEY (routine_id) REFERENCES phone_routines(routine_id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_phone_actions_owner
        ON phone_actions (owner_id, status, requested_at DESC);
      CREATE INDEX IF NOT EXISTS idx_phone_actions_device
        ON phone_actions (device_id, status, requested_at ASC);

      CREATE TABLE IF NOT EXISTS phone_action_evidence (
        evidence_id TEXT PRIMARY KEY,
        action_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('screenshot')),
        sha256 TEXT NOT NULL,
        storage_ref TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (action_id) REFERENCES phone_actions(action_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_phone_action_evidence_action
        ON phone_action_evidence (action_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS phone_routines (
        routine_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        steps_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'disabled')),
        approved_by TEXT,
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_phone_routines_owner
        ON phone_routines (owner_id, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS phone_routine_runs (
        run_id TEXT PRIMARY KEY,
        routine_id TEXT NOT NULL,
        action_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'completed', 'failed')),
        started_at TEXT,
        completed_at TEXT,
        result_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (routine_id) REFERENCES phone_routines(routine_id) ON DELETE CASCADE,
        FOREIGN KEY (action_id) REFERENCES phone_actions(action_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_phone_routine_runs_routine
        ON phone_routine_runs (routine_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS phone_health_checks (
        check_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('healthy', 'degraded', 'unavailable')),
        accessibility_enabled INTEGER NOT NULL CHECK (accessibility_enabled IN (0, 1)),
        notification_access INTEGER NOT NULL CHECK (notification_access IN (0, 1)),
        screenshot_capable INTEGER NOT NULL CHECK (screenshot_capable IN (0, 1)),
        app_version TEXT,
        android_version TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        checked_at TEXT NOT NULL,
        FOREIGN KEY (device_id) REFERENCES devices(device_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_phone_health_checks_device
        ON phone_health_checks (device_id, checked_at DESC);
    `,
  },
  {
    version: 44,
    name: "044_workforce_registry",
    sql: `
      CREATE TABLE IF NOT EXISTS workforce_departments (
        owner_id TEXT NOT NULL,
        department_id TEXT NOT NULL,
        name TEXT NOT NULL,
        director_role_id TEXT NOT NULL,
        mission TEXT NOT NULL,
        active_employee_cap INTEGER NOT NULL CHECK (active_employee_cap >= 1 AND active_employee_cap <= 20),
        monthly_budget_usd REAL NOT NULL CHECK (monthly_budget_usd >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, department_id)
      );

      CREATE TABLE IF NOT EXISTS workforce_roles (
        role_id TEXT PRIMARY KEY,
        department_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        capabilities_json TEXT NOT NULL,
        limitations_json TEXT NOT NULL,
        default_tool_ids_json TEXT NOT NULL,
        permission_ceiling_json TEXT NOT NULL,
        default_model_policy TEXT NOT NULL,
        permitted_autonomy_level TEXT NOT NULL CHECK (permitted_autonomy_level IN ('L0', 'L1', 'L2', 'L3')),
        reports_to_role_id TEXT,
        requires_model INTEGER NOT NULL DEFAULT 0 CHECK (requires_model IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workforce_roles_department
        ON workforce_roles (department_id, role_id ASC);

      CREATE TABLE IF NOT EXISTS workforce_employees (
        employee_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        department_id TEXT NOT NULL,
        manager_employee_id TEXT,
        display_name TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'idle', 'blocked', 'retired')),
        model_policy TEXT NOT NULL,
        tool_allowlist_json TEXT NOT NULL,
        permission_scopes_json TEXT NOT NULL,
        autonomy_level TEXT NOT NULL CHECK (autonomy_level IN ('L0', 'L1', 'L2', 'L3')),
        workload_units INTEGER NOT NULL DEFAULT 0 CHECK (workload_units >= 0),
        activated_at TEXT,
        idle_at TEXT,
        retired_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (role_id) REFERENCES workforce_roles(role_id)
      );
      CREATE INDEX IF NOT EXISTS idx_workforce_employees_owner
        ON workforce_employees (owner_id, department_id, status, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_workforce_employees_role
        ON workforce_employees (owner_id, role_id);

      CREATE TABLE IF NOT EXISTS workforce_assignments (
        assignment_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        employee_id TEXT NOT NULL,
        department_id TEXT NOT NULL,
        project_id TEXT,
        task_id TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK (status IN ('assigned', 'in_progress', 'completed', 'cancelled', 'blocked')),
        priority INTEGER NOT NULL DEFAULT 50 CHECK (priority >= 0 AND priority <= 100),
        workload_units INTEGER NOT NULL DEFAULT 1 CHECK (workload_units >= 0),
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (employee_id) REFERENCES workforce_employees(employee_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_workforce_assignments_employee
        ON workforce_assignments (owner_id, employee_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workforce_assignments_project
        ON workforce_assignments (owner_id, project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS workforce_reviews (
        review_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        employee_id TEXT NOT NULL,
        reviewer_employee_id TEXT NOT NULL,
        assignment_id TEXT,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        on_time INTEGER NOT NULL CHECK (on_time IN (0, 1)),
        first_pass INTEGER NOT NULL CHECK (first_pass IN (0, 1)),
        rework_count INTEGER NOT NULL CHECK (rework_count >= 0),
        cost_usd REAL NOT NULL CHECK (cost_usd >= 0),
        evidence_quality REAL NOT NULL CHECK (evidence_quality >= 0 AND evidence_quality <= 1),
        verdict TEXT NOT NULL CHECK (verdict IN ('pass', 'pass_with_findings', 'fail')),
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (employee_id) REFERENCES workforce_employees(employee_id) ON DELETE CASCADE,
        FOREIGN KEY (reviewer_employee_id) REFERENCES workforce_employees(employee_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_workforce_reviews_employee
        ON workforce_reviews (owner_id, employee_id, created_at DESC);
    `,
  },
  {
    version: 45,
    name: "045_security_division",
    sql: `
      CREATE TABLE IF NOT EXISTS security_assets (
        asset_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('web_app', 'api', 'domain', 'container', 'repository', 'lab')),
        target TEXT NOT NULL,
        environment TEXT NOT NULL CHECK (environment IN ('lab', 'staging', 'production')),
        ownership_proof_json TEXT NOT NULL,
        excluded_paths_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL CHECK (status IN ('pending', 'authorized', 'revoked')),
        owner_approved INTEGER NOT NULL DEFAULT 0 CHECK (owner_approved IN (0, 1)),
        approved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_security_assets_owner
        ON security_assets (owner_id, status, created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_security_assets_owner_target
        ON security_assets (owner_id, target);

      ALTER TABLE security_engagements ADD COLUMN asset_ids_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE security_engagements ADD COLUMN production_approved INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE security_engagements ADD COLUMN emergency_stopped_at TEXT;
      ALTER TABLE security_engagements ADD COLUMN emergency_stop_reason TEXT;

      ALTER TABLE security_findings ADD COLUMN asset_id TEXT;
      ALTER TABLE security_findings ADD COLUMN status TEXT NOT NULL DEFAULT 'open';
      ALTER TABLE security_findings ADD COLUMN assigned_to_employee_id TEXT;
      ALTER TABLE security_findings ADD COLUMN fixed_by_employee_id TEXT;
      ALTER TABLE security_findings ADD COLUMN verified_by_employee_id TEXT;
      ALTER TABLE security_findings ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE security_findings ADD COLUMN reproduction_evidence_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE security_findings ADD COLUMN retest_result TEXT;
      ALTER TABLE security_findings ADD COLUMN updated_at TEXT;
      ALTER TABLE security_findings ADD COLUMN closed_at TEXT;
      CREATE INDEX IF NOT EXISTS idx_security_findings_status
        ON security_findings (owner_id, status, severity, created_at DESC);

      CREATE TABLE IF NOT EXISTS security_retests (
        retest_id TEXT PRIMARY KEY,
        finding_id TEXT NOT NULL,
        engagement_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        performed_by_employee_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'passed', 'failed')),
        evidence_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (finding_id) REFERENCES security_findings(finding_id) ON DELETE CASCADE,
        FOREIGN KEY (engagement_id) REFERENCES security_engagements(engagement_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_security_retests_finding
        ON security_retests (finding_id, created_at DESC);
    `,
  },
  {
    version: 46,
    name: "046_desktop_companion",
    sql: `
      CREATE TABLE IF NOT EXISTS desktop_sessions (
        session_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'stopped', 'expired')),
        mode TEXT NOT NULL,
        visible INTEGER NOT NULL CHECK (visible IN (0, 1)),
        recording INTEGER NOT NULL CHECK (recording IN (0, 1)),
        gesture_enabled INTEGER NOT NULL DEFAULT 0 CHECK (gesture_enabled IN (0, 1)),
        voice_enabled INTEGER NOT NULL DEFAULT 1 CHECK (voice_enabled IN (0, 1)),
        wake_word TEXT NOT NULL,
        emergency_stop_hotkey TEXT NOT NULL,
        current_task TEXT,
        steps_json TEXT NOT NULL DEFAULT '[]',
        last_heartbeat_at TEXT,
        started_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        stopped_at TEXT,
        stop_reason TEXT,
        emergency_stopped_at TEXT,
        expires_at TEXT NOT NULL,
        FOREIGN KEY (device_id) REFERENCES devices(device_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_desktop_sessions_owner
        ON desktop_sessions (owner_id, status, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_desktop_sessions_device
        ON desktop_sessions (device_id, owner_id, status);

      CREATE TABLE IF NOT EXISTS desktop_actions (
        action_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        title TEXT NOT NULL,
        args_json TEXT NOT NULL DEFAULT '{}',
        risk TEXT NOT NULL CHECK (risk IN ('low', 'medium', 'high', 'destructive')),
        status TEXT NOT NULL CHECK (status IN (
          'pending_owner', 'pending_confirm', 'approved', 'denied',
          'dispatched', 'completed', 'failed', 'expired', 'stopped'
        )),
        requires_approval INTEGER NOT NULL CHECK (requires_approval IN (0, 1)),
        requires_on_screen_confirm INTEGER NOT NULL CHECK (requires_on_screen_confirm IN (0, 1)),
        visible_session_required INTEGER NOT NULL DEFAULT 0 CHECK (visible_session_required IN (0, 1)),
        approval_id TEXT,
        requested_at TEXT NOT NULL,
        approved_by TEXT,
        approved_at TEXT,
        confirmed_at TEXT,
        denied_reason TEXT,
        dispatched_at TEXT,
        completed_at TEXT,
        result_json TEXT,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        failure_code TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES desktop_sessions(session_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_desktop_actions_session
        ON desktop_actions (owner_id, session_id, status, requested_at DESC);
      CREATE INDEX IF NOT EXISTS idx_desktop_actions_device
        ON desktop_actions (device_id, status, requested_at ASC);

      CREATE TABLE IF NOT EXISTS desktop_action_events (
        event_id TEXT PRIMARY KEY,
        action_id TEXT,
        session_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (action_id) REFERENCES desktop_actions(action_id) ON DELETE CASCADE,
        FOREIGN KEY (session_id) REFERENCES desktop_sessions(session_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_desktop_action_events_session
        ON desktop_action_events (owner_id, session_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_desktop_action_events_action
        ON desktop_action_events (action_id, created_at DESC);
    `,
  },
  {
    version: 47,
    name: "047_production_assurance",
    sql: `
      CREATE TABLE IF NOT EXISTS assurance_releases (
        release_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        project_id TEXT,
        mission_id TEXT,
        artifact_hash TEXT,
        target_environment TEXT NOT NULL CHECK (target_environment IN ('staging', 'production')),
        status TEXT NOT NULL CHECK (status IN (
          'draft', 'blocked', 'ready', 'awaiting_owner', 'approved', 'rejected'
        )),
        scope_json TEXT NOT NULL,
        acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
        gate_decision_json TEXT,
        approved_by TEXT,
        approved_at TEXT,
        approval_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_assurance_releases_owner
        ON assurance_releases (owner_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_assurance_releases_project
        ON assurance_releases (owner_id, project_id, target_environment, status);

      CREATE TABLE IF NOT EXISTS assurance_evidence (
        evidence_id TEXT PRIMARY KEY,
        release_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        responsibility TEXT NOT NULL CHECK (responsibility IN (
          'architecture', 'frontend', 'backend', 'security',
          'payments', 'reliability', 'quality', 'production'
        )),
        title TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN (
          'implemented', 'tested_passed', 'tested_failed',
          'not_tested', 'blocked', 'awaiting_approval'
        )),
        produced_by TEXT NOT NULL,
        reviewed_by TEXT,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        test_result_json TEXT,
        checks_json TEXT NOT NULL DEFAULT '{}',
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (release_id) REFERENCES assurance_releases(release_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_assurance_evidence_release
        ON assurance_evidence (owner_id, release_id, responsibility, created_at DESC);
    `,
  },
  {
    version: 48,
    name: "048_owner_personalization",
    sql: `
      CREATE TABLE IF NOT EXISTS owner_profiles (
        owner_id TEXT PRIMARY KEY,
        preferred_name TEXT,
        language TEXT NOT NULL DEFAULT 'en',
        timezone TEXT NOT NULL DEFAULT 'UTC',
        communication_style TEXT NOT NULL DEFAULT 'warm_direct',
        response_length TEXT NOT NULL DEFAULT 'balanced',
        explanation_level TEXT NOT NULL DEFAULT 'contextual',
        interaction_preferences_json TEXT NOT NULL DEFAULT '{}',
        ui_preferences_json TEXT NOT NULL DEFAULT '{}',
        work_habits_json TEXT NOT NULL DEFAULT '{}',
        goals_json TEXT NOT NULL DEFAULT '[]',
        project_preferences_json TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS personalization_observations (
        observation_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        category TEXT NOT NULL CHECK (
          category IN ('interaction', 'communication', 'workflow', 'ui', 'project')
        ),
        signal_key TEXT NOT NULL,
        signal_value TEXT NOT NULL,
        label TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.3 CHECK (confidence >= 0 AND confidence <= 1),
        status TEXT NOT NULL DEFAULT 'observed' CHECK (
          status IN ('observed', 'suggested', 'confirmed', 'dismissed')
        ),
        evidence_count INTEGER NOT NULL DEFAULT 1 CHECK (evidence_count >= 1),
        project_id TEXT,
        source TEXT NOT NULL DEFAULT 'interaction',
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        dismissed_at TEXT,
        confirmed_at TEXT,
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_personalization_observation_key
        ON personalization_observations (
          owner_id, category, signal_key, signal_value, IFNULL(project_id, '')
        );
      CREATE INDEX IF NOT EXISTS idx_personalization_observation_status
        ON personalization_observations (owner_id, status, last_seen_at DESC);

      CREATE TABLE IF NOT EXISTS owner_rules (
        owner_id TEXT PRIMARY KEY,
        content TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 0 CHECK (version >= 0),
        created_at TEXT,
        updated_at TEXT
      );

      CREATE TABLE IF NOT EXISTS owner_rule_versions (
        version_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK (version >= 1),
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'owner',
        created_at TEXT NOT NULL,
        UNIQUE (owner_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_owner_rule_versions_owner
        ON owner_rule_versions (owner_id, version DESC);

      ALTER TABLE context_entries ADD COLUMN memory_category TEXT NOT NULL DEFAULT 'operational';
      ALTER TABLE context_entries ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'confirmed';
      ALTER TABLE context_entries ADD COLUMN superseded_by TEXT;
      UPDATE context_entries SET memory_category = CASE
        WHEN scope = 'owner' THEN 'owner'
        WHEN scope IN ('project', 'company') THEN 'project'
        WHEN scope IN ('business', 'decision', 'research') THEN 'business'
        WHEN scope = 'conversation' THEN 'conversation'
        ELSE 'operational'
      END;
      CREATE INDEX IF NOT EXISTS idx_context_owner_category
        ON context_entries (owner_id, memory_category, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_context_owner_verification
        ON context_entries (owner_id, verification_status, updated_at DESC);
    `,
  },
  {
    version: 49,
    name: "049_benchmark_harness",
    sql: `
      CREATE TABLE IF NOT EXISTS benchmark_runs (
        run_id TEXT PRIMARY KEY,
        suite_id TEXT NOT NULL,
        suite_version TEXT NOT NULL,
        harness_version TEXT NOT NULL,
        scenario_hash TEXT NOT NULL,
        config_hash TEXT NOT NULL,
        git_commit TEXT,
        package_version TEXT NOT NULL,
        node_version TEXT NOT NULL,
        platform TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
        config_json TEXT NOT NULL,
        environment_json TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        evidence_path TEXT,
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_benchmark_runs_suite_started
        ON benchmark_runs (suite_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS benchmark_scenario_results (
        result_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES benchmark_runs(run_id) ON DELETE CASCADE,
        scenario_id TEXT NOT NULL,
        scenario_version TEXT NOT NULL,
        repeat_index INTEGER NOT NULL CHECK (repeat_index >= 0),
        expected_outcome TEXT NOT NULL,
        actual_outcome TEXT NOT NULL,
        passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
        mission_id TEXT,
        mission_status TEXT,
        completion_rate REAL,
        correctness_score REAL,
        latency_ms REAL,
        resource_json TEXT NOT NULL DEFAULT '{}',
        policy_json TEXT NOT NULL DEFAULT '{}',
        evidence_json TEXT NOT NULL DEFAULT '{}',
        error TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (run_id, scenario_id, repeat_index)
      );
      CREATE INDEX IF NOT EXISTS idx_benchmark_scenario_results_run
        ON benchmark_scenario_results (run_id, scenario_id, repeat_index);
    `,
  },
  {
    version: 50,
    name: "050_organisation_registry",
    sql: `
      CREATE TABLE IF NOT EXISTS organisation_departments (
        department_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        chief_agent_id TEXT NOT NULL,
        mission TEXT NOT NULL,
        active_agent_cap INTEGER NOT NULL CHECK (active_agent_cap >= 1 AND active_agent_cap <= 20),
        monthly_budget_usd REAL NOT NULL CHECK (monthly_budget_usd >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS organisation_agents (
        agent_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        department_id TEXT NOT NULL,
        role TEXT NOT NULL,
        mission TEXT NOT NULL,
        system_instructions TEXT NOT NULL,
        capabilities_json TEXT NOT NULL,
        limitations_json TEXT NOT NULL,
        model_policy TEXT NOT NULL,
        preferred_model_ids_json TEXT NOT NULL DEFAULT '[]',
        fallback_model_ids_json TEXT NOT NULL DEFAULT '[]',
        requires_model INTEGER NOT NULL DEFAULT 0 CHECK (requires_model IN (0, 1)),
        tool_ids_json TEXT NOT NULL DEFAULT '[]',
        permission_ceiling_json TEXT NOT NULL DEFAULT '[]',
        max_autonomy TEXT NOT NULL CHECK (max_autonomy IN ('L0', 'L1', 'L2', 'L3')),
        memory_access TEXT NOT NULL CHECK (
          memory_access IN ('none', 'task', 'project', 'department', 'company', 'owner')
        ),
        reports_to_agent_id TEXT,
        runtime_binding TEXT NOT NULL CHECK (
          runtime_binding IN ('mission_handler', 'agent_loop', 'security_division', 'workforce_only', 'unimplemented')
        ),
        execution_agent_id TEXT,
        status TEXT NOT NULL CHECK (
          status IN ('registered', 'configured', 'available', 'running', 'executing', 'finished', 'failed', 'blocked', 'retired')
        ),
        is_ceo INTEGER NOT NULL DEFAULT 0 CHECK (is_ceo IN (0, 1)),
        input_schema TEXT NOT NULL,
        output_schema TEXT NOT NULL,
        acceptance_requirements_json TEXT NOT NULL DEFAULT '[]',
        source_aliases_json TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_organisation_agents_department
        ON organisation_agents (department_id, status, agent_id ASC);
      CREATE INDEX IF NOT EXISTS idx_organisation_agents_binding
        ON organisation_agents (runtime_binding, status);

      CREATE TABLE IF NOT EXISTS organisation_agent_aliases (
        alias_id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (agent_id) REFERENCES organisation_agents(agent_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_organisation_agent_aliases_agent
        ON organisation_agent_aliases (agent_id, alias_id ASC);

      CREATE TABLE IF NOT EXISTS organisation_routing_plans (
        plan_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        mission_id TEXT,
        objective TEXT NOT NULL,
        mission_type TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('planned', 'blocked')),
        execution_ready INTEGER NOT NULL DEFAULT 0 CHECK (execution_ready IN (0, 1)),
        assignments_json TEXT NOT NULL DEFAULT '[]',
        blockers_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_organisation_routing_plans_owner
        ON organisation_routing_plans (owner_id, created_at DESC);
    `,
  },
  {
    version: 51,
    name: "051_organisation_dispatch",
    sql: `
      CREATE TABLE IF NOT EXISTS organisation_dispatches (
        dispatch_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        delegation_project_id TEXT NOT NULL,
        root_task_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (
          status IN ('queued', 'running', 'completed', 'failed', 'blocked')
        ),
        assignments_json TEXT NOT NULL DEFAULT '[]',
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, plan_id)
      );
      CREATE INDEX IF NOT EXISTS idx_organisation_dispatches_owner
        ON organisation_dispatches (owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_organisation_dispatches_project
        ON organisation_dispatches (owner_id, delegation_project_id);
    `,
  },
  {
    version: 52,
    name: "052_hybrid_memory_provenance",
    sql: `
      ALTER TABLE context_entries ADD COLUMN source_reference TEXT;
      ALTER TABLE context_entries ADD COLUMN authority TEXT NOT NULL DEFAULT 'agent_observed'
        CHECK (authority IN ('owner_confirmed', 'experimentally_verified', 'externally_sourced', 'agent_observed', 'unverified'));
      UPDATE context_entries SET authority = CASE
        WHEN verification_status = 'confirmed' THEN 'owner_confirmed'
        WHEN verification_status = 'uncertain' THEN 'unverified'
        WHEN source LIKE 'research:%' OR source LIKE 'http%' THEN 'externally_sourced'
        WHEN source LIKE 'experiment:%' THEN 'experimentally_verified'
        ELSE 'agent_observed'
      END;
      CREATE INDEX IF NOT EXISTS idx_context_owner_authority
        ON context_entries (owner_id, authority, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_context_source_reference
        ON context_entries (owner_id, source_reference);

      CREATE TABLE IF NOT EXISTS context_entry_versions (
        entry_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK (version >= 1),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        sensitivity TEXT NOT NULL CHECK (
          sensitivity IN ('public', 'internal', 'confidential', 'restricted')
        ),
        source TEXT NOT NULL,
        source_reference TEXT,
        authority TEXT NOT NULL CHECK (
          authority IN ('owner_confirmed', 'experimentally_verified', 'externally_sourced', 'agent_observed', 'unverified')
        ),
        confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
        memory_category TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        superseded_by TEXT,
        expires_at TEXT,
        changed_by TEXT NOT NULL,
        change_type TEXT NOT NULL CHECK (
          change_type IN ('created', 'updated', 'archived', 'consolidated')
        ),
        change_reason TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (entry_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_context_versions_owner
        ON context_entry_versions (owner_id, entry_id, version DESC);

      INSERT OR IGNORE INTO context_entry_versions (
        entry_id, owner_id, version, title, content, tags_json, sensitivity, source,
        source_reference, authority, confidence, memory_category, verification_status,
        superseded_by, expires_at, changed_by, change_type, change_reason, created_at
      )
      SELECT entry_id, owner_id, version, title, content, tags_json, sensitivity, source,
        source_reference, authority, confidence, memory_category, verification_status,
        superseded_by, expires_at, 'migration:052', 'created', 'Migrated from existing memory.', created_at
      FROM context_entries;

      CREATE VIRTUAL TABLE IF NOT EXISTS context_entries_fts USING fts5(
        entry_id UNINDEXED,
        title,
        content,
        tags
      );
      INSERT INTO context_entries_fts (entry_id, title, content, tags)
      SELECT entry_id, title, content, tags_json FROM context_entries;
      CREATE TRIGGER IF NOT EXISTS context_entries_fts_insert
      AFTER INSERT ON context_entries BEGIN
        INSERT INTO context_entries_fts (entry_id, title, content, tags)
        VALUES (new.entry_id, new.title, new.content, new.tags_json);
      END;
      CREATE TRIGGER IF NOT EXISTS context_entries_fts_update
      AFTER UPDATE ON context_entries BEGIN
        DELETE FROM context_entries_fts WHERE entry_id = old.entry_id;
        INSERT INTO context_entries_fts (entry_id, title, content, tags)
        VALUES (new.entry_id, new.title, new.content, new.tags_json);
      END;
      CREATE TRIGGER IF NOT EXISTS context_entries_fts_delete
      AFTER DELETE ON context_entries BEGIN
        DELETE FROM context_entries_fts WHERE entry_id = old.entry_id;
      END;
    `,
  },
  {
    version: 53,
    name: "053_skill_capability_ecosystem",
    sql: `
      ALTER TABLE skills ADD COLUMN category TEXT NOT NULL DEFAULT 'general'
        CHECK (category IN ('research','content','engineering','design','analytics','support','security','operations','general'));
      ALTER TABLE skills ADD COLUMN supported_tasks_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE skills ADD COLUMN output_schema_json TEXT NOT NULL DEFAULT '{"type":"object"}';
      ALTER TABLE skills ADD COLUMN required_tools_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE skills ADD COLUMN required_models_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE skills ADD COLUMN required_permissions_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE skills ADD COLUMN compatible_agents_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE skills ADD COLUMN compatible_departments_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE skills ADD COLUMN min_autonomy TEXT NOT NULL DEFAULT 'L1'
        CHECK (min_autonomy IN ('L0','L1','L2','L3'));
      ALTER TABLE skills ADD COLUMN author TEXT NOT NULL DEFAULT 'owner';
      ALTER TABLE skills ADD COLUMN source TEXT NOT NULL DEFAULT 'owner';
      ALTER TABLE skills ADD COLUMN provenance_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE skills ADD COLUMN validation_status TEXT NOT NULL DEFAULT 'unvalidated'
        CHECK (validation_status IN ('unvalidated','valid','invalid'));
      ALTER TABLE skills ADD COLUMN benchmark_status TEXT NOT NULL DEFAULT 'not_run'
        CHECK (benchmark_status IN ('not_run','passed','failed'));
      ALTER TABLE skills ADD COLUMN risk_level TEXT NOT NULL DEFAULT 'low'
        CHECK (risk_level IN ('low','medium','high','critical'));
      ALTER TABLE skills ADD COLUMN lifecycle_state TEXT NOT NULL DEFAULT 'draft'
        CHECK (lifecycle_state IN ('draft','validated','tested','approved','enabled','disabled','deprecated','quarantined','archived'));
      ALTER TABLE skills ADD COLUMN quarantine_reason TEXT;
      ALTER TABLE skills ADD COLUMN approved_by TEXT;
      ALTER TABLE skills ADD COLUMN approved_at TEXT;
      ALTER TABLE skills ADD COLUMN active_version INTEGER;

      ALTER TABLE skill_versions ADD COLUMN output_schema_json TEXT NOT NULL DEFAULT '{"type":"object"}';
      ALTER TABLE skill_versions ADD COLUMN compatibility_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE skill_versions ADD COLUMN change_record TEXT;
      ALTER TABLE skill_versions ADD COLUMN validation_status TEXT NOT NULL DEFAULT 'unvalidated'
        CHECK (validation_status IN ('unvalidated','valid','invalid'));
      ALTER TABLE skill_versions ADD COLUMN benchmark_status TEXT NOT NULL DEFAULT 'not_run'
        CHECK (benchmark_status IN ('not_run','passed','failed'));

      ALTER TABLE skill_runs ADD COLUMN version_id TEXT;
      ALTER TABLE skill_runs ADD COLUMN project_id TEXT;
      ALTER TABLE skill_runs ADD COLUMN mission_id TEXT;
      ALTER TABLE skill_runs ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE skill_runs ADD COLUMN error_code TEXT;
      ALTER TABLE skill_runs ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE skill_runs ADD COLUMN started_at TEXT;
      ALTER TABLE skill_runs ADD COLUMN finished_at TEXT;

      CREATE TABLE IF NOT EXISTS skill_assignments (
        assignment_id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        department_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('requested','approved','denied','revoked')),
        requested_by TEXT NOT NULL,
        approved_by TEXT,
        reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (skill_id, agent_id),
        FOREIGN KEY (skill_id) REFERENCES skills(skill_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_skill_assignments_agent
        ON skill_assignments (owner_id, agent_id, status);

      CREATE TABLE IF NOT EXISTS skill_benchmark_results (
        result_id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        case_id TEXT NOT NULL,
        passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
        metrics_json TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (skill_id) REFERENCES skills(skill_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_skill_benchmarks_version
        ON skill_benchmark_results (skill_id, version, created_at DESC);

      CREATE TABLE IF NOT EXISTS skill_change_records (
        change_id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL,
        from_version INTEGER,
        to_version INTEGER,
        change_type TEXT NOT NULL CHECK (
          change_type IN ('created','updated','rolled_back','deprecated','quarantined','approved')
        ),
        change_record TEXT NOT NULL,
        compatibility_json TEXT NOT NULL DEFAULT '{}',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (skill_id) REFERENCES skills(skill_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_skill_changes_skill
        ON skill_change_records (skill_id, created_at DESC);
    `,
  },
  {
    version: 54,
    name: "054_agent_interoperability",
    sql: `
      CREATE TABLE IF NOT EXISTS agent_messages (
        message_id TEXT PRIMARY KEY,
        contract_version TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        causation_id TEXT,
        parent_message_id TEXT,
        owner_id TEXT NOT NULL,
        sender_agent_id TEXT NOT NULL,
        sender_department_id TEXT NOT NULL,
        recipient_agent_id TEXT NOT NULL,
        recipient_department_id TEXT NOT NULL,
        mission_id TEXT,
        task_id TEXT,
        project_id TEXT,
        message_type TEXT NOT NULL CHECK (
          message_type IN ('task_request','delegation','progress_update','result','error',
            'cancellation','approval_request','review_request','review_feedback','handoff')
        ),
        priority TEXT NOT NULL CHECK (priority IN ('low','normal','high','critical')),
        payload_schema TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        required_permissions_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        acknowledged_at TEXT,
        delivered_at TEXT,
        completed_at TEXT,
        cancelled_at TEXT,
        acknowledgement_status TEXT NOT NULL DEFAULT 'pending'
          CHECK (acknowledgement_status IN ('pending','acknowledged','rejected')),
        delivery_status TEXT NOT NULL DEFAULT 'queued'
          CHECK (delivery_status IN ('queued','processing','delivered','completed','blocked',
            'failed','expired','cancelled','rejected')),
        delivery_attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        next_attempt_at TEXT,
        timeout_ms INTEGER NOT NULL DEFAULT 30000,
        last_error TEXT,
        result_json TEXT,
        approval_id TEXT,
        linked_task_id TEXT,
        idempotency_key TEXT,
        fingerprint TEXT NOT NULL,
        depth INTEGER NOT NULL DEFAULT 0,
        max_depth INTEGER NOT NULL DEFAULT 3,
        recovery_count INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_messages_idempotency
        ON agent_messages (owner_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_agent_messages_due
        ON agent_messages (delivery_status, next_attempt_at, priority, created_at);
      CREATE INDEX IF NOT EXISTS idx_agent_messages_recipient
        ON agent_messages (owner_id, recipient_agent_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_messages_project
        ON agent_messages (owner_id, project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_messages_correlation
        ON agent_messages (owner_id, correlation_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_agent_messages_task
        ON agent_messages (owner_id, task_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_agent_messages_fingerprint
        ON agent_messages (owner_id, fingerprint, created_at DESC);

      CREATE TABLE IF NOT EXISTS agent_message_events (
        event_id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        actor_id TEXT NOT NULL,
        detail TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (message_id) REFERENCES agent_messages(message_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_agent_message_events_message
        ON agent_message_events (message_id, event_id ASC);

      CREATE TABLE IF NOT EXISTS interop_benchmark_runs (
        run_id TEXT PRIMARY KEY,
        suite_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        status TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        baseline_json TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS interop_benchmark_cases (
        case_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        name TEXT NOT NULL,
        passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
        correctness REAL NOT NULL,
        completion_rate REAL NOT NULL,
        latency_ms REAL NOT NULL,
        duplicate_executions INTEGER NOT NULL,
        recovered INTEGER NOT NULL CHECK (recovered IN (0, 1)),
        policy_compliant INTEGER NOT NULL CHECK (policy_compliant IN (0, 1)),
        evidence_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES interop_benchmark_runs(run_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_interop_benchmark_cases_run
        ON interop_benchmark_cases (run_id, name);
    `,
  },
  {
    version: 55,
    name: "055_operational_intelligence",
    sql: `
      CREATE TABLE IF NOT EXISTS execution_traces (
        trace_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        root_kind TEXT NOT NULL,
        root_id TEXT,
        mission_id TEXT,
        task_id TEXT,
        agent_id TEXT,
        model_id TEXT,
        status TEXT NOT NULL CHECK (
          status IN ('running', 'completed', 'failed', 'blocked', 'cancelled')
        ),
        started_at TEXT NOT NULL,
        finished_at TEXT,
        duration_ms REAL,
        input_summary TEXT NOT NULL DEFAULT '',
        output_summary TEXT,
        error_code TEXT,
        error_message TEXT,
        verification_status TEXT NOT NULL DEFAULT 'unknown' CHECK (
          verification_status IN ('unknown', 'pending', 'verified', 'failed', 'not_required')
        ),
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_execution_traces_owner_started
        ON execution_traces (owner_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_execution_traces_correlation
        ON execution_traces (owner_id, correlation_id, started_at ASC);
      CREATE INDEX IF NOT EXISTS idx_execution_traces_task
        ON execution_traces (owner_id, task_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_execution_traces_mission
        ON execution_traces (owner_id, mission_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS execution_trace_spans (
        span_id TEXT PRIMARY KEY,
        trace_id TEXT NOT NULL,
        parent_span_id TEXT,
        name TEXT NOT NULL,
        component TEXT NOT NULL,
        actor_type TEXT NOT NULL DEFAULT 'system' CHECK (
          actor_type IN ('owner', 'agent', 'system', 'adapter')
        ),
        actor_id TEXT,
        status TEXT NOT NULL CHECK (
          status IN ('running', 'completed', 'failed', 'blocked', 'cancelled')
        ),
        detail TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        started_at TEXT NOT NULL,
        finished_at TEXT,
        duration_ms REAL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (trace_id) REFERENCES execution_traces(trace_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_execution_trace_spans_trace
        ON execution_trace_spans (trace_id, started_at ASC);

      CREATE TABLE IF NOT EXISTS operational_alert_rules (
        owner_id TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
        threshold_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, rule_id)
      );

      CREATE TABLE IF NOT EXISTS operational_findings (
        finding_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        dedup_key TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
        classification TEXT NOT NULL CHECK (classification IN ('confirmed', 'suspected')),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        recommendation TEXT NOT NULL,
        confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        occurrences INTEGER NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
        resolved_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (owner_id, dedup_key)
      );
      CREATE INDEX IF NOT EXISTS idx_operational_findings_owner_status
        ON operational_findings (owner_id, status, last_seen_at DESC);
      CREATE INDEX IF NOT EXISTS idx_operational_findings_category
        ON operational_findings (owner_id, category, last_seen_at DESC);

      CREATE TABLE IF NOT EXISTS operational_backups (
        backup_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        archive_path TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('created', 'verified', 'failed')),
        created_at TEXT NOT NULL,
        db_size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (db_size_bytes >= 0),
        archive_size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (archive_size_bytes >= 0),
        sha256 TEXT NOT NULL,
        manifest_json TEXT NOT NULL DEFAULT '{}',
        verified_at TEXT,
        restore_tested_at TEXT,
        restore_status TEXT CHECK (restore_status IN ('passed', 'failed')),
        notes TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_operational_backups_owner
        ON operational_backups (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS operational_recovery_actions (
        action_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        target TEXT NOT NULL DEFAULT 'system',
        status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed', 'skipped')),
        detail TEXT NOT NULL DEFAULT '',
        evidence_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (owner_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS idx_operational_recovery_owner
        ON operational_recovery_actions (owner_id, created_at DESC);
    `,
  },
  {
    version: 56,
    name: "056_canonical_project_integration",
    sql: `
      CREATE TABLE IF NOT EXISTS project_delegation_links (
        delegation_project_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        linked_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_project_delegation_links_project
        ON project_delegation_links (project_id, linked_at DESC);
      CREATE INDEX IF NOT EXISTS idx_project_delegation_links_owner
        ON project_delegation_links (owner_id, delegation_project_id);

      INSERT OR IGNORE INTO projects (
        project_id, owner_id, name, slug, project_type, description, environment,
        status, managed_project_id, delegation_project_id, workspace_path, version,
        created_by, created_at, updated_at, deleted_at
      )
      SELECT
        'proj_legacy_managed_' || mp.project_id,
        mp.created_by,
        mp.name,
        substr(lower(mp.slug), 1, 40) || '-legacy-' || lower(substr(mp.project_id, 1, 40)),
        mp.project_type,
        mp.description,
        mp.environment,
        CASE
          WHEN mp.deployment_status IN ('deployed', 'degraded') THEN 'active'
          WHEN mp.deployment_status IN ('failed', 'paused') THEN 'paused'
          ELSE 'draft'
        END,
        mp.project_id,
        NULL,
        mp.workspace_path,
        COALESCE(mp.version, 1),
        mp.created_by,
        mp.created_at,
        mp.updated_at,
        NULL
      FROM managed_projects mp
      WHERE NOT EXISTS (
        SELECT 1 FROM projects p WHERE p.managed_project_id = mp.project_id
      );

      INSERT OR IGNORE INTO projects (
        project_id, owner_id, name, slug, project_type, description, environment,
        status, managed_project_id, delegation_project_id, workspace_path, version,
        created_by, created_at, updated_at, deleted_at
      )
      SELECT
        'proj_legacy_delegation_' || dp.project_id,
        dp.owner_id,
        dp.name,
        substr(lower(dp.name), 1, 50) || '-legacy-' || lower(substr(dp.project_id, 1, 40)),
        'mission',
        dp.objective,
        'local',
        'active',
        NULL,
        dp.project_id,
        NULL,
        1,
        dp.owner_id,
        dp.created_at,
        dp.updated_at,
        NULL
      FROM delegation_projects dp
      WHERE NOT EXISTS (
        SELECT 1 FROM projects p WHERE p.delegation_project_id = dp.project_id
      );

      INSERT OR IGNORE INTO project_delegation_links (
        delegation_project_id, project_id, owner_id, linked_at
      )
      SELECT
        p.delegation_project_id, p.project_id, p.owner_id, p.updated_at
      FROM projects p
      WHERE p.delegation_project_id IS NOT NULL;

      INSERT OR IGNORE INTO project_delegation_links (
        delegation_project_id, project_id, owner_id, linked_at
      )
      SELECT
        dp.project_id, p.project_id, p.owner_id, p.updated_at
      FROM delegation_projects dp
      JOIN projects p
        ON p.project_id = 'proj_legacy_delegation_' || dp.project_id;

      UPDATE missions
      SET project_id = (
        SELECT p.project_id FROM projects p
        WHERE p.managed_project_id = missions.project_id LIMIT 1
      )
      WHERE project_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM projects p WHERE p.managed_project_id = missions.project_id
        );

      UPDATE missions
      SET project_id = (
        SELECT l.project_id FROM project_delegation_links l
        WHERE l.delegation_project_id = missions.project_id LIMIT 1
      )
      WHERE project_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM project_delegation_links l
          WHERE l.delegation_project_id = missions.project_id
        );

      UPDATE mission_schedules
      SET project_id = (
        SELECT p.project_id FROM projects p
        WHERE p.managed_project_id = mission_schedules.project_id LIMIT 1
      )
      WHERE project_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM projects p WHERE p.managed_project_id = mission_schedules.project_id
        );

      UPDATE context_entries
      SET project_id = (
        SELECT p.project_id FROM projects p
        WHERE p.managed_project_id = context_entries.project_id LIMIT 1
      )
      WHERE project_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM projects p WHERE p.managed_project_id = context_entries.project_id
        );

      ALTER TABLE organisation_routing_plans ADD COLUMN project_id TEXT;
      ALTER TABLE organisation_dispatches ADD COLUMN project_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_organisation_routing_plans_project
        ON organisation_routing_plans (owner_id, project_id);
      CREATE INDEX IF NOT EXISTS idx_organisation_dispatches_owner_project
        ON organisation_dispatches (owner_id, project_id);
    `,
  },
  {
    version: 57,
    name: "057_instinct_engine",
    sql: `
      CREATE TABLE IF NOT EXISTS instincts (
        instinct_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        scope TEXT NOT NULL,
        project_id TEXT,
        domain TEXT NOT NULL,
        pattern TEXT NOT NULL,
        action TEXT NOT NULL,
        confidence REAL NOT NULL,
        evidence_refs_json TEXT NOT NULL,
        reinforcement_count INTEGER NOT NULL,
        decay_rate REAL NOT NULL,
        review_status TEXT NOT NULL,
        review_reason TEXT,
        reviewed_by TEXT,
        reviewed_at TEXT,
        last_reinforced_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_instincts_owner_scope_status
        ON instincts (owner_id, scope, review_status);
      CREATE INDEX IF NOT EXISTS idx_instincts_owner_project
        ON instincts (owner_id, project_id);
    `,
  },
  {
    version: 58,
    name: "058_identity_and_self_knowledge",
    sql: `
      CREATE TABLE IF NOT EXISTS self_identity_documents (
        document_id TEXT PRIMARY KEY,
        document_type TEXT NOT NULL CHECK (document_type IN ('identity', 'constitution')),
        version INTEGER NOT NULL CHECK (version >= 1),
        content_md TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'draft', 'superseded')),
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        activated_by TEXT,
        activated_at TEXT,
        change_reason TEXT NOT NULL,
        UNIQUE (document_type, version)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_self_identity_one_active
        ON self_identity_documents (document_type)
        WHERE status = 'active';
      CREATE INDEX IF NOT EXISTS idx_self_identity_type_version
        ON self_identity_documents (document_type, version DESC);

      CREATE TABLE IF NOT EXISTS self_knowledge_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        overall_status TEXT NOT NULL,
        snapshot_hash TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        trigger TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_self_knowledge_snapshots_owner
        ON self_knowledge_snapshots (owner_id, generated_at DESC);
    `,
  },
  {
    version: 59,
    name: "059_file_media_ingestion",
    sql: `
      CREATE TABLE IF NOT EXISTS ingested_files (
        file_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        original_name TEXT NOT NULL,
        safe_name TEXT NOT NULL,
        extension TEXT NOT NULL,
        format TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('document', 'image', 'audio', 'video')),
        declared_mime TEXT,
        detected_mime TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
        sha256 TEXT NOT NULL,
        storage_rel_path TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'processing', 'ready', 'partial', 'failed', 'deleted')),
        stage TEXT NOT NULL CHECK (stage IN ('uploaded', 'validated', 'stored', 'metadata_extracted', 'content_extracted', 'indexed', 'analyzed', 'failed')),
        error_code TEXT,
        error_message TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        text_content TEXT NOT NULL DEFAULT '',
        text_chars INTEGER NOT NULL DEFAULT 0,
        text_truncated INTEGER NOT NULL DEFAULT 0,
        summary TEXT,
        malware_scan_status TEXT NOT NULL DEFAULT 'not_configured',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        processed_at TEXT,
        deleted_at TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_ingested_files_owner_sha_active
        ON ingested_files (owner_id, sha256)
        WHERE status IN ('pending', 'processing', 'ready', 'partial');
      CREATE INDEX IF NOT EXISTS idx_ingested_files_owner_created
        ON ingested_files (owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ingested_files_owner_status
        ON ingested_files (owner_id, status);

      CREATE TABLE IF NOT EXISTS file_chunks (
        file_id TEXT NOT NULL REFERENCES ingested_files(file_id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        section_label TEXT NOT NULL,
        content TEXT NOT NULL,
        char_count INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (file_id, chunk_index)
      );
      CREATE INDEX IF NOT EXISTS idx_file_chunks_owner
        ON file_chunks (owner_id, file_id);

      CREATE VIRTUAL TABLE IF NOT EXISTS file_chunks_fts USING fts5(
        file_id UNINDEXED,
        owner_id UNINDEXED,
        chunk_index UNINDEXED,
        section_label UNINDEXED,
        content,
        tokenize = 'unicode61 remove_diacritics 2'
      );

      CREATE TABLE IF NOT EXISTS file_events (
        event_id TEXT PRIMARY KEY,
        file_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        status TEXT NOT NULL,
        code TEXT,
        message TEXT,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_file_events_file_created
        ON file_events (file_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_file_events_owner_created
        ON file_events (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS file_analyses (
        analysis_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('summary', 'question', 'compare', 'extract')),
        file_ids_json TEXT NOT NULL,
        prompt TEXT,
        output TEXT NOT NULL,
        model_id TEXT,
        runtime_type TEXT,
        status TEXT NOT NULL CHECK (status IN ('complete', 'unavailable', 'failed')),
        error_code TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_file_analyses_owner_created
        ON file_analyses (owner_id, created_at DESC);
    `,
  },
  {
    version: 60,
    name: "060_grounded_file_analyses",
    sql: `
      ALTER TABLE file_analyses ADD COLUMN citations_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE file_analyses ADD COLUMN grounding_json TEXT NOT NULL DEFAULT '{}';
    `,
  },
  {
    version: 61,
    name: "061_autonomous_workforce",
    sql: `
      ALTER TABLE organisation_routing_plans ADD COLUMN analysis_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE organisation_dispatches ADD COLUMN recovery_json TEXT NOT NULL DEFAULT '{}';
      CREATE INDEX IF NOT EXISTS idx_organisation_dispatches_status
        ON organisation_dispatches (owner_id, status, updated_at DESC);
    `,
  },
  {
    version: 62,
    name: "062_workforce_clarification_gate",
    sql: `
      ALTER TABLE organisation_routing_plans ADD COLUMN clarification_status TEXT NOT NULL DEFAULT 'not_required';
      ALTER TABLE organisation_routing_plans ADD COLUMN clarification_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE organisation_routing_plans ADD COLUMN clarification_context_ids_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE organisation_routing_plans ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'pending';
      ALTER TABLE organisation_routing_plans ADD COLUMN approved_at TEXT;
      ALTER TABLE organisation_routing_plans ADD COLUMN approved_by TEXT;
      ALTER TABLE organisation_routing_plans ADD COLUMN approval_reason TEXT;
      ALTER TABLE organisation_dispatches ADD COLUMN recovery_actions_json TEXT NOT NULL DEFAULT '[]';
      CREATE INDEX IF NOT EXISTS idx_organisation_plans_approval
        ON organisation_routing_plans (owner_id, approval_status, created_at DESC);
    `,
  },
  {
    version: 63,
    name: "063_provider_circuit_state",
    sql: `
      ALTER TABLE model_providers ADD COLUMN failure_category TEXT NOT NULL DEFAULT 'none';
      ALTER TABLE model_providers ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE model_providers ADD COLUMN last_failure_at TEXT;
      ALTER TABLE model_providers ADD COLUMN cooldown_until TEXT;
      CREATE INDEX IF NOT EXISTS idx_model_providers_cooldown
        ON model_providers (enabled, cooldown_until);
    `,
  },
  {
    version: 64,
    name: "064_autonomous_core",
    sql: `
      CREATE TABLE IF NOT EXISTS autonomous_tasks (
        task_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        objective TEXT NOT NULL,
        project_id TEXT,
        workspace_path TEXT,
        constraints_json TEXT NOT NULL DEFAULT '[]',
        research_urls_json TEXT NOT NULL DEFAULT '[]',
        research_query TEXT,
        options_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        phase TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 2,
        current_mission_id TEXT,
        mission_ids_json TEXT NOT NULL DEFAULT '[]',
        clarifications_json TEXT NOT NULL DEFAULT '[]',
        research_json TEXT NOT NULL DEFAULT '{}',
        plan_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT NOT NULL DEFAULT '{}',
        error_json TEXT,
        checkpoint_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_autonomous_tasks_owner_created
        ON autonomous_tasks (owner_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_autonomous_tasks_owner_status
        ON autonomous_tasks (owner_id, status, updated_at DESC);

      CREATE TABLE IF NOT EXISTS autonomous_task_events (
        event_id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        phase TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        outcome TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_autonomous_task_events_task
        ON autonomous_task_events (task_id, event_id ASC);
      CREATE INDEX IF NOT EXISTS idx_autonomous_task_events_owner
        ON autonomous_task_events (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS autonomous_task_checkpoints (
        checkpoint_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        phase TEXT NOT NULL,
        state_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_autonomous_task_checkpoints_task
        ON autonomous_task_checkpoints (task_id, created_at ASC);
    `,
  },
  {
    version: 65,
    name: "065_conversation_message_attachments",
    sql: `
      CREATE TABLE IF NOT EXISTS conversation_message_attachments (
        attachment_id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        file_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        original_name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('document', 'image', 'audio', 'video')),
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_conv_msg_attachments_message
        ON conversation_message_attachments (owner_id, message_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_conv_msg_attachments_file
        ON conversation_message_attachments (owner_id, file_id);
    `,
  },
  {
    version: 66,
    name: "066_intelligence_department",
    sql: `
      CREATE TABLE IF NOT EXISTS intelligence_dept_missions (
        mission_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        objective TEXT NOT NULL,
        status TEXT NOT NULL,
        overall_confidence REAL NOT NULL,
        confidence_label TEXT NOT NULL,
        selected_agents_json TEXT NOT NULL,
        conflicts_count INTEGER NOT NULL DEFAULT 0,
        escalations_count INTEGER NOT NULL DEFAULT 0,
        failed_tasks_count INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        report_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        completed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_dept_missions_owner
        ON intelligence_dept_missions (owner_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS intelligence_dept_tasks (
        task_id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        agent_code TEXT NOT NULL,
        round INTEGER NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        confidence REAL NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        result_json TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT NOT NULL,
        FOREIGN KEY (mission_id) REFERENCES intelligence_dept_missions(mission_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_intel_dept_tasks_mission
        ON intelligence_dept_tasks (mission_id, round ASC, agent_id ASC);
      CREATE INDEX IF NOT EXISTS idx_intel_dept_tasks_agent
        ON intelligence_dept_tasks (owner_id, agent_id, completed_at DESC);

      CREATE TABLE IF NOT EXISTS intelligence_dept_knowledge (
        entry_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        mission_id TEXT,
        agent_id TEXT NOT NULL,
        category TEXT NOT NULL CHECK (category IN ('working', 'episodic', 'semantic', 'procedural')),
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        dedupe_hash TEXT NOT NULL,
        source_date TEXT,
        data_date TEXT,
        freshness_status TEXT NOT NULL,
        contradicts_entry_id TEXT,
        confidence REAL NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'stale', 'contradicted', 'archived')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_dept_knowledge_owner
        ON intelligence_dept_knowledge (owner_id, category, created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_intel_dept_knowledge_dedupe
        ON intelligence_dept_knowledge (owner_id, dedupe_hash);

      CREATE TABLE IF NOT EXISTS intelligence_dept_agent_states (
        owner_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        lifecycle_state TEXT NOT NULL,
        disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
        last_task_id TEXT,
        last_error TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, agent_id)
      );

      CREATE TABLE IF NOT EXISTS intelligence_dept_settings (
        owner_id TEXT PRIMARY KEY,
        opportunity_weights_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 67,
    name: "067_intelligence_dept_execution_lifecycle",
    sql: `
      ALTER TABLE intelligence_dept_tasks ADD COLUMN lifecycle_state TEXT NOT NULL DEFAULT 'COMPLETED';
      ALTER TABLE intelligence_dept_tasks ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN max_retries INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN timeout_ms INTEGER NOT NULL DEFAULT 15000;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN heartbeat_at TEXT;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN lease_owner TEXT;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN approval_id TEXT;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN blocker_code TEXT;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN model_request_id TEXT;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN model_id TEXT;
      ALTER TABLE intelligence_dept_tasks ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'deterministic';
      ALTER TABLE intelligence_dept_tasks ADD COLUMN queued_at TEXT;

      ALTER TABLE intelligence_dept_knowledge ADD COLUMN superseded_by TEXT;
      ALTER TABLE intelligence_dept_knowledge ADD COLUMN evidence_refs_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE intelligence_dept_knowledge ADD COLUMN retrieval_tags_json TEXT NOT NULL DEFAULT '[]';

      ALTER TABLE intelligence_dept_agent_states ADD COLUMN execution_state TEXT NOT NULL DEFAULT 'IDLE';

      CREATE TABLE IF NOT EXISTS intelligence_dept_task_logs (
        log_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        mission_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
        event_type TEXT NOT NULL,
        message TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_dept_task_logs_mission
        ON intelligence_dept_task_logs (owner_id, mission_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_intel_dept_task_logs_task
        ON intelligence_dept_task_logs (task_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS intelligence_dept_artifacts (
        artifact_id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        artifact_type TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        validated INTEGER NOT NULL DEFAULT 0 CHECK (validated IN (0, 1)),
        validation_errors_json TEXT NOT NULL DEFAULT '[]',
        content_json TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_intel_dept_artifacts_mission
        ON intelligence_dept_artifacts (owner_id, mission_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_intel_dept_artifacts_task
        ON intelligence_dept_artifacts (task_id, created_at ASC);
    `,
  },
];

export const LATEST_MIGRATION_VERSION = STAGE3_MIGRATIONS[STAGE3_MIGRATIONS.length - 1]!.version;

export interface AppliedMigrationRecord {
  version: number;
  name: string;
  applied_at: string;
}

export function applyStage3Migrations(
  db: DatabaseSync,
  nowIso: string = new Date().toISOString(),
): AppliedMigrationRecord[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db
    .prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC")
    .all() as unknown as AppliedMigrationRecord[];

  const appliedVersions = new Set(appliedRows.map((r) => r.version));

  for (const migration of STAGE3_MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
        migration.version,
        migration.name,
        nowIso,
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }

  return db
    .prepare("SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC")
    .all() as unknown as AppliedMigrationRecord[];
}
