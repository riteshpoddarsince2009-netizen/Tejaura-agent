const DEFAULT_TIMEOUT_MS = 30_000;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export interface VoiceServiceOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface VoiceHealth {
  ok: boolean;
  mode?: string;
  stt_configured?: boolean;
  tts_configured?: boolean;
  provider?: string;
  error?: string;
}

export function validateVoiceWorkerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Voice worker URL is invalid.");
  }
  if (url.username || url.password) {
    throw new Error("Voice worker URL must not contain credentials.");
  }
  const local = LOCAL_HOSTS.has(url.hostname.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    throw new Error("Voice worker URL must use HTTPS unless it is localhost.");
  }
  return url.toString().replace(/\/$/, "");
}

export class VoiceService {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: VoiceServiceOptions) {
    this.baseUrl = validateVoiceWorkerUrl(options.baseUrl);
    this.token = options.token.trim();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000);
  }

  async health(): Promise<VoiceHealth> {
    if (!this.token) return { ok: false, error: "VOICE_WORKER_NOT_CONFIGURED" };
    try {
      const result = await this.request("/internal/health", "GET");
      return { ...result, ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Voice worker is unavailable.",
      };
    }
  }

  async transcribe(input: {
    audio_base64: string;
    mime_type: string;
  }): Promise<Record<string, unknown>> {
    if (!this.token) throw new Error("VOICE_WORKER_NOT_CONFIGURED");
    return this.request("/internal/stt", "POST", input);
  }

  async speak(text: string): Promise<Record<string, unknown>> {
    if (!this.token) throw new Error("VOICE_WORKER_NOT_CONFIGURED");
    return this.request("/internal/tts", "POST", { text });
  }

  private async request(
    path: string,
    method: "GET" | "POST",
    body?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();
    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          "X-TEJAURA-Worker-Token": this.token,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok || payload.ok === false) {
        const code = typeof payload.code === "string" ? payload.code : "VOICE_WORKER_FAILED";
        const message =
          typeof payload.error === "string"
            ? payload.error
            : `Voice worker returned HTTP ${response.status}.`;
        throw new Error(`${code}: ${message}`);
      }
      return payload;
    } finally {
      clearTimeout(timer);
    }
  }
}
