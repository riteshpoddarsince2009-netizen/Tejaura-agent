# TEJAURA Department 01 — Intelligence & Strategy: Complete Capability Verification & Security Audit Report

**Audit Date:** 2026-12-30  
**Environment:** Google AI Studio Premium (`NODE_ENV` unset / development default, Node.js `v22.24.0`, `@google/genai` configured with server-side `GEMINI_API_KEY`)  
**Scope:** Strictly read-only technical verification, parallel execution & domain testing, Gemini API probing, end-to-end tracing, security review, and full QA execution for Department 01 (`intelligence_strategy`, `INT-001` through `INT-007`). No application source files were modified during this audit.

---

## 1. Executive Verdict

**Overall Department 01 Verdict: `PARTIALLY_OPERATIONAL`**

TEJAURA Department 01 (`Intelligence & Strategy`) contains a real, cleanly isolated deterministic orchestration module (`control-plane/intelligence-department/`), SQLite persistence (`066_intelligence_department_core`), fail-closed RBAC/CSRF API routes (`/api/v1/intelligence-department/*`), 8 department-specific tools + 1 CIO coordination tool registered on `ToolGateway`, central identity enforcement (`core/identity/tejaura-identity.ts`), and an interactive React dashboard (`src/components/intelligence-department/IntelligenceDepartmentView.tsx`). All 11 dedicated unit/integration tests pass.

However, the department is **not yet end-to-end AI-powered or seamlessly wired across TEJAURA's core intelligence engines**:
1. **No Live Model Connectivity in Department 01:** Neither Google AI Studio Premium (`control-plane/gemini/gemini-provider.ts`) nor `ModelRouter` (`intelligence/router/model-router.ts`) is wired into `IntelligenceDepartmentService`. Because no local AirLLM/Ollama runtime is running (`model_worker_attached: false` verified live via HTTP), all 7 Department 01 agents execute purely as deterministic TypeScript heuristics (`model_assisted: false, model_id: null`).
2. **CIO (`INT-001`) Routing & Resilience Gaps:** `decomposeMission()` in `cio-orchestrator.ts` has an unreachable fallback branch (making non-keyword objectives silently dispatch only `INT-007`), hardcodes a fixed 2-wave DAG with no dynamic Wave 3 adaptive research loop on missing evidence, lacks task retry logic, does not expose mission cancellation, and bypasses `ToolGateway` during mission execution.
3. **CEO Orchestration Split:** `CeoRoutingService` routes `intelligence_strategy` objectives to legacy `OrganisationExecutionService` / `DelegationEngine` rather than `IntelligenceDepartmentService.executeCioMission()`.
4. **Critical Security Finding Outside Dept 01 Auth Boundary:** In `server.ts`, unauthenticated `/api/studio/*` routes mount ahead of `createControlPlaneApp()` and expose Gemini consumption, threads, notes, and memories without session authentication or CSRF (`GET /api/studio/memories` verified `200 OK` unauthenticated).
5. **Test & UI Gaps:** Full Node test execution revealed 3 existing failures out of 858 tests (`file-ingestion.test.ts` PDF parsing x2; `m1-conversation-api.test.ts` SSE stream failing because live `GEMINI_API_KEY` succeeded via `gemini-helium` instead of returning `message.error`), Playwright browser tests failed to launch due to container binary mismatch (`chromium_headless_shell-1260` / `ffmpeg-1013` vs cached `1247` / `1011`), and `IntelligenceDepartmentView.tsx` falls back to `'healthy'` / `'7 / 7 Available'` before or upon failed API fetch.

---

## 2. Repository & Environment Summary

| Attribute | Verified Observation |
|---|---|
| Workspace Path | `/app/applet` |
| Git Metadata | **Not present in workspace** (`git status`: `fatal: not a git repository` — branch and commit SHA cannot be read from local filesystem) |
| Package Name & Version | `tejaura-control-plane` `0.1.0` (`package.json`) |
| Node / TypeScript | Node `v22.24.0` (built-in `node:sqlite`), TypeScript (`tsc --noEmit`), Vite `8`, Express |
| Total Automated Test Files | `131` `.test.ts` files (`agents/tests/`, `contracts/tests/`, `core/tests/`, `execution/tests/`, `intelligence/tests/`, `control-plane/tests/`) + `15` Playwright `.spec.ts` files (`11` in `tests/e2e/`, `4` in `tests/control-plane-e2e/`) |
| Database Schema | SQLite WAL store; migrations up to `066_intelligence_department_core` creating `intel_dept_missions`, `intel_dept_tasks`, `intel_dept_evidence`, `intel_dept_knowledge`, `intel_dept_weights`, and `intel_dept_agent_state` |
| `GEMINI_API_KEY` | Present in server `process.env` (46 chars, redacted). Confirmed absent from `src/` client bundle (`ui-render.test.ts` and `grep` checks). |
| Local AirLLM / Ollama | Not configured (`TEJAURA_AIRLLM_URL` unset; `overview.health.model_worker_attached === false`) |
| `npm audit` | `0 vulnerabilities` (checked both `--omit=dev` and full dependency tree at `--audit-level=moderate`) |
| `pdftotext` / Browser Binaries | No `pdftotext` binary in PATH; `/ms-playwright/` contains `chromium_headless_shell-1247` & `ffmpeg-1011`, while Playwright `@playwright/test` expects `1260` & `ffmpeg-1013` |

---

## 3. Architecture & End-to-End Flow Assessment

### Traced Call Path: `Frontend -> API -> Control Plane -> Agent -> Model/Tool -> Result -> Evidence -> UI`

1. **Frontend Entry (`src/App.tsx`, `EcosystemDepartmentsView.tsx`, `IntelligenceDepartmentView.tsx`):**
   - Sidebar & Ecosystem view route `#/ecosystem/departments/intelligence_strategy` -> `IntelligenceDepartmentView`.
   - On mount, `src/api/client.ts` calls `GET /api/v1/intelligence-department/overview` (`fetchWithAuth`).
   - Submitting a mission calls `POST /api/v1/intelligence-department/missions` with `X-TEJAURA-CSRF: 1`.
2. **Express Middleware & Auth (`server.ts`, `create-control-plane-app.ts`, `intelligence-department-routes.ts`):**
   - `server.ts:34-36` mounts `registerStudioRoutes(rootApp, stateDir)` **first** (unauthenticated), then `bundle.app`.
   - Inside `bundle.app`, `/api/v1/intelligence-department/*` is protected by `requireOwnerAuth("governance:read" | "governance:write")` plus CSRF header check (`route-auth.test.ts` and live HTTP probe verified `401` unauth, `403` missing CSRF, `200`/`201` authenticated).
3. **Service Layer (`control-plane/intelligence-department/service.ts`):**
   - Validates owner context, kill-switch status (`killSwitch.isPaused()`), agent enable/disable overrides, and dispatches `CioOrchestrator.executeMission()`.
4. **Orchestration & Execution (`cio-orchestrator.ts`, `specialists.ts`):**
   - `CioOrchestrator` decomposes the objective into Wave 1 (independent specialists) and Wave 2 (dependent synthesis), executing each wave via `Promise.all()`.
   - **Important Architectural Bypass:** `CioOrchestrator` calls the pure TypeScript functions (`runMarketResearchAgent`, etc.) in `specialists.ts` directly rather than routing through `ToolGateway` (`tool_invocations` table is not populated during mission runs) or `ModelRouter`.
   - Each specialist optionally invokes `maybeLocalModelSummary(deps.modelWorker, ...)`, which returns `{ assisted: false, modelId: null, note: null }` whenever `modelWorker === null`.
5. **Persistence & Return (`store.ts` -> `service.ts` -> `client.ts` -> UI):**
   - `service.ts` persists mission, tasks, evaluated evidence, agent state/metrics, and `INT-007` curated knowledge into SQLite, logs `intelligence_department.mission.completed` to `AuditLogger`, and returns `{ report }` (`HTTP 201`) to render in `IntelligenceDepartmentView`.
6. **Parallel CEO Routing Discontinuity (`ceo-routing-service.ts:94-98`):**
   - `CeoRoutingService` handles general `#/missions/organisation` requests using `OrganisationExecutionService.dispatchPlan()` (`DelegationEngine`), **bypassing** `IntelligenceDepartmentService` completely. Two parallel execution systems exist for Department 01.

---

## 4. Verification of All 7 Agents (`INT-001` through `INT-007`)

Allowed statuses strictly applied: `VERIFIED_OPERATIONAL`, `PARTIALLY_OPERATIONAL`, `IMPLEMENTED_NOT_VERIFIED`, `NOT_OPERATIONAL`.

| Code | Agent ID & Role | Verified Status | Evidence & Verified Gaps |
|---|---|---|---|
| **INT-001** | `chief_intelligence_officer` (Chief Intelligence Officer) | `PARTIALLY_OPERATIONAL` | Preserves `authority: "department-plus"`, `coordination: "parallel-only"`, `final_reporting: "ceo"` (`cio-orchestrator.ts:43-47`); executes multi-wave `Promise.all()` concurrency, conflict detection, missing-evidence detection, identity compliance checks, and persistence. **Downgraded because:** unreachable fallback bug in `decomposeMission()` (`cio-orchestrator.ts:107,151-154`), hardcoded max 2 waves (no Wave 3 follow-up round), no task retry, no mission cancellation endpoint, `ToolGateway` bypass, and no `modelWorker` / Gemini connection. |
| **INT-002** | `strategic_planning` (Strategic Planning Agent) | `PARTIALLY_OPERATIONAL` | Deterministic roadmap builder (3 phases, free-first Phase 1 = `$0`), KPI tracking, scenario analysis (best/base/worst), risk mitigation, resource allocation, dependency check, and mandatory `ROADMAP_PHASE3_APPROVAL_GATE` escalation (`specialists.ts:990-1155`). **Downgraded because:** no connected LLM (`modelWorker === null`) and no live web/document tool calls during CIO runs. |
| **INT-003** | `business_intelligence` (Business Intelligence Agent) | `PARTIALLY_OPERATIONAL` | Reads real `RevenueService`, `BusinessService`, and `MetricService` records (`49 USD` & `85 vs 49` anomaly verified live), avoids inventing revenue (`0` flagged honestly), blocks payment/mutation intents with `BI_MUTATION_FORBIDDEN` (`specialists.ts:242-405`). **Downgraded because:** relies solely on deterministic formulas without live model synthesis (`model_assisted: false`); `tool_gateway` bypass in CIO path. |
| **INT-004** | `opportunity_research` (Opportunity Research Agent) | `PARTIALLY_OPERATIONAL` | Enforces exact weights (`20/20/15/10/10/10/10/5`), rejects invalid weight totals (`validateOpportunityWeights`), flags incomplete dimensions (`insufficient_information: true`), deduplicates against Context + Knowledge stores, blocks autonomous launches (`OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN`) (`specialists.ts:816-985`). **Downgraded because:** external discovery is absent; scores depend on caller-supplied candidates or default placeholder template, with `model_assisted: false`. |
| **INT-005** | `market_research` (Market Research Agent) | `PARTIALLY_OPERATIONAL` | Explicitly separates `source_date` vs `data_date`, flags stale data (>180 days), synthesizes segments/demand/pricing/geography from `ResearchService` + supplied evidence (`specialists.ts:411-600`). **Downgraded because:** cannot perform autonomous web/market search (`researchService` empty unless seeded by caller; Gemini `google_search` in `studio-routes.ts` not available here), `model_assisted: false`. |
| **INT-006** | `competitive_analysis` (Competitive Analysis Agent) | `PARTIALLY_OPERATIONAL` | Builds competitor matrix, strictly separates verified public records from `[SPECULATION / UNVERIFIED]` gaps, rejects private/non-public extraction (`specialists.ts:606-810`). **Downgraded because:** no live public competitor crawling/search tool integration inside Dept 01; `model_assisted: false`. |
| **INT-007** | `continuous_learning` (Continuous Learning & Intelligence Agent) | `PARTIALLY_OPERATIONAL` | Extracts and persists all 4 knowledge categories (`working`, `episodic`, `semantic`, `procedural`) into `intel_dept_knowledge`, enforces SHA-256 `dedupe_hash` deduplication (`duplicates_skipped`), flags `contradictions`, marks stale knowledge, and enforces `governance_mutations_permitted: false` (`specialists.ts:1161-1375`). **Downgraded because:** semantic extraction is rule/regex-driven without LLM reasoning (`model_assisted: false`) and is not wired into `ContextConsolidationScheduler` globally. |

---

## 5. CIO Verification & Parallel Execution Results

### Configuration & Identity Verification (`core/identity/tejaura-identity.ts` & `cio-orchestrator.ts`)
- `CIO_AUTHORITY_CONFIG`: `{ authority: "department-plus", coordination: "parallel-only", final_reporting: "ceo" }`.
- `TEJAURA_IDENTITY`: `productName: "TEJAURA"`, `creator: "Ritesh Poddar"`, `authority: "Human Owner"`, `version: "2.0.0"`. `verifyTejauraIdentityCompliance()` rejects external claims (`Jarvis`, `ChatGPT`, `Gemini`, OpenAI, Google) — unit-tested and probed live (`model_assisted` reset to `false` when mock worker claimed to be Gemini).

### Live Parallel Execution Probe (Isolated Temp SQLite, All 6 Specialists)
Executed with artificial per-task delays (`140ms` x 4 in Wave 1; `110ms` x 2 in Wave 2):
- **Total Wall Time:** `290 ms` (vs `810 ms` cumulative sequential task time)
- **Wave 1 (`market_research`, `competitive_analysis`, `business_intelligence`, `opportunity_research`):**
  - `started_at`: `2026-12-31T06:47:20.566Z` -> `completed_at`: `2026-12-31T06:47:20.716Z`
  - **`wall_duration_ms: 150 ms` vs `sum_task_duration_ms: 571 ms` (`concurrent_execution_verified: true`)**
- **Wave 2 (`strategic_planning`, `continuous_learning`):**
  - `started_at`: `2026-12-31T06:47:20.716Z` -> `completed_at`: `2026-12-31T06:47:20.846Z`
  - **`wall_duration_ms: 130 ms` vs `sum_task_duration_ms: 239 ms` (`concurrent_execution_verified: true`)**
- **Timeout Isolation Probe (`task_timeout_ms: 250`, `market_research` delayed `700ms`):**
  - `market_research` cleanly isolated as `{ status: "failed", error_code: "SPECIALIST_TIMEOUT" }`, while sibling Wave 1 & Wave 2 tasks completed and mission closed as `completed_with_warnings`.

### Verified CIO Defects (`cio-orchestrator.ts` & `service.ts`)
1. **Unreachable Fallback Bug (`cio-orchestrator.ts:107, 151-154`):** `requiresLearning = true` unconditionally appends `"continuous_learning"` before checking `if (selected.length === 0)`. Consequently, if an objective lacks the hardcoded keywords (`market`, `competitor`, `revenue`, `opportunity`, `strategy`, etc.), only `INT-007` is dispatched instead of the fallback discovery squad. (Verified live before adding explicit keywords).
2. **Fixed 2-Wave Execution:** `runReport` flags missing evidence and conflicts, **but no Wave 3 adaptive research round is ever spawned** to resolve gaps autonomously before reporting to CEO.
3. **Timeout & Cancellation Limits:** `executeSpecialist()` uses `Promise.race` with a local `AbortController` timer, **but `signal` is never passed into specialist functions or `modelWorker.infer()`** (`specialists.ts:166`), meaning underlying async I/O continues in background after timeout. Additionally, **no mission cancellation API or UI control exists** (`POST /missions/:id/cancel` is absent).
4. **No Retry Policy:** Transient specialist failures are recorded once and never retried.

---

## 6. Google AI Studio Premium & Gemini Verification Results

Verified live using `@google/genai` SDK against server `process.env.GEMINI_API_KEY`:

| Check | Result | Measured Evidence |
|---|---|---|
| `ai.models.list()` | **PASS** | Returned accessible models including `gemma-4-26b-a4b-it`, `gemma-4-31b-it`, `gemini-2.5-pro`, `gemini-2.5-flash`, `gemini-2.5-flash-lite`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-omni-flash-preview`. |
| Primary Model Invocation (`gemini-helium`) | **PASS (High Latency)** | `ai.interactions.create({ model: "gemini-helium", store: false })` returned `status: "completed"`, `service_tier: "standard"`, `output_text: "OK READY"`, `usage: { total_tokens: 56, input: 37, output: 3, thought: 16 }`, server-timing **`dur=93453` (~93.5s)**. |
| Structured JSON Schema Output (`gemini-3.5-flash-lite`) | **PASS** | Valid JSON matching `response_format` schema, `total_tokens: 54`, server-timing `dur=1039` (~1.0s). |
| Function / Tool Calling (`gemini-3.5-flash-lite`) | **PASS** | `status: "requires_action"`, emitted structured `{ type: "function_call", name: "lookup_metric", arguments: { metric_name: "revenue_usd" } }`, `total_tokens: 82`, `dur=3370`. |
| Invalid Model Error Handling | **PASS** | `nonexistent-gemini-model-xyz` threw HTTP `404` (`Model not found`). |
| Credential Isolation | **PASS** | `GEMINI_API_KEY` stays strictly server-side; not leaked to `src/` client bundle. |

### Architectural & Implementation Gaps in Gemini Integration
1. **Disconnected from Department 01 (`NOT_OPERATIONAL` for Dept 01):** `control-plane/gemini/gemini-provider.ts` is wired into general chat (`M1`) and `/api/studio/*`, **never** into `IntelligenceDepartmentService` or `intelligence/router/model-router.ts`.
2. **Missing Rate-Limit Backoff & Token Accounting (`gemini-provider.ts`):** `retryable: true` is annotated on HTTP `429`/5xx errors, **but zero exponential backoff/retry loop exists** (`studio-routes.ts` and `gemini-provider.ts`). Token `usage` fields returned by `ai.interactions.create` are neither extracted nor persisted to quota/budget ledgers.
3. **Identity Conflict in Studio Prompt (`studio-routes.ts:54`):** Studio system prompt instructs *"ChatGPT/Gemini clarity with OpenJarvis"* and does not run `verifyTejauraIdentityCompliance()` on Gemini responses, violating TEJAURA identity separation rules when accessed via `/api/studio/*`.
4. **Latency Risk (`gemini-helium`):** Observed `~93.5s` for a trivial 2-word prompt (`m1-conversation-api.test.ts` took `148.7s` waiting for SSE completion). Interactive Department 01 CIO rounds using `gemini-helium` would hit timeouts without `gemini-3.5-flash-lite` / `gemini-2.5-flash` routing.

---

## 7. Collaboration Tests (Executed Live in Isolated Temp DB)

All 4 collaboration scenarios were executed against real `IntelligenceDepartmentService`, `OrganisationService`, `BusinessService`, `RevenueService`, `MetricService`, `ContextService`, and `SqliteIntelligenceDepartmentStore` in an isolated temporary directory:

| Test | Scenario & Agents | Observed Live Result | Status |
|---|---|---|---|
| **Test A** | Opportunity Research (`INT-004`) + Market Research (`INT-005`) + Competitive Analysis (`INT-006`) + BI (`INT-003`) | `status: "completed_with_warnings"`, `waves: 1`, `overall_confidence: 0.61`, `conflicts: 1` (insufficient/incomplete evidence flagged), `evidence_total: 2`. | **PASS** (deterministic path) |
| **Test B** | Strategic Planning (`INT-002`) + BI (`INT-003`) + Continuous Learning (`INT-007`) + seeded `mrr_usd` (`49 -> 85`) & manual revenue (`4900` minor / `$49`) | `waves: 2` (`INT-003` Wave 1 -> `INT-002` & `INT-007` Wave 2); BI read exact `observed_revenue_usd: 49`, `revenue_event_count: 1`, and flagged anomaly `"Latest value (85) diverges >50% from previous sample (49)"`; `INT-002` consumed BI upstream output and raised `ROADMAP_PHASE3_APPROVAL_GATE`. | **PASS** (deterministic path) |
| **Test C** | `INT-004` + `INT-005` + `INT-006` with verified public competitor record | `status: "completed"`, `overall_confidence: 0.43`, `verified_claims: 3`, competitor matrix length `1`; missing primary demand inputs marked `insufficient_information: true`. | **PASS** |
| **Test D** | 2 sequential `INT-007` runs testing memory & dedupe | Persisted knowledge grew `6 -> 9`, covering all 4 categories `{ working: 4, episodic: 3, semantic: 1, procedural: 1 }`; repeat run skipped exact duplicates (`duplicates_skipped_on_repeat: 3`), flagged `contradictions: 1`, and enforced `governance_mutations_permitted: false`. | **PASS** |

---

## 8. Tool, Memory, Evidence & Governance Verification

- **Tool Registry (`control-plane/intelligence-department/tools.ts`):**
  - 9 tools registered (`intel_mission_coordinate`, `intel_strategic_plan`, `intel_business_metrics_read`, `intel_opportunity_score`, `intel_market_research`, `intel_competitor_analyze`, `intel_knowledge_curate`, `intel_evidence_verify`, `intel_revenue_read`) with strict JSON Schema (`additionalProperties: false`) and agent allowlists.
  - Verified live via `ToolGateway`: authorized agent (`intelligence-department.test.ts:513`) returns `status: "success"`; unprivileged `L0` actor returns `status: "denied"`; extra unknown parameter returns `status: "denied"`.
  - **Gap:** Direct CIO execution via `/api/v1/intelligence-department/missions` calls functions directly in `specialists.ts` and does **not** invoke `ToolGateway`, bypassing centralized tool invocation auditing during missions.
- **Memory & Knowledge (`SqliteIntelligenceDepartmentStore` & `ContextService`):**
  - `INT-004` reads `ContextService` + `intel_dept_knowledge` for duplicate opportunity detection; `INT-007` stores 4-category knowledge with `dedupe_hash`, `source_date`, `data_date`, `freshness_status`, and `contradicts_entry_id`.
- **Evidence Store (`intel_dept_evidence`):**
  - Stores claim/source/url/type/`source_date`/`data_date`/`freshness_status`/`verified`/`notes`, separating verifiable facts from `[SPECULATION / UNVERIFIED]`.
- **Governance & Permissions (`service.ts`, `intelligence-department-routes.ts`):**
  - Verified via `route-auth.test.ts` and live Express HTTP probe: all `GET` and `POST` Department 01 routes require authenticated owner session (`401` otherwise), mutations require `X-TEJAURA-CSRF: 1` (`403` otherwise), `enable/disable` and `weights` enforce `ctx.actor.type === "owner"` (`403` for non-owners), and kill switch blocks new missions (`status: "halted"`).

---

## 9. UI Verification Results

Inspected `/src/components/intelligence-department/IntelligenceDepartmentView.tsx`, `/src/components/organisation/EcosystemDepartmentsView.tsx`, `/src/api/client.ts`, `/src/App.tsx`, and `/control-plane/tests/ui-render.test.ts`:

- **Verified UI Capabilities:**
  - `Ecosystem -> Departments -> Intelligence & Strategy` renders all 3 tabs (`Department Overview`, `Agent Profiles (INT-001 - INT-007)`, `CIO Command Interface (INT-001)`).
  - Displays live TEJAURA identity & creator Ritesh Poddar, CIO authority badges (`department-plus`, `parallel-only`), agent enable/disable controls, live owner-configurable 8-dimension opportunity scoring weights slider/editor (with sum = 100% guard), mission composer, and consolidated CIO report view (waves, task cards, evidence list, conflicts, escalations).
  - `ui-render.test.ts` verifies SSR markup and confirms zero `localStorage` secret storage or leaked master keys in `src/`.
- **Verified UI Defects & Gaps:**
  1. **False-Positive KPI Fallback (`IntelligenceDepartmentView.tsx:291, 299`):** Uses `overview?.health.status ?? 'healthy'` and `overview?.health.available_agents ?? 7 / 7 Available`. If the initial `GET /api/v1/intelligence-department/overview` fails (e.g., `401` or network error) or is still loading, the KPI bar falsely displays `HEALTHY` and `7 / 7 Available` instead of `Loading` / `Unavailable`.
  2. **Missing Model Worker Visibility:** `overview.health.model_worker_attached` is returned by the backend API but **never rendered** in the UI; users only see static `model_policy: "local_research"` and cannot tell at a glance from the header that `0` LLMs are attached.
  3. **Missing Task Controls:** No UI controls exist to cancel an in-flight mission or retry a failed specialist task, and **no Playwright E2E test** in `tests/control-plane-e2e/` visits `#/ecosystem/departments/intelligence_strategy`.

---

## 10. Security Findings

| Severity | Finding | Location & Evidence |
|---|---|---|
| **CRITICAL** | **Unauthenticated Studio API Surface Consuming Paid/Quota Gemini Key & Local State** | `server.ts:34-36` mounts `registerStudioRoutes(rootApp, stateDir)` *before* `bundle.app`. Verified via live HTTP probe: `GET /api/studio/memories` returned `200 OK` without cookie or CSRF; `POST /api/studio/chat` allows unauthenticated invocation of `GEMINI_API_KEY` (`ai.interactions.create`) and read/write of Studio threads, notes, skills, TTS/transcribe, and memories. |
| **HIGH** | **Studio Route Prompt & Output Violate Identity Governance** | `control-plane/studio/studio-routes.ts:54` references *"ChatGPT/Gemini clarity with OpenJarvis"* and lacks `verifyTejauraIdentityCompliance()`, allowing external brand attribution. |
| **MEDIUM** | **Mission Execution Bypasses `ToolGateway` Centralized Auditing & Rate/Approval Hooks** | `cio-orchestrator.ts` invokes functions in `specialists.ts` directly; `tool_invocations` table receives zero rows during CIO missions. |
| **LOW / PASS** | **Department 01 Auth, CSRF, Secret Isolation, BI & Learning Boundaries** | All `/api/v1/intelligence-department/*` routes enforce `requireOwnerAuth` (`401`) and `X-TEJAURA-CSRF: 1` (`403`). Zero `GEMINI_API_KEY` or secret leakage in `src/`. BI (`BI_MUTATION_FORBIDDEN`), Opportunity (`OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN`), and Learning (`governance_mutations_permitted: false`) boundaries verified intact. |

---

## 11. Missing, Incomplete or Non-Operational Capabilities

1. **No LLM / Gemini Connectivity Inside Department 01 (`NOT_OPERATIONAL`):** Department 01 never invokes `gemini-provider.ts` or `ModelRouter`; `maybeLocalModelSummary()` silently swallows exceptions (`specialists.ts:192`) and falls back to `model_assisted: false`.
2. **Unreachable CIO Fallback (`cio-orchestrator.ts:107, 151-154`):** Non-keyword prompts silently execute only `INT-007`.
3. **No Dynamic Multi-Round Research Loop:** Missing evidence/conflicts do not trigger Wave 3 follow-up dispatches.
4. **No Specialist Retry or Mission Cancellation (`cio-orchestrator.ts`, `service.ts`, `intelligence-department-routes.ts`):** Zero retry attempts on transient errors; no mission abort registry or cancel API; `AbortController` `signal` is not forwarded to async model/research calls.
5. **CEO Routing Split (`ceo-routing-service.ts:94-98`):** CEO orchestrator routes `intelligence_strategy` through legacy delegation rather than `IntelligenceDepartmentService`.
6. **Gemini Telemetry & 429 Backoff Missing (`gemini-provider.ts`):** Token usage and rate-limit retries are unimplemented.
7. **Browser E2E Coverage Missing for Department 01 & Container Playwright Binary Mismatch:** No `.spec.ts` exercises `IntelligenceDepartmentView` in Chromium; `playwright` binaries are mismatched in container (`1260`/`ffmpeg-1013` missing vs cached `1247`/`1011`).
8. **Pre-existing Failing Core Tests:** `file-ingestion.test.ts` PDF extractor failed (`pdf status: 'failed'`) and `m1-conversation-api.test.ts` failed due to live Gemini stream succeeding when the test asserted `message.error`.

---

## 12. Test Execution Summary

Every test command below was executed directly against the repository without altering source files. Skipped tests are **never** counted as passed.

| Check / Suite | Command | Total | Passed | Failed | Skipped / Not Run | Notes |
|---|---|---:|---:|---:|---:|---|
| Typecheck | `npx tsc --noEmit` | 1 | 1 | 0 | 0 | Clean exit `0` |
| Lint | `npm run lint` (`eslint .`) | 1 | 1 | 0 | 0 | Exit `0` (`0` errors, `19` warnings) |
| Production Build | `npm run build` (`vite build`) | 1 | 1 | 0 | 0 | Exit `0` (`1836` modules, `9.41s`) |
| Dept 01 Dedicated Suite | `npx tsx --test control-plane/tests/intelligence-department.test.ts` | 11 | 11 | 0 | 0 | `7.34s`; identity, 7 agents, CIO parallel, tools, Part 15 E2E |
| Full Node Test Suite (All 131 `.test.ts` Files in 4 Batches) | `npx tsx --test agents/tests/*.test.ts contracts/tests/*.test.ts core/tests/*.test.ts execution/tests/*.test.ts intelligence/tests/*.test.ts control-plane/tests/*.test.ts` | **858** | **842** | **3** | **13** | 13 skipped (Docker/container tests unavailable). **3 genuine failures:** `file-ingestion.test.ts:139` & `:155` (PDF extraction `'failed'` / empty excerpt; no `pdftotext`); `m1-conversation-api.test.ts:66` (SSE emitted `gemini-helium` `message.done` after 148.7s instead of expected `message.error` because `GEMINI_API_KEY` is active). |
| Org & Route Auth + UI SSR | `npx tsx --test control-plane/tests/ui-render.test.ts control-plane/tests/route-auth.test.ts agents/tests/organisation-readiness.test.ts control-plane/tests/organisation*.test.ts` | 58 | 58 | 0 | 0 | Auth 401 checks + 47 org readiness + 11 UI SSR/auth checks |
| Playwright Prototype E2E | `PLAYWRIGHT_PREVIEW=1 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=.../1247/... npx playwright test -c playwright.config.ts tests/e2e/routes.spec.ts` | 16 (of 107) | 0 | 16 (env) | 91 (aborted/not re-run) | Failed on `browserContext.newPage()` because `video: "retain-on-failure"` requires `/ms-playwright/ffmpeg-1013/ffmpeg-linux` (cached binary is `ffmpeg-1011`). |
| Playwright Control-Plane E2E | `npx playwright test -c playwright.control-plane.config.ts` | 38 | 0 | 38 (env) | 0 | Failed launching browser because `/ms-playwright/chromium_headless_shell-1260` is missing (cached binary is `1247`). |
| Live Gemini API Probes | Inline `@google/genai` script against `GEMINI_API_KEY` | 5 | 5 | 0 | 0 | `models.list`, `gemini-helium` text (93.5s), `gemini-3.5-flash-lite` schema & tool-calling, 404 on bad model |
| Live Parallel & Collaboration Probes | Isolated SQLite scripts (Phases 3, 7) + live Express HTTP probe | 6 | 6 | 0 | 0 | Wave 1 (`150ms` vs `571ms`), Wave 2 (`130ms` vs `239ms`), timeout isolation, Tests A–D, HTTP 200/401/403 checks |

---

## 13. Prioritised Corrective Recommendations

### P0 — Critical (Security & Core Execution Integrity)
1. **Protect `/api/studio/*` Behind Owner Auth & CSRF (`server.ts`, `control-plane/studio/studio-routes.ts`):** Do not expose unauthenticated Gemini inference, memories, threads, or file operations before `bundle.app`. Require `requireOwnerAuth` and CSRF validation, strip `"ChatGPT/Gemini clarity with OpenJarvis"` from `studio-routes.ts:54`, and enforce `verifyTejauraIdentityCompliance()`.
2. **Fix Unreachable CIO Fallback Bug (`control-plane/intelligence-department/cio-orchestrator.ts:107, 151-154`):** Check `if (selected.length === 0)` *before* appending `"continuous_learning"`, or select the full discovery set (`market_research`, `opportunity_research`, `competitive_analysis`, `continuous_learning`) whenever domain keywords do not match.

### P1 — High (AI Connectivity, Orchestration Unification & Resilience)
3. **Wire Gemini API & `ModelRouter` into Department 01 (`service.ts`, `gemini-provider.ts`, `intelligence/router/model-router.ts`):** Build an explicit `ModelWorkerClient` adapter backed by `ModelRouter` + `gemini-3.5-flash-lite` / `gemini-2.5-flash` (avoiding `gemini-helium`'s `~93.5s` latency for sub-agent steps), propagate `AbortSignal`, log non-silent warnings on failures, and persist `interaction.usage` token counts. Add `429` exponential backoff in `gemini-provider.ts`.
4. **Add Wave 3 Adaptive Follow-Up, Task Retries & Mission Cancellation (`cio-orchestrator.ts`, `service.ts`, `intelligence-department-routes.ts`):** Trigger a targeted Wave 3 round when Wave 1/2 yields unresolved conflicts or missing evidence; support configurable bounded retries on transient errors; add `POST /api/v1/intelligence-department/missions/:id/cancel` wired to active `AbortController` instances; route specialists through `ToolGateway` so `tool_invocations` captures audit trails.
5. **Unify CEO Dispatch Path (`control-plane/organisation/ceo-routing-service.ts:94-98`):** Delegate `intelligence_strategy` assignments from `CeoRoutingService` into `IntelligenceDepartmentService.executeCioMission()` so `#/missions/organisation` and `#/ecosystem/departments/intelligence_strategy` share one canonical engine.

### P2 — Medium (UI Honesty, Testing Hygiene & PDF Ingestion)
6. **Eliminate False-Positive UI Fallbacks (`src/components/intelligence-department/IntelligenceDepartmentView.tsx:291, 299`):** Replace `?? 'healthy'` and `?? 7` with explicit `'Unavailable'` / `'--'` until `overview` succeeds; surface `overview.health.model_worker_attached` prominently and add cancel/retry controls.
7. **Add Department 01 Browser E2E Coverage & Fix Environment Tests:** Add Playwright specs covering `#/ecosystem/departments/intelligence_strategy`, support `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` in `playwright.control-plane.config.ts`, align Playwright browser/ffmpeg revisions, fix `file-ingestion.test.ts` PDF extraction dependency (e.g., pure-JS PDF text extractor or `poppler-utils`), and update `m1-conversation-api.test.ts` to test SSE error handling cleanly with a deterministic mock/disabled provider instead of failing when `GEMINI_API_KEY` is configured.
