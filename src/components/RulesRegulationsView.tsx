import { useCallback, useEffect, useState } from 'react';
import { Check, RotateCcw, ShieldCheck, X } from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import type { OwnerRuleConflict, OwnerRuleVersion, OwnerRulesState } from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

export function RulesRegulationsView() {
  const [rules, setRules] = useState<OwnerRulesState | null>(null);
  const [history, setHistory] = useState<OwnerRuleVersion[]>([]);
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [conflicts, setConflicts] = useState<OwnerRuleConflict[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await controlPlaneApi.getRules();
      setRules(result.data.rules);
      setHistory(result.data.history);
      setContent(result.data.rules.content);
      setSavedContent(result.data.rules.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load rules.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = content !== savedContent;

  async function save() {
    if (!rules || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await controlPlaneApi.saveRules(content, rules.version);
      setRules(result.data.rules);
      setContent(result.data.rules.content);
      setSavedContent(result.data.rules.content);
      setConflicts(result.data.conflicts);
      setNotice('Saved. This version is now in history.');
      const refreshed = await controlPlaneApi.getRules();
      setHistory(refreshed.data.history);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save rules.');
    } finally {
      setBusy(false);
    }
  }

  function restore(version: OwnerRuleVersion) {
    setContent(version.content);
    setNotice(`Version ${version.version} loaded. Save to make it current.`);
    setHistoryOpen(false);
  }

  if (loading && !rules) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4" aria-busy="true">
        <div className="h-10 w-64 animate-pulse bg-surface" />
        <div className="h-80 animate-pulse border border-line" />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl pb-12">
      <header className="pb-7">
        <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
          Owner guidance
        </p>
        <h1 className="mt-3 font-serif text-4xl leading-none tracking-[-0.03em] text-ivory sm:text-5xl">
          Rules &amp; Regulations
        </h1>
        <p className="mt-4 max-w-2xl text-sm font-light leading-relaxed text-muted">
          Your words, versioned and kept separate from executable code. TEJAURA reads them as
          guidance; they never override security, approvals, or owner authority.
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
      {notice && (
        <div role="status" className="mb-4 flex items-center gap-2 border border-jade/35 bg-[#0f1816] px-4 py-3 text-xs text-jade">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          {notice}
        </div>
      )}

      {conflicts.length > 0 && (
        <section aria-label="Rule conflicts" className="mb-4 border border-amber/35 bg-[#1b1710] p-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-amber" aria-hidden="true" />
            <h2 className="text-xs font-medium text-amber">Potential conflict</h2>
          </div>
          <ul className="mt-2 space-y-2">
            {conflicts.map((conflict) => (
              <li key={conflict.code} className="text-[11px] font-light leading-relaxed text-muted">
                <span className="font-mono text-[8px] uppercase tracking-[0.1em] text-amber">
                  {conflict.severity}
                </span>{' '}
                {conflict.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="border border-line bg-surface/20">
        <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
          <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">
            {rules?.is_empty ? 'No rules written' : `Version ${rules?.version}`}
          </p>
          <button
            type="button"
            onClick={() => setHistoryOpen((current) => !current)}
            className="text-[10px] font-medium text-muted transition-colors hover:text-ivory"
            aria-expanded={historyOpen}
          >
            History {history.length > 0 ? `(${history.length})` : ''}
          </button>
        </div>
        <label className="block">
          <span className="sr-only">Rules and regulations</span>
          <textarea
            aria-label="Rules and regulations"
            value={content}
            onChange={(event) => {
              setContent(event.target.value);
              setNotice(null);
            }}
            rows={18}
            className="w-full resize-y bg-transparent px-4 py-4 text-sm font-light leading-relaxed text-ivory outline-none"
          />
        </label>
        <div className="flex flex-col gap-3 border-t border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-mono text-[8px] uppercase tracking-[0.1em] text-quiet">
            {content.length.toLocaleString()} characters · saved separately from code
          </p>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!dirty || busy}
            className="inline-flex min-h-[38px] items-center justify-center gap-2 bg-ivory px-4 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? 'Saving…' : 'Save rules'}
          </button>
        </div>
      </section>

      {historyOpen && (
        <section aria-label="Rule history" className="mt-4 border border-line">
          <div className="border-b border-line px-4 py-3">
            <h2 className="font-serif text-xl text-ivory">Version history</h2>
          </div>
          {history.length === 0 ? (
            <p className="px-4 py-6 text-xs font-light text-muted">No saved versions yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((version) => (
                <li key={version.version_id} className="flex items-start justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-quiet">
                      Version {version.version} · {formatTimestamp(version.created_at)}
                    </p>
                    <p className="mt-1 line-clamp-2 text-xs font-light leading-relaxed text-muted">
                      {version.content || 'Empty'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => restore(version)}
                    className="inline-flex shrink-0 items-center gap-1.5 border border-line px-2.5 py-2 text-[9px] font-medium text-muted hover:border-line-strong hover:text-ivory"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Load
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
