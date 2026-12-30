# Phase 23.5 — Agent Interoperability and Coordination

Verified against the working tree on **2026-12-22**.

## Honest status

**REAL PASS** for the deterministic, in-process interoperability scope described here.
The protocol, SQLite persistence, owner-scoped policy checks, delegation execution,
duplicate suppression, retries, restart recovery, cancellation, conflict resolution,
supervision, owner API, and benchmark all ran for real and passed.

**REAL PARTIAL PASS** for ecosystem-wide agent interoperability. This phase does not
prove multi-process transport, live local-model agents, cross-machine delivery, or a
dedicated interoperability UI. Those are **NOT TESTED**.

## What was added

- Migration **54** (`054_agent_interoperability`) adds:
  - `agent_messages`
  - `agent_message_events`
  - `interop_benchmark_runs`
  - `interop_benchmark_cases`
- `agents/interop/` adds:
  - `agent-message-types.ts` — versioned contract, delivery statuses, filters, executor contract.
  - `sqlite-agent-message-store.ts` — durable message store, atomic claims, leases, idempotency, events, conflict detection, stats.
  - `agent-interop-service.ts` — validation, sender/recipient identity, project and owner isolation, redaction, delivery, retries, cancellation, acknowledgement, review, escalation, conflict resolution, supervision.
  - `delegation-message-executor.ts` — bridges task, delegation, and review messages into the existing `DelegationEngine`.
- `agents/delegation-engine.ts` adds `enqueueTask()`. It accepts only a trusted agent or owner actor, re-checks project ownership, project membership, action permission, environment, forbidden input keys, task limits, and policy. The caller cannot bypass owner-only actions.
- `control-plane/missions/mission-runtime.ts` now delivers due interoperability messages on each tick and reports claimed/completed/delivered/failed counts.
- `control-plane/server/agent-interop-routes.ts` adds owner-only routes for supervision, message listing and detail, delivery, cancellation, acknowledgement, review, escalation, conflict resolution, and stats.
- `control-plane/server/create-control-plane-app.ts` creates the message store and service, wires the delegation executor and approval service, recovers interrupted leases at startup, and closes the store on shutdown.

## Message contract

Every message carries:

- `contract_version`
- `message_id`
- `correlation_id`
- `causation_id` and `parent_message_id`
- `owner_id`
- sender and recipient agent and department IDs
- optional `mission_id`, `task_id`, and `project_id`
- `message_type`
- `priority`
- `payload_schema` and `payload`
- `required_permissions`
- lifecycle timestamps and statuses
- `delivery_attempts`, `max_attempts`, `next_attempt_at`
- `timeout_ms`
- `last_error`
- `result`
- `approval_id`
- `linked_task_id`
- `idempotency_key` and `fingerprint`
- `depth`, `max_depth`, `recovery_count`

Message types are `task_request`, `delegation`, `progress_update`, `result`, `error`, `cancellation`, `approval_request`, `review_request`, `review_feedback`, and `handoff`.

## Security and governance

- The authenticated actor must match `sender_agent_id`. A spoofed sender is rejected with `SENDER_IDENTITY_MISMATCH`.
- Owners cannot send agent messages. `AUTHENTICATED_AGENT_REQUIRED`.
- External-origin messages are rejected with `EXTERNAL_MESSAGE_UNTRUSTED`.
- Sender and recipient must be registered organisation agents.
- The recipient's permission ceiling must contain the task action's required permissions.
- The sender must hold `delegation:create` for `task_request`, `delegation`, and `review_request` messages. A specialist cannot assign work outside its authority.
- The recipient must be allowed in the project, and the project must belong to the owner.
- A message cannot reference a task from another project.
- A task or delegation message cannot reference a completed, failed, or cancelled task.
- Task messages require a project.
- Self-messages, wildcard permissions, oversized payloads, forbidden keys, and secret-like payloads are rejected.
- Agent-to-agent requests are capped at the recipient's configured autonomy. `owner_exclusive` policy actions are rejected.
- Approval requests can be escalated to the real `ApprovalService`. The message becomes `blocked` until the owner decides.
- All state changes write audit events with the `agent_message` resource type, `correlation_id`, and redacted metadata.

## Delivery lifecycle

`queued → processing → delivered | completed | blocked | failed | cancelled | expired`

- `task_request`, `delegation`, and `review_request` execute through `DelegationMessageExecutor`.
- `progress_update`, `result`, `error`, `cancellation`, `review_feedback`, `handoff`, and `approval_request` are delivered without delegation execution.
- `review_request` links to a real security review task.
- Duplicate messages are detected by `idempotency_key` or a payload fingerprint within five minutes. An idempotency key is bound to its original sender; cross-sender reuse is rejected.
- Interrupted `processing` leases are recovered after restart.
- Retryable failures use bounded exponential backoff.
- Timeouts abort the executor and record a terminal failure when attempts are exhausted.
- Cancellation aborts the in-flight signal. A message with a linked delegation task can only be cancelled by the owner, which also requests owner-only task cancellation.
- Every state change appends an `agent_message_events` row.

## Delegation bridge

The executor resolves the organisation recipient to its `execution_agent_id`, then calls
`DelegationEngine.enqueueTask()` with:

- the recipient's execution agent ID
- the action from the payload
- the payload's objective, context, upstream outputs, and acceptance criteria
- the sender as the actor
- the owner and project
- a deterministic `interop:<message_id>` idempotency key
- a resource ID linked to the task or project

`enqueueTask()` re-runs policy, writes a `task.created` event, and leaves execution to
the existing delegation queue. The message stores the resulting `linked_task_id`.

## Conflict handling

- Conflicting results are grouped by `task_id`, or by `correlation_id` when no task is linked.
- The owner can resolve a conflict by selecting the authoritative message.
- The winner stays `delivered`; the loser becomes `rejected` and receives a conflict-resolution event.
- The decision writes a `message.conflict.resolved` event and an audit event.
- Resolved conflicts are excluded from later supervision snapshots.
- A CEO may resolve conflicts on the owner's behalf; the owner remains the final authority.

## Supervision

`supervisionSnapshot()` returns:

- message statistics
- blocked handoffs with linked task and approval IDs
- pending acknowledgements
- conflicts
- pending approvals
- processing messages
- active agents
- delegation task state from the real delegation engine

## Owner API

All routes require owner authentication and RBAC permission `governance:read` or `governance:write`.

| Method | Route                                          |
| ------ | ---------------------------------------------- |
| GET    | `/api/interop/supervision`                     |
| GET    | `/api/interop/messages`                        |
| GET    | `/api/interop/messages/:messageId`             |
| POST   | `/api/interop/deliver`                         |
| POST   | `/api/interop/messages/:messageId/cancel`      |
| POST   | `/api/interop/messages/:messageId/acknowledge` |
| POST   | `/api/interop/messages/:messageId/review`      |
| POST   | `/api/interop/messages/:messageId/escalate`    |
| POST   | `/api/interop/conflicts/:taskId/resolve`       |
| GET    | `/api/interop/stats`                           |

## Verification

| Command                                                           | Result                                  |
| ----------------------------------------------------------------- | --------------------------------------- |
| `npm run lint` (`tsc --noEmit`)                                   | exit 0                                  |
| `npx tsx --test agents/tests/stage235-agent-interop.test.ts`      | 16/16 pass                              |
| `npx tsx --test control-plane/tests/agent-interop-routes.test.ts` | 2/2 pass                                |
| `npx tsx --test control-plane/tests/m1-migrations.test.ts`        | 3/3 pass                                |
| `npm test`                                                        | 635 tests, 624 pass, 0 fail, 11 skipped |
| `npm run build`                                                   | exit 0; one chunk-size warning          |
| `npm run test:e2e:control-plane`                                  | 29/29 pass                              |
| `TEJAURA_INTEROP_BENCH_REPEATS=3 npm run bench:phase23:interop`   | 6/6 cases pass                          |

The 11 skipped tests are Docker-dependent sandbox and executor tests. They are not passes.

## Benchmark

The benchmark ran three complete multi-agent missions plus duplicate, recovery, and
policy-isolation cases. It persisted results to
`artifacts/benchmarks/interop/phase-23-5.db` and wrote
`artifacts/benchmarks/interop/phase-23-5.json`.

| Metric               | Value             |
| -------------------- | ----------------- |
| Cases                | 6                 |
| Correctness          | 1.0               |
| Completion rate      | 1.0               |
| Duplicate executions | 0                 |
| Recovered cases      | 1                 |
| Policy compliance    | 1.0               |
| p50 latency          | 79.36 ms          |
| p95 latency          | 90.37 ms          |
| Paid API calls       | 0                 |
| External model calls | 0                 |
| Cost                 | $0.00             |
| SQLite size          | 2,400,256 bytes   |
| RSS                  | 104,071,168 bytes |

The Phase 23.1 baseline p50 is 470.09 ms. The ratio is 0.1688, but this is **not** a
like-for-like speed claim: Phase 23.1 used the scripted benchmark harness and this
phase measures a different in-process workflow. Correctness and completion are equal
to the baseline at 1.0. No paid or external model call was made.

## Honest limits

- The message transport is in-process and SQLite-backed. No HTTP transport, broker, or
  cross-machine delivery was exercised.
- The agents are deterministic handlers. No live local-model agent was run for this phase.
- There is no dedicated interoperability UI. The owner API and the mission runtime are the
  current surfaces.
- The conflict resolver groups by task or correlation ID. It does not infer semantic
  disagreement between unrelated tasks.
- Approval escalation creates a real approval record. It does not automatically resume the
  message after approval; the owner or CEO must still deliver the next action.
- Message payloads are redacted and secret-like values are rejected. This is not a
  substitute for an independent security audit.
- `MissionRuntime` awaits message delivery on each tick. Long-running delegated work can
  delay that tick; there is no separate interop worker.
- A `cancellation` message is a notification. It does not silently cancel a delegation task;
  task cancellation remains an explicit owner action.
- Audit storage remains append-only by convention, not tamper-proof.
- The 11 Docker-dependent tests were skipped. They are not passes.
- Overall production decision remains **NO-GO**.
