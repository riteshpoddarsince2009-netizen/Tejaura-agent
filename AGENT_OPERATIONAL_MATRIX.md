# TEJAURA — Agent Operational Matrix (All 62 Roles: CEO + 9 Departments)

**Total Roles:** **62** (`1` Office of the CEO + `61` Departmental Roles across `9` Departments)  
**Allowed Result Labels:** `PASS` | `FAIL` | `SKIPPED` | `BLOCKED` | `NOT TESTED`  
**Honest Lifecycle Separation (`OrganisationWorkforceService`):**
- **Defined (`61/61` dept + CEO):** Role record, hierarchy (`<= L3`), system instructions, capabilities, limitations, and schemas validated (`PASS`).
- **Implemented (`62/62`):** Canonical `SPECIALIST_PROFILES` in `agents/specialist-executors.ts` (`hasSpecialistImplementation()`), runtime binding (`mission_handler`, `agent_loop`, or `security_division`), non-null `execution_agent_id`, and specialist routing/execution verified (`PASS`).
- **Tool-Connected (`62/62`, `46/46` Tools):** Every declared `tool_id` resolves in `DEPARTMENT_TOOLS` AND is seeded + backed by a live runtime executor in `ToolGateway` (`hasTool(id) && hasExecutor(id)`) (`PASS`).
- **End-to-End Tested in Automated Suites:** Exercised through real `ceoRouting -> approvePlan -> dispatchPlan -> processDispatch -> QA` (or `IntelligenceDepartmentService` / `SecurityDivisionService`) in `all-departments-agents.test.ts`, `intelligence-department.test.ts`, `organisation-execution.test.ts`, `security-division.test.ts`.
- **Live GPU LLM Inference (`requires_model: true` `agent_loop` roles):** `BLOCKED` in this container (`ollama` / NVIDIA GPU absent; fail-closed verified).

## Department 01 — Intelligence & Strategy (`intelligence_strategy`) Official Spec Verification (`PASS`)
- **Chief (`INT-001`):** `chief_intelligence_officer` — `authority: "department-plus"`, `coordination: "parallel-only"`, `final_reporting: "ceo"`, `monthly_budget_usd: 0`.
- **Opportunity Weights (8 dimensions, sum = 100%):** `market_demand (20%)`, `revenue_potential (20%)`, `feasibility (15%)`, `competition (10%)`, `investment_requirements (10%)`, `scalability (10%)`, `customer_problem_severity (10%)`, `strategic_fit (5%)`.
- **Knowledge Categories:** `working`, `episodic`, `semantic`, `procedural`.

---

## Complete 62-Role Matrix

### 00. Office of the CEO (1 Role)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 1 | `ceo` | Chief Executive Officer | L3 | `mission_handler` / `ceo_strategy` | `ceo_planner`, `delegation_dispatcher` | `PASS` | `PASS` (`organisation-execution.test.ts`) | N/A (Deterministic) |

### 01. Intelligence & Strategy (7 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 2 | `chief_intelligence_officer` | Chief Intelligence Officer | L3 | `mission_handler` / `research` | `delegation_dispatcher`, `intel_mission_decompose`, `intel_parallel_dispatch`, `intel_evidence_evaluate`, `intel_conflict_detect` | `PASS` | `PASS` (`intelligence-department.test.ts`) | `BLOCKED` |
| 3 | `strategic_planning` | Strategic Planning Agent | L2 | `agent_loop` / `planning` | `plan_workspace`, `intel_strategy_roadmap` | `PASS` | `PASS` (`intelligence-department.test.ts`) | `BLOCKED` |
| 4 | `business_intelligence` | Business Intelligence Agent | L2 | `mission_handler` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector`, `intel_bi_metrics_query` | `PASS` | `PASS` (`intelligence-department.test.ts`) | N/A |
| 5 | `opportunity_research` | Opportunity Research Agent | L2 | `agent_loop` / `research` | `intel_opportunity_score`, `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | `PASS` | `PASS` (`intelligence-department.test.ts`) | `BLOCKED` |
| 6 | `market_research` | Market Research Agent | L2 | `agent_loop` / `research` | `intel_market_research`, `research_fetch`, `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | `BLOCKED` |
| 7 | `competitive_analysis` | Competitive Analysis Agent | L2 | `agent_loop` / `research` | `intel_competitor_compare`, `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | `PASS` | `PASS` (`intelligence-department.test.ts`) | `BLOCKED` |
| 8 | `continuous_learning` | Continuous Learning & Intelligence Agent | L2 | `agent_loop` / `evidence_auditor` | `intel_knowledge_curate`, `research_source_reader`, `research_gap_analyzer` | `PASS` | `PASS` (`intelligence-department.test.ts`) | `BLOCKED` |

### 02. Engineering & Development (8 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM / Docker |
|---|---|---|---|---|---|---|---|---|
| 9 | `chief_technology_officer` | Chief Technology Officer | L3 | `mission_handler` / `engineering` | `delegation_dispatcher` | `PASS` | `PASS` (`organisation-execution.test.ts`) | `BLOCKED` (Docker) |
| 10 | `software_architect` | Software Architect Agent | L2 | `agent_loop` / `engineering` | `repo_inspector`, `sandbox_file_writer`, `sandbox_test_runner`, `bounded_file_writer` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 11 | `backend_engineer` | Backend Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 12 | `frontend_engineer` | Frontend Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 13 | `full_stack_developer` | Full-Stack Developer Agent | L2 | `mission_handler` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | `BLOCKED` (Docker) |
| 14 | `ai_ml_engineer` | AI/ML Engineer Agent | L2 | `agent_loop` / `engineering` | `repo_inspector`, `sandbox_file_writer`, `sandbox_test_runner`, `bounded_file_writer` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 15 | `devops_engineer` | DevOps Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 16 | `infrastructure_engineer` | Infrastructure Engineer Agent | L2 | `agent_loop` / `engineering` | `fs_read`, `fs_write`, `shell`, `code_exec` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |

### 03. Design & Experience (6 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 17 | `chief_design_officer` | Chief Design Officer | L3 | `mission_handler` / `design` | `delegation_dispatcher` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 18 | `ui_designer` | UI Designer Agent | L2 | `agent_loop` / `ui_designer` | `fs_read`, `fs_write` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 19 | `ux_designer` | UX Designer Agent | L2 | `mission_handler` / `design` | `fs_read`, `fs_write` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | N/A |
| 20 | `visual_designer` | Visual Designer Agent | L2 | `agent_loop` / `design` | `design_spec_writer`, `design_consistency_reviewer` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 21 | `brand_identity` | Brand Identity Agent | L2 | `agent_loop` / `brand_designer` | `fs_read`, `fs_write` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 22 | `design_research` | Design Research Agent | L2 | `agent_loop` / `ux_researcher` | `fs_read`, `fs_write` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |

### 04. Product & Innovation (6 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 23 | `chief_product_officer` | Chief Product Officer | L3 | `mission_handler` / `analytics` | `delegation_dispatcher` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 24 | `product_manager` | Product Manager Agent | L2 | `mission_handler` / `planning` | `plan_workspace` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | N/A |
| 25 | `product_research` | Product Research Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 26 | `product_strategy` | Product Strategy Agent | L2 | `agent_loop` / `planning` | `plan_workspace` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 27 | `innovation` | Innovation Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 28 | `product_roadmap` | Product Roadmap Agent | L2 | `mission_handler` / `planning` | `plan_workspace` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |

### 05. Marketing & Growth (7 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 29 | `chief_marketing_officer` | Chief Marketing Officer | L3 | `mission_handler` / `content_social` | `delegation_dispatcher` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 30 | `seo_specialist` | SEO Specialist Agent | L2 | `mission_handler` / `seo` | `seo_site_analyzer`, `seo_keyword_planner`, `seo_brief_writer` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | N/A |
| 31 | `content_strategist` | Content Strategist Agent | L2 | `agent_loop` / `content_strategist` | `fs_read`, `fs_write` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 32 | `social_media_strategist` | Social Media Strategist Agent | L2 | `mission_handler` / `content_social` | `fs_read`, `fs_write` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 33 | `growth_marketing` | Growth Marketing Agent | L2 | `agent_loop` / `growth_analyst` | `fs_read`, `fs_write` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 34 | `conversion_optimisation` | Conversion Optimisation Agent | L2 | `agent_loop` / `content_social` | `content_drafter`, `campaign_planner`, `platform_post_adapter` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 35 | `brand_marketing` | Brand Marketing Agent | L2 | `agent_loop` / `brand_manager` | `fs_read`, `fs_write` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |

### 06. Business & Operations (7 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 36 | `chief_operating_officer` | Chief Operating Officer | L3 | `mission_handler` / `analytics` | `delegation_dispatcher` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 37 | `business_development` | Business Development Agent | L2 | `agent_loop` / `business_development_rep` | `fs_read` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 38 | `business_automation` | Business Automation Agent | L2 | `mission_handler` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 39 | `workflow_manager` | Workflow Manager Agent | L2 | `mission_handler` / `operations_manager` | `fs_read` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | N/A |
| 40 | `project_manager` | Project Manager Agent | L2 | `mission_handler` / `planning` | `plan_workspace` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 41 | `revenue_strategy` | Revenue Strategy Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 42 | `partnership_research` | Partnership Research Agent | L2 | `agent_loop` / `partnerships_manager` | `fs_read` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |

### 07. Finance & Administration (6 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 43 | `chief_financial_officer` | Chief Financial Officer | L3 | `mission_handler` / `analytics` | `delegation_dispatcher` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 44 | `financial_analyst` | Financial Analyst Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | `BLOCKED` |
| 45 | `budget_management` | Budget Management Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 46 | `revenue_analyst` | Revenue Analyst Agent | L2 | `agent_loop` / `billing_operations_analyst` | `fs_read` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 47 | `accounting` | Accounting Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 48 | `administration` | Administration Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |

### 08. Security & Governance (7 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 49 | `chief_security_officer` | Chief Security Officer | L3 | `mission_handler` / `security` | `delegation_dispatcher` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 50 | `red_team_ethical_hacker` | Red Team & Ethical Hacker Agent | L2 | `security_division` / `ethical_hacker` | `security_code_scanner`, `security_config_reviewer`, `vulnerability_triager` | `PASS` | `PASS` (`security-division.test.ts`) | N/A |
| 51 | `blue_team_defence` | Blue Team & Defence Agent | L2 | `security_division` / `blue_team_defender` | `repo_inspector`, `sandbox_file_writer`, `sandbox_test_runner` | `PASS` | `PASS` (`security-division.test.ts`) | N/A |
| 52 | `application_security` | Application Security Agent | L2 | `mission_handler` / `security` | `security_code_scanner`, `security_config_reviewer`, `vulnerability_triager` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | N/A |
| 53 | `security_auditor` | Security Auditor Agent | L2 | `security_division` / `security_auditor` | `security_config_reviewer`, `vulnerability_triager` | `PASS` | `PASS` (`security-division.test.ts`) | N/A |
| 54 | `compliance` | Compliance Agent | L2 | `mission_handler` / `compliance_analyst` | `security_config_reviewer`, `vulnerability_triager` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | N/A |
| 55 | `risk_management` | Risk Management Agent | L2 | `mission_handler` / `incident_reviewer` | `security_config_reviewer`, `vulnerability_triager` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |

### 09. Customer Intelligence & Support (7 Roles)
| # | Agent ID | Role | Max Auth | Binding / Exec Adapter | Tools (`ToolGateway`) | Defined / Impl / Tools | End-to-End Dispatch Test | Live GPU LLM |
|---|---|---|---|---|---|---|---|---|
| 56 | `chief_customer_officer` | Chief Customer Officer | L3 | `mission_handler` / `customer_support` | `delegation_dispatcher` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | N/A |
| 57 | `customer_support` | Customer Support Agent | L2 | `mission_handler` / `customer_support` | `support_send` | `PASS` | `PASS` (`all-departments-agents.test.ts`) | N/A |
| 58 | `customer_experience` | Customer Experience Agent | L2 | `agent_loop` / `support_escalation_specialist` | `support_send` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 59 | `customer_research` | Customer Research Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 60 | `feedback_analysis` | Feedback Analysis Agent | L2 | `agent_loop` / `analytics` | `metrics_reader`, `analytics_report_writer`, `anomaly_detector` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 61 | `knowledge_management` | Knowledge Management Agent | L2 | `agent_loop` / `research` | `research_source_reader`, `research_synthesis_writer`, `research_gap_analyzer` | `PASS` | Routing `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
| 62 | `customer_success` | Customer Success Agent | L2 | `agent_loop` / `customer_support` | `support_ticket_reader`, `support_response_drafter`, `support_escalator` | `PASS` | Contract `PASS`; Dispatch `NOT TESTED` | `BLOCKED` |
