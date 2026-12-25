# Phase 17 — Private phone app (PWA), offline outbox, and Study mode

Status: implemented. The PWA shell, offline queue, offline read cache, Study mode backend, and
route guards are in place.

## PWA shell

- `public/manifest.webmanifest` — name `TEJ`, `display: standalone`, `start_url: /`, 192 and 512
  PNG icons, theme colour `#0f1115`.
- `public/sw.js` — precaches the app shell, uses network-first navigation with an offline
  `index.html` fallback, and never caches `/api/` responses.
- `src/pwa/register-service-worker.ts` — registers the worker after load in production.
- `src/pwa/install-prompt.ts` and `src/pwa/InstallPrompt.tsx` — capture `beforeinstallprompt` and
  show an install button only when the browser offers it.
- `index.html` includes the manifest, theme colour, and Apple touch icon.

The app is installable from a link on an HTTPS origin. There is no app store listing.

## Offline outbox

`src/pwa/offline-outbox.ts`:

- `OfflineOutbox.enqueue` writes an intent to IndexedDB with a generated `Idempotency-Key`.
- `OfflineOutbox.flush` replays queued intents on reconnect. The server deduplicates with the
  existing `api_idempotency_keys` table, so a retry cannot create duplicate work.
- Network failures keep the intent queued. Terminal 4xx responses are dropped instead of replaying
  forever.
- Approval paths are rejected with `APPROVAL_REQUIRES_CONNECTIVITY`. An approval is an
  authorisation event and is never replayed from the queue.
- The UI should show `queued`, not `sent`, until `flush` succeeds.

`src/pwa/offline-queue.ts` re-exports the outbox for callers that use the shorter name.

## Offline reads

`src/pwa/offline-cache.ts` stores read-only snapshots in IndexedDB:

- last conversations;
- last approvals (read-only; acting still needs connectivity);
- last business brief;
- last daily brief.

Snapshots older than seven days are discarded. The cache uses IndexedDB, not browser
`localStorage`, because the frontend secret-exposure test forbids browser storage for secrets and
the team keeps one storage boundary.

## Study mode

`control-plane/study-mode/` provides one owner switch:

- `study.mode` — boolean, default off;
- `study.budget_cap_usd` — number, default 5, range 0–100.

When Study mode is on:

- reads, drafts, and the daily brief are allowed;
- publishing and external sends return `STUDY_MODE_DRAFT_ONLY`;
- destructive tools return `STUDY_MODE_DESTRUCTIVE_BLOCKED`;
- spending returns `STUDY_MODE_DRAFT_ONLY`, and amounts above the cap return
  `STUDY_MODE_BUDGET_CAP`;
- approvals return `STUDY_MODE_APPROVAL_QUEUED` with `queued: true`;
- scheduled triggers return `STUDY_MODE_TRIGGERS_PAUSED`.

The publishing route checks Study mode before calling the publisher. The trigger tick route returns
`paused: true` instead of firing. The daily brief keeps its Telegram delivery channel.

## Push and continuity

Telegram remains the primary push channel because it works when the app is closed. Web push is
optional and Android-Chrome-only; nothing depends on it. Scheduled work runs on the always-on host,
never on the phone. Phone connectivity does not gate business work. Study mode pauses triggers
explicitly and visibly.

## Owner routes

- `GET /api/study-mode`
- `POST /api/study-mode`
- `POST /api/study-mode/enable`
- `POST /api/study-mode/disable`
- `POST /api/study-mode/check`

## Tests

- `control-plane/tests/study-mode.test.ts` — owner-only switch, allowed draft/read/daily-brief work,
  blocked publish/send/spend/destructive actions, queued approvals, paused triggers, budget cap,
  and risky tool-name mapping.
- `control-plane/tests/pwa-offline.test.ts` — approval rejection, idempotency key replay, network
  retention, terminal 4xx handling, read-only cache, and stale cache expiry.
- `control-plane/tests/business-ops-routes.test.ts` — Study mode HTTP routes and publishing blocked
  while Study mode is on.
