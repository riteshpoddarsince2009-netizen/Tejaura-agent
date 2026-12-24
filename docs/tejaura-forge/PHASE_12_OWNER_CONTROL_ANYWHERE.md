# Phase 12 — Owner Control From Anywhere

**Status:** Phase 12 complete, pending owner review. Verified 2026-11-22 against the working tree.

## Goal

Let the owner run the business from Telegram, Discord, or voice without opening the dashboard, while
keeping every unbound chat denied and every action auditable.

## Channels

### Telegram

- `POST /api/webhooks/telegram` verifies `X-Telegram-Bot-Api-Secret-Token` against
  `TEJAURA_TELEGRAM_WEBHOOK_SECRET` with a constant-time comparison.
- `update_id` values pass through a bounded replay guard. Duplicate deliveries return `200` without
  dispatching twice; failed handling releases the key so Telegram retries still work.
- When `TEJAURA_TELEGRAM_BOT_TOKEN` is set, replies are sent back with `sendMessage`. Without the bot
  token the webhook still accepts updates but sends no outbound reply.
- The bot token is read from the environment and is never logged or returned.

### Discord

- `POST /api/webhooks/discord` verifies the Ed25519 signature over
  `timestamp + raw_body` using `TEJAURA_DISCORD_PUBLIC_KEY`, with a five-minute timestamp window.
- `PING` returns `{ "type": 1 }`. Interactions return `{ "type": 4 }` with the agent reply as an
  ephemeral message.
- Interaction IDs pass through the same replay guard.

### Voice

- `POST /api/webhooks/voice` requires a bearer `TEJAURA_VOICE_WEBHOOK_TOKEN` and accepts transcript
  text only. Raw audio is never accepted at the public webhook.
- The dashboard uses the local worker instead: `POST /api/voice/transcribe` and
  `POST /api/voice/speak`.
- `workers/voice/` is a Python standard-library worker. `mock` mode is deterministic; `local` mode
  invokes owner-installed `whisper.cpp` and `piper`. It never downloads models or calls the network.
- `src/components/VoiceBar.tsx` provides push-to-talk recording, transcript insertion, and optional
  read-aloud of completed assistant replies.

## Binding

1. The owner issues a binding code from an authenticated dashboard session for a connector and chat
   id. The code is shown once and stored only as a SHA-256 hash.
2. The owner sends `/bind <code>` from the target chat, or calls
   `POST /api/connectors/bindings/confirm`.
3. The code is single-use and expires after ten minutes. Replaying it returns
   `BINDING_ALREADY_USED`; an old code returns `BINDING_EXPIRED`.
4. Unbound chats receive `UNBOUND_CONNECTOR` and never reach the agent.

## Message path

1. Verify the connector secret or signature.
2. Reject unbound chats and sensitive content before dispatch.
3. Dispatch the text to the ReAct agent loop as a bounded run.
4. Record `connector.message.handled` in the audit log.
5. Return the agent reply, or a status of `approval_required` / `needs_owner_input`.

Approval-gated actions still use the existing approval service. A connector message cannot bypass
policy, RBAC, or single-use approvals.

## Owner APIs

- `GET/POST /api/connectors/bindings`
- `POST /api/connectors/bindings/confirm`
- `POST /api/connectors/bindings/revoke`
- `GET /api/voice/status`
- `POST /api/voice/transcribe`
- `POST /api/voice/speak`

All are owner-authenticated with `governance:read` or `governance:write`.

## Tests

- `control-plane/tests/connectors.test.ts` — owner-only binding, inbound `/bind`, ten-minute expiry,
  sensitive-message blocking, Telegram reply sending, secret and signature verification, and payload
  parsing.
- `control-plane/tests/webhook-routes.test.ts` — unconfigured and unauthenticated Telegram, bound
  Telegram update, Discord PING/interaction, and voice bearer/transcript-only handling.
- `control-plane/tests/webhook-replay-guard.test.ts` — duplicate suppression and bounded memory.
- `control-plane/tests/voice.test.ts` — URL guard, worker token header, health/STT/TTS, missing token,
  and owner routes.
- `python3 workers/voice/test_worker.py` — 7 worker protocol tests.

## Limits

- Telegram outbound replies require the owner to set `TEJAURA_TELEGRAM_BOT_TOKEN`.
- Discord replies are synchronous interaction responses; no background Discord message push exists.
- Voice quality depends on locally installed models and the host microphone.
- Real device HTTPS and microphone QA remain owner-dependent.
