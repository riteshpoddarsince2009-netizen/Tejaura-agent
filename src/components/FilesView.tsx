import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Download,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';

import { ApiError, controlPlaneApi } from '../api/client.ts';
import type {
  FileAnalysisItem,
  FileCapabilitiesItem,
  FileComparisonItem,
  FileEventItem,
  FileSourceReferenceItem,
  IngestedFileDetailItem,
  IngestedFileItem,
} from '../types/controlPlane.ts';
import { formatTimestamp } from './formatters.ts';

const inputClass =
  'w-full min-h-[42px] rounded-sm border border-line-strong bg-ink px-3 text-sm text-ivory placeholder:text-quiet focus:border-jade focus:outline-none';
const buttonClass =
  'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm border border-jade/40 bg-jade/10 px-3.5 text-xs font-medium text-ivory hover:bg-ivory/30 disabled:cursor-not-allowed disabled:opacity-50';
const quietButtonClass =
  'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-sm border border-line-strong bg-surface px-3 text-xs font-medium text-muted hover:text-ivory disabled:cursor-not-allowed disabled:opacity-50';

function describeError(err: unknown): string {
  if (err instanceof ApiError) return `${err.code}: ${err.message}`;
  return err instanceof Error ? err.message : 'Request failed.';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusClass(status: string): string {
  if (status === 'ready') return 'border-jade/40 bg-[#0f1816] text-jade';
  if (status === 'partial') return 'border-amber/40 bg-[#1d1810] text-amber';
  if (status === 'failed') return 'border-rust/40 bg-[#1d1110] text-rust';
  return 'border-line-strong bg-surface text-muted';
}

function FileKindIcon({ kind }: { kind: IngestedFileItem['kind'] }) {
  if (kind === 'image') return <FileImage size={15} aria-hidden="true" />;
  if (kind === 'audio') return <FileAudio size={15} aria-hidden="true" />;
  if (kind === 'video') return <FileVideo size={15} aria-hidden="true" />;
  return <FileText size={15} aria-hidden="true" />;
}

function AnalysisDetails({ analysis }: { analysis: FileAnalysisItem }) {
  const citationList = analysis.citations ?? [];
  return (
    <div className="rounded-sm border border-jade/30 bg-jade/5 p-3">
      <h4 className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">
        {analysis.kind} · {analysis.model_id ?? 'local model'}
      </h4>
      <p className="mt-2 whitespace-pre-wrap text-sm text-ivory">{analysis.output}</p>
      {(analysis.grounding?.supported.length > 0 ||
        analysis.grounding?.inferred.length > 0 ||
        analysis.grounding?.not_found.length > 0) && (
        <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-3">
          <div className="rounded-sm border border-jade/20 bg-ink/30 p-2">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-jade">Supported</dt>
            <dd className="mt-1 text-muted">{analysis.grounding.supported.join(' · ') || 'None stated'}</dd>
          </div>
          <div className="rounded-sm border border-amber/20 bg-ink/30 p-2">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-amber">Inferred</dt>
            <dd className="mt-1 text-muted">{analysis.grounding.inferred.join(' · ') || 'None stated'}</dd>
          </div>
          <div className="rounded-sm border border-line-strong bg-ink/30 p-2">
            <dt className="text-[10px] uppercase tracking-[0.12em] text-quiet">Not found</dt>
            <dd className="mt-1 text-muted">{analysis.grounding.not_found.join(' · ') || 'None stated'}</dd>
          </div>
        </dl>
      )}
      {citationList.length > 0 && (
        <div className="mt-3">
          <h5 className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">Verified source locations</h5>
          <ul className="mt-1 space-y-1 text-xs text-muted">
            {citationList.map((citation) => (
              <li key={citation.citation_id}>
                <span className="text-jade">[{citation.citation_id}]</span> {citation.file_name} — {citation.section_label}{' '}
                (chunk {citation.chunk_index})
                {citation.page ? ` · page ${citation.page}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-2 text-[10px] text-quiet">
        Model output is untrusted. Citations are checked against supplied passages; they are not a human fact check.
      </p>
    </div>
  );
}

export function FilesView({
  onAskInChat,
}: {
  onAskInChat?: (file: IngestedFileItem) => void;
} = {}) {
  const [capabilities, setCapabilities] = useState<FileCapabilitiesItem | null>(null);
  const [files, setFiles] = useState<IngestedFileItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<IngestedFileDetailItem | null>(null);
  const [events, setEvents] = useState<FileEventItem[]>([]);
  const [sources, setSources] = useState<FileSourceReferenceItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [question, setQuestion] = useState('Summarize the key facts in this file.');
  const [extractFields, setExtractFields] = useState('');
  const [analysis, setAnalysis] = useState<FileAnalysisItem | null>(null);
  const [geminiResult, setGeminiResult] = useState<{ output: string; model_id: string } | null>(null);
  const [passageQuery, setPassageQuery] = useState('');
  const [filePassages, setFilePassages] = useState<FileSourceReferenceItem[]>([]);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparison, setComparison] = useState<FileComparisonItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selected = useMemo(
    () => detail?.file_id === selectedId ? detail : files.find((file) => file.file_id === selectedId) ?? null,
    [detail, files, selectedId],
  );
  const processing = files.some((file) => file.status === 'pending' || file.status === 'processing');

  const loadList = useCallback(async () => {
    const [capabilityResponse, listResponse] = await Promise.all([
      controlPlaneApi.getFileCapabilities(),
      controlPlaneApi.listFiles(100),
    ]);
    setCapabilities(capabilityResponse.data);
    setFiles(listResponse.data);
    setSelectedId((current) => {
      if (current && listResponse.data.some((file) => file.file_id === current)) return current;
      return listResponse.data[0]?.file_id ?? null;
    });
  }, []);

  const loadDetail = useCallback(async (fileId: string) => {
    const [detailResponse, eventResponse] = await Promise.all([
      controlPlaneApi.getFile(fileId),
      controlPlaneApi.getFileEvents(fileId),
    ]);
    setDetail(detailResponse.data);
    setEvents(eventResponse.data);
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      await loadList();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [loadList]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setEvents([]);
      return;
    }
    let cancelled = false;
    loadDetail(selectedId).catch((err) => {
      if (!cancelled) setError(describeError(err));
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId, loadDetail]);

  useEffect(() => {
    if (!processing) return;
    const timer = window.setTimeout(() => {
      void loadList().catch(() => undefined);
      if (selectedId) void loadDetail(selectedId).catch(() => undefined);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [processing, loadList, loadDetail, selectedId, files, detail]);

  useEffect(() => {
    setAnalysis(null);
    setComparison(null);
    setConfirmDelete(false);
    setGeminiResult(null);
    setFilePassages([]);
    setPassageQuery('');
  }, [selectedId]);

  useEffect(() => {
    if (!detail || detail.kind !== 'video' || typeof detail.metadata.frame_rel_path !== 'string') {
      setFrameUrl(null);
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    controlPlaneApi
      .getFileFrameBlob(detail.file_id)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setFrameUrl(url);
      })
      .catch(() => {
        if (!cancelled) setFrameUrl(null);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [detail]);

  useEffect(() => {
    const previewKind = detail
      ? detail.kind === 'document' && detail.extension === 'pdf'
        ? 'pdf'
        : detail.kind
      : null;
    if (!detail || !previewKind || !['image', 'audio', 'video', 'pdf'].includes(previewKind)) {
      setPreviewUrl(null);
      return;
    }
    let cancelled = false;
    let url: string | null = null;
    controlPlaneApi
      .getFileBlob(detail.file_id, true)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPreviewUrl(null);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [detail]);

  const uploadFiles = useCallback(async (incoming: File[]) => {
    if (!capabilities || incoming.length === 0) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    const uploaded: string[] = [];
    try {
      for (const file of incoming) {
        if (file.size > capabilities.max_file_bytes) {
          throw new Error(
            `${file.name} is ${formatBytes(file.size)}; the limit is ${formatBytes(capabilities.max_file_bytes)}.`,
          );
        }
        const response = await controlPlaneApi.uploadFile(file);
        uploaded.push(response.data.file.file_id);
      }
      setNotice(
        uploaded.length === 1
          ? 'File accepted. Validation, extraction and indexing are running.'
          : `${uploaded.length} files accepted. Validation, extraction and indexing are running.`,
      );
      await loadList();
      if (uploaded[0]) setSelectedId(uploaded[0]);
    } catch (err) {
      setError(describeError(err));
      await loadList().catch(() => undefined);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }, [capabilities, loadList]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const pasted = Array.from(event.clipboardData?.files ?? []);
      if (pasted.length > 0) {
        event.preventDefault();
        void uploadFiles(pasted);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [uploadFiles]);

  async function runSearch(event: FormEvent) {
    event.preventDefault();
    if (query.trim().length < 2) {
      setSources([]);
      return;
    }
    setBusy('search');
    setError(null);
    try {
      const response = await controlPlaneApi.searchFiles(query.trim(), 20);
      setSources(response.data);
      if (response.data.length === 0) setNotice('No indexed passage matched that search.');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function askOrSummarize(mode: 'ask' | 'summary') {
    if (!selectedId) return;
    setBusy(mode);
    setError(null);
    setAnalysis(null);
    try {
      const response = mode === 'ask'
        ? await controlPlaneApi.askFile(selectedId, question.trim())
        : await controlPlaneApi.summarizeFile(selectedId);
      setAnalysis(response.data);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function runCompare(useModel = false) {
    if (compareIds.length < 2) return;
    setBusy('compare');
    setError(null);
    setComparison(null);
    try {
      const response = await controlPlaneApi.compareFiles(compareIds, useModel);
      setComparison(response.data);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function runExtract() {
    if (!selectedId) return;
    const fields = extractFields
      .split(',')
      .map((field) => field.trim())
      .filter((field) => field.length > 0);
    if (fields.length === 0) return;
    setBusy('extract');
    setError(null);
    setAnalysis(null);
    try {
      const response = await controlPlaneApi.extractFile(selectedId, fields);
      setAnalysis(response.data.analysis);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function loadPassages(event: FormEvent) {
    event.preventDefault();
    if (!selectedId) return;
    setBusy('passages');
    setError(null);
    try {
      const response = await controlPlaneApi.getFilePassages(selectedId, passageQuery.trim(), 10);
      setFilePassages(response.data);
      if (response.data.length === 0) setNotice('No passage matched inside this file.');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function download() {
    if (!selected) return;
    setBusy('download');
    setError(null);
    try {
      const blob = await controlPlaneApi.getFileBlob(selected.file_id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = selected.original_name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!selected) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy('delete');
    setError(null);
    try {
      await controlPlaneApi.deleteFile(selected.file_id);
      setNotice('File deleted. The stored blob and searchable chunks were removed.');
      setSelectedId(null);
      setDetail(null);
      setEvents([]);
      setConfirmDelete(false);
      await loadList();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  async function reindex() {
    if (!selected) return;
    setBusy('reindex');
    setError(null);
    try {
      await controlPlaneApi.reindexFile(selected.file_id);
      setNotice('Re-index queued.');
      await loadList();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  function toggleCompare(fileId: string) {
    setCompareIds((current) =>
      current.includes(fileId)
        ? current.filter((id) => id !== fileId)
        : current.length >= 5
          ? current
          : [...current, fileId],
    );
  }

  const previewKind = selected
    ? selected.kind === 'document' && selected.extension === 'pdf'
      ? 'pdf'
      : selected.kind
    : null;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] uppercase tracking-[0.24em] text-quiet">Owner-private knowledge intake</p>
          <h2 className="mt-1 font-display text-3xl text-ivory">Files &amp; media</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Upload documents, spreadsheets, images, audio and video. Every file is signature-checked,
            stored under owner scope, extracted where a real parser exists, chunked for grounded
            search, and analysed only by a verified local model. Missing OCR, speech and vision
            capabilities are reported honestly rather than simulated.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            aria-label="Choose files to ingest"
            onChange={(event) => void uploadFiles(Array.from(event.target.files ?? []))}
          />
          <button
            type="button"
            className={buttonClass}
            disabled={uploading || !capabilities}
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={15} aria-hidden="true" />
            {uploading ? 'Uploading…' : 'Upload files'}
          </button>
          <button type="button" className={quietButtonClass} onClick={() => void load()} disabled={loading}>
            <RefreshCw size={15} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </header>

      <div aria-live="polite" className="space-y-2">
        {notice && <p className="rounded-sm border border-jade/30 bg-jade/10 px-3 py-2 text-xs text-jade">{notice}</p>}
        {error && (
          <p role="alert" className="rounded-sm border border-rust/40 bg-rust/10 px-3 py-2 text-xs text-rust">
            {error}
          </p>
        )}
      </div>

      {capabilities && (
        <section aria-label="Ingestion capabilities" className="rounded-sm border border-line-strong bg-surface/40 p-3">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-muted">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">Limits</span>
            <span>{formatBytes(capabilities.max_file_bytes)} per file</span>
            <span>{capabilities.formats.length} verified formats</span>
            <span>Documents: {capabilities.document_status}</span>
            <span>OCR: {capabilities.ocr_status}</span>
            <span>Speech: {capabilities.transcription_status}</span>
            <span>Video frames: {capabilities.frame_extraction_status}</span>
          </div>
          <ul className="mt-2 grid gap-1 text-[11px] text-muted sm:grid-cols-2">
            {capabilities.limitations.map((limitation) => (
              <li key={limitation} className="flex gap-2">
                <AlertTriangle size={12} className="mt-0.5 shrink-0 text-amber" aria-hidden="true" />
                {limitation}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void uploadFiles(Array.from(event.dataTransfer.files));
        }}
        className={`rounded-sm border border-dashed px-4 py-3 text-center text-xs ${
          dragging ? 'border-jade bg-jade/10 text-jade' : 'border-line-strong bg-surface/20 text-muted'
        }`}
      >
        Drop files here, choose them above, or paste from the clipboard. Files never leave this host.
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(260px,0.9fr)_minmax(0,1.6fr)]">
        <section aria-label="Ingested files" className="rounded-sm border border-line-strong bg-surface/40">
          <form onSubmit={(event) => void runSearch(event)} className="flex gap-2 border-b border-line-strong p-3">
            <label htmlFor="file-search" className="sr-only">Search indexed file passages</label>
            <input
              id="file-search"
              className={inputClass}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search indexed passages"
            />
            <button type="submit" className={quietButtonClass} disabled={busy === 'search' || query.trim().length < 2}>
              <Search size={15} aria-hidden="true" />
              Search
            </button>
          </form>

          {sources.length > 0 && (
            <div className="border-b border-line-strong p-3">
              <h3 className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">Search matches</h3>
              <ul className="mt-2 space-y-2">
                {sources.map((source) => (
                  <li key={`${source.file_id}-${source.chunk_index}`}>
                    <button
                      type="button"
                      className="w-full rounded-sm border border-line-strong bg-ink/60 p-2 text-left text-xs hover:border-jade/40"
                      onClick={() => setSelectedId(source.file_id)}
                    >
                      <span className="block font-medium text-ivory">{source.file_name}</span>
                      <span className="mt-0.5 block text-[10px] uppercase tracking-[0.12em] text-quiet">
                        {source.section_label} · chunk {source.chunk_index + 1}
                      </span>
                      <span className="mt-1 block line-clamp-2 text-muted">{source.snippet}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="max-h-[34rem] overflow-y-auto p-2">
            {files.length === 0 && !loading && (
              <p className="p-4 text-sm text-muted">
                No files yet. Upload a PDF, Office document, spreadsheet, image, audio or video file.
              </p>
            )}
            <ul className="space-y-1">
              {files.map((file) => (
                <li key={file.file_id}>
                  <div className={`rounded-sm border p-2 ${selectedId === file.file_id ? 'border-jade/50 bg-jade/5' : 'border-transparent hover:border-line-strong'}`}>
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                        onClick={() => setSelectedId(file.file_id)}
                        aria-current={selectedId === file.file_id ? 'true' : undefined}
                      >
                        <span className="mt-0.5 text-quiet"><FileKindIcon kind={file.kind} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-ivory">{file.original_name}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-quiet">
                            <span>{file.format}</span>
                            <span>{formatBytes(file.size_bytes)}</span>
                            <span className={`rounded-full border px-1.5 py-0.5 ${statusClass(file.status)}`}>
                              {file.status}
                            </span>
                          </span>
                        </span>
                      </button>
                      {file.text_chars > 0 && (
                        <label className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[10px] text-quiet">
                          <input
                            type="checkbox"
                            checked={compareIds.includes(file.file_id)}
                            onChange={() => toggleCompare(file.file_id)}
                          />
                          <span className="sr-only">Select {file.original_name} for comparison</span>
                          compare
                        </label>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
          {compareIds.length >= 2 && (
            <div className="border-t border-line-strong p-3">
              <button type="button" className={quietButtonClass} onClick={() => void runCompare(false)} disabled={busy === 'compare'}>
                Compare {compareIds.length} files
              </button>
              <button type="button" className={quietButtonClass} onClick={() => void runCompare(true)} disabled={busy === 'compare'}>
                AI compare
              </button>
            </div>
          )}
        </section>

        <section aria-label="File detail" className="min-w-0 rounded-sm border border-line-strong bg-surface/40">
          {!selected && (
            <p className="p-6 text-sm text-muted">Select a file to inspect its extraction, preview and analysis.</p>
          )}
          {selected && (
            <div className="space-y-4 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate font-display text-2xl text-ivory">{selected.original_name}</h3>
                  <p className="mt-1 text-[11px] text-muted">
                    {selected.format} · {selected.detected_mime} · {formatBytes(selected.size_bytes)} ·{' '}
                    <span className={`rounded-full border px-1.5 py-0.5 ${statusClass(selected.status)}`}>{selected.status}</span>
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-quiet">
                    {selected.stage} · {selected.malware_scan_status} · sha256 {selected.sha256.slice(0, 16)}…
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {onAskInChat && (
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => onAskInChat(selected)}
                    >
                      <MessageSquare size={15} aria-hidden="true" />
                      Ask in AI Chat
                    </button>
                  )}
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() => {
                      void (async () => {
                        setBusy('gemini');
                        setError(null);
                        setNotice(null);
                        try {
                          const res = await controlPlaneApi.analyzeFileWithGemini(
                            selected.file_id,
                            question.trim() || undefined,
                          );
                          setGeminiResult({
                            output: res.data.output,
                            model_id: res.data.model_id,
                          });
                          setNotice(`Gemini analyzed ${selected.original_name} using ${res.data.model_id}.`);
                        } catch (err) {
                          setError(describeError(err));
                        } finally {
                          setBusy(null);
                        }
                      })();
                    }}
                    disabled={busy === 'gemini'}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    {busy === 'gemini' ? 'Analyzing…' : 'Analyze with Gemini'}
                  </button>
                  <button type="button" className={quietButtonClass} onClick={() => void download()} disabled={busy === 'download'}>
                    <Download size={15} aria-hidden="true" />
                    Download
                  </button>
                  <button type="button" className={quietButtonClass} onClick={() => void reindex()} disabled={busy === 'reindex'}>
                    Re-index
                  </button>
                  <button
                    type="button"
                    className={`${quietButtonClass} ${confirmDelete ? 'border-rust/60 text-rust' : ''}`}
                    onClick={() => void remove()}
                    disabled={busy === 'delete'}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    {confirmDelete ? 'Confirm delete' : 'Delete'}
                  </button>
                </div>
              </div>

              {geminiResult && (
                <div className="rounded-sm border border-jade/40 bg-jade/5 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-mono text-[10px] uppercase tracking-[0.16em] text-jade">
                      Gemini Analysis · {geminiResult.model_id}
                    </h4>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-ivory">
                    {geminiResult.output}
                  </p>
                </div>
              )}

              {selected.error_message && (
                <p className="rounded-sm border border-rust/40 bg-rust/10 px-3 py-2 text-xs text-rust">
                  {selected.error_code}: {selected.error_message}
                </p>
              )}

              <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded-sm border border-line-strong bg-ink/40 p-2">
                  <dt className="text-[10px] uppercase tracking-[0.12em] text-quiet">Text chars</dt>
                  <dd className="mt-1 text-ivory">{selected.text_chars.toLocaleString()}</dd>
                </div>
                <div className="rounded-sm border border-line-strong bg-ink/40 p-2">
                  <dt className="text-[10px] uppercase tracking-[0.12em] text-quiet">Search chunks</dt>
                  <dd className="mt-1 text-ivory">{detail?.source_count ?? '—'}</dd>
                </div>
                <div className="rounded-sm border border-line-strong bg-ink/40 p-2">
                  <dt className="text-[10px] uppercase tracking-[0.12em] text-quiet">Extracted</dt>
                  <dd className="mt-1 text-ivory">{detail?.processed_at ? formatTimestamp(detail.processed_at) : '—'}</dd>
                </div>
                <div className="rounded-sm border border-line-strong bg-ink/40 p-2">
                  <dt className="text-[10px] uppercase tracking-[0.12em] text-quiet">Truncated</dt>
                  <dd className="mt-1 text-ivory">{selected.text_truncated ? 'Yes' : 'No'}</dd>
                </div>
              </dl>

              {previewUrl && (previewKind === 'image' || previewKind === 'audio' || previewKind === 'video') && (
                <div className="rounded-sm border border-line-strong bg-ink p-2">
                  {previewKind === 'image' && (
                    <img src={previewUrl} alt={`Preview of ${selected.original_name}`} className="mx-auto max-h-80 rounded-sm object-contain" />
                  )}
                  {previewKind === 'audio' && (
                    <audio controls src={previewUrl} className="w-full">
                      <track kind="captions" />
                    </audio>
                  )}
                  {previewKind === 'video' && (
                    <div className="space-y-2">
                      <video controls src={previewUrl} className="max-h-80 w-full rounded-sm">
                        <track kind="captions" />
                      </video>
                      {frameUrl && (
                        <figure>
                          <img src={frameUrl} alt={`Extracted representative frame from ${selected.original_name}`} className="max-h-64 rounded-sm object-contain" />
                          <figcaption className="mt-1 text-[10px] text-quiet">
                            Representative frame extracted locally by ffmpeg.
                          </figcaption>
                        </figure>
                      )}
                    </div>
                  )}
                </div>
              )}
              {previewUrl && previewKind === 'pdf' && (
                <iframe
                  title={`PDF preview of ${selected.original_name}`}
                  src={previewUrl}
                  className="h-96 w-full rounded-sm border border-line-strong bg-white"
                />
              )}

              {detail?.text_excerpt && (
                <div>
                  <h4 className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">Extracted text excerpt</h4>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-sm border border-line-strong bg-ink/60 p-3 text-xs text-muted">
                    {detail.text_excerpt}
                  </pre>
                </div>
              )}

              {(selected.status === 'ready' || selected.status === 'partial') && (
                <form onSubmit={(event) => void loadPassages(event)} className="border-t border-line-strong pt-3">
                  <label htmlFor="file-passage-query" className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">
                    Retrieve relevant passages
                  </label>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <input
                      id="file-passage-query"
                      className={`${inputClass} flex-1`}
                      value={passageQuery}
                      onChange={(event) => setPassageQuery(event.target.value)}
                      placeholder="Leave blank for the first chunks, or search inside this file"
                    />
                    <button type="submit" className={quietButtonClass} disabled={busy === 'passages'}>
                      Retrieve
                    </button>
                  </div>
                  {filePassages.length > 0 && (
                    <ul className="mt-2 space-y-2">
                      {filePassages.map((passage) => (
                        <li key={`${passage.file_id}-${passage.chunk_index}`} className="rounded-sm border border-line-strong bg-ink/40 p-2 text-xs text-muted">
                          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-quiet">
                            {passage.section_label} · chunk {passage.chunk_index}
                          </p>
                          <p className="mt-1 whitespace-pre-wrap">{passage.snippet}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </form>
              )}

              {(selected.status === 'ready' || selected.status === 'partial') && (
                <div className="grid gap-3 border-t border-line-strong pt-3 lg:grid-cols-[minmax(0,1fr)_auto]">
                  <div>
                    <label htmlFor="file-question" className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">
                      Ask this file
                    </label>
                    <input
                      id="file-question"
                      className={`${inputClass} mt-1`}
                      value={question}
                      onChange={(event) => setQuestion(event.target.value)}
                      placeholder="Ask a question grounded in this file"
                    />
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => void askOrSummarize('ask')}
                      disabled={busy === 'ask' || question.trim().length < 3 || selected.text_chars === 0}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      Ask
                    </button>
                    <button
                      type="button"
                      className={quietButtonClass}
                      onClick={() => void askOrSummarize('summary')}
                      disabled={busy === 'summary' || selected.text_chars === 0}
                    >
                      Summarize
                    </button>
                  </div>
                </div>
              )}

              {(selected.status === 'ready' || selected.status === 'partial') && (
                <div className="grid gap-3 border-t border-line-strong pt-3 lg:grid-cols-[minmax(0,1fr)_auto]">
                  <div>
                    <label htmlFor="file-extract-fields" className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">
                      Extract structured fields
                    </label>
                    <input
                      id="file-extract-fields"
                      className={`${inputClass} mt-1`}
                      value={extractFields}
                      onChange={(event) => setExtractFields(event.target.value)}
                      placeholder="comma-separated fields, for example owner, budget, launch_date"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      className={quietButtonClass}
                      onClick={() => void runExtract()}
                      disabled={busy === 'extract' || extractFields.trim().length === 0 || selected.text_chars === 0}
                    >
                      Extract
                    </button>
                  </div>
                </div>
              )}

              {analysis && <AnalysisDetails analysis={analysis} />}

              {comparison && (
                <div className="rounded-sm border border-line-strong bg-ink/40 p-3">
                  <h4 className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">Deterministic comparison</h4>
                  <p className="mt-2 text-xs text-muted">
                    {comparison.files.length} files · {comparison.common_terms.length} shared terms
                  </p>
                  <ul className="mt-2 space-y-1 text-xs text-muted">
                    {comparison.similarity.map((pair) => (
                      <li key={`${pair.left}-${pair.right}`}>
                        Jaccard {(pair.jaccard * 100).toFixed(1)}% · {comparison.files.find((file) => file.file_id === pair.left)?.file_name} ↔{' '}
                        {comparison.files.find((file) => file.file_id === pair.right)?.file_name}
                      </li>
                    ))}
                  </ul>
                  {comparison.common_terms.length > 0 && (
                    <p className="mt-2 text-[11px] text-quiet">Shared: {comparison.common_terms.slice(0, 12).join(', ')}</p>
                  )}
                  {comparison.analysis && <div className="mt-3"><AnalysisDetails analysis={comparison.analysis} /></div>}
                </div>
              )}

              <div>
                <h4 className="font-mono text-[10px] uppercase tracking-[0.16em] text-quiet">Processing timeline</h4>
                <ol className="mt-2 space-y-1 text-xs text-muted">
                  {events.map((event) => (
                    <li key={event.event_id} className="flex flex-wrap gap-x-2">
                      <span className="font-mono text-[10px] text-quiet">{formatTimestamp(event.created_at)}</span>
                      <span className="text-ivory">{event.stage}</span>
                      <span>{event.message ?? event.status}</span>
                      {event.code && <span className="text-rust">{event.code}</span>}
                    </li>
                  ))}
                  {events.length === 0 && <li className="text-quiet">No events yet.</li>}
                </ol>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
