# Department 01 — Intelligence & Strategy Operational Status

## Official Identity & Authority Configuration
- **Product:** `TEJAURA` — Sentient Autonomous AI Operating Ecosystem
- **Creator & Founder:** `Ritesh Poddar`
- **CIO Authority (`INT-001`):**
  - `authority`: `"department-plus"`
  - `coordination`: `"parallel-only"`
  - `final_reporting`: `"ceo"`
- **Budget Cap:** `$0.00 / mo` (free-first default; any budget > `$0` escalates to Human Owner approval)
- **Opportunity Weights (Default):** `market_demand: 20%`, `revenue_potential: 20%`, `feasibility: 15%`, `competition: 10%`, `investment_requirements: 10%`, `scalability: 10%`, `customer_problem_severity: 10%`, `strategic_fit: 5%`
- **Knowledge Categories:** `working`, `episodic`, `semantic`, `procedural`

## Agent Roster & Status

| Code | Agent ID | Role | Primary Registered Tool | Status |
|---|---|---|---|---|
| `INT-001` | `chief_intelligence_officer` | Chief Intelligence Officer (Parallel Orchestrator) | `intel_mission_decompose` | **FULLY VERIFIED** (unit + integration) |
| `INT-002` | `strategic_planning` | Strategic Planning Agent | `plan_workspace` | **FULLY VERIFIED** |
| `INT-003` | `business_intelligence` | Business Intelligence Agent | `intel_bi_metrics_query` | **FULLY VERIFIED** |
| `INT-004` | `opportunity_research` | Opportunity Research Agent | `intel_opportunity_score` | **FULLY VERIFIED** |
| `INT-005` | `market_research` | Market Research Agent | `intel_market_research` | **FULLY VERIFIED** |
| `INT-006` | `competitive_analysis` | Competitive Analysis Agent | `intel_competitor_compare` | **FULLY VERIFIED** |
| `INT-007` | `continuous_learning` | Continuous Learning & Intelligence Agent | `intel_knowledge_curate` | **FULLY VERIFIED** |

## Remediation Changes Applied
1. **Unreachable Fallback Fixed:** `analyzeIntent()` and `selectAgents()` now select `["market_research", "strategic_planning", "continuous_learning"]` when an objective has no domain keyword instead of only `continuous_learning`.
2. **Adaptive Wave 3:** When Waves 1–2 yield high/medium conflicts or zero primary evidence (and caller didn't pin explicit `requested_agents`), CIO executes one bounded Wave 3 reconciliation task (`strategic_planning`).
3. **Bounded Retry & Cancellation:** `MAX_TRANSIENT_RETRIES = 1` on transient non-timeout failures; parent `AbortSignal` propagates to specialists; `POST /api/v1/intelligence-department/missions/:missionId/cancel` cancels active missions cleanly and fails closed (`404 INTELLIGENCE_MISSION_NOT_ACTIVE`) for inactive IDs.
4. **Tool Audit Trail:** Each specialist completion records an entry in `tool_invocations` via `toolStore.recordInvocation()`.
5. **External Model Adapter:** `GeminiDepartmentModelWorker` implements `ModelWorkerClient` (`provider_scope: "external"`, `untrusted_model_output: true`, honors `TEJAURA_DISABLE_REMOTE_GEMINI=1` & `AbortSignal`). Local AirLLM/Ollama workers take precedence when attached.
6. **CEO Unification:** `OrganisationExecutionService.setIntelligenceMissionRunner()` routes `intelligence_strategy` assignments from CEO plans through `IntelligenceDepartmentService.executeCioMission()`.
7. **Honest Health UI:** `IntelligenceDepartmentView.tsx` distinguishes `loading`, `auth required`, `unavailable`, `healthy`, `degraded`, `halted`, and shows model runtime (`Offline (Rules Only)` vs `External Adapter` vs `Local Worker`).

## Remaining Limitations
- No live local GPU AirLLM/Ollama worker is attached in this container environment.
- Gemini `google_search` grounding tool currently encounters `429` quota exhaustion on the ambient key; non-search inference (`gemini-2.5-flash` / `gemini-3.5-flash-lite`) works.
