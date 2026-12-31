import { useEffect, useState } from 'react';
import { Check, Code2, Copy, Download, Eye, X } from 'lucide-react';
import type { CanvasArtifact } from './StudioMessageContent.tsx';

function buildPreviewDoc(code: string, language: string): string {
  const lower = language.toLowerCase();
  if (lower === 'svg') {
    return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#0d0f11;color:#f0ede6;}</style></head><body>${code}</body></html>`;
  }
  if (/<!doctype html|<html/i.test(code)) return code;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;font-family:system-ui,sans-serif;">${code}</body></html>`;
}

export function CanvasDrawer({
  artifact,
  onChangeCode,
  onClose,
}: {
  artifact: CanvasArtifact;
  onChangeCode: (nextCode: string) => void;
  onClose: () => void;
}) {
  const isPreviewable = ['html', 'htm', 'svg'].includes(artifact.language.toLowerCase());
  const [tab, setTab] = useState<'preview' | 'code'>(isPreviewable ? 'preview' : 'code');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setTab(['html', 'htm', 'svg'].includes(artifact.language.toLowerCase()) ? 'preview' : 'code');
  }, [artifact.language, artifact.title]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(artifact.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  }

  function handleDownload() {
    const ext = artifact.language.toLowerCase() === 'htm' ? 'html' : artifact.language.toLowerCase() || 'txt';
    const blob = new Blob([artifact.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tejaura-canvas.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <aside
      aria-label="Live Canvas"
      className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-line bg-[#111417] shadow-2xl lg:static lg:z-auto lg:h-screen lg:w-[46%] lg:max-w-[680px] lg:shadow-none"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="truncate text-sm font-semibold text-ivory">{artifact.title}</span>
          {isPreviewable && (
            <div className="flex items-center rounded-lg bg-[#1b2025] p-0.5">
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors ${
                  tab === 'preview' ? 'bg-surface text-ivory' : 'text-ink-soft hover:text-ivory'
                }`}
              >
                <Eye className="h-3 w-3" aria-hidden="true" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => setTab('code')}
                className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors ${
                  tab === 'code' ? 'bg-surface text-ivory' : 'text-ink-soft hover:text-ivory'
                }`}
              >
                <Code2 className="h-3 w-3" aria-hidden="true" />
                Code
              </button>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label="Copy canvas code"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-ink-soft hover:bg-surface-2 hover:text-ivory"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-jade" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download canvas file"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-surface-2 hover:text-ivory"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Canvas"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-soft hover:bg-surface-2 hover:text-ivory"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'preview' && isPreviewable ? (
          <iframe
            title={artifact.title}
            sandbox="allow-scripts"
            srcDoc={buildPreviewDoc(artifact.code, artifact.language)}
            className="h-full w-full border-0 bg-white"
          />
        ) : (
          <textarea
            value={artifact.code}
            onChange={(e) => onChangeCode(e.target.value)}
            spellCheck={false}
            aria-label="Canvas code editor"
            className="tejaura-scroll h-full w-full resize-none bg-[#0a0c0e] p-4 font-mono text-[13px] leading-6 text-ivory focus:outline-none"
          />
        )}
      </div>
    </aside>
  );
}
