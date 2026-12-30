# 1. OBJECTIVE

Turn TEJAURA from an agent **control panel** into an autonomous **business operator** for
Ritesh Poddar's digital business: one owner instruction becomes finished work — content
published on X / YouTube / Instagram, customer support answered, product health watched,
competitors researched, results measured, and the operation improved from its own outcomes.

The product is not a chatbot. The product is **a business that runs itself under owner
authority**, where every action traces to a task, an approval where required, and an audit
record. Attribution: **"Developed by Ritesh Poddar"**. Local/open-weight models only.

Operationally:

- the owner states an outcome; the agent plans bounded steps and executes them end to end;
- it acts through real tools: shell, files, code, web research, platform publishing, support
  inboxes, schedules, and the owner's connected services;
- it is grounded in the business — offer, pricing, audience, tone, policies, KPIs — so output is
  business-specific, not generic;
- it covers the whole digital business, not one channel: strategy and decisions, marketing, sales,
  support, product, operations, finance-adjacent reporting, and analytics;
- failures become stored lessons that change later behaviour;
- money, publishing, credentials, and governance stay under owner approval.

# 2. CONTEXT SUMMARY

## 2.1 What exists in code today (code is truth; `AGENTS.md` is stale)

| Area                | Evidence                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Persistence         | `control-plane/db/migrations.ts` — migrations **1–15**; `m1-migrations.test.ts` asserts `[1..15]`                                                                                                                                                                                                                                                   |
| Conversations       | `control-plane/conversations/` — `conversation-service.ts`, `sqlite-conversation-store.ts`; tables `conversations`, `messages`, `conversation_generation_jobs`, `message_stream_events`                                                                                                                                                             |
| Missions / planning | `control-plane/missions/` — `mission-compiler.ts`, `mission-runtime.ts`, `ceo-orchestrator.ts`, `sqlite-mission-store.ts`; tables `missions`, `mission_steps`, `mission_events`, `mission_checkpoints`, `mission_schedules`                                                                                                                         |
| Products / projects | `control-plane/projects/`; tables `projects`, `project_evidence`, `project_decisions`, `project_activity`                                                                                                                                                                                                                                           |
| Business grounding  | `control-plane/business/` — `business-service.ts`, `sqlite-business-store.ts`, `business-types.ts`; `server/business-routes.ts`; `src/components/BusinessBriefView.tsx`; versioned brief with offer, pricing, ICP, tone, banned claims, channels, cadence, KPIs, escalation, refund/shipping/legal policy, plus a `BusinessBriefContext` text slice |
| Memory              | `control-plane/context/context-service.ts`; `context_entries`; scopes already include `research`, `decision`, **`lesson`**                                                                                                                                                                                                                          |
| Models              | `intelligence/router/model-router.ts`, model registry, adapters `ollama`, `vllm`, `llama.cpp`, `sglang`, `openai-compatible`, `airllm`; tables `model_providers`, `model_provider_usage`                                                                                                                                                            |
| Execution           | `execution/agent-execution-engine.ts`, `container-sandbox-adapter.ts`, `container-runner.mjs` (non-root, read-only rootfs, `--network=none`)                                                                                                                                                                                                        |
| Agents              | `agents/agent-definitions.ts` — 10 department agents; `delegation-engine.ts` — persistent DAG, depth 2, max 8 children                                                                                                                                                                                                                              |
| Tools               | `agents/department-tools.ts` — **descriptions only**, with `permission_scope` and `risk_level`                                                                                                                                                                                                                                                      |
| Governance          | `core/policy/`, `core/approvals/`, `core/audit/`, `core/rbac/`, `core/secrets/`                                                                                                                                                                                                                                                                     |
| UI                  | `src/api/client.ts` wired to `/api/...`; conversations, approvals, projects, schedules, models, agents views                                                                                                                                                                                                                                        |

## 2.2 Design already written for this exact goal (reuse, do not reinvent)

- `docs/tejaura-forge/product-operations/` — product and team registry, scheduling, monitoring and
  incidents, permissions and owner authority, data model, UI spec, implementation plan.
- `docs/tejaura-forge/continuous-operations/05_BUSINESS_GROWTH_OPERATIONS.md` — metric
  definitions, metric samples, evidence rules, forbidden claims.
- `docs/tejaura-forge/continuous-operations/04_SELF_IMPROVEMENT_ENGINE.md` — the 8-step governed
  improvement loop.
- `docs/tejaura-forge/ai-connections/` — provider-independent connections, vault references,
  routing preview.

All of the above are **design only**. They define the schema and guardrails this plan implements.

## 2.3 What is genuinely missing

1. **No agent loop** — no generic think → call tool → observe → continue execution.
2. **No tool gateway** — tools are declared, never executed; no MCP support.
3. **Business grounding exists but is unproven in use** — `control-plane/business/` already stores
   a versioned brief with the right fields, but no planner or writer reads it yet, and no real
   owner brief is seeded. This phase is therefore _wire and seed_, not _build_.
4. **No internet research** — the sandbox is `--network=none`; no fetch service, no citations.
5. **No publishing connectors** — nothing for X, YouTube, Instagram.
6. **No support inbox** — no thread model, no draft-reply flow, no escalation.
7. **No metric store** — no `metric_definition` / `metric_sample`, so no honest reporting.
8. **No skill library, no improvement pipeline, no voice, no chat connectors, no GUI control.**
9. **No connection registry for non-AI services.** AI provider connections are design-only
   (`ai-connections/`), the Forge `#connections` screen is sample data, and there is no GitHub,
   Google, X, Meta, or Telegram connector, no device registry, and no typed settings store.
10. **No proven real inference** — no GPU and no staged weights in this environment.
11. **No installable app and no offline support** — no web app manifest, no service worker, no
    local outbox. The UI is a web page, not a home-screen app.

## 2.4 Hard constraints

- **External AI providers are an owner decision, never a silent default.** The constitution currently
  forbids third-party AI APIs, and the owner reports already using **Gemini** and **Groq**. That
  conflict must be settled in writing before code depends on it: either the constitution is amended
  with an L4 record, or those providers stay a development-only convenience. Either way the rules
  hold: keys live in the vault and never in code or committed env files, routing is local-first, and
  every provider is an ordinary `connection` with scopes, quota, health and audit. Platform APIs
  (X/YouTube/Meta) are not AI APIs, but their paid tiers are also an owner decision — see §5.5.
- **Agents cap at L3; owner is L4.** Sensitive actions need explicit approval.
- **No agent approves or applies its own sensitive change.**
- **Fail closed** on unknown provider, missing approval, invalid input, audit failure.
- **Owner-facing mutations** need an authenticated owner session plus `X-TEJAURA-CSRF: 1`.
- **Migrations 1–15 are taken.** New work starts at **16**, additive and idempotent.
- **No fabricated business metrics.** Every number carries a source, window, and quality state.
- **No CAPTCHA solving, no bot-detection evasion, no unofficial platform automation.** Official
  APIs only; blocked flows hand off to the owner.
- **Product Operations non-goals stay non-goals for v1**: no autonomous deployment, no autonomous
  spend, no autonomous public publishing (see the approval ladder in §3).
- **Boundaries that an owner approval cannot cross.** Owner approval grants authority over _the
  owner's own systems_. It cannot grant authority over a third party's system, a victim, or a
  regulator. These stay out of the product permanently:
  unauthorised access to systems the owner does not control; credential theft; malware or
  persistence; fraud and payment fraud; fake reviews and impersonation; bulk unsolicited
  messaging; harassment, doxxing, or surveillance of people; content that sexualises minors;
  sanctions and export-control violations; and evasion of a platform's technical controls
  (CAPTCHA, bot detection, rate limits, paid-tier gating).
  This is not caution for its own sake: in India, unauthorised access and identity theft carry
  criminal liability under the IT Act (ss. 43, 66, 66C, 66F), and the audit log this system keeps
  would be the evidence. It would also end the business — platform bans, payment-processor
  termination, and no insurability. The product must be sellable, not just powerful.

## 2.5 The correction that matters most

"Wo AI hai, usko pata hai kya karna hai" — **nahi**. A model knows general patterns, not _your_
business. Without grounding it produces generic slop: wrong pricing, wrong tone, wrong claims.
So Phase 3 builds the **Business Brief** that every action reads: offer, pricing, ICP, tone,
banned claims, refund and shipping policy, channels, posting cadence, KPIs, escalation rules.
That is what makes it behave like it knows the business. Everything else is machinery.

# 3. APPROACH OVERVIEW

**Extend the existing kernel. Four layers on top of what already works.**

1. **Business Grounding** (`control-plane/business/`) — products, brief, brand voice, policies,
   KPI definitions. Read by every planner and writer.
2. **Agent Loop + Tool Gateway** (`control-plane/agent-loop/`, `control-plane/tools/`) — the engine
   that plans, acts, observes, retries, and records.
3. **Operations domains** — research (`control-plane/research/` + `workers/egress/`), publishing
   (`control-plane/publishing/`), support (`control-plane/support/`), monitoring and daily brief
   (`control-plane/operations/`).
4. **Learning** — lessons, skills, metrics, and the governed improvement loop.

### Approval ladder (this is how "AI manages the business" stays safe)

| Action class                                 | Default                    | After owner grants a standing approval                            |
| -------------------------------------------- | -------------------------- | ----------------------------------------------------------------- |
| Read, research, analyse, draft               | auto                       | auto                                                              |
| Content drafts, support drafts, reports      | auto                       | auto                                                              |
| Publish to a channel                         | **owner approval**         | auto within quota: channel, content class, daily cap, quiet hours |
| Reply to a customer                          | **draft + owner approval** | auto for allowlisted intents only (order status, FAQ, hours)      |
| Discount, refund, price change, legal claim  | owner approval, never auto | never auto                                                        |
| Deploy, spend, credential change, governance | owner approval, never auto | never auto                                                        |

### No-refusal contract (how the system feels powerful without breaking the law)

The owner's requirement is "jo bolo, kar do — 'na' mat bolo". That is a real engineering goal, and
it is achievable for legal work. Refusing a legal task is a **bug**, not caution.

- Every task gets an attempt. No lecture, no moralising, no invented policy.
- When the agent truly cannot proceed, it must return a structured block, never a refusal:
  `blocked_reason ∈ {missing_credential, missing_api_access, no_authorisation, cost, capability,
legal_boundary}`, the exact input needed to unblock, and **two alternative routes** that do not
  need it.
- `legal_boundary` is the only reason that is permanent, and it must cite which boundary from
  §2.4 and which alternative is offered instead (for example: "I cannot test a domain you do not
  own; here is the owned-domain scan and the bug-bounty path").
- Every block is audited and reviewed weekly. A block on a legal task opens a `capability` gap
  item, which is exactly how the system gets more capable over time.
- The agent never claims it did something it did not do. "Done" requires an artifact, an API
  response, or a test result.

### Connection architecture — how every service plugs in

**One rule: nothing calls an external service directly.** Every service is a `connection` record,
and every call goes through it. That is what makes "connect GitHub / Google / browser / ChatGPT"
a data problem instead of a code problem.

**Anatomy of a connection** (reuse the schema pattern already designed in
`docs/tejaura-forge/ai-connections/03_DATA_MODEL_AND_API.md` — do not build a parallel table):

```text
connection
├── connection_id, owner_id, service_id      # github | google | x | meta | telegram | ollama | ...
├── display_name, endpoint
├── auth_type      # oauth2 | api_key | app_password | device_flow | github_app | service_account | local | none
├── secret_ref     # vault key only, never the value
├── scopes_granted[], scopes_required[]
├── status         # draft | active | disabled | deleted
├── health         # unknown | healthy | degraded | invalid | unreachable | not-connected
├── expires_at, last_validated_at, last_used_at
├── rate_limit     # rps, daily_cap, burst
├── owner_approved_by, owner_approved_at
└── version
```

**Auth matrix — what each service needs:**

| Service                    | Auth                                                                             | Purpose                                        | External wait                            |
| -------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------- |
| GitHub                     | **GitHub App** install token (preferred), PAT fallback, device flow for headless | repos, issues, PRs, workflows                  | owner installs the App                   |
| Google — Gmail             | OAuth2 + PKCE                                                                    | `gmail.send`, `gmail.readonly`                 | Google verification for sensitive scopes |
| Google — Calendar / Drive  | OAuth2                                                                           | calendar, `drive.file`                         | same project                             |
| YouTube                    | OAuth2                                                                           | `youtube.upload`, `youtube.readonly`           | app review                               |
| Search Console / Analytics | OAuth2                                                                           | read-only                                      | same project                             |
| X                          | OAuth2 PKCE                                                                      | post, read, DMs (if allowed)                   | dev app + tier limits                    |
| Instagram                  | Meta OAuth (Graph API)                                                           | `instagram_content_publish`, `instagram_basic` | Meta app review + Business account       |
| Telegram                   | bot token                                                                        | send/receive                                   | none                                     |
| Discord                    | bot token or webhook                                                             | send/receive                                   | none                                     |
| Ollama (local)             | none, localhost only                                                             | inference                                      | none                                     |
| AirLLM worker              | shared token header                                                              | inference                                      | none                                     |
| Email (IMAP/SMTP)          | app password                                                                     | support inbox                                  | none                                     |

**Device identification.** A `devices` record per control device: `device_id`, owner, name,
platform, app version, public-key fingerprint, first seen, last seen, trusted flag, revoked at.
Pairing flow: the owner starts on a trusted device or over Telegram → one-time 8-digit code →
the new device generates a keypair → it signs requests with `X-TEJAURA-Device` → the server
verifies the signature and binds the session to that device. New device triggers re-auth and a
notification; revoke kills all sessions bound to it. This sits on top of the existing
password + MFA/passkey modules in `core/auth/`; it does not replace them.

**Settings.** A typed `settings` store (`key`, scope `global | owner | product | connection`,
`value_json`, `version`, `updated_by`), owner-only writes, schema-validated, every change audited.
Secrets never live in settings — only `secret_ref` pointers into the vault.

**Browser.** Two different things, never confused: (a) a **headless browser** in the isolated
automation worker (Playwright is already a dependency) with the domain allowlist, no credentials,
and screenshots stored as evidence; (b) the **owner's browser**, which is just the web UI. The
owner's personal browser profile and cookies are never automated.

**External providers — Gemini and Groq (the owner is already using them).** Two facts matter here.
First, the repo's constitution forbids third-party AI APIs, so this is a **decision to record**, not
a detail to slip in. Second, both expose OpenAI-compatible endpoints, so they plug into the existing
model registry and router as ordinary providers — no new architecture, no rewrite.

What they buy: speed and quality that a CPU-only local model cannot match, which matters for a
multi-step agent loop. What they cost: data leaves the machine, free tiers are rate-limited, and an
outage becomes the agent's outage. So they run under four rules:

| Data class       | Examples                                            | External provider allowed?      |
| ---------------- | --------------------------------------------------- | ------------------------------- |
| **A — public**   | marketing drafts, public research, open-source code | yes                             |
| **B — internal** | business brief, pricing, roadmaps, internal docs    | yes, with a per-provider opt-in |
| **C — personal** | customer messages, emails, names, order data        | **local only by default**       |
| **D — secrets**  | credentials, tokens, keys, PII documents            | **never**                       |

- **Local-first routing:** Ollama handles the default path; Gemini and Groq are used for task
  classes the owner marks as eligible, and as failover when local is too slow.
- **Per-provider quota and budget** with a hard stop, so a loop cannot burn a free tier or a card.
- **Failover both ways:** provider outage → local; local unavailable → approved external provider.
- **Audit:** every external call records provider, model, task class, tokens, and data class —
  never the prompt body.
- **No consumer-UI automation.** Using a personal ChatGPT or Gemini web login through a browser is
  a terms violation and a ban risk; only the official APIs are used.

Until the constitution decision is written down, the code runs local-first and the external
providers stay behind a feature flag that fails closed.

**Health and reconnect.** Expired or revoked credentials set `health = invalid`, and the agent
returns `blocked_reason = missing_credential` with a one-click reconnect link instead of failing
silently. A daily probe feeds the daily brief.

**Invariants.** Secrets stay in the vault; an agent sees `secret_ref`, never a value. Scopes are
per connection, never shared across connections. Every call is audited with connection id,
operation, status, latency, and a redacted request hash. Adding or widening a connection needs
owner approval, and each connection has its own kill switch.

### Kernel and domain packs — how the ecosystem grows without a rewrite

The trap to avoid: building TEJAURA as a social-media tool and then bolting "finance", "sales",
"legal", "logistics" onto it one hack at a time. That ends as an unmaintainable pile.

So the architecture separates two things:

**The kernel (one, shared, already mostly built):** governance, approvals, audit, RBAC, secrets,
identity, missions, memory, model routing, sandbox, tool gateway, connections, device registry,
settings, UI shell. A domain never reimplements any of this.

**A domain pack (many, installable):** a declarative bundle, not new architecture:

```text
domain pack
├── pack.json        # id, name, KPIs, decision types, risk classes, required connections
├── schema           # additive tables, prefixed by pack id
├── tools            # declarations only; executed by the shared Tool Gateway
├── policies         # entries in the existing policy catalog
├── playbooks        # skills in the Phase 9 format
├── briefs           # business-brief extensions for this domain
└── views            # dashboards in the existing UI shell
```

Adding a domain means installing a pack and connecting its services. The kernel stays untouched,
which is why the ecosystem can grow for years without another rewrite.

**Domain map — the full company, not one channel:**

| Domain                      | What the operator does                                                    | Needs                           |
| --------------------------- | ------------------------------------------------------------------------- | ------------------------------- |
| Strategy and decisions      | Options, evidence, expected impact, recommendation, owner decision record | brief, research, metric store   |
| Marketing and content       | Calendar, drafts, publishing, campaign reporting                          | X, Meta, YouTube, email         |
| Sales and CRM               | Pipeline, follow-ups, quotes, win/loss analysis                           | CRM connection                  |
| Customer support            | Inbox, draft-first replies, escalation, SLA                               | email, platform DMs             |
| Product and engineering     | Issues, PRs, releases, test evidence, incident follow-up                  | GitHub                          |
| Finance-adjacent operations | Invoices out, expense capture, P&L reporting, cash view                   | billing, bank read-only, sheets |
| Legal and compliance        | Contract drafts, policy checks, deadline tracking, filing reminders       | document store, calendar        |
| People and hiring           | Job posts, screening summaries, onboarding checklists                     | docs, calendar                  |
| Supply and vendors          | Quotes, comparisons, renewal tracking                                     | email, sheets                   |
| Analytics and reporting     | KPI definitions, honest dashboards, weekly and daily briefs               | metric store                    |

**Decision engine (how "decision lega" actually works).** A decision is a record, not a chat
message: question, options with evidence references, expected impact, cost, reversibility,
confidence, recommendation, and the owner's decision with a timestamp. Reversible and cheap →
the operator may act inside its granted scope. Irreversible, expensive, public, or legal → owner
only, always. The record lives in `project_decisions` and the `decision` context scope, so later
improvements can be measured against what was expected.

**What stays human, permanently:** signing contracts, statutory and tax filings, payments above a
cap, hiring and firing, legal and medical advice, and anything requiring a licensed signatory. The
operator prepares everything up to the signature and never pretends to be the signatory.

### AI workforce — hierarchy, roles and activation

TEJAURA is not a flat pile of agents. It is an internal company with a reporting line, a role
catalogue, and an activation policy. The existing `agents/agent-definitions.ts` (10 department
agents) and `delegation-engine.ts` (persistent DAG, depth 2, max 8 children) are the seed; this
extends them, it does not replace them.

**Three layers, and the distinction that keeps this affordable:**

| Layer           | What it is                                                                                                                                                  | Lifetime                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| **Role**        | A catalogue entry: title, job description, capabilities, limits, default tools, permission ceiling, default model policy                                    | static data                     |
| **Employee**    | An instantiated role with an `employee_id`, a reporting manager, a model assignment, a tool allowlist, a permission scope, workload and performance history | long-lived, activated on demand |
| **Task worker** | Ephemeral worker spawned for one mission step, reusing an employee's profile                                                                                | one task                        |

**61 roles is a catalogue, not 61 running agents.** Only the CEO and the nine Directors stay warm.
Specialists activate when a mission needs them and go idle after. Concurrency is capped (default 8
active specialists, existing depth-2 delegation limit, per-department budget). This is the only way
a local-model deployment stays fast and affordable.

**Organisation:**

```text
OWNER (L4, final authority)
└── AI CEO                      (coordinates the whole company, no sensitive approval)
    ├── COO · CTO · CFO · Chief Strategy Officer
    └── 9 Directors
        ├── Executive (5)      Security (7)     Engineering (8)
        ├── Business (7)       Operations (6)   Design (7)
        ├── Quality (6)        Research (6)     Marketing (9)
        └── Specialists        → activate on demand
            └── Task workers   → ephemeral, one mission step
```

**Employee record — every employee has all of it, no exceptions:**

`employee_id` · `role_id` · department · job description · capabilities and explicit limitations ·
`reports_to` · model assignment and routing policy · approved tools · permission scope (never above
L3) · status (`idle | active | blocked | unavailable | retired`) · workload · budget · performance
history · work history and audit log · escalation rules.

**Department management loop:** a Director receives a mission from the CEO, decomposes it into
specialist tasks, assigns suitable employees, coordinates parallel work, reviews outputs, resolves
conflicts, escalates what it cannot settle, and submits a **verified** department report. A report
is verified only when the evidence exists — a claim without an artifact is rejected.

**Employee autonomy:** employees may notice a problem inside their own remit, investigate it, and
propose or execute a permitted fix. They may never widen their own scope, change their own model
policy, disable governance, or approve a restricted action.

**Management model — who proposes, who reviews, who approves:**

| Decision                          | Proposes          | Reviews                     | Approves                         |
| --------------------------------- | ----------------- | --------------------------- | -------------------------------- |
| Strategy, annual budget           | CEO               | CFO, Chief Strategy Officer | **Owner**                        |
| Product roadmap                   | Business Director | Engineering, Quality        | CEO                              |
| Code change                       | Engineer          | Independent Reviewer        | Engineering Director             |
| Security fix                      | Blue Team         | Security Auditor            | Security Director                |
| Production security test          | Ethical Hacker    | Security Director           | **Owner**                        |
| Content publish                   | Marketing         | Brand Communications        | Marketing Director, within quota |
| Spend above cap                   | CFO               | —                           | **Owner**                        |
| Permission or model-policy change | any employee      | Security Director           | **Owner**                        |
| New employee creation             | Director          | COO                         | **Owner**                        |

**Separation of duties, enforced in code, not by convention:** implementer ≠ reviewer ≠ approver.
A Director cannot approve a security fix its own department produced. Nobody approves their own
work, and nobody edits the acceptance tests they are judged against.

### Ultron-inspired capabilities — what we adopt, adapt and reject

The reference project is a desktop voice assistant with 51 tools, a holographic HUD, gesture control
and self-generated code. It is good inspiration and a bad blueprint: it hard-codes API keys in a
config file, hot-loads generated code into the running process, and records people through a webcam.
TEJAURA takes the ideas and keeps its own governance.

**Adopt (real value, fits the architecture):**

| Ultron idea                          | TEJAURA version                                                                          | Where          |
| ------------------------------------ | ---------------------------------------------------------------------------------------- | -------------- |
| Voice-first control, persona voice   | Wake word + push-to-talk, local STT/TTS with a persona voice profile                     | Phase 12       |
| Live HUD showing current task        | Task ring + step timeline + mode indicator in the app shell                              | Phase 1, 17    |
| Memory graph with semantic recall    | Local embeddings + graph edges on `context_entries`; no cloud call                       | Phase 8        |
| Proactive watchdog, status briefings | Context watchdog feeding the daily brief and triggers                                    | Phase 7, 10    |
| Workspace modes / presets            | Mode presets on top of domain packs (coding, research, business ops, study)              | Phase 18       |
| 51-tool catalogue                    | A ~50-entry capability catalogue registered in the Tool Gateway, each with risk class    | Phase 2        |
| Parallel sub-agents ("drone swarm")  | The existing delegation DAG, depth 2, max 8 children                                     | already exists |
| Phone bridge                         | The Phase 19 Android app and the Phase 12 Telegram channel                               | Phase 19, 12   |
| Self-evolution ("Prometheus")        | The governed improvement loop: propose → sandbox test → independent review → owner apply | Phase 11       |

**Adapt (keep the idea, change the mechanism):**

- Gesture control → not on the phone; on desktop it is an optional, off-by-default input.
- IoT room lighting → optional and low priority; never a dependency of business work.
- Desktop "ghost pilot" mouse/keyboard → Phase 22, approval-gated per session, with a visible
  recording and an emergency stop.
- Biometric face check → adapted to _confirm the owner's own device_, never to watch other people.

**Reject (these are the parts that would break the company):**

- API keys in `config/api_keys.json` — keys live in the vault, never in a file in the repo.
- Hot-loading generated code into the live process — generated code runs in the sandbox, passes
  tests, gets reviewed, then ships. Never a live `import` of unreviewed code.
- Webcam surveillance and "intruder" recording — privacy law and basic decency.
- BLE/RF scanning of other people's devices ("airspace sentinel").
- Browser automation of consumer logins, scraped price bots, and WhatsApp Web message sending —
  terms violations that get accounts banned; official APIs only.
- Persona cloning of a real actor's voice — the voice profile is TEJAURA's own.

**Phone first, desktop later.** The owner starts on the phone: PWA (Phase 17) → Android automation
(Phase 19) → desktop companion (Phase 22). Same kernel, same approvals, same audit — only the
client changes.

**Rejected alternatives**

- _Full-auto publishing from day one_ — contradicts the repo's Product Operations non-goals and
  risks brand damage before any evidence base exists. The ladder reaches unattended operation
  **with** a quota and a kill switch.
- _A standalone framework beside TEJAURA_ — loses approvals, audit, sandbox, and the owner model.
- _Cloud AI APIs_ — forbidden by the constitution; that is an L4 amendment, not a silent addition.

**Working defaults (chosen so implementation starts without waiting; the owner can override any of
them with a one-constant change)**

- (a) **Brain:** local-first via Ollama on the host; Gemini and Groq used only for owner-approved
  task classes and as failover, behind a feature flag that fails closed until the constitution
  decision is recorded.
- (b) **Execution target:** this workspace and its sandbox. The owner's personal desktop is never
  touched by default.
- (c) **Improvement:** the governed loop, not unrestricted self-modification.
- (d) **Naming:** product is TEJAURA; the operator persona is **"TEJ"** as a placeholder. "Jarvis",
  "Ultron", and "Maya" are not used as product names because they belong to other works. Renaming
  is one constant plus a UI string.
- (e) **Channels:** X and Instagram first; YouTube after the video path exists.
- (f) **Publishing:** approval-only first; quota-based auto-publish only after two weeks of clean
  runs, granted explicitly by the owner.

**Deployment topology — who runs what**

The owner works from a phone. That is the control surface, not the machine that does the work.

| Role                                           | Where it runs                                                                      | Why                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------- |
| Kernel: API, missions, tools, approvals, audit | **Always-on host** (this workspace for development; a VPS or the owner's PC later) | must survive the phone sleeping                 |
| Model inference                                | **Host with Ollama**, or a GPU box reached over a private tunnel                   | a phone cannot serve a 7B model at usable speed |
| Owner control                                  | **Phone PWA + Telegram**                                                           | approvals, briefs, notifications, kill switch   |
| Phone automation                               | **Signed Android app**, side-loaded (Phase 19)                                     | only place that can drive phone UI              |
| Build and tests                                | Host, in the sandbox                                                               | the phone only displays results                 |

A phone can run the _client_. It cannot run the worker or the model. Any plan that says otherwise
is wrong, and the implementation must not pretend the phone is the server.

# 4. IMPLEMENTATION STEPS

**Reality check on the schedule.** Today is 15 December 2026. From 15 to 31 December there are 17
calendar days, about **13 working days**. A 100-developer-day scope cannot fit in 13 days for one
engineer — that would need roughly six people working in parallel. So December ships a **base**,
not the whole plan: a system that actually runs, that the owner can drive, and that the remaining
phases extend without rework.

## Part A — Base-ready sprint (15–31 December 2026)

**Definition of "base ready" — all ten must be true:**

1. **Real local inference is proven** — Ollama running, one model pulled, one real generation
   recorded with model id and latency. No mock.
2. **Agent loop runs a 5+ step task** — every step persisted, and a `kill -9` mid-run followed by a
   restart resumes without duplicating work.
3. **Four tools work through the gateway** — `fs_read`, `fs_write`, `shell` (allowlisted),
   `code_exec` — each with policy check, audit record, and approval where the risk requires it.
4. **Business brief is approved and injected** — and the banned-claim gate rejects a bad draft.
5. **Approval round-trip works** — a risky tool pauses the mission, the owner approves in the UI,
   the mission resumes at the same step.
6. **Lessons work** — a failed step writes a `lesson` entry, and the next run retrieves it.
7. **One end-to-end workflow demo** — "research 3 competitors → draft 3 posts → approval queue",
   with citations on every claim.
8. **UI shows the run** — step timeline, approval inbox, brief editor, and a visible blocked reason
   when the agent stops.
9. **All repo checks green** — `npx tsc --noEmit`, `npm test`, `npm run build`,
   `npm run test:e2e:preview`.
10. **Kill switch and docs** — one owner action halts runs, tools, and triggers; `AGENTS.md` and
    `docs/tejaura-forge/agent-runtime/` match the code.

**In scope for December:** phases 0, 1, 2, 3 (wire only), 4 (research), plus the run UI and the
kill switch.

**Out of scope for December, starts January:** publishing connectors, support inbox, monitoring
and daily brief, skills, improvement loop, triggers, Telegram and voice, GUI control, authorized
security testing.

**Working-day plan (13 days, with deliberate slip room):**

| Day | Work                                                                                                              | Gate                                |
| --- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 1   | Run and record the real baseline; install Ollama; pull one model; register the provider; prove one real inference | real-inference test passes          |
| 2–3 | Agent loop: bounded steps, schema-validated actions, checkpoints, SSE, audit                                      | `agent-loop.test.ts` green          |
| 4–6 | Tool gateway: four tools, policy, approval, self-heal retry (2 max), lesson on failure                            | `tool-gateway.test.ts` green        |
| 7   | Business brief: inject, provenance, banned-claim gate, seed the owner brief                                       | `business-brief.test.ts` green      |
| 8–9 | Research: egress worker, domain allowlist, evidence store, citations                                              | `research-egress.test.ts` green     |
| 10  | End-to-end workflow: research → drafts → approval queue                                                           | scenario runs unattended            |
| 11  | UI: run timeline, approval integration, brief editor, blocked-reason display                                      | `tests/e2e/agent-run.spec.ts` green |
| 12  | Hardening: kill switch, restart-resume, redaction, audit completeness                                             | restart test green                  |
| 13  | Full QA, docs, `AGENTS.md`, recorded demo                                                                         | all four checks green               |

**If day 8–9 slips**, ship without research and move it to January. Base-ready does not depend on
it — items 1–6, 8–10 are the non-negotiables.

## Part B — After base (January onward)

| Window                  | Work                                                                                              | Note                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Dec, in parallel        | Start X / YouTube / Instagram app registration and OAuth review                                   | external wait, not dev time                                 |
| Jan week 1              | Private phone app: PWA, offline outbox, Study mode (Phase 17)                                     | installable from a link, no app store                       |
| Jan week 1              | Connection registry, devices, settings (Phase 16)                                                 | GitHub first, then Google — everything else plugs into this |
| Jan week 1–2            | Publishing connectors + approval queue + quotas (Phase 5)                                         | needs the external approvals                                |
| Jan week 3–4            | Support inbox, draft-first, escalation, SLA (Phase 6)                                             |                                                             |
| Feb week 1              | Monitoring, metric store, daily brief (Phase 7)                                                   |                                                             |
| Feb week 2              | Memory consolidation and lessons polish (Phase 8)                                                 | base already writes lessons                                 |
| Feb week 3              | Skill library (Phase 9) + domain pack framework and decision engine (Phase 18)                    | first packs: marketing, support, analytics, strategy        |
| Feb week 4 – Mar week 2 | Improvement loop with evaluation suite (Phase 11)                                                 | the "gets better" engine                                    |
| Mar week 3              | Triggers and the always-on daemon (Phase 10)                                                      |                                                             |
| Mar week 4              | Telegram + voice (Phase 12) + workforce registry and org UI (Phase 20)                            | 61 roles as a catalogue, not 61 running agents              |
| Apr                     | Phone device agent (Phase 19)                                                                     | Android sideload, non-financial actions only                |
| Apr                     | Authorized security testing tooling (Phase 14), then the Red / Blue / Auditor division (Phase 21) | Phase 21 builds on Phase 14; no duplicate tooling           |
| Apr                     | Self-build delegation (Phase 15)                                                                  | blocked until the owner decides the builder-API question    |
| May                     | Desktop companion: voice, HUD, desktop tools (Phase 22)                                           | only after the phone path is proven                         |
| Apr+                    | GUI computer-use (Phase 13)                                                                       | optional, last                                              |

**Owner-side credential checklist (only the owner can do these; the code agent cannot)**

| When    | Credential                                                                                                 | Where                               | Cost                    | Wait                                   |
| ------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------- | -------------------------------------- |
| Now     | **Ollama** (no key)                                                                                        | install on the host, pull one model | free                    | minutes                                |
| Now     | **Groq API key**                                                                                           | console.groq.com                    | free tier               | minutes                                |
| Now     | **Gemini API key**                                                                                         | aistudio.google.com                 | free tier               | minutes                                |
| Now     | **GitHub PAT** (dev) or **GitHub App** (prod)                                                              | GitHub → Developer settings         | free                    | minutes                                |
| Now     | **Telegram bot token**                                                                                     | @BotFather                          | free                    | minutes                                |
| January | **X developer app** (OAuth2 PKCE)                                                                          | developer.x.com                     | free tier, tight limits | hours to days                          |
| January | **Meta app + Instagram Business**                                                                          | developers.facebook.com             | free                    | days to weeks (app review)             |
| January | **Google Cloud project**: Gmail, YouTube Data, Drive, Calendar, Search Console APIs + OAuth consent screen | console.cloud.google.com            | free quotas             | weeks for sensitive-scope verification |
| Later   | **Discord bot token**                                                                                      | discord.com/developers              | free                    | minutes                                |
| Later   | **CRM / billing / sheets** (only if used)                                                                  | vendor                              | varies                  | days                                   |

Phase 18 needs **none of these** — domain packs, modes and decisions are local data. Do not block
Phase 18 on credentials.

Never paste a key into chat, a commit, a `.env` that is tracked, or a document. Keys go into the
Secret Vault, and a key that has ever been committed is rotated, not reused.

**On "it develops itself".** That is Phase 11, and it is bounded on purpose. After the base and the
improvement loop, the system can detect its own failures, propose a fix, test it in a sandbox,
compare against a baseline, and apply low-risk changes under a standing approval. It can improve
its prompts, skills, cadences, and tool usage. It cannot rewrite its own governance, permissions,
audit, or approval logic — that is the line that keeps the whole thing trustworthy, and it is also
what makes the audit log worth anything.

## Detailed phase specs

Migration numbers below assume **16** is the next free number. Verify at implementation time and
never reuse a number. These specs are the backlog; Part A ships only the marked subset.

## Phase 0 — Truth-up the baseline (0.5 day)

**Goal:** docs match code so every later claim is checkable, and the plan itself survives restarts.
**Method:**

- Run `npx tsc --noEmit`, `npm test`, `npm run build`; record real pass and skip counts.
- **Make the plan durable first:** copy `.agents_tmp/PLAN.md` to
  `docs/tejaura-forge/agent-runtime/00_PLAN.md` and commit it. The temp folder is not safe.
- Create `docs/tejaura-forge/agent-runtime/STATUS.md` as an append-only daily log: date, phase,
  what passed, what failed, what is next, blockers. Every session appends one entry. This is the
  restart-proof memory for both the owner and any agent.
- Update `AGENTS.md` (migrations 1–15; conversations, missions, projects shipped) and add
  `docs/tejaura-forge/agent-runtime/00_CURRENT_STATE.md`.
  **Reference:** `AGENTS.md`, `control-plane/tests/m1-migrations.test.ts`.

## Phase 1 — Agent Loop

**Goal:** one instruction runs many steps without re-prompting.
**Method:**

- `control-plane/agent-loop/react-loop.ts`: hard step budget (12), wall-clock deadline, stop
  states `done | needs_owner_input | approval_required | budget_exhausted | blocked`.
- Each iteration: assemble context (`ContextService` scopes `conversation`, `project`, `lesson`,
  plus the Business Brief), ask `ModelRouter` for the next action as schema-validated JSON,
  dispatch to the Tool Gateway, append the observation, repeat.
- Persist each step to `mission_steps` + `mission_events`; stream the timeline over SSE; audit
  every decision and tool call with a correlation id.
- Resume from `mission_checkpoints` after restart; never re-execute a completed step.
  **Reference:** `control-plane/missions/mission-runtime.ts`, `mission-compiler.ts`,
  `intelligence/router/model-router.ts`, `control-plane/server/m2-routes.ts`.

## Phase 2 — Tool Gateway and self-healing execution

**Goal:** the agent can actually act, safely.
**Method:**

- Migration **16**: `tool_registry`, `tool_invocations` (args hash, result, error, duration,
  approval id, sandbox id).
- `control-plane/tools/tool-gateway.ts`: resolve → JSON-Schema validate → agent allowlist check →
  `core/policy` evaluation → approval when `risk_level` is medium/high or the action is
  destructive → execute → redact → audit.
- Executors by risk: `fs_read` (workspace-confined), `fs_write` (sandbox only), `shell`
  (allowlisted commands), `code_exec` (Python/Node in container), `http_fetch` (Phase 4),
  `schedule`, `publish` (Phase 5), `support_reply` (Phase 6).
- **Self-healing:** on error, feed the structured error back as an observation and retry up to 2
  times with a changed approach; then fail the step and write a `lesson`. Destructive actions are
  never auto-retried.
- MCP client so owner-enabled MCP servers register as tools through the same gate.
  **Reference:** `agents/department-tools.ts`, `execution/agent-execution-engine.ts`,
  `core/approvals/approval-service.ts`, `core/policy/`.

## Phase 3 — Wire and seed the Business Brief (the layer mostly already exists)

**Goal:** every plan and every draft is business-specific, not generic.
**Method:**

- **First, verify, do not rebuild.** `control-plane/business/business-service.ts`,
  `sqlite-business-store.ts`, `business-types.ts`, `server/business-routes.ts` and
  `src/components/BusinessBriefView.tsx` already exist, with a versioned brief
  (`draft | approved | archived`) covering positioning, offer, pricing, ICP, differentiators, tone
  rules, banned claims, channels, cadence, KPI targets, escalation, refund/shipping/legal policy,
  and a `BusinessBriefContext` text slice. Read `control-plane/tests/business-service.test.ts`
  before touching it.
- Wire that context slice into every planner and writer call (agent loop and draft generation) with
  a token budget and explicit provenance (which brief id and version was used).
- Add the banned-claim check as a hard gate on any drafted public content.
- Migration **17**: `metric_definitions` only. Confirm the business tables already live inside
  migrations 1–15 before adding anything.
- Seed the owner's real business brief and mark it `approved` — that is a conversation with the
  owner, not code. A missing approved brief blocks publishing but not drafting.
  **Reference:** `control-plane/business/`, `control-plane/tests/business-service.test.ts`,
  `docs/tejaura-forge/product-operations/01_PRODUCT_AND_TEAM_REGISTRY.md`.

## Phase 4 — Research (market, competitor, content inputs)

**Goal:** "competitor check karo" and "is topic pe content banao" both have real inputs.
**Method:**

- Migration **18**: `research_sources`, `research_evidence` (url, title, fetched_at, content hash,
  excerpt, truth class, confidence).
- `workers/egress/`: a separate container **with** network access, domain allowlist, per-host rate
  limits, `robots.txt` respect, size and content-type caps, no credential access. The code sandbox
  stays `--network=none`.
- `control-plane/research/research-service.ts`: search → fetch → extract → dedupe by hash → store
  evidence with source, timestamp, truth class.
- Outputs: competitor brief, price comparison, content gap list, trend digest — each with
  citations, written to `project_evidence`.
- **Excluded:** CAPTCHA solving, third-party account login automation, anti-bot evasion.
  **Reference:** `control-plane/projects/` evidence tables, `core/policy/` egress rules.

## Phase 5 — Content and publishing (X / YouTube / Instagram)

**Goal:** content is produced and published on a schedule, with the owner in control.
**Method:**

- Migration **19**: `content_channels`, `content_items`, `content_assets`, `publish_attempts`,
  `publish_quotas`.
- `control-plane/publishing/`: per-platform adapters using **official APIs only** — X API,
  YouTube Data API (OAuth, resumable upload), Instagram Graph API (Business/Creator account).
  Each adapter declares required scopes, rate limits, and media constraints as configuration.
- Pipeline: idea → draft (grounded in brief + research) → brand-voice and banned-claim check →
  approval queue → schedule → publish → capture post id → pull back metrics.
- Quota enforcement per channel and content class; quiet hours; dedupe so the same idea is not
  posted twice; failure handling for rate limits and token expiry.
- Video is owner-supplied media in v1 (YouTube upload of an existing file); generated video is out
  of scope.
  **Reference:** `docs/tejaura-forge/product-operations/03_MONITORING_AND_INCIDENT_MANAGEMENT.md`,
  `core/secrets/` (OAuth tokens in the vault, never returned to an agent).

## Phase 6 — Customer support

**Goal:** every customer message gets a correct, on-brand answer, fast.
**Method:**

- Migration **20**: `support_threads`, `support_messages`, `support_drafts`, `support_intents`,
  `support_sla`.
- Connectors: email (IMAP/SMTP or Gmail API), X DMs where the API allows, Instagram DMs where the
  API allows, plus a manual paste-in channel for anything without an API.
- Classify intent → retrieve policy and order context → draft reply citing policy → approval
  queue. Auto-send only for owner-allowlisted intents (order status, FAQ, hours).
- Escalate on refunds, chargebacks, legal, threats, angry sentiment, or repeated contact; SLA
  timers with breach alerts.
- No promise, discount, or timeline is invented. If policy does not answer it, the draft says so
  and asks the owner.
  **Reference:** `core/approvals/`,
  `docs/tejaura-forge/product-operations/04_PERMISSIONS_AND_OWNER_AUTHORITY.md`.

## Phase 7 — Operations monitoring and the daily brief

**Goal:** the owner wakes up to a report, not to a surprise.
**Method:**

- Migration **21**: `metric_samples`, `health_checks`, `incidents` (schema per
  `continuous-operations/05` §3 and `product-operations/03`).
- Checks: site availability and latency, error rate, deploy and backup status, queue depth, failed
  missions, support SLA, publishing success, token expiry.
- Daily brief at an owner-set time to Telegram and the UI: what happened, what needs a decision,
  what data is missing.
- Health states keep `unknown` and `not-connected` — never collapsed into `healthy`.
  **Reference:** `control-plane/orchestrator/task-orchestrator.ts`, `server.ts`.

## Phase 8 — Memory and lessons

**Goal:** it stops repeating its own mistakes.
**Method:**

- Write a `lesson` entry whenever a step fails, an approval is rejected, or a retry sequence
  succeeds after correction: `{trigger, wrong_approach, correct_approach, evidence}`.
- Retrieve lessons before planning; rank by scope, recency, tag match within a char budget.
- Project `MEMORY.md` and `USER.md` into the owner workspace (one-way from the database).
- TTL plus a consolidation job that merges duplicates and expires stale facts.
  **Reference:** `control-plane/context/context-service.ts`, `context-types.ts`.

## Phase 9 — Skill library

**Goal:** a task learned once becomes one word next time.
**Method:**

- Migration **22**: `skills`, `skill_versions`, `skill_runs`.
- After a successful mission, generalise the trace into a parameterised skill (input schema,
  ordered tool calls, assertions, expected output) as a **new version**; never overwrite.
- Every version ships a sandbox replay test; a failing replay marks the skill `unhealthy` and the
  planner stops offering it.
- Skills execute through the Tool Gateway, so permissions and approvals still apply.
  **Reference:** `agents/delegation-engine.ts`, `execution/sandbox-policy.ts`.

## Phase 10 — Triggers and the always-on daemon

**Goal:** work happens without being asked — "roz subah 8 baje", "naya message aaye to".
**Method:**

- Migration **23**: `trigger_definitions`, `trigger_fires` (cron, event type, filter, last fire,
  dedupe key).
- Scheduler loop started by `server.ts` beside the orchestrator worker; watchdog for missed runs.
- Event triggers v1: schedule, new support message, new research evidence, failed mission,
  approval decided, publish failure.
- State plainly that background work stops when the host stops; persistent volume plus a process
  supervisor are deployment requirements.
  **Reference:** `control-plane/orchestrator/task-orchestrator.ts`, `server.ts`.

## Phase 11 — Improvement loop (measured, governed)

**Goal:** the operation genuinely gets better each week.
**Method:**

- Migration **24**: `improvement_proposals`, `experiments`, `change_applications`, `rollbacks`.
- Failure detector scans failed missions, repeated retries, rejected approvals, SLA breaches, and
  underperforming content; it creates a **proposal**, never a change.
- Experiment runner compares candidate vs baseline on a fixed task suite and on business KPIs,
  reports sample size and confidence, and rejects on any guardrail regression.
- Independent reviewer (different identity, different context, read-only diff). Security review
  can block. Owner approves anything touching money, production, publishing, credentials, or
  governance.
- Standing policy option: the owner may pre-approve low-risk reversible changes (prompt, skill,
  cadence, config) inside a fixed budget so the loop runs unattended for those classes only.
- Apply records a rollback artifact; a post-apply window rolls back on pre-approved thresholds,
  otherwise notifies the owner.
  **Reference:** `docs/tejaura-forge/continuous-operations/04_SELF_IMPROVEMENT_ENGINE.md`,
  `core/approvals/`, `core/audit/`.

## Phase 12 — Owner control from anywhere (Telegram, Discord, voice)

**Goal:** run the business from the phone.
**Method:**

- Migration **25**: `connector_bindings`.
- `control-plane/connectors/`: Telegram and Discord adapters; owner authenticates via chat id plus
  a single-use binding code; unbound chats are denied by default; rate limits; every message
  becomes a conversation turn.
- `workers/voice/`: local STT (whisper.cpp) and TTS (piper); `src/components/VoiceBar.tsx` for
  push-to-talk with a live step timeline.
- Connector and OAuth secrets live in the vault and are never returned to an agent.
  **Reference:** `core/secrets/`, `control-plane/conversations/`.

## Phase 13 — GUI computer-use (optional, last)

**Goal:** operate software that has no API.
**Method:** isolated VM or container with a virtual display, screenshot capture, and input
injection driven by a vision model; session recording; approval before any destructive click.
Started only after Phases 1–12 are stable.
**Reference:** `execution/container-sandbox-adapter.ts` (extend, never weaken).

## Phase 14 — Authorized security testing (the legal version of "hacking")

**Goal:** real offensive-security power that cannot be pointed at someone else's system.
**Method:**

- A **scope manifest** is mandatory before any scan: target list, ownership proof (DNS TXT record,
  file on host, or registrar record), signed owner authorisation, time window, rate limit, and
  excluded paths. No manifest, no scan — fail closed.
- Capabilities: own-domain recon, dependency and container CVE scanning, secret scanning, SAST,
  DAST against owned endpoints, API fuzzing of owned APIs, TLS and header review, and a written
  finding report with reproduction steps and severity.
- **Lab mode:** an isolated container network for exploit practice and CTF work with no route to
  the public internet.
- **Bug-bounty mode:** the agent reads a program's published scope and only tests in-scope assets,
  obeying that program's rate limits and rules.
- Findings become `project_evidence` and open improvement proposals; fixes still need owner
  approval before deployment.
- Out of scope permanently: any target without an ownership proof, credential theft, persistence,
  malware, and evasion of a target's controls.
  **Reference:** `execution/container-sandbox-adapter.ts`, `core/policy/`, `core/approvals/`.

## Phase 15 — Self-build delegation (the "it asks a builder to complete it" loop)

**Goal:** the operator can turn its own capability gaps into a reviewed change, using an external
builder, without ever merging its own work.
**Method:**

- A `capability` gap (from the no-refusal contract) becomes a **build brief**: problem, evidence
  references, acceptance tests, files likely touched, and the rollback plan.
- `control-plane/self-build/build-brief.ts` composes the brief; `builder-client.ts` opens a GitHub
  issue or draft PR through a builder service (OpenHands API or a local OpenHands instance) using a
  token held in the Secret Vault and never returned to an agent.
- The result goes through the Phase 11 pipeline: sandbox test → independent review → owner merge.
  **The operator never merges, never approves, and never edits the acceptance tests.**
- Rate and cost limits: max N build briefs per day, one in flight at a time, explicit budget, and a
  kill switch.

**Constitution conflict that must be decided first.** Calling the OpenHands cloud API is a
third-party AI API, which `AGENTS.md` currently forbids. There are only three honest options:

1. **Owner grants a written, build-time-only exception** in the constitution (L4 decision), scoped
   to opening PRs and never to runtime business decisions.
2. **Run OpenHands locally or self-hosted** so no third-party AI API is called.
3. **Keep it human-triggered** — the owner presses Build; no API call from the agent at all.

Default until the owner decides: option 3. The code must fail closed if the exception flag is absent.

**Reference:** `core/secrets/`, `core/approvals/`, Phase 11 improvement pipeline.

## Phase 16 — Connection registry, devices and settings

**Goal:** every service the owner names — GitHub, Google, X, Meta, Telegram, browser, local models
— plugs in the same way, and the owner can see and revoke each one.
**Method:**

- Migrations: the next three free numbers for `connections`, `devices`, `settings`. Extend the
  `provider_connections` pattern from `ai-connections/03`; do not create a second provider table.
- `control-plane/connections/`: `connection-service.ts` (CRUD, owner approval, scope diffing),
  `oauth.ts` (OAuth2 + PKCE, refresh, revoke), `health-probe.ts`, `rate-limit.ts`. Credentials are
  written to the vault and only `secret_ref` is stored.
- `control-plane/devices/`: pairing codes, keypair registration, `X-TEJAURA-Device` signature
  verification, session binding, revoke.
- `control-plane/settings/`: typed settings with schema validation and audit.
- **Model providers are connections too:** `service_id = ollama | groq | gemini`, each with an
  OpenAI-compatible adapter, a vault key, a quota, and a data-class guard enforced in the router
  (class C and D never leave the host). Local-first, with bidirectional failover.
- Connection order: **GitHub first** (needed by Phase 15), then **Google** (Gmail, YouTube, Drive,
  Calendar), then **X and Meta**, then Telegram and Discord.
- Wire the existing `#connections` Forge screen and the Settings views to the real API; they are
  sample data today.
- Fail closed: unknown `service_id`, missing scope, or expired credential denies the call and
  returns `blocked_reason = missing_credential | missing_api_access`.
  **Reference:** `docs/tejaura-forge/ai-connections/`, `core/secrets/`, `core/auth/`,
  `src/forge/screens/ConnectionsScreen.tsx`.

## Phase 17 — Private phone app (PWA), offline outbox and Study mode

**Goal:** the owner opens TEJ from the phone home screen, works with a bad connection, and loses
nothing when the app closes. It stays useful while the owner is studying for exams.

**Method:**

- **PWA shell:** `public/manifest.webmanifest` (name "TEJ", `display: standalone`,
  `start_url: /`, 192 and 512 icons, theme colour), a service worker registered by the Vite build
  that precaches the app shell, and an install prompt. Installable from a link — no app store, no
  public listing. Requires HTTPS.
- **Offline outbox:** owner intents go into an IndexedDB queue and replay on reconnect with an
  `Idempotency-Key`, reusing the existing `api_idempotency_keys` table so a retry cannot duplicate
  work. The UI shows `queued` instead of pretending it sent.
- **Offline read:** the last conversations, approvals, brief and daily brief are cached read-only.
  **Approvals require connectivity** — an approval is an authorisation event and must never be
  replayed from a stale cache.
- **Study mode:** one switch that restricts the operator to draft-only — no publishing, no
  external sends, no spending, no destructive tools. Approvals queue for later, the daily brief
  still arrives on Telegram, and a hard budget cap applies.
- **Push:** Telegram is the primary channel because it works when the app is closed. Web push is
  optional and Android-Chrome-only; iOS Safari is unreliable, so nothing may depend on it.
- **Server continuity:** scheduled work runs on the always-on host, never on the phone. Phone
  connectivity must not gate business work; if the owner wants quiet, Study mode pauses triggers
  explicitly and visibly.

**Reference:** `src/api/client.ts`, `control-plane/conversations/`, `control-plane/server/`,
`vite.config.ts`.

## Phase 18 — Domain packs, operating modes and decision engine (build-ready brief)

**Status:** phases 1–17 are in the repo (`agent-loop/`, `tools/`, `research/`, `publishing/`,
`support/`, `connections/`, `devices/`, `study-mode/`, `src/pwa/`, `public/manifest.webmanifest`,
`public/sw.js`). `control-plane/domains/`, `control-plane/decisions/` and `control-plane/modes/` do
**not** exist yet. This phase creates them.

**Goal:** add a whole business domain — marketing, support, analytics, strategy, then sales, product,
finance-adjacent, legal, people, supply — without touching the kernel, and give the owner a decision
record instead of a chat reply.

### 18.1 Migration

Read `control-plane/db/migrations.ts`, take the next free version numbers, and add exactly these
tables (additive, idempotent, inside the existing transaction pattern):

`domain_packs` · `domain_pack_installs` · `operating_modes` · `decisions` · `decision_options` ·
`decision_outcomes`

Nothing existing is rewritten. No destructive migration.

### 18.2 Pack contract

`contracts/domain-pack.schema.json` (JSON Schema Draft 2020-12, `additionalProperties: false`):

```jsonc
{
  "id": "marketing",
  "name": "Marketing",
  "version": "1.0.0",
  "departments": ["marketing"],
  "required_connections": ["x", "meta", "email"],
  "tools": [{ "tool_id": "...", "risk_level": "low|medium|high", "permission_scope": "..." }],
  "policies": [{ "policy_id": "...", "action": "...", "requires_approval": true }],
  "playbooks": ["content-calendar", "campaign-report"],
  "brief_extension": { "keys": ["tone_rules", "channels", "posting_cadence"] },
  "kpis": [{ "metric_id": "...", "unit": "...", "source_required": true }],
  "views": [{ "view_id": "marketing-overview", "title": "Marketing" }],
  "migrations": ["001_marketing.sql"],
}
```

A pack **cannot**: add a route that bypasses the Tool Gateway, widen a scope, define its own approval
logic, read the vault directly, or run a destructive migration. The loader rejects each with a
specific error code, never a generic failure.

### 18.3 Operating modes (the adapted "workspace matrix")

Ultron switches the desktop — Steam, VS Code, room lights. TEJAURA switches **the operator**, because
the work happens on the host, not on the owner's screen.

`control-plane/modes/operating-mode-service.ts` — a mode is a named bundle of: active packs, allowed
action classes, approval policy, UI accent, and the KPI view shown first.

| Mode             | Active packs                 | Allowed                    | Blocked                           |
| ---------------- | ---------------------------- | -------------------------- | --------------------------------- |
| `business_ops`   | strategy, support, analytics | drafts, research, reports  | publishing without approval       |
| `content`        | marketing                    | drafts, scheduling         | spending                          |
| `research`       | strategy                     | fetch, evidence, briefs    | publishing, spending              |
| `study`          | none                         | read-only plus daily brief | every write, every external send  |
| `security_audit` | security                     | scoped scans only          | everything outside the engagement |
| `chill`          | none                         | read-only                  | everything else                   |

Mode changes are owner-only, audited, and visible in the shell. A mode can never grant a permission
the owner does not have.

### 18.4 Decision engine

`control-plane/decisions/`: `decision-service.ts`, `decision-types.ts`, `sqlite-decision-store.ts`.

A decision record holds: question, options (each with evidence refs, expected impact, cost,
confidence), reversibility (`reversible | costly | irreversible`), recommendation, and the owner's
decision with a timestamp. `decision_outcomes` later records what actually happened, so the
improvement loop can compare expectation with result.

Rules: no decision without at least two options or an explicit `single_option_reason`; no decision
without evidence refs; irreversible or above-cap decisions cannot be auto-decided; a decided record
is immutable — a correction is a new record that references the old one.

### 18.5 First four packs

`packs/marketing/`, `packs/support/`, `packs/analytics/`, `packs/strategy/` — each with `pack.json`,
a brief extension, 2–3 playbooks in the Phase 9 skill format, KPI definitions, and one view. Packs
are data; they carry no bespoke kernel code.

### 18.6 API and UI

- New routes under `/api/v1` (per `AGENTS.md`): `/domains`, `/domains/:id/install`,
  `/domains/:id/enable`, `/modes`, `/modes/:id/activate`, `/decisions`, `/decisions/:id/decide`,
  `/decisions/:id/outcome`.
- Owner session plus `X-TEJAURA-CSRF: 1` on every mutation. Install, enable, mode change and every
  decision are audited.
- UI: wire `src/forge/screens/ModuleCenterScreen.tsx` to real pack data, add a decision inbox, and
  show the active mode in the app shell.

### 18.7 Tests and acceptance

`control-plane/tests/domain-packs.test.ts` · `decisions.test.ts` · `operating-modes.test.ts`, plus
`contracts/tests/domain-pack-schema.test.ts`.

All must be true:

1. Invalid manifest rejected with a specific code; valid manifest installs and appears in `/domains`.
2. A pack that tries to bypass the Tool Gateway or widen a scope is rejected at load time.
3. Uninstall disables the pack and keeps its data.
4. Mode `study` blocks every write and every external send, proven by test.
5. A decision with one option and no reason is rejected; an irreversible decision cannot be
   auto-decided; a decided record cannot be edited.
6. A decision outcome can be recorded and read back.
7. `npx tsc --noEmit`, `npm test`, `npm run build`, `npm run test:e2e:preview` all green.
8. Stage 4.6 and phases 1–17 tests still pass — no regression.

**Reference:** `contracts/`, `core/policy/`, `control-plane/projects/`, `control-plane/study-mode/`,
`docs/tejaura-forge/product-operations/`.

## Phase 19 — Phone device agent (Android), bounded

**Goal:** the operator can act on the owner's phone for routine work, and can never touch money,
OTPs, or credentials.
**Method:**

- A separate signed Android app, side-loaded (never the Play Store, whose policy forbids
  accessibility-based automation anyway). It pairs through the Phase 17 device flow and is a
  **device**, not the worker.
- Allowed: open apps, navigate UI, read notifications, fill non-sensitive forms, capture
  screenshots, run an approved routine ("post this approved draft", "check order status").
- **Forbidden permanently:** OTP and SMS reading, banking and payment apps, password managers,
  contacts or gallery exfiltration, silent installs, screen capture of sensitive screens.
- Every action shows a preview and needs owner confirmation unless it is on a granted safe-action
  allowlist; every action writes an audit entry with screenshot evidence.
- Accessibility automation breaks when apps change: treat it as best-effort, health-checked, and
  never the only path for a critical task.
  **Reference:** `core/policy/`, `core/approvals/`, Phase 17 device pairing.

## Phase 20 — Workforce registry, employee lifecycle and organisation UI

**Goal:** a real internal company — 9 departments, 61 roles, employees with IDs, managers, tools,
permissions and performance history — without running 61 agents at once.
**Method:**

- Migrations: `workforce_departments`, `workforce_roles`, `workforce_employees`,
  `workforce_assignments`, `workforce_reviews`.
- `agents/role-catalogue.json` holds the 61 roles across 9 departments (title, description,
  capabilities, limitations, default tools, permission ceiling, default model policy), validated
  against a JSON Schema in `contracts/`. `agents/role-catalogue.ts` loads it as typed data.
- `control-plane/workforce/`: `employee-service.ts` (instantiate from a role, activate, idle,
  block, retire), `assignment-service.ts` (assign, reassign, workload accounting),
  `department-service.ts` (the Director loop: decompose → assign → coordinate → review → escalate →
  verified report), `review-service.ts` (on-time, first-pass acceptance, rework count, cost,
  evidence quality).
- **Integration, not replacement:** `delegation-engine.ts` keeps its DAG, depth-2 limit and max-8
  children; it reads employee records instead of static agent definitions through a thin mapping
  layer. Existing Stage 4.6 behaviour and tests must keep passing.
- **Activation policy:** CEO and 9 Directors warm; specialists on demand; max 8 active; idle
  timeout; per-department budget; a new specialist is created only on a genuine capability gap and
  only with owner approval.
- **Guardrails:** no employee edits its own permission scope, model policy or tool allowlist; no
  self-review; a Director cannot approve a security fix from its own department; every assignment
  and review is audited; per-department kill switch.
- **Org UI:** extend `src/components/AIWorkforceView.tsx` — org chart, department pages, employee
  profiles, live status and workload, capabilities and model, permissions, performance history,
  delegation records.
  **Reference:** `agents/agent-definitions.ts`, `agents/delegation-engine.ts`,
  `src/components/AIWorkforceView.tsx`, `core/rbac/`, `core/approvals/`.

## Phase 21 — Security division: Red Team, Blue Team and Auditor

**Goal:** a genuine ethical-hacking capability with real tooling, and three separate identities so
nobody marks their own homework. **This extends Phase 14 — it must not duplicate it.**
**Method:**

- Migrations: `security_assets`, `security_engagements`, `security_findings`, `security_retests`.
- Five distinct employees from the catalogue: **Ethical Hacker**, Vulnerability Researcher, Exploit
  Validation Specialist, **Blue-Team Defender**, **Security Auditor**. Each has its own
  `employee_id`, tools and permission scope.
- **Asset and scope registry first:** no engagement starts without authorised, owner-owned assets,
  an ownership proof, a time window, rate limits and excluded paths. Production testing needs
  explicit owner approval per engagement.
- Ethical Hacker capabilities, all executed through the Phase 14 tooling: web application
  assessment, API assessment, authentication and authorisation testing, session management,
  input-validation and injection testing, dependency and configuration review, security headers and
  access control, reproduction in an isolated environment, findings documentation, and retesting
  after remediation.
- **Red → Blue → Auditor workflow:** Red identifies and validates, Blue implements the fix,
  Auditor independently verifies the fix and closes the finding. Implementer ≠ verifier, always.
- Every finding records severity, reproduction steps, evidence, affected asset, and retest result.
  A finding without reproduction evidence is rejected, not downgraded.
- **Hard exclusions:** third-party or unrelated assets, real users, destructive testing, denial of
  service, persistence, credential theft, and data extraction beyond the minimum proof.
- Emergency stop per engagement; all activity logged with timestamps.
  **Reference:** Phase 14, `execution/container-sandbox-adapter.ts`, `core/policy/`,
  `core/approvals/`, `core/audit/`.

## Phase 22 — Desktop companion (Ultron-inspired, governed)

**Goal:** the same operator, on the owner's computer, with voice and a live task display — after the
phone path works.
**Method:**

- A thin desktop shell (Tauri preferred for size, Electron acceptable) that talks to the kernel over
  localhost and pairs through the Phase 16 device flow. It is a **client**, never a second brain.
- **Voice:** local wake word, `whisper.cpp` for speech-to-text, `piper` for text-to-speech with a
  TEJAURA-owned persona voice. No cloned voice of a real person.
- **Live HUD:** current task ring, step timeline, mode indicator, and a visible "recording actions"
  state whenever desktop control is active.
- **Desktop tools (~15, each risk-classed in the Tool Gateway):** open app, window management,
  clipboard read/write, file operations, screenshot, media control, volume and brightness, timers
  and reminders, allowlisted terminal commands.
- Read-only tools run automatically; write and destructive tools need approval; anything irreversible
  needs approval **and** an on-screen confirm.
- **Excluded permanently:** credential and banking screens, password managers, webcam recording of
  people, BLE or RF scanning of other devices, and unattended mouse/keyboard takeover without an
  active, visible session and an emergency-stop hotkey.
- Gesture input is optional and off by default.
  **Reference:** Phase 2 (Tool Gateway), Phase 16 (devices), `core/approvals/`, `core/audit/`.

## Gap closure after phases 0–22 (do this before calling it production-ready)

`docs/tejaura-forge/agent-runtime/STATUS.md` reports 502 tests with 0 failures, and it also names
its own gaps. Two phases are **partial**, and one of those is a governance hole, so it comes first.

1. **Enforce domain packs at runtime (Phase 18 gap).** Today a pack is metadata: enabling it does not
   register its tools, policies, playbooks, KPIs or views. Fix: the Tool Gateway resolves its
   registry from installed and enabled packs, and the agent loop can only call a registered tool.
   Test: enabling `marketing` makes its tools callable, disabling makes them unavailable, and a tool
   from an uninstalled pack is denied.
2. **Enforce operating modes at runtime (Phase 18 gap, security-relevant).** `canAct()` is exposed
   but never called before execution, so `study` mode currently blocks nothing. Fix: call it before
   every tool execution and every external send. Test: in `study` mode a write tool and an external
   send are both denied with a mode reason code.
3. **Wire the offline outbox and read cache into the UI (Phase 17 gap).** The classes exist and are
   tested in memory only. Fix: enqueue mutations from the app, serve cached snapshots, and add one
   browser test against real IndexedDB.
4. **Fix four offline-queue defects named in STATUS.md.** `failed` never increments; terminal 4xx is
   counted as `sent`; an entry stuck in `sending` after a crash is never recovered; there is no
   browser-level test. Each needs a failing test first, then the fix.
5. **Refresh `00_CURRENT_STATE.md`.** It still says migrations 1–43 and 468 tests; the tree is at 46
   migrations and 502 tests. A stale status file is worse than none.
6. **Correct the date in `STATUS.md`.** It says verified on 2026-11-22; the work happened later.
7. **Keep the 11 Docker-dependent tests visible.** They are skipped here, so container isolation is
   unproven in this environment. CI must run them, and any release note must say so.
8. **Commit and push the working tree.** `STATUS.md` says many phases of changes are still
   uncommitted. Twenty-two phases of work sitting in an uncommitted tree is the largest avoidable
   risk in the project: one reset and it is gone. Commit in phase-sized chunks with a message that
   names the phase, then push a branch.

**Reference:** `docs/tejaura-forge/agent-runtime/STATUS.md` (Missing or incomplete functionality),
`control-plane/domains/`, `control-plane/modes/`, `src/pwa/`, `control-plane/tools/`.

## Mission 0 — Live validation (blocking; run before any further phase)

**Purpose:** discover whether TEJAURA actually works, not whether it looks successful. One genuine
run is worth more than another thousand mocked assertions. Do not start a new phase until this is
attempted and documented in `STATUS.md`.

**Why it is blocking, not optional:** 510 tests pass and not one of them exercised a real model,
a real provider, or a real device. Until this runs, every "implemented and tested" row in
`STATUS.md` is a claim about mocks.

### 0.1 Environment verification (record, do not assume)

Record OS and version, CPU architecture, RAM, free disk, GPU presence, Node and Python versions,
whether Ollama is installed, which models exist locally, and outbound network reachability.
Known constraints in this workspace: **no Docker daemon**, **no GPU**, **no JDK/Android SDK**,
**no Electron**. Do not fake any of these.

### 0.2 `LIVE_TEST` mode

A dedicated mode in which mock providers, fake API responses, simulated tool execution and fixture
results are all disabled. Every execution event must carry a provenance field:
`real_provider | real_tool | local_model | mock | fixture`. A mock result labelled as a real model
response is a defect, and the run fails.

### 0.3 Data-classification gate — build it first

The gate **does not exist in the code today** (`data_class` appears nowhere in the repository).
By the rules in §3 of this plan, that means **external providers are blocked for this mission**, so
the run must use Ollama. Implement the minimum gate: classify every outbound payload as
`public | internal | confidential | sensitive`, block `confidential` and `sensitive` from leaving the
host, record the reason on block, and fail closed when classification is missing or ambiguous.
Choosing a provider is not a safety argument.

### 0.4 The mission (synthetic data only)

> "Research three fictional product ideas using available verified information sources. Compare their
> feasibility using explicit criteria. Then create a structured project plan for the strongest
> candidate and save the result as a real local file."

Steps: research → analysis → deliverable, travelling through the real Mission Compiler, CEO
orchestrator, task DAG, delegation, and the execution engine. No hand-assembled demonstration.

### 0.5 Predicted failure points (check these against reality, do not paper over them)

| Step                   | Prediction                 | Reason                                                                                                                                                                                     |
| ---------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Research               | **REAL PARTIAL** at best   | The research agent is bounded by design and performs no external collection, so it can only reason over supplied sources. External research needs the egress worker and a real source API. |
| Analysis               | REAL PASS if a model loads | Pure reasoning over supplied text, which is the one thing a local model can do                                                                                                             |
| Deliverable file       | REAL PASS, sandbox is mock | Development defaults to `mock_sandbox_v1`, which production rejects. The file write can be real while the sandbox is not — label both honestly.                                            |
| External provider path | **BLOCKED**                | No data-class gate exists, so by 0.3 external calls must be refused                                                                                                                        |
| Container isolation    | BLOCKED BY ENVIRONMENT     | No Docker daemon                                                                                                                                                                           |

### 0.6 Evidence to capture

Mission received · compiler output · orchestrator run · task DAG · agent selection · the actual model
request and response · tool execution · file creation · file read-back · quality review · final
report. Each with timestamp, task id, provider, model, status, latency, and error where present.
Never log keys, tokens, passwords, or personal data.

### 0.7 Status vocabulary — use exactly these

`REAL PASS` · `REAL PARTIAL PASS` · `REAL FAIL` · `BLOCKED BY ENVIRONMENT` · `NOT TESTED`

The words "complete", "production-ready" and "fully operational" are forbidden as conclusions drawn
from mocked tests.

### 0.8 Failure handling

Preserve the real error, name the failing component, and classify it as environmental, provider,
orchestration, permission, or implementation. Do not mark the mission successful. Do not substitute
mock output. Retry only within configured limits. Record the next corrective action.

### 0.9 Report

Environment · Ollama and service status · exact model name and version · whether real inference
succeeded · whether the real mission started · which of the three steps completed · which components
were real and which were mocked · output file path with read-back proof · full failure details ·
data-class gate status · next fixes ordered by priority.

## Cross-cutting

- "Developed by Ritesh Poddar" in the UI shell, `README.md`, and the system prompt.
- Docs per phase under `docs/tejaura-forge/agent-runtime/`; `AGENTS.md` updated at the end of every
  phase so it never drifts again.
- Kill switch: one owner action pauses all publishing, support sending, and triggers.

# 5. TESTING AND VALIDATION

## 5.1 Per-phase tests

| Phase     | Test file                                         | Must prove                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1         | `control-plane/tests/agent-loop.test.ts`          | budget and deadline stop the loop; restart resumes from checkpoint; no step runs twice; `approval_required` pauses rather than fails                                                                                                                                                                                                                                                                        |
| 2         | `control-plane/tests/tool-gateway.test.ts`        | unknown tool denied; schema-invalid args denied; agent outside allowlist denied; medium/high risk creates approval; secret redacted; 2 retries then `lesson`; destructive never auto-retried                                                                                                                                                                                                                |
| 3         | `control-plane/tests/business-brief.test.ts`      | existing brief tests still pass; planner receives the correct brief version; banned claim rejected in a draft; missing approved brief blocks publishing, not drafting                                                                                                                                                                                                                                       |
| 4         | `control-plane/tests/research-egress.test.ts`     | non-allowlisted domain denied; oversized response truncated; duplicate URL deduped by hash; evidence has source, timestamp, truth class; code sandbox still has no network                                                                                                                                                                                                                                  |
| 5         | `control-plane/tests/publishing.test.ts`          | publish without approval denied; quota exceeded denied; duplicate idea blocked; token read from vault and never logged; adapter failure recorded without losing the draft                                                                                                                                                                                                                                   |
| 6         | `control-plane/tests/support.test.ts`             | non-allowlisted intent never auto-sends; refund and legal always escalate; SLA breach alerts; reply cites policy; no invented promise                                                                                                                                                                                                                                                                       |
| 7         | `control-plane/tests/operations-metrics.test.ts`  | sample without source or window rejected; `unknown`/`not-connected` never reported as healthy; daily brief labels missing data                                                                                                                                                                                                                                                                              |
| 8         | `control-plane/tests/context-lessons.test.ts`     | lesson written on failure; retrieved before planning; TTL expires; consolidation merges duplicates                                                                                                                                                                                                                                                                                                          |
| 9         | `control-plane/tests/skills.test.ts`              | version immutable; replay test required; failing replay marks `unhealthy`; skill run still passes the policy gate                                                                                                                                                                                                                                                                                           |
| 10        | `control-plane/tests/triggers.test.ts`            | cron fires once per slot; dedupe prevents double fire; missed run raises a watchdog alert                                                                                                                                                                                                                                                                                                                   |
| 11        | `control-plane/tests/improvement-loop.test.ts`    | detector proposes, never changes; missing evidence blocks apply; implementer cannot review; self-approval denied; rollback restores prior behaviour; guardrail regression rejects                                                                                                                                                                                                                           |
| 12        | `control-plane/tests/connectors.test.ts`          | unbound chat denied; binding code single-use; rate limit enforced; vault secret never returned                                                                                                                                                                                                                                                                                                              |
| 13        | `control-plane/tests/computer-use.test.ts`        | no display means no session; destructive click requires approval; session recording exists (optional phase)                                                                                                                                                                                                                                                                                                 |
| 14        | `control-plane/tests/security-scope.test.ts`      | scan without a scope manifest denied; target without ownership proof denied; rate limit enforced; out-of-scope host never contacted; lab mode has no public route                                                                                                                                                                                                                                           |
| 15        | `control-plane/tests/self-build.test.ts`          | no builder call without the explicit exception flag; token never leaves the vault; agent cannot merge or approve its own PR; build brief without acceptance tests rejected; daily cap enforced                                                                                                                                                                                                              |
| 16        | `control-plane/tests/connections.test.ts`         | unknown service denied; secret value never returned; missing scope denies the call; expired token sets `health=invalid` and returns `missing_credential`; device signature required; revoked device loses its sessions; settings change is audited; **external provider blocked for data class C and D**; provider quota hard stop enforced; provider outage fails over to local; provider key never logged |
| 17        | `tests/e2e/pwa-offline.spec.ts`                   | manifest and service worker are served; app shell loads offline; a queued intent replays once with the same idempotency key; approval is refused offline; Study mode blocks publishing and spending; 390px no overflow                                                                                                                                                                                      |
| 18        | `control-plane/tests/domain-packs.test.ts`        | pack without a valid manifest rejected; pack cannot bypass the Tool Gateway or widen scopes; install is audited; uninstall keeps data; decision record without evidence or reversibility rejected; irreversible decision requires owner                                                                                                                                                                     |
| 19        | `control-plane/tests/phone-agent.test.ts`         | unpaired device denied; banking and OTP packages blocked by name and by category; unapproved action not executed; every executed action has an audit entry                                                                                                                                                                                                                                                  |
| 20        | `control-plane/tests/workforce.test.ts`           | 61 roles load and validate; employee cannot edit its own scope or model policy; self-review rejected; Director cannot approve its own department's security fix; activation cap enforced; Stage 4.6 delegation tests still pass                                                                                                                                                                             |
| 21        | `control-plane/tests/security-division.test.ts`   | engagement without an authorised asset denied; production test without owner approval denied; finding without reproduction evidence rejected; implementer cannot verify its own fix; retest recorded; emergency stop halts the engagement                                                                                                                                                                   |
| 22        | `control-plane/tests/desktop-companion.test.ts`   | unpaired client denied; write tool needs approval; destructive tool needs approval and confirm; credential and banking windows blocked; desktop session has an emergency stop; action recording present                                                                                                                                                                                                     |
| behaviour | `control-plane/tests/no-refusal-contract.test.ts` | every block returns a reason code plus two alternatives; a legal task is never refused; `legal_boundary` cites the §2.4 boundary; "done" without an artifact is rejected                                                                                                                                                                                                                                    |
| contracts | `contracts/tests/agent-loop-contract.test.ts`     | action and tool-call envelopes validate; unknown fields rejected                                                                                                                                                                                                                                                                                                                                            |
| UI        | `tests/e2e/agent-run.spec.ts`                     | one instruction streams a step timeline; approval pause is visible and actionable; axe WCAG 2.2 AA; 390px no overflow                                                                                                                                                                                                                                                                                       |

Mocks are allowed only for the model worker and external platform or network calls, matching the
existing convention. Everything else uses real code paths.

## 5.2 Commands

```
npx tsc --noEmit
npm test
npm run build
npm run test:e2e:preview
```

Plus `python3 workers/airllm/test_worker.py` when the worker changes.

## 5.3 End-to-end acceptance — what "working" looks like

Owner message: _"Is hafte ke liye 3 posts banao — X aur Instagram — research ke saath, aur approve karne ke liye bhejo."_

1. The agent plans bounded steps and starts without further prompting.
2. Research fetches only allowlisted domains; every factual claim carries a source and timestamp.
3. Drafts match the brief's tone and contain no banned claim; each draft shows which brief version
   produced it.
4. Drafts land in the approval queue; nothing is published before approval.
5. After approval, publish attempts record platform post ids; quota and quiet hours respected.
6. Post metrics come back and are stored with source and window.
7. Kill the server mid-run, restart: the mission resumes without duplicate posts.
8. The audit log contains every step, tool call, approval, and redaction; no secret appears
   anywhere.

Support acceptance: an order-status question auto-answers only if allowlisted; a refund request
always escalates with a draft and a policy citation; an SLA breach raises an alert.

## 5.4 "Gets better every week" — measured, not claimed

- Fixed task suite (20–30 representative tasks) plus business KPIs: support first-response time,
  resolution time, publish success rate, content engagement, mission success rate, mean steps per
  mission.
- Before and after every applied improvement; report success rate, sample size, confidence, and
  regression count.
- An improvement counts only if the suite improves with no guardrail regression and the change is
  recorded in `change_applications`.
- Missing data is reported as **missing**, never as success.

## 5.5 Known limits to state honestly

- **A phone cannot run the operator.** iOS and Android suspend background work, and a PWA has no
  reliable background execution. The phone is the **control device**; the worker needs an
  always-on host — a small VPS, a home PC left on, or the owner's GPU box. Without that, "24/7
  work" really means "works while the host is on", and the plan must say so instead of pretending.
- **No GPU and no staged weights here.** Real inference is unproven until the owner provides
  compute and weights. AirLLM streams layers from disk and is slow for interactive use — Ollama is
  the recommended interactive brain.
- **Platform API reality.** X, YouTube, and Instagram all require app registration, OAuth, and
  review, and their free tiers are tightly rate-limited. Exact limits change often: read them at
  implementation time and store them as configuration, not as assumptions in code. Some paid tiers
  may be needed for the desired volume — an owner decision. It does not violate the "no paid AI
  API" rule, but it is still a cost.
- **Support automation is limited by platform terms.** Where DMs cannot be automated through an
  official API, the plan uses a manual paste-in channel instead of unofficial automation.
- **Docker-dependent tests skip** when the daemon is unavailable; a green run then does not prove
  container isolation.
- **Audit is append-only by convention**, not tamper-proof.
- **Content and voice quality depend on the local model**, not on this plan.

## 5.6 Production readiness gate (from the engineering-assurance mission)

Every release is labelled with one of four honest states, and the label needs evidence:

| Level                | Requires                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------- |
| Prototype            | runs locally, no guarantees                                                                   |
| Functional MVP       | core flow works, tests exist, no security review                                              |
| Production candidate | security review done, backups tested, rollback tested, monitoring live                        |
| Production ready     | all of the above plus load evidence, documented runbook, and an independent verification pass |

The gate is a checklist with evidence attached, not an opinion. A failed critical check blocks the
release unless the owner records an explicit, time-boxed exception in the audit log.

**Security assessment checklist (18 areas), each with evidence:** API keys · environment files ·
admin access · user data · forms · passwords · XSS · rate limiting · API checks · CORS · security
headers · debug mode · dependency updates · cleanup · file uploads · database security · git
secrets · full audit. No secret value appears in a log, report, commit, or document.

**No silent failure policy** — every failure follows the same eight steps: detect, record,
classify impact, find root cause, recover only within granted permissions, verify the recovery,
report to the owner, add regression coverage. Security, financial, permission, or data-loss
failures pause the operation and request approval. An unverified recovery is never reported as
success.
