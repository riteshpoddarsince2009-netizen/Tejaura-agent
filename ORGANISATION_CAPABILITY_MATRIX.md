# TEJAURA — Organisation Capability Matrix

**Source:** `scripts/role-readiness-audit.ts` (executed 2026-12-31 against a live temporary control plane).
**Total Records:** 62 (59 mission_handler, 3 dedicated_security_division, 0 blocked).

| Agent ID | Department | Role | Runtime Binding | Execution Agent | Execution Route | Status | Blockers |
|---|---|---|---|---|---|---|---|
| `ceo` | `office_of_the_ceo` | Chief Executive Officer | `mission_handler` | `ceo_strategy` | `mission_handler` | `OPERATIONAL` | none |
| `business_automation` | `business_operations` | Business Automation Agent | `mission_handler` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `business_development` | `business_operations` | Business Development Agent | `agent_loop` | `business_development_rep` | `mission_handler` | `OPERATIONAL` | none |
| `chief_operating_officer` | `business_operations` | Chief Operating Officer | `mission_handler` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `partnership_research` | `business_operations` | Partnership Research Agent | `agent_loop` | `partnerships_manager` | `mission_handler` | `OPERATIONAL` | none |
| `project_manager` | `business_operations` | Project Manager Agent | `mission_handler` | `planning` | `mission_handler` | `OPERATIONAL` | none |
| `revenue_strategy` | `business_operations` | Revenue Strategy Agent | `agent_loop` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `workflow_manager` | `business_operations` | Workflow Manager Agent | `mission_handler` | `operations_manager` | `mission_handler` | `OPERATIONAL` | none |
| `chief_customer_officer` | `customer_intelligence_support` | Chief Customer Officer | `mission_handler` | `customer_support` | `mission_handler` | `OPERATIONAL` | none |
| `customer_experience` | `customer_intelligence_support` | Customer Experience Agent | `agent_loop` | `support_escalation_specialist` | `mission_handler` | `OPERATIONAL` | none |
| `customer_research` | `customer_intelligence_support` | Customer Research Agent | `agent_loop` | `research` | `mission_handler` | `OPERATIONAL` | none |
| `customer_success` | `customer_intelligence_support` | Customer Success Agent | `agent_loop` | `customer_support` | `mission_handler` | `OPERATIONAL` | none |
| `customer_support` | `customer_intelligence_support` | Customer Support Agent | `mission_handler` | `customer_support` | `mission_handler` | `OPERATIONAL` | none |
| `feedback_analysis` | `customer_intelligence_support` | Feedback Analysis Agent | `agent_loop` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `knowledge_management` | `customer_intelligence_support` | Knowledge Management Agent | `agent_loop` | `research` | `mission_handler` | `OPERATIONAL` | none |
| `brand_identity` | `design_experience` | Brand Identity Agent | `agent_loop` | `brand_designer` | `mission_handler` | `OPERATIONAL` | none |
| `chief_design_officer` | `design_experience` | Chief Design Officer | `mission_handler` | `design` | `mission_handler` | `OPERATIONAL` | none |
| `design_research` | `design_experience` | Design Research Agent | `agent_loop` | `ux_researcher` | `mission_handler` | `OPERATIONAL` | none |
| `ui_designer` | `design_experience` | UI Designer Agent | `agent_loop` | `ui_designer` | `mission_handler` | `OPERATIONAL` | none |
| `ux_designer` | `design_experience` | UX Designer Agent | `mission_handler` | `design` | `mission_handler` | `OPERATIONAL` | none |
| `visual_designer` | `design_experience` | Visual Designer Agent | `agent_loop` | `design` | `mission_handler` | `OPERATIONAL` | none |
| `ai_ml_engineer` | `engineering_development` | AI/ML Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `backend_engineer` | `engineering_development` | Backend Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `chief_technology_officer` | `engineering_development` | Chief Technology Officer | `mission_handler` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `devops_engineer` | `engineering_development` | DevOps Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `frontend_engineer` | `engineering_development` | Frontend Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `full_stack_developer` | `engineering_development` | Full-Stack Developer Agent | `mission_handler` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `infrastructure_engineer` | `engineering_development` | Infrastructure Engineer Agent | `agent_loop` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `software_architect` | `engineering_development` | Software Architect Agent | `agent_loop` | `engineering` | `mission_handler` | `OPERATIONAL` | none |
| `accounting` | `finance_administration` | Accounting Agent | `agent_loop` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `administration` | `finance_administration` | Administration Agent | `agent_loop` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `budget_management` | `finance_administration` | Budget Management Agent | `agent_loop` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `chief_financial_officer` | `finance_administration` | Chief Financial Officer | `mission_handler` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `financial_analyst` | `finance_administration` | Financial Analyst Agent | `agent_loop` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `revenue_analyst` | `finance_administration` | Revenue Analyst Agent | `agent_loop` | `billing_operations_analyst` | `mission_handler` | `OPERATIONAL` | none |
| `business_intelligence` | `intelligence_strategy` | Business Intelligence Agent | `mission_handler` | `analytics` | `mission_handler` | `VERIFIED` | none |
| `chief_intelligence_officer` | `intelligence_strategy` | Chief Intelligence Officer | `mission_handler` | `research` | `mission_handler` | `VERIFIED` | none |
| `competitive_analysis` | `intelligence_strategy` | Competitive Analysis Agent | `agent_loop` | `research` | `mission_handler` | `VERIFIED` | none |
| `continuous_learning` | `intelligence_strategy` | Continuous Learning & Intelligence Agent | `agent_loop` | `evidence_auditor` | `mission_handler` | `VERIFIED` | none |
| `market_research` | `intelligence_strategy` | Market Research Agent | `agent_loop` | `research` | `mission_handler` | `VERIFIED` | none |
| `opportunity_research` | `intelligence_strategy` | Opportunity Research Agent | `agent_loop` | `research` | `mission_handler` | `VERIFIED` | none |
| `strategic_planning` | `intelligence_strategy` | Strategic Planning Agent | `agent_loop` | `planning` | `mission_handler` | `VERIFIED` | none |
| `brand_marketing` | `marketing_growth` | Brand Marketing Agent | `agent_loop` | `brand_manager` | `mission_handler` | `OPERATIONAL` | none |
| `chief_marketing_officer` | `marketing_growth` | Chief Marketing Officer | `mission_handler` | `content_social` | `mission_handler` | `OPERATIONAL` | none |
| `content_strategist` | `marketing_growth` | Content Strategist Agent | `agent_loop` | `content_strategist` | `mission_handler` | `OPERATIONAL` | none |
| `conversion_optimisation` | `marketing_growth` | Conversion Optimisation Agent | `agent_loop` | `content_social` | `mission_handler` | `OPERATIONAL` | none |
| `growth_marketing` | `marketing_growth` | Growth Marketing Agent | `agent_loop` | `growth_analyst` | `mission_handler` | `OPERATIONAL` | none |
| `seo_specialist` | `marketing_growth` | SEO Specialist Agent | `mission_handler` | `seo` | `mission_handler` | `OPERATIONAL` | none |
| `social_media_strategist` | `marketing_growth` | Social Media Strategist Agent | `mission_handler` | `content_social` | `mission_handler` | `OPERATIONAL` | none |
| `chief_product_officer` | `product_innovation` | Chief Product Officer | `mission_handler` | `analytics` | `mission_handler` | `OPERATIONAL` | none |
| `innovation` | `product_innovation` | Innovation Agent | `agent_loop` | `research` | `mission_handler` | `OPERATIONAL` | none |
| `product_manager` | `product_innovation` | Product Manager Agent | `mission_handler` | `planning` | `mission_handler` | `OPERATIONAL` | none |
| `product_research` | `product_innovation` | Product Research Agent | `agent_loop` | `research` | `mission_handler` | `OPERATIONAL` | none |
| `product_roadmap` | `product_innovation` | Product Roadmap Agent | `mission_handler` | `planning` | `mission_handler` | `OPERATIONAL` | none |
| `product_strategy` | `product_innovation` | Product Strategy Agent | `agent_loop` | `planning` | `mission_handler` | `OPERATIONAL` | none |
| `application_security` | `security_governance` | Application Security Agent | `mission_handler` | `security` | `mission_handler` | `OPERATIONAL` | none |
| `blue_team_defence` | `security_governance` | Blue Team & Defence Agent | `security_division` | `blue_team_defender` | `dedicated_security_division` | `OPERATIONAL` | RUNTIME_BINDING_SECURITY_DIVISION |
| `chief_security_officer` | `security_governance` | Chief Security Officer | `mission_handler` | `security` | `mission_handler` | `OPERATIONAL` | none |
| `compliance` | `security_governance` | Compliance Agent | `mission_handler` | `compliance_analyst` | `mission_handler` | `OPERATIONAL` | none |
| `red_team_ethical_hacker` | `security_governance` | Red Team & Ethical Hacker Agent | `security_division` | `ethical_hacker` | `dedicated_security_division` | `OPERATIONAL` | RUNTIME_BINDING_SECURITY_DIVISION |
| `risk_management` | `security_governance` | Risk Management Agent | `mission_handler` | `incident_reviewer` | `mission_handler` | `OPERATIONAL` | none |
| `security_auditor` | `security_governance` | Security Auditor Agent | `security_division` | `security_auditor` | `dedicated_security_division` | `OPERATIONAL` | RUNTIME_BINDING_SECURITY_DIVISION |
