# TEJAURA Forge — Phase 9 Skill Library

**Status:** Phase 9 complete, pending owner review.
**Branch:** `control-panel-prototype`
**Migration head:** `033_skill_replay_evidence`
**Production change authorized:** No.
**Paid AI API:** Not used.

Phase 9 turns a successful agent trace into a reusable, parameterised skill. A skill is a
versioned sequence of tool calls with an input schema, assertions, and a stored replay input.
Skills execute through the existing Tool Gateway, so policy, approval, and audit rules still
apply.

The library already existed as tables and a manual editor. This phase adds automatic learning,
stored replay evidence, health gating, and a planner-facing runnable list.

---

## 1. Delivered

| Requirement                             | Implementation                                                                                                                         |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Generalise a successful trace           | `SkillService.learnFromRun()` reads a completed agent run and its steps                                                                |
| Parameterised input schema              | Primitive tool arguments become `{{input.<key>}}` values with an inferred JSON schema                                                  |
| Ordered tool calls                      | Only completed tool steps are copied, in trace order                                                                                   |
| Assertions and expected output          | Primitive fields from the final observation become assertions; otherwise a `exists` assertion is stored                                |
| Never overwrite a version               | A new trace publishes version `n+1`; existing versions remain immutable                                                                |
| Stored replay test                      | `skill_versions.replay_input_json` stores the original input for replay without manual reconstruction                                  |
| Failing replay marks unhealthy          | `SkillService.replay()` sets the skill `unhealthy` when an assertion fails                                                             |
| Planner stops offering unhealthy skills | `SkillService.listRunnable()` returns only `healthy` skills with a passed version; `run()` rejects unhealthy or archived skills        |
| Tool Gateway enforcement                | Skill steps call `AgentToolGateway.execute()` with the owner and correlation context                                                   |
| Automatic learning                      | `ReactAgentLoop` calls `onRunCompleted` after a successful run; the control plane learns traces with at least two completed tool steps |

Secret-like keys and values are excluded from learning. A trace containing secret-like
arguments returns `SKILL_TRACE_UNSUITABLE` instead of copying the value into the database.

---

## 2. Migration

`033_skill_replay_evidence` adds:

- `skill_versions.replay_input_json` — the original input used for the replay test.
- `skill_versions.source_run_id` — the successful agent run that produced the version.
- `idx_skill_versions_source_run` — duplicate-learning guard.

Learning the same run twice returns the existing version instead of creating a duplicate.

---

## 3. API

All routes require an authenticated owner session and `governance:read` or
`governance:write`.

| Method | Route                                      | Purpose                                                                 |
| ------ | ------------------------------------------ | ----------------------------------------------------------------------- |
| `GET`  | `/api/skills`                              | List all owner skills, including drafts and unhealthy skills            |
| `GET`  | `/api/skills/runnable`                     | List healthy skills with a passed replay version                        |
| `POST` | `/api/skills`                              | Create a skill manually                                                 |
| `POST` | `/api/skills/learn`                        | Learn from `{ "run_id": "run_..." }`                                    |
| `GET`  | `/api/skills/:id/versions`                 | List immutable versions                                                 |
| `POST` | `/api/skills/:id/versions`                 | Publish a manual version                                                |
| `POST` | `/api/skills/:id/versions/:version/replay` | Replay a version; `input` is optional when a stored replay input exists |
| `POST` | `/api/skills/:name/run`                    | Run the latest passed version of a healthy skill                        |
| `GET`  | `/api/skills/:id/runs`                     | Read the run history                                                    |

Example:

```json
POST /api/skills/learn
{ "run_id": "run_123" }
```

```json
POST /api/skills/skill_123/versions/1/replay
{}
```

The second call uses the stored replay input from the learned trace.

---

## 4. Safety rules

- Learning only accepts runs with `status = done`.
- Learning requires 2-20 completed tool steps.
- Secret-like keys and values block learning.
- Learned skills start as `draft`; they are not offered until a replay passes.
- A failed replay marks the skill `unhealthy`.
- `run()` rejects `unhealthy` and `archived` skills.
- Tool Gateway policy and approval checks remain in force for every skill step.
- The learning callback is advisory. A learning failure never changes the agent run result.

---

## 5. Tests and evidence

| Check                 | Command                                                          | Result                                       |
| --------------------- | ---------------------------------------------------------------- | -------------------------------------------- |
| Typecheck             | `npx tsc --noEmit`                                               | Pass                                         |
| Skill library         | `npx tsx --test control-plane/tests/skills.test.ts`              | 9 pass, 0 fail                               |
| Skill HTTP API        | `npx tsx --test control-plane/tests/business-ops-routes.test.ts` | 6 pass, 0 fail                               |
| Agent completion hook | `npx tsx --test control-plane/tests/agent-loop.test.ts`          | 7 pass, 0 fail                               |
| Migrations            | `npx tsx --test control-plane/tests/m1-migrations.test.ts`       | 3 pass, 0 fail                               |
| Full Node suite       | `npm test`                                                       | 357 tests: 346 pass, 0 fail, 11 Docker skips |

Covered cases:

- learn a parameterised skill from a successful run,
- replay from the stored input,
- numeric parameters keep their JSON type during replay,
- learning the same run twice returns one version,
- a second successful run adds version 2 without overwriting version 1,
- secret-like trace arguments are refused,
- a failed replay marks the skill unhealthy and removes it from the runnable list,
- `run()` refuses an unhealthy skill,
- the HTTP API learns a skill and offers it only after replay,
- the agent loop calls the completion hook after a successful run.

Evidence bundle: `docs/tejaura-forge/evidence/phase-9-skill-library.json`.

---

## 6. Known limitations

- Generalisation uses title/objective slugs; two different tasks with the same slug share a skill
  and receive separate versions.
- Every primitive tool argument is parameterised. The owner should review a learned draft before
  replay.
- Assertions are taken from the final observation. Dynamic values such as timestamps may fail
  replay and correctly mark the skill unhealthy.
- Learning is synchronous in the run completion hook. A very large trace still fits the 20-step
  limit, but the hook is not a background queue.
- The planner consumes `GET /api/skills/runnable`; it does not yet rank skills by semantic
  similarity.

---

## 7. Owner review checklist

- [ ] Review learned draft skills before replay.
- [ ] Confirm the stored replay inputs contain no sensitive values.
- [ ] Confirm unhealthy skills are absent from planner offers.
- [ ] Keep production unauthorized until the existing release conditions close.
