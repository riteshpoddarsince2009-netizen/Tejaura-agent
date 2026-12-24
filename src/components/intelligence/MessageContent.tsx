import { Fragment, type ReactNode } from 'react';

function safeHref(value: string): string | null {
  const candidate = value.trim();
  return candidate.startsWith('https://') || candidate.startsWith('http://')
    ? candidate
    : null;
}

function renderInline(source: string, keyPrefix: string): ReactNode[] {
  const pattern = /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<]+)/g;
  const output: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(source)) !== null) {
    if (match.index > cursor) {
      output.push(source.slice(cursor, match.index));
    }

    const token = match[0];
    const key = `${keyPrefix}-${index++}`;
    if (token.startsWith('**') && token.endsWith('**')) {
      output.push(<strong key={key} className="font-semibold">{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      output.push(<del key={key}>{token.slice(2, -2)}</del>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      output.push(
        <code key={key} className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[0.9em] text-jade">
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
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="text-jade underline underline-offset-4 hover:text-ivory">
            {link?.[1]}
          </a>
        ) : token,
      );
    } else {
      const trimmed = token.replace(/[.,!?;:]+$/, '');
      const trailing = token.slice(trimmed.length);
      const href = safeHref(trimmed);
      output.push(
        <Fragment key={key}>
          {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer" className="break-all text-jade underline underline-offset-4 hover:text-ivory">
              {trimmed}
            </a>
          ) : token}
          {trailing}
        </Fragment>,
      );
    }
    cursor = match.index + token.length;
  }

  if (cursor < source.length) output.push(source.slice(cursor));
  return output;
}

function isBlockStart(line: string): boolean {
  return /^```/.test(line) || /^#{1,4}\s/.test(line) || /^\s*(?:[-*+]\s|\d+[.)]\s)/.test(line) || /^>\s?/.test(line) || /^\s*([-*_])\1\1+\s*$/.test(line);
}

export function MessageContent({ content }: { content: string }) {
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
        <div key={`block-${blockIndex++}`} className="my-4 overflow-hidden rounded-xl border border-line bg-[#0b0d0e]">
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <span className="font-mono text-[10px] text-muted">{language || 'Code'}</span>
          </div>
          <pre className="tejaura-scroll overflow-x-auto p-4 text-[13px] leading-6 text-ivory"><code>{codeLines.join('\n')}</code></pre>
        </div>,
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1]!.length;
      const text = renderInline(heading[2]!, `heading-${blockIndex}`);
      const headingClass = level === 1 ? 'text-2xl font-semibold' : level === 2 ? 'text-xl font-semibold' : 'text-lg font-semibold';
      blocks.push(
        <div key={`block-${blockIndex++}`} className={`${headingClass} mb-2 mt-5 leading-snug text-ivory`}>
          {text}
        </div>,
      );
      index += 1;
      continue;
    }

    if (/^\s*([-*_])\1\1+\s*$/.test(line)) {
      blocks.push(<hr key={`block-${blockIndex++}`} className="my-5 border-line" />);
      index += 1;
      continue;
    }

    if (/^\s*(?:[-*+]\s|\d+[.)]\s)/.test(line)) {
      const ordered = /^\s*\d+[.)]\s/.test(line);
      const items: string[] = [];
      while (index < lines.length && /^\s*(?:[-*+]\s|\d+[.)]\s)/.test(lines[index] ?? '')) {
        items.push((lines[index] ?? '').replace(/^\s*(?:[-*+]\s|\d+[.)]\s)/, ''));
        index += 1;
      }
      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag key={`block-${blockIndex++}`} className={`my-3 space-y-1.5 pl-6 ${ordered ? 'list-decimal' : 'list-disc'}`}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex} className="pl-1">{renderInline(item, `list-${blockIndex}-${itemIndex}`)}</li>
          ))}
        </ListTag>,
      );
      continue;
    }

    if (line.startsWith('>')) {
      const quoteLines: string[] = [];
      while (index < lines.length && (lines[index] ?? '').startsWith('>')) {
        quoteLines.push((lines[index] ?? '').replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote key={`block-${blockIndex++}`} className="my-3 border-l-2 border-jade/50 pl-4 text-muted">
          {quoteLines.map((quoteLine, quoteIndex) => (
            <Fragment key={quoteIndex}>{quoteIndex > 0 && <br />}{renderInline(quoteLine, `quote-${blockIndex}-${quoteIndex}`)}</Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && (lines[index] ?? '').trim() && !isBlockStart(lines[index] ?? '')) {
      paragraph.push(lines[index] ?? '');
      index += 1;
    }
    if (paragraph.length === 0) {
      paragraph.push(line);
      index += 1;
    }
    blocks.push(
      <p key={`block-${blockIndex++}`} className="my-3 whitespace-pre-wrap break-words leading-7">
        {paragraph.map((paragraphLine, paragraphIndex) => (
          <Fragment key={paragraphIndex}>{paragraphIndex > 0 && <br />}{renderInline(paragraphLine, `paragraph-${blockIndex}-${paragraphIndex}`)}</Fragment>
        ))}
      </p>,
    );
  }

  return <div className="tejaura-markdown min-w-0 text-[15px] leading-7 text-ivory sm:text-base">{blocks}</div>;
}
