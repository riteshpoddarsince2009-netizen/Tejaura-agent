# TEJAURA — Experience Redesign Direction

**Status:** Proposal for owner review. No production interface has been changed yet.

**Review artifact:** `docs/design/tejaura-direction.html`
**Rendered reference:** `docs/design/tejaura-direction.png`

---

## 1. What the current application actually is

The real owner application is `src/App.tsx`, backed by the existing Express/SQLite
control plane. The sample-only `src/prototype` and `src/forge` entry points are not the
production owner experience and are out of scope for this redesign.

Verified current state:

| Area           | Finding                                                                                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default screen | `System Overview` metric dashboard with four statistic cards and a task table.                                                                                                                  |
| Navigation     | 15-item desktop sidebar; 5 mobile bottom tabs plus paired sub-switchers.                                                                                                                        |
| Mobile chat    | `Conversations` is not reachable from the mobile bottom bar or mobile sub-switchers. Voice is the only path that opens it.                                                                      |
| Chat           | A separate two-panel screen. It streams real local-model responses and supports stop, but has no mission creation, mission context, approvals, or task tree.                                    |
| Mission engine | Stage 4.6 already creates real objectives and a CEO planning task through `POST /api/stage46/projects`. Task trees, events, agents, metrics, and approvals are available through existing APIs. |
| Visual system  | Hard-coded Tailwind colours in individual views; only font variables exist in `src/index.css`.                                                                                                  |
| Shared UI      | No shared button, dialog, menu, field, status, or surface primitives.                                                                                                                           |
| Routing        | In-memory `activeTab` state; no deep-linkable conversation or mission URL.                                                                                                                      |
| Voice          | Floating recorder overlays content on mobile and is disconnected from the composer.                                                                                                             |
| Motion         | `motion` is installed but unused. No reduced-motion strategy.                                                                                                                                   |
| Light mode     | Not implemented. Dark is the only theme.                                                                                                                                                        |

This is a governance dashboard with a chat screen attached. The redesign must reverse that:
the intelligence is the surface, and governance appears when it matters.

---

## 2. Design thesis

**TEJAURA is a quiet, exacting intelligence with a visible memory of its work.**

The interface should feel like entering a private observatory, not opening an admin product.
The owner speaks; TEJAURA shapes the work; the system shows real state without exposing
machinery unless asked.

Three rules drive every screen:

1. **Conversation is the primary surface.** Missions, approvals, and workspaces are
   contextual extensions of the conversation, not separate products.
2. **Restraint is the luxury.** Hairlines, proportion, typography, and negative space carry
   the identity. No glass, neon, gradients, ornamental charts, or decorative cards.
3. **State must be real.** A status is shown only when the backend reports it. No fake
   percentages, no simulated agent activity, no optimistic success for owner-gated actions.

### Visual identity: “Obsidian Instrument”

An original direction built from the language of precision instruments: warm ivory type on
obsidian, thin orbital geometry, a single mineral accent, and editorial serif display type.
It is closer to a private atlas or an architectural drawing than to a sci-fi control room.

---

## 3. Visual system

### 3.1 Colour

| Token           | Value                    | Use                                   |
| --------------- | ------------------------ | ------------------------------------- |
| `--ink`         | `#08090A`                | Application canvas                    |
| `--graphite`    | `#0E1012`                | Raised canvas / navigation            |
| `--surface`     | `#141719`                | Composer, selected rows               |
| `--surface-2`   | `#191D20`                | Hover, inset fields                   |
| `--line`        | `rgba(236,232,224,0.11)` | Hairline dividers                     |
| `--line-strong` | `rgba(236,232,224,0.18)` | Focused field, selected edge          |
| `--text`        | `#ECE8E0`                | Primary text                          |
| `--muted`       | `#90969C`                | Secondary text                        |
| `--quiet`       | `#656B70`                | Metadata, disabled                    |
| `--jade`        | `#8FB9AE`                | Active state, healthy state, presence |
| `--amber`       | `#C7A26B`                | Owner attention, approval waiting     |
| `--rust`        | `#B56A5A`                | Failure, destructive confirmation     |

No other accent colours. No colour is used for decoration.

### 3.2 Typography

| Role                 | Typeface         | Treatment                                                       |
| -------------------- | ---------------- | --------------------------------------------------------------- |
| Display / wordmark   | Instrument Serif | Large, tight tracking, italic used only for one emphasised word |
| Interface / body     | Manrope          | 300–600, 11–16px, generous line height                          |
| Metadata / technical | JetBrains Mono   | 8–10px, uppercase, wide tracking, used sparingly                |

The serif is the identity. The sans is the working voice. The mono is the instrument label.
This pairing avoids the generic AI-product look without adding a heavy dependency.

### 3.3 Form and spacing

- 4px base spacing unit; primary rhythm at 8, 12, 16, 24, 32, 48, 64.
- Surfaces are flat. Borders are 1px hairlines, never heavy outlines.
- Radius: 0–2px for panels, 999px only for the voice control.
- No shadows. Depth comes from value shifts and spacing.
- Content measure: 680–760px for conversation; 520px for explanatory prose.
- Desktop shell: 64px top bar, 48px side padding, optional 300px context rail.
- Mobile shell: 56px top bar, 20px side padding, safe-area bottom inset.

### 3.4 Motion

- CSS transitions only; no new animation dependency.
- Standard transition: 180–240ms, `cubic-bezier(0.22, 1, 0.36, 1)`.
- No looping motion unless a real operation is active.
- `prefers-reduced-motion: reduce` removes rotation, pulsing, and smooth scrolling while
  preserving state labels and colour.

---

## 4. TEJAURA presence

The presence is an original **Meridian**: three thin elliptical arcs crossing a single
mineral point, like an astrolabe reduced to its essential lines. It is not a orb, not a
glowing sphere, and not a character.

| Application state | Presence behaviour                           | Text label                  |
| ----------------- | -------------------------------------------- | --------------------------- |
| Idle              | Static arcs, quiet point                     | `TEJAURA is present`        |
| Listening         | Outer arc opens by 2px, point brightens      | `Listening`                 |
| Thinking          | Arcs rotate slowly in opposite directions    | `Thinking`                  |
| Planning          | Arc segments separate into three nodes       | `Planning mission`          |
| Executing         | One arc sweeps once per completed task event | `Executing · 2 of 5`        |
| Waiting for owner | Point turns amber, motion stops              | `Waiting for your decision` |
| Complete          | Arcs align, then settle                      | `Complete`                  |
| Error             | Point turns rust, arcs hold still            | `Needs attention`           |

Only `Listening`, `Thinking`, `Planning`, `Executing`, `Waiting`, and `Error` animate, and
only while the corresponding backend state is active. Completion settles once and stops.

---

## 5. Information architecture

### 5.1 Primary destinations

| Destination      | Purpose                                                        | Existing surfaces reused                                                               |
| ---------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Intelligence** | Conversation, mission drafts, recent work, owner attention     | `ConversationsView`, `VoiceBar`, new composer and thread                               |
| **Missions**     | Active and completed missions, task trees, agents, evidence    | Stage 4.6 APIs, `TaskCenterView` detail patterns                                       |
| **Workspaces**   | Long-lived projects and domain surfaces                        | `ProjectsManagementView`, `BusinessOpsView`, `BusinessBriefView`                       |
| **Knowledge**    | Research evidence, business briefs, skills, reference material | `BusinessBriefView`, research/skills APIs                                              |
| **Activity**     | Approvals, audit, execution events                             | `ApprovalInboxView`, `AuditCenterView`, task events                                    |
| **Settings**     | Models, policy, security, admin, connectors                    | `ModelsRuntimesView`, `PolicyInspectorView`, `SecuritySettingsView`, `SystemAdminView` |

The desktop top bar contains these six destinations. There is no permanent 15-item sidebar.

### 5.2 Routes

Use lightweight hash routing without a new dependency:

| Route                              | Screen                                      |
| ---------------------------------- | ------------------------------------------- |
| `#/`                               | Intelligence home                           |
| `#/c/:conversationId`              | Active conversation                         |
| `#/missions`                       | Mission list                                |
| `#/missions/:missionId`            | Mission detail                              |
| `#/workspaces`                     | Workspace ledger                            |
| `#/workspaces/:workspaceId`        | Domain workspace                            |
| `#/knowledge`                      | Knowledge index                             |
| `#/activity`                       | Approvals and activity                      |
| `#/activity/approvals/:approvalId` | Approval detail                             |
| `#/settings`                       | Settings index                              |
| `#/settings/:section`              | Models, policy, security, admin, connectors |

Routes are owner-scoped. A route never exposes data that the current session cannot read.

### 5.3 Mobile navigation

Bottom bar: **Intelligence · Missions · Activity · More**.

- `More` opens a sheet with Workspaces, Knowledge, Settings, and sign out.
- Conversation and mission detail are full-height pages with a back affordance.
- The composer is sticky and reachable with one hand.
- No paired sub-switcher rows.
- The floating voice control is removed; voice becomes a button inside the composer.

---

## 6. Key screens

### 6.1 Intelligence home

```text
┌──────────────────────────────────────────────────────────────────────┐
│ TEJAURA    Intelligence  Missions  Workspaces  Knowledge  Activity  Settings │
│                                              System clear   ⌘K   OW  │
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│                    [ Meridian presence ]                             │
│                    TEJAURA IS PRESENT                                │
│                                                                      │
│                    What should we create?                            │
│                                                                      │
│         Speak naturally. TEJAURA will shape the mission,             │
│         assemble the right agents, and show you the work.            │
│                                                                      │
│      ┌────────────────────────────────────────────────────────┐      │
│      │ Ask TEJAURA to build, research, design, or review…     │      │
│      │ Local runtime · no paid fallback        [voice] [send] │      │
│      └────────────────────────────────────────────────────────┘      │
│                                                                      │
│      Build a new business   Research this opportunity                │
│      Design a premium website   Continue yesterday’s mission         │
│                                                                      │
│      ── Active mission ─────────────────────────────────────────     │
│      A private members’ travel club · Planning · 2 agents            │
│                                                                      │
│      Conversation        Mission        Evidence                     │
└──────────────────────────────────────────────────────────────────────┘
```

The right context rail appears only when there is an active mission or owner decision. On
an empty account it is absent, leaving the presence and composer as the whole screen.

### 6.2 Active conversation

```text
┌──────────────────────────────────────────────────────────────────────┐
│ ‹  A private members’ travel club                  ⋯   Activity  OW  │
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  You                                                                 │
│  Build a private travel club for people who value quiet luxury.      │
│                                                                      │
│  TEJAURA                                                             │
│  I’ve shaped this into a mission with three workstreams.             │
│  Strategy will define the promise and operating model. Research      │
│  will test the audience and comparable clubs. Design will wait for   │
│  the approved brief.                                                 │
│                                                                      │
│  ┌─ Mission draft ───────────────────────────────────────────────┐   │
│  │ A private members’ travel club                               │   │
│  │ Strategy · Research · Design                                 │   │
│  │ [ Review mission ]                    [ Begin mission ]      │   │
│  └──────────────────────────────────────────────────────────────┘   │
│                                                                      │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │ Reply to TEJAURA…                                  [mic] [↑] │   │
│  └──────────────────────────────────────────────────────────────┘   │
│  Actions that change the world require your approval.                │
└──────────────────────────────────────────────────────────────────────┘
```

Assistant text is plain prose on the canvas, not a bubble. User messages are a soft inset
block. Mission drafts and approval requests are the only bordered cards in the thread.

### 6.3 Mission detail

```text
┌──────────────────────────────────────────────────────────────────────┐
│ Missions                                                             │
├───────────────────┬──────────────────────────────────┬───────────────┤
│ Active            │ A private members’ travel club    │ Owner attention│
│ Private travel…   │ Planning · 2 agents               │ [Approval]    │
│ Atelier website   │                                   │               │
│ Market scan       │ Shape the opportunity   In progress│ Assigned     │
│ Q1 content        │ Review the plan         Waiting   │ Strategy      │
│                   │ Design the identity     Queued    │ Research      │
│                   │ Build the launch surface Queued   │               │
│                   │                                   │ Evidence      │
│                   │ [Expand task tree] [Open evidence]│ 4 notes       │
└───────────────────┴──────────────────────────────────┴───────────────┘
```

- The mission list is a compact ledger, not a card grid.
- Each row shows the real Stage 4.6 task status. No percentages.
- Expanding a row reveals children, assigned agent, dependencies, events, outputs, and
  errors from `GET /api/stage46/tasks/:id`.
- Approvals appear in the right rail with `Approve`, `Reject`, and `Review` actions.
- `Cancel mission` is available where the backend supports cancellation. `Pause` and
  `Resume` are not shown until a real backend capability exists.

### 6.4 Workspaces

Workspaces are long-lived surfaces, not chat threads:

- **Projects**: existing project management, health, deployment state, pending approvals.
- **Business operations**: publishing, support, billing, automation, agent runs.
- **Creative Studio**: content drafts, publishing channels, design deliverables.
- **Research**: evidence, sources, mission findings.

The workspace ledger is a list of records with one primary line and one metadata line. A
selected workspace opens into its domain surface. No workspace is invented if the backend
does not support it.

### 6.5 Activity

Approvals are the first thing on the page when any are pending. Below that, a chronological
activity stream combines task events, audit events, and mission state changes. Each event
has a plain-language summary; technical metadata is expandable.

### 6.6 Settings

A single settings index with sections:

- Profile & security
- Models & runtimes
- Policy
- Connectors & MCP
- Audit
- System administration

Advanced controls stay available but are one level below the default surface. No security
control is removed or weakened.

---

## 7. Conversation-to-mission behavior

There is no backend intent-classification endpoint. The redesign will not pretend there is
one.

Proposed behavior:

1. The owner sends a message through the existing conversation API.
2. A conservative frontend intent router recognises explicit mission imperatives:
   `build`, `create`, `research`, `design`, `analyse`, `continue`.
3. For an explicit imperative, TEJAURA creates a **mission draft card** in the thread using
   the message as the objective.
4. The card offers `Begin mission`. On confirmation, the frontend calls the existing
   `POST /api/stage46/projects` endpoint with the objective and an idempotency key.
5. The created mission appears immediately with real backend state.
6. For ambiguous requests, TEJAURA replies conversationally and offers
   `Turn into a mission` without creating anything.

This preserves owner authority and avoids a fake autonomous action. It also fits the
existing backend: Stage 4.6 already creates a real CEO planning task and delegates child
work.

Any L3/L4 action inside a mission still goes through the existing approval gate. Production
deploy, external publishing, spending, destructive operations, and permission changes are
never executed by the interface.

---

## 8. Backend mapping

| UI capability                          | Existing endpoint                                      | Notes                                     |
| -------------------------------------- | ------------------------------------------------------ | ----------------------------------------- |
| Conversation list/create/rename/delete | `/api/v1/conversations`                                | Real owner-scoped records, versioned      |
| Message history                        | `/api/v1/conversations/:id/messages`                   | Real persisted messages                   |
| Send message                           | `POST /api/v1/conversations/:id/messages`              | Idempotent; starts local-model generation |
| Stream response                        | `GET /api/v1/messages/:id/stream`                      | Real SSE stream                           |
| Stop response                          | `POST /api/v1/messages/:id/stop`                       | Real cancellation                         |
| Mission list                           | `GET /api/stage46/projects`                            | Real objectives                           |
| Create mission                         | `POST /api/stage46/projects`                           | Owner-only, creates CEO planning task     |
| Mission detail                         | `GET /api/stage46/tasks/:id`                           | Task, project, events, children           |
| Mission queue                          | `POST /api/stage46/queue/process`                      | Real processing trigger                   |
| Agents                                 | `GET /api/stage46/agents`                              | Department roster and state               |
| Mission metrics                        | `GET /api/stage46/metrics`                             | Real counts and alerts                    |
| Approvals                              | `GET /api/approvals`, `POST /api/approvals/:id/decide` | Owner-only decision                       |
| Tasks                                  | `/api/tasks`, `/api/tasks/:id`                         | Existing governed task engine             |
| Projects                               | `/api/projects`                                        | Existing managed projects                 |
| Business brief                         | `/api/business/brief`                                  | Existing owner-scoped brief               |
| Operations                             | `/api/business/operations/...`                         | Metrics, publishing, support, billing     |
| Research evidence                      | `/api/business/research/evidence`                      | Existing evidence records                 |
| Skills                                 | `/api/skills`                                          | Existing skill inventory                  |
| Models/runtimes                        | `/api/models`                                          | Existing inventory                        |
| Policy                                 | `/api/system/overview` action catalog                  | Existing policy catalogue                 |
| Audit                                  | `/api/audit`                                           | Existing immutable event log              |
| Security                               | `/api/auth/...`                                        | Existing session/MFA/recovery             |
| Admin                                  | `/api/system/...`                                      | Existing admin controls                   |

No new backend endpoint is required for the first redesign phase.

---

## 9. Component and file plan

### New shell and primitives

- `src/components/shell/AppShell.tsx` — top bar, mobile bar, route outlet
- `src/components/shell/TopBar.tsx`
- `src/components/shell/MobileNav.tsx`
- `src/components/shell/ContextRail.tsx`
- `src/components/ui/Surface.tsx`
- `src/components/ui/Field.tsx`
- `src/components/ui/Button.tsx`
- `src/components/ui/Status.tsx`
- `src/components/ui/EmptyState.tsx`
- `src/components/ui/Dialog.tsx`

### Intelligence

- `src/components/intelligence/IntelligenceHome.tsx`
- `src/components/intelligence/IntelligencePresence.tsx`
- `src/components/intelligence/Composer.tsx`
- `src/components/intelligence/MessageThread.tsx`
- `src/components/intelligence/MissionDraftCard.tsx`
- `src/components/intelligence/OwnerAttention.tsx`

### Missions

- `src/components/missions/MissionLedger.tsx`
- `src/components/missions/MissionDetail.tsx`
- `src/components/missions/MissionTaskTree.tsx`
- `src/components/missions/MissionEvidence.tsx`

### Reused, restyled inside the new shell

- `src/components/ApprovalInboxView.tsx`
- `src/components/TaskCenterView.tsx`
- `src/components/ProjectsManagementView.tsx`
- `src/components/BusinessBriefView.tsx`
- `src/components/BusinessOpsView.tsx`
- `src/components/AgentsManagementView.tsx`
- `src/components/AIWorkforceView.tsx`
- `src/components/ModelsRuntimesView.tsx`
- `src/components/PolicyInspectorView.tsx`
- `src/components/AuditCenterView.tsx`
- `src/components/SecuritySettingsView.tsx`
- `src/components/SystemAdminView.tsx`
- `src/components/VoiceBar.tsx` — converted into composer voice control

### Shell and tokens

- `src/App.tsx` — replace tab shell with route-aware shell
- `src/index.css` — design tokens, typography, focus, reduced motion
- `src/api/client.ts` — reuse; add only frontend orchestration helpers if needed
- `src/types/controlPlane.ts` — view models only; no backend contract changes

The sample-only `src/prototype` and `src/forge` entry points remain untouched.

---

## 10. Owner authority and trust rules

- No action button says “Done” until the backend confirms it.
- Sending a message may show `Sending` / `Thinking`; it never shows a completed assistant
  message before the stream completes.
- Mission creation shows `Creating mission` until `POST /api/stage46/projects` succeeds.
- Approvals remain owner-only. The redesigned UI cannot approve, reject, deploy, publish,
  spend, or change permissions on behalf of an agent.
- Sensitive actions keep their existing L3/L4 gates and approval cards.
- Errors preserve the owner’s message and offer a real retry.
- The interface never hides a pending approval behind a menu.

---

## 11. Implementation phases

### Phase 1 — Shell, tokens, Intelligence home, conversation

- Add design tokens and typography.
- Replace the 15-item sidebar with the six-destination top bar and mobile bar.
- Build the Meridian presence with real state mapping.
- Rebuild the conversation surface with composer, streaming, stop, and mission draft card.
- Integrate voice into the composer.
- Preserve all existing API behavior.

### Phase 2 — Missions and approvals

- Add mission ledger and mission detail.
- Connect Stage 4.6 task tree, agents, events, outputs, and metrics.
- Embed approval cards in conversation and mission detail.
- Add route deep links.

### Phase 3 — Workspaces, Knowledge, Activity, Settings

- Reorganize existing views into the new destinations without rewriting their data logic.
- Restyle shared surfaces and status treatments.
- Remove duplicate navigation and mobile sub-switchers.

### Phase 4 — Quality pass

- Desktop and mobile screenshots at 1440, 1024, 768, 390.
- Keyboard and screen-reader pass.
- Reduced-motion pass.
- Loading, empty, error, and offline states.
- Update UI tests and E2E coverage.

---

## 12. Verification plan

- `npm run lint`
- `npm test`
- `npm run build`
- `npm run test:e2e:preview`
- `npm run test:e2e:control-plane`
- Playwright screenshots at desktop and mobile sizes for:
  - Intelligence home
  - Active conversation with mission draft
  - Mission detail with task tree
  - Activity with pending approval
  - Settings
- Axe accessibility checks on the primary screens.
- Manual keyboard pass: tab order, focus visible, Escape closes panels, composer shortcuts.
- No fake progress or disconnected controls: every visible status must map to an API field.

---

## 13. Known limitations and backend gaps

These are real constraints, not design choices:

- **No mission pause/resume API.** The UI will show stop and cancel where supported. Pause
  and resume require an additive backend capability and a separate owner-approved change.
- **No chat-to-mission tool call in the backend.** Mission creation is a frontend
  orchestration over the existing Stage 4.6 objective endpoint, confirmed by the owner.
- **No file browser API.** Deliverable previews will use existing task outputs, content
  records, and evidence; the UI will not invent a file system.
- **No design-canvas backend.** Creative Studio will present existing content and publishing
  records, not a fake canvas.
- **No light theme yet.** Dark-first is the initial design. A light theme can follow once the
  token system is stable.
- **Real connector and GPU states depend on the owner environment.** The UI will show
  unavailable states honestly.

---

## 14. Decisions requested before implementation

1. **Navigation:** approve the six-destination top bar and four-item mobile bar, or keep a
   collapsed icon rail on desktop.
2. **Mission start:** approve the “explicit command creates a mission draft, owner confirms
   Begin mission” behavior, or prefer immediate mission creation for explicit imperatives.
3. **Visual direction:** approve Obsidian Instrument (serif display, ivory on obsidian,
   jade accent, Meridian presence) or request a different temperature before implementation.

Once approved, implementation proceeds in dependency order: tokens and shell, then
Intelligence, then Missions and Activity, then the remaining workspaces.

---

## 15. Implementation status

Approved direction: six-destination top bar, owner-confirmed mission drafts, and Obsidian
Instrument. The first implementation pass is complete.

- Design tokens and motion live in `src/index.css`.
- The six-destination shell and four-item mobile bar live in `src/App.tsx`. Workspaces,
  Knowledge, and Settings are reachable from the mobile More sheet.
- Intelligence is a real conversation surface, not a mock. It creates conversations through
  the existing control-plane API, streams assistant messages, detects explicit mission
  intent, and creates a Stage 4.6 objective only after the owner presses Begin mission.
- Missions now leads with a mission ledger and task tree. The department agent roster is
  collapsed below the pipeline.
- Existing governance views use the same ivory, graphite, jade, rust, and amber palette.
  Their APIs, controls, approval gates, and data contracts are unchanged.
- Approval Inbox exposes Pull all requests, which re-fetches the full pending queue through
  the existing approvals API.
- Control-plane E2E coverage now checks the Intelligence mission-draft flow and the mobile
  navigation path to Workspaces.

Revenue is now a first-class signal, not a card hidden in Activity:

- `control-plane/revenue/` owns an append-only `revenue_events` ledger (migration 029).
- `GET /api/revenue/events` returns recent payment events and a per-currency summary.
- `POST /api/revenue/events` lets the owner log a payment. Description and metadata are
  screened for sensitive payment data before storage.
- `POST /api/webhooks/revenue/:provider` accepts signed Payoneer or Stripe events through
  `X-TEJAURA-Revenue-Secret`; `TEJAURA_REVENUE_WEBHOOK_SECRET` and
  `TEJAURA_REVENUE_OWNER_ID` must be configured. Events are idempotent by provider and
  external event ID.
- Intelligence renders `RevenueSignals` above pending approvals and recent missions. Payment
  and subscription events rank above payouts, refunds, and fees. The panel offers browser
  payment alerts and an owner-only Log payment form.

Activity and Settings now use ledger and detail structures:

- Audit is a selectable event ledger with a persistent detail pane for actor, resource,
  outcome, event type, and approval linkage.
- Settings opens on an owner-controls index. Each section shows live posture, then opens the
  existing Models, Policy, Security, or Administration surface.
- Workspaces uses the same split for managed projects and department agents: a compact ledger
  selects one record and a sticky detail pane carries deploy, edit, status, and history actions.
- Knowledge puts the product-scope ledger beside the business brief editor; the selected scope
  is deep-linkable and restores on browser back/forward.
- Business Ops billing and agent runs use selectable ledgers with detail panes for approval links,
  metadata, cancellation, run results, and failure reasons.
- Every destination and sub-tab has a hash route, for example `#/activity/audit`,
  `#/settings/security`, `#/missions/tasks/<task_id>`,
  `#/workspaces/operations/billing`, and `#/knowledge/<product_id>`.
- The shell adds a skip-to-content link, and the mobile More sheet supports Escape, focus
  return, and a focus trap. `--color-quiet` now clears WCAG AA contrast on ink, graphite,
  and surface.

Remaining work: replace the remaining Business Ops grids for publishing, support, and automation,
then finish the keyboard review of long forms.
