import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, it } from "node:test";

import express from "express";

import { ApprovalService, InMemoryApprovalStore } from "../../core/approvals/index.ts";
import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { applyStage3Migrations } from "../db/migrations.ts";
import {
  EvolutionAnalysisService,
  EvolutionCapabilityService,
  EvolutionExperimentService,
  EvolutionIntegrationService,
  EvolutionSenseService,
  SqliteEvolutionStore,
} from "../evolution/index.ts";
import { LocalProcessExperimentAdapter } from "./support/local-process-experiment-adapter.ts";
import { registerEvolutionRoutes } from "../server/evolution-routes.ts";

const OWNER = "owner_evolution_routes";
const NOW = new Date("2026-11-22T20:00:00.000Z");
const cleanups: Array<() => void> = [];

async function startHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-evolution-routes-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dbPath = path.join(dir, "evolution-routes.db");
  const db = new DatabaseSync(dbPath);
  applyStage3Migrations(db, NOW.toISOString());
  cleanups.push(() => db.close());

  const store = new SqliteEvolutionStore({ dbPath });
  cleanups.push(() => store.close());
  const auditStorage = new InMemoryAuditStorage();
  const auditLogger = new AuditLogger({
    storage: auditStorage,
    clock: () => NOW,
    idGenerator: (() => {
      let n = 0;
      return () => `evt_evolution_routes_${++n}`;
    })(),
  });
  const evolution = new EvolutionSenseService({ store, auditLogger, clock: () => NOW });
  const analysis = new EvolutionAnalysisService({ store, auditLogger, clock: () => NOW });
  const experiments = new EvolutionExperimentService({
    store,
    adapter: new LocalProcessExperimentAdapter(),
    auditLogger,
    clock: () => NOW,
    artifactDir: path.join(dir, "artifacts"),
  });
  const approvals = new ApprovalService({
    designatedOwnerId: OWNER,
    store: new InMemoryApprovalStore(),
    auditLogger,
    clock: () => NOW,
    idGenerator: (() => {
      let n = 0;
      return () => `apr_evolution_routes_${++n}`;
    })(),
  });
  const integration = new EvolutionIntegrationService({
    store,
    approvalsProvider: () => approvals,
    auditLogger,
    clock: () => NOW,
  });
  const capabilities = new EvolutionCapabilityService({
    store,
    auditLogger,
    clock: () => NOW,
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { tejauraSession: unknown }).tejauraSession = { owner_id: OWNER };
    (req as unknown as { tejauraCorrelationId: string }).tejauraCorrelationId = "corr_routes";
    next();
  });
  registerEvolutionRoutes({
    app,
    requireOwnerAuth: () => (_req, _res, next) => next(),
    evolution,
    analysis,
    experiments,
    integration,
    capabilities,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind route test server.");
  cleanups.push(() => server.close());
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    db,
    store,
    auditStorage,
    sense: evolution,
    analysis,
    experiments,
    approvals,
    capabilities,
    integration,
  };
}

async function call(
  baseUrl: string,
  method: string,
  pathname: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

const ACCEPTANCE_CASE_TEST = `import test from 'node:test';
import assert from 'node:assert/strict';
import { expected } from './config.mjs';
import { value } from './solution.mjs';
test('candidate matches expected value', () => {
  assert.equal(value, expected);
});
`;

const ACCEPTANCE_BASELINE = {
  files: [
    {
      path: "solution.mjs",
      content:
        "import { expected, baselineMode } from './config.mjs';\nexport const value = baselineMode ? expected : -1;\n",
    },
  ],
  test_command: "node --test" as const,
};

const ACCEPTANCE_CANDIDATE = {
  files: [
    {
      path: "solution.mjs",
      content: "import { expected } from './config.mjs';\nexport const value = expected;\n",
    },
  ],
  test_command: "node --test" as const,
};

function insertRun(db: DatabaseSync, runId: string): void {
  db.prepare(
    `INSERT INTO agent_runs (
      run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
      version, error_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    runId,
    OWNER,
    "research",
    "Route test objective",
    "blocked",
    4,
    "{}",
    1,
    JSON.stringify({ code: "RUN_FAILED", message: "blocked" }),
    "2026-11-22T18:00:00.000Z",
    "2026-11-22T18:00:00.000Z",
  );
}

describe("Evolution Phase 1-7 routes and acceptance", () => {
  it("serves overview, sensing, signal list, and signal detail from persisted records", async () => {
    const h = await startHarness();
    insertRun(h.db, "run_1");
    insertRun(h.db, "run_2");
    insertRun(h.db, "run_3");
    h.db
      .prepare(
        `INSERT INTO agent_runs (
          run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
          version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "run_4",
        OWNER,
        "research",
        "Successful route test objective",
        "done",
        4,
        "{}",
        1,
        "2026-11-22T18:01:00.000Z",
        "2026-11-22T18:01:00.000Z",
      );

    const empty = await call(h.baseUrl, "GET", "/api/evolution/overview");
    assert.equal(empty.status, 200);
    assert.equal((empty.json.data as { counts: { total: number } }).counts.total, 0);

    const sensed = await call(h.baseUrl, "POST", "/api/evolution/sense", { window_hours: 24 });
    assert.equal(sensed.status, 200);
    assert.equal((sensed.json.data as { created: number }).created, 1);

    const overview = await call(h.baseUrl, "GET", "/api/evolution/overview");
    assert.equal(overview.status, 200);
    const overviewData = overview.json.data as {
      phase: string;
      read_only: boolean;
      counts: { open: number; high: number };
      recent_signals: Array<{ signal_id: string }>;
    };
    assert.equal(overviewData.phase, "phase_1_sensing");
    assert.equal(overviewData.read_only, true);
    assert.equal(overviewData.counts.open, 1);
    assert.equal(overviewData.counts.high, 1);
    assert.equal(overviewData.recent_signals.length, 1);

    const signals = await call(h.baseUrl, "GET", "/api/evolution/signals?status=open");
    assert.equal(signals.status, 200);
    const signalList = (signals.json.data as { signals: Array<{ signal_id: string }> }).signals;
    assert.equal(signalList.length, 1);

    const detail = await call(
      h.baseUrl,
      "GET",
      `/api/evolution/signals/${encodeURIComponent(signalList[0]!.signal_id)}`,
    );
    assert.equal(detail.status, 200);
    assert.equal(
      (detail.json.data as { signal: { metric_key: string } }).signal.metric_key,
      "agent_failure_rate",
    );
  });

  it("analyzes signals, creates a proposal, and validates experiment requests", async () => {
    const h = await startHarness();
    insertRun(h.db, "run_1");
    insertRun(h.db, "run_2");
    insertRun(h.db, "run_3");
    h.db
      .prepare(
        `INSERT INTO agent_runs (
          run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
          version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "run_4",
        OWNER,
        "research",
        "Successful route test objective",
        "done",
        4,
        "{}",
        1,
        "2026-11-22T18:01:00.000Z",
        "2026-11-22T18:01:00.000Z",
      );

    const sensed = await call(h.baseUrl, "POST", "/api/evolution/sense", { window_hours: 24 });
    assert.equal(sensed.status, 200);
    const analyzed = await call(h.baseUrl, "POST", "/api/evolution/analyze");
    assert.equal(analyzed.status, 200);
    assert.equal((analyzed.json.data as { findings_created: number }).findings_created, 1);

    const findings = await call(h.baseUrl, "GET", "/api/evolution/findings");
    assert.equal(findings.status, 200);
    const findingList = (findings.json.data as { findings: Array<{ finding_id: string }> })
      .findings;
    assert.equal(findingList.length, 1);

    const proposed = await call(h.baseUrl, "POST", "/api/evolution/proposals", {
      finding_id: findingList[0]!.finding_id,
    });
    assert.equal(proposed.status, 201);
    const proposal = (proposed.json.data as { proposal: { proposal_id: string } }).proposal;
    assert.ok(proposal.proposal_id);

    const proposals = await call(h.baseUrl, "GET", "/api/evolution/proposals");
    assert.equal(proposals.status, 200);
    assert.equal((proposals.json.data as { proposals: unknown[] }).proposals.length, 1);

    const createdCase = await call(h.baseUrl, "POST", "/api/evolution/benchmark-cases", {
      name: "Route benchmark case",
      task_type: "sandbox_js",
      input: {
        files: [
          {
            path: "case.test.mjs",
            content: "import test from 'node:test';\ntest('ok', () => {});\n",
          },
        ],
        test_command: "node --test",
      },
    });
    assert.equal(createdCase.status, 201);

    const insufficient = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposal.proposal_id)}/experiment`,
      {
        task_type: "sandbox_js",
        baseline: { files: [], test_command: "node --test" },
        candidate: { files: [], test_command: "node --test" },
        min_sample_size: 30,
        min_confidence: 0.95,
      },
    );
    assert.equal(insufficient.status, 400);
    assert.equal(insufficient.json.code, "INSUFFICIENT_SAMPLE");
  });

  it("rejects invalid filters and returns 404 for unknown signals", async () => {
    const h = await startHarness();
    const invalid = await call(h.baseUrl, "GET", "/api/evolution/signals?status=bogus");
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.code, "INVALID_SIGNAL_STATUS");

    const missing = await call(h.baseUrl, "GET", "/api/evolution/signals/signal_missing");
    assert.equal(missing.status, 404);
    assert.equal(missing.json.code, "EVOLUTION_SIGNAL_NOT_FOUND");

    const invalidWindow = await call(h.baseUrl, "POST", "/api/evolution/sense", {
      window_hours: 0,
    });
    assert.equal(invalidWindow.status, 400);
    assert.equal(invalidWindow.json.code, "INVALID_WINDOW");
  });

  it("requests owner approval, applies with a rollback artifact, and serves applications", async () => {
    const h = await startHarness();
    insertRun(h.db, "run_approval_1");
    insertRun(h.db, "run_approval_2");
    insertRun(h.db, "run_approval_3");
    h.db
      .prepare(
        `INSERT INTO agent_runs (
          run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
          version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "run_approval_4",
        OWNER,
        "research",
        "Approval route success",
        "done",
        4,
        "{}",
        1,
        "2026-11-22T18:01:00.000Z",
        "2026-11-22T18:01:00.000Z",
      );

    const sensed = await call(h.baseUrl, "POST", "/api/evolution/sense", { window_hours: 24 });
    assert.equal(sensed.status, 200);
    const analyzed = await call(h.baseUrl, "POST", "/api/evolution/analyze");
    assert.equal(analyzed.status, 200);
    const finding = (analyzed.json.data as { findings: Array<{ finding_id: string }> })
      .findings[0]!;
    const created = await call(h.baseUrl, "POST", "/api/evolution/proposals", {
      finding_id: finding.finding_id,
    });
    assert.equal(created.status, 201);
    const proposalId = (created.json.data as { proposal: { proposal_id: string } }).proposal
      .proposal_id;
    const nowIso = NOW.toISOString();
    h.store.updateProposalStatus(proposalId, OWNER, "evaluated", nowIso);

    const notReady = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/request-approval`,
      {},
    );
    assert.equal(notReady.status, 409);
    assert.equal(notReady.json.code, "EXPERIMENT_NOT_PASSED");

    h.store.createExperiment({
      experiment_id: "exp_route_approval",
      proposal_id: proposalId,
      owner_id: OWNER,
      environment: "sandbox",
      baseline_snapshot: { aggregate_sha256: "base" },
      candidate_snapshot: { aggregate_sha256: "candidate" },
      benchmark_case_ids: ["case_1"],
      metrics: {
        target_metric: "pass_rate",
        baseline_pass_rate: 0.5,
        candidate_pass_rate: 1,
        wins: 15,
        losses: 0,
        ties: 15,
        baseline_failures: 15,
        baseline_avg_duration_ms: 100,
        candidate_avg_duration_ms: 90,
        min_sample_size: 30,
        min_confidence: 0.95,
      },
      guardrails: { regression: false, reasons: [] },
      sample_size: 30,
      confidence: 0.999,
      result: "passed",
      artifact_path: "evolution/experiments/exp_route_approval.json",
      artifact_hash: "b".repeat(64),
      detail: "Candidate improved pass rate.",
      started_at: nowIso,
      finished_at: nowIso,
    });
    h.store.updateProposalStatus(proposalId, OWNER, "evaluated", nowIso);

    const request = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/request-approval`,
      { reason: "Owner review required." },
    );
    assert.equal(request.status, 201);
    const requestData = request.json.data as {
      approval: { id: string; status: string };
      proposal: { status: string; approval_id: string | null };
    };
    assert.equal(requestData.approval.status, "pending");
    assert.equal(requestData.proposal.status, "awaiting_approval");
    assert.equal(requestData.proposal.approval_id, requestData.approval.id);

    const decision = h.approvals.decideApproval({
      approval_id: requestData.approval.id,
      decision: "approved",
      reviewer: {
        actor_id: OWNER,
        actor_type: "owner",
        authenticated: true,
        auth_source: "route_test_session",
      },
      reason: "Approved for integration.",
      correlation_id: "corr_route_decision",
    });
    assert.equal(decision.ok, true);

    const listed = await call(h.baseUrl, "GET", "/api/evolution/proposals");
    assert.equal(listed.status, 200);
    const listedProposal = (
      listed.json.data as { proposals: Array<{ proposal_id: string; status: string }> }
    ).proposals.find((proposal) => proposal.proposal_id === proposalId);
    assert.equal(listedProposal?.status, "approved");

    const missingRollback = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/apply`,
      {},
    );
    assert.equal(missingRollback.status, 400);
    assert.equal(missingRollback.json.code, "ROLLBACK_ARTIFACT_REQUIRED");

    const applied = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/apply`,
      {
        rollback_artifact: { strategy: "restore_previous_state" },
        artifact: { change: "test change" },
        monitor_window_hours: 12,
      },
    );
    assert.equal(applied.status, 201);
    const application = applied.json.data as {
      application: { application_id: string; artifact_hash: string; status: string };
      proposal: { status: string };
    };
    assert.equal(application.application.status, "applied");
    assert.equal(application.proposal.status, "applied");
    assert.match(application.application.artifact_hash, /^[a-f0-9]{64}$/);

    const applications = await call(h.baseUrl, "GET", "/api/evolution/applications");
    assert.equal(applications.status, 200);
    assert.equal((applications.json.data as { applications: unknown[] }).applications.length, 1);

    const detail = await call(
      h.baseUrl,
      "GET",
      `/api/evolution/applications/${encodeURIComponent(application.application.application_id)}`,
    );
    assert.equal(detail.status, 200);
    assert.equal(
      (detail.json.data as { application: { artifact_hash: string } }).application.artifact_hash,
      application.application.artifact_hash,
    );

    const storedProposal = h.store.getProposal(proposalId, OWNER)!;
    const metricKey = String(storedProposal.expected_benefit.metric_key);
    const baseline = Number(storedProposal.expected_benefit.baseline_observed);
    h.db.prepare("DELETE FROM evolution_signals WHERE owner_id = ?").run(OWNER);
    h.store.upsertSignal({
      signal_id: "signal_route_monitor",
      owner_id: OWNER,
      source_type: "agent_run",
      source_id: "run_route_monitor",
      metric_key: metricKey,
      title: "Post-application observation",
      detail: "Observed after apply.",
      severity: "medium",
      observed_value: baseline / 2,
      baseline_value: null,
      sample_size: 12,
      evidence: { metric_key: metricKey },
      dedupe_key: "route_monitor_signal",
      detected_at: NOW.toISOString(),
      status: "open",
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });

    const monitored = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/applications/${encodeURIComponent(application.application.application_id)}/monitor`,
      {},
    );
    assert.equal(monitored.status, 200);
    const monitorData = monitored.json.data as {
      check: { status: string; sample_size: number };
      application: { monitor_status: string; status: string };
      proposal: { status: string };
      rolled_back: boolean;
    };
    assert.equal(monitorData.check.status, "passed");
    assert.equal(monitorData.check.sample_size, 12);
    assert.equal(monitorData.application.monitor_status, "verified");
    assert.equal(monitorData.proposal.status, "verified");
    assert.equal(monitorData.rolled_back, false);

    const checks = await call(
      h.baseUrl,
      "GET",
      `/api/evolution/applications/${encodeURIComponent(application.application.application_id)}/monitor-checks`,
    );
    assert.equal(checks.status, 200);
    assert.equal((checks.json.data as { checks: unknown[] }).checks.length, 1);

    const rolledBack = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/applications/${encodeURIComponent(application.application.application_id)}/rollback`,
      { reason: "Route test rollback." },
    );
    assert.equal(rolledBack.status, 200);
    const rollbackData = rolledBack.json.data as {
      application: { status: string };
      proposal: { status: string };
      reason: string;
    };
    assert.equal(rollbackData.application.status, "rolled_back");
    assert.equal(rollbackData.proposal.status, "rolled_back");
    assert.equal(rollbackData.reason, "Route test rollback.");
  });

  it("acceptance: real workflow from sensing to rollback leaves a complete audit trail", async () => {
    const h = await startHarness();
    for (const runId of ["run_accept_1", "run_accept_2", "run_accept_3"]) {
      insertRun(h.db, runId);
    }
    h.db
      .prepare(
        `INSERT INTO agent_runs (
          run_id, owner_id, agent_id, objective, status, max_steps, checkpoint_json,
          version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        "run_accept_4",
        OWNER,
        "research",
        "Acceptance workflow success",
        "done",
        4,
        "{}",
        1,
        "2026-11-22T18:01:00.000Z",
        "2026-11-22T18:01:00.000Z",
      );

    const sensed = await call(h.baseUrl, "POST", "/api/evolution/sense", { window_hours: 24 });
    assert.equal(sensed.status, 200);
    assert.equal((sensed.json.data as { created: number }).created, 1);

    const analyzed = await call(h.baseUrl, "POST", "/api/evolution/analyze");
    assert.equal(analyzed.status, 200);
    const finding = (
      analyzed.json.data as {
        findings: Array<{ finding_id: string; evidence: Record<string, unknown> }>;
      }
    ).findings[0];
    assert.ok(finding);
    assert.equal(finding.evidence.cited_signal_id !== undefined, true);

    const proposed = await call(h.baseUrl, "POST", "/api/evolution/proposals", {
      finding_id: finding.finding_id,
    });
    assert.equal(proposed.status, 201);
    const proposalId = (proposed.json.data as { proposal: { proposal_id: string } }).proposal
      .proposal_id;

    for (let index = 0; index < 30; index += 1) {
      const createdCase = await call(h.baseUrl, "POST", "/api/evolution/benchmark-cases", {
        name: `Acceptance case ${index + 1}`,
        task_type: "sandbox_js",
        input: {
          files: [
            {
              path: "config.mjs",
              content: `export const expected = ${index + 1};\nexport const baselineMode = ${index % 2 === 0};\n`,
            },
            { path: "case.test.mjs", content: ACCEPTANCE_CASE_TEST },
          ],
          test_command: "node --test",
        },
        acceptance_criteria: ["node --test exits 0"],
        scoring_rubric: { metric: "pass_rate" },
        source: "phase_7_acceptance",
      });
      assert.equal(createdCase.status, 201);
    }

    const experiment = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/experiment`,
      {
        task_type: "sandbox_js",
        baseline: ACCEPTANCE_BASELINE,
        candidate: ACCEPTANCE_CANDIDATE,
        min_sample_size: 30,
        min_confidence: 0.95,
        timeout_ms: 20_000,
      },
    );
    assert.equal(experiment.status, 201);
    const experimentData = experiment.json.data as {
      experiment: { result: string; sample_size: number; artifact_hash: string | null };
      results: unknown[];
      proposal: { status: string };
    };
    assert.equal(experimentData.experiment.result, "passed");
    assert.equal(experimentData.experiment.sample_size, 30);
    assert.equal(experimentData.results.length, 30);
    assert.match(experimentData.experiment.artifact_hash ?? "", /^[a-f0-9]{64}$/);
    assert.equal(experimentData.proposal.status, "evaluated");

    const requested = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/request-approval`,
      { reason: "Phase 7 acceptance owner review." },
    );
    assert.equal(requested.status, 201);
    const requestData = requested.json.data as {
      approval: { id: string; status: string };
      proposal: { status: string; approval_id: string | null };
    };
    assert.equal(requestData.approval.status, "pending");
    assert.equal(requestData.proposal.status, "awaiting_approval");
    assert.equal(requestData.proposal.approval_id, requestData.approval.id);

    const decision = h.approvals.decideApproval({
      approval_id: requestData.approval.id,
      decision: "approved",
      reviewer: {
        actor_id: OWNER,
        actor_type: "owner",
        authenticated: true,
        auth_source: "phase_7_acceptance",
      },
      reason: "Approved for acceptance integration.",
      correlation_id: "corr_acceptance_decision",
    });
    assert.equal(decision.ok, true);

    const approvedList = await call(h.baseUrl, "GET", "/api/evolution/proposals");
    assert.equal(approvedList.status, 200);
    const approvedProposal = (
      approvedList.json.data as { proposals: Array<{ proposal_id: string; status: string }> }
    ).proposals.find((proposal) => proposal.proposal_id === proposalId);
    assert.equal(approvedProposal?.status, "approved");

    const applied = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/proposals/${encodeURIComponent(proposalId)}/apply`,
      {
        rollback_artifact: { strategy: "restore_previous_state", snapshot: "acceptance" },
        artifact: { change: "acceptance change" },
        monitor_window_hours: 12,
      },
    );
    assert.equal(applied.status, 201);
    const appliedData = applied.json.data as {
      application: { application_id: string; artifact_hash: string; status: string };
      proposal: { status: string };
    };
    assert.equal(appliedData.application.status, "applied");
    assert.equal(appliedData.proposal.status, "applied");
    assert.match(appliedData.application.artifact_hash, /^[a-f0-9]{64}$/);

    const storedProposal = h.store.getProposal(proposalId, OWNER);
    assert.ok(storedProposal);
    const metricKey = String(storedProposal.expected_benefit.metric_key);
    const baseline = Number(storedProposal.expected_benefit.baseline_observed);
    h.db.prepare("DELETE FROM evolution_signals WHERE owner_id = ?").run(OWNER);
    h.store.upsertSignal({
      signal_id: "signal_acceptance_monitor",
      owner_id: OWNER,
      source_type: "agent_run",
      source_id: "run_acceptance_monitor",
      metric_key: metricKey,
      title: "Acceptance post-application observation",
      detail: "Observed after the approved change.",
      severity: "medium",
      observed_value: baseline / 2,
      baseline_value: null,
      sample_size: 12,
      evidence: { metric_key: metricKey },
      dedupe_key: "acceptance_monitor_signal",
      detected_at: NOW.toISOString(),
      status: "open",
      created_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });

    const monitored = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/applications/${encodeURIComponent(appliedData.application.application_id)}/monitor`,
      {},
    );
    assert.equal(monitored.status, 200);
    const monitoredData = monitored.json.data as {
      check: { status: string; sample_size: number };
      application: { monitor_status: string; status: string };
      proposal: { status: string };
      rolled_back: boolean;
    };
    assert.equal(monitoredData.check.status, "passed");
    assert.equal(monitoredData.check.sample_size, 12);
    assert.equal(monitoredData.application.monitor_status, "verified");
    assert.equal(monitoredData.proposal.status, "verified");
    assert.equal(monitoredData.rolled_back, false);

    const rolledBack = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/applications/${encodeURIComponent(appliedData.application.application_id)}/rollback`,
      { reason: "Acceptance rollback rehearsal." },
    );
    assert.equal(rolledBack.status, 200);
    const rolledBackData = rolledBack.json.data as {
      application: { status: string };
      proposal: { status: string };
      reason: string;
    };
    assert.equal(rolledBackData.application.status, "rolled_back");
    assert.equal(rolledBackData.proposal.status, "rolled_back");
    assert.equal(rolledBackData.reason, "Acceptance rollback rehearsal.");

    const events = h.auditStorage.getEvents().map((event) => event.event_type);
    for (const expectedEvent of [
      "evolution.sense.completed",
      "evolution.analysis.completed",
      "evolution.proposal.created",
      "evolution.benchmark.created",
      "evolution.experiment.started",
      "evolution.experiment.completed",
      "evolution.approval.requested",
      "evolution.approval.granted",
      "evolution.change.applied",
      "evolution.monitor.checked",
      "evolution.change.rolled_back",
    ]) {
      assert.ok(events.includes(expectedEvent), `missing audit event: ${expectedEvent}`);
    }
  });

  it("returns 404 for approval requests on unknown proposals", async () => {
    const h = await startHarness();
    const response = await call(
      h.baseUrl,
      "POST",
      "/api/evolution/proposals/prop_missing/request-approval",
      {},
    );
    assert.equal(response.status, 404);
    assert.equal(response.json.code, "EVOLUTION_PROPOSAL_NOT_FOUND");
  });

  it("registers, benchmarks, and promotes capability and agent versions through the API", async () => {
    const h = await startHarness();
    const registered = await call(h.baseUrl, "POST", "/api/evolution/capabilities", {
      key: "route_capability",
      name: "Route capability",
      category: "workflow",
      permissions: ["project:read"],
      definition: { prompt: "Draft a route summary." },
    });
    assert.equal(registered.status, 201);
    const capability = (
      registered.json.data as {
        capability: { capability_id: string; status: string };
      }
    ).capability;
    assert.equal(capability.status, "proposed");

    const versioned = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/capabilities/${encodeURIComponent(capability.capability_id)}/versions`,
      {
        definition: { prompt: "Draft a route summary with evidence." },
        benchmark_score: 0.9,
        benchmark_sample_size: 4,
      },
    );
    assert.equal(versioned.status, 201);
    const versions = (
      versioned.json.data as {
        versions: Array<{ version_id: string; version: number; status: string }>;
      }
    ).versions;
    const versionTwo = versions.find((version) => version.version === 2);
    assert.ok(versionTwo);
    assert.equal(versionTwo.status, "benchmarked");

    const promoted = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/capabilities/${encodeURIComponent(capability.capability_id)}/versions/${encodeURIComponent(versionTwo.version_id)}/promote`,
      {},
    );
    assert.equal(promoted.status, 200);
    assert.equal(
      (promoted.json.data as { capability: { health: string; version: number } }).capability.health,
      "healthy",
    );

    const listed = await call(h.baseUrl, "GET", "/api/evolution/capabilities");
    assert.equal(listed.status, 200);
    assert.equal((listed.json.data as { capabilities: unknown[] }).capabilities.length, 1);

    const performance = await call(h.baseUrl, "POST", "/api/evolution/models/performance", {
      model_id: "local-coder-7b",
      task_type: "code_generation",
      sample_size: 4,
      success_count: 3,
      failure_count: 1,
      quality_score: 0.82,
      avg_latency_ms: 110,
    });
    assert.equal(performance.status, 201);
    const models = await call(h.baseUrl, "GET", "/api/evolution/models?task_type=code_generation");
    assert.equal(models.status, 200);
    assert.equal((models.json.data as { performance: unknown[] }).performance.length, 1);

    const agent = await call(h.baseUrl, "POST", "/api/evolution/agents", {
      agent_id: "agent_route",
      definition: { system_prompt: "Route agent." },
    });
    assert.equal(agent.status, 201);
    const agentVersion = (
      agent.json.data as {
        agent_version: { agent_version_id: string; status: string };
      }
    ).agent_version;
    assert.equal(agentVersion.status, "draft");

    const benchmarked = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/agents/${encodeURIComponent(agentVersion.agent_version_id)}/benchmark`,
      { benchmark_score: 0.9, sample_size: 4 },
    );
    assert.equal(benchmarked.status, 200);
    assert.equal(
      (benchmarked.json.data as { agent_version: { status: string } }).agent_version.status,
      "benchmarked",
    );

    const agentPromoted = await call(
      h.baseUrl,
      "POST",
      `/api/evolution/agents/${encodeURIComponent(agentVersion.agent_version_id)}/promote`,
      {},
    );
    assert.equal(agentPromoted.status, 200);
    assert.equal(
      (agentPromoted.json.data as { agent_version: { status: string } }).agent_version.status,
      "active",
    );
  });

  it("returns 404 for an unknown capability detail", async () => {
    const h = await startHarness();
    const response = await call(h.baseUrl, "GET", "/api/evolution/capabilities/cap_missing");
    assert.equal(response.status, 404);
    assert.equal(response.json.code, "EVOLUTION_CAPABILITY_NOT_FOUND");
  });
});

after(() => {
  for (const cleanup of cleanups.reverse()) cleanup();
});
