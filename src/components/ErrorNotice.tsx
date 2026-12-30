import { X } from 'lucide-react';

import { describeError } from '../api/error-details.ts';
import { formatTimestamp } from './formatters.ts';

export function ErrorNotice({
  error,
  fallback,
  onDismiss,
  className = '',
}: {
  error: unknown;
  fallback?: string;
  onDismiss?: () => void;
  className?: string;
}) {
  const details = describeError(error, fallback);
  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`border border-rust/40 bg-[#1d1110] px-4 py-3 text-xs leading-relaxed text-rust ${className}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-rust">
            {details.title}
            {details.retryable ? ' · retryable' : ''}
          </p>
          <p className="mt-1 break-words text-ivory">{details.message}</p>
          <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.08em] text-quiet">
            {details.component} · {formatTimestamp(details.timestamp)} ·{' '}
            {details.diagnosticId ? `ref ${details.diagnosticId}` : 'local reference'}
            {details.status !== null ? ` · HTTP ${details.status}` : ''}
          </p>
          <p className="mt-1 text-[11px] text-muted">Next: {details.recovery}</p>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="shrink-0 p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
