# DEPARTMENT 01 — LIVE TEST REPORT

**Release Gate Verdict:** `PARTIALLY OPERATIONAL`  
**Environment:** Sandbox Linux (`node v22.24.0`, SQLite experimental warning only, outbound HTTPS enabled, local Ollama `ECONNREFUSED`, Docker unavailable, `/ms-playwright/ffmpeg-1013` absent, no `.git`/`gh`).

---

## 1. Executed Build, Lint, Typecheck & Automated Suites

| Check | Command | Result | Observed Counts |
|---|---|---|---|
| Typecheck (frontend + backend) | `npm run typecheck:all` | `TESTED` (PASS) | `tsc --noEmit -p tsconfig.json` + `tsc --noEmit -p tsconfig.backend.json` — 0 errors |
| Lint | `npm run lint` (`lint_applet`) | `TESTED` (PASS) | `eslint .` — 0 errors, 18 pre-existing warnings (none in Department 01 new files) |
| Production Build | `npm run build` (`compile_applet`) | `TESTED` (PASS) | Clean build succeeded |
| Agents & Execution Tests | `npx tsx --test agents/tests/*.test.ts execution/tests/*.test.ts` | `TESTED` (PASS) | 80 tests, 10 suites, 72 pass, 0 fail, 8 skipped (Docker unavailable) |
| Control-Plane Tests (Batch 1: files 1–32) | `npx tsx --test ...` | `TESTED` (PASS) | 194 tests, 33 suites, 193 pass, 0 fail, 1 skipped |
| Control-Plane Tests (Batch 2: files 33–64) | `npx tsx --test ...` | `TESTED` (PASS) | 264 tests, 47 suites, 260 pass, 0 fail, 4 skipped |
| Control-Plane Tests (Batch 3: files 65–95) | `npx tsx --test ...` | `TESTED` (PASS) | 170 tests, 35 suites, 170 pass, 0 fail, 0 skipped |
| **Combined Node Test Suite (105 files)** | Sum of batches above | `TESTED` (PASS) | **708 tests, 695 pass, 0 fail, 13 skipped** *(run in batches because monolithic `npm test` exceeded the 360s command stream timeout after 75+ passing suites)* |
| Dept 01 Live Research Activation | `TEJAURA_LIVE_RESEARCH=1 npx tsx --test control-plane/tests/intelligence-dept-activation.test.ts` | `TESTED` (PASS) | **14 tests, 4 suites, 13 pass, 0 fail, 1 skipped** (`TEJAURA_LIVE_MODEL=1` skipped) |
| Control-Plane Playwright E2E (all 5 specs) | `npx playwright test -c playwright.control-plane.config.ts` | `TESTED` (PASS) | **39 / 39 pass (0 fail, 2.6m)** — includes `dashboard.spec.ts` (30), `intelligence-department.spec.ts` (1), `offline.spec.ts` (1), `organisation.spec.ts` (5), `personalization.spec.ts` (2), plus desktop & mobile WCAG AA axe scans |
| Prototype Playwright E2E (production preview) | `PLAYWRIGHT_PREVIEW=1 npx playwright test -c /tmp/pw-preview-nofmpeg.config.mjs` | `TESTED` (PASS) | **110 / 110 pass (0 fail, 0 skipped, 0 errors, 3.2m)** *(temp config set `video: "off"` solely because `/ms-playwright/ffmpeg-1013/ffmpeg-linux` is missing in sandbox; zero test assertions changed)* |
| Live Local Ollama Inference | `TEJAURA_LIVE_MODEL=1` | `NOT_TESTED` / `BLOCKED` | `http://127.0.0.1:11434/api/tags` returned `ECONNREFUSED` |

---

## 2. Executed End-to-End Mission Probes (Real SQLite + Service)

### Probe A — Deterministic Truthful Run (`imission_ccc0f59edf`)
- **Status:** `completed_with_warnings` | **Lifecycle:** `COMPLETED`
- **Confidence:** `0.43` (`low`) | **Duration:** `77ms`
- **Evidence Total:** `1` | **Conflicts:** `0` | **Escalations:** `1` | **Unknowns & Gaps:** `7`
- **Identity Compliant:** `true` | **Audit Events (across Probe A + B):** `4`
- **Wave 1 (Parallel, `concurrent_execution_verified: true`, wall `61ms` vs sum `77ms`):**
  - `INT-005` (`itask_f59edf_int-005_ca1b`) — confidence `0.15`, `48ms`
  - `INT-006` (`itask_f59edf_int-006_de0b`) — confidence `0.25`, `6ms`
  - `INT-003` (`itask_f59edf_int-003_ff0f`) — confidence `0.48`, `12ms`
  - `INT-004` (`itask_f59edf_int-004_3ab1`) — confidence `0.2`, `11ms`
- **Wave 2 (Parallel, `concurrent_execution_verified: true`, wall `12ms` vs sum `11ms`):**
  - `INT-002` (`itask_f59edf_int-002_d69f`) — confidence `0.65`, `8ms`
  - `INT-007` (`itask_f59edf_int-007_9ea9`) — confidence `0.84`, `3ms`
- **Validated SHA-256 Artifacts (6/6):**
  - `iart_d30819f630e9` (`3cffa16b...a2d441`)
  - `iart_b928eab3c6f7` (`c3d71707...20174`)
  - `iart_789dffb2b1a5` (`50f7265e...a2c11`)
  - `iart_3aa9a5343e43` (`e6f8d5d9...cd199`)
  - `iart_83a22e39d4f3` (`16a6eed2...77547`)
  - `iart_6a06a1fc9f09` (`94a5f1b1...668fd`)

### Probe B — Strict Model-Required Fail-Closed Run (`imission_c580336bd7`)
- **Configuration:** `require_model: true` (no local Ollama daemon)
- **Status:** `blocked` | **Lifecycle:** `BLOCKED`
- **Per-agent outcomes:**
  - `INT-002`, `INT-003`, `INT-005`, `INT-006`, `INT-007`: `BLOCKED_MODEL_UNAVAILABLE`
  - `INT-004`: `BLOCKED_NO_OPPORTUNITY_EVIDENCE`
- **Zero fake completions and zero paid API fallbacks occurred.**

### Probe C — Live HTTPS Egress Mission (`imission_c4ba93edb8`)
- **Configuration:** `free_first: true`, `budget_usd: 0`, `research_urls: ["https://example.com/"]`, `competitor_urls: ["https://example.com/"]`, `require_model: false`, `require_live_research: true`, `HttpEgressFetcher({ allowedDomains: ["example.com"] })`
- **Status:** `completed_with_warnings` | **Confidence:** `0.54` (`moderate`) | **Duration:** `141ms`
- **Evidence Summary:** `total_items: 3`, `verified_primary_or_internal: 2`, `secondary_or_owner: 0`, `unverified_or_anecdotal: 1`, `stale_items: 0`, `missing_data_date_items: 1`, `average_credibility: 0.67`
- **Unknowns & Gaps:** `6`
- **Wave 1 (Parallel, `concurrent_execution_verified: true`, wall `126ms` vs sum `249ms`):**
  - `INT-005` (`itask_93edb8_int-005_9639`) — `completed`, conf `0.2`, `114ms`, evidence `evd_82c63762-5322-4345-958f-c699bb8ece50` (`https://example.com/`, `unverified`)
  - `INT-006` (`itask_93edb8_int-006_ce54`) — `completed`, conf `0.78`, `119ms`, evidence `ev_1_5a3b56` (`https://example.com/`, `primary_official`)
  - `INT-003` (`itask_93edb8_int-003_8c0e`) — `completed`, conf `0.48`, `8ms`, evidence `ev_1_a4b7d7` (`internal_store`)
  - `INT-004` (`itask_93edb8_int-004_443f`) — `completed`, conf `0.2`, `8ms`, 0 evidence (no synthetic candidates)
- **Wave 2 (Parallel, `concurrent_execution_verified: true`, wall `11ms` vs sum `10ms`):**
  - `INT-002` (`itask_93edb8_int-002_7152`) — `completed`, conf `0.75`, `7ms`
  - `INT-007` (`itask_93edb8_int-007_25cb`) — `completed`, conf `0.84`, `3ms`
- **Validated SHA-256 Artifacts (6/6):**
  - `iart_31700014116b`: `c3d7170782dd82c87dc645d6760159a5cd5f78529c5dea5358cdadac3bc20174`
  - `iart_f7256ac6993a`: `50f7265e30e274c94243f8dcdbc9c87c3588645e80f37f196b68ba6c55aa2c11`
  - `iart_f3febfa495ac`: `f9c27c62cbec0c26bd13c2ce3d5bcf358479930eea213162aff54c8e649e6626`
  - `iart_ade08cabca02`: `c4ed4b1a721b2b32f163bb231d5c1ebf96ef022adbdc2be4787c11744229a12e`
  - `iart_a184dcaa1c16`: `7faa7e3102d185fe0022280966daf817f66ff5bf5ee3db872640bc66cd6d94af`
  - `iart_714553a14383`: `5bf0bdb1082369728dea167d213d5a6ba9e1bc705e1e1490785e932ba0b26fea`

---

## 3. E2E Defect Found & Fixed During Certification

1. **`tests/control-plane-e2e/intelligence-department.spec.ts` blank screen:** Broad route glob `**/api/**` matched Vite's own module path `/src/api/client.ts` and returned JSON instead of JS. Scoped interception to `(url) => url.pathname.startsWith("/api/")`.
2. **Stale mock overwrite after resume:** After `POST .../resume` returned a completed report, `IntelligenceDepartmentView.tsx` triggered `loadOverview(true)` which re-fetched `GET .../missions/imission_paused_e2e` and overwrote state with the static `PAUSED_REPORT`. Made the mock stateful (`missionResumed = true`) matching real SQLite behavior.
3. **Prior regressions fixed in Part 2:** `Composer.tsx` hidden `<input type="file">` missing `aria-label` (axe critical), `App.tsx` header `Pending` button `aria-label` mismatch (axe serious), `history.replaceState` breaking `goBack()` hash deep links, empty `initialAgents`/`initialProjects` blocking ledger fetches, and `aiStatus?.gemini.configured` null-safety.
