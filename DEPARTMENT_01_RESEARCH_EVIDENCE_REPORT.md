# DEPARTMENT 01 — RESEARCH EVIDENCE REPORT

**Research Mode:** `https_fetch_only` (outbound HTTPS works for owner-allowlisted explicit URLs; no autonomous keyword search discovery provider configured).

---

## 1. Live HTTPS Egress Verification

- **Direct Egress Probe:** `GET https://example.com/` returned HTTP `200`.
- **Gated Live Research Test:** `TEJAURA_LIVE_RESEARCH=1 npx tsx --test control-plane/tests/intelligence-dept-activation.test.ts` — live HTTPS egress test passed in `1161.048319ms`.
- **Safety Controls Verified (`control-plane/tests/intelligence-dept-activation.test.ts`):**
  - Domain allowlist enforced by `HttpEgressFetcher` (`allowedDomains`).
  - `localhost`, `.local`, `.internal`, and private IP literal SSRF targets blocked before egress.
  - RSS/Atom feed parsing verified.
  - Fails closed with `BLOCKED_RESEARCH_PROVIDER_NOT_CONFIGURED` when independent keyword search discovery is requested without a configured search provider.

---

## 2. Observed Evidence Records (`imission_c4ba93edb8`)

| Evidence ID | Agent | Source Type | Source URL | Title | Notes |
|---|---|---|---|---|---|
| `evd_82c63762-5322-4345-958f-c699bb8ece50` | `INT-005` (`market_research`) | `unverified` | `https://example.com/` | `Example Domain` | Live HTTPS fetch succeeded; honestly classified `unverified` with `missing_data_date_items: 1` (placeholder page, not cited as market demand proof). |
| `ev_1_5a3b56` | `INT-006` (`competitive_analysis`) | `primary_official` | `https://example.com/` | `Competitor profile: example.com` | Live HTTPS fetch succeeded via allowlisted `HttpEgressFetcher`. |
| `ev_1_a4b7d7` | `INT-003` (`business_intelligence`) | `internal_store` | `null` | `Internal TEJAURA Business, Billing, Metric & Revenue Store S` | Queried real internal SQLite stores; missing expenses kept `null` instead of `$0`. |

**Mission Evidence Summary (`imission_c4ba93edb8`):**
- `total_items`: `3`
- `verified_primary_or_internal`: `2`
- `secondary_or_owner`: `0`
- `unverified_or_anecdotal`: `1`
- `stale_items`: `0`
- `missing_data_date_items`: `1`
- `average_credibility`: `0.67`

---

## 3. Anti-Fabrication Verification

- **No fake competitors:** `INT-006` returns 0 rows (`NO_VERIFIED_PUBLIC_COMPETITORS`) when competitor URLs/evidence are omitted (`imission_ccc0f59edf` and unit tests).
- **No fake opportunities:** `INT-004` returns 0 candidates and zero synthetic scores when no candidate inputs or evidence are supplied (`imission_ccc0f59edf`, `imission_c4ba93edb8`, and unit tests).
- **No fake `$0` expenses:** `INT-003` returns `null` for `observed_expenses_usd`, `net_cash_flow_usd`, and `net_margin_pct` when no verified expense records exist.
- **No fabricated citations:** Zero external market statistics or third-party claims were invented.
