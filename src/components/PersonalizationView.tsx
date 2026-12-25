import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  History,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';

import { controlPlaneApi } from '../api/client.ts';
import type {
  PersonalizationOverview,
  PersonalizationProfile,
} from '../types/controlPlane.ts';

const LANGUAGES = [
  ['en', 'English'],
  ['hi', 'हिन्दी'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['de', 'Deutsch'],
  ['pt', 'Português'],
  ['ja', '日本語'],
  ['ar', 'العربية'],
] as const;

const STYLES = [
  ['warm_direct', 'Warm and direct'],
  ['concise', 'Concise'],
  ['analytical', 'Analytical'],
  ['creative', 'Creative'],
  ['collaborative', 'Collaborative'],
] as const;

const LENGTHS = [
  ['brief', 'Brief'],
  ['balanced', 'Balanced'],
  ['detailed', 'Detailed'],
] as const;

const EXPLANATIONS = [
  ['minimal', 'Minimal'],
  ['contextual', 'Contextual'],
  ['thorough', 'Thorough'],
] as const;

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="border-t border-line py-7 sm:py-9">
      <div className="grid gap-5 lg:grid-cols-[0.7fr_1.3fr] lg:gap-12">
        <div>
          <h2 className="font-serif text-2xl text-ivory sm:text-3xl">{title}</h2>
          {note && <p className="mt-2 max-w-sm text-xs font-light leading-relaxed text-muted">{note}</p>}
        </div>
        <div className="space-y-4">{children}</div>
      </div>
    </section>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <label className="block">
      <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="mt-2 min-h-[42px] w-full border border-line bg-transparent px-3 text-sm font-light text-ivory outline-none transition-colors focus:border-jade/60"
      />
    </label>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">{label}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {options.map(([id, text]) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-pressed={value === id}
            className={`min-h-[36px] border px-3 text-[10px] font-medium transition-colors ${
              value === id
                ? 'border-jade/60 bg-jade/10 text-ivory'
                : 'border-line text-muted hover:border-line-strong hover:text-ivory'
            }`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Toggle({
  label,
  note,
  checked,
  onChange,
}: {
  label: string;
  note?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-5 border-b border-line py-3 last:border-b-0">
      <span>
        <span className="block text-xs font-medium text-ivory">{label}</span>
        {note && <span className="mt-1 block text-[11px] font-light leading-relaxed text-muted">{note}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-jade)]"
      />
    </label>
  );
}

export function PersonalizationView({
  onOpenMemory,
  onOpenRules,
  onOpenHistory,
  onProfileSaved,
}: {
  onOpenMemory: () => void;
  onOpenRules: () => void;
  onOpenHistory: () => void;
  onProfileSaved: (profile: PersonalizationProfile) => void;
}) {
  const [overview, setOverview] = useState<PersonalizationOverview | null>(null);
  const [draft, setDraft] = useState<PersonalizationProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await controlPlaneApi.getPersonalizationOverview();
      setOverview(result.data);
      setDraft(result.data.profile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load personalisation.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = useMemo(() => {
    if (!overview || !draft) return false;
    return JSON.stringify(draft) !== JSON.stringify(overview.profile);
  }, [overview, draft]);

  function patch(next: Partial<PersonalizationProfile>) {
    setDraft((current) => (current ? { ...current, ...next } : current));
    setNotice(null);
  }

  async function save() {
    if (!draft || !overview || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await controlPlaneApi.updatePersonalizationProfile(
        {
          preferred_name: draft.preferred_name,
          language: draft.language,
          timezone: draft.timezone,
          communication_style: draft.communication_style,
          response_length: draft.response_length,
          explanation_level: draft.explanation_level,
          interaction_preferences: draft.interaction_preferences,
          ui_preferences: draft.ui_preferences,
          work_habits: draft.work_habits,
          goals: draft.goals,
        },
        overview.profile.version,
      );
      setOverview((current) => (current ? { ...current, profile: result.data } : current));
      setDraft(result.data);
      onProfileSaved(result.data);
      setNotice('Saved. TEJAURA will use this from the next response.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save personalisation.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmSuggestion(observationId: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await controlPlaneApi.confirmPersonalizationSuggestion(observationId);
      setDraft(result.data.profile);
      setOverview((current) =>
        current
          ? {
              ...current,
              profile: result.data.profile,
              suggestions: current.suggestions.filter((item) => item.observation_id !== observationId),
            }
          : current,
      );
      onProfileSaved(result.data.profile);
      setNotice('Preference confirmed and remembered.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm the suggestion.');
    } finally {
      setBusy(false);
    }
  }

  async function dismissSuggestion(observationId: string) {
    setBusy(true);
    try {
      await controlPlaneApi.dismissPersonalizationSuggestion(observationId);
      setOverview((current) =>
        current
          ? {
              ...current,
              suggestions: current.suggestions.filter((item) => item.observation_id !== observationId),
            }
          : current,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to dismiss the suggestion.');
    } finally {
      setBusy(false);
    }
  }

  if (loading && !draft) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-10 w-56 animate-pulse bg-surface" />
        <div className="h-48 animate-pulse border border-line" />
      </div>
    );
  }

  if (!draft) {
    return (
      <div role="alert" className="border border-rust/40 bg-[#1d1110] p-4 text-xs text-rust">
        {error ?? 'Personalisation is unavailable.'}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-5xl pb-12">
      <header className="pb-7">
        <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-jade">
          Owner experience
        </p>
        <h1 className="mt-3 font-serif text-4xl leading-none tracking-[-0.03em] text-ivory sm:text-5xl">
          Personalisation
        </h1>
        <p className="mt-4 max-w-2xl text-sm font-light leading-relaxed text-muted">
          TEJAURA learns how you like to work, but only keeps what you confirm. Nothing here
          changes permissions, approvals, or security.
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

      {overview && overview.suggestions.length > 0 && (
        <section className="border border-jade/25 bg-[#0f1816]/60 p-5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-jade" aria-hidden="true" />
            <h2 className="font-serif text-2xl text-ivory">Patterns worth keeping?</h2>
          </div>
          <p className="mt-2 text-xs font-light leading-relaxed text-muted">
            These are observations, not facts. Confirm one to make it part of your profile.
          </p>
          <ul className="mt-4 divide-y divide-line">
            {overview.suggestions.map((suggestion) => (
              <li key={suggestion.observation_id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-medium text-ivory">{suggestion.label}</p>
                  <p className="mt-1 font-mono text-[8px] uppercase tracking-[0.12em] text-quiet">
                    Seen {suggestion.evidence_count} times · {Math.round(suggestion.confidence * 100)}% confidence
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void confirmSuggestion(suggestion.observation_id)}
                    disabled={busy}
                    className="inline-flex min-h-[34px] items-center gap-1.5 border border-jade/50 px-3 text-[10px] font-medium text-jade hover:bg-jade/10 disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => void dismissSuggestion(suggestion.observation_id)}
                    disabled={busy}
                    className="inline-flex min-h-[34px] items-center gap-1.5 border border-line px-3 text-[10px] font-medium text-muted hover:border-line-strong hover:text-ivory disabled:opacity-50"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    Dismiss
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Section title="You" note="The name and language you want TEJAURA to use.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Preferred name"
            value={draft.preferred_name ?? ''}
            onChange={(value) => patch({ preferred_name: value || null })}
            placeholder="What should TEJAURA call you?"
          />
          <label className="block">
            <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">Language</span>
            <select
              value={draft.language}
              onChange={(event) => patch({ language: event.target.value })}
              className="mt-2 min-h-[42px] w-full border border-line bg-ink px-3 text-sm font-light text-ivory outline-none focus:border-jade/60"
            >
              {LANGUAGES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <TextField
            label="Timezone"
            value={draft.timezone}
            onChange={(value) => patch({ timezone: value })}
            placeholder="UTC"
          />
          <label className="block sm:col-span-2">
            <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-quiet">Long-term goals</span>
            <textarea
              value={draft.goals.join('\n')}
              onChange={(event) =>
                patch({
                  goals: event.target.value
                    .split('\n')
                    .map((goal) => goal.trim())
                    .filter(Boolean),
                })
              }
              rows={3}
              placeholder="One goal per line"
              className="mt-2 w-full border border-line bg-transparent px-3 py-2 text-sm font-light leading-relaxed text-ivory outline-none focus:border-jade/60"
            />
          </label>
        </div>
      </Section>

      <Section title="How TEJAURA speaks" note="The tone, length, and depth you want by default.">
        <Segmented label="Style" value={draft.communication_style} options={STYLES} onChange={(value) => patch({ communication_style: value })} />
        <Segmented label="Response length" value={draft.response_length} options={LENGTHS} onChange={(value) => patch({ response_length: value })} />
        <Segmented label="Explanation level" value={draft.explanation_level} options={EXPLANATIONS} onChange={(value) => patch({ explanation_level: value })} />
      </Section>

      <Section title="Interface" note="Small adjustments to make daily use feel natural. Nothing is rearranged without your choice.">
        <div className="flex flex-wrap gap-1.5">
          {([['comfortable', 'Comfortable'], ['compact', 'Compact']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => patch({ ui_preferences: { ...draft.ui_preferences, density: value } })}
              aria-pressed={draft.ui_preferences.density === value}
              className={`min-h-[36px] border px-3 text-[10px] font-medium ${
                draft.ui_preferences.density === value
                  ? 'border-jade/60 bg-jade/10 text-ivory'
                  : 'border-line text-muted hover:border-line-strong hover:text-ivory'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div>
          <Toggle
            label="Reduce motion"
            note="Use quieter transitions throughout the interface."
            checked={draft.ui_preferences.reduce_motion}
            onChange={(value) => patch({ ui_preferences: { ...draft.ui_preferences, reduce_motion: value } })}
          />
          <Toggle
            label="Compact summaries"
            note="Prefer shorter history and context summaries."
            checked={draft.ui_preferences.compact_summaries}
            onChange={(value) => patch({ ui_preferences: { ...draft.ui_preferences, compact_summaries: value } })}
          />
          <Toggle
            label="Voice first"
            note="Keep voice input close at hand in conversations."
            checked={draft.interaction_preferences.voice_first}
            onChange={(value) => patch({ interaction_preferences: { ...draft.interaction_preferences, voice_first: value } })}
          />
          <Toggle
            label="Keyboard first"
            note="Prioritise keyboard navigation and shortcuts."
            checked={draft.interaction_preferences.keyboard_first}
            onChange={(value) => patch({ interaction_preferences: { ...draft.interaction_preferences, keyboard_first: value } })}
          />
          <Toggle
            label="Show suggestions"
            note="Show starter prompts when a conversation is empty."
            checked={draft.interaction_preferences.show_suggestions}
            onChange={(value) => patch({ interaction_preferences: { ...draft.interaction_preferences, show_suggestions: value } })}
          />
        </div>
      </Section>

      <Section title="Work habits" note="How you like plans and projects to be shaped.">
        <Segmented
          label="Planning style"
          value={draft.work_habits.planning_style}
          options={[
            ['structured', 'Structured'],
            ['exploratory', 'Exploratory'],
          ] as const}
          onChange={(value) => patch({ work_habits: { ...draft.work_habits, planning_style: value } })}
        />
        <TextField
          label="Focus hours"
          value={draft.work_habits.focus_hours ?? ''}
          onChange={(value) => patch({ work_habits: { ...draft.work_habits, focus_hours: value || null } })}
          placeholder="For example, 09:00–12:00"
        />
      </Section>

      <Section title="Memory and continuity" note="See what TEJAURA remembers, where it came from, and what still needs your confirmation.">
        <div className="grid gap-3 sm:grid-cols-3">
          <button type="button" onClick={onOpenMemory} className="group border border-line p-4 text-left transition-colors hover:border-jade/50">
            <ShieldCheck className="h-4 w-4 text-jade" aria-hidden="true" />
            <span className="mt-4 block text-sm font-medium text-ivory">Memory</span>
            <span className="mt-1 block text-[11px] font-light text-muted">
              {Object.values(overview?.memory_counts ?? {}).reduce((sum, count) => sum + count, 0)} remembered items
            </span>
            <ChevronRight className="mt-3 h-3.5 w-3.5 text-quiet transition-transform group-hover:translate-x-1" aria-hidden="true" />
          </button>
          <button type="button" onClick={onOpenRules} className="group border border-line p-4 text-left transition-colors hover:border-jade/50">
            <ShieldCheck className="h-4 w-4 text-jade" aria-hidden="true" />
            <span className="mt-4 block text-sm font-medium text-ivory">Rules &amp; Regulations</span>
            <span className="mt-1 block text-[11px] font-light text-muted">
              {overview?.rules.is_empty ? 'Nothing written yet' : `Version ${overview?.rules.version}`}
            </span>
            <ChevronRight className="mt-3 h-3.5 w-3.5 text-quiet transition-transform group-hover:translate-x-1" aria-hidden="true" />
          </button>
          <button type="button" onClick={onOpenHistory} className="group border border-line p-4 text-left transition-colors hover:border-jade/50">
            <History className="h-4 w-4 text-jade" aria-hidden="true" />
            <span className="mt-4 block text-sm font-medium text-ivory">History</span>
            <span className="mt-1 block text-[11px] font-light text-muted">Resume conversations and missions</span>
            <ChevronRight className="mt-3 h-3.5 w-3.5 text-quiet transition-transform group-hover:translate-x-1" aria-hidden="true" />
          </button>
        </div>
        <div className="flex items-start gap-3 border border-line bg-surface/30 p-4">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-jade" aria-hidden="true" />
          <p className="text-[11px] font-light leading-relaxed text-muted">
            Observed patterns stay suggestions until you confirm them. Agents cannot write owner
            memory, and rules are never executable.
          </p>
        </div>
      </Section>

      <div className="sticky bottom-4 z-10 mt-6 flex items-center justify-between gap-4 border border-line bg-graphite/95 px-4 py-3 backdrop-blur">
        <p className="text-[11px] font-light text-muted">
          {dirty ? 'Unsaved changes' : `Profile version ${overview?.profile.version ?? draft.version}`}
        </p>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!dirty || busy}
          className="inline-flex min-h-[38px] items-center gap-2 bg-ivory px-4 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
        >
          Save changes
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
