import type { ComponentType } from 'react';
import {
  Activity,
  BrainCircuit,
  Briefcase,
  Building2,
  CalendarClock,
  Cpu,
  Dna,
  FileText,
  FolderKanban,
  KeyRound,
  ListTodo,
  MessageSquare,
  MonitorSmartphone,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Target,
  Terminal,
  UserCog,
  UsersRound,
  X,
} from 'lucide-react';
import { TejauraLogo } from './TejauraLogo.tsx';

export type MainTab =
  | 'intelligence'
  | 'owner-hq'
  | 'approvals'
  | 'ecosystem-departments'
  | 'intelligence-department'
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

export interface NavItem {
  id: MainTab;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export function buildNavGroups(pendingApprovalsCount: number): NavGroup[] {
  return [
    {
      id: 'command',
      label: 'Command',
      items: [
        { id: 'intelligence', label: 'Intelligence HQ', icon: MessageSquare },
        { id: 'owner-hq', label: 'Owner HQ', icon: Target },
        {
          id: 'approvals',
          label: 'Approvals',
          icon: ShieldAlert,
          badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
        },
      ],
    },
    {
      id: 'ecosystem',
      label: 'Ecosystem',
      items: [
        { id: 'ecosystem-departments', label: 'Departments', icon: Building2 },
        {
          id: 'intelligence-department',
          label: 'Intelligence & Strategy',
          icon: BrainCircuit,
        },
      ],
    },
    {
      id: 'workforce-build',
      label: 'Workforce & Build',
      items: [
        { id: 'workforce', label: 'AI Workforce', icon: UsersRound },
        { id: 'agents', label: 'Agents', icon: UserCog },
        { id: 'projects', label: 'Projects', icon: FolderKanban },
        { id: 'tasks', label: 'Task Center', icon: ListTodo },
        { id: 'workbench', label: 'Live Workbench', icon: Terminal },
      ],
    },
    {
      id: 'knowledge-media',
      label: 'Knowledge & Media',
      items: [
        { id: 'files', label: 'Files & Media', icon: FileText },
        { id: 'business', label: 'Business Ops', icon: Briefcase },
      ],
    },
    {
      id: 'system-security',
      label: 'System & Security',
      items: [
        { id: 'overview', label: 'System Overview', icon: Server },
        { id: 'models', label: 'Models & Runtimes', icon: Cpu },
        { id: 'security', label: 'Security Division', icon: ShieldCheck },
        { id: 'policy', label: 'Policy Matrix', icon: Scale },
        { id: 'audit', label: 'Audit Center', icon: Activity },
      ],
    },
    {
      id: 'operations-settings',
      label: 'Operations & Settings',
      items: [
        { id: 'schedules', label: 'Schedules', icon: CalendarClock },
        { id: 'security-settings', label: 'Security Settings', icon: KeyRound },
        { id: 'admin', label: 'System Admin', icon: Settings2 },
        { id: 'desktop', label: 'Desktop Companion', icon: MonitorSmartphone },
        { id: 'evolution', label: 'Evolution Engine', icon: Dna },
      ],
    },
  ];
}

export function findNavLocation(
  groups: NavGroup[],
  tab: MainTab,
): { groupLabel: string; itemLabel: string } {
  for (const group of groups) {
    const item = group.items.find((entry) => entry.id === tab);
    if (item) return { groupLabel: group.label, itemLabel: item.label };
  }
  return { groupLabel: 'Command', itemLabel: 'Intelligence HQ' };
}

export function WorkspaceSidebar({
  groups,
  activeTab,
  collapsed,
  mobileOpen,
  onSelectTab,
  onToggleCollapse,
  onCloseMobile,
}: {
  groups: NavGroup[];
  activeTab: MainTab;
  collapsed: boolean;
  mobileOpen: boolean;
  onSelectTab: (tab: MainTab) => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
}) {
  const renderNavContent = (isCompact: boolean, showMobileClose: boolean) => (
    <div className="flex h-full flex-col bg-surface border-r border-line">
      <div
        className={`flex h-14 shrink-0 items-center border-b border-line px-3 ${
          isCompact ? 'justify-center' : 'justify-between gap-2'
        }`}
      >
        {!isCompact && (
          <button
            type="button"
            onClick={() => onSelectTab('intelligence')}
            className="text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade rounded-sm"
          >
            <TejauraLogo size="sm" showTagline={false} />
          </button>
        )}
        {showMobileClose ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-ink-soft hover:bg-muted hover:text-ivory"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm text-ink-soft hover:bg-muted hover:text-ivory transition-colors"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      <nav
        aria-label="TEJAURA workspace navigation"
        className="tejaura-scroll flex-1 overflow-y-auto px-2 py-3 space-y-5"
      >
        {groups.map((group) => (
          <div key={group.id}>
            {!isCompact && (
              <p className="mb-1.5 px-2.5 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-quiet">
                {group.label}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTab(item.id);
                        onCloseMobile();
                      }}
                      title={isCompact ? item.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      className={`group relative flex w-full items-center rounded-sm text-[13px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade ${
                        isCompact ? 'justify-center px-2 py-2' : 'gap-2.5 px-2.5 py-2'
                      } ${
                        isActive
                          ? 'bg-accent/15 font-semibold text-ivory'
                          : 'font-medium text-ink-soft hover:bg-surface-elev hover:text-ivory'
                      }`}
                    >
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-accent"
                        />
                      )}
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive ? 'text-accent' : 'text-quiet group-hover:text-ivory'
                        }`}
                        aria-hidden="true"
                      />
                      {!isCompact && (
                        <>
                          <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                          {item.badge !== undefined && (
                            <span className="shrink-0 rounded-sm border border-amber/40 bg-amber/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber">
                              {item.badge}
                            </span>
                          )}
                        </>
                      )}
                      {isCompact && item.badge !== undefined && (
                        <span
                          aria-label={`${item.badge} pending`}
                          className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside
        className={`hidden md:block shrink-0 sticky top-0 h-screen transition-[width] duration-150 ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        {renderNavContent(collapsed, false)}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] shadow-2xl">
            {renderNavContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}
