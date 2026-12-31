import { Download, FileText, X } from 'lucide-react';
import type { MessageAttachmentItem } from '../../types/controlPlane.ts';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AttachmentPreviewModal({
  attachment,
  onClose,
}: {
  attachment: MessageAttachmentItem;
  onClose: () => void;
}) {
  const inlineUrl = `/api/v1/files/${encodeURIComponent(attachment.file_id)}/content?inline=1`;
  const downloadUrl = `/api/v1/files/${encodeURIComponent(attachment.file_id)}/content`;
  const isPdf =
    attachment.mime_type.toLowerCase().includes('pdf') ||
    attachment.original_name.toLowerCase().endsWith('.pdf');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${attachment.original_name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-line-strong bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-ivory">
              {attachment.original_name}
            </h2>
            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-quiet">
              {attachment.kind} · {attachment.mime_type} · {formatBytes(attachment.size_bytes)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <a
              href={downloadUrl}
              download={attachment.original_name}
              className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line-strong bg-surface-elev px-2.5 text-xs font-medium text-ivory hover:border-jade/50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-line-strong text-ink-soft hover:text-ivory"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-ink/80 p-4">
          {attachment.kind === 'image' && (
            <img
              src={inlineUrl}
              alt={attachment.original_name}
              className="max-h-[72vh] max-w-full rounded-sm object-contain"
            />
          )}
          {attachment.kind === 'video' && (
            <video
              src={inlineUrl}
              controls
              playsInline
              className="max-h-[72vh] w-full rounded-sm bg-black"
            />
          )}
          {attachment.kind === 'audio' && (
            <div className="w-full max-w-lg rounded-sm border border-line bg-surface p-6 text-center">
              <p className="mb-4 text-xs font-medium text-ink-soft">{attachment.original_name}</p>
              <audio src={inlineUrl} controls className="w-full" />
            </div>
          )}
          {attachment.kind === 'document' && isPdf && (
            <iframe
              src={inlineUrl}
              title={attachment.original_name}
              className="h-[72vh] w-full rounded-sm border border-line bg-white"
            />
          )}
          {attachment.kind === 'document' && !isPdf && (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <FileText className="h-10 w-10 text-quiet" aria-hidden="true" />
              <p className="text-sm text-ivory">{attachment.original_name}</p>
              <p className="text-xs text-ink-soft">
                Stored safely in your Files &amp; Media library. Download to inspect the original
                document.
              </p>
              <a
                href={downloadUrl}
                download={attachment.original_name}
                className="mt-2 inline-flex items-center gap-2 rounded-sm border border-jade/50 bg-jade/15 px-4 py-2 text-xs font-medium text-ivory hover:bg-jade/25"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download file
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
