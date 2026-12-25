import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { AuditLogItem } from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

interface AuditCenterViewProps {
  events: AuditLogItem[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}

const OUTCOME_FILTERS = ['all', 'success', 'denied', 'failure', 'cancelled', 'pending'] as const;

function getOutcomeTextClass(outcome: string): string {
  switch (outcome) {
    case 'success':
      return 'text-jade';
    case 'denied':
      return 'text-amber';
    case 'failure':
      return 'text-rust';
    case 'pending':
      return 'text-jade';
    default:
      return 'text-muted';
  }
}

export function AuditCenterView({ events, loading, onRefresh }: AuditCenterViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<string>('all');
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const eventTypes = useMemo(() => {
    const unique = new Set<string>();
    for (const evt of events) {
      if (evt.event_type) unique.add(evt.event_type);
    }
    return ['all', ...Array.from(unique).sort()];
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((evt) => {
      if (outcomeFilter !== 'all' && evt.outcome !== outcomeFilter) {
        return false;
      }
      if (eventTypeFilter !== 'all' && evt.event_type !== eventTypeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        evt.actor_id.toLowerCase().includes(q) ||
        evt.actor_type.toLowerCase().includes(q) ||
        evt.action.toLowerCase().includes(q) ||
        evt.resource_type.toLowerCase().includes(q) ||
        evt.resource_id.toLowerCase().includes(q) ||
        evt.event_type.toLowerCase().includes(q) ||
        evt.id.toLowerCase().includes(q)
      );
    });
  }, [events, searchQuery, outcomeFilter, eventTypeFilter]);

  useEffect(() => {
    if (filteredEvents.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !filteredEvents.some((event) => event.id === selectedId)) {
      setSelectedId(filteredEvents[0].id);
    }
  }, [filteredEvents, selectedId]);

  const selectedEvent =
    filteredEvents.find((event) => event.id === selectedId) ?? filteredEvents[0] ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-ivory">
            Audit Center
          </h2>
          <p className="text-xs text-muted mt-0.5 tabular-nums">
            Read-only structured security and governance trail ({filteredEvents.length} of {events.length} recent records)
          </p>
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-sm border border-line-strong bg-surface px-4 text-xs font-medium text-ivory hover:bg-surface-2 disabled:opacity-50 whitespace-nowrap self-start sm:self-auto"
        >
          <RefreshCw className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
          <span>{loading ? 'Refreshing…' : 'Refresh Trail'}</span>
        </button>
      </div>

      <div className="rounded-sm border border-line bg-surface p-3.5 space-y-3">
        <div className="relative">
          <Search
            className="h-4 w-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Filter audit records"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by actor, action, resource, or event ID"
            className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink pl-10 pr-3.5 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="audit-outcome-filter" className="block text-xs text-muted mb-1">
              Outcome
            </label>
            <select
              id="audit-outcome-filter"
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value)}
              className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
            >
              {OUTCOME_FILTERS.map((outcome) => (
                <option key={outcome} value={outcome}>
                  {outcome === 'all' ? 'All outcomes' : outcome}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="audit-type-filter" className="block text-xs text-muted mb-1">
              Event Type
            </label>
            <select
              id="audit-type-filter"
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value)}
              className="w-full min-h-[44px] rounded-sm border border-line-strong bg-ink px-3 text-xs text-ivory focus:border-jade focus:outline-none"
            >
              {eventTypes.map((typeName) => (
                <option key={typeName} value={typeName}>
                  {typeName === 'all' ? 'All event types' : typeName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {loading && events.length === 0 ? (
            <div className="h-44 rounded-sm border border-line bg-surface animate-pulse" />
          ) : filteredEvents.length === 0 ? (
            <div className="rounded-sm border border-line bg-surface p-6 text-center text-sm text-muted">
              No audit events match the active filters.
            </div>
          ) : (
            <>
          {/* Mobile stacked list */}
          <div className="md:hidden rounded-sm border border-line bg-surface divide-y divide-line">
            {filteredEvents.map((evt) => (
              <button
                key={evt.id}
                type="button"
                onClick={() => setSelectedId(evt.id)}
                aria-pressed={selectedEvent?.id === evt.id}
                className={`block w-full p-4 text-left space-y-1.5 transition-colors ${
                  selectedEvent?.id === evt.id ? 'bg-surface-2' : 'hover:bg-surface/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-medium text-ivory font-mono break-all">
                    {evt.action}
                  </div>
                  <span
                    className={`text-xs font-medium capitalize shrink-0 ${getOutcomeTextClass(evt.outcome)}`}
                  >
                    {evt.outcome}
                  </span>
                </div>
                <div className="text-xs text-muted font-mono break-all">
                  {evt.actor_type}:{evt.actor_id} · {evt.resource_type}:{evt.resource_id}
                </div>
                <div className="text-xs text-muted font-mono tabular-nums">
                  {evt.event_type} · {formatTimestamp(evt.timestamp)}
                  {evt.approval_id ? ` · Approval ${evt.approval_id}` : ''}
                </div>
              </button>
            ))}
          </div>

          {/* Desktop structured table */}
          <div className="hidden md:block rounded-sm border border-line bg-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="py-3 px-3 font-medium">Timestamp</th>
                  <th className="py-3 px-3 font-medium">Actor</th>
                  <th className="py-3 px-3 font-medium">Action</th>
                  <th className="py-3 px-3 font-medium">Resource</th>
                  <th className="py-3 px-3 font-medium">Event Type</th>
                  <th className="py-3 px-3 font-medium text-right">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredEvents.map((evt) => (
                  <tr
                    key={evt.id}
                    tabIndex={0}
                    onClick={() => setSelectedId(evt.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedId(evt.id);
                      }
                    }}
                    aria-selected={selectedEvent?.id === evt.id}
                    className={`cursor-pointer transition-colors ${
                      selectedEvent?.id === evt.id
                        ? 'bg-surface-2'
                        : 'hover:bg-surface/40'
                    }`}
                  >
                    <td className="py-3 px-3 font-mono tabular-nums text-muted whitespace-nowrap">
                      {formatTimestamp(evt.timestamp)}
                    </td>
                    <td className="py-3 px-3 font-mono text-ivory">
                      {evt.actor_type}:{evt.actor_id}
                    </td>
                    <td className="py-3 px-3 font-mono text-ivory">
                      {evt.action}
                    </td>
                    <td className="py-3 px-3 font-mono text-muted max-w-[200px] truncate">
                      {evt.resource_type}:{evt.resource_id}
                    </td>
                    <td className="py-3 px-3 font-mono text-muted">
                      {evt.event_type}
                    </td>
                    <td
                      className={`py-3 px-3 font-medium capitalize text-right whitespace-nowrap ${getOutcomeTextClass(evt.outcome)}`}
                    >
                      {evt.outcome}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
        </div>

        <aside
          aria-label="Audit event detail"
          className="h-fit border border-line bg-surface/40 xl:sticky xl:top-24"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-quiet">
                Event detail
              </p>
              <p className="mt-1 text-xs font-medium text-ivory">
                {selectedEvent ? selectedEvent.action : 'Select an event'}
              </p>
            </div>
          </div>
          {selectedEvent ? (
            <dl className="space-y-3 p-4 text-xs">
              {[
                ['Event ID', selectedEvent.id],
                ['Timestamp', formatTimestamp(selectedEvent.timestamp)],
                ['Outcome', selectedEvent.outcome],
                ['Actor', `${selectedEvent.actor_type}:${selectedEvent.actor_id}`],
                ['Action', selectedEvent.action],
                ['Resource', `${selectedEvent.resource_type}:${selectedEvent.resource_id}`],
                ['Event type', selectedEvent.event_type],
                ['Approval', selectedEvent.approval_id ?? 'None'],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                    {label}
                  </dt>
                  <dd className="mt-1 break-all font-mono text-[11px] leading-relaxed text-ivory">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="p-4 text-xs font-light leading-relaxed text-muted">
              Choose a row to inspect the full actor, resource, outcome, and approval linkage.
            </p>
          )}
        </aside>
      </div>
    </div>
  );
}
