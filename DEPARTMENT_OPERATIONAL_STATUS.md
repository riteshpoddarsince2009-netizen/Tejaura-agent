# TEJAURA — Department Operational Status

**Evidence Source:** `scripts/role-readiness-audit.ts` (live temporary control plane) + full Node test suite (`848 pass, 0 fail, 13 Docker-skipped`).

| Department ID | Records | Mission Handler Ready | Dedicated Security Division | Blocked | Status |
|---|---:|---:|---:|---:|---|
| `office_of_the_ceo` | 1 | 1 | 0 | 0 | `OPERATIONAL` |
| `intelligence_strategy` (Dept 01) | 7 | 7 | 0 | 0 | `VERIFIED` (offline/deterministic + Gemini adapter gated by env) |
| `business_operations` | 7 | 7 | 0 | 0 | `OPERATIONAL` |
| `customer_intelligence_support` | 7 | 7 | 0 | 0 | `OPERATIONAL` |
| `design_experience` | 6 | 6 | 0 | 0 | `OPERATIONAL` |
| `engineering_development` | 8 | 8 | 0 | 0 | `OPERATIONAL` (container tests skipped without Docker) |
| `finance_administration` | 6 | 6 | 0 | 0 | `OPERATIONAL` |
| `marketing_growth` | 7 | 7 | 0 | 0 | `OPERATIONAL` |
| `product_innovation` | 6 | 6 | 0 | 0 | `OPERATIONAL` |
| `security_governance` | 7 | 4 | 3 | 0 | `OPERATIONAL` (3 roles route to dedicated Security Division) |
| **Total** | **62** | **59** | **3** | **0** | **0 Blocked** |

> **Honesty Note:** Department 01 (`intelligence_strategy`) has its own full orchestrator (`cio-orchestrator.ts`), service (`service.ts`), `GeminiDepartmentModelWorker` adapter, parallel Wave 1–3 execution tests (`intelligence-department.test.ts`), and dedicated UI panel. All other 8 operating departments are verified for registration, policy-gated execution routing, and zero blockers via `role-readiness-audit.ts` and `workforce-registry` / `organisation-execution` tests.
