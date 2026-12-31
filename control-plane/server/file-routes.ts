import fs from "node:fs";
import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import express from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { authorizeRbac } from "../../core/rbac/index.ts";
import type { FileContextInput, FileIngestionService } from "../files/index.ts";
import { routeParam } from "./route-params.ts";

type Permission = Parameters<typeof authorizeRbac>[0]["permission"];

interface AuthedRequest extends Request {
  tejauraSession?: AuthenticatedSessionContext;
  tejauraCorrelationId?: string;
}

export interface FileRouteDependencies {
  app: Express;
  requireOwnerAuth: (permission: Permission) => RequestHandler;
  files: FileIngestionService;
  geminiAnalyzer?: (input: {
    owner_id: string;
    file_id: string;
    original_name: string;
    kind: "document" | "image" | "audio" | "video";
    mime_type: string;
    size_bytes: number;
    bytes: Buffer;
    extracted_text: string;
    instruction: string;
  }) => Promise<
    | { ok: true; output_text: string; model_id: string; runtime_type: string }
    | { ok: false; code: string; error: string; http_status: number }
  >;
}

function ownerContext(req: AuthedRequest): FileContextInput {
  const session = req.tejauraSession!;
  return {
    actor: {
      id: session.owner_id,
      type: "owner",
      trusted_autonomy_level: "L4",
      trusted_authenticated: true,
    },
    owner_id: session.owner_id,
    correlation_id: req.tejauraCorrelationId ?? "corr_files",
  };
}

function queryString(req: Request, key: string): string | null {
  const value = req.query[key];
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return null;
}

function sendFailure(
  res: Response,
  outcome: { code: string; error: string; http_status: number },
): void {
  res.status(outcome.http_status).json({ ok: false, code: outcome.code, error: outcome.error });
}

function parseLimit(value: string | null, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

function contentDisposition(filename: string, inline: boolean): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function registerFileRoutes(deps: FileRouteDependencies): void {
  const { app, requireOwnerAuth, files } = deps;
  const maxBytes = files.getLimits().max_file_bytes;

  app.get(
    "/api/v1/files/capabilities",
    requireOwnerAuth("governance:read"),
    (_req: Request, res: Response) => {
      res.json({ ok: true, data: files.getCapabilities() });
    },
  );

  app.get(
    "/api/v1/files",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = parseLimit(queryString(req, "limit"), 50, 200);
      res.json({ ok: true, data: files.list(ownerContext(req), limit) });
    },
  );

  app.post(
    "/api/v1/files",
    requireOwnerAuth("governance:write"),
    express.raw({ type: () => true, limit: maxBytes }),
    async (req: AuthedRequest, res: Response) => {
      const filename = queryString(req, "filename");
      if (!filename) {
        res
          .status(400)
          .json({
            ok: false,
            code: "FILENAME_REQUIRED",
            error: "filename query parameter is required.",
          });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(415).json({
          ok: false,
          code: "BINARY_BODY_REQUIRED",
          error: "Send the file as a binary request body, not JSON.",
        });
        return;
      }
      const outcome = await files.upload({
        owner_id: req.tejauraSession!.owner_id,
        filename,
        declared_mime: queryString(req, "mime") ?? req.headers["content-type"] ?? null,
        bytes: body,
        correlation_id: req.tejauraCorrelationId ?? "corr_files",
      });
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(outcome.data.duplicate ? 200 : 201).json({ ok: true, data: outcome.data });
    },
  );

  app.get(
    "/api/v1/files/analyses",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const limit = parseLimit(queryString(req, "limit"), 30, 100);
      res.json({ ok: true, data: files.listAnalyses(ownerContext(req), limit) });
    },
  );

  app.get(
    "/api/v1/files/analyses/:analysisId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const analysis = files.getAnalysis(ownerContext(req), routeParam(req.params.analysisId));
      if (!analysis) {
        res
          .status(404)
          .json({ ok: false, code: "ANALYSIS_NOT_FOUND", error: "Analysis was not found." });
        return;
      }
      res.json({ ok: true, data: analysis });
    },
  );

  app.get(
    "/api/v1/files/analyses/:analysisId/export",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const format = queryString(req, "format") === "md" ? "md" : "json";
      const outcome = files.exportAnalysis(
        ownerContext(req),
        routeParam(req.params.analysisId),
        format,
      );
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.setHeader("Content-Type", outcome.data.content_type);
      res.setHeader("Content-Disposition", contentDisposition(outcome.data.filename, false));
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(outcome.data.body);
    },
  );

  app.get(
    "/api/v1/files/search",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const query = queryString(req, "q")?.trim() ?? "";
      if (query.length < 2) {
        res
          .status(400)
          .json({
            ok: false,
            code: "QUERY_TOO_SHORT",
            error: "Search query needs at least 2 characters.",
          });
        return;
      }
      const limit = parseLimit(queryString(req, "limit"), 20, 50);
      res.json({ ok: true, data: files.search(ownerContext(req), query, limit) });
    },
  );

  app.get(
    "/api/v1/files/:fileId",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const detail = files.get(ownerContext(req), routeParam(req.params.fileId));
      if (!detail) {
        res.status(404).json({ ok: false, code: "FILE_NOT_FOUND", error: "File was not found." });
        return;
      }
      res.json({ ok: true, data: detail });
    },
  );

  app.get(
    "/api/v1/files/:fileId/events",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      const fileId = routeParam(req.params.fileId);
      if (!files.get(ctx, fileId)) {
        res.status(404).json({ ok: false, code: "FILE_NOT_FOUND", error: "File was not found." });
        return;
      }
      res.json({ ok: true, data: files.events(ctx, fileId) });
    },
  );

  app.get(
    "/api/v1/files/:fileId/content",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const ctx = ownerContext(req);
      const fileId = routeParam(req.params.fileId);
      const outcome = files.getDownload(ctx, fileId);
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      const { file, absolutePath } = outcome.data;
      const total = fs.statSync(absolutePath).size;
      let start = 0;
      let end = total - 1;
      const range = req.headers.range;
      if (typeof range === "string" && range.startsWith("bytes=")) {
        const [rangeStart, rangeEnd] = range.slice(6).split("-", 2);
        if (rangeStart === "" && rangeEnd) {
          const suffix = Number.parseInt(rangeEnd, 10);
          if (!Number.isFinite(suffix) || suffix <= 0) {
            res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
            return;
          }
          start = Math.max(total - suffix, 0);
        } else {
          const parsedStart = Number.parseInt(rangeStart ?? "", 10);
          const parsedEnd = Number.parseInt(rangeEnd ?? "", 10);
          if (!Number.isFinite(parsedStart) || parsedStart < 0 || parsedStart >= total) {
            res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
            return;
          }
          start = parsedStart;
          if (Number.isFinite(parsedEnd)) end = Math.min(parsedEnd, total - 1);
        }
        if (end < start) {
          res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
          return;
        }
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      }
      res.setHeader("Content-Type", file.detected_mime);
      res.setHeader("Content-Length", String(end - start + 1));
      res.setHeader(
        "Content-Disposition",
        contentDisposition(file.original_name, queryString(req, "inline") === "1"),
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; img-src 'self' data:; object-src 'none'; frame-ancestors 'self'",
      );
      res.setHeader("Cache-Control", "private, no-store");
      files.recordAccess(ctx, fileId, queryString(req, "inline") === "1" ? "preview" : "download");
      const stream = fs.createReadStream(absolutePath, { start, end });
      stream.on("error", () => {
        if (!res.headersSent)
          res.status(500).json({ ok: false, code: "FILE_READ_FAILED", error: "File read failed." });
        else res.destroy();
      });
      stream.pipe(res);
    },
  );

  app.get(
    "/api/v1/files/:fileId/passages",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const query = queryString(req, "q") ?? "";
      const limit = parseLimit(queryString(req, "limit"), 10, 50);
      const outcome = files.passages(
        ownerContext(req),
        routeParam(req.params.fileId),
        query,
        limit,
      );
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.json({ ok: true, data: outcome.data });
    },
  );

  app.get(
    "/api/v1/files/:fileId/frame",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      const outcome = files.getFrame(ownerContext(req), routeParam(req.params.fileId));
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      const total = fs.statSync(outcome.data.absolutePath).size;
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Content-Length", String(total));
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; img-src 'self' data:; object-src 'none'",
      );
      res.setHeader("Cache-Control", "private, no-store");
      const stream = fs.createReadStream(outcome.data.absolutePath);
      stream.on("error", () => {
        if (!res.headersSent)
          res
            .status(500)
            .json({ ok: false, code: "FRAME_READ_FAILED", error: "Frame read failed." });
        else res.destroy();
      });
      stream.pipe(res);
    },
  );

  app.post(
    "/api/v1/files/:fileId/summarize",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      const outcome = await files.summarize(ownerContext(req), routeParam(req.params.fileId));
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(201).json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    "/api/v1/files/:fileId/analyze",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!deps.geminiAnalyzer) {
        res.status(503).json({
          ok: false,
          code: "GEMINI_UNAVAILABLE",
          error: "Gemini multimodal analysis is not configured on this server.",
        });
        return;
      }
      const ctx = ownerContext(req);
      const fileId = routeParam(req.params.fileId);
      const dl = files.getDownload(ctx, fileId);
      if (!dl.ok) {
        sendFailure(res, dl);
        return;
      }
      const body =
        req.body && typeof req.body === "object" && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const instruction =
        typeof body.prompt === "string" && body.prompt.trim().length > 0
          ? body.prompt.trim().slice(0, 4000)
          : "Analyze this file thoroughly. Summarize key facts, visual or audio details, and anything notable or unreadable.";

      const passagesOutcome = files.passages(ctx, fileId, "", 20);
      const extractedText = passagesOutcome.ok
        ? passagesOutcome.data.map((p) => p.snippet).join("\n\n").slice(0, 24_000)
        : "";
      const bytes =
        dl.data.file.size_bytes <= 18 * 1024 * 1024
          ? fs.readFileSync(dl.data.absolutePath)
          : Buffer.alloc(0);

      const analyzed = await deps.geminiAnalyzer({
        owner_id: ctx.owner_id,
        file_id: fileId,
        original_name: dl.data.file.original_name,
        kind: dl.data.file.kind,
        mime_type: dl.data.file.detected_mime,
        size_bytes: dl.data.file.size_bytes,
        bytes,
        extracted_text: extractedText,
        instruction,
      });
      if (!analyzed.ok) {
        sendFailure(res, analyzed);
        return;
      }
      res.status(200).json({
        ok: true,
        data: {
          file_id: fileId,
          output: analyzed.output_text,
          model_id: analyzed.model_id,
          runtime_type: analyzed.runtime_type,
        },
      });
    },
  );

  app.post(
    "/api/v1/files/:fileId/ask",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      const body =
        req.body && typeof req.body === "object" && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const question = typeof body.question === "string" ? body.question : "";
      const outcome = await files.ask(ownerContext(req), routeParam(req.params.fileId), question);
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(201).json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    "/api/v1/files/:fileId/extract",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      const body =
        req.body && typeof req.body === "object" && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const fields = Array.isArray(body.fields)
        ? body.fields.filter((value): value is string => typeof value === "string")
        : [];
      const outcome = await files.extractStructured(
        ownerContext(req),
        routeParam(req.params.fileId),
        fields,
      );
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(201).json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    "/api/v1/files/compare",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      const body =
        req.body && typeof req.body === "object" && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      const fileIds = Array.isArray(body.file_ids)
        ? body.file_ids.filter((value): value is string => typeof value === "string")
        : [];
      const outcome = await files.compare(ownerContext(req), fileIds, {
        prompt: typeof body.prompt === "string" ? body.prompt : undefined,
        useModel: body.use_model === true,
      });
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(201).json({ ok: true, data: outcome.data });
    },
  );

  app.post(
    "/api/v1/files/:fileId/reindex",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const outcome = files.reindex(ownerContext(req), routeParam(req.params.fileId));
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.status(202).json({ ok: true, data: outcome.data });
    },
  );

  app.delete(
    "/api/v1/files/:fileId",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const outcome = files.delete(ownerContext(req), routeParam(req.params.fileId));
      if (!outcome.ok) {
        sendFailure(res, outcome);
        return;
      }
      res.json({ ok: true, data: outcome.data });
    },
  );

  const uploadErrorHandler = (
    error: unknown,
    _req: Request,
    res: Response,
    next: NextFunction,
  ): void => {
    if (!error) {
      next();
      return;
    }
    const code = (error as { code?: string }).code;
    if (code === "LIMIT_FILE_SIZE" || code === "entity.too.large") {
      res.status(413).json({
        ok: false,
        code: "FILE_TOO_LARGE",
        error: `File exceeds the ${maxBytes}-byte upload limit.`,
      });
      return;
    }
    if (code === "ERR_STREAM_DESTROYED") {
      next(error);
      return;
    }
    res
      .status(400)
      .json({ ok: false, code: "FILE_UPLOAD_FAILED", error: "File upload could not be read." });
  };
  app.use("/api/v1/files", uploadErrorHandler);
}
