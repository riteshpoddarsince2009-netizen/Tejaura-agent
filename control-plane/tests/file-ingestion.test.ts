import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import express from "express";

import { AuditLogger, InMemoryAuditStorage } from "../../core/audit/index.ts";
import systemConfig from "../../core/configuration/system.json" with { type: "json" };
import { HardwareManager } from "../../intelligence/hardware/index.ts";
import { ModelLifecycleManager } from "../../intelligence/lifecycle/index.ts";
import localModelsBaseline from "../../intelligence/model-registry/local-models.json" with { type: "json" };
import { LocalModelRegistry } from "../../intelligence/model-registry/local-model-registry.ts";
import { ModelRouter } from "../../intelligence/router/index.ts";
import { RuntimeManager } from "../../intelligence/runtime/index.ts";
import { FileIngestionService, SqliteFileStore, type FileContextInput } from "../files/index.ts";
import { registerFileRoutes } from "../server/file-routes.ts";

const OWNER = "owner_files";
const OTHER = "owner_other";
const FIXTURES = path.join(process.cwd(), "control-plane/tests/fixtures/files");
const cleanups: Array<() => Promise<void> | void> = [];

after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

function ownerContext(ownerId = OWNER): FileContextInput {
  return {
    actor: {
      id: ownerId,
      type: "owner",
      trusted_autonomy_level: "L4",
      trusted_authenticated: true,
    },
    owner_id: ownerId,
    correlation_id: "corr_file_test",
  };
}

function makeRouter() {
  const registry = new LocalModelRegistry({
    ...(localModelsBaseline as Record<string, unknown>),
    models: [],
  } as never);
  const hardware = new HardwareManager([]);
  const runtime = new RuntimeManager({ trustedEndpoints: [] });
  const lifecycle = new ModelLifecycleManager({
    registry,
    hardware,
    runtime,
    options: { failureThreshold: 3 },
  });
  return new ModelRouter({ registry, hardware, lifecycle, runtime });
}

function makeService(
  options: {
    maxFileBytes?: number;
    ocrConfigured?: boolean;
    ocr?: ConstructorParameters<typeof FileIngestionService>[0]["ocr"];
    transcriptionConfigured?: boolean;
    transcribeAudio?: ConstructorParameters<typeof FileIngestionService>[0]["transcribeAudio"];
    malwareScannerConfigured?: boolean;
    malwareScanner?: ConstructorParameters<typeof FileIngestionService>[0]["malwareScanner"];
    router?: ModelRouter;
    videoToolsConfigured?: boolean;
    probeVideo?: ConstructorParameters<typeof FileIngestionService>[0]["probeVideo"];
    extractVideoFrame?: ConstructorParameters<typeof FileIngestionService>[0]["extractVideoFrame"];
    extractVideoAudio?: ConstructorParameters<typeof FileIngestionService>[0]["extractVideoAudio"];
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tejaura-file-ingest-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = () => new Date("2026-12-25T00:00:00.000Z");
  let seq = 0;
  const auditLogger = new AuditLogger({
    storage: new InMemoryAuditStorage(),
    clock,
    idGenerator: () => `evt_file_${++seq}`,
  });
  const store = new SqliteFileStore({ dbPath: path.join(dir, "files.db") });
  const service = new FileIngestionService({
    store,
    storageRoot: path.join(dir, "storage"),
    auditLogger,
    router: options.router ?? makeRouter(),
    systemConfig,
    environment: "local",
    clock,
    maxFileBytes: options.maxFileBytes ?? 25 * 1024 * 1024,
    ocrConfigured: options.ocrConfigured,
    ocr: options.ocr,
    transcriptionConfigured: options.transcriptionConfigured,
    transcribeAudio: options.transcribeAudio,
    malwareScannerConfigured: options.malwareScannerConfigured,
    malwareScanner: options.malwareScanner,
    videoToolsConfigured: options.videoToolsConfigured,
    probeVideo: options.probeVideo,
    extractVideoFrame: options.extractVideoFrame,
    extractVideoAudio: options.extractVideoAudio,
  });
  cleanups.push(() => service.close());
  return { service, store, dir };
}

function fixtureRouter(output: string): ModelRouter {
  return {
    routeAndInfer: async () => ({
      ok: true,
      response: { ok: true, output_text: output },
      routing: { selected_model: { model_id: "fixture-local", runtime_type: "ollama" } },
    }),
  } as unknown as ModelRouter;
}

async function uploadFixture(
  service: FileIngestionService,
  extension: string,
  filename = `sample.${extension}`,
) {
  return service.upload({
    owner_id: OWNER,
    filename,
    declared_mime: null,
    bytes: fs.readFileSync(path.join(FIXTURES, `sample.${extension}`)),
    correlation_id: "corr_fixture",
  });
}

async function waitUntilTerminal(service: FileIngestionService, fileId: string) {
  await service.waitForIdle();
  return service.get(ownerContext(), fileId);
}

describe("Phase 26 — universal file and media ingestion", () => {
  it("ingests text, PDF and OOXML files with real extracted text", async () => {
    const { service } = makeService();
    for (const extension of ["txt", "md", "csv", "json", "xml", "pdf", "docx", "xlsx", "pptx"]) {
      const uploaded = await uploadFixture(service, extension);
      assert.equal(uploaded.ok, true, `${extension} upload: ${uploaded.ok ? "" : uploaded.error}`);
      if (!uploaded.ok) continue;
      const detail = await waitUntilTerminal(service, uploaded.data.file.file_id);
      assert.ok(detail, `${extension} detail`);
      assert.equal(detail.status, "ready", `${extension} status`);
      assert.equal(detail.stage, "indexed");
      assert.ok((detail.text_chars ?? 0) > 0, `${extension} must extract text`);
      assert.ok(detail.source_count > 0, `${extension} must be chunked`);
      assert.equal(detail.error_code, null);
    }
  });

  it("extracts the real PDF text and its page metadata", async () => {
    const { service } = makeService();
    const uploaded = await uploadFixture(service, "pdf");
    assert.equal(uploaded.ok, true);
    if (!uploaded.ok) return;
    const detail = await waitUntilTerminal(service, uploaded.data.file.file_id);
    assert.ok(detail);
    assert.match(detail.text_excerpt, /TEJAURA PDF fixture Phase 26/);
    assert.equal(detail.metadata.page_count, 1);
  });

  it("stores image, audio and video metadata without inventing content extraction", async () => {
    const { service } = makeService();
    for (const extension of [
      "png",
      "jpg",
      "webp",
      "gif",
      "mp3",
      "wav",
      "aac",
      "ogg",
      "flac",
      "mp4",
      "mov",
      "m4a",
      "webm",
      "mkv",
    ]) {
      const uploaded = await uploadFixture(service, extension);
      assert.equal(uploaded.ok, true, `${extension} upload: ${uploaded.ok ? "" : uploaded.error}`);
      if (!uploaded.ok) continue;
      const detail = await waitUntilTerminal(service, uploaded.data.file.file_id);
      assert.ok(detail);
      assert.equal(
        detail.status,
        "partial",
        `${extension} must be honest about missing extraction`,
      );
      assert.equal(detail.text_chars, 0);
      assert.ok(typeof detail.detected_mime === "string" && detail.detected_mime.length > 0);
      assert.ok(detail.metadata && typeof detail.metadata === "object");
    }
  });

  it("runs configured local OCR and transcription adapters and indexes their text", async () => {
    const { service } = makeService({
      ocrConfigured: true,
      ocr: async () => ({
        text: "Detected label: OWASP verification evidence",
        engine: "fixture-ocr",
      }),
      transcriptionConfigured: true,
      transcribeAudio: async () => ({
        text: "Owner recorded the phase twenty six acceptance call.",
        engine: "fixture-stt",
      }),
    });
    const image = await uploadFixture(service, "png");
    assert.equal(image.ok, true);
    if (!image.ok) return;
    const imageDetail = await waitUntilTerminal(service, image.data.file.file_id);
    assert.match(imageDetail?.text_excerpt ?? "", /OWASP verification evidence/);
    assert.ok((imageDetail?.source_count ?? 0) > 0);

    const audio = await uploadFixture(service, "wav");
    assert.equal(audio.ok, true);
    if (!audio.ok) return;
    const audioDetail = await waitUntilTerminal(service, audio.data.file.file_id);
    assert.match(audioDetail?.text_excerpt ?? "", /phase twenty six acceptance call/);
    assert.ok((audioDetail?.source_count ?? 0) > 0);
  });

  it("fails closed and removes the blob when the local malware scanner rejects a file", async () => {
    const { service, dir } = makeService({
      malwareScannerConfigured: true,
      malwareScanner: async () => ({
        clean: false,
        status: "malware_detected",
        engine: "fixture-scan",
      }),
    });
    const uploaded = await uploadFixture(service, "txt");
    assert.equal(uploaded.ok, true);
    if (!uploaded.ok) return;
    await service.waitForIdle();
    const detail = service.get(ownerContext(), uploaded.data.file.file_id);
    assert.equal(detail?.status, "failed");
    assert.equal(detail?.error_code, "MALWARE_DETECTED");
    assert.equal(detail?.malware_scan_status, "malware_detected");
    const stored = path.join(dir, "storage", uploaded.data.file.storage_rel_path);
    assert.equal(fs.existsSync(stored), false);
    assert.equal(service.getDownload(ownerContext(), uploaded.data.file.file_id).ok, false);
  });

  it("rejects unsupported, oversized, mismatched and non-UTF8 files", async () => {
    const { service } = makeService({ maxFileBytes: 4096 });
    const unsupported = await service.upload({
      owner_id: OWNER,
      filename: "malware.exe",
      declared_mime: "application/octet-stream",
      bytes: Buffer.from("MZ not a supported format"),
      correlation_id: "corr_reject",
    });
    assert.equal(unsupported.ok, false);
    if (!unsupported.ok) assert.equal(unsupported.code, "FORMAT_UNSUPPORTED");

    const oversized = await service.upload({
      owner_id: OWNER,
      filename: "large.txt",
      declared_mime: "text/plain",
      bytes: Buffer.alloc(5000, 0x61),
      correlation_id: "corr_reject",
    });
    assert.equal(oversized.ok, false);
    if (!oversized.ok) assert.equal(oversized.code, "FILE_TOO_LARGE");

    const mismatch = await service.upload({
      owner_id: OWNER,
      filename: "sample.pdf",
      declared_mime: "image/png",
      bytes: fs.readFileSync(path.join(FIXTURES, "sample.pdf")),
      correlation_id: "corr_reject",
    });
    assert.equal(mismatch.ok, false);
    if (!mismatch.ok) assert.equal(mismatch.code, "MIME_TYPE_MISMATCH");

    const invalidText = await service.upload({
      owner_id: OWNER,
      filename: "invalid.txt",
      declared_mime: "text/plain",
      bytes: Buffer.from([0xff, 0xfe, 0xff]),
      correlation_id: "corr_reject",
    });
    assert.equal(invalidText.ok, false);
    if (!invalidText.ok) assert.equal(invalidText.code, "FILE_SIGNATURE_MISMATCH");
  });

  it("sanitizes traversal filenames and isolates files by owner", async () => {
    const { service } = makeService();
    const uploaded = await service.upload({
      owner_id: OWNER,
      filename: "../../secret/project notes.txt",
      declared_mime: "text/plain",
      bytes: Buffer.from("Owner private ingestion note."),
      correlation_id: "corr_safe",
    });
    assert.equal(uploaded.ok, true);
    if (!uploaded.ok) return;
    await service.waitForIdle();
    assert.equal(uploaded.data.file.safe_name, "project notes.txt");
    assert.equal(service.get(ownerContext(OTHER), uploaded.data.file.file_id), null);
    assert.equal(service.list(ownerContext(OTHER)).length, 0);
    assert.equal(service.getDownload(ownerContext(OTHER), uploaded.data.file.file_id).ok, false);
    assert.equal(service.delete(ownerContext(OTHER), uploaded.data.file.file_id).ok, false);
  });

  it("processes concurrent uploads independently", async () => {
    const { service } = makeService();
    const uploads = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        service.upload({
          owner_id: OWNER,
          filename: `concurrent-${index}.txt`,
          declared_mime: "text/plain",
          bytes: Buffer.from(`Concurrent ingestion document ${index}.`, "utf8"),
          correlation_id: `corr_concurrent_${index}`,
        }),
      ),
    );
    await service.waitForIdle();
    const ids = new Set<string>();
    for (const [index, uploaded] of uploads.entries()) {
      assert.equal(uploaded.ok, true);
      if (!uploaded.ok) continue;
      ids.add(uploaded.data.file.file_id);
      const detail = service.get(ownerContext(), uploaded.data.file.file_id);
      assert.equal(detail?.status, "ready");
      assert.match(
        detail?.text_excerpt ?? "",
        new RegExp(`Concurrent ingestion document ${index}`),
      );
    }
    assert.equal(ids.size, 6);
  });

  it("recovers an interrupted processing record after a service restart", async () => {
    const { service, store, dir } = makeService();
    const uploaded = await uploadFixture(service, "txt");
    assert.equal(uploaded.ok, true);
    if (!uploaded.ok) return;
    await service.waitForIdle();
    store.updateFile(
      uploaded.data.file.file_id,
      OWNER,
      { status: "processing", stage: "content_extracted", processed_at: null },
      "2026-12-25T00:00:01.000Z",
    );
    service.close();

    const recoveredStore = new SqliteFileStore({ dbPath: path.join(dir, "files.db") });
    const auditLogger = new AuditLogger({
      storage: new InMemoryAuditStorage(),
      clock: () => new Date("2026-12-25T00:00:02.000Z"),
      idGenerator: () => `evt_recovered_${crypto.randomUUID()}`,
    });
    const recovered = new FileIngestionService({
      store: recoveredStore,
      storageRoot: path.join(dir, "storage"),
      auditLogger,
      router: makeRouter(),
      systemConfig,
      environment: "local",
      clock: () => new Date("2026-12-25T00:00:02.000Z"),
    });
    cleanups.push(() => recovered.close());
    await recovered.waitForIdle();
    const detail = recovered.get(ownerContext(), uploaded.data.file.file_id);
    assert.equal(detail?.status, "ready");
    assert.match(detail?.text_excerpt ?? "", /TEJAURA text fixture/);
  });

  it("deduplicates identical uploads, indexes text and deletes content and chunks", async () => {
    const { service } = makeService();
    const first = await uploadFixture(service, "txt");
    assert.equal(first.ok, true);
    if (!first.ok) return;
    await service.waitForIdle();

    const second = await uploadFixture(service, "txt");
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.data.duplicate, true);
    assert.equal(second.data.file.file_id, first.data.file.file_id);

    const results = service.search(ownerContext(), "ingestion", 10);
    assert.equal(results.length, 1);
    assert.equal(results[0]!.file_id, first.data.file.file_id);
    assert.equal(service.search(ownerContext(OTHER), "ingestion", 10).length, 0);

    const asked = await service.ask(ownerContext(), first.data.file.file_id, "What works?");
    assert.equal(asked.ok, false);
    if (!asked.ok) assert.equal(asked.code, "NO_MODELS_REGISTERED");
    assert.equal(service.get(ownerContext(), first.data.file.file_id)?.status, "ready");

    const events = service.events(ownerContext(), first.data.file.file_id);
    assert.ok(events.some((event) => event.stage === "uploaded"));
    assert.ok(events.some((event) => event.stage === "indexed"));

    const deleted = service.delete(ownerContext(), first.data.file.file_id);
    assert.equal(deleted.ok, true);
    assert.equal(service.get(ownerContext(), first.data.file.file_id), null);
    assert.equal(service.search(ownerContext(), "ingestion", 10).length, 0);
    assert.equal(service.getDownload(ownerContext(), first.data.file.file_id).ok, false);
  });

  it("compares two files deterministically without a model", async () => {
    const { service } = makeService();
    const first = await uploadFixture(service, "txt");
    const second = await uploadFixture(service, "md");
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    await service.waitForIdle();
    const compared = await service.compare(
      ownerContext(),
      [first.data.file.file_id, second.data.file.file_id],
      {},
    );
    assert.equal(compared.ok, true);
    if (!compared.ok) return;
    assert.equal(compared.data.files.length, 2);
    assert.ok(Array.isArray(compared.data.similarity));
    assert.equal(typeof compared.data.similarity[0]?.jaccard, "number");
    assert.ok(Array.isArray(compared.data.common_terms));
    assert.equal(compared.data.analysis, null);
  });

  it("returns cited grounded answers and rejects invented citation labels", async () => {
    const valid =
      '{"answer":"Local file ingestion works.","supported":["Local file ingestion works"],' +
      '"inferred":[],"not_found":["budget"],"citation_ids":["S1"]}';
    const validService = makeService({ router: fixtureRouter(valid) }).service;
    const uploaded = await uploadFixture(validService, "txt");
    assert.equal(uploaded.ok, true);
    if (!uploaded.ok) return;
    await validService.waitForIdle();
    const asked = await validService.ask(
      ownerContext(),
      uploaded.data.file.file_id,
      "What works? Does it state a budget?",
    );
    assert.equal(asked.ok, true);
    if (!asked.ok) return;
    assert.match(asked.data.output, /Answer:/);
    assert.match(asked.data.output, /Not found:/);
    assert.equal(asked.data.citations.length, 1);
    assert.equal(asked.data.citations[0]!.citation_id, "S1");
    assert.equal(asked.data.citations[0]!.section_label, "Document");
    assert.deepEqual(asked.data.grounding.not_found, ["budget"]);
    const stored = validService.getAnalysis(ownerContext(), asked.data.analysis_id);
    assert.deepEqual(stored?.citations, asked.data.citations);

    const invented =
      '{"answer":"Guessed.","supported":["Guessed"],"inferred":[],"not_found":[],"citation_ids":["S99"]}';
    const invalidService = makeService({ router: fixtureRouter(invented) }).service;
    const second = await uploadFixture(invalidService, "txt");
    assert.equal(second.ok, true);
    if (!second.ok) return;
    await invalidService.waitForIdle();
    const rejected = await invalidService.ask(
      ownerContext(),
      second.data.file.file_id,
      "What works?",
    );
    assert.equal(rejected.ok, false);
    if (!rejected.ok) assert.equal(rejected.code, "MODEL_CITATION_INVALID");
    const failed = invalidService.listAnalyses(ownerContext(), 5)[0];
    assert.equal(failed?.status, "failed");
    assert.equal(failed?.citations.length, 0);

    const uncited =
      '{"answer":"Budget is 4200.","supported":["Budget is 4200"],"inferred":[],"not_found":[],"citation_ids":[]}';
    const uncitedService = makeService({ router: fixtureRouter(uncited) }).service;
    const third = await uploadFixture(uncitedService, "txt");
    assert.equal(third.ok, true);
    if (!third.ok) return;
    await uncitedService.waitForIdle();
    const uncitedResult = await uncitedService.ask(
      ownerContext(),
      third.data.file.file_id,
      "What works?",
    );
    assert.equal(uncitedResult.ok, false);
    if (!uncitedResult.ok) assert.equal(uncitedResult.code, "GROUNDING_CITATIONS_MISSING");
  });

  it("extracts structured fields and summaries with stored passage citations", async () => {
    const extraction = makeService({
      router: fixtureRouter('{"owner":"Rina Patel","budget":null}'),
    }).service;
    const uploaded = await uploadFixture(extraction, "txt");
    assert.equal(uploaded.ok, true);
    if (!uploaded.ok) return;
    await extraction.waitForIdle();
    const extracted = await extraction.extractStructured(
      ownerContext(),
      uploaded.data.file.file_id,
      ["owner", "budget"],
    );
    assert.equal(extracted.ok, true);
    if (!extracted.ok) return;
    assert.ok(extracted.data.analysis.citations.length > 0);
    assert.ok(
      extracted.data.analysis.grounding.supported.some((entry) => entry.includes("Rina Patel")),
    );
    assert.deepEqual(extracted.data.analysis.grounding.not_found, ["budget"]);

    const summary = makeService({
      router: fixtureRouter("The fixture says local ingestion works. [S1]"),
    }).service;
    const summaryFile = await uploadFixture(summary, "txt");
    assert.equal(summaryFile.ok, true);
    if (!summaryFile.ok) return;
    await summary.waitForIdle();
    const summarized = await summary.summarize(ownerContext(), summaryFile.data.file.file_id);
    assert.equal(summarized.ok, true);
    if (!summarized.ok) return;
    assert.ok(summarized.data.citations.length > 0);
    assert.match(summarized.data.output, /Citations:/);
    const other = await uploadFixture(summary, "txt");
    assert.equal(other.ok, true);
    await summary.waitForIdle();
    const passages = summary.passages(ownerContext(), summaryFile.data.file.file_id, "TEJAURA", 5);
    assert.equal(passages.ok, true);
    if (passages.ok) {
      assert.ok(passages.data.length > 0);
      assert.equal(passages.data[0]!.section_label, "Document");
      assert.ok(
        passages.data.every((passage) => passage.file_id === summaryFile.data.file.file_id),
      );
    }

    const uncitedSummary = makeService({
      router: fixtureRouter("The fixture says local ingestion works without a source."),
    }).service;
    const uncitedFile = await uploadFixture(uncitedSummary, "txt");
    assert.equal(uncitedFile.ok, true);
    if (!uncitedFile.ok) return;
    await uncitedSummary.waitForIdle();
    const rejectedSummary = await uncitedSummary.summarize(
      ownerContext(),
      uncitedFile.data.file.file_id,
    );
    assert.equal(rejectedSummary.ok, false);
    if (!rejectedSummary.ok) assert.equal(rejectedSummary.code, "GROUNDING_CITATIONS_MISSING");
  });

  it("extracts a video frame and indexes a locally configured audio transcript", async () => {
    const { service } = makeService({
      videoToolsConfigured: true,
      transcriptionConfigured: true,
      transcribeAudio: async () => ({
        text: "Video audio says the launch is approved.",
        engine: "fixture-stt",
        segments: [{ start_ms: 0, end_ms: 2000, text: "Video audio says the launch is approved." }],
      }),
      probeVideo: async () => ({ format: { duration: "2.0" } }),
      extractVideoFrame: async () => ({
        bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
        mime_type: "image/jpeg",
        at_seconds: 1,
      }),
      extractVideoAudio: async () => Buffer.from("RIFFfixture"),
    });
    const uploaded = await uploadFixture(service, "mp4");
    assert.equal(uploaded.ok, true);
    if (!uploaded.ok) return;
    const detail = await waitUntilTerminal(service, uploaded.data.file.file_id);
    assert.equal(detail?.status, "partial");
    assert.match(
      detail?.text_excerpt ?? "",
      /\[00:00\.000 - 00:02\.000\] Video audio says the launch is approved/,
    );
    assert.equal(typeof detail?.metadata.frame_rel_path, "string");
    const frame = service.getFrame(ownerContext(), uploaded.data.file.file_id);
    assert.equal(frame.ok, true);
    if (frame.ok)
      assert.equal(fs.readFileSync(frame.data.absolutePath).subarray(0, 2).toString("hex"), "ffd8");
  });

  it("serves authenticated upload, list, range download, search and analysis routes", async () => {
    const { service } = makeService();
    const app = express();
    app.use(
      express.json({
        limit: "64kb",
        type: (req) =>
          req.method === "POST" &&
          (req as express.Request).originalUrl.split("?")[0] === "/api/v1/files"
            ? false
            : "application/json",
      }),
    );
    const requireOwnerAuth = () =>
      ((req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (req.headers["x-test-owner"] !== OWNER) {
          res.status(401).json({ ok: false, code: "UNAUTHENTICATED" });
          return;
        }
        (
          req as express.Request & {
            tejauraSession?: { owner_id: string };
            tejauraCorrelationId?: string;
          }
        ).tejauraSession = { owner_id: OWNER };
        (req as express.Request & { tejauraCorrelationId?: string }).tejauraCorrelationId =
          "corr_routes";
        next();
      }) as express.RequestHandler;
    registerFileRoutes({ app, requireOwnerAuth, files: service });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const headers = { "x-test-owner": OWNER };

    const denied = await fetch(`${base}/api/v1/files`);
    assert.equal(denied.status, 401);

    const bytes = fs.readFileSync(path.join(FIXTURES, "sample.txt"));
    const uploaded = await fetch(`${base}/api/v1/files?filename=route.txt`, {
      method: "POST",
      headers: { ...headers, "content-type": "text/plain" },
      body: bytes,
    });
    assert.equal(uploaded.status, 201);
    const uploadedBody = (await uploaded.json()) as { data: { file: { file_id: string } } };
    const fileId = uploadedBody.data.file.file_id;
    await service.waitForIdle();

    const list = await fetch(`${base}/api/v1/files`, { headers });
    assert.equal(list.status, 200);
    const listBody = (await list.json()) as { data: Array<{ file_id: string }> };
    assert.ok(listBody.data.some((file) => file.file_id === fileId));

    const jsonBytes = Buffer.from('{"mission":"phase26","bounded":true}', "utf8");
    const jsonUpload = await fetch(`${base}/api/v1/files?filename=route.json`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: jsonBytes,
    });
    assert.equal(jsonUpload.status, 201);
    await service.waitForIdle();
    const jsonBody = (await jsonUpload.json()) as { data: { file: { file_id: string } } };
    assert.match(
      service.get(ownerContext(), jsonBody.data.file.file_id)?.text_excerpt ?? "",
      /phase26/,
    );

    const search = await fetch(`${base}/api/v1/files/search?q=ingestion`, { headers });
    assert.equal(search.status, 200);
    assert.equal(((await search.json()) as { data: unknown[] }).data.length, 1);

    const range = await fetch(`${base}/api/v1/files/${fileId}/content`, {
      headers: { ...headers, range: "bytes=0-8" },
    });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get("content-range"), `bytes 0-8/${bytes.length}`);
    assert.equal(range.headers.get("x-content-type-options"), "nosniff");
    assert.match(range.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.equal((await range.text()).length, 9);

    const deniedPassages = await fetch(`${base}/api/v1/files/${fileId}/passages?q=ingestion`);
    assert.equal(deniedPassages.status, 401);
    const passages = await fetch(`${base}/api/v1/files/${fileId}/passages?q=ingestion`, {
      headers,
    });
    assert.equal(passages.status, 200);
    const passageBody = (await passages.json()) as {
      data: Array<{ file_id: string; section_label: string }>;
    };
    assert.ok(
      passageBody.data.some(
        (passage) => passage.file_id === fileId && passage.section_label === "Document",
      ),
    );

    const frame = await fetch(`${base}/api/v1/files/${fileId}/frame`, { headers });
    assert.equal(frame.status, 404);
    assert.equal(((await frame.json()) as { code: string }).code, "FRAME_NOT_FOUND");

    const ask = await fetch(`${base}/api/v1/files/${fileId}/ask`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ question: "What works?" }),
    });
    assert.equal(ask.status, 503);
    assert.equal(((await ask.json()) as { code: string }).code, "NO_MODELS_REGISTERED");

    const extract = await fetch(`${base}/api/v1/files/${fileId}/extract`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ fields: ["owner", "budget"] }),
    });
    assert.equal(extract.status, 503);
    assert.equal(((await extract.json()) as { code: string }).code, "NO_MODELS_REGISTERED");

    const deleted = await fetch(`${base}/api/v1/files/${fileId}`, { method: "DELETE", headers });
    assert.equal(deleted.status, 200);
  });
});
