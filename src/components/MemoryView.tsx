import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Check,
  Pencil,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import type {
  MemoryAuthority,
  MemoryCategory,
  MemoryConflictItem,
  MemoryEntryItem,
  MemoryVerificationStatus,
  OwnerRulesState,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const CATEGORIES: Array<{ id: MemoryCategory; label: string; note: string }> = [
  { id: 'owner', label: 'Owner', note: 'Who you are and how you work' },
  { id: 'project', label: 'Project', note: 'Goals, decisions, and state per project' },
  { id: 'business', label: 'Business', note: 'Company and commercial context' },
  { id: 'conversation', label: 'Conversation', note: 'Continuity across sessions' },
  { id: 'operational', label: 'Operational', note: 'Lessons, agents, and execution' },
  { id: 'rules', label: 'Rules', note: 'Owner-written guidance' },
];

const VERIFICATION_LABELS: Record<MemoryVerificationStatus, string> = {
  confirmed: 'Confirmed',
  observed: 'Observed',
  uncertain: 'Uncertain',
};

const AUTHORITY_LABELS: Record<MemoryAuthority, string> = {
  owner_confirmed: 'Owner confirmed',
  experimentally_verified: 'Experimentally verified',
  externally_sourced: 'Externally sourced',
  agent_observed: 'Agent observed',
  unverified: 'Unverified',
};

export function MemoryView({
  onOpenRules,
  onOpenHistory,
}: {
  onOpenRules: () => void;
  onOpenHistory: () => void;
}) {
  const [entries, setEntries] = useState<MemoryEntryItem[]>([]);
  const [counts, setCounts] = useState<Record<MemoryCategory, number> | null>(null);
  const [rules, setRules] = useState<OwnerRulesState | null>(null);
  const [conflicts, setConflicts] = useState<MemoryConflictItem[]>([]);
  const [category, setCategory] = useState<MemoryCategory | 'all'>('all');
  const [verification, setVerification] = useState<MemoryVerificationStatus | 'all'>('all');
  const [authority, setAuthority] = useState<MemoryAuthority | 'all'>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await controlPlaneApi.getMemory({
        category: category === 'all' ? undefined : category,
        verification: verification === 'all' ? undefined : verification,
        authority: authority === 'all' ? undefined : authority,
        q: query.trim() || undefined,
        limit: 200,
      });
      setEntries(result.data.entries);
      setCounts(result.data.counts);
      setRules(result.data.rules);
      setConflicts(result.data.conflicts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load memory.');
    } finally {
      setLoading(false);
    }
  }, [category, verification, authority, query]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 180);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function confirmEntry(entry: MemoryEntryItem) {
    setBusy(true);
    try {
      await controlPlaneApi.updateMemoryEntry(
        entry.entry_id,
        { verification_status: 'confirmed' },
        entry.version,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm memory.');
    } finally {
      setBusy(false);
    }
  }

  async function archiveEntry(entry: MemoryEntryItem) {
    setBusy(true);
    try {
      await controlPlaneApi.archiveMemoryEntry(entry.entry_id, entry.version);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to archive memory.');
    } finally {
      setBusy(false);
    }
  }

  function beginEdit(entry: MemoryEntryItem) {
    setEditing(entry.entry_id);
    setEditTitle(entry.title);
    setEditContent(entry.content);
  }

  async function saveEdit(entry: MemoryEntryItem) {
    setBusy(true);
    try {
      await controlPlaneApi.updateMemoryEntry(
        entry.entry_id,
        { title: editTitle, content: editContent },
        entry.version,
      );
      setEditing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update memory.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl pb-12">
      <header className="pb-7">
        <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
          Continuity
        </p>
        <h1 className="mt-3 font-serif text-4xl leading-none tracking-[-0.03em] text-ivory sm:text-5xl">
          Memory
        </h1>
        <p className="mt-4 max-w-2xl text-sm font-light leading-relaxed text-muted">
          Everything TEJAURA remembers, organised by purpose. Observed items stay marked until
          you confirm them. Project memory stays with its project.
        </p>
      </header>

      {error && (
        <div role="alert" className="mb-4 flex items-start justify-between gap-4 border border-rust/40 bg-[#1d1110] px-4 py-3 text-xs text-rust">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {conflicts.length > 0 && (
        <section aria-label="Memory conflicts" className="mb-4 border border-amber/35 bg-[#1b1710] p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-amber" aria-hidden="true" />
            <h2 className="text-xs font-medium text-amber">Possible contradictions</h2>
          </div>
          <ul className="mt-2 space-y-2">
            {conflicts.map((conflict) => (
              <li key={`${conflict.category}-${conflict.title}-${conflict.entry_ids.join('-')}`} className="text-[11px] font-light leading-relaxed text-muted">
                <span className="text-ivory">{conflict.title}</span>: {conflict.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setCategory('all')}
          aria-pressed={category === 'all'}
          className={`min-h-[36px] border px-3 text-[10px] font-medium ${
            category === 'all'
              ? 'border-jade/60 bg-jade/10 text-ivory'
              : 'border-line text-muted hover:border-line-strong hover:text-ivory'
          }`}
        >
          All {counts ? Object.values(counts).reduce((sum, count) => sum + count, 0) : ''}
        </button>
        {CATEGORIES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setCategory(item.id)}
            aria-pressed={category === item.id}
            title={item.note}
            className={`min-h-[36px] border px-3 text-[10px] font-medium ${
              category === item.id
                ? 'border-jade/60 bg-jade/10 text-ivory'
                : 'border-line text-muted hover:border-line-strong hover:text-ivory'
            }`}
          >
            {item.label} {counts ? counts[item.id] : ''}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="flex flex-1 items-center gap-2 border border-line px-3">
          <Search className="h-3.5 w-3.5 text-quiet" aria-hidden="true" />
          <span className="sr-only">Search memory</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search memory"
            className="min-h-[38px] w-full bg-transparent text-xs font-light text-ivory outline-none placeholder:text-quiet"
          />
        </label>
        <select
          value={verification}
          onChange={(event) => setVerification(event.target.value as MemoryVerificationStatus | 'all')}
          aria-label="Filter by verification"
          className="min-h-[38px] border border-line bg-ink px-3 text-[10px] font-medium text-muted outline-none"
        >
          <option value="all">Any verification</option>
          <option value="confirmed">Confirmed</option>
          <option value="observed">Observed</option>
          <option value="uncertain">Uncertain</option>
        </select>
        <select
          value={authority}
          onChange={(event) => setAuthority(event.target.value as MemoryAuthority | 'all')}
          aria-label="Filter by authority"
          className="min-h-[38px] border border-line bg-ink px-3 text-[11px] font-light text-ivory outline-none focus:border-jade/60"
        >
          <option value="all">Any authority</option>
          <option value="owner_confirmed">Owner confirmed</option>
          <option value="experimentally_verified">Experimentally verified</option>
          <option value="externally_sourced">Externally sourced</option>
          <option value="agent_observed">Agent observed</option>
          <option value="unverified">Unverified</option>
        </select>
        <button
          type="button"
          onClick={onOpenHistory}
          className="min-h-[38px] border border-line px-3 text-[10px] font-medium text-muted hover:border-line-strong hover:text-ivory"
        >
          Open history
        </button>
      </div>

      {category === 'rules' && rules && (
        <section className="mt-4 border border-line bg-surface/30 p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-jade">Rules memory</p>
              <h2 className="mt-1 font-serif text-2xl text-ivory">Rules &amp; Regulations</h2>
              <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs font-light leading-relaxed text-muted">
                {rules.is_empty ? 'Nothing written yet.' : rules.content}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenRules}
              className="shrink-0 border border-line px-3 py-2 text-[10px] font-medium text-muted hover:border-line-strong hover:text-ivory"
            >
              {rules.is_empty ? 'Write rules' : `Edit version ${rules.version}`}
            </button>
          </div>
        </section>
      )}

      {loading && entries.length === 0 ? (
        <div className="mt-5 space-y-2" aria-busy="true">
          {[1, 2, 3].map((item) => (
            <div key={item} className="h-24 animate-pulse border border-line" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <p className="mt-8 border border-line px-4 py-10 text-center text-xs font-light text-muted">
          {query || category !== 'all' || verification !== 'all' || authority !== 'all'
            ? 'No memory matches these filters.'
            : 'Nothing remembered yet. Confirmed preferences and owner notes will appear here.'}
        </p>
      ) : (
        <ul className="mt-5 divide-y divide-line border-y border-line">
          {entries.map((entry) => (
            <li key={entry.entry_id} className="py-4">
              {editing === entry.entry_id ? (
                <div className="space-y-3">
                  <input
                    value={editTitle}
                    onChange={(event) => setEditTitle(event.target.value)}
                    aria-label="Memory title"
                    className="min-h-[38px] w-full border border-line bg-transparent px-3 text-sm text-ivory outline-none focus:border-jade/60"
                  />
                  <textarea
                    value={editContent}
                    onChange={(event) => setEditContent(event.target.value)}
                    rows={4}
                    aria-label="Memory content"
                    className="w-full border border-line bg-transparent px-3 py-2 text-xs font-light leading-relaxed text-ivory outline-none focus:border-jade/60"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void saveEdit(entry)}
                      disabled={busy}
                      className="inline-flex min-h-[34px] items-center gap-1.5 bg-ivory px-3 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink disabled:opacity-50"
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="min-h-[34px] border border-line px-3 text-[10px] font-medium text-muted hover:text-ivory"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[8px] uppercase tracking-[0.14em] text-jade">
                        {entry.memory_category}
                      </span>
                      <span className="font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">
                        {VERIFICATION_LABELS[entry.verification_status]}
                      </span>
                      <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                        {AUTHORITY_LABELS[entry.authority]}
                      </span>
                      <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                        scope {entry.scope}
                      </span>
                      {entry.project_id && (
                        <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                          {entry.project_id}
                        </span>
                      )}
                    </div>
                    <h2 className="mt-2 font-serif text-xl leading-tight text-ivory">{entry.title}</h2>
                    <p className="mt-2 whitespace-pre-wrap text-xs font-light leading-relaxed text-muted">
                      {entry.content}
                    </p>
                    <p className="mt-2 font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
                      {entry.source} · confidence {entry.confidence.toFixed(2)} · {formatTimestamp(entry.updated_at)}
                      {entry.expires_at ? ` · expires ${formatTimestamp(entry.expires_at)}` : ''}
                    </p>
                    {entry.source_reference && (
                      <p className="mt-1 break-all font-mono text-[8px] tracking-[0.04em] text-quiet">
                        {entry.source_reference}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1.5">
                    {entry.verification_status !== 'confirmed' && (
                      <button
                        type="button"
                        onClick={() => void confirmEntry(entry)}
                        disabled={busy}
                        className="inline-flex min-h-[32px] items-center gap-1.5 border border-jade/40 px-2.5 text-[9px] font-medium text-jade hover:bg-jade/10 disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" aria-hidden="true" />
                        Confirm
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => beginEdit(entry)}
                      className="inline-flex min-h-[32px] items-center gap-1.5 border border-line px-2.5 text-[9px] font-medium text-muted hover:border-line-strong hover:text-ivory"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      Correct
                    </button>
                    <button
                      type="button"
                      onClick={() => void archiveEntry(entry)}
                      disabled={busy}
                      className="inline-flex min-h-[32px] items-center gap-1.5 border border-line px-2.5 text-[9px] font-medium text-muted hover:border-rust/50 hover:text-rust disabled:opacity-50"
                    >
                      <Archive className="h-3 w-3" aria-hidden="true" />
                      Archive
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
