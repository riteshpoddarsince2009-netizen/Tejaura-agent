import { buildTejauraIdentityDirective } from "../core/identity/index.ts";
import type {
  OrganisationAgentDefinition,
  OrganisationAgentDepartmentId,
  OrganisationCatalogue,
  OrganisationDepartmentDefinition,
  OrganisationDepartmentId,
  OrganisationMemoryAccessLevel,
  OrganisationRuntimeBinding,
} from "./organisation-types.ts";
import type { WorkforceModelPolicy } from "./role-catalogue.ts";

const INPUT_SCHEMA = "agents/schemas/delegation-task.schema.json";
const OUTPUT_SCHEMA = "agents/schemas/delegation-result.schema.json";
const REVIEW_OUTPUT_SCHEMA = "agents/schemas/review-result.schema.json";

const DEPARTMENT_MODEL_POLICY: Record<OrganisationDepartmentId, WorkforceModelPolicy> = {
  intelligence_strategy: "local_research",
  engineering_development: "local_code",
  design_experience: "local_design",
  product_innovation: "local_reasoning",
  marketing_growth: "local_content",
  business_operations: "local_ops",
  finance_administration: "local_analysis",
  security_governance: "local_security",
  customer_intelligence_support: "local_ops",
};

const DEPARTMENT_PERMISSIONS: Record<OrganisationDepartmentId, string[]> = {
  intelligence_strategy: ["agent:research", "research:read"],
  engineering_development: [
    "agent:write_code",
    "fs:read:workspace",
    "fs:write:sandbox",
    "exec:run:sandbox",
  ],
  design_experience: ["agent:design", "design:write"],
  product_innovation: ["agent:plan", "agent:research"],
  marketing_growth: ["agent:draft_content", "content:draft"],
  business_operations: ["agent:plan", "ops:monitor", "agent:monitor"],
  finance_administration: ["agent:analyze", "analytics:read"],
  security_governance: ["agent:security_review", "security:review"],
  customer_intelligence_support: ["agent:support_draft", "support:draft"],
};

const DEPARTMENT_TOOLS: Record<OrganisationDepartmentId, string[]> = {
  intelligence_strategy: ["research_fetch"],
  engineering_development: ["fs_read", "fs_write", "shell", "code_exec"],
  design_experience: ["fs_read", "fs_write"],
  product_innovation: [],
  marketing_growth: ["fs_read", "fs_write"],
  business_operations: ["fs_read"],
  finance_administration: ["fs_read"],
  security_governance: [],
  customer_intelligence_support: ["support_send"],
};

const DEPARTMENT_MEMORY: Record<OrganisationDepartmentId, OrganisationMemoryAccessLevel> = {
  intelligence_strategy: "department",
  engineering_development: "project",
  design_experience: "project",
  product_innovation: "department",
  marketing_growth: "project",
  business_operations: "department",
  finance_administration: "project",
  security_governance: "project",
  customer_intelligence_support: "project",
};

export const ORGANISATION_DEPARTMENTS: OrganisationDepartmentDefinition[] = [
  {
    department_id: "intelligence_strategy",
    name: "Intelligence & Strategy",
    chief_agent_id: "chief_intelligence_officer",
    mission:
      "Produce strategic intelligence, market research, opportunity discovery, competitive analysis and business intelligence.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "engineering_development",
    name: "Engineering & Development",
    chief_agent_id: "chief_technology_officer",
    mission:
      "Design, build, test and maintain software, AI integration, DevOps and local infrastructure.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "design_experience",
    name: "Design & Experience",
    chief_agent_id: "chief_design_officer",
    mission:
      "Define UI, UX, visual systems, brand identity, design research and accessibility quality.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "product_innovation",
    name: "Product & Innovation",
    chief_agent_id: "chief_product_officer",
    mission:
      "Plan products, research user needs, discover innovation opportunities and maintain a prioritised roadmap.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "marketing_growth",
    name: "Marketing & Growth",
    chief_agent_id: "chief_marketing_officer",
    mission:
      "Own SEO, content strategy, social strategy, growth, conversion optimisation and brand marketing.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "business_operations",
    name: "Business & Operations",
    chief_agent_id: "chief_operating_officer",
    mission:
      "Coordinate business development, automation, workflows, projects, revenue strategy and partnerships.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "finance_administration",
    name: "Finance & Administration",
    chief_agent_id: "chief_financial_officer",
    mission:
      "Provide financial analysis, budgeting, revenue tracking, accounting, reporting and administration.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "security_governance",
    name: "Cybersecurity, Ethical Hacking & Governance",
    chief_agent_id: "chief_security_officer",
    mission:
      "Run authorised security testing, application security, defence, independent audit, compliance and risk management.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
  {
    department_id: "customer_intelligence_support",
    name: "Customer Intelligence & Support",
    chief_agent_id: "chief_customer_officer",
    mission:
      "Support customers, improve experience, research needs, analyse feedback, curate knowledge and drive success.",
    active_agent_cap: 8,
    monthly_budget_usd: 0,
  },
];

export const ORGANISATION_AGENT_ALIASES: Record<string, string> = {
  "INT-001": "chief_intelligence_officer",
  "INT-002": "strategic_planning",
  "INT-003": "business_intelligence",
  "INT-004": "opportunity_research",
  "INT-005": "market_research",
  "INT-006": "competitive_analysis",
  "INT-007": "continuous_learning",
  ceo_strategy: "ceo",
  chief_strategy_officer: "chief_intelligence_officer",
  research_director: "chief_intelligence_officer",
  market_researcher: "market_research",
  research: "market_research",
  research_analyst: "opportunity_research",
  competitive_intelligence_analyst: "competitive_analysis",
  engineering_director: "chief_technology_officer",
  engineering: "full_stack_developer",
  frontend_engineer: "frontend_engineer",
  backend_engineer: "backend_engineer",
  platform_engineer: "infrastructure_engineer",
  devops_engineer: "devops_engineer",
  design_director: "chief_design_officer",
  design: "ux_designer",
  ux_researcher: "design_research",
  ui_designer: "ui_designer",
  brand_designer: "brand_identity",
  marketing_director: "chief_marketing_officer",
  seo: "seo_specialist",
  content_social: "social_media_strategist",
  content_strategist: "content_strategist",
  social_media_manager: "social_media_strategist",
  growth_analyst: "growth_marketing",
  brand_manager: "brand_marketing",
  business_director: "chief_operating_officer",
  analytics: "business_intelligence",
  business_analyst: "business_intelligence",
  sales_strategist: "business_development",
  business_development_rep: "business_development",
  partnerships_manager: "partnership_research",
  pricing_analyst: "revenue_strategy",
  operations_director: "chief_operating_officer",
  operations_manager: "workflow_manager",
  billing_operations_analyst: "revenue_analyst",
  customer_support: "customer_support",
  security_director: "chief_security_officer",
  security: "application_security",
  exploit_validation_specialist: "red_team_ethical_hacker",
  vulnerability_researcher: "red_team_ethical_hacker",
  ethical_hacker: "red_team_ethical_hacker",
  blue_team_defender: "blue_team_defence",
  security_auditor: "security_auditor",
  compliance_analyst: "compliance",
  incident_reviewer: "risk_management",
};

interface AgentRow {
  agent_id: string;
  agent_code?: string;
  name: string;
  department_id: OrganisationAgentDepartmentId;
  mission: string;
  reports_to_agent_id: string;
  runtime_binding: OrganisationRuntimeBinding;
  execution_agent_id?: string | null;
  memory_access?: OrganisationMemoryAccessLevel;
  max_autonomy?: "L0" | "L1" | "L2" | "L3";
  tool_ids?: string[];
  permission_ceiling?: string[];
  capabilities?: string[];
  limitations?: string[];
  domain_instructions?: string[];
  output_schema?: string;
}

const DEPARTMENT_CHIEFS: Record<OrganisationDepartmentId, string> = {
  intelligence_strategy: "chief_intelligence_officer",
  engineering_development: "chief_technology_officer",
  design_experience: "chief_design_officer",
  product_innovation: "chief_product_officer",
  marketing_growth: "chief_marketing_officer",
  business_operations: "chief_operating_officer",
  finance_administration: "chief_financial_officer",
  security_governance: "chief_security_officer",
  customer_intelligence_support: "chief_customer_officer",
};

const AGENT_ROWS: AgentRow[] = [
  {
    agent_id: "chief_intelligence_officer",
    agent_code: "INT-001",
    name: "Chief Intelligence Officer",
    department_id: "intelligence_strategy",
    mission:
      "Lead Intelligence & Strategy with department-plus authority and parallel-only coordination: analyze CEO intent, decompose missions, dispatch specialists concurrently, verify evidence, detect conflicts and deliver confidence-scored reports to CEO.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "research",
    max_autonomy: "L3",
    memory_access: "department",
    tool_ids: [
      "delegation_dispatcher",
      "intel_mission_decompose",
      "intel_parallel_dispatch",
      "intel_evidence_evaluate",
      "intel_conflict_detect",
    ],
    permission_ceiling: ["agent:plan", "delegation:create", "agent:research", "research:read"],
    capabilities: [
      "intent_analyzer",
      "mission_decomposer",
      "agent_selector",
      "parallel_dispatcher",
      "resource_coordinator",
      "evidence_evaluator",
      "conflict_detector",
      "result_aggregator",
      "confidence_assessor",
      "report_composer",
      "escalation_manager",
      "performance_monitor",
    ],
    limitations: [
      "authority capped at department-plus; never overrides CEO or Human Owner (L4)",
      "coordination mode locked to parallel-only for independent specialist dispatches",
      "cannot approve financial spending, external publishing, security policy edits, or production deploys",
      "cannot mark unverified or evidence-deficient recommendations as confirmed facts",
    ],
    domain_instructions: [
      "Authority Configuration: department-plus | Coordination: parallel-only | Final Reporting: ceo.",
      "Always separate verified evidence, explicit assumptions, unknowns/gaps, cross-agent conflicts, risks, and escalations requiring CEO or Human Owner approval.",
      "Execute independent specialist tasks concurrently in waves; run dependent synthesis/learning tasks in subsequent waves once prerequisites resolve.",
      "Isolate individual specialist failures and surface failed/incomplete tasks honestly in the consolidated CEO report.",
    ],
  },
  {
    agent_id: "strategic_planning",
    agent_code: "INT-002",
    name: "Strategic Planning Agent",
    department_id: "intelligence_strategy",
    mission:
      "Turn owner objectives and intelligence inputs into phased strategic roadmaps, measurable milestones, resource-aware scenarios, dependency maps, risk registers and plan revisions.",
    reports_to_agent_id: "chief_intelligence_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "planning",
    memory_access: "department",
    tool_ids: ["plan_workspace", "intel_strategy_roadmap"],
    permission_ceiling: ["agent:plan"],
    capabilities: [
      "strategic_roadmap_builder",
      "milestone_decomposition",
      "resource_aware_planning",
      "scenario_comparison",
      "dependency_mapping",
      "risk_mitigation_planning",
      "plan_revision",
    ],
    limitations: [
      "read and strategic planning only; cannot authorize spending, commit contracts, or launch products",
      "cannot bypass owner approval checkpoints when resource thresholds or external commitments apply",
    ],
    domain_instructions: [
      "Produce actionable multi-phase roadmaps with concrete milestones, resource constraints (respecting free-first/budget caps), dependencies, and downside/base/upside scenarios.",
      "Flag assumptions requiring market or BI validation before execution.",
    ],
  },
  {
    agent_id: "business_intelligence",
    agent_code: "INT-003",
    name: "Business Intelligence Agent",
    department_id: "intelligence_strategy",
    mission:
      "Analyze authorised internal metrics, revenue, expenses, margins, cash-flow signals, KPIs and operational anomalies to deliver transparent, assumption-explicit decision intelligence.",
    reports_to_agent_id: "chief_intelligence_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "analytics",
    memory_access: "department",
    tool_ids: [
      "metrics_reader",
      "analytics_report_writer",
      "anomaly_detector",
      "intel_bi_metrics_query",
    ],
    permission_ceiling: ["agent:analyze", "analytics:read"],
    capabilities: [
      "business_metrics_analysis",
      "revenue_expense_margin_cashflow_modeling",
      "kpi_tracking",
      "anomaly_detection",
      "forecasting_with_assumptions",
      "actual_vs_forecast_variance",
    ],
    limitations: [
      "strictly read and analyze only; cannot execute payments, refunds, ledger mutations, or system changes",
      "never invent internal revenue or usage numbers when stores contain zero records; report exact observed state and limitations",
    ],
    domain_instructions: [
      "Operate strictly read-only against authorised TEJAURA business, revenue, and metric stores.",
      "State explicit forecast assumptions, sample windows, limitations, and exact gaps whenever historical financial records are sparse or absent.",
    ],
  },
  {
    agent_id: "opportunity_research",
    agent_code: "INT-004",
    name: "Opportunity Research Agent",
    department_id: "intelligence_strategy",
    mission:
      "Discover and score global digital business opportunities using a transparent, configurable weighted rubric (20% demand, 20% revenue, 15% feasibility, 10% competition, 10% investment, 10% scalability, 10% problem severity, 5% strategic fit), deduplication, and free-first validation plans.",
    reports_to_agent_id: "chief_intelligence_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "research",
    memory_access: "department",
    tool_ids: [
      "intel_opportunity_score",
      "research_source_reader",
      "research_synthesis_writer",
      "research_gap_analyzer",
    ],
    permission_ceiling: ["agent:research", "research:read"],
    capabilities: [
      "global_digital_opportunity_discovery",
      "duplicate_opportunity_detection",
      "weighted_rubric_scoring",
      "feasibility_and_investment_evaluation",
      "free_first_validation_planning",
    ],
    limitations: [
      "cannot autonomously launch products, register domains, spend budget, or commit capital",
      "never fabricate market demand or revenue estimates when evidence is missing; report insufficient information explicitly",
    ],
    domain_instructions: [
      "Evaluate opportunities strictly with the configured weights (default: market_demand 20%, revenue_potential 20%, feasibility 15%, competition 10%, investment_requirements 10%, scalability 10%, customer_problem_severity 10%, strategic_fit 5%).",
      "Check prior Context and intelligence records to avoid duplicate recommendations unless material new evidence exists.",
      "Report insufficient_information whenever quantitative evidence for a criterion is missing instead of guessing scores.",
    ],
  },
  {
    agent_id: "market_research",
    agent_code: "INT-005",
    name: "Market Research Agent",
    department_id: "intelligence_strategy",
    mission:
      "Produce rigorous market sizing, customer segment and pain-point intelligence, geographic and pricing comparisons with strict separation between source date and data date plus source credibility evaluation.",
    reports_to_agent_id: "chief_intelligence_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "research",
    memory_access: "department",
    tool_ids: [
      "intel_market_research",
      "research_fetch",
      "research_source_reader",
      "research_synthesis_writer",
      "research_gap_analyzer",
    ],
    permission_ceiling: ["agent:research", "research:read"],
    capabilities: [
      "market_sizing_with_methodology",
      "customer_segmentation_and_pain_points",
      "geographic_and_pricing_comparison",
      "source_date_vs_data_date_verification",
      "source_credibility_and_freshness_auditing",
    ],
    limitations: [
      "cannot perform unapproved external network egress or extrapolate outdated benchmarks as current market size without freshness warnings",
    ],
    domain_instructions: [
      "Always separate source publication/fetch date (source_date) from the time period the underlying statistic describes (data_date).",
      "Grade every cited source by credibility tier (primary_official, reputable_secondary, community_anecdotal, unverified) and flag stale data explicitly.",
      "State TAM/SAM/SOM or demand sizing methodology and highlight all remaining evidence gaps.",
    ],
  },
  {
    agent_id: "competitive_analysis",
    agent_code: "INT-006",
    name: "Competitive Analysis Agent",
    department_id: "intelligence_strategy",
    mission:
      "Conduct public and owner-authorised competitor discovery, profiling, feature and pricing comparison, strategic positioning, differentiation and public review analysis without presenting speculation as fact.",
    reports_to_agent_id: "chief_intelligence_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "research",
    memory_access: "department",
    tool_ids: [
      "intel_competitor_compare",
      "research_source_reader",
      "research_synthesis_writer",
      "research_gap_analyzer",
    ],
    permission_ceiling: ["agent:research", "research:read"],
    capabilities: [
      "competitor_discovery_and_profiling",
      "feature_and_pricing_matrix",
      "positioning_and_differentiation",
      "public_review_signal_extraction",
      "speculation_separation",
    ],
    limitations: [
      "public or owner-authorised competitor data only; prohibited from non-public extraction, pretexting, or unauthorized scraping",
      "never present inferred or unverified competitor pricing/roadmaps as confirmed fact",
    ],
    domain_instructions: [
      "Label every competitor attribute as verified_public, owner_supplied, or unverified_hypothesis.",
      "Highlight concrete differentiation opportunities and defensible moats without guessing proprietary competitor metrics.",
    ],
  },
  {
    agent_id: "continuous_learning",
    agent_code: "INT-007",
    name: "Continuous Learning & Intelligence Agent",
    department_id: "intelligence_strategy",
    mission:
      "Extract organisational knowledge across Working, Episodic, Semantic and Procedural categories, deduplicate facts, detect contradictions and staleness, compare outcomes against recommendations and propose governed improvements.",
    reports_to_agent_id: "chief_intelligence_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "evidence_auditor",
    memory_access: "department",
    tool_ids: ["intel_knowledge_curate", "research_source_reader", "research_gap_analyzer"],
    permission_ceiling: ["agent:research", "research:read", "agent:review"],
    capabilities: [
      "four_category_knowledge_extraction",
      "knowledge_deduplication",
      "contradiction_and_staleness_detection",
      "outcome_vs_recommendation_tracking",
      "governed_improvement_proposals",
    ],
    limitations: [
      "cannot alter security policy, grant permissions, modify governance rules, change model weights, or rewrite critical instructions without explicit owner approval",
    ],
    domain_instructions: [
      "Classify every curated learning item strictly as working, episodic, semantic, or procedural.",
      "Run duplicate checks and contradiction/staleness checks before persisting knowledge candidates.",
      "Compare observed real outcomes against historical recommendations and emit owner-reviewable improvement proposals rather than self-modifying rules.",
    ],
  },
  {
    agent_id: "chief_technology_officer",
    name: "Chief Technology Officer",
    department_id: "engineering_development",
    mission:
      "Lead engineering strategy, architecture quality, local-first runtime and delivery risk.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "engineering",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: [
      "agent:plan",
      "delegation:create",
      "agent:write_code",
      "fs:read:workspace",
      "fs:write:sandbox",
      "exec:run:sandbox",
    ],
    capabilities: ["technology_strategy", "architecture_governance", "delivery_risk"],
  },
  {
    agent_id: "software_architect",
    name: "Software Architect Agent",
    department_id: "engineering_development",
    mission:
      "Produce architecture options, trade-off analysis, interfaces and implementation constraints.",
    reports_to_agent_id: "chief_technology_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "engineering",
    tool_ids: [
      "repo_inspector",
      "sandbox_file_writer",
      "sandbox_test_runner",
      "bounded_file_writer",
    ],
    capabilities: ["software_architecture", "tradeoff_analysis", "interface_design"],
  },
  {
    agent_id: "backend_engineer",
    name: "Backend Engineer Agent",
    department_id: "engineering_development",
    mission:
      "Implement and test backend services, data access, validation and error handling in the sandbox.",
    reports_to_agent_id: "chief_technology_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "engineering",
    capabilities: ["backend_engineering", "testing", "sandbox_execution"],
  },
  {
    agent_id: "frontend_engineer",
    name: "Frontend Engineer Agent",
    department_id: "engineering_development",
    mission:
      "Implement and test frontend interfaces, state handling and accessibility in the sandbox.",
    reports_to_agent_id: "chief_technology_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "engineering",
    capabilities: ["frontend_engineering", "accessibility", "testing"],
  },
  {
    agent_id: "full_stack_developer",
    name: "Full-Stack Developer Agent",
    department_id: "engineering_development",
    mission: "Implement bounded full-stack changes and return test evidence.",
    reports_to_agent_id: "chief_technology_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "engineering",
    capabilities: ["full_stack_engineering", "testing", "sandbox_execution"],
  },
  {
    agent_id: "ai_ml_engineer",
    name: "AI/ML Engineer Agent",
    department_id: "engineering_development",
    mission:
      "Integrate local models, evaluate capability profiles and build bounded inference workflows.",
    reports_to_agent_id: "chief_technology_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "engineering",
    tool_ids: [
      "repo_inspector",
      "sandbox_file_writer",
      "sandbox_test_runner",
      "bounded_file_writer",
    ],
    capabilities: ["local_model_integration", "evaluation", "inference_workflows"],
  },
  {
    agent_id: "devops_engineer",
    name: "DevOps Engineer Agent",
    department_id: "engineering_development",
    mission: "Maintain local runtime, deployment automation, observability and rollback safety.",
    reports_to_agent_id: "chief_technology_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "engineering",
    capabilities: ["devops", "runtime_operations", "rollback"],
  },
  {
    agent_id: "infrastructure_engineer",
    name: "Infrastructure Engineer Agent",
    department_id: "engineering_development",
    mission: "Design and verify local compute, storage, networking and runtime infrastructure.",
    reports_to_agent_id: "chief_technology_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "engineering",
    capabilities: ["infrastructure", "hardware_fit", "local_runtime"],
  },
  {
    agent_id: "chief_design_officer",
    name: "Chief Design Officer",
    department_id: "design_experience",
    mission: "Lead design quality, experience coherence and brand consistency.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "design",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: ["agent:plan", "delegation:create", "agent:design", "design:write"],
    capabilities: ["design_leadership", "experience_governance", "brand_quality"],
  },
  {
    agent_id: "ui_designer",
    name: "UI Designer Agent",
    department_id: "design_experience",
    mission: "Produce implementation-ready interface specifications and component guidance.",
    reports_to_agent_id: "chief_design_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "ui_designer",
    capabilities: ["ui_design", "component_specification", "accessibility"],
  },
  {
    agent_id: "ux_designer",
    name: "UX Designer Agent",
    department_id: "design_experience",
    mission: "Design user flows, interaction guidance and usability acceptance criteria.",
    reports_to_agent_id: "chief_design_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "design",
    capabilities: ["ux_design", "interaction_design", "usability"],
  },
  {
    agent_id: "visual_designer",
    name: "Visual Designer Agent",
    department_id: "design_experience",
    mission: "Produce visual direction, layout systems and production-ready design assets.",
    reports_to_agent_id: "chief_design_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "design",
    tool_ids: ["design_spec_writer", "design_consistency_reviewer"],
    capabilities: ["visual_design", "layout", "design_assets"],
  },
  {
    agent_id: "brand_identity",
    name: "Brand Identity Agent",
    department_id: "design_experience",
    mission: "Define brand identity, voice, visual rules and consistency checks.",
    reports_to_agent_id: "chief_design_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "brand_designer",
    capabilities: ["brand_identity", "visual_rules", "consistency_review"],
  },
  {
    agent_id: "design_research",
    name: "Design Research Agent",
    department_id: "design_experience",
    mission: "Research user needs, usability risks and design evidence.",
    reports_to_agent_id: "chief_design_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "ux_researcher",
    capabilities: ["design_research", "usability_testing", "evidence_synthesis"],
  },
  {
    agent_id: "chief_product_officer",
    name: "Chief Product Officer",
    department_id: "product_innovation",
    mission: "Lead product strategy, prioritisation, innovation and roadmap decisions.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "analytics",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: ["agent:plan", "delegation:create", "agent:analyze", "analytics:read"],
    capabilities: ["product_leadership", "prioritisation", "roadmap_governance"],
  },
  {
    agent_id: "product_manager",
    name: "Product Manager Agent",
    department_id: "product_innovation",
    mission: "Define product requirements, acceptance criteria and prioritised backlog slices.",
    reports_to_agent_id: "chief_product_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "planning",
    tool_ids: ["plan_workspace"],
    capabilities: ["product_management", "requirements", "prioritisation"],
  },
  {
    agent_id: "product_research",
    name: "Product Research Agent",
    department_id: "product_innovation",
    mission: "Research user problems, product evidence and unmet needs.",
    reports_to_agent_id: "chief_product_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "research",
    tool_ids: ["research_source_reader", "research_synthesis_writer", "research_gap_analyzer"],
    capabilities: ["product_research", "user_needs", "evidence_synthesis"],
  },
  {
    agent_id: "product_strategy",
    name: "Product Strategy Agent",
    department_id: "product_innovation",
    mission: "Define product positioning, strategic bets and success measures.",
    reports_to_agent_id: "chief_product_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "planning",
    tool_ids: ["plan_workspace"],
    capabilities: ["product_strategy", "positioning", "success_measures"],
  },
  {
    agent_id: "innovation",
    name: "Innovation Agent",
    department_id: "product_innovation",
    mission: "Generate, screen and propose bounded innovation experiments.",
    reports_to_agent_id: "chief_product_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "research",
    tool_ids: ["research_source_reader", "research_synthesis_writer", "research_gap_analyzer"],
    capabilities: ["innovation_discovery", "experiment_design", "screening"],
  },
  {
    agent_id: "product_roadmap",
    name: "Product Roadmap Agent",
    department_id: "product_innovation",
    mission: "Maintain a dependency-aware roadmap with milestones and acceptance criteria.",
    reports_to_agent_id: "chief_product_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "planning",
    tool_ids: ["plan_workspace"],
    capabilities: ["roadmap_management", "milestones", "dependency_planning"],
  },
  {
    agent_id: "chief_marketing_officer",
    name: "Chief Marketing Officer",
    department_id: "marketing_growth",
    mission: "Lead marketing strategy, growth experiments, content and brand execution.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "content_social",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: ["agent:plan", "delegation:create", "agent:draft_content", "content:draft"],
    capabilities: ["marketing_leadership", "growth_strategy", "brand_governance"],
  },
  {
    agent_id: "seo_specialist",
    name: "SEO Specialist Agent",
    department_id: "marketing_growth",
    mission: "Produce keyword, metadata and organic-search requirements.",
    reports_to_agent_id: "chief_marketing_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "seo",
    tool_ids: ["seo_site_analyzer", "seo_keyword_planner", "seo_brief_writer"],
    permission_ceiling: ["agent:seo_analyze", "seo:analyze"],
    capabilities: ["seo", "keyword_research", "metadata"],
  },
  {
    agent_id: "content_strategist",
    name: "Content Strategist Agent",
    department_id: "marketing_growth",
    mission: "Define content themes, briefs, channels and acceptance criteria.",
    reports_to_agent_id: "chief_marketing_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "content_strategist",
    capabilities: ["content_strategy", "content_briefs", "channel_planning"],
  },
  {
    agent_id: "social_media_strategist",
    name: "Social Media Strategist Agent",
    department_id: "marketing_growth",
    mission: "Draft social strategy and platform adaptations without publishing.",
    reports_to_agent_id: "chief_marketing_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "content_social",
    capabilities: ["social_strategy", "platform_adaptation", "drafting"],
  },
  {
    agent_id: "growth_marketing",
    name: "Growth Marketing Agent",
    department_id: "marketing_growth",
    mission: "Design growth experiments, funnels and measurable acquisition plans.",
    reports_to_agent_id: "chief_marketing_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "growth_analyst",
    capabilities: ["growth_marketing", "funnel_design", "experiment_planning"],
  },
  {
    agent_id: "conversion_optimisation",
    name: "Conversion Optimisation Agent",
    department_id: "marketing_growth",
    mission: "Identify conversion risks and propose testable CRO experiments.",
    reports_to_agent_id: "chief_marketing_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "content_social",
    tool_ids: ["content_drafter", "campaign_planner", "platform_post_adapter"],
    capabilities: ["conversion_optimisation", "cro_experiments", "funnel_analysis"],
  },
  {
    agent_id: "brand_marketing",
    name: "Brand Marketing Agent",
    department_id: "marketing_growth",
    mission: "Plan brand campaigns and consistency checks without external publishing.",
    reports_to_agent_id: "chief_marketing_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "brand_manager",
    capabilities: ["brand_marketing", "campaign_planning", "consistency_review"],
  },
  {
    agent_id: "chief_operating_officer",
    name: "Chief Operating Officer",
    department_id: "business_operations",
    mission:
      "Coordinate business operations, workflows, projects, revenue strategy and partnerships.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "analytics",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: ["agent:plan", "delegation:create", "agent:analyze", "ops:monitor"],
    capabilities: ["operations_leadership", "cross_department_coordination", "delivery_review"],
  },
  {
    agent_id: "business_development",
    name: "Business Development Agent",
    department_id: "business_operations",
    mission: "Identify and qualify business development opportunities using supplied evidence.",
    reports_to_agent_id: "chief_operating_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "business_development_rep",
    capabilities: ["business_development", "opportunity_qualification", "pipeline_planning"],
  },
  {
    agent_id: "business_automation",
    name: "Business Automation Agent",
    department_id: "business_operations",
    mission: "Design bounded automation for repeatable business processes.",
    reports_to_agent_id: "chief_operating_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "analytics",
    tool_ids: ["metrics_reader", "analytics_report_writer", "anomaly_detector"],
    capabilities: ["business_automation", "process_mapping", "workflow_design"],
  },
  {
    agent_id: "workflow_manager",
    name: "Workflow Manager Agent",
    department_id: "business_operations",
    mission: "Maintain workflow states, dependencies, SLAs and escalation triggers.",
    reports_to_agent_id: "chief_operating_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "operations_manager",
    capabilities: ["workflow_management", "sla_tracking", "escalation"],
  },
  {
    agent_id: "project_manager",
    name: "Project Manager Agent",
    department_id: "business_operations",
    mission: "Plan projects, track milestones, dependencies and delivery evidence.",
    reports_to_agent_id: "chief_operating_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "planning",
    tool_ids: ["plan_workspace"],
    capabilities: ["project_management", "milestones", "delivery_tracking"],
  },
  {
    agent_id: "revenue_strategy",
    name: "Revenue Strategy Agent",
    department_id: "business_operations",
    mission: "Model revenue options, pricing constraints and forecast assumptions.",
    reports_to_agent_id: "chief_operating_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "analytics",
    tool_ids: ["metrics_reader", "analytics_report_writer", "anomaly_detector"],
    permission_ceiling: ["agent:analyze", "analytics:read"],
    capabilities: ["revenue_strategy", "pricing_analysis", "forecasting"],
  },
  {
    agent_id: "partnership_research",
    name: "Partnership Research Agent",
    department_id: "business_operations",
    mission: "Research potential partners, fit, risks and outreach constraints.",
    reports_to_agent_id: "chief_operating_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "partnerships_manager",
    capabilities: ["partnership_research", "fit_analysis", "risk_review"],
  },
  {
    agent_id: "chief_financial_officer",
    name: "Chief Financial Officer",
    department_id: "finance_administration",
    mission: "Lead financial planning, budget control, revenue reporting and financial governance.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "analytics",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: ["agent:plan", "delegation:create", "agent:analyze", "analytics:read"],
    capabilities: ["financial_leadership", "budget_control", "financial_governance"],
  },
  {
    agent_id: "financial_analyst",
    name: "Financial Analyst Agent",
    department_id: "finance_administration",
    mission: "Build financial models, variance analysis and decision-ready reports.",
    reports_to_agent_id: "chief_financial_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "analytics",
    tool_ids: ["metrics_reader", "analytics_report_writer", "anomaly_detector"],
    capabilities: ["financial_analysis", "modelling", "variance_analysis"],
  },
  {
    agent_id: "budget_management",
    name: "Budget Management Agent",
    department_id: "finance_administration",
    mission: "Prepare budgets, track spend limits and flag budget risks.",
    reports_to_agent_id: "chief_financial_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "analytics",
    tool_ids: ["metrics_reader", "analytics_report_writer", "anomaly_detector"],
    capabilities: ["budgeting", "spend_tracking", "risk_flags"],
  },
  {
    agent_id: "revenue_analyst",
    name: "Revenue Analyst Agent",
    department_id: "finance_administration",
    mission: "Analyse revenue events, reconciliation and forecast assumptions.",
    reports_to_agent_id: "chief_financial_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "billing_operations_analyst",
    capabilities: ["revenue_analysis", "reconciliation", "forecasting"],
  },
  {
    agent_id: "accounting",
    name: "Accounting Agent",
    department_id: "finance_administration",
    mission: "Maintain accounting records, reconciliations and audit-ready summaries.",
    reports_to_agent_id: "chief_financial_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "analytics",
    tool_ids: ["metrics_reader", "analytics_report_writer", "anomaly_detector"],
    capabilities: ["accounting", "reconciliation", "audit_preparation"],
  },
  {
    agent_id: "administration",
    name: "Administration Agent",
    department_id: "finance_administration",
    mission: "Coordinate administrative records, schedules and owner approvals.",
    reports_to_agent_id: "chief_financial_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "analytics",
    tool_ids: ["metrics_reader", "analytics_report_writer", "anomaly_detector"],
    capabilities: ["administration", "records", "coordination"],
  },
  {
    agent_id: "chief_security_officer",
    name: "Chief Security Officer",
    department_id: "security_governance",
    mission: "Lead authorised security testing, defence, audit, compliance and risk management.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "security",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: [
      "agent:plan",
      "delegation:create",
      "agent:security_review",
      "security:review",
    ],
    capabilities: ["security_leadership", "risk_governance", "audit_governance"],
  },
  {
    agent_id: "red_team_ethical_hacker",
    name: "Red Team & Ethical Hacker Agent",
    department_id: "security_governance",
    mission: "Run authorised, scoped security testing and produce reproducible findings.",
    reports_to_agent_id: "chief_security_officer",
    runtime_binding: "security_division",
    execution_agent_id: "ethical_hacker",
    tool_ids: ["security_code_scanner", "security_config_reviewer", "vulnerability_triager"],
    output_schema: REVIEW_OUTPUT_SCHEMA,
    capabilities: ["ethical_hacking", "scoped_testing", "reproduction_evidence"],
  },
  {
    agent_id: "blue_team_defence",
    name: "Blue Team & Defence Agent",
    department_id: "security_governance",
    mission: "Remediate verified findings and produce retest evidence.",
    reports_to_agent_id: "chief_security_officer",
    runtime_binding: "security_division",
    execution_agent_id: "blue_team_defender",
    tool_ids: ["repo_inspector", "sandbox_file_writer", "sandbox_test_runner"],
    output_schema: REVIEW_OUTPUT_SCHEMA,
    permission_ceiling: ["agent:write_code", "fs:write:sandbox", "exec:run:sandbox"],
    capabilities: ["defence", "remediation", "retest_evidence"],
  },
  {
    agent_id: "application_security",
    name: "Application Security Agent",
    department_id: "security_governance",
    mission: "Review code, configuration and architecture for security risk.",
    reports_to_agent_id: "chief_security_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "security",
    tool_ids: ["security_code_scanner", "security_config_reviewer", "vulnerability_triager"],
    output_schema: REVIEW_OUTPUT_SCHEMA,
    capabilities: ["application_security", "secure_review", "risk_rating"],
  },
  {
    agent_id: "security_auditor",
    name: "Security Auditor Agent",
    department_id: "security_governance",
    mission: "Independently verify security findings, evidence and remediation.",
    reports_to_agent_id: "chief_security_officer",
    runtime_binding: "security_division",
    execution_agent_id: "security_auditor",
    tool_ids: ["security_config_reviewer", "vulnerability_triager"],
    output_schema: REVIEW_OUTPUT_SCHEMA,
    capabilities: ["independent_audit", "evidence_verification", "verdict"],
  },
  {
    agent_id: "compliance",
    name: "Compliance Agent",
    department_id: "security_governance",
    mission: "Map obligations, evidence and control gaps to compliance requirements.",
    reports_to_agent_id: "chief_security_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "compliance_analyst",
    tool_ids: ["security_config_reviewer", "vulnerability_triager"],
    output_schema: REVIEW_OUTPUT_SCHEMA,
    capabilities: ["compliance", "control_mapping", "evidence_gap_analysis"],
  },
  {
    agent_id: "risk_management",
    name: "Risk Management Agent",
    department_id: "security_governance",
    mission: "Maintain risk records, scoring and treatment recommendations.",
    reports_to_agent_id: "chief_security_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "incident_reviewer",
    tool_ids: ["security_config_reviewer", "vulnerability_triager"],
    capabilities: ["risk_management", "risk_scoring", "treatment_planning"],
  },
  {
    agent_id: "chief_customer_officer",
    name: "Chief Customer Officer",
    department_id: "customer_intelligence_support",
    mission: "Lead customer support, experience, research, feedback and success.",
    reports_to_agent_id: "ceo",
    runtime_binding: "mission_handler",
    execution_agent_id: "customer_support",
    max_autonomy: "L3",
    memory_access: "department",
    permission_ceiling: ["agent:plan", "delegation:create", "agent:support_draft", "support:draft"],
    capabilities: ["customer_leadership", "experience_governance", "support_quality"],
  },
  {
    agent_id: "customer_support",
    name: "Customer Support Agent",
    department_id: "customer_intelligence_support",
    mission: "Triage customer requests, draft responses and escalate sensitive cases.",
    reports_to_agent_id: "chief_customer_officer",
    runtime_binding: "mission_handler",
    execution_agent_id: "customer_support",
    capabilities: ["support_triage", "draft_response", "escalation"],
  },
  {
    agent_id: "customer_experience",
    name: "Customer Experience Agent",
    department_id: "customer_intelligence_support",
    mission: "Map customer journeys and identify experience friction.",
    reports_to_agent_id: "chief_customer_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "support_escalation_specialist",
    capabilities: ["customer_experience", "journey_mapping", "friction_analysis"],
  },
  {
    agent_id: "customer_research",
    name: "Customer Research Agent",
    department_id: "customer_intelligence_support",
    mission: "Research customer needs, segments and evidence gaps.",
    reports_to_agent_id: "chief_customer_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "research",
    tool_ids: ["research_source_reader", "research_synthesis_writer", "research_gap_analyzer"],
    permission_ceiling: ["agent:research", "research:read"],
    capabilities: ["customer_research", "segmentation", "evidence_synthesis"],
  },
  {
    agent_id: "feedback_analysis",
    name: "Feedback Analysis Agent",
    department_id: "customer_intelligence_support",
    mission: "Classify feedback, identify themes and quantify evidence limits.",
    reports_to_agent_id: "chief_customer_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "analytics",
    tool_ids: ["metrics_reader", "analytics_report_writer", "anomaly_detector"],
    permission_ceiling: ["agent:analyze", "analytics:read"],
    capabilities: ["feedback_analysis", "thematic_analysis", "sentiment_review"],
  },
  {
    agent_id: "knowledge_management",
    name: "Knowledge Management Agent",
    department_id: "customer_intelligence_support",
    mission: "Curate approved knowledge, detect duplicates and maintain retrieval quality.",
    reports_to_agent_id: "chief_customer_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "research",
    memory_access: "department",
    tool_ids: ["research_source_reader", "research_synthesis_writer", "research_gap_analyzer"],
    permission_ceiling: ["agent:research", "research:read"],
    capabilities: ["knowledge_curation", "deduplication", "retrieval_quality"],
  },
  {
    agent_id: "customer_success",
    name: "Customer Success Agent",
    department_id: "customer_intelligence_support",
    mission: "Track onboarding, retention risks and success plans using real evidence.",
    reports_to_agent_id: "chief_customer_officer",
    runtime_binding: "agent_loop",
    execution_agent_id: "customer_support",
    tool_ids: ["support_ticket_reader", "support_response_drafter", "support_escalator"],
    capabilities: ["customer_success", "retention_risk", "success_planning"],
  },
];

const CEO_ROW: AgentRow = {
  agent_id: "ceo",
  name: "Chief Executive Officer",
  department_id: "office_of_the_ceo",
  mission:
    "Receive owner missions, route them to departments, consolidate reports and escalate sensitive decisions.",
  reports_to_agent_id: "owner",
  runtime_binding: "mission_handler",
  execution_agent_id: "ceo_strategy",
  memory_access: "company",
  max_autonomy: "L3",
  tool_ids: ["ceo_planner", "delegation_dispatcher"],
  permission_ceiling: ["agent:plan", "delegation:create", "governance:read"],
  capabilities: ["company_planning", "department_routing", "mission_consolidation"],
};

function departmentName(departmentId: OrganisationAgentDepartmentId): string {
  if (departmentId === "office_of_the_ceo") return "the Office of the CEO";
  return (
    ORGANISATION_DEPARTMENTS.find((department) => department.department_id === departmentId)
      ?.name ?? departmentId
  );
}

function buildAgent(row: AgentRow): OrganisationAgentDefinition {
  const isCeo = row.agent_id === "ceo";
  const isChief = row.agent_id === DEPARTMENT_CHIEFS[row.department_id as OrganisationDepartmentId];
  const departmentId = row.department_id;
  const modelPolicy = isCeo
    ? "local_reasoning"
    : DEPARTMENT_MODEL_POLICY[departmentId as OrganisationDepartmentId];
  const tools =
    row.tool_ids ??
    (isCeo
      ? ["ceo_planner", "delegation_dispatcher"]
      : isChief
        ? ["delegation_dispatcher"]
        : DEPARTMENT_TOOLS[departmentId as OrganisationDepartmentId]);
  const permissions =
    row.permission_ceiling ??
    (isCeo
      ? ["agent:plan", "delegation:create", "governance:read"]
      : isChief
        ? ["agent:plan", "delegation:create"]
        : DEPARTMENT_PERMISSIONS[departmentId as OrganisationDepartmentId]);
  const memoryAccess =
    row.memory_access ??
    (isCeo
      ? "company"
      : isChief
        ? "department"
        : DEPARTMENT_MEMORY[departmentId as OrganisationDepartmentId]);
  const maxAutonomy = row.max_autonomy ?? (isCeo || isChief ? "L3" : "L2");
  const outputSchema =
    row.output_schema ??
    (departmentId === "security_governance" ? REVIEW_OUTPUT_SCHEMA : OUTPUT_SCHEMA);
  const aliases = Object.entries(ORGANISATION_AGENT_ALIASES)
    .filter(([, agentId]) => agentId === row.agent_id)
    .map(([alias]) => alias)
    .sort();
  const baseLimitations = [
    "cannot widen its own permission, model, tool or memory scope",
    "cannot approve its own work or review its own output",
    "cannot publish, deploy, spend or access secrets without owner approval",
  ];
  const mergedLimitations = row.limitations
    ? [...row.limitations, ...baseLimitations]
    : baseLimitations;
  const identityHeader =
    row.department_id === "intelligence_strategy"
      ? buildTejauraIdentityDirective({
          agentCode: row.agent_code,
          roleName: row.name,
          departmentName: departmentName(departmentId),
        })
      : null;
  const systemInstructions = [
    ...(identityHeader ? [identityHeader] : []),
    `You are ${row.name}, the ${row.name} in ${departmentName(departmentId)}.`,
    `Mission: ${row.mission}.`,
    ...(row.domain_instructions ?? []),
    `You may use only these tools: ${tools.length > 0 ? tools.join(", ") : "none"}.`,
    `You may act only within these permissions: ${permissions.join(", ")}.`,
    `You may read memory at this level: ${memoryAccess}.`,
    `You report to ${row.reports_to_agent_id ?? "the owner"}.`,
    "You must not grant permissions, approve your own work, publish externally, deploy to production, spend money, or access secrets.",
    "If a required model, tool, runtime or approval is unavailable, return blocked with the exact reason.",
    `Return a structured result matching ${outputSchema}.`,
  ].join("\n");

  return {
    agent_id: row.agent_id,
    name: row.name,
    department_id: departmentId,
    role: row.name,
    mission: row.mission,
    system_instructions: systemInstructions,
    capabilities: row.capabilities ?? [departmentId, row.agent_id],
    limitations: mergedLimitations,
    model_policy: modelPolicy,
    preferred_model_ids: [modelPolicy],
    fallback_model_ids: [],
    requires_model: row.runtime_binding === "agent_loop",
    tool_ids: tools,
    permission_ceiling: permissions,
    max_autonomy: maxAutonomy,
    memory_access: memoryAccess,
    reports_to_agent_id: row.reports_to_agent_id,
    runtime_binding: row.runtime_binding,
    execution_agent_id: row.execution_agent_id ?? null,
    status: "registered",
    is_ceo: isCeo,
    input_schema: INPUT_SCHEMA,
    output_schema: outputSchema,
    acceptance_requirements: [
      "Return a structured result that matches the declared output schema.",
      "Cite evidence for factual claims and state gaps explicitly.",
      "Escalate missing model, tool, runtime or approval prerequisites as blocked.",
    ],
    source_aliases: aliases,
  };
}

export const ORGANISATION_AGENTS: OrganisationAgentDefinition[] = [
  ...AGENT_ROWS.map(buildAgent),
  buildAgent(CEO_ROW),
];

export const ORGANISATION_CATALOGUE: OrganisationCatalogue = {
  schema_version: "1.0.0",
  departments: ORGANISATION_DEPARTMENTS,
  agents: ORGANISATION_AGENTS,
};

export function getOrganisationDepartment(
  departmentId: string,
): OrganisationDepartmentDefinition | null {
  return (
    ORGANISATION_DEPARTMENTS.find((department) => department.department_id === departmentId) ?? null
  );
}

export function getOrganisationAgent(agentId: string): OrganisationAgentDefinition | null {
  return ORGANISATION_AGENTS.find((agent) => agent.agent_id === agentId) ?? null;
}

export function resolveOrganisationAlias(aliasId: string): OrganisationAgentDefinition | null {
  const agentId = ORGANISATION_AGENT_ALIASES[aliasId];
  return agentId ? getOrganisationAgent(agentId) : null;
}
