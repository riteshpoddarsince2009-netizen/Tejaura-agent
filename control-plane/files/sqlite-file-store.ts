import { DatabaseSync } from "node:sqlite";

import { applyStage3Migrations } from "../db/migrations.ts";
import type {
  FileAnalysisRecord,
  FileChunkRecord,
  FileEventRecord,
  FileSourceReference,
  IngestedFileDetail,
  IngestedFileRecord,
} from "./file-types.ts";

interface FileRow {
  file_id: string;
  owner_id: string;
  original_name: string;
  safe_name: string;
  extension: string;
  format: string;
  kind: IngestedFileRecord["kind"];
  declared_mime: string | null;
  detected_mime: string;
  size_bytes: number;
  sha256: string;
  storage_rel_path: string;
  status: IngestedFileRecord["status"];
  stage: IngestedFileRecord["stage"];
  error_code: string | null;
  error_message: string | null;
  metadata_json: string;
  text_content: string;
  text_chars: number;
  text_truncated: number;
  summary: string | null;
  malware_scan_status: string;
  created_at: string;
  updated_at: string;
  processed_at: string | null;
  deleted_at: string | null;
}

interface EventRow {
  event_id: string;
  file_id: string;
  owner_id: string;
  stage: FileEventRecord["stage"];
  status: FileEventRecord["status"];
  code: string | null;
  message: string | null;
  detail_json: string;
  created_at: string;
}

interface AnalysisRow {
  analysis_id: string;
  owner_id: string;
  kind: FileAnalysisRecord["kind"];
  file_ids_json: string;
  prompt: string | null;
  output: string;
  model_id: string | null;
  runtime_type: string | null;
  status: FileAnalysisRecord["status"];
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  citations_json: string;
  grounding_json: string;
}

interface SearchRow {
  file_id: string;
  owner_id: string;
  chunk_index: number;
  section_label: string;
  content: string;
  original_name: string;
  score: number;
}

function parseJson(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mapFile(row: FileRow): IngestedFileRecord {
  return {
    file_id: row.file_id,
    owner_id: row.owner_id,
    original_name: row.original_name,
    safe_name: row.safe_name,
    extension: row.extension,
    format: row.format,
    kind: row.kind,
    declared_mime: row.declared_mime,
    detected_mime: row.detected_mime,
    size_bytes: row.size_bytes,
    sha256: row.sha256,
    storage_rel_path: row.storage_rel_path,
    status: row.status,
    stage: row.stage,
    error_code: row.error_code,
    error_message: row.error_message,
    metadata: parseJson(row.metadata_json),
    text_chars: row.text_chars,
    text_truncated: row.text_truncated === 1,
    summary: row.summary,
    malware_scan_status: row.malware_scan_status,
    created_at: row.created_at,
    updated_at: row.updated_at,
    processed_at: row.processed_at,
    deleted_at: row.deleted_at,
  };
}

function mapEvent(row: EventRow): FileEventRecord {
  return {
    event_id: row.event_id,
    file_id: row.file_id,
    owner_id: row.owner_id,
    stage: row.stage,
    status: row.status,
    code: row.code,
    message: row.message,
    detail: parseJson(row.detail_json),
    created_at: row.created_at,
  };
}

function mapAnalysis(row: AnalysisRow): FileAnalysisRecord {
  let fileIds: string[] = [];
  try {
    const parsed = JSON.parse(row.file_ids_json) as unknown;
    if (Array.isArray(parsed))
      fileIds = parsed.filter((value): value is string => typeof value === "string");
  } catch {
    fileIds = [];
  }
  return {
    analysis_id: row.analysis_id,
    owner_id: row.owner_id,
    kind: row.kind,
    file_ids: fileIds,
    prompt: row.prompt,
    output: row.output,
    model_id: row.model_id,
    runtime_type: row.runtime_type,
    status: row.status,
    error_code: row.error_code,
    error_message: row.error_message,
    created_at: row.created_at,
    citations: Array.isArray(safeJson(row.citations_json))
      ? (safeJson(row.citations_json) as FileAnalysisRecord["citations"]).filter(
          (citation) => citation && typeof citation.citation_id === "string",
        )
      : [],
    grounding: {
      supported: stringsFrom(safeJson(row.grounding_json), "supported"),
      inferred: stringsFrom(safeJson(row.grounding_json), "inferred"),
      not_found: stringsFrom(safeJson(row.grounding_json), "not_found"),
    },
  };
}

function safeJson(value: string | null): unknown {
  if (!value) return {};
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return {};
  }
}

function stringsFrom(value: unknown, key: string): string[] {
  if (!value || typeof value !== "object") return [];
  const candidate = (value as Record<string, unknown>)[key];
  return Array.isArray(candidate)
    ? candidate.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function ftsQuery(raw: string): string | null {
  const terms = raw
    .match(/[\p{L}\p{N}_]{2,64}/gu)
    ?.map((term) => term.slice(0, 64))
    .slice(0, 8);
  if (!terms || terms.length === 0) return null;
  return terms.map((term) => `"${term.replace(/"/g, "")}"*`).join(" OR ");
}

export class SqliteFileStore {
  private readonly db: DatabaseSync;

  constructor(options: { dbPath: string }) {
    this.db = new DatabaseSync(options.dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    applyStage3Migrations(this.db);
  }

  close(): void {
    this.db.close();
  }

  insertFile(record: IngestedFileRecord, textContent: string): void {
    this.db
      .prepare(
        `INSERT INTO ingested_files (
          file_id, owner_id, original_name, safe_name, extension, format, kind,
          declared_mime, detected_mime, size_bytes, sha256, storage_rel_path,
          status, stage, error_code, error_message, metadata_json, text_content,
          text_chars, text_truncated, summary, malware_scan_status, created_at,
          updated_at, processed_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.file_id,
        record.owner_id,
        record.original_name,
        record.safe_name,
        record.extension,
        record.format,
        record.kind,
        record.declared_mime,
        record.detected_mime,
        record.size_bytes,
        record.sha256,
        record.storage_rel_path,
        record.status,
        record.stage,
        record.error_code,
        record.error_message,
        JSON.stringify(record.metadata),
        textContent,
        record.text_chars,
        record.text_truncated ? 1 : 0,
        record.summary,
        record.malware_scan_status,
        record.created_at,
        record.updated_at,
        record.processed_at,
        record.deleted_at,
      );
  }

  updateFile(
    fileId: string,
    ownerId: string,
    patch: Partial<
      Pick<
        IngestedFileRecord,
        | "status"
        | "stage"
        | "error_code"
        | "error_message"
        | "metadata"
        | "text_chars"
        | "text_truncated"
        | "summary"
        | "processed_at"
        | "deleted_at"
        | "malware_scan_status"
      >
    > & { text_content?: string },
    updatedAt: string,
  ): void {
    const current = this.getFile(fileId, ownerId);
    if (!current) return;
    const metadata = patch.metadata ?? current.metadata;
    const textContent = patch.text_content;
    this.db
      .prepare(
        `UPDATE ingested_files SET
          status = ?, stage = ?, error_code = ?, error_message = ?, metadata_json = ?,
          text_content = COALESCE(?, text_content), text_chars = ?, text_truncated = ?,
          summary = ?, processed_at = ?, deleted_at = ?, malware_scan_status = ?, updated_at = ?
        WHERE file_id = ? AND owner_id = ?`,
      )
      .run(
        patch.status ?? current.status,
        patch.stage ?? current.stage,
        patch.error_code === undefined ? current.error_code : patch.error_code,
        patch.error_message === undefined ? current.error_message : patch.error_message,
        JSON.stringify(metadata),
        textContent ?? null,
        patch.text_chars ?? current.text_chars,
        (patch.text_truncated ?? current.text_truncated) ? 1 : 0,
        patch.summary === undefined ? current.summary : patch.summary,
        patch.processed_at === undefined ? current.processed_at : patch.processed_at,
        patch.deleted_at === undefined ? current.deleted_at : patch.deleted_at,
        patch.malware_scan_status ?? current.malware_scan_status,
        updatedAt,
        fileId,
        ownerId,
      );
  }

  getFile(fileId: string, ownerId: string, includeDeleted = false): IngestedFileRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM ingested_files WHERE file_id = ? AND owner_id = ?${
          includeDeleted ? "" : " AND status != 'deleted'"
        }`,
      )
      .get(fileId, ownerId) as unknown as FileRow | undefined;
    return row ? mapFile(row) : null;
  }

  getDetail(fileId: string, ownerId: string): IngestedFileDetail | null {
    const row = this.db
      .prepare(
        "SELECT * FROM ingested_files WHERE file_id = ? AND owner_id = ? AND status != 'deleted'",
      )
      .get(fileId, ownerId) as unknown as FileRow | undefined;
    if (!row) return null;
    const sourceCount = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM file_chunks WHERE file_id = ? AND owner_id = ?")
      .get(fileId, ownerId) as { cnt: number };
    return {
      ...mapFile(row),
      text_excerpt: row.text_content.slice(0, 2_000),
      source_count: sourceCount.cnt,
    };
  }

  getText(fileId: string, ownerId: string): string | null {
    const row = this.db
      .prepare(
        "SELECT text_content FROM ingested_files WHERE file_id = ? AND owner_id = ? AND status != 'deleted'",
      )
      .get(fileId, ownerId) as { text_content: string } | undefined;
    return row?.text_content ?? null;
  }

  findActiveBySha(ownerId: string, sha256: string): IngestedFileRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM ingested_files
         WHERE owner_id = ? AND sha256 = ?
           AND status IN ('pending', 'processing', 'ready', 'partial')
         ORDER BY created_at ASC LIMIT 1`,
      )
      .get(ownerId, sha256) as unknown as FileRow | undefined;
    return row ? mapFile(row) : null;
  }

  listFiles(ownerId: string, limit = 50, offset = 0): IngestedFileRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM ingested_files
         WHERE owner_id = ? AND status != 'deleted'
         ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(ownerId, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)) as unknown as FileRow[];
    return rows.map(mapFile);
  }

  listRecoverable(): IngestedFileRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM ingested_files WHERE status IN ('pending', 'processing') ORDER BY created_at ASC",
      )
      .all() as unknown as FileRow[];
    return rows.map(mapFile);
  }

  markProcessingInterrupted(): number {
    const result = this.db
      .prepare(
        "UPDATE ingested_files SET status = 'pending', stage = 'uploaded' WHERE status = 'processing'",
      )
      .run();
    return Number(result.changes ?? 0);
  }

  replaceChunks(fileId: string, ownerId: string, chunks: FileChunkRecord[]): void {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("DELETE FROM file_chunks_fts WHERE file_id = ? AND owner_id = ?")
        .run(fileId, ownerId);
      this.db
        .prepare("DELETE FROM file_chunks WHERE file_id = ? AND owner_id = ?")
        .run(fileId, ownerId);
      const insert = this.db.prepare(
        `INSERT INTO file_chunks
          (file_id, owner_id, chunk_index, section_label, content, char_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertFts = this.db.prepare(
        `INSERT INTO file_chunks_fts (file_id, owner_id, chunk_index, section_label, content)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const chunk of chunks) {
        insert.run(
          chunk.file_id,
          chunk.owner_id,
          chunk.chunk_index,
          chunk.section_label,
          chunk.content,
          chunk.char_count,
          chunk.created_at,
        );
        insertFts.run(
          chunk.file_id,
          chunk.owner_id,
          chunk.chunk_index,
          chunk.section_label,
          chunk.content,
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  deleteFileData(fileId: string, ownerId: string): void {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("DELETE FROM file_chunks_fts WHERE file_id = ? AND owner_id = ?")
        .run(fileId, ownerId);
      this.db
        .prepare("DELETE FROM file_chunks WHERE file_id = ? AND owner_id = ?")
        .run(fileId, ownerId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  listChunks(fileId: string, ownerId: string): FileChunkRecord[] {
    const rows = this.db
      .prepare(
        `SELECT file_id, owner_id, chunk_index, section_label, content, char_count, created_at
         FROM file_chunks WHERE file_id = ? AND owner_id = ? ORDER BY chunk_index ASC`,
      )
      .all(fileId, ownerId) as unknown as FileChunkRecord[];
    return rows;
  }

  searchChunks(ownerId: string, query: string, limit = 6, fileId?: string): FileSourceReference[] {
    const expression = ftsQuery(query);
    if (!expression) return [];
    const capped = Math.min(Math.max(limit, 1), 20);
    const scoped = fileId ? "AND c.file_id = ?" : "";
    let rows: SearchRow[] = [];
    try {
      rows = this.db
        .prepare(
          `SELECT c.file_id, c.owner_id, c.chunk_index, c.section_label, c.content,
                  f.original_name, bm25(file_chunks_fts) AS score
           FROM file_chunks_fts
           JOIN file_chunks c
             ON c.file_id = file_chunks_fts.file_id
            AND c.owner_id = file_chunks_fts.owner_id
            AND c.chunk_index = file_chunks_fts.chunk_index
           JOIN ingested_files f ON f.file_id = c.file_id AND f.owner_id = c.owner_id
           WHERE file_chunks_fts MATCH ?
             AND c.owner_id = ?
             AND f.status IN ('ready', 'partial')
             ${scoped}
           ORDER BY score ASC, f.created_at DESC
           LIMIT ?`,
        )
        .all(
          ...(fileId ? [expression, ownerId, fileId, capped] : [expression, ownerId, capped]),
        ) as unknown as SearchRow[];
    } catch {
      rows = [];
    }
    if (rows.length === 0) {
      const like = `%${query.slice(0, 120).replace(/[%_]/g, "")}%`;
      rows = this.db
        .prepare(
          `SELECT c.file_id, c.owner_id, c.chunk_index, c.section_label, c.content,
                  f.original_name, 0 AS score
           FROM file_chunks c
           JOIN ingested_files f ON f.file_id = c.file_id AND f.owner_id = c.owner_id
           WHERE c.owner_id = ? AND f.status IN ('ready', 'partial') AND c.content LIKE ?
             ${scoped}
           ORDER BY f.created_at DESC LIMIT ?`,
        )
        .all(
          ...(fileId ? [ownerId, like, fileId, capped] : [ownerId, like, capped]),
        ) as unknown as SearchRow[];
    }
    return rows.map((row) => ({
      file_id: row.file_id,
      file_name: row.original_name,
      section_label: row.section_label,
      chunk_index: row.chunk_index,
      score: Number(row.score),
      snippet: row.content.slice(0, 1_200),
    }));
  }

  addEvent(event: FileEventRecord): void {
    this.db
      .prepare(
        `INSERT INTO file_events
          (event_id, file_id, owner_id, stage, status, code, message, detail_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.event_id,
        event.file_id,
        event.owner_id,
        event.stage,
        event.status,
        event.code,
        event.message,
        JSON.stringify(event.detail),
        event.created_at,
      );
  }

  listEvents(fileId: string, ownerId: string): FileEventRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM file_events WHERE file_id = ? AND owner_id = ? ORDER BY created_at ASC",
      )
      .all(fileId, ownerId) as unknown as EventRow[];
    return rows.map(mapEvent);
  }

  saveAnalysis(record: FileAnalysisRecord): void {
    this.db
      .prepare(
        `INSERT INTO file_analyses
          (analysis_id, owner_id, kind, file_ids_json, prompt, output, model_id, runtime_type,
           status, error_code, error_message, created_at, citations_json, grounding_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.analysis_id,
        record.owner_id,
        record.kind,
        JSON.stringify(record.file_ids),
        record.prompt,
        record.output,
        record.model_id,
        record.runtime_type,
        record.status,
        record.error_code,
        record.error_message,
        record.created_at,
        JSON.stringify(record.citations ?? []),
        JSON.stringify(record.grounding ?? { supported: [], inferred: [], not_found: [] }),
      );
  }

  getAnalysis(analysisId: string, ownerId: string): FileAnalysisRecord | null {
    const row = this.db
      .prepare("SELECT * FROM file_analyses WHERE analysis_id = ? AND owner_id = ?")
      .get(analysisId, ownerId) as unknown as AnalysisRow | undefined;
    return row ? mapAnalysis(row) : null;
  }

  listAnalyses(ownerId: string, limit = 30): FileAnalysisRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM file_analyses WHERE owner_id = ? ORDER BY created_at DESC LIMIT ?")
      .all(ownerId, Math.min(Math.max(limit, 1), 100)) as unknown as AnalysisRow[];
    return rows.map(mapAnalysis);
  }

  countOwnerFiles(ownerId: string): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM ingested_files WHERE owner_id = ? AND status != 'deleted'",
      )
      .get(ownerId) as { cnt: number };
    return row.cnt;
  }
}
