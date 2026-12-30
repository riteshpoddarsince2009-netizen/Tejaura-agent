import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import {
  ExternalBuilderClient,
  HumanTriggeredBuilderClient,
  SelfBuildService,
  SqliteSelfBuildStore,
  validateBuildBrief,
  type BuilderClient,
  type BuildBriefInput,
  type BuilderSubmitResult,
} from "../self-build/index.ts";

const OWNER = "owner_self_build";
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const },
  owner_id: OWNER,
  correlation_id: "corr_self_build_owner",
};

const agentCtx = {
  actor: { id: "agent_self_build", type: "agent" as const },
  owner_id: OWNER,
  correlation_id: "corr_self_build_agent",
};

function brief(overrides: Partial<BuildBriefInput> = {}): BuildBriefInput {
  return {
    problem: "The operator cannot export a project audit trail.",
    capability_gap: "No export endpoint exists.",
    evidence_refs: ["docs/tejaura-forge/PHASE_15_SELF_BUILD.md"],
    acceptance_tests: ["GET /api/projects/:id/export returns a signed JSON archive"],
    files_likely_touched: ["control-plane/projects/project-routes.ts"],
    rollback_plan: "Revert the commit and remove the export route.",
    ...overrides,
  };
}

class CountingBuilder implements BuilderClient {
  readonly mode = "external" as const;
  readonly providerId = "counting_builder";
  calls = 0;

  async submit(): Promise<BuilderSubmitResult> {
    this.calls += 1;
    return { ok: true, status: "queued", external_ref: "external-1" };
  }
}

function harness(
  options: {
    builderClient?: BuilderClient;
    allowExternalBuilder?: boolean;
    dailyLimit?: number;
    paused?: boolean;
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-self-build-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteSelfBuildStore({ dbPath: path.join(dir, "self-build.db") });
  cleanups.push(() => store.close());
  const service = new SelfBuildService({
    store,
    builderClient: options.builderClient ?? new HumanTriggeredBuilderClient(),
    allowExternalBuilder: options.allowExternalBuilder ?? false,
    dailyLimit: options.dailyLimit ?? 5,
    killSwitch: { isPaused: () => options.paused ?? false },
    auditLogger: new AuditLogger({
      storage: new InMemoryAuditStorage(),
      clock: () => new Date("2026-11-22T18:00:00.000Z"),
    }),
    clock: () => new Date("2026-11-22T18:00:00.000Z"),
  });
  return { service, store };
}

after(() => {
  for (const cleanup of cleanups) cleanup();
});

describe("Self-build delegation", () => {
  it("rejects a build brief without acceptance tests", () => {
    const result = validateBuildBrief(brief({ acceptance_tests: [] }));
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "ACCEPTANCE_TESTS_REQUIRED");
  });

  it("does not call an external builder without explicit authorization", async () => {
    const builder = new CountingBuilder();
    const h = harness({ builderClient: builder, allowExternalBuilder: false });
    const created = h.service.createBrief(ownerCtx, brief());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const submitted = await h.service.submitBrief(ownerCtx, created.data.brief.brief_id);
    assert.equal(submitted.ok, false);
    if (submitted.ok) return;
    assert.equal(submitted.code, "EXTERNAL_BUILDER_NOT_AUTHORIZED");
    assert.equal(builder.calls, 0);
  });

  it("never returns the builder token to the caller", async () => {
    const token = "ghp_super_secret_builder_token";
    const builder = new ExternalBuilderClient({
      tokenReader: () => token,
      endpoint: "https://builder.invalid/jobs",
      repo: "tejaura/ecosystem",
      fetchImpl: (async (_url: string, init: RequestInit) => {
        assert.equal((init.headers as Record<string, string>).authorization, `Bearer ${token}`);
        return new Response(JSON.stringify({ id: "builder-job-1" }), { status: 202 });
      }) as typeof fetch,
    });
    const h = harness({ builderClient: builder, allowExternalBuilder: true });
    const created = h.service.createBrief(ownerCtx, brief());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const submitted = await h.service.submitBrief(ownerCtx, created.data.brief.brief_id);
    assert.equal(submitted.ok, true);
    if (!submitted.ok) return;
    assert.equal(submitted.data.job.external_ref, "builder-job-1");
    assert.equal(JSON.stringify(submitted).includes(token), false);
    assert.equal(JSON.stringify(h.service.listJobs(ownerCtx)).includes(token), false);
  });

  it("enforces one build in flight", async () => {
    const h = harness();
    const first = h.service.createBrief(ownerCtx, brief());
    const second = h.service.createBrief(
      ownerCtx,
      brief({ problem: "A second distinct problem." }),
    );
    assert.equal(first.ok && second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.equal((await h.service.submitBrief(ownerCtx, first.data.brief.brief_id)).ok, true);
    const blocked = await h.service.submitBrief(ownerCtx, second.data.brief.brief_id);
    assert.equal(blocked.ok, false);
    if (blocked.ok) return;
    assert.equal(blocked.code, "BUILD_ALREADY_IN_FLIGHT");
  });

  it("enforces the daily brief limit", () => {
    const h = harness({ dailyLimit: 1 });
    assert.equal(h.service.createBrief(ownerCtx, brief()).ok, true);
    const second = h.service.createBrief(
      ownerCtx,
      brief({ problem: "A second distinct problem." }),
    );
    assert.equal(second.ok, false);
    if (second.ok) return;
    assert.equal(second.code, "BUILD_DAILY_LIMIT_REACHED");
  });

  it("refuses to submit while the kill switch is paused", async () => {
    const h = harness({ paused: true });
    const created = h.service.createBrief(ownerCtx, brief());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const submitted = await h.service.submitBrief(ownerCtx, created.data.brief.brief_id);
    assert.equal(submitted.ok, false);
    if (submitted.ok) return;
    assert.equal(submitted.code, "OPERATIONS_PAUSED");
  });

  it("requires sandbox tests and independent review before completion", async () => {
    const h = harness();
    const created = h.service.createBrief(ownerCtx, brief());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const submitted = await h.service.submitBrief(ownerCtx, created.data.brief.brief_id);
    assert.equal(submitted.ok, true);
    if (!submitted.ok) return;
    const noTests = h.service.completeJob(ownerCtx, submitted.data.job.job_id, {
      test_evidence: [],
      review_evidence: ["review-1"],
    });
    assert.equal(noTests.ok, false);
    if (noTests.ok) return;
    assert.equal(noTests.code, "TESTS_REQUIRED");
    const noReview = h.service.completeJob(ownerCtx, submitted.data.job.job_id, {
      test_evidence: ["npm test"],
      review_evidence: [],
    });
    assert.equal(noReview.ok, false);
    if (noReview.ok) return;
    assert.equal(noReview.code, "INDEPENDENT_REVIEW_REQUIRED");
    const completed = h.service.completeJob(ownerCtx, submitted.data.job.job_id, {
      test_evidence: ["npm test"],
      review_evidence: ["review-1"],
    });
    assert.equal(completed.ok, true);
  });

  it("denies agents submission and self-approval or merge", async () => {
    const h = harness();
    const created = h.service.createBrief(agentCtx, brief());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const submitted = await h.service.submitBrief(agentCtx, created.data.brief.brief_id);
    assert.equal(submitted.ok, false);
    if (submitted.ok) return;
    assert.equal(submitted.code, "OWNER_ONLY");
    assert.equal(h.service.approveJob().ok, false);
    assert.equal(h.service.mergeJob().ok, false);
  });
});
