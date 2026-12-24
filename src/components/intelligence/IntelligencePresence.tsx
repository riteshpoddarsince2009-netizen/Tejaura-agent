export type PresenceState =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'planning'
  | 'executing'
  | 'waiting'
  | 'complete'
  | 'error';

const STATE_LABELS: Record<PresenceState, string> = {
  idle: 'TEJAURA is present',
  listening: 'Listening',
  thinking: 'Thinking',
  planning: 'Planning mission',
  executing: 'Executing',
  waiting: 'Waiting for your decision',
  complete: 'Complete',
  error: 'Needs attention',
};

export function IntelligencePresence({
  state = 'idle',
  size = 'large',
  label,
}: {
  state?: PresenceState;
  size?: 'large' | 'small';
  label?: string;
}) {
  const dimension = size === 'large' ? 'h-32 w-32 sm:h-36 sm:w-36' : 'h-8 w-8';
  return (
    <div className="flex items-center gap-4">
      <div
        className={`tejaura-presence relative shrink-0 ${dimension}`}
        data-state={state}
        role="img"
        aria-label={label ?? STATE_LABELS[state]}
      >
        <span className="orbit o1" aria-hidden="true" />
        <span className="orbit o2" aria-hidden="true" />
        <span className="orbit o3" aria-hidden="true" />
        <span className="core" aria-hidden="true" />
      </div>
      {size === 'small' && (
        <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted">
          {label ?? STATE_LABELS[state]}
        </span>
      )}
    </div>
  );
}
