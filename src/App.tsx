import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  LogIn,
  LogOut,
  Menu,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';

import { controlPlaneApi } from './api/client.ts';
import { AgentsManagementView } from './components/AgentsManagementView.tsx';
import { AIWorkforceView } from './components/AIWorkforceView.tsx';
import { ApprovalInboxView } from './components/ApprovalInboxView.tsx';
import { AuditCenterView } from './components/AuditCenterView.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { BusinessOpsView } from './components/BusinessOpsView.tsx';
import {
  buildNavGroups,
  findNavLocation,
  WorkspaceSidebar,
  type MainTab,
} from './components/common/WorkspaceSidebar.tsx';
import { DesktopCompanionView } from './components/DesktopCompanionView.tsx';
import { ErrorNotice } from './components/ErrorNotice.tsx';
import { EvolutionView } from './components/EvolutionView.tsx';
import { FilesView } from './components/FilesView.tsx';
import { IntelligenceView } from './components/intelligence/IntelligenceView.tsx';
import { EcosystemDepartmentsView } from './components/intelligence-department/EcosystemDepartmentsView.tsx';
import { IntelligenceDepartmentView } from './components/intelligence-department/IntelligenceDepartmentView.tsx';
import { ChatStudioView } from './components/studio/ChatStudioView.tsx';
import { ModelsRuntimesView } from './components/ModelsRuntimesView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { OwnerHQView } from './components/OwnerHQView.tsx';
import { PolicyInspectorView } from './components/PolicyInspectorView.tsx';
import { ProjectsManagementView } from './components/ProjectsManagementView.tsx';
import { SchedulesView } from './components/SchedulesView.tsx';
import { SecurityDivisionView } from './components/SecurityDivisionView.tsx';
import { SecuritySettingsView } from './components/SecuritySettingsView.tsx';
import { SystemAdminView } from './components/SystemAdminView.tsx';
import { TaskCenterView } from './components/TaskCenterView.tsx';
import { WorkbenchView } from './components/WorkbenchView.tsx';
import type {
  AiProviderStatusItem,
  ApprovalItem,
  AuditLogItem,
  AuthStatusResponse,
  ComputeNodeItem,
  IngestedFileItem,
  KillSwitchState,
  ManagedAgentItem,
  ManagedProjectItem,
  ModelInventoryItem,
  OperationalIntelligenceResponse,
  OrchestratedTask,
  OwnerSessionInfo,
  ScheduleItem,
  SystemAdminOverview,
  SystemOverviewResponse,
  UnifiedLogEntry,
} from './types/controlPlane.ts';

export type { MainTab };

export default function App() {
  const [workspaceSurface, setWorkspaceSurface] = useState<'studio' | 'console'>('studio');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Authentication State (only needed for protected OS Console routes)
  const [authLoading, setAuthLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [owner, setOwner] = useState<OwnerSessionInfo | null>(null);
  const [transportError, setTransportError] = useState<string | undefined>(undefined);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [showSignIn, setShowSignIn] = useState(false);

  // Navigation & UI State
  const [activeTab, setActiveTab] = useState<MainTab>('overview');
  const [globalError, setGlobalError] = useState<unknown | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [showNewTaskModal, setShowNewTaskModal] = useState(false);
  const [tickBusy, setTickBusy] = useState(false);
  const [opsBusy, setOpsBusy] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [killSwitchArmed, setKillSwitchArmed] = useState(false);
  const [pendingChatFile, setPendingChatFile] = useState<IngestedFileItem | null>(null);

  // Platform Entities State
  const [overview, setOverview] = useState<SystemOverviewResponse | null>(null);
  const [tasks, setTasks] = useState<OrchestratedTask[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [models, setModels] = useState<ModelInventoryItem[]>([]);
  const [primaryRuntime, setPrimaryRuntime] = useState<string>('airllm');
  const [computeNodes, setComputeNodes] = useState<ComputeNodeItem[]>([]);
  const [agents, setAgents] = useState<ManagedAgentItem[]>([]);
  const [projects, setProjects] = useState<ManagedProjectItem[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditLogItem[]>([]);
  const [adminOverview, setAdminOverview] = useState<SystemAdminOverview | null>(null);
  const [systemLogs, setSystemLogs] = useState<UnifiedLogEntry[]>([]);
  const [operations, setOperations] = useState<OperationalIntelligenceResponse | null>(null);
  const [killSwitch, setKillSwitch] = useState<KillSwitchState | null>(null);
  const [aiStatus, setAiStatus] = useState<AiProviderStatusItem | null>(null);

  // Check auth status
  const checkAuth = useCallback(async () => {
    try {
      setTransportError(undefined);
      const status = await controlPlaneApi.getAuthStatus();
      setAuthStatus(status);
      if (status.authenticated && status.owner) {
        setOwner(status.owner);
      } else {
        setOwner(null);
      }
    } catch (err: unknown) {
      setTransportError(
        err instanceof Error ? err.message : 'Unable to reach TEJAURA Control Plane.',
      );
      setAuthStatus(null);
      setOwner(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  const loadOperations = useCallback(async () => {
    setOpsBusy(true);
    try {
      const res = await controlPlaneApi.getOperationalIntelligence();
      setOperations(res.data);
    } catch (err) {
      setGlobalError(err);
    } finally {
      setOpsBusy(false);
    }
  }, []);

  // Load platform data once authenticated
  const loadPlatformData = useCallback(async () => {
    if (!authStatus?.authenticated) return;
    setDataLoading(true);
    try {
      const [
        overviewRes,
        tasksRes,
        approvalsRes,
        modelsRes,
        agentsRes,
        projectsRes,
        schedulesRes,
        auditRes,
        adminRes,
        logsRes,
        opsRes,
        killRes,
        aiRes,
      ] = await Promise.allSettled([
        controlPlaneApi.getOverview(),
        controlPlaneApi.listTasks(),
        controlPlaneApi.listApprovals(),
        controlPlaneApi.listModels(),
        controlPlaneApi.listAgents({ limit: 100 }),
        controlPlaneApi.listProjects({ limit: 100 }),
        controlPlaneApi.listSchedules(),
        controlPlaneApi.listAuditEvents(),
        controlPlaneApi.getSystemAdmin(),
        controlPlaneApi.listSystemLogs({ limit: 50 }),
        controlPlaneApi.getOperationalIntelligence(),
        controlPlaneApi.getKillSwitch(),
        controlPlaneApi.getAiStatus(),
      ]);

      if (overviewRes.status === 'fulfilled') setOverview(overviewRes.value);
      if (tasksRes.status === 'fulfilled') setTasks(tasksRes.value.tasks);
      if (approvalsRes.status === 'fulfilled') setApprovals(approvalsRes.value.approvals);
      if (modelsRes.status === 'fulfilled') {
        setModels(modelsRes.value.models);
        setComputeNodes(modelsRes.value.compute_nodes);
        setPrimaryRuntime(modelsRes.value.primary_runtime);
      }
      if (agentsRes.status === 'fulfilled') setAgents(agentsRes.value.agents);
      if (projectsRes.status === 'fulfilled') setProjects(projectsRes.value.projects);
      if (schedulesRes.status === 'fulfilled') setSchedules(schedulesRes.value.schedules);
      if (auditRes.status === 'fulfilled') setAuditEvents(auditRes.value.events);
      if (adminRes.status === 'fulfilled') setAdminOverview(adminRes.value.admin);
      if (logsRes.status === 'fulfilled') setSystemLogs(logsRes.value.logs);
      if (opsRes.status === 'fulfilled') setOperations(opsRes.value.data);
      if (killRes.status === 'fulfilled' && killRes.value.ok) {
        setKillSwitch(killRes.value.data.kill_switch);
      }
      if (aiRes.status === 'fulfilled' && aiRes.value.ok) {
        setAiStatus({
          active_provider: aiRes.value.active_provider,
          gemini: aiRes.value.gemini,
        });
      }
    } catch (err) {
      setGlobalError(err);
    } finally {
      setDataLoading(false);
    }
  }, [authStatus?.authenticated]);

  useEffect(() => {
    if (!authStatus?.authenticated) return;
    void loadPlatformData();
    const timer = window.setInterval(() => {
      void controlPlaneApi
        .listApprovals()
        .then((res) => setApprovals(res.approvals))
        .catch(() => {});
      void controlPlaneApi
        .getKillSwitch()
        .then((res) => {
          if (res.ok) setKillSwitch(res.data.kill_switch);
        })
        .catch(() => {});
      void controlPlaneApi
        .getAiStatus()
        .then((res) => {
          if (res.ok) {
            setAiStatus({
              active_provider: res.active_provider,
              gemini: res.gemini,
            });
          }
        })
        .catch(() => {});
    }, 15000);
    return () => window.clearInterval(timer);
  }, [authStatus?.authenticated, loadPlatformData]);

  // Actions
  const handleLogout = async () => {
    try {
      await controlPlaneApi.logout();
      setOwner(null);
      setAuthStatus({ ok: true, initialized: true, authenticated: false });
      setSessionNotice('Signed out cleanly from owner session.');
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleRunWorkerTick = async () => {
    setTickBusy(true);
    try {
      await controlPlaneApi.runWorkerTick();
      const [updated, updatedTasks] = await Promise.all([
        controlPlaneApi.getOverview(),
        controlPlaneApi.listTasks(),
      ]);
      setOverview(updated);
      setTasks(updatedTasks.tasks);
    } catch (err) {
      setGlobalError(err);
    } finally {
      setTickBusy(false);
    }
  };

  const handleEvaluateOperations = async () => {
    setOpsBusy(true);
    try {
      await controlPlaneApi.runOperationalEvaluation();
      const res = await controlPlaneApi.getOperationalIntelligence();
      setOperations(res.data);
    } catch (err) {
      setGlobalError(err);
    } finally {
      setOpsBusy(false);
    }
  };

  const handleAcknowledgeFinding = async (findingId: string) => {
    setOpsBusy(true);
    try {
      await controlPlaneApi.acknowledgeOperationalFinding(findingId);
      const res = await controlPlaneApi.getOperationalIntelligence();
      setOperations(res.data);
    } catch (err) {
      setGlobalError(err);
    } finally {
      setOpsBusy(false);
    }
  };

  const handleResolveFinding = async (findingId: string) => {
    setOpsBusy(true);
    try {
      await controlPlaneApi.resolveOperationalFinding(findingId);
      const res = await controlPlaneApi.getOperationalIntelligence();
      setOperations(res.data);
    } catch (err) {
      setGlobalError(err);
    } finally {
      setOpsBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    try {
      await controlPlaneApi.createOperationalBackup('Manual backup via System Overview');
      await loadOperations();
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleVerifyBackup = async () => {
    try {
      const list = await controlPlaneApi.listOperationalBackups();
      const latest = list.data.backups[0];
      if (!latest) return;
      await controlPlaneApi.verifyOperationalBackup(latest.backup_id);
      await loadOperations();
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleRunRecovery = async (
    kind: 'health_recheck' | 'task_reconciliation' | 'mission_reconciliation',
  ) => {
    try {
      await controlPlaneApi.runRecoveryAction(kind);
      const [updatedOverview, updatedOps] = await Promise.all([
        controlPlaneApi.getOverview(),
        controlPlaneApi.getOperationalIntelligence(),
      ]);
      setOverview(updatedOverview);
      setOperations(updatedOps.data);
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleToggleKillSwitch = async () => {
    if (!killSwitch) return;
    if (!killSwitchArmed) {
      setKillSwitchArmed(true);
      window.setTimeout(() => setKillSwitchArmed(false), 4000);
      return;
    }
    setKillSwitchArmed(false);
    const nextPaused = !killSwitch.paused;
    try {
      const res = await controlPlaneApi.setKillSwitch({
        paused: nextPaused,
        reason: nextPaused ? 'Manual owner pause via platform header' : 'Resumed by owner',
      });
      if (res.ok) {
        setKillSwitch(res.data.kill_switch);
      }
    } catch (err) {
      setGlobalError(err);
    }
  };

  const pendingApprovalsCount = useMemo(
    () => approvals.filter((a) => a.status === 'pending').length,
    [approvals],
  );
  const navGroups = useMemo(
    () => buildNavGroups(pendingApprovalsCount),
    [pendingApprovalsCount],
  );
  const location = useMemo(
    () => findNavLocation(navGroups, activeTab),
    [navGroups, activeTab],
  );

  const isAuthenticated = authStatus?.authenticated === true;

  if (workspaceSurface === 'studio') {
    return (
      <ChatStudioView
        isAuthenticated={isAuthenticated}
        onSignIn={() => {
          setShowSignIn(true);
          setWorkspaceSurface('console');
        }}
        onOpenConsole={() => {
          setWorkspaceSurface('console');
        }}
      />
    );
  }

  // On-demand Sign In screen (only shown when user clicks Sign In inside Console)
  if (showSignIn && !isAuthenticated) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <div className="border-b border-line bg-surface px-4 py-3 sm:px-6 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowSignIn(false)}
            className="inline-flex items-center gap-2 rounded-sm border border-line-strong bg-surface-elev px-3 py-1.5 text-xs font-medium text-ivory transition-colors hover:border-jade/50"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to console
          </button>
          <button
            type="button"
            onClick={() => {
              setShowSignIn(false);
              setWorkspaceSurface('studio');
            }}
            className="inline-flex items-center gap-2 rounded-sm px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:text-ivory"
          >
            Back to chat
          </button>
        </div>
        <div className="flex-1">
          <AuthScreen
            initialized={authStatus?.initialized ?? false}
            transportError={transportError}
            sessionNotice={sessionNotice}
            onAuthenticated={(sess) => {
              setOwner(sess);
              setAuthStatus({
                ok: true,
                initialized: true,
                authenticated: true,
                owner: sess,
              });
              setShowSignIn(false);
            }}
            onSetupCompleted={() => {
              void checkAuth();
            }}
          />
        </div>
      </div>
    );
  }

  const geminiReady = aiStatus?.gemini.configured === true;

  return (
    <div className="min-h-screen bg-background text-foreground flex font-sans">
      <WorkspaceSidebar
        groups={navGroups}
        activeTab={activeTab}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        onSelectTab={(tab) => setActiveTab(tab)}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Header Bar */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-line text-ink-soft hover:bg-muted hover:text-ivory md:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setWorkspaceSurface('studio')}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border border-jade/40 bg-jade/10 px-2.5 text-xs font-medium text-ivory transition-colors hover:bg-jade/20"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
              <span>Chat</span>
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs">
              <span className="hidden truncate text-quiet sm:inline">{location.groupLabel}</span>
              <span aria-hidden="true" className="hidden text-line-strong sm:inline">
                /
              </span>
              <span className="truncate font-semibold text-ivory">{location.itemLabel}</span>
            </nav>
          </div>

          {/* Right Global Controls */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            {/* Active AI Provider Badge */}
            <button
              type="button"
              onClick={() => setActiveTab('models')}
              title={
                geminiReady
                  ? `Connected to Gemini (${aiStatus?.gemini.default_model ?? 'gemini-2.5-flash'})`
                  : 'Using local runtime — add GEMINI_API_KEY in Settings > Secrets to enable Gemini'
              }
              className={`hidden sm:inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-2.5 font-mono text-[11px] transition-colors ${
                geminiReady
                  ? 'border-jade/40 bg-jade/10 text-jade hover:bg-jade/15'
                  : 'border-amber/40 bg-amber/10 text-amber hover:bg-amber/15'
              }`}
            >
              <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{geminiReady ? 'Gemini Ready' : 'Local Mode'}</span>
            </button>

            {/* Kill Switch two-click inline toggle */}
            <button
              type="button"
              onClick={() => void handleToggleKillSwitch()}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-2.5 font-mono text-[11px] transition-colors ${
                killSwitchArmed
                  ? 'border-rust bg-rust/25 text-rust'
                  : killSwitch?.paused
                    ? 'border-rust/70 bg-rust/15 text-rust hover:bg-rust/25'
                    : 'border-line bg-surface-elev text-ink-soft hover:border-line-strong hover:text-ivory'
              }`}
              title={
                killSwitch?.paused
                  ? 'Autonomous execution is paused. Click twice to resume.'
                  : 'Click twice to pause all background execution.'
              }
            >
              <AlertOctagon
                className={`h-3.5 w-3.5 shrink-0 ${killSwitch?.paused || killSwitchArmed ? 'text-rust' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">
                {killSwitchArmed
                  ? killSwitch?.paused
                    ? 'Confirm Resume'
                    : 'Confirm Pause'
                  : killSwitch?.paused
                    ? 'PAUSED'
                    : 'ACTIVE'}
              </span>
            </button>

            {/* Pending Approvals Counter */}
            <button
              type="button"
              onClick={() => setActiveTab('approvals')}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-2.5 font-mono text-[11px] tabular-nums transition-colors ${
                pendingApprovalsCount > 0
                  ? 'border-amber/60 bg-amber/15 text-amber hover:bg-amber/20'
                  : 'border-line bg-surface-elev text-ink-soft hover:text-ivory'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">Approvals</span>
              <span className="font-semibold">{pendingApprovalsCount}</span>
            </button>

            {/* Owner Identity / On-Demand Sign In */}
            <div className="flex shrink-0 items-center gap-2 border-l border-line pl-2">
              {isAuthenticated ? (
                <>
                  <span className="hidden font-mono text-xs text-ink-soft lg:inline">
                    {owner?.username || 'Owner'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-ink-soft transition-colors hover:bg-muted hover:text-rust"
                    title="Sign Out"
                    aria-label="Sign Out"
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSignIn(true)}
                  className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-sm border border-jade/45 bg-jade/15 px-3 text-xs font-medium text-ivory transition-colors hover:bg-jade/25"
                >
                  <LogIn className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                  <span>{authLoading ? 'Loading…' : 'Sign In'}</span>
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Central Error Notice */}
        {globalError !== null && (
          <div className="border-b border-rust/40 bg-rust/10 px-4 py-3 sm:px-6">
            <ErrorNotice
              error={globalError}
              fallback="An unexpected platform operation error occurred."
              onDismiss={() => setGlobalError(null)}
            />
          </div>
        )}

        {/* Main View Container */}
        <main className="flex-1 flex flex-col min-w-0 p-4 sm:p-6 overflow-y-auto">
          {activeTab === 'intelligence' && (
            <IntelligenceView
              authenticated={isAuthenticated}
              onRequireSignIn={() => setShowSignIn(true)}
              pendingApprovals={pendingApprovalsCount}
              onOpenApprovals={() => setActiveTab('approvals')}
              onOpenMissions={() => setActiveTab('owner-hq')}
              pendingAttachment={pendingChatFile}
              onClearPendingAttachment={() => setPendingChatFile(null)}
            />
          )}

          {activeTab === 'owner-hq' && (
            <OwnerHQView
              pendingApprovals={pendingApprovalsCount}
              approvals={approvals}
              approvalsLoading={dataLoading}
              onRefreshApprovals={async () => {
                const res = await controlPlaneApi.listApprovals();
                setApprovals(res.approvals);
              }}
            />
          )}

          {activeTab === 'approvals' && (
            <ApprovalInboxView
              approvals={approvals}
              loading={dataLoading}
              onRefresh={async () => {
                const res = await controlPlaneApi.listApprovals();
                setApprovals(res.approvals);
              }}
              onSelectTask={(taskId) => {
                setSelectedTaskId(taskId);
                setActiveTab('tasks');
              }}
            />
          )}

          {activeTab === 'ecosystem-departments' && (
            <EcosystemDepartmentsView
              onOpenIntelligenceDepartment={() => setActiveTab('intelligence-department')}
            />
          )}

          {activeTab === 'intelligence-department' && <IntelligenceDepartmentView />}

          {activeTab === 'workforce' && (
            <AIWorkforceView onOpenApprovals={() => setActiveTab('approvals')} />
          )}

          {activeTab === 'agents' && (
            <AgentsManagementView models={models} initialAgents={agents} />
          )}

          {activeTab === 'projects' && (
            <ProjectsManagementView agents={agents} initialProjects={projects} />
          )}

          {activeTab === 'tasks' && (
            <TaskCenterView
              tasks={tasks}
              actionCatalog={overview?.action_catalog ?? []}
              selectedTaskId={selectedTaskId}
              loading={dataLoading}
              showNewTaskModal={showNewTaskModal}
              onCloseNewTaskModal={() => setShowNewTaskModal(false)}
              onOpenNewTaskModal={() => setShowNewTaskModal(true)}
              onSelectTask={(id) => setSelectedTaskId(id)}
              onRefresh={async () => {
                const res = await controlPlaneApi.listTasks();
                setTasks(res.tasks);
              }}
            />
          )}

          {activeTab === 'overview' && (
            <OverviewView
              overview={overview}
              tasks={tasks}
              models={models}
              computeNodes={computeNodes}
              loading={dataLoading}
              tickBusy={tickBusy}
              operations={operations}
              opsBusy={opsBusy}
              onRefresh={() => void loadPlatformData()}
              onRefreshOperations={() => void loadOperations()}
              onEvaluateOperations={() => void handleEvaluateOperations()}
              onAcknowledgeFinding={(id) => void handleAcknowledgeFinding(id)}
              onResolveFinding={(id) => void handleResolveFinding(id)}
              onCreateBackup={() => void handleCreateBackup()}
              onVerifyLatestBackup={() => void handleVerifyBackup()}
              onRunRecovery={(kind) => void handleRunRecovery(kind)}
              onRunWorkerTick={() => void handleRunWorkerTick()}
              onOpenNewTask={() => {
                setActiveTab('tasks');
                setShowNewTaskModal(true);
              }}
              onSelectTask={(taskId) => {
                setSelectedTaskId(taskId);
                setActiveTab('tasks');
              }}
              onNavigateTab={(dest) => {
                if (dest === 'security') setActiveTab('security-settings');
                else setActiveTab(dest as MainTab);
              }}
            />
          )}

          {activeTab === 'models' && (
            <ModelsRuntimesView
              primaryRuntime={geminiReady ? `gemini (${aiStatus?.gemini.default_model ?? 'gemini-2.5-flash'})` : primaryRuntime}
              models={models}
              computeNodes={computeNodes}
              trustedEndpoints={overview?.trusted_endpoints ?? []}
              loading={dataLoading}
              onRefresh={loadPlatformData}
            />
          )}

          {activeTab === 'security' && <SecurityDivisionView />}

          {activeTab === 'security-settings' && (
            <SecuritySettingsView
              overview={overview}
              loading={dataLoading}
              onRefresh={async () => {
                const res = await controlPlaneApi.getOverview();
                setOverview(res);
              }}
              onSignedOut={() => void handleLogout()}
            />
          )}

          {activeTab === 'policy' && <PolicyInspectorView overview={overview} />}

          {activeTab === 'audit' && (
            <AuditCenterView
              events={auditEvents}
              loading={dataLoading}
              onRefresh={async () => {
                const res = await controlPlaneApi.listAuditEvents();
                setAuditEvents(res.events);
              }}
            />
          )}

          {activeTab === 'schedules' && (
            <SchedulesView
              schedules={schedules}
              actionCatalog={overview?.action_catalog ?? []}
              loading={dataLoading}
              onRefresh={async () => {
                const res = await controlPlaneApi.listSchedules();
                setSchedules(res.schedules);
              }}
            />
          )}

          {activeTab === 'admin' && (
            <SystemAdminView
              initialAdmin={adminOverview}
              initialLogs={systemLogs}
              onRefreshAll={loadPlatformData}
            />
          )}

          {activeTab === 'business' && <BusinessOpsView />}

          {activeTab === 'files' && (
            <FilesView
              onAskInChat={(file) => {
                setPendingChatFile(file);
                setActiveTab('intelligence');
              }}
            />
          )}

          {activeTab === 'workbench' && <WorkbenchView />}

          {activeTab === 'desktop' && <DesktopCompanionView />}

          {activeTab === 'evolution' && <EvolutionView />}
        </main>
      </div>
    </div>
  );
}
