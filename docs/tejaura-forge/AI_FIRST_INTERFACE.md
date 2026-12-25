# AI-First TEJAURA Interface

Status: implemented in `src/App.tsx` and `src/components/intelligence/`.

## Primary experience

TEJAURA opens on Chat. The owner sees a conversation area, TEJAURA presence, a composer,
history, new-chat control, and short suggestions. There is no agency hero, quotation form,
pricing card, testimonial, or service grid on the home screen.

Primary destinations are deliberately narrow:

1. **Chat** — talk to TEJAURA and start work.
2. **Projects** — projects, skills, operations, and the business brief.
3. **Agents** — agents, workforce, organisation, tasks, and schedules.
4. **Workbench** — the live Forge workbench.
5. **Models** — model and runtime health.
6. **Memory** — owner-approved context and evidence.
7. **Activity** — approvals, phone, desktop, audit, security division, and system status.
8. **Settings** — owner controls, policy, security, administration, and evolution.

Mobile keeps Chat, Agents, and Activity in the bottom bar; Projects, Workbench, Models,
Memory, and Settings live in the More sheet.

Old hash routes remain valid. `#/missions`, `#/workspaces`, `#/forge`, `#/knowledge`,
and `#/evolution` resolve to the same underlying screens, so existing links do not break.

## Real execution panel

`MissionActivityPanel` is part of the conversation. It is not a mock:

- It calls `GET /api/stage46/tasks?project_id=...` every 3 seconds.
- It shows persisted task status, agent, department, error, approval waits, and progress.
- It lets the owner cancel a non-terminal task with a reason.
- It states that no simulated activity is shown.
- `Begin mission` creates the Stage 4.6 project and calls `processStage46Queue(8)` so the
  CEO plan can begin executing immediately. The panel then reads the real ledger.

## Empty and error states

- No conversation: a single “What can I help you with?” prompt and composer.
- No tasks yet: “The planner has not produced tasks yet.”
- API failure: an alert with the real error and retry through the next poll.
- Streaming: the assistant message shows Thinking until the first token arrives.
- Failed generation: the existing generation error note gives a recovery action.

## Verification

- `npx tsc --noEmit` — pass.
- `npm run lint` — pass.
- `npm run build` — pass.
- `npx tsx --test control-plane/tests/ui-render.test.ts` — 7 pass, including the mission
  activity panel render assertion.
- `npx playwright test -c playwright.control-plane.config.ts` — 30 pass after the
  navigation and mission-label updates.

## Honest limits

- The browser suite mocks the owner session and API responses; real owner login over HTTPS
  remains manual QA.
- Attachment upload is not implemented in the composer.
- The activity panel reflects Stage 4.6 delegation tasks. It does not invent a separate
  mission timeline.
- The interface does not claim a model or agent ran unless a persisted task exists.
