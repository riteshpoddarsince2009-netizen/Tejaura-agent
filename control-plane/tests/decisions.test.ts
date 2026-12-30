import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import { DecisionService, SqliteDecisionStore } from "../decisions/index.ts";

const OWNER = "owner_decisions";
const cleanups: Array<() => void> = [];

const ownerCtx = {
  actor: { id: OWNER, type: "owner" as const, trusted_autonomy_level: "L4" as const },
  owner_id: OWNER,
  correlation_id: "corr_decisions_owner",
};
const agentCtx = {
  actor: { id: "agent_decisions", type: "agent" as const, trusted_autonomy_level: "L3" as const },
  owner_id: OWNER,
  correlation_id: "corr_decisions_agent",
};

after(() => {
  for (const cleanup of cleanups) cleanup();
});

function service(): DecisionService {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-decisions-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SqliteDecisionStore({ dbPath: path.join(dir, "decisions.db") });
  cleanups.push(() => store.close());
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
  return new DecisionService({
    store,
    auditLogger,
    clock: () => new Date("2026-11-22T20:00:00.000Z"),
  });
}

function twoOptions() {
  return {
    question: "Which channel should we prioritise?",
    reversibility: "reversible" as const,
    options: [
      {
        option_id: "opt_email",
        label: "Email",
        expected_impact: "Higher conversion",
        cost_usd: 10,
        confidence: 0.7,
        evidence_refs: ["evidence:email-benchmark"],
      },
      {
        option_id: "opt_social",
        label: "Social",
        expected_impact: "More reach",
        cost_usd: 20,
        confidence: 0.5,
        evidence_refs: ["evidence:social-reach"],
      },
    ],
    recommendation_option_id: "opt_email",
  };
}

describe("Phase 18 decision engine", () => {
  it("creates a decision with options and evidence", () => {
    const decisions = service();
    const created = decisions.create(ownerCtx, twoOptions());
    assert.equal(created.ok, true, JSON.stringify(created));
    if (!created.ok) return;
    assert.equal(created.data.status, "proposed");
    assert.equal(created.data.options.length, 2);
    assert.equal(created.data.recommendation_option_id, "opt_email");
    assert.equal(created.data.estimated_cost_usd, 20);
  });

  it("rejects one option without a reason", () => {
    const decisions = service();
    const result = decisions.create(ownerCtx, {
      ...twoOptions(),
      options: [twoOptions().options[0]!],
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "DECISION_SINGLE_OPTION_REASON_REQUIRED");
  });

  it("rejects an option without evidence refs", () => {
    const decisions = service();
    const input = twoOptions();
    input.options[0]!.evidence_refs = [];
    const result = decisions.create(ownerCtx, input);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "DECISION_EVIDENCE_REQUIRED");
  });

  it("only the owner decides and a decided record is immutable", () => {
    const decisions = service();
    const created = decisions.create(ownerCtx, twoOptions());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const denied = decisions.decide(agentCtx, created.data.decision_id, { option_id: "opt_email" });
    assert.equal(denied.ok, false);
    if (!denied.ok) assert.equal(denied.code, "DECISION_OWNER_ONLY");

    const decided = decisions.decide(ownerCtx, created.data.decision_id, {
      option_id: "opt_email",
    });
    assert.equal(decided.ok, true, JSON.stringify(decided));
    if (!decided.ok) return;
    assert.equal(decided.data.status, "decided");
    assert.equal(decided.data.decided_option_id, "opt_email");
    assert.equal(typeof decided.data.decided_at, "string");

    const again = decisions.decide(ownerCtx, created.data.decision_id, { option_id: "opt_social" });
    assert.equal(again.ok, false);
    if (!again.ok) assert.equal(again.code, "DECISION_IMMUTABLE");
  });

  it("blocks auto-deciding irreversible or above-cap decisions", () => {
    const decisions = service();
    const irreversible = decisions.create(ownerCtx, {
      ...twoOptions(),
      reversibility: "irreversible",
    });
    assert.equal(irreversible.ok, true);
    if (!irreversible.ok) return;
    const blocked = decisions.decide(ownerCtx, irreversible.data.decision_id, {
      option_id: "opt_email",
      auto: true,
    });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) assert.equal(blocked.code, "DECISION_AUTO_DECIDE_BLOCKED");

    const expensive = decisions.create(ownerCtx, {
      ...twoOptions(),
      options: twoOptions().options.map((option) => ({ ...option, cost_usd: 500 })),
    });
    assert.equal(expensive.ok, true);
    if (!expensive.ok) return;
    const capped = decisions.decide(ownerCtx, expensive.data.decision_id, {
      option_id: "opt_email",
      auto: true,
    });
    assert.equal(capped.ok, false);
    if (!capped.ok) assert.equal(capped.code, "DECISION_AUTO_DECIDE_BLOCKED");
  });

  it("creates a correction as a new record that references the old one", () => {
    const decisions = service();
    const created = decisions.create(ownerCtx, twoOptions());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    decisions.decide(ownerCtx, created.data.decision_id, { option_id: "opt_email" });
    const corrected = decisions.correct(ownerCtx, created.data.decision_id, twoOptions());
    assert.equal(corrected.ok, true, JSON.stringify(corrected));
    if (!corrected.ok) return;
    assert.equal(corrected.data.correction_of, created.data.decision_id);
    assert.notEqual(corrected.data.decision_id, created.data.decision_id);
    const original = decisions.get(ownerCtx, created.data.decision_id);
    assert.equal(original.ok, true);
    if (original.ok) assert.equal(original.data.status, "decided");
  });

  it("records an outcome and reads it back", () => {
    const decisions = service();
    const created = decisions.create(ownerCtx, twoOptions());
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const before = decisions.recordOutcome(ownerCtx, created.data.decision_id, {
      observed_impact: "Too early",
      evidence_refs: ["evidence:early"],
      success: false,
    });
    assert.equal(before.ok, false);
    if (!before.ok) assert.equal(before.code, "DECISION_NOT_DECIDED");

    decisions.decide(ownerCtx, created.data.decision_id, { option_id: "opt_email" });
    const recorded = decisions.recordOutcome(ownerCtx, created.data.decision_id, {
      observed_impact: "Email converted 8 percent better.",
      actual_cost_usd: 9,
      evidence_refs: ["evidence:campaign-result"],
      notes: "Within expectation.",
      success: true,
    });
    assert.equal(recorded.ok, true, JSON.stringify(recorded));
    const view = decisions.get(ownerCtx, created.data.decision_id);
    assert.equal(view.ok, true);
    if (!view.ok) return;
    assert.equal(view.data.outcomes.length, 1);
    assert.equal(view.data.outcomes[0]!.success, true);
    assert.equal(view.data.outcomes[0]!.actual_cost_usd, 9);
  });
});
