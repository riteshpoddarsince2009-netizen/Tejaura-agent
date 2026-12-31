import { Fragment, useState, type ReactNode } from 'react';
import { Check, Code2, Copy, Download, ExternalLink } from 'lucide-react';

export interface CanvasArtifact {
  title: string;
  language: string;
  code: string;
}

function safeHref(value: string): string | null {
  const candidate = value.trim();
  return candidate.startsWith('https://') || candidate.startsWith('http://') ? candidate : null;
}

function isPreviewableLanguage(lang: string): boolean {
  const lower = lang.trim().toLowerCase();
  return ['html', 'htm', 'svg'].includes(lower);
}

function downloadSnippet(code: string, language: string) {
  const extMap: Record<string, string> = {
    html: 'html',
    htm: 'html',
    svg: 'svg',
    css: 'css',
    javascript: 'js',
    js: 'js',
    typescript: 'ts',
    ts: 'ts',
    tsx: 'tsx',
    jsx: 'jsx',
    python: 'py',
    py: 'py',
    json: 'json',
    csv: 'csv',
    markdown: 'md',
    md: 'md',
    sql: 'sql',
    bash: 'sh',
    sh: 'sh',
  };
  const ext = extMap[language.toLowerCase()] ?? 'txt';
  const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tejaura-snippet.${ext}`;
  a.click();
  URL.revokeObjectURL(url);
}

function CodeBlock({
  language,
  code,
  onOpenCanvas,
}: {
  language: string;
  code: string;
  onOpenCanvas?: (artifact: CanvasArtifact) => void;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  }

  const label = language || 'code';
  const canPreview = isPreviewableLanguage(label);

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-line-strong bg-[#0a0c0e]">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-[#121519] px-3.5 py-2">
        <span className="font-mono text-[11px] text-ink-soft">{label}</span>
        <div className="flex items-center gap-1">
          {onOpenCanvas && (
            <button
              type="button"
              onClick={() =>
                onOpenCanvas({
                  title: canPreview ? `${label.toUpperCase()} Preview` : `${label} Snippet`,
                  language: label,
                  code,
                })
              }
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-jade transition-colors hover:bg-jade/15"
            >
              {canPreview ? (
                <>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  <span>Preview</span>
                </>
              ) : (
                <>
                  <Code2 className="h-3 w-3" aria-hidden="true" />
                  <span>Canvas</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadSnippet(code, label)}
            aria-label="Download code"
            title="Download"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-surface-2 hover:text-ivory"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-ink-soft transition-colors hover:bg-surface-2 hover:text-ivory"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-jade" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre className="tejaura-scroll overflow-x-auto p-4 font-mono text-[13px] leading-6 text-ivory">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(source: string, keyPrefix: string): ReactNode[] {
  const pattern =
    /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<]+)/g;
  const output: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(source)) !== null) {
    if (match.index > cursor) output.push(source.slice(cursor, match.index));
    const token = match[0];
    const key = `${keyPrefix}-${index++}`;
    if (token.startsWith('**') && token.endsWith('**')) {
      output.push(
        <strong key={key} className="font-semibold text-ivory">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      output.push(<del key={key}>{token.slice(2, -2)}</del>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      output.push(
        <code
          key={key}
          className="rounded-md bg-[#1e2329] px-1.5 py-0.5 font-mono text-[0.88em] text-jade"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      output.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('[')) {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      const href = link ? safeHref(link[2]) : null;
      output.push(
        href ? (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-jade underline underline-offset-4 hover:text-ivory"
          >
            {link?.[1]}
          </a>
        ) : (
          token
        ),
      );
    } else {
      const trimmed = token.replace(/[.,!?;:]+$/, '');
      const trailing = token.slice(trimmed.length);
      const href = safeHref(trimmed);
      output.push(
        <Fragment key={key}>
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all text-jade underline underline-offset-4 hover:text-ivory"
            >
              {trimmed}
            </a>
          ) : (
            token
          )}
          {trailing}
        </Fragment>,
      );
    }
    cursor = match.index + token.length;
  }

  if (cursor < source.length) output.push(source.slice(cursor));
  return output;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isBlockStart(line: string): boolean {
  return (
    /^```/.test(line) ||
    /^#{1,4}\s/.test(line) ||
    /^\s*(?:[-*+]\s|\d+[.)]\s)/.test(line) ||
    /^>\s?/.test(line) ||
    /^\s*([-*_])\1\1+\s*$/.test(line) ||
    (line.includes('|') && line.trim().startsWith('|'))
  );
}

export function StudioMessageContent({
  content,
  onOpenCanvas,
}: {
  content: string;
  onOpenCanvas?: (artifact: CanvasArtifact) => void;
}) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  let blockIndex = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (!line.trim()) {
      index += 1;
      continue;
    }

    // Fenced code blocks
    if (line.startsWith('```')) {
      const language = line.slice(3).trim();
      index += 1;
      const codeLines: string[] = [];
      while (index < lines.length && !lines[index]!.startsWith('```')) {
        codeLines.push(lines[index] ?? '');
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(
        <CodeBlock
          key={`b-${blockIndex++}`}
          language={language}
          code={codeLines.join('\n')}
          onOpenCanvas={onOpenCanvas}
        />,
      );
      continue;
    }

    // Markdown tables
    if (line.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1] ?? '')) {
      const headers = splitTableRow(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && (lines[index] ?? '').includes('|') && (lines[index] ?? '').trim()) {
        rows.push(splitTableRow(lines[index] ?? ''));
        index += 1;
      }
      blocks.push(
        <div
          key={`b-${blockIndex++}`}
          className="tejaura-scroll my-4 overflow-x-auto rounded-xl border border-line"
        >
          <table className="w-full min-w-[420px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-[#161a1f]">
                {headers.map((h, ci) => (
                  <th key={ci} className="px-3.5 py-2.5 font-semibold text-ivory">
                    {renderInline(h, `th-${blockIndex}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="border-b border-line/60 last:border-b-0">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3.5 py-2.5 text-ivory/90 tabular-nums">
                      {renderInline(row[ci] ?? '', `td-${blockIndex}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1]!.length;
      const cls =
        level === 1
          ? 'text-xl font-semibold'
          : level === 2
            ? 'text-lg font-semibold'
            : 'text-base font-semibold';
      blocks.push(
        <p key={`b-${blockIndex++}`} className={`${cls} mb-1.5 mt-5 leading-snug text-ivory`}>
          {renderInline(heading[2]!, `h-${blockIndex}`)}
        </p>,
      );
      index += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1\1+\s*$/.test(line)) {
      blocks.push(<hr key={`b-${blockIndex++}`} className="my-5 border-line" />);
      index += 1;
      continue;
    }

    // Lists
    if (/^\s*(?:[-*+]\s|\d+[.)]\s)/.test(line)) {
      const ordered = /^\s*\d+[.)]\s/.test(line);
      const items: string[] = [];
      while (index < lines.length && /^\s*(?:[-*+]\s|\d+[.)]\s)/.test(lines[index] ?? '')) {
        items.push((lines[index] ?? '').replace(/^\s*(?:[-*+]\s|\d+[.)]\s)/, ''));
        index += 1;
      }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag
          key={`b-${blockIndex++}`}
          className={`my-3 space-y-1.5 pl-6 ${ordered ? 'list-decimal' : 'list-disc'}`}
        >
          {items.map((item, i) => (
            <li key={i} className="pl-1">
              {renderInline(item, `li-${blockIndex}-${i}`)}
            </li>
          ))}
        </Tag>,
      );
      continue;
    }

    // Blockquote
    if (line.startsWith('>')) {
      const qLines: string[] = [];
      while (index < lines.length && (lines[index] ?? '').startsWith('>')) {
        qLines.push((lines[index] ?? '').replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote
          key={`b-${blockIndex++}`}
          className="my-3 rounded-xl border border-line bg-[#14171b] px-4 py-3 text-sm text-ink-soft"
        >
          {qLines.map((ql, qi) => (
            <Fragment key={qi}>
              {qi > 0 && <br />}
              {renderInline(ql, `q-${blockIndex}-${qi}`)}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (index < lines.length && (lines[index] ?? '').trim() && !isBlockStart(lines[index] ?? '')) {
      pLines.push(lines[index] ?? '');
      index += 1;
    }
    if (pLines.length === 0) {
      pLines.push(line);
      index += 1;
    }
    blocks.push(
      <p key={`b-${blockIndex++}`} className="my-3 whitespace-pre-wrap break-words leading-7">
        {pLines.map((pl, pi) => (
          <Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p-${blockIndex}-${pi}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return (
    <div className="tejaura-markdown min-w-0 text-[15px] leading-7 text-ivory/95">{blocks}</div>
  );
}
