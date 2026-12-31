export type StudioModelTier = 'fast' | 'balanced' | 'deep';
export type StudioMode = 'general' | 'code' | 'write' | 'study' | 'data' | 'hinglish';

export interface StudioSource {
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

export interface StudioAttachmentMeta {
  id: string;
  name: string;
  mime_type: string;
  kind: 'image' | 'video' | 'audio' | 'document';
  size_bytes: number;
  preview_data_url?: string;
}

export interface StudioAttachmentPayload extends StudioAttachmentMeta {
  base64?: string;
  text_content?: string;
  local_preview_url?: string;
  status: 'reading' | 'ready' | 'error';
  error?: string;
}

export interface StudioMessage {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  content: string;
  thought_summary?: string | null;
  sources?: StudioSource[];
  attachments?: StudioAttachmentMeta[];
  tool_traces?: StudioToolTrace[];
  trace_id?: string | null;
  latency_ms?: number | null;
  rating?: number | null;
  model_id?: string | null;
  mode?: string | null;
  created_at: string;
}

export interface StudioThread {
  id: string;
  title: string;
  model: string;
  mode: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface StudioMemory {
  id: string;
  category: 'preference' | 'fact' | 'project' | 'goal';
  content: string;
  source: 'user' | 'agent';
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface StudioNote {
  id: string;
  title: string;
  content: string;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface StudioSkill {
  id: string;
  slug: string;
  name: string;
  description: string;
  prompt_template: string;
  default_mode: StudioMode;
  web_search: boolean;
  deep_think: boolean;
  use_tools: boolean;
  builtin: boolean;
  created_at: string;
}

export interface StudioTrace {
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

export interface StudioTraceStats {
  total_runs: number;
  avg_latency_ms: number;
  total_tool_calls: number;
  positive_feedback: number;
  negative_feedback: number;
}

export interface StudioStatus {
  configured: boolean;
  models: Array<{ tier: StudioModelTier; id: string; label: string; description: string }>;
  supported_modalities: string[];
  features: string[];
}

export const STUDIO_MODES: Array<{ id: StudioMode; label: string; hint: string }> = [
  { id: 'general', label: 'General', hint: 'Balanced chat & multimodal' },
  { id: 'code', label: 'Code', hint: 'Apps, scripts & live Canvas' },
  { id: 'write', label: 'Write', hint: 'Essays, emails & polish' },
  { id: 'study', label: 'Study', hint: 'Step-by-step tutor' },
  { id: 'data', label: 'Analyze', hint: 'PDFs, CSVs & charts' },
  { id: 'hinglish', label: 'Hinglish', hint: 'Friendly Roman Hindi' },
];

export const MAX_INLINE_FILE_BYTES = 18 * 1024 * 1024;

function guessKind(file: File): StudioAttachmentMeta['kind'] {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/.test(name)) return 'image';
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi)$/.test(name)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/.test(name)) return 'audio';
  return 'document';
}

function isTextFile(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  return (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    /\.(txt|md|markdown|csv|tsv|json|xml|yaml|yml|toml|ini|log|sql|py|js|jsx|ts|tsx|html|css|scss|java|c|cpp|h|go|rs|sh|php|rb|swift|kt)$/.test(
      name,
    )
  );
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function createImageThumbnail(file: File): Promise<string | undefined> {
  if (!file.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return undefined;
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image preview failed'));
        el.src = objectUrl;
      });
      const maxDim = 560;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
      canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      return dataUrl.length <= 580_000 ? dataUrl : undefined;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return undefined;
  }
}

export async function prepareStudioAttachment(file: File): Promise<StudioAttachmentPayload> {
  const id = `att_${crypto.randomUUID().slice(0, 12)}`;
  const kind = guessKind(file);
  const mimeType =
    file.type || (kind === 'image' ? 'image/png' : kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'application/octet-stream');

  if (file.size > MAX_INLINE_FILE_BYTES) {
    return {
      id,
      name: file.name,
      mime_type: mimeType,
      kind,
      size_bytes: file.size,
      status: 'error',
      error: `File exceeds ${Math.round(MAX_INLINE_FILE_BYTES / (1024 * 1024))} MB limit.`,
    };
  }

  try {
    const localPreviewUrl =
      kind === 'image' || kind === 'video' || kind === 'audio' ? URL.createObjectURL(file) : undefined;

    if (kind === 'document' && isTextFile(file)) {
      const text = await file.text();
      return { id, name: file.name, mime_type: mimeType || 'text/plain', kind, size_bytes: file.size, text_content: text.slice(0, 110_000), status: 'ready' };
    }

    const buffer = await file.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);
    const previewDataUrl = kind === 'image' ? await createImageThumbnail(file) : undefined;

    return {
      id,
      name: file.name,
      mime_type: mimeType,
      kind,
      size_bytes: file.size,
      base64,
      preview_data_url: previewDataUrl,
      local_preview_url: localPreviewUrl,
      status: 'ready',
    };
  } catch (err) {
    return {
      id,
      name: file.name,
      mime_type: mimeType,
      kind,
      size_bytes: file.size,
      status: 'error',
      error: err instanceof Error ? err.message : 'Unable to read file.',
    };
  }
}

export class StudioAuthError extends Error {
  readonly status = 401;
  constructor(message = 'Owner sign-in required to access TEJAURA Studio.') {
    super(message);
    this.name = 'StudioAuthError';
  }
}

function studioFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    headers.set('X-TEJAURA-CSRF', '1');
  }
  return fetch(input, {
    ...init,
    credentials: 'same-origin',
    headers,
  });
}

async function assertStudioResponse(res: Response, fallback: string): Promise<void> {
  if (res.status === 401) {
    throw new StudioAuthError();
  }
  if (!res.ok) {
    let msg = fallback;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
}

export const studioApi = {
  async getStatus(): Promise<StudioStatus & { auth_required?: boolean }> {
    const res = await studioFetch('/api/studio/status');
    const data = (await res.json()) as { ok: boolean; auth_required?: boolean; gemini?: StudioStatus };
    if (!res.ok || !data.ok || !data.gemini) throw new Error('Unable to reach TEJAURA Studio.');
    return { ...data.gemini, auth_required: data.auth_required };
  },

  async listThreads(query = ''): Promise<StudioThread[]> {
    const params = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    const res = await studioFetch(`/api/studio/threads${params}`);
    if (res.status === 401) throw new StudioAuthError();
    const data = (await res.json()) as { ok: boolean; threads?: StudioThread[] };
    return res.ok && data.ok ? (data.threads ?? []) : [];
  },

  async getThread(threadId: string): Promise<{ thread: StudioThread; messages: StudioMessage[] }> {
    const res = await studioFetch(`/api/studio/threads/${encodeURIComponent(threadId)}`);
    await assertStudioResponse(res, 'Thread not found.');
    const data = (await res.json()) as { ok: boolean; thread?: StudioThread; messages?: StudioMessage[]; error?: string };
    if (!data.ok || !data.thread) throw new Error(data.error ?? 'Thread not found.');
    return { thread: data.thread, messages: data.messages ?? [] };
  },

  async renameThread(threadId: string, title: string): Promise<StudioThread> {
    const res = await studioFetch(`/api/studio/threads/${encodeURIComponent(threadId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    await assertStudioResponse(res, 'Unable to rename chat.');
    const data = (await res.json()) as { ok: boolean; thread?: StudioThread; error?: string };
    if (!data.ok || !data.thread) throw new Error(data.error ?? 'Unable to rename chat.');
    return data.thread;
  },

  async deleteThread(threadId: string): Promise<void> {
    const res = await studioFetch(`/api/studio/threads/${encodeURIComponent(threadId)}`, { method: 'DELETE' });
    await assertStudioResponse(res, 'Unable to delete chat.');
  },

  // ---- Memories ----
  async listMemories(query = ''): Promise<StudioMemory[]> {
    const params = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    const res = await studioFetch(`/api/studio/memories${params}`);
    if (res.status === 401) throw new StudioAuthError();
    const data = (await res.json()) as { ok: boolean; memories?: StudioMemory[] };
    return res.ok && data.ok ? (data.memories ?? []) : [];
  },

  async addMemory(content: string, category: StudioMemory['category'] = 'fact'): Promise<StudioMemory> {
    const res = await studioFetch('/api/studio/memories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, category }),
    });
    await assertStudioResponse(res, 'Unable to save memory.');
    const data = (await res.json()) as { ok: boolean; memory?: StudioMemory; error?: string };
    if (!data.ok || !data.memory) throw new Error(data.error ?? 'Unable to save memory.');
    return data.memory;
  },

  async toggleMemory(id: string, enabled: boolean): Promise<void> {
    const res = await studioFetch(`/api/studio/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    await assertStudioResponse(res, 'Unable to update memory.');
  },

  async deleteMemory(id: string): Promise<void> {
    const res = await studioFetch(`/api/studio/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await assertStudioResponse(res, 'Unable to delete memory.');
  },

  // ---- Notes ----
  async listNotes(query = ''): Promise<StudioNote[]> {
    const params = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
    const res = await studioFetch(`/api/studio/notes${params}`);
    if (res.status === 401) throw new StudioAuthError();
    const data = (await res.json()) as { ok: boolean; notes?: StudioNote[] };
    return res.ok && data.ok ? (data.notes ?? []) : [];
  },

  async addNote(title: string, content: string, tags: string[] = []): Promise<StudioNote> {
    const res = await studioFetch('/api/studio/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, content, tags }),
    });
    await assertStudioResponse(res, 'Unable to save note.');
    const data = (await res.json()) as { ok: boolean; note?: StudioNote; error?: string };
    if (!data.ok || !data.note) throw new Error(data.error ?? 'Unable to save note.');
    return data.note;
  },

  async deleteNote(id: string): Promise<void> {
    const res = await studioFetch(`/api/studio/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await assertStudioResponse(res, 'Unable to delete note.');
  },

  // ---- Skills ----
  async listSkills(): Promise<StudioSkill[]> {
    const res = await studioFetch('/api/studio/skills');
    if (res.status === 401) throw new StudioAuthError();
    const data = (await res.json()) as { ok: boolean; skills?: StudioSkill[] };
    return res.ok && data.ok ? (data.skills ?? []) : [];
  },

  async addSkill(input: {
    slug: string;
    name: string;
    description: string;
    prompt_template: string;
    default_mode: StudioMode;
    web_search: boolean;
    deep_think: boolean;
    use_tools: boolean;
  }): Promise<StudioSkill> {
    const res = await studioFetch('/api/studio/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    await assertStudioResponse(res, 'Unable to create skill.');
    const data = (await res.json()) as { ok: boolean; skill?: StudioSkill; error?: string };
    if (!data.ok || !data.skill) throw new Error(data.error ?? 'Unable to create skill.');
    return data.skill;
  },

  async deleteSkill(id: string): Promise<void> {
    const res = await studioFetch(`/api/studio/skills/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await assertStudioResponse(res, 'Unable to delete skill.');
  },

  // ---- Traces & Feedback ----
  async listTraces(): Promise<{ traces: StudioTrace[]; stats: StudioTraceStats }> {
    const res = await studioFetch('/api/studio/traces');
    if (res.status === 401) throw new StudioAuthError();
    const data = (await res.json()) as { ok: boolean; traces?: StudioTrace[]; stats?: StudioTraceStats };
    return {
      traces: data.traces ?? [],
      stats: data.stats ?? {
        total_runs: 0,
        avg_latency_ms: 0,
        total_tool_calls: 0,
        positive_feedback: 0,
        negative_feedback: 0,
      },
    };
  },

  async submitFeedback(traceId: string, rating: 1 | -1): Promise<void> {
    const res = await studioFetch(`/api/studio/traces/${encodeURIComponent(traceId)}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rating }),
    });
    await assertStudioResponse(res, 'Unable to record feedback.');
  },

  // ---- Morning Briefing ----
  async generateBriefing(focus = ''): Promise<{
    content: string;
    sources: StudioSource[];
    latency_ms: number;
    generated_at: string;
  }> {
    const res = await studioFetch('/api/studio/briefing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ focus }),
    });
    await assertStudioResponse(res, 'Unable to generate morning briefing.');
    const data = (await res.json()) as {
      ok: boolean;
      content?: string;
      sources?: StudioSource[];
      latency_ms?: number;
      generated_at?: string;
      error?: string;
    };
    if (!data.ok || !data.content) {
      throw new Error(data.error ?? 'Unable to generate morning briefing.');
    }
    return {
      content: data.content,
      sources: data.sources ?? [],
      latency_ms: data.latency_ms ?? 0,
      generated_at: data.generated_at ?? new Date().toISOString(),
    };
  },

  // ---- Voice ----
  async transcribeAudio(audioBase64: string, mimeType: string): Promise<string> {
    const res = await studioFetch('/api/studio/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio_base64: audioBase64, mime_type: mimeType }),
    });
    await assertStudioResponse(res, 'Transcription failed.');
    const data = (await res.json()) as { ok: boolean; text?: string; error?: string };
    if (!data.ok || !data.text) throw new Error(data.error ?? 'Transcription failed.');
    return data.text;
  },

  async synthesizeSpeech(
    text: string,
    voice: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr' = 'Kore',
  ): Promise<{ audio_base64: string; mime_type: string }> {
    const res = await studioFetch('/api/studio/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice }),
    });
    await assertStudioResponse(res, 'Voice playback failed.');
    const data = (await res.json()) as { ok: boolean; audio_base64?: string; mime_type?: string; error?: string };
    if (!data.ok || !data.audio_base64) throw new Error(data.error ?? 'Voice playback failed.');
    return { audio_base64: data.audio_base64, mime_type: data.mime_type || 'audio/wav' };
  },

  // ---- Chat Streaming ----
  async streamChat(
    payload: {
      thread_id?: string;
      message: string;
      model_tier: StudioModelTier;
      mode: StudioMode;
      web_search: boolean;
      url_context: boolean;
      use_tools?: boolean;
      edit_from_message_id?: string;
      attachments: StudioAttachmentPayload[];
    },
    handlers: {
      signal?: AbortSignal;
      onMeta?: (meta: { thread: StudioThread; user_message: StudioMessage }) => void;
      onDelta?: (delta: string) => void;
      onThought?: (delta: string) => void;
      onTool?: (event: { status: 'calling' | 'done'; name?: string; trace?: StudioToolTrace }) => void;
      onSources?: (sources: StudioSource[]) => void;
      onDone?: (done: {
        thread: StudioThread;
        assistant_message: StudioMessage;
        sources: StudioSource[];
        tool_traces?: StudioToolTrace[];
        trace?: StudioTrace;
      }) => void;
      onError?: (err: { code: string; message: string }) => void;
    },
  ): Promise<void> {
    const cleanAttachments = payload.attachments
      .filter((a) => a.status === 'ready')
      .map((a) => ({
        id: a.id,
        name: a.name,
        mime_type: a.mime_type,
        kind: a.kind,
        size_bytes: a.size_bytes,
        base64: a.base64,
        text_content: a.text_content,
        preview_data_url: a.preview_data_url,
      }));

    const res = await studioFetch('/api/studio/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        thread_id: payload.thread_id,
        message: payload.message,
        model_tier: payload.model_tier,
        mode: payload.mode,
        web_search: payload.web_search,
        url_context: payload.url_context,
        use_tools: payload.use_tools !== false,
        edit_from_message_id: payload.edit_from_message_id,
        attachments: cleanAttachments,
      }),
      signal: handlers.signal,
    });

    if (!res.ok || !res.body) {
      if (res.status === 401) {
        handlers.onError?.({
          code: 'AUTH_REQUIRED',
          message: 'Please sign in as the TEJAURA owner to send messages and access your workspace.',
        });
        return;
      }
      let message = 'Unable to connect to TEJAURA Studio.';
      try {
        const json = (await res.json()) as { error?: string };
        if (json.error) message = json.error;
      } catch {
        // ignore
      }
      handlers.onError?.({ code: 'REQUEST_FAILED', message });
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';

      for (const frame of frames) {
        if (!frame.trim()) continue;
        let eventName = 'message';
        let dataLine = '';
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) continue;
        try {
          const parsed = JSON.parse(dataLine) as Record<string, unknown>;
          if (eventName === 'meta') {
            handlers.onMeta?.(parsed as { thread: StudioThread; user_message: StudioMessage });
          } else if (eventName === 'delta' && typeof parsed.text === 'string') {
            handlers.onDelta?.(parsed.text);
          } else if (eventName === 'thought' && typeof parsed.text === 'string') {
            handlers.onThought?.(parsed.text);
          } else if (eventName === 'tool') {
            handlers.onTool?.(parsed as { status: 'calling' | 'done'; name?: string; trace?: StudioToolTrace });
          } else if (eventName === 'sources' && Array.isArray(parsed.sources)) {
            handlers.onSources?.(parsed.sources as StudioSource[]);
          } else if (eventName === 'done') {
            handlers.onDone?.(
              parsed as {
                thread: StudioThread;
                assistant_message: StudioMessage;
                sources: StudioSource[];
                tool_traces?: StudioToolTrace[];
                trace?: StudioTrace;
              },
            );
          } else if (eventName === 'error') {
            handlers.onError?.({
              code: typeof parsed.code === 'string' ? parsed.code : 'GEMINI_REQUEST_FAILED',
              message: typeof parsed.message === 'string' ? parsed.message : 'Generation error.',
            });
          }
        } catch {
          // skip malformed SSE frame
        }
      }
    }
  },
};
