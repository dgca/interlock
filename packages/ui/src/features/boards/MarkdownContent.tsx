import { Fragment, type ReactNode } from 'react';
import { Anchor } from '../../design-system';
import classes from './Boards.module.css';

const fenceOpenPattern = /^\s*(`{3,}|~{3,})(.*)$/;

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let i = 0;
  let key = 0;
  let plain = '';

  const flushPlain = () => {
    if (plain) {
      parts.push(plain);
      plain = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Inline code span: `...`
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1 && !text.slice(i + 1, end).includes('\n')) {
        flushPlain();
        parts.push(<code key={key++}>{text.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }

    // Markdown link: [label](https://...)
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (
        closeBracket > i + 1 &&
        text[closeBracket + 1] === '(' &&
        !text.slice(i + 1, closeBracket).includes('\n')
      ) {
        const rest = text.slice(closeBracket + 2);
        const urlMatch = rest.match(/^(https?:\/\/[^\s)]+)\)/i);
        if (urlMatch) {
          flushPlain();
          parts.push(
            <Anchor
              key={key++}
              href={urlMatch[1]}
              target="_blank"
              rel="noreferrer"
            >
              {renderInline(text.slice(i + 1, closeBracket))}
            </Anchor>,
          );
          i = closeBracket + 2 + urlMatch[0].length;
          continue;
        }
      }
    }

    // Bare http(s):// URL
    if (
      (ch === 'h' || ch === 'H') &&
      /^https?:\/\//i.test(text.slice(i, i + 8))
    ) {
      const urlMatch = text.slice(i).match(/^https?:\/\/[^\s<>]+/i);
      if (urlMatch) {
        const url = urlMatch[0].replace(/[.,;:!?)]+$/, '');
        const trailing = urlMatch[0].slice(url.length);
        flushPlain();
        parts.push(
          <Anchor key={key++} href={url} target="_blank" rel="noreferrer">
            {url}
          </Anchor>,
        );
        if (trailing) plain += trailing;
        i += urlMatch[0].length;
        continue;
      }
    }

    // Bold: **...** (allows nested inline code and non-delimiter `*`, forbids whitespace right inside delimiters)
    if (
      ch === '*' &&
      text[i + 1] === '*' &&
      text[i + 2] &&
      !/\s/.test(text[i + 2])
    ) {
      let close = text.indexOf('**', i + 2);
      while (close !== -1) {
        const inner = text.slice(i + 2, close);
        if (inner.includes('\n')) {
          close = -1;
          break;
        }
        if (!/\s/.test(inner[inner.length - 1])) break;
        close = text.indexOf('**', close + 2);
      }
      if (close > i + 2) {
        flushPlain();
        parts.push(
          <strong key={key++}>{renderInline(text.slice(i + 2, close))}</strong>,
        );
        i = close + 2;
        continue;
      }
    }

    // Italic: *...* (forbids whitespace right inside delimiters so `2 * 3 * 4` stays literal)
    if (
      ch === '*' &&
      text[i + 1] !== '*' &&
      text[i + 1] &&
      !/\s/.test(text[i + 1])
    ) {
      let close = text.indexOf('*', i + 1);
      while (close !== -1) {
        const inner = text.slice(i + 1, close);
        if (inner.includes('\n')) {
          close = -1;
          break;
        }
        if (text[close + 1] !== '*' && !/\s/.test(inner[inner.length - 1]))
          break;
        close = text.indexOf('*', close + 1);
      }
      if (close > i + 1) {
        flushPlain();
        parts.push(
          <em key={key++}>{renderInline(text.slice(i + 1, close))}</em>,
        );
        i = close + 1;
        continue;
      }
    }

    plain += ch;
    i++;
  }

  flushPlain();
  return parts;
}

function renderLines(lines: string[]): ReactNode[] {
  return lines.map((line, idx) => (
    <Fragment key={idx}>
      {idx > 0 && <br />}
      {renderInline(line)}
    </Fragment>
  ));
}

function isTableSeparator(line: string) {
  return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

const isBlockStart = (line: string, nextLine?: string) =>
  fenceOpenPattern.test(line) ||
  /^\s{0,3}#{1,6}\s+/.test(line) ||
  /^\s{0,3}(?:[-*_]\s*){3,}$/.test(line) ||
  /^\s*>\s?/.test(line) ||
  /^\s*[-*+]\s+/.test(line) ||
  /^\s*\d+[.)]\s+/.test(line) ||
  (line.includes('|') && Boolean(nextLine && isTableSeparator(nextLine)));

interface ListItem {
  lines: string[];
  subItems: string[][];
}

function parseList(
  lines: string[],
  start: number,
  ordered: boolean,
): { node: ReactNode; next: number } {
  const itemPattern = ordered ? /^(\s*)\d+[.)]\s+(.*)$/ : /^(\s*)[-*+]\s+(.*)$/;
  const subPattern = /^\s{2,}[-*+]\s+(.*)$/;
  const baseIndent = (lines[start].match(/^(\s*)/)?.[1] ?? '').length;
  const items: ListItem[] = [];
  let i = start;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      if (i + 1 < lines.length && itemPattern.test(lines[i + 1])) {
        const nextIndent = (lines[i + 1].match(/^(\s*)/)?.[1] ?? '').length;
        if (nextIndent === baseIndent) {
          i++;
          continue;
        }
      }
      break;
    }
    if (fenceOpenPattern.test(line)) break;
    const itemMatch = line.match(itemPattern);
    if (itemMatch && itemMatch[1].length === baseIndent) {
      items.push({ lines: [itemMatch[2]], subItems: [] });
      i++;
      continue;
    }
    const subMatch = line.match(subPattern);
    if (subMatch && items.length > 0) {
      items[items.length - 1].subItems.push([subMatch[1]]);
      i++;
      continue;
    }
    if (/^\s{2,}\S/.test(line) && items.length > 0) {
      const current = items[items.length - 1];
      if (current.subItems.length > 0) {
        current.subItems[current.subItems.length - 1].push(line.trim());
      } else {
        current.lines.push(line.trim());
      }
      i++;
      continue;
    }
    break;
  }

  const ListTag = ordered ? 'ol' : 'ul';
  const node = (
    <ListTag key={`list-${start}`}>
      {items.map((item, idx) => (
        <li key={idx}>
          <span>{renderLines(item.lines)}</span>
          {item.subItems.length > 0 && (
            <ul>
              {item.subItems.map((sub, subIdx) => (
                <li key={subIdx}>{renderLines(sub)}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ListTag>
  );
  return { node, next: i };
}

/** Safe, pure-React Markdown renderer for Human input questions, context, and evidence. */
export function MarkdownContent({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  const lines = children.replace(/\r\n?/g, '\n').split('\n');
  // Normalize heading depth so the shallowest heading maps to h3 below the card h2.
  let minHeading = 6;
  let scanningFence: RegExp | null = null;
  for (const line of lines) {
    if (scanningFence) {
      if (scanningFence.test(line)) scanningFence = null;
      continue;
    }
    const open = line.match(fenceOpenPattern);
    if (open) {
      const marker = open[1];
      scanningFence = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`);
      continue;
    }
    const heading = line.match(/^\s{0,3}(#{1,6})\s+/);
    if (heading) minHeading = Math.min(minHeading, heading[1].length);
  }
  const headingOffset = 3 - minHeading;

  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (3+ backticks or tildes, any info string)
    const fence = line.match(fenceOpenPattern);
    if (fence) {
      const marker = fence[1];
      const closeFence = new RegExp(
        `^\\s*${marker[0]}{${marker.length},}\\s*$`,
      );
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !closeFence.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre key={`code-${i}`} tabIndex={0}>
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Headings (normalized to start at h3 below page h1 and request h2)
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(
        Math.max(heading[1].length + headingOffset, 3),
        6,
      ) as 3 | 4 | 5 | 6;
      const Tag = `h${level}` as const;
      blocks.push(<Tag key={`h-${i}`}>{renderInline(heading[2].trim())}</Tag>);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s{0,3}(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push(<hr key={`hr-${i}`} />);
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      const start = i;
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={`q-${start}`}>
          <p>{renderLines(quoteLines)}</p>
        </blockquote>,
      );
      continue;
    }

    // Pipe table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const start = i;
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${start}`} className={classes.markdownTableWrap}>
          <table>
            <thead>
              <tr>
                {headers.map((cell, idx) => (
                  <th key={idx}>{renderInline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  {headers.map((_, colIdx) => (
                    <td key={colIdx}>{renderInline(row[colIdx] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Lists
    if (/^\s*[-*+]\s+/.test(line)) {
      const parsed = parseList(lines, i, false);
      blocks.push(parsed.node);
      i = parsed.next;
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const parsed = parseList(lines, i, true);
      blocks.push(parsed.node);
      i = parsed.next;
      continue;
    }

    // Paragraph (preserving single line breaks)
    const start = i;
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !(para.length > 0 && isBlockStart(lines[i], lines[i + 1]))
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(<p key={`p-${start}`}>{renderLines(para)}</p>);
  }

  return (
    <div className={`${classes.markdown}${className ? ` ${className}` : ''}`}>
      {blocks}
    </div>
  );
}
