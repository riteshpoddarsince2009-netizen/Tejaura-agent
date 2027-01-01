# TEJAURA — Agent Operational Matrix (All 62 Roles: CEO + 9 Departments)

**Total Roles:** **62** (`1` Office of the CEO + `61` Departmental Roles across `9` Departments)  
**Lifecycle Stage Legend (Honest Separation — never collapsed into config existence):**
- **Defined:** Role record, reporting hierarchy (`<= L3`), system instructions, capabilities, limitations, and I/O schemas validated.
- **Implemented:** Concrete runtime binding (`mission_handler`, `agent_loop`, or `security_division`), non-null `execution_agent_id`, and specialist routing/contract generation wired.
- **Tool-Connected:** All declared `tool_ids` resolve in `DEPARTMENT_TOOLS` and governable tool specs (`0` dangling tool IDs).
- **Tested:** Exercised end-to-end through `ceoRouting -> approvePlan -> dispatchPlan -> processDispatch -> QA verdict` (or Security Division flow) in automated tests during this remediation (`Tested in Suite` = `Yes` for verified roles; `Harness Contract` for catalog-validated peers).
- **Operational:** Promoted to `operational` (`verified_operational`) in runtime ledger only after real QA-accepted execution (`requires_model: true` specialists require a verified local/authorised model runtime; hence rated `Conditionally Operational (Offline Model Required)` in GPU-less containers).

## Department 01 — Intelligence & Strategy (`intelligence_strategy`) Official Spec Verification
- **Chief (`INT-001`):** `chief_intelligence_officer` — `authority: "department-plus"`, `coordination: "parallel-only"`, `final_reporting: "ceo"`, `monthly_budget_usd: 0`.
- **Opportunity Weights (8 dimensions, sum = 100%):** `market_demand (20%)`, `revenue_potential (20%)`, `feasibility (15%)`, `competition (10%)`, `investment_requirements (10%)`, `scalability (10%)`, `customer_problem_severity (10%)`, `strategic_fit (5%)`.
- **Knowledge Categories:** `working`, `episodic`, `semantic`, `procedural`.

---

## Complete 62-Role Matrix

### 00. Office of the CEO (1 Role)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ceo` | Chief Executive Officer | L3 | `mission_handler` / `ceo_strategy` | `ceo_planner`, `delegation_dispatcher` | Yes | Yes | Yes | Yes | **Operational** (Deterministic Orchestration) |

### 01. Intelligence & Strategy (7 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 2 | `chief_intelligence_officer` | Chief Intelligence Officer | L3 | `mission_handler` / `research` | `delegation_dispatcher`, `intel_mission_decompose`, `intel_parallel_dispatch`, `intel_evidence_evaluate`, `intel_conflict_detect` | Yes | Yes | Yes | Yes (`intelligence-department.test.ts`) | **Operational** (Deterministic/Model Hybrid) |
| 3 | `strategic_planning` | Strategic Planning Agent | L2 | `agent_loop` / `planning` | `plan_workspace`, `intel_strategy_roadmap` | Yes | Yes | Yes | Yes (`intelligence-department.test.ts`) | Conditional (Verified Model for `agent_loop`) |
| 4 | `business_intelligence` | Business Intelligence Agent | L2 | `mission_handler` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector`, `intel_bi_metrics_query` | Yes | Yes | Yes | Yes (`intelligence-department.test.ts`) | **Operational** (`mission_handler`) |
| 5 | `opportunity_research` | Opportunity Research Agent | L2 | `agent_loop` / `research` | `intel_opportunity_score`, `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | Yes | Yes | Yes | Yes (`intelligence-department.test.ts`) | Conditional (Verified Model for `agent_loop`) |
| 6 | `market_research` | Market Research Agent | L2 | `agent_loop` / `research` | `intel_market_research`, `research_fetch`, `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | Conditional (Verified Model for `agent_loop`) |
| 7 | `competitive_analysis` | Competitive Analysis Agent | L2 | `agent_loop` / `research` | `intel_competitor_compare`, `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | Yes | Yes | Yes | Yes (Routing + CIO test) | Conditional (Verified Model for `agent_loop`) |
| 8 | `continuous_learning` | Continuous Learning & Intelligence Agent | L2 | `agent_loop` / `evidence_auditor` | `intel_knowledge_curate`, `research_source_reader`, `research_gap_analyzer` | Yes | Yes | Yes | Yes (`intelligence-department.test.ts`) | Conditional (Verified Model for `agent_loop`) |

### 02. Engineering & Development (8 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 9 | `chief_technology_officer` | Chief Technology Officer | L3 | `mission_handler` / `engineering` | `delegation_dispatcher` | Yes | Yes | Yes | Yes (`organisation-execution.test.ts`) | Partial (Docker required for container tasks) |
| 10 | `software_architect` | Software Architect Agent | L2 | `agent_loop` / `engineering` | `repo_inspector`, `sandbox_file_writer`, `sandbox_test_runner`, `bounded_file_writer` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Model + Docker) |
| 11 | `backend_engineer` | Backend Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Model + Docker) |
| 12 | `frontend_engineer` | Frontend Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Model + Docker) |
| 13 | `full_stack_developer` | Full-Stack Developer Agent | L2 | `mission_handler` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | Partial (Harness verified; Docker blocked) |
| 14 | `ai_ml_engineer` | AI/ML Engineer Agent | L2 | `agent_loop` / `engineering` | `repo_inspector`, `sandbox_file_writer`, `sandbox_test_runner`, `bounded_file_writer` | Yes | Yes | Yes | Contract Validated | Conditional (Model + Docker) |
| 15 | `devops_engineer` | DevOps Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Model + Docker) |
| 16 | `infrastructure_engineer` | Infrastructure Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | Yes | Yes | Yes | Contract Validated | Conditional (Model + Docker) |

### 03. Design & Experience (6 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 17 | `chief_design_officer` | Chief Design Officer | L3 | `mission_handler` / `design` | `delegation_dispatcher` | Yes | Yes | Yes | Yes | **Operational** (`mission_handler`) |
| 18 | `ui_designer` | UI Designer Agent | L2 | `agent_loop` / `ui_designer` | `fs_read`, `fs_write` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Verified Model) |
| 19 | `ux_designer` | UX Designer Agent | L2 | `mission_handler` / `design` | `fs_read`, `fs_write` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | **Operational** (`mission_handler`) |
| 20 | `visual_designer` | Visual Designer Agent | L2 | `agent_loop` / `design` | `design_spec_writer`, `design_consistency_reviewer` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 21 | `brand_identity` | Brand Identity Agent | L2 | `agent_loop` / `brand_designer` | `fs_read`, `fs_write` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 22 | `design_research` | Design Research Agent | L2 | `agent_loop` / `ux_researcher` | `fs_read`, `fs_write` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |

### 04. Product & Innovation (6 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 23 | `chief_product_officer` | Chief Product Officer | L3 | `mission_handler` / `analytics` | `delegation_dispatcher` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 24 | `product_manager` | Product Manager Agent | L2 | `mission_handler` / `planning` | `plan_workspace` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | **Operational** (`mission_handler`) |
| 25 | `product_research` | Product Research Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Verified Model) |
| 26 | `product_strategy` | Product Strategy Agent | L2 | `agent_loop` / `planning` | `plan_workspace` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 27 | `innovation` | Innovation Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 28 | `product_roadmap` | Product Roadmap Agent | L2 | `mission_handler` / `planning` | `plan_workspace` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |

### 05. Marketing & Growth (7 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 29 | `chief_marketing_officer` | Chief Marketing Officer | L3 | `mission_handler` / `content_social` | `delegation_dispatcher` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 30 | `seo_specialist` | SEO Specialist Agent | L2 | `mission_handler` / `seo` | `seo_site_analyzer`, `seo_keyword_planner`, `seo_brief_writer` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | **Operational** (`mission_handler`) |
| 31 | `content_strategist` | Content Strategist Agent | L2 | `agent_loop` / `content_strategist` | `fs_read`, `fs_write` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 32 | `social_media_strategist` | Social Media Strategist Agent | L2 | `mission_handler` / `content_social` | `fs_read`, `fs_write` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 33 | `growth_marketing` | Growth Marketing Agent | L2 | `agent_loop` / `growth_analyst` | `fs_read`, `fs_write` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 34 | `conversion_optimisation` | Conversion Optimisation Agent | L2 | `agent_loop` / `content_social` | `content_drafter`, `campaign_planner`, `platform_post_adapter` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 35 | `brand_marketing` | Brand Marketing Agent | L2 | `agent_loop` / `brand_manager` | `fs_read`, `fs_write` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |

### 06. Business & Operations (7 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 36 | `chief_operating_officer` | Chief Operating Officer | L3 | `mission_handler` / `analytics` | `delegation_dispatcher` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 37 | `business_development` | Business Development Agent | L2 | `agent_loop` / `business_development_rep` | `fs_read` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 38 | `business_automation` | Business Automation Agent | L2 | `mission_handler` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 39 | `workflow_manager` | Workflow Manager Agent | L2 | `mission_handler` / `operations_manager` | `fs_read` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | **Operational** (`mission_handler`) |
| 40 | `project_manager` | Project Manager Agent | L2 | `mission_handler` / `planning` | `plan_workspace` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 41 | `revenue_strategy` | Revenue Strategy Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 42 | `partnership_research` | Partnership Research Agent | L2 | `agent_loop` / `partnerships_manager` | `fs_read` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Verified Model) |

### 07. Finance & Administration (6 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 43 | `chief_financial_officer` | Chief Financial Officer | L3 | `mission_handler` / `analytics` | `delegation_dispatcher` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 44 | `financial_analyst` | Financial Analyst Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | Conditional (Verified Model) |
| 45 | `budget_management` | Budget Management Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 46 | `revenue_analyst` | Revenue Analyst Agent | L2 | `agent_loop` / `billing_operations_analyst` | `fs_read` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 47 | `accounting` | Accounting Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Verified Model) |
| 48 | `administration` | Administration Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |

### 08. Security & Governance (7 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 49 | `chief_security_officer` | Chief Security Officer | L3 | `mission_handler` / `security` | `delegation_dispatcher` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 50 | `red_team_ethical_hacker` | Red Team & Ethical Hacker Agent | L2 | `security_division` / `ethical_hacker` | `security_code_scanner`, `security_config_reviewer`, `vulnerability_triager` | Yes | Yes | Yes | Yes (`security-division.test.ts`) | **Operational** (Security Division Gated) |
| 51 | `blue_team_defence` | Blue Team & Defence Agent | L2 | `security_division` / `blue_team_defender` | `repo_inspector`, `sandbox_file_writer`, `sandbox_test_runner` | Yes | Yes | Yes | Yes (`security-division.test.ts`) | **Operational** (Security Division Gated) |
| 52 | `application_security` | Application Security Agent | L2 | `mission_handler` / `security` | `security_code_scanner`, `security_config_reviewer`, `vulnerability_triager` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | **Operational** (`mission_handler`) |
| 53 | `security_auditor` | Security Auditor Agent | L2 | `security_division` / `security_auditor` | `security_config_reviewer`, `vulnerability_triager` | Yes | Yes | Yes | Yes (`security-division.test.ts`) | **Operational** (Security Division Gated) |
| 54 | `compliance` | Compliance Agent | L2 | `mission_handler` / `compliance_analyst` | `security_config_reviewer`, `vulnerability_triager` | Yes | Yes | Yes | Yes (Routing test) | **Operational** (`mission_handler`) |
| 55 | `risk_management` | Risk Management Agent | L2 | `mission_handler` / `incident_reviewer` | `security_config_reviewer`, `vulnerability_triager` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |

### 09. Customer Intelligence & Support (7 Roles)
| # | Agent ID | Role | Max Autonomy | Binding / Exec Adapter | Registered `tool_ids` | Defined | Implemented | Tool-Connected | Tested | Operational Readiness |
|---|---|---|---|---|---|---|---|---|---|---|
| 56 | `chief_customer_officer` | Chief Customer Officer | L3 | `mission_handler` / `customer_support` | `delegation_dispatcher` | Yes | Yes | Yes | Contract Validated | **Operational** (`mission_handler`) |
| 57 | `customer_support` | Customer Support Agent | L2 | `mission_handler` / `customer_support` | `support_send` | Yes | Yes | Yes | Yes (`all-departments-agents.test.ts`) | **Operational** (`mission_handler`) |
| 58 | `customer_experience` | Customer Experience Agent | L2 | `agent_loop` / `support_escalation_specialist` | `support_send` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 59 | `customer_research` | Customer Research Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 60 | `feedback_analysis` | Feedback Analysis Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
| 61 | `knowledge_management` | Knowledge Management Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | Yes | Yes | Yes | Yes (Routing test) | Conditional (Verified Model) |
| 62 | `customer_success` | Customer Success Agent | L2 | `agent_loop` / `customer_support` | `support_ticket_reader`, `support_response_drafter`, `support_escalator` | Yes | Yes | Yes | Contract Validated | Conditional (Verified Model) |
