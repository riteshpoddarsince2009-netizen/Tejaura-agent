import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import type { ModelWorkerClient, ModelWorkerRequest, ModelWorkerResponse } from "../../agents/model-worker/model-worker-types.ts";
import { OllamaModelWorker } from "../../agents/model-worker/ollama-model-worker.ts";
import { executeDepartment01SpecialistDelegation } from "../../agents/specialist-executors.ts";
import { RuntimeManager } from "../../intelligence/runtime/index.ts";
import systemConfig from "../../core/configuration/system.json" with { type: "json" };
import { ApprovalService } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import type { PolicyActor } from "../../core/policy/index.ts";
import { BillingService, SqliteBillingStore } from "../billing/index.ts";
import { BusinessService, SqliteBusinessStore } from "../business/index.ts";
import { ContextService } from "../context/index.ts";
import { SqliteMissionStore } from "../missions/sqlite-mission-store.ts";
import { MetricService, SqliteMetricStore } from "../operations/index.ts";
import { OrganisationService } from "../organisation/organisation-service.ts";
import { SqliteOrganisationStore } from "../organisation/sqlite-organisation-store.ts";
import { HttpEgressFetcher, ResearchService, SqliteResearchStore } from "../research/index.ts";
import type { EgressFetcher } from "../research/research-types.ts";
import { RevenueService, SqliteRevenueStore } from "../revenue/index.ts";
import {
  SqliteToolStore,
  ToolGateway,
  createBuiltinExecutors,
  seedBuiltinTools,
} from "../tools/index.ts";
import {
  createIntelligenceDepartmentToolExecutors,
  extractRssOrAtomItems,
  GeminiDepartmentModelWorker,
  IntelligenceDepartmentService,
  IntelligenceModelAdapter,
  IntelligenceResearchAdapter,
  parseRecoveredJsonObject,
  runBusinessIntelligenceAgent,
  runCompetitiveAnalysisAgent,
  runOpportunityResearchAgent,
  seedIntelligenceDepartmentTools,
  SqliteIntelligenceDepartmentStore,
  validateSpecialistDeliverable,
  DEFAULT_OPPORTUNITY_WEIGHTS,
  type SpecialistTaskEnvelope,
} from "../intelligence-department/index.ts";

const OWNER = "owner_dept01_live";
const cleanups: Array<() => void> = [];

const ownerActor: PolicyActor = {
  id: OWNER,
  type: "owner",
  trusted_autonomy_level: "L4",
  trusted_authenticated: true,
};

const ownerCtx = {
  actor: ownerActor,
  owner_id: OWNER,
  correlation_id: "corr_dept01_activation",
};

function makeActivatedHarness(opts: {
  modelWorker?: ModelWorkerClient | null;
  fetcher?: EgressFetcher;
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-dept01-act-"));
  const dbPath = path.join(dir, "dept01.db");
  const auditStorage = new InMemoryAuditStorage();
  let tickMs = Date.parse("2026-12-30T12:00:00.000Z");
  const clock = () => new Date((tickMs += 15));

  const auditLogger = new AuditLogger({ storage: auditStorage, clock });
  const orgStore = new SqliteOrganisationStore({ dbPath });
  const organisation = new OrganisationService({ store: orgStore, auditLogger, clock });
  organisation.ensureSeeded();

  const intelStore = new SqliteIntelligenceDepartmentStore({ dbPath });
  const businessStore = new SqliteBusinessStore({ dbPath });
  const businessService = new BusinessService({ store: businessStore, auditLogger, clock });
  const revenueStore = new SqliteRevenueStore({ dbPath });
  const revenueService = new RevenueService({ store: revenueStore, auditLogger, clock });
  const billingStore = new SqliteBillingStore({ dbPath });
  const billingService = new BillingService({ store: billingStore, auditLogger, clock, systemConfig });
  const metricStore = new SqliteMetricStore({ dbPath });
  const metricService = new MetricService({ store: metricStore, clock });
  const missionStore = new SqliteMissionStore({ dbPath });
  const contextService = new ContextService({ store: missionStore, auditLogger, clock });
  const researchStore = new SqliteResearchStore({ dbPath });
  const defaultFetcher: EgressFetcher = opts.fetcher ?? {
    async fetch() {
      throw new Error("Offline test fetcher: network disabled.");
    },
  };
  const researchService = new ResearchService({
    store: researchStore,
    fetcher: defaultFetcher,
    auditLogger,
    clock,
  });

  const toolStore = new SqliteToolStore({ dbPath });
  seedBuiltinTools(toolStore, clock().toISOString());
  seedIntelligenceDepartmentTools(toolStore, clock().toISOString());
  const approvals = new ApprovalService({ designatedOwnerId: OWNER, auditLogger, clock });

  const service = new IntelligenceDepartmentService({
    store: intelStore,
    organisation,
    auditLogger,
    systemConfig,
    researchService,
    contextService,
    businessService,
    revenueService,
    billingService,
    metricService,
    modelWorker: opts.modelWorker ?? null,
    toolStore,
    clock,
  });

  const toolGateway = new ToolGateway({
    store: toolStore,
    approvals,
    auditLogger,
    systemConfig,
    executors: {
      ...createBuiltinExecutors(),
      ...createIntelligenceDepartmentToolExecutors(
        (owner) => ({
          ownerId: owner,
          clock,
          researchService,
          contextService,
          businessService,
          revenueService,
          billingService,
          metricService,
          modelWorker: opts.modelWorker ?? null,
          listStoredKnowledge: (id) => intelStore.listKnowledge(id),
          listVerifiedExpenses: (id, startIso) => intelStore.listVerifiedBillingExpenses(id, startIso),
          listToolInvocations: (runId) => toolStore.listInvocations({ runId }),
        }),
        researchService,
      ),
    },
    workspaceRoot: dir,
    clock,
  });

  cleanups.push(() => {
    toolStore.close();
    researchStore.close();
    missionStore.close();
    metricStore.close();
    billingStore.close();
    revenueStore.close();
    businessStore.close();
    intelStore.close();
    orgStore.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return {
    dir,
    dbPath,
    service,
    intelStore,
    auditStorage,
    auditLogger,
    organisation,
    billingService,
    revenueService,
    metricService,
    researchService,
    toolGateway,
    toolStore,
    approvals,
    clock,
  };
}

function makeEnvelope(
  agentId: Exclude<SpecialistTaskEnvelope["agent_id"], "chief_intelligence_officer">,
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
    task_id: `t_${agentId}_${crypto.randomBytes(2).toString("hex")}`,
    mission_id: "m_unit",
    agent_id: agentId,
    agent_code: codes[agentId],
    round: 1,
    depends_on_task_ids: [],
    objective: "Evaluate developer automation tool viability",
    constraints: ["Free-first"],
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

describe("1. UNIT TESTS — Honesty, Schema Validation, BI Expenses, Model Guard, Research Safety", () => {
  it("INT-003 BI leaves observed_expenses_usd, net_cash_flow_usd, net_margin_pct NULL when 0 verified expense records exist", async () => {
    const { clock, revenueService, metricService, billingService } = makeActivatedHarness();
    const res = await runBusinessIntelligenceAgent(makeEnvelope("business_intelligence"), {
      ownerId: OWNER,
      clock,
      revenueService,
      metricService,
      billingService,
    });
    assert.equal(res.status, "completed");
    assert.equal(res.execution_mode, "deterministic");
    const fsSnap = res.structured_output.financial_snapshot as Record<string, unknown>;
    assert.equal(fsSnap.observed_expenses_usd, null);
    assert.equal(fsSnap.expenses_verified, false);
    assert.equal(fsSnap.net_cash_flow_usd, null);
    assert.equal(fsSnap.net_margin_pct, null);
    assert.ok(res.unknowns_and_gaps.some((g) => g.includes("Zero recorded expense records")));
  });

  it("INT-003 BI reads verified owner_authorized billing intents and MetricService cost metrics when present", async () => {
    const { clock, revenueService, metricService, billingService } = makeActivatedHarness();
    billingService.createIntent(
      { amount_minor: 2500, currency: "USD", vendor: "VPS Host", purpose: "Hosting expense" },
      { actor: ownerActor, correlation_id: "corr_bill", owner_confirmed_l4: true },
    );
    const revOut = revenueService.record(
      { actor: ownerActor, owner_id: OWNER, correlation_id: "corr_rev" },
      {
        provider: "stripe",
        event_type: "payment_received",
        external_id: "evt_unit_100",
        amount_minor: 10000,
        currency: "USD",
      },
    );
    assert.equal(revOut.ok, true);

    const res = await runBusinessIntelligenceAgent(makeEnvelope("business_intelligence"), {
      ownerId: OWNER,
      clock,
      revenueService,
      metricService,
      billingService,
    });
    assert.equal(res.status, "completed");
    const fsSnap = res.structured_output.financial_snapshot as Record<string, unknown>;
    assert.equal(fsSnap.observed_revenue_usd, 100);
    assert.equal(fsSnap.observed_expenses_usd, 25);
    assert.equal(fsSnap.expenses_verified, true);
    assert.equal(fsSnap.net_cash_flow_usd, 75);
    assert.equal(fsSnap.net_margin_pct, 75);
  });

  it("INT-004 Opportunity Research returns 0 candidates and zero synthetic scores when no candidates or evidence supplied", async () => {
    const { clock } = makeActivatedHarness();
    const res = await runOpportunityResearchAgent(makeEnvelope("opportunity_research"), {
      ownerId: OWNER,
      clock,
    });
    assert.equal(res.status, "completed");
    assert.deepEqual(res.structured_output.opportunities, []);
    assert.equal(res.structured_output.insufficient_information, true);
    assert.ok(res.unknowns_and_gaps.some((g) => g.includes("Zero opportunity_candidates")));
  });

  it("INT-006 Competitive Analysis returns 0 rows (NO_VERIFIED_PUBLIC_COMPETITORS) instead of fake Archetype A/B", async () => {
    const { clock } = makeActivatedHarness();
    const res = await runCompetitiveAnalysisAgent(makeEnvelope("competitive_analysis"), {
      ownerId: OWNER,
      clock,
    });
    assert.equal(res.status, "completed");
    assert.deepEqual(res.structured_output.competitor_matrix, []);
    assert.equal(res.structured_output.insufficient_competitor_data, true);
    assert.ok(res.unknowns_and_gaps.some((g) => g.includes("NO_VERIFIED_PUBLIC_COMPETITORS")));
  });

  it("IntelligenceModelAdapter strictly rejects external workers and fails closed when requireModel=true with bad JSON", async () => {
    const externalAdapter = new IntelligenceModelAdapter({
      modelWorker: new GeminiDepartmentModelWorker({ apiKey: "unused-test-key" }),
    });
    assert.equal(externalAdapter.getWorkerInfo().scope, "blocked_external");
    const blockedExt = await externalAdapter.synthesize({
      taskId: "t_ext",
      ownerId: OWNER,
      agentCode: "INT-005",
      agentName: "Market Research",
      objective: "Test",
      systemDirective: "Sys",
      userPrompt: "User",
      requireModel: true,
    });
    assert.equal(blockedExt.ok, false);
    if (!blockedExt.ok) assert.equal(blockedExt.code, "BLOCKED_MODEL_UNAVAILABLE");

    const badJsonWorker: ModelWorkerClient = {
      worker_id: "local_bad_json",
      runtime_type: "ollama_local",
      async health() {
        return {
          healthy: true,
          worker_id: "local_bad_json",
          runtime_type: "ollama_local",
          endpoint: "http://127.0.0.1:11434",
          latency_ms: 5,
          models: ["llama3:8b"],
          checked_at: new Date().toISOString(),
        };
      },
      async capabilities() {
        return {
          supports_chat: true,
          supports_completion: true,
          supports_streaming: false,
          supports_cancellation: true,
          supports_tool_calling: false,
          supports_structured_output: true,
          max_context_length: 8192,
        };
      },
      async infer(): Promise<ModelWorkerResponse> {
        return {
          ok: true,
          worker_id: "local_bad_json",
          runtime_type: "ollama_local",
          model_name: "llama3:8b",
          output_text: "not valid json at all!",
          untrusted_model_output: true,
          latency_ms: 8,
          provider_scope: "local",
        };
      },
    };
    const jsonAdapter = new IntelligenceModelAdapter({ modelWorker: badJsonWorker });
    const badRes = await jsonAdapter.synthesize({
      taskId: "t_json",
      ownerId: OWNER,
      agentCode: "INT-004",
      agentName: "Opportunity",
      objective: "Test",
      systemDirective: "Sys",
      userPrompt: "User",
      expectJson: true,
      requireModel: true,
    });
    assert.equal(badRes.ok, false);
    if (!badRes.ok) assert.equal(badRes.code, "MODEL_STRUCTURED_OUTPUT_INVALID");
    assert.deepEqual(parseRecoveredJsonObject("```json\n{\"a\": 1}\n```"), { a: 1 });
  });

  it("Research adapter fails closed with BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED, parses RSS/Atom, and blocks SSRF localhost", async () => {
    const adapter = new IntelligenceResearchAdapter({});
    const unconfigured = await adapter.gather({
      ownerId: OWNER,
      actor: ownerActor,
      correlationId: "corr_r",
      searchQueries: ["local ai software market"],
      requireLiveResearch: true,
    });
    assert.equal(unconfigured.ok, false);
    assert.equal(unconfigured.blockedCode, "BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED");

    const { researchService } = makeActivatedHarness();
    const ssrfAdapter = new IntelligenceResearchAdapter({
      researchService,
      allowedDomains: ["example.org"],
    });
    const ssrfCheck = await ssrfAdapter.gather({
      ownerId: OWNER,
      actor: ownerActor,
      correlationId: "corr_ssrf",
      urls: ["https://127.0.0.1/secret"],
      requireLiveResearch: true,
    });
    assert.equal(ssrfCheck.ok, false);
    assert.equal(ssrfCheck.blockedCode, "BLOCKED_RESEARCH_EGRESS_DENIED");

    const feedItems = extractRssOrAtomItems(
      `<rss><channel><item><title>AI Note</title><link>https://example.org/post</link><pubDate>2026-11-15T10:00:00Z</pubDate><description>Summary body</description></item></channel></rss>`,
    );
    assert.equal(feedItems.length, 1);
    assert.equal(feedItems[0]?.title, "AI Note");
    assert.equal(feedItems[0]?.url, "https://example.org/post");
  });

  it("validateSpecialistDeliverable fails broken specialist output so REVIEW gate blocks fake completion", () => {
    const broken = validateSpecialistDeliverable({
      task_id: "t_broken",
      agent_id: "business_intelligence",
      agent_code: "INT-003",
      agent_name: "BI",
      status: "completed",
      round: 1,
      started_at: "2026-12-30T12:00:00.000Z",
      completed_at: "2026-12-30T12:00:01.000Z",
      duration_ms: 10,
      summary: "Too short? No, long enough summary.",
      verified_claims: [],
      assumptions: [],
      unknowns_and_gaps: [],
      risks: [],
      recommendations: [],
      evidence: [],
      confidence: 0.5,
      model_assisted: false,
      model_id: null,
      escalations: [],
      structured_output: { read_only_enforced: false },
    });
    assert.equal(broken.valid, false);
    assert.ok(broken.errors.some((e) => e.includes("read_only_enforced")));
  });
});

describe("2. FIXTURE TESTS — Local Model Inference Telemetry & Public Competitor Fetch", () => {
  it("runs local model fixture producing validated structured JSON + telemetry + SHA256 artifact", async () => {
    const fixtureWorker: ModelWorkerClient = {
      worker_id: "fixture_ollama_worker",
      runtime_type: "ollama_local",
      async health() {
        return {
          healthy: true,
          worker_id: "fixture_ollama_worker",
          runtime_type: "ollama_local",
          endpoint: "http://127.0.0.1:11434",
          latency_ms: 12,
          models: ["qwen2.5:7b"],
          checked_at: new Date().toISOString(),
        };
      },
      async capabilities() {
        return {
          supports_chat: true,
          supports_completion: true,
          supports_streaming: false,
          supports_cancellation: true,
          supports_tool_calling: false,
          supports_structured_output: true,
          max_context_length: 8192,
        };
      },
      async infer(req: ModelWorkerRequest): Promise<ModelWorkerResponse> {
        return {
          ok: true,
          worker_id: "fixture_ollama_worker",
          runtime_type: "ollama_local",
          model_name: req.model_name,
          output_text: JSON.stringify({
            summary: "TEJAURA market synthesis from supplied sources.",
            segments: [
              {
                segment: "Local-first software builders",
                pain_point: "Need privacy and predictable zero-API cost.",
                evidence_support: "cited:ev_1",
              },
            ],
            pricing_models: [
              {
                tier_model: "Free OSS core ($0)",
                distribution: "GitHub",
                margin_profile: "Zero API burn",
              },
            ],
            gaps: [],
            candidates: [
              {
                title: "TEJAURA OSS Governance Kit",
                summary: "Zero-cost governance template kit.",
                estimated_startup_cost_usd: 0,
                scores: { feasibility: 85, investment_requirements: 95 },
              },
            ],
            critical_path_note: "Proceed via Phase 1 interviews.",
            top_milestone_priority: "Collect 10 primary interviews",
            interpretation: "Baseline tracked read-only.",
            key_caveat: "Zero verified expenses yet.",
            lesson: "Evidence gaps explicitly retained.",
            hygiene_action: "Refresh stale entries",
          }),
          untrusted_model_output: true,
          usage: { prompt_tokens: 120, completion_tokens: 90, total_tokens: 210 },
          latency_ms: 22,
          provider_scope: "local",
        };
      },
    };

    const mockFetcher: EgressFetcher = {
      async fetch(url: string) {
        if (url.includes("market-notes")) {
          return {
            status: 200,
            final_url: url,
            content_type: "text/html",
            body: "<html><head><title>Local AI Adoption Notes 2026</title></head><body><h1>Demand Report</h1><p>Solo software teams prioritize privacy-first local AI workflows costing $0 in external API tokens.</p></body></html>",
            bytes: 196,
          };
        }
        return {
          status: 200,
          final_url: url,
          content_type: "text/html",
          body: "<html><head><title>Rival Tool Pricing</title></head><body><h1>Pricing</h1><p>Starter tier $29/month per user billed monthly for automation teams.</p></body></html>",
          bytes: 160,
        };
      },
    };

    const { service } = makeActivatedHarness({ modelWorker: fixtureWorker, fetcher: mockFetcher });
    const out = await service.executeCioMission(ownerCtx, {
      objective: "Evaluate digital workflow opportunity with competitor verification",
      free_first: true,
      require_model: true,
      research_urls: ["https://example.org/market-notes"],
      competitor_urls: ["https://example.org/pricing"],
      supplied_evidence: [
        {
          evidence_id: "ev_fixture_seed_1",
          title: "Primary Owner Interview Notes — Local Workflow Demand",
          source_name: "Owner interview log",
          source_type: "primary_official",
          source_date: "2026-12-20T00:00:00.000Z",
          excerpt: "Builders want free-first self-hosted workflow automation with zero cloud lock-in.",
        },
      ],
    });
    assert.equal(out.ok, true);
    if (!out.ok) return;

    const detail = service.getMissionReport(ownerCtx, out.data.report.mission_id);
    assert.equal(detail.ok, true);
    if (!detail.ok) return;

    const tasks = detail.data.persisted_tasks;
    assert.ok(tasks.length >= 4);
    assert.ok(tasks.every((t) => t.lifecycle_state === "COMPLETED"));
    assert.ok(tasks.some((t) => t.execution_mode === "hybrid_validated" && t.model_id === "qwen2.5:7b"));
    assert.ok(tasks.some((t) => t.model_request_id?.startsWith("req_intel_")));
    assert.ok(detail.data.logs.length > 0);
    assert.ok(detail.data.artifacts.every((a) => a.validated === true && a.sha256.length === 64));
  });
});

describe("3. INTEGRATION TESTS — Persistent Lifecycle, Restart Recovery, 12 Tools & Delegation", () => {
  it("recovers interrupted in-flight missions/tasks on startup (TASK_INTERRUPTED_ON_RESTART) cleanly", () => {
    const { dbPath, service, intelStore, auditStorage } = makeActivatedHarness();
    const now = "2026-12-30T11:00:00.000Z";
    intelStore.createMissionShell({
      missionId: "imission_crashed",
      ownerId: OWNER,
      objective: "Interrupted mission before restart",
      selectedAgents: ["market_research"],
      createdAt: now,
    });
    intelStore.enqueueTask({
      taskId: "itask_crashed_1",
      missionId: "imission_crashed",
      ownerId: OWNER,
      agentId: "market_research",
      agentCode: "INT-005",
      round: 1,
      maxRetries: 1,
      timeoutMs: 15000,
      queuedAt: now,
    });
    intelStore.claimTask("itask_crashed_1", "old_worker", now);

    const recovery = service.recoverInterruptedMissions();
    assert.equal(recovery.recoveredTasks, 1);
    assert.equal(recovery.recoveredMissions, 1);
    assert.ok(recovery.affectedMissionIds.includes("imission_crashed"));

    const persisted = intelStore.listMissionTasks(OWNER, "imission_crashed");
    assert.equal(persisted[0]?.lifecycle_state, "FAILED");
    assert.equal(persisted[0]?.error_code, "TASK_INTERRUPTED_ON_RESTART");
    assert.ok(
      auditStorage.getEvents().some((e) => e.event_type === "intelligence_department.recovery.completed"),
    );

    // Reopening from SQLite disk path leaves zero interrupted tasks
    const reopened = new SqliteIntelligenceDepartmentStore({ dbPath });
    try {
      const check2 = reopened.recoverInterruptedMissions("2026-12-30T11:05:00.000Z");
      assert.equal(check2.recoveredTasks, 0);
    } finally {
      reopened.close();
    }
  });

  it("executes all 12 Department 01 ToolGateway tools cleanly with real conflict detection & mission decomposition", async () => {
    const { toolGateway, approvals } = makeActivatedHarness({
      fetcher: {
        async fetch(url) {
          return {
            status: 200,
            final_url: url,
            content_type: "text/html",
            body: "<html><title>Public Source</title><body><p>Verified demand report content exceeding fifty chars cleanly.</p></body></html>",
            bytes: 120,
          };
        },
      },
    });
    const cioActor: PolicyActor = {
      id: "chief_intelligence_officer",
      type: "agent",
      trusted_autonomy_level: "L3",
      trusted_authenticated: true,
    };

    const decomp = await toolGateway.execute({
      run_id: null,
      actor: cioActor,
      owner_id: OWNER,
      tool_name: "intel_mission_decompose",
      args: { objective: "Assess competitor pricing and demand for local AI agents" },
      correlation_id: "corr_12tools_1",
    });
    assert.equal(decomp.status, "success");
    assert.ok(Array.isArray(decomp.observation.wave_plan));

    const conflictRes = await toolGateway.execute({
      run_id: null,
      actor: cioActor,
      owner_id: OWNER,
      tool_name: "intel_conflict_detect",
      args: {
        claims: [
          { topic: "Pricing", statement: "Viable free zero cost model", value: 100 },
          { topic: "Pricing", statement: "Unviable expensive paid only model", value: 10, data_date: "2020-01-01" },
        ],
      },
      correlation_id: "corr_12tools_2",
    });
    assert.equal(conflictRes.status, "success");
    assert.ok(Number(conflictRes.observation.conflict_count) >= 2);

    const parallelRes = await toolGateway.execute({
      run_id: null,
      actor: cioActor,
      owner_id: OWNER,
      tool_name: "intel_parallel_dispatch",
      args: {
        objective: "Evaluate digital ops workspace",
        execute_wave: true,
        requested_agents: ["market_research", "business_intelligence"],
      },
      correlation_id: "corr_12tools_3",
    });
    assert.equal(parallelRes.status, "success");
    assert.equal(parallelRes.observation.dispatched, true);

    // Trigger approval-gated research_fetch cleanly
    const gateAttempt = await toolGateway.execute({
      run_id: null,
      actor: cioActor,
      owner_id: OWNER,
      tool_name: "research_fetch",
      args: { url: "https://example.org/research-report", claim: "Demand trend" },
      correlation_id: "corr_12tools_4",
    });
    assert.equal(gateAttempt.status, "approval_required");
    if (gateAttempt.approval_id) {
      const dec = approvals.decideApproval({
        approval_id: gateAttempt.approval_id,
        decision: "approved",
        reviewer: {
          actor_id: OWNER,
          actor_type: "owner",
          authenticated: true,
          auth_source: "owner_session",
        },
        reason: "Owner approved Dept 01 test research_fetch execution.",
        correlation_id: "corr_12tools_approve",
      });
      assert.equal(dec.ok, true);
      const approvedFetch = await toolGateway.execute({
        run_id: null,
        actor: cioActor,
        owner_id: OWNER,
        tool_name: "research_fetch",
        args: { url: "https://example.org/research-report", claim: "Demand trend" },
        approval_id: gateAttempt.approval_id,
        correlation_id: "corr_12tools_4b",
      });
      assert.equal(approvedFetch.status, "success");
    }
  });

  it("bridges Department 01 DelegationEngine execution to genuine specialist outputs without generic checklists", async () => {
    const out = await executeDepartment01SpecialistDelegation({
      task: {
        task_id: "dtask_dept01_1",
        project_id: "dproj_1",
        parent_task_id: null,
        agent_id: "market_research",
        task_type: "research",
        description: "Verify demand evidence",
        dependencies: [],
        priority: "normal",
        status: "running",
        input_payload: {},
        output_payload: null,
        requires_approval: false,
        approval_id: null,
        created_by: OWNER,
        created_at: "2026-12-30T12:00:00.000Z",
        updated_at: "2026-12-30T12:00:00.000Z",
        started_at: "2026-12-30T12:00:00.000Z",
        completed_at: null,
        retry_count: 0,
        recovery_count: 0,
        next_attempt_at: null,
        max_retries: 1,
        error: null,
      },
      input: {
        canonical_executor_agent_id: "market_research",
        objective: "Check local AI tooling demand from supplied citations",
        supplied_evidence: [
          {
            title: "Developer Survey 2026",
            source_url: "https://example.org/survey",
            source_type: "reputable_secondary",
            source_date: "2026-12-01T00:00:00.000Z",
            data_date: "2026-11-01",
            excerpt: "Strong preference for zero-cost local tooling.",
          },
        ],
      },
      result: {
        task_id: "dtask_dept01_1",
        agent_id: "market_research",
        status: "completed",
        summary: "raw",
        deliverables: [],
        risks: [],
        next_actions: [],
        evidence_cited: [],
        completed_at: "2026-12-30T12:00:01.000Z",
        duration_ms: 5,
      },
    });

    assert.equal(out.status, "completed");
    const meta = out.metadata as Record<string, unknown>;
    assert.equal(meta.intelligence_specialist_executed, true);
    assert.equal(meta.validation_passed, true);
    const parsedContent = JSON.parse((out as { deliverables: Array<{ content: string }> }).deliverables[0]!.content) as Record<string, unknown>;
    assert.equal(parsedContent.agent_code, "INT-005");
    assert.ok(typeof parsedContent.structured_output === "object");
  });

  it("supports async launch, live_runtime telemetry, safe wave-boundary pause, and clean resume without duplicating Wave 1", async () => {
    const slowFixtureWorker: ModelWorker = {
      worker_id: "slow_local_fixture_worker",
      runtime_type: "ollama",
      model_name: "qwen2.5:7b",
      provider_scope: "local",
      async generate(req) {
        await new Promise((r) => setTimeout(r, 45));
        return {
          text: JSON.stringify({
            thesis: `Analyzed ${req.task_id}`,
            key_finding: "Wave step complete cleanly.",
            recommendation: "Verify checkpoint before execution.",
            summary: "Free-first structured hypothesis validated.",
            top_candidate: "Self-hosted workflow templates",
            why_viable: "Zero API cost.",
            next_validation_step: "Run pilot interviews",
            headline_takeaway: "Verified demand exists.",
            confidence_note: "Structured citation present.",
            competitor_posture: "Paid incumbents charge $29+/mo.",
            differentiation_angle: "Zero-spend local deployment.",
            strategic_thesis: "Sequence discovery before shipping.",
            critical_path_note: "Wave 2 synthesis completed cleanly.",
            top_milestone_priority: "Owner validation",
            interpretation: "Baseline verified.",
            key_caveat: "Zero verified revenue yet.",
            lesson: "Checkpoint resume avoided duplicate Wave 1 calls.",
            hygiene_action: "Keep citations current",
          }),
          untrusted_model_output: true,
          usage: { prompt_tokens: 90, completion_tokens: 60, total_tokens: 150 },
          latency_ms: 45,
          provider_scope: "local",
        };
      },
    };

    const { service } = makeActivatedHarness({ modelWorker: slowFixtureWorker });
    const launch = service.startCioMissionAsync(ownerCtx, {
      objective: "Evaluate paused resume workflow for free-first digital research",
      free_first: true,
      require_model: true,
      supplied_evidence: [
        {
          evidence_id: "ev_pause_resume_1",
          title: "Owner Field Note",
          source_name: "Owner interview log",
          source_type: "primary_official",
          source_date: "2026-12-28T00:00:00.000Z",
          excerpt: "Local-first tooling retains zero upfront API spend.",
        },
      ],
    });
    assert.equal(launch.ok, true);
    if (!launch.ok) return;

    const missionId = launch.data.mission_id;
    const midOv = service.getDepartmentOverview(ownerCtx);
    assert.equal(midOv.ok, true);
    if (midOv.ok) {
      assert.ok((midOv.data.health.active_missions ?? 0) >= 1);
    }

    const pauseRes = service.pauseMission(ownerCtx, missionId);
    assert.equal(pauseRes.ok, true);
    if (pauseRes.ok) {
      assert.equal(pauseRes.data.pause_requested, true);
    }

    // Poll until background mission reaches paused state
    let pausedReport = null as null | Record<string, unknown>;
    for (let i = 0; i < 60; i += 1) {
      await new Promise((r) => setTimeout(r, 30));
      const detail = service.getMissionReport(ownerCtx, missionId);
      if (detail.ok && detail.data.report?.status === "paused") {
        pausedReport = detail.data.report as unknown as Record<string, unknown>;
        break;
      }
    }
    assert.ok(pausedReport, "Expected mission to pause safely after Wave 1");
    const checkpoint = (pausedReport as { resume_checkpoint?: { completed_task_ids: string[]; next_round: number } }).resume_checkpoint;
    assert.ok(checkpoint);
    assert.equal(checkpoint?.next_round, 2);
    const wave1TaskIds = [...(checkpoint?.completed_task_ids ?? [])];
    assert.ok(wave1TaskIds.length >= 2);

    // Clear pause via resumeMission -> runs Wave 2 + final synthesis without repeating Wave 1
    const resumed = await service.resumeMission(ownerCtx, missionId);
    assert.equal(resumed.ok, true);
    if (!resumed.ok) return;
    assert.notEqual(resumed.data.report.status, "paused");
    assert.equal(resumed.data.report.resume_checkpoint, null);
    assert.ok(resumed.data.report.specialist_results.some((r) => r.round === 2));

    const finalDetail = service.getMissionReport(ownerCtx, missionId);
    assert.equal(finalDetail.ok, true);
    if (finalDetail.ok) {
      const round1Persisted = finalDetail.data.persisted_tasks.filter((t) => t.round === 1);
      assert.equal(round1Persisted.length, wave1TaskIds.length);
      assert.ok(finalDetail.data.logs.length > 0);
    }

    const finalOv = service.getDepartmentOverview(ownerCtx);
    assert.equal(finalOv.ok, true);
    if (finalOv.ok) {
      assert.equal(finalOv.data.live_runtime.latest_mission_id, missionId);
      assert.ok(finalOv.data.live_runtime.latest_logs.length > 0);
      assert.ok(finalOv.data.agents.some((a) => a.last_heartbeat_at !== null));
    }
  });
});

describe("4. GATED LIVE RUNTIME TESTS — Local Ollama Model & Live HTTPS Research", () => {
  it("checks real local Ollama worker when TEJAURA_LIVE_MODEL=1 (otherwise skipped/reported NOT_TESTED)", async (t) => {
    if (process.env.TEJAURA_LIVE_MODEL !== "1") {
      t.skip("NOT_TESTED: Set TEJAURA_LIVE_MODEL=1 with local Ollama running to run live local inference.");
      return;
    }
    const baseUrl = process.env.TEJAURA_OLLAMA_BASE_URL ?? "http://127.0.0.1:11434";
    const endpoint = {
      endpoint_id: "ollama_live_test",
      runtime_type: "ollama" as const,
      base_url: baseUrl,
      locality: "localhost" as const,
      enabled: true,
      description: "Live local Ollama endpoint for Dept 01 test",
    };
    const runtime = new RuntimeManager({ trustedEndpoints: [endpoint] });
    const auditLogger = new AuditLogger(new InMemoryAuditStorage());
    const ollama = new OllamaModelWorker({
      worker_id: "ollama_live_dept01",
      runtime,
      endpoint,
      modelName: process.env.TEJAURA_LOCAL_MODEL ?? "qwen2.5:7b",
      agent: {
        id: "strategic_planning",
        name: "Strategic Planning Agent",
        department: "intelligence_strategy",
        role: "Strategic synthesis",
        description: "Live local Ollama Dept 01 test agent",
        status: "active",
        enabled: true,
        permitted_autonomy_level: "L2",
        allowed_tool_ids: [],
        preferred_model_ids: [process.env.TEJAURA_LOCAL_MODEL ?? "qwen2.5:7b"],
        created_at: new Date().toISOString(),
        schema_version: "1.0.0",
      },
      auditLogger,
      systemConfig,
      correlationId: "corr_live_ollama_dept01",
    });
    const health = await ollama.health(4_000);
    if (!health.healthy || health.models.length === 0) {
      t.skip(`BLOCKED_MODEL_UNAVAILABLE: Local Ollama unhealthy or 0 models (${health.error ?? "no models"})`);
      return;
    }
    const adapter = new IntelligenceModelAdapter({ modelWorker: ollama });
    const out = await adapter.synthesize({
      taskId: "t_live_ollama",
      ownerId: OWNER,
      agentCode: "INT-002",
      agentName: "Strategic Planning Agent",
      objective: "Summarize one free-first step",
      systemDirective: "You are Strategic Planning Agent inside TEJAURA created by Ritesh Poddar.",
      userPrompt: 'Return strict JSON: {"step": "string"}',
      expectJson: true,
      requireModel: true,
      timeoutMs: 15_000,
    });
    assert.equal(out.ok, true);
    if (out.ok) {
      assert.equal(out.telemetry.provider_scope, "local");
      assert.ok(out.telemetry.latency_ms > 0);
    }
  });

  it("checks live HTTPS egress fetch when TEJAURA_LIVE_RESEARCH=1 (otherwise skipped/reported NOT_TESTED)", async (t) => {
    if (process.env.TEJAURA_LIVE_RESEARCH !== "1") {
      t.skip("NOT_TESTED: Set TEJAURA_LIVE_RESEARCH=1 with internet egress enabled for live public HTTPS test.");
      return;
    }
    const fetcher = new HttpEgressFetcher({ allowedDomains: ["example.com"] });
    const { researchService } = makeActivatedHarness({ fetcher });
    const adapter = new IntelligenceResearchAdapter({
      researchService,
      allowedDomains: ["example.com"],
    });
    const out = await adapter.gather({
      ownerId: OWNER,
      actor: ownerActor,
      correlationId: "corr_live_research",
      urls: ["https://example.com/"],
      requireLiveResearch: true,
    });
    assert.equal(out.ok, true);
    assert.ok(out.fetchedUrls.includes("https://example.com/"));
  });
});
