# Phase 16 — Connection Registry, Devices, and Settings

Status: backend implemented and tested. The Forge screen remains sample-only because the Phase 2.5A
UI boundary test still forbids network calls from `src/forge`.

## Connections

`control-plane/connections/` provides the owner-scoped registry:

- `connection-service.ts` — create, list, read, scope approval, health check, disable, revoke, and
  fail-closed call resolution.
- `oauth.ts` — OAuth2 authorization-code flow with PKCE, refresh, and revoke helpers. No client
  secret is required.
- `health-probe.ts` — endpoint probe that records `healthy`, `degraded`, `invalid`, or `unreachable`.
- `rate-limit.ts` — per-connection token bucket.
- `sqlite-connection-store.ts` — persists `provider_connections`.

`provider_connections` is the canonical table from the `ai-connections/03` pattern. Migration 39
also mirrors it into a `connections` table through triggers so both names stay consistent.

Credentials are written through the existing `SecretsManager` and only the `secret_ref` is stored.
The API never returns a credential value.

The service catalog includes GitHub, Google, X, Meta, Telegram, Discord, browser, Ollama, a local
OpenAI-compatible endpoint, Groq, and Gemini. GitHub is the first connection because Phase 15 needs
it. Google is next.

### Fail-closed resolution

`resolveForCall` and `resolveModelProvider` return:

- `missing_credential` when the service is unknown, no active connection exists, or the credential is
  invalid or unreachable;
- `missing_api_access` when an approved scope is missing;
- `data_class_blocked` when class C or D data would go to an external model provider.

Local model providers accept class C and D. External model providers do not.

### Scope diffing

`approveScopes` requires the owner, validates scopes against the service catalog, and records the
`added` and `removed` sets. Agents receive `OWNER_APPROVAL_REQUIRED`.

## Devices

`control-plane/devices/` provides:

- owner-only pairing codes with a TTL and one-time consumption;
- public-key registration with SPKI PEM validation;
- session binding through a generated `session_id`;
- `X-TEJAURA-Device` signature verification over
  `METHOD\nPATH\nTIMESTAMP\nNONCE`;
- a five-minute clock window and nonce replay rejection;
- owner-only revocation.

Pairing codes are stored as SHA-256 hashes. The plaintext code is returned once.

## Settings

`control-plane/settings/` provides typed settings with defaults and validation:

- `runtime.mode` — `local` or `hybrid`;
- `operator.timezone`;
- `notifications.channel`;
- `security.external_builder_allowed`;
- `browser.allow_actions`;
- `models.default_provider`;
- `models.local_first`;
- `models.external_fallback`.

Unknown keys return `UNKNOWN_SETTING`. Wrong types return `INVALID_SETTING`. Secret-looking keys
return `SECRET_SETTING_DENIED`. Only the owner can change or reset a setting. Every change is
audited.

## Persistence

- Migration `039_connection_registry`: `provider_connections`, `connections`,
  `connection_health_runs`.
- Migration `040_device_registry`: `device_pairing_codes`, `devices`.
- Migration `041_operator_settings`: `settings`.

Migration head: `041_operator_settings`.

## Owner routes

- `GET /api/connections/catalog`
- `GET /api/connections`
- `POST /api/connections`
- `GET /api/connections/:id`
- `POST /api/connections/:id/scopes`
- `POST /api/connections/:id/health`
- `POST /api/connections/:id/disable`
- `DELETE /api/connections/:id`
- `POST /api/connections/resolve`
- `POST /api/devices/pairing-codes`
- `GET /api/devices`
- `POST /api/devices/pair`
- `GET /api/devices/:id`
- `POST /api/devices/:id/revoke`
- `POST /api/devices/verify`
- `GET /api/settings`
- `GET /api/settings/:key`
- `PUT /api/settings/:key`
- `DELETE /api/settings/:key`

## UI boundary

`src/forge` is still a visual prototype. The Phase 2.5A boundary test forbids `fetch`, `/api/`,
`EventSource`, `WebSocket`, and `XMLHttpRequest` in that tree. Wiring the Connections and Settings
views therefore waits for the phase that removes that boundary. The backend routes are ready.

## Tests

`control-plane/tests/phase16-connections-devices-settings.test.ts` covers credential isolation,
unknown services, missing credentials, missing scopes, data-class blocking, scope diffing, health
failure, device pairing, signature verification, replay rejection, revocation, typed settings, and
secret-setting denial. `business-ops-routes.test.ts` covers the HTTP surface.
