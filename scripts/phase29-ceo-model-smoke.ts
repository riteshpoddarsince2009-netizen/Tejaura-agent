import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createControlPlaneApp } from '../control-plane/server/index.ts';

async function main(): Promise<void> {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tejaura-phase29-smoke-'));
  const bundle = createControlPlaneApp({
    stateDir,
    environment: 'development',
    masterKeyMaterial: 'synthetic-phase29-smoke-key-000000',
    trustedEndpoints: [
      {
        endpoint_id: 'ollama_local',
        runtime_type: 'ollama',
        base_url: process.env.TEJAURA_OLLAMA_URL ?? 'http://127.0.0.1:11434',
        node_id: 'local_host_ollama',
        enabled: true,
        requires_auth: false,
      },
    ],
  });
  const owner = {
    id: 'owner_phase29_smoke',
    type: 'owner' as const,
    trusted_autonomy_level: 'L4' as const,
    trusted_authenticated: true,
  };
  const ctx = {
    actor: owner,
    owner_id: owner.id,
    correlation_id: 'corr_phase29_smoke',
  };
  try {
    assert.ok(bundle.modelWorker, 'A local model worker is required for this smoke run.');
    const health = await bundle.modelWorker.health(8_000);
    assert.equal(health.healthy, true, health.error ?? 'Local model worker is unhealthy.');

    const routed = await bundle.ceoRouting.routeWithModel(ctx, {
      objective:
        'Research the market opportunity and produce a strategic product roadmap with acceptance checks and evidence.',
      require_model: true,
      deadline_at: '2027-01-31T00:00:00.000Z',
    });
    assert.equal(routed.ok, true, routed.ok ? '' : routed.error);
    if (!routed.ok) return;
    const plan = routed.data.plan;
    assert.equal(plan.analysis.model_assistance.status, 'executed');
    assert.equal(plan.analysis.model_assistance.validated, true);
    assert.equal(plan.analysis.model_assistance.external_transmission, false);

    if (plan.clarification_status === 'required') {
      const answered = bundle.ceoRouting.answerClarifications(
        ctx,
        plan.plan_id,
        plan.clarification_questions.map((item) => ({
          question_id: item.question_id,
          answer:
            'Acceptance requires a verified, evidence-backed roadmap with no external publishing or paid tools.',
        })),
      );
      assert.equal(answered.ok, true, answered.ok ? '' : answered.error);
    }
    const approved = bundle.ceoRouting.approvePlan(
      ctx,
      plan.plan_id,
      'Owner approves the bounded research and planning mission.',
    );
    assert.equal(approved.ok, true, approved.ok ? '' : approved.error);

    const dispatched = await bundle.organisationExecution.dispatchPlan(ctx, plan.plan_id);
    assert.equal(dispatched.ok, true, dispatched.ok ? '' : dispatched.error);
    if (!dispatched.ok) return;
    const processed = await bundle.organisationExecution.processDispatch(
      ctx,
      dispatched.data.dispatch.dispatch_id,
      20,
    );
    assert.equal(processed.ok, true, processed.ok ? '' : processed.error);
    if (!processed.ok) return;
    assert.equal(processed.data.dispatch.status, 'completed');

    const tasks = bundle.delegationEngine.listTasks({
      projectId: dispatched.data.dispatch.delegation_project_id,
      limit: 20,
    });
    const summary = {
      worker: bundle.modelWorker.worker_id,
      models: health.models,
      plan_id: plan.plan_id,
      model_assistance: plan.analysis.model_assistance,
      clarification_questions: plan.clarification_questions.length,
      dispatch_id: dispatched.data.dispatch.dispatch_id,
      dispatch_status: processed.data.dispatch.status,
      project_tasks: (processed.data.dispatch.summary as Record<string, unknown>)
        .project_tasks,
      tasks: tasks.map((task) => ({
        agent_id: task.agent_id,
        action: task.action,
        status: task.status,
        error_code: task.error?.code ?? null,
        model_latency_ms:
          task.output &&
          typeof task.output === 'object' &&
          'metadata' in task.output &&
          task.output.metadata &&
          typeof task.output.metadata === 'object' &&
          'provenance' in task.output.metadata &&
          task.output.metadata.provenance &&
          typeof task.output.metadata.provenance === 'object' &&
          'latency_ms' in task.output.metadata.provenance
            ? task.output.metadata.provenance.latency_ms
            : null,
      })),
    };
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
