# Phase 23.3 — Hybrid Memory and Intelligent Knowledge Retrieval

## Status

**REAL PARTIAL PASS**

The hybrid memory path is implemented, persisted, tested, and benchmarked against a deterministic local SQLite fixture. It is not yet a full production-grade semantic memory system: the semantic path uses the existing local hash n-gram embedding model, not a trained embedding model, and the benchmark uses a small synthetic corpus.

No paid third-party AI API calls and no external model calls are made by this phase.

## What changed

### 1. Additive memory schema

Migration `052_hybrid_memory_provenance` adds:

- `context_entries.source_reference`
- `context_entries.authority`
- `context_entry_versions` with immutable version snapshots
- indexes for owner/authority and owner/source reference
- `context_entries_fts` FTS5 table with insert, update, and delete triggers
- backfill of existing rows into `context_entry_versions`

No production table is dropped or destructively rewritten.

### 2. Memory classes and authority

Scopes map to memory classes:

| Scope                       | Memory class |
| --------------------------- | ------------ |
| owner                       | owner        |
| company, business, decision | business     |
| project                     | project      |
| conversation                | conversation |
| mission, task               | mission      |
| research                    | research     |
| agent                       | agent        |
| lesson                      | learning     |

Authority values:

- `owner_confirmed`
- `experimentally_verified`
- `externally_sourced`
- `agent_observed`
- `unverified`

Authority is derived on write. Non-owner writes are capped at `agent_observed` or `unverified`; agents cannot assert or derive `owner_confirmed`, `experimentally_verified`, or `externally_sourced`, and an agent update resets a previously external authority to `agent_observed`. Owner confirmation upgrades an observed entry to `owner_confirmed`. Owner-confirmed memory requires `expected_version` on update.

### 3. Retrieval strategies

`ContextService.retrieve` and `retrieveSemantic` accept:

- `auto` — chooses `keyword` for empty or very short queries, otherwise `hybrid`
- `keyword` — FTS5/BM25 candidate selection
- `semantic` — local embedding cosine ranking
- `hybrid` — merged FTS and recent candidates, scored together
- `recent` — recency-first fallback

Scoring combines:

- lexical title/tag/content matches and exact phrase bonus
- local semantic cosine similarity
- recency
- authority and verification status
- confidence
- scope weight

Every retrieval returns a trace containing candidate counts, selected counts, per-entry scores, freshness, source, source reference, authority, memory class, and exclusion reason.

### 4. Isolation and access

- Owner retrieval can see all owner data.
- Agent retrieval is bounded by `memory_access`:
  - `none`
  - `task`
  - `project`
  - `department`
  - `company`
  - `owner`
- Non-owner project-scoped retrieval requires an explicit `project_id`.
- Confidential project memory is not returned outside its project.
- Restricted memory remains owner-only.
- Organisation agents pass their configured `memory_access` into the agent loop lesson retrieval.

### 5. Lifecycle and conflict handling

- Exact duplicate title and content returns the existing entry with `deduplicated: true`.
- Same-title different-content writes are allowed but tagged `possible-conflict` and returned with `conflicts_with`.
- Create, update, archive, and consolidation write version snapshots.
- Archive is soft: `superseded_by` is set and the entry is excluded from retrieval.

### 6. API surface

- `GET /api/context?authority=...`
- `GET /api/context/retrieve?q=...&strategy=keyword|semantic|hybrid|recent|auto`
- `GET /api/context/:id/history`
- `POST /api/context` accepts `source_reference` and `authority`
- `PATCH /api/context/:id` accepts `source_reference` and `authority`
- Personalization memory accepts `authority`

### 7. UI

`MemoryView` shows authority and source reference alongside verification, source, confidence, and timestamp.

## Verification

Commands run:

```bash
npx tsc --noEmit
npx tsx --test control-plane/tests/memory-hybrid.test.ts
npx tsx --test control-plane/tests/context-memory.test.ts \
  control-plane/tests/m2-mission-engine.test.ts \
  control-plane/tests/personalization.test.ts \
  control-plane/tests/personalization-routes.test.ts \
  control-plane/tests/m1-migrations.test.ts
npm test
npm run build
npm run bench:phase23:memory
```

Results:

- Typecheck: exit 0
- Phase 23.3 hybrid memory tests: 14 passed, 0 failed
- Targeted memory/personalization tests: 30 passed, 2 Docker skips, 0 failed
- Context retrieval HTTP contract: 2 passed, 0 failed
- Full suite: 608 tests, 597 passed, 11 skipped, 0 failed
- Lint (`npm run lint`): exit 0
- Build: exit 0
- Control-plane E2E: 29 passed, 0 failed
- Memory benchmark: 7/7 cases passed

Benchmark metrics:

- retrieval accuracy: 1.0
- average precision: 0.5595
- average recall: 0.9286
- p50 latency: 0.667 ms
- p95 latency: 1.486 ms
- cross-project leakage rate: 0
- provenance completeness: 1.0
- incorrect retrieval rate: 0
- paid API calls: 0
- external model calls: 0

Evidence:

- `evidence/phase-23-3-hybrid-memory.json`
- `artifacts/benchmarks/memory/phase-23-3.json`
- `artifacts/benchmarks/runs/<run_id>/run.json`

## Honest limitations

1. The semantic path uses the existing deterministic local hash n-gram embedding model. It is local and reproducible, but it does not generalise synonyms as well as a trained embedding model.
2. The benchmark corpus is synthetic and small. It proves wiring, isolation, provenance, and lifecycle behavior, not production-scale retrieval quality.
3. FTS tokenisation is simple ASCII-oriented tokenisation. Non-English and mixed-script retrieval need a separate evaluation.
4. Department-level access is implemented as a scope allow-list. Real department membership data was not exercised in a cross-department load test.
5. The UI exposes authority and source reference, but it does not yet provide a dedicated retrieval-trace inspector.
6. No long-running memory compaction or index-growth benchmark has been run.

## Owner authority and safety

- Owner remains the only actor that can confirm owner memory, write restricted memory, archive memory, or assert owner-confirmed authority.
- Agents are capped at L3 and cannot escalate memory authority.
- No secrets are stored in the repository or written to memory by this phase.
- The benchmark and tests use local SQLite and local embeddings only.
