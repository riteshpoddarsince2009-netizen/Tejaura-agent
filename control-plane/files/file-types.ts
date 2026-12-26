export type FileStatus =
  | 'pending'
  | 'processing'
  | 'ready'
  | 'partial'
  | 'failed'
  | 'deleted';

export type FileStage =
  | 'uploaded'
  | 'validated'
  | 'stored'
  | 'metadata_extracted'
  | 'content_extracted'
  | 'indexed'
  | 'analyzed'
  | 'failed';

export type FileKind = 'document' | 'image' | 'audio' | 'video';

export type FileCapabilityStatus =
  | 'VERIFIED OPERATIONAL'
  | 'PARTIALLY OPERATIONAL'
  | 'IMPLEMENTED BUT NOT VERIFIED'
  | 'NOT IMPLEMENTED'
  | 'BLOCKED';

export interface FileFormatDefinition {
  format: string;
  extensions: string[];
  mime_types: string[];
  kind: FileKind;
  accepts_generic_mime: boolean;
}

export interface FileSection {
  label: string;
  text: string;
}

export interface FileExtraction {
  detected_mime: string;
  kind: FileKind;
  metadata: Record<string, unknown>;
  sections: FileSection[];
  text: string;
  text_truncated: boolean;
  warnings: string[];
}

export interface IngestedFileRecord {
  file_id: string;
  owner_id: string;
  original_name: string;
  safe_name: string;
  extension: string;
  format: string;
  kind: FileKind;
  declared_mime: string | null;
  detected_mime: string;
  size_bytes: number;
  sha256: string;
  storage_rel_path: string;
  status: FileStatus;
  stage: FileStage;
  error_code: string | null;
  error_message: string | null;
  metadata: Record<string, unknown>;
  text_chars: number;
  text_truncated: boolean;
  summary: string | null;
  malware_scan_status: string;
  created_at: string;
  updated_at: string;
  processed_at: string | null;
  deleted_at: string | null;
}

export interface IngestedFileDetail extends IngestedFileRecord {
  text_excerpt: string;
  source_count: number;
}

export interface FileChunkRecord {
  file_id: string;
  owner_id: string;
  chunk_index: number;
  section_label: string;
  content: string;
  char_count: number;
  created_at: string;
}

export interface FileEventRecord {
  event_id: string;
  file_id: string;
  owner_id: string;
  stage: FileStage;
  status: FileStatus;
  code: string | null;
  message: string | null;
  detail: Record<string, unknown>;
  created_at: string;
}

export interface FileCitation {
  citation_id: string;
  file_id: string;
  file_name: string;
  section_label: string;
  chunk_index: number;
  page: number | null;
  excerpt: string;
}

export interface FileGrounding {
  supported: string[];
  inferred: string[];
  not_found: string[];
}

export interface FileAnalysisRecord {
  analysis_id: string;
  owner_id: string;
  kind: 'summary' | 'question' | 'compare' | 'extract';
  file_ids: string[];
  prompt: string | null;
  output: string;
  model_id: string | null;
  runtime_type: string | null;
  status: 'complete' | 'unavailable' | 'failed';
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  citations: FileCitation[];
  grounding: FileGrounding;
}

export interface FileSourceReference {
  file_id: string;
  file_name: string;
  section_label: string;
  chunk_index: number;
  score: number;
  snippet: string;
}

export interface FileContextResult {
  text: string;
  sources: FileSourceReference[];
}

export interface FileUploadInput {
  owner_id: string;
  filename: string;
  declared_mime: string | null;
  bytes: Buffer;
  correlation_id: string;
}

export interface FileIngestResult {
  file: IngestedFileRecord;
  duplicate: boolean;
}

export interface FileCapabilityFamily {
  family: string;
  formats: string[];
  upload: boolean;
  extraction: boolean;
  preview: boolean;
  analysis: boolean;
  export: boolean;
  status: FileCapabilityStatus;
  limitation: string;
}

export interface FileCapabilities {
  max_file_bytes: number;
  max_text_chars: number;
  processing_timeout_ms: number;
  formats: string[];
  document_status: FileCapabilityStatus;
  image_status: FileCapabilityStatus;
  ocr_status: FileCapabilityStatus;
  audio_status: FileCapabilityStatus;
  transcription_status: FileCapabilityStatus;
  video_status: FileCapabilityStatus;
  frame_extraction_status: FileCapabilityStatus;
  malware_scanner: 'configured' | 'not_configured';
  limitations: string[];
  families: FileCapabilityFamily[];
}

export type FileOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string; http_status: number };

export interface FileContextInput {
  owner_id: string;
  correlation_id: string;
  actor: import('../../core/policy/index.ts').PolicyActor;
}
