# TEJAURA Evolution Engine — Phase 6 Implementation

**Status:** Phase 6 implemented, tested, and documented.
**Scope:** capability registry and versions, measured model performance by task type, agent versioning and benchmark gates, and bounded routing feedback.
**Out of scope:** Phase 7 hardening, screenshots, and the final acceptance evidence bundle (implemented in `PHASE_7_ACCEPTANCE_EVIDENCE.md`).

---

## 1. What was built

| Capability                                 | Implementation                                                |
| ------------------------------------------ | ------------------------------------------------------------- |
| Capability registry with versions          | `EvolutionCapabilityService` + `evolution_capabilities`       |
| Owner-only capability promotion gate       | benchmark score >= 0.8 and >= 3 samples                       |
| Measured capability health and reliability | derived from the active version's measured score              |
| Model performance by task type             | `evolution_model_performance` + `recordModelPerformance`      |
| Bounded router feedback                    | `ModelRouter` performance callback, maximum +250 score        |
| Agent version registry                     | `evolution_agent_versions` + `registerAgentVersion`           |
| Agent benchmark gate                       | `benchmarkAgentVersion` then owner-only `promoteAgentVersion` |
| One active version per capability or agent | promotion retires the previous active version                 |
| Benchmark evidence columns                 | migration `032_evolution_benchmark_evidence`                  |
| Dashboard registries                       | Capabilities, Models, and Agents tabs in `EvolutionView`      |

The loop is:

```
capability or agent definition
  -> draft version
  -> measured benchmark score + sample size
  -> owner promotion
  -> active version, previous active version retired

real model task outcomes
  -> evolution_model_performance
  -> router tie-breaker after eligibility and hardware checks
```

Measured data never replaces eligibility checks. A missing score stays unknown. A score below the
gate cannot become active.

---

## 2. Capability registry

`POST /api/evolution/capabilities` registers a capability with:

- a unique lowercase key;
- a name;
- a category: `reasoning`, `tool`, `integration`, `agent`, or `workflow`;
- declared permissions;
- an optional cost basis;
- an initial definition object.

The first version is a `draft`. `POST /api/evolution/capabilities/:id/versions` adds a new version.
If the request includes `benchmark_score`, it must also include `benchmark_sample_size` of at least
3, and the version becomes `benchmarked`.

`POST /api/evolution/capabilities/:id/versions/:versionId/promote` is owner-only and requires:

- version status `benchmarked` or `approved`;
- `benchmark_score >= 0.8`;
- `benchmark_sample_size >= 3`.

Promotion:

1. retires the previously active version, if any;
2. marks the selected version `active` with `approved_by` set to the owner;
3. sets the capability version, status `active`, health from the measured score, and reliability;
4. records `last_verified_at` from the benchmark measurement time;
5. writes an `evolution.capability.promoted` audit event.

Health mapping:

| Score                | Health     |
| -------------------- | ---------- |
| `>= 0.8`             | `healthy`  |
| `>= 0.5` and `< 0.8` | `degraded` |
| `< 0.5`              | `failing`  |
| no measurement       | `unknown`  |

A capability below the gate cannot be active, so promotion only produces `healthy` today. The
mapping is kept explicit for future re-evaluation and monitoring.

---

## 3. Measured model performance

`POST /api/evolution/models/performance` records real outcomes:

```json
{
  "model_id": "local-coder-7b",
  "task_type": "code_generation",
  "sample_size": 8,
  "success_count": 7,
  "failure_count": 1,
  "quality_score": 0.82,
  "avg_latency_ms": 110,
  "measured_at": "2026-11-23T09:30:00.000Z"
}
```

Validation:

- `sample_size` is a positive integer;
- `success_count + failure_count == sample_size`;
- `quality_score`, when present, is between 0 and 1;
- `avg_latency_ms`, when present, is non-negative;
- `task_type` is a lowercase identifier.

The service computes `success_rate`; callers cannot supply it. Re-recording the same owner, model,
and task type updates the existing row rather than creating a duplicate. The audit event includes
the sample size, success rate, quality score, and measurement timestamp.

`GET /api/evolution/models` lists measurements, optionally filtered by `model_id` and `task_type`.

### Router feedback

The local `ModelRouter` accepts an optional performance callback. When a routing request includes
`task_type` and `owner_id`, the router:

1. runs every existing eligibility check first — capability verification, context length, hardware
   fit, availability, circuit breaker, concurrency, and exclusions;
2. reads the measured score for each eligible model;
3. ignores measurements with fewer than 3 samples;
4. adds at most **250 points** (`round(score * 250)`) to the candidate score.

The existing preference and capacity weights are 4,000 to 10,000 points, so measured performance
can break near-ties but cannot override an explicit preference or an eligibility failure. The
decision includes a `performance_tiebreaker` record with the model, task type, score, and sample
size.

The `/api/providers/route` route passes the owner and optional `task_type`. Orchestrated local
tasks pass their task type and designated owner when available. External provider routing is not
changed by this tie-breaker.

---

## 4. Agent versioning and benchmark gate

`POST /api/evolution/agents` registers an agent version as a `draft`:

```json
{
  "agent_id": "agent_research",
  "definition": { "system_prompt": "Research carefully and cite evidence." }
}
```

Versions are numbered per owner and agent. `POST /api/evolution/agents/:id/benchmark` records:

- `benchmark_score` between 0 and 1;
- `sample_size` of at least 3;
- optional `measured_at`.

The version becomes `benchmarked`. `POST /api/evolution/agents/:id/promote` is owner-only and
requires the same 0.8 score gate and 3-sample minimum. Promotion:

1. retires the previously active version for that agent;
2. marks the selected version `active` with `approved_by` set to the owner;
3. writes an `evolution.agent.version.promoted` audit event.

Draft, benchmarked, active, and retired states are stored. Active and retired versions cannot be
re-benchmarked.

---

## 5. Migration

Migration `032_evolution_benchmark_evidence` adds:

- `evolution_capability_versions.benchmark_sample_size`;
- `evolution_capability_versions.benchmark_measured_at`;
- `evolution_agent_versions.benchmark_sample_size`;
- `evolution_agent_versions.benchmark_measured_at`.

The migration is additive. Existing rows remain valid with `NULL` evidence.

---

## 6. API

| Method | Route                                                         | Purpose                            |
| ------ | ------------------------------------------------------------- | ---------------------------------- |
| GET    | `/api/evolution/capabilities`                                 | List capabilities                  |
| GET    | `/api/evolution/capabilities/:id`                             | Capability detail with versions    |
| POST   | `/api/evolution/capabilities`                                 | Owner-only capability registration |
| POST   | `/api/evolution/capabilities/:id/versions`                    | Owner-only version creation        |
| POST   | `/api/evolution/capabilities/:id/versions/:versionId/promote` | Owner-only promotion               |
| GET    | `/api/evolution/models`                                       | Measured model performance         |
| POST   | `/api/evolution/models/performance`                           | Owner-only measurement ingestion   |
| GET    | `/api/evolution/agents`                                       | Agent versions                     |
| GET    | `/api/evolution/agents/:id`                                   | Agent version detail               |
| POST   | `/api/evolution/agents`                                       | Owner-only draft registration      |
| POST   | `/api/evolution/agents/:id/benchmark`                         | Owner-only benchmark evidence      |
| POST   | `/api/evolution/agents/:id/promote`                           | Owner-only promotion               |

All routes use the existing owner session, RBAC, and `{ ok, data }` / `{ ok: false, code, error }`
envelope.

---

## 7. Security invariants

- Registry mutations, benchmark evidence, and promotion are owner-only at the service boundary.
- Agents can read the registries but cannot register, benchmark, or promote.
- A version below the 0.8 score gate cannot become active.
- A version with fewer than 3 samples cannot be promoted.
- Promotion retires the prior active version; two active versions for the same capability or agent
  are not produced by this path.
- Measured performance requires internally consistent success and failure counts.
- The router keeps eligibility, hardware, and preference checks ahead of measured performance.
- No paid API fallback is introduced.

---

## 8. Verification

- `npx tsc --noEmit` passes.
- `npm test`: 341 tests, 330 pass, 0 fail, 11 skipped (Docker unavailable).
- Control-plane Playwright: 22 passed, including the Capabilities, Models, and Agents registries.
- Phase 6 service tests cover capability promotion and retirement, benchmark gates, owner denial,
  model performance validation and upsert, routing signal thresholds, and agent version retirement.
- Router tests cover measured performance as a bounded tie-breaker and its absence without a task
  type.

---

## 9. Known limitations

- Benchmark scores are owner-recorded measurements. Phase 6 does not add an automatic agent
  benchmark runner or a new experiment type for agent definitions.
- Capability health is derived at promotion time; continuous capability health monitoring is a
  future extension.
- The router tie-breaker applies to local model routing. External provider selection is unchanged.
- The 0.8 gate and 3-sample minimum are fixed in `evolution-capability-service.ts` and should become
  owner-configurable only with a separate policy decision.
- Phase 7 provides the full acceptance workflow, screenshots, and the evidence bundle.
