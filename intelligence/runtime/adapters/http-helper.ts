import {
  inspectSensitiveData,
  redactSensitiveData,
  sensitiveDataError,
} from '../../../core/privacy/index.ts';
import { validateControlledEndpointUrl } from '../endpoint-guard.ts';

export interface SafeHttpCallOptions {
  method: 'GET' | 'POST';
  url: string;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  stream?: boolean;
  onToken?: (token: string) => void;
}

export interface SafeHttpCallResult {
  ok: boolean;
  status: number;
  latency_ms: number;
  json: unknown;
  raw_text?: string;
  cancelled: boolean;
  timed_out: boolean;
  error_code?: string;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;

function redactJsonStrings(value: unknown): unknown {
  if (typeof value === 'string') return redactSensitiveData(value);
  if (Array.isArray(value)) return value.map(redactJsonStrings);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, redactJsonStrings(entry)]),
    );
  }
  return value;
}

async function consumeSseStream(
  response: Response,
  onToken: (token: string) => void,
): Promise<{ text: string; raw: string }> {
  const reader = response.body?.getReader();
  if (!reader) return { text: '', raw: '' };
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let raw = '';
  let done = false;

  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') {
      if (data === '[DONE]') done = true;
      return;
    }
    raw += `${data}\n`;
    try {
      const parsed = JSON.parse(data) as {
        choices?: Array<{
          delta?: { content?: unknown };
          text?: unknown;
          message?: { content?: unknown };
        }>;
        token?: unknown;
        response?: unknown;
      };
      const choice = parsed.choices?.[0];
      const candidate =
        choice?.delta?.content ??
        choice?.text ??
        choice?.message?.content ??
        parsed.token ??
        parsed.response;
      if (typeof candidate === 'string' && candidate.length > 0) {
        text += candidate;
        onToken(candidate);
      }
    } catch {
      // Ignore non-JSON keepalive frames.
    }
  };

  while (!done) {
    const { value, done: readerDone } = await reader.read();
    if (readerDone) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) handleLine(line);
  }
  if (buffer.trim().length > 0) handleLine(buffer);
  return { text, raw };
}

export async function performSafeRuntimeHttpCall(
  options: SafeHttpCallOptions,
): Promise<SafeHttpCallResult> {
  const start = Date.now();
  const urlCheck = validateControlledEndpointUrl(options.url);
  if (!urlCheck.valid) {
    return {
      ok: false,
      status: 0,
      latency_ms: Date.now() - start,
      json: null,
      cancelled: false,
      timed_out: false,
      error_code: urlCheck.code ?? 'INVALID_ENDPOINT_URL',
      error: urlCheck.error ?? 'Blocked untrusted or invalid runtime URL.',
    };
  }

  if (options.signal?.aborted) {
    return {
      ok: false,
      status: 0,
      latency_ms: Date.now() - start,
      json: null,
      cancelled: true,
      timed_out: false,
      error_code: 'REQUEST_CANCELLED',
      error: 'Request aborted before dispatch.',
    };
  }

  if (options.body !== undefined) {
    const bodyPrivacy = inspectSensitiveData(JSON.stringify(options.body));
    if (bodyPrivacy.blocked) {
      return {
        ok: false,
        status: 0,
        latency_ms: Date.now() - start,
        json: null,
        cancelled: false,
        timed_out: false,
        error_code: 'SENSITIVE_DATA_BLOCKED',
        error: sensitiveDataError(bodyPrivacy.categories),
      };
    }
  }

  const timeoutMs =
    typeof options.timeoutMs === 'number' &&
    Number.isFinite(options.timeoutMs) &&
    options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  let timedOut = false;
  let cancelledByCaller = false;

  const onCallerAbort = () => {
    cancelledByCaller = true;
    controller.abort(options.signal?.reason ?? new Error('Caller aborted'));
  };

  if (options.signal) {
    options.signal.addEventListener('abort', onCallerAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    const streaming =
      options.stream === true && typeof options.onToken === 'function';
    const headers: Record<string, string> = {
      Accept: streaming ? 'text/event-stream' : 'application/json',
      ...(options.headers ?? {}),
    };
    const init: RequestInit = {
      method: options.method,
      headers,
      redirect: 'error',
      signal: controller.signal,
    };

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }

    const response = await fetch(options.url, init);
    const contentType = response.headers.get('content-type') ?? '';
    if (streaming && response.ok && contentType.includes('text/event-stream')) {
      const streamed = await consumeSseStream(response, options.onToken!);
      let parsedStream: unknown = null;
      if (streamed.raw.trim().length > 0) {
        try {
          parsedStream = JSON.parse(`[${streamed.raw.trim().split(/\n+/).join(',')}]`);
        } catch {
          parsedStream = null;
        }
      }
      return {
        ok: true,
        status: response.status,
        latency_ms: Date.now() - start,
        json: redactJsonStrings(parsedStream),
        raw_text: redactSensitiveData(streamed.text),
        cancelled: false,
        timed_out: false,
      };
    }
    const rawText = await response.text();
    let parsedJson: unknown = null;

    if (rawText.trim().length > 0) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        parsedJson = null;
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      latency_ms: Date.now() - start,
      json: redactJsonStrings(parsedJson),
      raw_text: redactSensitiveData(rawText),
      cancelled: false,
      timed_out: false,
      error_code: response.ok ? undefined : `HTTP_${response.status}`,
      error: response.ok
        ? undefined
        : redactSensitiveData(
            `Runtime HTTP ${response.status}${rawText ? `: ${rawText.slice(0, 200)}` : ''}`,
          ),
    };
  } catch (err) {
    const latency = Date.now() - start;
    if (timedOut) {
      return {
        ok: false,
        status: 0,
        latency_ms: latency,
        json: null,
        cancelled: false,
        timed_out: true,
        error_code: 'REQUEST_TIMEOUT',
        error: `Runtime request timed out after ${timeoutMs}ms.`,
      };
    }
    if (cancelledByCaller || options.signal?.aborted) {
      return {
        ok: false,
        status: 0,
        latency_ms: latency,
        json: null,
        cancelled: true,
        timed_out: false,
        error_code: 'REQUEST_CANCELLED',
        error: 'Runtime request cancelled by caller.',
      };
    }
    return {
      ok: false,
      status: 0,
      latency_ms: latency,
      json: null,
      cancelled: false,
      timed_out: false,
      error_code: 'RUNTIME_CONNECTION_ERROR',
      error: redactSensitiveData(
        err instanceof Error
          ? err.message
          : 'Failed to communicate with local runtime endpoint.',
      ),
    };
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onCallerAbort);
    }
  }
}

export function normalizeBaseUrl(endpoint: string): string {
  return endpoint.replace(/\/+$/, '');
}
