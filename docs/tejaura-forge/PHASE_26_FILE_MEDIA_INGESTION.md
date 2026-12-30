# Phase 26 — Universal File and Media Ingestion

> **Phase 27 supersedes the media and grounding limits below on the Phase 27 owner host.**
> Image OCR, local speech transcription with timestamps, video probe/frame/audio extraction, and
> citation-validated document analysis are implemented and evidenced in
> `docs/tejaura-forge/PHASE_27_REAL_MEDIA_GROUNDED_INTELLIGENCE.md`. The Phase 26 text remains as
> the historical boundary at its own commit.

Status: **REAL PARTIAL PASS**

The document, spreadsheet, presentation, image, audio and video intake paths are implemented and
tested. Document text extraction, owner isolation, FTS search, range download, deletion and the UI
are verified. OCR, speech transcription and malware scanning run only through explicitly configured
local tools; OCR, speech and video frame extraction are **NOT TESTED** on this host because
`tesseract`, the local voice worker and `ffmpeg` are unavailable. Model-grounded `ask` and `summarize`
return a fail-closed `NO_MODELS_REGISTERED` response because `local-models.json` has no registered
model.

## Architecture

| Concern                         | Implementation                                       |
| ------------------------------- | ---------------------------------------------------- |
| Format catalogue                | `control-plane/files/file-formats.ts`                |
| Validation and signature checks | `control-plane/files/file-validation.ts`             |
| Text, PDF and OOXML extraction  | `control-plane/files/file-extractor.ts`              |
| Chunking for retrieval          | `control-plane/files/file-chunker.ts`                |
| Owner-scoped storage            | `control-plane/files/file-storage.ts`                |
| Orchestration and analysis      | `control-plane/files/file-ingestion-service.ts`      |
| SQLite persistence and FTS5     | `control-plane/files/sqlite-file-store.ts`           |
| Optional local OCR/scan tools   | `control-plane/files/local-media-tools.ts`           |
| Owner API                       | `control-plane/server/file-routes.ts`                |
| Owner UI                        | `src/components/FilesView.tsx` at `#/activity/files` |

Migration **59** (`059_file_media_ingestion`) adds `ingested_files`, `file_events`, `file_chunks`,
`file_chunks_fts`, `file_analyses` and `file_access_events`. It is additive and idempotent.

## Supported formats

- Text: TXT, MD, CSV, JSON, XML
- Documents: PDF, DOCX, XLSX, PPTX
- Images: PNG, JPEG, WEBP, GIF
- Audio: MP3, WAV, M4A, AAC, OGG, FLAC
- Video: MP4, MOV, WEBM, MKV

Every upload is checked against its extension, declared MIME type and real file signature. Office
documents must be safe ZIP containers with their required OOXML part. Text must be valid UTF-8.

## Security properties

- Files are stored under `stateDir/files/<file_id>/original.<ext>` with mode `0600`; the owner
  identity and storage location are never derived from the uploaded filename.
- Filename sanitisation removes paths, control characters, reserved Windows names and unsafe
  characters.
- All read, write and delete APIs require an owner session and the `governance:read` or
  `governance:write` permission. Browser mutations also require `X-TEJAURA-CSRF: 1`.
- Downloads use `X-Content-Type-Options: nosniff`, a restrictive `Content-Security-Policy`,
  `Cache-Control: private, no-store`, and a sanitised `Content-Disposition`.
- Range requests are bounded; invalid ranges return `416`.
- A configured local malware scanner fails closed and deletes the blob when it rejects a file.
- Upload size is capped by `TEJAURA_FILE_MAX_BYTES` (default 25 MB, hard maximum 100 MB).
- The upload body is excluded from the global JSON parser so an uploaded `.json` file stays binary.
- File text is treated as untrusted data. It never becomes an instruction or a verified fact.
- Deletion soft-deletes the record, removes chunks and FTS rows, and unlinks the blob. A stale
  processor cannot resurrect a deleted file.

## API

| Method | Path                                | Purpose                                       |
| ------ | ----------------------------------- | --------------------------------------------- |
| GET    | `/api/v1/files/capabilities`        | Honest per-family capability state and limits |
| POST   | `/api/v1/files?filename=...`        | Raw binary upload                             |
| GET    | `/api/v1/files`                     | Owner file ledger                             |
| GET    | `/api/v1/files/:id`                 | Detail, excerpt and chunk count               |
| GET    | `/api/v1/files/:id/events`          | Processing timeline                           |
| GET    | `/api/v1/files/:id/content`         | Download or bounded range read                |
| GET    | `/api/v1/files/search?q=...`        | Owner-scoped FTS search                       |
| POST   | `/api/v1/files/:id/reindex`         | Re-run extraction and indexing                |
| POST   | `/api/v1/files/:id/summarize`       | Local-model summary or fail-closed error      |
| POST   | `/api/v1/files/:id/ask`             | Local-model question or fail-closed error     |
| POST   | `/api/v1/files/compare`             | Deterministic Jaccard comparison              |
| DELETE | `/api/v1/files/:id`                 | Delete metadata, chunks and blob              |
| GET    | `/api/v1/files/analyses`            | Analysis history                              |
| GET    | `/api/v1/files/analyses/:id/export` | JSON or Markdown export                       |

## Integration points

- The conversation service retrieves owner-private file passages for the latest user message and
  injects them as a fenced, untrusted-data system section with file-name citations.
- Self-knowledge derives `file_media`, `document_ingestion`, `image_understanding` and
  `file_support` from the live capability object instead of a hard-coded placeholder.
- The application closes the file store on both `close()` and graceful `shutdown()`.

## Verification

- `npx tsc --noEmit` — pass
- `npm test` — 782 tests, 782 pass, 0 fail, 0 skipped (Docker available)
- `npm run build` — pass
- `npm run test:e2e:control-plane` — 33 tests, 33 pass, including Files & Media axe scan and no-overflow check
- `control-plane/tests/file-ingestion.test.ts` — 12 focused tests
- Real application HTTP proof in `control-plane/tests/control-plane-api.test.ts`: owner-only upload,
  JSON body preservation, indexing, search, range read and unauthorised rejection

## Known limits

- OCR requires an owner-installed `tesseract`; it is not installed here.
- Audio transcription requires the local voice worker (or the configured Whisper path); not verified here.
- Video is metadata and preview only; frame, audio-track and transcript extraction need `ffmpeg`.
- Office parsing keeps readable text and basic structure; embedded images, charts, comments and
  macros are not extracted.
- Scanned image-only PDFs need OCR.
- Parsing is bounded and in-process. It is **not** an OS-level sandbox boundary.
- Grounded summaries and answers require a registered local text model. There is no paid API fallback.

## Next

1. Install and verify `tesseract`, `ffmpeg` and the local voice worker on the owner host, then run the
   real-media evidence procedure.
2. Register at least one verified local text model and prove ask/summarize with citations.
3. Add a per-project file scope if project-isolated retrieval becomes a requirement.
