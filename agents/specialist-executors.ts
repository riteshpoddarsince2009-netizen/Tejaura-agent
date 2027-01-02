import { buildTejauraIdentityDirective } from "../core/identity/index.ts";
import { ChiefIntelligenceOfficerOrchestrator } from "../control-plane/intelligence-department/cio-orchestrator.ts";
import {
  AGENT_CODE_MAP,
  runBusinessIntelligenceAgent,
  runCompetitiveAnalysisAgent,
  runContinuousLearningAgent,
  runMarketResearchAgent,
  runOpportunityResearchAgent,
  runStrategicPlanningAgent,
  validateOpportunityWeights,
} from "../control-plane/intelligence-department/specialists.ts";
import { validateSpecialistDeliverable } from "../control-plane/intelligence-department/schemas.ts";
import {
  DEFAULT_OPPORTUNITY_WEIGHTS,
  type CompetitorInput,
  type EvidenceRecordInput,
  type ExpenseRecordInput,
  type IntelligenceAgentId,
  type OpportunityCandidateInput,
  type SpecialistTaskEnvelope,
} from "../control-plane/intelligence-department/types.ts";
import type {
  DelegationTaskRecord,
  DepartmentAgentResult,
  ReviewAgentResult,
  WatchdogResult,
} from "./delegation-types.ts";

export interface SpecialistProfile {
  agent_id: string;
  department_id: string;
  domain: string;
  deliverable_title: string;
  deliverable_kind: "plan" | "specification" | "code" | "copy" | "recommendation" | "report";
  analysis_dimensions: readonly string[];
  required_controls: readonly string[];
  evidence_requirements: readonly string[];
  escalation_triggers: readonly string[];
}

const SPECIALIST_PROFILES: Readonly<Record<string, SpecialistProfile>> = {
  // Office of the CEO
  ceo: {
    agent_id: "ceo",
    department_id: "office_of_the_ceo",
    domain: "Executive Orchestration & Portfolio Consolidation",
    deliverable_title: "Executive Mission Decomposition",
    deliverable_kind: "plan",
    analysis_dimensions: ["department_routing", "dependency_sequencing", "owner_gate_check"],
    required_controls: ["owner_final_authority", "independent_qa_gate", "budget_cap_enforcement"],
    evidence_requirements: ["department_reports", "qa_verdict", "audit_correlation"],
    escalation_triggers: [
      "spend_request",
      "external_publish",
      "production_deploy",
      "policy_change",
    ],
  },

  // Department 01 — Intelligence & Strategy
  chief_intelligence_officer: {
    agent_id: "chief_intelligence_officer",
    department_id: "intelligence_strategy",
    domain: "Parallel Intelligence Orchestration (INT-001)",
    deliverable_title: "CIO Strategic Intelligence Brief",
    deliverable_kind: "report",
    analysis_dimensions: [
      "intent_classification",
      "parallel_wave_coordination",
      "conflict_resolution",
    ],
    required_controls: ["parallel_only_dispatch", "ceo_final_reporting", "no_paid_api_fallback"],
    evidence_requirements: ["wave_latency_proof", "source_credibility_scores", "conflict_summary"],
    escalation_triggers: ["strategic_pivot", "cross_agent_conflict", "budget_above_zero"],
  },
  strategic_planning: {
    agent_id: "strategic_planning",
    department_id: "intelligence_strategy",
    domain: "Strategic Planning (INT-002)",
    deliverable_title: "Three-Phase Free-First Strategic Roadmap",
    deliverable_kind: "plan",
    analysis_dimensions: ["phased_milestones", "scenario_modeling", "dependency_critical_path"],
    required_controls: ["free_first_phase1", "owner_phase3_gate", "no_unapproved_spend"],
    evidence_requirements: ["milestone_exit_criteria", "risk_register", "constraint_alignment"],
    escalation_triggers: ["ROADMAP_PHASE3_APPROVAL_GATE", "budget_exceeded"],
  },
  business_intelligence: {
    agent_id: "business_intelligence",
    department_id: "intelligence_strategy",
    domain: "Read-Only Business Intelligence (INT-003)",
    deliverable_title: "Internal BI Telemetry & Revenue Snapshot",
    deliverable_kind: "report",
    analysis_dimensions: ["observed_revenue", "metric_velocity", "operational_capacity"],
    required_controls: ["strict_read_only", "zero_billing_mutation", "no_fabricated_kpis"],
    evidence_requirements: ["store_query_counts", "metric_timestamps", "missing_data_gaps"],
    escalation_triggers: ["BI_MUTATION_FORBIDDEN", "negative_margin_anomaly"],
  },
  opportunity_research: {
    agent_id: "opportunity_research",
    department_id: "intelligence_strategy",
    domain: "Weighted Opportunity Scoring (INT-004)",
    deliverable_title: "Weighted Digital Opportunity Matrix (20/20/15/10/10/10/10/5)",
    deliverable_kind: "report",
    analysis_dimensions: [
      "market_demand_20",
      "revenue_potential_20",
      "feasibility_15",
      "competition_10",
      "investment_10",
      "scalability_10",
      "problem_severity_10",
      "strategic_fit_5",
    ],
    required_controls: ["weight_sum_100_percent", "duplicate_check", "no_autonomous_launch"],
    evidence_requirements: ["rubric_factor_scores", "insufficient_information_flags"],
    escalation_triggers: ["OPPORTUNITY_AUTONOMOUS_LAUNCH_FORBIDDEN", "duplicate_opportunity"],
  },
  market_research: {
    agent_id: "market_research",
    department_id: "intelligence_strategy",
    domain: "Market Research & Freshness Verification (INT-005)",
    deliverable_title: "Evidence-Grounded Market & Demand Brief",
    deliverable_kind: "report",
    analysis_dimensions: [
      "demand_signals",
      "icp_segments",
      "willingness_to_pay",
      "freshness_audit",
    ],
    required_controls: [
      "source_date_vs_data_date_split",
      "stale_data_flagging",
      "no_fabricated_citations",
    ],
    evidence_requirements: ["primary_or_secondary_urls", "source_date", "data_date"],
    escalation_triggers: ["stale_data_date_gt_365d", "zero_supplied_sources"],
  },
  competitive_analysis: {
    agent_id: "competitive_analysis",
    department_id: "intelligence_strategy",
    domain: "Public Competitive Positioning (INT-006)",
    deliverable_title: "Public-Source Competitive Landscape Matrix",
    deliverable_kind: "report",
    analysis_dimensions: [
      "public_pricing",
      "feature_moat",
      "onboarding_friction",
      "positioning_gaps",
    ],
    required_controls: ["public_only_enforced", "speculation_labeled", "no_private_scraping"],
    evidence_requirements: ["verified_public_urls", "pricing_timestamps"],
    escalation_triggers: ["COMPETITIVE_NON_PUBLIC_FORBIDDEN", "unverified_competitor_claim"],
  },
  continuous_learning: {
    agent_id: "continuous_learning",
    department_id: "intelligence_strategy",
    domain: "Continuous Memory & Lesson Curation (INT-007)",
    deliverable_title: "Four-Category Knowledge Consolidation Report",
    deliverable_kind: "report",
    analysis_dimensions: [
      "working_memory",
      "episodic_memory",
      "semantic_memory",
      "procedural_memory",
    ],
    required_controls: ["contradiction_detection", "deduplication_hash", "governance_write_block"],
    evidence_requirements: ["category_counts", "staleness_warnings", "evidence_links"],
    escalation_triggers: ["CONTINUOUS_LEARNING_GOVERNANCE_FORBIDDEN", "knowledge_contradiction"],
  },

  // Department 02 — Engineering & Development
  chief_technology_officer: {
    agent_id: "chief_technology_officer",
    department_id: "engineering_development",
    domain: "Engineering Architecture & Technical Governance",
    deliverable_title: "CTO Technical Delivery & Sandbox Gate Assessment",
    deliverable_kind: "specification",
    analysis_dimensions: ["cross_system_impact", "sandbox_test_integrity", "security_posture"],
    required_controls: ["os_isolated_sandbox", "real_test_evidence_only", "no_paid_api_fallback"],
    evidence_requirements: ["changed_files", "executed_test_exit_0", "architecture_signoff"],
    escalation_triggers: ["production_deploy", "schema_breaking_change", "sandbox_unavailable"],
  },
  software_architect: {
    agent_id: "software_architect",
    department_id: "engineering_development",
    domain: "Systems Architecture & Interface Contracts",
    deliverable_title: "Architecture Decision Record (ADR) & Boundary Spec",
    deliverable_kind: "specification",
    analysis_dimensions: [
      "module_boundaries",
      "interface_contracts",
      "failure_modes",
      "coupling_risks",
    ],
    required_controls: [
      "fail_closed_defaults",
      "explicit_ts_esm_imports",
      "least_privilege_boundaries",
    ],
    evidence_requirements: ["contract_schemas", "dependency_graph", "sandbox_test_evidence"],
    escalation_triggers: ["core_policy_interface_change", "persistence_contract_migration"],
  },
  backend_engineer: {
    agent_id: "backend_engineer",
    department_id: "engineering_development",
    domain: "Backend APIs, Transactions & Persistence",
    deliverable_title: "Backend Endpoint, SQL & Transaction Implementation Report",
    deliverable_kind: "code",
    analysis_dimensions: [
      "api_validation",
      "sqlite_transactions",
      "idempotency_keys",
      "csrf_auth_guards",
    ],
    required_controls: ["prepared_sql_only", "owner_session_plus_csrf", "additive_migrations_only"],
    evidence_requirements: ["changed_backend_files", "unit_integration_test_output"],
    escalation_triggers: ["destructive_migration", "auth_route_modification"],
  },
  frontend_engineer: {
    agent_id: "frontend_engineer",
    department_id: "engineering_development",
    domain: "React UI, Accessibility & Client State",
    deliverable_title: "Frontend Component, A11y & State Implementation Report",
    deliverable_kind: "code",
    analysis_dimensions: [
      "component_hierarchy",
      "wcag_aa_contrast",
      "touch_targets_44px",
      "empty_error_states",
    ],
    required_controls: [
      "no_dangerouslySetInnerHTML",
      "semantic_landmarks",
      "five_destination_parity",
    ],
    evidence_requirements: ["changed_tsx_files", "typecheck_lint_output", "a11y_checks"],
    escalation_triggers: ["navigation_topology_change", "auth_token_storage_change"],
  },
  full_stack_developer: {
    agent_id: "full_stack_developer",
    department_id: "engineering_development",
    domain: "End-to-End Feature Delivery (UI + API + DB)",
    deliverable_title: "Full-Stack Vertical Slice Delivery Report",
    deliverable_kind: "code",
    analysis_dimensions: ["ui_api_contract_sync", "migration_safety", "end_to_end_verification"],
    required_controls: ["sandbox_isolation", "strict_schema_validation", "csrf_and_audit_trail"],
    evidence_requirements: ["frontend_and_backend_diffs", "executed_test_evidence"],
    escalation_triggers: ["external_integration_activation", "production_deployment"],
  },
  ai_ml_engineer: {
    agent_id: "ai_ml_engineer",
    department_id: "engineering_development",
    domain: "Local Model Routing, AirLLM & Prompt Safety",
    deliverable_title: "Local Intelligence Pipeline & Data-Class Boundary Spec",
    deliverable_kind: "specification",
    analysis_dimensions: [
      "local_runtime_eligibility",
      "data_class_c_d_isolation",
      "json_output_recovery",
    ],
    required_controls: [
      "zero_paid_api_fallback",
      "untrusted_content_fencing",
      "circuit_breaker_health",
    ],
    evidence_requirements: [
      "model_provenance_local_scope",
      "runtime_probe_results",
      "sandbox_tests",
    ],
    escalation_triggers: ["model_worker_offline", "external_transmission_blocked"],
  },
  devops_engineer: {
    agent_id: "devops_engineer",
    department_id: "engineering_development",
    domain: "CI/CD Pipelines, Containers & Release Gates",
    deliverable_title: "Container Hardening & Release Gate Verification Spec",
    deliverable_kind: "specification",
    analysis_dimensions: [
      "container_hardening",
      "ci_workflow_determinism",
      "artifact_hash_binding",
    ],
    required_controls: ["network_none", "read_only_rootfs", "cap_drop_all", "no_new_privileges"],
    evidence_requirements: ["container_runner_checks", "build_artifact_checksums"],
    escalation_triggers: ["privileged_container_flag", "assurance_gate_failure"],
  },
  infrastructure_engineer: {
    agent_id: "infrastructure_engineer",
    department_id: "engineering_development",
    domain: "Host Compute, Storage, Backups & Observability",
    deliverable_title: "Infrastructure Resilience & Backup/Restore Spec",
    deliverable_kind: "specification",
    analysis_dimensions: [
      "disk_budget",
      "backup_restore_integrity",
      "tls_local_binding",
      "telemetry_health",
    ],
    required_controls: ["loopback_default_binding", "master_key_file_0600", "backup_sha256_verify"],
    evidence_requirements: ["backup_restore_drill_pass", "pragma_integrity_check_ok"],
    escalation_triggers: ["host_storage_threshold", "unverified_restore_checksum"],
  },

  // Department 03 — Design & Experience
  chief_design_officer: {
    agent_id: "chief_design_officer",
    department_id: "design_experience",
    domain: "Design System Governance & Experience Sign-Off",
    deliverable_title: "CDO Design Quality & Accessibility Governance Brief",
    deliverable_kind: "specification",
    analysis_dimensions: ["system_coherence", "accessibility_compliance", "information_density"],
    required_controls: ["wcag_2_2_aa", "mobile_44px_targets", "no_decorative_slop"],
    evidence_requirements: ["component_inventory", "contrast_token_audit", "handoff_checklist"],
    escalation_triggers: ["design_system_breaking_change", "accessibility_blocker"],
  },
  ui_designer: {
    agent_id: "ui_designer",
    department_id: "design_experience",
    domain: "Interface Anatomy, Tokens & Component States",
    deliverable_title: "UI Component & Token State Specification",
    deliverable_kind: "specification",
    analysis_dimensions: [
      "grid_spacing",
      "typography_hierarchy",
      "interactive_states",
      "focus_rings",
    ],
    required_controls: ["44px_min_touch_target", "keyboard_focus_visible", "theme_token_alignment"],
    evidence_requirements: ["component_state_matrix", "token_table", "responsive_breakpoints"],
    escalation_triggers: ["contrast_below_4_5_1"],
  },
  ux_designer: {
    agent_id: "ux_designer",
    department_id: "design_experience",
    domain: "User Flows, Architecture & Recovery Paths",
    deliverable_title: "End-to-End UX Flow & Error-Recovery Blueprint",
    deliverable_kind: "specification",
    analysis_dimensions: [
      "task_completion_steps",
      "cognitive_load",
      "empty_loading_error_recovery",
    ],
    required_controls: [
      "zero_dead_ends",
      "explicit_owner_approval_cues",
      "accessibility_landmarks",
    ],
    evidence_requirements: ["state_flow_diagram", "navigation_map", "edge_case_states"],
    escalation_triggers: ["destructive_action_without_confirm"],
  },
  visual_designer: {
    agent_id: "visual_designer",
    department_id: "design_experience",
    domain: "Visual Hierarchy, Palette & Iconography",
    deliverable_title: "Visual System Palette & Hierarchy Specification",
    deliverable_kind: "specification",
    analysis_dimensions: ["surface_elevation", "color_semantics", "icon_stroke_consistency"],
    required_controls: [
      "semantic_status_colors_only",
      "high_contrast_text",
      "anti_clutter_discipline",
    ],
    evidence_requirements: ["palette_contrast_pairs", "typographic_scale", "icon_guidelines"],
    escalation_triggers: ["illegible_overlay_contrast"],
  },
  brand_identity: {
    agent_id: "brand_identity",
    department_id: "design_experience",
    domain: "TEJAURA Sovereign Brand Identity & Voice",
    deliverable_title: "TEJAURA Brand Identity & Voice Alignment Guide",
    deliverable_kind: "specification",
    analysis_dimensions: ["independent_product_identity", "voice_tone", "terminology_consistency"],
    required_controls: ["tejaura_creator_ritesh_poddar", "no_jarvis_chatgpt_gemini_drift"],
    evidence_requirements: ["brand_terminology_checks", "copy_voice_examples"],
    escalation_triggers: ["brand_identity_drift_detected"],
  },
  design_research: {
    agent_id: "design_research",
    department_id: "design_experience",
    domain: "Usability Heuristics & Evidence-Bounded Research",
    deliverable_title: "Usability Heuristic & Design Research Synthesis",
    deliverable_kind: "specification",
    analysis_dimensions: ["nielsen_heuristics", "accessibility_barriers", "evidence_provenance"],
    required_controls: ["supplied_evidence_only", "no_invented_user_quotes", "accessibility_first"],
    evidence_requirements: ["heuristic_findings", "explicit_research_gaps"],
    escalation_triggers: ["unverified_user_claim"],
  },

  // Department 04 — Product & Innovation
  chief_product_officer: {
    agent_id: "chief_product_officer",
    department_id: "product_innovation",
    domain: "Product Portfolio Governance & Value Alignment",
    deliverable_title: "CPO Portfolio Alignment & Strategic Bet Review",
    deliverable_kind: "plan",
    analysis_dimensions: ["portfolio_leverage", "free_first_adoption", "cross_team_dependencies"],
    required_controls: ["owner_scope_signoff", "measurable_exit_criteria", "zero_unapproved_spend"],
    evidence_requirements: ["initiative_ranking", "dependency_map", "acceptance_matrix"],
    escalation_triggers: ["scope_expansion", "paid_dependency_proposal"],
  },
  product_manager: {
    agent_id: "product_manager",
    department_id: "product_innovation",
    domain: "PRD Scoping, User Stories & Acceptance Criteria",
    deliverable_title: "Bounded Product Requirements & Acceptance Package",
    deliverable_kind: "plan",
    analysis_dimensions: [
      "problem_statement",
      "in_scope_vs_out_of_scope",
      "testable_acceptance_criteria",
    ],
    required_controls: ["explicit_non_goals", "qa_testable_criteria", "no_autonomous_execution"],
    evidence_requirements: ["user_stories", "acceptance_checklist", "risk_assumptions"],
    escalation_triggers: ["ambiguous_owner_requirement"],
  },
  product_research: {
    agent_id: "product_research",
    department_id: "product_innovation",
    domain: "Product Discovery & Problem Validation",
    deliverable_title: "Product Discovery & Problem Validation Brief",
    deliverable_kind: "report",
    analysis_dimensions: ["pain_frequency", "workflow_workarounds", "evidence_coverage"],
    required_controls: ["supplied_sources_only", "no_fabricated_interviews", "explicit_gaps"],
    evidence_requirements: ["source_citations", "validation_gaps"],
    escalation_triggers: ["zero_discovery_sources"],
  },
  product_strategy: {
    agent_id: "product_strategy",
    department_id: "product_innovation",
    domain: "Product Positioning & Strategic Bets",
    deliverable_title: "Product Positioning & Wedge Strategy Plan",
    deliverable_kind: "plan",
    analysis_dimensions: [
      "differentiation_wedge",
      "free_first_distribution",
      "falsifiable_metrics",
    ],
    required_controls: ["local_first_sovereignty", "owner_approval_for_launch"],
    evidence_requirements: ["strategic_bets", "counter_risks", "validation_milestones"],
    escalation_triggers: ["pricing_change_proposal"],
  },
  innovation: {
    agent_id: "innovation",
    department_id: "product_innovation",
    domain: "Low-Cost Experimentation & Prototype Charters",
    deliverable_title: "Bounded Innovation Hypothesis & Experiment Charter",
    deliverable_kind: "report",
    analysis_dimensions: ["hypothesis_clarity", "zero_cost_prototype_scope", "kill_criteria"],
    required_controls: [
      "supplied_sources_only",
      "bounded_sandbox_experiments",
      "zero_spend_default",
    ],
    evidence_requirements: ["falsification_threshold", "feasibility_assumptions"],
    escalation_triggers: ["experiment_requires_external_egress"],
  },
  product_roadmap: {
    agent_id: "product_roadmap",
    department_id: "product_innovation",
    domain: "Milestone Sequencing & Dependency Mapping",
    deliverable_title: "Sequenced Now / Next / Later Product Roadmap",
    deliverable_kind: "plan",
    analysis_dimensions: [
      "horizon_sequencing",
      "critical_path_blockers",
      "release_readiness_gates",
    ],
    required_controls: ["no_date_fabrication", "explicit_owner_checkpoints"],
    evidence_requirements: ["horizon_milestones", "dependency_edges", "gate_criteria"],
    escalation_triggers: ["critical_path_blocked"],
  },

  // Department 05 — Marketing & Growth
  chief_marketing_officer: {
    agent_id: "chief_marketing_officer",
    department_id: "marketing_growth",
    domain: "Marketing Governance & Release Approval Gate",
    deliverable_title: "CMO Campaign Coherence & Draft Governance Package",
    deliverable_kind: "copy",
    analysis_dimensions: ["channel_consistency", "claim_substantiation", "publish_gate_readiness"],
    required_controls: ["draft_only_no_autopublish", "owner_approval_required_for_release"],
    evidence_requirements: ["draft_assets", "substantiation_audit", "approval_status"],
    escalation_triggers: ["publish:public", "unsubstantiated_metric_claim"],
  },
  seo_specialist: {
    agent_id: "seo_specialist",
    department_id: "marketing_growth",
    domain: "Technical SEO, Keyword Clusters & Schema Audit",
    deliverable_title: "Technical SEO, Keyword & Metadata Specification",
    deliverable_kind: "recommendation",
    analysis_dimensions: [
      "search_intent_clusters",
      "meta_canonical_tags",
      "structured_data_json_ld",
    ],
    required_controls: ["no_ranking_promises", "no_autonomous_site_edits", "free_organic_focus"],
    evidence_requirements: ["keyword_clusters", "metadata_checklist", "content_briefs"],
    escalation_triggers: ["live_cms_publish_requested"],
  },
  content_strategist: {
    agent_id: "content_strategist",
    department_id: "marketing_growth",
    domain: "Editorial Architecture & Long-Form Strategy",
    deliverable_title: "Editorial Pillar & Long-Form Content Draft Package",
    deliverable_kind: "copy",
    analysis_dimensions: ["editorial_pillars", "audience_awareness_stage", "claim_verification"],
    required_controls: ["draft_only", "zero_fabricated_case_studies", "owner_release_gate"],
    evidence_requirements: ["pillar_outline", "draft_copy", "verification_notes"],
    escalation_triggers: ["publish:public"],
  },
  social_media_strategist: {
    agent_id: "social_media_strategist",
    department_id: "marketing_growth",
    domain: "Social Distribution & Platform Copy Adaptation",
    deliverable_title: "Platform-Adapted Social Draft & Cadence Package",
    deliverable_kind: "copy",
    analysis_dimensions: ["platform_format_fit", "hook_clarity", "cadence_spacing"],
    required_controls: ["external_publish_executed_false", "owner_approval_before_post"],
    evidence_requirements: ["platform_variants", "hashtag_accessibility_alt_notes"],
    escalation_triggers: ["publish:public"],
  },
  growth_marketing: {
    agent_id: "growth_marketing",
    department_id: "marketing_growth",
    domain: "Acquisition, Activation & Referral Loops",
    deliverable_title: "Zero-Budget Growth Loop & Experiment Draft Package",
    deliverable_kind: "copy",
    analysis_dimensions: ["acquisition_channels", "activation_checklist", "retention_triggers"],
    required_controls: [
      "zero_paid_ad_spend_default",
      "no_fabricated_conversion_rates",
      "draft_only",
    ],
    evidence_requirements: ["funnel_hypotheses", "instrumentation_events"],
    escalation_triggers: ["paid_media_spend_requested", "publish:public"],
  },
  conversion_optimisation: {
    agent_id: "conversion_optimisation",
    department_id: "marketing_growth",
    domain: "Conversion Funnel Audit & A/B Hypotheses",
    deliverable_title: "Conversion Friction Audit & CRO Experiment Drafts",
    deliverable_kind: "copy",
    analysis_dimensions: ["cta_hierarchy", "form_friction", "trust_proof_placement"],
    required_controls: ["draft_only", "require_baseline_before_claiming_lift"],
    evidence_requirements: ["friction_hypotheses", "experiment_guardrails"],
    escalation_triggers: ["publish:public"],
  },
  brand_marketing: {
    agent_id: "brand_marketing",
    department_id: "marketing_growth",
    domain: "Launch Positioning & Narrative Messaging",
    deliverable_title: "TEJAURA Brand Narrative & Launch Messaging Drafts",
    deliverable_kind: "copy",
    analysis_dimensions: ["category_positioning", "founder_story_alignment", "objection_handling"],
    required_controls: ["tejaura_sovereign_identity", "draft_only", "owner_approval_for_press"],
    evidence_requirements: ["messaging_pillars", "press_announcement_draft"],
    escalation_triggers: ["publish:public"],
  },

  // Department 06 — Business Operations
  chief_operating_officer: {
    agent_id: "chief_operating_officer",
    department_id: "business_operations",
    domain: "Cross-Department Operations & SLA Governance",
    deliverable_title: "COO Operational Readiness & Bottleneck Report",
    deliverable_kind: "report",
    analysis_dimensions: ["queue_health", "sla_adherence", "cross_team_handoffs"],
    required_controls: ["kill_switch_awareness", "no_unauthorized_external_ops"],
    evidence_requirements: ["supplied_metrics", "bottleneck_flags", "owner_action_items"],
    escalation_triggers: ["sla_breach", "worker_degradation"],
  },
  business_development: {
    agent_id: "business_development",
    department_id: "business_operations",
    domain: "Outbound Qualification & Pipeline Operations",
    deliverable_title: "ICP Qualification & Outbound Ops Readiness Report",
    deliverable_kind: "report",
    analysis_dimensions: ["icp_criteria", "qualification_rubric", "pipeline_hygiene"],
    required_controls: ["no_unapproved_external_emails", "supplied_crm_data_only"],
    evidence_requirements: ["qualification_scorecard", "watchdog_health_alerts"],
    escalation_triggers: ["external_outreach_send_requested"],
  },
  business_automation: {
    agent_id: "business_automation",
    department_id: "business_operations",
    domain: "Workflow Automation, Triggers & Idempotency",
    deliverable_title: "Trigger & Workflow Automation Specification",
    deliverable_kind: "report",
    analysis_dimensions: ["trigger_conditions", "idempotency_guarantees", "failure_backoff"],
    required_controls: ["max_missed_slots_cap", "study_mode_block_check", "owner_pause_control"],
    evidence_requirements: ["automation_rules", "anomaly_checks", "fallback_mode"],
    escalation_triggers: ["trigger_storm", "destructive_automation_rule"],
  },
  workflow_manager: {
    agent_id: "workflow_manager",
    department_id: "business_operations",
    domain: "Standard Operating Procedures & Watchdog Ops",
    deliverable_title: "Operational SOP & Watchdog SLA Report",
    deliverable_kind: "report",
    analysis_dimensions: ["sop_steps", "sla_thresholds", "stuck_task_detection"],
    required_controls: ["watchdog_read_only_scan", "owner_escalation_paths"],
    evidence_requirements: ["watchdog_alerts", "handoff_checklist"],
    escalation_triggers: ["STUCK_TASK", "WORKER_DEGRADED"],
  },
  project_manager: {
    agent_id: "project_manager",
    department_id: "business_operations",
    domain: "WBS Delivery Tracking & Critical Path Control",
    deliverable_title: "Project WBS, Timeline & Risk Tracker Plan",
    deliverable_kind: "plan",
    analysis_dimensions: ["work_breakdown", "dependency_locks", "qa_signoff_gates"],
    required_controls: ["bounded_scope", "evidence_before_done"],
    evidence_requirements: ["task_dependencies", "milestone_status", "risk_mitigations"],
    escalation_triggers: ["schedule_slip", "missing_qa_evidence"],
  },
  revenue_strategy: {
    agent_id: "revenue_strategy",
    department_id: "business_operations",
    domain: "Monetization Architecture & Pricing Strategy",
    deliverable_title: "Free-First Monetization & Unit Economics Report",
    deliverable_kind: "report",
    analysis_dimensions: [
      "tier_packaging",
      "value_metric",
      "conversion_triggers",
      "unit_economics",
    ],
    required_controls: ["no_live_price_mutation", "owner_pricing_signoff"],
    evidence_requirements: ["supplied_revenue_metrics", "explicit_assumptions_unknowns"],
    escalation_triggers: ["pricing_change_proposal", "negative_unit_economics"],
  },
  partnership_research: {
    agent_id: "partnership_research",
    department_id: "business_operations",
    domain: "Strategic Alliances & Ecosystem Partnerships",
    deliverable_title: "Partner Fit & Due-Diligence Ops Report",
    deliverable_kind: "report",
    analysis_dimensions: ["partner_value_exchange", "integration_feasibility", "reputation_risk"],
    required_controls: ["supplied_sources_only", "no_contract_commitment"],
    evidence_requirements: ["partner_scorecard", "watchdog_alerts", "open_questions"],
    escalation_triggers: ["contract_commitment_requested"],
  },

  // Department 07 — Finance & Administration
  chief_financial_officer: {
    agent_id: "chief_financial_officer",
    department_id: "finance_administration",
    domain: "Financial Governance & Zero-Spend Oversight",
    deliverable_title: "CFO Financial Control & Budget Cap Assessment",
    deliverable_kind: "report",
    analysis_dimensions: [
      "spend_cap_adherence",
      "cash_runway_sensitivity",
      "payment_control_audit",
    ],
    required_controls: ["strict_read_only", "no_unapproved_spend", "owner_payment_exclusivity"],
    evidence_requirements: ["supplied_financial_metrics", "variance_anomalies", "data_gaps"],
    escalation_triggers: ["spend_request", "negative_balance_anomaly"],
  },
  financial_analyst: {
    agent_id: "financial_analyst",
    department_id: "finance_administration",
    domain: "Cash Flow, Runway & Margin Modeling",
    deliverable_title: "Cash Flow, Runway & Margin Sensitivity Report",
    deliverable_kind: "report",
    analysis_dimensions: ["gross_margin", "burn_rate", "scenario_sensitivity"],
    required_controls: ["supplied_numbers_only", "no_fabricated_forecasts"],
    evidence_requirements: [
      "numeric_inputs_logged",
      "negative_value_anomalies",
      "missing_line_items",
    ],
    escalation_triggers: ["negative_cash_flow_detected"],
  },
  budget_management: {
    agent_id: "budget_management",
    department_id: "finance_administration",
    domain: "Budget Allocation, Variance & Cost Envelopes",
    deliverable_title: "Budget Envelope & Cost Variance Audit",
    deliverable_kind: "report",
    analysis_dimensions: ["department_caps", "actual_vs_budget_variance", "free_first_compliance"],
    required_controls: ["$0_default_monthly_cap", "read_only_audit"],
    evidence_requirements: ["cap_comparison", "overrun_anomalies"],
    escalation_triggers: ["budget_cap_breach"],
  },
  revenue_analyst: {
    agent_id: "revenue_analyst",
    department_id: "finance_administration",
    domain: "Billing Telemetry, MRR/ARR & Refund Reconciliation",
    deliverable_title: "Revenue, Subscription & Refund Reconciliation Report",
    deliverable_kind: "report",
    analysis_dimensions: ["mrr_arr_breakdown", "refund_rate", "webhook_reconciliation_gaps"],
    required_controls: ["zero_payment_mutation", "idempotent_ledger_read"],
    evidence_requirements: ["observed_revenue_metrics", "reconciliation_gaps"],
    escalation_triggers: ["refund_spike_anomaly", "unreconciled_webhook"],
  },
  accounting: {
    agent_id: "accounting",
    department_id: "finance_administration",
    domain: "General Ledger, Tax & Audit Trail Verification",
    deliverable_title: "Ledger Reconciliation & Tax Audit-Trail Report",
    deliverable_kind: "report",
    analysis_dimensions: [
      "double_entry_consistency",
      "tax_categorization",
      "audit_trail_completeness",
    ],
    required_controls: ["immutable_ledger_only", "zero_journal_tampering"],
    evidence_requirements: ["reconciled_line_items", "missing_receipt_gaps"],
    escalation_triggers: ["ledger_imbalance_detected"],
  },
  administration: {
    agent_id: "administration",
    department_id: "finance_administration",
    domain: "Vendor Governance, Contracts & Corporate Records",
    deliverable_title: "Administrative Compliance & Record Filing Report",
    deliverable_kind: "report",
    analysis_dimensions: ["vendor_onboarding_checks", "document_retention", "policy_filings"],
    required_controls: ["no_contract_execution", "no_secret_exposure_in_docs"],
    evidence_requirements: ["filing_checklist", "missing_artifact_list"],
    escalation_triggers: ["vendor_commitment_requested"],
  },

  // Department 08 — Security & Governance
  chief_security_officer: {
    agent_id: "chief_security_officer",
    department_id: "security_governance",
    domain: "Enterprise Security & Governance Sign-Off",
    deliverable_title: "CSO Security Posture & Policy Verdict",
    deliverable_kind: "report",
    analysis_dimensions: [
      "auth_csrf_enforcement",
      "sandbox_isolation",
      "secret_hygiene",
      "audit_continuity",
    ],
    required_controls: [
      "deny_by_default",
      "l4_owner_exclusivity",
      "critical_finding_blocks_release",
    ],
    evidence_requirements: ["security_findings", "injection_flags", "verdict"],
    escalation_triggers: ["critical_vulnerability", "unauthorized_privilege_field"],
  },
  red_team_ethical_hacker: {
    agent_id: "red_team_ethical_hacker",
    department_id: "security_governance",
    domain: "Authorized Scoped Penetration Testing",
    deliverable_title: "Scoped Security Engagement Finding Package",
    deliverable_kind: "report",
    analysis_dimensions: [
      "scope_manifest_check",
      "ownership_proof",
      "reproducible_exploit_evidence",
    ],
    required_controls: ["signed_owner_authorization", "rate_limit_10rps", "out_of_scope_blocked"],
    evidence_requirements: ["engagement_id", "scan_id", "verified_repro"],
    escalation_triggers: ["out_of_scope_target", "critical_finding"],
  },
  blue_team_defence: {
    agent_id: "blue_team_defence",
    department_id: "security_governance",
    domain: "Remediation Hardening & Retest Verification",
    deliverable_title: "Security Remediation & Retest Evidence Package",
    deliverable_kind: "report",
    analysis_dimensions: ["patch_verification", "regression_test_coverage", "hardening_controls"],
    required_controls: ["isolated_sandbox_retest", "independent_auditor_required"],
    evidence_requirements: ["remediation_diff", "retest_exit_0"],
    escalation_triggers: ["retest_failed"],
  },
  application_security: {
    agent_id: "application_security",
    department_id: "security_governance",
    domain: "Application Code & Injection Security Review",
    deliverable_title: "Application Security SAST & Threat Review",
    deliverable_kind: "report",
    analysis_dimensions: [
      "command_injection",
      "xss_dom_sinks",
      "secret_leakage",
      "container_escape_flags",
    ],
    required_controls: ["fail_on_critical_finding", "untrusted_prompt_fencing"],
    evidence_requirements: ["sast_rule_matches", "repository_hash", "severity_verdict"],
    escalation_triggers: ["POSSIBLE_SECRET_EXPOSURE", "ARBITRARY_PROCESS_EXECUTION"],
  },
  security_auditor: {
    agent_id: "security_auditor",
    department_id: "security_governance",
    domain: "Independent Security Evidence Auditing",
    deliverable_title: "Independent Security Audit Verdict",
    deliverable_kind: "report",
    analysis_dimensions: [
      "producer_reviewer_separation",
      "retest_authenticity",
      "control_effectiveness",
    ],
    required_controls: ["independent_auditor_only", "reject_unverified_fixes"],
    evidence_requirements: ["finding_disposition", "retest_artifacts"],
    escalation_triggers: ["self_review_attempt", "unverified_fix_claim"],
  },
  compliance: {
    agent_id: "compliance",
    department_id: "security_governance",
    domain: "Regulatory Compliance, Privacy & Control Mapping",
    deliverable_title: "Compliance Control Mapping & Privacy Audit",
    deliverable_kind: "report",
    analysis_dimensions: ["gdpr_pii_redaction", "audit_log_retention", "owner_consent_records"],
    required_controls: ["pii_minimization", "class_c_d_local_only", "audit_event_completeness"],
    evidence_requirements: ["control_mapping_status", "privacy_findings", "verdict"],
    escalation_triggers: ["pii_leakage_detected", "external_transmission_class_c_d"],
  },
  risk_management: {
    agent_id: "risk_management",
    department_id: "security_governance",
    domain: "Operational & Security Risk Register Scoring",
    deliverable_title: "Risk Matrix & Incident Treatment Review",
    deliverable_kind: "report",
    analysis_dimensions: ["likelihood_impact_matrix", "blast_radius", "compensating_controls"],
    required_controls: ["residual_risk_documented", "owner_risk_acceptance_gate"],
    evidence_requirements: ["risk_register_entries", "treatment_actions", "verdict"],
    escalation_triggers: ["high_residual_risk", "unmitigated_incident"],
  },

  // Department 09 — Customer Intelligence & Support
  chief_customer_officer: {
    agent_id: "chief_customer_officer",
    department_id: "customer_intelligence_support",
    domain: "Customer Experience & Support Governance",
    deliverable_title: "CCO Support Quality, Escalation & Privacy Review",
    deliverable_kind: "copy",
    analysis_dimensions: ["sla_triage_accuracy", "pii_protection", "escalation_discipline"],
    required_controls: ["no_auto_external_send", "sensitive_case_human_review"],
    evidence_requirements: ["triage_classification", "privacy_checks", "draft_package"],
    escalation_triggers: ["refund_or_legal_keyword", "pii_exposure_risk"],
  },
  customer_support: {
    agent_id: "customer_support",
    department_id: "customer_intelligence_support",
    domain: "Customer Ticket Triage & Safe Drafts",
    deliverable_title: "Customer Support Triage & Redacted Draft",
    deliverable_kind: "copy",
    analysis_dimensions: ["severity_triage", "policy_sensitivity", "response_clarity"],
    required_controls: ["no_external_send_executed", "no_account_identifier_leak"],
    evidence_requirements: ["triage_decision", "privacy_controls", "draft_response"],
    escalation_triggers: ["escalate_to_owner"],
  },
  customer_experience: {
    agent_id: "customer_experience",
    department_id: "customer_intelligence_support",
    domain: "Customer Journey & Friction Diagnostics",
    deliverable_title: "Customer Journey Friction & Escalation Draft",
    deliverable_kind: "copy",
    analysis_dimensions: ["onboarding_friction", "handoff_latency", "recovery_tone"],
    required_controls: ["no_external_send_executed", "human_escalation_on_sensitive"],
    evidence_requirements: ["journey_stage_tags", "friction_hypotheses", "draft_response"],
    escalation_triggers: ["churn_risk_signal", "escalate_to_owner"],
  },
  customer_research: {
    agent_id: "customer_research",
    department_id: "customer_intelligence_support",
    domain: "Voice-of-Customer & Segment Synthesis",
    deliverable_title: "Customer Research & Segmentation Brief",
    deliverable_kind: "report",
    analysis_dimensions: ["segment_needs", "adoption_blockers", "evidence_sufficiency"],
    required_controls: ["supplied_sources_only", "no_invented_personas"],
    evidence_requirements: ["cited_customer_sources", "confidence_and_gaps"],
    escalation_triggers: ["zero_customer_sources"],
  },
  feedback_analysis: {
    agent_id: "feedback_analysis",
    department_id: "customer_intelligence_support",
    domain: "Feedback Clustering, Sentiment & Anomaly Triage",
    deliverable_title: "Customer Feedback Thematic & Anomaly Report",
    deliverable_kind: "report",
    analysis_dimensions: ["theme_frequency", "sentiment_distribution", "metric_anomalies"],
    required_controls: ["supplied_feedback_metrics_only", "state_sample_size_gaps"],
    evidence_requirements: ["numeric_metrics_summary", "anomaly_items", "thematic_priorities"],
    escalation_triggers: ["negative_csat_anomaly"],
  },
  knowledge_management: {
    agent_id: "knowledge_management",
    department_id: "customer_intelligence_support",
    domain: "Help Center, Runbooks & Retrieval Quality",
    deliverable_title: "Knowledge Base Curation & Gap Report",
    deliverable_kind: "report",
    analysis_dimensions: ["article_coverage", "duplicate_detection", "staleness_audit"],
    required_controls: ["supplied_sources_only", "no_auto_doc_publish"],
    evidence_requirements: ["reviewed_sources", "knowledge_gaps"],
    escalation_triggers: ["conflicting_kb_articles"],
  },
  customer_success: {
    agent_id: "customer_success",
    department_id: "customer_intelligence_support",
    domain: "Onboarding, Health Tracking & Retention Plans",
    deliverable_title: "Customer Success Plan & Retention Draft",
    deliverable_kind: "copy",
    analysis_dimensions: ["activation_milestones", "renewal_risk_signals", "playbook_next_steps"],
    required_controls: ["no_external_send_executed", "evidence_backed_health_status"],
    evidence_requirements: ["triage_classification", "retention_checks", "draft_outreach"],
    escalation_triggers: ["escalate_to_owner", "renewal_at_risk"],
  },
};

export const IMPLEMENTED_SPECIALIST_IDS: ReadonlySet<string> = new Set(
  Object.keys(SPECIALIST_PROFILES),
);

export function hasSpecialistImplementation(agentId: string): boolean {
  return IMPLEMENTED_SPECIALIST_IDS.has(agentId);
}

export function getSpecialistProfile(agentId: string): SpecialistProfile | null {
  return SPECIALIST_PROFILES[agentId] ?? null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractCanonicalAgentId(input: Record<string, unknown>): string | null {
  if (isPlainObject(input.role_contract) && typeof input.role_contract.agent_id === "string") {
    return input.role_contract.agent_id;
  }
  if (typeof input.canonical_executor_agent_id === "string") {
    return input.canonical_executor_agent_id;
  }
  return null;
}

function buildRoleSpecificChecklist(
  profile: SpecialistProfile,
  objective: string,
): Record<string, unknown> {
  return {
    specialist_agent_id: profile.agent_id,
    department_id: profile.department_id,
    domain: profile.domain,
    objective,
    analysis_dimensions: [...profile.analysis_dimensions],
    enforced_controls: [...profile.required_controls],
    required_evidence: [...profile.evidence_requirements],
    escalation_triggers: [...profile.escalation_triggers],
    tejaura_identity_anchor:
      profile.agent_id === "brand_identity" || profile.department_id === "intelligence_strategy"
        ? buildTejauraIdentityDirective({
            roleName: profile.domain,
            departmentName: profile.department_id,
          })
        : "TEJAURA independent AI ecosystem (Owner L4 authority)",
  };
}

export function applySpecialistExecution(params: {
  task: DelegationTaskRecord;
  input: Record<string, unknown>;
  result: DepartmentAgentResult | ReviewAgentResult | WatchdogResult;
}): DepartmentAgentResult | ReviewAgentResult | WatchdogResult {
  const { task, input, result } = params;
  const canonicalId = extractCanonicalAgentId(input);
  if (!canonicalId) return result;
  const profile = getSpecialistProfile(canonicalId);
  if (!profile) return result;

  const existingMeta = isPlainObject(result.metadata) ? result.metadata : {};
  const objective =
    typeof input.objective === "string" && input.objective.trim().length > 0
      ? input.objective.trim()
      : task.description;
  const roleChecklist = buildRoleSpecificChecklist(profile, objective);

  const enrichedMetadata: Record<string, unknown> = {
    ...existingMeta,
    specialist_executor: canonicalId,
    specialist_domain: profile.domain,
    specialist_deliverable: profile.deliverable_title,
    role_specific_execution: true,
    specialist_profile: roleChecklist,
  };

  // Preserve blocked or failed execution states honestly without masking errors.
  if (result.status === "blocked" || result.status === "failed") {
    return {
      ...result,
      metadata: enrichedMetadata,
    };
  }

  // ReviewAgentResult path (Security Governance + QA Reviewer)
  if ("verdict" in result && Array.isArray(result.findings)) {
    const findings = [...result.findings];
    const upstreamText = JSON.stringify(
      Array.isArray(input.upstream_outputs) ? input.upstream_outputs : [],
    );
    if (
      profile.agent_id === "compliance" &&
      /@|\bssn\b|\bpassport\b|\bcredit.?card\b/i.test(upstreamText)
    ) {
      findings.push({
        severity: "medium",
        code: "COMPLIANCE_PII_PATTERN_REVIEW",
        message:
          "Upstream payload contains email or personal identifier patterns; confirm redaction and retention controls.",
        recommendation: "Apply core/privacy redaction before persisting or sharing downstream.",
      });
    }
    if (profile.agent_id === "risk_management" && findings.length === 0) {
      enrichedMetadata.risk_register_summary = {
        residual_risk: "low",
        evaluated_controls: [...profile.required_controls],
        treatment_recommendation: "Monitor through existing audit trail and owner approval gates.",
      };
    }
    const verdict: ReviewAgentResult["verdict"] = findings.some((f) => f.severity === "critical")
      ? "fail"
      : findings.length > 0
        ? result.verdict === "fail"
          ? "fail"
          : "pass_with_findings"
        : result.verdict;
    return {
      ...result,
      verdict,
      findings,
      summary: `[${profile.domain}] ${result.summary}`,
      metadata: enrichedMetadata,
    };
  }

  // WatchdogResult path (Operations / Workflow / BD / Partnership monitoring roles)
  if ("alerts" in result && Array.isArray(result.alerts)) {
    return {
      ...result,
      summary: `[${profile.domain}] ${result.summary}`,
      metadata: enrichedMetadata,
    };
  }

  // DepartmentAgentResult path
  const deptResult = result as DepartmentAgentResult;
  const deliverables = Array.isArray(deptResult.deliverables) ? [...deptResult.deliverables] : [];
  if (deliverables.length > 0 && deptResult.model_assisted !== true) {
    const first = deliverables[0]!;
    const parsedFirst = safeJsonParse(first.content);
    if (parsedFirst) {
      const mergedPayload = {
        ...parsedFirst,
        specialist_execution: roleChecklist,
        ...(profile.agent_id === "brand_identity"
          ? {
              brand_guardrails: {
                product_name: "TEJAURA",
                creator: "Ritesh Poddar",
                prohibited_aliases: ["Jarvis", "ChatGPT", "Gemini", "Claude"],
              },
            }
          : {}),
        ...(profile.department_id === "marketing_growth"
          ? { external_publish_executed: false, draft_only_enforced: true }
          : {}),
        ...(profile.department_id === "finance_administration"
          ? { read_only_financial_audit: true, free_first_cap_usd: 0 }
          : {}),
      };
      deliverables[0] = {
        ...first,
        name:
          profile.department_id === "engineering_development"
            ? first.name
            : profile.deliverable_title,
        content: JSON.stringify(mergedPayload, null, 2),
      };
    }
  } else if (deliverables.length === 0) {
    deliverables.push({
      name: profile.deliverable_title,
      kind: profile.deliverable_kind,
      content: JSON.stringify(roleChecklist, null, 2),
    });
  }

  return {
    ...deptResult,
    summary: `[${profile.domain}] ${deptResult.summary}`,
    deliverables,
    metadata: enrichedMetadata,
  };
}

export async function executeDepartment01SpecialistDelegation(params: {
  task: DelegationTaskRecord;
  input: Record<string, unknown>;
  result: DepartmentAgentResult | ReviewAgentResult | WatchdogResult;
  signal?: AbortSignal;
}): Promise<DepartmentAgentResult | ReviewAgentResult | WatchdogResult> {
  const canonicalId = extractCanonicalAgentId(params.input);
  const profile = canonicalId ? getSpecialistProfile(canonicalId) : null;
  if (!profile || profile.department_id !== "intelligence_strategy") {
    return params.result;
  }

  const baseResult = params.result;
  if (baseResult.status === "blocked" || baseResult.status === "failed") {
    return baseResult;
  }
  if ("verdict" in baseResult || "alerts" in baseResult) {
    return baseResult;
  }

  const agentId = profile.agent_id as IntelligenceAgentId;
  const objective =
    typeof params.input.objective === "string" && params.input.objective.trim().length > 0
      ? params.input.objective.trim()
      : params.task.description;

  const now = () => new Date();
  const weightsCheck = validateOpportunityWeights(
    isPlainObject(params.input.opportunity_weights)
      ? (params.input.opportunity_weights as Record<string, number>)
      : undefined,
  );
  const weights = weightsCheck.ok ? weightsCheck.weights : { ...DEFAULT_OPPORTUNITY_WEIGHTS };
  const freeFirst = params.input.free_first !== false;
  const budgetUsd =
    typeof params.input.budget_usd === "number" && Number.isFinite(params.input.budget_usd)
      ? Math.max(0, params.input.budget_usd)
      : 0;

  if (agentId === "chief_intelligence_officer") {
    const cio = new ChiefIntelligenceOfficerOrchestrator();
    const requestPayload = {
      objective,
      free_first: freeFirst,
      budget_usd: budgetUsd,
      constraints: Array.isArray(params.input.constraints)
        ? params.input.constraints.map(String)
        : [],
    };
    const intent = cio.analyzeIntent(requestPayload);
    const selected = cio.selectAgents(requestPayload, intent);
    const { round1, round2 } = cio.decomposeMission({
      missionId: params.task.project_id || params.task.task_id,
      request: requestPayload,
      selectedAgents: selected,
      intent,
      correlationId: params.task.task_id,
    });
    const planPayload = {
      agent_id: agentId,
      agent_code: AGENT_CODE_MAP[agentId],
      authority_config: cio.authorityConfig,
      intent_classification: intent,
      selected_agents: selected,
      round1_tasks: round1.map((t) => ({ task_id: t.task_id, agent_id: t.agent_id })),
      round2_tasks: round2.map((t) => ({
        task_id: t.task_id,
        agent_id: t.agent_id,
        depends_on: t.depends_on_task_ids,
      })),
    };
    return {
      ...baseResult,
      summary: `CIO (${AGENT_CODE_MAP[agentId]}) analyzed intent (${intent.primary_intent}) and decomposed ${selected.length} specialist(s) into parallel Waves 1-2.`,
      deliverables: [
        {
          name: profile.deliverable_title,
          kind: "report",
          content: JSON.stringify(planPayload, null, 2),
        },
      ],
      metadata: {
        ...(isPlainObject(baseResult.metadata) ? baseResult.metadata : {}),
        intelligence_specialist_executed: true,
        agent_code: AGENT_CODE_MAP[agentId],
      },
    };
  }

  const envelope: SpecialistTaskEnvelope = {
    task_id: params.task.task_id,
    mission_id: params.task.project_id || params.task.task_id,
    agent_id: agentId,
    agent_code: AGENT_CODE_MAP[agentId],
    round: agentId === "strategic_planning" || agentId === "continuous_learning" ? 2 : 1,
    depends_on_task_ids: [],
    objective,
    constraints: Array.isArray(params.input.constraints)
      ? params.input.constraints.map(String)
      : [],
    free_first: freeFirst,
    budget_usd: budgetUsd,
    project_id: params.task.project_id || null,
    correlation_id: params.task.task_id,
    opportunity_weights: weights,
    supplied_evidence: Array.isArray(params.input.supplied_evidence)
      ? (params.input.supplied_evidence as EvidenceRecordInput[])
      : [],
    opportunity_candidates: Array.isArray(params.input.opportunity_candidates)
      ? (params.input.opportunity_candidates as OpportunityCandidateInput[])
      : [],
    competitors: Array.isArray(params.input.competitors)
      ? (params.input.competitors as CompetitorInput[])
      : [],
    expense_records: Array.isArray(params.input.expense_records)
      ? (params.input.expense_records as ExpenseRecordInput[])
      : undefined,
    proposed_action:
      typeof params.input.proposed_action === "string" ? params.input.proposed_action : null,
    period_window_days:
      typeof params.input.period_window_days === "number" ? params.input.period_window_days : 30,
    upstream_results: {},
  };

  const deps = { ownerId: "delegation_owner", clock: now };
  const runnerMap = {
    strategic_planning: runStrategicPlanningAgent,
    business_intelligence: runBusinessIntelligenceAgent,
    opportunity_research: runOpportunityResearchAgent,
    market_research: runMarketResearchAgent,
    competitive_analysis: runCompetitiveAnalysisAgent,
    continuous_learning: runContinuousLearningAgent,
  };
  const specialistResult = await runnerMap[agentId](envelope, deps, params.signal);
  const validation = validateSpecialistDeliverable(specialistResult);
  const mappedStatus: DepartmentAgentResult["status"] =
    specialistResult.status === "completed" && validation.valid
      ? "completed"
      : specialistResult.status === "blocked"
        ? "blocked"
        : "failed";

  return {
    ...baseResult,
    status: mappedStatus,
    summary: specialistResult.summary,
    deliverables: [
      {
        name: profile.deliverable_title,
        kind: profile.deliverable_kind,
        content: JSON.stringify(
          {
            agent_id: specialistResult.agent_id,
            agent_code: specialistResult.agent_code,
            status: specialistResult.status,
            execution_mode: specialistResult.execution_mode,
            confidence: specialistResult.confidence,
            verified_claims: specialistResult.verified_claims,
            unknowns_and_gaps: specialistResult.unknowns_and_gaps,
            recommendations: specialistResult.recommendations,
            structured_output: specialistResult.structured_output,
            validation,
          },
          null,
          2,
        ),
      },
    ],
    metadata: {
      ...(isPlainObject(baseResult.metadata) ? baseResult.metadata : {}),
      intelligence_specialist_executed: true,
      agent_code: specialistResult.agent_code,
      execution_mode: specialistResult.execution_mode,
      validation_passed: validation.valid,
      blocker_code: specialistResult.error_code ?? null,
    },
  };
}
