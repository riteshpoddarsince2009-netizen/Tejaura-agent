import type {
  OrganisationAgentRecord,
  OrganisationContext,
  OrganisationDepartmentId,
  OrganisationDepartmentWorkforceInventory,
  OrganisationDispatchRecord,
  OrganisationDispatchHealthCounts,
  OrganisationExecutionReadiness,
  OrganisationOutcome,
  OrganisationRoleClassification,
  OrganisationRoleExecutionEvidence,
  OrganisationRoleInventory,
  OrganisationWorkforceInventory,
} from "../../agents/organisation-types.ts";
import type { DelegationEngine } from "../../agents/delegation-engine.ts";
import { DEPARTMENT_TOOLS } from "../../agents/department-tools.ts";
import { hasSpecialistImplementation } from "../../agents/index.ts";
import { INTEL_TOOL_EXECUTOR_NAMES } from "../intelligence-department/tools.ts";
import {
  BUILTIN_RUNTIME_TOOL_EXECUTORS,
  hasDepartmentToolExecutor,
  type ToolGateway,
} from "../tools/index.ts";
import type { OrganisationService } from "./organisation-service.ts";
import type { OrganisationExecutionService } from "./organisation-execution-service.ts";
import type { SqliteOrganisationStore } from "./sqlite-organisation-store.ts";

const DOMAIN_ALIGNED_AGENTS = new Set([
  "chief_intelligence_officer",
  "chief_technology_officer",
  "chief_design_officer",
  "chief_product_officer",
  "chief_marketing_officer",
  "chief_operating_officer",
  "chief_financial_officer",
  "chief_security_officer",
  "chief_customer_officer",
  "application_security",
  "customer_support",
  "full_stack_developer",
  "seo_specialist",
  "social_media_strategist",
  "ux_designer",
  "workflow_manager",
  "product_manager",
  "product_strategy",
  "product_roadmap",
  "project_manager",
  "strategic_planning",
]);

interface RoleEvidenceSummary {
  evidence: OrganisationRoleExecutionEvidence[];
  active_dispatch_ids: Set<string>;
  completed_dispatch_ids: Set<string>;
  failed_dispatch_ids: Set<string>;
  review_status: OrganisationRoleInventory["review_status"];
}

function classificationCounts(): Record<OrganisationRoleClassification, number> {
  return {
    VERIFIED_OPERATIONAL: 0,
    PARTIALLY_OPERATIONAL: 0,
    IMPLEMENTED_BUT_NOT_VERIFIED: 0,
    REGISTERED_ONLY: 0,
    NOT_IMPLEMENTED: 0,
    BLOCKED: 0,
  };
}

function adapterSpecificity(
  agent: OrganisationAgentRecord,
  readiness: OrganisationExecutionReadiness,
): OrganisationRoleInventory["adapter_specificity"] {
  if (!readiness.execution_agent_id || !readiness.action) return "missing";
  if (agent.is_ceo || agent.agent_id === readiness.execution_agent_id) return "direct";
  if (DOMAIN_ALIGNED_AGENTS.has(agent.agent_id)) return "domain_shared";
  return "shared";
}

function latestReviewStatus(
  evidence: OrganisationRoleExecutionEvidence[],
  active: boolean,
): OrganisationRoleInventory["review_status"] {
  if (active) return "pending";
  if (evidence.length === 0) return "not_run";
  const latest = evidence[0]!;
  if (latest.dispatch_status === "completed" && latest.qa_accepted) return "accepted";
  if (latest.dispatch_status === "completed") return "rejected";
  if (latest.dispatch_status === "failed") return "failed";
  if (latest.dispatch_status === "blocked") return "rejected";
  return "pending";
}

function emptyDispatchCounts(): OrganisationDispatchHealthCounts {
  return {
    total: 0,
    queued: 0,
    running: 0,
    completed: 0,
    failed: 0,
    blocked: 0,
    stale: 0,
    open: 0,
  };
}

export interface OrganisationWorkforceServiceOptions {
  organisation: OrganisationService;
  execution: OrganisationExecutionService;
  store: SqliteOrganisationStore;
  delegationEngine: DelegationEngine;
  toolGateway?: ToolGateway;
  clock?: () => Date;
}

export class OrganisationWorkforceService {
  private readonly organisation: OrganisationService;
  private readonly execution: OrganisationExecutionService;
  private readonly store: SqliteOrganisationStore;
  private readonly delegationEngine: DelegationEngine;
  private readonly toolGateway?: ToolGateway;
  private readonly clock: () => Date;

  constructor(options: OrganisationWorkforceServiceOptions) {
    this.organisation = options.organisation;
    this.execution = options.execution;
    this.store = options.store;
    this.delegationEngine = options.delegationEngine;
    this.toolGateway = options.toolGateway;
    this.clock = options.clock ?? (() => new Date());
  }

  inventory(ctx: OrganisationContext): OrganisationOutcome<OrganisationWorkforceInventory> {
    if (ctx.actor.type !== "owner" || ctx.actor.trusted_authenticated !== true) {
      return {
        ok: false,
        code: "ORGANISATION_OWNER_ONLY",
        error: "Only the authenticated owner may inspect the organisation workforce.",
      };
    }

    const dispatches = this.store.listDispatches(ctx.owner_id, 200);
    const evidenceByAgent = this.buildEvidence(dispatches);
    const adapterStates = new Map(
      this.delegationEngine
        .listAgents()
        .map(({ definition, state }) => [definition.id, state] as const),
    );
    const agents = this.organisation.listAgents();
    const ceoRecord = agents.find((agent) => agent.is_ceo) ?? null;
    const departmental = agents.filter((agent) => !agent.is_ceo);

    const buildRole = (agent: OrganisationAgentRecord): OrganisationRoleInventory => {
      const check = this.execution.checkAgent(agent.agent_id);
      const readiness: OrganisationExecutionReadiness = check.ok
        ? check.data
        : {
            agent_id: agent.agent_id,
            execution_agent_id: null,
            action: null,
            ready: false,
            blockers: [check.code],
          };
      const evidence = evidenceByAgent.get(agent.agent_id) ?? {
        evidence: [],
        active_dispatch_ids: new Set<string>(),
        completed_dispatch_ids: new Set<string>(),
        failed_dispatch_ids: new Set<string>(),
        review_status: "not_run" as const,
      };
      const active = evidence.active_dispatch_ids.size > 0;
      const reviewStatus = latestReviewStatus(evidence.evidence, active);
      const specificity = adapterSpecificity(agent, readiness);
      const modelBlockers = readiness.blockers.filter((blocker) => blocker.startsWith("MODEL_"));
      const modelReady = !agent.requires_model || modelBlockers.length === 0;

      let classification: OrganisationRoleClassification;
      let reason: string;
      if (agent.status === "retired" || agent.status === "blocked" || agent.status === "failed") {
        classification = "BLOCKED";
        reason = `Agent lifecycle status is ${agent.status}.`;
      } else if (agent.runtime_binding === "security_division") {
        classification = "PARTIALLY_OPERATIONAL";
        reason =
          "This role executes through the Phase 21 security-division workflow, not organisation dispatch. Its division evidence is separate from canonical dispatch evidence.";
      } else if (!readiness.execution_agent_id || !readiness.action) {
        classification = "REGISTERED_ONLY";
        reason = "No organisation execution adapter and canonical action resolved.";
      } else if (!readiness.ready) {
        classification = "BLOCKED";
        reason = readiness.blockers.join("; ") || "Readiness gate failed.";
      } else if (evidence.completed_dispatch_ids.size > 0 && reviewStatus === "accepted") {
        classification = "VERIFIED_OPERATIONAL";
        reason = `Completed canonical assignment with accepted independent QA: ${[...evidence.completed_dispatch_ids].join(", ")}.`;
      } else if (specificity === "shared") {
        classification = "PARTIALLY_OPERATIONAL";
        reason =
          "Executable through a shared domain adapter, but no accepted canonical dispatch proves role-specific operation.";
      } else if (evidence.failed_dispatch_ids.size > 0 || active) {
        classification = "PARTIALLY_OPERATIONAL";
        reason =
          evidence.failed_dispatch_ids.size > 0
            ? "The role has attempted a dispatch that did not complete with accepted QA."
            : "The role is executing in an open dispatch without a completed QA verdict.";
      } else {
        classification = "IMPLEMENTED_BUT_NOT_VERIFIED";
        reason =
          "Adapter and action resolve, but no canonical dispatch has exercised this role yet.";
      }

      const adapterState = readiness.execution_agent_id
        ? adapterStates.get(readiness.execution_agent_id)
        : undefined;
      const specialistImplemented = hasSpecialistImplementation(agent.agent_id);
      const hasBoundTools =
        agent.tool_ids.length > 0 &&
        agent.permission_ceiling.length > 0 &&
        agent.tool_ids.every((toolId) => {
          if (!DEPARTMENT_TOOLS.has(toolId)) return false;
          if (this.toolGateway) {
            return this.toolGateway.hasTool(toolId) && this.toolGateway.hasExecutor(toolId);
          }
          return (
            hasDepartmentToolExecutor(toolId) ||
            BUILTIN_RUNTIME_TOOL_EXECUTORS.has(toolId) ||
            INTEL_TOOL_EXECUTOR_NAMES.has(toolId)
          );
        });
      const lifecycleStages = {
        defined: true,
        implemented:
          specialistImplemented &&
          agent.runtime_binding !== "unimplemented" &&
          (agent.runtime_binding === "security_division" ||
            (Boolean(readiness.execution_agent_id) && Boolean(readiness.action))),
        tool_connected: hasBoundTools,
        tested: evidence.completed_dispatch_ids.size > 0 || evidence.failed_dispatch_ids.size > 0,
        operational: classification === "VERIFIED_OPERATIONAL",
      };
      return {
        agent_id: agent.agent_id,
        name: agent.name,
        department_id: agent.department_id,
        role: agent.role,
        mission: agent.mission,
        capabilities: agent.capabilities,
        limitations: agent.limitations,
        model_policy: agent.model_policy,
        preferred_model_ids: agent.preferred_model_ids,
        requires_model: agent.requires_model,
        model_ready: modelReady,
        model_blockers: modelBlockers,
        tool_ids: agent.tool_ids,
        permission_ceiling: agent.permission_ceiling,
        max_autonomy: agent.max_autonomy,
        memory_access: agent.memory_access,
        reports_to_agent_id: agent.reports_to_agent_id,
        runtime_binding: agent.runtime_binding,
        execution_agent_id: agent.execution_agent_id,
        execution_adapter: readiness.execution_agent_id,
        action: readiness.action,
        input_schema: agent.input_schema,
        output_schema: agent.output_schema,
        acceptance_requirements: agent.acceptance_requirements,
        readiness,
        adapter_specificity: specificity,
        classification,
        classification_reason: reason,
        lifecycle_stages: lifecycleStages,
        current_status: agent.status,
        active_dispatch_ids: [...evidence.active_dispatch_ids],
        completed_dispatches: evidence.completed_dispatch_ids.size,
        failed_dispatches: evidence.failed_dispatch_ids.size,
        review_status: reviewStatus,
        execution_evidence: evidence.evidence,
        adapter_health: adapterState?.health ?? "unknown",
        adapter_busy: Boolean(adapterState?.current_task_id),
      };
    };

    const roleInventories = departmental.map(buildRole);
    const ceo = ceoRecord ? buildRole(ceoRecord) : null;
    const counts = classificationCounts();
    const adapterCoverage = {
      direct: 0,
      domain_shared: 0,
      shared: 0,
      missing: 0,
    };
    let executionReady = 0;
    let activeAssignments = 0;
    const stageCounts = {
      defined: 0,
      implemented: 0,
      tool_connected: 0,
      tested: 0,
      operational: 0,
    };
    for (const role of roleInventories) {
      counts[role.classification] += 1;
      adapterCoverage[role.adapter_specificity] += 1;
      if (role.readiness.ready) executionReady += 1;
      activeAssignments += role.active_dispatch_ids.length;
      if (role.lifecycle_stages.defined) stageCounts.defined += 1;
      if (role.lifecycle_stages.implemented) stageCounts.implemented += 1;
      if (role.lifecycle_stages.tool_connected) stageCounts.tool_connected += 1;
      if (role.lifecycle_stages.tested) stageCounts.tested += 1;
      if (role.lifecycle_stages.operational) stageCounts.operational += 1;
    }

    const departments = this.organisation.listDepartments().map((department) => {
      const roles = roleInventories.filter(
        (role) => role.department_id === department.department_id,
      );
      const departmentCounts = classificationCounts();
      const departmentStages = {
        defined: 0,
        implemented: 0,
        tool_connected: 0,
        tested: 0,
        operational: 0,
      };
      const completed = new Set<string>();
      const failed = new Set<string>();
      const active = new Set<string>();
      const blockers = new Set<string>();
      let ready = 0;
      for (const role of roles) {
        departmentCounts[role.classification] += 1;
        if (role.lifecycle_stages.defined) departmentStages.defined += 1;
        if (role.lifecycle_stages.implemented) departmentStages.implemented += 1;
        if (role.lifecycle_stages.tool_connected) departmentStages.tool_connected += 1;
        if (role.lifecycle_stages.tested) departmentStages.tested += 1;
        if (role.lifecycle_stages.operational) departmentStages.operational += 1;
        if (role.readiness.ready) ready += 1;
        role.execution_evidence.forEach((item) => {
          if (item.dispatch_status === "completed" && item.qa_accepted) {
            completed.add(item.dispatch_id);
          } else if (item.dispatch_status === "failed" || item.dispatch_status === "blocked") {
            failed.add(item.dispatch_id);
          } else {
            active.add(item.dispatch_id);
          }
        });
        if (role.classification === "BLOCKED") blockers.add(role.classification_reason);
      }
      const chief = roles.find((role) => role.agent_id === department.chief_agent_id);
      const reviewStatus: OrganisationDepartmentWorkforceInventory["review_status"] = roles.some(
        (role) => role.review_status === "pending",
      )
        ? "pending"
        : roles.some((role) => role.review_status === "rejected")
          ? "rejected"
          : roles.some((role) => role.review_status === "failed")
            ? "failed"
            : roles.some((role) => role.review_status === "accepted")
              ? "accepted"
              : "not_run";
      const health: OrganisationDepartmentWorkforceInventory["health"] = !chief
        ? "offline"
        : chief.readiness.ready
          ? departmentCounts.BLOCKED > 0
            ? "degraded"
            : "healthy"
          : "degraded";
      return {
        department_id: department.department_id as OrganisationDepartmentId,
        name: department.name,
        mission: department.mission,
        chief_agent_id: department.chief_agent_id,
        role_count: roles.length,
        classifications: departmentCounts,
        stage_counts: departmentStages,
        execution_ready_count: ready,
        operational_count:
          departmentCounts.VERIFIED_OPERATIONAL + departmentCounts.PARTIALLY_OPERATIONAL,
        active_assignment_count: active.size,
        completed_dispatches: completed.size,
        failed_dispatches: failed.size,
        review_status: reviewStatus,
        health,
        blockers: [...blockers].slice(0, 12),
        roles,
      };
    });

    const modelAvailability = new Map<string, { roles: number; ready: number; blocked: number }>();
    for (const role of roleInventories) {
      const entry = modelAvailability.get(role.model_policy) ?? {
        roles: 0,
        ready: 0,
        blocked: 0,
      };
      entry.roles += 1;
      if (role.model_ready) entry.ready += 1;
      else entry.blocked += 1;
      modelAvailability.set(role.model_policy, entry);
    }
    const agentHealth = { healthy: 0, degraded: 0, offline: 0, unknown: 0 };
    for (const { state } of this.delegationEngine.listAgents()) {
      const health = state?.health ?? "unknown";
      agentHealth[health] += 1;
    }

    const dispatchCounts = this.store.listDispatches(ctx.owner_id, 200).reduce((acc, dispatch) => {
      acc.total += 1;
      acc[dispatch.status] += 1;
      if (dispatch.status === "queued" || dispatch.status === "running") acc.open += 1;
      return acc;
    }, emptyDispatchCounts());
    const blockers = [...new Set(departments.flatMap((department) => department.blockers))];
    return {
      ok: true,
      data: {
        generated_at: this.clock().toISOString(),
        owner_id: ctx.owner_id,
        departments,
        ceo,
        counts: {
          departments: departments.length,
          departmental_roles: roleInventories.length,
          total_roles_including_ceo: roleInventories.length + (ceo ? 1 : 0),
          by_classification: counts,
          by_stage: stageCounts,
          verified_operational: counts.VERIFIED_OPERATIONAL,
          partially_operational: counts.PARTIALLY_OPERATIONAL,
          blocked: counts.BLOCKED,
          execution_ready: executionReady,
          active_assignments: activeAssignments,
        },
        execution_adapter_coverage: adapterCoverage,
        model_availability: [...modelAvailability.entries()]
          .map(([model_policy, value]) => ({ model_policy, ...value }))
          .sort((left, right) => left.model_policy.localeCompare(right.model_policy)),
        agent_health: agentHealth,
        dispatches: dispatchCounts,
        blockers: blockers.slice(0, 50),
      },
    };
  }

  private buildEvidence(
    dispatches: OrganisationDispatchRecord[],
  ): Map<string, RoleEvidenceSummary> {
    const map = new Map<string, RoleEvidenceSummary>();
    const ensure = (agentId: string): RoleEvidenceSummary => {
      const existing = map.get(agentId);
      if (existing) return existing;
      const created: RoleEvidenceSummary = {
        evidence: [],
        active_dispatch_ids: new Set<string>(),
        completed_dispatch_ids: new Set<string>(),
        failed_dispatch_ids: new Set<string>(),
        review_status: "not_run",
      };
      map.set(agentId, created);
      return created;
    };
    for (const dispatch of dispatches) {
      const qaAccepted = dispatch.summary.qa_accepted === true;
      for (const assignment of dispatch.assignments) {
        const agentId =
          assignment.canonical_executor_agent_id ?? assignment.canonical_chief_agent_id;
        if (!agentId) continue;
        const entry = ensure(agentId);
        entry.evidence.push({
          dispatch_id: dispatch.dispatch_id,
          plan_id: dispatch.plan_id,
          assignment_id: assignment.assignment_id,
          dispatch_status: dispatch.status,
          qa_accepted: qaAccepted,
          updated_at: dispatch.updated_at,
        });
        if (dispatch.status === "queued" || dispatch.status === "running") {
          entry.active_dispatch_ids.add(dispatch.dispatch_id);
        } else if (dispatch.status === "completed" && qaAccepted) {
          entry.completed_dispatch_ids.add(dispatch.dispatch_id);
        } else {
          entry.failed_dispatch_ids.add(dispatch.dispatch_id);
        }
      }
    }
    for (const entry of map.values()) {
      entry.evidence.sort((left, right) => right.updated_at.localeCompare(left.updated_at));
      entry.review_status = latestReviewStatus(entry.evidence, entry.active_dispatch_ids.size > 0);
    }
    return map;
  }
}
