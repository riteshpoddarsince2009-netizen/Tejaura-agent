import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  Brain,
  Check,
  ExternalLink,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Sun,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import {
  STUDIO_MODES,
  studioApi,
  type StudioMemory,
  type StudioMode,
  type StudioNote,
  type StudioSkill,
  type StudioSource,
  type StudioTrace,
  type StudioTraceStats,
} from '../../api/studioClient.ts';
import { StudioMessageContent } from './StudioMessageContent.tsx';

export type JarvisHubTab = 'briefing' | 'memory' | 'skills' | 'notes' | 'traces';

function playWav(base64: string, mimeType: string): HTMLAudioElement {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const audio = new Audio(url);
  const cleanup = () => URL.revokeObjectURL(url);
  audio.addEventListener('ended', cleanup, { once: true });
  audio.addEventListener('error', cleanup, { once: true });
  return audio;
}

export function JarvisHubModal({
  initialTab = 'briefing',
  onClose,
  onUseSkill,
  onSkillsChanged,
}: {
  initialTab?: JarvisHubTab;
  onClose: () => void;
  onUseSkill: (skill: StudioSkill) => void;
  onSkillsChanged?: () => void;
}) {
  const [tab, setTab] = useState<JarvisHubTab>(initialTab);
  const [error, setError] = useState<string | null>(null);

  // Briefing
  const [briefFocus, setBriefFocus] = useState('');
  const [briefBusy, setBriefBusy] = useState(false);
  const [briefResult, setBriefResult] = useState<{
    content: string;
    sources: StudioSource[];
    latency_ms: number;
    generated_at: string;
  } | null>(null);
  const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null);
  const [ttsBusy, setTtsBusy] = useState(false);

  // Memories
  const [memories, setMemories] = useState<StudioMemory[]>([]);
  const [memSearch, setMemSearch] = useState('');
  const [newMemText, setNewMemText] = useState('');
  const [newMemCat, setNewMemCat] = useState<StudioMemory['category']>('fact');

  // Notes
  const [notes, setNotes] = useState<StudioNote[]>([]);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteTags, setNoteTags] = useState('');

  // Skills
  const [skills, setSkills] = useState<StudioSkill[]>([]);
  const [showAddSkill, setShowAddSkill] = useState(false);
  const [skillSlug, setSkillSlug] = useState('');
  const [skillName, setSkillName] = useState('');
  const [skillDesc, setSkillDesc] = useState('');
  const [skillPrompt, setSkillPrompt] = useState('');
  const [skillMode, setSkillMode] = useState<StudioMode>('general');
  const [skillSearch, setSkillSearch] = useState(false);
  const [skillThink, setSkillThink] = useState(false);
  const [skillTools, setSkillTools] = useState(true);

  // Traces
  const [traces, setTraces] = useState<StudioTrace[]>([]);
  const [traceStats, setTraceStats] = useState<StudioTraceStats | null>(null);

  useEffect(() => () => audioEl?.pause(), [audioEl]);

  const loadTab = useCallback(async (target: JarvisHubTab) => {
    setError(null);
    try {
      if (target === 'memory') {
        setMemories(await studioApi.listMemories(memSearch));
      } else if (target === 'notes') {
        setNotes(await studioApi.listNotes());
      } else if (target === 'skills') {
        setSkills(await studioApi.listSkills());
      } else if (target === 'traces') {
        const res = await studioApi.listTraces();
        setTraces(res.traces);
        setTraceStats(res.stats);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load data.');
    }
  }, [memSearch]);

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  async function handleGenerateBriefing() {
    setBriefBusy(true);
    setError(null);
    audioEl?.pause();
    setAudioEl(null);
    try {
      const data = await studioApi.generateBriefing(briefFocus);
      setBriefResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate briefing.');
    } finally {
      setBriefBusy(false);
    }
  }

  async function handleToggleBriefAudio() {
    if (audioEl) {
      audioEl.pause();
      setAudioEl(null);
      return;
    }
    if (!briefResult) return;
    setTtsBusy(true);
    setError(null);
    try {
      const res = await studioApi.synthesizeSpeech(briefResult.content, 'Kore');
      const el = playWav(res.audio_base64, res.mime_type);
      el.addEventListener('ended', () => setAudioEl(null), { once: true });
      setAudioEl(el);
      await el.play();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Speech playback failed.');
    } finally {
      setTtsBusy(false);
    }
  }

  async function handleAddMemory() {
    const trimmed = newMemText.trim();
    if (!trimmed) return;
    setError(null);
    try {
      const created = await studioApi.addMemory(trimmed, newMemCat);
      setMemories((cur) => [created, ...cur]);
      setNewMemText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save memory.');
    }
  }

  async function handleAddNote() {
    if (!noteTitle.trim() || !noteBody.trim()) return;
    setError(null);
    try {
      const tags = noteTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const created = await studioApi.addNote(noteTitle, noteBody, tags);
      setNotes((cur) => [created, ...cur]);
      setNoteTitle('');
      setNoteBody('');
      setNoteTags('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save note.');
    }
  }

  async function handleAddSkill() {
    if (!skillSlug.trim() || !skillName.trim() || !skillPrompt.trim()) {
      setError('Slug, name, and prompt template are required.');
      return;
    }
    setError(null);
    try {
      const created = await studioApi.addSkill({
        slug: skillSlug,
        name: skillName,
        description: skillDesc || skillName,
        prompt_template: skillPrompt,
        default_mode: skillMode,
        web_search: skillSearch,
        deep_think: skillThink,
        use_tools: skillTools,
      });
      setSkills((cur) => [...cur, created]);
      setShowAddSkill(false);
      setSkillSlug('');
      setSkillName('');
      setSkillDesc('');
      setSkillPrompt('');
      onSkillsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create skill.');
    }
  }

  const TABS: Array<{ id: JarvisHubTab; label: string; icon: typeof Sun }> = [
    { id: 'briefing', label: 'Briefing', icon: Sun },
    { id: 'memory', label: 'Memory', icon: Brain },
    { id: 'skills', label: 'Skills', icon: Sparkles },
    { id: 'notes', label: 'Notes', icon: BookOpen },
    { id: 'traces', label: 'Traces', icon: Activity },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Jarvis Hub"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-[#121519] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <p className="text-sm font-semibold text-ivory">Jarvis Hub</p>
            <p className="text-xs text-quiet">
              Daily briefing, persistent memory, slash skills, knowledge notes &amp; run traces
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Jarvis Hub"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-surface-2 hover:text-ivory"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-4 py-2">
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-jade/15 text-ivory'
                    : 'text-ink-soft hover:bg-surface hover:text-ivory'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-jade' : ''}`} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mx-5 mt-3 rounded-xl border border-rust/45 bg-rust/10 px-4 py-2.5 text-xs text-rust">
            {error}
          </div>
        )}

        {/* Body */}
        <div className="tejaura-scroll flex-1 overflow-y-auto p-5">
          {/* 1. Morning Briefing */}
          {tab === 'briefing' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={briefFocus}
                  onChange={(e) => setBriefFocus(e.target.value)}
                  placeholder="Optional focus (e.g. AI launches, cricket, startups, exams)…"
                  className="h-10 flex-1 rounded-xl border border-line-strong bg-[#181c21] px-3.5 text-sm text-ivory placeholder:text-quiet focus:border-jade/55 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleGenerateBriefing()}
                  disabled={briefBusy}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-ivory px-4 text-xs font-semibold text-[#0d0f11] transition-colors hover:bg-white disabled:opacity-50"
                >
                  {briefBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sun className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{briefBusy ? 'Generating…' : 'Generate Morning Briefing'}</span>
                </button>
              </div>

              {!briefResult && !briefBusy && (
                <div className="rounded-xl border border-line bg-[#161a1f] p-8 text-center">
                  <Sun className="mx-auto h-7 w-7 text-amber" aria-hidden="true" />
                  <p className="mt-3 text-sm font-medium text-ivory">Your personal daily digest</p>
                  <p className="mt-1 text-xs text-quiet">
                    Combines live Google Search updates with your saved memories and notes, plus
                    one-click audio playback.
                  </p>
                </div>
              )}

              {briefResult && (
                <div className="space-y-4 rounded-xl border border-line bg-[#161a1f] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                    <span className="font-mono text-[11px] text-quiet tabular-nums">
                      Generated in {(briefResult.latency_ms / 1000).toFixed(1)}s
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleToggleBriefAudio()}
                      disabled={ttsBusy}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-xs font-medium text-ivory hover:border-jade/50 disabled:opacity-50"
                    >
                      {ttsBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-jade" aria-hidden="true" />
                      ) : audioEl ? (
                        <VolumeX className="h-3.5 w-3.5 text-rust" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
                      )}
                      <span>{audioEl ? 'Stop Audio' : 'Listen Aloud'}</span>
                    </button>
                  </div>
                  <StudioMessageContent content={briefResult.content} />
                  {briefResult.sources.length > 0 && (
                    <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                      {briefResult.sources.map((s) => (
                        <a
                          key={s.url}
                          href={s.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex max-w-[240px] items-center gap-1 rounded-lg border border-line bg-[#111417] px-2.5 py-1 text-xs text-ink-soft hover:text-ivory"
                        >
                          <span className="truncate">{s.title || s.url}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 2. Memory Vault */}
          {tab === 'memory' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  value={newMemCat}
                  onChange={(e) => setNewMemCat(e.target.value as StudioMemory['category'])}
                  aria-label="Memory category"
                  className="h-10 rounded-xl border border-line-strong bg-[#181c21] px-3 text-xs text-ivory focus:border-jade/55 focus:outline-none"
                >
                  <option value="fact">Fact</option>
                  <option value="preference">Preference</option>
                  <option value="project">Project</option>
                  <option value="goal">Goal</option>
                </select>
                <input
                  type="text"
                  value={newMemText}
                  onChange={(e) => setNewMemText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void handleAddMemory()}
                  placeholder="Something TEJAURA should remember across every chat…"
                  className="h-10 flex-1 rounded-xl border border-line-strong bg-[#181c21] px-3.5 text-sm text-ivory placeholder:text-quiet focus:border-jade/55 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleAddMemory()}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-ivory px-4 text-xs font-semibold text-[#0d0f11] hover:bg-white"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>Remember</span>
                </button>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-quiet" aria-hidden="true" />
                <input
                  type="search"
                  value={memSearch}
                  onChange={(e) => setMemSearch(e.target.value)}
                  placeholder="Filter saved memories…"
                  className="h-9 w-full rounded-lg border border-line bg-[#161a1f] pl-9 pr-3 text-xs text-ivory placeholder:text-quiet focus:border-line-strong focus:outline-none"
                />
              </div>

              {memories.length === 0 ? (
                <p className="py-8 text-center text-xs text-quiet">
                  No memories yet. Add a preference or tell chat &ldquo;remember that…&rdquo;.
                </p>
              ) : (
                <div className="divide-y divide-line rounded-xl border border-line bg-[#161a1f]">
                  {memories.map((m) => (
                    <div key={m.id} className="flex items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm ${m.enabled ? 'text-ivory' : 'text-quiet line-through'}`}>
                          {m.content}
                        </p>
                        <p className="mt-0.5 text-[11px] text-quiet">
                          {m.category} · {m.source === 'agent' ? 'saved by assistant' : 'added by you'}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            await studioApi.toggleMemory(m.id, !m.enabled);
                            setMemories((cur) =>
                              cur.map((item) =>
                                item.id === m.id ? { ...item, enabled: !m.enabled } : item,
                              ),
                            );
                          }}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            m.enabled ? 'bg-jade/15 text-jade' : 'bg-surface-2 text-quiet'
                          }`}
                        >
                          {m.enabled ? 'Active' : 'Paused'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await studioApi.deleteMemory(m.id);
                            setMemories((cur) => cur.filter((item) => item.id !== m.id));
                          }}
                          aria-label="Delete memory"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-quiet hover:bg-rust/15 hover:text-rust"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3. Slash Skills */}
          {tab === 'skills' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-ink-soft">
                  Type <code className="rounded bg-[#1e2329] px-1.5 py-0.5 font-mono text-jade">/</code>{' '}
                  in chat to invoke any skill instantly.
                </p>
                <button
                  type="button"
                  onClick={() => setShowAddSkill((s) => !s)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-ivory px-3.5 text-xs font-semibold text-[#0d0f11] hover:bg-white"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New Skill</span>
                </button>
              </div>

              {showAddSkill && (
                <div className="space-y-3 rounded-xl border border-jade/40 bg-[#161a1f] p-4">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      type="text"
                      value={skillSlug}
                      onChange={(e) => setSkillSlug(e.target.value)}
                      placeholder="Slash command (e.g. pitch)"
                      className="h-9 rounded-lg border border-line-strong bg-[#111417] px-3 text-xs text-ivory placeholder:text-quiet focus:outline-none"
                    />
                    <input
                      type="text"
                      value={skillName}
                      onChange={(e) => setSkillName(e.target.value)}
                      placeholder="Skill title (e.g. Startup Pitch)"
                      className="h-9 rounded-lg border border-line-strong bg-[#111417] px-3 text-xs text-ivory placeholder:text-quiet focus:outline-none"
                    />
                  </div>
                  <input
                    type="text"
                    value={skillDesc}
                    onChange={(e) => setSkillDesc(e.target.value)}
                    placeholder="Short description"
                    className="h-9 w-full rounded-lg border border-line-strong bg-[#111417] px-3 text-xs text-ivory placeholder:text-quiet focus:outline-none"
                  />
                  <textarea
                    value={skillPrompt}
                    onChange={(e) => setSkillPrompt(e.target.value)}
                    rows={3}
                    placeholder="Prompt template (use {{input}} where your typed text goes)"
                    className="w-full rounded-lg border border-line-strong bg-[#111417] p-3 text-xs text-ivory placeholder:text-quiet focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-3 text-xs text-ink-soft">
                    <select
                      value={skillMode}
                      onChange={(e) => setSkillMode(e.target.value as StudioMode)}
                      className="h-8 rounded-lg border border-line-strong bg-[#111417] px-2 text-xs text-ivory"
                    >
                      {STUDIO_MODES.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={skillSearch} onChange={(e) => setSkillSearch(e.target.checked)} />
                      Web search
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={skillThink} onChange={(e) => setSkillThink(e.target.checked)} />
                      Deep think
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={skillTools} onChange={(e) => setSkillTools(e.target.checked)} />
                      Tools
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleAddSkill()}
                      className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg bg-jade px-3 font-semibold text-[#0d0f11]"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Save Skill
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {skills.map((skill) => (
                  <div
                    key={skill.id}
                    className="flex flex-col justify-between rounded-xl border border-line bg-[#161a1f] p-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-ivory">{skill.name}</p>
                          <p className="font-mono text-[11px] text-jade">/{skill.slug}</p>
                        </div>
                        {!skill.builtin && (
                          <button
                            type="button"
                            onClick={async () => {
                              await studioApi.deleteSkill(skill.id);
                              setSkills((cur) => cur.filter((s) => s.id !== skill.id));
                              onSkillsChanged?.();
                            }}
                            aria-label={`Delete ${skill.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-quiet hover:bg-rust/15 hover:text-rust"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-ink-soft">
                        {skill.description}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5 text-[11px] text-quiet">
                      <span>
                        {[
                          skill.web_search ? 'Web' : null,
                          skill.deep_think ? 'Think' : null,
                          skill.use_tools ? 'Tools' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Chat'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onUseSkill(skill);
                          onClose();
                        }}
                        className="font-medium text-ivory hover:text-jade"
                      >
                        Use in chat
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 4. Personal Notes / Knowledge Base */}
          {tab === 'notes' && (
            <div className="space-y-4">
              <div className="space-y-2 rounded-xl border border-line bg-[#161a1f] p-4">
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Note title…"
                  className="h-9 w-full rounded-lg border border-line-strong bg-[#111417] px-3 text-sm text-ivory placeholder:text-quiet focus:outline-none"
                />
                <textarea
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  rows={3}
                  placeholder="Write a note, meeting summary, or reference snippet (searchable by the assistant's tools)…"
                  className="w-full rounded-lg border border-line-strong bg-[#111417] p-3 text-sm text-ivory placeholder:text-quiet focus:outline-none"
                />
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={noteTags}
                    onChange={(e) => setNoteTags(e.target.value)}
                    placeholder="Tags (comma-separated, optional)"
                    className="h-9 flex-1 rounded-lg border border-line-strong bg-[#111417] px-3 text-xs text-ivory placeholder:text-quiet focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddNote()}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-ivory px-4 text-xs font-semibold text-[#0d0f11] hover:bg-white"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Save Note
                  </button>
                </div>
              </div>

              {notes.length === 0 ? (
                <p className="py-8 text-center text-xs text-quiet">
                  No notes yet. Assistant can also save notes automatically during chat.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {notes.map((n) => (
                    <div key={n.id} className="rounded-xl border border-line bg-[#161a1f] p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-semibold text-ivory">{n.title}</p>
                          {n.tags.length > 0 && (
                            <p className="mt-0.5 text-[11px] text-quiet">{n.tags.join(' · ')}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await studioApi.deleteNote(n.id);
                            setNotes((cur) => cur.filter((item) => item.id !== n.id));
                          }}
                          aria-label={`Delete ${n.title}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-quiet hover:bg-rust/15 hover:text-rust"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-xs leading-6 text-ink-soft">
                        {n.content}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 5. Execution Traces & Efficiency */}
          {tab === 'traces' && (
            <div className="space-y-4">
              {traceStats && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-line bg-[#161a1f] p-3.5">
                    <p className="text-[11px] text-quiet">Total runs</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ivory">
                      {traceStats.total_runs}
                    </p>
                  </div>
                  <div className="rounded-xl border border-line bg-[#161a1f] p-3.5">
                    <p className="text-[11px] text-quiet">Avg latency</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ivory">
                      {traceStats.avg_latency_ms > 0 ? `${(traceStats.avg_latency_ms / 1000).toFixed(1)}s` : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-line bg-[#161a1f] p-3.5">
                    <p className="text-[11px] text-quiet">Tool calls</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-jade">
                      {traceStats.total_tool_calls}
                    </p>
                  </div>
                  <div className="rounded-xl border border-line bg-[#161a1f] p-3.5">
                    <p className="text-[11px] text-quiet">Feedback</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-ivory">
                      +{traceStats.positive_feedback} / -{traceStats.negative_feedback}
                    </p>
                  </div>
                </div>
              )}

              {traces.length === 0 ? (
                <p className="py-8 text-center text-xs text-quiet">
                  Execution traces appear automatically after each chat reply.
                </p>
              ) : (
                <div className="divide-y divide-line rounded-xl border border-line bg-[#161a1f]">
                  {traces.map((t) => (
                    <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-ivory">
                          {t.model_id} · {t.agent_preset}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-quiet">
                          <span>{(t.latency_ms / 1000).toFixed(2)}s</span>
                          <span>·</span>
                          <span>{t.output_chars} chars</span>
                          {t.tool_calls.length > 0 && (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1 text-jade">
                                <Wrench className="h-3 w-3" aria-hidden="true" />
                                {t.tool_calls.map((c) => c.name).join(', ')}
                              </span>
                            </>
                          )}
                          {t.source_count > 0 && (
                            <>
                              <span>·</span>
                              <span>{t.source_count} sources</span>
                            </>
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 text-quiet">
                        {t.rating === 1 && <ThumbsUp className="h-3.5 w-3.5 text-jade" aria-hidden="true" />}
                        {t.rating === -1 && <ThumbsDown className="h-3.5 w-3.5 text-rust" aria-hidden="true" />}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
