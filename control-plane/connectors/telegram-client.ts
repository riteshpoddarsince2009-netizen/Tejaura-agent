const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_MESSAGE_LENGTH = 4_096;

export interface TelegramSendInput {
  bot_token: string;
  chat_id: string;
  text: string;
  fetchImpl?: typeof fetch;
  timeout_ms?: number;
}

export type TelegramSendResult =
  | { ok: true }
  | { ok: false; error: string };

export async function sendTelegramMessage(input: TelegramSendInput): Promise<TelegramSendResult> {
  const token = input.bot_token.trim();
  const chatId = input.chat_id.trim();
  const text = input.text.trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!token) return { ok: false, error: 'TELEGRAM_BOT_NOT_CONFIGURED' };
  if (!chatId) return { ok: false, error: 'Telegram chat id is required.' };
  if (!text) return { ok: false, error: 'Telegram text is required.' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeout_ms ?? DEFAULT_TIMEOUT_MS);
  timer.unref?.();
  try {
    const response = await (input.fetchImpl ?? fetch)(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
        redirect: 'error',
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      return { ok: false, error: `Telegram sendMessage returned HTTP ${response.status}.` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Telegram sendMessage failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}
