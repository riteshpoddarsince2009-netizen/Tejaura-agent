# Phase 19 — Phone device agent (Android), bounded

Status: implemented in the control plane and source-complete as a side-loaded Android app. The
APK is not built in this container because the container has no JDK or Android SDK; the owner
builds and signs it on an Android-capable machine.

## What the phone is

The phone is a **device**, not the worker and not the model host. It executes only actions the
owner has previewed and approved in the control plane. The control plane keeps policy, approvals,
audit, and evidence references. The phone never runs a model, a mission, or a tool gateway.

## Permanently forbidden

The control plane rejects these before persistence, and the Android app rejects them again on
device:

- money: banking, payments, cards, transfers, trading, withdrawals, deposits;
- OTPs and SMS codes, including verification codes and authenticator codes;
- passwords, password managers, credential vaults, private keys, seed phrases;
- contacts, address books, galleries, photo libraries, camera rolls;
- silent installs, APKs, unknown sources, package installers;
- secret material such as private-key blocks and known token prefixes.

Forbidden packages include banking, payment, wallet, finance, password-manager, authenticator,
SMS/MMS, contacts, gallery/photos, and package-installer packages. The app declares no
`READ_SMS`, `READ_CONTACTS`, `READ_CALL_LOG`, `READ_EXTERNAL_STORAGE`, `REQUEST_INSTALL_PACKAGES`,
or `SYSTEM_ALERT_WINDOW` permission, so the forbidden categories are also enforced below the API.

## Action model

Allowed action types:

| Action               | Risk    | Package required | Default                   |
| -------------------- | ------- | ---------------- | ------------------------- |
| `open_app`           | safe    | yes              | owner confirmation        |
| `read_notification`  | safe    | optional         | owner confirmation        |
| `navigate_ui`        | confirm | yes              | owner confirmation        |
| `fill_form`          | confirm | yes              | owner confirmation        |
| `capture_screenshot` | confirm | yes              | owner confirmation        |
| `run_routine`        | confirm | no               | always owner confirmation |

`open_app` and `read_notification` may be granted as safe actions per device. Even then, every
request is audited and every completed action needs screenshot evidence. A safe-action grant
cannot include `navigate_ui`, `fill_form`, `capture_screenshot`, or `run_routine`.

Every request stores a preview (`text`, `steps`, `risk`, `requires_confirmation`, `safe_action`)
and an expiry (ten minutes by default; caller TTLs are limited to 30 seconds–1 hour). Expired
pending or approved actions become `expired`
instead of lingering forever. A pending action can be approved or denied only by the owner, with
an explicit reason. Approval does not execute anything; the device must claim the approved action
with a signed request.

## Pairing and signed device requests

Pairing reuses the Phase 16 device layer:

1. The owner creates a one-time pairing code with `POST /api/devices/pairing-codes`.
2. The Android app generates an RSA key pair in Android Keystore and calls
   `POST /api/v1/phone/pair` with the code, device name, and public key. The code is hashed,
   single-use, and expires after ten minutes. The route needs no owner session because possession
   of the code is the pairing proof.
3. Every device call carries `X-TEJAURA-DEVICE: device_id:timestamp:nonce:signature`. The signature
   covers `METHOD\nPATH\nTIMESTAMP\nNONCE`. The server rejects stale timestamps, replay nonces,
   revoked devices, and bad signatures.
4. Device POST routes bypass browser CSRF because they are authenticated by the device signature;
   owner routes remain session-authenticated and CSRF-protected.

The Android private key never leaves Keystore. The control plane stores only the public key.

## Device loop

The foreground Android service polls the control plane every 15 seconds:

1. Report health at most every five minutes: app version, Android version, Accessibility state,
   Notification Access state, screenshot capability, and agent-running state. Missing
   Accessibility is reported as `degraded`, never as healthy.
2. Claim the next approved action with `GET /api/v1/phone/device/next`.
3. Show a local preview notification with the same preview text.
4. Re-run the on-device forbidden policy.
5. Execute the action through Accessibility: launch an app, tap a visible selector, read the latest
   non-sensitive notification, fill non-sensitive fields, or run routine steps. Before tapping,
   filling, or capturing, the app scans visible screen text and refuses sensitive screens.
6. Capture a screenshot through `AccessibilityService.takeScreenshot`, store it in the app-private
   `phone-evidence/` directory, hash it with SHA-256, and send only the digest and relative
   reference.
7. Report `completed` or `failed` with the evidence. The backend requires screenshot evidence for
   `completed`; a missing screenshot becomes `SCREENSHOT_UNAVAILABLE` and the action is reported
   failed rather than claimed complete. The backend also rejects results and health details that
   contain OTPs, banking/payment text, credentials, contacts, galleries, or secret material.

The app keeps only in-memory, non-sensitive notification text. It does not persist notification
content, upload raw screenshots, or write action payloads to logs.

## Control-plane API

Owner routes (session + RBAC):

- `POST /api/v1/phone/pair` — one-time code pairing; no owner session, no CSRF.
- `GET /api/v1/phone/agents`
- `GET /api/v1/phone/agents/:deviceId`
- `POST /api/v1/phone/agents/:deviceId/status`
- `PUT /api/v1/phone/agents/:deviceId/safe-actions`
- `GET /api/v1/phone/agents/:deviceId/health`
- `POST /api/v1/phone/actions/preview`
- `GET /api/v1/phone/actions`
- `POST /api/v1/phone/actions`
- `GET /api/v1/phone/actions/:id`
- `GET /api/v1/phone/actions/:id/run`
- `POST /api/v1/phone/actions/:id/approve`
- `POST /api/v1/phone/actions/:id/deny`
- `GET /api/v1/phone/routines`
- `POST /api/v1/phone/routines`
- `GET /api/v1/phone/routines/:id`
- `POST /api/v1/phone/routines/:id/approve`
- `POST /api/v1/phone/routines/:id/disable`
- `POST /api/v1/phone/routines/:id/run`

Device routes (signature only):

- `POST /api/v1/phone/device/health`
- `GET /api/v1/phone/device/next`
- `POST /api/v1/phone/device/actions/:id/result`

## Data model

Migration **43** (`043_phone_device_agent`) adds:

- `phone_agents` — per-device status, app/Android version, capabilities, safe actions, last health;
- `phone_actions` — action type, package, preview, risk, state, approval, dispatch, result, expiry;
- `phone_action_evidence` — screenshot SHA-256, relative storage ref, capture time, metadata;
- `phone_routines` — owner-defined bounded step lists and approval state;
- `phone_routine_runs` — routine action linkage and completion state;
- `phone_health_checks` — append-only capability and health history.

Contracts:

- `contracts/phone-action.schema.json`
- `contracts/phone-routine.schema.json`

## UI

The control-plane dashboard adds an **Activity → Phone Agent** screen (`#/activity/phone`):

- create a one-time pairing code;
- inspect paired devices, capabilities, latest health, and safe-action grants;
- preview and request an action;
- approve or deny pending phone actions with an owner reason;
- inspect recent results and screenshot evidence references;
- create and approve bounded routines, then request a routine run on the selected phone.

The screen is real API-backed, unlike the Forge sample-only screens.

## Android source

`android/phone-agent/` is a Kotlin Android app targeting API 35, minimum API 30:

- `PairingStore.kt` — Android Keystore key and signed-request helper;
- `ApiClient.kt` — HTTPS-only client;
- `PhonePolicy.kt` — on-device mirror of forbidden categories;
- `PhoneAccessibilityService.kt` — app launch, tap, form fill, screenshot evidence;
- `PhoneNotificationListener.kt` — in-memory non-sensitive notification reads;
- `PhoneAgentService.kt` — foreground polling loop, preview notification, result reporting;
- `MainActivity.kt` — pairing and permission setup;
- `BootReceiver.kt` — restart only when the owner left the agent enabled;
- `PhonePolicyTest.kt` — JUnit policy tests.

The app is side-loaded and never published to the Play Store. Signing instructions and the
sideload checklist are in `android/phone-agent/README.md`. `keystore.properties` and `*.jks` are
ignored.

## Verification

- `npx tsc --noEmit` — pass.
- `npm test` — 468 tests, 457 pass, 11 skipped, 0 fail.
- Phone-targeted tests — 23 tests across the service, routes, schemas, and migration:
  - `control-plane/tests/phone-agent.test.ts` (13);
  - `control-plane/tests/phone-routes.test.ts` (5);
  - `contracts/tests/phone-agent-schema.test.ts` (2);
  - `control-plane/tests/m1-migrations.test.ts` (3).
- `npm run build` — pass.
- `npm run test:e2e:control-plane` — 24 pass, including the phone preview/approval flow and
  desktop/mobile axe scans of `#/activity/phone`.
- `npm run test:e2e:preview` — 109 pass.

## Limits

- The Android APK is not built here: the container has no JDK or Android SDK. The owner must run
  `gradle :app:testDebugUnitTest`, `gradle :app:assembleRelease`, and `apksigner verify` on a
  machine with the SDK and a release keystore.
- Accessibility automation is best-effort. App updates, WebViews, custom keyboards, and
  anti-automation protections can break selectors. Failures are reported, not silently retried.
- Screenshot evidence stays on the phone. The control plane stores only a digest and a relative
  reference; a host-side evidence collector is owner-dependent.
- Notification reads are limited to the latest non-sensitive text per package and are never
  persisted.
- Physical Android HTTPS QA, battery-optimization behavior, and real device selectors remain
  owner-dependent.
- No paid third-party AI API is used anywhere in this phase.
