# TEJAURA Evolution Engine — Phase 8 Memory and Lessons

**Status:** Phase 8 implementation complete — `REAL PASS`; owner review checklist remains open.
**Branch:** `control-panel-prototype`
**Production change authorized:** No.
**Paid AI API:** Not used.

Phase 8 makes operational memory useful without turning it into an unmanaged transcript store.
It captures lessons from failures and corrections, applies scope TTLs, merges duplicate facts,
and projects owner-readable `MEMORY.md` and `USER.md` files one way from SQLite.

This phase builds on the existing Context service and agent loop. It does not create a second
memory system, a second approval path, or a new external dependency.

---

## 1. Scope delivered

| Requirement                                                     | Implementation                                                                                                                                                   |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write a lesson when a step fails                                | `ReactAgentLoop.writeLesson()` covers denied tools, unsafe failures, repeated invalid decisions, and approved tool failures                                      |
| Write a lesson when an approval is rejected                     | `TaskOrchestrator` listens to the optional `ApprovalService` decision hook and writes a `lesson` entry                                                           |
| Write a lesson when a retry sequence succeeds after correction  | `ReactAgentLoop` records the failed attempt and writes a recovery lesson after the next successful tool call                                                     |
| Retrieve lessons before planning                                | `MissionCompiler` performs a lesson-scoped retrieval before building the plan, merges it into the context snapshot, and attaches lessons to every delegated step |
| Rank by scope, recency, and tag match within a character budget | Existing scoring weights scope, recency, token/tag overlap, confidence, and `max_chars`                                                                          |
| Lesson shape includes evidence                                  | Agent-loop and approval-rejection lessons write an `Evidence:` line with run/step/agent or approval/task identifiers                                             |
| Project `MEMORY.md` and `USER.md` one way from the database     | `ContextService.projectMemory()` writes both files into the owner workspace                                                                                      |
| TTL plus a consolidation job                                    | `ContextService.consolidate()` applies scope TTLs and merges duplicates; `ContextConsolidationScheduler` runs it daily                                           |

---

## 2. Consolidation rules

`ContextService.consolidate()` is owner-only.

Default TTLs:

| Scope          | TTL            |
| -------------- | -------------- |
| `conversation` | 30 days        |
| `task`         | 30 days        |
| `research`     | 90 days        |
| `agent`        | 90 days        |
| `mission`      | 90 days        |
| `lesson`       | 180 days       |
| `project`      | 365 days       |
| `business`     | 365 days       |
| `company`      | 365 days       |
| `decision`     | 365 days       |
| `owner`        | no default TTL |

Consolidation steps:

1. Count already-expired entries.
2. Apply the scope TTL to entries without an explicit `expires_at`.
3. Group active entries by scope, project, mission, agent, and normalized title.
4. Merge duplicate groups into the oldest canonical entry:
   - unique content blocks joined with `---`,
   - union of tags,
   - highest confidence,
   - latest expiry, or no expiry if any duplicate has no expiry.
5. Expire the non-canonical duplicates and tag them `consolidated`.
6. Record a `context.consolidated` audit event.

`dry_run: true` returns the same counts without mutating entries.

The scheduler processes each owner returned by `missionStore.listContextOwnerIds()`. It is
bounded, skips overlapping runs, and is configured by
`TEJAURA_CONTEXT_CONSOLIDATION_INTERVAL_MS` (minimum 60 seconds, default 24 hours). Set
`TEJAURA_CONTEXT_CONSOLIDATION_RUN_ON_START=1` only when an immediate startup pass is intended.

---

## 3. Projection rules

`ContextService.projectMemory()` is owner-only and writes:

- `MEMORY.md` — project, mission, task, research, agent, lesson, and conversation facts.
- `USER.md` — owner, company, business, and decision facts.

Both files are generated output. Manual edits are overwritten on the next projection. The writer
uses a temporary file and atomic rename with mode `0600`.

Projection excludes:

- expired entries,
- `restricted` entries,
- secret-like content,
- content blocked by the existing sensitive-data inspector.

The target directory is the owner workspace at `<stateDir>/workspace`, not the web root.

---

## 4. HTTP API

Both routes require an authenticated owner session, CSRF, and `governance:write`.

### `POST /api/context/consolidate`

```json
{
  "dry_run": false,
  "ttl_days": {
    "research": 30,
    "lesson": 180
  }
}
```

Response:

```json
{
  "ok": true,
  "result": {
    "scanned": 12,
    "expired": 2,
    "merged": 1,
    "duplicate_groups": 1,
    "retained": 9,
    "consolidated_at": "2026-11-22T00:00:00.000Z",
    "dry_run": false
  }
}
```

### `POST /api/context/project`

```json
{}
```

Response includes `memory_path`, `user_path`, `memory_entries`, `user_entries`,
`skipped_entries`, and `generated_at`.

---

## 5. Lesson capture

A stored lesson has the shape:

```
Trigger: <what happened>
Wrong approach: <the failed approach>
Correct approach: <the bounded correction>
```

| Source           | Trigger                                                | Tags                                |
| ---------------- | ------------------------------------------------------ | ----------------------------------- |
| Agent loop       | Denied tool, unsafe failure, repeated invalid decision | `agent-loop`, `failure`, `recovery` |
| Agent loop       | Retry succeeded after a safe correction                | `agent-loop`, `failure`, `recovery` |
| Approval service | Owner rejected an approval                             | `approval`, `rejected`, `lesson`    |

Lesson writes remain advisory. A failed lesson write never changes the approval decision, the
tool outcome, or the fail-closed run status.

---

## 6. Tests and evidence

| Check                     | Command                                                        | Result                                       |
| ------------------------- | -------------------------------------------------------------- | -------------------------------------------- |
| Typecheck                 | `npx tsc --noEmit`                                             | Pass                                         |
| Phase 8 service tests     | `npx tsx --test control-plane/tests/context-memory.test.ts`    | 7 pass, 0 fail                               |
| Context HTTP API          | `npx tsx --test control-plane/tests/m2-mission-api.test.ts`    | 6 pass, 0 fail                               |
| Approval rejection lesson | `npx tsx --test control-plane/tests/orchestrator.test.ts`      | 3 pass, 0 fail                               |
| Mission lesson retrieval  | `npx tsx --test control-plane/tests/m2-mission-engine.test.ts` | 19 tests: 17 pass, 2 Docker skips, 0 fail    |
| Full Node suite           | `npm test`                                                     | 608 tests: 597 pass, 0 fail, 11 Docker skips |
| Lint                      | `npm run lint`                                                 | Exit 0                                       |
| Production build          | `npm run build`                                                | Exit 0                                       |
| Preview browser E2E       | `npm run test:e2e:preview`                                     | 109 pass, 0 fail                             |
| Control-plane E2E         | `npm run test:e2e:control-plane`                               | 29 pass, 0 fail                              |

Covered cases:

- stale research expires while old owner facts remain,
- duplicate lessons merge content, tags, and confidence,
- duplicate decisions in different projects are not merged,
- dry-run does not mutate entries,
- the scheduler consolidates every known owner,
- `MEMORY.md` and `USER.md` exclude restricted and expired facts,
- manual projection edits are overwritten,
- corrected retries produce a recovery lesson,
- owner approval rejection produces a lesson.

Evidence bundle: `docs/tejaura-evolution/evidence/phase-8-evidence.json`.

---

## 6.1 Final hardening — 2026-12-22

Phase 8 now closes the gaps found during the Phase 23.3 memory work:

- Every lesson has an explicit `Evidence:` line. Agent-loop lessons record `run`, `step`, and
  `agent`; approval-rejection lessons record `approval`, `task`, and `decision`.
- The mission compiler retrieves lessons in a dedicated `lesson` scope before planning. Those
  entries are merged into `context_snapshot` and attached to every step's delegated context, so a
  lesson is not crowded out by unrelated project memory.
- Consolidation expiry writes a version snapshot before changing an entry, preserving provenance.
- Agent writes remain capped at `agent_observed`/`unverified`; owner confirmation upgrades to
  `owner_confirmed`. Caller-supplied retrieval options cannot raise an agent's memory access.
- Hybrid retrieval adds FTS5, local semantic scores, authority, freshness, and per-entry trace
  reasons without adding a paid API.

The owner review checklist in section 8 is still an owner decision. Production remains
unauthorized.

---

## 7. Known limitations

- Consolidation uses normalized titles. Semantically equivalent lessons with different titles are
  not merged.
- TTLs are policy defaults, not business-calendar rules.
- Projection is a snapshot, not a live sync.
- The scheduler stops when the host process stops. A process supervisor is required for
  continuous operation.
- `MEMORY.md` and `USER.md` are plain text. They do not replace the database or the audit log.

---

## 8. Owner review checklist

- [ ] Confirm the TTL values match the owner's retention policy.
- [ ] Confirm the workspace path is not served by the reverse proxy.
- [ ] Review the Phase 8 test evidence.
- [ ] Decide whether to enable `TEJAURA_CONTEXT_CONSOLIDATION_RUN_ON_START`.
- [ ] Keep production unauthorized until the existing release conditions close.
