# TEJAURA Central Verification & Quality Engine

## Existing Infrastructure
TEJAURA's deterministic release verification gate lives in `control-plane/assurance/` (migration `047_production_assurance`, routes under `/api/v1/assurance/*` with `/api/assurance/*` aliases).

## Deterministic Verification Status Model
All remediation, capability, and release verification checks use explicit non-optimistic statuses:
- `PENDING` — Not yet scheduled or run.
- `RUNNING` — Currently executing.
- `PASSED` — Executed command exited with code `0`, `passed > 0`, `failed: 0`, and recorded output evidence.
- `PASSED_WITH_FINDINGS` — Passed core assertions with documented non-blocking findings or caveats.
- `FAILED` — Executed check returned non-zero exit code or failed assertion.
- `BLOCKED` — Cannot execute due to environment/external dependency (e.g., missing Docker daemon, missing `.git`, missing Playwright browser revision `1260`/`1013`).
- `REQUIRES_OWNER_APPROVAL` — Sensitive operation gated on Human Owner (`L4`) approval (e.g., production deploy, paid budget > `$0`, merging branches, external publishing).

## Core Principles
1. **A file existing is not evidence.** Only executed results count.
2. **Independent review:** Quality, security, payments, and production evidence require a reviewer distinct from the producer.
3. **Fail closed:** Missing approvals, invalid schemas, unknown tools, or audit failures deny execution.
4. **Never downgrade `BLOCKED` or `SKIPPED` to `PASSED`.**
