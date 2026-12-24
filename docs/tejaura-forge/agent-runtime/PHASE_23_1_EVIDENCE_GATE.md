# Phase 23.1 — Evidence gate for the 9 / 4 / 1 classification

**Status:** Evidence recorded before implementation.
**Scope:** Phase 23.1 only. Phase 23.2 is documented separately in `PHASE_23_2_EVIDENCE_GATE.md`.

## Source of the count

The 9 Implemented / 4 Partial / 1 Missing count comes from the Phase 23 audit table:

- `.agents_tmp/PLAN.md:1210-1223`

The table lists fourteen areas. Nine are labelled **Implemented**, four **Partial**, and one
**Missing**. The arithmetic is correct. The evidence below checks whether each label is still
supported by the current repository.

## Evidence by area

| # | Area | Plan label | Exact current evidence | Evidence verdict |
|---|---|---|---|---|
| 1 | Inference engines | Implemented | `intelligence/runtime/adapters/ollama-adapter.ts:15-20` declares chat/completion/load/cancel support; `:23` health check; `:171` inference. AirLLM adapter exists at `intelligence/runtime/adapters/airllm-adapter.ts`. `intelligence/tests/runtime-adapters.test.ts:241` passes “connects to Ollama, llama.cpp, vLLM, SGLang, and compatible servers and handles load/unload honestly”. Mission 0 evidence `docs/tejaura-forge/evidence/mission-0-live-validation.json` records `model_name = "qwen2.5:1.5b"`, `execution_status = "REAL PASS"`, and four succeeded steps. | Supported. Limitation: only a small CPU model is proven live. |
| 2 | Model routing | Partial | `intelligence/router/model-router.ts:37` `ModelRouter`; `:161-178` capability and context-length eligibility; `:142-150` circuit breaker exclusion; `:66-69` paid-API fallback prohibition. `intelligence/tests/lifecycle-router-security.test.ts:159` proves capability/context/hardware routing and no paid fallback; `:257` proves measured performance is a bounded tie-breaker; `:375` proves circuit-breaker recovery. `intelligence/tests/m2-provider-intelligence.test.ts:227` proves fallback to an authorized local model. | **Understated.** Current code supports capability/task-aware routing, bounded performance tie-breaks, and tested local fallback. This is stronger than the plan's “selection is static; fallback unproven” gap. |
| 3 | Agent execution | Implemented | `control-plane/agent-loop/react-loop.ts:38` `ReactAgentLoop`; `:257` and `:591` budget exhaustion; `:608-622` checkpoint persistence. `control-plane/tests/agent-loop.test.ts:88` completes a run; `:137` stops at the step budget; `:270` pauses for approval and resumes; `:317` blocks destructive retries. | Supported. |
| 4 | ReAct and tool use | Implemented | `control-plane/tools/tool-gateway.ts:93` `ToolGateway`; `:175-177` schema denial; `:213-224` approval creation; `:229-301` approval verification and single-use consumption; `:325-337` audit/redaction path. `control-plane/tests/tool-gateway.test.ts:179` unknown tool denied; `:186` invalid schema denied; `:193` allowlist denied; `:201` medium-risk approval; `:217` single-use replay denied; `:250` secret redaction. | Supported. |
| 5 | Orchestration and delegation | Implemented | `control-plane/missions/ceo-orchestrator.ts:181` `startMission`; `agents/delegation-engine.ts:168` `DelegationEngine`; `:570` queue processing; `:626` task execution. `control-plane/tests/m2-mission-engine.test.ts:549` executes a compiled mission through delegation, QA, and consolidation; Mission 0 evidence records `completed = 4`, `failed = 0`, and all four step statuses `succeeded`. | Supported. |
| 6 | Memory | Partial | `control-plane/context/context-service.ts:418-430` local vector index; `:440-463` remote embedding path; `:850-926` hybrid lexical + vector scoring; `:862-871` expiry and supersession exclusion; `:874-889` project isolation; `:908-916` confidence + recency scoring. `control-plane/tests/m3-semantic-memory.test.ts:45` proves vector retrieval; `control-plane/tests/context-memory.test.ts:109` proves TTL expiry and consolidation; `:201` proves owner-only consolidation; `:349` proves lesson capture. | **Understated.** Hybrid retrieval, provenance (`source`, `confidence`, `version`), freshness (`expires_at`, recency), project isolation, and supersession exist and are tested. The remaining gap is narrower than “no hybrid retrieval, no provenance or freshness scoring”. |
| 7 | Trace-driven learning | Partial | `control-plane/improvement/improvement-detector-service.ts:108` detector reads real failure signals and creates deduplicated proposals; `:135-157` proposal creation. `control-plane/improvement/improvement-service.ts:159-237` requires a real experiment; `:479-604` applies only after a passing experiment, artifact hash, and approvals; `:629-727` post-apply monitoring and rollback. `control-plane/tests/improvement-detector.test.ts:112` reads real database signals; `control-plane/tests/improvement.test.ts:141` requires evidence and a real sample; `:350` binds apply to the reviewed artifact hash; `:377` auto-rolls back a regression. | Supported as Partial: proposals are measured and gated, but traces do not automatically become a measured policy. |
| 8 | Skills | Implemented | `control-plane/skills/skill-service.ts:234` `SkillService`; `:395-463` replay and health transition; `:483-498` unhealthy skills are not offered. `control-plane/tests/skills.test.ts:137` replay passes; `:162` failed replay; `:186` unreplayed skill refused; `:202` learns a parameterised skill; `:260` immutable versioning; `:304` failed replay removes the skill from service. | Supported. |
| 9 | Scheduled execution | Implemented | `control-plane/triggers/trigger-service.ts:28` `TriggerService`; `:138` `tick()`; `:168-183` missed-slot detection and deduplicated firing; `:199-203` event triggers. `server.ts:57` starts the trigger timer. `control-plane/tests/triggers.test.ts:64` fires once per slot; `:81` records a missed slot; `:108` owner enable/disable; `:128` kill switch blocks firing. | Supported. |
| 10 | Continuous execution | Partial | `server.ts:57-58` uses a process-local `setInterval` and `triggerTimer.unref()`; `server.ts:111` clears it on shutdown. `docs/tejaura-forge/agent-runtime/STATUS.md:129` states the daemon only runs while the host process runs. There is no supervisor or always-on host process in this repository. | Supported as Partial. |
| 11 | Evaluation and benchmarking | **Missing** | `package.json` has only the narrow `bench:m2` script; `scripts/m2-benchmark.ts:1-145` measures compile/execution throughput for generated missions and prints JSON, but does not store a history, run Mission 0, measure correctness/policy compliance, or include failure/interruption/recovery scenarios. `control-plane/db/migrations.ts:1851-1878` has `evolution_benchmark_cases` and experiment tables, but those are for owner-approved evolution experiments, not a general Mission 0 baseline. `grep` finds no `benchmark_runs` or historical benchmark-result table before this phase. | Supported as Missing for the Phase 23.1 requirement: there is no end-to-end, persisted, comparable Mission 0 baseline harness. The narrow M2 throughput script is not a substitute. |
| 12 | Security and sandbox | Implemented | `intelligence/providers/m2/provider-intelligence.ts:553-565` blocks external routing for class C/D; `:789-804` blocks external invocation when data class is local-only. `execution/container-sandbox-adapter.ts:480-485` sets `network_mode: none`, read-only rootfs, and `no_new_privileges`; `execution/sandbox-policy.ts:443-451` rejects unrestricted network. `execution/tests/stage4-execution.test.ts:183` rejects path escape, shell exec, unrestricted network, and privilege escalation; `:352` requires owner approval; `:940` redacts secrets. `execution/tests/stage46-sandbox.test.ts:96-100` asserts container isolation. | Supported. Docker-dependent execution is environment-dependent and may skip when Docker is unavailable. |
| 13 | Failure recovery | Implemented | `agents/delegation-engine.ts:4272` `recoverOnStartup()` requeues or fails interrupted tasks; `control-plane/missions/mission-runtime.ts:162-247` reconciles mission starts and active missions on each tick; `control-plane/tests/orchestrator.test.ts:245` recovers abandoned leases across SQLite reopen; `control-plane/tests/m2-mission-engine.test.ts:994` proves pause/resume/cancel/checkpoint recovery; `execution/tests/stage4-execution.test.ts:838` recovers interrupted running jobs. | Supported. |
| 14 | Observability | Implemented | `control-plane/operations/health-service.ts:182` `HealthService`; `control-plane/operations/metric-service.ts:92` `MetricService`; `control-plane/operations/daily-brief-service.ts:95` `DailyBriefService`. `control-plane/tests/operations.test.ts:41` reports unknown until sampled; `:50` rejects unsourced samples; `:86` does not invent missing numbers; `:103` opens and resolves incidents from health transitions. | Supported. |

## Classification conclusion

The plan's arithmetic is correct, but two labels are stale relative to the current repository:

- **Model routing** has capability/context/hardware routing, a bounded performance tie-breaker,
  circuit-breaker recovery, and a tested local fallback. The plan's stated gap is no longer true.
- **Memory** has hybrid lexical/vector retrieval, provenance fields, confidence, freshness, project
  isolation, versioning, and supersession. The plan's stated gap is no longer true.

Using the plan's own standard, the current evidence supports:

- **11 Implemented**: inference, model routing, agent execution, ReAct/tool use, orchestration,
  memory, skills, scheduled execution, security/sandbox, failure recovery, observability.
- **2 Partial**: trace-driven learning, continuous execution.
- **1 Missing**: a general end-to-end evaluation/benchmark harness with stored history.

This phase does **not** change routing, memory, agent behaviour, or governance. Phase 23.1 builds
only the missing benchmark/evaluation harness and its persistent result store. The older 9/4/1
count is preserved here as the plan's original label, with the two evidence-based corrections
stated explicitly rather than silently repeated.
