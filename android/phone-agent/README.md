# TEJAURA Phone Agent (Android)

This is the Phase 19 Android device agent. It is a **device**, not the worker and not the model
host. It can execute only bounded, owner-approved actions against the phone's visible UI. The
control plane remains authoritative for policy, approvals, and audit.

## Hard boundaries

- No money, OTPs, SMS codes, banking, payments, passwords, credential vaults, contacts, or gallery.
- No silent installs, unknown-source installs, or package-manager automation.
- No `READ_SMS`, `READ_CONTACTS`, `READ_CALL_LOG`, `READ_EXTERNAL_STORAGE`, `REQUEST_INSTALL_PACKAGES`,
  or `SYSTEM_ALERT_WINDOW` permission is declared.
- No raw screenshot leaves the phone. The app stores PNG evidence in its private files directory
  and sends only a SHA-256 digest and a relative evidence reference.
- HTTPS only. Cleartext traffic is disabled in `network_security_config.xml`.
- The phone clock must stay within five minutes of the control plane; signed requests outside that
  window are rejected.
- The private key is generated in Android Keystore and never exported. The control plane receives
  the public key only.
- The app is side-loaded, never published to the Play Store.

## Pairing flow

1. The owner creates a one-time pairing code in the control plane:
   `POST /api/devices/pairing-codes` (owner session required).
2. The owner installs and opens this app, enters the control-plane HTTPS URL, the pairing code, and
   a device name.
3. The app generates an RSA key pair in Android Keystore and calls
   `POST /api/v1/phone/pair` with the public key. The code is single-use and expires after ten
   minutes.
4. The owner grants Accessibility and Notification Access in Android settings.
5. The owner creates an action in the control plane, previews it, and approves or denies it.
6. The app polls `GET /api/v1/phone/device/next` with a signed device request. It shows a local
   preview notification, executes the approved action, captures screenshot evidence, and reports
   the result to `POST /api/v1/phone/device/actions/{id}/result`.

Safe-action grants (`open_app`, `read_notification`) are owner-controlled in the control plane.
They skip the per-action confirmation but are still audited and still require screenshot evidence.

## Build and sign

Requirements: JDK 17, Android SDK platform 35, and Gradle 8.9 or Android Studio. This repository
container does not include the Android SDK, so the APK is built by the owner on a machine with the
SDK installed.

```bash
cd android/phone-agent
gradle :app:testDebugUnitTest
gradle :app:assembleDebug
```

For a signed release APK, create a release keystore once and keep it offline:

```bash
keytool -genkeypair -v \
  -keystore tejaura-phone-release.jks \
  -alias tejaura-phone \
  -keyalg RSA -keysize 3072 -validity 3650
cp keystore.properties.example keystore.properties
# Edit keystore.properties with the real passwords and path. Never commit it.
gradle :app:assembleRelease
apksigner verify --print-certs app/build/outputs/apk/release/app-release.apk
```

`keystore.properties` and `*.jks` are ignored by `android/phone-agent/.gitignore`.

## Sideload

```bash
adb install -r app/build/outputs/apk/release/app-release.apk
```

Then:

1. Open **TEJAURA Phone Agent**.
2. Grant notification permission.
3. Pair with the control-plane URL and one-time code.
4. Open Accessibility settings and enable **TEJAURA Phone Agent actions**.
5. Open Notification access and enable **TEJAURA Phone Agent notifications**.
6. Start the agent.

The local preview notification needs Android notification permission. Server-side preview and owner
approval remain authoritative if notifications are blocked.

The app is best-effort. Android app updates, custom keyboards, WebViews, and anti-automation
protections can break selectors. A failed action is reported as failed and must not be retried
blindly; the owner previews a new action instead. Results are reported once; a network failure can
leave an action dispatched until the owner reviews it.

## Source map

- `PairingStore.kt` — Android Keystore key, signed request helper, local pairing state.
- `ApiClient.kt` — HTTPS-only signed device API client.
- `PhonePolicy.kt` — on-device mirror of permanent forbidden categories and packages.
- `PhoneAccessibilityService.kt` — app launch, UI tap, non-sensitive form fill, screenshot evidence.
- `PhoneNotificationListener.kt` — in-memory, non-sensitive notification reads only.
- `PhoneAgentService.kt` — foreground polling loop, preview notification, result reporting.
- `MainActivity.kt` — pairing and permission setup.
- `BootReceiver.kt` — restarts the agent after reboot only when the owner left it enabled.
