# Competitive Benchmark Plan and Current Status

Date: 2026-12-30

## Status

**NOT EXECUTED for external products.**

TEJAURA cannot produce a defensible head-to-head result against Claude Code,
OpenAI Codex, Google Antigravity, or OpenHands from this container:

- no paid third-party AI API is allowed in TEJAURA, and no competitor account or
  credential is available here;
- the competitors are hosted products whose models, tools, limits, and pricing
  change independently of this repository;
- comparing different models, budgets, and retry policies would not isolate the
  engineering quality of the agent system.

No superiority claim is made. A green TEJAURA suite is not evidence that it
outperforms another product.

## What Is Measured Today

These results are reproducible inside this repository:

| Measure                           | Command                                               | Latest result                     |
| --------------------------------- | ----------------------------------------------------- | --------------------------------- |
| Full unit/integration suite       | `TEJAURA_CONTAINER_COMMAND="sudo -n docker" npm test` | 828/828 pass, 0 skipped           |
| Control-plane browser suite       | `npm run test:e2e:control-plane`                      | 38/38 pass                        |
| Prototype browser suite           | `npm run test:e2e:preview`                            | 110/110 pass                      |
| Real isolated container execution | `npx tsx scripts/live-sandbox-check.ts`               | REAL SANDBOX PASS                 |
| Real core engineering mission     | `npm run verify:autonomous-core:engineering`          | completed, QA pass, exit 0        |
| Real internet research            | `npm run verify:autonomous-core`                      | Completed with Wikipedia evidence |
| Workforce route readiness         | `npm run verify:role-readiness`                       | 62 records, 0 blocked routes      |
| Dependency audit                  | `npm audit --omit=dev`                                | 0 vulnerabilities                 |

These measure TEJAURA correctness, security posture, and verified capability. They
do not measure relative product quality.

## Reproducible Comparison Protocol

The following protocol is ready to run when equivalent access exists. It must use
the same task, repository, model class, wall-clock budget, tool permissions, and
network policy for every system.

### Task set

Use at least 20 tasks across five classes:

1. Bug repair with an existing failing test.
2. Feature addition with a hidden acceptance test.
3. Multi-file refactor with no behaviour change.
4. Backend API with database migration and API tests.
5. Full-stack page with browser interaction and accessibility checks.

Each task records:

- starting repository commit and pinned dependencies;
- hidden acceptance command and expected result;
- allowed tools, network policy, and time limit;
- whether owner approval was required;
- the exact model and runtime for each system.

### Measurements

- task completion without human repair;
- hidden-test pass rate;
- regression rate on the existing suite;
- security findings in the produced diff;
- wall-clock time;
- token or compute cost;
- recovery success after a forced interruption;
- number of owner interventions;
- evidence completeness: tests, commands, exit codes, and reproducible artifacts.

### Rules

- Score hidden tests, not the agent's own report.
- Keep failed runs in the result set.
- Record every prompt and tool transcript.
- Run each task at least three times and report the median and spread.
- Publish the raw artifacts, including failures.
- Do not compare a locally hosted small model with a hosted frontier model and
  call the difference an agent-quality result.

## Current Honest Position

TEJAURA has verified engineering controls, a real sandbox, real research,
durable recovery, role routing, and a governed owner surface. It has not proven
superiority over any external agent product, and this repository must not claim
that it has.
