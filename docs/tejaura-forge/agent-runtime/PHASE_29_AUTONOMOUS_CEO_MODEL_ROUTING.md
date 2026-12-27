# Phase 29 — Autonomous CEO Model Routing and Planning Specialists

Status: **REAL PARTIAL PASS**

Phase 29 turns the deterministic organisation router into a governed CEO layer that
uses a real local model for analysis, asks the owner for material clarification
before approval, and routes product/planning work to a dedicated planning
executor. The deterministic planner remains authoritative. The model cannot
approve, dispatch, grant permissions, or change the constitution.

## What changed

### 1. Model-assisted CEO analysis

- `control-plane/organisation/ceo-model-analyzer.ts` builds a bounded prompt from
  the objective and deterministic analysis, calls the configured local
  `ModelWorkerClient`, and validates strict JSON.
- Accepted fields are limited to `clarification_questions`,
  `missing_information`, and `risk_flags`. Each item is length-bounded and
  deduplicated.
- The result carries provenance: worker id, runtime type, model name, latency,
  validation state, generation time, error code, and whether external
  transmission occurred.
- Non-JSON output, a missing shape, a model error, or an external provider scope
  fails closed. Unvalidated text never becomes a trusted plan.
- `routeWithModel()` merges the validated analysis into the deterministic plan
  and records `organisation.plan.model_analysis` in the audit log.
- `require_model: true` returns `CEO_MODEL_EXECUTION_REQUIRED` when the model did
  not execute or validate.

The model does **not** choose departments. Department selection, task
decomposition, executor choice, permissions, and acceptance criteria remain
deterministic host logic.

### 2. Owner clarification gate

- Migration **062** (`062_workforce_clarification_gate`) adds
  `clarification_json`, `clarification_status`, and `approval_status` to
  `organisation_routing_plans`.
- Mandatory questions are persisted with stable question ids and source
  (`deterministic` or `model`).
- `answerClarifications()` requires the authenticated owner, validates every
  question id, rejects partial, duplicate, unknown, or overlong answers, and
  stores the answers in project/decision memory with `owner_confirmed`
  authority.
- `approvePlan()` records the owner decision, reason, timestamp, and approver. It
  rejects blocked plans and plans with unanswered mandatory questions.
- Dispatch now requires, in order: owner session, plan readiness, answered
  clarifications, owner approval, and (for model-assisted executors) a healthy
  local worker. The failure codes are explicit:
  `ORGANISATION_CLARIFICATION_REQUIRED`,
  `ORGANISATION_PLAN_APPROVAL_REQUIRED`, and worker health errors.

### 3. Planning specialist and workforce bridges

- A dedicated `planning` department agent implements `agent:plan`, with
  `planning_specialist: true` input routing to `runPlanningSpecialist()`.
- Product strategy, roadmap, management, project management, and strategic
  planning roles now bridge to `planning` instead of self-delegating to
  `ceo_strategy`.
- `planning` is included in the role-catalogue execution list so a
  role-catalogue-backed app can execute it.
- The CEO delegation allowlist now includes the legacy execution adapters
  (`research`, `analytics`, `planning`, and the other established adapters), so
  role-catalogue deployments can dispatch canonical specialists.
- Product objectives select `product_roadmap`, `product_strategy`, or
  `product_manager` deterministically before falling back to the chief.
- The planning model call has a 300-second task ceiling and a 700-token output
  ceiling. Other specialists keep the existing 180-second model ceiling.

### 4. Model-assisted execution

- When any selected executor is `planning`, `research`, `analytics`, or
  `engineering` and a local worker is configured, dispatch performs a real health
  check before creating tasks.
- Delegated tasks carry worker id, runtime type, model name, health result, and
  `use_model: true`. No paid or external fallback exists.
- Specialist output records model provenance (`real_local_model`, local provider
  scope, data class, latency, and external transmission state).
- Research now asks for exactly three validated ideas and allows a larger output
  budget so a smaller local model can satisfy the existing three-idea contract.

### 5. Owner UI

- `OrganisationView` now shows CEO model provenance, clarification state, and
  approval state.
- Required questions render owner answer inputs. Submitting answers persists
  them, then exposes the approval reason and approval control.
- Dispatch is disabled until the plan is approved and all mandatory questions are
  answered.
- `src/api/client.ts` exposes `answerOrganisationClarifications()` and
  `approveOrganisationPlan()`.

## Verification

Commands run on 2026-12-27:

```bash
npx tsc --noEmit            # exit 0
npm run lint                # exit 0
npm test                    # 795 tests, 784 pass, 0 fail, 11 Docker skips
npm run build               # exit 0
npm run test:e2e:control-plane  # 36 passed
TEJAURA_LOCAL_MODEL=qwen2.5:7b npm run verify:ceo-model  # exit 0
```

The real local smoke mission completed:

- CEO model: `qwen2.5:7b` via `ollama_live_worker`, 53,254 ms, validated,
  local-only, no external transmission.
- Planning specialist: model-assisted, 263,055 ms, completed.
- Research specialist: model-assisted, 64,385 ms, completed.
- QA and CEO consolidation: completed.
- Dispatch result: 5/5 project tasks completed, 0 failed.

## Honest limits

- This is a model-assisted CEO, not an unrestricted autonomous CEO. The model
  contributes questions, missing-information notes, and risk flags only.
- The deterministic planner still selects departments. Model-selected
  departments are not enabled.
- The 7B model is slow on this CPU host. Planning took about 4.4 minutes. A GPU
  host or smaller planning output budget is required for interactive latency.
- There is one local worker, so parallel model-assisted research and planning
  serialize behind the same Ollama server.
- No external research is performed. Research synthesizes the supplied synthetic
  owner instruction and reports that evidence gap.
- QA is deterministic host review, not a model call.
- No paid API fallback was added.
