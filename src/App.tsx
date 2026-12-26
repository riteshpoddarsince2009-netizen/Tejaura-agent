import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Dna,
  FolderGit2,
  Hammer,
  ListTodo,
  LogOut,
  Menu,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { ApiError, controlPlaneApi } from './api/client.ts';
import { AgentsManagementView } from './components/AgentsManagementView.tsx';
import { AIWorkforceView } from './components/AIWorkforceView.tsx';
import { ApprovalInboxView } from './components/ApprovalInboxView.tsx';
import { PhoneAgentView } from './components/PhoneAgentView.tsx';
import { SecurityDivisionView } from './components/SecurityDivisionView.tsx';
import { DesktopCompanionView } from './components/DesktopCompanionView.tsx';
import { FilesView } from './components/FilesView.tsx';
import { AuditCenterView } from './components/AuditCenterView.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { IntelligenceView } from './components/intelligence/IntelligenceView.tsx';
import { OwnerHQView } from './components/OwnerHQView.tsx';
import { BusinessBriefView } from './components/BusinessBriefView.tsx';
import { BusinessOpsView, OPS_TAB_IDS, type OpsTab } from './components/BusinessOpsView.tsx';
import { EvolutionView } from './components/EvolutionView.tsx';
import { ModelsRuntimesView } from './components/ModelsRuntimesView.tsx';
import { OverviewView } from './components/OverviewView.tsx';
import { PolicyInspectorView } from './components/PolicyInspectorView.tsx';
import { InstallPrompt } from './pwa/InstallPrompt.tsx';
import { OfflineBanner } from './pwa/OfflineBanner.tsx';
import { ProjectsManagementView } from './components/ProjectsManagementView.tsx';
import { SchedulesView } from './components/SchedulesView.tsx';
import { SecuritySettingsView } from './components/SecuritySettingsView.tsx';
import { SettingsIndexView } from './components/SettingsIndexView.tsx';
import { PersonalizationView } from './components/PersonalizationView.tsx';
import { MemoryView } from './components/MemoryView.tsx';
import { OrganisationView } from './components/OrganisationView.tsx';
import { RulesRegulationsView } from './components/RulesRegulationsView.tsx';
import { SystemAdminView } from './components/SystemAdminView.tsx';
import { TaskCenterView } from './components/TaskCenterView.tsx';
import { SkillForgeView } from './components/SkillForgeView.tsx';
import { WorkbenchView } from './components/WorkbenchView.tsx';
import type {
  ApprovalItem,
  AuditLogItem,
  ComputeNodeItem,
  ManagedAgentItem,
  ModelInventoryItem,
  OperationalIntelligenceResponse,
  OrchestratedTask,
  OwnerSessionInfo,
  ScheduleItem,
  SystemOverviewResponse,
  TrustedEndpointItem,
  PersonalizationProfile,
} from './types/controlPlane.ts';

type ViewTab =
  | 'overview'
  | 'tasks'
  | 'approvals'
  | 'phone'
  | 'files'
  | 'conversations'
  | 'hq'
  | 'schedules'
  | 'agents'
  | 'workforce'
  | 'organisation'
  | 'projects'
  | 'workbench'
  | 'skills'
  | 'business'
  | 'operations'
  | 'evolution'
  | 'models'
  | 'policy'
  | 'audit'
  | 'division'
  | 'desktop'
  | 'security'
  | 'admin'
  | 'personalization'
  | 'memory'
  | 'rules'
  | 'settings';

type PrimaryDestination =
  | 'intelligence'
  | 'missions'
  | 'workspaces'
  | 'forge'
  | 'models'
  | 'memory'
  | 'knowledge'
  | 'evolution'
  | 'activity'
  | 'settings';

interface PrimaryNavItem {
  id: PrimaryDestination;
  label: string;
  icon: typeof Activity;
  tabs: ViewTab[];
  defaultTab: ViewTab;
}

const PRIMARY_NAV: PrimaryNavItem[] = [
  {
    id: 'intelligence',
    label: 'Chat',
    icon: Sparkles,
    tabs: ['conversations', 'hq'],
    defaultTab: 'conversations',
  },
  {
    id: 'workspaces',
    label: 'Projects',
    icon: FolderGit2,
    tabs: ['projects', 'skills', 'operations', 'business'],
    defaultTab: 'projects',
  },
  {
    id: 'missions',
    label: 'Agents',
    icon: ListTodo,
    tabs: ['agents', 'workforce', 'organisation', 'tasks', 'schedules'],
    defaultTab: 'agents',
  },
  {
    id: 'forge',
    label: 'Workbench',
    icon: Hammer,
    tabs: ['workbench'],
    defaultTab: 'workbench',
  },
  {
    id: 'models',
    label: 'Models',
    icon: BookOpen,
    tabs: ['models'],
    defaultTab: 'models',
  },
  {
    id: 'memory',
    label: 'Memory',
    icon: Dna,
    tabs: ['memory'],
    defaultTab: 'memory',
  },
  {
    id: 'activity',
    label: 'Activity',
    icon: Activity,
    tabs: ['approvals', 'files', 'phone', 'desktop', 'audit', 'division', 'overview'],
    defaultTab: 'approvals',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    tabs: ['settings', 'personalization', 'rules', 'policy', 'security', 'admin', 'evolution'],
    defaultTab: 'settings',
  },
];

const TAB_LABELS: Record<ViewTab, string> = {
  overview: 'System',
  tasks: 'Tasks',
  approvals: 'Approvals',
  phone: 'Phone Agent',
  files: 'Files & Media',
  conversations: 'Chat',
  hq: 'Owner HQ',
  schedules: 'Schedules',
  agents: 'Agents',
  workforce: 'Workforce',
  organisation: 'Organisation',
  projects: 'Projects',
  workbench: 'Live Workbench',
  skills: 'Skill Forge',
  business: 'Business Brief',
  operations: 'Business Ops',
  evolution: 'Evolution',
  models: 'Models & Runtimes',
  policy: 'Policy',
  audit: 'Audit',
  division: 'Security Division',
  desktop: 'Desktop Companion',
  security: 'Profile & Security',
  admin: 'Administration',
  personalization: 'Personalisation',
  memory: 'Memory',
  rules: 'Rules & Regulations',
  settings: 'Overview',
};

const TAB_TO_PRIMARY: Record<ViewTab, PrimaryDestination> = {
  overview: 'activity',
  tasks: 'missions',
  approvals: 'activity',
  phone: 'activity',
  files: 'activity',
  conversations: 'intelligence',
  hq: 'intelligence',
  schedules: 'missions',
  agents: 'missions',
  workforce: 'missions',
  organisation: 'missions',
  projects: 'workspaces',
  workbench: 'forge',
  skills: 'workspaces',
  business: 'workspaces',
  operations: 'workspaces',
  evolution: 'settings',
  models: 'models',
  policy: 'settings',
  audit: 'activity',
  division: 'activity',
  desktop: 'activity',
  security: 'settings',
  admin: 'settings',
  personalization: 'settings',
  memory: 'memory',
  rules: 'settings',
  settings: 'settings',
};

const TAB_HASH: Record<ViewTab, string> = {
  overview: '#/activity/system',
  tasks: '#/missions/tasks',
  approvals: '#/activity',
  phone: '#/activity/phone',
  files: '#/activity/files',
  conversations: '#/intelligence',
  hq: '#/intelligence/hq',
  schedules: '#/missions/schedules',
  agents: '#/missions/agents',
  workforce: '#/missions',
  organisation: '#/missions/organisation',
  projects: '#/workspaces',
  workbench: '#/forge',
  skills: '#/workspaces/skills',
  business: '#/knowledge',
  operations: '#/workspaces/operations',
  evolution: '#/evolution',
  models: '#/settings/models',
  policy: '#/settings/policy',
  audit: '#/activity/audit',
  division: '#/activity/division',
  desktop: '#/activity/desktop',
  security: '#/settings/security',
  admin: '#/settings/admin',
  personalization: '#/settings/personalization',
  memory: '#/settings/memory',
  rules: '#/settings/rules',
  settings: '#/settings',
};

function hashForTab(
  tab: ViewTab,
  taskId?: string | null,
  operationsTab?: OpsTab,
  knowledgeProductId?: string,
): string {
  if (tab === 'tasks' && taskId) {
    return `#/missions/tasks/${encodeURIComponent(taskId)}`;
  }
  if (tab === 'operations' && operationsTab && operationsTab !== 'overview') {
    return `#/workspaces/operations/${operationsTab}`;
  }
  if (tab === 'business' && knowledgeProductId) {
    return `#/knowledge/${encodeURIComponent(knowledgeProductId)}`;
  }
  return TAB_HASH[tab];
}

function parseTabHash(
  hash: string,
): { tab: ViewTab; taskId?: string; operationsTab?: OpsTab; knowledgeProductId?: string } | null {
  const path = hash.replace(/^#\/?/, '').replace(/\/$/, '');
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  const [root, section, detail] = segments;
  if (root === 'intelligence') {
    return { tab: section === 'hq' ? 'hq' : 'conversations' };
  }
  if (root === 'hq') return { tab: 'hq' };
  if (root === 'missions') {
    if (section === 'tasks') return { tab: 'tasks', taskId: detail };
    if (section === 'schedules') return { tab: 'schedules' };
    if (section === 'agents') return { tab: 'agents' };
    if (section === 'organisation') return { tab: 'organisation' };
    return { tab: 'workforce' };
  }
  if (root === 'workspaces') {
    if (section === 'skills') return { tab: 'skills' };
    if (section === 'operations') {
      const operationsTab = OPS_TAB_IDS.find((id) => id === detail) ?? 'overview';
      return { tab: 'operations', operationsTab };
    }
    return { tab: 'projects' };
  }
  if (root === 'forge') return { tab: 'workbench' };
  if (root === 'knowledge') {
    return { tab: 'business', knowledgeProductId: section ? decodeURIComponent(section) : undefined };
  }
  if (root === 'evolution') return { tab: 'evolution' };
  if (root === 'activity') {
    if (section === 'audit') return { tab: 'audit' };
    if (section === 'phone') return { tab: 'phone' };
    if (section === 'files') return { tab: 'files' };
    if (section === 'division') return { tab: 'division' };
    if (section === 'desktop') return { tab: 'desktop' };
    if (section === 'system') return { tab: 'overview' };
    return { tab: 'approvals' };
  }
  if (root === 'settings') {
    if (section === 'models') return { tab: 'models' };
    if (section === 'policy') return { tab: 'policy' };
    if (section === 'security') return { tab: 'security' };
    if (section === 'admin') return { tab: 'admin' };
    if (section === 'personalization') return { tab: 'personalization' };
    if (section === 'memory') return { tab: 'memory' };
    if (section === 'rules') return { tab: 'rules' };
    return { tab: 'settings' };
  }
  return null;
}

const MOBILE_PRIMARY: Array<{
  id: PrimaryDestination | 'more';
  label: string;
  icon: typeof Activity;
}> = [
  { id: 'intelligence', label: 'Chat', icon: Sparkles },
  { id: 'missions', label: 'Agents', icon: ListTodo },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'more', label: 'More', icon: Menu },
];

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [embeddedFrame, setEmbeddedFrame] = useState(false);
  const [owner, setOwner] = useState<OwnerSessionInfo | null>(null);
  const [transportError, setTransportError] = useState<string | undefined>(undefined);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const initialHash = typeof window === 'undefined' ? null : parseTabHash(window.location.hash);
  const [activeTab, setActiveTab] = useState<ViewTab>(initialHash?.tab ?? 'conversations');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(initialHash?.taskId ?? null);
  const [operationsTab, setOperationsTab] = useState<OpsTab>(
    initialHash?.operationsTab ?? 'overview',
  );
  const [knowledgeProductId, setKnowledgeProductId] = useState(
    initialHash?.knowledgeProductId ?? '',
  );
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const hashInitialisedRef = useRef(false);
  const mobileMoreRef = useRef<HTMLDivElement | null>(null);
  const [showNewTaskModal, setShowNewTaskModal] = useState(false);
  const [personalizationProfile, setPersonalizationProfile] =
    useState<PersonalizationProfile | null>(null);
  const [historyRequest, setHistoryRequest] = useState(0);

  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [tickBusy, setTickBusy] = useState(false);
  const [tickNotice, setTickNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<SystemOverviewResponse | null>(null);
  const [operations, setOperations] = useState<OperationalIntelligenceResponse | null>(null);
  const [opsBusy, setOpsBusy] = useState(false);
  const [tasks, setTasks] = useState<OrchestratedTask[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [agents, setAgents] = useState<ManagedAgentItem[]>([]);
  const [models, setModels] = useState<ModelInventoryItem[]>([]);
  const [computeNodes, setComputeNodes] = useState<ComputeNodeItem[]>([]);
  const [trustedEndpoints, setTrustedEndpoints] = useState<TrustedEndpointItem[]>([]);
  const [primaryRuntime, setPrimaryRuntime] = useState('airllm');
  const [auditEvents, setAuditEvents] = useState<AuditLogItem[]>([]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const target = hashForTab(activeTab, selectedTaskId, operationsTab, knowledgeProductId);
    if (window.location.hash === target) {
      hashInitialisedRef.current = true;
      return;
    }
    if (!hashInitialisedRef.current) {
      window.history.replaceState(null, '', target);
      hashInitialisedRef.current = true;
      return;
    }
    window.history.pushState(null, '', target);
  }, [activeTab, selectedTaskId, operationsTab, knowledgeProductId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFromHash = () => {
      const parsed = parseTabHash(window.location.hash);
      if (!parsed) return;
      setActiveTab(parsed.tab);
      setSelectedTaskId(parsed.taskId ?? null);
      setOperationsTab(parsed.operationsTab ?? 'overview');
      setKnowledgeProductId(parsed.knowledgeProductId ?? '');
    };
    window.addEventListener('popstate', syncFromHash);
    window.addEventListener('hashchange', syncFromHash);
    return () => {
      window.removeEventListener('popstate', syncFromHash);
      window.removeEventListener('hashchange', syncFromHash);
    };
  }, []);

  useEffect(() => {
    if (!mobileMoreOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => {
      mobileMoreRef.current
        ?.querySelector<HTMLButtonElement>('[data-more-close]')
        ?.focus();
    }, 0);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMoreOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = Array.from(
        mobileMoreRef.current?.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [mobileMoreOpen]);

  const checkAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await controlPlaneApi.getAuthStatus();
      setInitialized(status.initialized);
      setEmbeddedFrame(status.embedded_frame === true);
      setTransportError(status.transport_error);
      setOwner(status.authenticated && status.owner ? status.owner : null);
    } catch (err) {
      setTransportError(
        err instanceof Error ? err.message : 'Unable to reach TEJAURA control plane.',
      );
      setOwner(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const refreshOperations = useCallback(async () => {
    setOpsBusy(true);
    try {
      const result = await controlPlaneApi.getOperationalIntelligence();
      setOperations(result.data);
    } catch (err) {
      setDataError(
        err instanceof Error ? err.message : 'Failed to load operational intelligence.',
      );
    } finally {
      setOpsBusy(false);
    }
  }, []);

  const evaluateOperations = useCallback(async () => {
    setOpsBusy(true);
    try {
      await controlPlaneApi.runOperationalEvaluation();
      const result = await controlPlaneApi.getOperationalIntelligence();
      setOperations(result.data);
    } catch (err) {
      setDataError(
        err instanceof Error ? err.message : 'Operational check failed.',
      );
    } finally {
      setOpsBusy(false);
    }
  }, []);

  const acknowledgeFinding = useCallback(async (findingId: string) => {
    setOpsBusy(true);
    try {
      await controlPlaneApi.acknowledgeOperationalFinding(findingId);
      const result = await controlPlaneApi.getOperationalIntelligence();
      setOperations(result.data);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to acknowledge finding.');
    } finally {
      setOpsBusy(false);
    }
  }, []);

  const resolveFinding = useCallback(async (findingId: string) => {
    setOpsBusy(true);
    try {
      await controlPlaneApi.resolveOperationalFinding(findingId);
      const result = await controlPlaneApi.getOperationalIntelligence();
      setOperations(result.data);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Failed to resolve finding.');
    } finally {
      setOpsBusy(false);
    }
  }, []);

  const createBackup = useCallback(async () => {
    setOpsBusy(true);
    try {
      await controlPlaneApi.createOperationalBackup('Owner-created backup from overview.');
      const result = await controlPlaneApi.getOperationalIntelligence();
      setOperations(result.data);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Backup failed.');
    } finally {
      setOpsBusy(false);
    }
  }, []);

  const verifyLatestBackup = useCallback(async () => {
    const backupId = operations?.latest_backup?.backup_id;
    if (!backupId) return;
    setOpsBusy(true);
    try {
      await controlPlaneApi.verifyOperationalBackup(backupId);
      const result = await controlPlaneApi.getOperationalIntelligence();
      setOperations(result.data);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Backup verification failed.');
    } finally {
      setOpsBusy(false);
    }
  }, [operations?.latest_backup?.backup_id]);

  const runRecovery = useCallback(
    async (kind: 'health_recheck' | 'task_reconciliation' | 'mission_reconciliation') => {
      setOpsBusy(true);
      try {
        await controlPlaneApi.runRecoveryAction(kind, `ui_${kind}_${Date.now()}`);
        const result = await controlPlaneApi.getOperationalIntelligence();
        setOperations(result.data);
      } catch (err) {
        setDataError(err instanceof Error ? err.message : 'Recovery action failed.');
      } finally {
        setOpsBusy(false);
      }
    },
    [],
  );

  const loadAllControlPlaneData = useCallback(async () => {
    setDataLoading(true);
    setDataError(null);
    try {
      const [
        overviewRes,
        tasksRes,
        approvalsRes,
        schedulesRes,
        agentsRes,
        modelsRes,
        auditRes,
      ] = await Promise.all([
        controlPlaneApi.getOverview(),
        controlPlaneApi.listTasks(),
        controlPlaneApi.listApprovals(),
        controlPlaneApi.listSchedules(),
        controlPlaneApi.listAgents({ limit: 50, offset: 0 }),
        controlPlaneApi.listModels(),
        controlPlaneApi.listAuditEvents(),
      ]);

      setOverview(overviewRes);
      setOwner(overviewRes.owner);
      setTasks(tasksRes.tasks);
      setApprovals(approvalsRes.approvals);
      setSchedules(schedulesRes.schedules);
      setAgents(agentsRes.agents);
      setModels(modelsRes.models);
      setComputeNodes(modelsRes.compute_nodes);
      setTrustedEndpoints(modelsRes.trusted_endpoints);
      setPrimaryRuntime(modelsRes.primary_runtime);
      setAuditEvents(auditRes.events);
      const opsRes = await controlPlaneApi.getOperationalIntelligence().catch(() => null);
      if (opsRes) setOperations(opsRes.data);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 426)) {
        setOwner(null);
        setSessionNotice(
          err.status === 426
            ? err.message
            : 'Your owner session expired or was revoked. Please sign in again.',
        );
        return;
      }
      setDataError(
        err instanceof Error ? err.message : 'Failed to load control plane state.',
      );
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  useEffect(() => {
    if (!owner) {
      setPersonalizationProfile(null);
      return;
    }
    void controlPlaneApi
      .getPersonalizationOverview()
      .then((result) => setPersonalizationProfile(result.data.profile))
      .catch(() => setPersonalizationProfile(null));
  }, [owner?.owner_id]);

  useEffect(() => {
    document.documentElement.dataset.density = personalizationProfile?.ui_preferences.density ?? 'comfortable';
    document.documentElement.dataset.reduceMotion = personalizationProfile?.ui_preferences.reduce_motion
      ? 'true'
      : 'false';
  }, [personalizationProfile]);

  useEffect(() => {
    if (owner) {
      void loadAllControlPlaneData();
    }
  }, [owner?.session_id, loadAllControlPlaneData]);

  useEffect(() => {
    if (!owner) return;
    let cancelled = false;
    const keepAlive = async () => {
      try {
        const status = await controlPlaneApi.getAuthStatus();
        if (cancelled) return;
        if (!status.authenticated) {
          setOwner(null);
          setSessionNotice('Your owner session expired or was revoked. Please sign in again.');
        }
      } catch {
        // Transient network failures must not sign the owner out.
      }
    };
    const timer = window.setInterval(() => void keepAlive(), 4 * 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void keepAlive();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [owner?.session_id]);

  async function handleRunWorkerTick() {
    setTickBusy(true);
    setTickNotice(null);
    try {
      const res = await controlPlaneApi.runWorkerTick();
      const r = res.report;
      setTickNotice(
        `Worker tick completed: ${r.schedules_triggered} schedule(s) triggered, ${
          r.task_executed
            ? `executed ${r.executed_task_id} (${r.executed_status})`
            : 'no runnable task'
        }.`,
      );
      await loadAllControlPlaneData();
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 426)) {
        setOwner(null);
        setSessionNotice('Session expired. Please authenticate again.');
        return;
      }
      setDataError(err instanceof Error ? err.message : 'Worker tick failed.');
    } finally {
      setTickBusy(false);
    }
  }

  async function handleQuickLogout() {
    try {
      await controlPlaneApi.logout();
    } finally {
      setOwner(null);
      setOverview(null);
      setSessionNotice('Signed out cleanly.');
    }
  }

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink px-4 text-ivory">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          Verifying owner session…
        </div>
      </div>
    );
  }

  if (!owner) {
    return (
      <AuthScreen
        initialized={initialized}
        transportError={transportError}
        sessionNotice={sessionNotice}
        embeddedFrame={embeddedFrame}
        onSetupCompleted={() => {
          setInitialized(true);
        }}
        onAuthenticated={(authenticatedOwner) => {
          setSessionNotice(null);
          setOwner(authenticatedOwner);
        }}
      />
    );
  }

  const pendingApprovalsCount = approvals.filter((a) => a.status === 'pending').length;
  const activePrimary = TAB_TO_PRIMARY[activeTab];
  const activePrimaryNav =
    PRIMARY_NAV.find((item) => item.id === activePrimary) ?? PRIMARY_NAV[0]!;
  const activeTabs = activePrimaryNav.tabs;
  const statusLabel = dataError
    ? 'Attention'
    : pendingApprovalsCount > 0
      ? 'Owner attention'
      : 'System clear';
  const statusTone = dataError
    ? 'bg-rust'
    : pendingApprovalsCount > 0
      ? 'bg-amber'
      : 'bg-jade';
  const ownerInitials = owner.username.slice(0, 2).toUpperCase();

  function openDestination(destination: PrimaryDestination) {
    const item = PRIMARY_NAV.find((entry) => entry.id === destination);
    if (item) setActiveTab(item.defaultTab);
    setMobileMoreOpen(false);
  }

  function isMobileDestinationActive(id: PrimaryDestination | 'more'): boolean {
    if (id === 'more') {
      return activePrimary === 'workspaces' || activePrimary === 'knowledge' || activePrimary === 'settings';
    }
    return activePrimary === id;
  }

  return (
    <div className="min-h-screen bg-ink text-ivory">
      <a
        href="#main-content"
        className="skip-link"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById('main-content')?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-ink/95 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-[1500px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => openDestination('intelligence')}
            aria-label="TEJAURA Intelligence"
            className="flex min-h-[40px] items-center gap-3"
          >
            <span className="relative h-7 w-7 shrink-0 rounded-full border border-line-strong" aria-hidden="true">
              <span className="absolute inset-[5px] rounded-full border border-jade/60" />
              <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-jade" />
            </span>
            <span className="font-serif text-lg tracking-[0.14em] text-ivory">TEJAURA</span>
          </button>

          <nav aria-label="Primary" className="hidden items-center gap-7 lg:flex">
            {PRIMARY_NAV.map((item) => {
              const active = item.id === activePrimary;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openDestination(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative min-h-[40px] text-[11px] font-medium tracking-[0.04em] transition-colors ${
                    active ? 'text-ivory' : 'text-muted hover:text-ivory'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[21px] h-px bg-jade" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-2 font-mono text-[9px] uppercase tracking-[0.12em] text-muted sm:flex">
              <span className={`h-1.5 w-1.5 rounded-full ${statusTone}`} aria-hidden="true" />
              {statusLabel}
            </span>
            <div className="hidden items-center gap-2 border-l border-line pl-3 sm:flex">
              <span className="grid h-7 w-7 place-items-center rounded-full border border-line-strong font-mono text-[9px] text-ivory">
                {ownerInitials}
              </span>
              <span className="hidden max-w-[120px] truncate text-[11px] text-muted xl:block">
                {owner.username}
              </span>
              <button
                type="button"
                onClick={() => void handleQuickLogout()}
                aria-label="Sign out"
                className="p-1.5 text-quiet transition-colors hover:text-ivory"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setMobileMoreOpen(true)}
              aria-label="Open menu"
              className="inline-flex h-9 w-9 items-center justify-center border border-line text-muted transition-colors hover:text-ivory lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {activeTabs.length > 1 && (
          <div className="border-t border-line">
            <div className="tejaura-scroll mx-auto flex w-full max-w-[1500px] items-center gap-6 overflow-x-auto px-4 sm:px-6 lg:px-8">
              {activeTabs.map((tab) => {
                const active = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative min-h-[42px] whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.14em] transition-colors ${
                      active ? 'text-ivory' : 'text-quiet hover:text-ivory'
                    }`}
                  >
                    {TAB_LABELS[tab]}
                    {active && (
                      <span className="absolute inset-x-0 bottom-0 h-px bg-jade" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-[1500px] space-y-4 px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-10"
      >
          <OfflineBanner />
          {dataError && (
            <div
              role="alert"
              className="border border-rust/40 bg-[#1d1110] p-3 text-xs leading-relaxed text-rust"
            >
              {dataError}
            </div>
          )}

          {tickNotice && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 border border-jade/35 bg-[#0f1816] p-3 text-xs leading-relaxed text-jade"
            >
              <span>{tickNotice}</span>
              <button
                type="button"
                onClick={() => setTickNotice(null)}
                className="shrink-0 text-[10px] font-medium text-jade hover:text-ivory"
              >
                Dismiss
              </button>
            </div>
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
              onRefresh={() => void loadAllControlPlaneData()}
              onRefreshOperations={() => void refreshOperations()}
              onEvaluateOperations={() => void evaluateOperations()}
              onAcknowledgeFinding={(findingId) => void acknowledgeFinding(findingId)}
              onResolveFinding={(findingId) => void resolveFinding(findingId)}
              onCreateBackup={() => void createBackup()}
              onVerifyLatestBackup={() => void verifyLatestBackup()}
              onRunRecovery={(kind) => void runRecovery(kind)}
              onRunWorkerTick={() => void handleRunWorkerTick()}
              onOpenNewTask={() => {
                setSelectedTaskId(null);
                setShowNewTaskModal(true);
                setActiveTab('tasks');
              }}
              onSelectTask={(taskId) => {
                setSelectedTaskId(taskId);
                setActiveTab('tasks');
              }}
              onNavigateTab={(dest) => setActiveTab(dest)}
            />
          )}

          {activeTab === 'hq' && (
            <OwnerHQView
              pendingApprovals={pendingApprovalsCount}
              approvals={approvals}
              approvalsLoading={dataLoading}
              onRefreshApprovals={loadAllControlPlaneData}
              onOpenApprovals={() => setActiveTab('approvals')}
              onOpenMissions={() => setActiveTab('tasks')}
              onOpenRules={() => setActiveTab('rules')}
              onOpenHistory={() => setActiveTab('audit')}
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
              onSelectTask={(taskId) => setSelectedTaskId(taskId)}
              onRefresh={loadAllControlPlaneData}
            />
          )}

          {activeTab === 'approvals' && (
            <ApprovalInboxView
              approvals={approvals}
              loading={dataLoading}
              onRefresh={loadAllControlPlaneData}
              onSelectTask={(targetId) => {
                if (targetId.startsWith('proj_')) {
                  setActiveTab('projects');
                } else {
                  setSelectedTaskId(targetId);
                  setActiveTab('tasks');
                }
              }}
            />
          )}

          {activeTab === 'phone' && <PhoneAgentView />}
          {activeTab === 'files' && <FilesView />}
          {activeTab === 'conversations' && (
            <IntelligenceView
              pendingApprovals={pendingApprovalsCount}
              onOpenApprovals={() => setActiveTab('approvals')}
              onOpenMissions={() => setActiveTab('workforce')}
              onOpenActivity={() => setActiveTab('approvals')}
              profile={personalizationProfile}
              historyRequest={historyRequest}
            />
          )}

          {activeTab === 'schedules' && (
            <SchedulesView
              schedules={schedules}
              actionCatalog={overview?.action_catalog ?? []}
              loading={dataLoading}
              onRefresh={loadAllControlPlaneData}
            />
          )}

          {activeTab === 'agents' && (
            <AgentsManagementView
              models={models}
              onRefresh={loadAllControlPlaneData}
            />
          )}

          {activeTab === 'workforce' && (
            <AIWorkforceView onOpenApprovals={() => setActiveTab('approvals')} />
          )}

          {activeTab === 'organisation' && <OrganisationView />}

          {activeTab === 'projects' && (
            <ProjectsManagementView
              agents={agents}
              onRefresh={loadAllControlPlaneData}
              onOpenApprovals={() => setActiveTab('approvals')}
            />
          )}

          {activeTab === 'business' && (
            <BusinessBriefView
              initialProductId={knowledgeProductId}
              onProductChange={setKnowledgeProductId}
            />
          )}
          {activeTab === 'operations' && (
            <BusinessOpsView initialTab={operationsTab} onTabChange={setOperationsTab} />
          )}
          {activeTab === 'workbench' && <WorkbenchView />}
          {activeTab === 'skills' && <SkillForgeView agents={agents} />}

          {activeTab === 'evolution' && <EvolutionView />}

          {activeTab === 'settings' && (
            <SettingsIndexView
              overview={overview}
              loading={dataLoading}
              onOpenTab={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'personalization' && (
            <PersonalizationView
              onOpenMemory={() => setActiveTab('memory')}
              onOpenRules={() => setActiveTab('rules')}
              onOpenHistory={() => {
                setHistoryRequest((current) => current + 1);
                setActiveTab('conversations');
              }}
              onProfileSaved={setPersonalizationProfile}
            />
          )}

          {activeTab === 'memory' && (
            <MemoryView
              onOpenRules={() => setActiveTab('rules')}
              onOpenHistory={() => {
                setHistoryRequest((current) => current + 1);
                setActiveTab('conversations');
              }}
            />
          )}

          {activeTab === 'rules' && <RulesRegulationsView />}

          {activeTab === 'models' && (
            <ModelsRuntimesView
              primaryRuntime={primaryRuntime}
              models={models}
              computeNodes={computeNodes}
              trustedEndpoints={trustedEndpoints}
              loading={dataLoading}
              onRefresh={loadAllControlPlaneData}
            />
          )}

          {activeTab === 'policy' && <PolicyInspectorView overview={overview} />}

          {activeTab === 'audit' && (
            <AuditCenterView
              events={auditEvents}
              loading={dataLoading}
              onRefresh={loadAllControlPlaneData}
            />
          )}

          {activeTab === 'division' && <SecurityDivisionView />}

          {activeTab === 'desktop' && <DesktopCompanionView />}

          {activeTab === 'security' && (
            <SecuritySettingsView
              overview={overview}
              loading={dataLoading}
              onRefresh={loadAllControlPlaneData}
              onSignedOut={(notice) => {
                setOwner(null);
                setOverview(null);
                setSessionNotice(notice ?? null);
              }}
            />
          )}

          {activeTab === 'admin' && (
            <SystemAdminView onRefreshAll={loadAllControlPlaneData} />
          )}
      </main>

      <nav
        aria-label="Primary mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-ink/95 backdrop-blur lg:hidden"
      >
        {MOBILE_PRIMARY.map((item) => {
          const Icon = item.icon;
          const active = isMobileDestinationActive(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === 'more') setMobileMoreOpen(true);
                else openDestination(item.id);
              }}
              className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors ${
                active ? 'text-ivory' : 'text-quiet hover:text-ivory'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-jade' : ''}`} aria-hidden="true" />
              <span>{item.label}</span>
              {item.id === 'activity' && pendingApprovalsCount > 0 && (
                <span
                  className="absolute right-[26%] top-2 grid h-4 min-w-4 place-items-center rounded-full bg-amber px-1 font-mono text-[8px] text-ink"
                  aria-label={`${pendingApprovalsCount} pending approvals`}
                >
                  {pendingApprovalsCount}
                </span>
              )}
              {active && (
                <span className="absolute inset-x-6 top-0 h-px bg-jade" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </nav>

      {mobileMoreOpen && (
        <div
          ref={mobileMoreRef}
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="More destinations"
        >
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => setMobileMoreOpen(false)}
            className="absolute inset-0 bg-ink/80"
          />
          <div className="absolute inset-x-0 bottom-0 border-t border-line bg-graphite px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-quiet">
                  Navigate
                </p>
                <h2 className="mt-1 font-serif text-2xl text-ivory">More</h2>
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Close menu"
                data-more-close
                className="p-2 text-quiet hover:text-ivory"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2">
              {PRIMARY_NAV.filter((item) =>
                ['workspaces', 'forge', 'models', 'memory', 'settings'].includes(item.id),
              ).map((item) => {
                const Icon = item.icon;
                const active = activePrimary === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openDestination(item.id)}
                    className={`flex min-h-[82px] flex-col items-start justify-between border p-3 text-left transition-colors ${
                      active
                        ? 'border-jade/50 bg-surface text-ivory'
                        : 'border-line text-muted hover:border-line-strong hover:text-ivory'
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${active ? 'text-jade' : ''}`} aria-hidden="true" />
                    <span className="text-[11px] font-medium">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-6 flex items-center justify-between gap-4 border-t border-line pt-4">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-ivory">{owner.username}</p>
                <p className="mt-0.5 truncate font-mono text-[9px] uppercase tracking-[0.1em] text-quiet">
                  {owner.role} · {owner.owner_id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleQuickLogout()}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ivory"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}
      <InstallPrompt />
    </div>
  );
}
