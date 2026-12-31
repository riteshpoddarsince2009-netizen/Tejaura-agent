import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface StudioAttachmentMeta {
  id: string;
  name: string;
  mime_type: string;
  kind: 'image' | 'video' | 'audio' | 'document';
  size_bytes: number;
  preview_data_url?: string;
}

export interface StudioSourceItem {
  url: string;
  title?: string;
}

export interface StudioToolTrace {
  name: string;
  args: Record<string, unknown>;
  result_preview: string;
  duration_ms: number;
  ok: boolean;
}

export interface StudioMessageRecord {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  content: string;
  thought_summary?: string | null;
  sources?: StudioSourceItem[];
  attachments?: StudioAttachmentMeta[];
  tool_traces?: StudioToolTrace[];
  trace_id?: string | null;
  latency_ms?: number | null;
  rating?: number | null;
  model_id?: string | null;
  mode?: string | null;
  created_at: string;
}

export interface StudioThreadRecord {
  id: string;
  title: string;
  model: string;
  mode: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface StudioMemoryRecord {
  id: string;
  category: 'preference' | 'fact' | 'project' | 'goal';
  content: string;
  source: 'user' | 'agent';
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface StudioNoteRecord {
  id: string;
  title: string;
  content: string;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface StudioSkillRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  prompt_template: string;
  default_mode: string;
  web_search: boolean;
  deep_think: boolean;
  use_tools: boolean;
  builtin: boolean;
  created_at: string;
}

export interface StudioTraceRecord {
  id: string;
  thread_id: string;
  message_id: string;
  agent_preset: string;
  model_id: string;
  latency_ms: number;
  tool_calls: StudioToolTrace[];
  source_count: number;
  output_chars: number;
  rating: number | null;
  created_at: string;
}

const BUILTIN_SKILLS: Array<{
  id: string;
  slug: string;
  name: string;
  description: string;
  prompt_template: string;
  default_mode: string;
  web_search: boolean;
  deep_think: boolean;
  use_tools: boolean;
}> = [
  {
    id: 'skill_builtin_research',
    slug: 'research',
    name: 'Deep Research',
    description: 'Multi-source cited research report with key takeaways and comparisons.',
    prompt_template:
      'Run deep research on: {{input}}. Structure the output with: 1) Executive Summary, 2) Key Findings with inline citations, 3) Comparison Table if helpful, 4) Risks/Unknowns, and 5) Recommended Next Steps.',
    default_mode: 'general',
    web_search: true,
    deep_think: true,
    use_tools: true,
  },
  {
    id: 'skill_builtin_brief',
    slug: 'brief',
    name: 'Daily Briefing',
    description: 'Morning digest combining live news, your notes, and action priorities.',
    prompt_template:
      'Create a concise Morning Briefing covering today’s date, top important AI/tech news (with sources), and practical focus priorities based on my saved memories and notes. Topic focus: {{input}}',
    default_mode: 'general',
    web_search: true,
    deep_think: false,
    use_tools: true,
  },
  {
    id: 'skill_builtin_orchestrate',
    slug: 'plan',
    name: 'Action Planner',
    description: 'Breaks any big goal into milestones, risks, and ready-to-run steps.',
    prompt_template:
      'Act as an orchestrator and build an executable step-by-step plan for: {{input}}. Include milestones, dependencies, time estimates, risks, and save key decisions as a note if helpful.',
    default_mode: 'general',
    web_search: false,
    deep_think: true,
    use_tools: true,
  },
  {
    id: 'skill_builtin_code_review',
    slug: 'review',
    name: 'Code & Design Review',
    description: 'Audits code or UI ideas for bugs, performance, and cleaner structure.',
    prompt_template:
      'Review the following thoroughly for bugs, edge cases, security issues, performance, and cleaner architecture. Provide concrete improved code where useful:\n\n{{input}}',
    default_mode: 'code',
    web_search: false,
    deep_think: true,
    use_tools: false,
  },
  {
    id: 'skill_builtin_remember',
    slug: 'remember',
    name: 'Save to Memory',
    description: 'Stores a personal preference, fact, or project goal across all chats.',
    prompt_template:
      'Use the save_memory tool to store this important detail about me or my work, then confirm briefly what you saved: {{input}}',
    default_mode: 'general',
    web_search: false,
    deep_think: false,
    use_tools: true,
  },
  {
    id: 'skill_builtin_hinglish',
    slug: 'hinglish',
    name: 'Explain in Hinglish',
    description: 'Breaks down any hard concept simply in Roman Hindi + English.',
    prompt_template:
      'Explain this clearly in easy everyday Hinglish with a practical real-life example and quick summary points: {{input}}',
    default_mode: 'hinglish',
    web_search: false,
    deep_think: false,
    use_tools: false,
  },
];

function nowIso(): string {
  return new Date().toISOString();
}

export class StudioStore {
  private readonly db: DatabaseSync;

  constructor(stateDir: string) {
    const resolvedDir = path.resolve(process.cwd(), stateDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    const dbPath = path.join(resolvedDir, 'studio.sqlite');
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS studio_threads (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        model TEXT NOT NULL DEFAULT 'balanced',
        mode TEXT NOT NULL DEFAULT 'general',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS studio_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        thought_summary TEXT,
        sources_json TEXT,
        attachments_json TEXT,
        model_id TEXT,
        mode TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (thread_id) REFERENCES studio_threads(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_studio_messages_thread
        ON studio_messages(thread_id, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_studio_threads_updated
        ON studio_threads(updated_at DESC);

      CREATE TABLE IF NOT EXISTS studio_memories (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL DEFAULT 'fact',
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'user',
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS studio_notes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS studio_skills (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        prompt_template TEXT NOT NULL,
        default_mode TEXT NOT NULL DEFAULT 'general',
        web_search INTEGER NOT NULL DEFAULT 0,
        deep_think INTEGER NOT NULL DEFAULT 0,
        use_tools INTEGER NOT NULL DEFAULT 1,
        builtin INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS studio_traces (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        agent_preset TEXT NOT NULL,
        model_id TEXT NOT NULL,
        latency_ms INTEGER NOT NULL,
        tool_calls_json TEXT NOT NULL DEFAULT '[]',
        source_count INTEGER NOT NULL DEFAULT 0,
        output_chars INTEGER NOT NULL DEFAULT 0,
        rating INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_studio_traces_created
        ON studio_traces(created_at DESC);
    `);

    // Additive columns on existing studio_messages table
    this.ensureMessageColumn('tool_traces_json', 'TEXT');
    this.ensureMessageColumn('trace_id', 'TEXT');
    this.ensureMessageColumn('latency_ms', 'INTEGER');
    this.ensureMessageColumn('rating', 'INTEGER');

    this.seedBuiltinSkills();
  }

  private ensureMessageColumn(name: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(studio_messages)`).all() as unknown as Array<{
      name: string;
    }>;
    if (!cols.some((c) => c.name === name)) {
      this.db.exec(`ALTER TABLE studio_messages ADD COLUMN ${name} ${definition};`);
    }
  }

  private seedBuiltinSkills(): void {
    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO studio_skills (
        id, slug, name, description, prompt_template, default_mode,
        web_search, deep_think, use_tools, builtin, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    );
    const ts = nowIso();
    for (const s of BUILTIN_SKILLS) {
      insert.run(
        s.id,
        s.slug,
        s.name,
        s.description,
        s.prompt_template,
        s.default_mode,
        s.web_search ? 1 : 0,
        s.deep_think ? 1 : 0,
        s.use_tools ? 1 : 0,
        ts,
      );
    }
  }

  // ---- Threads & Messages ----

  listThreads(search = ''): StudioThreadRecord[] {
    const trimmed = search.trim().toLowerCase();
    if (trimmed) {
      const pattern = `%${trimmed}%`;
      return this.db
        .prepare(
          `SELECT t.id, t.title, t.model, t.mode, t.created_at, t.updated_at,
                  (SELECT COUNT(*) FROM studio_messages m WHERE m.thread_id = t.id) AS message_count
           FROM studio_threads t
           WHERE LOWER(t.title) LIKE ?
              OR EXISTS (
                SELECT 1 FROM studio_messages m
                WHERE m.thread_id = t.id AND LOWER(m.content) LIKE ?
              )
           ORDER BY t.updated_at DESC
           LIMIT 100`,
        )
        .all(pattern, pattern) as unknown as StudioThreadRecord[];
    }

    return this.db
      .prepare(
        `SELECT t.id, t.title, t.model, t.mode, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM studio_messages m WHERE m.thread_id = t.id) AS message_count
         FROM studio_threads t
         ORDER BY t.updated_at DESC
         LIMIT 100`,
      )
      .all() as unknown as StudioThreadRecord[];
  }

  getThread(threadId: string): StudioThreadRecord | null {
    const row = this.db
      .prepare(
        `SELECT t.id, t.title, t.model, t.mode, t.created_at, t.updated_at,
                (SELECT COUNT(*) FROM studio_messages m WHERE m.thread_id = t.id) AS message_count
         FROM studio_threads t
         WHERE t.id = ?`,
      )
      .get(threadId) as unknown as StudioThreadRecord | undefined;
    return row ?? null;
  }

  createThread(input: { title?: string; model?: string; mode?: string } = {}): StudioThreadRecord {
    const id = `sth_${crypto.randomUUID().replace(/-/g, '')}`;
    const ts = nowIso();
    const title = (input.title ?? 'New chat').trim().slice(0, 120) || 'New chat';
    const model = (input.model ?? 'balanced').trim().slice(0, 40) || 'balanced';
    const mode = (input.mode ?? 'general').trim().slice(0, 40) || 'general';
    this.db
      .prepare(
        `INSERT INTO studio_threads (id, title, model, mode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, title, model, mode, ts, ts);
    return { id, title, model, mode, created_at: ts, updated_at: ts, message_count: 0 };
  }

  renameThread(threadId: string, title: string): StudioThreadRecord | null {
    const cleaned = title.trim().slice(0, 120);
    if (!cleaned) return null;
    const result = this.db
      .prepare(`UPDATE studio_threads SET title = ?, updated_at = ? WHERE id = ?`)
      .run(cleaned, nowIso(), threadId);
    if (result.changes === 0) return null;
    return this.getThread(threadId);
  }

  deleteThread(threadId: string): boolean {
    const result = this.db.prepare(`DELETE FROM studio_threads WHERE id = ?`).run(threadId);
    return Number(result.changes) > 0;
  }

  listMessages(threadId: string): StudioMessageRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, role, content, thought_summary, sources_json,
                attachments_json, tool_traces_json, trace_id, latency_ms, rating,
                model_id, mode, created_at
         FROM studio_messages
         WHERE thread_id = ?
         ORDER BY created_at ASC`,
      )
      .all(threadId) as unknown as Array<{
      id: string;
      thread_id: string;
      role: 'user' | 'assistant';
      content: string;
      thought_summary: string | null;
      sources_json: string | null;
      attachments_json: string | null;
      tool_traces_json: string | null;
      trace_id: string | null;
      latency_ms: number | null;
      rating: number | null;
      model_id: string | null;
      mode: string | null;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      thread_id: row.thread_id,
      role: row.role,
      content: row.content,
      thought_summary: row.thought_summary,
      sources: row.sources_json ? (JSON.parse(row.sources_json) as StudioSourceItem[]) : [],
      attachments: row.attachments_json
        ? (JSON.parse(row.attachments_json) as StudioAttachmentMeta[])
        : [],
      tool_traces: row.tool_traces_json
        ? (JSON.parse(row.tool_traces_json) as StudioToolTrace[])
        : [],
      trace_id: row.trace_id,
      latency_ms: row.latency_ms,
      rating: row.rating,
      model_id: row.model_id,
      mode: row.mode,
      created_at: row.created_at,
    }));
  }

  appendMessage(input: {
    id?: string;
    thread_id: string;
    role: 'user' | 'assistant';
    content: string;
    thought_summary?: string | null;
    sources?: StudioSourceItem[];
    attachments?: StudioAttachmentMeta[];
    tool_traces?: StudioToolTrace[];
    trace_id?: string | null;
    latency_ms?: number | null;
    model_id?: string | null;
    mode?: string | null;
  }): StudioMessageRecord {
    const id = input.id ?? `smsg_${crypto.randomUUID().replace(/-/g, '')}`;
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO studio_messages (
          id, thread_id, role, content, thought_summary, sources_json,
          attachments_json, tool_traces_json, trace_id, latency_ms, rating,
          model_id, mode, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
      )
      .run(
        id,
        input.thread_id,
        input.role,
        input.content,
        input.thought_summary ?? null,
        input.sources && input.sources.length > 0 ? JSON.stringify(input.sources) : null,
        input.attachments && input.attachments.length > 0
          ? JSON.stringify(input.attachments)
          : null,
        input.tool_traces && input.tool_traces.length > 0
          ? JSON.stringify(input.tool_traces)
          : null,
        input.trace_id ?? null,
        input.latency_ms ?? null,
        input.model_id ?? null,
        input.mode ?? null,
        ts,
      );
    this.db
      .prepare(`UPDATE studio_threads SET updated_at = ? WHERE id = ?`)
      .run(ts, input.thread_id);
    return {
      id,
      thread_id: input.thread_id,
      role: input.role,
      content: input.content,
      thought_summary: input.thought_summary ?? null,
      sources: input.sources ?? [],
      attachments: input.attachments ?? [],
      tool_traces: input.tool_traces ?? [],
      trace_id: input.trace_id ?? null,
      latency_ms: input.latency_ms ?? null,
      rating: null,
      model_id: input.model_id ?? null,
      mode: input.mode ?? null,
      created_at: ts,
    };
  }

  truncateFromMessage(threadId: string, messageId: string): boolean {
    const row = this.db
      .prepare(`SELECT created_at FROM studio_messages WHERE id = ? AND thread_id = ?`)
      .get(messageId, threadId) as unknown as { created_at: string } | undefined;
    if (!row) return false;
    this.db
      .prepare(`DELETE FROM studio_messages WHERE thread_id = ? AND created_at >= ?`)
      .run(threadId, row.created_at);
    return true;
  }

  // ---- Memories ----

  listMemories(search = ''): StudioMemoryRecord[] {
    const trimmed = search.trim().toLowerCase();
    const rows = trimmed
      ? (this.db
          .prepare(
            `SELECT id, category, content, source, enabled, created_at, updated_at
             FROM studio_memories
             WHERE LOWER(content) LIKE ? OR LOWER(category) LIKE ?
             ORDER BY updated_at DESC
             LIMIT 200`,
          )
          .all(`%${trimmed}%`, `%${trimmed}%`) as unknown as Array<
          Omit<StudioMemoryRecord, 'enabled'> & { enabled: number }
        >)
      : (this.db
          .prepare(
            `SELECT id, category, content, source, enabled, created_at, updated_at
             FROM studio_memories
             ORDER BY updated_at DESC
             LIMIT 200`,
          )
          .all() as unknown as Array<Omit<StudioMemoryRecord, 'enabled'> & { enabled: number }>);

    return rows.map((r) => ({ ...r, enabled: Boolean(r.enabled) }));
  }

  getActiveMemories(limit = 30): StudioMemoryRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, category, content, source, enabled, created_at, updated_at
         FROM studio_memories
         WHERE enabled = 1
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as Array<Omit<StudioMemoryRecord, 'enabled'> & { enabled: number }>;
    return rows.map((r) => ({ ...r, enabled: Boolean(r.enabled) }));
  }

  addMemory(input: {
    content: string;
    category?: StudioMemoryRecord['category'];
    source?: StudioMemoryRecord['source'];
  }): StudioMemoryRecord {
    const content = input.content.trim().slice(0, 600);
    const category = input.category ?? 'fact';
    const source = input.source ?? 'user';
    const id = `smem_${crypto.randomUUID().replace(/-/g, '')}`;
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO studio_memories (id, category, content, source, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, category, content, source, ts, ts);
    return { id, category, content, source, enabled: true, created_at: ts, updated_at: ts };
  }

  toggleMemory(id: string, enabled: boolean): boolean {
    const res = this.db
      .prepare(`UPDATE studio_memories SET enabled = ?, updated_at = ? WHERE id = ?`)
      .run(enabled ? 1 : 0, nowIso(), id);
    return Number(res.changes) > 0;
  }

  deleteMemory(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM studio_memories WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  // ---- Notes / Personal Knowledge Base ----

  listNotes(search = ''): StudioNoteRecord[] {
    const trimmed = search.trim().toLowerCase();
    const rows = trimmed
      ? (this.db
          .prepare(
            `SELECT id, title, content, tags_json, created_at, updated_at
             FROM studio_notes
             WHERE LOWER(title) LIKE ? OR LOWER(content) LIKE ?
             ORDER BY updated_at DESC
             LIMIT 100`,
          )
          .all(`%${trimmed}%`, `%${trimmed}%`) as unknown as Array<{
          id: string;
          title: string;
          content: string;
          tags_json: string;
          created_at: string;
          updated_at: string;
        }>)
      : (this.db
          .prepare(
            `SELECT id, title, content, tags_json, created_at, updated_at
             FROM studio_notes
             ORDER BY updated_at DESC
             LIMIT 100`,
          )
          .all() as unknown as Array<{
          id: string;
          title: string;
          content: string;
          tags_json: string;
          created_at: string;
          updated_at: string;
        }>);

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      content: r.content,
      tags: JSON.parse(r.tags_json || '[]') as string[],
      created_at: r.created_at,
      updated_at: r.updated_at,
    }));
  }

  addNote(input: { title: string; content: string; tags?: string[] }): StudioNoteRecord {
    const id = `snote_${crypto.randomUUID().replace(/-/g, '')}`;
    const ts = nowIso();
    const title = input.title.trim().slice(0, 140) || 'Untitled Note';
    const content = input.content.trim().slice(0, 12_000);
    const tags = (input.tags ?? []).map((t) => t.trim()).filter(Boolean).slice(0, 10);
    this.db
      .prepare(
        `INSERT INTO studio_notes (id, title, content, tags_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, title, content, JSON.stringify(tags), ts, ts);
    return { id, title, content, tags, created_at: ts, updated_at: ts };
  }

  deleteNote(id: string): boolean {
    const res = this.db.prepare(`DELETE FROM studio_notes WHERE id = ?`).run(id);
    return Number(res.changes) > 0;
  }

  // ---- Skills ----

  listSkills(): StudioSkillRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, slug, name, description, prompt_template, default_mode,
                web_search, deep_think, use_tools, builtin, created_at
         FROM studio_skills
         ORDER BY builtin DESC, name ASC`,
      )
      .all() as unknown as Array<{
      id: string;
      slug: string;
      name: string;
      description: string;
      prompt_template: string;
      default_mode: string;
      web_search: number;
      deep_think: number;
      use_tools: number;
      builtin: number;
      created_at: string;
    }>;

    return rows.map((r) => ({
      ...r,
      web_search: Boolean(r.web_search),
      deep_think: Boolean(r.deep_think),
      use_tools: Boolean(r.use_tools),
      builtin: Boolean(r.builtin),
    }));
  }

  addSkill(input: {
    slug: string;
    name: string;
    description: string;
    prompt_template: string;
    default_mode?: string;
    web_search?: boolean;
    deep_think?: boolean;
    use_tools?: boolean;
  }): StudioSkillRecord {
    const id = `sskill_${crypto.randomUUID().replace(/-/g, '')}`;
    const slug = input.slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO studio_skills (
          id, slug, name, description, prompt_template, default_mode,
          web_search, deep_think, use_tools, builtin, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        id,
        slug || `skill-${id.slice(-6)}`,
        input.name.trim().slice(0, 60),
        input.description.trim().slice(0, 200),
        input.prompt_template.trim().slice(0, 4000),
        input.default_mode ?? 'general',
        input.web_search ? 1 : 0,
        input.deep_think ? 1 : 0,
        input.use_tools !== false ? 1 : 0,
        ts,
      );
    return {
      id,
      slug: slug || `skill-${id.slice(-6)}`,
      name: input.name.trim().slice(0, 60),
      description: input.description.trim().slice(0, 200),
      prompt_template: input.prompt_template.trim().slice(0, 4000),
      default_mode: input.default_mode ?? 'general',
      web_search: Boolean(input.web_search),
      deep_think: Boolean(input.deep_think),
      use_tools: input.use_tools !== false,
      builtin: false,
      created_at: ts,
    };
  }

  deleteSkill(id: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM studio_skills WHERE id = ? AND builtin = 0`)
      .run(id);
    return Number(res.changes) > 0;
  }

  // ---- Traces & Feedback Loop ----

  recordTrace(input: {
    thread_id: string;
    message_id: string;
    agent_preset: string;
    model_id: string;
    latency_ms: number;
    tool_calls: StudioToolTrace[];
    source_count: number;
    output_chars: number;
  }): StudioTraceRecord {
    const id = `strace_${crypto.randomUUID().replace(/-/g, '')}`;
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO studio_traces (
          id, thread_id, message_id, agent_preset, model_id, latency_ms,
          tool_calls_json, source_count, output_chars, rating, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        id,
        input.thread_id,
        input.message_id,
        input.agent_preset,
        input.model_id,
        Math.max(0, Math.round(input.latency_ms)),
        JSON.stringify(input.tool_calls),
        input.source_count,
        input.output_chars,
        ts,
      );
    this.db
      .prepare(`UPDATE studio_messages SET trace_id = ?, latency_ms = ? WHERE id = ?`)
      .run(id, Math.max(0, Math.round(input.latency_ms)), input.message_id);
    return {
      id,
      thread_id: input.thread_id,
      message_id: input.message_id,
      agent_preset: input.agent_preset,
      model_id: input.model_id,
      latency_ms: Math.max(0, Math.round(input.latency_ms)),
      tool_calls: input.tool_calls,
      source_count: input.source_count,
      output_chars: input.output_chars,
      rating: null,
      created_at: ts,
    };
  }

  setTraceRating(traceId: string, rating: 1 | -1): boolean {
    const res = this.db
      .prepare(`UPDATE studio_traces SET rating = ? WHERE id = ?`)
      .run(rating, traceId);
    this.db
      .prepare(`UPDATE studio_messages SET rating = ? WHERE trace_id = ?`)
      .run(rating, traceId);
    return Number(res.changes) > 0;
  }

  listTraces(limit = 50): StudioTraceRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, thread_id, message_id, agent_preset, model_id, latency_ms,
                tool_calls_json, source_count, output_chars, rating, created_at
         FROM studio_traces
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as Array<{
      id: string;
      thread_id: string;
      message_id: string;
      agent_preset: string;
      model_id: string;
      latency_ms: number;
      tool_calls_json: string;
      source_count: number;
      output_chars: number;
      rating: number | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      thread_id: r.thread_id,
      message_id: r.message_id,
      agent_preset: r.agent_preset,
      model_id: r.model_id,
      latency_ms: r.latency_ms,
      tool_calls: JSON.parse(r.tool_calls_json || '[]') as StudioToolTrace[],
      source_count: r.source_count,
      output_chars: r.output_chars,
      rating: r.rating,
      created_at: r.created_at,
    }));
  }

  getTraceStats(): {
    total_runs: number;
    avg_latency_ms: number;
    total_tool_calls: number;
    positive_feedback: number;
    negative_feedback: number;
  } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total_runs,
                COALESCE(AVG(latency_ms), 0) AS avg_latency_ms,
                COALESCE(SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END), 0) AS positive_feedback,
                COALESCE(SUM(CASE WHEN rating = -1 THEN 1 ELSE 0 END), 0) AS negative_feedback
         FROM studio_traces`,
      )
      .get() as unknown as {
      total_runs: number;
      avg_latency_ms: number;
      positive_feedback: number;
      negative_feedback: number;
    };
    const traces = this.listTraces(200);
    const totalToolCalls = traces.reduce((acc, t) => acc + t.tool_calls.length, 0);
    return {
      total_runs: Number(row.total_runs ?? 0),
      avg_latency_ms: Math.round(Number(row.avg_latency_ms ?? 0)),
      total_tool_calls: totalToolCalls,
      positive_feedback: Number(row.positive_feedback ?? 0),
      negative_feedback: Number(row.negative_feedback ?? 0),
    };
  }

  close(): void {
    this.db.close();
  }
}
