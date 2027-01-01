import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  GitBranch,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  UsersRound,
} from "lucide-react";

import { controlPlaneApi } from "../api/client.ts";
import type {
  OrganisationDispatchItem,
  OrganisationExecutionReadinessItem,
  OrganisationHealthItem,
  OrganisationOrgViewItem,
  OrganisationPlanReadinessItem,
  OrganisationRoleClassification,
  OrganisationRoleInventoryItem,
  OrganisationRoutePlanItem,
  OrganisationWorkforceInventoryItem,
} from "../types/controlPlane.ts";
import { formatTimestamp } from "./formatters.ts";

type RuntimeStatus = Awaited<ReturnType<typeof controlPlaneApi.getMissionRuntimeStatus>>["runtime"];

const STATUS_CLASS: Record<OrganisationDispatchItem["status"], string> = {
  queued: "border-amber/40 text-amber",
  running: "border-jade/40 text-jade",
  completed: "border-jade/40 text-jade",
  failed: "border-rust/40 text-rust",
  blocked: "border-rust/40 text-rust",
};

const CLASSIFICATION_CLASS: Record<OrganisationRoleClassification, string> = {
  VERIFIED_OPERATIONAL: "border-jade/45 text-jade",
  PARTIALLY_OPERATIONAL: "border-amber/40 text-amber",
  IMPLEMENTED_BUT_NOT_VERIFIED: "border-line-strong text-muted",
  REGISTERED_ONLY: "border-line text-quiet",
  NOT_IMPLEMENTED: "border-rust/35 text-rust",
  BLOCKED: "border-rust/45 text-rust",
};

function RoleBadge({ role }: { role: OrganisationRoleInventoryItem }) {
  return (
    <span
      className={`inline-flex shrink-0 border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.1em] ${CLASSIFICATION_CLASS[role.classification]}`}
      title={role.classification_reason}
    >
      {role.classification.replaceAll("_", " ")}
    </span>
  );
}

function taskCounts(summary: Record<string, unknown>) {
  const raw = summary.project_tasks;
  if (!raw || typeof raw !== "object") return null;
  const counts = raw as Record<string, unknown>;
  const number = (key: string) => (typeof counts[key] === "number" ? (counts[key] as number) : 0);
  return {
    total: number("total"),
    completed: number("completed"),
    failed: number("failed"),
    queued: number("queued"),
    running: number("running"),
    waiting_for_approval: number("waiting_for_approval"),
  };
}

function ReadinessBadge({
  readiness,
}: {
  readiness: OrganisationExecutionReadinessItem | undefined;
}) {
  if (!readiness) {
    return (
      <span className="border border-line px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
        Unchecked
      </span>
    );
  }
  return readiness.ready ? (
    <span className="inline-flex items-center gap-1 border border-jade/40 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-jade">
      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
      Ready
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 border border-rust/40 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-rust">
      <ShieldAlert className="h-3 w-3" aria-hidden="true" />
      Blocked
    </span>
  );
}

function WorkforcePanel({
  workforce,
  selectedDepartmentId,
  onSelectDepartment,
  roleFilter,
  onRoleFilter,
}: {
  workforce: OrganisationWorkforceInventoryItem;
  selectedDepartmentId: string | null;
  onSelectDepartment: (departmentId: string) => void;
  roleFilter: "all" | OrganisationRoleClassification;
  onRoleFilter: (value: "all" | OrganisationRoleClassification) => void;
}) {
  const selected = workforce.departments.find(
    (department) => department.department_id === selectedDepartmentId,
  );
  const roles = (selected?.roles ?? []).filter(
    (role) => roleFilter === "all" || role.classification === roleFilter,
  );
  const summary: Array<[string, number]> = [
    ["Verified", workforce.counts.verified_operational],
    ["Partial", workforce.counts.partially_operational],
    ["Ready", workforce.counts.execution_ready],
    ["Blocked", workforce.counts.blocked],
    ["Active", workforce.counts.active_assignments],
    [
      "Domain adapters",
      workforce.execution_adapter_coverage.domain_shared +
        workforce.execution_adapter_coverage.direct,
    ],
  ];
  return (
    <section
      data-testid="organisation-workforce"
      className="mt-5 border border-line bg-surface/30 p-5"
      aria-labelledby="organisation-workforce-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-jade">
            <UsersRound className="h-3.5 w-3.5" aria-hidden="true" />
            Workforce intelligence
          </p>
          <h2 id="organisation-workforce-heading" className="mt-1 font-serif text-2xl text-ivory">
            Live role status
          </h2>
          <p className="mt-1 max-w-2xl text-[11px] font-light leading-relaxed text-muted">
            Counts come from current readiness, adapters, dispatch evidence and accepted QA. A
            registered role is not counted as operational.
          </p>
        </div>
        <span className="font-mono text-[9px] text-quiet">
          {workforce.counts.departmental_roles} roles + CEO
        </span>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {summary.map(([label, value]) => (
          <div key={label} className="border border-line bg-ink/50 p-2.5">
            <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">{label}</p>
            <p className="mt-1 font-serif text-xl tabular-nums text-ivory">{value}</p>
          </div>
        ))}
      </div>
      {workforce.counts.by_stage && (
        <div
          data-testid="workforce-lifecycle-stages"
          className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-y border-line py-2 font-mono text-[9px] tabular-nums text-muted"
        >
          <span className="text-quiet">Lifecycle stages:</span>
          <span>
            Defined {workforce.counts.by_stage.defined}/{workforce.counts.departmental_roles}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Implemented {workforce.counts.by_stage.implemented}/
            {workforce.counts.departmental_roles}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Tools {workforce.counts.by_stage.tool_connected}/{workforce.counts.departmental_roles}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Tested {workforce.counts.by_stage.tested}/{workforce.counts.departmental_roles}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-jade">
            Operational {workforce.counts.by_stage.operational}/
            {workforce.counts.departmental_roles}
          </span>
        </div>
      )}
      <div className="mt-4 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {workforce.departments.map((department) => (
          <button
            key={department.department_id}
            type="button"
            onClick={() => onSelectDepartment(department.department_id)}
            className={`border p-3 text-left ${
              selectedDepartmentId === department.department_id
                ? "border-jade/50 bg-[#0f1a16]"
                : "border-line bg-ink/30 hover:border-line-strong"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-medium text-ivory">{department.name}</p>
                <p className="mt-0.5 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                  {department.health} · {department.role_count} roles
                </p>
              </div>
              <span className="font-mono text-[9px] text-jade">{department.operational_count}</span>
            </div>
            <p className="mt-1.5 font-mono text-[9px] text-muted">
              {department.classifications.VERIFIED_OPERATIONAL} verified ·{" "}
              {department.classifications.PARTIALLY_OPERATIONAL} partial ·{" "}
              {department.classifications.BLOCKED} blocked · {department.active_assignment_count}{" "}
              active
            </p>
            {department.blockers[0] && (
              <p className="mt-1 truncate text-[9px] text-rust">{department.blockers[0]}</p>
            )}
          </button>
        ))}
      </div>
      {selected && (
        <div className="mt-4 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-ivory">{selected.name} roles</p>
            <select
              value={roleFilter}
              onChange={(event) =>
                onRoleFilter(event.target.value as "all" | OrganisationRoleClassification)
              }
              aria-label="Filter roles by classification"
              className="min-h-[34px] border border-line bg-ink px-2 text-[10px] text-ivory"
            >
              <option value="all">All classifications</option>
              <option value="VERIFIED_OPERATIONAL">Verified operational</option>
              <option value="PARTIALLY_OPERATIONAL">Partially operational</option>
              <option value="IMPLEMENTED_BUT_NOT_VERIFIED">Implemented, not verified</option>
              <option value="REGISTERED_ONLY">Registered only</option>
              <option value="BLOCKED">Blocked</option>
            </select>
          </div>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {roles.map((role) => (
              <li key={role.agent_id} className="py-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-[11px] font-medium text-ivory">{role.name}</p>
                      <RoleBadge role={role} />
                      {role.adapter_busy && (
                        <span className="border border-jade/35 px-1.5 py-0.5 font-mono text-[8px] text-jade">
                          busy
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 font-mono text-[8px] text-quiet">
                      {role.agent_id} · {role.role}
                    </p>
                  </div>
                  <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                    {role.model_ready ? "model ready" : "model blocked"}
                  </span>
                </div>
                <p className="mt-1 text-[10px] font-light leading-relaxed text-muted">
                  {role.classification_reason}
                </p>
                <p className="mt-1 font-mono text-[8px] text-quiet">
                  adapter {role.execution_adapter ?? "missing"} · {role.action ?? "no action"} ·{" "}
                  {role.adapter_specificity} · memory {role.memory_access} ·{" "}
                  {role.completed_dispatches} completed · {role.failed_dispatches} failed
                </p>
                {role.lifecycle_stages && (
                  <p className="mt-1 font-mono text-[8px] text-muted">
                    stages:{" "}
                    {[
                      role.lifecycle_stages.defined ? "Defined" : "Not defined",
                      role.lifecycle_stages.implemented ? "Implemented" : "Stub",
                      role.lifecycle_stages.tool_connected ? "Tools connected" : "No tools",
                      role.lifecycle_stages.tested ? "Tested" : "Untested",
                      role.lifecycle_stages.operational ? "Operational" : "Not operational",
                    ].join(" · ")}
                  </p>
                )}
                {!role.readiness.ready && role.readiness.blockers.length > 0 && (
                  <p className="mt-1 font-mono text-[8px] text-rust">
                    {role.readiness.blockers.join(" · ")}
                  </p>
                )}
                {role.execution_evidence.length > 0 && (
                  <p className="mt-1 font-mono text-[8px] text-jade">
                    evidence{" "}
                    {role.execution_evidence
                      .slice(0, 2)
                      .map((item) => item.dispatch_id)
                      .join(", ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {roles.length === 0 && (
            <p className="mt-2 text-[10px] text-quiet">No roles match this filter.</p>
          )}
        </div>
      )}
      <div className="mt-3 grid gap-2 border-t border-line pt-3 sm:grid-cols-2">
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">
            Adapter health
          </p>
          <p className="mt-1 font-mono text-[9px] text-muted">
            healthy {workforce.agent_health.healthy} · degraded {workforce.agent_health.degraded} ·
            offline {workforce.agent_health.offline} · unknown {workforce.agent_health.unknown}
          </p>
        </div>
        <div>
          <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">
            Model policies
          </p>
          <p className="mt-1 font-mono text-[9px] leading-relaxed text-muted">
            {workforce.model_availability
              .map((item) => `${item.model_policy}: ${item.ready}/${item.roles}`)
              .join(" · ")}
          </p>
        </div>
      </div>
    </section>
  );
}

export function OrganisationView() {
  const [org, setOrg] = useState<OrganisationOrgViewItem | null>(null);
  const [plans, setPlans] = useState<OrganisationRoutePlanItem[]>([]);
  const [plan, setPlan] = useState<OrganisationRoutePlanItem | null>(null);
  const [planReadiness, setPlanReadiness] = useState<OrganisationPlanReadinessItem | null>(null);
  const [dispatches, setDispatches] = useState<OrganisationDispatchItem[]>([]);
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);
  const [health, setHealth] = useState<OrganisationHealthItem | null>(null);
  const [workforce, setWorkforce] = useState<OrganisationWorkforceInventoryItem | null>(null);
  const [workforceDepartment, setWorkforceDepartment] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<"all" | OrganisationRoleClassification>("all");
  const [chiefReadiness, setChiefReadiness] = useState<
    Record<string, OrganisationExecutionReadinessItem>
  >({});
  const [objective, setObjective] = useState("");
  const [priority, setPriority] = useState(50);
  const [maxDepartments, setMaxDepartments] = useState(4);
  const [requestedDepartmentIds, setRequestedDepartmentIds] = useState<string[]>([]);
  const [requestedAgentIds, setRequestedAgentIds] = useState<string[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<Array<{ path: string; content: string }>>(
    [],
  );
  const [testCommand, setTestCommand] = useState("");
  const [clarificationAnswers, setClarificationAnswers] = useState<Record<string, string>>({});
  const [approvalReason, setApprovalReason] = useState("");
  const [recoveryActions, setRecoveryActions] = useState<
    Record<string, "retry" | "reassign" | "escalate" | "pause" | "cancel">
  >({});
  const [recoveryReasons, setRecoveryReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [orgResult, planResult, dispatchResult, runtimeResult, healthResult, workforceResult] =
        await Promise.all([
          controlPlaneApi.getOrganisation(),
          controlPlaneApi.listOrganisationPlans(20),
          controlPlaneApi.listOrganisationDispatches(50),
          controlPlaneApi.getMissionRuntimeStatus().catch(() => null),
          controlPlaneApi.getOrganisationHealth().catch(() => null),
          controlPlaneApi.getOrganisationWorkforce().catch(() => null),
        ]);
      setOrg(orgResult.data);
      setPlans(planResult.data.plans);
      setPlan((current) => current ?? planResult.data.plans[0] ?? null);
      setDispatches(dispatchResult.data.dispatches);
      setRuntime(runtimeResult?.runtime ?? null);
      setHealth(healthResult?.data ?? null);
      setWorkforce(workforceResult?.data ?? null);
      setWorkforceDepartment((current) =>
        current &&
        workforceResult?.data?.departments.some(
          (department) => department.department_id === current,
        )
          ? current
          : (workforceResult?.data?.departments[0]?.department_id ?? null),
      );

      const entries = await Promise.all(
        orgResult.data.departments.map(async (department) => {
          if (!department.chief) return null;
          try {
            const result = await controlPlaneApi.getOrganisationAgentReadiness(
              department.chief.agent_id,
            );
            return [department.chief.agent_id, result.data] as const;
          } catch {
            return null;
          }
        }),
      );
      setChiefReadiness(Object.fromEntries(entries.filter((entry) => entry !== null)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load the organisation.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setClarificationAnswers(
      Object.fromEntries(
        (plan?.clarification_questions ?? []).map((item) => [item.question_id, item.answer ?? ""]),
      ),
    );
    setApprovalReason(plan?.approval_reason ?? "");
  }, [plan?.plan_id]);

  useEffect(() => {
    if (!plan) {
      setPlanReadiness(null);
      return;
    }
    let cancelled = false;
    void controlPlaneApi
      .getOrganisationPlanReadiness(plan.plan_id)
      .then((result) => {
        if (!cancelled) setPlanReadiness(result.data);
      })
      .catch(() => {
        if (!cancelled) setPlanReadiness(null);
      });
    return () => {
      cancelled = true;
    };
  }, [plan?.plan_id]);

  async function routeObjective() {
    if (objective.trim().length < 3) {
      setError("Enter an objective with at least 3 characters.");
      return;
    }
    setBusy("route");
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.routeOrganisationMission({
        objective: objective.trim(),
        priority,
        max_departments: maxDepartments,
        requested_department_ids: requestedDepartmentIds,
        requested_agent_ids: requestedAgentIds,
        workspace_files: workspaceFiles,
        test_command: testCommand.trim() || undefined,
      });
      setPlan(result.data.plan);
      const questions = result.data.plan.clarification_questions.length;
      setNotice(
        result.data.plan.clarification_status === "required"
          ? `Plan ${result.data.plan.plan_id} needs ${questions} owner answer(s) before approval.`
          : result.data.plan.execution_ready
            ? `Plan ${result.data.plan.plan_id} is ready for owner approval.`
            : `Plan ${result.data.plan.plan_id} is blocked by execution readiness.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to route the objective.");
    } finally {
      setBusy(null);
    }
  }

  async function answerPlanClarifications() {
    if (!plan) return;
    const missing = plan.clarification_questions.filter(
      (item) => (clarificationAnswers[item.question_id] ?? "").trim().length < 2,
    );
    if (missing.length > 0) {
      setError("Answer every clarification question with at least 2 characters.");
      return;
    }
    setBusy("clarify");
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.answerOrganisationClarifications(
        plan.plan_id,
        plan.clarification_questions.map((item) => ({
          question_id: item.question_id,
          answer: clarificationAnswers[item.question_id].trim(),
        })),
      );
      setPlan(result.data.plan);
      setNotice("Owner answers saved to project memory. Review the plan, then approve it.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save clarification answers.");
    } finally {
      setBusy(null);
    }
  }

  async function approvePlan() {
    if (!plan) return;
    setBusy("approve");
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.approveOrganisationPlan(
        plan.plan_id,
        approvalReason.trim() || undefined,
      );
      setPlan(result.data.plan);
      setNotice("Owner approval recorded. The plan can now be dispatched.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to approve the plan.");
    } finally {
      setBusy(null);
    }
  }

  async function dispatchPlan() {
    if (!plan) return;
    setBusy("dispatch");
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.dispatchOrganisationPlan(plan.plan_id);
      setNotice(
        result.data.duplicate
          ? `Dispatch already existed: ${result.data.dispatch.dispatch_id}.`
          : `Dispatch created: ${result.data.dispatch.dispatch_id}.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to dispatch the plan.");
    } finally {
      setBusy(null);
    }
  }

  async function recordRecoveryAction(dispatch: OrganisationDispatchItem) {
    const action = recoveryActions[dispatch.dispatch_id] ?? "escalate";
    const reason = (recoveryReasons[dispatch.dispatch_id] ?? "").trim();
    if (reason.length < 3) {
      setError("Enter a recovery reason with at least 3 characters.");
      return;
    }
    setBusy(`recovery:${dispatch.dispatch_id}`);
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.recordOrganisationRecoveryAction(dispatch.dispatch_id, {
        action,
        reason,
        task_ids: action === "retry" ? dispatch.recovery.retryable_task_ids : [],
      });
      setDispatches((current) =>
        current.map((item) =>
          item.dispatch_id === dispatch.dispatch_id ? result.data.dispatch : item,
        ),
      );
      setNotice(
        `Recovery action "${action}" recorded for ${dispatch.dispatch_id}. It does not execute automatically.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to record the recovery action.");
    } finally {
      setBusy(null);
    }
  }

  async function processDispatch(dispatch: OrganisationDispatchItem) {
    setBusy(dispatch.dispatch_id);
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.processOrganisationDispatch(dispatch.dispatch_id, 20);
      setNotice(`Dispatch ${result.data.dispatch.dispatch_id} is ${result.data.dispatch.status}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to process the dispatch.");
    } finally {
      setBusy(null);
    }
  }

  async function cancelDispatch(dispatch: OrganisationDispatchItem) {
    const reason = window.prompt(
      "Reason for cancelling this dispatch (3-500 characters):",
      "Owner cancelled the dispatch.",
    );
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setError("Cancellation reason must be at least 3 characters.");
      return;
    }
    setBusy(`cancel:${dispatch.dispatch_id}`);
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.cancelOrganisationDispatch(
        dispatch.dispatch_id,
        reason.trim(),
      );
      setNotice(
        `Dispatch ${dispatch.dispatch_id} cancelled with ${result.data.cancelled_count} task(s) stopped. Completed work is retained.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to cancel the dispatch.");
    } finally {
      setBusy(null);
    }
  }

  const readyChiefs = Object.values(chiefReadiness).filter((readiness) => readiness.ready).length;
  const openDispatches = dispatches.filter((dispatch) =>
    ["queued", "running"].includes(dispatch.status),
  ).length;

  return (
    <div className="mx-auto w-full max-w-6xl pb-12">
      <header className="pb-7">
        <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
          Organisation execution
        </p>
        <h1 className="mt-3 font-serif text-4xl leading-none tracking-[-0.03em] text-ivory sm:text-5xl">
          Departments that actually run
        </h1>
        <p className="mt-4 max-w-3xl text-sm font-light leading-relaxed text-muted">
          Route an objective to the CEO, inspect chief readiness, dispatch the plan into
          DelegationEngine, and watch the local runtime reconcile task state without owner polling.
        </p>
      </header>

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start justify-between gap-4 border border-rust/40 bg-[#1d1110] px-4 py-3 text-xs text-rust"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            ×
          </button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mb-4 flex items-start justify-between gap-4 border border-jade/35 bg-[#0f1a16] px-4 py-3 text-xs text-jade"
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            ×
          </button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Departments", org?.counts.departments ?? "—"],
          ["Agents", org?.counts.total_agents ?? "—"],
          ["Ready chiefs", `${readyChiefs}/${org?.counts.departments ?? 0}`],
          ["Open dispatches", openDispatches],
        ].map(([label, value]) => (
          <div key={String(label)} className="border border-line bg-surface/30 p-4">
            <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">{label}</p>
            <p className="mt-2 font-serif text-3xl text-ivory">{value}</p>
          </div>
        ))}
      </div>

      {health && (
        <section
          data-testid="organisation-health"
          className="mt-5 border border-line bg-surface/30 p-5"
          aria-labelledby="organisation-health-heading"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                Runtime health
              </p>
              <h2 id="organisation-health-heading" className="mt-1 font-serif text-2xl text-ivory">
                Organisation readiness
              </h2>
            </div>
            <span
              data-testid="organisation-health-status"
              className={`inline-flex items-center gap-1 border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] ${
                health.status === "healthy"
                  ? "border-jade/40 text-jade"
                  : health.status === "degraded"
                    ? "border-amber/40 text-amber"
                    : health.status === "unhealthy"
                      ? "border-rust/40 text-rust"
                      : "border-line text-quiet"
              }`}
            >
              {health.status === "healthy" ? (
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              )}
              {health.status}
            </span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Chiefs ready", `${health.chiefs.ready}/${health.chiefs.total}`],
              ["Open dispatches", health.dispatches.open],
              ["Failed dispatches", health.dispatches.failed],
              ["Stale dispatches", health.dispatches.stale],
              ["Specialist assignments", health.executors.specialist_assignments],
              ["Chief assignments", health.executors.chief_assignments],
              ["Completed dispatches", health.dispatches.completed],
              ["Stale after", `${health.stale_after_minutes}m`],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                data-testid={`health-${String(label).toLowerCase().replace(/\s+/g, "-")}`}
                className="border border-line bg-ink/50 p-3"
              >
                <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                  {label}
                </p>
                <p className="mt-1 font-serif text-xl text-ivory">{value}</p>
              </div>
            ))}
          </div>
          {health.blockers.length > 0 && (
            <ul className="mt-3 space-y-1" aria-label="Organisation health blockers">
              {health.blockers.slice(0, 6).map((blocker) => (
                <li key={blocker} className="font-mono text-[9px] text-rust">
                  {blocker}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[10px] font-light leading-relaxed text-quiet">
            This checks internal chief readiness and dispatch state. External uptime, queue depth,
            and support SLA are separate checks.
          </p>
        </section>
      )}

      {workforce && (
        <WorkforcePanel
          workforce={workforce}
          selectedDepartmentId={workforceDepartment}
          onSelectDepartment={(departmentId) => {
            setWorkforceDepartment(departmentId);
            setRoleFilter("all");
          }}
          roleFilter={roleFilter}
          onRoleFilter={setRoleFilter}
        />
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
        <section className="border border-line bg-surface/30 p-5">
          <div className="flex items-center gap-2">
            <Send className="h-4 w-4 text-jade" aria-hidden="true" />
            <h2 className="text-xs font-medium uppercase tracking-[0.14em] text-ivory">
              Route an objective
            </h2>
          </div>
          <label className="mt-4 block">
            <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
              Objective
            </span>
            <textarea
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
              rows={4}
              placeholder="Example: Ship a secure onboarding flow and prepare the launch campaign."
              className="mt-2 w-full resize-y border border-line bg-ink px-3 py-2 text-xs font-light leading-relaxed text-ivory outline-none focus:border-jade/60"
            />
          </label>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Priority
              </span>
              <select
                value={priority}
                onChange={(event) => setPriority(Number(event.target.value))}
                className="mt-2 min-h-[38px] w-full border border-line bg-ink px-3 text-[10px] text-ivory outline-none"
              >
                <option value={30}>Low</option>
                <option value={50}>Normal</option>
                <option value={70}>High</option>
                <option value={90}>Critical</option>
              </select>
            </label>
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Maximum departments
              </span>
              <select
                value={maxDepartments}
                onChange={(event) => setMaxDepartments(Number(event.target.value))}
                className="mt-2 min-h-[38px] w-full border border-line bg-ink px-3 text-[10px] text-ivory outline-none"
              >
                {[1, 2, 3, 4, 5, 6].map((count) => (
                  <option key={count} value={count}>
                    {count}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <fieldset className="border border-line bg-ink/30 p-3">
              <legend className="px-1 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Departments
              </legend>
              <div className="mt-1 grid max-h-32 gap-1 overflow-y-auto sm:grid-cols-2">
                {(org?.departments ?? []).map((department) => (
                  <label
                    key={department.department_id}
                    className="flex items-start gap-2 text-[10px] leading-relaxed text-muted"
                  >
                    <input
                      type="checkbox"
                      checked={requestedDepartmentIds.includes(department.department_id)}
                      onChange={(event) =>
                        setRequestedDepartmentIds((current) =>
                          event.target.checked
                            ? [...current, department.department_id]
                            : current.filter((id) => id !== department.department_id),
                        )
                      }
                      className="mt-0.5 h-3 w-3 accent-jade"
                    />
                    <span>{department.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="border border-line bg-ink/30 p-3">
              <legend className="px-1 font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Requested specialists
              </legend>
              <div className="mt-1 grid max-h-32 gap-1 overflow-y-auto sm:grid-cols-2">
                {(org?.agents ?? [])
                  .filter((agent) => !agent.is_ceo)
                  .map((agent) => (
                    <label
                      key={agent.agent_id}
                      className="flex items-start gap-2 text-[10px] leading-relaxed text-muted"
                    >
                      <input
                        type="checkbox"
                        checked={requestedAgentIds.includes(agent.agent_id)}
                        onChange={(event) =>
                          setRequestedAgentIds((current) =>
                            event.target.checked
                              ? [...current, agent.agent_id]
                              : current.filter((id) => id !== agent.agent_id),
                          )
                        }
                        className="mt-0.5 h-3 w-3 accent-jade"
                      />
                      <span>
                        {agent.name} · {agent.department_id.replaceAll("_", " ")}
                      </span>
                    </label>
                  ))}
              </div>
            </fieldset>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Allowlisted test command
              </span>
              <input
                value={testCommand}
                onChange={(event) => setTestCommand(event.target.value)}
                placeholder="npm test"
                className="mt-2 min-h-[38px] w-full border border-line bg-ink px-3 font-mono text-[10px] text-ivory outline-none focus:border-jade/60"
              />
            </label>
            <label className="block">
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Attach workspace file
              </span>
              <input
                type="file"
                accept=".txt,.md,.json,.js,.ts,.tsx,.jsx,.css,.html"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  if (file.size > 200_000) {
                    setError("Workspace files must be 200 KB or smaller.");
                    return;
                  }
                  const content = await file.text();
                  setWorkspaceFiles((current) => [
                    ...current.filter((item) => item.path !== file.name),
                    { path: file.name, content },
                  ]);
                  event.target.value = "";
                }}
                className="mt-2 block w-full text-[10px] text-muted file:mr-2 file:border file:border-line file:bg-surface file:px-2 file:py-1.5 file:text-[10px] file:text-ivory"
              />
              {workspaceFiles.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {workspaceFiles.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() =>
                        setWorkspaceFiles((current) =>
                          current.filter((item) => item.path !== file.path),
                        )
                      }
                      className="border border-line px-1.5 py-0.5 font-mono text-[8px] text-muted hover:border-rust/40 hover:text-rust"
                      title="Remove file"
                    >
                      {file.path} ×
                    </button>
                  ))}
                </div>
              )}
            </label>
          </div>
          <button
            type="button"
            onClick={() => void routeObjective()}
            disabled={busy !== null}
            className="mt-4 inline-flex min-h-[38px] items-center gap-2 bg-ivory px-4 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            {busy === "route" ? "Routing…" : "Route with CEO"}
          </button>

          {plan && (
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
                    Latest plan
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-muted">{plan.plan_id}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span
                    className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] ${
                      plan.execution_ready ? "border-jade/40 text-jade" : "border-rust/40 text-rust"
                    }`}
                  >
                    {plan.execution_ready ? "Execution ready" : "Blocked"}
                  </span>
                  <span
                    className={`border px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] ${
                      plan.approval_status === "approved"
                        ? "border-jade/40 text-jade"
                        : "border-amber/40 text-amber"
                    }`}
                  >
                    {plan.approval_status === "approved" ? "Owner approved" : "Approval pending"}
                  </span>
                </div>
              </div>
              <p className="mt-3 text-xs font-light leading-relaxed text-muted">{plan.objective}</p>
              {plan.analysis && (
                <div className="mt-3 border border-line bg-ink/40 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-jade">
                      CEO analysis
                    </p>
                    <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                      {plan.analysis.complexity} complexity
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] font-light leading-relaxed text-muted">
                    {plan.analysis.summary}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[9px] text-quiet">
                    <span className="border border-line px-1.5 py-0.5">
                      {plan.analysis.estimated_agents} agents
                    </span>
                    <span className="border border-line px-1.5 py-0.5">
                      {plan.analysis.estimated_tasks} tasks
                    </span>
                    <span className="border border-line px-1.5 py-0.5">
                      {plan.analysis.max_parallel_tasks} parallel
                    </span>
                    <span className="border border-line px-1.5 py-0.5">
                      ~{plan.analysis.estimated_runtime_minutes}m
                    </span>
                    <span className="border border-line px-1.5 py-0.5">
                      ${plan.analysis.budget_usd} budget
                    </span>
                  </div>
                  {plan.analysis.risk_flags.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {plan.analysis.risk_flags.map((flag) => (
                        <span
                          key={flag}
                          className="border border-amber/35 px-1.5 py-0.5 font-mono text-[8px] text-amber"
                        >
                          {flag}
                        </span>
                      ))}
                    </div>
                  )}
                  {plan.analysis.model_assistance && (
                    <div className="mt-2 flex flex-wrap gap-1.5 border-t border-line pt-2 font-mono text-[8px] uppercase tracking-[0.08em]">
                      <span
                        className={`border px-1.5 py-0.5 ${
                          plan.analysis.model_assistance.status === "executed"
                            ? "border-jade/40 text-jade"
                            : "border-amber/40 text-amber"
                        }`}
                      >
                        CEO model: {plan.analysis.model_assistance.status}
                      </span>
                      <span className="border border-line px-1.5 py-0.5 text-quiet">
                        {plan.analysis.model_assistance.model_name}
                      </span>
                      <span className="border border-line px-1.5 py-0.5 text-quiet">
                        {plan.analysis.model_assistance.external_transmission
                          ? "external transmission"
                          : "local only"}
                      </span>
                      <span className="border border-line px-1.5 py-0.5 text-quiet">
                        {plan.analysis.model_assistance.validated ? "validated" : "unvalidated"}
                      </span>
                    </div>
                  )}
                  {plan.clarification_questions.length > 0 && (
                    <div className="mt-2 border-t border-line pt-2">
                      <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-amber">
                        {plan.clarification_status === "required"
                          ? "Owner answers required before approval"
                          : "Owner clarifications"}
                      </p>
                      <ul className="mt-2 space-y-2">
                        {plan.clarification_questions.map((item) => (
                          <li key={item.question_id}>
                            <p className="text-[10px] leading-relaxed text-amber">
                              {item.question}
                              <span className="ml-1 font-mono text-[8px] uppercase text-quiet">
                                {item.source}
                              </span>
                            </p>
                            {plan.clarification_status === "required" ? (
                              <textarea
                                value={clarificationAnswers[item.question_id] ?? ""}
                                onChange={(event) =>
                                  setClarificationAnswers((current) => ({
                                    ...current,
                                    [item.question_id]: event.target.value,
                                  }))
                                }
                                rows={2}
                                placeholder="Owner answer (stored as confirmed project memory)"
                                className="mt-1 w-full border border-line bg-ink px-2 py-1.5 text-[11px] text-ivory outline-none focus:border-jade/50"
                              />
                            ) : (
                              <p className="mt-1 border border-line bg-ink/40 px-2 py-1.5 text-[10px] leading-relaxed text-muted">
                                {item.answer ?? "Not answered."}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="mt-2 border-t border-line pt-2">
                    <p className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                      <GitBranch className="h-3 w-3" aria-hidden="true" /> Parallel groups
                    </p>
                    <p className="mt-1 font-mono text-[9px] leading-relaxed text-muted">
                      {plan.analysis.parallel_groups
                        .map((group, index) => `${index + 1}: ${group.join(" + ")}`)
                        .join(" · ")}
                    </p>
                  </div>
                </div>
              )}
              <ul className="mt-3 space-y-2">
                {plan.assignments.map((assignment) => {
                  const executor = planReadiness?.assignments.find(
                    (item) => item.assignment_id === assignment.assignment_id,
                  )?.executor;
                  return (
                    <li key={assignment.assignment_id} className="border border-line bg-ink/50 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[11px] font-medium text-ivory">
                          {assignment.department_id}
                        </p>
                        <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                          {assignment.chief_agent_id}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] font-light leading-relaxed text-muted">
                        {assignment.objective}
                      </p>
                      {assignment.rationale && (
                        <p className="mt-1 text-[10px] leading-relaxed text-quiet">
                          {assignment.rationale}
                        </p>
                      )}
                      <p className="mt-1 font-mono text-[9px] text-quiet">
                        {executor
                          ? `${executor.kind}: ${executor.agent_id} → ${executor.execution_agent_id} · ${executor.action}`
                          : `${assignment.execution_agent_id ?? "no adapter"} · ${assignment.status}`}
                      </p>
                      {assignment.blockers.length > 0 && (
                        <p className="mt-1 text-[10px] text-rust">
                          {assignment.blockers.join(" · ")}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              {plan.blockers.length > 0 && (
                <p className="mt-2 text-[10px] text-rust">{plan.blockers.join(" · ")}</p>
              )}
              <div className="mt-3 flex flex-col gap-2">
                {plan.clarification_status === "required" && (
                  <button
                    type="button"
                    onClick={() => void answerPlanClarifications()}
                    disabled={busy !== null}
                    className="inline-flex min-h-[36px] items-center gap-2 border border-amber/40 px-3 text-[10px] font-medium uppercase tracking-[0.1em] text-amber disabled:opacity-40"
                  >
                    {busy === "clarify" ? "Saving answers…" : "Submit owner answers"}
                  </button>
                )}
                {plan.clarification_status !== "required" &&
                  plan.approval_status !== "approved" && (
                    <div className="flex flex-col gap-2 border border-line bg-ink/40 p-2">
                      <label
                        htmlFor={`approval-reason-${plan.plan_id}`}
                        className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet"
                      >
                        Owner approval reason
                      </label>
                      <input
                        id={`approval-reason-${plan.plan_id}`}
                        value={approvalReason}
                        onChange={(event) => setApprovalReason(event.target.value)}
                        maxLength={500}
                        placeholder="Why this bounded plan is approved"
                        className="min-h-[32px] border border-line bg-ink px-2 text-[11px] text-ivory outline-none focus:border-jade/50"
                      />
                      <button
                        type="button"
                        onClick={() => void approvePlan()}
                        disabled={!plan.execution_ready || busy !== null}
                        className="inline-flex min-h-[36px] items-center justify-center gap-2 border border-jade/40 px-3 text-[10px] font-medium uppercase tracking-[0.1em] text-jade disabled:opacity-40"
                      >
                        {busy === "approve" ? "Approving…" : "Approve plan"}
                      </button>
                    </div>
                  )}
                <button
                  type="button"
                  onClick={() => void dispatchPlan()}
                  disabled={
                    !plan.execution_ready ||
                    plan.approval_status !== "approved" ||
                    plan.clarification_status === "required" ||
                    busy !== null
                  }
                  className="inline-flex min-h-[36px] items-center gap-2 border border-jade/40 px-3 text-[10px] font-medium uppercase tracking-[0.1em] text-jade disabled:opacity-40"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  {busy === "dispatch" ? "Dispatching…" : "Dispatch approved plan"}
                </button>
              </div>
            </div>
          )}

          {plans.length > 1 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                Recent plans
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {plans.slice(0, 8).map((item) => (
                  <button
                    key={item.plan_id}
                    type="button"
                    onClick={() => setPlan(item)}
                    className={`border px-2 py-1 font-mono text-[9px] ${
                      item.plan_id === plan?.plan_id
                        ? "border-jade/50 text-jade"
                        : "border-line text-muted hover:border-line-strong"
                    }`}
                  >
                    {item.plan_id.slice(-8)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="border border-line bg-surface/30 p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-jade" aria-hidden="true" />
              <h2 className="text-xs font-medium uppercase tracking-[0.14em] text-ivory">
                Runtime
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading || busy !== null}
              className="inline-flex min-h-[32px] items-center gap-1.5 border border-line px-2 text-[9px] font-medium uppercase tracking-[0.1em] text-muted hover:border-line-strong hover:text-ivory disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3 w-3 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>
          {runtime ? (
            <>
              <dl className="mt-4 grid grid-cols-2 gap-3 text-[11px]">
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                    State
                  </dt>
                  <dd className={runtime.running ? "mt-1 text-jade" : "mt-1 text-amber"}>
                    {runtime.running ? "Running" : runtime.paused ? "Paused" : "Stopped"}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                    Interval
                  </dt>
                  <dd className="mt-1 text-ivory">{runtime.interval_ms} ms</dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                    Last tick
                  </dt>
                  <dd className="mt-1 text-muted">
                    {runtime.last_tick_at ? formatTimestamp(runtime.last_tick_at) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                    Ticks
                  </dt>
                  <dd className="mt-1 text-ivory">{runtime.tick_count}</dd>
                </div>
              </dl>
              {runtime.last_tick && (
                <div className="mt-4 border-t border-line pt-3">
                  <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    Last tick
                  </p>
                  <ul className="mt-2 space-y-1 text-[11px] text-muted">
                    <li>Tasks processed: {runtime.last_tick.processed_tasks}</li>
                    <li>Completed: {runtime.last_tick.completed_tasks}</li>
                    <li>Waiting for approval: {runtime.last_tick.waiting_for_approval}</li>
                    <li>Missions reconciled: {runtime.last_tick.reconciled_missions}</li>
                    <li>
                      Dispatches reconciled: {runtime.last_tick.organisation_dispatches_updated}
                    </li>
                  </ul>
                  {runtime.last_tick.errors.length > 0 && (
                    <div className="mt-2 flex items-start gap-2 text-[10px] text-rust">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{runtime.last_tick.errors.join(" · ")}</span>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <p className="mt-4 text-[11px] font-light text-muted">Runtime status is unavailable.</p>
          )}
        </section>
      </div>

      <section className="mt-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-jade">
              Departments
            </p>
            <h2 className="mt-1 font-serif text-2xl text-ivory">Chief readiness</h2>
          </div>
          {org && !org.validation.valid && (
            <span className="text-[10px] text-rust">{org.validation.errors.join(" · ")}</span>
          )}
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {loading && !org
            ? Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="h-36 animate-pulse border border-line" />
              ))
            : org?.departments.map((department) => {
                const readiness = department.chief
                  ? chiefReadiness[department.chief.agent_id]
                  : undefined;
                return (
                  <article
                    key={department.department_id}
                    className="border border-line bg-surface/30 p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                          {department.department_id}
                        </p>
                        <h3 className="mt-1 text-xs font-medium text-ivory">{department.name}</h3>
                      </div>
                      <ReadinessBadge readiness={readiness} />
                    </div>
                    <p className="mt-2 text-[11px] font-light leading-relaxed text-muted">
                      {department.mission}
                    </p>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                      <div>
                        <dt className="text-quiet">Chief</dt>
                        <dd className="mt-0.5 text-ivory">
                          {department.chief?.name ?? "Unassigned"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-quiet">Agents</dt>
                        <dd className="mt-0.5 text-ivory">
                          {department.active_count}/{department.agent_count} active
                        </dd>
                      </div>
                    </dl>
                    {readiness && readiness.blockers.length > 0 && (
                      <p className="mt-2 text-[10px] leading-relaxed text-rust">
                        {readiness.blockers.join(" · ")}
                      </p>
                    )}
                  </article>
                );
              })}
        </div>
      </section>

      <section className="mt-6">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-jade">Dispatches</p>
            <h2 className="mt-1 font-serif text-2xl text-ivory">Execution queue</h2>
          </div>
          <p className="text-[10px] text-quiet">
            The mission runtime reconciles open dispatches every tick.
          </p>
        </div>
        {dispatches.length === 0 ? (
          <p className="mt-3 border border-line px-4 py-8 text-center text-xs font-light text-muted">
            No dispatches yet. Route and dispatch a plan to start.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {dispatches.map((dispatch) => {
              const counts = taskCounts(dispatch.summary);
              return (
                <li key={dispatch.dispatch_id} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-mono text-[10px] text-ivory">{dispatch.dispatch_id}</p>
                        <span
                          className={`border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] ${STATUS_CLASS[dispatch.status]}`}
                        >
                          {dispatch.status}
                        </span>
                      </div>
                      <p className="mt-1 text-[10px] text-quiet">
                        Plan {dispatch.plan_id} · {dispatch.assignments.length} assignment(s) ·
                        updated {formatTimestamp(dispatch.updated_at)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void processDispatch(dispatch)}
                        disabled={busy !== null || !["queued", "running"].includes(dispatch.status)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 border border-line px-3 text-[9px] font-medium uppercase tracking-[0.1em] text-muted hover:border-line-strong hover:text-ivory disabled:opacity-40"
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        {busy === dispatch.dispatch_id ? "Processing…" : "Process now"}
                      </button>
                      {["queued", "running"].includes(dispatch.status) && (
                        <button
                          type="button"
                          onClick={() => void cancelDispatch(dispatch)}
                          disabled={busy !== null}
                          className="inline-flex min-h-[34px] items-center gap-1.5 border border-rust/35 px-3 text-[9px] font-medium uppercase tracking-[0.1em] text-rust disabled:opacity-40"
                        >
                          <Ban className="h-3 w-3" aria-hidden="true" />
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {dispatch.assignments.map((assignment) => (
                      <span
                        key={assignment.assignment_id}
                        className="border border-line px-2 py-1 font-mono text-[9px] text-muted"
                      >
                        {assignment.department_id} →{" "}
                        {assignment.canonical_executor_agent_id ??
                          assignment.canonical_chief_agent_id}{" "}
                        ({assignment.execution_agent_id}) · {assignment.action}
                      </span>
                    ))}
                  </div>
                  {counts && (
                    <p className="mt-2 text-[10px] text-muted">
                      Tasks {counts.completed}/{counts.total} completed
                      {counts.running > 0 ? ` · ${counts.running} running` : ""}
                      {counts.queued > 0 ? ` · ${counts.queued} queued` : ""}
                      {counts.waiting_for_approval > 0
                        ? ` · ${counts.waiting_for_approval} awaiting approval`
                        : ""}
                      {counts.failed > 0 ? ` · ${counts.failed} failed` : ""}
                    </p>
                  )}
                  {dispatch.recovery && dispatch.recovery.recommendation !== "none" && (
                    <div className="mt-2 border border-line bg-ink/40 p-2.5">
                      <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-amber">
                        Recovery: {dispatch.recovery.recommendation}
                      </p>
                      <p className="mt-1 text-[10px] font-light leading-relaxed text-muted">
                        {dispatch.recovery.notes.join(" · ") || "Owner review required."}
                      </p>
                      <p className="mt-1 font-mono text-[8px] text-quiet">
                        {dispatch.recovery.reason_codes.join(" · ")}
                      </p>
                      {["failed", "blocked"].includes(dispatch.status) && (
                        <div className="mt-2 flex flex-col gap-1.5 border-t border-line pt-2 sm:flex-row sm:items-end">
                          <label className="flex flex-col gap-1">
                            <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                              Action
                            </span>
                            <select
                              aria-label="Recovery action"
                              value={recoveryActions[dispatch.dispatch_id] ?? "escalate"}
                              onChange={(event) =>
                                setRecoveryActions((current) => ({
                                  ...current,
                                  [dispatch.dispatch_id]: event.target
                                    .value as (typeof current)[string],
                                }))
                              }
                              className="min-h-[30px] border border-line bg-ink px-2 text-[10px] text-ivory"
                            >
                              {["retry", "reassign", "escalate", "pause", "cancel"].map(
                                (action) => (
                                  <option key={action} value={action}>
                                    {action}
                                  </option>
                                ),
                              )}
                            </select>
                          </label>
                          <label className="flex flex-1 flex-col gap-1">
                            <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                              Reason
                            </span>
                            <input
                              aria-label="Recovery reason"
                              value={recoveryReasons[dispatch.dispatch_id] ?? ""}
                              onChange={(event) =>
                                setRecoveryReasons((current) => ({
                                  ...current,
                                  [dispatch.dispatch_id]: event.target.value,
                                }))
                              }
                              maxLength={500}
                              placeholder="Owner recovery decision"
                              className="min-h-[30px] border border-line bg-ink px-2 text-[10px] text-ivory"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => void recordRecoveryAction(dispatch)}
                            disabled={busy !== null}
                            className="min-h-[30px] border border-amber/40 px-2 font-mono text-[9px] uppercase tracking-[0.1em] text-amber disabled:opacity-40"
                          >
                            {busy === `recovery:${dispatch.dispatch_id}` ? "Recording…" : "Record"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {dispatch.recovery_actions.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {dispatch.recovery_actions.map((action) => (
                        <li
                          key={action.action_id}
                          className="border border-line bg-ink/30 px-2 py-1.5 text-[10px] text-muted"
                        >
                          <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-amber">
                            {action.action} · {action.status}
                          </span>{" "}
                          {action.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
