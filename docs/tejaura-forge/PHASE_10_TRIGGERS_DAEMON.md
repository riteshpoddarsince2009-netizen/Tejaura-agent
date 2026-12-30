# TEJAURA Forge — Phase 10 Triggers and Always-On Daemon

**Status:** Phase 10 complete, pending owner review.
**Branch:** `control-panel-prototype`
**Migration head:** `034_trigger_watchdog`
**Production change authorized:** No.
**Paid AI API:** Not used.

Phase 10 makes scheduled and event-driven work run without an owner request. The control plane
already had trigger tables, five-field cron matching, filtered event matching, and a periodic
tick in `server.ts`. This phase adds the missing watchdog, event sources, owner controls, and
deployment truth.

Background work is **not** durable by itself. It runs only while the control-plane host is
running. A deployment needs a persistent volume for `.tejaura-state` and a process supervisor
that restarts the host. Missed cron slots are recorded after restart; they are never silently
backfilled.

---

## 1. Delivered

| Requirement              | Implementation                                                                                                                           |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Trigger definitions      | `trigger_definitions` stores cron/event kind, cron expression, event type, filter, action, enabled state, last fire, and last evaluation |
| Fire ledger and dedupe   | `trigger_fires` has a unique `(trigger_id, slot_key)` key; cron uses the minute slot, events use a payload hash                          |
| Scheduler loop           | `server.ts` runs `bundle.triggers.tick()` on an interval with an overlap guard and shutdown cleanup                                      |
| Watchdog for missed runs | `TriggerService.tick()` compares `last_evaluated_at` with the current minute and records matching gaps as `missed` fires                 |
| Missed-run state         | `last_missed_at` and `missed_count` are persisted and shown in the owner UI                                                              |
| No silent backfill       | A missed slot records evidence only; its handler is not executed later                                                                   |
| Event triggers v1        | Support message, research evidence, failed mission, approval decision, and publish failure events are emitted into the trigger service   |
| Event filters            | Trigger filters are shallow equality matches on the event payload                                                                        |
| Event actions            | `generate_daily_brief`, `evolution_monitor`, and `run_agent` handlers are available                                                      |
| Owner control            | The owner can pause and resume a trigger; the persistent kill switch pauses all trigger firing                                           |
| Deployment truth         | The UI and this document state that background work stops when the host stops                                                            |

---

## 2. Migration

`034_trigger_watchdog` adds:

- `trigger_definitions.last_evaluated_at` — the last minute the scheduler evaluated the trigger.
- `trigger_definitions.last_missed_at` — when the most recent missed slot was detected.
- `trigger_definitions.missed_count` — accumulated missed-slot count.
- `idx_trigger_fires_outcome` — fast lookup of fire outcomes for a trigger.

The first tick after migration establishes a baseline. It does not mark historical slots as
missed. Later ticks record only slots after `last_evaluated_at`.

---

## 3. Cron watchdog semantics

For each enabled cron trigger:

1. If `last_evaluated_at` is absent, the current tick is the baseline.
2. Otherwise, every minute between the baseline and the current minute is checked against the
   cron expression.
3. A matching minute with no existing fire is recorded as `outcome = "missed"`.
4. The current minute fires normally when it matches and has no fire.
5. The watchdog records at most 1,440 missed slots per tick by default
   (`TEJAURA_TRIGGER_MAX_MISSED_SLOTS`). The hard cap is 10,080 slots (seven days).
6. While the owner kill switch is active, the evaluation baseline advances without firing and
   without creating missed records. A deliberate pause is not a failure.

A missed slot has `slot_key` set to the missed minute, `fired_at` set to the detection time, and
the detail `Scheduler did not run for this slot; the slot was not backfilled.` The service also
writes a `trigger.missed` audit event with `reason = "scheduler_gap"`.

---

## 4. Event sources

| Event type                   | Emitted by                                                          | Safe payload fields                                                        |
| ---------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `support.message.received`   | `SupportService.ingest()` after the inbound message is stored       | `thread_id`, `message_id`, `channel`, `intent`, `escalated`                |
| `research.evidence.recorded` | `ResearchService.research()` after evidence is stored               | `evidence_id`, `source_id`, `domain`, `truth_class`, `project_id`, `claim` |
| `mission.failed`             | `CeoOrchestrator` when reconciliation changes a mission to `failed` | `mission_id`, `owner_id`, `qa_verdict`, `error_code`, `error_message`      |
| `approval.decided`           | `TaskOrchestrator` approval decision hook                           | `approval_id`, `decision`, `task_id`, `action`, `status`, `reviewer_id`    |
| `publishing.content.failed`  | `PublishingService.publish()` when the platform publisher throws    | `content_id`, `channel_id`, `platform`, `attempt_id`, `code`               |

Event delivery is advisory. A source operation does not fail because a trigger handler failed;
the trigger fire is recorded as `failed` with its detail. Event dedupe uses
`event:<type>:<first-24-hex-of-sha256(JSON payload)>`.

---

## 5. Handlers

| Handler                | Behaviour                                                                                                                                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `generate_daily_brief` | Generates the owner daily brief                                                                                                           |
| `evolution_monitor`    | Runs the existing evolution monitoring handler                                                                                            |
| `run_agent`            | Starts a ReAct agent run with the action's static `objective` (8–8,000 characters); the normal tool policy and approval gates still apply |

An unknown handler is not executed. The fire is recorded as `failed` with
`No handler registered for "<name>".`

Example event trigger:

```json
POST /api/triggers
{
  "name": "Support follow-up",
  "kind": "event",
  "event_type": "support.message.received",
  "filter": { "channel": "email" },
  "action": {
    "handler": "run_agent",
    "objective": "Review the new support message and prepare an owner summary."
  }
}
```

---

## 6. API and UI

| Method | Route                       | Purpose                                                                          |
| ------ | --------------------------- | -------------------------------------------------------------------------------- |
| `GET`  | `/api/triggers`             | List owner triggers with last fire, last evaluation, last miss, and missed count |
| `GET`  | `/api/triggers/events`      | List the built-in event type names                                               |
| `POST` | `/api/triggers`             | Create a cron or event trigger                                                   |
| `POST` | `/api/triggers/:id/enabled` | Pause or resume a trigger with `{ "enabled": false }`                            |
| `GET`  | `/api/triggers/:id/fires`   | Read recent fires, including `missed` outcomes                                   |
| `POST` | `/api/triggers/tick`        | Run one scheduler tick on demand                                                 |

The Business Ops dashboard shows missed-slot evidence and a Pause/Resume control for each
trigger. The create form offers the `generate_daily_brief` and `run_agent` actions, including the
agent objective field. It also states that triggers run while the host is up.

---

## 7. Runtime and deployment requirements

`server.ts` starts:

- the task-orchestrator worker loop;
- the mission runtime;
- the context consolidation scheduler;
- the trigger tick loop (`TEJAURA_TRIGGER_TICK_MS`, minimum 15 seconds, default 60 seconds).

The trigger loop has an in-process overlap guard, runs once immediately, and is cleared during
shutdown. This is enough for one control-plane process.

It is not a durable scheduler. If the host stops, no trigger runs. On restart, the watchdog
records missed cron slots but does not execute their actions. Production deployment therefore
requires:

1. A persistent volume for `.tejaura-state` and the SQLite database.
2. A process supervisor or platform restart policy.
3. An external uptime watchdog that alerts the owner when the control-plane process is down.
4. An owner review of missed-slot evidence after any unplanned downtime.

---

## 8. Tests

- `control-plane/tests/triggers.test.ts` — cron parsing, minute-slot dedupe, missed-slot
  watchdog, pause/resume, kill switch, event filters, invalid definitions.
- `control-plane/tests/support.test.ts` — support event is emitted even when reply drafting is
  blocked.
- `control-plane/tests/research.test.ts` — evidence event is emitted with project and truth
  class.
- `control-plane/tests/publishing.test.ts` — publish failure event is emitted.
- `control-plane/tests/business-ops-routes.test.ts` — trigger event catalog, create, toggle,
  and list routes.
- `control-plane/tests/m1-migrations.test.ts` — migration 034 columns and head.

No test claims that an in-process timer survives a host restart.
