import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Target,
  UserPlus,
  UserRound,
  UsersRound,
} from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import type {
  WorkforceAssignmentItem,
  WorkforceCycleItem,
  WorkforceDepartmentId,
  WorkforceEmployeeItem,
  WorkforceOrgItem,
  WorkforcePerformanceItem,
  WorkforceReviewItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const DEPARTMENT_ORDER: WorkforceDepartmentId[] = [
  'executive',
  'security',
  'engineering',
  'business',
  'operations',
  'design',
  'quality',
  'research',
  'marketing',
];

const STATUS_TONE: Record<WorkforceEmployeeItem['status'], string> = {
  active: 'border-jade/40 bg-[#0f1816] text-jade',
  idle: 'border-line-strong bg-surface text-muted',
  blocked: 'border-amber/40 bg-[#1d1810] text-amber',
  retired: 'border-rust/40 bg-[#1d1110] text-rust',
};

function titleCase(value: string): string {
  return value
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function WorkforceOrgPanel() {
  const [org, setOrg] = useState<WorkforceOrgItem | null>(null);
  const [selectedDepartment, setSelectedDepartment] = useState<WorkforceDepartmentId>('executive');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [assignments, setAssignments] = useState<WorkforceAssignmentItem[]>([]);
  const [reviews, setReviews] = useState<WorkforceReviewItem[]>([]);
  const [performance, setPerformance] = useState<WorkforcePerformanceItem | null>(null);
  const [cycle, setCycle] = useState<WorkforceCycleItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [roleId, setRoleId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [assignmentTitle, setAssignmentTitle] = useState('');
  const [evidenceText, setEvidenceText] = useState('evidence/');
  const [cycleObjective, setCycleObjective] = useState('');

  const department = useMemo(
    () => org?.departments.find((item) => item.department_id === selectedDepartment) ?? null,
    [org, selectedDepartment],
  );
  const selectedEmployee = useMemo(
    () => org?.employees.find((item) => item.employee_id === selectedEmployeeId) ?? null,
    [org, selectedEmployeeId],
  );
  const ceo = org?.employees.find((employee) => employee.role_id === 'ceo_strategy') ?? null;
  const specialistRoles = useMemo(
    () =>
      (department?.roles ?? []).filter(
        (role) => role.role_id !== department?.director_role_id && role.role_id !== 'ceo_strategy',
      ),
    [department],
  );

  const loadOrg = useCallback(async () => {
    setLoading(true);
    try {
      const response = await controlPlaneApi.getWorkforceOrg();
      setOrg(response.data);
      setSelectedEmployeeId((current) => {
        if (current && response.data.employees.some((employee) => employee.employee_id === current)) {
          return current;
        }
        return (
          response.data.departments.find((item) => item.department_id === selectedDepartment)
            ?.director?.employee_id ??
          response.data.employees[0]?.employee_id ??
          null
        );
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the workforce registry.');
    } finally {
      setLoading(false);
    }
  }, [selectedDepartment]);

  const loadEmployeeDetail = useCallback(async (employeeId: string | null) => {
    if (!employeeId) {
      setAssignments([]);
      setReviews([]);
      setPerformance(null);
      return;
    }
    try {
      const [assignmentResponse, reviewResponse, performanceResponse] = await Promise.all([
        controlPlaneApi.listWorkforceAssignments({ employee_id: employeeId, limit: 25 }),
        controlPlaneApi.listWorkforceReviews({ employee_id: employeeId, limit: 10 }),
        controlPlaneApi.getWorkforcePerformance(employeeId),
      ]);
      setAssignments(assignmentResponse.data.assignments);
      setReviews(reviewResponse.data.reviews);
      setPerformance(performanceResponse.data.performance);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load employee detail.');
    }
  }, []);

  useEffect(() => {
    void loadOrg();
  }, [loadOrg]);

  useEffect(() => {
    void loadEmployeeDetail(selectedEmployeeId);
  }, [selectedEmployeeId, loadEmployeeDetail]);

  useEffect(() => {
    const first = specialistRoles[0]?.role_id ?? '';
    if (!specialistRoles.some((role) => role.role_id === roleId)) setRoleId(first);
  }, [specialistRoles, roleId]);

  async function run<T>(work: () => Promise<T>, success: string): Promise<T | null> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await work();
      setNotice(success);
      await loadOrg();
      await loadEmployeeDetail(selectedEmployeeId);
      return result;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workforce request failed.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function instantiate(e: FormEvent) {
    e.preventDefault();
    if (!roleId) return;
    const created = await run(
      () =>
        controlPlaneApi.instantiateWorkforceEmployee({
          role_id: roleId,
          display_name: displayName.trim() || undefined,
        }),
      'Employee created in idle state. Activate it when work is ready.',
    );
    if (created) {
      setDisplayName('');
      setSelectedEmployeeId(created.data.employee.employee_id);
    }
  }

  async function changeState(action: 'activate' | 'idle' | 'block' | 'retire') {
    if (!selectedEmployee) return;
    await run(
      () => controlPlaneApi.setWorkforceEmployeeState(selectedEmployee.employee_id, action),
      action === 'activate'
        ? 'Employee activated.'
        : action === 'idle'
          ? 'Employee set idle.'
          : action === 'block'
            ? 'Employee blocked.'
            : 'Employee retired.',
    );
  }

  async function assign(e: FormEvent) {
    e.preventDefault();
    if (!selectedEmployee || assignmentTitle.trim().length < 3) return;
    const created = await run(
      () =>
        controlPlaneApi.assignWorkforceWork({
          employee_id: selectedEmployee.employee_id,
          title: assignmentTitle.trim(),
          description: `Owner assignment for ${selectedEmployee.display_name}.`,
        }),
      'Work assigned. Completion requires evidence.',
    );
    if (created) setAssignmentTitle('');
  }

  async function complete(assignment: WorkforceAssignmentItem) {
    const refs = evidenceText
      .split(',')
      .map((ref) => ref.trim())
      .filter(Boolean);
    await run(
      () => controlPlaneApi.completeWorkforceAssignment(assignment.assignment_id, refs),
      'Assignment completed with evidence.',
    );
  }

  async function runCycle(e: FormEvent) {
    e.preventDefault();
    if (!department || cycleObjective.trim().length < 8) return;
    const result = await run(
      () =>
        controlPlaneApi.runWorkforceDepartmentCycle(department.department_id, {
          objective: cycleObjective.trim(),
        }),
      'Department cycle started. Its report is provisional until evidence and review are attached.',
    );
    if (result) {
      setCycle(result.data.cycle);
      setCycleObjective('');
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="workforce-org-heading">
      <div className="flex flex-col gap-3 border-b border-line pb-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-jade" aria-hidden="true" />
            <h3 id="workforce-org-heading" className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
              Organisation
            </h3>
          </div>
          <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted">
            A catalogue of 61 roles, not 61 running agents. The CEO and nine directors stay warm;
            specialists activate on demand and every assignment needs evidence.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-[10px] text-quiet">
            {org?.active_specialists ?? 0}/{org?.max_active_specialists ?? 8} specialists active
          </span>
          <button
            type="button"
            onClick={() => void loadOrg()}
            disabled={loading || busy}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs text-ivory disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-sm border border-rust/40 bg-[#1d1110] p-3 text-xs text-rust">{error}</div>
      ) : null}
      {notice ? (
        <div className="rounded-sm border border-jade/35 bg-[#0f1816] p-3 text-xs text-jade">{notice}</div>
      ) : null}

      {ceo ? (
        <div className="flex flex-col gap-2 rounded-sm border border-jade/35 bg-[#0f1816] p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full border border-jade/40 bg-ink text-jade">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs font-semibold text-ivory">{ceo.display_name}</p>
              <p className="text-[10px] uppercase tracking-wide text-jade">AI CEO · owner authority is final</p>
            </div>
          </div>
          <p className="font-mono text-[10px] text-quiet">
            {org?.roles.length ?? 0} roles · {org?.departments.length ?? 0} departments
          </p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {(org?.departments ?? [])
          .slice()
          .sort(
            (a, b) =>
              DEPARTMENT_ORDER.indexOf(a.department_id) - DEPARTMENT_ORDER.indexOf(b.department_id),
          )
          .map((item) => {
            const active = item.department_id === selectedDepartment;
            return (
              <button
                key={item.department_id}
                type="button"
                onClick={() => {
                  setSelectedDepartment(item.department_id);
                  setCycle(null);
                  setSelectedEmployeeId(item.director?.employee_id ?? item.employees[0]?.employee_id ?? null);
                }}
                className={`min-h-[112px] rounded-sm border p-3 text-left transition-colors ${
                  active
                    ? 'border-jade/50 bg-[#0f1816]'
                    : 'border-line bg-surface hover:border-line-strong'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-ivory">{item.name}</p>
                    <p className="mt-1 text-[11px] text-muted">{item.mission}</p>
                  </div>
                  <ChevronRight className={`h-4 w-4 shrink-0 ${active ? 'text-jade' : 'text-quiet'}`} aria-hidden="true" />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 font-mono text-[10px] text-quiet">
                  <span>{item.active_count} active</span>
                  <span>{item.roles.length} roles</span>
                  <span>{item.open_assignments} open</span>
                  <span>${item.monthly_budget_usd}/mo</span>
                </div>
              </button>
            );
          })}
      </div>

      {department ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <section className="space-y-3 rounded-sm border border-line bg-surface p-4">
            <div className="flex items-center gap-2">
              <UsersRound className="h-4 w-4 text-jade" aria-hidden="true" />
              <h4 className="text-sm font-semibold text-ivory">{department.name} employees</h4>
            </div>
            <div className="space-y-2">
              {department.employees.map((employee) => (
                <button
                  key={employee.employee_id}
                  type="button"
                  onClick={() => setSelectedEmployeeId(employee.employee_id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-sm border p-2.5 text-left ${
                    employee.employee_id === selectedEmployeeId
                      ? 'border-jade/40 bg-[#0f1816]'
                      : 'border-line bg-ink/40 hover:bg-surface'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <UserRound className="h-4 w-4 shrink-0 text-quiet" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate text-xs text-ivory">{employee.display_name}</span>
                      <span className="block truncate font-mono text-[10px] text-quiet">
                        {employee.role_id} · {employee.workload_units} units
                      </span>
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] ${STATUS_TONE[employee.status]}`}>
                    {employee.status}
                  </span>
                </button>
              ))}
              {department.employees.length === 0 ? (
                <p className="text-xs text-quiet">No employees in this department yet.</p>
              ) : null}
            </div>

            <form onSubmit={(e) => void instantiate(e)} className="space-y-2 border-t border-line pt-3">
              <p className="flex items-center gap-2 text-xs font-medium text-ivory">
                <UserPlus className="h-4 w-4 text-jade" aria-hidden="true" />
                Instantiate a specialist
              </p>
              <select
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className="min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory"
                aria-label="Specialist role"
              >
                {specialistRoles.map((role) => (
                  <option key={role.role_id} value={role.role_id}>
                    {role.title} · {role.permitted_autonomy_level}
                  </option>
                ))}
              </select>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Display name (optional)"
                maxLength={120}
                className="min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory"
              />
              <button
                type="submit"
                disabled={busy || !roleId}
                className="min-h-[44px] w-full rounded-sm border border-jade/40 bg-[#0f1816] px-3 text-xs font-medium text-jade disabled:opacity-50"
              >
                Create idle employee
              </button>
            </form>
          </section>

          <section className="space-y-4">
            {selectedEmployee ? (
              <div className="space-y-3 rounded-sm border border-line bg-surface p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-ivory">{selectedEmployee.display_name}</p>
                    <p className="mt-1 text-[11px] text-muted">
                      {selectedEmployee.role_id} · {selectedEmployee.department_id}
                    </p>
                    <p className="mt-1 font-mono text-[10px] text-quiet">
                      manager {selectedEmployee.manager_employee_id ?? 'owner'}
                    </p>
                  </div>
                  <span className={`w-fit rounded-full border px-2 py-0.5 text-[10px] ${STATUS_TONE[selectedEmployee.status]}`}>
                    {selectedEmployee.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 border-y border-line py-3 text-[11px] sm:grid-cols-4">
                  <div>
                    <p className="text-quiet">Model</p>
                    <p className="mt-0.5 font-mono text-ivory">{selectedEmployee.model_policy}</p>
                  </div>
                  <div>
                    <p className="text-quiet">Autonomy</p>
                    <p className="mt-0.5 font-mono text-ivory">{selectedEmployee.autonomy_level}</p>
                  </div>
                  <div>
                    <p className="text-quiet">Workload</p>
                    <p className="mt-0.5 font-mono text-ivory">{selectedEmployee.workload_units}</p>
                  </div>
                  <div>
                    <p className="text-quiet">Reviews</p>
                    <p className="mt-0.5 font-mono text-ivory">{performance?.reviews ?? 0}</p>
                  </div>
                </div>

                {(() => {
                  const role = department?.roles.find(
                    (candidate) => candidate.role_id === selectedEmployee.role_id,
                  );
                  if (!role) return null;
                  return (
                    <div className="space-y-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-quiet">Capabilities</p>
                      <div className="flex flex-wrap gap-1">
                        {role.capabilities.map((capability) => (
                          <span key={capability} className="rounded-md border border-jade/25 bg-[#0f1816] px-1.5 py-0.5 font-mono text-[10px] text-jade">
                            {capability}
                          </span>
                        ))}
                      </div>
                      <p className="text-[10px] uppercase tracking-wide text-quiet">Tools</p>
                      <div className="flex flex-wrap gap-1">
                        {role.default_tool_ids.map((tool) => (
                          <span key={tool} className="rounded-md border border-line bg-ink px-1.5 py-0.5 font-mono text-[10px] text-muted">
                            {tool}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <div className="flex flex-wrap gap-1">
                  {selectedEmployee.permission_scopes.map((scope) => (
                    <span key={scope} className="rounded-md border border-line bg-ink px-1.5 py-0.5 font-mono text-[10px] text-muted">
                      {scope}
                    </span>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  {selectedEmployee.status !== 'active' ? (
                    <button
                      type="button"
                      onClick={() => void changeState('activate')}
                      disabled={busy}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-jade/40 bg-[#0f1816] px-3 text-xs text-jade disabled:opacity-50"
                    >
                      <PlayCircle className="h-4 w-4" aria-hidden="true" /> Activate
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void changeState('idle')}
                      disabled={busy}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs text-muted disabled:opacity-50"
                    >
                      <PauseCircle className="h-4 w-4" aria-hidden="true" /> Idle
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void changeState('block')}
                    disabled={busy || selectedEmployee.status === 'blocked'}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-sm border border-amber/35 bg-[#1d1810] px-3 text-xs text-amber disabled:opacity-50"
                  >
                    <Ban className="h-4 w-4" aria-hidden="true" /> Block
                  </button>
                </div>

                {performance ? (
                  <div className="grid grid-cols-2 gap-2 border-t border-line pt-3 text-[11px] sm:grid-cols-4">
                    <div>
                      <p className="text-quiet">On time</p>
                      <p className="font-mono text-ivory">{Math.round(performance.on_time_rate * 100)}%</p>
                    </div>
                    <div>
                      <p className="text-quiet">First pass</p>
                      <p className="font-mono text-ivory">{Math.round(performance.first_pass_rate * 100)}%</p>
                    </div>
                    <div>
                      <p className="text-quiet">Rework</p>
                      <p className="font-mono text-ivory">{performance.rework_total}</p>
                    </div>
                    <div>
                      <p className="text-quiet">Evidence</p>
                      <p className="font-mono text-ivory">{Math.round(performance.evidence_quality_avg * 100)}%</p>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="rounded-sm border border-line bg-surface p-4 text-xs text-quiet">
                Select an employee to inspect permissions, workload, and performance.
              </div>
            )}

            <form onSubmit={(e) => void assign(e)} className="space-y-2 rounded-sm border border-line bg-surface p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-ivory">
                <Target className="h-4 w-4 text-jade" aria-hidden="true" /> Assign work
              </p>
              <input
                value={assignmentTitle}
                onChange={(e) => setAssignmentTitle(e.target.value)}
                placeholder="Bounded assignment title"
                maxLength={200}
                className="min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory"
              />
              <button
                type="submit"
                disabled={busy || !selectedEmployee || selectedEmployee.status !== 'active' || assignmentTitle.trim().length < 3}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-sm bg-ivory px-3 text-xs font-medium text-ink disabled:opacity-50"
              >
                <ArrowRight className="h-4 w-4" aria-hidden="true" /> Assign
              </button>
              {selectedEmployee?.status !== 'active' ? (
                <p className="text-[10px] text-amber">Activate the employee before assigning work.</p>
              ) : null}
            </form>

            <section className="space-y-2 rounded-sm border border-line bg-surface p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-ivory">
                <ClipboardList className="h-4 w-4 text-jade" aria-hidden="true" /> Delegation records
              </p>
              {assignments.length === 0 ? (
                <p className="text-xs text-quiet">No assignments yet.</p>
              ) : (
                assignments.map((assignment) => (
                  <div key={assignment.assignment_id} className="rounded-sm border border-line p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-medium text-ivory">{assignment.title}</p>
                        <p className="mt-1 font-mono text-[10px] text-quiet">
                          {assignment.status} · {assignment.workload_units} units ·{' '}
                          {formatTimestamp(assignment.created_at)}
                        </p>
                      </div>
                      {assignment.status === 'assigned' || assignment.status === 'in_progress' ? (
                        <button
                          type="button"
                          onClick={() => void complete(assignment)}
                          disabled={busy}
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-sm border border-jade/40 bg-[#0f1816] px-2 text-[10px] text-jade disabled:opacity-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Complete
                        </button>
                      ) : null}
                    </div>
                    {assignment.evidence_refs.length > 0 ? (
                      <p className="mt-1 truncate font-mono text-[10px] text-jade">
                        {assignment.evidence_refs.join(', ')}
                      </p>
                    ) : null}
                  </div>
                ))
              )}
              <input
                value={evidenceText}
                onChange={(e) => setEvidenceText(e.target.value)}
                placeholder="evidence/one.png, evidence/two.json"
                className="min-h-[44px] w-full rounded-sm border border-line-strong bg-ink px-2 text-xs text-ivory"
                aria-label="Evidence references for completion"
              />
            </section>

            {reviews.length > 0 ? (
              <section className="space-y-2 rounded-sm border border-line bg-surface p-4">
                <p className="text-sm font-semibold text-ivory">Performance history</p>
                {reviews.map((review) => (
                  <div key={review.review_id} className="rounded-sm border border-line p-2.5 text-xs">
                    <p className="font-medium text-ivory">{titleCase(review.verdict)}</p>
                    <p className="mt-1 text-muted">{review.summary}</p>
                    <p className="mt-1 font-mono text-[10px] text-quiet">
                      reviewer {review.reviewer_employee_id} · {formatTimestamp(review.created_at)}
                    </p>
                  </div>
                ))}
              </section>
            ) : null}

            <form onSubmit={(e) => void runCycle(e)} className="space-y-2 rounded-sm border border-line bg-surface p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-ivory">
                <Activity className="h-4 w-4 text-jade" aria-hidden="true" /> Run department cycle
              </p>
              <textarea
                value={cycleObjective}
                onChange={(e) => setCycleObjective(e.target.value)}
                rows={2}
                placeholder="Objective for the director loop: decompose, assign, coordinate, review, escalate, report."
                className="w-full rounded-sm border border-line-strong bg-ink px-2 py-2 text-xs text-ivory"
              />
              <button
                type="submit"
                disabled={busy || cycleObjective.trim().length < 8}
                className="min-h-[44px] rounded-sm border border-jade/40 bg-[#0f1816] px-3 text-xs font-medium text-jade disabled:opacity-50"
              >
                Start cycle
              </button>
              {cycle ? (
                <div className="rounded-sm border border-line p-3">
                  <p className="text-xs font-medium text-ivory">{cycle.report}</p>
                  <ul className="mt-2 space-y-1">
                    {cycle.stages.map((stage) => (
                      <li key={stage.stage} className="font-mono text-[10px] text-muted">
                        {stage.stage}: {stage.status} — {stage.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </form>
          </section>
        </div>
      ) : null}
    </section>
  );
}
