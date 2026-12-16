import { Fragment, type ReactNode } from 'react';
import { Anchor } from '../../design-system';
import classes from './Boards.module.css';

const inlinePattern =
  /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]+)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  for (const match of text.matchAll(inlinePattern)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push(text.slice(cursor, start));
    if (match[1] !== undefined) {
      parts.push(<code key={key++}>{match[1]}</code>);
    } else if (match[2] !== undefined && match[3] !== undefined) {
      parts.push(
        <Anchor key={key++} href={match[3]} target="_blank" rel="noreferrer">
          {match[2]}
        </Anchor>,
      );
    } else if (match[4] !== undefined) {
      const url = match[4].replace(/[.,;:!?)]+$/, '');
      const trailing = match[4].slice(url.length);
      parts.push(
        <Anchor key={key++} href={url} target="_blank" rel="noreferrer">
          {url}
        </Anchor>,
      );
      if (trailing) parts.push(trailing);
    } else if (match[5] !== undefined) {
      parts.push(<strong key={key++}>{match[5]}</strong>);
    } else if (match[6] !== undefined) {
      parts.push(<em key={key++}>{match[6]}</em>);
    }
    cursor = start + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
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
  /^\s*```/.test(line) ||
  /^\s{0,3}#{1,6}\s+/.test(line) ||
  /^\s{0,3}(?:[-*_]\s*){3,}$/.test(line) ||
  /^\s*>\s?/.test(line) ||
  /^\s*[-*+]\s+/.test(line) ||
  /^\s*\d+[.)]\s+/.test(line) ||
  (line.includes('|') && Boolean(nextLine && isTableSeparator(nextLine)));

interface ListItem {
  lines: string[];
  subItems: string[];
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
      // Peek past a single blank line to see if the list continues.
      if (i + 1 < lines.length && itemPattern.test(lines[i + 1])) {
        const nextIndent = (lines[i + 1].match(/^(\s*)/)?.[1] ?? '').length;
        if (nextIndent === baseIndent) {
          i++;
          continue;
        }
      }
      break;
    }
    const itemMatch = line.match(itemPattern);
    if (itemMatch && itemMatch[1].length === baseIndent) {
      items.push({ lines: [itemMatch[2]], subItems: [] });
      i++;
      continue;
    }
    const subMatch = line.match(subPattern);
    if (subMatch && items.length > 0) {
      items[items.length - 1].subItems.push(subMatch[1]);
      i++;
      continue;
    }
    if (/^\s{2,}\S/.test(line) && items.length > 0) {
      items[items.length - 1].lines.push(line.trim());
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
                <li key={subIdx}>{renderInline(sub)}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ListTag>
  );
  return { node, next: i };
}

/** Safe, pure-React Markdown renderer for request questions, context, and evidence. */
export function MarkdownContent({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  const lines = children.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^\s*```(\S*)\s*$/);
    if (fence) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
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

    // Headings (mapped to h3..h6 below page h1 and request h2)
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(heading[1].length + 2, 6) as 3 | 4 | 5 | 6;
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
