import type { Agent } from '../../contracts/types/index.ts';
import type { AgentExecutionJobRecord } from '../db/store-types.ts';
import type { ContainerSandboxAdapter } from '../../execution/container-sandbox-adapter.ts';
import type {
  SandboxExperimentAdapter,
  SandboxExperimentOutcome,
  SandboxExperimentRunInput,
} from './evolution-experiment-adapter.ts';

function evidenceRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export class ContainerSandboxExperimentAdapter implements SandboxExperimentAdapter {
  private readonly adapter: ContainerSandboxAdapter;

  constructor(options: { adapter: ContainerSandboxAdapter }) {
    this.adapter = options.adapter;
  }

  async run(input: SandboxExperimentRunInput): Promise<SandboxExperimentOutcome> {
    const nowIso = new Date().toISOString();
    const agent: Agent = {
      id: 'evolution_experiment',
      name: 'Evolution Experiment Runner',
      department: 'quality_assurance',
      role: 'Runs isolated baseline and candidate benchmarks.',
      description:
        'Executes owner-supplied benchmark files in the fail-closed container sandbox.',
      status: 'active',
      enabled: true,
      permitted_autonomy_level: 'L2',
      allowed_tool_ids: [],
      preferred_model_ids: [],
      created_at: nowIso,
      schema_version: '1.0.0',
    };
    const job: AgentExecutionJobRecord = {
      job_id: `evoexp_${input.experiment_id}_${input.variant}_${input.case_id}`.replace(
        /[^a-zA-Z0-9_.-]/g,
        '-',
      ),
      task_id: input.experiment_id,
      attempt_id: null,
      origin: 'direct',
      agent_id: agent.id,
      agent_department: agent.department,
      agent_role: agent.role,
      sandbox_provider: this.adapter.providerId,
      isolation_level: this.adapter.isolationLevel,
      status: 'running',
      requested_action: 'agent:test',
      resource_id: input.experiment_id,
      environment: 'sandbox',
      permission_decision: 'allow',
      policy_reason_code: 'EVOLUTION_EXPERIMENT_SANDBOX',
      approval_id: null,
      tool_ids: [],
      declared_scopes: ['exec:run:sandbox', 'fs:write:sandbox'],
      allowed_paths: [],
      network_mode: 'none',
      network_allowlist: [],
      browser_mode: 'disabled',
      input: {
        sandbox_operation: 'run_tests',
        files: input.files,
        test_command: input.test_command,
        test_timeout_ms: input.timeout_ms,
      },
      idempotency_key: null,
      idempotent_action: true,
      retry_count: 0,
      max_retries: 0,
      timeout_ms: input.timeout_ms,
      next_run_at: nowIso,
      result: null,
      error: null,
      created_at: nowIso,
      started_at: nowIso,
      finished_at: null,
      updated_at: nowIso,
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeout_ms + 15_000);
    try {
      const outcome = await this.adapter.execute(
        {
          job,
          agent,
          tools: [],
          workspace_root: '',
          allowed_paths: [],
          network_mode: 'none',
          network_allowlist: [],
          browser_mode: 'disabled',
          browser_allowlist: [],
          correlation_id: `evoexp_${input.experiment_id}`,
        },
        controller.signal,
      );
      if (!outcome.ok) {
        return {
          ok: false,
          exit_code: null,
          duration_ms: 0,
          output: '',
          sandbox_provider: this.adapter.providerId,
          os_isolated: this.adapter.supportsOsIsolation,
          error_code: outcome.error.code,
          error_message: outcome.error.message,
        };
      }
      const evidence = evidenceRecord(outcome.result.test_evidence);
      if (!evidence) {
        return {
          ok: false,
          exit_code: null,
          duration_ms: 0,
          output: '',
          sandbox_provider: this.adapter.providerId,
          os_isolated: this.adapter.supportsOsIsolation,
          error_code: 'SANDBOX_EVIDENCE_MISSING',
          error_message: 'The sandbox did not return test evidence for the benchmark case.',
        };
      }
      return {
        ok: true,
        exit_code:
          typeof evidence.exit_code === 'number' ? evidence.exit_code : null,
        duration_ms:
          typeof evidence.duration_ms === 'number' ? evidence.duration_ms : 0,
        output: typeof evidence.output === 'string' ? evidence.output : '',
        sandbox_provider: this.adapter.providerId,
        os_isolated: this.adapter.supportsOsIsolation,
      };
    } catch (err) {
      return {
        ok: false,
        exit_code: null,
        duration_ms: 0,
        output: '',
        sandbox_provider: this.adapter.providerId,
        os_isolated: this.adapter.supportsOsIsolation,
        error_code: controller.signal.aborted
          ? 'SANDBOX_EXPERIMENT_TIMEOUT'
          : 'SANDBOX_EXPERIMENT_ERROR',
        error_message:
          err instanceof Error ? err.message : 'The sandbox experiment runner failed.',
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
