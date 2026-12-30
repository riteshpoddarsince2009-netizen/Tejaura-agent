# Phase 27 — Real Media Engines and Grounded File Intelligence

Status: **VERIFIED OPERATIONAL on the Phase 27 owner host** for image OCR, local speech
transcription, video probe/frame/audio extraction, and cited local-model document analysis.
Production remains **NO-GO** and nothing was deployed.

This phase replaces the Phase 26 "not tested" media boundary with executable engines and a
citation contract. It does not claim visual understanding, trained embeddings, or cloud OCR.

## 1. What was actually verified

Evidence files:

- `docs/tejaura-forge/evidence/phase-27-grounded-documents.json`
- `docs/tejaura-forge/evidence/phase-27-media/phase-27-live-media-evidence.json`
- `docs/tejaura-forge/evidence/phase-27-media/video-frame.jpg`
- `docs/tejaura-forge/evidence/phase-27-media/video-audio.wav`
- `docs/tejaura-forge/evidence/phase-27-media/ocr-sample.png`
- `docs/tejaura-forge/evidence/phase-27-media/video-sample.mp4`
- `docs/tejaura-forge/evidence/phase-27-media/README.md` (hashes and provenance)

| Capability            | Result | Real observation                                                                                                                         |
| --------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Image OCR             | PASS   | Tesseract returned `TEJAURA PHASE 27 OCR EVIDENCE` from a generated PNG in 126 ms. The app indexed the same text as `[OCR (tesseract)]`. |
| Video probe           | PASS   | ffprobe returned H.264 960x540, 25 fps, 3.0 s, one audio stream.                                                                         |
| Video frame           | PASS   | ffmpeg produced a 9,673-byte JPEG at 1 s; the app stored it as `frame-0001.jpg`.                                                         |
| Video audio           | PASS   | ffmpeg produced a 96,334-byte 16 kHz mono WAV.                                                                                           |
| Speech transcription  | PASS   | whisper.cpp `tiny.en` transcribed the synthesized audio and returned `start_ms` / `end_ms` segments.                                     |
| Grounded ask          | PASS   | `qwen2.5:7b` answered budget `4200`, launch `2027-03-15`, separated the missing competitor, and cited `S1`.                              |
| Grounded summary      | PASS   | Summary contained the budget and a real file/chunk citation.                                                                             |
| Structured extraction | PASS   | Fields returned `owner`, `budget`, `launch_date`; `competitor` stayed `not_found` with citations.                                        |
| AI comparison         | PASS   | Two files produced one grounded analysis citing both `S1` and `S2`.                                                                      |
| Owner isolation       | PASS   | A second owner received `FILE_NOT_FOUND` for ask and passages.                                                                           |
| Local-only routing    | PASS   | All four model analyses selected `qwen2.5-7b-instruct` on `runtime_type: ollama`.                                                        |

Observed transcript from the synthetic fixture: `The 10-year-old launch is approved from March
15th.` This is a real `tiny.en` ASR error on the synthetic brand word. It is recorded, not
corrected by hand.

## 2. Engines and reproducible setup

The Phase 27 host was Debian 13 (trixie), x86_64. No paid API or downloaded credential was used.

```bash
sudo apt-get update
sudo apt-get install -y tesseract-ocr ffmpeg cmake build-essential python3
```

whisper.cpp was built from source, without changing the application dependency graph:

```bash
git clone https://github.com/ggml-org/whisper.cpp /tmp/whisper.cpp
cmake -S /tmp/whisper.cpp -B /tmp/whisper.cpp/build \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON
cmake --build /tmp/whisper.cpp/build --config Release --parallel "$(nproc)" --target whisper-cli

mkdir -p /tmp/whisper-models
curl -L --fail -o /tmp/whisper-models/ggml-tiny.en.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin
```

Models are not committed to the repository. Configure the runtime explicitly:

```bash
export TEJAURA_TESSERACT_PATH=/usr/bin/tesseract
export TEJAURA_FFMPEG_PATH=/usr/bin/ffmpeg
export TEJAURA_FFPROBE_PATH=/usr/bin/ffprobe
export TEJAURA_VOICE_WORKER_URL=http://127.0.0.1:8766
export TEJAURA_VOICE_WORKER_TOKEN='<owner-generated-worker-token>'
export TEJAURA_VOICE_TIMEOUT_MS=180000
export TEJAURA_WHISPER_BIN=/tmp/whisper.cpp/build/bin/whisper-cli
export TEJAURA_WHISPER_MODEL=/tmp/whisper-models/ggml-tiny.en.bin
export TEJAURA_WHISPER_LANGUAGE=en
export TEJAURA_OLLAMA_URL=http://127.0.0.1:11434
```

Run the real evidence procedures:

```bash
TEJAURA_WHISPER_BIN=/tmp/whisper.cpp/build/bin/whisper-cli \
TEJAURA_WHISPER_MODEL=/tmp/whisper-models/ggml-tiny.en.bin \
npx tsx scripts/phase27-live-media.ts

TEJAURA_WHISPER_BIN=/tmp/whisper.cpp/build/bin/whisper-cli \
TEJAURA_WHISPER_MODEL=/tmp/whisper-models/ggml-tiny.en.bin \
npx tsx scripts/phase27-grounded-docs.ts
```

Both scripts exit non-zero when a required check fails. They start the local voice worker on a
random localhost port and stop it in `finally`.

## 3. Grounded analysis contract

Migration **60** (`060_grounded_file_analyses`, additive and idempotent) adds
`citations_json` and `grounding_json` to `file_analyses`.

`FileIngestionService` now builds a labelled source block from real stored chunks:

```text
[S1] atlas-policy.txt — Document (chunk 0)
<actual chunk text>

[S2] atlas-appendix.txt — Document (chunk 0)
<actual chunk text>
```

The source block is capped at 8,000 characters so a small local context is not silently flooded.
PDF citations carry `page`, slides carry `page`, and all citations carry `section_label` and
`chunk_index`. Audio/video transcripts keep `[mm:ss.mmm - mm:ss.mmm]` prefixes when whisper.cpp
returns segments.

For `ask`, the local model must return:

```json
{
  "answer": "string",
  "supported": ["string"],
  "inferred": ["string"],
  "not_found": ["string"],
  "citation_ids": ["S1"]
}
```

Validation fails closed:

- malformed or missing JSON → one stricter retry, then `GROUNDING_JSON_INVALID`;
- a citation label not supplied in the source block → one stricter retry, then
  `MODEL_CITATION_INVALID`;
- supported or inferred facts without any citation → one stricter retry, then
  `GROUNDING_CITATIONS_MISSING`;
- summary or comparison output that cites nothing, or cites an unsupplied label, is stored as
  `failed` with `GROUNDING_CITATIONS_MISSING` or `MODEL_CITATION_INVALID`;
- a mixed runtime error → the analysis is stored as `unavailable`;
- a rejected model answer → the analysis is stored as `failed` with no citations.

A stored citation is a verified **source location**, not a human fact check. Model output remains
untrusted.

## 4. API and UI changes

| Method | Path                                         | Purpose                                                                    |
| ------ | -------------------------------------------- | -------------------------------------------------------------------------- |
| GET    | `/api/v1/files/:id/passages?q=...&limit=...` | Per-file FTS passages or the first chunks                                  |
| GET    | `/api/v1/files/:id/frame`                    | Owner-only extracted JPEG frame, `private, no-store`, restrictive CSP      |
| POST   | `/api/v1/files/:id/extract`                  | Structured JSON extraction with citations and `not_found`                  |
| POST   | `/api/v1/files/:id/ask`                      | Grounded answer with validated citation labels                             |
| POST   | `/api/v1/files/compare`                      | Deterministic comparison, or grounded AI comparison with `use_model: true` |

`FilesView` now shows source citations, supported/inferred/not-found categories, per-file passage
retrieval, structured extraction, AI comparison, and an extracted representative video frame.
Existing previews remain owner-only blob URLs.

Per-file passage search is scoped in SQL to the selected file, so another file's matching chunks
cannot crowd it out. AI comparison returns `FILE_NO_EXTRACTED_TEXT` when no selected file has
indexed text.

## 5. Security properties

- Every new route requires an owner session and `governance:read` or `governance:write`.
- Source text is fenced as untrusted data. A document instruction does not replace the owner's
  question; the live injection fixture returned the real maintenance window.
- Citation IDs must be a subset of the supplied labels. Unknown labels are rejected.
- Derived frames are written only inside the owner's file directory with a validated name and mode
  `0600`; traversal names are rejected.
- ffmpeg/ffprobe use `shell: false`, bounded timeouts, bounded stdout/stderr, and output caps
  (6 MB frame, 25 MB audio).
- Voice worker calls keep the existing `X-TEJAURA-Worker-Token` requirement and localhost/HTTPS URL
  guard. Whisper temporary outputs live in an app-private temporary directory.
- No raw file content, credential, or model key is written to evidence.

## 6. Verification

- `npx tsc --noEmit` — pass.
- `npx tsx --test control-plane/tests/file-ingestion.test.ts` — 15 focused tests pass.
- `python3 workers/voice/test_worker.py` — 8 tests pass.
- `python3 -m py_compile workers/voice/voice_protocol.py` — pass.
- `scripts/phase27-live-media.ts` — 8/8 checks, `VERIFIED OPERATIONAL`.
- `scripts/phase27-grounded-docs.ts` — 11/11 checks, `VERIFIED OPERATIONAL`.
- `npm run test:e2e:control-plane` — 34 tests pass, including the new citation/grounding panel
  browser test with no horizontal overflow and no serious WCAG A/AA violations.
- `npm run test:e2e:preview` — 110 tests pass.
- `npm test` — 785 tests, 785 pass, 0 fail, 0 skipped (Docker available).
- `npm run build` — pass.
- Exact environment and verification record:
  `docs/tejaura-forge/evidence/phase-27-verification.json`.

## 7. Honest limits

- OCR runs on images. Image-only/scanned PDFs are still not routed through per-page OCR.
- Video analysis is one representative frame + first 120 seconds of audio. There is no scene
  segmentation, object detection, OCR over frames, or visual question answering.
- Speech uses whisper.cpp `tiny.en` in this run. It is fast but misheard the synthetic brand word;
  no GPU or larger-model quality claim is made.
- No speaker diarization and no word-level alignment.
- The 7B text model runs on CPU. Latency is observed, not benchmark-grade.
- Citations prove that a passage was supplied and cited. They do not prove real-world truth or
  replace independent review.
- No cloud OCR, speech, or paid model is used or configured.
- Local model quality varies. The first `qwen2.5:7b` run emitted internal labels such as
  `S1_budget`; a stricter prompt produced readable facts but sometimes appends `(S1)` inside the
  sentence. The grounding contract still passed because the cited source was real.
- The owner host must keep the voice worker running. Without it audio/video transcription stays
  unavailable and the capability remains `IMPLEMENTED BUT NOT VERIFIED`.

## 8. Rollback

Migration 60 is additive. Revert the Phase 27 commit to remove code and routing; the two nullable
columns can remain without affecting earlier code. Derived frames can be deleted from
`<stateDir>/files/<file_id>/frame-0001.jpg`; no original blob is modified.

## 9. Next

1. Add image-only PDF page OCR with per-page citations.
2. Add the document-intelligence workflow to the Forge live workspace evidence feed.
3. Verify a larger local speech model and GPU path when owner hardware exists.
4. Add a citation inspector UI for page and chunk evidence.
