# Data class guard

Status: implemented on 2026-12-20.

## Classes

| Class | Meaning                                                         | External provider |
| ----- | --------------------------------------------------------------- | ----------------- |
| A     | public                                                          | allowed           |
| B     | internal, non-personal                                          | allowed           |
| C     | customer, employee, legal, contact, or address data             | blocked           |
| D     | credentials, financial identifiers, government IDs, health data | blocked           |

Classes C and D never leave the host. The local model registry accepts all four
classes, subject to the existing privacy filter.

## Enforcement points

1. `core/privacy/data-class.ts` is the single classifier and allow-list.
2. `control-plane/connections/connection-types.ts` re-exports the same
   `DataClass` type, so connection policy and provider routing cannot drift.
3. `ProviderIntelligence.route()` skips external providers unless the request
   declares class A or B. A missing class is treated as unclassified and is
   not allowed to leave the host.
4. `ProviderIntelligence.invoke()` classifies message content when the caller
   does not declare a class. Emails, phone numbers, addresses, customer or
   transaction context become C; credentials, cards, bank/UPI data, and
   government IDs become D.
5. `invokeExternalDecision()` re-checks the class immediately before the HTTP
   call. This is defense in depth against a future routing change.
6. An allowed external call writes a `model.external_call.allowed` audit event
   with provider, model, and data class.

## API

`POST /api/providers/route` and `POST /api/providers/invoke` accept
`data_class` (`A`, `B`, `C`, or `D`). Invalid values return
`INVALID_DATA_CLASS`.

If `data_class` is omitted on invoke, the server classifies the message
content. If it is omitted on route, external providers are not considered
because there is no content to classify.

## What this does not cover

- Direct connector calls outside `ProviderIntelligence` are governed by
  `ConnectionService.resolveForCall`, which already blocks C/D for external
  model providers.
- Local model output can still contain sensitive data. The privacy filter
  applies to local inference as a separate control.
- Classification is deterministic and fail-closed, not a semantic model. A
  novel personal-data format can be missed. Do not use this as the only
  control for regulated data.
- External providers are still gated by owner approval, budget, and provider
  verification. This guard does not replace those controls.
