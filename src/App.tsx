import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  Brain,
  Briefcase,
  Building2,
  Cpu,
  Dna,
  FolderKanban,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Settings,
  ShieldAlert,
  Sparkles,
  Target,
  Terminal,
  UserCog,
  X,
} from 'lucide-react';

import { controlPlaneApi } from './api/client.ts';
import { AgentsManagementView } from './components/AgentsManagementView.tsx';
import { AIWorkforceView } from './components/AIWorkforceView.tsx';
import { ApprovalInboxView } from './components/ApprovalInboxView.tsx';
import { AuditCenterView } from './components/AuditCenterView.tsx';
import { AutonomousCorePanel } from './components/AutonomousCorePanel.tsx';
import { BusinessBriefView } from './components/BusinessBriefView.tsx';
import { BusinessOpsView, OPS_TAB_IDS, type OpsTab } from './components/BusinessOpsView.tsx';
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
import { MemoryView } from './components/MemoryView.tsx';
import { ModelsRuntimesView } from './components/ModelsRuntimesView.tsx';
import { OrganisationView } from './components/OrganisationView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { OwnerHQView } from './components/OwnerHQView.tsx';
import { PersonalizationView } from './components/PersonalizationView.tsx';
import { PhoneAgentView } from './components/PhoneAgentView.tsx';
import { PolicyInspectorView } from './components/PolicyInspectorView.tsx';
import { ProjectsManagementView } from './components/ProjectsManagementView.tsx';
import { RulesRegulationsView } from './components/RulesRegulationsView.tsx';
import { SchedulesView } from './components/SchedulesView.tsx';
import { SecurityDivisionView } from './components/SecurityDivisionView.tsx';
import { SecuritySettingsView } from './components/SecuritySettingsView.tsx';
import { SettingsIndexView } from './components/SettingsIndexView.tsx';
import { ChatStudioView } from './components/studio/ChatStudioView.tsx';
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
  PersonalizationProfile,
  ScheduleItem,
  SystemAdminOverview,
  SystemOverviewResponse,
  UnifiedLogEntry,
} from './types/controlPlane.ts';

export type { MainTab };

interface ParsedRoute {
  surface: 'console' | 'studio';
  tab: MainTab;
  opsTab: OpsTab;
  productId: string;
}

function parseHashRoute(rawHash: string): ParsedRoute | null {
  const cleaned = rawHash.replace(/^#/, '');
  if (cleaned === 'main-content') return null;

  const path = cleaned === '' || cleaned === '/' ? '/intelligence' : cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  const parts = path.split('/').filter(Boolean);

  if (parts[0] === 'studio') {
    return { surface: 'studio', tab: 'intelligence', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'intelligence') {
    if (parts[1] === 'hq') return { surface: 'console', tab: 'owner-hq', opsTab: 'overview', productId: '' };
    if (parts[1] === 'department') return { surface: 'console', tab: 'intelligence-department', opsTab: 'overview', productId: '' };
    return { surface: 'console', tab: 'intelligence', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'intelligence-department') {
    return { surface: 'console', tab: 'intelligence-department', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'ecosystem' && parts[1] === 'departments') {
    return { surface: 'console', tab: 'ecosystem-departments', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'missions') {
    if (parts[1] === 'organisation') return { surface: 'console', tab: 'organisation', opsTab: 'overview', productId: '' };
    if (parts[1] === 'agents') return { surface: 'console', tab: 'agents', opsTab: 'overview', productId: '' };
    if (parts[1] === 'schedules') return { surface: 'console', tab: 'schedules', opsTab: 'overview', productId: '' };
    return { surface: 'console', tab: 'autonomous-core', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'forge') {
    return { surface: 'console', tab: 'workbench', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'workspaces') {
    if (parts[1] === 'operations') {
      const sub = parts[2] as OpsTab | undefined;
      const opsTab = sub && OPS_TAB_IDS.includes(sub) ? sub : 'overview';
      return { surface: 'console', tab: 'business', opsTab, productId: '' };
    }
    return { surface: 'console', tab: 'projects', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'knowledge') {
    return { surface: 'console', tab: 'knowledge', opsTab: 'overview', productId: parts[1] ? decodeURIComponent(parts[1]) : '' };
  }
  if (parts[0] === 'evolution') {
    return { surface: 'console', tab: 'evolution', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'settings') {
    if (parts[1] === 'personalization') return { surface: 'console', tab: 'personalization', opsTab: 'overview', productId: '' };
    if (parts[1] === 'memory') return { surface: 'console', tab: 'memory', opsTab: 'overview', productId: '' };
    if (parts[1] === 'rules') return { surface: 'console', tab: 'rules', opsTab: 'overview', productId: '' };
    if (parts[1] === 'security') return { surface: 'console', tab: 'security-settings', opsTab: 'overview', productId: '' };
    if (parts[1] === 'models') return { surface: 'console', tab: 'models', opsTab: 'overview', productId: '' };
    if (parts[1] === 'policy') return { surface: 'console', tab: 'policy', opsTab: 'overview', productId: '' };
    if (parts[1] === 'admin') return { surface: 'console', tab: 'admin', opsTab: 'overview', productId: '' };
    return { surface: 'console', tab: 'settings', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'activity') {
    if (parts[1] === 'audit') return { surface: 'console', tab: 'audit', opsTab: 'overview', productId: '' };
    if (parts[1] === 'phone') return { surface: 'console', tab: 'phone', opsTab: 'overview', productId: '' };
    if (parts[1] === 'files') return { surface: 'console', tab: 'files', opsTab: 'overview', productId: '' };
    return { surface: 'console', tab: 'approvals', opsTab: 'overview', productId: '' };
  }
  if (parts[0] === 'overview') return { surface: 'console', tab: 'overview', opsTab: 'overview', productId: '' };
  if (parts[0] === 'workforce') return { surface: 'console', tab: 'workforce', opsTab: 'overview', productId: '' };
  if (parts[0] === 'tasks') return { surface: 'console', tab: 'tasks', opsTab: 'overview', productId: '' };
  if (parts[0] === 'security') return { surface: 'console', tab: 'security', opsTab: 'overview', productId: '' };
  if (parts[0] === 'desktop') return { surface: 'console', tab: 'desktop', opsTab: 'overview', productId: '' };

  return { surface: 'console', tab: 'intelligence', opsTab: 'overview', productId: '' };
}

function buildHashForTab(tab: MainTab, opsTab: OpsTab, productId: string): string {
  switch (tab) {
    case 'intelligence':
      return '#/intelligence';
    case 'owner-hq':
      return '#/intelligence/hq';
    case 'intelligence-department':
      return '#/intelligence/department';
    case 'ecosystem-departments':
      return '#/ecosystem/departments';
    case 'autonomous-core':
      return '#/missions';
    case 'organisation':
      return '#/missions/organisation';
    case 'agents':
      return '#/missions/agents';
    case 'schedules':
      return '#/missions/schedules';
    case 'workbench':
      return '#/forge';
    case 'projects':
      return '#/workspaces';
    case 'business':
      return opsTab && opsTab !== 'overview' ? `#/workspaces/operations/${opsTab}` : '#/workspaces/operations';
    case 'knowledge':
      return productId ? `#/knowledge/${encodeURIComponent(productId)}` : '#/knowledge';
    case 'evolution':
      return '#/evolution';
    case 'settings':
      return '#/settings';
    case 'personalization':
      return '#/settings/personalization';
    case 'memory':
      return '#/settings/memory';
    case 'rules':
      return '#/settings/rules';
    case 'security-settings':
      return '#/settings/security';
    case 'models':
      return '#/settings/models';
    case 'policy':
      return '#/settings/policy';
    case 'admin':
      return '#/settings/admin';
    case 'approvals':
      return '#/activity/approvals';
    case 'audit':
      return '#/activity/audit';
    case 'phone':
      return '#/activity/phone';
    case 'files':
      return '#/activity/files';
    case 'overview':
      return '#/overview';
    case 'workforce':
      return '#/workforce';
    case 'tasks':
      return '#/tasks';
    case 'security':
      return '#/security';
    case 'desktop':
      return '#/desktop';
  }
}

export default function App() {
  const initialRoute = useMemo(() => {
    if (typeof window === 'undefined') {
      return { surface: 'console' as const, tab: 'intelligence' as MainTab, opsTab: 'overview' as OpsTab, productId: '' };
    }
    return parseHashRoute(window.location.hash) ?? {
      surface: 'console' as const,
      tab: 'intelligence' as MainTab,
      opsTab: 'overview' as OpsTab,
      productId: '',
    };
  }, []);

  const [workspaceSurface, setWorkspaceSurface] = useState<'studio' | 'console'>(initialRoute.surface);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [moreDestinationsOpen, setMoreDestinationsOpen] = useState(false);

  // Owner session metadata (loaded directly without a login screen)
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [owner, setOwner] = useState<OwnerSessionInfo | null>(null);
  const [profile, setProfile] = useState<PersonalizationProfile | null>(null);
  const [historyRequest, setHistoryRequest] = useState(0);

  // Navigation & UI State
  const [activeTab, setActiveTab] = useState<MainTab>(initialRoute.tab);
  const [opsTab, setOpsTab] = useState<OpsTab>(initialRoute.opsTab);
  const [knowledgeProductId, setKnowledgeProductId] = useState<string>(initialRoute.productId);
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

  const navigateTab = useCallback(
    (tab: MainTab, opts?: { opsTab?: OpsTab; productId?: string }) => {
      const nextOps = opts?.opsTab ?? opsTab;
      const nextProd = opts?.productId ?? knowledgeProductId;
      setWorkspaceSurface('console');
      setActiveTab(tab);
      if (opts?.opsTab !== undefined) setOpsTab(opts.opsTab);
      if (opts?.productId !== undefined) setKnowledgeProductId(opts.productId);
      setMoreDestinationsOpen(false);
      setMobileMenuOpen(false);
      const nextHash = buildHashForTab(tab, nextOps, nextProd);
      if (window.location.hash !== nextHash) {
        window.location.hash = nextHash;
      }
    },
    [knowledgeProductId, opsTab],
  );

  // Listen for external hashchanges (including page.goto('/#/...') and browser back/forward)
  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute(window.location.hash);
      if (!parsed) return;
      setWorkspaceSurface(parsed.surface);
      setActiveTab(parsed.tab);
      setOpsTab(parsed.opsTab);
      setKnowledgeProductId(parsed.productId);
      setMoreDestinationsOpen(false);
      setMobileMenuOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Close More Destinations dialog on Escape
  useEffect(() => {
    if (!moreDestinationsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreDestinationsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreDestinationsOpen]);

  // Sync owner metadata on mount
  const checkAuth = useCallback(async () => {
    try {
      const status = await controlPlaneApi.getAuthStatus();
      setAuthStatus(status);
      if (status.authenticated && status.owner) {
        setOwner(status.owner);
      } else {
        setOwner(null);
      }
    } catch {
      setAuthStatus(null);
      setOwner(null);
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
        personalizationRes,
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
        controlPlaneApi.getPersonalizationOverview(),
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
      if (personalizationRes.status === 'fulfilled' && personalizationRes.value.ok) {
        setProfile(personalizationRes.value.data.profile);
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

  if (workspaceSurface === 'studio') {
    return (
      <ChatStudioView
        onOpenConsole={() => {
          navigateTab(activeTab);
        }}
      />
    );
  }

  const geminiReady = aiStatus?.gemini?.configured === true;

  return (
    <div className="min-h-screen bg-background text-foreground flex font-sans">
      <a
        href="#main-content"
        onClick={() => {
          window.requestAnimationFrame(() => {
            document.getElementById('main-content')?.focus();
          });
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-sm focus:border focus:border-jade focus:bg-ink focus:px-3 focus:py-2 focus:font-mono focus:text-xs focus:text-ivory"
      >
        Skip to content
      </a>

      <WorkspaceSidebar
        groups={navGroups}
        activeTab={activeTab}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        onSelectTab={(tab) => navigateTab(tab)}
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
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-sm border border-line text-ink-soft hover:bg-muted/20 hover:text-ivory md:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => {
                setWorkspaceSurface('studio');
                window.history.replaceState(null, '', '#/studio');
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border border-jade/40 bg-jade/10 px-2.5 text-xs font-medium text-ivory transition-colors hover:bg-jade/20"
            >
              <Sparkles className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
              <span>Studio</span>
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs">
              <span className="hidden truncate text-ink-soft sm:inline">{location.groupLabel}</span>
              <span aria-hidden="true" className="hidden text-line-strong sm:inline">
                /
              </span>
              <span className="truncate font-semibold text-ivory">{location.itemLabel}</span>
            </nav>
          </div>

          {/* Right Global Controls */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={() => navigateTab('models')}
              title={
                geminiReady
                  ? `Connected to Gemini (${aiStatus?.gemini.default_model ?? 'gemini-2.5-flash'})`
                  : 'Using local runtime'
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

            <button
              type="button"
              onClick={() => void handleToggleKillSwitch()}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-2.5 font-mono text-[11px] transition-colors ${
                killSwitchArmed
                  ? 'border-rust bg-rust/25 text-ivory'
                  : killSwitch?.paused
                    ? 'border-rust/70 bg-rust/15 text-ivory hover:bg-rust/25'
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

            <button
              type="button"
              onClick={() => navigateTab('approvals')}
              title={`Pending approvals: ${pendingApprovalsCount}`}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm border px-2.5 font-mono text-[11px] tabular-nums transition-colors ${
                pendingApprovalsCount > 0
                  ? 'border-amber/60 bg-amber/15 text-amber hover:bg-amber/20'
                  : 'border-line bg-surface-elev text-ink-soft hover:text-ivory'
              }`}
            >
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">Pending</span>
              <span className="font-semibold">{pendingApprovalsCount}</span>
            </button>

            <div className="hidden items-center border-l border-line pl-2 lg:flex">
              <span className="font-mono text-xs text-ink-soft">
                {owner?.username || 'Owner'}
              </span>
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
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 flex flex-col min-w-0 p-4 pb-20 sm:p-6 md:pb-6 overflow-y-auto focus:outline-none"
        >
          {activeTab === 'intelligence' && (
            <IntelligenceView
              authenticated
              pendingApprovals={pendingApprovalsCount}
              onOpenApprovals={() => navigateTab('approvals')}
              onOpenMissions={() => navigateTab('owner-hq')}
              onOpenActivity={() => navigateTab('business', { opsTab: 'overview' })}
              profile={profile}
              historyRequest={historyRequest}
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
              onOpenMissions={() => navigateTab('owner-hq')}
              onOpenRules={() => navigateTab('rules')}
              onOpenHistory={() => {
                setHistoryRequest((n) => n + 1);
                navigateTab('intelligence');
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
                navigateTab('tasks');
              }}
            />
          )}

          {activeTab === 'ecosystem-departments' && (
            <EcosystemDepartmentsView
              onOpenIntelligenceDepartment={() => navigateTab('intelligence-department')}
            />
          )}

          {activeTab === 'intelligence-department' && <IntelligenceDepartmentView />}

          {activeTab === 'autonomous-core' && <AutonomousCorePanel />}

          {activeTab === 'organisation' && <OrganisationView />}

          {activeTab === 'workforce' && (
            <AIWorkforceView onOpenApprovals={() => navigateTab('approvals')} />
          )}

          {activeTab === 'agents' && (
            <AgentsManagementView models={models} />
          )}

          {activeTab === 'projects' && (
            <ProjectsManagementView
              agents={agents}
              onOpenApprovals={() => navigateTab('approvals')}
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
                navigateTab('tasks');
                setShowNewTaskModal(true);
              }}
              onSelectTask={(taskId) => {
                setSelectedTaskId(taskId);
                navigateTab('tasks');
              }}
              onNavigateTab={(dest) => {
                if (dest === 'security') navigateTab('security-settings');
                else navigateTab(dest as MainTab);
              }}
            />
          )}

          {activeTab === 'models' && (
            <ModelsRuntimesView
              primaryRuntime={
                geminiReady
                  ? `gemini (${aiStatus?.gemini.default_model ?? 'gemini-2.5-flash'})`
                  : primaryRuntime
              }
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
            />
          )}

          {activeTab === 'policy' && <PolicyInspectorView overview={overview} />}

          {activeTab === 'settings' && (
            <SettingsIndexView
              overview={overview}
              loading={dataLoading}
              onOpenTab={(section) => {
                if (section === 'personalization') navigateTab('personalization');
                else if (section === 'memory') navigateTab('memory');
                else if (section === 'rules') navigateTab('rules');
                else if (section === 'models') navigateTab('models');
                else if (section === 'policy') navigateTab('policy');
                else if (section === 'security') navigateTab('security-settings');
                else if (section === 'admin') navigateTab('admin');
              }}
            />
          )}

          {activeTab === 'personalization' && (
            <PersonalizationView
              onOpenMemory={() => navigateTab('memory')}
              onOpenRules={() => navigateTab('rules')}
              onOpenHistory={() => {
                setHistoryRequest((n) => n + 1);
                navigateTab('intelligence');
              }}
              onProfileSaved={(saved) => setProfile(saved)}
            />
          )}

          {activeTab === 'memory' && (
            <MemoryView
              onOpenRules={() => navigateTab('rules')}
              onOpenHistory={() => {
                setHistoryRequest((n) => n + 1);
                navigateTab('intelligence');
              }}
            />
          )}

          {activeTab === 'rules' && <RulesRegulationsView />}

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

          {activeTab === 'business' && (
            <BusinessOpsView
              initialTab={opsTab}
              onTabChange={(nextOps) => navigateTab('business', { opsTab: nextOps })}
            />
          )}

          {activeTab === 'knowledge' && (
            <BusinessBriefView
              initialProductId={knowledgeProductId}
              onProductChange={(nextProd) => navigateTab('knowledge', { productId: nextProd })}
            />
          )}

          {activeTab === 'phone' && <PhoneAgentView />}

          {activeTab === 'files' && (
            <FilesView
              onAskInChat={(file) => {
                setPendingChatFile(file);
                navigateTab('intelligence');
              }}
            />
          )}

          {activeTab === 'workbench' && <WorkbenchView />}

          {activeTab === 'desktop' && <DesktopCompanionView />}

          {activeTab === 'evolution' && <EvolutionView />}
        </main>
      </div>

      {/* Mobile Primary Bottom Navigation */}
      <nav
        aria-label="Primary mobile navigation"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-line bg-surface/95 backdrop-blur-md"
      >
        <button
          type="button"
          onClick={() => navigateTab('intelligence')}
          aria-current={activeTab === 'intelligence' ? 'page' : undefined}
          className={`flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-medium ${
            activeTab === 'intelligence' ? 'text-jade' : 'text-ink-soft hover:text-ivory'
          }`}
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          <span>Chat</span>
        </button>
        <button
          type="button"
          onClick={() => navigateTab('agents')}
          aria-current={activeTab === 'agents' ? 'page' : undefined}
          className={`flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-medium ${
            activeTab === 'agents' ? 'text-jade' : 'text-ink-soft hover:text-ivory'
          }`}
        >
          <UserCog className="h-4 w-4" aria-hidden="true" />
          <span>Agents</span>
        </button>
        <button
          type="button"
          onClick={() => navigateTab('approvals')}
          aria-current={activeTab === 'approvals' ? 'page' : undefined}
          className={`flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-medium ${
            activeTab === 'approvals' ? 'text-jade' : 'text-ink-soft hover:text-ivory'
          }`}
        >
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          <span>Activity</span>
        </button>
        <button
          type="button"
          onClick={() => setMoreDestinationsOpen((open) => !open)}
          aria-expanded={moreDestinationsOpen}
          className={`flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-medium ${
            moreDestinationsOpen ? 'text-jade' : 'text-ink-soft hover:text-ivory'
          }`}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Destinations Sheet */}
      {moreDestinationsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More destinations"
          className="md:hidden fixed inset-0 z-50 flex items-end bg-black/70"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreDestinationsOpen(false);
          }}
        >
          <div className="w-full max-h-[82vh] overflow-y-auto border-t border-line bg-surface p-4 pb-8 space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <span className="font-mono text-xs uppercase tracking-[0.14em] text-ivory">
                All Destinations
              </span>
              <button
                type="button"
                onClick={() => setMoreDestinationsOpen(false)}
                aria-label="Close destinations"
                className="inline-flex h-8 w-8 items-center justify-center border border-line text-ink-soft hover:text-ivory"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'projects', label: 'Projects', icon: FolderKanban },
                  { id: 'workbench', label: 'Workbench', icon: Terminal },
                  { id: 'models', label: 'Models', icon: Cpu },
                  { id: 'memory', label: 'Memory', icon: Brain },
                  { id: 'settings', label: 'Settings', icon: Settings },
                  { id: 'ecosystem-departments', label: 'Departments', icon: Building2 },
                  { id: 'intelligence-department', label: 'Intelligence & Strategy', icon: Target },
                  { id: 'owner-hq', label: 'Owner HQ', icon: Target },
                  { id: 'business', label: 'Business Ops', icon: Briefcase },
                  { id: 'evolution', label: 'Evolution Engine', icon: Dna },
                ] as const
              ).map((dest) => {
                const Icon = dest.icon;
                return (
                  <button
                    key={dest.id}
                    type="button"
                    onClick={() => navigateTab(dest.id)}
                    className="flex min-h-[44px] items-center gap-2.5 border border-line bg-surface-elev px-3 py-2 text-left text-xs font-medium text-ivory hover:border-jade/50"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
                    <span className="truncate">{dest.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
