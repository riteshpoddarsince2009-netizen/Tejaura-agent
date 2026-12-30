# Prompt 8 — Integration, UI/UX, and End-to-End Validation

**Validation date:** 2026-11-22
**Branch:** `control-panel-prototype`
**Mode:** local preview, no production deployment, no external publishing.

---

## 1. Commands

```bash
npm run test:qa
```

This runs, in order:

1. `tsc --noEmit` (lint/typecheck);
2. the full Node test suite;
3. the production Vite build;
4. Playwright E2E against the production preview on `127.0.0.1:4173`.

Playwright Chromium was installed once with `npx playwright install chromium`.

## 2. Results

| Stage                  | Result                       |
| ---------------------- | ---------------------------- |
| Typecheck              | Pass                         |
| Node tests             | 174 pass, 0 fail, 10 skipped |
| Production build       | Pass                         |
| Playwright E2E         | 107 pass, 0 fail             |
| Overall `test:qa` exit | 0                            |

The 10 skipped Node tests are the existing Docker/container tests. Docker with
`node:22-alpine` was unavailable in this workspace, so they are not counted as passes.

## 3. E2E coverage

- Route rendering and unknown/missing-resource fallbacks.
- One `main` landmark, one `h1`, labelled navigation, and accessible control names.
- Chat creation, local response, draft preservation, stop, Enter/Shift+Enter, and
  simultaneous conversations.
- Conversation rename, archive, restore, and delete.
- Forge app routes: chats, projects, modules, scheduling, command, project workspace,
  research, studio, agents, settings, connections, and operations.
- Project workspace progressive sections and scoped local chat.
- Module Center installed/operational distinction.
- Scheduling draft without claiming a run.
- AI Connections sample boundary.
- Theme switching, compact density, reduced motion, and sample-data reset.
- Axe WCAG 2.2 AA scans on key routes, dialogs, and mobile drawers.
- No horizontal overflow and no backend/AI requests from the visual prototype.
- M3 canonical project read model is covered by the Node API test, not the visual
  prototype, because the prototype remains sample-data only.

## 4. UI/UX observations

- The mobile-first shell, focus order, and accessible names passed the automated checks.
- Light and dark theme tokens passed the route scans.
- Reduced-motion preferences are honored.
- No visual route depends on live AI or backend calls.
- The sample AI Connections data still references commercial provider endpoints as
  display-only samples. This is recorded in the Prompt 7 audit and must be removed or
  relabelled before production.

## 5. Release boundary

- No production deployment, PR merge, external publishing, credential change, or paid
  infrastructure was performed.
- Docker container isolation tests, physical GPU/AirLLM verification, and independent
  audit sign-off remain open release conditions.
