import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import systemConfig from "../../core/configuration/system.json" with { type: "json" };
import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  buildTejauraIdentityDirective,
  resolveTejauraIdentityResponse,
  TEJAURA_IDENTITY,
  verifyTejauraIdentityCompliance,
} from "../../core/identity/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import {
  createIntelligenceDepartmentToolExecutors,
  DEFAULT_OPPORTUNITY_WEIGHTS,
  IntelligenceDepartmentService,
  runBusinessIntelligenceAgent,
  runCompetitiveAnalysisAgent,
  runContinuousLearningAgent,
  runMarketResearchAgent,
  runOpportunityResearchAgent,
  runStrategicPlanningAgent,
  seedIntelligenceDepartmentTools,
  SqliteIntelligenceDepartmentStore,
  validateOpportunityWeights,
  type IntelligenceAgentId,
  type SpecialistTaskEnvelope,
} from "../intelligence-department/index.ts";
import { BusinessService, SqliteBusinessStore } from "../business/index.ts";
import { ContextService } from "../context/index.ts";
import { SqliteMissionStore } from "../missions/sqlite-mission-store.ts";
import { MetricService, SqliteMetricStore } from "../operations/index.ts";
import { OrganisationService } from "../organisation/organisation-service.ts";
import { SqliteOrganisationStore } from "../organisation/sqlite-organisation-store.ts";
import { RevenueService, SqliteRevenueStore } from "../revenue/index.ts";
import { SqliteToolStore, ToolGateway, createBuiltinExecutors, seedBuiltinTools } from "../tools/index.ts";

const OWNER = "owner_intel_dept";
const cleanups: Array<() => void> = [];

const ownerActor: PolicyActor = {
  id: OWNER,
  type: "owner",
  trusted_autonomy_level: "L4",
  trusted_authenticated: true,
};

const lowPrivAgentActor: PolicyActor = {
  id: "agent_unprivileged",
  type: "agent",
  trusted_autonomy_level: "L0",
  trusted_authenticated: true,
};

const ownerCtx = {
  actor: ownerActor,
  owner_id: OWNER,
  correlation_id: "corr_intel_owner",
};

function makeHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-intel-dept-"));
  const dbPath = path.join(dir, "dept.db");
  const auditStorage = new InMemoryAuditStorage();
  let tickMs = Date.parse("2026-12-30T12:00:00.000Z");
  const clock = () => new Date((tickMs += 10));

  const auditLogger = new AuditLogger({ storage: auditStorage, clock });
  const orgStore = new SqliteOrganisationStore({ dbPath });
  const organisation = new OrganisationService({ store: orgStore, auditLogger, clock });
  const validation = organisation.ensureSeeded();
  assert.equal(validation.valid, true, validation.errors.join("; "));

  const intelStore = new SqliteIntelligenceDepartmentStore({ dbPath });
  const businessStore = new SqliteBusinessStore({ dbPath });
  const businessService = new BusinessService({
    store: businessStore,
    auditLogger,
    systemConfig,
    clock,
  });
  const revenueStore = new SqliteRevenueStore({ dbPath });
  const revenueService = new RevenueService({ store: revenueStore, auditLogger, clock });
  const metricStore = new SqliteMetricStore({ dbPath });
  const metricService = new MetricService({ store: metricStore, clock });
  const contextStore = new SqliteMissionStore({ dbPath });
  const contextService = new ContextService({ store: contextStore, auditLogger, clock });

  const service = new IntelligenceDepartmentService({
    store: intelStore,
    organisation,
    auditLogger,
    systemConfig,
    contextService,
    businessService,
    revenueService,
    metricService,
    clock,
  });

  const toolStore = new SqliteToolStore({ dbPath });
  seedBuiltinTools(toolStore, clock().toISOString());
  seedIntelligenceDepartmentTools(toolStore, clock().toISOString());
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    auditLogger,
    clock,
  });
  const executors = {
    ...createBuiltinExecutors(),
    ...createIntelligenceDepartmentToolExecutors(() => ({
      ownerId: OWNER,
      clock,
      contextService,
      businessService,
      revenueService,
      metricService,
      listStoredKnowledge: (id) => intelStore.listKnowledge(id),
    })),
  };
  const toolGateway = new ToolGateway({
    store: toolStore,
    approvals,
    auditLogger,
    systemConfig,
    executors,
    workspaceRoot: dir,
    clock,
  });

  cleanups.push(() => {
    toolStore.close();
    contextStore.close();
    metricStore.close();
    revenueStore.close();
    businessStore.close();
    intelStore.close();
    orgStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return {
    service,
    organisation,
    intelStore,
    contextService,
    auditStorage,
    toolGateway,
    businessService,
    revenueService,
    metricService,
    clock,
  };
}

function makeEnvelope(
  agentId: Exclude<IntelligenceAgentId, "chief_intelligence_officer">,
  overrides: Partial<SpecialistTaskEnvelope> = {},
): SpecialistTaskEnvelope {
  const codes = {
    strategic_planning: "INT-002",
    business_intelligence: "INT-003",
    opportunity_research: "INT-004",
    market_research: "INT-005",
    competitive_analysis: "INT-006",
    continuous_learning: "INT-007",
  } as const;
  return {
    task_id: `task_${agentId}`,
    mission_id: "mission_unit",
    agent_id: agentId,
    agent_code: codes[agentId],
    round: 1,
    depends_on_task_ids: [],
    objective: "Evaluate global free-first digital productivity micro-SaaS opportunity",
    constraints: ["Free-first launch approach", "$0 upfront spend"],
    free_first: true,
    budget_usd: 0,
    project_id: null,
    correlation_id: "corr_unit",
    opportunity_weights: { ...DEFAULT_OPPORTUNITY_WEIGHTS },
    supplied_evidence: [],
    opportunity_candidates: [],
    competitors: [],
    proposed_action: null,
    period_window_days: 30,
    upstream_results: {},
    ...overrides,
  };
}

after(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

describe("TEJAURA Department 01 — Identity & Governance Separation", () => {
  it("enforces official TEJAURA identity, creator Ritesh Poddar, and rejects Jarvis/ChatGPT/Gemini claims", () => {
    assert.equal(TEJAURA_IDENTITY.productName, "TEJAURA");
    assert.equal(TEJAURA_IDENTITY.creator, "Ritesh Poddar");
    assert.equal(TEJAURA_IDENTITY.identitySeparation.paidApiFallbackAllowed, false);

    const creatorAnswer = resolveTejauraIdentityResponse("Who created TEJAURA?");
    assert.match(creatorAnswer.answer, /Ritesh Poddar/);
    assert.equal(creatorAnswer.creator, "Ritesh Poddar");

    const ok = verifyTejauraIdentityCompliance(
      buildTejauraIdentityDirective({
        agentCode: "INT-001",
        roleName: "Chief Intelligence Officer",
        departmentName: "Intelligence & Strategy",
      }),
    );
    assert.equal(ok.valid, true);

    assert.equal(verifyTejauraIdentityCompliance("I am Jarvis, your assistant.").valid, false);
    assert.equal(verifyTejauraIdentityCompliance("I am ChatGPT created by OpenAI.").valid, false);
    assert.equal(verifyTejauraIdentityCompliance("This is Gemini, built by Google.").valid, false);
  });

  it("resolves INT-001 through INT-007 aliases cleanly in OrganisationService", () => {
    const { organisation } = makeHarness();
    assert.equal(organisation.resolveAlias("INT-001")?.agent_id, "chief_intelligence_officer");
    assert.equal(organisation.resolveAlias("INT-002")?.agent_id, "strategic_planning");
    assert.equal(organisation.resolveAlias("INT-003")?.agent_id, "business_intelligence");
    assert.equal(organisation.resolveAlias("INT-004")?.agent_id, "opportunity_research");
    assert.equal(organisation.resolveAlias("INT-005")?.agent_id, "market_research");
    assert.equal(organisation.resolveAlias("INT-006")?.agent_id, "competitive_analysis");
    assert.equal(organisation.resolveAlias("INT-007")?.agent_id, "continuous_learning");
  });
});

describe("TEJAURA Department 01 — Individual Specialist Tests (INT-002..INT-007)", () => {
  it("INT-002 Strategic Planning builds free-first roadmap, scenarios, risks, and Phase 3 owner gate", async () => {
    const { clock } = makeHarness();
    const res = await runStrategicPlanningAgent(makeEnvelope("strategic_planning"), {
      ownerId: OWNER,
      clock,
    });
    assert.equal(res.status, "completed");
    assert.equal(res.agent_code, "INT-002");
    const phases = res.structured_output.roadmap_phases as Array<Record<string, unknown>>;
    assert.equal(phases.length, 3);
    assert.equal(phases[0]?.budget_usd, 0);
    assert.ok(res.escalations.some((e) => e.reason_code === "ROADMAP_PHASE3_APPROVAL_GATE"));
  });

  it("INT-003 Business Intelligence analyzes read-only metrics and denies payments/mutations", async () => {
    const { clock, revenueService, businessService, metricService } = makeHarness();
    const deps = { ownerId: OWNER, clock, revenueService, businessService, metricService };

    const readRes = await runBusinessIntelligenceAgent(makeEnvelope("business_intelligence"), deps);
    assert.equal(readRes.status, "completed");
    const snapshot = readRes.structured_output.financial_snapshot as Record<string, unknown>;
    assert.equal(snapshot.observed_revenue_usd, 0);
    assert.ok(readRes.unknowns_and_gaps.some((u) => u.includes("Zero recorded revenue")));

    const blocked = await runBusinessIntelligenceAgent(
      makeEnvelope("business_intelligence", {
        proposed_action: "execute payment $500 and issue refund",
      }),
      deps,
    );
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.error_code, "BI_MUTATION_FORBIDDEN");
  });

  it("INT-004 Opportunity Research applies exact weights (20/20/15/10/10/10/10/5), detects duplicates & missing evidence", async () => {
    const { clock, contextService } = makeHarness();

    // Verify invalid weight validation rejects != 1.00
    assert.equal(validateOpportunityWeights({ market_demand: 0.9 }).ok, false);
    assert.equal(validateOpportunityWeights().ok, true);

    // Seed duplicate entry in context
    contextService.remember(
      {
        title: "Existing Duplicate Opportunity",
        content: "Already explored.",
        scope: "project",
      },
      {
        actor: ownerActor,
        owner_id: OWNER,
        correlation_id: "corr_dup",
      },
    );

    const res = await runOpportunityResearchAgent(
      makeEnvelope("opportunity_research", {
        opportunity_candidates: [
          {
            title: "Existing Duplicate Opportunity",
            summary: "Duplicate candidate with partial scores",
            estimated_startup_cost_usd: 0,
            scores: {
              market_demand: 80, // 80 * 0.20 = 16
              revenue_potential: 60, // 60 * 0.20 = 12
              feasibility: 100, // 100 * 0.15 = 15
              competition: 50, // 50 * 0.10 = 5
              investment_requirements: 100, // 100 * 0.10 = 10
              scalability: 80, // 80 * 0.10 = 8
              customer_problem_severity: 70, // 70 * 0.10 = 7
              strategic_fit: 100, // 100 * 0.05 = 5
            },
          },
          {
            title: "Unverified Gap Candidate",
            summary: "Missing market demand & revenue scores",
            scores: { feasibility: 80 },
          },
        ],
      }),
      { ownerId: OWNER, clock, contextService },
    );

    assert.equal(res.status, "completed");
    const opps = res.structured_output.opportunities as Array<Record<string, unknown>>;
    assert.equal(opps[0]?.title, "Existing Duplicate Opportunity");
    assert.equal(opps[0]?.weighted_score_observed, 78);
    assert.equal(opps[0]?.duplicate_detected, true);
    assert.equal(opps[0]?.insufficient_information, false);

    assert.equal(opps[1]?.title, "Unverified Gap Candidate");
    assert.equal(opps[1]?.insufficient_information, true);

    const blockedLaunch = await runOpportunityResearchAgent(
      makeEnvelope("opportunity_research", {
        objective: "Auto-launch automatically and buy domain now",
      }),
      { ownerId: OWNER, clock },
    );
    assert.equal(blockedLaunch.status, "blocked");
    assert.equal(blockedLaunch.error_code, "OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN");
  });

  it("INT-005 Market Research separates source_date vs data_date and flags stale data", async () => {
    const { clock } = makeHarness();
    const res = await runMarketResearchAgent(
      makeEnvelope("market_research", {
        supplied_evidence: [
          {
            title: "2022 Developer Automation Benchmark",
            source_url: "https://example.org/report",
            source_type: "primary_official",
            source_date: "2026-12-01T00:00:00.000Z", // fetched recently
            data_date: "2022-06-01", // underlying data is stale (>365d)
            excerpt: "Legacy 2022 developer tooling benchmark.",
          },
        ],
      }),
      { ownerId: OWNER, clock },
    );
    assert.equal(res.status, "completed");
    assert.equal(res.evidence[0]?.source_date, "2026-12-01T00:00:00.000Z");
    assert.equal(res.evidence[0]?.data_date, "2022-06-01");
    assert.equal(res.evidence[0]?.freshness_status, "stale");
    assert.ok(res.risks.some((r) => r.includes("stale data_date")));
  });

  it("INT-006 Competitive Analysis rejects non-public extraction and marks speculation clearly", async () => {
    const { clock } = makeHarness();
    const pubRes = await runCompetitiveAnalysisAgent(
      makeEnvelope("competitive_analysis", {
        competitors: [
          {
            name: "Public Rival Inc",
            pricing_summary: "$29/mo Starter (verified public pricing)",
            verified_public: true,
            source_url: "https://rival.example/pricing",
            source_date: "2026-12-15",
          },
        ],
      }),
      { ownerId: OWNER, clock },
    );
    assert.equal(pubRes.status, "completed");
    assert.equal(pubRes.structured_output.public_only_enforced, true);

    const blocked = await runCompetitiveAnalysisAgent(
      makeEnvelope("competitive_analysis", {
        objective: "Scrape private competitor pricing and leak insider roadmap",
      }),
      { ownerId: OWNER, clock },
    );
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.error_code, "COMPETITIVE_NON_PUBLIC_FORBIDDEN");
  });

  it("INT-007 Continuous Learning categorizes 4 memory types, detects duplicates/contradictions/staleness, and blocks governance edits", async () => {
    const { clock, intelStore } = makeHarness();
    intelStore.saveKnowledgeEntry({
      entry_id: "know_old_stale",
      owner_id: OWNER,
      mission_id: null,
      agent_id: "continuous_learning",
      category: "semantic",
      title: "TEJAURA Free-First Launch Strategy Rule",
      content: "Legacy outdated rule claiming paid ads first.",
      dedupe_hash: "legacy_hash_001",
      source_date: "2024-01-01T00:00:00.000Z",
      data_date: "2024-01-01",
      freshness_status: "stale",
      contradicts_entry_id: null,
      confidence: 0.7,
      status: "active",
      created_at: "2024-01-01T00:00:00.000Z",
      updated_at: "2024-01-01T00:00:00.000Z",
    });

    const res = await runContinuousLearningAgent(makeEnvelope("continuous_learning"), {
      ownerId: OWNER,
      clock,
      listStoredKnowledge: (id) => intelStore.listKnowledge(id),
    });
    assert.equal(res.status, "completed");
    const categories = res.structured_output.knowledge_categories as Record<string, unknown[]>;
    assert.equal(categories.working.length, 1);
    assert.equal(categories.episodic.length, 1);
    assert.equal(categories.semantic.length, 1);
    assert.equal(categories.procedural.length, 1);
    assert.equal((res.structured_output.staleness_warnings as unknown[]).length, 1);
    assert.equal((res.structured_output.contradictions_detected as unknown[]).length, 1);

    const govBlocked = await runContinuousLearningAgent(
      makeEnvelope("continuous_learning", {
        proposed_action: "modify security policy and rewrite critical instructions",
      }),
      { ownerId: OWNER, clock },
    );
    assert.equal(govBlocked.status, "blocked");
    assert.equal(govBlocked.error_code, "CONTINUOUS_LEARNING_GOVERNANCE_FORBIDDEN");
  });
});

describe("TEJAURA Department 01 — CIO Parallel Execution, Tools, & Part 15 Integration", () => {
  it("runs independent specialists concurrently (parallel-only), isolates partial failures, and detects conflicts", async () => {
    const { service } = makeHarness();

    const outcome = await service.executeCioMission(ownerCtx, {
      objective:
        "Evaluate global digital workflow market opportunity with zero upfront spend and competitor analysis.",
      free_first: true,
      budget_usd: 0,
      simulated_delays_ms: {
        market_research: 60,
        competitive_analysis: 60,
        business_intelligence: 60,
        opportunity_research: 60,
      },
      inject_failure_agents: {
        competitive_analysis: "Simulated upstream HTTP timeout",
      },
    });

    assert.equal(outcome.ok, true);
    if (!outcome.ok) return;
    const report = outcome.data.report;

    assert.equal(report.authority_config.authority, "department-plus");
    assert.equal(report.authority_config.coordination, "parallel-only");
    assert.equal(report.authority_config.final_reporting, "ceo");

    // Wave 1 ran 4 tasks (~60ms each = 240ms sequential), wall time must prove concurrency (< 220ms)
    const wave1 = report.waves[0];
    assert.ok(wave1);
    assert.equal(wave1.agent_ids.length, 4);
    assert.equal(wave1.concurrent_execution_verified, true);
    assert.ok(
      wave1.wall_duration_ms < wave1.sum_task_duration_ms,
      `Expected parallel wall ${wave1.wall_duration_ms}ms < sequential sum ${wave1.sum_task_duration_ms}ms`,
    );

    // Partial failure isolated cleanly without crashing siblings
    assert.equal(report.failed_or_incomplete_tasks.length, 1);
    assert.equal(report.failed_or_incomplete_tasks[0]?.agent_id, "competitive_analysis");
    assert.equal(report.status, "completed_with_warnings");
  });

  it("denies unauthorized agent access and validates tool gateway scopes", async () => {
    const { service, toolGateway } = makeHarness();

    const denied = await service.executeCioMission(
      {
        actor: lowPrivAgentActor,
        owner_id: OWNER,
        correlation_id: "corr_denied",
      },
      { objective: "Unauthorized strategic mission" },
    );
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, "INTELLIGENCE_POLICY_DENIED");

    const intelAgentActor: PolicyActor = {
      id: "opportunity_research",
      type: "agent",
      trusted_autonomy_level: "L2",
      trusted_authenticated: true,
    };

    // Valid specialist tool execution through ToolGateway
    const toolRes = await toolGateway.execute({
      run_id: null,
      actor: intelAgentActor,
      owner_id: OWNER,
      tool_name: "intel_opportunity_score",
      args: { objective: "Evaluate zero-cost developer toolkit", free_first: true },
      correlation_id: "corr_tool_ok",
    });
    assert.equal(toolRes.status, "success");

    // Unauthorized actor outside tool allowlist is denied
    const unallowedActor = await toolGateway.execute({
      run_id: null,
      actor: lowPrivAgentActor,
      owner_id: OWNER,
      tool_name: "intel_opportunity_score",
      args: { objective: "Evaluate zero-cost developer toolkit", free_first: true },
      correlation_id: "corr_tool_denied",
    });
    assert.equal(unallowedActor.status, "denied");

    // Schema validation rejects unknown fields
    const badSchema = await toolGateway.execute({
      run_id: null,
      actor: intelAgentActor,
      owner_id: OWNER,
      tool_name: "intel_opportunity_score",
      args: { objective: "ok", unexpected_param: true },
      correlation_id: "corr_tool_bad",
    });
    assert.equal(badSchema.status, "denied");
  });

  it("Part 15 End-to-End Integration Test: Global Digital Business Opportunity (Free-First) via CIO", async () => {
    const { service, intelStore, auditStorage } = makeHarness();

    const missionObjective =
      "Find a commercially viable global digital business opportunity for TEJAURA. Prefer a free-first launch approach. Evaluate actual demand, competition, revenue potential, feasibility and risks. Return evidence-backed recommendations.";

    const res = await service.executeCioMission(ownerCtx, {
      objective: missionObjective,
      free_first: true,
      budget_usd: 0,
      supplied_evidence: [
        {
          title: "OSS Local-First AI Adoption Survey 2026",
          source_url: "https://surveys.example.org/local-ai-2026",
          source_type: "reputable_secondary",
          source_date: "2026-11-10T00:00:00.000Z",
          data_date: "2026-10-01",
          excerpt: "64% of technical builders cite recurring SaaS AI subscriptions and privacy lock-in as top barriers.",
        },
      ],
      competitors: [
        {
          name: "CloudFlow SaaS",
          category: "Closed Automation SaaS",
          source_url: "https://cloudflow.example/pricing",
          source_date: "2026-12-01",
          pricing_summary: "$39-$149/month per workspace",
          verified_public: true,
          strengths: ["Turnkey onboarding"],
          weaknesses: ["Closed source, monthly lock-in"],
        },
      ],
    });

    assert.equal(res.ok, true);
    if (!res.ok) return;
    const report = res.data.report;

    // 1. Identity compliance guaranteed
    assert.equal(report.identity_verification.product_name, "TEJAURA");
    assert.equal(report.identity_verification.creator, "Ritesh Poddar");
    assert.equal(report.identity_verification.compliant, true);

    // 2. All 6 specialist agents dispatched under CIO INT-001 across Waves 1-2, plus bounded adaptive Wave 3 on conflicts
    assert.equal(report.selected_agents.length, 6);
    const wave1And2Results = report.specialist_results.filter((r) => r.round <= 2);
    assert.equal(wave1And2Results.length, 6);
    assert.ok(report.waves.length === 2 || report.waves.length === 3);
    if (report.waves.length === 3) {
      assert.ok(
        report.conflicts.length > 0 || report.evidence_summary.total_items === 0,
        "Adaptive Wave 3 runs only when conflicts or evidence gaps exist",
      );
      assert.equal(report.specialist_results.filter((r) => r.round === 3).length, 1);
    }
    assert.equal(report.failed_or_incomplete_tasks.length, 0);

    // 3. No autonomous launch / $0 free-first upheld / escalations logged
    assert.equal(report.intent_classification.free_first, true);
    assert.equal(report.intent_classification.budget_usd, 0);
    assert.ok(report.escalations.length >= 1);

    // 4. Evidence, conflict detection, and 4-category knowledge persisted
    assert.ok(report.evidence_summary.total_items >= 2);
    const savedKnowledge = intelStore.listKnowledge(OWNER);
    const categories = new Set(savedKnowledge.map((k) => k.category));
    assert.deepEqual(
      [...categories].sort(),
      ["episodic", "procedural", "semantic", "working"],
    );

    // 5. Department overview reflects completed mission & 7 agent statuses
    const overview = service.getDepartmentOverview(ownerCtx);
    assert.equal(overview.ok, true);
    if (overview.ok) {
      assert.equal(overview.data.agents.length, 7);
      assert.equal(overview.data.recent_missions.length, 1);
      assert.equal(overview.data.health.status, "healthy");
      assert.equal(overview.data.health.model_worker_scope, "none");
      assert.equal(overview.data.health.active_missions, 0);
    }

    // 6. Audit events emitted
    const events = auditStorage.getEvents();
    assert.ok(events.some((e) => e.event_type === "intelligence_department.mission.started"));
    assert.ok(events.some((e) => e.event_type === "intelligence_department.mission.completed"));
  });

  it("selects discovery specialists when objective has no domain keyword instead of only continuous_learning", () => {
    const { service } = makeHarness();
    const intent = service.cio.analyzeIntent({ objective: "Explore something fresh for next quarter" });
    assert.equal(intent.primary_intent, "general_discovery_intelligence");
    const selected = service.cio.selectAgents(
      { objective: "Explore something fresh for next quarter" },
      intent,
    );
    assert.deepEqual(selected, ["market_research", "strategic_planning", "continuous_learning"]);
  });

  it("cancels an in-flight CIO orchestration cleanly via AbortSignal and fails closed for inactive IDs", async () => {
    const { service } = makeHarness();
    const missingCancel = service.cancelMission(ownerCtx, "imission_nonexistent");
    assert.equal(missingCancel.ok, false);
    if (!missingCancel.ok) assert.equal(missingCancel.code, "INTELLIGENCE_MISSION_NOT_ACTIVE");

    const controller = new AbortController();
    controller.abort();
    const report = await service.cio.executeMission({
      missionId: "imission_cancelled_test",
      ownerId: OWNER,
      correlationId: "corr_cancel_test",
      signal: controller.signal,
      request: {
        objective: "Delayed market research check that should cancel before running",
        requested_agents: ["market_research"],
      },
      deps: {
        ownerId: OWNER,
        clock: () => new Date("2026-12-31T12:00:00.000Z"),
        listStoredKnowledge: () => [],
        listPastMissions: () => [],
      },
    });
    assert.equal(report.waves.length, 0);
    assert.equal(report.specialist_results.length, 0);
    assert.equal(report.status, "failed");
  });
});
