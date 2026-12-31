import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Brain,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  FileVideo,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Menu,
  Pencil,
  RotateCcw,
  SquarePen,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  prepareStudioAttachment,
  studioApi,
  StudioAuthError,
  type StudioAttachmentMeta,
  type StudioAttachmentPayload,
  type StudioMessage,
  type StudioMode,
  type StudioModelTier,
  type StudioSkill,
  type StudioSource,
  type StudioStatus,
  type StudioThread,
  type StudioToolTrace,
} from '../../api/studioClient.ts';
import { CanvasDrawer } from './CanvasDrawer.tsx';
import { JarvisHubModal, type JarvisHubTab } from './JarvisHubModal.tsx';
import { StudioComposer } from './StudioComposer.tsx';
import { StudioMessageContent, type CanvasArtifact } from './StudioMessageContent.tsx';
import { StudioSidebar } from './StudioSidebar.tsx';

const MODEL_OPTIONS: Array<{
  tier: StudioModelTier;
  label: string;
  subtitle: string;
}> = [
  { tier: 'fast', label: 'Fast', subtitle: 'Quick answers · Flash Lite' },
  { tier: 'balanced', label: 'Smart', subtitle: 'Everyday chat, vision & files' },
  { tier: 'deep', label: 'Deep Think', subtitle: 'Extended reasoning & complex work' },
];

const STARTER_PROMPTS: Array<{
  title: string;
  subtitle: string;
  prompt: string;
  mode: StudioMode;
  webSearch?: boolean;
  deepThink?: boolean;
  openHub?: JarvisHubTab;
}> = [
  {
    title: 'Morning Briefing',
    subtitle: 'Web digest using your Memory Vault & Notes',
    prompt: '',
    mode: 'general',
    webSearch: true,
    openHub: 'briefing' as JarvisHubTab,
  },
  {
    title: 'Deep Research',
    subtitle: 'Multi-step reasoning with live web citations',
    prompt: 'Research the biggest AI agent frameworks in 2026, compare them in a table, and include source links.',
    mode: 'general',
    webSearch: true,
    deepThink: true,
  },
  {
    title: 'Build an interactive page',
    subtitle: 'Creates live HTML you can preview in Canvas',
    prompt: 'Create a clean, interactive pomodoro timer web app in a single self-contained HTML block with dark styling.',
    mode: 'code',
  },
  {
    title: 'Explain in Hinglish',
    subtitle: 'Step-by-step with practical examples',
    prompt: 'Explain how AI tool calling & persistent memory work together in simple Hinglish with a real-life example.',
    mode: 'study',
  },
];

function formatDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function playWavBase64(base64: string, mimeType: string): HTMLAudioElement {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const audio = new Audio(url);
  const cleanup = () => URL.revokeObjectURL(url);
  audio.addEventListener('ended', cleanup, { once: true });
  audio.addEventListener('error', cleanup, { once: true });
  return audio;
}

function AttachmentLightbox({
  item,
  onClose,
}: {
  item: { name: string; kind: StudioAttachmentMeta['kind']; url?: string; mime_type: string };
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-[#15181c]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <p className="truncate pr-4 text-sm font-medium text-ivory">{item.name}</p>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-soft hover:bg-surface-2 hover:text-ivory"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex min-h-[200px] items-center justify-center overflow-auto bg-[#0b0d0f] p-4">
          {item.kind === 'image' && item.url ? (
            <img
              src={item.url}
              alt={item.name}
              referrerPolicy="no-referrer"
              className="max-h-[75vh] w-auto rounded-lg object-contain"
            />
          ) : item.kind === 'video' && item.url ? (
            <video src={item.url} controls className="max-h-[75vh] w-full rounded-lg" />
          ) : item.kind === 'audio' && item.url ? (
            <audio src={item.url} controls className="w-full max-w-md" />
          ) : (
            <div className="py-12 text-center text-sm text-ink-soft">
              <FileText className="mx-auto h-10 w-10 text-quiet" aria-hidden="true" />
              <p className="mt-3 text-ivory">{item.name}</p>
              <p className="mt-1 text-xs text-quiet">{item.mime_type}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChatStudioView({
  onOpenConsole,
  onSignIn,
  isAuthenticated = false,
}: {
  onOpenConsole: () => void;
  onSignIn?: () => void;
  isAuthenticated?: boolean;
}) {
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [authRequired, setAuthRequired] = useState(!isAuthenticated);
  const [threads, setThreads] = useState<StudioThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StudioMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);

  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<StudioAttachmentPayload[]>([]);
  const [modelTier, setModelTier] = useState<StudioModelTier>('balanced');
  const [mode, setMode] = useState<StudioMode>('general');
  const [webSearch, setWebSearch] = useState(false);
  const [urlContext, setUrlContext] = useState(false);
  const [useTools, setUseTools] = useState(true);
  const [skills, setSkills] = useState<StudioSkill[]>([]);
  const [hubTab, setHubTab] = useState<JarvisHubTab | null>(null);

  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingThought, setStreamingThought] = useState('');
  const [streamingSources, setStreamingSources] = useState<StudioSource[]>([]);
  const [liveToolStatus, setLiveToolStatus] = useState<string | null>(null);
  const [liveToolTraces, setLiveToolTraces] = useState<StudioToolTrace[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editMsgDraft, setEditMsgDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedMemoryMsgId, setSavedMemoryMsgId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [ttsLoadingId, setTtsLoadingId] = useState<string | null>(null);
  const [windowDragging, setWindowDragging] = useState(false);
  const [canvasArtifact, setCanvasArtifact] = useState<CanvasArtifact | null>(null);
  const [lightboxItem, setLightboxItem] = useState<{
    name: string;
    kind: StudioAttachmentMeta['kind'];
    url?: string;
    mime_type: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);

  const loadThreads = useCallback(async (q = '') => {
    try {
      const list = await studioApi.listThreads(q);
      setThreads(list);
      setAuthRequired(false);
    } catch (err) {
      if (err instanceof StudioAuthError) setAuthRequired(true);
    }
  }, []);

  const loadSkills = useCallback(async () => {
    try {
      const list = await studioApi.listSkills();
      setSkills(list);
      setAuthRequired(false);
    } catch (err) {
      if (err instanceof StudioAuthError) setAuthRequired(true);
    }
  }, []);

  useEffect(() => {
    setAuthRequired(!isAuthenticated);
  }, [isAuthenticated]);

  useEffect(() => {
    void studioApi
      .getStatus()
      .then((s) => setStatus(s))
      .catch(() => setStatus(null));
    void loadThreads('');
    void loadSkills();
  }, [loadThreads, loadSkills, isAuthenticated]);

  useEffect(() => {
    if (authRequired) return;
    const timer = window.setTimeout(() => void loadThreads(searchQuery), 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery, loadThreads, authRequired]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node | null)) {
        setModelPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages.length, streamingText, streamingThought]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      audioRef.current?.pause();
    },
    [],
  );

  const handleAddFiles = useCallback(async (files: File[]) => {
    setError(null);
    const remaining = Math.max(0, 10 - attachments.length);
    if (remaining === 0) {
      setError('You can attach up to 10 files per message.');
      return;
    }
    const chosen = files.slice(0, remaining);
    const placeholders: StudioAttachmentPayload[] = chosen.map((file) => ({
      id: `pending_${crypto.randomUUID().slice(0, 10)}`,
      name: file.name,
      mime_type: file.type || 'application/octet-stream',
      kind: file.type.startsWith('image/')
        ? 'image'
        : file.type.startsWith('video/')
          ? 'video'
          : file.type.startsWith('audio/')
            ? 'audio'
            : 'document',
      size_bytes: file.size,
      status: 'reading',
    }));
    setAttachments((cur) => [...cur, ...placeholders]);

    await Promise.all(
      chosen.map(async (file, idx) => {
        const placeholderId = placeholders[idx]!.id;
        const prepared = await prepareStudioAttachment(file);
        setAttachments((cur) =>
          cur.map((item) => (item.id === placeholderId ? prepared : item)),
        );
      }),
    );
  }, [attachments.length]);

  const handleRemoveAttachment = useCallback((id: string) => {
    setAttachments((cur) => {
      const target = cur.find((a) => a.id === id);
      if (target?.local_preview_url?.startsWith('blob:')) {
        URL.revokeObjectURL(target.local_preview_url);
      }
      return cur.filter((a) => a.id !== id);
    });
  }, []);

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  }, []);

  const startNewChat = useCallback(() => {
    stopGeneration();
    setActiveThreadId(null);
    setMessages([]);
    setDraft('');
    setStreamingText('');
    setStreamingThought('');
    setStreamingSources([]);
    setLiveToolStatus(null);
    setLiveToolTraces([]);
    setError(null);
    setEditingMsgId(null);
    setAttachments([]);
  }, [stopGeneration]);

  const selectThread = useCallback(
    async (threadId: string) => {
      stopGeneration();
      setError(null);
      setStreamingText('');
      setStreamingThought('');
      setStreamingSources([]);
      setEditingMsgId(null);
      try {
        const result = await studioApi.getThread(threadId);
        setActiveThreadId(result.thread.id);
        setMessages(result.messages);
        if (result.thread.model === 'fast' || result.thread.model === 'balanced' || result.thread.model === 'deep') {
          setModelTier(result.thread.model);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load chat.');
      }
    },
    [stopGeneration],
  );

  const applySkill = useCallback(
    (skill: StudioSkill, rawInput = '') => {
      setMode(skill.default_mode);
      setWebSearch(Boolean(skill.web_search));
      setModelTier(skill.deep_think ? 'deep' : 'balanced');
      setUseTools(skill.use_tools);
      const expanded = skill.prompt_template.includes('{{input}}')
        ? skill.prompt_template.replace('{{input}}', rawInput.trim())
        : rawInput.trim()
          ? `${skill.prompt_template}\n\n${rawInput.trim()}`
          : skill.prompt_template;
      setDraft(expanded);
    },
    [],
  );

  const sendMessage = useCallback(
    async (options?: {
      overrideText?: string;
      overrideMode?: StudioMode;
      overrideWebSearch?: boolean;
      overrideModelTier?: StudioModelTier;
      overrideAttachments?: StudioAttachmentPayload[];
      editFromMessageId?: string;
    }) => {
      let text = (options?.overrideText ?? draft).trim();
      const outgoingAttachments = options?.overrideAttachments ?? attachments;
      const readyAttachments = outgoingAttachments.filter((a) => a.status === 'ready');
      if ((!text && readyAttachments.length === 0) || streaming) return;

      let usedMode = options?.overrideMode ?? mode;
      let usedWebSearch = options?.overrideWebSearch ?? webSearch;
      let usedTier = options?.overrideModelTier ?? modelTier;

      // Auto-expand "/slug <input>" messages when submitted directly
      if (text.startsWith('/') && !options?.overrideText) {
        const match = /^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i.exec(text);
        if (match) {
          const slug = match[1]!.toLowerCase();
          const rest = (match[2] ?? '').trim();
          const skill = skills.find((s) => s.slug.toLowerCase() === slug);
          if (skill) {
            usedMode = skill.default_mode;
            usedWebSearch = Boolean(skill.web_search) || usedWebSearch;
            if (skill.deep_think) usedTier = 'deep';
            text = skill.prompt_template.includes('{{input}}')
              ? skill.prompt_template.replace('{{input}}', rest)
              : rest
                ? `${skill.prompt_template}\n\n${rest}`
                : skill.prompt_template;
            setMode(usedMode);
            setWebSearch(usedWebSearch);
            setModelTier(usedTier);
          }
        }
      }

      const editFrom = options?.editFromMessageId;

      setError(null);
      if (!options?.overrideText) setDraft('');
      if (!options?.overrideAttachments) {
        setAttachments([]);
      }
      setEditingMsgId(null);
      setStreaming(true);
      setStreamingText('');
      setStreamingThought('');
      setStreamingSources([]);
      setLiveToolStatus(null);
      setLiveToolTraces([]);

      if (editFrom) {
        setMessages((cur) => {
          const idx = cur.findIndex((m) => m.id === editFrom);
          return idx >= 0 ? cur.slice(0, idx) : cur;
        });
      }

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        await studioApi.streamChat(
          {
            thread_id: activeThreadId ?? undefined,
            message: text,
            model_tier: usedTier,
            mode: usedMode,
            web_search: usedWebSearch,
            url_context: urlContext,
            use_tools: useTools,
            edit_from_message_id: editFrom,
            attachments: readyAttachments,
          },
          {
            signal: controller.signal,
            onMeta: (meta) => {
              setActiveThreadId(meta.thread.id);
              setMessages((cur) => [...cur, meta.user_message]);
              setThreads((cur) => {
                const rest = cur.filter((t) => t.id !== meta.thread.id);
                return [meta.thread, ...rest];
              });
            },
            onDelta: (delta) => setStreamingText((cur) => cur + delta),
            onThought: (delta) => setStreamingThought((cur) => cur + delta),
            onSources: (sources) => setStreamingSources(sources),
            onTool: (ev) => {
              if (ev.status === 'calling') {
                setLiveToolStatus(ev.name ? `Using ${ev.name}…` : 'Running tool…');
              } else if (ev.trace) {
                setLiveToolTraces((cur) => [...cur, ev.trace!]);
                setLiveToolStatus(null);
              }
            },
            onDone: (done) => {
              setMessages((cur) => [...cur, done.assistant_message]);
              setStreamingText('');
              setStreamingThought('');
              setStreamingSources([]);
              setLiveToolStatus(null);
              setLiveToolTraces([]);
              setThreads((cur) => {
                const rest = cur.filter((t) => t.id !== done.thread.id);
                return [done.thread, ...rest];
              });
            },
            onError: (err) => {
              setError(err.message);
            },
          },
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to send message.');
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setLiveToolStatus(null);
        setStreaming(false);
      }
    },
    [activeThreadId, attachments, draft, modelTier, mode, skills, streaming, urlContext, useTools, webSearch],
  );

  async function handleCopyMessage(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1600);
    } catch {
      setError('Clipboard access is unavailable.');
    }
  }

  async function handleSpeakMessage(id: string, content: string) {
    if (speakingId === id) {
      audioRef.current?.pause();
      audioRef.current = null;
      setSpeakingId(null);
      return;
    }
    audioRef.current?.pause();
    setSpeakingId(null);
    setTtsLoadingId(id);
    try {
      const res = await studioApi.synthesizeSpeech(content, 'Kore');
      const audio = playWavBase64(res.audio_base64, res.mime_type);
      audioRef.current = audio;
      setSpeakingId(id);
      audio.addEventListener('ended', () => setSpeakingId((c) => (c === id ? null : c)), {
        once: true,
      });
      await audio.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to play audio.');
      setSpeakingId(null);
    } finally {
      setTtsLoadingId(null);
    }
  }

  function handleExportMarkdown() {
    if (messages.length === 0) return;
    const active = threads.find((t) => t.id === activeThreadId);
    const lines: string[] = [`# ${active?.title ?? 'TEJAURA Chat'}`, ''];
    for (const msg of messages) {
      lines.push(`## ${msg.role === 'user' ? 'You' : 'TEJAURA'}`, '', msg.content, '');
      if (msg.sources && msg.sources.length > 0) {
        lines.push('Sources:');
        for (const s of msg.sources) lines.push(`- ${s.title || s.url}: ${s.url}`);
        lines.push('');
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(active?.title ?? 'tejaura-chat').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleRegenerate(assistantIndex: number) {
    const prevUser = [...messages.slice(0, assistantIndex)].reverse().find((m) => m.role === 'user');
    if (!prevUser) return;
    void sendMessage({
      overrideText: prevUser.content,
      editFromMessageId: prevUser.id,
      overrideAttachments: [],
    });
  }

  async function handleSaveToMemory(msg: StudioMessage) {
    const snippet = msg.content.replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!snippet) return;
    try {
      await studioApi.addMemory(snippet, 'fact');
      setSavedMemoryMsgId(msg.id);
      window.setTimeout(() => setSavedMemoryMsgId((c) => (c === msg.id ? null : c)), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save to memory.');
    }
  }

  async function handleFeedback(msg: StudioMessage, rating: 1 | -1) {
    if (!msg.trace_id) return;
    try {
      await studioApi.submitFeedback(msg.trace_id, rating);
      setMessages((cur) => cur.map((m) => (m.id === msg.id ? { ...m, rating } : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save feedback.');
    }
  }

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const activeModelOption =
    MODEL_OPTIONS.find((m) => m.tier === modelTier) ?? MODEL_OPTIONS[1]!;
  const isEmpty = messages.length === 0 && !streaming;

  return (
    <div
      className="flex min-h-screen bg-[#0d0f11] text-ivory font-sans"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setWindowDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setWindowDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current = 0;
        setWindowDragging(false);
        const dropped = Array.from(e.dataTransfer.files);
        if (dropped.length > 0) void handleAddFiles(dropped);
      }}
    >
      {/* Full-window drag & drop overlay */}
      {windowDragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-[#0d0f11]/85 backdrop-blur-sm"
        >
          <div className="rounded-3xl border border-dashed border-jade bg-[#15181c] px-10 py-8 text-center">
            <ImageIcon className="mx-auto h-10 w-10 text-jade" aria-hidden="true" />
            <p className="mt-3 text-lg font-semibold text-ivory">Drop photos, videos, PDFs, audio or files</p>
            <p className="mt-1 text-sm text-ink-soft">Gemini will analyze them right in this chat</p>
          </div>
        </div>
      )}

      {/* Left ChatGPT/Gemini History Sidebar */}
      <StudioSidebar
        threads={threads}
        activeThreadId={activeThreadId}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onNewChat={startNewChat}
        onSelectThread={(id) => void selectThread(id)}
        onRenameThread={async (id, title) => {
          try {
            const updated = await studioApi.renameThread(id, title);
            setThreads((cur) => cur.map((t) => (t.id === id ? updated : t)));
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to rename chat.');
          }
        }}
        onDeleteThread={async (id) => {
          try {
            await studioApi.deleteThread(id);
            setThreads((cur) => cur.filter((t) => t.id !== id));
            if (activeThreadId === id) startNewChat();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to delete chat.');
          }
        }}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onOpenHub={(tab) => setHubTab(tab)}
        onOpenConsole={onOpenConsole}
      />

      {/* Main Chat Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Minimal 3-Zone Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-line/70 bg-[#0d0f11]/90 px-3 backdrop-blur-md sm:px-5">
          {/* Left: Mobile menu + Model Picker */}
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open chat history"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-soft hover:bg-surface hover:text-ivory md:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <div className="relative" ref={modelMenuRef}>
              <button
                type="button"
                onClick={() => setModelPickerOpen((o) => !o)}
                aria-expanded={modelPickerOpen}
                className="inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-xl px-2.5 text-sm font-semibold text-ivory transition-colors hover:bg-[#171b1f]"
              >
                {modelTier === 'fast' ? (
                  <Zap className="h-4 w-4 text-jade" aria-hidden="true" />
                ) : modelTier === 'deep' ? (
                  <Brain className="h-4 w-4 text-amber" aria-hidden="true" />
                ) : null}
                <span>TEJAURA {activeModelOption.label}</span>
                <ChevronDown className="h-3.5 w-3.5 text-quiet" aria-hidden="true" />
              </button>

              {modelPickerOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full z-40 mt-1.5 w-64 overflow-hidden rounded-2xl border border-line-strong bg-[#1a1e23] p-1.5 shadow-2xl"
                >
                  {MODEL_OPTIONS.map((opt) => (
                    <button
                      key={opt.tier}
                      type="button"
                      role="menuitemradio"
                      aria-checked={opt.tier === modelTier}
                      onClick={() => {
                        setModelTier(opt.tier);
                        setModelPickerOpen(false);
                      }}
                      className={`flex w-full items-start justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition-colors ${
                        opt.tier === modelTier ? 'bg-jade/15' : 'hover:bg-[#252a31]'
                      }`}
                    >
                      <div>
                        <p className="text-sm font-semibold text-ivory">{opt.label}</p>
                        <p className="text-xs text-quiet">{opt.subtitle}</p>
                      </div>
                      {opt.tier === modelTier && (
                        <Check className="mt-1 h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Center: Quiet active title */}
          <p className="hidden min-w-0 truncate text-xs font-medium text-ink-soft lg:block">
            {activeThread?.title ?? ''}
          </p>

          {/* Right: Quick actions */}
          <div className="flex shrink-0 items-center gap-1.5">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleExportMarkdown}
                aria-label="Export chat as Markdown"
                title="Download chat (.md)"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-[#171b1f] hover:text-ivory"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={startNewChat}
              aria-label="New chat"
              title="New chat"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-soft transition-colors hover:bg-[#171b1f] hover:text-ivory"
            >
              <SquarePen className="h-4 w-4" aria-hidden="true" />
            </button>
            {authRequired && onSignIn && (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-jade px-3 text-xs font-semibold text-void transition-colors hover:bg-jade-bright"
              >
                <span>Sign in</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenConsole}
              className="hidden h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line px-3 text-xs font-medium text-ink-soft transition-colors hover:border-line-strong hover:text-ivory sm:inline-flex"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
              <span>Console</span>
            </button>
          </div>
        </header>

        {/* Owner sign-in required note */}
        {authRequired && (
          <div className="flex flex-wrap items-center justify-center gap-3 border-b border-jade/25 bg-jade/10 px-4 py-2 text-center text-xs text-ivory">
            <span>Owner authentication is required to read private threads, memories, or send messages.</span>
            {onSignIn && (
              <button
                type="button"
                onClick={onSignIn}
                className="rounded-md bg-jade px-2.5 py-1 text-xs font-semibold text-void hover:bg-jade-bright"
              >
                Owner Sign In
              </button>
            )}
          </div>
        )}

        {/* Key missing gentle note */}
        {status && !status.configured && (
          <div className="border-b border-amber/30 bg-amber/10 px-4 py-2 text-center text-xs text-amber">
            Gemini API key is not set yet. Open <strong>Settings &gt; Secrets</strong> and add{' '}
            <code className="font-mono">GEMINI_API_KEY</code> to enable live answers.
          </div>
        )}

        {/* Inline error banner */}
        {error && (
          <div className="mx-auto mt-3 w-full max-w-3xl px-4">
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-xl border border-rust/45 bg-rust/10 px-4 py-3 text-xs text-ivory"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="shrink-0 text-rust hover:text-ivory"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Main Content Area */}
        {isEmpty ? (
          <main className="flex flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6">
            <div className="w-full max-w-[740px]">
              <h1 className="text-center text-balance font-sans text-3xl font-semibold tracking-[-0.03em] text-ivory sm:text-[2.5rem]">
                What can I help with?
              </h1>
              <p className="mt-2.5 text-center text-sm text-ink-soft">
                Chat, share photos, videos, audio or PDFs, search the web, and preview code live.
              </p>

              <div className="mt-7">
                <StudioComposer
                  value={draft}
                  onChange={setDraft}
                  onSend={() => void sendMessage()}
                  onStop={stopGeneration}
                  streaming={streaming}
                  disabled={false}
                  attachments={attachments}
                  onAddFiles={(files) => void handleAddFiles(files)}
                  onRemoveAttachment={handleRemoveAttachment}
                  onPreviewAttachment={(att) =>
                    setLightboxItem({
                      name: att.name,
                      kind: att.kind,
                      url: att.local_preview_url ?? att.preview_data_url,
                      mime_type: att.mime_type,
                    })
                  }
                  webSearch={webSearch}
                  onToggleWebSearch={() => setWebSearch((w) => !w)}
                  urlContext={urlContext}
                  onToggleUrlContext={() => setUrlContext((u) => !u)}
                  modelTier={modelTier}
                  onSelectModelTier={setModelTier}
                  mode={mode}
                  onSelectMode={setMode}
                  skills={skills}
                  useTools={useTools}
                  onToggleUseTools={() => setUseTools((t) => !t)}
                  onSelectSkill={(skill) => applySkill(skill)}
                  onError={(msg) => setError(msg)}
                />
              </div>

              <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {STARTER_PROMPTS.map((starter) => (
                  <button
                    key={starter.title}
                    type="button"
                    onClick={() => {
                      if (starter.openHub) {
                        setHubTab(starter.openHub);
                        return;
                      }
                      setMode(starter.mode);
                      if (starter.webSearch) setWebSearch(true);
                      if (starter.deepThink) setModelTier('deep');
                      void sendMessage({
                        overrideText: starter.prompt,
                        overrideMode: starter.mode,
                        overrideWebSearch: Boolean(starter.webSearch),
                        overrideModelTier: starter.deepThink ? 'deep' : modelTier,
                      });
                    }}
                    className="rounded-xl border border-line bg-[#13161a] px-4 py-3 text-left transition-colors hover:border-line-strong hover:bg-[#181c21]"
                  >
                    <p className="text-sm font-medium text-ivory">{starter.title}</p>
                    <p className="mt-0.5 text-xs text-quiet">{starter.subtitle}</p>
                  </button>
                ))}
              </div>
            </div>
          </main>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <main className="tejaura-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-6">
              <div className="mx-auto w-full max-w-[780px] space-y-8">
                {messages.map((msg, idx) => {
                  if (msg.role === 'user') {
                    const isEditing = editingMsgId === msg.id;
                    return (
                      <div key={msg.id} className="group flex flex-col items-end">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mb-2 flex max-w-[85%] flex-wrap justify-end gap-2">
                            {msg.attachments.map((att) => (
                              <button
                                key={att.id}
                                type="button"
                                onClick={() =>
                                  setLightboxItem({
                                    name: att.name,
                                    kind: att.kind,
                                    url: att.preview_data_url,
                                    mime_type: att.mime_type,
                                  })
                                }
                                className="flex max-w-[240px] items-center gap-2 rounded-xl border border-line-strong bg-[#191d22] p-1.5 pr-3 text-left transition-colors hover:border-jade/50"
                              >
                                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#0d0f11]">
                                  {att.kind === 'image' && att.preview_data_url ? (
                                    <img
                                      src={att.preview_data_url}
                                      alt={att.name}
                                      referrerPolicy="no-referrer"
                                      className="h-full w-full object-cover"
                                    />
                                  ) : att.kind === 'video' ? (
                                    <FileVideo className="h-5 w-5 text-jade" aria-hidden="true" />
                                  ) : att.kind === 'audio' ? (
                                    <FileAudio className="h-5 w-5 text-amber" aria-hidden="true" />
                                  ) : (
                                    <FileText className="h-5 w-5 text-ink-soft" aria-hidden="true" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-medium text-ivory">
                                    {att.name}
                                  </p>
                                  <p className="font-mono text-[10px] tabular-nums text-quiet">
                                    {att.kind} · {Math.max(1, Math.round(att.size_bytes / 1024))} KB
                                  </p>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}

                        {isEditing ? (
                          <div className="w-full max-w-[85%] rounded-2xl border border-jade/50 bg-[#171b20] p-3">
                            <textarea
                              value={editMsgDraft}
                              onChange={(e) => setEditMsgDraft(e.target.value)}
                              rows={3}
                              className="w-full resize-none bg-transparent text-[15px] leading-6 text-ivory focus:outline-none"
                            />
                            <div className="mt-2 flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingMsgId(null)}
                                className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-soft hover:bg-surface-2 hover:text-ivory"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void sendMessage({
                                    overrideText: editMsgDraft,
                                    editFromMessageId: msg.id,
                                    overrideAttachments: [],
                                  })
                                }
                                className="rounded-lg bg-ivory px-3 py-1.5 text-xs font-semibold text-[#0d0f11] hover:bg-white"
                              >
                                Save &amp; Send
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="max-w-[85%] rounded-2xl bg-[#1b2026] px-4 py-3 text-[15px] leading-7 text-ivory">
                              <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditMsgDraft(msg.content);
                              }}
                              aria-label="Edit message"
                              className="mt-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-quiet opacity-0 transition-opacity hover:bg-[#171b1f] hover:text-ivory group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                              Edit
                            </button>
                          </>
                        )}
                      </div>
                    );
                  }

                  const isLastAssistant = idx === messages.length - 1;
                  return (
                    <article key={msg.id} className="group space-y-2">
                      {msg.tool_traces && msg.tool_traces.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pb-0.5">
                          {msg.tool_traces.map((trace, tIdx) => (
                            <span
                              key={`${trace.name}_${tIdx}`}
                              title={trace.result_preview}
                              className="inline-flex max-w-[320px] items-center gap-1.5 rounded-lg border border-line bg-[#14181c] px-2 py-1 text-[11px] text-ink-soft"
                            >
                              <Wrench className="h-3 w-3 shrink-0 text-jade" aria-hidden="true" />
                              <span className="font-mono text-ivory">{trace.name}</span>
                              {trace.result_preview && (
                                <span className="truncate text-quiet">{trace.result_preview}</span>
                              )}
                              <span className="shrink-0 font-mono text-[10px] tabular-nums text-quiet">
                                {trace.duration_ms}ms
                              </span>
                            </span>
                          ))}
                        </div>
                      )}

                      {msg.thought_summary && (
                        <details className="rounded-xl border border-line bg-[#13161a] px-4 py-2.5 text-xs text-ink-soft">
                          <summary className="cursor-pointer list-none font-medium text-amber marker:hidden">
                            Thought process
                          </summary>
                          <p className="mt-2 whitespace-pre-wrap leading-6 text-ink-soft">
                            {msg.thought_summary}
                          </p>
                        </details>
                      )}

                      <StudioMessageContent
                        content={msg.content}
                        onOpenCanvas={(artifact) => setCanvasArtifact(artifact)}
                      />

                      {msg.sources && msg.sources.length > 0 && (
                        <div className="pt-2">
                          <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-quiet">
                            <Globe className="h-3 w-3" aria-hidden="true" />
                            Sources
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {msg.sources.map((src) => (
                              <a
                                key={src.url}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-line bg-[#14181c] px-2.5 py-1.5 text-xs text-ink-soft transition-colors hover:border-jade/50 hover:text-ivory"
                              >
                                <span className="truncate">{src.title || formatDomain(src.url)}</span>
                                <ExternalLink className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Assistant action bar */}
                      <div
                        className={`flex items-center gap-1 pt-1 transition-opacity ${
                          isLastAssistant
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(msg.id, msg.content)}
                          aria-label="Copy reply"
                          title="Copy"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-quiet hover:bg-[#171b1f] hover:text-ivory"
                        >
                          {copiedId === msg.id ? (
                            <Check className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSpeakMessage(msg.id, msg.content)}
                          disabled={ttsLoadingId === msg.id}
                          aria-label={speakingId === msg.id ? 'Stop reading aloud' : 'Read aloud'}
                          title={speakingId === msg.id ? 'Stop audio' : 'Read aloud'}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-quiet hover:bg-[#171b1f] hover:text-ivory disabled:opacity-50"
                        >
                          {ttsLoadingId === msg.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-jade" aria-hidden="true" />
                          ) : speakingId === msg.id ? (
                            <VolumeX className="h-3.5 w-3.5 text-rust" aria-hidden="true" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRegenerate(idx)}
                          disabled={streaming}
                          aria-label="Regenerate response"
                          title="Regenerate"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-quiet hover:bg-[#171b1f] hover:text-ivory disabled:opacity-40"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveToMemory(msg)}
                          aria-label="Save to Memory Vault"
                          title="Save to Memory Vault"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-quiet hover:bg-[#171b1f] hover:text-ivory"
                        >
                          {savedMemoryMsgId === msg.id ? (
                            <Check className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                          ) : (
                            <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        {msg.trace_id && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleFeedback(msg, 1)}
                              aria-label="Helpful response"
                              aria-pressed={msg.rating === 1}
                              title="Helpful"
                              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[#171b1f] ${
                                msg.rating === 1 ? 'text-jade' : 'text-quiet hover:text-ivory'
                              }`}
                            >
                              <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleFeedback(msg, -1)}
                              aria-label="Needs improvement"
                              aria-pressed={msg.rating === -1}
                              title="Not helpful"
                              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[#171b1f] ${
                                msg.rating === -1 ? 'text-rust' : 'text-quiet hover:text-ivory'
                              }`}
                            >
                              <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </>
                        )}
                        {typeof msg.latency_ms === 'number' && msg.latency_ms > 0 && (
                          <span className="ml-2 font-mono text-[11px] tabular-nums text-quiet">
                            {(msg.latency_ms / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>
                    </article>
                  );
                })}

                {/* Live streaming assistant turn */}
                {streaming && (
                  <article className="space-y-2">
                    {(liveToolTraces.length > 0 || liveToolStatus) && (
                      <div className="flex flex-wrap gap-1.5 pb-0.5">
                        {liveToolTraces.map((trace, tIdx) => (
                          <span
                            key={`live_${trace.name}_${tIdx}`}
                            className="inline-flex max-w-[320px] items-center gap-1.5 rounded-lg border border-line bg-[#14181c] px-2 py-1 text-[11px] text-ink-soft"
                          >
                            <Wrench className="h-3 w-3 shrink-0 text-jade" aria-hidden="true" />
                            <span className="font-mono text-ivory">{trace.name}</span>
                            {trace.result_preview && (
                              <span className="truncate text-quiet">{trace.result_preview}</span>
                            )}
                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-quiet">
                              {trace.duration_ms}ms
                            </span>
                          </span>
                        ))}
                        {liveToolStatus && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-jade/35 bg-jade/10 px-2 py-1 text-[11px] text-ivory">
                            <Loader2 className="h-3 w-3 animate-spin text-jade" aria-hidden="true" />
                            <span>{liveToolStatus}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {streamingThought && (
                      <details open className="rounded-xl border border-line bg-[#13161a] px-4 py-2.5 text-xs text-ink-soft">
                        <summary className="cursor-pointer list-none font-medium text-amber marker:hidden">
                          Thinking…
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap leading-6">{streamingThought}</p>
                      </details>
                    )}

                    {streamingText ? (
                      <StudioMessageContent
                        content={streamingText}
                        onOpenCanvas={(artifact) => setCanvasArtifact(artifact)}
                      />
                    ) : (
                      <div className="flex items-center gap-2 py-2 text-sm text-ink-soft">
                        <Loader2 className="h-4 w-4 animate-spin text-jade" aria-hidden="true" />
                        <span>{liveToolStatus ?? 'Thinking…'}</span>
                      </div>
                    )}

                    {streamingSources.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-2">
                        {streamingSources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-line bg-[#14181c] px-2.5 py-1 text-xs text-ink-soft hover:text-ivory"
                          >
                            <span className="truncate">{src.title || formatDomain(src.url)}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </article>
                )}

                <div ref={bottomRef} />
              </div>
            </main>

            {/* Sticky Bottom Composer */}
            <div className="shrink-0 bg-gradient-to-t from-[#0d0f11] via-[#0d0f11] to-transparent px-4 pt-2 pb-[max(0.9rem,env(safe-area-inset-bottom))] sm:px-6">
              <div className="mx-auto w-full max-w-[780px]">
                <StudioComposer
                  value={draft}
                  onChange={setDraft}
                  onSend={() => void sendMessage()}
                  onStop={stopGeneration}
                  streaming={streaming}
                  disabled={false}
                  attachments={attachments}
                  onAddFiles={(files) => void handleAddFiles(files)}
                  onRemoveAttachment={handleRemoveAttachment}
                  onPreviewAttachment={(att) =>
                    setLightboxItem({
                      name: att.name,
                      kind: att.kind,
                      url: att.local_preview_url ?? att.preview_data_url,
                      mime_type: att.mime_type,
                    })
                  }
                  webSearch={webSearch}
                  onToggleWebSearch={() => setWebSearch((w) => !w)}
                  urlContext={urlContext}
                  onToggleUrlContext={() => setUrlContext((u) => !u)}
                  modelTier={modelTier}
                  onSelectModelTier={setModelTier}
                  mode={mode}
                  onSelectMode={setMode}
                  skills={skills}
                  useTools={useTools}
                  onToggleUseTools={() => setUseTools((t) => !t)}
                  onSelectSkill={(skill) => applySkill(skill)}
                  onError={(msg) => setError(msg)}
                  placeholder="Reply to TEJAURA, type / for skills, or click + to add files"
                />
                <p className="mt-2 text-center text-[11px] text-quiet">
                  TEJAURA can make mistakes. Double-check important info.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Interactive Split-Pane Live Canvas */}
      {canvasArtifact && (
        <CanvasDrawer
          artifact={canvasArtifact}
          onChangeCode={(code) => setCanvasArtifact((cur) => (cur ? { ...cur, code } : null))}
          onClose={() => setCanvasArtifact(null)}
        />
      )}

      {/* OpenJarvis Hub Modal */}
      {hubTab && (
        <JarvisHubModal
          initialTab={hubTab}
          onClose={() => setHubTab(null)}
          onUseSkill={(skill) => {
            applySkill(skill);
            setHubTab(null);
          }}
          onSkillsChanged={() => void loadSkills()}
        />
      )}

      {/* Media Lightbox */}
      {lightboxItem && (
        <AttachmentLightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
      )}
    </div>
  );
}
