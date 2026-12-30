# Frontier Capability Parity — ECC and Coding-Agent Hardening

Date: 2026-12-25
Branch: `integration/tejaura-ecosystem`
Base commit: `879569f`
Status: **REAL PARTIAL PASS** for the implemented changes. The full frontier parity
claim remains **NOT MET** where the evidence below says so.

## 1. What changed in this pass

### 1.1 Versioned agent prompt contract

`control-plane/agent-loop/prompt-contract.ts` now owns prompt construction for the
ReAct agent loop. `RouterAgentBrain` calls the contract instead of assembling prompts
inline.

The contract:

- pins `agent-decision-v3` as the prompt version;
- returns a SHA-256 hash of the exact system plus user prompt;
- caps observations at 1,800 characters, grounding at 4,000, lessons at 2,500,
  skills at 2,000, and the total prompt at 28,000;
- fences observations, grounding, lessons, and skill text with
  `[UNTRUSTED EXTERNAL CONTENT ...]` markers;
- records injection flags and suspicious source labels from
  `scanUntrustedContent`;
- detects secret-like content before the model call and blocks the call with
  `PROMPT_SECRET_DETECTED`;
- writes `agent.prompt.built` and `agent.prompt.blocked` audit events with the
  version, hash, size, truncation state, and flags.

Tests: `control-plane/tests/agent-prompt-contract.test.ts` (8 tests).

### 1.2 Repository context index and Forge retrieval

`control-plane/context/repository-index.ts` adds a bounded, read-only repository index
for engineering objectives.

- Skips `.git`, dependency/build/cache directories, symlinks, binaries, `.env*`,
  credentials, private keys, and database files.
- Allows a fixed source/document extension set.
- Extracts symbols, imports, and exports.
- Ranks files by filename, path, symbol, export, import, content frequency, and exact
  phrase.
- Adds relative-import dependency neighbours to the selection.
- Redacts PII and code secrets (Bearer tokens, GitHub tokens, `sk-` keys, AWS keys,
  Google API keys, JWTs, URL userinfo, private keys, and key/value assignments) from
  excerpts.
- Flags prompt-injection patterns in excerpts.
- Returns fenced `prompt_text` alongside the redacted excerpt, never the absolute root.
- Caps file count, per-file size, total indexed bytes, context files, and context
  characters.

Integration:

- `WorkbenchService.buildContext()` with owner scoping, ECC `pre_tool_use` guard, audit
  event `workbench.context.built`, and bounded request validation.
- `POST /api/v1/workbench/sessions/:id/context`.
- `src/api/workbench.ts`, `src/types/workbench.ts`, and a Forge workbench
  "Find relevant files" panel that opens a selected result in the editor.

Tests: `control-plane/tests/repository-index.test.ts` (6), workbench service and route
coverage (2 new cases), and a control-plane browser test for the panel.

### 1.3 Automatic repository context injection

Engineering work no longer depends on an owner pressing a Forge retrieval button.

- `control-plane/context/repository-context-package.ts` wraps the bounded repository
  index in a versioned envelope (`repository-context-v1`), caps it at 8 files and
  14,000 prompt characters, and records version, SHA-256, indexed/skipped files,
  included files, characters, truncation, injection flags, and a timestamp.
- `DelegationEngine.buildTaskInput()` automatically builds and attaches
  `repository_context` to every `agent:write_code` and `agent:test` task. It rejects
  missing, outside-root, symlink, failed, or sensitive context before injection and
  records `delegation.repository_context.injected` or
  `delegation.repository_context.unavailable` with the evidence hash.
- `AgentSandboxExecutor` forwards the envelope to the execution job. The sandbox
  reports `repository_context_received` in its result evidence.
- `ReactAgentLoop` loads owner-scoped workbench context for every run with a
  `project_id`, injects it into each `AgentBrainInput`, and audits
  `agent.repository_context.injected` or `agent.repository_context.unavailable`.
- `buildAgentDecisionPrompt()` fences repository context with
  `[UNTRUSTED EXTERNAL CONTENT — source: repository context]`, caps it at 14,000
  characters, records injection flags and suspicious sources, and keeps host policy,
  approval, and permission decisions authoritative. Secret-like repository text is
  blocked before the model call.
- `engineering_model: true` on a mission compile request enables a bounded local-model
  engineering plan. The model receives the fenced repository context, cannot claim a
  file change or test run, and the sandbox still executes the allowlisted tests.
- `control-plane/server/create-control-plane-app.ts` wires the workbench-session
  provider and the owner-approved workspace roots.

Tests: `control-plane/tests/repository-context-package.test.ts` (5),
`control-plane/tests/repository-context-delegation.test.ts` (4),
`control-plane/tests/agent-loop.test.ts` (2 new), and
`control-plane/tests/agent-prompt-contract.test.ts` (3 new).

Live verification: `npm run verify:repository-context` runs a real website mission
through the mission compiler, CEO orchestrator, delegation engine, local Ollama model,
and the `isolated_container_v1` Docker sandbox. The latest run completed with:

- repository context injected for `src/app.js`, `test/app.test.js`, and `README.md`;
- 4 files indexed, `.env` skipped, 3 included, 1,033 characters;
- injection flags `instruction_override` and `system_prompt_probe` from the adversarial
  README;
- a real local model engineering plan (`qwen2.5:1.5b`);
- `node --test` exit 0 with 1 pass and 0 fail in the isolated container;
- QA verdict `pass` and mission status `completed`.

Evidence: `docs/tejaura-forge/evidence/repository-context-e2e.json`.

### 1.4 Live workbench evidence

`npm run verify:workbench` now exercises context retrieval in addition to project
creation, file write, command execution, preview isolation, rollback, and ECC status.

Measured run:

- context endpoint: HTTP 200, 3 files, 999 characters, every block fenced;
- multi-file patch: HTTP 200, transaction `wbpatch_*`, 2 files written;
- secret write: HTTP 400 `SECRET_PATTERN_DETECTED`;
- `node --test`: exit 0, 1 pass, 0 fail;
- unauthenticated preview: HTTP 401;
- rollback removed the written file: HTTP 404;
- ECC evaluations: 5, blocks: 0.

### 1.5 Advanced security reasoning probe

`npm run verify:model-security` runs eight multi-step security cases against the local
Ollama model with deterministic control-name checks.

Latest result for `qwen2.5:7b`:

- 3 of 8 cases met every required control group (SQL injection, secret logging,
  and supply-chain controls);
- an earlier stricter run scored 1 of 8, and the model output varies between runs;
- failures were missing controls such as algorithm allowlisting, canonical path
  checks, explicit untrusted-data handling, and atomic single-operation updates.

The rubric requires every named control, not a generally correct answer. This is a
conservative gate, and it confirms the existing blocker instead of lowering it. `local_security` still
requires `advanced` reasoning. `compliance` and `risk_management` remain blocked with
`MODEL_CAPABILITY_MISMATCH:local_security`. The model output is saved in
`docs/tejaura-forge/evidence/model-security-reasoning-probe.json`.

## 2. Verification results

| Check                                                       | Result                                                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `npx tsc --noEmit`                                          | pass                                                                                        |
| `npm test`                                                  | 761 tests, 761 pass, 0 fail, 0 skipped                                                      |
| `npm run build`                                             | pass                                                                                        |
| `npx playwright test -c playwright.control-plane.config.ts` | 30 pass                                                                                     |
| `npx tsx --test control-plane/tests/ui-render.test.ts`      | 7 pass                                                                                      |
| `npm run bench:live-coding`                                 | 11/11 scenarios pass, 1.0 (latest run; earlier runs varied)                                 |
| `npm run test:e2e:preview`                                  | 110 pass                                                                                    |
| `npm run verify:workbench`                                  | pass with context evidence                                                                  |
| `npm run verify:repository-context`                         | pass: automatic injection, local model plan, real sandbox test, QA pass                     |
| `npm run verify:ecosystem`                                  | 9 departments, 62 agents, 60 operational, 57 delegation-ready, 3 division-backed, 2 blocked |

The ecosystem counts are unchanged because the security model probe failed the
advanced threshold. That is the correct outcome: the probe did not produce evidence
that would justify promoting the model.

## 3. Frontier capability matrix

| Capability                        | State                | Evidence or gap                                                                                                                                                                                                                                                      |
| --------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository understanding          | Verified (bounded)   | Bounded index and dependency-aware retrieval are implemented and tested. Engineering, security, quality assurance, design, and explicit opt-in tasks now receive role-appropriate, fenced, redacted context with evidence. Other non-code roles remain opt-in.       |
| Whole-project context             | Partial              | Ranking, dependency neighbours, caps, redaction, and injection flags exist. No symbol graph, call graph, or cross-language semantic index yet.                                                                                                                       |
| Multi-file editing                | Verified             | `WorkbenchService.applyPatch()` applies 1-20 files under one transaction, snapshots every target, validates expected hashes and secrets, and restores written files if any write fails. Forge has a Patch composer that posts the JSON array and refreshes the tree. |
| Architecture planning             | Partial              | Deterministic mission compiler and CEO routing plans exist. Live-model architecture quality is not benchmarked.                                                                                                                                                      |
| Autonomous engineering tasks      | Partial              | Agent loop, tool gateway, policy, approvals, and recovery exist. Live-model task success is not benchmarked against a fixed suite.                                                                                                                                   |
| Terminal execution                | Verified             | Allowlisted commands, host/container modes, output caps, and fail-closed isolation requirements.                                                                                                                                                                     |
| Git operations                    | Partial              | `git status` and `git diff` are host allowlisted; commit, push, branch, and merge are not agent tools.                                                                                                                                                               |
| Error diagnosis and repair        | Partial              | Retry, loop detection, lessons, and bounded recovery exist. Repair quality is not benchmarked.                                                                                                                                                                       |
| Test generation                   | Verified (synthetic) | The 11-scenario live coding benchmark includes a test-generation case. The latest local run passed 11/11 after the scenario stated the exact imports; earlier runs varied between 9/11 and 11/11.                                                                    |
| Test execution                    | Verified             | `node --test`, build, lint, typecheck, and Playwright paths run in workbench and CI-style scripts.                                                                                                                                                                   |
| Browser testing                   | Partial              | Playwright suites exist outside the agent loop. Agents have no first-class browser tool.                                                                                                                                                                             |
| Backend/API/database verification | Partial              | Tests and migrations are executable; no automatic live HTTP/database probe tool in the agent loop.                                                                                                                                                                   |
| Security analysis                 | Partial              | ECC hooks, tool gateway, policy, secret blocking, and prompt fencing exist. Advanced security reasoning is blocked by the 3/8 probe.                                                                                                                                 |
| Code review                       | Partial              | QA/security agents and review gates exist. Independent model review quality is not benchmarked.                                                                                                                                                                      |
| Checkpointing and recovery        | Verified             | Mission checkpoints, delegation leases/fencing, restart recovery, and interrupted-run handling are tested.                                                                                                                                                           |
| Long-running missions             | Partial              | Durable state exists, but the runtime is in-process and host-bound.                                                                                                                                                                                                  |
| Design intelligence               | Partial              | Design roles, presets, and preview surfaces exist. Real image-generation model execution is not verified.                                                                                                                                                            |
| Provider-independent routing      | Verified             | Capability profiles, hard filters, fallbacks, health, and traces are tested.                                                                                                                                                                                         |
| Owner control                     | Verified             | Owner sessions, CSRF, approvals, kill switch, and L4 billing gate are tested.                                                                                                                                                                                        |
| Competitive benchmarks            | Partial              | A reproducible TEJAURA live coding benchmark now exists (`npm run bench:live-coding`). Direct competitor runs remain blocked without authorized accounts and equivalent hardware.                                                                                    |

## 4. Remaining blockers

1. **Advanced security model**: no local model has passed the 7/8 threshold. The
   7B model remains `standard`. Do not relabel it.
2. **Context quality**: security, QA, design, and explicit opt-in now receive
   role profiles, but retrieval is lexical and has no symbol graph or trained semantic
   index. Non-code roles remain opt-in.
3. **Patch authoring**: the Forge patch composer accepts a JSON array. A guided
   diff editor would be easier for non-technical owners.
4. **Live coding benchmark**: the fixed 11-scenario suite exists and passed 11/11 in
   the latest run. It is non-deterministic across runs, and competitor runs still
   require external accounts and equivalent hardware.
5. **Durable worker**: long-running execution still depends on the API process.

## 5. Next exact steps

1. Extend automatic context to content and research roles only where source files
   genuinely matter, keeping the same owner-root and evidence rules.
2. Add a guided multi-file patch editor to the Forge workbench.
3. Add a benchmark case for cross-file import repair and rerun the suite after model
   or prompt changes.
4. Keep `compliance` and `risk_management` blocked until a model passes the security
   probe or an owner-approved stronger local model is installed.
