# TEJAURA — Agent Verification Matrix

**Generated:** 2026-12-31 from live `scripts/role-readiness-audit.ts` + full test suite.
**Organisation Scale:** 62 records (1 CEO + 61 departmental roles across 9 operating departments). Ready: 59 `mission_handler`, 3 `dedicated_security_division`, 0 blocked.

## Status Definitions
- `VERIFIED`: Role has dedicated orchestration/specialist module and passed real end-to-end execution tests.
- `OPERATIONAL`: Role is registered, policy-bounded, mapped to a real execution handler, and passed readiness + route tests (note: shared execution handler is called out honestly).
- `PARTIALLY_OPERATIONAL`: Functional routing/policy exists, but dedicated specialist test depth or external runtime (e.g. Docker/GPU) is pending.
- `CONFIGURED_ONLY`: Catalogue record only (not observed).
- `NOT_IMPLEMENTED`: Missing implementation (not observed).
- `BLOCKED`: External blocker prevents verification.

| Agent ID | Department | Role | Runtime Binding | Execution Agent | Execution Route | Dedicated vs Shared | Status |
|---|---|---|---|---|---|---|---|
| `ceo` | `office_of_the_ceo` | Chief Executive Officer | `mission_handler` | `ceo_strategy` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `business_automation` | `business_operations` | Business Automation Agent | `mission_handler` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `business_development` | `business_operations` | Business Development Agent | `agent_loop` | `business_development_rep` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `chief_operating_officer` | `business_operations` | Chief Operating Officer | `mission_handler` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `partnership_research` | `business_operations` | Partnership Research Agent | `agent_loop` | `partnerships_manager` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `project_manager` | `business_operations` | Project Manager Agent | `mission_handler` | `planning` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `revenue_strategy` | `business_operations` | Revenue Strategy Agent | `agent_loop` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `workflow_manager` | `business_operations` | Workflow Manager Agent | `mission_handler` | `operations_manager` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `chief_customer_officer` | `customer_intelligence_support` | Chief Customer Officer | `mission_handler` | `customer_support` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `customer_experience` | `customer_intelligence_support` | Customer Experience Agent | `agent_loop` | `support_escalation_specialist` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `customer_research` | `customer_intelligence_support` | Customer Research Agent | `agent_loop` | `research` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `customer_success` | `customer_intelligence_support` | Customer Success Agent | `agent_loop` | `customer_support` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `customer_support` | `customer_intelligence_support` | Customer Support Agent | `mission_handler` | `customer_support` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `feedback_analysis` | `customer_intelligence_support` | Feedback Analysis Agent | `agent_loop` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `knowledge_management` | `customer_intelligence_support` | Knowledge Management Agent | `agent_loop` | `research` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `brand_identity` | `design_experience` | Brand Identity Agent | `agent_loop` | `brand_designer` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `chief_design_officer` | `design_experience` | Chief Design Officer | `mission_handler` | `design` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `design_research` | `design_experience` | Design Research Agent | `agent_loop` | `ux_researcher` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `ui_designer` | `design_experience` | UI Designer Agent | `agent_loop` | `ui_designer` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `ux_designer` | `design_experience` | UX Designer Agent | `mission_handler` | `design` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `visual_designer` | `design_experience` | Visual Designer Agent | `agent_loop` | `design` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `ai_ml_engineer` | `engineering_development` | AI/ML Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `backend_engineer` | `engineering_development` | Backend Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `chief_technology_officer` | `engineering_development` | Chief Technology Officer | `mission_handler` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `devops_engineer` | `engineering_development` | DevOps Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `frontend_engineer` | `engineering_development` | Frontend Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `full_stack_developer` | `engineering_development` | Full-Stack Developer Agent | `mission_handler` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `infrastructure_engineer` | `engineering_development` | Infrastructure Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `software_architect` | `engineering_development` | Software Architect Agent | `agent_loop` | `engineering` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `accounting` | `finance_administration` | Accounting Agent | `agent_loop` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `administration` | `finance_administration` | Administration Agent | `agent_loop` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `budget_management` | `finance_administration` | Budget Management Agent | `agent_loop` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `chief_financial_officer` | `finance_administration` | Chief Financial Officer | `mission_handler` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `financial_analyst` | `finance_administration` | Financial Analyst Agent | `agent_loop` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `revenue_analyst` | `finance_administration` | Revenue Analyst Agent | `agent_loop` | `billing_operations_analyst` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `business_intelligence` | `intelligence_strategy` | Business Intelligence Agent | `mission_handler` | `analytics` | `mission_handler` | Dedicated Dept 01 orchestrator | `VERIFIED` |
| `chief_intelligence_officer` | `intelligence_strategy` | Chief Intelligence Officer | `mission_handler` | `research` | `mission_handler` | Dedicated Dept 01 orchestrator | `VERIFIED` |
| `competitive_analysis` | `intelligence_strategy` | Competitive Analysis Agent | `agent_loop` | `research` | `mission_handler` | Dedicated Dept 01 orchestrator | `VERIFIED` |
| `continuous_learning` | `intelligence_strategy` | Continuous Learning & Intelligence Agent | `agent_loop` | `evidence_auditor` | `mission_handler` | Dedicated Dept 01 orchestrator | `VERIFIED` |
| `market_research` | `intelligence_strategy` | Market Research Agent | `agent_loop` | `research` | `mission_handler` | Dedicated Dept 01 orchestrator | `VERIFIED` |
| `opportunity_research` | `intelligence_strategy` | Opportunity Research Agent | `agent_loop` | `research` | `mission_handler` | Dedicated Dept 01 orchestrator | `VERIFIED` |
| `strategic_planning` | `intelligence_strategy` | Strategic Planning Agent | `agent_loop` | `planning` | `mission_handler` | Dedicated Dept 01 orchestrator | `VERIFIED` |
| `brand_marketing` | `marketing_growth` | Brand Marketing Agent | `agent_loop` | `brand_manager` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `chief_marketing_officer` | `marketing_growth` | Chief Marketing Officer | `mission_handler` | `content_social` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `content_strategist` | `marketing_growth` | Content Strategist Agent | `agent_loop` | `content_strategist` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `conversion_optimisation` | `marketing_growth` | Conversion Optimisation Agent | `agent_loop` | `content_social` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `growth_marketing` | `marketing_growth` | Growth Marketing Agent | `agent_loop` | `growth_analyst` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `seo_specialist` | `marketing_growth` | SEO Specialist Agent | `mission_handler` | `seo` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `social_media_strategist` | `marketing_growth` | Social Media Strategist Agent | `mission_handler` | `content_social` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `chief_product_officer` | `product_innovation` | Chief Product Officer | `mission_handler` | `analytics` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `innovation` | `product_innovation` | Innovation Agent | `agent_loop` | `research` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `product_manager` | `product_innovation` | Product Manager Agent | `mission_handler` | `planning` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `product_research` | `product_innovation` | Product Research Agent | `agent_loop` | `research` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `product_roadmap` | `product_innovation` | Product Roadmap Agent | `mission_handler` | `planning` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `product_strategy` | `product_innovation` | Product Strategy Agent | `agent_loop` | `planning` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `application_security` | `security_governance` | Application Security Agent | `mission_handler` | `security` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `blue_team_defence` | `security_governance` | Blue Team & Defence Agent | `security_division` | `blue_team_defender` | `dedicated_security_division` | Dedicated Security Division | `OPERATIONAL` |
| `chief_security_officer` | `security_governance` | Chief Security Officer | `mission_handler` | `security` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `compliance` | `security_governance` | Compliance Agent | `mission_handler` | `compliance_analyst` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `red_team_ethical_hacker` | `security_governance` | Red Team & Ethical Hacker Agent | `security_division` | `ethical_hacker` | `dedicated_security_division` | Dedicated Security Division | `OPERATIONAL` |
| `risk_management` | `security_governance` | Risk Management Agent | `mission_handler` | `incident_reviewer` | `mission_handler` | Shared handler | `PARTIALLY_OPERATIONAL` |
| `security_auditor` | `security_governance` | Security Auditor Agent | `security_division` | `security_auditor` | `dedicated_security_division` | Dedicated Security Division | `OPERATIONAL` |

> **Transparency Note:** Per Section 6 requirements, shared-handler departmental roles are marked `PARTIALLY_OPERATIONAL` rather than `VERIFIED` until each specialist has its own dedicated role-level execution assertions. Department 01 (`INT-001`–`INT-007`) passed dedicated parallel execution, Wave 3 follow-up, discovery fallback, cancellation, and tool-logging tests.
