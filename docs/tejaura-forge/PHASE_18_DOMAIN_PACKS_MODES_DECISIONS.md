# Phase 18 — Domain packs, operating modes, and decision engine

Status: implemented. Domain packs are data-only, operating modes are owner-selected, and decisions
are evidence-backed records with immutable outcomes.

## Domain packs

`packs/` contains four local packs:

- `marketing` — content calendar and campaign report;
- `support` — triage, refund review, and SLA escalation;
- `analytics` — weekly KPI review and funnel analysis;
- `strategy` — quarterly plan and decision memo.

Each pack has `pack.json`, `brief-extension.json`, two or three playbooks in the Phase 9 skill
shape (`input_schema`, `steps`, `assertions`, `replay_input`), KPI definitions, and one view.

`control-plane/domains/` installs packs through `DomainPackService`. A pack is data, not code. The
loader rejects a manifest before persistence when it contains:

- route or middleware keys — `PACK_ROUTE_BYPASS`;
- approval hooks, `auto_approve`, or bypass keys — `PACK_APPROVAL_BYPASS`;
- vault or secret references — `PACK_VAULT_ACCESS`;
- a tool scope outside the allowlist — `PACK_SCOPE_WIDENING`;
- an absolute, traversing, non-SQL, or destructive migration — `PACK_MIGRATION_NOT_ALLOWED` or
  `PACK_DESTRUCTIVE_MIGRATION`;
- schema violations — `PACK_SCHEMA_INVALID`;
- duplicate tool ids — `PACK_DUPLICATE_TOOL`.

The allowlisted scopes are read, draft, publish, fetch, scan, and strategy scopes already owned by
the kernel. A pack cannot grant itself a new scope. Installing or enabling a pack is owner-only and
audited. Uninstalling keeps the pack row and manifest so data is not destroyed.

`contracts/domain-pack.schema.json` is the source of truth. `contracts/tests/domain-pack-schema.test.ts`
validates every built-in pack and checks that extra properties, bad versions, and unknown risk
levels fail.

## Operating modes

`control-plane/modes/` defines six modes:

| Mode             | Allowed                                                  | Blocked or approval-gated                                   |
| ---------------- | -------------------------------------------------------- | ----------------------------------------------------------- |
| `business_ops`   | read, draft, research, report, evidence, fetch, approval | spend, destructive; publish/send need owner approval        |
| `content`        | read, draft, schedule, evidence, report                  | spend, destructive, scan; publish/send need owner approval  |
| `research`       | read, fetch, evidence, report, research                  | publish, external send, spend, destructive, schedule        |
| `study`          | read, daily brief                                        | every write, publish, send, spend, schedule, scan, approval |
| `security_audit` | read, scan                                               | everything outside the scoped engagement                    |
| `chill`          | read                                                     | everything else                                             |

The active mode is persisted per owner in `operating_modes` and defaults to `business_ops`.
Activation is owner-only and audited. `canAct` returns a structured decision with
`allowed`, `requires_approval`, `code`, and `reason`. A mode cannot widen the owner's permission:
it only narrows what the owner may do. When the Phase 17 Study switch is on, it overrides a
permissive mode and blocks every write.

## Decision engine

`control-plane/decisions/` records decisions, their options, and their observed outcomes.

- Every option needs at least one evidence ref; otherwise the record is rejected with
  `DECISION_EVIDENCE_REQUIRED`.
- One-option decisions need a written `single_option_reason`.
- Only the owner can decide; agents can propose but cannot close a decision.
- A decided record is immutable. A correction is a new record with `correction_of` pointing at the
  original; the original stays readable.
- `auto: true` is refused for an irreversible decision or one above the auto-decision cap
  (`DECISION_AUTO_DECIDE_BLOCKED`). The default cap is $100 and is configurable.
- Outcomes can be recorded only after the decision closes, and they need evidence refs. The
  original decision, options, and outcomes are all readable through one view.
- Every proposal, decision, and outcome is audited.

## Data model

Migration **42** (`042_domain_packs_modes_decisions`) adds:

- `domain_packs`;
- `domain_pack_installs`;
- `operating_modes`;
- `decisions`;
- `decision_options` with a composite `(decision_id, option_id)` key so a correction can reuse
  option ids safely;
- `decision_outcomes`.

## Owner routes

All routes are owner-authenticated and sit under `/api/v1`:

- `GET /api/v1/domains`
- `GET /api/v1/domains/catalog`
- `GET /api/v1/domains/:id`
- `POST /api/v1/domains/:id/install`
- `POST /api/v1/domains/:id/enable`
- `POST /api/v1/domains/:id/disable`
- `POST /api/v1/domains/:id/uninstall`
- `GET /api/v1/modes`
- `GET /api/v1/modes/active`
- `POST /api/v1/modes/:id/activate`
- `POST /api/v1/modes/check`
- `GET /api/v1/decisions`
- `POST /api/v1/decisions`
- `GET /api/v1/decisions/:id`
- `POST /api/v1/decisions/:id/decide`
- `POST /api/v1/decisions/:id/outcome`
- `POST /api/v1/decisions/:id/correct`

State-changing routes still require the global `X-TEJAURA-CSRF` header.

## UI

`src/forge/domain-catalog.ts` reads the real local `packs/*/pack.json` files and maps them into the
module catalog. `ModuleCenterScreen` shows those packs and an operating-mode selector. The active
mode is lifted into `ForgeApp` and shown in the shell top bar. `DecisionInboxScreen` is reachable at
`#decisions` and shows proposed and decided records, options, evidence refs, recommendations, and
observed outcomes. The Forge screen stays sample-only for actions because the Phase 2.5A UI
boundary test forbids network calls in `src/forge`; the real install, enable, mode, and decision
operations are owner HTTP routes.

## Security and constitution

- No paid third-party AI API is used.
- No secret is stored in a pack, decision, or mode. Packs cannot reference the vault.
- No pack can add a route, bypass the Tool Gateway, define approval logic, or widen a scope.
- Study mode is read-only and blocks every write and external send.
- Owner-only actions: pack install/enable/disable/uninstall, mode activation, decision, correction.

The OpenHands cloud API question is not introduced by this phase. Phase 18 is local-only and makes
no outbound model call.

## Tests

- `contracts/tests/domain-pack-schema.test.ts` — schema, built-in packs, route bypass, scope widening.
- `control-plane/tests/domain-packs.test.ts` — validation codes, install/list, owner-only actions,
  enable/uninstall with data retention, id mismatch, duplicate tools.
- `control-plane/tests/operating-modes.test.ts` — six modes, owner-only activation, Study read-only,
  approval-gated publishing, spend/publish blocks, security scans, chill, Study switch override.
- `control-plane/tests/decisions.test.ts` — evidence, single-option reason, owner decision,
  immutability, auto-decision caps, corrections, outcomes.
- `control-plane/tests/domain-routes.test.ts` — catalog/install/enable/list, custom manifest
  install, route-bypass rejection, Study mode blocking, decision create/decide/outcome over HTTP.
- `control-plane/tests/m1-migrations.test.ts` — migration 42 and all new tables.
- `tests/e2e/forge.spec.ts` — decision inbox, evidence refs, and active mode in the shell, plus
  responsive and axe checks for `#decisions`.
