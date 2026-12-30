import { ArrowUpRight, Check, Loader2, X } from 'lucide-react';
import type { MissionIntentKind } from './mission-intent.ts';

export interface MissionDraft {
  id: string;
  conversationId: string;
  sourceMessageId: string;
  name: string;
  objective: string;
  kind: MissionIntentKind;
  idempotencyKey: string;
  status: 'draft' | 'creating' | 'created' | 'error';
  missionId?: string;
  error?: string;
}

const KIND_LABELS: Record<MissionIntentKind, string> = {
  build: 'Build',
  research: 'Research',
  design: 'Design',
  analyse: 'Analysis',
  continue: 'Continue',
};

export function MissionDraftCard({
  draft,
  onBegin,
  onDismiss,
  onOpenMission,
}: {
  draft: MissionDraft;
  onBegin: (draft: MissionDraft) => void;
  onDismiss: (draft: MissionDraft) => void;
  onOpenMission: (missionId: string) => void;
}) {
  const created = draft.status === 'created';
  const creating = draft.status === 'creating';

  return (
    <section
      aria-label="Mission draft"
      className="border border-line bg-surface/70 p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-jade">
            Mission draft · {KIND_LABELS[draft.kind]}
          </p>
          <h3 className="mt-3 font-serif text-2xl leading-tight tracking-[-0.02em] text-ivory sm:text-3xl">
            {draft.name}
          </h3>
        </div>
        {!created && (
          <button
            type="button"
            onClick={() => onDismiss(draft)}
            aria-label="Dismiss mission draft"
            className="shrink-0 p-2 text-quiet transition-colors hover:text-ivory"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <p className="mt-3 max-w-2xl text-xs font-light leading-relaxed text-muted">
        {draft.objective}
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line pt-4">
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
          {created ? 'Mission started · execution status below' : 'Plan first · then execute'}
        </span>
        <span className="hidden h-3 w-px bg-line sm:block" aria-hidden="true" />
        <span className="text-[11px] font-light text-muted">
          Sensitive actions still require owner approval.
        </span>
      </div>

      {draft.error && (
        <p role="alert" className="mt-4 text-xs leading-relaxed text-rust">
          {draft.error}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {created ? (
          <>
            <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-jade">
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Mission created
            </span>
            <button
              type="button"
              onClick={() => draft.missionId && onOpenMission(draft.missionId)}
              className="inline-flex min-h-[40px] items-center gap-2 bg-ivory px-4 text-[11px] font-medium text-ink transition-colors hover:bg-white"
            >
              Open mission
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onBegin(draft)}
              disabled={creating}
              className="inline-flex min-h-[40px] items-center gap-2 bg-ivory px-4 text-[11px] font-medium text-ink transition-colors hover:bg-white disabled:opacity-50"
            >
              {creating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : null}
              {creating ? 'Creating mission…' : 'Begin mission'}
            </button>
            <button
              type="button"
              onClick={() => onDismiss(draft)}
              disabled={creating}
              className="inline-flex min-h-[40px] items-center border border-line px-4 text-[11px] font-medium text-muted transition-colors hover:border-line-strong hover:text-ivory disabled:opacity-50"
            >
              Not now
            </button>
          </>
        )}
      </div>
    </section>
  );
}
