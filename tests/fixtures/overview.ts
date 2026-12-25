import type { SystemOverviewResponse } from '../../src/types/controlPlane.ts';

export function sampleOverview(): SystemOverviewResponse {
  return {
    ok: true,
    generated_at: '2026-11-20T12:00:00.000Z',
    owner: {
      owner_id: 'owner_primary',
      username: 'ritesh_owner',
      role: 'owner',
      session_id: 'sess_123456',
      expires_at: '2026-11-20T20:00:00.000Z',
      idle_expires_at: '2026-11-20T12:30:00.000Z',
    },
    persistence: {
      engine: 'sqlite',
      migrations_applied: [{ version: 1, name: 'stage3_core_schema', applied_at: '2026-11-20T12:00:00Z' }],
    },
    worker: {
      worker_id: 'worker_1',
      active_leases: 0,
      lifecycle: {
        active_global: 0,
        max_concurrent_global: 2,
        max_concurrent_per_model: 1,
        queued_count: 0,
        max_queue_size: 20,
        open_circuits: [],
      },
      primary_runtime: 'airllm',
      paid_api_fallback_enabled: false,
    },
    counts: {
      tasks_by_status: {
        queued: 1,
        running: 0,
        waiting_for_approval: 1,
        succeeded: 2,
        failed: 0,
        cancelled: 0,
      },
      total_tasks: 4,
      pending_approvals: 1,
      active_schedules: 1,
      total_schedules: 1,
      registered_models: 1,
      verified_enabled_models: 1,
      online_compute_nodes: 1,
      trusted_endpoints: 1,
    },
    action_catalog: [
      {
        action: 'governance:read',
        required_autonomy: 'L0',
        required_scope: 'governance:read',
        owner_exclusive: false,
        allowed_environments: ['local'],
        description: 'Inspect governance and policy state.',
      },
    ],
    trusted_endpoints: [
      {
        endpoint_id: 'airllm_primary_worker',
        runtime_type: 'airllm',
        base_url: 'http://127.0.0.1:8787',
        node_id: 'local_host_airllm',
        enabled: true,
        requires_auth: true,
        auth_token_env_var: 'TEJAURA_AIRLLM_WORKER_TOKEN',
      },
    ],
    secrets_inventory: [
      {
        key: 'TEJAURA_AIRLLM_WORKER_TOKEN',
        source: 'environment',
        scope: 'runtime:airllm',
        present: true,
        updated_at: null,
      },
    ],
    system_governance: {
      system: { name: 'TEJAURA' },
      principles: { localFirst: true },
      governance: {
        humanOwnerControl: true,
        allowAgentSelfPermission: false,
        allowAgentSelfApproval: false,
        failClosedOnPolicyError: true,
        defaultAutonomyLevel: 'L1',
        maxAutonomousLevel: 'L2',
        autonomyLevels: {
          L0: { id: 'observe', description: 'Read-only observation.' },
          L1: { id: 'propose', description: 'Draft proposals only.' },
          L2: { id: 'bounded', description: 'Bounded sandbox execution.' },
          L3: { id: 'supervised', description: 'Owner-approved supervised actions.' },
          L4: { id: 'owner_exclusive', description: 'Owner-exclusive sensitive operations.' },
        },
      },
      approval_gates: {
        productionDeploy: { required: true, autonomyLevel: 'L4', allowAutoApprove: false },
      },
      security: null,
    },
    rbac_roles: {
      owner: ['governance:read', 'governance:write', 'approval:decide'],
      readonly_viewer: ['governance:read'],
    },
    auth_posture: {
      mfa_enrolled_count: 1,
      recovery_codes_remaining: 8,
      active_sessions_count: 1,
      cookie_name: '__Host-tejaura_session',
      same_site: 'Strict',
      http_only: true,
      secure_cookie: true,
      enforce_https_in_deployment: true,
    },
  };
}
