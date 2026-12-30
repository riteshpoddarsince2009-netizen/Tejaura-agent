# Mission 0 — Live validation evidence

**Status:** `REAL PARTIAL PASS` overall.
**Execution status:** `REAL PASS` for the live mission lifecycle.
**Research step:** `REAL PARTIAL PASS` for evidence quality (real local model, synthetic sources only).
**Sandbox status:** `REAL SANDBOX PASS` for the separate container test.
**QA verdict:** `pass_with_findings` (`RESEARCH_SYNTHETIC_ONLY`).
**Run date:** 2026-12-20
**Mode:** `LIVE_TEST`
**Model:** `qwen2.5:1.5b` on Ollama `0.40.25`, CPU-only.

This is the current Mission 0 record for this workspace. The run used a real
local model, the real mission compiler, the real CEO orchestrator, the real
delegation engine, a real file write with read-back, and a real Docker sandbox
test.

---

## 1. Environment (measured, not assumed)

| Item          | Value                                              |
| ------------- | -------------------------------------------------- |
| OS            | Debian GNU/Linux 13 (trixie)                       |
| Kernel        | Linux 6.8.0-1055-gke x86_64                        |
| CPU           | AMD EPYC 9B14, 4 vCPU                              |
| RAM           | 15 GiB total; 12 GiB available                     |
| Disk          | 25 GiB volume on `/workspace`; 23 GiB free         |
| Node.js       | v24.22.2                                           |
| npm           | 12.2.2                                             |
| Python        | 3.13.15                                            |
| GPU           | None detected                                      |
| Ollama        | 0.40.25 installed and running at `127.0.0.1:11434` |
| Local model   | `qwen2.5:1.5b` (986 MB)                            |
| Docker        | 29.10.0; daemon started for this validation        |
| Sandbox image | `node:22-alpine`                                   |

Environment changes made to run this validation:

- Installed `zstd` because the official Ollama installer requires it.
- Installed Ollama from the official `https://ollama.com/install.sh` script.
- Pulled `qwen2.5:1.5b`.
- Started `dockerd` manually because systemd is not running in this container.
- Pulled `node:22-alpine`.
- Added the `openhands` user to the `docker` group so the full test suite could
  reach the Docker socket through `sg docker`.

---

## 2. Live mission command

```bash
TEJAURA_LIVE_OUTPUT_DIR=/workspace/tejaura-live-mission-run5 \
TEJAURA_LIVE_STATE_DIR=/workspace/tejaura-live-mission-run5/state \
TEJAURA_LIVE_EVIDENCE=/workspace/tejaura-live-mission-run5/evidence.json \
TEJAURA_LIVE_MODEL=qwen2.5:1.5b \
node --import tsx scripts/live-mission.ts
```

Result: `status: "REAL PARTIAL PASS"`, `execution_status: "REAL PASS"`,
`status_scope: "mission_execution_with_partial_capabilities"`.

---

## 3. Mission lifecycle result

| Step        | Agent         | Status                                               | Real execution evidence                                                                               |
| ----------- | ------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Research    | `research`    | succeeded (`REAL PARTIAL PASS` for evidence quality) | `real_local_model`, `qwen2.5:1.5b`; synthetic instruction only                                        |
| Analytics   | `analytics`   | succeeded                                            | `real_local_model`, `qwen2.5:1.5b`                                                                    |
| Deliverable | `engineering` | succeeded                                            | `real_local_tool`, `bounded_file_writer`, SHA-256 read-back verified                                  |
| QA          | `qa_reviewer` | succeeded                                            | Deterministic host review, verdict `pass_with_findings`; one medium `RESEARCH_SYNTHETIC_ONLY` finding |

The mission completed with `4/4` steps succeeded, `0` failed, and
`qa_verdict: "pass_with_findings"`. The overall status is partial because the
research step did not collect external evidence.

Mission id: `mission_a3cda971-f294-46ed-b939-51dc0b854412`.
Delegation project: `dproj_mission_mission_a3cda971-f294-46ed-b939-51dc0b854412`.

---

## 4. Data-class gate

The gate is present and was exercised during the run:

- `core/privacy/data-class.ts` classifies every model prompt as A/B/C/D.
- The research and analytics prompts were classified **C** because the synthetic
  owner instruction contained business/customer context.
- Both calls stayed on the local Ollama endpoint.
- Provenance recorded `provider_scope: "local"` and
  `external_transmission: false`.
- The gate blocks class D even for local endpoints, and blocks class C from
  external endpoints. Focused tests: `core/tests/data-class.test.ts` → 5/5 pass.

This is the fail-closed behavior required by Mission 0 §0.3. No external
provider was used or needed.

---

## 5. Deliverable and read-back

| Item               | Value                                                              |
| ------------------ | ------------------------------------------------------------------ |
| Path               | `/workspace/tejaura-live-mission-run5/project-plan.json`           |
| Repository copy    | `docs/tejaura-forge/evidence/mission-0-project-plan.json`          |
| Size               | 10,860 bytes                                                       |
| SHA-256            | `4ecee27d864dd0d4515dec62a31006cf45e9fb5980b5da1ed366afa723119887` |
| Read-back verified | yes                                                                |
| Parsed as JSON     | yes                                                                |

The file contains the research brief, the analytics comparison, the project
plan, limitations, and provenance for research, analysis, deliverable, and plan
generation.

---

## 6. Real Docker sandbox test

Separate command:

```bash
TEJAURA_LIVE_OUTPUT_DIR=/workspace/tejaura-live-sandbox-run5 \
sg docker -c 'TEJAURA_LIVE_OUTPUT_DIR=/workspace/tejaura-live-sandbox-run5 npx tsx scripts/live-sandbox-check.ts'
```

Result: `status: "REAL SANDBOX PASS"`.

| Item                | Value                                           |
| ------------------- | ----------------------------------------------- |
| Provider            | `isolated_container_v1`                         |
| Isolation           | `isolated_container`, `os_isolated: true`       |
| Image               | `node:22-alpine`                                |
| Network             | `none` (`kernel_network_none`)                  |
| User                | non-root UID 10001                              |
| Root filesystem     | read-only                                       |
| Capabilities        | dropped                                         |
| `no-new-privileges` | enabled                                         |
| Limits              | 256 MB memory, 0.5 CPU, 64 PIDs                 |
| Test                | `node --test` on `test.mjs`                     |
| Result              | exit code 0, 1 pass, 0 fail, `simulated: false` |

This proves the real container path works. It is a small arithmetic test, not
the repository's full test suite.

---

## 7. Test and build verification

```text
npx tsc --noEmit
  exit 0

npm run build
  exit 0

npx tsx --test core/tests/data-class.test.ts
  5 tests, 5 passed, 0 failed

npm run test:backup
  Backup/restore drill passed.

sg docker -c 'npm test'
  551 tests
  551 passed
  0 skipped
  0 failed
  106 suites
```

The Docker-dependent tests were previously skipped. With the daemon running and
`node:22-alpine` present, they all ran and passed.

---

## 8. What was real and what was not

Real:

- Local Ollama inference with `qwen2.5:1.5b`.
- Real mission compilation, delegation, queue processing, dependency ordering,
  QA gate, and CEO consolidation.
- Real file write and SHA-256 read-back.
- Real Docker container execution with network disabled and non-root isolation.
- Audit events for mission and delegation lifecycle.

Not real, or deliberately degraded:

- No external web research or paid AI API was used. The research step synthesized
  three fictional candidates from the synthetic owner instruction only.
  `external_collection_executed: false`.
- The analytics step compared synthetic candidates; it did not use market data,
  customer data, or external evidence.
- The QA step is deterministic host logic, not model-assisted. It returned
  `pass_with_findings` because research was synthetic-only, not because it
  verified factual accuracy.
- The sandbox test is separate from the mission. The mission deliverable is a
  document, so the mission did not run a code test.
- The model is a 1.5B CPU model. The generated plan is structurally valid but
  has quality limits.

---

## 9. Remaining gaps

- Research still needs an owner-approved local source or search connector if
  external evidence is required. This run proves the lifecycle, not market
  research quality.
- A larger local model is needed for reliable planning quality.
- The sandbox test should be attached to a code-delivery mission type, not run
  only as a separate check.
- Docker must be running and the sandbox image must be present before the
  sandbox check can pass.
- Audit storage remains append-only by convention, not tamper-proof.
- External OAuth, publishing, support inbox, Telegram, Discord, scanner, GPU
  model, Android APK, and Electron installer paths remain unverified.

---

## 10. Evidence files

- `docs/tejaura-forge/evidence/mission-0-live-validation.json`
- `docs/tejaura-forge/evidence/mission-0-project-plan.json`
- `docs/tejaura-forge/evidence/mission-0-sandbox.json`
