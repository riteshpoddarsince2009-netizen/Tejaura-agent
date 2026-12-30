import crypto from "node:crypto";

import { constantTimeEqualStrings } from "../../core/security/index.ts";

export function verifyTelegramWebhookSecret(
  header: string | null | undefined,
  expected: string,
): boolean {
  if (!header || !expected) return false;
  return constantTimeEqualStrings(header, expected);
}

export function verifyDiscordSignature(input: {
  raw_body: string;
  signature: string | null | undefined;
  timestamp: string | null | undefined;
  public_key: string;
  now_ms?: number;
  max_age_seconds?: number;
}): boolean {
  if (!input.signature || !input.timestamp || !input.public_key) return false;
  if (input.now_ms !== undefined) {
    const timestampSeconds = Number(input.timestamp);
    if (!Number.isInteger(timestampSeconds)) return false;
    const maxAgeMs = (input.max_age_seconds ?? 300) * 1_000;
    if (Math.abs(input.now_ms - timestampSeconds * 1_000) > maxAgeMs) {
      return false;
    }
  }
  try {
    return crypto.verify(
      null,
      Buffer.from(`${input.timestamp}${input.raw_body}`),
      crypto.createPublicKey({
        key: Buffer.from(input.public_key, "hex"),
        format: "der",
        type: "spki",
      }),
      Buffer.from(input.signature, "hex"),
    );
  } catch {
    return false;
  }
}

export function verifyVoiceToken(header: string | null | undefined, expected: string): boolean {
  if (!header || !expected) return false;
  return constantTimeEqualStrings(header, expected);
}

export function parseTelegramUpdate(body: string): {
  external_chat_id: string;
  text: string;
  update_id: number | null;
} | null {
  try {
    const parsed = JSON.parse(body) as {
      update_id?: number;
      message?: { chat?: { id?: number | string }; text?: string };
      edited_message?: { chat?: { id?: number | string }; text?: string };
    };
    const message = parsed.message ?? parsed.edited_message;
    if (!message?.chat?.id || typeof message.text !== "string") return null;
    return {
      external_chat_id: String(message.chat.id),
      text: message.text,
      update_id: parsed.update_id ?? null,
    };
  } catch {
    return null;
  }
}

export function parseDiscordInteraction(body: string): {
  external_chat_id: string;
  text: string;
  interaction_id: string | null;
} | null {
  try {
    const parsed = JSON.parse(body) as {
      id?: string;
      channel_id?: string;
      data?: { name?: string; options?: Array<{ name?: string; value?: unknown }> };
    };
    if (!parsed.channel_id) return null;
    const textOption = parsed.data?.options?.find((option) => option.name === "text");
    const text = typeof textOption?.value === "string" ? textOption.value : "";
    if (!text) return null;
    return { external_chat_id: parsed.channel_id, text, interaction_id: parsed.id ?? null };
  } catch {
    return null;
  }
}

export function parseVoiceTranscript(body: string): {
  external_chat_id: string;
  text: string;
} | null {
  try {
    const parsed = JSON.parse(body) as { call_id?: string; transcript?: string };
    if (!parsed.call_id || typeof parsed.transcript !== "string") return null;
    return { external_chat_id: parsed.call_id, text: parsed.transcript };
  } catch {
    return null;
  }
}
