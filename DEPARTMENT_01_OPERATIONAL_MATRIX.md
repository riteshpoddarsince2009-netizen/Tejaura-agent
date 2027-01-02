# DEPARTMENT 01 — OPERATIONAL MATRIX

**Department:** 01 — Intelligence & Strategy (`intelligence_strategy`)  
**CIO Authority:** `department-plus` | **Coordination:** `parallel-only` | **Reporting:** `ceo`  
**Owner Authority:** Human Owner (`L4`) retains final authority.  
**Free-First Policy:** Enforced — zero hidden paid API fallback.

Allowed status values used strictly below: `DEFINED`, `IMPLEMENTED`, `TOOL_CONNECTED`, `TESTED`, `OPERATIONAL`, `BLOCKED`, `FAILED`, `NOT_TESTED`.

---

## 1. Seven-Agent Readiness Matrix

| Code | Agent ID | Role | Wave | Defined | Implemented | Tool Connected | Deterministic & UI Tested | Live HTTPS Tested | Live Local LLM Tested | Overall Status |
|---|---|---|---|---|---|---|---|---|---|---|
| `INT-001` | `chief_intelligence_officer` | Chief Intelligence Officer (Department Chief) | Final Synthesis | `DEFINED` | `IMPLEMENTED` | `TOOL_CONNECTED` | `TESTED` | `TESTED` (`imission_c4ba93edb8`) | `BLOCKED` (`ECONNREFUSED`) | `TESTED` |
| `INT-002` | `strategic_planning` | Strategic Planning Agent | Wave 2 (Parallel) | `DEFINED` | `IMPLEMENTED` | `TOOL_CONNECTED` | `TESTED` | `TESTED` (`itask_93edb8_int-002_7152`) | `BLOCKED` (`BLOCKED_MODEL_UNAVAILABLE`) | `TESTED` |
| `INT-003` | `business_intelligence` | Business Intelligence Agent | Wave 1 (Parallel) | `DEFINED` | `IMPLEMENTED` | `TOOL_CONNECTED` | `TESTED` | `TESTED` (`itask_93edb8_int-003_8c0e`) | `BLOCKED` (`BLOCKED_MODEL_UNAVAILABLE`) | `TESTED` |
| `INT-004` | `opportunity_research` | Opportunity Research Agent | Wave 1 (Parallel) | `DEFINED` | `IMPLEMENTED` | `TOOL_CONNECTED` | `TESTED` | `TESTED` (`itask_93edb8_int-004_443f`) | `BLOCKED` (`BLOCKED_NO_OPPORTUNITY_EVIDENCE`) | `TESTED` |
| `INT-005` | `market_research` | Market Research Agent | Wave 1 (Parallel) | `DEFINED` | `IMPLEMENTED` | `TOOL_CONNECTED` | `TESTED` | `TESTED` (`itask_93edb8_int-005_9639`) | `BLOCKED` (`BLOCKED_MODEL_UNAVAILABLE`) | `TESTED` |
| `INT-006` | `competitive_analysis` | Competitive Analysis Agent | Wave 1 (Parallel) | `DEFINED` | `IMPLEMENTED` | `TOOL_CONNECTED` | `TESTED` | `TESTED` (`itask_93edb8_int-006_ce54`) | `BLOCKED` (`BLOCKED_MODEL_UNAVAILABLE`) | `TESTED` |
| `INT-007` | `continuous_learning` | Continuous Learning Agent | Wave 2 (Parallel) | `DEFINED` | `IMPLEMENTED` | `TOOL_CONNECTED` | `TESTED` | `TESTED` (`itask_93edb8_int-007_25cb`) | `BLOCKED` (`BLOCKED_MODEL_UNAVAILABLE`) | `TESTED` |

> **Why agents are marked `TESTED` rather than `OPERATIONAL`:**  
> Live local LLM inference (`http://127.0.0.1:11434/api/tags`) is unreachable (`ECONNREFUSED`), and no independent web search discovery API provider is configured (`research_mode: "https_fetch_only"`). Per TEJAURA governance, an agent is not marked `OPERATIONAL` without validated execution under the required runtime.

---

## 2. Capability & Infrastructure Matrix

| Capability | Status | Observed Evidence |
|---|---|---|
| Wave 1 Parallel Dispatch (`INT-003/004/005/006`) | `TESTED` | `imission_ccc0f59edf` (wall `61ms` vs sum `77ms`) & `imission_c4ba93edb8` (wall `126ms` vs sum `249ms`), `concurrent_execution_verified: true`. |
| Wave 2 Dependent Parallel Dispatch (`INT-002/007`) | `TESTED` | `imission_ccc0f59edf` (wall `12ms` vs sum `11ms`) & `imission_c4ba93edb8` (wall `11ms` vs sum `10ms`), `concurrent_execution_verified: true`. |
| Safe Wave-Boundary Pause & Resume | `TESTED` | `intelligence-dept-activation.test.ts` verifies safe pause after Wave 1 and clean resume without duplicating Wave 1. |
| Restart Recovery (`TASK_INTERRUPTED_ON_RESTART`) | `TESTED` | Verified in `intelligence-dept-activation.test.ts`. |
| 12 Department 01 ToolGateway Tools | `TOOL_CONNECTED` / `TESTED` | All 12 tools executed in `intelligence-dept-activation.test.ts` including conflict detection and mission decomposition. |
| SHA-256 Deliverable Artifact Validation | `TESTED` | 6/6 artifacts validated in both `imission_ccc0f59edf` and `imission_c4ba93edb8`. |
| Live Outbound HTTPS URL Fetch (`HttpEgressFetcher`) | `TESTED` | `TEJAURA_LIVE_RESEARCH=1` passed (`1161.0ms`) and `imission_c4ba93edb8` fetched `https://example.com/` with allowlist enforcement. |
| Fail-Closed Offline Model Guard (`require_model: true`) | `TESTED` | `imission_c580336bd7` honestly returned `status: "blocked"`, `lifecycle_state: "BLOCKED"`. |
| Owner HQ Live UI & Mobile/Desktop WCAG AA | `TESTED` | `tests/control-plane-e2e/intelligence-department.spec.ts` passed 1/1 (desktop `1440x900` + mobile `390x844` axe scans); full control-plane suite passed 39/39. |
| Local Ollama LLM Inference | `BLOCKED` | `http://127.0.0.1:11434/api/tags` returns `ECONNREFUSED`. `TEJAURA_LIVE_MODEL=1` is `NOT_TESTED`. |
| External Search Discovery (Keyword -> URLs) | `BLOCKED` | `research_search_configured: false` (`https_fetch_only`); fails closed with `BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED`. |
| Docker OS Container Sandbox | `NOT_TESTED` | Docker daemon unavailable in sandbox (8 container tests in `execution/tests` + related control-plane tests skipped). |
