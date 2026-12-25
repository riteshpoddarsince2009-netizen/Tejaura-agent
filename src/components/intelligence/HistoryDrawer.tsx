import { MessageSquare, Plus, Search, X } from 'lucide-react';

import type {
  ConversationItem,
  ConversationSummary,
  DelegationProjectItem,
} from '../../types/controlPlane.ts';
import { formatTimestamp } from '../formatters.ts';

export type HistoryTab = 'conversations' | 'missions';

export function HistoryDrawer({
  conversations,
  missions,
  activeId,
  loading,
  query,
  tab,
  summary,
  compact = false,
  onQueryChange,
  onTabChange,
  onSelectConversation,
  onSelectMission,
  onNewChat,
  onClose,
}: {
  conversations: ConversationItem[];
  missions: DelegationProjectItem[];
  activeId: string | null;
  loading: boolean;
  query: string;
  tab: HistoryTab;
  summary: ConversationSummary | null;
  compact?: boolean;
  onQueryChange: (value: string) => void;
  onTabChange: (tab: HistoryTab) => void;
  onSelectConversation: (conversationId: string) => void;
  onSelectMission: (mission: DelegationProjectItem) => void;
  onNewChat: () => void;
  onClose: () => void;
}) {
  const normalized = query.trim().toLowerCase();
  const visibleMissions = normalized
    ? missions.filter(
        (mission) =>
          mission.name.toLowerCase().includes(normalized) ||
          mission.objective.toLowerCase().includes(normalized),
      )
    : missions;

  return (
    <div
      className="fixed inset-0 z-40 flex"
      role="dialog"
      aria-modal="true"
      aria-label="Conversation history"
    >
      <button
        type="button"
        aria-label="Close conversation history"
        onClick={onClose}
        className="absolute inset-0 bg-ink/80"
      />
      <aside className="relative z-10 flex h-full w-[22rem] max-w-[92vw] flex-col border-r border-line bg-graphite shadow-2xl">
        <header className="flex items-center justify-between border-b border-line px-5 py-4">
          <div>
            <h2 className="font-sans text-base font-semibold text-ivory">Your chats</h2>
            <p className="mt-1 text-xs text-quiet">Pick up where you left off.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conversation history"
            className="p-2 text-quiet hover:text-ivory"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="space-y-3 p-3">
          <button
            type="button"
            onClick={onNewChat}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-line-strong bg-surface/60 text-sm font-medium text-ivory transition-colors hover:border-jade/50 hover:bg-surface"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New chat
          </button>
          <label className="flex items-center gap-2 rounded-xl border border-line bg-surface/40 px-3">
            <Search className="h-3.5 w-3.5 text-quiet" aria-hidden="true" />
            <span className="sr-only">Search history</span>
            <input
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="Search conversations and missions"
              className="min-h-[42px] w-full bg-transparent text-sm text-ivory outline-none placeholder:text-quiet"
            />
          </label>
          <div className="flex border-b border-line" role="tablist" aria-label="History type">
            {(['conversations', 'missions'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                onClick={() => onTabChange(item)}
                className={`min-h-[36px] flex-1 border-b text-[10px] font-medium capitalize transition-colors ${
                  tab === item
                    ? 'border-jade text-ivory'
                    : 'border-transparent text-quiet hover:text-ivory'
                }`}
              >
                {item === 'conversations' ? 'Chats' : 'Missions'}
              </button>
            ))}
          </div>
        </div>

        <div className="tejaura-scroll flex-1 overflow-y-auto px-3 pb-4">
          {tab === 'conversations' ? (
            loading && conversations.length === 0 ? (
              <div className="space-y-2">
                {[1, 2, 3].map((item) => (
                  <div key={item} className="h-14 animate-pulse border border-line" />
                ))}
              </div>
            ) : conversations.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs font-light text-muted">
                {normalized ? 'No conversations match that search.' : 'No conversations yet.'}
              </p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conversation) => (
                  <li key={conversation.conversation_id}>
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conversation.conversation_id)}
                      className={`w-full rounded-xl px-3 py-3 text-left transition-colors ${
                        conversation.conversation_id === activeId
                          ? 'bg-surface text-ivory'
                          : 'text-muted hover:bg-surface/60 hover:text-ivory'
                      }`}
                    >
                      <span className="block truncate text-xs font-medium">
                        {conversation.title}
                      </span>
                      <span className="mt-1 block text-[10px] text-quiet">
                        {conversation.message_count} messages ·{' '}
                        {formatTimestamp(conversation.updated_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : visibleMissions.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs font-light text-muted">
              {normalized ? 'No missions match that search.' : 'No missions yet.'}
            </p>
          ) : (
            <ul className="space-y-1">
              {visibleMissions.map((mission) => (
                <li key={mission.project_id}>
                  <button
                    type="button"
                    onClick={() => onSelectMission(mission)}
                    className="w-full border-l border-transparent px-3 py-3 text-left text-muted transition-colors hover:border-jade hover:bg-surface/60 hover:text-ivory"
                  >
                    <span className="block truncate text-xs font-medium">{mission.name}</span>
                    <span className="mt-1 block truncate font-mono text-[9px] uppercase tracking-[0.08em] text-quiet">
                      {mission.objective}
                    </span>
                    <span className="mt-1 block font-mono text-[8px] uppercase tracking-[0.08em] text-quiet">
                      {formatTimestamp(mission.updated_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {summary && tab === 'conversations' && (
          <section
            aria-label="Conversation summary"
            className="border-t border-line bg-surface/40 px-5 py-4"
          >
            <div className="flex items-center gap-2">
              <MessageSquare className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-quiet">
                Last known context
              </p>
            </div>
            <p className={`mt-2 ${compact ? 'line-clamp-1' : 'line-clamp-2'} text-xs font-light leading-relaxed text-muted`}>
              {summary.last_user_message ?? 'No owner message yet.'}
            </p>
            {summary.last_assistant_message && (
              <p className={`mt-1 ${compact ? 'line-clamp-1' : 'line-clamp-2'} text-xs font-light leading-relaxed text-quiet`}>
                {summary.last_assistant_message}
              </p>
            )}
            {summary.has_unresolved_turn && (
              <p className="mt-2 font-mono text-[8px] uppercase tracking-[0.12em] text-amber">
                Unfinished turn
              </p>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}
