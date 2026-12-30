import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import systemConfig from "../core/configuration/system.json" with { type: "json" };
import { createControlPlaneApp } from "../control-plane/server/index.ts";

const outputDir = path.resolve("artifacts/phase28-autonomous-workforce");
const stateDir = path.join(outputDir, "state");
const evidencePath = path.resolve(
  process.env.TEJAURA_PHASE28_EVIDENCE ??
    "docs/tejaura-forge/evidence/phase-28-autonomous-workforce.json",
);
const ownerPassword = "phase28-owner-password-strong";

interface HttpResult {
  status: number;
  data: Record<string, unknown> | null;
  cookie: string | null;
}

async function request(
  baseUrl: string,
  route: string,
  options: { method?: string; body?: unknown; cookie?: string; csrf?: boolean } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.cookie) headers.cookie = options.cookie;
  if (options.csrf) headers["X-TEJAURA-CSRF"] = "1";
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }
  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") ?? ""];
  const cookie = setCookies[0] ? setCookies[0].split(";")[0]! : null;
  return { status: response.status, data, cookie };
}

function dataOf(result: HttpResult): Record<string, unknown> {
  const data = result.data?.data;
  return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
}

async function main(): Promise<void> {
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  const bundle = createControlPlaneApp({
    stateDir,
    environment: "development",
    masterKeyMaterial: "synthetic-phase28-autonomous-workforce-key",
    systemConfig,
    trustedEndpoints: [],
    sandboxProvider: "mock_sandbox_v1",
    allowSimulatedSandbox: true,
    missionRuntimeIntervalMs: 60_000,
    maxConcurrentMissions: 1,
    maxConcurrentDelegationTasks: 2,
  });
  const server = http.createServer(bundle.app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind server");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const evidence: Record<string, unknown> = {
    phase: 28,
    title: "Autonomous workforce and CEO intelligence",
    generated_at: new Date().toISOString(),
    mode: "REAL HTTP + REAL SQLITE DISPATCH PATH",
    base_url: baseUrl,
    model_runtime: {
      local_models_configured: bundle.registry.listModels().length,
      model_worker: bundle.modelWorker?.runtime_type ?? null,
      sandbox_provider: bundle.sandboxAdapter.providerId,
      sandbox_isolation: bundle.sandboxAdapter.isolationLevel,
    },
    checks: {},
    evidence: {},
    honest_limits: [
      "The application uses the deterministic department handlers on this path; it does not call a live local model.",
      "agent_loop roles remain blocked unless a verified local model is configured.",
      "The security division roles execute through the Phase 21 workflow, not organisation dispatch.",
      "Roles whose only executor is ceo_strategy are blocked by the anti-self-delegation guard.",
      "Authorised memory is attached to task input as untrusted data; deterministic handlers record the snapshot but may not consume every entry.",
      "Clarification questions are returned and shown before dispatch but do not silently block an owner-requested dispatch.",
      "No production deployment, publishing, purchase or credential action is performed.",
    ],
    limitations: [],
  };

  try {
    const setup = await request(baseUrl, "/api/auth/setup", {
      method: "POST",
      csrf: true,
      body: {
        owner_id: "owner_primary",
        username: "owner_primary",
        email: "owner_primary@tejaura.local",
        password: ownerPassword,
      },
    });
    if (setup.status !== 201) throw new Error(`Owner setup failed: ${setup.status}`);
    const login = await request(baseUrl, "/api/auth/login", {
      method: "POST",
      csrf: true,
      body: { identifier: "owner_primary", password: ownerPassword },
    });
    if (login.status !== 200 || !login.cookie) {
      throw new Error(`Owner login failed: ${login.status}`);
    }
    const cookie = login.cookie;
    (evidence.evidence as Record<string, unknown>).owner_auth = {
      setup_status: setup.status,
      login_status: login.status,
    };

    const unauthorized = await request(baseUrl, "/api/v1/organisation/workforce");
    (evidence.evidence as Record<string, unknown>).unauthorized_workforce = {
      status: unauthorized.status,
      code: unauthorized.data?.code ?? null,
    };

    const objective = "Handle incoming customer support complaints and prepare a response plan";
    const analyzed = await request(baseUrl, "/api/v1/organisation/analyze", {
      method: "POST",
      csrf: true,
      cookie,
      body: { objective, max_departments: 1 },
    });
    if (analyzed.status !== 200) {
      throw new Error(`CEO analysis failed: ${analyzed.status} ${JSON.stringify(analyzed.data)}`);
    }
    const analysis = dataOf(analyzed);
    (evidence.evidence as Record<string, unknown>).ceo_analysis = analysis;

    const routed = await request(baseUrl, "/api/v1/organisation/route", {
      method: "POST",
      csrf: true,
      cookie,
      body: {
        objective,
        requested_department_ids: ["customer_intelligence_support"],
        max_departments: 1,
      },
    });
    if (routed.status !== 201 && routed.status !== 200) {
      throw new Error(`CEO routing failed: ${routed.status} ${JSON.stringify(routed.data)}`);
    }
    const plan = dataOf(routed).plan as Record<string, unknown>;
    if (!plan || typeof plan !== "object") throw new Error("Routing plan missing");
    const planId = String(plan.plan_id);
    const analysisRecord = plan.analysis as Record<string, unknown>;
    const assignments = plan.assignments as Array<Record<string, unknown>>;
    (evidence.evidence as Record<string, unknown>).routing_plan = {
      plan_id: planId,
      status: plan.status,
      execution_ready: plan.execution_ready,
      mission_type: plan.mission_type,
      complexity: analysisRecord.complexity,
      clarification_required: analysisRecord.clarification_required,
      clarification_questions: analysisRecord.clarification_questions,
      estimated_tasks: analysisRecord.estimated_tasks,
      parallel_groups: analysisRecord.parallel_groups,
      assignments: assignments.map((assignment) => ({
        department_id: assignment.department_id,
        chief_agent_id: assignment.chief_agent_id,
        status: assignment.status,
        parallel_group: assignment.parallel_group,
      })),
    };
    if (plan.clarification_status === "required") {
      const questions = (plan.clarification_questions as Array<Record<string, unknown>>) ?? [];
      const clarified = await request(
        baseUrl,
        `/api/v1/organisation/plans/${encodeURIComponent(planId)}/clarifications`,
        {
          method: "POST",
          csrf: true,
          cookie,
          body: {
            answers: questions.map((question) => ({
              question_id: question.question_id,
              answer:
                "Owner confirms the bounded customer-support response plan, with no external publishing, spending, or credential change.",
            })),
          },
        },
      );
      if (clarified.status !== 200 && clarified.status !== 201) {
        throw new Error(
          `Clarification failed: ${clarified.status} ${JSON.stringify(clarified.data)}`,
        );
      }
      const clarifiedPlan = dataOf(clarified).plan as Record<string, unknown> | undefined;
      if (clarifiedPlan) {
        Object.assign(plan, clarifiedPlan);
      }
    }
    const approval = await request(
      baseUrl,
      `/api/v1/organisation/plans/${encodeURIComponent(planId)}/approve`,
      {
        method: "POST",
        csrf: true,
        cookie,
        body: {
          reason:
            "Owner approves the bounded customer-support response plan with no external publishing, spending, or credential change.",
        },
      },
    );
    if (approval.status !== 200 && approval.status !== 201) {
      throw new Error(`Plan approval failed: ${approval.status} ${JSON.stringify(approval.data)}`);
    }
    const approvedPlan = dataOf(approval).plan as Record<string, unknown> | undefined;
    if (approvedPlan) {
      Object.assign(plan, approvedPlan);
    }
    if (plan.execution_ready !== true) {
      throw new Error(`Plan is not execution-ready: ${JSON.stringify(plan.blockers)}`);
    }

    const readiness = await request(
      baseUrl,
      `/api/v1/organisation/plans/${encodeURIComponent(planId)}/readiness`,
      { cookie },
    );
    (evidence.evidence as Record<string, unknown>).plan_readiness = {
      status: readiness.status,
      data: dataOf(readiness),
    };

    const dispatched = await request(
      baseUrl,
      `/api/v1/organisation/plans/${encodeURIComponent(planId)}/dispatch`,
      { method: "POST", csrf: true, cookie, body: {} },
    );
    if (dispatched.status !== 201 && dispatched.status !== 200) {
      throw new Error(`Dispatch failed: ${dispatched.status} ${JSON.stringify(dispatched.data)}`);
    }
    const dispatchRecord = dataOf(dispatched).dispatch as Record<string, unknown>;
    const dispatchId = String(dispatchRecord.dispatch_id);

    const processed = await request(
      baseUrl,
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}/process`,
      { method: "POST", csrf: true, cookie, body: { limit: 20 } },
    );
    if (processed.status !== 200) {
      throw new Error(`Processing failed: ${processed.status} ${JSON.stringify(processed.data)}`);
    }
    const processedDispatch = dataOf(processed).dispatch as Record<string, unknown>;
    const summary = processedDispatch.summary as Record<string, unknown>;
    (evidence.evidence as Record<string, unknown>).dispatch = {
      dispatch_id: dispatchId,
      status: processedDispatch.status,
      qa: summary.qa ?? null,
      qa_verdict: summary.qa_verdict ?? null,
      qa_accepted: summary.qa_accepted ?? null,
      project_tasks: summary.project_tasks ?? null,
      context: summary.context ?? null,
      recovery: processedDispatch.recovery ?? null,
    };

    const recovery = await request(
      baseUrl,
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}/recovery`,
      { cookie },
    );
    (evidence.evidence as Record<string, unknown>).recovery_read = {
      status: recovery.status,
      data: dataOf(recovery),
    };

    const completedCancel = await request(
      baseUrl,
      `/api/v1/organisation/dispatches/${encodeURIComponent(dispatchId)}/cancel`,
      {
        method: "POST",
        csrf: true,
        cookie,
        body: { reason: "Completed dispatch must not cancel." },
      },
    );
    (evidence.evidence as Record<string, unknown>).completed_cancel = {
      status: completedCancel.status,
      code: completedCancel.data?.code ?? null,
    };

    const workforce = await request(baseUrl, "/api/v1/organisation/workforce", { cookie });
    if (workforce.status !== 200) {
      throw new Error(`Workforce inventory failed: ${workforce.status}`);
    }
    const inventory = dataOf(workforce);
    const departments = inventory.departments as Array<Record<string, unknown>>;
    const roles = departments.flatMap(
      (department) => (department.roles as Array<Record<string, unknown>>) ?? [],
    );
    const customer = roles.find((role) => role.agent_id === "customer_support");
    const productManager = roles.find((role) => role.agent_id === "product_manager");
    (evidence.evidence as Record<string, unknown>).workforce = {
      counts: inventory.counts,
      execution_adapter_coverage: inventory.execution_adapter_coverage,
      model_availability: inventory.model_availability,
      agent_health: inventory.agent_health,
      dispatches: inventory.dispatches,
      blocked_roles: roles
        .filter((role) => role.classification === "BLOCKED")
        .map((role) => ({
          agent_id: role.agent_id,
          department_id: role.department_id,
          classification_reason: role.classification_reason,
          blockers: (role.readiness as Record<string, unknown>)?.blockers,
        })),
      departments: departments.map((department) => ({
        department_id: department.department_id,
        health: department.health,
        role_count: department.role_count,
        classifications: department.classifications,
        execution_ready_count: department.execution_ready_count,
        operational_count: department.operational_count,
      })),
      customer_support: customer
        ? {
            classification: customer.classification,
            review_status: customer.review_status,
            completed_dispatches: customer.completed_dispatches,
            execution_evidence: customer.execution_evidence,
          }
        : null,
      product_manager: productManager
        ? {
            classification: productManager.classification,
            classification_reason: productManager.classification_reason,
            blockers: (productManager.readiness as Record<string, unknown>)?.blockers,
          }
        : null,
    };

    const checks = {
      unauthorized_workforce_denied: unauthorized.status === 401,
      analysis_returned_questions:
        analysisRecord.clarification_required === true &&
        Array.isArray(analysisRecord.clarification_questions) &&
        (analysisRecord.clarification_questions as unknown[]).length > 0,
      analysis_zero_cost_budget: analysisRecord.budget_usd === 0,
      plan_execution_ready: plan.execution_ready === true,
      plan_has_parallel_groups:
        Array.isArray(analysisRecord.parallel_groups) &&
        (analysisRecord.parallel_groups as unknown[]).length > 0,
      dispatch_completed: processedDispatch.status === "completed",
      independent_qa_accepted: summary.qa_accepted === true,
      task_summary_complete:
        (summary.project_tasks as Record<string, unknown> | undefined)?.failed === 0 &&
        ((summary.project_tasks as Record<string, unknown> | undefined)?.completed as number) > 0,
      recovery_none_after_success:
        (processedDispatch.recovery as Record<string, unknown> | undefined)?.recommendation ===
        "none",
      completed_cancel_denied: completedCancel.status === 409,
      workforce_has_61_departmental_roles:
        (inventory.counts as Record<string, unknown>).departmental_roles === 61,
      workforce_has_ceo: inventory.ceo !== null,
      customer_support_verified: customer?.classification === "VERIFIED_OPERATIONAL",
      customer_support_evidence_linked:
        customer !== undefined &&
        Array.isArray(customer.execution_evidence) &&
        (customer.execution_evidence as Array<Record<string, unknown>>).some(
          (item) => item.dispatch_id === dispatchId && item.qa_accepted === true,
        ),
      product_manager_not_falsely_verified:
        productManager?.classification === "IMPLEMENTED_BUT_NOT_VERIFIED" ||
        (productManager?.classification === "VERIFIED_OPERATIONAL" &&
          Array.isArray(productManager.execution_evidence) &&
          (productManager.execution_evidence as unknown[]).length > 0),
      context_snapshot_attached:
        (summary.context as Record<string, unknown> | undefined)?.available_assignments === 1,
    };
    evidence.checks = checks;
    evidence.completed = Object.values(checks).every(Boolean);

    if (!evidence.completed) {
      const failed = Object.entries(checks)
        .filter(([, value]) => !value)
        .map(([key]) => key);
      throw new Error(`Phase 28 acceptance checks failed: ${failed.join(", ")}`);
    }
    evidence.status = "REAL PASS";
    fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, {
      mode: 0o644,
    });
    console.log(JSON.stringify({ status: evidence.status, checks, evidencePath }, null, 2));
  } catch (error) {
    evidence.status = "FAIL";
    evidence.error = error instanceof Error ? error.message : String(error);
    fs.writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, {
      mode: 0o644,
    });
    console.error(JSON.stringify({ status: evidence.status, error: evidence.error }, null, 2));
    process.exitCode = 1;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    bundle.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
}

await main();
