import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  FileAudio,
  FileText,
  FileVideo,
  Loader2,
  Paperclip,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { VoiceBar } from '../VoiceBar.tsx';

export interface ComposerAttachment {
  localId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'video' | 'audio' | 'document';
  status: 'uploading' | 'ready' | 'error';
  fileId?: string;
  previewUrl?: string;
  error?: string;
}

const ACCEPTED_FILE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'application/xml',
  'text/xml',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.xml',
].join(',');

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentIcon({ kind }: { kind: ComposerAttachment['kind'] }) {
  if (kind === 'video') return <FileVideo className="h-4 w-4 text-accent" aria-hidden="true" />;
  if (kind === 'audio') return <FileAudio className="h-4 w-4 text-amber" aria-hidden="true" />;
  return <FileText className="h-4 w-4 text-ink-soft" aria-hidden="true" />;
}

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  streaming = false,
  disabled = false,
  onVoiceTranscript,
  autoFocus = false,
  placeholder = 'Message TEJAURA or drop photos, videos, audio & files',
  attachments = [],
  onAddFiles,
  onRemoveAttachment,
  onRetryAttachment,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop?: () => void;
  streaming?: boolean;
  disabled?: boolean;
  onVoiceTranscript?: (text: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
  attachments?: ComposerAttachment[];
  onAddFiles?: (files: File[]) => void;
  onRemoveAttachment?: (localId: string) => void;
  onRetryAttachment?: (localId: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    const maxHeight = Math.min(320, Math.round(window.innerHeight * 0.38));
    textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
  }, [value]);

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus();
  }, [autoFocus]);

  const hasUploading = attachments.some((item) => item.status === 'uploading');
  const readyAttachmentCount = attachments.filter((item) => item.status === 'ready').length;
  const canSend =
    (value.trim().length > 0 || readyAttachmentCount > 0) &&
    !hasUploading &&
    !disabled &&
    !streaming;

  function handleFiles(fileList: FileList | File[] | null) {
    if (!fileList || !onAddFiles) return;
    const files = Array.from(fileList);
    if (files.length > 0) onAddFiles(files);
  }

  return (
    <div
      onDragOver={(event) => {
        if (!onAddFiles) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        if (!onAddFiles) return;
        event.preventDefault();
        setDragging(false);
        handleFiles(event.dataTransfer.files);
      }}
      className={`relative rounded-[1.6rem] border bg-surface shadow-[0_10px_36px_rgba(0,0,0,0.16)] transition-colors focus-within:border-jade/55 ${
        dragging ? 'border-jade ring-2 ring-jade/30' : 'border-line-strong'
      }`}
    >
      {dragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[1.6rem] bg-ink/85 text-sm font-medium text-jade"
        >
          Drop photos, videos, audio, PDFs, or documents
        </div>
      )}

      {attachments.length > 0 && (
        <div
          aria-label="Attached files"
          className="flex flex-wrap gap-2 border-b border-line px-4 pt-3 pb-2.5 sm:px-5"
        >
          {attachments.map((item) => (
            <div
              key={item.localId}
              className={`group flex max-w-[230px] items-center gap-2 rounded-lg border px-2 py-1.5 text-xs ${
                item.status === 'error'
                  ? 'border-rust/50 bg-rust/10 text-rust'
                  : 'border-line-strong bg-surface-elev text-ivory'
              }`}
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-ink">
                {item.status === 'uploading' ? (
                  <Loader2 className="h-4 w-4 animate-spin text-jade" aria-hidden="true" />
                ) : item.kind === 'image' && item.previewUrl ? (
                  <img
                    src={item.previewUrl}
                    alt={item.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <AttachmentIcon kind={item.kind} />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium leading-tight">{item.name}</p>
                <p className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-quiet">
                  {item.status === 'uploading'
                    ? 'Uploading…'
                    : item.status === 'error'
                      ? item.error ?? 'Upload failed'
                      : `${item.kind} · ${formatBytes(item.sizeBytes)}`}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                {item.status === 'error' && onRetryAttachment && (
                  <button
                    type="button"
                    onClick={() => onRetryAttachment(item.localId)}
                    aria-label={`Retry upload for ${item.name}`}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-sm text-rust hover:bg-rust/20"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
                {onRemoveAttachment && (
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(item.localId)}
                    aria-label={`Remove ${item.name}`}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-sm text-quiet hover:bg-muted hover:text-ivory"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <label htmlFor="tejaura-composer" className="sr-only">
        Message TEJAURA
      </label>
      <textarea
        ref={textareaRef}
        id="tejaura-composer"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          if (!onAddFiles) return;
          const items = event.clipboardData?.files;
          if (items && items.length > 0) {
            handleFiles(items);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (canSend) onSend();
          }
        }}
        rows={1}
        disabled={disabled}
        placeholder={placeholder}
        aria-keyshortcuts="Enter Shift+Enter"
        className="tejaura-scroll block max-h-[38vh] min-h-[58px] w-full resize-none bg-transparent px-4 pb-2 pt-4 text-base font-normal leading-7 text-ivory placeholder:text-quiet focus:outline-none disabled:opacity-50 sm:px-5 sm:pt-5"
      />
      <div className="flex items-center justify-between gap-3 px-3 pb-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 pl-1">
          {onAddFiles && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                tabIndex={-1}
                aria-label="Upload attachment files"
                accept={ACCEPTED_FILE_TYPES}
                className="sr-only"
                onChange={(event) => {
                  handleFiles(event.target.files);
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={disabled || streaming}
                aria-label="Attach photos, videos, audio, or documents"
                title="Attach photos, videos, audio, PDFs, or documents"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface-elev px-3 text-xs font-medium text-ink-soft transition-colors hover:border-jade/50 hover:text-ivory disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade"
              >
                <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Attach</span>
              </button>
            </>
          )}
          <span className="hidden truncate text-[11px] text-quiet lg:inline">
            Photos, video, audio, PDF &amp; docs supported
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <VoiceBar variant="inline" onTranscript={onVoiceTranscript} />
          {streaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generation"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-rust/40 bg-rust/10 text-rust transition-colors hover:bg-rust/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSend}
              disabled={!canSend}
              aria-label="Send message"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-ivory text-ink transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-jade"
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
