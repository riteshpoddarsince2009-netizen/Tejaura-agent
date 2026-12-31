import { redactErrorText } from '../../api/error-details.ts';

export interface GenerationErrorDetails {
  code: string;
  title: string;
  message: string;
  recovery: string;
}

const CODE_COPY: Record<string, { title: string; message: string; recovery: string }> = {
  NO_MODELS_REGISTERED: {
    title: 'No local model is registered',
    message:
      'The local model registry is empty, so TEJAURA has no model to run this request. Nothing was sent to a paid provider.',
    recovery:
      'Open Models and runtimes, register a verified local model, then retry this message.',
  },
  NO_RUNTIME_ENDPOINT: {
    title: 'The model runtime is not reachable',
    message:
      'A model is registered, but its local runtime endpoint is not answering. The request was not sent to a paid provider.',
    recovery:
      'Start the local runtime (for example Ollama or AirLLM), check its health, then retry.',
  },
  MODEL_DISABLED: {
    title: 'The selected model is disabled',
    message: 'The model that matched this request is disabled in the registry.',
    recovery: 'Enable the model in Models and runtimes, or choose another verified model.',
  },
  MODEL_COMPATIBILITY_UNSUPPORTED: {
    title: 'No compatible model for this request',
    message:
      'The registered models cannot satisfy this request’s task, context, or modality requirements.',
    recovery: 'Register a model that supports the required capability, then retry.',
  },
  MODEL_TIMEOUT: {
    title: 'The model timed out',
    message: 'The local model did not finish within the request timeout.',
    recovery: 'Retry. If it repeats, use a smaller prompt or a faster verified model.',
  },
  EMPTY_MODEL_RESPONSE: {
    title: 'The model returned an empty response',
    message: 'The local model completed but produced no usable text.',
    recovery: 'Retry with a clearer instruction. If it repeats, check the model health.',
  },
  GENERATION_CANCELLED: {
    title: 'Generation stopped',
    message: 'The owner or the system stopped this generation before it completed.',
    recovery: 'Send the message again when you are ready.',
  },
  GENERATION_INTERRUPTED: {
    title: 'Generation was interrupted',
    message: 'A process restart interrupted this generation.',
    recovery: 'Retry the message. The partial response is kept for context.',
  },
  GENERATION_FAILED: {
    title: 'Generation failed',
    message: 'The model did not complete this request.',
    recovery: 'Retry once. If it repeats, check the model health and diagnostics.',
  },
  GEMINI_KEY_MISSING: {
    title: 'Gemini API key needed',
    message: 'No Gemini API key is configured on the server yet.',
    recovery: 'Add GEMINI_API_KEY in the Settings > Secrets panel, then retry this message.',
  },
  GEMINI_API_KEY_INVALID: {
    title: 'Gemini key could not authenticate',
    message: 'Gemini rejected the attached API key for this request.',
    recovery: 'Check your API key in the Settings > Secrets panel and retry.',
  },
  GEMINI_QUOTA_EXHAUSTED: {
    title: 'Gemini rate limit reached',
    message: 'Your Gemini API quota or rate limit was temporarily reached.',
    recovery: 'Wait a moment and retry, or check your key tier in Settings > Secrets.',
  },
  GEMINI_MODEL_NOT_FOUND: {
    title: 'Gemini model unavailable',
    message: 'The configured Gemini model identifier could not be found.',
    recovery: 'Verify the active Gemini model configuration and retry.',
  },
  GEMINI_REQUEST_FAILED: {
    title: 'Gemini request failed',
    message: 'The Gemini API returned an unexpected error.',
    recovery: 'Retry once. If it continues, check Settings > Secrets and try again.',
  },
};

export function describeGenerationError(
  codeInput?: string | null,
  messageInput?: string | null,
): GenerationErrorDetails {
  const rawCode = typeof codeInput === 'string' ? codeInput.trim() : '';
  const normalized = rawCode.toUpperCase();
  const generic =
    normalized.length === 0 ||
    normalized === 'CODE' ||
    normalized === 'ERROR' ||
    normalized === 'REQUEST_FAILED';
  const code = generic ? 'GENERATION_FAILED' : normalized;
  const copy = CODE_COPY[code] ?? {
    title: generic ? 'Generation failed' : `Generation failed (${code})`,
    message:
      'The model provider returned an error without a readable explanation. No credentials are included in this message.',
    recovery:
      'Retry once. If it repeats, open Models and runtimes to check the model health, then quote the code when reporting it.',
  };
  const detail =
    typeof messageInput === 'string' && messageInput.trim().length > 0
      ? redactErrorText(messageInput)
      : null;
  return {
    code,
    title: copy.title,
    message: detail ?? copy.message,
    recovery: copy.recovery,
  };
}
