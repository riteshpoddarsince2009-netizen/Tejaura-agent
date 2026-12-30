# Phase 22 — Desktop companion (Ultron-inspired, governed)

Status: implemented. The owner can pair a thin Electron desktop client, start a visible,
action-recorded session, and run fifteen risk-classed desktop tools only after the same owner
approval and evidence gates used elsewhere in TEJAURA.

The companion is a **client, not a second brain**. It has no local model, no owner session cookie,
and no control-plane secret. The control plane remains the policy authority, approval authority,
and evidence store.

## Design

- Pairing reuses the Phase 16 device signature flow. The client generates an RSA-2048 key pair; the
  private key stays on the computer and is encrypted with Electron `safeStorage` when available.
- Every device call is signed over `METHOD\nPATH\nTIMESTAMP\nNONCE` and sent in
  `X-TEJAURA-DEVICE`. The control plane verifies the signature, timestamp, nonce, and active device
  status before reading the body.
- The desktop shell polls the signed active-session endpoint, shows a live HUD, claims only
  `approved` actions, executes them locally, and posts a result with evidence.
- The control plane never dispatches a pending action. Owner approval, and for irreversible tools an
  on-screen confirmation, must happen first.
- The shell refuses remote plaintext HTTP, credential-bearing URLs, and redirects. It accepts HTTPS
  or localhost HTTP only.

## Data model

Migration **46** (`046_desktop_companion`) adds:

- `desktop_sessions` — owner, paired device, mode, visible flag, recording flag, optional gesture
  flag, voice/wake-word settings, emergency-stop hotkey, current task, step timeline, heartbeat,
  lifecycle timestamps, stop reason, emergency-stop timestamp, and expiry.
- `desktop_actions` — session, device, tool, title, JSON arguments, risk, status, approval and
  confirmation flags, approval id, owner decision, dispatch/result timestamps, result, evidence,
  failure code, and expiry.
- `desktop_action_events` — append-only action and session events used by the HUD and the evidence
  trail.

## Tool catalogue

Fifteen tools are seeded into the Tool Gateway and mirrored in the desktop service:

| Risk        | Tools                                                                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| low         | `desktop_clipboard_read`, `desktop_file_read`, `desktop_screenshot`, `desktop_media_control`, `desktop_volume`, `desktop_timer`                           |
| medium      | `desktop_open_app`, `desktop_window_manage`, `desktop_clipboard_write`, `desktop_file_write`, `desktop_brightness`, `desktop_reminder`, `desktop_gesture` |
| high        | `desktop_terminal`                                                                                                                                        |
| destructive | `desktop_input_control`                                                                                                                                   |

Low-risk tools run automatically. Medium, high, and destructive tools need owner approval.
`desktop_file_write`, `desktop_terminal`, and `desktop_input_control` are irreversible and also need
the on-screen confirmation returned by the paired client.

## Policy invariants

- Only the owner can start, update, stop, preview, request, approve, deny, or confirm a desktop
  action. Agent callers get `DESKTOP_OWNER_ONLY`.
- A session must belong to an active paired device. Unpaired and revoked devices are rejected.
- Input control and gesture input require an active, visible session. Gesture input is off by
  default and must be explicitly enabled for the session.
- Input control requires a registered emergency-stop hotkey. The default is
  `Ctrl+Shift+Escape`; the client registers it globally.
- Credential, banking, password-manager, webcam, Bluetooth/BLE/RF, and unattended-input paths are
  rejected before an action is persisted.
- File paths must stay inside the owner home directory. Sensitive paths such as `.ssh`, `.aws`,
  `.gnupg`, `.env`, keychains, password stores, wallets, and credentials are rejected.
- Terminal commands use a six-command allowlist (`ls`, `cat`, `grep`, `date`, `whoami`, `pwd`) and
  reject shell metacharacters. No shell is spawned.
- Every action records `session.started`, `action.requested`, `action.approved`,
  `action.confirmed`, `action.dispatched`, and `action.result` events. The HUD reads the same event
  stream.
- Emergency stop marks the session stopped, cancels pending, confirmed, approved, and dispatched
  actions, and writes an auditable event.
- Every mutation is audited under the `desktop` resource type.

## Owner API

- `GET /api/v1/desktop/devices`
- `POST /api/v1/desktop/pairing-code`
- `POST /api/v1/desktop/pair` (unpaired client)
- `GET /api/v1/desktop/tools`
- `GET/POST /api/v1/desktop/sessions`
- `GET/PATCH /api/v1/desktop/sessions/:id`
- `GET /api/v1/desktop/sessions/:id/hud`
- `POST /api/v1/desktop/sessions/:id/stop`
- `POST /api/v1/desktop/sessions/:id/actions/preview`
- `POST /api/v1/desktop/sessions/:id/actions`
- `GET /api/v1/desktop/actions`
- `GET /api/v1/desktop/actions/:id`
- `POST /api/v1/desktop/actions/:id/approve`
- `POST /api/v1/desktop/actions/:id/confirm`
- `POST /api/v1/desktop/actions/:id/deny`

## Device API

- `GET /api/v1/desktop/device/active-session`
- `GET /api/v1/desktop/device/session?session_id=...`
- `GET /api/v1/desktop/device/next`
- `POST /api/v1/desktop/device/actions/:id/confirm`
- `POST /api/v1/desktop/device/actions/:id/result`
- `POST /api/v1/desktop/device/heartbeat`
- `POST /api/v1/desktop/device/emergency-stop`
- `GET /api/v1/desktop/device/voice/status`
- `POST /api/v1/desktop/device/voice/transcribe`
- `POST /api/v1/desktop/device/voice/speak`

## Dashboard

Activity → Desktop Companion (`#/activity/desktop`) in `src/components/DesktopCompanionView.tsx`
shows:

- pairing-code creation and paired-device selection;
- visible-session start with task timeline, recording flag, and optional gesture flag;
- the live HUD with mode, visibility, recording, pending approvals, recent events, and emergency stop;
- the fifteen-tool catalogue with risk, approval, and confirmation requirements;
- a preview surface and action request form;
- an action ledger with approval, denial, and on-screen confirmation controls.

The dashboard is a control surface. It does not execute desktop tools.

## Desktop shell

`desktop/companion/` is an Electron client:

- `main.cjs` owns the private key, signs device calls, polls the session/HUD, executes approved
  actions, posts results, and registers the emergency-stop shortcut.
- `preload.cjs` exposes only bounded IPC methods through `contextBridge`.
- `tools.cjs` implements the fifteen local tools without a shell. macOS and Linux are the primary
  implementations; Windows support is intentionally incomplete.
- `renderer/` shows the HUD, pairing form, push-to-talk, optional local wake-word gate, and emergency
  stop.

Voice uses the existing local `whisper.cpp` and `piper` worker through device-signed endpoints. The
voice is a TEJAURA-owned persona voice, not a clone of a real person. No paid third-party AI API is
used.

## Tests

- `control-plane/tests/desktop-companion.test.ts` covers unpaired-device rejection, visible-session
  rules, read-only auto-run, approval and on-screen confirmation, destructive input control,
  credential/banking/webcam/terminal blocks, emergency stop, event recording, and the exact fifteen
  tool risks.
- `control-plane/tests/desktop-routes.test.ts` covers pairing, signed device routes, the complete
  owner write HTTP flow, result reporting, signed local voice, a blocked banking target, and device
  emergency stop.
- `control-plane/tests/m1-migrations.test.ts` asserts migration 46 and the three new tables.
- `control-plane/tests/ui-render.test.ts` renders the desktop companion workspace and keeps the
  frontend secret guard green.
- `desktop/companion/package.json` exposes `npm run check` for `node --check` on every shell source.

## Limitations

- Electron is not installed in the control-plane container. The shell source is syntax-checked;
  a real desktop build, OS-level tool QA, and signed installers remain owner-dependent.
- macOS and Linux are the primary tool implementations. Windows support is deliberately incomplete
  rather than pretending to work.
- The wake-word gate is a local audio-energy heuristic plus the local transcriber, not a trained
  always-on wake-word model.
- The companion depends on the phone path and device-signature flow already proven in Phase 19.
- No paid third-party AI API is used.
