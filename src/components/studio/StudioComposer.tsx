import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Brain,
  Camera,
  ChevronDown,
  FileAudio,
  FileText,
  FileVideo,
  Globe,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mic,
  Plus,
  Square,
  Wrench,
  X,
} from 'lucide-react';
import {
  STUDIO_MODES,
  studioApi,
  type StudioAttachmentPayload,
  type StudioMode,
  type StudioModelTier,
  type StudioSkill,
} from '../../api/studioClient.ts';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

export function StudioComposer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  disabled,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  onPreviewAttachment,
  webSearch,
  onToggleWebSearch,
  urlContext,
  onToggleUrlContext,
  modelTier,
  onSelectModelTier,
  mode,
  onSelectMode,
  skills = [],
  useTools = true,
  onToggleUseTools,
  onSelectSkill,
  onError,
  placeholder = 'Ask anything, type / for skills, or click + to add files',
}: {
  value: string;
  onChange: (next: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  disabled: boolean;
  attachments: StudioAttachmentPayload[];
  onAddFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onPreviewAttachment: (att: StudioAttachmentPayload) => void;
  webSearch: boolean;
  onToggleWebSearch: () => void;
  urlContext: boolean;
  onToggleUrlContext: () => void;
  modelTier: StudioModelTier;
  onSelectModelTier: (tier: StudioModelTier) => void;
  mode: StudioMode;
  onSelectMode: (mode: StudioMode) => void;
  skills?: StudioSkill[];
  useTools?: boolean;
  onToggleUseTools?: () => void;
  onSelectSkill?: (skill: StudioSkill) => void;
  onError: (message: string) => void;
  placeholder?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const docsInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const modeRef = useRef<HTMLDivElement | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxHeight = Math.min(260, Math.round(window.innerHeight * 0.32));
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`;
  }, [value]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (menuRef.current && target && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (modeRef.current && target && !modeRef.current.contains(target)) {
        setModeOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(
    () => () => {
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const hasReading = attachments.some((a) => a.status === 'reading');
  const readyCount = attachments.filter((a) => a.status === 'ready').length;
  const canSend =
    (value.trim().length > 0 || readyCount > 0) && !hasReading && !disabled && !streaming;

  const isSlashQuery =
    value.startsWith('/') && !value.includes(' ') && !value.includes('\n') && skills.length > 0;
  const slashQuery = isSlashQuery ? value.slice(1).toLowerCase() : '';
  const matchingSkills = isSlashQuery
    ? skills.filter(
        (s) =>
          s.slug.toLowerCase().includes(slashQuery) ||
          s.name.toLowerCase().includes(slashQuery) ||
          s.description.toLowerCase().includes(slashQuery),
      )
    : [];
  const showSlashMenu = isSlashQuery && matchingSkills.length > 0;
  const safeSlashIndex = matchingSkills.length > 0 ? Math.min(slashIndex, matchingSkills.length - 1) : 0;

  function applySlashSkill(skill: StudioSkill) {
    if (onSelectSkill) {
      onSelectSkill(skill);
    } else {
      onChange(`/${skill.slug} `);
    }
    setSlashIndex(0);
    textareaRef.current?.focus();
  }

  function triggerFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    onAddFiles(Array.from(files));
  }

  async function toggleVoiceInput() {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (blob.size === 0) return;
        setTranscribing(true);
        void blobToBase64(blob)
          .then((base64) => studioApi.transcribeAudio(base64, blob.type || 'audio/webm'))
          .then((text) => {
            onChange(value.trim() ? `${value.trim()} ${text}` : text);
            textareaRef.current?.focus();
          })
          .catch((err: unknown) => {
            onError(err instanceof Error ? err.message : 'Unable to transcribe audio.');
          })
          .finally(() => setTranscribing(false));
      };
      recorder.start();
      setRecording(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Microphone permission was denied.');
    }
  }

  const activeMode = STUDIO_MODES.find((m) => m.id === mode) ?? STUDIO_MODES[0]!;
  const deepThinkActive = modelTier === 'deep';

  return (
    <div className="relative rounded-[1.5rem] border border-line-strong bg-[#15181c] shadow-[0_12px_40px_rgba(0,0,0,0.32)] transition-colors focus-within:border-jade/55">
      {/* Hidden specialized pickers */}
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="sr-only"
        onChange={(e) => {
          triggerFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          triggerFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={docsInputRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.tsv,.json,.xml,.yaml,.yml,.sql,.py,.js,.jsx,.ts,.tsx,.html,.css,.java,.c,.cpp,.go,.rs,.sh,application/pdf,text/*"
        className="sr-only"
        onChange={(e) => {
          triggerFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus"
        className="sr-only"
        onChange={(e) => {
          triggerFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Attachment preview strip */}
      {attachments.length > 0 && (
        <div
          aria-label="Attached files"
          className="flex flex-wrap gap-2 border-b border-line px-4 pt-3 pb-2.5"
        >
          {attachments.map((att) => {
            const thumb = att.local_preview_url ?? att.preview_data_url;
            return (
              <div
                key={att.id}
                className={`group flex max-w-[240px] items-center gap-2 rounded-xl border p-1.5 pr-2 text-xs transition-colors ${
                  att.status === 'error'
                    ? 'border-rust/50 bg-rust/10 text-rust'
                    : 'border-line-strong bg-[#1c2026] text-ivory hover:border-jade/40'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onPreviewAttachment(att)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-[#0d0f11]"
                  title={`Preview ${att.name}`}
                >
                  {att.status === 'reading' ? (
                    <Loader2 className="h-4 w-4 animate-spin text-jade" aria-hidden="true" />
                  ) : att.kind === 'image' && thumb ? (
                    <img
                      src={thumb}
                      alt={att.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : att.kind === 'video' ? (
                    <FileVideo className="h-4 w-4 text-jade" aria-hidden="true" />
                  ) : att.kind === 'audio' ? (
                    <FileAudio className="h-4 w-4 text-amber" aria-hidden="true" />
                  ) : (
                    <FileText className="h-4 w-4 text-ink-soft" aria-hidden="true" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium leading-tight">{att.name}</p>
                  <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-quiet">
                    {att.status === 'reading'
                      ? 'Preparing…'
                      : att.status === 'error'
                        ? att.error ?? 'Error'
                        : `${att.kind} · ${formatBytes(att.size_bytes)}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-quiet hover:bg-surface-2 hover:text-ivory"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Slash Command Skills Palette */}
      {showSlashMenu && (
        <div
          role="listbox"
          aria-label="Slash skills"
          className="absolute bottom-full left-0 right-0 z-40 mb-2 overflow-hidden rounded-2xl border border-line-strong bg-[#1a1e23] p-1.5 shadow-2xl"
        >
          <p className="px-3 py-1.5 text-[11px] font-medium text-quiet">
            Skills &amp; /commands — pick one or keep typing
          </p>
          <div className="max-h-60 overflow-y-auto tejaura-scroll">
            {matchingSkills.map((skill, idx) => {
              const active = idx === safeSlashIndex;
              return (
                <button
                  key={skill.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setSlashIndex(idx)}
                  onClick={() => applySlashSkill(skill)}
                  className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                    active ? 'bg-jade/15 text-ivory' : 'text-ink-soft hover:bg-[#252a31] hover:text-ivory'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ivory">
                      <span className="font-mono text-jade">/{skill.slug}</span>
                      <span className="ml-2 text-xs font-normal text-ink-soft">{skill.name}</span>
                    </p>
                    <p className="truncate text-xs text-quiet">{skill.description}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 pt-0.5 text-[10px] font-medium text-quiet">
                    {skill.web_search && <span>web</span>}
                    {skill.deep_think && <span>think</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Textarea */}
      <label htmlFor="studio-composer-input" className="sr-only">
        Message TEJAURA
      </label>
      <textarea
        ref={textareaRef}
        id="studio-composer-input"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setSlashIndex(0);
        }}
        onPaste={(e) => {
          const files = e.clipboardData?.files;
          if (files && files.length > 0) {
            onAddFiles(Array.from(files));
          }
        }}
        onKeyDown={(e) => {
          if (showSlashMenu) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSlashIndex((i) => (i + 1) % matchingSkills.length);
              return;
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSlashIndex((i) => (i - 1 + matchingSkills.length) % matchingSkills.length);
              return;
            }
            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing)) {
              e.preventDefault();
              const picked = matchingSkills[safeSlashIndex];
              if (picked) applySlashSkill(picked);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              onChange('');
              return;
            }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (canSend) onSend();
          }
        }}
        rows={1}
        disabled={disabled}
        placeholder={placeholder}
        className="tejaura-scroll block max-h-[32vh] min-h-[54px] w-full resize-none bg-transparent px-4 pt-4 pb-2 text-[15px] leading-6 text-ivory placeholder:text-quiet focus:outline-none disabled:opacity-50 sm:px-5"
      />

      {/* Bottom Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 sm:px-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* ChatGPT / Gemini "+" Attach & Tools Menu */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              disabled={disabled}
              aria-expanded={menuOpen}
              aria-label="Add photos, files, audio, or tools"
              title="Add photos, videos, PDFs, audio, or tools"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${
                menuOpen
                  ? 'border-jade bg-jade/20 text-ivory'
                  : 'border-line-strong bg-[#1e2228] text-ivory hover:border-jade/50 hover:bg-[#252a31]'
              }`}
            >
              <Plus
                className={`h-4 w-4 transition-transform ${menuOpen ? 'rotate-45' : ''}`}
                aria-hidden="true"
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute bottom-full left-0 z-40 mb-2 w-64 overflow-hidden rounded-2xl border border-line-strong bg-[#1a1e23] p-1.5 shadow-2xl"
              >
                <p className="px-3 py-1.5 text-[11px] font-medium text-quiet">Add to message</p>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    mediaInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                >
                  <ImageIcon className="h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
                  <span>Photos &amp; videos</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    cameraInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                >
                  <Camera className="h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
                  <span>Take a photo</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    docsInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                >
                  <FileText className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
                  <span>PDF, Docs &amp; code files</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    audioInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                >
                  <FileAudio className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
                  <span>Audio recording</span>
                </button>

                <div className="my-1.5 border-t border-line" />
                <p className="px-3 py-1.5 text-[11px] font-medium text-quiet">Tools</p>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={webSearch}
                  onClick={() => {
                    onToggleWebSearch();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                >
                  <span className="flex items-center gap-3">
                    <Globe className="h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
                    <span>Web search</span>
                  </span>
                  <span className="text-[11px] font-medium text-jade">
                    {webSearch ? 'On' : 'Off'}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={deepThinkActive}
                  onClick={() => {
                    onSelectModelTier(deepThinkActive ? 'balanced' : 'deep');
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                >
                  <span className="flex items-center gap-3">
                    <Brain className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
                    <span>Deep think</span>
                  </span>
                  <span className="text-[11px] font-medium text-amber">
                    {deepThinkActive ? 'On' : 'Off'}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={urlContext}
                  onClick={() => {
                    onToggleUrlContext();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                >
                  <span className="flex items-center gap-3">
                    <Link2 className="h-4 w-4 shrink-0 text-ink-soft" aria-hidden="true" />
                    <span>Read pasted links</span>
                  </span>
                  <span className="text-[11px] font-medium text-jade">
                    {urlContext ? 'On' : 'Auto'}
                  </span>
                </button>
                {onToggleUseTools && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={useTools}
                    onClick={() => {
                      onToggleUseTools();
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm text-ivory transition-colors hover:bg-[#252a31]"
                  >
                    <span className="flex items-center gap-3">
                      <Wrench className="h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
                      <span>Agent tools (math, memory, notes)</span>
                    </span>
                    <span className="text-[11px] font-medium text-jade">
                      {useTools ? 'On' : 'Off'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Interactive capability toggles */}
          <button
            type="button"
            onClick={onToggleWebSearch}
            aria-pressed={webSearch}
            className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors ${
              webSearch
                ? 'border-jade/55 bg-jade/15 text-ivory'
                : 'border-transparent bg-transparent text-ink-soft hover:bg-[#1e2228] hover:text-ivory'
            }`}
          >
            <Globe className={`h-3.5 w-3.5 ${webSearch ? 'text-jade' : ''}`} aria-hidden="true" />
            <span>Search</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectModelTier(deepThinkActive ? 'balanced' : 'deep')}
            aria-pressed={deepThinkActive}
            className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors ${
              deepThinkActive
                ? 'border-amber/55 bg-amber/15 text-ivory'
                : 'border-transparent bg-transparent text-ink-soft hover:bg-[#1e2228] hover:text-ivory'
            }`}
          >
            <Brain
              className={`h-3.5 w-3.5 ${deepThinkActive ? 'text-amber' : ''}`}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Think</span>
          </button>

          {onToggleUseTools && (
            <button
              type="button"
              onClick={onToggleUseTools}
              aria-pressed={useTools}
              title="Enable calculator, clock, Memory Vault & Notes tools"
              className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors ${
                useTools
                  ? 'border-jade/45 bg-jade/12 text-ivory'
                  : 'border-transparent bg-transparent text-ink-soft hover:bg-[#1e2228] hover:text-ivory'
              }`}
            >
              <Wrench
                className={`h-3.5 w-3.5 ${useTools ? 'text-jade' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Tools</span>
            </button>
          )}

          {/* Quick Mode / Persona dropdown */}
          <div className="relative" ref={modeRef}>
            <button
              type="button"
              onClick={() => setModeOpen((o) => !o)}
              aria-expanded={modeOpen}
              className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-3 text-xs font-medium text-ink-soft transition-colors hover:bg-[#1e2228] hover:text-ivory"
            >
              <span>{activeMode.label}</span>
              <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
            </button>
            {modeOpen && (
              <div
                role="menu"
                className="absolute bottom-full left-0 z-40 mb-2 w-56 overflow-hidden rounded-2xl border border-line-strong bg-[#1a1e23] p-1.5 shadow-2xl"
              >
                {STUDIO_MODES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={item.id === mode}
                    onClick={() => {
                      onSelectMode(item.id);
                      setModeOpen(false);
                    }}
                    className={`flex w-full flex-col rounded-xl px-3 py-2 text-left transition-colors ${
                      item.id === mode ? 'bg-jade/15 text-ivory' : 'text-ink-soft hover:bg-[#252a31] hover:text-ivory'
                    }`}
                  >
                    <span className="text-xs font-semibold text-ivory">{item.label}</span>
                    <span className="text-[11px] text-quiet">{item.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Mic & Send/Stop */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void toggleVoiceInput()}
            disabled={transcribing}
            aria-label={recording ? 'Stop voice recording' : 'Voice input'}
            title={recording ? 'Stop & transcribe' : 'Speak with Gemini voice input'}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors disabled:opacity-50 ${
              recording
                ? 'bg-rust text-ivory'
                : 'text-ink-soft hover:bg-[#1e2228] hover:text-ivory'
            }`}
          >
            {transcribing ? (
              <Loader2 className="h-4 w-4 animate-spin text-jade" aria-hidden="true" />
            ) : recording ? (
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          {streaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generating"
              title="Stop generating"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-rust/20 text-rust transition-colors hover:bg-rust/30"
            >
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={!canSend}
              aria-label="Send message"
              title="Send message"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-ivory text-[#0d0f11] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-25"
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
