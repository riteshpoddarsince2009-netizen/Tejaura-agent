import { useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  Brain,
  Check,
  LayoutGrid,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { StudioThread } from '../../api/studioClient.ts';
import { TejauraLogo } from '../common/TejauraLogo.tsx';
import type { JarvisHubTab } from './JarvisHubModal.tsx';

function groupThreadsByDate(threads: StudioThread[]): Array<{ label: string; items: StudioThread[] }> {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;

  const today: StudioThread[] = [];
  const yesterday: StudioThread[] = [];
  const lastWeek: StudioThread[] = [];
  const older: StudioThread[] = [];

  for (const thread of threads) {
    const t = new Date(thread.updated_at).getTime();
    if (t >= startOfToday) today.push(thread);
    else if (t >= startOfToday - dayMs) yesterday.push(thread);
    else if (t >= startOfToday - 7 * dayMs) lastWeek.push(thread);
    else older.push(thread);
  }

  return [
    { label: 'Today', items: today },
    { label: 'Yesterday', items: yesterday },
    { label: 'Previous 7 days', items: lastWeek },
    { label: 'Older', items: older },
  ].filter((g) => g.items.length > 0);
}

export function StudioSidebar({
  threads,
  activeThreadId,
  collapsed,
  mobileOpen,
  searchQuery,
  onSearchChange,
  onNewChat,
  onSelectThread,
  onRenameThread,
  onDeleteThread,
  onToggleCollapse,
  onCloseMobile,
  onOpenHub,
  onOpenConsole,
}: {
  threads: StudioThread[];
  activeThreadId: string | null;
  collapsed: boolean;
  mobileOpen: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onNewChat: () => void;
  onSelectThread: (id: string) => void;
  onRenameThread: (id: string, title: string) => Promise<void>;
  onDeleteThread: (id: string) => Promise<void>;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onOpenHub: (tab: JarvisHubTab) => void;
  onOpenConsole: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  const grouped = useMemo(() => groupThreadsByDate(threads), [threads]);

  function startEdit(thread: StudioThread) {
    setEditingId(thread.id);
    setEditTitle(thread.title);
  }

  async function commitEdit(threadId: string) {
    const trimmed = editTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    await onRenameThread(threadId, trimmed);
  }

  const HUB_LINKS: Array<{ tab: JarvisHubTab; label: string; icon: typeof Sun }> = [
    { tab: 'briefing', label: 'Daily Briefing', icon: Sun },
    { tab: 'memory', label: 'Memory Vault', icon: Brain },
    { tab: 'skills', label: 'Skills & /Commands', icon: Sparkles },
    { tab: 'notes', label: 'Notes', icon: BookOpen },
    { tab: 'traces', label: 'Run Traces', icon: Activity },
  ];

  const renderContent = (compact: boolean, isMobile: boolean) => (
    <div className="flex h-full flex-col border-r border-line bg-[#111417]">
      {/* Header row */}
      <div
        className={`flex h-14 shrink-0 items-center px-3 ${
          compact ? 'justify-center' : 'justify-between gap-2'
        }`}
      >
        {!compact && (
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            className="flex items-center rounded-lg px-1 py-1 text-left transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade"
          >
            <TejauraLogo size="sm" showTagline={false} />
          </button>
        )}
        {isMobile ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-surface-2 hover:text-ivory"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            title={compact ? 'Expand sidebar' : 'Collapse sidebar'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-surface-2 hover:text-ivory"
          >
            {compact ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {/* Primary New Chat action */}
      <div className="shrink-0 px-2.5 pb-2">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          title="New chat"
          aria-label="New chat"
          className={`flex w-full items-center rounded-xl border border-line-strong bg-surface text-sm font-medium text-ivory transition-colors hover:bg-surface-2 ${
            compact ? 'h-10 justify-center px-0' : 'h-10 gap-2.5 px-3'
          }`}
        >
          <Plus className="h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
          {!compact && <span className="truncate">New chat</span>}
        </button>
      </div>

      {/* Search chats */}
      {!compact && (
        <div className="shrink-0 px-2.5 pb-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-quiet"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search chats…"
              aria-label="Search chats"
              className="h-9 w-full rounded-lg border border-transparent bg-surface/70 pl-8 pr-3 text-xs text-ivory placeholder:text-quiet transition-colors focus:border-line-strong focus:bg-surface focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* History list */}
      <div className="tejaura-scroll flex-1 overflow-y-auto px-2 pb-3">
        {!compact && grouped.length === 0 && (
          <div className="px-3 py-8 text-center">
            <MessageSquare className="mx-auto h-5 w-5 text-quiet/70" aria-hidden="true" />
            <p className="mt-2 text-xs text-quiet">
              {searchQuery.trim() ? 'No matching chats.' : 'Your conversations will appear here.'}
            </p>
          </div>
        )}

        {!compact &&
          grouped.map((group) => (
            <div key={group.label} className="mb-4">
              <p className="px-2.5 pb-1.5 text-[11px] font-medium text-quiet">{group.label}</p>
              <ul className="space-y-0.5">
                {group.items.map((thread) => {
                  const isActive = thread.id === activeThreadId;
                  const isEditing = thread.id === editingId;
                  return (
                    <li key={thread.id} className="group relative">
                      {isEditing ? (
                        <div className="flex items-center gap-1 rounded-lg bg-surface-2 px-2 py-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitEdit(thread.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="min-w-0 flex-1 bg-transparent text-xs text-ivory focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void commitEdit(thread.id)}
                            aria-label="Save chat title"
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-jade hover:bg-surface"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel rename"
                            className="inline-flex h-6 w-6 items-center justify-center rounded text-quiet hover:bg-surface hover:text-ivory"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <div
                          className={`flex items-center rounded-lg transition-colors ${
                            isActive ? 'bg-surface-2 text-ivory' : 'text-ink-soft hover:bg-surface hover:text-ivory'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectThread(thread.id);
                              onCloseMobile();
                            }}
                            className="min-w-0 flex-1 truncate px-2.5 py-2 text-left text-[13px] font-medium"
                            title={thread.title}
                          >
                            {thread.title}
                          </button>
                          <div
                            className={`flex shrink-0 items-center pr-1 transition-opacity ${
                              isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => startEdit(thread)}
                              aria-label={`Rename ${thread.title}`}
                              title="Rename"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-quiet hover:bg-surface-elev hover:text-ivory"
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteThread(thread.id)}
                              aria-label={`Delete ${thread.title}`}
                              title="Delete"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-quiet hover:bg-rust/15 hover:text-rust"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
      </div>

      {/* Footer: OpenJarvis Hub + TEJAURA OS Console */}
      <div className="shrink-0 space-y-0.5 border-t border-line p-2">
        {HUB_LINKS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.tab}
              type="button"
              onClick={() => {
                onOpenHub(item.tab);
                onCloseMobile();
              }}
              title={item.label}
              aria-label={item.label}
              className={`flex w-full items-center rounded-lg text-[12px] font-medium text-ink-soft transition-colors hover:bg-surface hover:text-ivory ${
                compact ? 'h-9 justify-center px-0' : 'h-9 gap-2.5 px-3'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0 text-quiet" aria-hidden="true" />
              {!compact && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}

        <div className="my-1 border-t border-line/60" />

        <button
          type="button"
          onClick={() => {
            onOpenConsole();
            onCloseMobile();
          }}
          title="Open TEJAURA Console (all 20 views)"
          aria-label="Open TEJAURA Console"
          className={`flex w-full items-center rounded-lg text-[12px] font-medium text-ink-soft transition-colors hover:bg-surface hover:text-ivory ${
            compact ? 'h-9 justify-center px-0' : 'h-9 gap-2.5 px-3'
          }`}
        >
          <LayoutGrid className="h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
          {!compact && <span className="truncate">TEJAURA Console</span>}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside
        className={`hidden h-screen shrink-0 sticky top-0 transition-[width] duration-150 md:block ${
          collapsed ? 'w-[60px]' : 'w-[264px]'
        }`}
      >
        {renderContent(collapsed, false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 h-full w-72 max-w-[85vw] shadow-2xl">
            {renderContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}
