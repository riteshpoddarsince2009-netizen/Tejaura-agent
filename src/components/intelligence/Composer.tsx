import { useEffect, useRef } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { VoiceBar } from '../VoiceBar.tsx';

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  streaming = false,
  disabled = false,
  onVoiceTranscript,
  autoFocus = false,
  placeholder = 'Message TEJAURA',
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
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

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

  const canSend = value.trim().length > 0 && !disabled && !streaming;

  return (
    <div className="rounded-[1.6rem] border border-line-strong bg-surface shadow-[0_10px_36px_rgba(0,0,0,0.16)] transition-colors focus-within:border-jade/55">
      <label htmlFor="tejaura-composer" className="sr-only">
        Message TEJAURA
      </label>
      <textarea
        ref={textareaRef}
        id="tejaura-composer"
        value={value}
        onChange={(event) => onChange(event.target.value)}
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
        <div className="min-w-0 pl-1">
          <span className="hidden text-[11px] text-quiet sm:inline">
            Enter to send · Shift + Enter for a new line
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
