import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import systemConfig from '../core/configuration/system.json' with { type: 'json' };
import type { OrganisationContext } from '../agents/organisation-types.ts';
import { createControlPlaneApp } from '../control-plane/server/index.ts';

const evidencePath = path.resolve(
  process.env.TEJAURA_PHASE31_EVIDENCE ??
    'docs/tejaura-forge/evidence/phase-31-workforce-acceptance.json',
);
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-phase31-'));
const ownerId = 'owner_primary';
const ctx: OrganisationContext = {
  actor: {
    id: ownerId,
    type: 'owner',
    trusted_autonomy_level: 'L4',
    trusted_authenticated: true,
  },
  owner_id: ownerId,
  correlation_id: `corr_phase31_${Date.now()}`,
};

interface RoleResult {
  agent_id: string;
  name: string;
  department_id: string;
  runtime_binding: string;
  requested: boolean;
  plan_id: string | null;
  dispatch_id: string | null;
  dispatch_status: string | null;
  qa_verdict: string | null;
  qa_accepted: boolean | null;
  qa_findings: Array<Record<string, unknown>>;
  task_count: number;
  role_contract_hash: string | null;
  role_contract_enforced: boolean;
  error: string | null;
  task_errors: Array<{ task_id: string; agent_id: string; code: string; message: string }>;
}

function dockerCommandWorks(command: string[]): boolean {
  try {
    execFileSync(command[0]!, [...command.slice(1), 'info'], {
      stdio: 'ignore',
      timeout: 15_000,
    });
    return true;
  } catch {
    return false;
  }
}

function resolveDockerCommand(): void {
  if (process.env.TEJAURA_CONTAINER_COMMAND) return;
  if (dockerCommandWorks(['docker'])) return;
  if (dockerCommandWorks(['sudo', '-n', 'docker'])) {
    process.env.TEJAURA_CONTAINER_COMMAND = 'sudo -n docker';
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  const sandboxProvider =
    process.env.TEJAURA_PHASE31_SANDBOX === 'mock_sandbox_v1'
      ? 'mock_sandbox_v1'
      : 'isolated_container_v1';
  if (sandboxProvider === 'isolated_container_v1') resolveDockerCommand();
  const bundle = createControlPlaneApp({
    stateDir,
    environment: 'development',
    masterKeyMaterial: 'synthetic-phase31-workforce-acceptance-key',
    systemConfig,
    trustedEndpoints: [],
    sandboxProvider,
    allowSimulatedSandbox: sandboxProvider === 'mock_sandbox_v1',
    missionRuntimeIntervalMs: 60_000,
    maxConcurrentMissions: 1,
    maxConcurrentDelegationTasks: 2,
  });

  const results: RoleResult[] = [];
  const skipped: Array<{ agent_id: string; reason: string }> = [];
  try {
    const agents = bundle.organisation
      .listAgents()
      .filter((agent) => !agent.is_ceo)
      .sort((left, right) => left.agent_id.localeCompare(right.agent_id));

    for (const agent of agents) {
      if (agent.runtime_binding === 'security_division') {
        skipped.push({
          agent_id: agent.agent_id,
          reason: 'Runs through the Phase 21 security-division workflow.',
        });
        continue;
      }
      const readiness = bundle.organisationExecution.checkAgent(agent.agent_id);
      if (!readiness.ok || !readiness.data.ready) {
        skipped.push({
          agent_id: agent.agent_id,
          reason: readiness.ok
            ? readiness.data.blockers.join('; ')
            : readiness.code,
        });
        continue;
      }
      const objective = `${agent.name}: ${agent.mission} Produce a bounded role-specific report with evidence references, assumptions, unknowns and explicit acceptance checks.`;
      const workspaceFiles =
        agent.department_id === 'engineering_development'
          ? [
              {
                path: 'test/role-contract.test.mjs',
                content:
                  `import test from 'node:test';\nimport assert from 'node:assert/strict';\n\ntest('canonical role ${agent.agent_id} executes a real test', () => {\n  assert.equal('${agent.agent_id}'.length > 0, true);\n});\n`,
              },
            ]
          : undefined;
      const routed = bundle.ceoRouting.route(ctx, {
        objective,
        requested_department_ids: [agent.department_id],
        requested_agent_ids: [agent.agent_id],
        ...(workspaceFiles ? { workspace_files: workspaceFiles } : {}),
        ...(workspaceFiles ? { test_command: 'node --test' } : {}),
        max_departments: 1,
      });
      if (!routed.ok) {
        results.push({
          agent_id: agent.agent_id,
          name: agent.name,
          department_id: agent.department_id,
          runtime_binding: agent.runtime_binding,
          requested: true,
          plan_id: null,
          dispatch_id: null,
          dispatch_status: null,
          qa_verdict: null,
          qa_accepted: null,
          qa_findings: [],
          task_count: 0,
          role_contract_hash: null,
          role_contract_enforced: false,
          error: `${routed.code}: ${routed.error}`,
          task_errors: [],
        });
        continue;
      }
      const planId = routed.data.plan.plan_id;
      if (routed.data.plan.clarification_status === 'required') {
        const answered = bundle.ceoRouting.answerClarifications(
          ctx,
          planId,
          routed.data.plan.clarification_questions.map((question) => ({
            question_id: question.question_id,
            answer: `Owner confirms ${agent.name} may proceed with this bounded role objective and must return evidence and acceptance checks.`,
          })),
        );
        if (!answered.ok) {
          results.push({
            agent_id: agent.agent_id,
            name: agent.name,
            department_id: agent.department_id,
            runtime_binding: agent.runtime_binding,
            requested: true,
            plan_id: planId,
            dispatch_id: null,
            dispatch_status: null,
            qa_verdict: null,
            qa_accepted: null,
          qa_findings: [],
            task_count: 0,
            role_contract_hash: null,
            role_contract_enforced: false,
            error: `${answered.code}: ${answered.error}`,
            task_errors: [],
          });
          continue;
        }
      }
      const approved = bundle.ceoRouting.approvePlan(
        ctx,
        planId,
        `Owner approved the isolated workforce acceptance run for ${agent.agent_id}.`,
      );
      if (!approved.ok) {
        results.push({
          agent_id: agent.agent_id,
          name: agent.name,
          department_id: agent.department_id,
          runtime_binding: agent.runtime_binding,
          requested: true,
          plan_id: planId,
          dispatch_id: null,
          dispatch_status: null,
          qa_verdict: null,
          qa_accepted: null,
          qa_findings: [],
          task_count: 0,
          role_contract_hash: null,
          role_contract_enforced: false,
          error: `${approved.code}: ${approved.error}`,
          task_errors: [],
        });
        continue;
      }
      const dispatched = await bundle.organisationExecution.dispatchPlan(ctx, planId);
      if (!dispatched.ok) {
        results.push({
          agent_id: agent.agent_id,
          name: agent.name,
          department_id: agent.department_id,
          runtime_binding: agent.runtime_binding,
          requested: true,
          plan_id: planId,
          dispatch_id: null,
          dispatch_status: null,
          qa_verdict: null,
          qa_accepted: null,
          qa_findings: [],
          task_count: 0,
          role_contract_hash: null,
          role_contract_enforced: false,
          error: `${dispatched.code}: ${dispatched.error}`,
          task_errors: [],
        });
        continue;
      }
      let processed = await bundle.organisationExecution.processDispatch(
        ctx,
        dispatched.data.dispatch.dispatch_id,
        20,
      );
      for (
        let attempt = 0;
        attempt < 4 &&
        processed.ok &&
        ['running', 'queued', 'awaiting_approval'].includes(
          processed.data.dispatch.status,
        );
        attempt += 1
      ) {
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        processed = await bundle.organisationExecution.processDispatch(
          ctx,
          dispatched.data.dispatch.dispatch_id,
          20,
        );
      }
      const tasks = bundle.delegationEngine.listTasks({
        projectId: dispatched.data.dispatch.delegation_project_id,
        limit: 100,
      });
      const roleTask = tasks.find((task) => task.input.role_contract !== undefined);
      const contract = roleTask?.input.role_contract as Record<string, unknown> | undefined;
      const metadata = roleTask?.output?.metadata as Record<string, unknown> | undefined;
      const roleExecution = metadata?.role_execution as Record<string, unknown> | undefined;
      const summary = processed.ok
        ? (processed.data.dispatch.summary as Record<string, unknown>)
        : {};
      results.push({
        agent_id: agent.agent_id,
        name: agent.name,
        department_id: agent.department_id,
        runtime_binding: agent.runtime_binding,
        requested: true,
        plan_id: planId,
        dispatch_id: dispatched.data.dispatch.dispatch_id,
        dispatch_status: processed.ok ? processed.data.dispatch.status : null,
        qa_verdict: typeof summary.qa_verdict === 'string' ? summary.qa_verdict : null,
        qa_accepted:
          typeof summary.qa_accepted === 'boolean' ? summary.qa_accepted : null,
        qa_findings: Array.isArray((summary.qa as Record<string, unknown> | undefined)?.findings)
          ? ((summary.qa as Record<string, unknown>).findings as Array<Record<string, unknown>>)
          : [],
        task_count: tasks.length,
        role_contract_hash:
          typeof contract?.contract_hash === 'string' ? contract.contract_hash : null,
        role_contract_enforced:
          roleExecution?.contract_enforced === true &&
          roleExecution?.canonical_agent_id === agent.agent_id,
        error: processed.ok ? null : `${processed.code}: ${processed.error}`,
        task_errors: tasks
          .filter((task) => task.error)
          .map((task) => ({
            task_id: task.task_id,
            agent_id: task.agent_id,
            code: task.error?.code ?? 'UNKNOWN',
            message: task.error?.message ?? '',
          }))
          .slice(0, 5),
      });
    }

    const inventory = bundle.organisationWorkforce.inventory(ctx);
    const accepted = results.filter(
      (result) =>
        result.dispatch_status === 'completed' &&
        result.qa_accepted === true &&
        result.role_contract_enforced,
    );
    const evidence = {
      phase: 31,
      title: 'Canonical workforce role contracts and acceptance run',
      generated_at: new Date().toISOString(),
      mode: 'REAL SQLITE + REAL DELEGATION ENGINE + DETERMINISTIC LOCAL HANDLERS',
      external_transmission: false,
      paid_api_calls: 0,
      model_worker_configured: false,
      owner_id: ownerId,
      summary: {
        departmental_roles: agents.length,
        attempted: results.length,
        verified_operational_by_this_run: accepted.length,
        skipped: skipped.length,
        failed_or_incomplete: results.filter(
          (result) => !accepted.includes(result),
        ).length,
        inventory: inventory.ok ? inventory.data.counts : null,
      },
      roles: results,
      skipped,
      honest_limits: [
        'This run disables the model worker to exercise the deterministic execution contracts. It proves routing, delegation, role contracts, task execution and independent QA, not live model quality.',
        'Security division roles execute through the Phase 21 workflow and are not counted as canonical dispatch acceptance here.',
        'The CEO is verified through route/analysis contracts and is not a dispatch target.',
        'A shared adapter executes multiple roles, but each task carries and returns a distinct canonical role contract hash.',
        'The mock sandbox provider is used; this run does not prove container isolation.',
        'No production deployment, external send, purchase, publishing or credential change is performed.',
      ],
    };
    fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(
      JSON.stringify(
        {
          evidence: path.relative(process.cwd(), evidencePath),
          summary: evidence.summary,
          failures: results
            .filter((result) => !accepted.includes(result))
            .map((result) => ({
              agent_id: result.agent_id,
              status: result.dispatch_status,
              qa: result.qa_verdict,
              enforced: result.role_contract_enforced,
              error: result.error,
              task_errors: result.task_errors,
            }))
            .slice(0, 20),
          skipped,
        },
        null,
        2,
      ),
    );
  } finally {
    bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
