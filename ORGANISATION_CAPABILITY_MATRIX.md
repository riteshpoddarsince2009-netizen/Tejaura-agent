# TEJAURA Organisation Capability Matrix

Verified directly against `agents/organisation-catalogue.ts` via `npx tsx`: **9 Departments, 62 Total Agent Records (1 CEO + 61 Departmental Roles)**.

| # | Department ID | Department Name | Chief Agent | Agent Count | Execution Pathway | Current Verification Verdict |
|---|---|---|---|---:|---|---|
| 1 | `intelligence_strategy` | Intelligence & Strategy | `chief_intelligence_officer` (`INT-001`) | 7 | Dedicated CIO Parallel Orchestrator (`IntelligenceDepartmentService`) + CEO runner delegation + `ToolStore` invocation audit | **FULLY VERIFIED** (deterministic/unit); **PARTIALLY VERIFIED** (live external LLM grounding) |
| 2 | `engineering_development` | Engineering & Development | `chief_technology_officer` | 8 | `OrganisationExecutionService` -> `engineering` alias + container/mock sandbox executor | **PARTIALLY VERIFIED** (Docker sandbox skipped in this container) |
| 3 | `design_experience` | Design & Experience | `chief_design_officer` | 6 | `OrganisationExecutionService` -> `design` alias | **PARTIALLY VERIFIED** |
| 4 | `product_innovation` | Product & Innovation | `chief_product_officer` | 6 | `OrganisationExecutionService` -> planning/product handler | **PARTIALLY VERIFIED** |
| 5 | `marketing_growth` | Marketing & Growth | `chief_marketing_officer` | 7 | `OrganisationExecutionService` -> `content_social` alias (draft-only; publish requires owner approval) | **PARTIALLY VERIFIED** |
| 6 | `business_operations` | Business & Operations | `chief_operating_officer` | 7 | `OrganisationExecutionService` -> `analytics` / operations handlers | **PARTIALLY VERIFIED** |
| 7 | `finance_administration` | Finance & Administration | `chief_financial_officer` | 6 | `OrganisationExecutionService` (read-only/draft; payments & spend gated by owner approval) | **PARTIALLY VERIFIED** |
| 8 | `security_governance` | Cybersecurity, Ethical Hacking & Governance | `chief_security_officer` | 7 | Dedicated Security Division routes (`/api/v1/security/division/*`) + authorized scope gate | **PARTIALLY VERIFIED** (no live external pen-test scanner in container) |
| 9 | `customer_intelligence_support` | Customer Intelligence & Support | `chief_customer_officer` | 7 | `OrganisationExecutionService` -> support draft handlers (external send approval-gated) | **PARTIALLY VERIFIED** |

*Note:* The 62nd record is the Executive `ceo` agent overseeing the 9 departments under Human Owner (`L4`) governance.
