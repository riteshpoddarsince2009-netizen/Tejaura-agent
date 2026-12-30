import { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  Cpu,
  FileText,
  FolderKanban,
  ListTodo,
  LogOut,
  Menu,
  MessageSquare,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Target,
  Terminal,
  UsersRound,
  Wrench,
  X,
} from 'lucide-react';

import { controlPlaneApi } from './api/client.ts';
import { AgentsManagementView } from './components/AgentsManagementView.tsx';
import { AIWorkforceView } from './components/AIWorkforceView.tsx';
import { ApprovalInboxView } from './components/ApprovalInboxView.tsx';
import { AuditCenterView } from './components/AuditCenterView.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { BusinessOpsView } from './components/BusinessOpsView.tsx';
import { TejauraLogo } from './components/common/TejauraLogo.tsx';
import { DesktopCompanionView } from './components/DesktopCompanionView.tsx';
import { ErrorNotice } from './components/ErrorNotice.tsx';
import { EvolutionView } from './components/EvolutionView.tsx';
import { FilesView } from './components/FilesView.tsx';
import { IntelligenceView } from './components/intelligence/IntelligenceView.tsx';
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
import { useIsMobile } from './hooks/use-mobile.tsx';
import type {
  ApprovalItem,
  AuditLogItem,
  AuthStatusResponse,
  ComputeNodeItem,
  KillSwitchState,
  ManagedAgentItem,
  ManagedProjectItem,
  ModelInventoryItem,
  OperationsReportItem,
  OrchestratedTask,
  OwnerSessionInfo,
  ScheduleItem,
  SystemAdminOverview,
  SystemOverviewResponse,
} from './types/controlPlane.ts';

export type MainTab =
  | 'intelligence'
  | 'owner-hq'
  | 'approvals'
  | 'workforce'
  | 'agents'
  | 'projects'
  | 'tasks'
  | 'models'
  | 'overview'
  | 'schedules'
  | 'security'
  | 'policy'
  | 'audit'
  | 'security-settings'
  | 'admin'
  | 'business'
  | 'files'
  | 'workbench'
  | 'desktop'
  | 'evolution';

export default function App() {
  const isMobile = useIsMobile();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Authentication State
  const [authLoading, setAuthLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [owner, setOwner] = useState<OwnerSessionInfo | null>(null);
  const [transportError, setTransportError] = useState<string | undefined>(undefined);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  // Navigation & UI State
  const [activeTab, setActiveTab] = useState<MainTab>('intelligence');
  const [globalError, setGlobalError] = useState<unknown | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [showNewTaskModal, setShowNewTaskModal] = useState(false);
  const [tickBusy, setTickBusy] = useState(false);
  const [opsBusy, setOpsBusy] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);

  // Platform Entities State
  const [overview, setOverview] = useState<SystemOverviewResponse | null>(null);
  const [tasks, setTasks] = useState<OrchestratedTask[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [models, setModels] = useState<ModelInventoryItem[]>([]);
  const [computeNodes, setComputeNodes] = useState<ComputeNodeItem[]>([]);
  const [agents, setAgents] = useState<ManagedAgentItem[]>([]);
  const [projects, setProjects] = useState<ManagedProjectItem[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditLogItem[]>([]);
  const [adminOverview, setAdminOverview] = useState<SystemAdminOverview | null>(null);
  const [operations, setOperations] = useState<OperationsReportItem | null>(null);
  const [killSwitch, setKillSwitch] = useState<KillSwitchState | null>(null);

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
        nodesRes,
        agentsRes,
        projectsRes,
        schedulesRes,
        auditRes,
        adminRes,
        killRes,
      ] = await Promise.allSettled([
        controlPlaneApi.getSystemOverview(),
        controlPlaneApi.listTasks({ limit: 50 }),
        controlPlaneApi.listApprovals({ status: 'pending' }),
        controlPlaneApi.listModels(),
        controlPlaneApi.listComputeNodes(),
        controlPlaneApi.listManagedAgents(),
        controlPlaneApi.listManagedProjects(),
        controlPlaneApi.listSchedules(),
        controlPlaneApi.listAuditEvents({ limit: 50 }),
        controlPlaneApi.getSystemAdminOverview(),
        controlPlaneApi.getKillSwitch(),
      ]);

      if (overviewRes.status === 'fulfilled') setOverview(overviewRes.value);
      if (tasksRes.status === 'fulfilled') setTasks(tasksRes.value.tasks);
      if (approvalsRes.status === 'fulfilled') setApprovals(approvalsRes.value.approvals);
      if (modelsRes.status === 'fulfilled') setModels(modelsRes.value.models);
      if (nodesRes.status === 'fulfilled') setComputeNodes(nodesRes.value.nodes);
      if (agentsRes.status === 'fulfilled') setAgents(agentsRes.value.agents);
      if (projectsRes.status === 'fulfilled') setProjects(projectsRes.value.projects);
      if (schedulesRes.status === 'fulfilled') setSchedules(schedulesRes.value.schedules);
      if (auditRes.status === 'fulfilled') setAuditEvents(auditRes.value.events);
      if (adminRes.status === 'fulfilled') setAdminOverview(adminRes.value);
      if (killRes.status === 'fulfilled' && killRes.value.ok)
        setKillSwitch(killRes.value.data.kill_switch);
    } catch (err) {
      setGlobalError(err);
    } finally {
      setDataLoading(false);
    }
  }, [authStatus?.authenticated]);

  useEffect(() => {
    if (authStatus?.authenticated) {
      void loadPlatformData();
      // Light background poll for pending approvals & kill-switch status every 15s
      const timer = setInterval(() => {
        void controlPlaneApi
          .listApprovals({ status: 'pending' })
          .then((res) => setApprovals(res.approvals))
          .catch(() => {});
        void controlPlaneApi
          .getKillSwitch()
          .then((res) => {
            if (res.ok) setKillSwitch(res.data.kill_switch);
          })
          .catch(() => {});
      }, 15000);
      return () => clearInterval(timer);
    }
  }, [authStatus?.authenticated, loadPlatformData]);

  // Actions
  const handleLogout = async () => {
    try {
      await controlPlaneApi.logout();
      setOwner(null);
      setAuthStatus({ initialized: true, authenticated: false });
      setSessionNotice('Signed out cleanly from owner session.');
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleRunWorkerTick = async () => {
    setTickBusy(true);
    try {
      await controlPlaneApi.runWorkerTick();
      const updated = await controlPlaneApi.getSystemOverview();
      setOverview(updated);
      const updatedTasks = await controlPlaneApi.listTasks({ limit: 50 });
      setTasks(updatedTasks.tasks);
    } catch (err) {
      setGlobalError(err);
    } finally {
      setTickBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    try {
      await controlPlaneApi.createBackup({ trigger_type: 'manual' });
      const updatedOverview = await controlPlaneApi.getSystemOverview();
      setOverview(updatedOverview);
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleVerifyBackup = async () => {
    try {
      await controlPlaneApi.verifyLatestBackup();
      const updatedOverview = await controlPlaneApi.getSystemOverview();
      setOverview(updatedOverview);
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleRunRecovery = async (
    kind: 'health_recheck' | 'task_reconciliation' | 'mission_reconciliation',
  ) => {
    try {
      await controlPlaneApi.runRecovery(kind);
      const updatedOverview = await controlPlaneApi.getSystemOverview();
      setOverview(updatedOverview);
    } catch (err) {
      setGlobalError(err);
    }
  };

  const handleToggleKillSwitch = async () => {
    if (!killSwitch) return;
    const nextPaused = !killSwitch.paused;
    const actionDesc = nextPaused ? 'Pause all autonomous execution' : 'Resume execution';
    if (!window.confirm(`${actionDesc}? This affects all background tasks and agent dispatch.`)) {
      return;
    }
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

  // Uninitialized or Unauthenticated Flow
  if (authLoading) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6 text-foreground">
        <TejauraLogo size="lg" showTagline />
        <div className="mt-8 flex items-center gap-3 text-sm text-ink-soft font-mono-tight">
          <RefreshCw className="h-4 w-4 animate-spin text-accent" />
          <span>Verifying TEJAURA Control Plane &amp; Session Invariants...</span>
        </div>
      </div>
    );
  }

  if (!authStatus?.authenticated) {
    return (
      <AuthScreen
        initialized={authStatus?.initialized ?? false}
        transportError={transportError}
        sessionNotice={sessionNotice}
        onAuthenticated={(sess) => {
          setOwner(sess);
          setAuthStatus({
            initialized: true,
            authenticated: true,
            owner: sess,
          });
        }}
        onSetupCompleted={() => {
          void checkAuth();
        }}
      />
    );
  }

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-surface/95 backdrop-blur-md border-b border-line px-4 sm:px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-1.5 rounded-sm hover:bg-muted text-ink-soft"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('intelligence');
              setMobileMenuOpen(false);
            }}
            className="text-left"
          >
            <TejauraLogo size="sm" showTagline={false} />
          </button>

          <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono-tight tracking-wider bg-accent/15 text-foreground border border-accent/30 uppercase">
            <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
            WAL Verified · L0-L4 RBAC
          </span>
        </div>

        {/* Global Controls & Status */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Kill Switch indicator/button */}
          <button
            type="button"
            onClick={() => void handleToggleKillSwitch()}
            className={`px-2.5 py-1 rounded-sm text-xs font-mono-tight flex items-center gap-1.5 border transition-colors ${
              killSwitch?.paused
                ? 'bg-rust/20 border-rust text-rust hover:bg-rust/30'
                : 'bg-surface border-line text-ink-soft hover:text-foreground hover:border-ink-soft'
            }`}
            title={killSwitch?.paused ? 'Execution Paused. Click to resume.' : 'Click to pause all background execution.'}
          >
            <AlertOctagon className={`h-3.5 w-3.5 ${killSwitch?.paused ? 'text-rust animate-pulse' : ''}`} />
            <span className="hidden sm:inline">
              {killSwitch?.paused ? 'PAUSED' : 'ACTIVE'}
            </span>
          </button>

          {/* Pending Approvals Badge */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('approvals');
              setMobileMenuOpen(false);
            }}
            className={`px-2.5 py-1 rounded-sm text-xs font-mono-tight flex items-center gap-1.5 border transition-colors ${
              pendingApprovalsCount > 0
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 animate-pulse'
                : 'bg-surface border-line text-ink-soft hover:text-foreground'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>Approvals</span>
            <span className="font-bold">({pendingApprovalsCount})</span>
          </button>

          {/* Owner Identity & Logout */}
          <div className="flex items-center gap-2 pl-2 border-l border-line text-xs font-mono-tight">
            <span className="hidden md:inline text-ink-soft">{owner?.username || 'Owner'}</span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="p-1.5 rounded-sm hover:bg-muted text-ink-soft hover:text-rust transition-colors"
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Primary Navigation Bar (Desktop) */}
      <nav className="hidden md:flex bg-surface-elev border-b border-line px-4 sm:px-6 overflow-x-auto gap-1 py-1.5 text-xs font-medium">
        <button
          type="button"
          onClick={() => setActiveTab('intelligence')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'intelligence'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5 text-accent" />
          <span>Intelligence HQ</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('owner-hq')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'owner-hq'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <Target className="h-3.5 w-3.5" />
          <span>Owner HQ</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('workforce')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'workforce'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <UsersRound className="h-3.5 w-3.5" />
          <span>AI Workforce</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('projects')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'projects'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <FolderKanban className="h-3.5 w-3.5" />
          <span>Projects</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('tasks')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'tasks'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <ListTodo className="h-3.5 w-3.5" />
          <span>Task Center</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'overview'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <Server className="h-3.5 w-3.5" />
          <span>System Overview</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('models')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'models'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <Cpu className="h-3.5 w-3.5" />
          <span>Models &amp; Runtimes</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('security')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'security'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Security Division</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('workbench')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'workbench'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <Terminal className="h-3.5 w-3.5" />
          <span>Live Workbench</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('files')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'files'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <FileText className="h-3.5 w-3.5" />
          <span>Files &amp; Media</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('policy')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'policy'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <span>Policy Matrix</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'audit'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <span>Audit Center</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('admin')}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-sm transition-colors ${
            activeTab === 'admin'
              ? 'bg-accent/20 text-foreground font-semibold border-b-2 border-accent'
              : 'text-ink-soft hover:text-foreground hover:bg-muted'
          }`}
        >
          <span>Admin</span>
        </button>
      </nav>

      {/* Mobile Menu Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-surface border-b border-line p-4 grid grid-cols-2 gap-2 text-xs font-mono-tight">
          {[
            { id: 'intelligence', label: 'Intelligence HQ' },
            { id: 'owner-hq', label: 'Owner HQ' },
            { id: 'approvals', label: `Approvals (${pendingApprovalsCount})` },
            { id: 'workforce', label: 'AI Workforce' },
            { id: 'projects', label: 'Projects' },
            { id: 'tasks', label: 'Task Center' },
            { id: 'overview', label: 'System Overview' },
            { id: 'models', label: 'Models & Runtimes' },
            { id: 'security', label: 'Security Division' },
            { id: 'workbench', label: 'Live Workbench' },
            { id: 'files', label: 'Files & Media' },
            { id: 'policy', label: 'Policy Matrix' },
            { id: 'audit', label: 'Audit Trail' },
            { id: 'security-settings', label: 'Security Settings' },
            { id: 'admin', label: 'System Admin' },
            { id: 'desktop', label: 'Desktop Companion' },
            { id: 'business', label: 'Business Ops' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id as MainTab);
                setMobileMenuOpen(false);
              }}
              className={`p-2.5 text-left rounded-sm border ${
                activeTab === item.id
                  ? 'border-accent bg-accent/20 text-foreground font-bold'
                  : 'border-line bg-surface-elev text-ink-soft'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Central Error Notice */}
      {globalError && (
        <div className="p-4 bg-rust/10 border-b border-rust/40">
          <ErrorNotice
            error={globalError}
            fallback="An unexpected platform operation error occurred."
            onDismiss={() => setGlobalError(null)}
          />
        </div>
      )}

      {/* Main View Container */}
      <main className="flex-1 flex flex-col p-4 sm:p-6 overflow-y-auto">
        {activeTab === 'intelligence' && (
          <IntelligenceView
            pendingApprovals={pendingApprovalsCount}
            onOpenApprovals={() => setActiveTab('approvals')}
            onOpenMissions={() => setActiveTab('owner-hq')}
          />
        )}

        {activeTab === 'owner-hq' && (
          <OwnerHQView
            pendingApprovals={pendingApprovalsCount}
            approvals={approvals}
            approvalsLoading={dataLoading}
            onRefreshApprovals={async () => {
              const res = await controlPlaneApi.listApprovals({ status: 'pending' });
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

        {activeTab === 'workforce' && (
          <AIWorkforceView
            onOpenApprovals={() => setActiveTab('approvals')}
          />
        )}

        {activeTab === 'agents' && (
          <AgentsManagementView
            models={models}
            initialAgents={agents}
          />
        )}

        {activeTab === 'projects' && (
          <ProjectsManagementView
            agents={agents}
            initialProjects={projects}
          />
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
              const res = await controlPlaneApi.listTasks({ limit: 50 });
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
            onRunWorkerTick={() => void handleRunWorkerTick()}
            onRefreshOperations={() => void loadPlatformData()}
            onEvaluateOperations={() => void loadPlatformData()}
            onCreateBackup={() => void handleCreateBackup()}
            onVerifyLatestBackup={() => void handleVerifyBackup()}
            onRunRecovery={(kind) => void handleRunRecovery(kind)}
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
            primaryRuntime={overview?.persistence.database_engine ?? 'airllm'}
            models={models}
            computeNodes={computeNodes}
            trustedEndpoints={overview?.trusted_endpoints ?? []}
            loading={dataLoading}
          />
        )}

        {activeTab === 'security' && <SecurityDivisionView />}

        {activeTab === 'security-settings' && (
          <SecuritySettingsView
            overview={overview}
            loading={dataLoading}
            onRefresh={async () => {
              const res = await controlPlaneApi.getSystemOverview();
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
              const res = await controlPlaneApi.listAuditEvents({ limit: 50 });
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
            initialLogs={auditEvents}
          />
        )}

        {activeTab === 'business' && <BusinessOpsView />}

        {activeTab === 'files' && <FilesView />}

        {activeTab === 'workbench' && <WorkbenchView />}

        {activeTab === 'desktop' && <DesktopCompanionView />}

        {activeTab === 'evolution' && <EvolutionView />}
      </main>
    </div>
  );
}
