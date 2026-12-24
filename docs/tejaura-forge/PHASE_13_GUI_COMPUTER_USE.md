# Phase 13 — GUI Computer-Use

**Status:** Phase 13 complete, pending owner review. Verified 2026-11-22 against the working tree.

## Goal

Operate software that has no API through a display, without giving an agent an unbounded desktop.

## Safety model

- A session starts only when a display is configured and the adapter reports it reachable.
  No display means no session.
- The default production adapter fails closed with `COMPUTER_USE_NOT_CONFIGURED`. Host display
  control requires both `TEJAURA_COMPUTER_USE_PROVIDER=local_display` and
  `TEJAURA_COMPUTER_USE_ALLOW_HOST_DISPLAY=1`; it is development-only because the host display is
  not an isolation boundary.
- A destructive click requires an approved single-use owner approval. Without one the action is
  recorded as `denied` and never reaches the adapter.
- Approval verification is performed by the existing `ApprovalService`. The approval must match the
  session id, action `computer_use:destructive_click`, scope `computer_use:click`, and sandbox
  environment.
- At most two sessions may be active per owner.
- Session access is limited to the owner and the actor that created the session.
- Every action is audited as `computer_use.action.executed`, `computer_use.action.denied`, or
  `computer_use.action.failed`.

## Session recording

Each session writes a JSONL recording under `<stateDir>/computer-use-recordings/`. Every action
appends its timestamp, kind, status, detail, and screenshot path. Screenshots are stored beside the
recording as PNG files with owner-only permissions. Stopping a session appends `session.stopped`.

This is an action-and-screenshot recording, not a video capture. It is sufficient to reconstruct
what the operator did and to attach evidence to an audit or improvement proposal.

## Actions

- `screenshot`
- `click` and `double_click` (`left`, `middle`, `right`)
- `type`
- `key`
- `scroll`
- `move`
- `wait`

Coordinates and scroll amounts are bounded. Text is capped at 10,000 characters and keys at 100
characters. Typed text is redacted in the action record; only its length reaches the adapter result.
Every action captures a post-action screenshot.

## Owner APIs

- `GET /api/computer-use/status`
- `GET /api/computer-use/sessions`
- `POST /api/computer-use/sessions`
- `GET /api/computer-use/sessions/:id`
- `POST /api/computer-use/sessions/:id/actions`
- `POST /api/computer-use/sessions/:id/stop`

All routes are owner-authenticated with `governance:read` or `governance:write`.

## Data

Migration `036_computer_use_sessions` adds:

- `computer_use_sessions` — owner, creator, display, provider, status, recording path, timestamps.
- `computer_use_actions` — action kind, coordinates, destructive flag, approval id, status, detail,
  screenshot path, timestamps.

## Tests

`control-plane/tests/computer-use.test.ts` covers:

- no display means no session;
- an unreachable display means no session;
- session start creates a recording;
- screenshots are captured and saved;
- a destructive click without approval is denied and never reaches the adapter;
- a labelled destructive target requires approval even without the explicit flag;
- an approved destructive click executes;
- a rejected approval blocks the click;
- non-owners cannot act on a session;
- stopped sessions reject further actions.

`control-plane/tests/business-ops-routes.test.ts` covers the owner routes, including the
`APPROVAL_REQUIRED` response.

## Limits

- No paid vision or computer-use API is used. Actions are explicit calls from the owner or an agent;
  a local vision planner can call the same service after a verified local vision runtime exists.
- The shipped adapter drives a local X display through `xdotool` and ImageMagick `import`. A
  production deployment must put an isolated container or VM behind the same `ComputerUseAdapter`
  interface.
- Tests may inject `MockComputerUseAdapter` directly or set `TEJAURA_COMPUTER_USE_PROVIDER=mock`
  with `NODE_ENV=test`. The mock is rejected in production.
- Browser-specific automation is not enabled through this path. The existing sandbox policy still
  denies unrestricted browser access.
