# TEJAURA Desktop Companion

A thin Electron client for the owner's computer. It is a device, not a second brain. It polls the
control plane for an active owner-started session, executes only approved desktop actions, reports
results, and shows the live HUD.

Developed by Ritesh Poddar.

## Run

```bash
cd desktop/companion
npm install
TEJAURA_CONTROL_PLANE_URL=http://127.0.0.1:3000 npm start
```

The control plane must be running locally or over HTTPS. The client refuses credential-bearing URLs,
plaintext remote HTTP, and redirects.

## Pair

1. In the dashboard, open **Activity → Desktop Companion** and create a pairing code.
2. Paste the code into the companion, choose a device name, and pair.
3. The client generates an RSA-2048 key pair. The private key is encrypted with Electron
   `safeStorage` when available and never sent to the renderer or the control plane.
4. Start a desktop session from the dashboard. The companion polls the signed
   `/api/v1/desktop/device/active-session` endpoint and shows the HUD.

## HUD

The HUD shows the current task, step timeline, mode, visible-session state, action-recording state,
pending approval count, and the emergency-stop hotkey. The hotkey is
`CommandOrControl+Shift+Escape`.

## Tools

All fifteen tools are risk-classed in the control plane Tool Gateway and in the desktop service.

| Tool                      | Risk        | Approval | On-screen confirm |
| ------------------------- | ----------- | -------- | ----------------- |
| `desktop_open_app`        | medium      | yes      | no                |
| `desktop_window_manage`   | medium      | yes      | no                |
| `desktop_clipboard_read`  | low         | no       | no                |
| `desktop_clipboard_write` | medium      | yes      | no                |
| `desktop_file_read`       | low         | no       | no                |
| `desktop_file_write`      | medium      | yes      | yes               |
| `desktop_screenshot`      | low         | no       | no                |
| `desktop_media_control`   | low         | no       | no                |
| `desktop_volume`          | low         | no       | no                |
| `desktop_brightness`      | medium      | yes      | no                |
| `desktop_timer`           | low         | no       | no                |
| `desktop_reminder`        | medium      | yes      | no                |
| `desktop_terminal`        | high        | yes      | yes               |
| `desktop_input_control`   | destructive | yes      | yes               |
| `desktop_gesture`         | medium      | yes      | no                |

Read-only tools run automatically. Write and destructive tools need owner approval. Irreversible
tools also need the on-screen confirmation returned by the paired client. Input control requires an
active, visible session and a registered emergency-stop hotkey.

## Voice

The companion uses the existing local voice worker through device-signed endpoints:

- `GET /api/v1/desktop/device/voice/status`
- `POST /api/v1/desktop/device/voice/transcribe`
- `POST /api/v1/desktop/device/voice/speak`

The worker runs `whisper.cpp` and `piper` locally. No paid third-party AI API is used. The wake word
is optional and off by default; the companion uses a local audio-energy gate and then the local
transcriber. The voice is a TEJAURA-owned persona voice, not a clone of a real person.

## Permanent exclusions

- credential and banking windows;
- password managers;
- webcam recording of people;
- BLE or RF scanning of other devices;
- unattended mouse or keyboard takeover.

The control plane rejects these before an action is persisted. The desktop shell also checks the
visible-session and gesture flags before executing an approved action.

## Limitations

- The Electron dependency is not installed in the control-plane container. The source is checked
  with `node --check`; a real desktop build and OS-level QA remain owner-dependent.
- macOS and Linux have the primary command implementations. Windows support is intentionally
  incomplete rather than pretending to work.
- The companion never stores a model, an owner session cookie, or a control-plane secret.
