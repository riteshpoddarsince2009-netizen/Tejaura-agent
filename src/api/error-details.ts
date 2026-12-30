export interface ErrorDetails {
  title: string;
  message: string;
  component: string;
  timestamp: string;
  diagnosticId: string | null;
  recovery: string;
  retryable: boolean;
  status: number | null;
}

const TOKEN_PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[redacted-token]'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted-key]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[redacted-key]'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, '[redacted-key]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted-jwt]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[redacted-email]'],
  [/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, 'https://[redacted]@'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted-private-key]'],
  [/\b(x-api-key|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]'],
  [
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|secret)\b\s*[:=]\s*[^\s,;]+/gi,
    '$1=[redacted]',
  ],
];

export function redactErrorText(value: string): string {
  // eslint-disable-next-line no-control-regex
  let text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  for (const [pattern, replacement] of TOKEN_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  return text.length > 600 ? `${text.slice(0, 597)}...` : text;
}

function safeText(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? redactErrorText(value)
    : null;
}

export function defaultRecovery(status: number | null, code: string): string {
  if (status === 401) return 'Sign in again as the owner, then retry.';
  if (status === 403) return 'Confirm the owner session and required permission, then retry.';
  if (status === 404) return 'Refresh the view; the record may have been removed.';
  if (status === 409) return 'Refresh the record before retrying so you act on the latest version.';
  if (status === 413) return 'Reduce the payload size and retry.';
  if (status === 429) return 'Wait about a minute, then retry.';
  if (status !== null && status >= 500) {
    return 'Retry once. If it repeats, quote the diagnostic reference when reporting it.';
  }
  if (status === 0) return 'Check the connection. Queued changes replay when the connection returns.';
  if (code === 'NO_MODELS_REGISTERED') {
    return 'Register and verify a local model in Models and runtimes, then retry.';
  }
  return 'Review the message, correct the request, and retry.';
}

export function describeError(error: unknown, fallback = 'The action could not be completed.'): ErrorDetails {
  const timestamp = new Date().toISOString();
  if (typeof error === 'string') {
    return {
      title: 'REQUEST_FAILED',
      message: redactErrorText(error) || fallback,
      component: 'web-ui',
      timestamp,
      diagnosticId: null,
      recovery: defaultRecovery(null, 'REQUEST_FAILED'),
      retryable: false,
      status: null,
    };
  }
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    const status = typeof record.status === 'number' ? record.status : null;
    const code = safeText(record.code) ?? 'UNKNOWN_ERROR';
    const message = safeText(record.message) ?? fallback;
    const component = safeText(record.component) ?? 'web-ui';
    const diagnosticId =
      safeText(record.diagnosticId) ?? safeText(record.diagnostic_id) ?? null;
    const recovery = safeText(record.recovery) ?? defaultRecovery(status, code);
    const at = safeText(record.timestamp);
    return {
      title: code,
      message,
      component,
      timestamp: at && !Number.isNaN(Date.parse(at)) ? at : timestamp,
      diagnosticId,
      recovery,
      retryable: record.retryable === true,
      status,
    };
  }
  return {
    title: 'UNKNOWN_ERROR',
    message: fallback,
    component: 'web-ui',
    timestamp,
    diagnosticId: null,
    recovery: defaultRecovery(null, 'UNKNOWN_ERROR'),
    retryable: false,
    status: null,
  };
}
