import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const DEPT_OVERVIEW = {
  department: {
    department_id: "intelligence_strategy",
    name: "Intelligence & Strategy",
    chief_agent_id: "chief_intelligence_officer",
    mission: "Strategic intelligence, market research, opportunity discovery, competitive analysis, business intelligence and continuous learning.",
    active_agent_cap: 7,
    monthly_budget_usd: 0,
  },
  identity: {
    version: "1.0.0",
    productName: "TEJAURA",
    productIdentity: "Sentient Autonomous AI Operating Ecosystem",
    creator: "Ritesh Poddar",
    founder: "Ritesh Poddar",
    authority: "Human Owner retains final L4 authority",
    organisationalModel: "hybrid",
  },
  cio_authority_config: {
    authority: "department-plus",
    coordination: "parallel-only",
    final_reporting: "ceo",
  },
  opportunity_weights: {
    market_demand: 0.2,
    revenue_potential: 0.15,
    feasibility: 0.15,
    competition: 0.1,
    investment_requirements: 0.1,
    scalability: 0.1,
    customer_problem_severity: 0.1,
    strategic_fit: 0.1,
  },
  agents: [
    ["chief_intelligence_officer", "INT-001", "Chief Intelligence Officer", "Department Chief"],
    ["strategic_planning", "INT-002", "Strategic Planning Agent", "Strategy & Sequencing"],
    ["business_intelligence", "INT-003", "Business Intelligence Agent", "Financial & KPI Analysis"],
    ["opportunity_research", "INT-004", "Opportunity Research Agent", "Opportunity Discovery"],
    ["market_research", "INT-005", "Market Research Agent", "Demand & Evidence Analysis"],
    ["competitive_analysis", "INT-006", "Competitive Analysis Agent", "Public Competitor Research"],
    ["continuous_learning", "INT-007", "Continuous Learning Agent", "Knowledge Hygiene & Lessons"],
  ].map(([agent_id, agent_code, name, role]) => ({
    agent_id,
    agent_code,
    name,
    role,
    mission: `${name} mission under Human Owner governance.`,
    reports_to_agent_id: agent_id === "chief_intelligence_officer" ? "ceo" : "chief_intelligence_officer",
    lifecycle_state: "available",
    disabled: false,
    capabilities: ["evidence_analysis"],
    limitations: ["No autonomous spending or publishing."],
    tool_ids: ["intel_evidence_check"],
    permission_ceiling: ["intelligence.read"],
    model_policy: "local_first_no_paid_fallback",
    memory_access: "department_scoped",
    metrics: {
      agent_id,
      agent_code,
      total_runs: 1,
      completed_runs: 1,
      failed_runs: 0,
      blocked_runs: 0,
      avg_duration_ms: 42,
      avg_confidence: 0.62,
      last_run_at: "2027-01-01T12:00:00.000Z",
      last_status: "completed",
    },
    last_task_id: `itask_${agent_code.toLowerCase()}_1`,
    last_error: null,
    last_heartbeat_at: "2027-01-01T12:00:00.000Z",
    last_execution_mode: "deterministic_rules",
    last_model_id: null,
    last_blocker_code: null,
    last_completed_at: "2027-01-01T12:00:00.000Z",
    active_mission_id: null,
  })),
  recent_missions: [
    {
      mission_id: "imission_paused_e2e",
      owner_id: "owner_primary",
      objective: "Evaluate global free-first digital opportunities for TEJAURA",
      status: "paused",
      overall_confidence: 0,
      confidence_label: "insufficient",
      selected_agents: ["business_intelligence", "opportunity_research", "market_research", "competitive_analysis"],
      conflicts_count: 0,
      escalations_count: 0,
      failed_tasks_count: 0,
      duration_ms: 85,
      created_at: "2027-01-01T12:00:00.000Z",
      completed_at: "2027-01-01T12:00:01.000Z",
    },
  ],
  knowledge_counts: { working: 1, episodic: 1, semantic: 0, procedural: 0 },
  health: {
    status: "healthy",
    kill_switch_active: false,
    available_agents: 7,
    disabled_agents: 0,
    model_worker_attached: false,
    model_worker_id: null,
    model_worker_scope: "none",
    research_service_attached: true,
    research_search_configured: false,
    research_mode: "https_fetch_only",
    active_missions: 0,
  },
  live_runtime: {
    active_missions: [],
    latest_mission_id: "imission_paused_e2e",
    latest_mission_status: "paused",
    latest_mission_tasks: [
      {
        task_id: "itask_mr_w1",
        mission_id: "imission_paused_e2e",
        owner_id: "owner_primary",
        agent_id: "market_research",
        agent_code: "INT-005",
        round: 1,
        lifecycle_state: "COMPLETED",
        worker_id: "cio_orchestrator",
        attempt: 1,
        max_retries: 1,
        execution_mode: "deterministic_rules",
        model_id: null,
        model_request_id: null,
        confidence: 0.45,
        duration_ms: 42,
        error_code: null,
        error_message: null,
        blocker_code: null,
        heartbeat_at: "2027-01-01T12:00:01.000Z",
        started_at: "2027-01-01T12:00:00.000Z",
        completed_at: "2027-01-01T12:00:01.000Z",
      },
    ],
    latest_logs: [
      {
        log_id: "ilog_e2e_1",
        mission_id: "imission_paused_e2e",
        task_id: "itask_mr_w1",
        agent_id: "market_research",
        level: "info",
        event_type: "task.completed",
        message: "Wave 1 task finished safely before checkpoint pause.",
        details: {},
        created_at: "2027-01-01T12:00:01.000Z",
      },
    ],
    latest_tool_invocations: [
      {
        invocation_id: "inv_e2e_1",
        run_id: null,
        tool_name: "intel_evidence_check",
        actor_id: "market_research",
        status: "success",
        started_at: "2027-01-01T12:00:00.000Z",
        finished_at: "2027-01-01T12:00:00.100Z",
        duration_ms: 100,
        error_code: null,
        approval_id: null,
      },
    ],
  },
};

const PAUSED_REPORT = {
  mission_id: "imission_paused_e2e",
  owner_id: "owner_primary",
  department_id: "intelligence_strategy",
  cio_agent_id: "chief_intelligence_officer",
  cio_agent_code: "INT-001",
  authority_config: {
    authority: "department-plus",
    coordination: "parallel-only",
    final_reporting: "ceo",
  },
  identity_verification: {
    product_name: "TEJAURA",
    creator: "Ritesh Poddar",
    identity_version: "1.0.0",
    compliant: true,
    violations: [],
  },
  objective: "Evaluate global free-first digital opportunities for TEJAURA",
  status: "paused",
  selected_agents: ["business_intelligence", "opportunity_research", "market_research", "competitive_analysis"],
  waves: [
    {
      round: 1,
      task_ids: ["itask_mr_w1"],
      agent_ids: ["market_research"],
      wall_duration_ms: 42,
      sum_task_duration_ms: 42,
      concurrent_execution_verified: true,
    },
  ],
  specialist_results: [],
  failed_or_incomplete_tasks: [],
  evidence_summary: {
    total_items: 0,
    verified_primary_or_internal: 0,
    secondary_or_owner: 0,
    unverified_or_anecdotal: 0,
    stale_items: 0,
    missing_data_date_items: 0,
    average_credibility: 0,
  },
  conflicts: [],
  escalations: [],
  executive_summary: "Mission paused safely at Wave 1 boundary.",
  verified_findings: [],
  assumptions: [],
  unknowns_and_gaps: ["No local model attached"],
  risks: [],
  recommended_next_actions: ["Resume mission to complete Wave 2."],
  overall_confidence: 0,
  confidence_label: "insufficient",
  resume_checkpoint: {
    completed_round: 1,
    next_round: 2,
    completed_task_ids: ["itask_mr_w1"],
    paused_at: "2027-01-01T12:00:01.000Z",
  },
  duration_ms: 85,
  created_at: "2027-01-01T12:00:00.000Z",
  completed_at: "2027-01-01T12:00:01.000Z",
};

test.beforeEach(async ({ page }) => {
  let missionResumed = false;
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    const currentReport = missionResumed
      ? {
          ...PAUSED_REPORT,
          status: "completed_with_warnings",
          resume_checkpoint: null,
          executive_summary: "Resumed and completed Wave 2 synthesis.",
        }
      : PAUSED_REPORT;

    const currentOverview = missionResumed
      ? {
          ...DEPT_OVERVIEW,
          recent_missions: [{ ...DEPT_OVERVIEW.recent_missions[0], status: "completed_with_warnings" }],
          live_runtime: { ...DEPT_OVERVIEW.live_runtime, latest_mission_status: "completed_with_warnings" },
        }
      : DEPT_OVERVIEW;

    if (pathname === "/api/auth/status") {
      await json({
        ok: true,
        authenticated: true,
        bootstrap_required: false,
        owner: { owner_id: "owner_primary", username: "ritesh_owner", display_name: "Ritesh Poddar", role: "owner", autonomy_level: "L4" },
      });
      return;
    }
    if (pathname === "/api/v1/intelligence-department/overview") {
      await json({ ok: true, data: currentOverview });
      return;
    }
    if (pathname === "/api/v1/intelligence-department/knowledge") {
      await json({ ok: true, data: { entries: [] } });
      return;
    }
    if (pathname === "/api/v1/intelligence-department/missions/imission_paused_e2e" && route.request().method() === "GET") {
      await json({
        ok: true,
        data: {
          report: currentReport,
          active: false,
          mission_summary: currentOverview.recent_missions[0],
          persisted_tasks: DEPT_OVERVIEW.live_runtime.latest_mission_tasks,
          logs: DEPT_OVERVIEW.live_runtime.latest_logs,
          artifacts: [
            {
              artifact_id: "iart_e2e_1",
              mission_id: "imission_paused_e2e",
              task_id: "itask_mr_w1",
              agent_id: "market_research",
              agent_code: "INT-005",
              sha256: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
              validated: true,
              validation_errors: [],
              model_id: null,
              model_request_id: null,
              created_at: "2027-01-01T12:00:01.000Z",
            },
          ],
        },
      });
      return;
    }
    if (pathname === "/api/v1/intelligence-department/missions/imission_paused_e2e/resume" && route.request().method() === "POST") {
      missionResumed = true;
      await json({
        ok: true,
        data: {
          report: {
            ...PAUSED_REPORT,
            status: "completed_with_warnings",
            resume_checkpoint: null,
            executive_summary: "Resumed and completed Wave 2 synthesis.",
          },
        },
      });
      return;
    }
    if (pathname === "/api/v1/organisation/org") {
      await json({
        ok: true,
        data: {
          departments: [
            {
              department_id: "intelligence_strategy",
              name: "Intelligence & Strategy",
              chief_agent_id: "chief_intelligence_officer",
              mission: "Strategic intelligence and research.",
              active_agent_cap: 7,
              monthly_budget_usd: 0,
              created_at: "2027-01-01T00:00:00.000Z",
              updated_at: "2027-01-01T00:00:00.000Z",
              chief: null,
              agents: [],
              agent_count: 7,
              active_count: 7,
              execution_ready_count: 7,
            },
          ],
          agents: [],
          ceo: null,
          counts: { departments: 1, departmental_agents: 7, total_agents: 8, by_status: {}, by_runtime_binding: {} },
          validation: { valid: true, errors: [] },
        },
      });
      return;
    }
    if (pathname === "/api/approvals") {
      await json({ ok: true, approvals: [] });
      return;
    }
    if (pathname === "/api/operations/kill-switch") {
      await json({ ok: true, data: { kill_switch: { paused: false, reason: null, updated_at: "2027-01-01T00:00:00.000Z" } } });
      return;
    }
    if (pathname === "/api/v1/ai/status") {
      await json({ ok: true, active_provider: "local", gemini: { configured: false, default_model: null } });
      return;
    }
    if (pathname === "/api/v1/personalization/overview") {
      await json({ ok: false, error: "Not mocked" }, 404);
      return;
    }
    if (pathname === "/api/overview") {
      await json({ ok: false, error: "Not mocked" }, 404);
      return;
    }
    await json({ ok: true, data: {}, tasks: [], models: [], compute_nodes: [], agents: [], projects: [], schedules: [], events: [], logs: [] });
  });
});

test("Department 01 live visibility shows 7 agents, telemetry, honest offline status, and resume/cancel controls", async ({ page }) => {
  await page.goto("/#/ecosystem/departments");
  await expect(page.getByRole("heading", { name: "TEJAURA Operating Departments" })).toBeVisible();
  await expect(page.getByText("Offline (Rules Only)")).toBeVisible();
  await page.getByRole("button", { name: "Open Intelligence & Strategy" }).click();

  await expect(page.getByRole("heading", { name: "Intelligence & Strategy Department" })).toBeVisible();
  for (const code of ["INT-001", "INT-002", "INT-003", "INT-004", "INT-005", "INT-006", "INT-007"]) {
    await expect(page.getByText(code).first()).toBeVisible();
  }
  await expect(page.getByText("Offline (Rules Only)")).toBeVisible();
  await expect(page.getByText("HTTPS URLs Only")).toBeVisible();
  await expect(page.getByText("Wave 1 task finished safely before checkpoint pause.")).toBeVisible();
  await expect(page.getByText("intel_evidence_check")).toBeVisible();

  await expect(page.getByRole("button", { name: "Resume Mission" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel Mission" })).toBeVisible();
  await page.getByRole("button", { name: "Resume Mission" }).click();
  await expect(page.getByRole("status")).toContainText("Resumed mission imission_paused_e2e");

  await page.getByRole("tab", { name: /CIO Command Interface/ }).click();
  await expect(page.getByText("Resumed and completed Wave 2 synthesis.")).toBeVisible();
  await expect(page.getByText(/SHA256 abcdef01234567/)).toBeVisible();

  // Check WCAG AA desktop + mobile
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious, `${viewport.width}x${viewport.height}: ${serious.map((v) => v.id).join(", ")}`).toEqual([]);
  }
});
