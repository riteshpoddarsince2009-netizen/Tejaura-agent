import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  FileAudio,
  FileText,
  FileVideo,
  History as HistoryIcon,
  MessageSquare,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import { controlPlaneApi, createIdempotencyKey } from '../../api/client.ts';
import type {
  ConversationItem,
  ConversationMessageItem,
  ConversationSummary,
  DelegationProjectItem,
  IngestedFileItem,
  MessageAttachmentItem,
  PersonalizationProfile,
} from '../../types/controlPlane.ts';
import { formatTimestamp } from '../formatters.ts';
import { ErrorNotice } from '../ErrorNotice.tsx';
import { Composer, type ComposerAttachment } from './Composer.tsx';
import { AttachmentPreviewModal } from './AttachmentPreviewModal.tsx';
import { IntelligencePresence, type PresenceState } from './IntelligencePresence.tsx';
import { MissionDraftCard, type MissionDraft } from './MissionDraftCard.tsx';
import { MissionActivityPanel } from './MissionActivityPanel.tsx';
import { RevenueSignals } from './RevenueSignals.tsx';
import { MessageContent } from './MessageContent.tsx';
import { detectMissionIntent } from './mission-intent.ts';
import { HistoryDrawer, type HistoryTab } from './HistoryDrawer.tsx';
import { describeGenerationError } from './generation-error.ts';

function GenerationErrorNote({ code, message }: { code: string | null; message: string | null }) {
  const details = describeGenerationError(code, message);
  return (
    <div role="alert" className="mt-2 border-l-2 border-rust/60 pl-3 text-xs leading-relaxed">
      <p className="font-medium text-rust">{details.title}</p>
      <p className="mt-1 text-muted">{details.message}</p>
      <p className="mt-1 text-[11px] text-quiet">Next: {details.recovery}</p>
    </div>
  );
}

const SUGGESTIONS = [
  'Help me think through an idea',
  'Research a topic with me',
  'Help me plan a project',
  'Build something with me',
];

function deriveConversationTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/g, '');
  const words = cleaned.split(' ').slice(0, 8).join(' ');
  return words.length > 0 ? words : 'New chat';
}

function guessAttachmentKind(file: File): ComposerAttachment['kind'] {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac)$/.test(name)) return 'audio';
  return 'document';
}

export function IntelligenceView({
  authenticated = true,
  onRequireSignIn,
  pendingApprovals = 0,
  onOpenApprovals,
  onOpenMissions,
  onOpenActivity,
  profile,
  historyRequest = 0,
  pendingAttachment = null,
  onClearPendingAttachment,
}: {
  authenticated?: boolean;
  onRequireSignIn?: () => void;
  pendingApprovals?: number;
  onOpenApprovals?: () => void;
  onOpenMissions?: () => void;
  onOpenActivity?: () => void;
  profile?: PersonalizationProfile | null;
  historyRequest?: number;
  pendingAttachment?: IngestedFileItem | null;
  onClearPendingAttachment?: () => void;
}) {
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessageItem[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [error, setError] = useState<unknown | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [missionDrafts, setMissionDrafts] = useState<MissionDraft[]>([]);
  const [recentMissions, setRecentMissions] = useState<DelegationProjectItem[]>([]);
  const [resumeMessageId, setResumeMessageId] = useState<string | null>(null);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyTab, setHistoryTab] = useState<HistoryTab>('conversations');
  const [summary, setSummary] = useState<ConversationSummary | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [previewAttachment, setPreviewAttachment] = useState<MessageAttachmentItem | null>(null);

  const fileObjectsRef = useRef<Map<string, File>>(new Map());
  const streamRef = useRef<EventSource | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const activeIdRef = useRef<string | null>(null);

  const uploadSingleAttachment = useCallback(async (localId: string, file: File) => {
    try {
      const res = await controlPlaneApi.uploadFile(file);
      const uploaded = res.data.file;
      setAttachments((current) =>
        current.map((item) =>
          item.localId === localId
            ? {
                ...item,
                status: 'ready',
                fileId: uploaded.file_id,
                kind: uploaded.kind,
                mimeType: uploaded.detected_mime,
                sizeBytes: uploaded.size_bytes,
                error: undefined,
              }
            : item,
        ),
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      setAttachments((current) =>
        current.map((item) =>
          item.localId === localId ? { ...item, status: 'error', error: msg } : item,
        ),
      );
    }
  }, []);

  const handleAddFiles = useCallback(
    (files: File[]) => {
      if (!authenticated) {
        if (onRequireSignIn) {
          onRequireSignIn();
        } else {
          setError('Please sign in to upload files and media.');
        }
        return;
      }
      const remainingSlots = Math.max(0, 10 - attachments.length);
      if (remainingSlots === 0) {
        setError('You can attach up to 10 files per message.');
        return;
      }
      const selected = files.slice(0, remainingSlots);
      const nextEntries: ComposerAttachment[] = selected.map((file) => {
        const localId = `local_${crypto.randomUUID()}`;
        const kind = guessAttachmentKind(file);
        const previewUrl = kind === 'image' ? URL.createObjectURL(file) : undefined;
        fileObjectsRef.current.set(localId, file);
        return {
          localId,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          kind,
          status: 'uploading',
          previewUrl,
        };
      });
      setAttachments((current) => [...current, ...nextEntries]);
      selected.forEach((file, index) => {
        void uploadSingleAttachment(nextEntries[index]!.localId, file);
      });
    },
    [attachments.length, authenticated, onRequireSignIn, uploadSingleAttachment],
  );

  const handleRemoveAttachment = useCallback((localId: string) => {
    fileObjectsRef.current.delete(localId);
    setAttachments((current) => {
      const target = current.find((item) => item.localId === localId);
      if (target?.previewUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return current.filter((item) => item.localId !== localId);
    });
  }, []);

  const handleRetryAttachment = useCallback(
    (localId: string) => {
      const file = fileObjectsRef.current.get(localId);
      if (!file) return;
      setAttachments((current) =>
        current.map((item) =>
          item.localId === localId ? { ...item, status: 'uploading', error: undefined } : item,
        ),
      );
      void uploadSingleAttachment(localId, file);
    },
    [uploadSingleAttachment],
  );

  useEffect(() => {
    if (!pendingAttachment) return;
    setAttachments((current) => {
      if (current.some((item) => item.fileId === pendingAttachment.file_id)) return current;
      return [
        ...current,
        {
          localId: `lib_${pendingAttachment.file_id}`,
          name: pendingAttachment.original_name,
          mimeType: pendingAttachment.detected_mime,
          sizeBytes: pendingAttachment.size_bytes,
          kind: pendingAttachment.kind,
          status: 'ready',
          fileId: pendingAttachment.file_id,
          previewUrl:
            pendingAttachment.kind === 'image'
              ? `/api/v1/files/${encodeURIComponent(pendingAttachment.file_id)}/content?inline=1`
              : undefined,
        },
      ];
    });
    onClearPendingAttachment?.();
  }, [pendingAttachment, onClearPendingAttachment]);

  const loadConversations = useCallback(async (search = '') => {
    if (!authenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const result = await controlPlaneApi.listConversations({
        limit: 50,
        q: search.trim() || undefined,
      });
      setConversations(result.conversations);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [authenticated]);

  const loadRecentMissions = useCallback(async () => {
    if (!authenticated) {
      setRecentMissions([]);
      return;
    }
    try {
      const result = await controlPlaneApi.listStage46Projects();
      setRecentMissions(result.projects.slice(0, 4));
    } catch {
      setRecentMissions([]);
    }
  }, [authenticated]);

  useEffect(() => {
    void loadRecentMissions();
    return () => streamRef.current?.close();
  }, [loadRecentMissions]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadConversations(historyQuery), 180);
    return () => window.clearTimeout(timer);
  }, [historyQuery, loadConversations]);

  function recordSignal(key: string, value: string, category: 'interaction' | 'ui' = 'interaction') {
    if (!authenticated) return;
    void controlPlaneApi
      .recordPersonalizationSignal({ category, key, value })
      .catch(() => undefined);
  }

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    if (historyRequest > 0) setHistoryOpen(true);
  }, [historyRequest]);

  useEffect(() => {
    if (!profile?.interaction_preferences.keyboard_first) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openHistory();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // openHistory is intentionally scoped to the current render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.interaction_preferences.keyboard_first]);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setMessages([]);
    setError(null);
    void controlPlaneApi
      .listConversationMessages(activeId, { limit: 100 })
      .then((result) => {
        if (cancelled) return;
        setMessages(result.messages);
        const pending = result.messages
          .filter(
            (message) =>
              message.role === 'assistant' &&
              (message.status === 'pending' || message.status === 'streaming'),
          )
          .at(-1);
        if (pending) attachStream(pending.message_id, activeId);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err);
        }
      });
    return () => {
      cancelled = true;
    };
    // attachStream is intentionally stable enough for this lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages, missionDrafts, resumeMessageId]);

  function attachStream(messageId: string, conversationId: string) {
    streamRef.current?.close();
    setStreamingId(messageId);
    const source = controlPlaneApi.openConversationStream(messageId, {
      onEvent: (event) => {
        setMessages((current) =>
          current.map((message) => {
            if (message.message_id !== messageId) return message;
            if (event.event_type === 'message.delta') {
              const delta = typeof event.data.delta === 'string' ? event.data.delta : '';
              return { ...message, content: message.content + delta, status: 'streaming' };
            }
            if (event.event_type === 'message.done') {
              if (typeof event.data.content === 'string' && event.data.content.trim()) {
                window.dispatchEvent(
                  new CustomEvent('tejaura:assistant-final', { detail: event.data.content }),
                );
              }
              return {
                ...message,
                content:
                  typeof event.data.content === 'string'
                    ? event.data.content
                    : message.content,
                status: 'complete',
              };
            }
            if (event.event_type === 'message.error') {
              return {
                ...message,
                status: 'failed',
                error_code: typeof event.data.code === 'string' ? event.data.code : null,
                error_message:
                  typeof event.data.message === 'string' ? event.data.message : null,
              };
            }
            if (event.event_type === 'message.stopped') {
              return { ...message, status: 'stopped' };
            }
            return message;
          }),
        );
      },
      onEnd: () => {
        if (streamRef.current !== source) return;
        setStreamingId(null);
        streamRef.current = null;
        void loadConversations(historyQuery);
        if (activeIdRef.current === conversationId) {
          void controlPlaneApi
            .listConversationMessages(conversationId, { limit: 100 })
            .then((result) => {
              if (activeIdRef.current === conversationId) setMessages(result.messages);
            })
            .catch(() => {});
        }
      },
      onError: () => {
        if (streamRef.current !== source) return;
        setStreamingId(null);
        streamRef.current = null;
      },
    });
    streamRef.current = source;
  }

  async function sendMessage() {
    if (!authenticated) {
      if (onRequireSignIn) {
        onRequireSignIn();
      } else {
        setError('Please sign in to send messages to TEJAURA.');
      }
      return;
    }
    const rawContent = draft.trim();
    const readyAttachments = attachments.filter((item) => item.status === 'ready' && item.fileId);
    const hasUploading = attachments.some((item) => item.status === 'uploading');
    if (hasUploading || (!rawContent && readyAttachments.length === 0) || busy || streamingId) return;
    const attachmentIds = readyAttachments.map((item) => item.fileId!);
    const contentForTitle =
      rawContent || readyAttachments.map((item) => item.name).join(', ').slice(0, 80);

    setBusy(true);
    setError(null);
    try {
      let conversationId = activeId;
      if (!conversationId) {
        const created = await controlPlaneApi.createConversation(
          { title: deriveConversationTitle(contentForTitle) },
          createIdempotencyKey('conv'),
        );
        conversationId = created.conversation.conversation_id;
        setConversations((current) => [created.conversation, ...current]);
        setActiveId(conversationId);
        activeIdRef.current = conversationId;
      }

      const result = await controlPlaneApi.appendConversationMessage(
        conversationId,
        {
          content: rawContent,
          client_message_id: createIdempotencyKey('client'),
          ...(attachmentIds.length > 0 ? { attachment_ids: attachmentIds } : {}),
        },
        createIdempotencyKey('message'),
      );
      setDraft('');
      setAttachments((current) => {
        for (const item of current) {
          if (item.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(item.previewUrl);
        }
        return [];
      });
      fileObjectsRef.current.clear();
      if (activeIdRef.current !== conversationId) return;
      setMessages((current) => [...current, result.user_message, result.assistant_message]);

      if (rawContent) {
        const intent = detectMissionIntent(rawContent);
        if (intent?.kind === 'continue') {
          setResumeMessageId(result.user_message.message_id);
          void loadRecentMissions();
        } else if (intent) {
          setMissionDrafts((current) => [
            ...current,
            {
              id: `draft_${crypto.randomUUID()}`,
              conversationId,
              sourceMessageId: result.user_message.message_id,
              name: intent.name,
              objective: intent.objective,
              kind: intent.kind,
              idempotencyKey: createIdempotencyKey('mission'),
              status: 'draft',
            },
          ]);
        }
      }

      attachStream(result.assistant_message.message_id, conversationId);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function copyAssistantMessage(message: ConversationMessageItem) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedMessageId(message.message_id);
    } catch {
      setError('Clipboard access is unavailable in this browser.');
    }
  }

  async function stopGeneration() {
    if (!streamingId) return;
    try {
      await controlPlaneApi.stopConversationMessage(streamingId);
    } catch (err) {
      setError(err);
    }
  }

  async function beginMission(target: MissionDraft) {
    setMissionDrafts((current) =>
      current.map((draftItem) =>
        draftItem.id === target.id
          ? { ...draftItem, status: 'creating', error: undefined }
          : draftItem,
      ),
    );
    try {
      const result = await controlPlaneApi.createStage46Project({
        name: target.name,
        objective: target.objective,
        environment: 'local',
        idempotency_key: target.idempotencyKey,
      });
      setMissionDrafts((current) =>
        current.map((draftItem) =>
          draftItem.id === target.id
            ? {
                ...draftItem,
                status: 'created',
                missionId: result.project.project_id,
              }
            : draftItem,
        ),
      );
      setRecentMissions((current) => {
        const next = current.filter(
          (mission) => mission.project_id !== result.project.project_id,
        );
        return [result.project, ...next].slice(0, 4);
      });
      void controlPlaneApi.processStage46Queue(8).catch(() => undefined);
    } catch (err) {
      setMissionDrafts((current) =>
        current.map((draftItem) =>
          draftItem.id === target.id
            ? {
                ...draftItem,
                status: 'error',
                error:
                  err instanceof Error ? err.message : 'Unable to create the mission.',
              }
            : draftItem,
        ),
      );
    }
  }

  function dismissMissionDraft(target: MissionDraft) {
    setMissionDrafts((current) => current.filter((draftItem) => draftItem.id !== target.id));
  }

  function startNewChat() {
    streamRef.current?.close();
    streamRef.current = null;
    setStreamingId(null);
    setActiveId(null);
    activeIdRef.current = null;
    setMessages([]);
    setDraft('');
    setError(null);
    setResumeMessageId(null);
    setHistoryOpen(false);
  }

  function selectConversation(conversationId: string) {
    streamRef.current?.close();
    streamRef.current = null;
    setStreamingId(null);
    setResumeMessageId(null);
    activeIdRef.current = conversationId;
    setActiveId(conversationId);
    setHistoryOpen(false);
    setSummary(null);
    void controlPlaneApi
      .getConversationSummary(conversationId)
      .then((result) => setSummary(result.data.summary))
      .catch(() => setSummary(null));
  }

  function openHistory() {
    recordSignal('interaction.history', 'opened');
    setHistoryOpen(true);
  }

  const activeConversation =
    conversations.find((entry) => entry.conversation_id === activeId) ?? null;
  const activeMissionDrafts = useMemo(
    () => missionDrafts.filter((draftItem) => draftItem.conversationId === activeId),
    [activeId, missionDrafts],
  );
  const creatingMission = missionDrafts.some((draftItem) => draftItem.status === 'creating');

  const presenceState: PresenceState = error
    ? 'error'
    : streamingId || busy
      ? 'thinking'
      : creatingMission
        ? 'planning'
        : pendingApprovals > 0
          ? 'waiting'
          : messages.length > 0 && messages.at(-1)?.status === 'complete'
            ? 'complete'
            : 'idle';

  return (
    <div className="relative flex min-h-[calc(100dvh-8rem)] flex-col">
      {error !== null && (
        <ErrorNotice
          error={error}
          fallback="The conversation action could not be completed."
          onDismiss={() => setError(null)}
          className="mb-4"
        />
      )}

      {historyOpen && (
        <HistoryDrawer
          conversations={conversations}
          missions={recentMissions}
          activeId={activeId}
          loading={loading}
          query={historyQuery}
          tab={historyTab}
          summary={summary}
          compact={profile?.ui_preferences.compact_summaries === true}
          onQueryChange={setHistoryQuery}
          onTabChange={setHistoryTab}
          onSelectConversation={selectConversation}
          onSelectMission={() => {
            setHistoryOpen(false);
            onOpenMissions?.();
          }}
          onNewChat={startNewChat}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {previewAttachment && (
        <AttachmentPreviewModal
          attachment={previewAttachment}
          onClose={() => setPreviewAttachment(null)}
        />
      )}

      {!activeId ? (
        <div className="flex flex-1 flex-col justify-center py-8 sm:py-12">
          <div className="mx-auto w-full max-w-3xl">
            <div className="mb-3 flex justify-end">
              <button
                type="button"
                onClick={openHistory}
                title="History · Ctrl/⌘ + K"
                className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3 text-xs text-muted transition-colors hover:bg-surface hover:text-ivory focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade"
              >
                <HistoryIcon className="h-4 w-4" aria-hidden="true" />
                History
              </button>
            </div>
            <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-7 sm:gap-8">
              <div className="flex flex-col items-center text-center">
                <IntelligencePresence state={presenceState} size="small" label={presenceState === 'waiting' ? 'Needs your approval' : presenceState === 'error' ? 'Needs attention' : 'TEJAURA is ready'} />
                <h1 className="mt-7 max-w-2xl font-sans text-3xl font-semibold leading-tight tracking-[-0.035em] text-ivory sm:text-4xl">
                  What can I help you with?
                </h1>
                <p className="mt-3 max-w-xl text-sm leading-6 text-muted">
                  Ask a question, explore an idea, or give TEJAURA something to work on.
                </p>
              </div>

              <div className="w-full max-w-2xl">
                <Composer
                  value={draft}
                  onChange={setDraft}
                  onSend={() => void sendMessage()}
                  onStop={() => void stopGeneration()}
                  streaming={Boolean(streamingId)}
                  disabled={busy}
                  autoFocus={profile?.interaction_preferences.keyboard_first === true}
                  attachments={attachments}
                  onAddFiles={handleAddFiles}
                  onRemoveAttachment={handleRemoveAttachment}
                  onRetryAttachment={handleRetryAttachment}
                  onVoiceTranscript={(text) => {
                    recordSignal('interaction.voice', 'used');
                    setDraft((current) => (current.trim() ? `${current.trim()} ${text}` : text));
                  }}
                />
                {profile?.interaction_preferences.show_suggestions !== false && (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setDraft(suggestion)}
                      className="min-h-12 rounded-xl border border-line bg-surface/50 px-4 py-3 text-left text-sm text-muted transition-colors hover:border-jade/45 hover:bg-surface hover:text-ivory focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
                )}
              </div>

              <details className="w-full max-w-2xl rounded-xl border border-line bg-surface/20 px-4 py-3">
                <summary className="cursor-pointer list-none text-xs font-medium text-muted marker:hidden">
                  Business activity and payment alerts
                </summary>
                <div className="pt-4">
                  {authenticated ? (
                    <RevenueSignals onOpenActivity={onOpenActivity} />
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
                      <span>Sign in to view live business activity and payment alerts.</span>
                      {onRequireSignIn && (
                        <button
                          type="button"
                          onClick={onRequireSignIn}
                          className="rounded-sm border border-jade/45 bg-jade/15 px-3 py-1.5 font-medium text-ivory transition-colors hover:bg-jade/25"
                        >
                          Sign In
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </details>

              {pendingApprovals > 0 && (
                <button
                  type="button"
                  onClick={onOpenApprovals}
                  className="flex items-center gap-3 border border-amber/30 px-4 py-3 text-left transition-colors hover:border-amber/60"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-amber" aria-hidden="true" />
                  <span className="text-xs font-light text-ivory">
                    {pendingApprovals} decision{pendingApprovals === 1 ? '' : 's'} waiting for you
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                </button>
              )}


            </div>
          </div>
        </div>
      ) : (
        <div className="flex min-h-[calc(100dvh-8rem)] flex-col">
          <header className="flex items-center justify-between gap-4 border-b border-line pb-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="min-w-0">
                <h1 className="truncate font-sans text-sm font-semibold leading-tight text-ivory sm:text-base">
                  {activeConversation?.title ?? 'Conversation'}
                </h1>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={openHistory}
                aria-label="Open conversation history"
                className="inline-flex h-9 items-center gap-2 border border-line px-3 text-[10px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ivory"
              >
                <HistoryIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">History</span>
              </button>
              <button
                type="button"
                onClick={startNewChat}
                aria-label="New chat"
                className="inline-flex h-9 w-9 items-center justify-center border border-line text-muted transition-colors hover:border-line-strong hover:text-ivory"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          <div className="tejaura-scroll flex-1 overflow-y-auto py-6 sm:py-8">
            <div className="mx-auto w-full max-w-3xl space-y-8 px-1 sm:px-2">
              {summary && summary.message_count > 0 && (
                <details className="rounded-xl border border-line bg-surface/30 px-4 py-3">
                  <summary className="cursor-pointer text-xs text-muted">Previous conversation context{summary.has_unresolved_turn ? ' · unfinished reply' : ''}</summary>
                  <p className="mt-3 text-xs leading-6 text-muted">{summary.last_user_message ?? 'No earlier message.'}</p>
                  {summary.last_assistant_message && <p className="mt-2 text-xs leading-6 text-quiet">{summary.last_assistant_message}</p>}
                </details>
              )}

              {messages.length === 0 && (
                <div className="py-12 text-center">
                  <h2 className="text-lg font-semibold text-ivory">Ready when you are.</h2>
                  <p className="mt-2 text-sm text-muted">Send a message to continue this conversation.</p>
                </div>
              )}

              {messages.map((message) => {
                const drafts = activeMissionDrafts.filter(
                  (draftItem) => draftItem.sourceMessageId === message.message_id,
                );
                const resume = resumeMessageId === message.message_id;
                if (message.role === 'user') {
                  return (
                    <div key={message.message_id} className="space-y-4">
                      <div className="ml-auto max-w-[92%] rounded-[1.4rem] border border-line bg-surface px-4 py-3.5 sm:max-w-[82%] sm:px-5">
                        {message.attachments && message.attachments.length > 0 && (
                          <div className="mb-2.5 flex flex-wrap gap-2">
                            {message.attachments.map((att) => (
                              <button
                                key={att.attachment_id}
                                type="button"
                                onClick={() => setPreviewAttachment(att)}
                                className="flex max-w-[220px] items-center gap-2 rounded-lg border border-line-strong bg-surface-elev p-1.5 text-left transition-colors hover:border-jade/50"
                              >
                                <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-ink">
                                  {att.kind === 'image' ? (
                                    <img
                                      src={`/api/v1/files/${encodeURIComponent(att.file_id)}/content?inline=1`}
                                      alt={att.original_name}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : att.kind === 'video' ? (
                                    <FileVideo className="h-4 w-4 text-accent" aria-hidden="true" />
                                  ) : att.kind === 'audio' ? (
                                    <FileAudio className="h-4 w-4 text-amber" aria-hidden="true" />
                                  ) : (
                                    <FileText className="h-4 w-4 text-ink-soft" aria-hidden="true" />
                                  )}
                                </div>
                                <div className="min-w-0 pr-1">
                                  <p className="truncate text-xs font-medium text-ivory">
                                    {att.original_name}
                                  </p>
                                  <p className="font-mono text-[10px] tabular-nums text-quiet">
                                    {att.kind} · {Math.max(1, Math.round(att.size_bytes / 1024))} KB
                                  </p>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                        <p className="whitespace-pre-wrap break-words text-[15px] leading-7 text-ivory">
                          {message.content}
                        </p>
                      </div>
                      {drafts.map((draftItem) => (
                        <div key={draftItem.id}>
                          <MissionDraftCard
                            draft={draftItem}
                            onBegin={(target) => void beginMission(target)}
                            onDismiss={dismissMissionDraft}
                            onOpenMission={(missionId) => {
                              void missionId;
                              onOpenMissions?.();
                            }}
                          />
                          {draftItem.missionId && (
                            <MissionActivityPanel
                              projectId={draftItem.missionId}
                              projectName={draftItem.name}
                              onOpenMission={onOpenMissions}
                            />
                          )}
                        </div>
                      ))}
                      {resume && (
                        <section
                          aria-label="Recent missions to continue"
                          className="border border-line bg-surface/60 p-5"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-jade">
                              Continue a mission
                            </p>
                            <button
                              type="button"
                              onClick={onOpenMissions}
                              className="text-[10px] font-medium text-muted hover:text-ivory"
                            >
                              Open Missions
                            </button>
                          </div>
                          {recentMissions.length === 0 ? (
                            <p className="mt-3 text-xs font-light text-muted">
                              No missions yet. Describe the work you want to begin.
                            </p>
                          ) : (
                            <div className="mt-2 divide-y divide-line">
                              {recentMissions.slice(0, 3).map((mission) => (
                                <button
                                  key={mission.project_id}
                                  type="button"
                                  onClick={onOpenMissions}
                                  className="flex w-full items-center justify-between gap-4 py-3 text-left"
                                >
                                  <span className="truncate text-xs font-medium text-ivory">
                                    {mission.name}
                                  </span>
                                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-quiet" aria-hidden="true" />
                                </button>
                              ))}
                            </div>
                          )}
                        </section>
                      )}
                    </div>
                  );
                }

                return (
                  <article key={message.message_id} aria-label="TEJAURA response" className="max-w-3xl">
                    <div className="mb-2 flex items-center gap-3">
                      <IntelligencePresence
                        state={
                          message.status === 'failed'
                            ? 'error'
                            : message.status === 'pending' || message.status === 'streaming'
                              ? 'thinking'
                              : 'idle'
                        }
                        size="small"
                        label={message.status === 'failed' ? 'Needs attention' : message.status === 'pending' || message.status === 'streaming' ? 'Thinking' : 'TEJAURA'}
                      />
                    </div>
                    <div className="tejaura-assistant-content">
                      {message.content ? (
                        <MessageContent content={message.content} />
                      ) : message.status === 'pending' || message.status === 'streaming' ? (
                        <p className="text-muted">Thinking…</p>
                      ) : null}
                      {message.status === 'failed' && (
                        <GenerationErrorNote
                          code={message.error_code}
                          message={message.error_message}
                        />
                      )}
                      {message.status === 'stopped' && (
                        <p className="mt-2 text-xs text-amber">Response stopped by owner.</p>
                      )}
                    </div>
                    {message.status === 'complete' && message.content.trim() && (
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void copyAssistantMessage(message)}
                          aria-label={copiedMessageId === message.message_id ? 'Response copied' : 'Copy response'}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-xs text-quiet transition-colors hover:bg-surface hover:text-ivory focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade"
                        >
                          {copiedMessageId === message.message_id ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                          {copiedMessageId === message.message_id ? 'Copied' : 'Copy'}
                        </button>
                        {message.model_id && (
                          <details className="text-[11px] text-quiet">
                            <summary className="cursor-pointer">Response details</summary>
                            <span className="mt-1 block font-mono text-[10px]">{message.model_id}{message.runtime_type ? ` · ${message.runtime_type}` : ''}</span>
                          </details>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
              <div ref={bottomRef} />
            </div>
          </div>

          <div className="sticky bottom-0 bg-ink/95 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
            <div className="mx-auto w-full max-w-3xl">
              <Composer
                value={draft}
                onChange={setDraft}
                onSend={() => void sendMessage()}
                onStop={() => void stopGeneration()}
                streaming={Boolean(streamingId)}
                disabled={busy}
                autoFocus={profile?.interaction_preferences.keyboard_first === true}
                attachments={attachments}
                onAddFiles={handleAddFiles}
                onRemoveAttachment={handleRemoveAttachment}
                onRetryAttachment={handleRetryAttachment}
                onVoiceTranscript={(text) => {
                  recordSignal('interaction.voice', 'used');
                  setDraft((current) => (current.trim() ? `${current.trim()} ${text}` : text));
                }}
              />
            </div>
          </div>
        </div>
      )}

      {!activeId && (
        <div className="mt-auto flex items-center justify-between border-t border-line pt-4">
          <button
            type="button"
            onClick={openHistory}
            className="inline-flex items-center gap-2 text-[10px] font-medium text-muted transition-colors hover:text-ivory"
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Conversation history
          </button>
          <div className="flex items-center gap-2 font-mono text-[8px] uppercase tracking-[0.14em] text-quiet">
            <ShieldCheck className="h-3 w-3 text-jade" aria-hidden="true" />
            Owner authority · L4 reserved
          </div>
        </div>
      )}
    </div>
  );
}
