# TEJAURA Self-Knowledge and Identity Control

Status: **REAL PARTIAL PASS**. The registry, owner API, immutable verification
snapshots, mission-context injection, and owner UI are implemented and tested.
File/document ingestion is explicitly `NOT IMPLEMENTED`.

## Purpose

Self-knowledge is the runtime answer to four owner questions:

1. What is TEJAURA, who created it, and who governs it?
2. Which systems and capabilities actually exist, and with what evidence?
3. What are the current model, workforce, memory, tool, security, and autonomy states?
4. What can TEJAURA not do yet, so no agent presents a gap as a capability?

The API never promotes a file's existence into evidence. Component and capability
status is deterministic and carries implementation, verification, health, and
limitation fields. Runtime counts come from the existing stores, not from a
hand-maintained dashboard constant.

## Identity and constitution

`core/identity/IDENTITY.md` and `core/constitution/TEJAURA_CONSTITUTION.md` are
the repository source documents. At first boot the self-knowledge store imports
each file once as version 1 with a SHA-256 hash. Migration
`058_identity_and_self_knowledge` adds:

- `self_identity_documents` — active, draft, and superseded versions.
- `self_knowledge_snapshots` — immutable verification snapshots.

An amendment is two explicit owner steps:

1. `POST /api/v1/self-knowledge/:documentType/drafts` stores a draft with a
   required reason and content hash. It does not change active state.
2. `POST /api/v1/self-knowledge/:documentType/:version/activate` supersedes the
   prior active version, activates the draft, and audits the owner action.

Only a hash-bound, owner-activated version is read into mission context. An agent
has no write path.

## Component and capability truth

The service inspects real runtime objects:

- identity and constitution state, plus the snapshot count;
- policy action catalogue, approval service, audit logger, kill switch;
- mission compiler, CEO orchestrator, mission runtime, delegation engine, mission store;
- tool gateway and tool store;
- model capability registry and provider intelligence;
- hybrid memory and FTS rows;
- organisation registry, role catalogue, and workforce store;
- instinct, self-build, decision, trigger, evolution, improvement, workbench,
  assurance, phone, desktop, interop, and ECC services;
- the data-class guard and sandbox provider.

Status rules:

| Status                         | Meaning                                                  |
| ------------------------------ | -------------------------------------------------------- |
| `VERIFIED OPERATIONAL`         | Wired and covered by an executed test or runtime lookup. |
| `PARTIALLY OPERATIONAL`        | Real path exists with a named scope limit.               |
| `IMPLEMENTED BUT NOT VERIFIED` | Code exists but no executed evidence is recorded.        |
| `NOT IMPLEMENTED`              | No path exists.                                          |
| `BLOCKED`                      | A dependency or owner decision prevents use.             |

`file_media` and `document_ingestion` are `NOT IMPLEMENTED`. PDF, office document,
image/OCR, audio transcription, and video understanding are not represented as
working. Text, Markdown, JSON, and code are supported as uploaded workspace text.
Image vision also requires a registry model that declares an `image` input
modality and a verified profile; no such model is registered by default.

## Verification snapshots

`POST /api/v1/self-knowledge/verify` builds the overview, serializes it with
stable key order, hashes the JSON with SHA-256, and appends a snapshot. Snapshots
are never updated or deleted by the API. The return includes `snapshot_id` and
`snapshot_hash`.

A snapshot is a deterministic state record. It is not a substitute for tests,
a security audit, or a production sign-off.

## Mission context

`MissionCompiler` accepts an optional `selfKnowledgeContext` provider. The default
app wiring supplies `SelfKnowledgeService.controlContext()`. The compiler adds one
entry, `self_context_owner_identity`, before memory and lesson retrieval, and adds
the same entry to every delegated step's `context_entries`.

The block contains only:

- system name, creator, owner, environment, and active identity/constitution versions;
- owner authority, L3 cap, approval requirement, and paid-API prohibition;
- current model and capability truth;
- known limitations.

It is labelled `OWNER-CONTROLLED SYSTEM IDENTITY`. External or retrieved content
must not be mixed into this entry.

## Owner API

All routes require the authenticated owner; mutations also require
`X-TEJAURA-CSRF: 1`.

| Route                                                         | Purpose                                       |
| ------------------------------------------------------------- | --------------------------------------------- |
| `GET /api/v1/self-knowledge/overview`                         | Full self-knowledge overview.                 |
| `POST /api/v1/self-knowledge/verify`                          | Record and return a hashed snapshot.          |
| `GET /api/v1/self-knowledge/identity`                         | Identity version summaries and active record. |
| `GET /api/v1/self-knowledge/constitution`                     | Constitution version summaries.               |
| `GET /api/v1/self-knowledge/:documentType/active`             | Active summary plus full Markdown.            |
| `POST /api/v1/self-knowledge/:documentType/drafts`            | Create an owner draft.                        |
| `POST /api/v1/self-knowledge/:documentType/:version/activate` | Activate a draft.                             |

If an audit write fails, a mutation returns `AUDIT_WRITE_FAILED` instead of
reporting success. The persisted row is not rolled back because the audit sink is
outside the SQLite transaction; this is a known durability limit.

## Owner UI

Owner HQ → **Self-knowledge** (rendered by
`src/components/SelfKnowledgeView.tsx`) shows:

- overall status, identity version, department/role counts, verified models, memory;
- autonomy, tool, sandbox, policy, audit, and kill-switch state;
- architecture map with implementation, verification, health, interfaces, and limitations;
- capability matrix with honest gaps;
- file-support matrix (upload / extract / preview / analyze / export);
- owner amendment editor with separate save-draft and activate actions;
- recorded verification snapshots.

The UI uses the existing dark slate/indigo Owner HQ palette and accessible roles,
labels, and table headers.

## Verification

Executed on 2026-12-25:

| Command                                                                                               | Result                                                   |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `npx tsc --noEmit`                                                                                    | exit 0                                                   |
| `npm test`                                                                                            | 769 tests, 769 pass, 0 fail, 0 skipped                   |
| `npx tsx --test control-plane/tests/self-knowledge.test.ts control-plane/tests/m1-migrations.test.ts` | 6 tests, 6 pass                                          |
| `npx tsx --test control-plane/tests/ui-render.test.ts`                                                | 8 tests, 8 pass                                          |
| `npm run build`                                                                                       | exit 0                                                   |
| `npm run lint`                                                                                        | exit 0                                                   |
| `npx playwright test -c playwright.control-plane.config.ts`                                           | 32 tests, 32 pass                                        |
| `npm run test:e2e:preview`                                                                            | 110 tests, 110 pass                                      |
| `npm run verify:launch-readiness`                                                                     | `REAL PASS`, `qwen2.5:7b`, 4/4 steps, isolated container |

The integration test asserts owner-only reads, honest `NOT IMPLEMENTED` file
support, snapshot hash shape, draft immutability, owner activation, context
injection, and delegated-context propagation.

Two regressions found during full-suite verification were repaired:

- Delegation context validation rejected `scope` on mission context entries, so
  any retrieved memory or self-knowledge entry could fail a mission. The
  validator now allows `scope` only inside bounded `context_entries` and
  `context_snapshot.entries` containers.
- Two tests read host `TEJAURA_OLLAMA_URL` state. Their harnesses now pin
  `trustedEndpoints` so the no-model path is deterministic.

Evidence: `docs/tejaura-forge/evidence/phase-25-self-knowledge.json`.

## Known limits

- Document/PDF/office/image/OCR/audio/video ingestion and editing are not implemented.
- There is no file and media department or media capability.
- The audit event is written after the SQLite row; a failed audit write can leave a
  persisted draft or snapshot.
- The capability matrix is deterministic, not an independent scientific audit.
- The owner UI is a control and reading surface, not a document diff viewer.
- Live GPU model quality, a physical mobile HTTPS run, live payment-provider
  binding, and an independent security audit remain owner-dependent.
