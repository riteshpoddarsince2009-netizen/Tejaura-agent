# Cross-Department Repository Context Intelligence

Status: implemented and verified on `integration/tejaura-ecosystem`.

## What changed

Repository context is no longer injected only for engineering tasks. The delegation
engine now selects a bounded, role-appropriate context profile before a task runs:

| Task action                                     | Profile             | Default files | Default characters | Query focus                                          |
| ----------------------------------------------- | ------------------- | ------------- | ------------------ | ---------------------------------------------------- |
| `agent:write_code`, `agent:test`                | `engineering`       | 8             | 12,000             | objective                                            |
| `agent:security_review`                         | `security`          | 6             | 10,000             | vulnerabilities, secrets, injection, authorization   |
| `agent:review`                                  | `quality_assurance` | 8             | 12,000             | tests, acceptance criteria, regression, verification |
| `agent:design`                                  | `design`            | 6             | 8,000              | UI components, layout, accessibility, styles         |
| Explicit `code_context: true` on another action | `explicit`          | 4             | 8,000              | objective                                            |

The profile name is carried in the package, the delegation envelope, the audit event,
and the task result metadata. The context remains fenced as untrusted repository text.

## Execution path

1. `DelegationEngine.buildTaskInput()` selects the profile from the task action.
2. The owner-root check still runs before any file is read.
3. `buildRepositoryContextPackage()` receives `profile`, `maxFiles`, and `maxChars`.
4. Sensitive content is rejected before injection. A blocked package records
   `repository_context_status.status = "blocked"` and does not reach the handler.
5. The handler result records:
   - status (`injected`, `skipped`, `unavailable`, or `blocked`);
   - profile;
   - evidence hash;
   - included paths;
   - prompt-injection flags.
6. QA review checks the injected context for suspicious instruction flags and unsafe
   DOM writes. Security review receives security-focused context instead of the
   engineering default.

## Files

- `agents/delegation-engine.ts`
- `agents/delegation-types.ts`
- `control-plane/context/repository-context-package.ts`
- `control-plane/missions/mission-compiler.ts`
- `control-plane/server/create-control-plane-app.ts`
- `control-plane/tests/repository-context-delegation.test.ts`

## Verification

Command:

```bash
npx tsx --test control-plane/tests/repository-context-delegation.test.ts
```

Result: 7 tests, 7 pass, 0 fail.

Covered cases:

- engineering context is built, screened, injected, and audited before sandbox execution;
- fenced context reaches model-assisted engineering planning;
- a builder result containing sensitive data is rejected;
- a repository root outside owner-approved roots is denied;
- security review receives the `security` profile and records injection flags;
- analytics does not receive code context without an explicit request;
- another department can opt in explicitly without widening the default policy.

## Honest limits

- Context retrieval is lexical and dependency-aware, not a symbol graph or trained
  semantic index.
- Design receives repository context only when the mission compiler marks the design
  step with `code_context: true`.
- Non-code roles still receive no repository context unless they opt in explicitly.
- The benchmark uses synthetic repositories. It measures workflow and patch compliance,
  not production code quality.

## Security properties

- Only owner-approved roots are readable.
- Secret-like and personal data blocks injection.
- Context is wrapped as untrusted data with instruction-override flags.
- The audit log records profile, hash, included files, and outcome.
- No paid API or external transmission is used.
